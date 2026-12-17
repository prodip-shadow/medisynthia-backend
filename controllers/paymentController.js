import axios from 'axios';
import { Order } from '../models/orderModel.js';
import { Prescription } from '../models/prescriptionModel.js';
import { Products } from '../models/productModel.js';
import { User } from '../models/userModel.js';
import { Cart } from '../models/cartModel.js';
import { broadcastLiveNotification } from '../socketHandlers/chatHandler.js';
import { normalizePhone } from '../utils/phoneHelper.js';
import { rollbackCouponUsage } from './couponController.js';

const rollbackOrderOnPaymentFailure = async (order, paymentData = {}) => {
  if (!order?._id) return null;
  const prevOrder = await Order.findOneAndUpdate(
    {
      _id: order._id,
      paymentStatus: { $ne: 'completed' },
      orderStatus: { $ne: 'Cancelled' },
    },
    {
      $set: {
        paymentStatus: 'failed',
        orderStatus: 'Cancelled',
        paymentDetails: paymentData,
      },
    },
    { new: false }
  );

  if (!prevOrder) return null;

  for (const item of prevOrder.items || []) {
    const qty = Number(item.quantity);
    if (!item.productId || !Number.isInteger(qty) || qty < 1) continue;
    try {
      await Products.findByIdAndUpdate(item.productId, { $inc: { stock: qty } });
    } catch (stockErr) {
      console.error(`Warning: Failed to restore stock for product ${item.productId}:`, stockErr.message);
    }
  }

  if (prevOrder.prescriptionId) {
    try {
      await Prescription.findOneAndUpdate(
        { _id: prevOrder.prescriptionId, usedByOrderId: prevOrder._id },
        { $set: { usedByOrderId: null } }
      );
    } catch (rxErr) {
      console.error('Warning: Failed to release prescription on payment failure:', rxErr.message);
    }
  }

  const couponCode = prevOrder.coupon?.code || prevOrder.couponCode;
  if (couponCode) {
    try {
      await rollbackCouponUsage({ code: couponCode, orderId: prevOrder.orderId });
    } catch (couponErr) {
      console.error('Warning: Failed to rollback coupon usage on payment failure:', couponErr.message);
    }
  }

  return prevOrder;
};

