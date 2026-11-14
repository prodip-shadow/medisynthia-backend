import mongoose from "mongoose";

const categorySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    slug: { type: String, unique: true, sparse: true, lowercase: true, trim: true },
    description: { type: String },
    imageUrl: { type: String },
    bannerUrl: { type: String, default: null },
    // discount percentage applied to all products in this category (0-100)
    discountPercentage: { type: Number, default: 0 }
  },
  { timestamps: true }
);

export const Category = mongoose.model("Category", categorySchema);
