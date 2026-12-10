import { Category } from "../models/categoryModels.js";
import { SubCategory } from "../models/subCategoryModel.js";
import { Products } from "../models/productModel.js";
import fs from "fs";
import path from "path";
import { slugify } from "../utils/seoHelper.js";
import { uploadFileAndCleanup, deleteFromCloudinary, cleanupLocalFiles } from "../config/cloudinary.js";


const CATEGORY_DIR = path.join(process.cwd(), "uploads/category");


export const addCategory = async (req, res) => {
  try {
    const { name, description } = req.body;
    const discountPercentage = Number(req.body.discountPercentage);

    const file = req.files?.image?.[0] || req.file;
    const bannerFile = req.files?.banner?.[0];

    if (!name) {
      cleanupLocalFiles([file, bannerFile]);
      return res.status(400).json({ message: "Category name is required" });
    }

    const existing = await Category.findOne({ name });
    if (existing) {
      cleanupLocalFiles([file, bannerFile]);
      return res.status(400).json({ message: "Category already exists" });
    }

    if (isNaN(discountPercentage) || discountPercentage < 0 || discountPercentage > 100) {
      cleanupLocalFiles([file, bannerFile]);
      return res.status(400).json({
        message: "discountPercentage must be between 0 and 100",
      });
    }

    const resolvedImageUrl = file
      ? await uploadFileAndCleanup(file, "medisynthia/category")
      : null;
    const resolvedBannerUrl = bannerFile
      ? await uploadFileAndCleanup(bannerFile, "medisynthia/category")
      : req.body.bannerUrl?.trim() || null;

    const generatedSlug = req.body.slug ? slugify(req.body.slug) : slugify(name);

    const category = new Category({
      name,
      slug: generatedSlug,
      description,
      imageUrl: resolvedImageUrl,
      bannerUrl: resolvedBannerUrl,
      discountPercentage,
    });

    await category.save();
    if (discountPercentage >= 0) {
      // Find products in this category first
      const products = await Products.find({ category: category._id });

      if (products.length > 0) {
        await Products.updateMany(
          { category: category._id },
          { $set: { discountPercentage } }
        );
      }
    }

    res.status(201).json({
      success: true,
      message: "Category created & product discounts updated",
      category,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({
      message: "Error adding category",
      error: error.message,
    });
  }
};


// Get all categories with nested subcategories
export const getCategory = async (req, res) => {
  try {
    const categories = await Category.find().sort({ createdAt: -1 });
    const allSubCategories = await SubCategory.find();

    const categoriesWithSubs = categories.map(cat => {
      const subCategories = allSubCategories.filter(
        sub => sub.category && sub.category.toString() === cat._id.toString()
      );
      return {
        ...cat.toObject(),
        subCategories,
      };
    });

    res.status(200).json({
      success: true,
      count: categoriesWithSubs.length,
      categories: categoriesWithSubs,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: "Error fetching categories", error: error.message });
  }
};

// Get single category by Slug or ID with its subcategories and paginated products (For Category Page)
export const getCategoryBySlug = async (req, res) => {
  try {
    const { slug } = req.params;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    // Search by slug first, or by ObjectId if valid
    let category = await Category.findOne({ slug: slug.toLowerCase() });
    if (!category && slug.match(/^[0-9a-fA-F]{24}$/)) {
      category = await Category.findById(slug);
    }

    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Category not found",
      });
    }

    // Fetch related subcategories for filter sidebar
    const subCategories = await SubCategory.find({ category: category._id });

    // Fetch products belonging to this category
    const products = await Products.find({ category: category._id })
      .skip(skip)
      .limit(limit)
      .populate('subCategory')
      .sort({ createdAt: -1 });

    const totalProducts = await Products.countDocuments({ category: category._id });

    res.status(200).json({
      success: true,
      category,
      subCategories,
      page,
      limit,
      totalProducts,
      totalPages: Math.ceil(totalProducts / limit),
      products,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error fetching category details",
      error: error.message,
    });
  }
};


