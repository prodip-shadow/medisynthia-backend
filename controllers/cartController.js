// controllers/cartController.js
import mongoose from "mongoose";
import { Cart } from '../models/cartModel.js';
import { Products } from '../models/productModel.js';
import { Coupon } from '../models/couponModel.js';
import { calculateCouponDiscount } from './couponController.js';

// compute effective price helper (product > subcategory > category)
const computeEffectivePrice = (p) => {
  if (p.isCallForPrice) {
    return 0;
  }
  const price = Number(p.productPrice) || 0;
  const prodDisc = Number(p.discountPercentage) || 0;
  const subDisc = p.subCategory ? Number(p.subCategory.discountPercentage || 0) : 0;
  const catDisc = p.category ? Number(p.category.discountPercentage || 0) : 0;

  let applied = 0;
  if (prodDisc > 0) applied = prodDisc;
  else if (subDisc > 0) applied = subDisc;
  else if (catDisc > 0) applied = catDisc;

  const effective = +(price * (1 - applied / 100)).toFixed(2);
  return effective;
};

// Helper: recalc totals and re-validate coupon
const recalcCart = async (cart, userId) => {
  cart.totalItems = cart.items.reduce((sum, item) => sum + Number(item.quantity), 0);
  cart.totalPrice = cart.items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.price), 0);

  // If there is an applied coupon, recalculate discount
  if (cart.appliedCoupon && cart.appliedCoupon.code) {
    const coupon = await Coupon.findOne({ code: cart.appliedCoupon.code });
    if (coupon) {
      const calculation = calculateCouponDiscount(coupon, cart.totalPrice, userId);
      if (calculation.valid) {
        cart.appliedCoupon.discountAmount = calculation.discountAmount;
        cart.couponDiscount = calculation.discountAmount;
      } else {
        // Clear coupon if it became invalid or fell below minOrderAmount
        cart.appliedCoupon = { code: null, discountType: null, discountValue: 0, discountAmount: 0 };
        cart.couponDiscount = 0;
      }
    } else {
      cart.appliedCoupon = { code: null, discountType: null, discountValue: 0, discountAmount: 0 };
      cart.couponDiscount = 0;
    }
  } else {
    cart.couponDiscount = 0;
  }
};

