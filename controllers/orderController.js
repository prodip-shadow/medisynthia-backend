import mongoose from 'mongoose';
import { Cart } from '../models/cartModel.js';
import { Order } from '../models/orderModel.js';
import { User } from '../models/userModel.js';
import { Products } from '../models/productModel.js';
import { Coupon } from '../models/couponModel.js';
import { calculateCouponDiscount } from './couponController.js';
import { calculateBuyingHistoryDiscount } from '../utils/buyingHistoryDiscountHelper.js';
import { broadcastLiveNotification } from '../socketHandlers/chatHandler.js';
import { generateInvoiceHtml } from '../utils/invoiceHelper.js';
import { dispatchToDeliveryApp, handleDeliveryWebhook, SUPPORTED_CARRIERS } from '../utils/deliveryAppHelper.js';
import { initiateSslSession } from './paymentController.js';

// Create new order
export const createOrder = async (req, res) => {
  try {
    if (!req.user || !req.user._id) {
      return res.status(401).json({
        success: false,
        message: "User authentication failed"
      });
    }

    const userId = req.user._id;
    const {
      orderId,
      shippingAddress,
      paymentMethod,
      items,
    } = req.body;

    // Validate required fields
    if (!shippingAddress) {
      return res.status(400).json({
        success: false,
        message: "Shipping address is required"
      });
    }

    if (!paymentMethod) {
      return res.status(400).json({
        success: false,
        message: "Payment method is required"
      });
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Order items are required"
      });
    }

    // Validate address fields
    if (!shippingAddress.street || !shippingAddress.city || !shippingAddress.state) {
      return res.status(400).json({
        success: false,
        message: "Address must include street, city, and state"
      });
    }

    // collect either the cart item _id or its productId, whichever is present
    const requestedIds = items
      .map(item => item._id?.toString() || item.productId?.toString())
      .filter(Boolean);

    
    

    /* ======================================================
       2️⃣ CART CHECKOUT (FULL / PARTIAL)
    ====================================================== */
    const cart = await Cart.findOne({ userId }).populate("items.productId");

    if (!cart || cart.items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Cart is empty"
      });
    }

    const checkoutItems =
      requestedIds.length > 0
        ? cart.items.filter(ci =>
            requestedIds.includes(ci._id.toString()) ||
            requestedIds.includes(ci.productId.toString())
          )
        : cart.items;

    if (checkoutItems.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Selected items not found in cart"
      });
    }

    // Validate all selected items have required data
    const itemsWithMissingData = items.filter(item => 
      !item.productId && !item._id
    );
    if (itemsWithMissingData.length > 0) {
      return res.status(400).json({
        success: false,
        message: "Some items are missing product ID"
      });
    }

    const computeEffectivePrice = (p) => {
      if (!p) return 0;

      const price = Number(p.productPrice) || 0;
      const prodDisc = Number(p.discountPercentage) || 0;
      const subDisc = p.subCategory && p.subCategory.discountPercentage
        ? Number(p.subCategory.discountPercentage)
        : 0;
      const catDisc = p.category && p.category.discountPercentage
        ? Number(p.category.discountPercentage)
        : 0;

      const applied = prodDisc || subDisc || catDisc;
      return +(price * (1 - applied / 100)).toFixed(2);
    };

    let totalAmount = 0;
    const orderItems = [];

    for (const item of checkoutItems) {
      let prod = item.productId;

      // Check if product exists and has populated category/subCategory
      if (!prod || (!prod.category && !prod.subCategory)) {
        prod = await Products.findById(prod._id || prod)
          .populate("category")
          .populate("subCategory");

        // If product not found in database, skip this item
        if (!prod) {
          console.error(`Product not found: ${item.productId || item._id}`);
          continue;
        }
      }

      if (prod.isCallForPrice) {
        return res.status(400).json({
          success: false,
          message: `Product '${prod.productName || "Unknown"}' is marked as 'Call for Price' and cannot be ordered online. Please call customer support.`,
          callForPriceHint: prod.callForPriceHint || "Please call for price and availability: +8801XXXXXXXXX"
        });
      }

      const price = computeEffectivePrice(prod);

      orderItems.push({
        productId: prod._id,
        quantity: item.quantity,
        price,
        name: prod.productName || "Unnamed Product",
        image: prod.productImgUrl || ""
      });

      totalAmount += price * item.quantity;
    }

    // Subtotal of items
    const subtotal = totalAmount;

    // Process coupon code if provided in request or already applied in cart (#5)
    let couponDiscount = 0;
    let appliedCouponData = { code: null, discountAmount: 0, discountType: null, discountValue: 0 };
    let couponDoc = null;

    const couponCodeToApply = req.body.couponCode || cart.appliedCoupon?.code;
    if (couponCodeToApply) {
      const cleanCode = couponCodeToApply.toString().trim().toUpperCase();
      couponDoc = await Coupon.findOne({ code: cleanCode });
      if (couponDoc) {
        const calc = calculateCouponDiscount(couponDoc, subtotal, userId);
        if (calc.valid) {
          couponDiscount = calc.discountAmount;
          appliedCouponData = {
            code: couponDoc.code,
            discountAmount: calc.discountAmount,
            discountType: couponDoc.discountType,
            discountValue: couponDoc.discountValue,
          };
        } else if (req.body.couponCode) {
          return res.status(400).json({
            success: false,
            message: calc.message,
          });
        }
      } else if (req.body.couponCode) {
        return res.status(404).json({
          success: false,
          message: `Coupon code '${couponCodeToApply}' not found`,
        });
      }
    }

    // Calculate buying history loyalty discount (#19)
    let loyaltyDiscount = 0;
    try {
      const loyaltyInfo = await calculateBuyingHistoryDiscount(userId, subtotal);
      if (loyaltyInfo && loyaltyInfo.discountAmount > 0) {
        loyaltyDiscount = loyaltyInfo.discountAmount;
      }
    } catch (loyaltyErr) {
      console.warn("Could not calculate loyalty discount:", loyaltyErr.message);
    }

    // Add delivery charge
    const deliveryCharge = 120;
    const discountedSubtotal = Math.max(0, +(subtotal - couponDiscount - loyaltyDiscount).toFixed(2));
    const finalTotalAmount = +(discountedSubtotal + deliveryCharge).toFixed(2);

    // Normalize address object (handle both zipCode and postalCode)
    const normalizedAddress = {
      street: shippingAddress.street?.trim() || "",
      city: shippingAddress.city?.trim() || "",
      state: shippingAddress.state?.trim() || "",
      zipCode: (shippingAddress.zipCode || shippingAddress.postalCode || "").toString().trim(),
      country: shippingAddress.country || "Bangladesh"
    };

    // Validate order items are not empty
    if (orderItems.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Order must contain at least one item"
      });
    }

    // Check if order with same ID already exists (prevent duplicates)
    if (orderId) {
      const existingOrder = await Order.findOne({ orderId });
      if (existingOrder) {
        return res.status(409).json({
          success: false,
          message: "Order with this ID already exists. Please use a unique order ID."
        });
      }
    }

    const order = await Order.create({
      orderId: orderId || undefined,
      userId,
      items: orderItems,
      subtotal,
      coupon: appliedCouponData,
      couponDiscount,
      loyaltyDiscount,
      deliveryCharge,
      totalAmount: finalTotalAmount,
      shippingAddress: normalizedAddress,
      paymentMethod
    });

    // Record coupon usage if applied
    if (couponDoc && couponDiscount > 0) {
      try {
        couponDoc.usedCount += 1;
        couponDoc.usedBy.push({
          userId,
          orderId: order.orderId,
          usedAt: new Date(),
        });
        await couponDoc.save();
      } catch (couponSaveErr) {
        console.error("Warning: Error updating coupon usage:", couponSaveErr.message);
      }
    }

    let paymentUrl = null;
    if (paymentMethod === 'sslcommerz') {
      try {
        const sslRes = await initiateSslSession(order, {
          name: req.user.name,
          email: req.user.email,
          phone: req.user.phone
        });
        paymentUrl = sslRes.gatewayUrl;
      } catch (sslErr) {
        console.error("SSLCommerz initiation error:", sslErr);
        // Roll back the created order so the user's cart stays intact and can be retried
        try {
          await Order.findByIdAndDelete(order._id);
        } catch (rollbackErr) {
          console.error("Failed to rollback order after SSLCommerz error:", rollbackErr.message);
        }
        return res.status(sslErr.statusCode || 500).json({
          success: false,
          gatewayDown: Boolean(sslErr.isGatewayDown),
          message: sslErr.isGatewayDown
            ? sslErr.message
            : `Failed to initialize SSLCommerz gateway: ${sslErr.message}`
        });
      }
    }

    /* ======================================================
       3️⃣ REMOVE ONLY CHECKED-OUT ITEMS
    ====================================================== */
    // Remove items from cart only after order & payment session succeed
    try {
      if (checkoutItems.length > 0) {
        const checkedOutIds = checkoutItems.map(item => item._id.toString());
        cart.items = cart.items.filter(
          item => !checkedOutIds.includes(item._id.toString())
        );
        if (cart.items.length === 0) {
          cart.appliedCoupon = { code: null, discountType: null, discountValue: 0, discountAmount: 0 };
          cart.couponDiscount = 0;
        }
        cart.markModified("items");
        await cart.save();
      }
    } catch (cartError) {
      console.error("Warning: Error removing items from cart:", cartError.message);
    }

    const populatedOrder = await Order.findById(order._id)
      .populate("items.productId", "productName productImgUrl")
      .populate("userId", "name email phone");

    // Trigger Live Push Notification to Admin for New Order (#20)
    try {
      await broadcastLiveNotification({
        recipientRole: "admin",
        title: "New Order Received",
        message: `New Order #${order.orderId} placed for BDT ${finalTotalAmount}`,
        type: "new_order",
        link: `/admin/order/${order._id}`,
        metadata: { orderId: order.orderId, totalAmount: finalTotalAmount }
      });
    } catch (notifErr) {
      console.error("Live notification error on order creation:", notifErr);
    }

    return res.status(201).json({
      success: true,
      message: paymentUrl ? "Order created. Redirecting to payment..." : "Order created successfully",
      order: populatedOrder,
      paymentUrl,
      remainingCartItems: cart.items
    });

  } catch (error) {
    console.error("Error in createOrder:", error);
    
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "This order ID already exists. Please use a unique ID."
      });
    }
    
    res.status(500).json({
      success: false,
      message: error.message || "Failed to create order"
    });
  }
};