// Helper function to initiate an SSLCommerz payment session
export const initiateSslSession = async (order, customerOverride = {}) => {
  if (order.prescriptionId) {
    const prescription = await Prescription.findById(order.prescriptionId);
    if (!prescription || prescription.status !== 'Approved') {
      const rxErr = new Error('Prescription must be approved before payment');
      rxErr.statusCode = 400;
      throw rxErr;
    }
  }

  const storeId = process.env.SSLCOMMERZ_STORE_ID;
  const storePasswd = process.env.SSLCOMMERZ_STORE_PASSWORD;
  const baseUrl = process.env.SSLCOMMERZ_BASE_URL || 'https://sandbox.sslcommerz.com';
  const backendUrl = process.env.BACKEND_URL || 'http://localhost:8080';

  if (!storeId || !storePasswd) {
    throw new Error('SSLCOMMERZ credentials (STORE_ID, STORE_PASSWORD) are not configured');
  }

  const cusName = customerOverride.name || order.guestInfo?.name || order.userId?.username || 'Valued Customer';
  const cusEmail = customerOverride.email || order.guestInfo?.email || order.userId?.email || 'customer@medisynthia.com';
  const cusPhone = customerOverride.phone || order.guestInfo?.phone || order.userId?.phone || '01700000000';
  const cusStreet = order.shippingAddress?.street || 'Dhaka';
  const cusCity = order.shippingAddress?.city || 'Dhaka';
  const cusState = order.shippingAddress?.state || 'Dhaka';
  const cusPostcode = order.shippingAddress?.zipCode || '1200';
  const cusCountry = order.shippingAddress?.country || 'Bangladesh';

  const productNames = (order.items || []).map(i => i.name).slice(0, 3).join(', ') || 'Medicine and Healthcare';

  const postData = new URLSearchParams();
  postData.append('store_id', storeId);
  postData.append('store_passwd', storePasswd);
  postData.append('total_amount', Number(order.totalAmount).toFixed(2));
  postData.append('currency', 'BDT');
  postData.append('tran_id', order.orderId);
  postData.append('success_url', `${backendUrl}/payment/sslcommerz/success/${order.orderId}`);
  postData.append('fail_url', `${backendUrl}/payment/sslcommerz/fail/${order.orderId}`);
  postData.append('cancel_url', `${backendUrl}/payment/sslcommerz/cancel/${order.orderId}`);
  postData.append('ipn_url', `${backendUrl}/payment/sslcommerz/ipn`);
  postData.append('shipping_method', 'Courier');
  postData.append('product_name', productNames);
  postData.append('product_category', 'Healthcare');
  postData.append('product_profile', 'general');
  postData.append('cus_name', cusName);
  postData.append('cus_email', cusEmail);
  postData.append('cus_add1', cusStreet);
  postData.append('cus_city', cusCity);
  postData.append('cus_state', cusState);
  postData.append('cus_postcode', cusPostcode);
  postData.append('cus_country', cusCountry);
  postData.append('cus_phone', cusPhone);
  postData.append('ship_name', cusName);
  postData.append('ship_add1', cusStreet);
  postData.append('ship_city', cusCity);
  postData.append('ship_state', cusState);
  postData.append('ship_postcode', cusPostcode);
  postData.append('ship_country', cusCountry);

  try {
    const response = await axios.post(`${baseUrl}/gwprocess/v4/api.php`, postData.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: 20000,
    });

    const data = response.data;
    if (data.status === 'SUCCESS' && data.GatewayPageURL) {
      if (data.sessionkey) {
        order.sslSessionKey = data.sessionkey;
        await order.save();
      }
      return {
        success: true,
        gatewayUrl: data.GatewayPageURL,
        sessionKey: data.sessionkey,
      };
    } else {
      throw new Error(data.failedreason || 'Failed to initiate SSLCommerz payment session');
    }
  } catch (err) {
    const networkErrorCodes = ['ECONNABORTED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'ENETUNREACH'];
    const isNetworkOrTimeout = networkErrorCodes.includes(err?.code);
    const isUpstream5xx = err?.response?.status >= 500;

    if (isNetworkOrTimeout || isUpstream5xx) {
      const gatewayErr = new Error(
        'SSLCommerz server is currently down or unreachable. Please try again later or choose Cash on Delivery.'
      );
      gatewayErr.statusCode = 503;
      gatewayErr.isGatewayDown = true;
      throw gatewayErr;
    }

    throw err;
  }
};

// API handler to initialize or retry payment for an existing order
export const initOrderPayment = async (req, res) => {
  try {
    const { orderId } = req.params;
    const order = await Order.findOne({ orderId }).populate('userId', 'name email phone');

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found',
      });
    }

    if (order.userId) {
      const ownerId = (order.userId._id || order.userId).toString();
      if (!req.user || !req.user._id) {
        return res.status(401).json({
          success: false,
          message: 'Authentication required to pay for this order',
        });
      }
      if (ownerId !== req.user._id.toString()) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: you do not own this order',
        });
      }
    } else {
      const providedPhone = normalizePhone(req.body?.phone);
      const expectedPhone = normalizePhone(order.guestInfo?.phone || order.shippingAddress?.phone);
      if (!providedPhone || !expectedPhone || providedPhone !== expectedPhone) {
        return res.status(403).json({
          success: false,
          message: 'Valid guest phone number is required to initialize payment',
        });
      }
    }

    if (order.orderStatus === 'Cancelled') {
      return res.status(400).json({
        success: false,
        message: 'Cancelled orders cannot be paid',
      });
    }

    if (order.paymentMethod === 'cash_on_delivery') {
      return res.status(400).json({
        success: false,
        message: 'Cash on delivery orders cannot be initialized for online payment',
      });
    }

    if (order.paymentStatus === 'completed') {
      return res.status(400).json({
        success: false,
        message: 'This order is already paid',
      });
    }

    if (order.prescriptionId) {
      const prescription = await Prescription.findById(order.prescriptionId);
      if (!prescription || prescription.status !== 'Approved') {
        return res.status(400).json({
          success: false,
          message: 'Prescription must be approved before payment',
        });
      }
    }

    const paymentResult = await initiateSslSession(order);
    return res.status(200).json({
      success: true,
      paymentUrl: paymentResult.gatewayUrl,
      orderId: order.orderId,
    });
  } catch (error) {
    console.error('Error initiating order payment:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      gatewayDown: Boolean(error.isGatewayDown),
      message: error.message || 'Failed to initialize payment gateway',
    });
  }
};

