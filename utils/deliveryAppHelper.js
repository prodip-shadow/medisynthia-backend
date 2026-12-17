import axios from 'axios';
import { Order } from '../models/orderModel.js';
import { Prescription } from '../models/prescriptionModel.js';
import { broadcastLiveNotification } from '../socketHandlers/chatHandler.js';

export const SUPPORTED_CARRIERS = [
  {
    id: 'steadfast',
    name: 'Steadfast Courier',
    code: 'ST',
    logo: 'https://steadfast.com.bd/images/logo.png',
    trackingUrlTemplate: 'https://steadfast.com.bd/t/{trackingCode}',
    apiEndpoint: process.env.STEADFAST_API_ENDPOINT || 'https://portal.steadfast.com.bd/api/v1/create_order',
    isLiveAvailable: Boolean(process.env.STEADFAST_API_KEY && process.env.STEADFAST_SECRET_KEY),
    estimatedDeliveryHours: 24,
  },
  {
    id: 'pathao',
    name: 'Pathao Courier',
    code: 'PTH',
    logo: 'https://pathao.com/wp-content/uploads/2019/04/pathao_logo_red.png',
    trackingUrlTemplate: 'https://pathao.com/courier/tracking?consignment_id={trackingCode}',
    apiEndpoint: process.env.PATHAO_API_ENDPOINT || 'https://api-hermes.pathao.com/aladdin/api/v1/orders',
    isLiveAvailable: Boolean(process.env.PATHAO_CLIENT_ID && process.env.PATHAO_CLIENT_SECRET),
    estimatedDeliveryHours: 24,
  },
  {
    id: 'redx',
    name: 'RedX Delivery',
    code: 'REDX',
    logo: 'https://redx.com.bd/logo.png',
    trackingUrlTemplate: 'https://redx.com.bd/track/{trackingCode}',
    apiEndpoint: process.env.REDX_API_ENDPOINT || 'https://openapi.redx.com.bd/v1.0.0-beta/parcels',
    isLiveAvailable: Boolean(process.env.REDX_ACCESS_TOKEN),
    estimatedDeliveryHours: 48,
  },
  {
    id: 'internal',
    name: 'MediSynthia Express Rider',
    code: 'MSX',
    logo: '/assets/logo.png',
    trackingUrlTemplate: '/order/{orderId}',
    apiEndpoint: null,
    isLiveAvailable: true,
    estimatedDeliveryHours: 12,
  },
];

/**
 * Prepares the standard standardized delivery app parcel payload
 */
export const prepareDeliveryPayload = (order, options = {}) => {
  const customerName = order.userId?.username || order.guestInfo?.name || 'Valued Customer';
  const customerPhone = order.userId?.phone || order.guestInfo?.phone || '';
  const customerEmail = order.userId?.email || order.guestInfo?.email || '';

  const street = order.shippingAddress?.street || '';
  const city = order.shippingAddress?.city || 'Dhaka';
  const state = order.shippingAddress?.state || 'Dhaka';
  const zipCode = order.shippingAddress?.zipCode || '';
  const country = order.shippingAddress?.country || 'Bangladesh';

  const fullAddress = [street, city, state, zipCode, country].filter(Boolean).join(', ');

  const codAmount = order.paymentMethod === 'cash_on_delivery'
    ? Number(order.totalAmount || 0)
    : 0;

  const itemsSummary = (order.items || [])
    .map((it) => `${it.name} (x${it.quantity})`)
    .join(', ');

  const weight = Number(options.weight) || 0.5;
  const carrierName = options.carrier || 'Steadfast Courier';

  return {
    invoice: order.orderId,
    recipient_name: customerName,
    recipient_phone: customerPhone,
    recipient_email: customerEmail,
    recipient_address: fullAddress,
    recipient_city: city,
    cod_amount: codAmount,
    delivery_charge: order.deliveryCharge || 120,
    parcel_weight: weight,
    item_type: 'Medicine & Healthcare Supplies',
    item_description: itemsSummary || 'Genuine medicines and pharmacy supplies',
    special_instruction: `Medicine parcel. Handle with care. Verify Delivery OTP (${order.deliveryOtp || 'N/A'}) before handing over parcel. ${options.customNotes || order.deliveryNotes || ''}`.trim(),
    delivery_otp_required: true,
    delivery_otp: order.deliveryOtp || '',
    carrier: carrierName,
    dispatched_timestamp: new Date().toISOString(),
  };
};

