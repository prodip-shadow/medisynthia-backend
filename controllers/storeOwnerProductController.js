import { Products } from "../models/productModel.js";
import { Retailer } from "../models/retailerModel.js";
import mongoose from "mongoose";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { slugify, buildProductSeo } from "../utils/seoHelper.js";
import { computeEffectivePrice } from "./productController.js";
import { uploadFileAndCleanup, deleteFromCloudinary, cleanupLocalFile } from "../config/cloudinary.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Helper to get active retailer ID for logged-in user
const getRetailerIdFromReq = async (req) => {
  if (req.retailer && req.retailer._id) return req.retailer._id;
  const retailer = await Retailer.findOne({ userId: req.user._id, verificationStatus: "approved" });
  return retailer ? retailer._id : null;
};

// 1. Get products belonging to the logged-in Store Owner
export const getStoreOwnerProducts = async (req, res) => {
  try {
    const retailerId = await getRetailerIdFromReq(req);
    if (!retailerId) {
      return res.status(403).json({
        success: false,
        message: "Access denied. Verified Store Owner or Retailer account required.",
      });
    }

    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;
    const search = req.query.search?.trim();
    const category = req.query.category;
    const isAvailable = req.query.isAvailable;

    const filter = { storeOwner: retailerId };
    if (category && mongoose.Types.ObjectId.isValid(category)) filter.category = category;
    if (search) {
      filter.$or = [
        { productName: { $regex: search, $options: "i" } },
        { productGeneric: { $regex: search, $options: "i" } },
      ];
    }
    if (isAvailable !== undefined && isAvailable !== "") {
      filter.isAvailable = isAvailable === "true";
    }

    const products = await Products.find(filter)
      .populate("category", "name slug")
      .populate("subCategory", "name slug")
      .populate("supplier", "name")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Products.countDocuments(filter);

    const productsWithDetails = products.map((p) => {
      const priceInfo = computeEffectivePrice(p);
      const seo = buildProductSeo(p);
      return {
        ...p.toObject(),
        priceInfo,
        seo,
      };
    });

    return res.status(200).json({
      success: true,
      page,
      limit,
      totalProducts: total,
      totalPages: Math.ceil(total / limit),
      products: productsWithDetails,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// 2. Add product under the logged-in Store Owner's account
export const addStoreOwnerProduct = async (req, res) => {
  try {
    const retailerId = await getRetailerIdFromReq(req);
    if (!retailerId) {
      return res.status(403).json({
        success: false,
        message: "Access denied. Verified Store Owner or Retailer account required.",
      });
    }

    const file = req.file || (req.files && req.files[0]);
    const data = req.body || {};

    if (!data.productName) {
      cleanupLocalFile(file);
      return res.status(400).json({
        success: false,
        message: "Product name is required",
      });
    }

    const isCallForPrice = data.isCallForPrice === "true" || data.isCallForPrice === true;

    let price = 0;
    if (!isCallForPrice) {
      if (data.productPrice === undefined || data.productPrice === null || data.productPrice === "") {
        cleanupLocalFile(file);
        return res.status(400).json({
          success: false,
          message: "Product price is required when not marked as Call for Price",
        });
      }
      price = Number(data.productPrice);
      if (isNaN(price) || price < 0) {
        cleanupLocalFile(file);
        return res.status(400).json({
          success: false,
          message: "productPrice must be a non-negative number",
        });
      }
    }

    let imageUrl = typeof data.productImgUrl === "string" ? data.productImgUrl : "";
    if (file) {
      imageUrl = await uploadFileAndCleanup(file, "medisynthia/products");
    } else if (!imageUrl) {
      imageUrl = "/uploads/products/default-medicine.png";
    }

    let discount = 0;
    if (data.discountPercentage !== undefined && data.discountPercentage !== "") {
      discount = Number(data.discountPercentage);
      if (isNaN(discount) || discount < 0 || discount > 100) {
        return res.status(400).json({
          success: false,
          message: "discountPercentage must be between 0 and 100",
        });
      }
    }

    // Dynamic SEO Slug Generation
    let baseSlug = slugify(data.slug || data.productName);
    if (!baseSlug) baseSlug = `store-product-${Date.now()}`;
    let finalSlug = baseSlug;
    let counter = 1;
    while (await Products.findOne({ slug: finalSlug })) {
      finalSlug = `${baseSlug}-${counter}`;
      counter++;
    }

    const cleanObjectId = (val) => (val && mongoose.Types.ObjectId.isValid(val) ? val : undefined);

    const newProduct = await Products.create({
      storeOwner: retailerId,
      productName: data.productName.trim(),
      productGeneric: data.productGenericName || data.productGeneric || undefined,
      productSupplierName: data.productSupplierName || undefined,
      strength: data.strength || undefined,
      dose: data.dose || undefined,

      category: cleanObjectId(data.category),
      subCategory: cleanObjectId(data.subCategory),
      supplier: cleanObjectId(data.supplier),

      productImgUrl: imageUrl,
      productDescription: data.productDescription || undefined,
      sideEffect: data.sideEffect || undefined,

      productPrice: price,
      discountPercentage: discount,
      isAvailable: data.isAvailable === "true" || data.isAvailable === true || data.isAvailable === undefined,

      isCallForPrice,
      callForPriceHint: data.callForPriceHint?.trim() || undefined,

      isMedicine: data.isMedicine === "true" || data.isMedicine === true,
      dosageForm: data.dosageForm?.trim() || "",
      packSize: data.packSize?.trim() || "",
      prescriptionRequired: data.prescriptionRequired === "true" || data.prescriptionRequired === true,
      manufacturer: data.manufacturer?.trim() || "",

      slug: finalSlug,
      metaTitle: data.metaTitle?.trim() || undefined,
      metaDescription: data.metaDescription?.trim() || undefined,

      createdBy: req.user?._id || undefined,
      updatedBy: req.user?._id || undefined,
    });

    const priceInfo = computeEffectivePrice(newProduct);
    const seo = buildProductSeo(newProduct);

    return res.status(201).json({
      success: true,
      message: "Product added to your store panel successfully",
      newProduct: {
        ...newProduct.toObject(),
        priceInfo,
        seo,
      },
    });
  } catch (error) {
    console.error("Add store owner product error:", error);
    return res.status(500).json({
      success: false,
      message: "Error adding product to store panel",
      error: error.message,
    });
  }
};

// 3. Update Store Owner's product
export const updateStoreOwnerProduct = async (req, res) => {
  try {
    const retailerId = await getRetailerIdFromReq(req);
    if (!retailerId) {
      return res.status(403).json({
        success: false,
        message: "Access denied. Verified Store Owner or Retailer account required.",
      });
    }

    const { id } = req.params;
    const product = await Products.findOne({ _id: id, storeOwner: retailerId });

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found in your store catalog or unauthorized access",
      });
    }

    const data = req.body;
    const updatedFields = {};

    if (data.productName) updatedFields.productName = data.productName.trim();
    if (data.productGeneric !== undefined) updatedFields.productGeneric = data.productGeneric;
    if (data.productDescription !== undefined) updatedFields.productDescription = data.productDescription;
    if (data.strength !== undefined) updatedFields.strength = data.strength;
    if (data.dose !== undefined) updatedFields.dose = data.dose;
    if (data.sideEffect !== undefined) updatedFields.sideEffect = data.sideEffect;
    if (data.dosageForm !== undefined) updatedFields.dosageForm = data.dosageForm.trim();
    if (data.packSize !== undefined) updatedFields.packSize = data.packSize.trim();
    if (data.manufacturer !== undefined) updatedFields.manufacturer = data.manufacturer.trim();
    if (data.prescriptionRequired !== undefined) {
      updatedFields.prescriptionRequired = data.prescriptionRequired === "true" || data.prescriptionRequired === true;
    }
    if (data.isMedicine !== undefined) {
      updatedFields.isMedicine = data.isMedicine === "true" || data.isMedicine === true;
    }

    if (data.category && mongoose.Types.ObjectId.isValid(data.category)) updatedFields.category = data.category;
    if (data.subCategory && mongoose.Types.ObjectId.isValid(data.subCategory)) updatedFields.subCategory = data.subCategory;

    if (data.isCallForPrice !== undefined) {
      updatedFields.isCallForPrice = data.isCallForPrice === "true" || data.isCallForPrice === true;
    }
    if (data.callForPriceHint !== undefined) {
      updatedFields.callForPriceHint = data.callForPriceHint.trim();
    }

    if (data.productPrice !== undefined && data.productPrice !== "") {
      const price = Number(data.productPrice);
      if (isNaN(price) || price < 0) {
        return res.status(400).json({ success: false, message: "productPrice must be a non-negative number" });
      }
      updatedFields.productPrice = price;
    }

    if (data.discountPercentage !== undefined && data.discountPercentage !== "") {
      const discount = Number(data.discountPercentage);
      if (isNaN(discount) || discount < 0 || discount > 100) {
        return res.status(400).json({ success: false, message: "discountPercentage must be between 0 and 100" });
      }
      updatedFields.discountPercentage = discount;
    }

    if (data.isAvailable !== undefined) {
      updatedFields.isAvailable = data.isAvailable === "true" || data.isAvailable === true;
    }

    updatedFields.updatedBy = req.user?._id || undefined;

    if (req.file) {
      const oldUrl = product.productImgUrl;
      updatedFields.productImgUrl = await uploadFileAndCleanup(req.file, "medisynthia/products");
      if (oldUrl && oldUrl.startsWith("/uploads/")) {
        const oldPath = path.join(__dirname, "..", oldUrl);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      } else {
        await deleteFromCloudinary(oldUrl);
      }
    }

    const updatedProduct = await Products.findByIdAndUpdate(id, { $set: updatedFields }, { new: true, runValidators: true })
      .populate("category", "name slug")
      .populate("subCategory", "name slug");

    const priceInfo = computeEffectivePrice(updatedProduct);
    const seo = buildProductSeo(updatedProduct);

    return res.status(200).json({
      success: true,
      message: "Product updated successfully in your store panel",
      updatedProduct: {
        ...updatedProduct.toObject(),
        priceInfo,
        seo,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error updating product",
      error: error.message,
    });
  }
};

// 4. Delete Store Owner's product
export const deleteStoreOwnerProduct = async (req, res) => {
  try {
    const retailerId = await getRetailerIdFromReq(req);
    if (!retailerId) {
      return res.status(403).json({
        success: false,
        message: "Access denied. Verified Store Owner or Retailer account required.",
      });
    }

    const { id } = req.params;
    const product = await Products.findOneAndDelete({ _id: id, storeOwner: retailerId });

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found in your store catalog or unauthorized access",
      });
    }

    if (product.productImgUrl) {
      try {
        const imgPath = path.join(__dirname, "..", product.productImgUrl);
        if (fs.existsSync(imgPath)) fs.unlinkSync(imgPath);
      } catch (e) {
        console.error("Old image delete error:", e.message);
      }
    }

    return res.status(200).json({
      success: true,
      message: "Product deleted from your store panel successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error deleting product",
      error: error.message,
    });
  }
};

// 5. Store Owner Panel Stats
export const getStoreOwnerDashboardStats = async (req, res) => {
  try {
    const retailerId = await getRetailerIdFromReq(req);
    if (!retailerId) {
      return res.status(403).json({
        success: false,
        message: "Access denied. Verified Store Owner or Retailer account required.",
      });
    }

    const totalProducts = await Products.countDocuments({ storeOwner: retailerId });
    const availableProducts = await Products.countDocuments({ storeOwner: retailerId, isAvailable: true });
    const outOfStockProducts = await Products.countDocuments({ storeOwner: retailerId, isAvailable: false });
    const callForPriceProducts = await Products.countDocuments({ storeOwner: retailerId, isCallForPrice: true });
    const medicineProducts = await Products.countDocuments({ storeOwner: retailerId, isMedicine: true });

    return res.status(200).json({
      success: true,
      stats: {
        totalProducts,
        availableProducts,
        outOfStockProducts,
        callForPriceProducts,
        medicineProducts,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
