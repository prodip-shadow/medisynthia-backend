import mongoose from 'mongoose';
import crypto from 'crypto';
import { Cart } from '../models/cartModel.js';
import { Order } from '../models/orderModel.js';
import { User } from '../models/userModel.js';
import { Products } from '../models/productModel.js';
import { Prescription } from '../models/prescriptionModel.js';
import { Coupon } from '../models/couponModel.js';
import { calculateCouponDiscount, claimCouponUsage, rollbackCouponUsage as rollbackCouponUsageAtomic } from './couponController.js';
import { calculateBuyingHistoryDiscount } from '../utils/buyingHistoryDiscountHelper.js';
import { broadcastLiveNotification } from '../socketHandlers/chatHandler.js';
import { generateInvoiceHtml } from '../utils/invoiceHelper.js';
import { dispatchToDeliveryApp, handleDeliveryWebhook, SUPPORTED_CARRIERS } from '../utils/deliveryAppHelper.js';
import { initiateSslSession } from './paymentController.js';
import { sendOrderConfirmationEmail } from '../email/orderConfirmationMail.js';
import { normalizePhone } from '../utils/phoneHelper.js';

const maskOtpInInstruction = (value) => {
  if (typeof value !== 'string') return value;
  return value
    .replace(/(Verify Delivery OTP\s*\()[^)]+(\))/gi, '$1******$2')
    .replace(/(\bOTP\s*[:#-]?\s*)\d{4,8}/gi, '$1******')
    .replace(/(\(OTP\s+)[^)]+(\))/gi, '$1******$2')
    .replace(/\b\d{6}\b/g, '******');
};

const stripOtpFields = (value) => {
  if (Array.isArray(value)) {
    return value.map(stripOtpFields);
  }
  if (
    value &&
    typeof value === 'object' &&
    !(value instanceof Date) &&
    !(value instanceof mongoose.Types.ObjectId) &&
    value._bsontype !== 'ObjectId' &&
    !Buffer.isBuffer(value)
  ) {
    const plain = typeof value.toObject === 'function' ? value.toObject() : value;
    const result = {};
    for (const [key, val] of Object.entries(plain)) {
      if (key === 'otp' || key === 'delivery_otp' || key === 'deliveryOtp') {
        continue;
      }
      if (
        (key === 'special_instruction' || key === 'note' || key === 'customNotes' || key === 'courierNotes' || key === 'deliveryNotes') &&
        typeof val === 'string'
      ) {
        result[key] = maskOtpInInstruction(val);
      } else {
        result[key] = stripOtpFields(val);
      }
    }
    return result;
  }
  return value;
};

const sanitizeAdminOrder = (order) => {
  const raw = typeof order.toObject === 'function' ? order.toObject() : { ...order };
  const hasOtp = Boolean(raw.deliveryOtp);
  const safeOrder = stripOtpFields(raw);
  safeOrder.deliveryOtpRequired = hasOtp;
  return safeOrder;
};

const validatePrescriptionForOrder = async ({
  requiresPrescription,
  prescriptionId,
  userId = null,
  guestPhone = null,
  allowPendingGuest = false,
  currentOrderId = null,
}) => {
  if (!requiresPrescription) {
    return {
      valid: true,
      prescriptionId: null,
      isPendingVerification: false,
    };
  }
  if (!prescriptionId || !mongoose.Types.ObjectId.isValid(prescriptionId)) {
    return { valid: false, status: 400, message: "Prescription is required for one or more medicines in your order" };
  }
  const prescription = await Prescription.findById(prescriptionId);
  if (!prescription) {
    return { valid: false, status: 400, message: "An approved prescription is required for one or more medicines in your order" };
  }

  if (!userId) {
    if (prescription.userId) {
      return { valid: false, status: 400, message: "Please upload a guest prescription for this order" };
    }
    if (
      prescription.usedByOrderId &&
      (!currentOrderId || prescription.usedByOrderId.toString() !== currentOrderId.toString())
    ) {
      return { valid: false, status: 400, message: "This prescription has already been used for another order" };
    }
    const normalizedRxPhone = normalizePhone(prescription.guestPhone);
    const normalizedGuestPhone = normalizePhone(guestPhone);
    if (!normalizedRxPhone || !normalizedGuestPhone || normalizedRxPhone !== normalizedGuestPhone) {
      return { valid: false, status: 400, message: "Prescription phone number does not match guest phone number" };
    }
    if (prescription.status === 'Rejected') {
      return { valid: false, status: 400, message: "This prescription has been rejected. Please upload a valid prescription." };
    }
    if (prescription.status === 'Pending') {
      if (allowPendingGuest) {
        return { valid: true, prescriptionId: prescription._id, isPendingVerification: true };
      }
      return { valid: false, status: 400, message: "An approved prescription is required for one or more medicines in your order" };
    }
    // Registered-user prescriptions are intentionally reusable for chronic/repeat medications;
  // ownership (prescription.userId === userId) and Approved status are enforced below.
  if (prescription.status !== 'Approved') {
      return { valid: false, status: 400, message: "An approved prescription is required for one or more medicines in your order" };
    }
    return { valid: true, prescriptionId: prescription._id, isPendingVerification: false };
  }

  // Registered-user prescriptions are intentionally reusable for chronic/repeat medications;
  // ownership (prescription.userId === userId) and Approved status are enforced below.
  if (prescription.status !== 'Approved') {
    return { valid: false, status: 400, message: "An approved prescription is required for one or more medicines in your order" };
  }
  if (prescription.userId?.toString() !== userId.toString()) {
    return { valid: false, status: 400, message: "Prescription is required for one or more medicines in your order" };
  }
  return { valid: true, prescriptionId: prescription._id, isPendingVerification: false };
};

const restoreStock = async (items = []) => {
  for (const item of items) {
    const qty = Number(item.quantity);
    if (!item.productId || !Number.isInteger(qty) || qty < 1) continue;
    try {
      await Products.findByIdAndUpdate(item.productId, { $inc: { stock: qty } });
    } catch (err) {
      console.error(`Warning: Failed to restore stock for product ${item.productId}:`, err.message);
    }
  }
};

const decrementStockAtomically = async (orderItems = []) => {
  const decremented = [];
  for (const item of orderItems) {
    const updated = await Products.findOneAndUpdate(
      { _id: item.productId, stock: { $gte: item.quantity } },
      { $inc: { stock: -item.quantity } },
      { new: true }
    );
    if (!updated) {
      await restoreStock(decremented);
      return { ok: false, message: `Insufficient stock for ${item.name || "product"}` };
    }
    decremented.push(item);
  }
  return { ok: true, decremented };
};

const replaceOrderStock = async (oldItems = [], newItems = []) => {
  const deltaMap = new Map();
  const nameMap = new Map();

  for (const item of oldItems) {
    const pid = (item.productId?._id || item.productId)?.toString();
    const qty = Number(item.quantity);
    if (!pid || !Number.isInteger(qty) || qty < 1) continue;
    deltaMap.set(pid, (deltaMap.get(pid) || 0) - qty);
    if (item.name) nameMap.set(pid, item.name);
  }

  for (const item of newItems) {
    const pid = (item.productId?._id || item.productId)?.toString();
    const qty = Number(item.quantity);
    if (!pid || !Number.isInteger(qty) || qty < 1) continue;
    deltaMap.set(pid, (deltaMap.get(pid) || 0) + qty);
    if (item.name) nameMap.set(pid, item.name);
  }

  const decremented = [];
  for (const [prodId, delta] of deltaMap.entries()) {
    if (delta > 0) {
      const updated = await Products.findOneAndUpdate(
        { _id: prodId, stock: { $gte: delta } },
        { $inc: { stock: -delta } },
        { new: true }
      );
      if (!updated) {
        for (const prev of decremented) {
          await Products.findByIdAndUpdate(prev.prodId, { $inc: { stock: prev.delta } });
        }
        return { ok: false, message: `Insufficient stock for ${nameMap.get(prodId) || "product"}` };
      }
      decremented.push({ prodId, delta });
    }
  }

  for (const [prodId, delta] of deltaMap.entries()) {
    if (delta < 0) {
      await Products.findByIdAndUpdate(prodId, { $inc: { stock: -delta } });
    }
  }

  return { ok: true };
};

const rollbackCouponUsage = async (couponCode, orderId) => {
  if (!couponCode) return;
  try {
    await rollbackCouponUsageAtomic({ code: couponCode, orderId });
  } catch (couponErr) {
    console.error("Warning: Error rolling back coupon usage:", couponErr.message);
  }
};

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
      shippingAddress,
      paymentMethod,
      items,
      prescriptionId,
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
        ? cart.items.filter(ci => {
            const ciProdId = (ci.productId?._id || ci.productId)?.toString();
            return requestedIds.includes(ci._id.toString()) || (ciProdId && requestedIds.includes(ciProdId));
          })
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
    let requiresPrescription = false;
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

      if (prod.isAvailable === false || (prod.approvalStatus && prod.approvalStatus !== "approved")) {
        return res.status(400).json({
          success: false,
          message: `Product '${prod.productName || "Unknown"}' is not available for ordering`,
        });
      }

      if (prod.isCallForPrice) {
        return res.status(400).json({
          success: false,
          message: `Product '${prod.productName || "Unknown"}' is marked as 'Call for Price' and cannot be ordered online. Please call customer support.`,
          callForPriceHint: prod.callForPriceHint || "Please call for price and availability: +8801XXXXXXXXX"
        });
      }

      if (prod.expiryDate && new Date(prod.expiryDate) <= new Date()) {
        return res.status(400).json({
          success: false,
          message: `${prod.productName} has expired and cannot be ordered`,
        });
      }

      const qty = Number(item.quantity);
      if (!Number.isInteger(qty) || qty < 1) {
        return res.status(400).json({
          success: false,
          message: "Each item must have a positive integer quantity"
        });
      }

      if (prod.prescriptionRequired) {
        requiresPrescription = true;
      }

      const price = computeEffectivePrice(prod);

      orderItems.push({
        productId: prod._id,
        quantity: qty,
        price,
        name: prod.productName || "Unnamed Product",
        image: prod.productImgUrl || ""
      });

      totalAmount += price * qty;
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

    const rxCheck = await validatePrescriptionForOrder({
      requiresPrescription,
      prescriptionId,
      userId,
    });
    if (!rxCheck.valid) {
      return res.status(rxCheck.status).json({
        success: false,
        message: rxCheck.message,
      });
    }

    const validatedPrescriptionId = requiresPrescription ? rxCheck.prescriptionId : null;

    const stockResult = await decrementStockAtomically(orderItems);
    if (!stockResult.ok) {
      return res.status(400).json({
        success: false,
        message: stockResult.message,
      });
    }

    let order;
    try {
      order = await Order.create({
        orderId: undefined,
        userId,
        items: orderItems,
        prescriptionId: validatedPrescriptionId,
        subtotal,
        coupon: appliedCouponData,
        couponDiscount,
        loyaltyDiscount,
        deliveryCharge,
        totalAmount: finalTotalAmount,
        shippingAddress: normalizedAddress,
        paymentMethod
      });
    } catch (createErr) {
      await restoreStock(orderItems);
      throw createErr;
    }

    if (requiresPrescription && validatedPrescriptionId) {
      await Prescription.findByIdAndUpdate(validatedPrescriptionId, { usedByOrderId: order._id });
    }

    // Record coupon usage if applied
    if (couponDoc && couponDiscount > 0) {
      const claimedCoupon = await claimCouponUsage({
        code: couponDoc.code,
        userId,
        orderId: order.orderId,
      });
      if (!claimedCoupon) {
        await Order.findByIdAndDelete(order._id);
        await restoreStock(orderItems);
        if (requiresPrescription && validatedPrescriptionId) {
          await Prescription.findOneAndUpdate(
            { _id: validatedPrescriptionId, usedByOrderId: order._id },
            { $set: { usedByOrderId: null } }
          );
        }
        return res.status(400).json({
          success: false,
          message: "Coupon usage limit reached",
        });
      }
    }

    let paymentUrl = null;
    if (paymentMethod === 'sslcommerz' && !rxCheck.isPendingVerification) {
      try {
        const sslRes = await initiateSslSession(order, {
          name: req.user.username || req.user.name,
          email: req.user.email,
          phone: req.user.phone
        });
        paymentUrl = sslRes.gatewayUrl;
      } catch (sslErr) {
        console.error("SSLCommerz initiation error:", sslErr);
        // Roll back the created order, stock, and coupon so the user's cart stays intact and can be retried
        try {
          await Order.findByIdAndDelete(order._id);
          await restoreStock(orderItems);
          if (requiresPrescription && validatedPrescriptionId) {
            await Prescription.findOneAndUpdate(
              { _id: validatedPrescriptionId, usedByOrderId: order._id },
              { $set: { usedByOrderId: null } }
            );
          }
          if (couponDoc && couponDiscount > 0) {
            await rollbackCouponUsage(couponDoc.code, order.orderId);
          }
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
      .populate("userId", "username email phone");

    // Trigger Live Push Notification to Admin for New Order (#20)
    try {
      await broadcastLiveNotification({
        recipientRole: "admin",
        title: "New Order Received",
        message: `New Order #${order.orderId} placed for BDT ${finalTotalAmount}`,
        type: "new_order",
        link: `/order/${order.orderId}`,
        metadata: { orderId: order.orderId, totalAmount: finalTotalAmount }
      });
    } catch (notifErr) {
      console.error("Live notification error on order creation:", notifErr);
    }

    if (req.user?.email) {
      sendOrderConfirmationEmail({
        to: req.user.email,
        customerName: req.user.username || req.user.name,
        orderId: order.orderId,
        items: orderItems,
        totalAmount: finalTotalAmount,
        paymentMethod,
        shippingAddress: normalizedAddress,
        deliveryOtp: order.deliveryOtp,
      }).catch((emailErr) => {
        console.error("Warning: Failed to send order confirmation email:", emailErr.message);
      });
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

    if (!req.admin) {
      const ownerId = order.userId ? (order.userId._id || order.userId).toString() : null;
      if (!req.user || !req.user._id || !ownerId || ownerId !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: "Access denied: you do not have permission to view this order"
        });
      }
    }

    const safeOrder = req.admin ? sanitizeAdminOrder(order) : order.toObject();
    if (order.prescriptionId) {
      const rx = await Prescription.findById(order.prescriptionId).select('status').lean();
      safeOrder.prescriptionVerificationStatus = rx?.status || order.prescriptionVerificationStatus || null;
    } else {
      safeOrder.prescriptionVerificationStatus = order.prescriptionVerificationStatus || null;
    }

    res.status(200).json({
      success: true,
      order: safeOrder
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error fetching order",
      error: error.message
    });
  }
};

// Public safe order tracking summary (strips deliveryOtp and full PII)
export const trackOrder = async (req, res) => {
  try {
    const { orderId } = req.params;
    const isObjectId = mongoose.Types.ObjectId.isValid(orderId);
    const query = isObjectId ? { $or: [{ orderId }, { _id: orderId }] } : { orderId };

    const order = await Order.findOne(query).select(
      'orderId orderStatus paymentStatus paymentMethod prescriptionId prescriptionVerificationStatus deliveryPartner carrier trackingNumber items.name items.quantity items.price createdAt updatedAt'
    );

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found"
      });
    }

    let prescriptionVerificationStatus = order.prescriptionVerificationStatus || null;
    if (order.prescriptionId) {
      const rx = await Prescription.findById(order.prescriptionId).select('status').lean();
      if (rx?.status) {
        prescriptionVerificationStatus = rx.status;
      }
    }

    return res.status(200).json({
      success: true,
      order: {
        orderId: order.orderId,
        orderStatus: order.orderStatus,
        deliveryStatus: order.deliveryPartner?.deliveryStatus || null,
        paymentStatus: order.paymentStatus,
        paymentMethod: order.paymentMethod,
        prescriptionVerificationStatus,
        carrier: order.carrier || order.deliveryPartner?.carrier || null,
        trackingNumber: order.trackingNumber || order.deliveryPartner?.trackingCode || null,
        estimatedDeliveryDate: order.deliveryPartner?.estimatedDeliveryDate || null,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        items: (order.items || []).map((item) => ({
          name: item.name,
          quantity: item.quantity,
          price: item.price,
        })),
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error tracking order",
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

    const wasCancelled = order.orderStatus === 'Cancelled';

    if (wasCancelled && orderStatus && orderStatus !== 'Cancelled') {
      return res.status(400).json({
        success: false,
        message: "Cannot change status of a cancelled order",
      });
    }

    const statusesRequiringApprovedRx = ['Confirmed', 'Processing', 'Shipped', 'Delivered'];
    if (orderStatus && statusesRequiringApprovedRx.includes(orderStatus) && order.prescriptionId) {
      const rx = await Prescription.findById(order.prescriptionId);
      if (!rx || rx.status !== 'Approved') {
        return res.status(400).json({
          success: false,
          message: "Prescription must be approved before advancing this order status",
        });
      }
    }

    // If trying to set status to Delivered, require matching OTP if provided or enforce OTP check
    if (orderStatus === 'Delivered') {
      if (order.paymentMethod !== 'cash_on_delivery' && order.paymentStatus !== 'completed') {
        return res.status(400).json({
          success: false,
          message: "Cannot mark unpaid online order as Delivered before payment completion"
        });
      }
      if (!otp) {
        return res.status(400).json({
          success: false,
          message: "Delivery OTP is required to set status to Delivered."
        });
      }
      if (!order.deliveryOtp || order.deliveryOtp !== otp.toString().trim()) {
        return res.status(400).json({
          success: false,
          message: "Invalid Delivery OTP! Confirmation failed."
        });
      }
      if (order.paymentMethod === 'cash_on_delivery') {
        order.paymentStatus = 'completed';
      }
      order.deliveryDate = new Date();
    }

    let updatedOrder = order;
    if (orderStatus === 'Cancelled') {
      const updateSet = { orderStatus: 'Cancelled' };
      if (trackingNumber) updateSet.trackingNumber = trackingNumber;
      if (carrier) updateSet.carrier = carrier;

      const prevOrder = await Order.findOneAndUpdate(
        { _id: order._id, orderStatus: { $ne: 'Cancelled' } },
        { $set: updateSet },
        { new: false }
      );

      if (prevOrder) {
        await restoreStock(prevOrder.items);
        const couponCode = prevOrder.coupon?.code || prevOrder.couponCode;
        if (couponCode && prevOrder.couponDiscount > 0) {
          await rollbackCouponUsage(couponCode, prevOrder.orderId);
        }
        if (prevOrder.prescriptionId) {
          await Prescription.findOneAndUpdate(
            { _id: prevOrder.prescriptionId, usedByOrderId: prevOrder._id },
            { $set: { usedByOrderId: null } }
          );
        }
      }
      updatedOrder = await Order.findById(order._id);
    } else {
      if (orderStatus) order.orderStatus = orderStatus;
      if (trackingNumber) order.trackingNumber = trackingNumber;
      if (carrier) order.carrier = carrier;
      await order.save();
    }

    // Trigger Live Push Notification to User for Order Status Update (#20)
    try {
      await broadcastLiveNotification({
        recipientId: updatedOrder.userId,
        recipientRole: "user",
        title: "Order Status Updated",
        message: `Your order #${updatedOrder.orderId} status has been updated to '${updatedOrder.orderStatus}'.`,
        type: "order_status",
        link: `/order/${updatedOrder.orderId}`,
        metadata: { orderId: updatedOrder.orderId, orderStatus: updatedOrder.orderStatus }
      });
    } catch (notifErr) {
      console.error("Live notification error on status update:", notifErr);
    }

    res.status(200).json({
      success: true,
      message: "Order status updated",
      order: sanitizeAdminOrder(updatedOrder)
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

    if (order.orderStatus === 'Cancelled') {
      return res.status(400).json({
        success: false,
        message: "Cannot confirm delivery for a cancelled order"
      });
    }

    if (order.orderStatus === 'Delivered') {
      return res.status(400).json({
        success: false,
        message: "Order is already marked as Delivered"
      });
    }

    if (order.paymentMethod !== 'cash_on_delivery' && order.paymentStatus !== 'completed') {
      return res.status(400).json({
        success: false,
        message: "Cannot confirm delivery for an unpaid online order before payment completion"
      });
    }

    if (order.prescriptionId) {
      const rx = await Prescription.findById(order.prescriptionId);
      if (!rx || rx.status !== 'Approved') {
        return res.status(400).json({
          success: false,
          message: "Prescription must be approved before delivery"
        });
      }
    }

    if (order.deliveryOtp !== otp.toString().trim()) {
      return res.status(400).json({
        success: false,
        message: "Invalid Delivery OTP! Delivery cannot be confirmed."
      });
    }

    order.orderStatus = 'Delivered';
    if (order.paymentMethod === 'cash_on_delivery') {
      order.paymentStatus = 'completed';
    }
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
      order: sanitizeAdminOrder(order)
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error confirming delivery",
      error: error.message
    });
  }
};

const verifyDeliverySecret = (req, headerNames = ['x-webhook-secret', 'x-api-key']) => {
  const webhookSecret = process.env.DELIVERY_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return { ok: false, status: 503, message: "Delivery webhook secret is not configured" };
  }
  const providedSecret = headerNames
    .map((name) => req.headers[name])
    .find((val) => val !== undefined && val !== '')
    ?.toString() || '';
  const expectedBuf = Buffer.from(webhookSecret, 'utf8');
  const providedBuf = Buffer.from(providedSecret, 'utf8');
  if (!providedSecret || expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return { ok: false, status: 401, message: "Unauthorized delivery request" };
  }
  return { ok: true };
};

