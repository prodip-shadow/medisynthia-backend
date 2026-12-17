// models/orderModel.js
import mongoose from 'mongoose';
import crypto from 'crypto';

const orderItemSchema = new mongoose.Schema({
  productId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Products',
    required: true
  },
  quantity: {
    type: Number,
    required: true
  },
  price: {
    type: Number,
    required: true
  },
  name: {
    type: String,
    required: true
  },
  image: {
    type: String,
    required: true
  }
});

const addressSchema = new mongoose.Schema({
  street: { type: String, required: true },
  city: { type: String, required: true },
  state: { type: String, required: true },
  zipCode: { type: String, required: false, default: "" },
  country: { type: String, required: true }
});

const orderSchema = new mongoose.Schema({
  orderId: {
    type: String,
    unique: true,
    required: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: false,
    default: null,
  },
  isGuestOrder: {
    type: Boolean,
    default: false,
  },
  guestInfo: {
    name: { type: String, default: '', trim: true },
    email: { type: String, default: '', trim: true },
    phone: { type: String, default: '', trim: true },
  },
  items: [orderItemSchema],
  prescriptionId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Prescription',
    default: null
  },
  subtotal: {
    type: Number,
    required: true
  },
  coupon: {
    code: { type: String, default: null },
    discountAmount: { type: Number, default: 0 },
    discountType: { type: String, default: null },
    discountValue: { type: Number, default: 0 }
  },
  couponDiscount: {
    type: Number,
    default: 0
  },
  loyaltyDiscount: {
    type: Number,
    default: 0
  },
  deliveryCharge: {
    type: Number,
    default: 120
  },
  totalAmount: {
    type: Number,
    required: true
  },
  shippingAddress: addressSchema,
  paymentMethod: {
    type: String,
    enum: ['credit_card', 'debit_card', 'paypal', 'cash_on_delivery', 'sslcommerz'],
    required: true
  },
  paymentStatus: {
    type: String,
    enum: ['pending', 'completed', 'failed', 'refunded'],
    default: 'pending'
  },
  transactionId: {
    type: String,
    default: null,
  },
  sslSessionKey: {
    type: String,
    default: null,
  },
  bankTranId: {
    type: String,
    default: null,
  },
  cardType: {
    type: String,
    default: null,
  },
  cardBrand: {
    type: String,
    default: null,
  },
  paidAt: {
    type: Date,
    default: null,
  },
  paymentDetails: {
    type: mongoose.Schema.Types.Mixed,
    default: null,
  },
  orderStatus: {
    type: String,
    enum: ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered', 'Cancelled'],
    default: 'Pending'
  },
  deliveryDate: {
    type: Date
  },
  trackingNumber: {
    type: String
  },
  carrier: {
    type: String,
    default: 'Internal Courier'
  },
  deliveryNotes: {
    type: String,
    default: ''
  },
  // Delivery OTP confirmation (#23)
  deliveryOtp: {
    type: String
  },

  // Delivery Partner & Delivery App Integration (#9)
  deliveryPartner: {
    partnerName: { type: String, default: 'Steadfast Courier' },
    consignmentId: { type: String, default: null },
    trackingCode: { type: String, default: null },
    trackingUrl: { type: String, default: null },
    deliveryStatus: {
      type: String,
      enum: ['pending_dispatch', 'dispatched', 'in_transit', 'out_for_delivery', 'delivered', 'returned', 'cancelled'],
      default: 'pending_dispatch'
    },
    dispatchedAt: { type: Date, default: null },
    estimatedDeliveryDate: { type: Date, default: null },
    deliveryPayload: { type: mongoose.Schema.Types.Mixed, default: null },
    deliveryAppResponse: { type: mongoose.Schema.Types.Mixed, default: null },
    courierNotes: { type: String, default: '' },
    weight: { type: Number, default: 0.5 },
  }
}, {
  timestamps: true
});

// Generate order ID and Delivery OTP before validation
orderSchema.pre('validate', function (next) {
  if (!this.orderId) {
    const timestamp = Date.now();
    const random = crypto.randomBytes(3).toString('hex').toUpperCase();
    this.orderId = `ORD${timestamp}${random}`;
  }
  if (!this.deliveryOtp) {
    // Generate 6-digit numeric OTP for delivery confirmation
    this.deliveryOtp = Math.floor(100000 + Math.random() * 900000).toString();
  }
  next();
});

export const Order = mongoose.model('Order', orderSchema);