// Helper to validate an SSLCommerz transaction against validationserverAPI.php
async function validateSslCommerzTransaction(valId, order) {
  const storeId = process.env.SSLCOMMERZ_STORE_ID;
  const storePasswd = process.env.SSLCOMMERZ_STORE_PASSWORD;
  const baseUrl = process.env.SSLCOMMERZ_BASE_URL || 'https://sandbox.sslcommerz.com';

  if (!valId || !storeId || !storePasswd) {
    return { isValid: false, validatedInfo: {} };
  }

  try {
    const valUrl = `${baseUrl}/validator/api/validationserverAPI.php?val_id=${encodeURIComponent(valId)}&store_id=${encodeURIComponent(storeId)}&store_passwd=${encodeURIComponent(storePasswd)}&v=1&format=json`;
    const valResponse = await axios.get(valUrl, { timeout: 20000 });
    const data = valResponse.data || {};
    const statusOk = data.status === 'VALID' || data.status === 'VALIDATED';
    const tranIdOk = data.tran_id === order.orderId;
    const paidAmount = Number(data.amount);
    const expectedAmount = Number(order.totalAmount);
    const amountOk = Number.isFinite(paidAmount) && Number.isFinite(expectedAmount) && paidAmount >= expectedAmount - 0.01;
    const currencyOk = (data.currency || '').toUpperCase() === 'BDT';

    if (statusOk && tranIdOk && amountOk && currencyOk) {
      return { isValid: true, validatedInfo: data };
    }
    return { isValid: false, validatedInfo: data };
  } catch (valErr) {
    console.warn('SSLCommerz validation API error:', valErr.message);
    return { isValid: false, validatedInfo: {} };
  }
}

// SSLCommerz Success Callback (POST)
export const sslPaymentSuccess = async (req, res) => {
  try {
    const { orderId } = req.params;
    const paymentData = req.body && Object.keys(req.body).length > 0 ? req.body : (req.query || {});
    const frontUrl = process.env.FRONT_URL || 'http://localhost:3000';

    const order = await Order.findOne({ orderId }).populate('userId');
    if (!order) {
      const redirectUrl = `${frontUrl}/confirmation?orderId=${encodeURIComponent(orderId || '')}&payment=error&message=OrderNotFound`;
      return renderRedirect(res, redirectUrl, 'Order not found');
    }

    if (order.orderStatus === 'Cancelled') {
      return res.status(400).json({
        success: false,
        message: 'Cancelled orders cannot be paid',
      });
    }

    if (order.paymentMethod === 'cash_on_delivery') {
      return res.status(400).json({
        success: false,
        message: 'Cash on delivery orders cannot be initialized for online payment',
      });
    }

    if (order.paymentStatus === 'completed') {
      const redirectUrl = `${frontUrl}/confirmation?orderId=${order.orderId}&payment=success`;
      return renderRedirect(res, redirectUrl, 'Payment successful! Redirecting to confirmation...');
    }

    if (order.orderStatus === 'Cancelled') {
      const redirectUrl = `${frontUrl}/confirmation?orderId=${order.orderId}&payment=error&message=OrderCancelled`;
      return renderRedirect(res, redirectUrl, 'Order is cancelled and cannot be paid.');
    }

    if (order.prescriptionId) {
      const prescription = await Prescription.findById(order.prescriptionId);
      if (!prescription || prescription.status !== 'Approved') {
        const redirectUrl = `${frontUrl}/confirmation?orderId=${order.orderId}&payment=error&message=PrescriptionNotApproved`;
        return renderRedirect(res, redirectUrl, 'Prescription must be approved before payment.');
      }
    }

    const { isValid, validatedInfo } = await validateSslCommerzTransaction(paymentData.val_id, order);

    if (isValid) {
      order.paymentStatus = 'completed';
      if (order.orderStatus === 'Pending') {
        order.orderStatus = 'Confirmed';
      }
      order.transactionId = paymentData.bank_tran_id || paymentData.val_id || paymentData.tran_id || `TXN${Date.now()}`;
      order.bankTranId = paymentData.bank_tran_id || null;
      order.cardType = paymentData.card_type || null;
      order.cardBrand = paymentData.card_brand || null;
      order.paidAt = new Date();
      order.paymentDetails = {
        ...paymentData,
        ...validatedInfo,
      };

      await order.save();

      // Clear registered user's cart if applicable
      if (order.userId?._id) {
        try {
          await Cart.findOneAndUpdate(
            { userId: order.userId._id },
            { $set: { items: [], couponDiscount: 0, appliedCoupon: { code: null, discountType: null, discountValue: 0, discountAmount: 0 } } }
          );
        } catch (cErr) {
          console.warn('Could not clear cart after payment:', cErr.message);
        }
      }

      // Notify admin
      try {
        await broadcastLiveNotification({
          recipientRole: 'admin',
          title: 'Payment Received',
          message: `Order #${order.orderId} paid ৳${order.totalAmount} via SSLCommerz (${paymentData.card_type || 'Online'})`,
          type: 'payment_received',
          link: `/order/${order.orderId}`,
          metadata: { orderId: order.orderId, totalAmount: order.totalAmount },
        });
      } catch (nErr) {}

      const redirectUrl = `${frontUrl}/confirmation?orderId=${order.orderId}&payment=success`;
      return renderRedirect(res, redirectUrl, 'Payment successful! Redirecting to confirmation...');
    } else {
      const tranId = req.body?.tran_id || req.query?.tran_id;
      const sessionKey = req.body?.sessionkey || req.query?.sessionkey;
      const tranMatches = tranId && tranId === (order.tranId || order.orderId);
      const sessionMatches = sessionKey && order.sslSessionKey && sessionKey === order.sslSessionKey;
      if (tranMatches || sessionMatches) {
        await rollbackOrderOnPaymentFailure(order, paymentData);
      }

      const redirectUrl = `${frontUrl}/confirmation?orderId=${order.orderId}&payment=failed&reason=ValidationFailed`;
      return renderRedirect(res, redirectUrl, 'Payment validation failed.');
    }
  } catch (error) {
    console.error('Error in sslPaymentSuccess:', error);
    const frontUrl = process.env.FRONT_URL || 'http://localhost:3000';
    const redirectUrl = `${frontUrl}/confirmation?payment=error&message=${encodeURIComponent(error.message)}`;
    return renderRedirect(res, redirectUrl, 'Error processing payment.');
  }
};

