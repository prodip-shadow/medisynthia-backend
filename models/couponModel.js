import mongoose from 'mongoose';

const couponUsageSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: false,
    default: null,
  },
  guestIdentifier: {
    type: String,
    required: false,
    default: null,
  },
  orderId: {
    type: String,
    required: false,
  },
  usedAt: {
    type: Date,
    default: Date.now,
  },
});

const couponSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: [true, 'Coupon code is required'],
      unique: true,
      uppercase: true,
      trim: true,
      minlength: [3, 'Coupon code must be at least 3 characters'],
      maxlength: [30, 'Coupon code cannot exceed 30 characters'],
    },
    description: {
      type: String,
      trim: true,
      default: '',
    },
    discountType: {
      type: String,
      enum: {
        values: ['percentage', 'fixed'],
        message: "discountType must be either 'percentage' or 'fixed'",
      },
      required: true,
      default: 'percentage',
    },
    discountValue: {
      type: Number,
      required: [true, 'Discount value is required'],
      min: [0, 'Discount value must be greater than or equal to 0'],
    },
    maxDiscountAmount: {
      type: Number,
      default: null, // Cap for percentage discounts (in BDT currency)
    },
    minOrderAmount: {
      type: Number,
      default: 0, // Minimum subtotal required before coupon applies
      min: [0, 'Minimum order amount must be non-negative'],
    },
    startDate: {
      type: Date,
      default: Date.now,
    },
    expiryDate: {
      type: Date,
      required: [true, 'Expiry date is required'],
    },
    usageLimit: {
      type: Number,
      default: null, // null means unlimited overall usage
    },
    usageLimitPerUser: {
      type: Number,
      default: 1, // number of times a single user may use this coupon
      min: [1, 'usageLimitPerUser must be at least 1'],
    },
    usedCount: {
      type: Number,
      default: 0,
    },
    usedBy: [couponUsageSchema],
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

// Indexing for faster coupon lookups
couponSchema.index({ code: 1, isActive: 1 });
couponSchema.index({ expiryDate: 1 });

export const Coupon = mongoose.model('Coupon', couponSchema);
