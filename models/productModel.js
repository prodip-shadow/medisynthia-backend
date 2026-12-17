import mongoose from "mongoose";

const productSchema = new mongoose.Schema({
  productId: { type: String }, // optional
  productName: { type: String, required: true },        
  productGeneric: {type:String},                    
  productSupplierName: { type: String },                
  strength: { type: String },
  dose: { type: String },

  category: { type: mongoose.Schema.Types.ObjectId, ref: "Category",required:false },
  subCategory: { type: mongoose.Schema.Types.ObjectId, ref: "SubCategory",required:false },
  supplier: { type: mongoose.Schema.Types.ObjectId, ref: "Supplier",required:false },

  productImgUrl: { type: String, required: true },     
  productDescription: { type: String },
  sideEffect: { type: String },

  // Extended Pricing & Clinical Medicine Details (MedEx-style)
  sellingUnit: { type: String, trim: true, default: "" },
  unitPrice: { type: Number, default: null },
  stripPrice: { type: Number, default: null },
  packPriceInfo: { type: String, trim: true, default: "" },
  indications: { type: String, trim: true, default: "" },
  pharmacology: { type: String, trim: true, default: "" },
  dosageAdministration: { type: String, trim: true, default: "" },
  drugInteractions: { type: String, trim: true, default: "" },
  contraindications: { type: String, trim: true, default: "" },
  precautionsWarnings: { type: String, trim: true, default: "" },
  pregnancyLactation: { type: String, trim: true, default: "" },
  storageConditions: { type: String, trim: true, default: "" },

  isAvailable: { type: Boolean, default: true },
  stock: { type: Number, default: 100, min: 0 },
  batchNumber: { type: String, trim: true, default: "" },
  expiryDate: { type: Date, default: null },
  productPrice: { 
    type: Number, 
    required: function() { return !this.isCallForPrice; }, 
    default: 0 
  },      

  // Call for Price fields (#10)
  isCallForPrice: { type: Boolean, default: false },
  callForPriceHint: { 
    type: String, 
    default: "Please call for price and availability: +8801XXXXXXXXX" 
  },

  // Dynamic SEO fields (#28)
  slug: { type: String, unique: true, sparse: true, lowercase: true, trim: true },
  metaTitle: { type: String, trim: true },
  metaDescription: { type: String, trim: true },
  keywords: [{ type: String, trim: true }],
  canonicalUrl: { type: String, trim: true },

  // discount percentage applied specifically to this product (0-100)
  discountPercentage: { type: Number, default: 0 },

  // Rating & Review fields (#7)
  averageRating: { type: Number, default: 0, min: 0, max: 5 },
  totalReviews: { type: Number, default: 0 },

  // Medicine vs Tool formatting fields (#11)
  isMedicine: { type: Boolean, default: false },
  dosageForm: { type: String, trim: true, default: "" }, // e.g. Tablet, Syrup, Capsule, Injection
  packSize: { type: String, trim: true, default: "" },   // e.g. 10's Pack, 100ml Bottle
  prescriptionRequired: { type: Boolean, default: false },
  manufacturer: { type: String, trim: true, default: "" },

  // Store Owner product ownership & admin approval (#15)
  storeOwner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Retailer",
    default: null,
  },
  approvalStatus: {
    type: String,
    enum: ["pending", "approved", "rejected"],
    default: "approved",
  },
  rejectionReason: {
    type: String,
    trim: true,
    default: "",
  },
  approvedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Admin",
    default: null,
  },
  approvedAt: {
    type: Date,
    default: null,
  },

  // Editor tracking / Audit info (#16)
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Admin",
    default: null,
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Admin",
    default: null,
  },
}, { timestamps: true });

productSchema.index({ storeOwner: 1 });

export const Products = mongoose.model("Products", productSchema);