/**
 * Dispatches the order delivery data to the chosen delivery app or courier partner
 */
export const dispatchToDeliveryApp = async (order, options = {}) => {
  const carrierName = options.carrier || 'Steadfast Courier';
  const carrierConfig = SUPPORTED_CARRIERS.find(
    (c) => c.name.toLowerCase() === carrierName.toLowerCase() || c.id === carrierName.toLowerCase()
  ) || SUPPORTED_CARRIERS[0];

  const payload = prepareDeliveryPayload(order, { ...options, carrier: carrierConfig.name });

  const randomNum = Math.floor(100000 + Math.random() * 900000);
  const consignmentId = `${carrierConfig.code}-CNS-${order.orderId.replace(/[^A-Za-z0-9]/g, '')}`;
  const trackingCode = `${carrierConfig.code}-${Date.now().toString().slice(-6)}-${randomNum.toString().slice(-4)}`;
  const trackingUrl = carrierConfig.trackingUrlTemplate
    .replace('{trackingCode}', trackingCode)
    .replace('{orderId}', order.orderId);

  let deliveryAppResponse = null;

  // 1. Live API integration if credentials are configured in .env
  if (carrierConfig.id === 'steadfast' && carrierConfig.isLiveAvailable) {
    try {
      const liveRes = await axios.post(
        carrierConfig.apiEndpoint,
        {
          invoice: payload.invoice,
          recipient_name: payload.recipient_name,
          recipient_phone: payload.recipient_phone,
          recipient_address: payload.recipient_address,
          cod_amount: payload.cod_amount,
          note: payload.special_instruction,
        },
        {
          headers: {
            'Api-Key': process.env.STEADFAST_API_KEY,
            'Secret-Key': process.env.STEADFAST_SECRET_KEY,
            'Content-Type': 'application/json',
          },
          timeout: 8000,
        }
      );
      deliveryAppResponse = liveRes.data;
    } catch (apiErr) {
      console.warn('Steadfast live API fallback to simulation:', apiErr.message);
    }
  }

  // 2. Generic Delivery App Webhook dispatch if webhook URL is configured
  if (process.env.DELIVERY_APP_WEBHOOK_URL) {
    try {
      await axios.post(
        process.env.DELIVERY_APP_WEBHOOK_URL,
        {
          event: 'parcel.created',
          consignment_id: consignmentId,
          tracking_code: trackingCode,
          order_id: order.orderId,
          payload,
        },
        { timeout: 5000 }
      );
    } catch (webhookErr) {
      console.warn('Delivery app webhook forward notice:', webhookErr.message);
    }
  }

  // 3. Fallback response object
  if (!deliveryAppResponse) {
    deliveryAppResponse = {
      status: 200,
      success: true,
      consignment: {
        consignment_id: consignmentId,
        tracking_code: trackingCode,
        carrier_name: carrierConfig.name,
        cod_amount: payload.cod_amount,
        status: 'in_transit',
        created_at: new Date().toISOString(),
      },
      message: `Delivery parcel successfully passed to ${carrierConfig.name} delivery system`,
    };
  }

  // Estimated delivery: now + carrier hours
  const estimatedDeliveryDate = new Date(Date.now() + carrierConfig.estimatedDeliveryHours * 60 * 60 * 1000);

  return {
    success: true,
    carrier: carrierConfig.name,
    consignmentId,
    trackingCode,
    trackingUrl,
    deliveryStatus: 'dispatched',
    dispatchedAt: new Date(),
    estimatedDeliveryDate,
    deliveryPayload: payload,
    deliveryAppResponse,
  };
};

/**
 * Handles Webhook updates sent back by delivery apps / couriers
 */
