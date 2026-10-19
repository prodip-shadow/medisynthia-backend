import mongoose from 'mongoose';

const pendingRegistrationSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    username: {
      type: String,
      required: true,
      trim: true,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
    },
    password: {
      type: String,
      required: true,
    },
    address: {
      street: { type: String, default: '' },
      city: { type: String, default: '' },
      state: { type: String, default: '' },
      postalCode: { type: String, default: '' },
      country: { type: String, default: 'Bangladesh' },
    },
    deliveryAddress: {
      street: { type: String, default: '' },
      city: { type: String, default: '' },
      state: { type: String, default: '' },
      postalCode: { type: String, default: '' },
      country: { type: String, default: 'Bangladesh' },
    },
    otp: {
      type: String,
      required: true,
    },
    otpExpires: {
      type: Date,
      required: true,
    },
    isRetailer: {
      type: Boolean,
      default: false,
    },
    retailerData: {
      sellerType: { type: String, default: 'retailer' },
      storeName: String,
      ownerName: String,
      phone: String,
      tradeLicenseNo: String,
      drugLicenseNo: String,
      nidNo: String,
      storeAddress: {
        street: { type: String, default: '' },
        city: { type: String, default: 'Dhaka' },
        state: { type: String, default: 'Dhaka' },
        postalCode: { type: String, default: '' },
        country: { type: String, default: 'Bangladesh' },
      },
    },
    createdAt: {
      type: Date,
      default: Date.now,
      expires: 900,
    },
  },
  { timestamps: true }
);

export const PendingRegistration = mongoose.model(
  'PendingRegistration',
  pendingRegistrationSchema
);
