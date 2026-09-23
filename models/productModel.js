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

  isAvailable: { type: Boolean, default: true },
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
  discountPercentage: { type: Number, default: 0 }
}, { timestamps: true });

export const Products = mongoose.model("Products", productSchema);