// Get user's orders
export const getUserOrders = async (req, res) => {
  try {
    const orders = await Order.find({ userId: req.user._id })
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      orders,
      count: orders.length
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error fetching orders",
      error: error.message
    });
  }
};
// Get order by ID
export const getOrderById = async (req, res) => {
  try {
    const { orderId, id } = req.params;
    const searchId = orderId || id;

    const isObjectId = mongoose.Types.ObjectId.isValid(searchId);
    const query = isObjectId ? { $or: [{ orderId: searchId }, { _id: searchId }] } : { orderId: searchId };

    const order = await Order.findOne(query)
      .populate({
        path: "items.productId",
        select: "productName productImgUrl productPrice storeOwner",
        populate: {
          path: "storeOwner",
          select: "storeName ownerName phone storeAddress sellerType",
        },
      })
      .populate("userId", "username name email phone")
      .sort({ createdAt: -1 });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found"
      });
    }

    res.status(200).json({
      success: true,
      order
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error fetching order",
      error: error.message
    });
  }
};


// Update order status (admin only)
export const updateOrderStatus = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { orderStatus, trackingNumber, carrier, otp } = req.body;

    const order = await Order.findOne({ orderId });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found"
      });
    }

    // If trying to set status to Delivered, require matching OTP if provided or enforce OTP check
    if (orderStatus === 'Delivered') {
      if (!otp) {
        return res.status(400).json({
          success: false,
          message: "Delivery OTP is required to set status to Delivered."
        });
      }
      if (order.deliveryOtp && order.deliveryOtp !== otp.toString().trim()) {
        return res.status(400).json({
          success: false,
          message: "Invalid Delivery OTP! Confirmation failed."
        });
      }
      order.paymentStatus = 'completed';
      order.deliveryDate = new Date();
    }

    if (orderStatus) order.orderStatus = orderStatus;
    if (trackingNumber) order.trackingNumber = trackingNumber;
    if (carrier) order.carrier = carrier;

    await order.save();

    // Trigger Live Push Notification to User for Order Status Update (#20)
    try {
      await broadcastLiveNotification({
        recipientId: order.userId,
        recipientRole: "user",
        title: "Order Status Updated",
        message: `Your order #${order.orderId} status has been updated to '${order.orderStatus}'.`,
        type: "order_status",
        link: `/order/${order.orderId}`,
        metadata: { orderId: order.orderId, orderStatus: order.orderStatus }
      });
    } catch (notifErr) {
      console.error("Live notification error on status update:", notifErr);
    }

    res.status(200).json({
      success: true,
      message: "Order status updated",
      order
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error updating order",
      error: error.message
    });
  }
};

