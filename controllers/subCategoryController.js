import mongoose from "mongoose";
import { SubCategory } from "../models/subCategoryModel.js";
import { Products } from "../models/productModel.js";
import fs from "fs";
import path from "path";
import { slugify } from "../utils/seoHelper.js";
import { uploadFileAndCleanup, deleteFromCloudinary, cleanupLocalFile } from "../config/cloudinary.js";

const CATEGORY_DIR = path.resolve("uploads/subCategory");

export const addSubCategory = async (req, res) => {
  try {
    const { name, category, description, discountPercentage, slug } = req.body;
    const file = req.file;

    if (category && !mongoose.Types.ObjectId.isValid(category)) {
      cleanupLocalFile(file);
      return res.status(400).json({ message: "Invalid category ID" });
    }

    let imageUrl = null;
    if (file) {
      imageUrl = await uploadFileAndCleanup(file, "medisynthia/subCategory");
    }

    const generatedSlug = slug ? slugify(slug) : slugify(name);

    const subCategory = new SubCategory({
      name,
      slug: generatedSlug,
      category,
      description,
      discountPercentage: discountPercentage || 0,
      imageUrl,
    });

    await subCategory.save();

    res.status(201).json({
      success: true,
      message: "Subcategory created successfully",
      subCategory,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error creating subcategory",
      error: error.message,
    });
  }
};


// -------------------------
// Get All Subcategories
// -------------------------
export const getAllSubCategories = async (req, res) => {
  try {
    const subCategories = await SubCategory.find()
      .populate("category")
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: subCategories.length,
      subCategories,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error fetching subcategories",
      error: error.message,
    });
  }
};

// -------------------------
// Get Single Subcategory by ID
// -------------------------
export const getSubCategory = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid subcategory ID" });
    }

    const subCategory = await SubCategory.findById(id).populate("category");

    if (!subCategory) {
      return res.status(404).json({ message: "Subcategory not found" });
    }

    res.status(200).json({ success: true, subCategory });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error fetching subcategory",
      error: error.message,
    });
  }
};

// -------------------------
// Get Single Subcategory by Slug or ID with Paginated Products (For Subcategory Page)
// -------------------------
export const getSubCategoryBySlug = async (req, res) => {
  try {
    const { slug } = req.params;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    let subCategory = await SubCategory.findOne({ slug: slug.toLowerCase() }).populate("category");
    if (!subCategory && mongoose.Types.ObjectId.isValid(slug)) {
      subCategory = await SubCategory.findById(slug).populate("category");
    }

    if (!subCategory) {
      return res.status(404).json({
        success: false,
        message: "Subcategory not found",
      });
    }

    const products = await Products.find({ subCategory: subCategory._id })
      .skip(skip)
      .limit(limit)
      .populate("category")
      .populate("subCategory")
      .sort({ createdAt: -1 });

    const totalProducts = await Products.countDocuments({ subCategory: subCategory._id });

    res.status(200).json({
      success: true,
      subCategory,
      page,
      limit,
      totalProducts,
      totalPages: Math.ceil(totalProducts / limit),
      products,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error fetching subcategory details",
      error: error.message,
    });
  }
};

// -------------------------
// Get Subcategories by Category
// -------------------------
export const getSubCategoriesByCategory = async (req, res) => {
  try {
    const { categoryId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(categoryId)) {
      return res.status(400).json({ message: "Invalid category ID" });
    }

    const subCategories = await SubCategory.find({ category: categoryId })
      .populate("category")
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      count: subCategories.length,
      subCategories,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error fetching subcategories by category",
      error: error.message,
    });
  }
};
// -------------------------
// Update Subcategory
// -------------------------
export const updateSubCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, category, description, slug } = req.body;
    const discountPercentage =
      req.body.discountPercentage !== undefined
        ? Number(req.body.discountPercentage)
        : undefined;

    const file = req.file;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      cleanupLocalFile(file);
      return res.status(400).json({ message: "Invalid subcategory ID" });
    }

    const subCategory = await SubCategory.findById(id);
    if (!subCategory) {
      cleanupLocalFile(file);
      return res.status(404).json({ message: "Subcategory not found" });
    }

    if (category && !mongoose.Types.ObjectId.isValid(category)) {
      cleanupLocalFile(file);
      return res.status(400).json({ message: "Invalid category ID" });
    }

    // Replace old image if a new one is uploaded
    if (file) {
      const oldImageUrl = subCategory.imageUrl;
      subCategory.imageUrl = await uploadFileAndCleanup(file, "medisynthia/subCategory");
      if (oldImageUrl && oldImageUrl.startsWith("/uploads/")) {
        const oldFilePath = path.join(
          CATEGORY_DIR,
          path.basename(oldImageUrl)
        );
        if (fs.existsSync(oldFilePath)) fs.unlinkSync(oldFilePath);
      } else {
        await deleteFromCloudinary(oldImageUrl);
      }
    }

    if (name) {
      subCategory.name = name;
      if (!slug) subCategory.slug = slugify(name);
    }
    if (slug) subCategory.slug = slugify(slug);
    if (category) subCategory.category = category;
    if (description) subCategory.description = description;

    if (discountPercentage !== undefined) {
      if (
        isNaN(discountPercentage) ||
        discountPercentage < 0 ||
        discountPercentage > 100
      ) {
        return res
          .status(400)
          .json({ message: "discountPercentage must be a number between 0 and 100" });
      }

      subCategory.discountPercentage = discountPercentage;
    }

    await subCategory.save();
    if(discountPercentage !== undefined){
      await updateProduct(subCategory._id,discountPercentage);
    }
    res.status(200).json({
      success: true,
      message: "Subcategory updated successfully",
      subCategory,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error updating subcategory",
      error: error.message,
    });
  }
};


// -------------------------
// Delete Subcategory
// -------------------------
export const deleteSubCategory = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid subcategory ID" });
    }

    const subCategory = await SubCategory.findById(id);
    if (!subCategory) {
      return res.status(404).json({ message: "Subcategory not found" });
    }

    // Delete image if exists
    if (subCategory.imageUrl) {
      const filePath = path.join(
        CATEGORY_DIR,
        path.basename(subCategory.imageUrl)
      );
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }

    await subCategory.deleteOne();

    res.status(200).json({
      success: true,
      message: "Subcategory deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error deleting subcategory",
      error: error.message,
    });
  }
};

const updateProduct = async (subCategoryId,discountPercentage) => {
  try {
    // Update all products under this subcategory
    const product = await Products.find({ subCategory: subCategoryId });
    if(!product) return;
    await Products.updateMany(
      { subCategory: subCategoryId },
      { $set: { discountPercentage: discountPercentage } }
    ); 
  }
  catch (error) {
    console.error("Error updating products' discountPercentage:", error);
  }
};