// Get user's cart
export const getCart = async (req, res) => {
  try {
    const userId = req.user._id || req.params.id;

    let cart = await Cart.findOne({ userId }).populate('items.productId');

    if (!cart) {
      cart = await Cart.create({ userId, items: [], totalPrice: 0, totalItems: 0 });
    }

    // Merge any duplicate items sharing the same productId
    if (cart.items.length > 1) {
      const mergedMap = new Map();
      for (const item of cart.items) {
        const pid = (item.productId?._id || item.productId || "").toString();
        if (!pid) continue;
        if (mergedMap.has(pid)) {
          mergedMap.get(pid).quantity += Number(item.quantity) || 1;
        } else {
          mergedMap.set(pid, item);
        }
      }
      if (mergedMap.size < cart.items.length) {
        cart.items = Array.from(mergedMap.values());
      }
    }

    // refresh stored item prices using current product/category/subcategory discounts
    for (const item of cart.items) {
      if (item.productId && typeof item.productId === 'object') {
        const p = item.productId;
        if (!p.category || !p.subCategory) {
          const fresh = await Products.findById(p._id).populate('category').populate('subCategory');
          if (fresh) {
            item.price = computeEffectivePrice(fresh);
          }
        } else {
          item.price = computeEffectivePrice(p);
        }
      }
    }

    await recalcCart(cart, userId);
    await cart.save();

    const finalAmount = Math.max(0, +(cart.totalPrice - (cart.couponDiscount || 0)).toFixed(2));

    res.status(200).json({ 
      success: true, 
      cart,
      subtotal: cart.totalPrice,
      couponDiscount: cart.couponDiscount || 0,
      finalAmount 
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error fetching cart', error: error.message });
  }
};

// Add product to cart
export const addToCart = async (req, res) => {
  try {
    const userId = req.user._id;
    const { productId, quantity } = req.body;

    if (!mongoose.Types.ObjectId.isValid(productId))
      return res.status(400).json({ success: false, message: "Invalid product ID" });

    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1)
      return res.status(400).json({ success: false, message: "Quantity must be a positive integer" });

    const product = await Products.findById(productId).populate('category').populate('subCategory');
    if (!product) return res.status(404).json({ success: false, message: "Product not found" });

    if (product.isAvailable === false || (product.approvalStatus && product.approvalStatus !== "approved")) {
      return res.status(400).json({
        success: false,
        message: "This product is currently unavailable",
      });
    }

    // Call for Price guard (#10)
    if (product.isCallForPrice) {
      return res.status(400).json({
        success: false,
        message: "This product is marked as 'Call for Price' and cannot be added to cart directly. Please contact support.",
        callForPriceHint: product.callForPriceHint || "Please call for price and availability: +8801XXXXXXXXX"
      });
    }

    if (product.expiryDate && new Date(product.expiryDate) <= new Date()) {
      return res.status(400).json({
        success: false,
        message: `${product.productName} has expired and cannot be ordered`,
      });
    }

    const productPrice = computeEffectivePrice(product);
    if (isNaN(productPrice)) return res.status(400).json({ success: false, message: "Product price invalid" });

    let cart = await Cart.findOne({ userId });
    if (!cart) cart = new Cart({ userId, items: [], totalPrice: 0, totalItems: 0 });

    const existingItemIndex = cart.items.findIndex(
      (item) => (item.productId?._id || item.productId)?.toString() === String(productId)
    );

    const existingQty = existingItemIndex !== -1 ? Number(cart.items[existingItemIndex].quantity) || 0 : 0;
    const desiredQty = existingQty + qty;
    if (typeof product.stock === 'number' && product.stock < desiredQty) {
      return res.status(400).json({
        success: false,
        message: `Insufficient stock. Only ${product.stock} unit(s) available.`,
      });
    }

    if (existingItemIndex !== -1) {
      cart.items[existingItemIndex].quantity += qty;
      cart.items[existingItemIndex].price = productPrice;
    } else {
      cart.items.push({
        productId,
        quantity: qty,
        price: productPrice,
        name: product.productName || "Unnamed Product",
        image: product.productImgUrl || "",
      });
    }

    await recalcCart(cart, userId);
    await cart.save();
    await cart.populate('items.productId');

    const finalAmount = Math.max(0, +(cart.totalPrice - (cart.couponDiscount || 0)).toFixed(2));

    res.status(200).json({ 
      success: true, 
      message: "Product added to cart", 
      cart,
      subtotal: cart.totalPrice,
      couponDiscount: cart.couponDiscount || 0,
      finalAmount
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Error adding to cart", error: error.message });
  }
};

// Update cart item quantity
export const updateCartItem = async (req, res) => {
  try {
    const userId = req.user._id;
    const { itemId } = req.params;
    const { quantity } = req.body;

    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1) return res.status(400).json({
      success: false,
      message: 'Quantity must be a positive integer'
    });

    const cart = await Cart.findOne({ userId });

    if (!cart) return res.status(404).json({
      success: false,
      message: 'Cart not found'
    });

    const itemIndex = cart.items.findIndex(item => item._id.toString() === itemId);
    if (itemIndex === -1) return res.status(404).json({
      success: false,
      message: 'Item not found in cart'
    });

    const product = await Products.findById(cart.items[itemIndex].productId);
    if (!product) return res.status(404).json({
      success: false,
      message: 'Product not found'
    });

    if (product.expiryDate && new Date(product.expiryDate) <= new Date()) {
      return res.status(400).json({
        success: false,
        message: `${product.productName} has expired and cannot be ordered`,
      });
    }

    if (qty > product.stock) return res.status(400).json({
      success: false,
      message: `Insufficient stock. Only ${product.stock} available`
    });

    cart.items[itemIndex].quantity = qty;

    await recalcCart(cart, userId);
    await cart.save();
    await cart.populate('items.productId');

    const finalAmount = Math.max(0, +(cart.totalPrice - (cart.couponDiscount || 0)).toFixed(2));

    res.status(200).json({
      success: true,
      message: 'Cart updated successfully',
      cart,
      subtotal: cart.totalPrice,
      couponDiscount: cart.couponDiscount || 0,
      finalAmount
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error updating cart',
      error: error.message
    });
  }
};

// Remove item from cart
export const removeFromCart = async (req, res) => {
  try {
    const userId = req.user._id;
    const { itemId } = req.params;

    const cart = await Cart.findOne({ userId });
    if (!cart) return res.status(404).json({
      success: false,
      message: 'Cart not found'
    });

    cart.items = cart.items.filter(item => item._id.toString() !== itemId);

    await recalcCart(cart, userId);
    await cart.save();
    await cart.populate('items.productId');

    const finalAmount = Math.max(0, +(cart.totalPrice - (cart.couponDiscount || 0)).toFixed(2));

    res.status(200).json({
      success: true,
      message: 'Item removed from cart',
      cart,
      subtotal: cart.totalPrice,
      couponDiscount: cart.couponDiscount || 0,
      finalAmount
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error removing from cart',
      error: error.message
    });
  }
};

// Clear cart
export const clearCart = async (req, res) => {
  try {
    const userId = req.user._id;
    const cart = await Cart.findOne({ userId });
    if (!cart) return res.status(404).json({ success: false, message: 'Cart not found' });

    cart.items = [];
    cart.appliedCoupon = { code: null, discountType: null, discountValue: 0, discountAmount: 0 };
    cart.couponDiscount = 0;
    cart.totalPrice = 0;
    cart.totalItems = 0;

    await cart.save();
    await cart.populate('items.productId');

    res.status(200).json({ success: true, message: 'Cart cleared successfully', cart });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Error clearing cart', error: error.message });
  }
};

// User: Apply coupon to Cart (#5)
export const applyCartCoupon = async (req, res) => {
  try {
    const userId = req.user._id;
    const { code } = req.body;

    if (!code) {
      return res.status(400).json({
        success: false,
        message: "Coupon code is required"
      });
    }

    const cleanCode = code.toString().trim().toUpperCase();
    const coupon = await Coupon.findOne({ code: cleanCode });

    if (!coupon) {
      return res.status(404).json({
        success: false,
        message: "Invalid coupon code"
      });
    }

    let cart = await Cart.findOne({ userId });
    if (!cart || cart.items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Your cart is empty"
      });
    }

    // Refresh subtotal
    cart.totalPrice = cart.items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.price), 0);

    const calculation = calculateCouponDiscount(coupon, cart.totalPrice, userId);
    if (!calculation.valid) {
      return res.status(400).json({
        success: false,
        message: calculation.message
      });
    }

    cart.appliedCoupon = {
      code: coupon.code,
      discountType: coupon.discountType,
      discountValue: coupon.discountValue,
      discountAmount: calculation.discountAmount,
    };
    cart.couponDiscount = calculation.discountAmount;

    await cart.save();
    await cart.populate('items.productId');

    const finalAmount = Math.max(0, +(cart.totalPrice - cart.couponDiscount).toFixed(2));

    return res.status(200).json({
      success: true,
      message: `Coupon '${coupon.code}' applied successfully!`,
      appliedCoupon: cart.appliedCoupon,
      subtotal: cart.totalPrice,
      discountAmount: cart.couponDiscount,
      finalAmount,
      cart
    });
  } catch (error) {
    console.error("Apply Cart Coupon Error:", error);
    return res.status(500).json({
      success: false,
      message: "Error applying coupon to cart",
      error: error.message
    });
  }
};

// User: Remove coupon from Cart (#5)
export const removeCartCoupon = async (req, res) => {
  try {
    const userId = req.user._id;
    const cart = await Cart.findOne({ userId });

    if (!cart) {
      return res.status(404).json({
        success: false,
        message: "Cart not found"
      });
    }

    cart.appliedCoupon = { code: null, discountType: null, discountValue: 0, discountAmount: 0 };
    cart.couponDiscount = 0;

    await cart.save();
    await cart.populate('items.productId');

    const finalAmount = cart.totalPrice;

    return res.status(200).json({
      success: true,
      message: "Coupon removed from cart",
      subtotal: cart.totalPrice,
      finalAmount,
      cart
    });
  } catch (error) {
    console.error("Remove Cart Coupon Error:", error);
    return res.status(500).json({
      success: false,
      message: "Error removing coupon from cart",
      error: error.message
    });
  }
};