// Confirm order delivery using Delivery OTP (#23)
export const confirmOrderDelivery = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { otp } = req.body;

    if (!otp) {
      return res.status(400).json({
        success: false,
        message: "Delivery OTP code is required"
      });
    }

    const order = await Order.findOne({ orderId });
    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found"
      });
    }

    if (order.orderStatus === 'Delivered') {
      return res.status(400).json({
        success: false,
        message: "Order is already marked as Delivered"
      });
    }

    if (order.deliveryOtp !== otp.toString().trim()) {
      return res.status(400).json({
        success: false,
        message: "Invalid Delivery OTP! Delivery cannot be confirmed."
      });
    }

    order.orderStatus = 'Delivered';
    order.paymentStatus = 'completed';
    order.deliveryDate = new Date();
    await order.save();

    try {
      await broadcastLiveNotification({
        recipientId: order.userId,
        recipientRole: "user",
        title: "Order Delivered!",
        message: `Your order #${order.orderId} has been successfully delivered and confirmed with OTP.`,
        type: "order_status",
        link: `/order/${order.orderId}`,
        metadata: { orderId: order.orderId, orderStatus: "Delivered" }
      });
    } catch (notifErr) {
      console.error("Live notification error on delivery confirmation:", notifErr);
    }

    res.status(200).json({
      success: true,
      message: "Delivery confirmed successfully via OTP",
      order
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error confirming delivery",
      error: error.message
    });
  }
};

// Delivery partner/rider endpoint to confirm delivery with OTP (#9, #23)
export const confirmDeliveryByRider = async (req, res) => {
  try {
    const { orderId, otp, carrier, trackingNumber } = req.body;
    if (!orderId || !otp) {
      return res.status(400).json({ success: false, message: "Order ID and Delivery OTP are required" });
    }

    const order = await Order.findOne({ orderId });
    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    if (order.orderStatus === 'Delivered') {
      return res.status(400).json({ success: false, message: "Order is already marked as Delivered" });
    }

    if (order.deliveryOtp !== otp.toString().trim()) {
      return res.status(400).json({ success: false, message: "Invalid Delivery OTP code! Confirmation failed." });
    }

    order.orderStatus = 'Delivered';
    order.paymentStatus = 'completed';
    order.deliveryDate = new Date();
    if (carrier) order.carrier = carrier;
    if (trackingNumber) order.trackingNumber = trackingNumber;
    await order.save();

    try {
      await broadcastLiveNotification({
        recipientId: order.userId,
        recipientRole: "user",
        title: "Order Delivered!",
        message: `Your order #${order.orderId} has been successfully delivered and confirmed with OTP.`,
        type: "order_status",
        link: `/order/${order.orderId}`,
        metadata: { orderId: order.orderId, orderStatus: "Delivered" }
      });
    } catch (notifErr) {
      console.error("Live notification error on rider delivery confirmation:", notifErr);
    }

    res.status(200).json({
      success: true,
      message: "Delivery confirmed successfully via OTP by delivery partner",
      order
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error confirming delivery by rider",
      error: error.message
    });
  }
};