// search category
export const searchCategory = async (req, res) => {
  try {
    const q = req.params.q?.trim();
    if (!q || q === undefined) {
      return res.status(400).json({
        success: false,
        message: "Search query is required"
      });
    }
    const categories = await Category.find({
      $or: [
        { name: { $regex: q, $options: "i" } },
      ]
    }).limit(20);

    if (categories.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Category not found"
      });
    }
    res.status(200).json({
      success: true,
      message: "Category found!",
      categories
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error searching category",
      error: error.message
    });
  }
}

// Update category (replace image if new uploaded)
export const updateCategory = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, slug } = req.body;
    const discountPercentage = Number(req.body.discountPercentage);
    const file = req.files?.image?.[0] || req.file;
    const bannerFile = req.files?.banner?.[0];
    const category = await Category.findById(id);
    if (!category) {
      cleanupLocalFiles([file, bannerFile]);
      return res.status(404).json({ message: "Category not found" });
    }

    if (file) {
      const oldImageUrl = category.imageUrl;
      category.imageUrl = await uploadFileAndCleanup(file, "medisynthia/category");
      if (oldImageUrl && oldImageUrl.startsWith("/uploads/category/")) {
        const oldFilePath = path.join(CATEGORY_DIR, path.basename(oldImageUrl));
        if (fs.existsSync(oldFilePath)) fs.unlinkSync(oldFilePath);
      } else {
        await deleteFromCloudinary(oldImageUrl);
      }
    }

    if (bannerFile) {
      const oldBannerUrl = category.bannerUrl;
      category.bannerUrl = await uploadFileAndCleanup(bannerFile, "medisynthia/category");
      if (oldBannerUrl && oldBannerUrl.startsWith("/uploads/category/")) {
        const oldBannerPath = path.join(CATEGORY_DIR, path.basename(oldBannerUrl));
        if (fs.existsSync(oldBannerPath)) fs.unlinkSync(oldBannerPath);
      } else {
        await deleteFromCloudinary(oldBannerUrl);
      }
    } else if (req.body.bannerUrl !== undefined) {
      const nextBanner = req.body.bannerUrl.trim();
      if (!nextBanner && category.bannerUrl) {
        if (category.bannerUrl.startsWith("/uploads/category/")) {
          const oldBannerPath = path.join(CATEGORY_DIR, path.basename(category.bannerUrl));
          if (fs.existsSync(oldBannerPath)) fs.unlinkSync(oldBannerPath);
        } else {
          await deleteFromCloudinary(category.bannerUrl);
        }
      }
      category.bannerUrl = nextBanner || null;
    }

    if (name) {
      category.name = name;
      if (!slug) category.slug = slugify(name);
    }
    if (slug) category.slug = slugify(slug);
    if (description) category.description = description;
    if (discountPercentage !== undefined) {
      if (isNaN(discountPercentage) || discountPercentage < 0 || discountPercentage > 100) {
        return res.status(400).json({ message: "discountPercentage must be a number between 0 and 100" });
      }
      category.discountPercentage = discountPercentage;
    }
    await category.save();

    if (discountPercentage >= 0) {
      // Check if any products exist
      const productsExist = await Products.exists({ category: category._id });

      if (productsExist) {
        await Products.updateMany(
          { category: category._id },
          { $set: { discountPercentage } }
        );
        
      } 
    }

    res.status(200).json({
      message: "Category updated", category
    });
  } catch (error) {
    res.status(500).json({ message: "Error updating category", error: error.message });
  }
};

// Delete category (with image cleanup)
export const deleteCategory = async (req, res) => {
  try {
    const { id } = req.params;

    const category = await Category.findById(id);
    if (!category) {
      return res.status(404).json({ message: "Category not found" });
    }

    // 🗑 Delete image if exists
    if (category.imageUrl) {
      const filePath = path.join(CATEGORY_DIR, path.basename(category.imageUrl));
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
    if (category.bannerUrl && category.bannerUrl.startsWith("/uploads/category/")) {
      const bannerPath = path.join(CATEGORY_DIR, path.basename(category.bannerUrl));
      if (fs.existsSync(bannerPath)) {
        fs.unlinkSync(bannerPath);
      }
    }

    await category.deleteOne();

    res.status(200).json({ message: "Category deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: "Error deleting category", error: error.message });
  }
};


