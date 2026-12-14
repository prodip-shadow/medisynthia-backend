import mongoose from 'mongoose';

const requisitionItemSchema = new mongoose.Schema({
  medicineName: { 
    type: String, 
    required: [true, 'Medicine name is required'], 
    trim: true 
  },
  genericName: { 
    type: String, 
    default: '', 
    trim: true 
  },
  strength: { 
    type: String, 
    default: '', 
    trim: true 
  },
  quantityRequired: { 
    type: Number, 
    required: [true, 'Quantity is required'], 
    min: 1 
  },
  unit: { 
    type: String, 
    default: 'box', 
    trim: true 
  }, // box, strip, piece, bottle
  urgency: { 
    type: String, 
    enum: ['normal', 'urgent', 'emergency'], 
    default: 'normal' 
  },
  notes: { 
    type: String, 
    default: '', 
    trim: true 
  }
});

const suppliedItemSchema = new mongoose.Schema({
  medicineName: { 
    type: String, 
    required: true 
  },
  quantitySupplied: { 
    type: Number, 
    required: true, 
    min: 1 
  },
  unitPrice: { 
    type: Number, 
    required: true, 
    min: 0 
  },
  totalPrice: { 
    type: Number, 
    required: true, 
    min: 0 
  },
  isConfirmed: { 
    type: Boolean, 
    default: true 
  }
});

const fulfillmentSchema = new mongoose.Schema({
  fulfillmentId: {
    type: String,
    required: true
  },
  supplyingStore: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Retailer',
    default: null
  },
  supplyingStoreName: {
    type: String,
    default: '',
    trim: true
  },
  suppliedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  suppliedByAdmin: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Admin',
    default: null
  },
  isPlatformFulfillment: {
    type: Boolean,
    default: false
  },
  items: [suppliedItemSchema],
  totalAmount: {
    type: Number,
    required: true,
    min: 0
  },
  challanNumber: {
    type: String,
    required: true
  },
  deliveryStatus: {
    type: String,
    enum: ['pending_confirmation', 'confirmed', 'rejected', 'ready_for_pickup', 'dispatched', 'received'],
    default: 'pending_confirmation'
  },
  confirmedAt: {
    type: Date,
    default: null
  },
  rejectedAt: {
    type: Date,
    default: null
  },
  rejectionReason: {
    type: String,
    default: '',
    trim: true
  },
  notes: {
    type: String,
    default: '',
    trim: true
  },
  receivedAt: {
    type: Date,
    default: null
  }
}, { timestamps: true });

const requisitionSchema = new mongoose.Schema({
  requisitionId: {
    type: String,
    unique: true,
    required: true
  },
  requestingStore: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Retailer',
    required: true
  },
  requestedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  items: [requisitionItemSchema],
  targetType: {
    type: String,
    enum: ['retailer', 'store_owner', 'all'],
    default: 'store_owner'
  },
  targetStore: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Retailer',
    default: null
  },
  status: {
    type: String,
    enum: ['open', 'partially_fulfilled', 'fulfilled', 'cancelled'],
    default: 'open'
  },
  fulfillments: [fulfillmentSchema],
  notes: {
    type: String,
    default: '',
    trim: true
  }
}, { timestamps: true });

// Pre-save to auto-generate requisitionId if not set
requisitionSchema.pre('validate', function (next) {
  if (!this.requisitionId) {
    const timestamp = Date.now().toString().slice(-6);
    const random = Math.floor(100 + Math.random() * 900);
    this.requisitionId = `REQ-${timestamp}-${random}`;
  }
  next();
});

export const Requisition = mongoose.model('Requisition', requisitionSchema);