// Cancel order
export const cancelOrder = async (req, res) => {
  try {
    const { orderId } = req.params;

    const order = await Order.findOne({ orderId });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found"
      });
    }

    if (order.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Access denied"
      });
    }

    if (order.orderStatus === "Cancelled") {
      return res.status(400).json({
        success: false,
        message: "Order is already cancelled"
      });
    }

    order.orderStatus = "Cancelled";
    await order.save();

    // Roll back coupon usage if coupon was applied (#5)
    if (order.coupon && order.coupon.code && order.couponDiscount > 0) {
      try {
        const coupon = await Coupon.findOne({ code: order.coupon.code });
        if (coupon) {
          coupon.usedCount = Math.max(0, coupon.usedCount - 1);
          if (Array.isArray(coupon.usedBy)) {
            coupon.usedBy = coupon.usedBy.filter(u => u.orderId !== order.orderId);
          }
          await coupon.save();
        }
      } catch (couponErr) {
        console.error("Warning: Error restoring coupon on cancellation:", couponErr.message);
      }
    }

    res.status(200).json({
      success: true,
      message: "Order cancelled successfully",
      order
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error cancelling order",
      error: error.message
    });
  }
};


// Admin creates order for a customer
export const createOrderForCustomer = async (req, res) => {
  try {
    const { userId, items, shippingAddress, paymentMethod, couponCode } = req.body;

    if (!userId || !items || !items.length || !shippingAddress || !paymentMethod) {
      return res.status(400).json({
        success: false,
        message: 'User ID, items, shipping address, and payment method are required'
      });
    }
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }
    const orderItems = [];
    let totalAmount = 0;

    // compute effective price helper
    const computeEffectivePrice = (p) => {
      if (p.isCallForPrice) return 0;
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

    for (const item of items) {
      const { productId, quantity } = item;

      const prod = await Products.findById(productId).populate('category').populate('subCategory');
      if (!prod) {
        return res.status(404).json({
          success: false,
          message: `Product with ID ${productId} not found`
        });
      }

      if (prod.isCallForPrice) {
        return res.status(400).json({
          success: false,
          message: `Product '${prod.productName || "Unknown"}' is marked as 'Call for Price'. Please set a regular price before creating an order.`,
          callForPriceHint: prod.callForPriceHint || "Please call for price and availability: +8801XXXXXXXXX"
        });
      }

      const price = computeEffectivePrice(prod);

      orderItems.push({
        productId,
        quantity,
        price,
        name: prod.productName || 'Unnamed Product',
        image: prod.productImgUrl || ''
      });

      totalAmount += price * quantity;
    }

    // Subtotal
    const subtotal = totalAmount;

    // Coupon discount logic
    let couponDiscount = 0;
    let appliedCouponData = { code: null, discountAmount: 0, discountType: null, discountValue: 0 };
    let couponDoc = null;

    if (couponCode) {
      const cleanCode = couponCode.toString().trim().toUpperCase();
      couponDoc = await Coupon.findOne({ code: cleanCode });
      if (couponDoc) {
        const calc = calculateCouponDiscount(couponDoc, subtotal, userId);
        if (calc.valid) {
          couponDiscount = calc.discountAmount;
          appliedCouponData = {
            code: couponDoc.code,
            discountAmount: calc.discountAmount,
            discountType: couponDoc.discountType,
            discountValue: couponDoc.discountValue,
          };
        } else {
          return res.status(400).json({
            success: false,
            message: calc.message,
          });
        }
      } else {
        return res.status(404).json({
          success: false,
          message: `Coupon code '${couponCode}' not found`,
        });
      }
    }

    // Add delivery charge
    const deliveryCharge = 120;
    const discountedSubtotal = Math.max(0, +(subtotal - couponDiscount).toFixed(2));
    const finalTotalAmount = +(discountedSubtotal + deliveryCharge).toFixed(2);

    const order = new Order({
      orderId: `ORD${Date.now()}${Math.random().toString(36).substr(2, 9).toUpperCase()}`,
      userId,
      items: orderItems,
      subtotal,
      coupon: appliedCouponData,
      couponDiscount,
      deliveryCharge,
      totalAmount: finalTotalAmount,
      shippingAddress,
      paymentMethod,
      orderStatus: 'Confirmed',
      paymentStatus: 'completed'
    });

    await order.save();

    // Record coupon usage if applied
    if (couponDoc && couponDiscount > 0) {
      try {
        couponDoc.usedCount += 1;
        couponDoc.usedBy.push({
          userId,
          orderId: order.orderId,
          usedAt: new Date(),
        });
        await couponDoc.save();
      } catch (couponErr) {
        console.error("Warning: Error updating coupon usage:", couponErr.message);
      }
    }

    const populatedOrder = await Order.findById(order._id)
      .populate('userId', 'name email')
      .populate('items.productId', 'name price');

    res.status(201).json({
      success: true,
      message: 'Order created successfully for customer',
      order: populatedOrder
    });

  } catch (error) {
    console.error('=== ERROR in createOrderForCustomer ===');
    console.error('Error message:', error.message);
    console.error('Error stack:', error.stack);
    res.status(500).json({
      success: false,
      message: 'Error creating order for customer',
      error: error.message
    });
  }
};

