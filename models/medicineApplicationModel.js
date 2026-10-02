import mongoose from 'mongoose';

const medicineApplicationSchema = new mongoose.Schema(
  {
    storeOwnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    retailerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Retailer',
      default: null,
    },
    medicineName: {
      type: String,
      required: [true, 'Medicine name is required'],
      trim: true,
    },
    genericName: {
      type: String,
      default: '',
      trim: true,
    },
    manufacturer: {
      type: String,
      default: '',
      trim: true,
    },
    dosageForm: {
      type: String,
      default: '', // e.g. Tablet, Syrup, Capsule, Injection
      trim: true,
    },
    strength: {
      type: String,
      default: '', // e.g. 500mg, 10mg
      trim: true,
    },
    prescriptionRequired: {
      type: Boolean,
      default: false,
    },
    drugLicenseNo: {
      type: String,
      required: [true, 'Drug license number is required for medicine application'],
      trim: true,
    },
    notes: {
      type: String,
      default: '',
      trim: true,
    },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'pending',
    },
    rejectionReason: {
      type: String,
      default: '',
      trim: true,
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Admin',
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

medicineApplicationSchema.index({ storeOwnerId: 1, status: 1 });

export const MedicineApplication = mongoose.model('MedicineApplication', medicineApplicationSchema);