// Delivery partner/rider endpoint to confirm delivery with OTP (#9, #23)
export const confirmDeliveryByRider = async (req, res) => {
  try {
    if (!req.admin) {
      const authCheck = verifyDeliverySecret(req, ['x-rider-secret', 'x-webhook-secret', 'x-api-key']);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ success: false, message: authCheck.message });
      }
    }
    const { orderId, otp, carrier, trackingNumber } = req.body;
    if (!orderId || !otp) {
      return res.status(400).json({ success: false, message: "Order ID and Delivery OTP are required" });
    }

    const order = await Order.findOne({ orderId });
    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    if (order.orderStatus === 'Cancelled') {
      return res.status(400).json({ success: false, message: "Cannot confirm delivery for a cancelled order" });
    }

    if (order.orderStatus === 'Delivered') {
      return res.status(400).json({ success: false, message: "Order is already marked as Delivered" });
    }

    if (order.prescriptionId) {
      const rx = await Prescription.findById(order.prescriptionId);
      if (!rx || rx.status !== 'Approved') {
        return res.status(400).json({ success: false, message: "Prescription must be approved before delivery" });
      }
    }

    if (!order.deliveryOtp) {
      return res.status(400).json({ success: false, message: "Delivery OTP is not configured for this order" });
    }

    if (order.deliveryOtp !== otp.toString().trim()) {
      return res.status(400).json({ success: false, message: "Invalid Delivery OTP code! Confirmation failed." });
    }

    if (order.paymentMethod !== 'cash_on_delivery' && order.paymentStatus !== 'completed') {
      return res.status(400).json({ success: false, message: "Online payment must be completed before confirming delivery" });
    }

    order.orderStatus = 'Delivered';
    if (order.paymentMethod === 'cash_on_delivery') {
      order.paymentStatus = 'completed';
    }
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
      order: sanitizeAdminOrder(order)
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

    if (!order.userId) {
      return res.status(403).json({
        success: false,
        message: "Guest orders cannot be modified via this endpoint"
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

    if (["Shipped", "Delivered"].includes(order.orderStatus)) {
      return res.status(400).json({
        success: false,
        message: `Cannot cancel an order that is already ${order.orderStatus}`
      });
    }

    const prevOrder = await Order.findOneAndUpdate(
      { _id: order._id, orderStatus: { $nin: ["Cancelled", "Shipped", "Delivered"] } },
      { $set: { orderStatus: "Cancelled" } },
      { new: false }
    );

    if (!prevOrder) {
      return res.status(400).json({
        success: false,
        message: "Order is already cancelled or cannot be cancelled"
      });
    }

    await restoreStock(prevOrder.items);

    // Roll back coupon usage if coupon was applied (#5)
    const couponCode = prevOrder.coupon?.code || prevOrder.couponCode;
    if (couponCode && prevOrder.couponDiscount > 0) {
      await rollbackCouponUsage(couponCode, prevOrder.orderId);
    }

    if (prevOrder.prescriptionId) {
      await Prescription.findOneAndUpdate(
        { _id: prevOrder.prescriptionId, usedByOrderId: prevOrder._id },
        { $set: { usedByOrderId: null } }
      );
    }

    const updatedOrder = await Order.findById(order._id);

    res.status(200).json({
      success: true,
      message: "Order cancelled successfully",
      order: updatedOrder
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
    const { userId, items, shippingAddress, paymentMethod, couponCode, prescriptionId } = req.body;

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
    let requiresPrescription = false;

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
      const qty = Number(quantity);

      if (!Number.isInteger(qty) || qty < 1) {
        return res.status(400).json({
          success: false,
          message: 'Each item must have a positive integer quantity'
        });
      }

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

      if (prod.expiryDate && new Date(prod.expiryDate) <= new Date()) {
        return res.status(400).json({
          success: false,
          message: `${prod.productName} has expired and cannot be ordered`,
        });
      }

      if (prod.prescriptionRequired) {
        requiresPrescription = true;
      }

      const price = computeEffectivePrice(prod);

      orderItems.push({
        productId,
        quantity: qty,
        price,
        name: prod.productName || 'Unnamed Product',
        image: prod.productImgUrl || ''
      });

      totalAmount += price * qty;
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

    const rxCheck = await validatePrescriptionForOrder({
      requiresPrescription,
      prescriptionId,
      userId,
    });
    if (!rxCheck.valid) {
      return res.status(rxCheck.status).json({
        success: false,
        message: rxCheck.message,
      });
    }

    const stockResult = await decrementStockAtomically(orderItems);
    if (!stockResult.ok) {
      return res.status(400).json({
        success: false,
        message: stockResult.message,
      });
    }

    // Add delivery charge
    const deliveryCharge = 120;
    const discountedSubtotal = Math.max(0, +(subtotal - couponDiscount).toFixed(2));
    const finalTotalAmount = +(discountedSubtotal + deliveryCharge).toFixed(2);

    const order = new Order({
      orderId: `ORD${Date.now().toString().slice(-6)}${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      userId,
      items: orderItems,
      prescriptionId: rxCheck.prescriptionId,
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

    try {
      await order.save();
    } catch (saveErr) {
      await restoreStock(orderItems);
      throw saveErr;
    }

    // Record coupon usage if applied
    if (couponDoc && couponDiscount > 0) {
      const claimedCoupon = await claimCouponUsage({
        code: couponDoc.code,
        userId,
        orderId: order.orderId,
      });
      if (!claimedCoupon) {
        await Order.findByIdAndDelete(order._id);
        await restoreStock(orderItems);
        return res.status(400).json({
          success: false,
          message: "Coupon usage limit reached",
        });
      }
    }

    const populatedOrder = await Order.findById(order._id)
      .populate('userId', 'username email')
      .populate('items.productId', 'name price');

    res.status(201).json({
      success: true,
      message: 'Order created successfully for customer',
      order: sanitizeAdminOrder(populatedOrder)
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
      .populate('userId', 'username email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    // Get total count for pagination info
    const totalOrders = await Order.countDocuments();
    const safeOrders = orders.map(sanitizeAdminOrder);

    res.status(200).json({
      success: true,
      orders: safeOrders,
      page,
      totalPages: Math.ceil(totalOrders / limit),
      totalOrders,
      count: safeOrders.length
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
    const safeOrders = orders.map(sanitizeAdminOrder);

    res.status(200).json({
      success: true,
      orders: safeOrders,
      count: safeOrders.length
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
const computeProductEffectivePrice = (product) => {
  if (!product || product.isCallForPrice) return 0;
  const price = Number(product.productPrice) || 0;
  const prodDisc = Number(product.discountPercentage) || 0;
  const subDisc = Number(product.subCategory?.discountPercentage) || 0;
  const catDisc = Number(product.category?.discountPercentage) || 0;
  const applied = prodDisc || subDisc || catDisc;
  return +(price * (1 - applied / 100)).toFixed(2);
};

const buildValidatedOrderItems = async (rawItems) => {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { errorStatus: 400, errorMessage: "Order must have at least one item" };
  }

  let subtotal = 0;
  let requiresPrescription = false;
  const validatedItems = [];

  for (const item of rawItems) {
    const qty = Number(item?.quantity);
    if (!Number.isInteger(qty) || qty < 1) {
      return { errorStatus: 400, errorMessage: "Each item must have a positive integer quantity" };
    }

    const prodId = item?.productId?._id || item?.productId || item?._id;
    if (!prodId || !mongoose.Types.ObjectId.isValid(prodId)) {
      return { errorStatus: 400, errorMessage: "Invalid product ID in order items" };
    }

    const product = await Products.findById(prodId)
      .populate("category")
      .populate("subCategory");

    if (!product) {
      return { errorStatus: 404, errorMessage: `Product with ID ${prodId} not found` };
    }

    if (product.isAvailable === false || (product.approvalStatus && product.approvalStatus !== "approved")) {
      return {
        errorStatus: 400,
        errorMessage: `Product '${product.productName || prodId}' is not available for ordering`,
      };
    }

    if (product.isCallForPrice) {
      return {
        errorStatus: 400,
        errorMessage: `Product '${product.productName || prodId}' is marked as 'Call for Price' and cannot be ordered directly`,
      };
    }

    if (product.expiryDate && new Date(product.expiryDate) <= new Date()) {
      return {
        errorStatus: 400,
        errorMessage: `${product.productName || prodId} has expired and cannot be ordered`,
      };
    }

    if (product.prescriptionRequired) {
      requiresPrescription = true;
    }

    const price = computeProductEffectivePrice(product);
    validatedItems.push({
      productId: product._id,
      quantity: qty,
      price,
      name: product.productName || "Unnamed Product",
      image: product.productImgUrl || "",
    });
    subtotal = +(subtotal + price * qty).toFixed(2);
  }

  return { validatedItems, subtotal, requiresPrescription };
};

const recalculateOrderTotals = async (order, newSubtotal) => {
  let couponDiscount = 0;
  if (order.coupon?.code) {
    const couponDoc = await Coupon.findOne({ code: order.coupon.code });
    if (couponDoc) {
      const calc = calculateCouponDiscount(couponDoc, newSubtotal, order.userId || null);
      if (calc.valid) {
        couponDiscount = calc.discountAmount;
        order.coupon.discountAmount = calc.discountAmount;
      } else {
        order.coupon.discountAmount = 0;
      }
    } else {
      order.coupon.discountAmount = 0;
    }
  }

  let loyaltyDiscount = 0;
  if (order.userId) {
    try {
      const loyaltyInfo = await calculateBuyingHistoryDiscount(order.userId, newSubtotal);
      if (loyaltyInfo && loyaltyInfo.discountAmount > 0) {
        loyaltyDiscount = loyaltyInfo.discountAmount;
      }
    } catch (loyaltyErr) {
      console.warn("Could not recalculate loyalty discount:", loyaltyErr.message);
    }
  }

  const deliveryCharge = order.deliveryCharge !== undefined ? Number(order.deliveryCharge) : 120;
  order.subtotal = newSubtotal;
  order.couponDiscount = couponDiscount;
  order.loyaltyDiscount = loyaltyDiscount;
  order.totalAmount = +(Math.max(0, newSubtotal - couponDiscount - loyaltyDiscount) + deliveryCharge).toFixed(2);
};

export const updateOrderItems = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { items } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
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

    // Verify user authorization
    if (!order.userId || order.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        message: "Access denied"
      });
    }

    // Check if order is in a state that allows editing
    if (order.paymentStatus === "completed") {
      return res.status(400).json({
        success: false,
        message: "Cannot modify items on a paid order"
      });
    }

    if (order.orderStatus !== "Pending") {
      return res.status(400).json({
        success: false,
        message: `Cannot modify order items for ${order.orderStatus} orders`
      });
    }

    const { errorStatus, errorMessage, validatedItems, subtotal, requiresPrescription } = await buildValidatedOrderItems(items);
    if (errorStatus) {
      return res.status(errorStatus).json({
        success: false,
        message: errorMessage,
      });
    }

    if (requiresPrescription) {
      const rxCheck = await validatePrescriptionForOrder({
        requiresPrescription: true,
        prescriptionId: req.body?.prescriptionId || order.prescriptionId,
        userId: order.userId || null,
        guestPhone: order.guestInfo?.phone || null,
        allowPendingGuest: false,
        currentOrderId: order._id,
      });
      if (!rxCheck.valid) {
        return res.status(rxCheck.status).json({
          success: false,
          message: rxCheck.message,
        });
      }
      order.prescriptionId = rxCheck.prescriptionId;
    } else if (order.prescriptionId) {
      await Prescription.findOneAndUpdate(
        { _id: order.prescriptionId, usedByOrderId: order._id },
        { $set: { usedByOrderId: null } }
      );
      order.prescriptionId = null;
      order.prescriptionVerificationStatus = undefined;
    }

    const stockUpdate = await replaceOrderStock(order.items, validatedItems);
    if (!stockUpdate.ok) {
      return res.status(400).json({
        success: false,
        message: stockUpdate.message,
      });
    }

    order.items = validatedItems;
    await recalculateOrderTotals(order, subtotal);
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
    if (!order.userId) {
      return res.status(403).json({
        success: false,
        message: "Guest orders cannot be modified via this endpoint"
      });
    }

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

    if (order.paymentStatus === "completed") {
      return res.status(400).json({
        success: false,
        message: "Cannot modify a paid order"
      });
    }

    if (order.orderStatus !== "Pending") {
      return res.status(400).json({
        success: false,
        message: `Cannot modify order with status ${order.orderStatus}`
      });
    }

    // Update shippingAddress or paymentMethod
    if (updates.shippingAddress) order.shippingAddress = updates.shippingAddress;
    if (updates.paymentMethod) order.paymentMethod = updates.paymentMethod;

    // Update items if provided
    if (updates.items !== undefined) {
      const { errorStatus, errorMessage, validatedItems, subtotal, requiresPrescription } = await buildValidatedOrderItems(updates.items);
      if (errorStatus) {
        return res.status(errorStatus).json({
          success: false,
          message: errorMessage
        });
      }
      if (requiresPrescription) {
        const rxCheck = await validatePrescriptionForOrder({
          requiresPrescription: true,
          prescriptionId: updates.prescriptionId || order.prescriptionId,
          userId: order.userId || null,
          guestPhone: order.guestInfo?.phone || null,
          allowPendingGuest: false,
          currentOrderId: order._id,
        });
        if (!rxCheck.valid) {
          return res.status(rxCheck.status).json({
            success: false,
            message: rxCheck.message,
          });
        }
        order.prescriptionId = rxCheck.prescriptionId;
      } else if (order.prescriptionId) {
        await Prescription.findOneAndUpdate(
          { _id: order.prescriptionId, usedByOrderId: order._id },
          { $set: { usedByOrderId: null } }
        );
        order.prescriptionId = null;
        order.prescriptionVerificationStatus = undefined;
      }
      const stockUpdate = await replaceOrderStock(order.items, validatedItems);
      if (!stockUpdate.ok) {
        return res.status(400).json({
          success: false,
          message: stockUpdate.message
        });
      }
      order.items = validatedItems;
      await recalculateOrderTotals(order, subtotal);
    }

    await order.save();

    // Optionally populate before sending response
    const updatedOrder = await Order.findById(order._id)
      .populate("items.productId", "productName productImgUrl productPrice")
      .populate("userId", "username email");

    res.status(200).json({
      success: true,
      message: "Order updated successfully",
      order: sanitizeAdminOrder(updatedOrder)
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

    if (order.orderStatus === "Cancelled") {
      return res.status(400).json({
        success: false,
        message: "Cannot modify a cancelled order"
      });
    }

    if (order.orderStatus === "Delivered" && ["paid", "completed"].includes(order.paymentStatus)) {
      return res.status(400).json({
        success: false,
        message: "Cannot modify a delivered and paid order"
      });
    }

    // Update shippingAddress or paymentMethod
    if (updates.shippingAddress) order.shippingAddress = updates.shippingAddress;
    if (updates.paymentMethod) order.paymentMethod = updates.paymentMethod;

    // Update items if provided
    if (updates.items !== undefined) {
      const { errorStatus, errorMessage, validatedItems, subtotal, requiresPrescription } = await buildValidatedOrderItems(updates.items);
      if (errorStatus) {
        return res.status(errorStatus).json({
          success: false,
          message: errorMessage
        });
      }
      if (requiresPrescription) {
        const rxCheck = await validatePrescriptionForOrder({
          requiresPrescription: true,
          prescriptionId: updates.prescriptionId || order.prescriptionId,
          userId: order.userId || null,
          guestPhone: order.guestInfo?.phone || null,
          allowPendingGuest: Boolean(order.isGuestOrder || !order.userId),
          currentOrderId: order._id,
        });
        if (!rxCheck.valid) {
          return res.status(rxCheck.status).json({
            success: false,
            message: rxCheck.message,
          });
        }
        order.prescriptionId = rxCheck.prescriptionId;
      } else if (order.prescriptionId) {
        await Prescription.findOneAndUpdate(
          { _id: order.prescriptionId, usedByOrderId: order._id },
          { $set: { usedByOrderId: null } }
        );
        order.prescriptionId = null;
        order.prescriptionVerificationStatus = undefined;
      }
      const stockUpdate = await replaceOrderStock(order.items, validatedItems);
      if (!stockUpdate.ok) {
        return res.status(400).json({
          success: false,
          message: stockUpdate.message
        });
      }
      order.items = validatedItems;
      await recalculateOrderTotals(order, subtotal);
    }

    await order.save();

    // Optionally populate before sending response
    const updatedOrder = await Order.findById(order._id)
      .populate("items.productId", "productName productImgUrl productPrice")
      .populate("userId", "username email");

    res.status(200).json({
      success: true,
      message: "Order updated successfully",
      order: sanitizeAdminOrder(updatedOrder)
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

    if (order.orderStatus !== "Cancelled") {
      await restoreStock(order.items);
      if (order.coupon && order.coupon.code && order.couponDiscount > 0) {
        await rollbackCouponUsage(order.coupon.code, order.orderId);
      }
    }

    if (order.prescriptionId) {
      await Prescription.findOneAndUpdate(
        { _id: order.prescriptionId, usedByOrderId: order._id },
        { $set: { usedByOrderId: null } }
      );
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
      prescriptionId,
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
    let requiresPrescription = false;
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

      if (prod.isAvailable === false || (prod.approvalStatus && prod.approvalStatus !== "approved")) {
        return res.status(400).json({
          success: false,
          message: `Product '${prod.productName || prodId}' is not available for ordering`,
        });
      }

      if (prod.isCallForPrice) {
        return res.status(400).json({
          success: false,
          message: `Product '${prod.productName}' is marked as 'Call for Price' and cannot be ordered directly. Please call hotline.`,
          callForPriceHint: prod.callForPriceHint || "Please call for price: +8801XXXXXXXXX",
        });
      }

      if (prod.expiryDate && new Date(prod.expiryDate) <= new Date()) {
        return res.status(400).json({
          success: false,
          message: `${prod.productName} has expired and cannot be ordered`,
        });
      }

      const qty = Number(item.quantity);
      if (!Number.isInteger(qty) || qty < 1) {
        return res.status(400).json({
          success: false,
          message: "Each item must have a positive integer quantity",
        });
      }

      if (prod.prescriptionRequired) {
        requiresPrescription = true;
      }

      const price = computeEffectivePrice(prod);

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

    const guestIdentifier = normalizePhone(guestInfo.phone) || guestInfo.phone.trim();
    if (couponCode) {
      const cleanCode = couponCode.toString().trim().toUpperCase();
      couponDoc = await Coupon.findOne({ code: cleanCode });
      if (couponDoc) {
        const calc = calculateCouponDiscount(couponDoc, subtotal, null, guestIdentifier);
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

    const rxCheck = await validatePrescriptionForOrder({
      requiresPrescription,
      prescriptionId,
      userId: null,
      guestPhone: guestInfo?.phone,
      allowPendingGuest: true,
    });
    if (!rxCheck.valid) {
      return res.status(rxCheck.status).json({
        success: false,
        message: rxCheck.message,
      });
    }

    const validatedPrescriptionId = requiresPrescription ? rxCheck.prescriptionId : null;

    const stockResult = await decrementStockAtomically(orderItems);
    if (!stockResult.ok) {
      return res.status(400).json({
        success: false,
        message: stockResult.message,
      });
    }

    let order;
    try {
      order = await Order.create({
        orderId: undefined,
        userId: null,
        isGuestOrder: true,
        guestInfo: {
          name: guestInfo.name.trim(),
          email: guestInfo.email ? guestInfo.email.trim() : "",
          phone: guestInfo.phone.trim(),
        },
        items: orderItems,
        prescriptionId: validatedPrescriptionId,
        subtotal,
        coupon: appliedCouponData,
        couponDiscount,
        deliveryCharge,
        totalAmount: finalTotalAmount,
        shippingAddress: normalizedAddress,
        paymentMethod,
      });
    } catch (createErr) {
      await restoreStock(orderItems);
      throw createErr;
    }

    if (requiresPrescription && validatedPrescriptionId) {
      const claimedRx = await Prescription.findOneAndUpdate(
        { _id: validatedPrescriptionId, usedByOrderId: null },
        { $set: { usedByOrderId: order._id } },
        { new: true }
      );
      if (!claimedRx) {
        await Order.findByIdAndDelete(order._id);
        await restoreStock(orderItems);
        return res.status(400).json({
          success: false,
          message: "This prescription has already been used for another order",
        });
      }
    }

    if (couponDoc && couponDiscount > 0) {
      const claimedCoupon = await claimCouponUsage({
        code: couponDoc.code,
        userId: null,
        guestIdentifier,
        orderId: order.orderId,
      });
      if (!claimedCoupon) {
        await Order.findByIdAndDelete(order._id);
        await restoreStock(orderItems);
        if (requiresPrescription && validatedPrescriptionId) {
          await Prescription.findOneAndUpdate(
            { _id: validatedPrescriptionId, usedByOrderId: order._id },
            { $set: { usedByOrderId: null } }
          );
        }
        return res.status(400).json({
          success: false,
          message: "Coupon usage limit reached",
        });
      }
    }

    let paymentUrl = null;
    if (paymentMethod === 'sslcommerz' && !rxCheck.isPendingVerification) {
      try {
        const sslRes = await initiateSslSession(order, guestInfo);
        paymentUrl = sslRes.gatewayUrl;
      } catch (sslErr) {
        console.error("SSLCommerz initiation error in guest order:", sslErr);
        try {
          await Order.findByIdAndDelete(order._id);
          await restoreStock(orderItems);
          if (requiresPrescription && validatedPrescriptionId) {
            await Prescription.findOneAndUpdate(
              { _id: validatedPrescriptionId, usedByOrderId: order._id },
              { $set: { usedByOrderId: null } }
            );
          }
          if (couponDoc && couponDiscount > 0) {
            await rollbackCouponUsage(couponDoc.code, order.orderId);
          }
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
        link: `/order/${order.orderId}`,
        metadata: { orderId: order.orderId, totalAmount: finalTotalAmount, isGuest: true },
      });
    } catch (notifErr) {
      console.error("Live notification error on guest order creation:", notifErr);
    }

    if (guestInfo?.email) {
      sendOrderConfirmationEmail({
        to: guestInfo.email,
        customerName: guestInfo.name,
        orderId: order.orderId,
        items: orderItems,
        totalAmount: finalTotalAmount,
        paymentMethod,
        shippingAddress: normalizedAddress,
        deliveryOtp: order.deliveryOtp,
      }).catch((emailErr) => {
        console.error("Warning: Failed to send guest order confirmation email:", emailErr.message);
      });
    }

    if (rxCheck.isPendingVerification) {
      return res.status(201).json({
        success: true,
        requiresPrescriptionVerification: true,
        message: "Order placed! Your prescription is pending pharmacist verification before payment and dispatch.",
        order,
        paymentUrl: null,
      });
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

    if (!req.admin) {
      if (order.userId) {
        const ownerId = (order.userId._id || order.userId).toString();
        if (!req.user || !req.user._id) {
          return res.status(401).json({
            success: false,
            message: "Authentication required to view this invoice",
          });
        }
        if (ownerId !== req.user._id.toString()) {
          return res.status(403).json({
            success: false,
            message: "Access denied: you do not own this order",
          });
        }
      } else {
        const providedPhone = normalizePhone(req.query.phone || req.headers['x-order-phone']);
        const orderPhone = normalizePhone(order.guestInfo?.phone);
        if (!providedPhone || !orderPhone || providedPhone !== orderPhone) {
          return res.status(403).json({
            success: false,
            message: "Phone verification required to access guest order invoice",
          });
        }
      }
    }

    const invoiceHtml = generateInvoiceHtml(order);

    if (format === 'html') {
      res.setHeader('Content-Type', 'text/html');
      return res.status(200).send(invoiceHtml);
    }

    const safeOrder = sanitizeAdminOrder(order);

    return res.status(200).json({
      success: true,
      orderId: order.orderId,
      order: safeOrder,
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

    if (['Delivered', 'Cancelled'].includes(order.orderStatus)) {
      return res.status(400).json({
        success: false,
        message: `Cannot dispatch a ${order.orderStatus.toLowerCase()} order to delivery app`,
      });
    }

    if (order.prescriptionId) {
      const rx = await Prescription.findById(order.prescriptionId);
      if (!rx || rx.status !== 'Approved') {
        return res.status(400).json({
          success: false,
          message: "Prescription must be approved before dispatching this order",
        });
      }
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
      dispatchResult: stripOtpFields(dispatchResult),
      order: sanitizeAdminOrder(order),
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
    const authCheck = verifyDeliverySecret(req, ['x-webhook-secret', 'x-api-key']);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({
        success: false,
        message: authCheck.message,
      });
    }

    const result = await handleDeliveryWebhook(req.body);
    if (result && result.success === false) {
      return res.status(result.status || 400).json(result);
    }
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
        deliveryAddress: order.shippingAddress
          ? {
              city: order.shippingAddress.city || '',
              state: order.shippingAddress.state || '',
              country: order.shippingAddress.country || 'Bangladesh',
            }
          : null,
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

export const getAdminOrderStats = async (req, res) => {
  try {
    const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
    const nowDhaka = new Date(Date.now() + DHAKA_OFFSET_MS);
    nowDhaka.setUTCHours(0, 0, 0, 0);
    nowDhaka.setUTCDate(nowDhaka.getUTCDate() - 6);
    const sevenDaysAgo = new Date(nowDhaka.getTime() - DHAKA_OFFSET_MS);

    const [summaryAgg, dailySalesAgg] = await Promise.all([
      Order.aggregate([
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            totalRevenue: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $ne: ['$orderStatus', 'Cancelled'] },
                      { $in: ['$paymentStatus', ['completed', 'paid']] },
                    ],
                  },
                  { $ifNull: ['$totalAmount', 0] },
                  0,
                ],
              },
            },
          },
        },
      ]),
      Order.aggregate([
        {
          $match: {
            createdAt: { $gte: sevenDaysAgo },
            orderStatus: { $ne: 'Cancelled' },
          },
        },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Dhaka' } },
            sales: {
              $sum: {
                $cond: [
                  { $in: ['$paymentStatus', ['completed', 'paid']] },
                  { $ifNull: ['$totalAmount', 0] },
                  0,
                ],
              },
            },
            orders: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),
    ]);

    const summary = summaryAgg[0] || { totalOrders: 0, totalRevenue: 0 };

    return res.status(200).json({
      success: true,
      stats: {
        totalOrders: summary.totalOrders,
        totalRevenue: +Number(summary.totalRevenue || 0).toFixed(2),
        dailySales: dailySalesAgg.map((entry) => ({
          date: entry._id,
          sales: +Number(entry.sales || 0).toFixed(2),
          orders: entry.orders,
        })),
      },
    });
  } catch (error) {
    console.error('Error fetching admin order stats:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch admin order stats',
      error: error.message,
    });
  }
};