// get all orders - admin only (optional enhancement)
export const getAllOrders = async (req, res) => {
  try {
    // Get page and limit from query, set defaults if not provided
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    // Fetch orders with pagination
    const orders = await Order.find()
      .populate('userId', 'name email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    // Get total count for pagination info
    const totalOrders = await Order.countDocuments();

    res.status(200).json({
      success: true,
      orders,
      page,
      totalPages: Math.ceil(totalOrders / limit),
      totalOrders,
      count: orders.length
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error fetching orders',
      error: error.message
    });
  }
};

// Get orders by user ID - admin only
export const getOrdersByUserId = async (req, res) => {
  try {
    const { userId } = req.params;

    // Verify user exists
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    const orders = await Order.find({ userId })
      .populate('items.productId', 'productName productImgUrl')
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      orders,
      count: orders.length
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error fetching user orders',
      error: error.message
    });
  }
};

// Update order items (before shipment)
export const updateOrderItems = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { items } = req.body;

    if (!items || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Order must have at least one item"
      });
    }

    const order = await Order.findOne({ orderId });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found"
      });
    }

    // Check if order is in a state that allows editing
    if (["Shipped", "Delivered", "Cancelled"].includes(order.orderStatus)) {
      return res.status(400).json({
        success: false,
        message: `Cannot modify order items for ${order.orderStatus} orders`
      });
    }

    // Verify user authorization
    if (order.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Access denied"
      });
    }

    // Calculate new total amount
    let totalAmount = 0;
    const updatedItems = items.map(item => {
      totalAmount += item.price * item.quantity;
      return {
        _id: item._id,
        productId: item.productId,
        quantity: item.quantity,
        price: item.price,
        name: item.name,
        image: item.image
      };
    });

    order.items = updatedItems;
    order.subtotal = totalAmount;
    const deliveryCharge = order.deliveryCharge !== undefined ? order.deliveryCharge : 120;
    const finalAmount = +(Math.max(0, totalAmount - (order.couponDiscount || 0)) + deliveryCharge).toFixed(2);
    order.totalAmount = finalAmount;
    await order.save();

    res.status(200).json({
      success: true,
      message: "Order items updated successfully",
      order
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error updating order items",
      error: error.message
    });
  }
};

// Update shipping address (before shipment)
export const updateShippingAddress = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { shippingAddress } = req.body;

    if (!shippingAddress || !shippingAddress.street || !shippingAddress.city || !shippingAddress.state || !shippingAddress.zipCode || !shippingAddress.country) {
      return res.status(400).json({
        success: false,
        message: "All address fields are required"
      });
    }

    const order = await Order.findOne({ orderId });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found"
      });
    }

    // Check if order is in a state that allows editing
    if (["Shipped", "Delivered", "Cancelled"].includes(order.orderStatus)) {
      return res.status(400).json({
        success: false,
        message: `Cannot modify shipping address for ${order.orderStatus} orders`
      });
    }

    // Verify user authorization
    if (order.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Access denied"
      });
    }

    order.shippingAddress = shippingAddress;
    await order.save();

    res.status(200).json({
      success: true,
      message: "Shipping address updated successfully",
      order
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error updating shipping address",
      error: error.message
    });
  }
};

// Get order statuses - for admin dropdown
export const getOrderStatuses = async (req, res) => {
  try {
    res.status(200).json({
      success: true,
      statuses: ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered', 'Cancelled']
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error fetching statuses',
      error: error.message
    });
  }
};


export const updateOrderByUser = async (req, res) => {
  try {
    const { orderId } = req.params;
    const userId = req.user._id; // authenticated user
    const updates = req.body;

    // Find order belonging to the user
    const order = await Order.findOne({ orderId, userId }).populate("items.productId");

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found or access denied"
      });
    }

    // Allowed fields for user update
    const allowedFields = ["shippingAddress", "paymentMethod", "items"];

    // Update shippingAddress or paymentMethod
    if (updates.shippingAddress) order.shippingAddress = updates.shippingAddress;
    if (updates.paymentMethod) order.paymentMethod = updates.paymentMethod;

    // Update items if provided
    if (updates.items && Array.isArray(updates.items)) {
      let totalAmount = 0;
      const newItems = [];

      for (const item of updates.items) {
        const product = await Products.findById(item.productId)
          .populate("category")
          .populate("subCategory");

        if (!product) {
          return res.status(404).json({
            success: false,
            message: `Product with ID ${item.productId} not found`
          });
        }

        // Calculate effective price
        const price = (() => {
          const prodDisc = Number(product.discountPercentage) || 0;
          const subDisc = product.subCategory?.discountPercentage || 0;
          const catDisc = product.category?.discountPercentage || 0;
          const applied = prodDisc || subDisc || catDisc;
          return +(product.productPrice * (1 - applied / 100)).toFixed(2);
        })();

        newItems.push({
          productId: product._id,
          quantity: item.quantity,
          price,
          name: product.productName,
          image: product.productImgUrl || ""
        });

        totalAmount += price * item.quantity;
      }

      order.items = newItems;
      order.totalAmount = totalAmount;
    }

    await order.save();

    // Optionally populate before sending response
    const updatedOrder = await Order.findById(order._id)
      .populate("items.productId", "productName productImgUrl productPrice")
      .populate("userId", "name email");

    res.status(200).json({
      success: true,
      message: "Order updated successfully",
      order: updatedOrder
    });

  } catch (error) {
    console.error("Error updating order:", error);
    res.status(500).json({
      success: false,
      message: "Error updating order",
      error: error.message
    });
  }
};