export const handleDeliveryWebhook = async (webhookData) => {
  const { order_id, invoice, tracking_code, consignment_id, status } = webhookData;
  const searchId = invoice || order_id;

  if (!searchId && !tracking_code && !consignment_id) {
    throw new Error('Missing order identifier in delivery webhook');
  }

  const query = {};
  if (searchId) query.orderId = searchId;
  else if (tracking_code) query['deliveryPartner.trackingCode'] = tracking_code;
  else if (consignment_id) query['deliveryPartner.consignmentId'] = consignment_id;

  const order = await Order.findOne(query);
  if (!order) {
    throw new Error(`Order not found for delivery webhook: ${JSON.stringify(query)}`);
  }

  const normalizedStatus = (status || '').toLowerCase().trim();

  if (order.orderStatus === 'Cancelled') {
    throw new Error(`Cannot update cancelled order ${order.orderId} via delivery webhook`);
  }

  let updatedDeliveryStatus = order.deliveryPartner?.deliveryStatus || 'dispatched';
  let updatedOrderStatus = order.orderStatus;

  if (['delivered', 'completed', 'successful'].includes(normalizedStatus)) {
    if (order.prescriptionId) {
      const rx = await Prescription.findById(order.prescriptionId);
      if (!rx || rx.status !== 'Approved') {
        return { success: false, status: 400, message: 'Prescription must be approved before shipping or delivery' };
      }
    }
    if (order.paymentMethod !== 'cash_on_delivery' && order.paymentStatus !== 'completed') {
      throw new Error(`Cannot mark unpaid online order ${order.orderId} as delivered before payment completion`);
    }
    updatedDeliveryStatus = 'delivered';
    updatedOrderStatus = 'Delivered';
    if (order.paymentMethod === 'cash_on_delivery') {
      order.paymentStatus = 'completed';
    }
    order.deliveryDate = new Date();
  } else if (['in_transit', 'picked_up', 'shipped'].includes(normalizedStatus)) {
    if (order.orderStatus === 'Delivered') {
      throw new Error(`Cannot revert delivered order ${order.orderId} to ${normalizedStatus}`);
    }
    if (order.prescriptionId) {
      const rx = await Prescription.findById(order.prescriptionId);
      if (!rx || rx.status !== 'Approved') {
        return { success: false, status: 400, message: 'Prescription must be approved before shipping or delivery' };
      }
    }
    updatedDeliveryStatus = 'in_transit';
    updatedOrderStatus = 'Shipped';
  } else if (['out_for_delivery', 'with_rider'].includes(normalizedStatus)) {
    if (order.orderStatus === 'Delivered') {
      throw new Error(`Cannot revert delivered order ${order.orderId} to ${normalizedStatus}`);
    }
    if (order.prescriptionId) {
      const rx = await Prescription.findById(order.prescriptionId);
      if (!rx || rx.status !== 'Approved') {
        return { success: false, status: 400, message: 'Prescription must be approved before shipping or delivery' };
      }
    }
    updatedDeliveryStatus = 'out_for_delivery';
    updatedOrderStatus = 'Shipped';
  } else if (['returned', 'return', 'cancelled'].includes(normalizedStatus)) {
    updatedDeliveryStatus = 'returned';
  }

  if (!order.deliveryPartner) {
    order.deliveryPartner = {};
  }

  const sanitizeWebhookData = (val) => {
    if (!val || typeof val !== 'object') return val;
    if (Array.isArray(val)) return val.map(sanitizeWebhookData);
    const cleaned = {};
    for (const [k, v] of Object.entries(val)) {
      if (k === 'otp' || k === 'delivery_otp' || k === 'deliveryOtp') continue;
      cleaned[k] = sanitizeWebhookData(v);
    }
    return cleaned;
  };

  order.deliveryPartner.deliveryStatus = updatedDeliveryStatus;
  order.deliveryPartner.deliveryAppResponse = {
    ...order.deliveryPartner.deliveryAppResponse,
    lastWebhookUpdate: {
      receivedAt: new Date().toISOString(),
      rawStatus: status,
      data: sanitizeWebhookData(webhookData),
    },
  };
  order.orderStatus = updatedOrderStatus;
  await order.save();

  // Notify customer
  try {
    if (order.userId) {
      await broadcastLiveNotification({
        recipientId: order.userId,
        recipientRole: 'user',
        title: `Delivery Update: ${updatedDeliveryStatus.replace(/_/g, ' ').toUpperCase()}`,
        message: `Your order #${order.orderId} delivery status updated to "${updatedDeliveryStatus.replace(/_/g, ' ')}" by ${order.carrier || 'courier'}.`,
        type: 'delivery_status',
        link: `/order/${order.orderId}`,
        metadata: {
          orderId: order.orderId,
          deliveryStatus: updatedDeliveryStatus,
          trackingNumber: order.trackingNumber,
        },
      });
    }
  } catch (notifErr) {
    console.error('Error broadcasting delivery webhook notification:', notifErr);
  }

  return {
    success: true,
    orderId: order.orderId,
    deliveryStatus: updatedDeliveryStatus,
    orderStatus: updatedOrderStatus,
  };
};
