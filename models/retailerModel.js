import mongoose from 'mongoose';

const retailerSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    sellerType: {
      type: String,
      enum: ['retailer', 'store_owner'],
      default: 'retailer',
      required: true,
    },
    storeName: {
      type: String,
      required: [true, 'Store name is required'],
      trim: true,
    },
    ownerName: {
      type: String,
      required: [true, 'Owner name is required'],
      trim: true,
    },
    phone: {
      type: String,
      required: [true, 'Contact phone is required'],
      trim: true,
    },
    tradeLicenseNo: {
      type: String,
      required: [true, 'Trade license number is required'],
      trim: true,
    },
    drugLicenseNo: {
      type: String,
      default: '',
      trim: true,
    },
    nidNo: {
      type: String,
      required: [true, 'NID number is required'],
      trim: true,
    },
    storeAddress: {
      street: { type: String, default: '', trim: true },
      city: { type: String, default: '', trim: true },
      state: { type: String, default: '', trim: true },
      postalCode: { type: String, default: '', trim: true },
      country: { type: String, default: 'Bangladesh', trim: true },
    },
    verificationStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
    },
    rejectionReason: {
      type: String,
      default: '',
      trim: true,
    },
    verifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
      default: null,
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

retailerSchema.index({ sellerType: 1, verificationStatus: 1 });

export const Retailer = mongoose.model('Retailer', retailerSchema);