export const updateOrderByAdmin = async (req, res) => {
  try {
    const { orderId, userId } = req.body;
    const updates = req.body;

    if (!orderId) {
      return res.status(400).json({
        success: false,
        message: "orderId is required in the body"
      });
    }

    // Find order (support registered user orders and guest orders)
    const query = { orderId };
    if (userId) {
      query.userId = userId;
    }
    const order = await Order.findOne(query).populate("items.productId");

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found or access denied"
      });
    }

    // Allowed fields for user update
    const allowedFields = ["shippingAddress", "paymentMethod", "items"];

    // Update shippingAddress or paymentMethod
    if (updates.shippingAddress) order.shippingAddress = updates.shippingAddress;
    if (updates.paymentMethod) order.paymentMethod = updates.paymentMethod;

    // Update items if provided
    if (updates.items && Array.isArray(updates.items)) {
      let totalAmount = 0;
      const newItems = [];

      for (const item of updates.items) {
        const product = await Products.findById(item.productId)
          .populate("category")
          .populate("subCategory");

        if (!product) {
          return res.status(404).json({
            success: false,
            message: `Product with ID ${item.productId} not found`
          });
        }

        // Calculate effective price
        const price = (() => {
          const prodDisc = Number(product.discountPercentage) || 0;
          const subDisc = product.subCategory?.discountPercentage || 0;
          const catDisc = product.category?.discountPercentage || 0;
          const applied = prodDisc || subDisc || catDisc;
          return +(product.productPrice * (1 - applied / 100)).toFixed(2);
        })();

        newItems.push({
          productId: product._id,
          quantity: item.quantity,
          price,
          name: product.productName,
          image: product.productImgUrl || ""
        });

        totalAmount += price * item.quantity;
      }

      order.items = newItems;
      order.totalAmount = totalAmount;
    }

    await order.save();

    // Optionally populate before sending response
    const updatedOrder = await Order.findById(order._id)
      .populate("items.productId", "productName productImgUrl productPrice")
      .populate("userId", "name email");

    res.status(200).json({
      success: true,
      message: "Order updated successfully",
      order: updatedOrder
    });

  } catch (error) {
    console.error("Error updating order:", error);
    res.status(500).json({
      success: false,
      message: "Error updating order",
      error: error.message
    });
  }
};

// Delete order (admin only)
export const deleteOrder = async (req, res) => {
  try {
    const { orderId } = req.params;

    const order = await Order.findOne({ orderId });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found"
      });
    }

    if (order.orderStatus !== "Cancelled" && order.coupon && order.coupon.code && order.couponDiscount > 0) {
      try {
        const coupon = await Coupon.findOne({ code: order.coupon.code });
        if (coupon) {
          coupon.usedCount = Math.max(0, coupon.usedCount - 1);
          if (Array.isArray(coupon.usedBy)) {
            coupon.usedBy = coupon.usedBy.filter(u => u.orderId !== order.orderId);
          }
          await coupon.save();
        }
      } catch (couponErr) {
        console.error("Warning: Error restoring coupon on deletion:", couponErr.message);
      }
    }

    await Order.deleteOne({ orderId });

    res.status(200).json({
      success: true,
      message: "Order deleted successfully"
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error deleting order",
      error: error.message
    });
  }
};