// SSLCommerz Failure Callback (POST / GET)
export const sslPaymentFail = async (req, res) => {
  try {
    const { orderId } = req.params;
    const paymentData = req.body && Object.keys(req.body).length > 0 ? req.body : (req.query || {});
    const frontUrl = process.env.FRONT_URL || 'http://localhost:3000';

    if (orderId) {
      const order = await Order.findOne({
        orderId,
        paymentStatus: { $ne: 'completed' },
        orderStatus: { $ne: 'Cancelled' },
      });
      const tranId = req.body?.tran_id || req.query?.tran_id;
      const sessionKey = req.body?.sessionkey || req.query?.sessionkey;
      const tranMatches = tranId && order && tranId === (order.tranId || order.orderId);
      const sessionMatches = sessionKey && order?.sslSessionKey && sessionKey === order.sslSessionKey;
      if (order && (tranMatches || sessionMatches)) {
        await rollbackOrderOnPaymentFailure(order, paymentData);
      }
    }

    const redirectUrl = `${frontUrl}/confirmation?orderId=${encodeURIComponent(orderId || '')}&payment=failed&reason=${encodeURIComponent(paymentData.error || 'Payment failed')}`;
    return renderRedirect(res, redirectUrl, 'Payment was unsuccessful. Redirecting...');
  } catch (error) {
    console.error('Error in sslPaymentFail:', error);
    const frontUrl = process.env.FRONT_URL || 'http://localhost:3000';
    return renderRedirect(res, `${frontUrl}/checkout?payment=failed`, 'Redirecting to checkout...');
  }
};

