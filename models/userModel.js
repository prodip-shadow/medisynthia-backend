import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    username: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    password: {
      type: String,
      required: function () {
        return this.authMethod !== 'google';
      },
      default: null,
    },
    phone: {
      type: String,
      required: function () {
        return this.authMethod !== 'google';
      },
      default: null,
    },
    authMethod: {
      type: String,
      enum: ['local', 'google'],
      default: 'local',
    },
    googleId: { type: String, default: null },
    photoURL: { type: String, default: null },
    isVerified: { type: Boolean, default: false },
    isBlocked: { type: Boolean, default: false },
    isLoggedIn: { type: Boolean, default: false },
    token: { type: String, default: null },
    otp: { type: String, default: null },
    otpExpired: { type: Date, default: null },
    resetPasswordToken: { type: String, default: null },
    resetPasswordExpires: { type: Date, default: null },
    registrationOtp: { type: String, default: null },
    registrationOtpExpired: { type: Date, default: null },
    role: { type: String, enum: ['user', 'retailer'], default: 'user' },
    isProfileComplete: { type: Boolean, default: false },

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

    // Saved promo discounts & coupons on user profile (#21)
    savedDiscounts: [
      {
        couponCode: { type: String, required: true },
        title: { type: String, default: '' },
        discountAmount: { type: Number, default: 0 },
        savedAt: { type: Date, default: Date.now },
      },
    ],

    // Personalized search & product preferences synced from browser cache
    interests: {
      searchHistory: [{ type: String }],
      generics: [{ type: String }],
      categoryIds: [{ type: String }],
      subCategoryIds: [{ type: String }],
      viewedProductIds: [{ type: String }],
      cartProductIds: [{ type: String }],
      updatedAt: { type: Date, default: null },
    },
  },
  { timestamps: true },
);

export const User = mongoose.model('User', userSchema);