// Create order for Guest Users without requiring an account/login
export const createGuestOrder = async (req, res) => {
  try {
    const {
      guestInfo,
      shippingAddress,
      paymentMethod,
      items,
      couponCode,
    } = req.body;

    if (!guestInfo || !guestInfo.name || !guestInfo.phone) {
      return res.status(400).json({
        success: false,
        message: "Guest name and contact phone number are required",
      });
    }

    if (!shippingAddress || !shippingAddress.street || !shippingAddress.city || !shippingAddress.state) {
      return res.status(400).json({
        success: false,
        message: "Shipping address with street, city, and state is required",
      });
    }

    if (!paymentMethod) {
      return res.status(400).json({
        success: false,
        message: "Payment method is required",
      });
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Order items are required",
      });
    }

    const computeEffectivePrice = (p) => {
      if (!p) return 0;
      const price = Number(p.productPrice) || 0;
      const prodDisc = Number(p.discountPercentage) || 0;
      const subDisc = p.subCategory ? Number(p.subCategory.discountPercentage || 0) : 0;
      const catDisc = p.category ? Number(p.category.discountPercentage || 0) : 0;
      const applied = prodDisc || subDisc || catDisc;
      return +(price * (1 - applied / 100)).toFixed(2);
    };

    let subtotal = 0;
    const orderItems = [];

    for (const item of items) {
      const prodId = item.productId || item._id;
      if (!prodId) continue;

      const prod = await Products.findById(prodId).populate("category").populate("subCategory");

      if (!prod) {
        return res.status(404).json({
          success: false,
          message: `Product not found: ${prodId}`,
        });
      }

      if (prod.isCallForPrice) {
        return res.status(400).json({
          success: false,
          message: `Product '${prod.productName}' is marked as 'Call for Price' and cannot be ordered directly. Please call hotline.`,
          callForPriceHint: prod.callForPriceHint || "Please call for price: +8801XXXXXXXXX",
        });
      }

      const price = computeEffectivePrice(prod);
      const qty = Number(item.quantity) || 1;

      orderItems.push({
        productId: prod._id,
        quantity: qty,
        price,
        name: prod.productName || "Unnamed Product",
        image: prod.productImgUrl || "",
      });

      subtotal += price * qty;
    }

    if (orderItems.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Order must contain at least one valid item",
      });
    }

    // Process coupon code if provided
    let couponDiscount = 0;
    let appliedCouponData = { code: null, discountAmount: 0, discountType: null, discountValue: 0 };
    let couponDoc = null;

    if (couponCode) {
      const cleanCode = couponCode.toString().trim().toUpperCase();
      couponDoc = await Coupon.findOne({ code: cleanCode });
      if (couponDoc) {
        const calc = calculateCouponDiscount(couponDoc, subtotal, null);
        if (calc.valid) {
          couponDiscount = calc.discountAmount;
          appliedCouponData = {
            code: couponDoc.code,
            discountAmount: calc.discountAmount,
            discountType: couponDoc.discountType,
            discountValue: couponDoc.discountValue,
          };
        } else {
          return res.status(400).json({
            success: false,
            message: calc.message,
          });
        }
      } else {
        return res.status(404).json({
          success: false,
          message: `Coupon code '${couponCode}' not found`,
        });
      }
    }

    const deliveryCharge = 120;
    const discountedSubtotal = Math.max(0, +(subtotal - couponDiscount).toFixed(2));
    const finalTotalAmount = +(discountedSubtotal + deliveryCharge).toFixed(2);

    const normalizedAddress = {
      street: shippingAddress.street.trim(),
      city: shippingAddress.city.trim(),
      state: shippingAddress.state.trim(),
      zipCode: (shippingAddress.zipCode || shippingAddress.postalCode || "").toString().trim(),
      country: shippingAddress.country || "Bangladesh",
    };

    const order = await Order.create({
      orderId: req.body.orderId || undefined,
      userId: null,
      isGuestOrder: true,
      guestInfo: {
        name: guestInfo.name.trim(),
        email: guestInfo.email ? guestInfo.email.trim() : "",
        phone: guestInfo.phone.trim(),
      },
      items: orderItems,
      subtotal,
      coupon: appliedCouponData,
      couponDiscount,
      deliveryCharge,
      totalAmount: finalTotalAmount,
      shippingAddress: normalizedAddress,
      paymentMethod,
    });

    if (couponDoc && couponDiscount > 0) {
      try {
        couponDoc.usedCount += 1;
        couponDoc.usedBy.push({
          userId: null,
          orderId: order.orderId,
          usedAt: new Date(),
        });
        await couponDoc.save();
      } catch (couponErr) {
        console.error("Warning: Error updating coupon usage for guest order:", couponErr.message);
      }
    }

    let paymentUrl = null;
    if (paymentMethod === 'sslcommerz') {
      try {
        const sslRes = await initiateSslSession(order, guestInfo);
        paymentUrl = sslRes.gatewayUrl;
      } catch (sslErr) {
        console.error("SSLCommerz initiation error in guest order:", sslErr);
        try {
          await Order.findByIdAndDelete(order._id);
        } catch (rollbackErr) {
          console.error("Failed to rollback guest order after SSLCommerz error:", rollbackErr.message);
        }
        return res.status(sslErr.statusCode || 500).json({
          success: false,
          gatewayDown: Boolean(sslErr.isGatewayDown),
          message: sslErr.isGatewayDown
            ? sslErr.message
            : `Failed to initialize SSLCommerz gateway: ${sslErr.message}`
        });
      }
    }

    // Push notification to Admin for new guest order
    try {
      await broadcastLiveNotification({
        recipientRole: "admin",
        title: "New Guest Order Received",
        message: `New Guest Order #${order.orderId} placed by ${guestInfo.name} (${guestInfo.phone}) for BDT ${finalTotalAmount}`,
        type: "new_order",
        link: `/admin/order/${order._id}`,
        metadata: { orderId: order.orderId, totalAmount: finalTotalAmount, isGuest: true },
      });
    } catch (notifErr) {
      console.error("Live notification error on guest order creation:", notifErr);
    }

    return res.status(201).json({
      success: true,
      message: paymentUrl ? "Guest order created. Redirecting to payment..." : "Guest order created successfully",
      order,
      paymentUrl,
    });
  } catch (error) {
    console.error("Error creating guest order:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to create guest order",
      error: error.message,
    });
  }
};

// Generate and View Order Invoice
export const getOrderInvoice = async (req, res) => {
  try {
    const { orderId } = req.params;
    const format = req.query.format; // 'html' or json

    const order = await Order.findOne({ orderId })
      .populate("userId", "username name email phone")
      .populate("items.productId", "productName productImgUrl productPrice");

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const invoiceHtml = generateInvoiceHtml(order);

    if (format === 'html') {
      res.setHeader('Content-Type', 'text/html');
      return res.status(200).send(invoiceHtml);
    }

    return res.status(200).json({
      success: true,
      orderId: order.orderId,
      order,
      invoiceHtml,
    });
  } catch (error) {
    console.error("Error generating invoice:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to generate invoice",
      error: error.message,
    });
  }
};