// SSLCommerz Cancel Callback (POST / GET)
export const sslPaymentCancel = async (req, res) => {
  try {
    const { orderId } = req.params;
    const paymentData = req.body && Object.keys(req.body).length > 0 ? req.body : (req.query || {});
    const frontUrl = process.env.FRONT_URL || 'http://localhost:3000';

    if (orderId) {
      const order = await Order.findOne({
        orderId,
        paymentStatus: { $ne: 'completed' },
        orderStatus: { $ne: 'Cancelled' },
      });
      const tranId = req.body?.tran_id || req.query?.tran_id;
      const sessionKey = req.body?.sessionkey || req.query?.sessionkey;
      const tranMatches = tranId && order && tranId === (order.tranId || order.orderId);
      const sessionMatches = sessionKey && order?.sslSessionKey && sessionKey === order.sslSessionKey;
      if (order && (tranMatches || sessionMatches)) {
        await rollbackOrderOnPaymentFailure(order, paymentData);
      }
    }

    const redirectUrl = `${frontUrl}/confirmation?orderId=${encodeURIComponent(orderId || '')}&payment=cancelled`;
    return renderRedirect(res, redirectUrl, 'Payment cancelled. Redirecting...');
  } catch (error) {
    console.error('Error in sslPaymentCancel:', error);
    const frontUrl = process.env.FRONT_URL || 'http://localhost:3000';
    return renderRedirect(res, `${frontUrl}/checkout?payment=cancelled`, 'Redirecting to checkout...');
  }
};

// SSLCommerz IPN (Instant Payment Notification)
export const sslPaymentIPN = async (req, res) => {
  try {
    const paymentData = req.body || {};
    const { tran_id, val_id } = paymentData;

    if (!tran_id || !val_id) {
      return res.status(400).json({ success: false, message: 'Invalid IPN payload' });
    }

    const order = await Order.findOne({ orderId: tran_id });
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    if (order.orderStatus === 'Cancelled') {
      return res.status(400).json({
        success: false,
        message: 'Cancelled orders cannot be paid',
      });
    }

    if (order.paymentMethod === 'cash_on_delivery') {
      return res.status(400).json({
        success: false,
        message: 'Cash on delivery orders cannot be initialized for online payment',
      });
    }

    if (order.paymentStatus === 'completed') {
      return res.status(200).json({ success: true, message: 'IPN already processed' });
    }

    if (order.orderStatus === 'Cancelled') {
      return res.status(400).json({ success: false, message: 'Cannot complete payment for a cancelled order' });
    }

    if (order.prescriptionId) {
      const prescription = await Prescription.findById(order.prescriptionId);
      if (!prescription || prescription.status !== 'Approved') {
        return res.status(400).json({ success: false, message: 'Prescription must be approved before payment' });
      }
    }

    const { isValid, validatedInfo } = await validateSslCommerzTransaction(val_id, order);
    if (!isValid) {
      return res.status(400).json({ success: false, message: 'IPN validation failed' });
    }

    order.paymentStatus = 'completed';
    if (order.orderStatus === 'Pending') order.orderStatus = 'Confirmed';
    order.transactionId = validatedInfo.bank_tran_id || paymentData.bank_tran_id || val_id;
    order.bankTranId = validatedInfo.bank_tran_id || paymentData.bank_tran_id || null;
    order.cardType = validatedInfo.card_type || paymentData.card_type || null;
    order.cardBrand = validatedInfo.card_brand || paymentData.card_brand || null;
    order.paidAt = new Date();
    order.paymentDetails = { ...paymentData, ...validatedInfo };
    await order.save();

    return res.status(200).json({ success: true, message: 'IPN handled successfully' });
  } catch (error) {
    console.error('Error in sslPaymentIPN:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Helper to safely render an HTML redirect response
function renderRedirect(res, url, message) {
  const safeUrl = escapeHtml(url);
  const safeMessage = escapeHtml(message);
  const safeJsUrl = JSON.stringify(String(url ?? '')).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');

  res.set('Content-Type', 'text/html');
  return res.send(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta http-equiv="refresh" content="0;url=${safeUrl}">
        <title>Redirecting...</title>
        <script>
          window.location.replace(${safeJsUrl});
        </script>
        <style>
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            display: flex;
            align-items: center;
            justify-content: center;
            height: 100vh;
            margin: 0;
            background: #f9fafb;
            color: #374151;
          }
          .card {
            background: #ffffff;
            padding: 2rem;
            border-radius: 1rem;
            box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
            text-align: center;
            max-width: 400px;
          }
          .spinner {
            border: 3px solid #e5e7eb;
            border-top: 3px solid #059669;
            border-radius: 50%;
            width: 32px;
            height: 32px;
            animation: spin 1s linear infinite;
            margin: 0 auto 1rem;
          }
          @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
          a {
            color: #059669;
            text-decoration: underline;
            font-size: 0.875rem;
          }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="spinner"></div>
          <p>${safeMessage}</p>
          <a href="${safeUrl}">Click here if not redirected automatically</a>
        </div>
      </body>
    </html>
  `);
}