/* ==========================================================================
   DELIVERY APP & COURIER PARTNER INTEGRATION CONTROLLERS (Criteria 9 & 23)
   ========================================================================== */

/**
 * Admin: Dispatch Order through Delivery App / Courier (#9)
 */
export const dispatchOrderToDeliveryApp = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { carrier, parcelWeight, customNotes, deliveryType } = req.body;

    const order = await Order.findOne({ orderId })
      .populate("userId", "username email phone");

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    if (order.orderStatus === 'Cancelled') {
      return res.status(400).json({
        success: false,
        message: "Cannot dispatch a cancelled order to delivery app",
      });
    }

    // Call delivery app service to pass delivery data
    const dispatchResult = await dispatchToDeliveryApp(order, {
      carrier,
      weight: parcelWeight,
      customNotes,
      deliveryType,
    });

    // Update order with delivery partner data
    order.carrier = dispatchResult.carrier;
    order.trackingNumber = dispatchResult.trackingCode;
    order.orderStatus = 'Shipped';
    order.deliveryPartner = {
      partnerName: dispatchResult.carrier,
      consignmentId: dispatchResult.consignmentId,
      trackingCode: dispatchResult.trackingCode,
      trackingUrl: dispatchResult.trackingUrl,
      deliveryStatus: 'dispatched',
      dispatchedAt: dispatchResult.dispatchedAt,
      estimatedDeliveryDate: dispatchResult.estimatedDeliveryDate,
      deliveryPayload: dispatchResult.deliveryPayload,
      deliveryAppResponse: dispatchResult.deliveryAppResponse,
      courierNotes: customNotes || '',
      weight: parcelWeight || 0.5,
    };
    if (dispatchResult.estimatedDeliveryDate) {
      order.deliveryDate = dispatchResult.estimatedDeliveryDate;
    }

    await order.save();

    // Broadcast live notification to customer
    try {
      if (order.userId?._id || order.userId) {
        await broadcastLiveNotification({
          recipientId: order.userId?._id || order.userId,
          recipientRole: "user",
          title: "Order Dispatched for Delivery! 🚚",
          message: `Your order #${order.orderId} has been handed over to ${dispatchResult.carrier}. Tracking Code: ${dispatchResult.trackingCode}`,
          type: "order_status",
          link: `/order/${order.orderId}`,
          metadata: {
            orderId: order.orderId,
            trackingNumber: dispatchResult.trackingCode,
            carrier: dispatchResult.carrier,
            orderStatus: "Shipped",
          },
        });
      }
    } catch (notifErr) {
      console.warn("Delivery notification notice:", notifErr.message);
    }

    return res.status(200).json({
      success: true,
      message: `Order #${order.orderId} delivery data passed to ${dispatchResult.carrier} successfully`,
      dispatchResult,
      order,
    });
  } catch (error) {
    console.error("Error dispatching to delivery app:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to dispatch order to delivery app",
      error: error.message,
    });
  }
};

/**
 * Get list of available delivery apps / carriers (#9)
 */
export const getDeliveryCarriers = async (req, res) => {
  return res.status(200).json({
    success: true,
    carriers: SUPPORTED_CARRIERS,
  });
};

/**
 * Public / Courier Webhook for automated status updates (#9)
 */
export const handleDeliveryAppWebhook = async (req, res) => {
  try {
    const result = await handleDeliveryWebhook(req.body);
    return res.status(200).json(result);
  } catch (error) {
    console.error("Delivery webhook error:", error);
    return res.status(400).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * Query real-time parcel delivery tracking details (#9)
 */
export const getParcelTracking = async (req, res) => {
  try {
    const { trackingCode } = req.params;
    const order = await Order.findOne({
      $or: [
        { trackingNumber: trackingCode },
        { 'deliveryPartner.trackingCode': trackingCode },
        { 'deliveryPartner.consignmentId': trackingCode },
        { orderId: trackingCode },
      ],
    })
      .select('orderId orderStatus carrier trackingNumber deliveryPartner deliveryDate deliveryOtp shippingAddress createdAt')
      .populate('userId', 'username phone');

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'No delivery consignment found for this tracking code',
      });
    }

    return res.status(200).json({
      success: true,
      consignment: {
        orderId: order.orderId,
        orderStatus: order.orderStatus,
        carrier: order.carrier || order.deliveryPartner?.partnerName || 'MediSynthia Rider Express',
        trackingCode: order.trackingNumber || order.deliveryPartner?.trackingCode,
        consignmentId: order.deliveryPartner?.consignmentId,
        trackingUrl: order.deliveryPartner?.trackingUrl,
        deliveryStatus: order.deliveryPartner?.deliveryStatus || 'dispatched',
        dispatchedAt: order.deliveryPartner?.dispatchedAt || order.createdAt,
        estimatedDeliveryDate: order.deliveryDate || order.deliveryPartner?.estimatedDeliveryDate,
        deliveryAddress: order.shippingAddress,
        deliveryOtpRequired: true,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve tracking details',
      error: error.message,
    });
  }
};


