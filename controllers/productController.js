import { Products } from "../models/productModel.js";
import { Category } from "../models/categoryModels.js";
import { SubCategory } from "../models/subCategoryModel.js";
import { User } from "../models/userModel.js";
import { Retailer } from "../models/retailerModel.js";
import mongoose from "mongoose";
import fs from "fs";
import path from 'path';
import { fileURLToPath } from "url";
import { slugify, buildProductSeo, normalizeProductCanonicalPath } from "../utils/seoHelper.js";
import { uploadFileAndCleanup, deleteFromCloudinary, cleanupLocalFile } from "../config/cloudinary.js";
import {
  rankProductsBySmartSearch,
  rankCategoriesBySmartSearch,
  normalizeSearchText,
} from "../utils/smartSearchHelper.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Helper to fallback-populate creator/editor info if created by store owner/user (#16)
export const populateCreators = async (products) => {
  if (!products) return;
  const list = Array.isArray(products) ? products : [products];
  if (list.length === 0) return;

  const missingUserIds = new Set();
  for (const p of list) {
    const rawC = p._doc?.createdBy ?? p.createdBy;
    if (rawC && (!p.createdBy || !p.createdBy.username)) {
      const idStr = rawC._id ? rawC._id.toString() : rawC.toString();
      if (mongoose.Types.ObjectId.isValid(idStr)) missingUserIds.add(idStr);
    }
    const rawU = p._doc?.updatedBy ?? p.updatedBy;
    if (rawU && (!p.updatedBy || !p.updatedBy.username)) {
      const idStr = rawU._id ? rawU._id.toString() : rawU.toString();
      if (mongoose.Types.ObjectId.isValid(idStr)) missingUserIds.add(idStr);
    }
  }

  let userMap = new Map();
  if (missingUserIds.size > 0) {
    const users = await User.find({ _id: { $in: Array.from(missingUserIds) } }).select("username email phone");
    users.forEach((u) => {
      userMap.set(u._id.toString(), { _id: u._id, username: u.username, email: u.email, phone: u.phone });
    });
  }

  for (const p of list) {
    const cId = (p._doc?.createdBy ?? p.createdBy)?._id?.toString() || (p._doc?.createdBy ?? p.createdBy)?.toString();
    if ((!p.createdBy || !p.createdBy.username) && cId && userMap.has(cId)) {
      p.createdBy = userMap.get(cId);
    } else if ((!p.createdBy || !p.createdBy.username) && p.storeOwner?.shopName) {
      p.createdBy = { username: `${p.storeOwner.shopName} (Retailer)` };
    }

    const uId = (p._doc?.updatedBy ?? p.updatedBy)?._id?.toString() || (p._doc?.updatedBy ?? p.updatedBy)?.toString();
    if ((!p.updatedBy || !p.updatedBy.username) && uId && userMap.has(uId)) {
      p.updatedBy = userMap.get(uId);
    }
  }
};

// Helper to compute effective price considering Call for Price and hierarchy discounts
export const computeEffectivePrice = (p) => {
  if (!p) return { originalPrice: 0, discountPercentage: 0, effectivePrice: 0, isCallForPrice: false };
  
  if (p.isCallForPrice) {
    return {
      isCallForPrice: true,
      callForPriceHint: p.callForPriceHint || "Please call for price and availability: +8801XXXXXXXXX",
      originalPrice: 0,
      discountPercentage: 0,
      effectivePrice: 0
    };
  }

  const price = Number(p.productPrice) || 0;
  const prodDisc = Number(p.discountPercentage) || 0;
  const subDisc = p.subCategory ? Number(p.subCategory.discountPercentage || 0) : 0;
  const catDisc = p.category ? Number(p.category.discountPercentage || 0) : 0;

  let applied = 0;
  if (prodDisc > 0) applied = prodDisc;
  else if (subDisc > 0) applied = subDisc;
  else if (catDisc > 0) applied = catDisc;

  const effective = +(price * (1 - applied / 100)).toFixed(2);
  return { 
    isCallForPrice: false,
    originalPrice: price, 
    discountPercentage: applied, 
    effectivePrice: effective 
  };
};

export const getProduct = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const category = req.query.category;
    const subCategory = req.query.subCategory;
    const search = req.query.search;
    const exclude = req.query.exclude;
    const productGeneric = req.query.productGeneric;
    const isAvailable = req.query.isAvailable;
    const isCallForPrice = req.query.isCallForPrice;

    const skip = (page - 1) * limit;

    // Build filter object (hide pending/rejected retailer products from public storefront)
    const filter = {
      approvalStatus: { $nin: ['pending', 'rejected'] },
    };
    if (category) {
      if (mongoose.Types.ObjectId.isValid(category)) {
        filter.category = category;
      } else {
        const escapedCat = String(category).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const escapedCatSpaces = String(category).replace(/[-_]/g, ' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const catDoc = await Category.findOne({
          $or: [
            { name: new RegExp(`^${escapedCatSpaces}$`, 'i') },
            { slug: category },
            { name: new RegExp(`^${escapedCat}$`, 'i') }
          ]
        });
        if (catDoc) {
          filter.category = catDoc._id;
        } else {
          filter.category = new mongoose.Types.ObjectId();
        }
      }
    }
    if (subCategory) {
      if (mongoose.Types.ObjectId.isValid(subCategory)) {
        filter.subCategory = subCategory;
      } else {
        const escapedSubCat = String(subCategory).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const escapedSubCatSpaces = String(subCategory).replace(/[-_]/g, ' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const subCatDoc = await SubCategory.findOne({
          $or: [
            { name: new RegExp(`^${escapedSubCatSpaces}$`, 'i') },
            { slug: subCategory },
            { name: new RegExp(`^${escapedSubCat}$`, 'i') }
          ]
        });
        if (subCatDoc) {
          filter.subCategory = subCatDoc._id;
        } else {
          filter.subCategory = new mongoose.Types.ObjectId();
        }
      }
    }
    if (productGeneric) {
      if (mongoose.Types.ObjectId.isValid(productGeneric)) {
        filter.productGeneric = productGeneric;
      } else {
        const escapedGen = String(productGeneric).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        filter.productGeneric = new RegExp(`^${escapedGen}$`, 'i');
      }
    }
    if (req.query.isMedicine === 'true') {
      filter.isMedicine = true;
    }
    if (search) {
      const escapedSearch = String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { productName: { $regex: escapedSearch, $options: 'i' } },
        { productGeneric: { $regex: escapedSearch, $options: 'i' } },
        { description: { $regex: escapedSearch, $options: 'i' } }
      ];
    }
    if (isAvailable !== undefined && isAvailable !== null && isAvailable !== '') {
      filter.isAvailable = isAvailable === 'true';
    }
    if (isCallForPrice !== undefined && isCallForPrice !== null && isCallForPrice !== '') {
      filter.isCallForPrice = isCallForPrice === 'true';
    }
    if (exclude && mongoose.Types.ObjectId.isValid(exclude)) {
      filter._id = { $ne: new mongoose.Types.ObjectId(exclude) };
    }

    let products = await Products.find(filter)
      .skip(skip)
      .limit(limit)
      .populate('category')
      .populate('subCategory')
      .populate('productGeneric')
      .populate('createdBy', 'username')
      .populate('updatedBy', 'username')
      .populate('storeOwner', 'shopName ownerName')
      .sort({ createdAt: -1 });
    let total = await Products.countDocuments(filter);
    let fuzzyMatched = false;

    // Smart fuzzy fallback when exact/regex search yields no results (e.g., typos like "paracitomal")
    if (search && total === 0) {
      const baseFilter = { ...filter };
      delete baseFilter.$or;

      const candidates = await Products.find(baseFilter)
        .populate('category')
        .populate('subCategory')
        .populate('productGeneric')
        .populate('createdBy', 'username')
        .populate('updatedBy', 'username')
        .populate('storeOwner', 'shopName ownerName')
        .limit(500)
        .sort({ createdAt: -1 });

      const ranked = rankProductsBySmartSearch(candidates, search);
      total = ranked.length;
      products = ranked.slice(skip, skip + limit).map((entry) => entry.product);
      fuzzyMatched = total > 0;
    }

    await populateCreators(products);

    if (!products || products.length === 0) {
      return res.status(200).json({
        success: true,
        page,
        limit,
        totalProducts: 0,
        totalPages: 0,
        fuzzyMatched: false,
        products: []
      });
    }

    const productsWithDetails = products.map(p => {
      const priceInfo = computeEffectivePrice(p);
      const seo = buildProductSeo(p);
      const formattedDetails = {
        isMedicine: p.isMedicine || false,
        sellingUnit: p.sellingUnit || '',
        dosageForm: p.dosageForm || p.dose || '',
        packSize: p.packSize || '',
        strength: p.strength || '',
        prescriptionRequired: p.prescriptionRequired || false,
        manufacturer: p.manufacturer || p.productSupplierName || '',
        sideEffect: p.sideEffect || '',
      };
      return { 
        ...p.toObject(), 
        priceInfo,
        seo,
        formattedDetails
      };
    });

    return res.status(200).json({
      success: true,
      page,
      limit,
      totalProducts: total,
      totalPages: Math.ceil(total / limit),
      fuzzyMatched,
      products: productsWithDetails
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

export const getProductById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Product ID is required"
      });
    }

    let product = null;
    if (mongoose.Types.ObjectId.isValid(id)) {
      product = await Products.findOne({ _id: id, approvalStatus: { $nin: ['pending', 'rejected'] } })
        .populate("category")
        .populate("subCategory")
        .populate("supplier")
        .populate("productGeneric")
        .populate("createdBy", "username email phone")
        .populate("updatedBy", "username email phone")
        .populate("storeOwner", "shopName ownerName phone");
    } else {
      product = await Products.findOne({ slug: id.toLowerCase(), approvalStatus: { $nin: ['pending', 'rejected'] } })
        .populate("category")
        .populate("subCategory")
        .populate("supplier")
        .populate("productGeneric")
        .populate("createdBy", "username email phone")
        .populate("updatedBy", "username email phone")
        .populate("storeOwner", "shopName ownerName phone");
    }

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found"
      });
    }

    await populateCreators(product);

    // Auto-populate slug & canonicalUrl for existing products if missing
    if (product && !product.slug && product.productName) {
      try {
        let baseSlug = slugify(product.productName);
        if (baseSlug) {
          let finalSlug = baseSlug;
          let counter = 1;
          while (await Products.findOne({ slug: finalSlug, _id: { $ne: product._id } })) {
            finalSlug = `${baseSlug}-${counter}`;
            counter++;
          }
          product.slug = finalSlug;
          product.canonicalUrl = normalizeProductCanonicalPath(product.canonicalUrl, finalSlug, product._id);
          await product.save();
        }
      } catch (slugSaveErr) {
        console.error("Warning: Auto-populating slug error:", slugSaveErr.message);
      }
    }

    const priceInfo = computeEffectivePrice(product);
    const seo = buildProductSeo(product);

    return res.status(200).json({
      success: true,
      product: {
        ...product.toObject(),
        priceInfo,
        seo
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

export const getProductBySlug = async (req, res) => {
  try {
    const { slug } = req.params;
    if (!slug) {
      return res.status(400).json({
        success: false,
        message: "Product slug is required"
      });
    }

    const normalizedSlug = slug.trim().toLowerCase();

    let product = await Products.findOne({ slug: normalizedSlug, approvalStatus: { $nin: ['pending', 'rejected'] } })
      .populate("category")
      .populate("subCategory")
      .populate("supplier")
      .populate("productGeneric")
      .populate("createdBy", "username email phone")
      .populate("updatedBy", "username email phone")
      .populate("storeOwner", "shopName ownerName phone");

    // Fallback 1: Check if slug is a valid MongoDB ObjectId (for backwards compatibility)
    if (!product && mongoose.Types.ObjectId.isValid(slug)) {
      product = await Products.findOne({ _id: slug, approvalStatus: { $nin: ['pending', 'rejected'] } })
        .populate("category")
        .populate("subCategory")
        .populate("supplier")
        .populate("productGeneric")
        .populate("createdBy", "username email phone")
        .populate("updatedBy", "username email phone")
        .populate("storeOwner", "shopName ownerName phone");

      if (product && !product.slug && product.productName) {
        try {
          let baseSlug = slugify(product.productName);
          if (baseSlug) {
            let finalSlug = baseSlug;
            let counter = 1;
            while (await Products.findOne({ slug: finalSlug, _id: { $ne: product._id } })) {
              finalSlug = `${baseSlug}-${counter}`;
              counter++;
            }
            product.slug = finalSlug;
            product.canonicalUrl = normalizeProductCanonicalPath(product.canonicalUrl, finalSlug, product._id);
            await product.save();
          }
        } catch (slugSaveErr) {
          console.error("Warning: Auto-populating slug error:", slugSaveErr.message);
        }
      }
    }

    // Fallback 2: Support existing products that don't have a persisted slug yet
    if (!product) {
      const unsluggedProducts = await Products.find({
        $or: [{ slug: { $exists: false } }, { slug: null }, { slug: "" }]
      })
        .populate("category")
        .populate("subCategory")
        .populate("supplier")
        .populate("productGeneric")
        .populate("createdBy", "username email phone")
        .populate("updatedBy", "username email phone")
        .populate("storeOwner", "shopName ownerName phone");

      const match = unsluggedProducts.find(p => slugify(p.productName) === normalizedSlug);
      if (match) {
        product = match;
        // Lazily persist the slug & canonicalUrl for future direct lookups
        try {
          product.slug = normalizedSlug;
          product.canonicalUrl = normalizeProductCanonicalPath(product.canonicalUrl, normalizedSlug, product._id);
          await product.save();
        } catch (saveErr) {
          console.error("Warning: Error auto-saving slug for existing product:", saveErr.message);
        }
      }
    }

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found"
      });
    }

    await populateCreators(product);

    const priceInfo = computeEffectivePrice(product);
    const seo = buildProductSeo(product);

    return res.status(200).json({
      success: true,
      product: {
        ...product.toObject(),
        priceInfo,
        seo
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};



export const addProduct = async (req, res) => {
  const file = req.file;
  try {
    if (!file) {
      return res.status(400).json({
        success: false,
        message: "Product image is required",
      });
    }

    const data = req.body;

    const isCallForPrice = data.isCallForPrice === "true" || data.isCallForPrice === true;

    // Validate required fields
    if (!data.productName) {
      cleanupLocalFile(file);
      return res.status(400).json({
        success: false,
        message: "Product name is required",
      });
    }

    // Price validation: If not Call for Price, price is required and must be non-negative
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
    } else if (data.productPrice !== undefined && data.productPrice !== null && data.productPrice !== "") {
      price = Number(data.productPrice) || 0;
    }

    const imageUrl = await uploadFileAndCleanup(file, "medisynthia/products");

    // Parse and validate discountPercentage
    let discount = 0;
    if (data.discountPercentage !== undefined) {
      discount = Number(data.discountPercentage);
      if (isNaN(discount) || discount < 0 || discount > 100) {
        return res.status(400).json({
          success: false,
          message: "discountPercentage must be between 0 and 100",
        });
      }
    }

    // Dynamic SEO: Generate unique slug
    let baseSlug = slugify(data.slug || data.productName);
    if (!baseSlug) baseSlug = `product-${Date.now()}`;
    let finalSlug = baseSlug;
    let counter = 1;
    while (await Products.findOne({ slug: finalSlug })) {
      finalSlug = `${baseSlug}-${counter}`;
      counter++;
    }

    // Process keywords
    let keywordsArr = [];
    if (data.keywords) {
      if (Array.isArray(data.keywords)) {
        keywordsArr = data.keywords.map(k => String(k).trim()).filter(Boolean);
      } else if (typeof data.keywords === "string") {
        keywordsArr = data.keywords.split(",").map(k => k.trim()).filter(Boolean);
      }
    }

    // Helper to clean empty ObjectId fields
    const cleanObjectId = (val) => {
      if (!val || val === "") return undefined;
      return mongoose.Types.ObjectId.isValid(val) ? val : undefined;
    };

    const autoSeo = buildProductSeo({
      productName: data.productName.trim(),
      productGeneric: data.productGenericName || "",
      strength: data.strength || "",
      productDescription: data.productDescription || "",
      manufacturer: data.manufacturer || "",
      dosageForm: data.dosageForm || "",
      slug: finalSlug,
      metaTitle: data.metaTitle?.trim(),
      metaDescription: data.metaDescription?.trim(),
      keywords: keywordsArr,
      canonicalUrl: data.canonicalUrl?.trim(),
    });

    const newProduct = await Products.create({
      productId: data.productId || undefined,
      productName: data.productName.trim(),
      productGeneric: data.productGenericName || undefined,
      productSupplierName: data.productSupplierName || data.productSuplier || undefined,

      strength: data.strength || undefined,
      dose: data.dose || undefined,

      category: cleanObjectId(data.category),
      subCategory: cleanObjectId(data.subCategory),
      supplier: cleanObjectId(data.supplier),

      productImgUrl: imageUrl,
      productDescription: data.productDescription || undefined,
      sideEffect: data.sideEffect || undefined,

      sellingUnit: data.sellingUnit?.trim() || "",
      unitPrice: data.unitPrice !== undefined && data.unitPrice !== "" && !isNaN(Number(data.unitPrice)) ? Number(data.unitPrice) : null,
      stripPrice: data.stripPrice !== undefined && data.stripPrice !== "" && !isNaN(Number(data.stripPrice)) ? Number(data.stripPrice) : null,
      packPriceInfo: data.packPriceInfo?.trim() || "",
      indications: data.indications?.trim() || "",
      pharmacology: data.pharmacology?.trim() || "",
      dosageAdministration: data.dosageAdministration?.trim() || "",
      drugInteractions: data.drugInteractions?.trim() || "",
      contraindications: data.contraindications?.trim() || "",
      precautionsWarnings: data.precautionsWarnings?.trim() || "",
      pregnancyLactation: data.pregnancyLactation?.trim() || "",
      storageConditions: data.storageConditions?.trim() || "",
      dosageForm: data.dosageForm?.trim() || "",
      packSize: data.packSize?.trim() || "",
      manufacturer: data.manufacturer?.trim() || "",
      isMedicine: data.isMedicine === "true" || data.isMedicine === true,
      prescriptionRequired: data.prescriptionRequired === "true" || data.prescriptionRequired === true,

      productPrice: price,
      discountPercentage: discount,
      isAvailable: data.isAvailable === "true" || data.isAvailable === true,

      // Call for Price fields
      isCallForPrice,
      callForPriceHint: data.callForPriceHint?.trim() || undefined,

      // Auto-generated & persisted SEO fields
      slug: finalSlug,
      metaTitle: autoSeo.metaTitle,
      metaDescription: autoSeo.metaDescription,
      keywords: autoSeo.keywords,
      canonicalUrl: autoSeo.canonicalUrl,

      // Editor tracking (#16)
      createdBy: req.admin || undefined,
      updatedBy: req.admin || undefined,
    });

    const priceInfo = computeEffectivePrice(newProduct);
    const seo = buildProductSeo(newProduct);

    return res.status(201).json({
      success: true,
      message: "Product added successfully",
      newProduct: {
        ...newProduct.toObject(),
        priceInfo,
        seo
      },
    });

  } catch (error) {
    console.error("Add product error:", error);
    return res.status(500).json({
      success: false,
      message: "Error adding product",
      error: error.message,
    });
  }
};



export const updateProduct = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Valid Product ID is required",
      });
    }

    const data = req.body;

    const product = await Products.findById(id);
    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    // Helper: clean ObjectId fields
    const cleanObjectId = (val) => {
      if (!val || val === "") return undefined;
      return mongoose.Types.ObjectId.isValid(val) ? val : undefined;
    };

    // Build only allowed updated fields
    const updatedFields = {
      productName: data.productName?.trim(),
      productGeneric: data.productGenericName || undefined,
      productSupplierName: data.productSupplierName || data.productSuplier || undefined,
      strength: data.strength || undefined,
      dose: data.dose || undefined,

      category: cleanObjectId(data.category),
      subCategory: cleanObjectId(data.subCategory),
      supplier: cleanObjectId(data.supplier),

      productDescription: data.productDescription || undefined,
      sideEffect: data.sideEffect || undefined,

      sellingUnit: data.sellingUnit !== undefined ? data.sellingUnit.trim() : undefined,
      unitPrice: data.unitPrice !== undefined ? (data.unitPrice === "" ? null : Number(data.unitPrice)) : undefined,
      stripPrice: data.stripPrice !== undefined ? (data.stripPrice === "" ? null : Number(data.stripPrice)) : undefined,
      packPriceInfo: data.packPriceInfo !== undefined ? data.packPriceInfo.trim() : undefined,
      indications: data.indications !== undefined ? data.indications.trim() : undefined,
      pharmacology: data.pharmacology !== undefined ? data.pharmacology.trim() : undefined,
      dosageAdministration: data.dosageAdministration !== undefined ? data.dosageAdministration.trim() : undefined,
      drugInteractions: data.drugInteractions !== undefined ? data.drugInteractions.trim() : undefined,
      contraindications: data.contraindications !== undefined ? data.contraindications.trim() : undefined,
      precautionsWarnings: data.precautionsWarnings !== undefined ? data.precautionsWarnings.trim() : undefined,
      pregnancyLactation: data.pregnancyLactation !== undefined ? data.pregnancyLactation.trim() : undefined,
      storageConditions: data.storageConditions !== undefined ? data.storageConditions.trim() : undefined,
      dosageForm: data.dosageForm !== undefined ? data.dosageForm.trim() : undefined,
      packSize: data.packSize !== undefined ? data.packSize.trim() : undefined,
      manufacturer: data.manufacturer !== undefined ? data.manufacturer.trim() : undefined,
      isMedicine: data.isMedicine !== undefined ? (data.isMedicine === "true" || data.isMedicine === true) : undefined,
      prescriptionRequired: data.prescriptionRequired !== undefined ? (data.prescriptionRequired === "true" || data.prescriptionRequired === true) : undefined,

      isAvailable: data.isAvailable !== undefined ? (data.isAvailable === "true" || data.isAvailable === true) : undefined,
    };

    // Call for Price updates
    if (data.isCallForPrice !== undefined) {
      updatedFields.isCallForPrice = data.isCallForPrice === "true" || data.isCallForPrice === true;
    }
    if (data.callForPriceHint !== undefined) {
      updatedFields.callForPriceHint = data.callForPriceHint.trim();
    }

    // Price validation (if updating)
    if (data.productPrice !== undefined) {
      const price = Number(data.productPrice);
      if (isNaN(price) || price < 0) {
        return res.status(400).json({
          success: false,
          message: "productPrice must be a non-negative number",
        });
      }
      updatedFields.productPrice = price;
    }

    // Discount validation (if updating)
    if (data.discountPercentage !== undefined) {
      const discount = Number(data.discountPercentage);
      if (isNaN(discount) || discount < 0 || discount > 100) {
        return res.status(400).json({
          success: false,
          message: "discountPercentage must be between 0 and 100",
        });
      }
      updatedFields.discountPercentage = discount;
    }

    // Dynamic SEO updates
    if (data.slug) {
      const baseSlug = slugify(data.slug);
      if (baseSlug) {
        let finalSlug = baseSlug;
        let counter = 1;
        while (await Products.findOne({ slug: finalSlug, _id: { $ne: id } })) {
          finalSlug = `${baseSlug}-${counter}`;
          counter++;
        }
        updatedFields.slug = finalSlug;
      }
    } else if (!product.slug && (data.productName || product.productName)) {
      const baseSlug = slugify(data.productName || product.productName);
      if (baseSlug) {
        let finalSlug = baseSlug;
        let counter = 1;
        while (await Products.findOne({ slug: finalSlug, _id: { $ne: id } })) {
          finalSlug = `${baseSlug}-${counter}`;
          counter++;
        }
        updatedFields.slug = finalSlug;
      }
    }

    const effectiveSlug = updatedFields.slug || product.slug || "";
    if (data.metaTitle !== undefined) updatedFields.metaTitle = data.metaTitle.trim();
    if (data.metaDescription !== undefined) updatedFields.metaDescription = data.metaDescription.trim();
    if (data.canonicalUrl !== undefined) {
      updatedFields.canonicalUrl = normalizeProductCanonicalPath(
        data.canonicalUrl,
        effectiveSlug,
        id
      );
    } else if (
      updatedFields.slug ||
      !product.canonicalUrl ||
      /^\/?products\//i.test(product.canonicalUrl.trim())
    ) {
      updatedFields.canonicalUrl = normalizeProductCanonicalPath("", effectiveSlug, id);
    }
    if (data.keywords !== undefined) {
      if (Array.isArray(data.keywords)) {
        updatedFields.keywords = data.keywords.map(k => String(k).trim()).filter(Boolean);
      } else if (typeof data.keywords === "string") {
        updatedFields.keywords = data.keywords.split(",").map(k => k.trim()).filter(Boolean);
      }
    }

    // Handle image update -> Upload to Cloudinary
    if (req.file) {
      const oldUrl = product.productImgUrl;
      updatedFields.productImgUrl = await uploadFileAndCleanup(req.file, "medisynthia/products");
      if (oldUrl && oldUrl.startsWith("/uploads/")) {
        const oldImagePath = path.join(__dirname, "..", oldUrl);
        if (fs.existsSync(oldImagePath)) {
          fs.unlinkSync(oldImagePath);
        }
      } else {
        await deleteFromCloudinary(oldUrl);
      }
    }

    // Record editor who updated the product (#16)
    if (req.admin) {
      updatedFields.updatedBy = req.admin;
    }

    // Remove undefined keys so MongoDB won't overwrite fields with undefined
    Object.keys(updatedFields).forEach(
      (key) => updatedFields[key] === undefined && delete updatedFields[key]
    );

    const updatedProduct = await Products.findByIdAndUpdate(
      id,
      { $set: updatedFields },
      { new: true, runValidators: true }
    )
      .populate("createdBy", "username email phone")
      .populate("updatedBy", "username email phone");

    const priceInfo = computeEffectivePrice(updatedProduct);
    const seo = buildProductSeo(updatedProduct);

    return res.status(200).json({
      success: true,
      message: "Product updated successfully",
      updatedProduct: {
        ...updatedProduct.toObject(),
        priceInfo,
        seo
      },
    });

  } catch (error) {
    console.error("Update product error:", error);
    return res.status(500).json({
      success: false,
      message: "Error updating product",
      error: error.message,
    });
  }
};


export const deleteProduct = async (req, res) => {
  try {
    const productId = req.params.id;

    if (!productId) {
      return res.status(400).json({
        success: false,
        message: "Product ID is required",
      });
    }

    const product = await Products.findByIdAndDelete(productId);

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Product deleted successfully",
    });

  } catch (error) {
    console.error("Delete Product Error:", error);
    return res.status(500).json({
      success: false,
      message: "Server error, please try again later",
    });
  }
};

export const isAvailable = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Product ID is required"
      });
    }

    const product = await Products.findById(id);
    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found"
      });
    }
    product.isAvailable = !product.isAvailable;
    if (req.admin) {
      product.updatedBy = req.admin;
    }
    await product.save();

    return res.status(200).json({
      success: true,
      message: "Availability updated successfully",
      product   // return updated product
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message
    });
  }
};

// Update product discount percentage
export const updateProductDiscount = async (req, res) => {
  try {
    const { id } = req.params;
    const { discountPercentage } = req.body;

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Product ID is required"
      });
    }

    if (discountPercentage === undefined || discountPercentage === null) {
      return res.status(400).json({
        success: false,
        message: "discountPercentage is required"
      });
    }

    const discount = Number(discountPercentage);
    if (isNaN(discount) || discount < 0 || discount > 100) {
      return res.status(400).json({
        success: false,
        message: "discountPercentage must be a number between 0 and 100"
      });
    }

    const product = await Products.findById(id);
    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found"
      });
    }

    product.discountPercentage = discount;
    if (req.admin) {
      product.updatedBy = req.admin;
    }
    await product.save();

    return res.status(200).json({
      success: true,
      message: "Product discount updated successfully",
      product
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error updating product discount",
      error: error.message
    });
  }
};

// Remove/Reset product discount (set to 0)
export const removeProductDiscount = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Product ID is required"
      });
    }

    const product = await Products.findById(id);
    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found"
      });
    }

    product.discountPercentage = 0;
    if (req.admin) {
      product.updatedBy = req.admin;
    }
    await product.save();

    return res.status(200).json({
      success: true,
      message: "Product discount removed successfully",
      product
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error removing product discount",
      error: error.message
    });
  }
};

// Get product discount details
export const getProductDiscount = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Product ID is required"
      });
    }

    const product = await Products.findById(id).select('_id productName productPrice discountPercentage').populate('category', 'discountPercentage').populate('subCategory', 'discountPercentage');

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found"
      });
    }

    // compute effective discount
    const computeDiscount = (p) => {
      const prodDisc = Number(p.discountPercentage) || 0;
      const subDisc = p.subCategory ? Number(p.subCategory.discountPercentage || 0) : 0;
      const catDisc = p.category ? Number(p.category.discountPercentage || 0) : 0;

      let applied = 0;
      if (prodDisc > 0) applied = prodDisc;
      else if (subDisc > 0) applied = subDisc;
      else if (catDisc > 0) applied = catDisc;

      const originalPrice = Number(p.productPrice) || 0;
      const discountedPrice = +(originalPrice * (1 - applied / 100)).toFixed(2);

      return {
        productDiscount: prodDisc,
        subCategoryDiscount: subDisc,
        categoryDiscount: catDisc,
        appliedDiscount: applied,
        originalPrice,
        discountedPrice,
        savings: +(originalPrice - discountedPrice).toFixed(2)
      };
    };

    return res.status(200).json({
      success: true,
      product: product.toObject(),
      discountDetails: computeDiscount(product)
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error fetching product discount",
      error: error.message
    });
  }
};


export const getSearchSuggestions = async (req, res) => {
  try {
    const q = (req.query.q || req.query.search || "").trim();
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 8, 1), 20);

    if (!q) {
      return res.status(200).json({
        success: true,
        query: "",
        didYouMean: null,
        categories: [],
        suggestions: [],
      });
    }

    const [products, categories] = await Promise.all([
      Products.find({ approvalStatus: { $nin: ['pending', 'rejected'] } })
        .select(
          "productName productGeneric productImgUrl productPrice discountPercentage isCallForPrice isAvailable productSupplierName manufacturer keywords description slug canonicalUrl category subCategory createdAt"
        )
        .populate("category", "name slug")
        .populate("subCategory", "name slug")
        .lean(),
      Category.find({}).select("name slug imageUrl").lean(),
    ]);

    const rankedProducts = rankProductsBySmartSearch(products, q);
    const rankedCategories = rankCategoriesBySmartSearch(categories, q).slice(0, 4);

    const topProducts = rankedProducts.slice(0, limit).map(({ product, score }) => {
      const priceInfo = computeEffectivePrice(product);
      const canonicalUrl = normalizeProductCanonicalPath(
        product.canonicalUrl,
        product.slug,
        product._id
      );
      return {
        _id: product._id,
        productName: product.productName,
        productGeneric: product.productGeneric || "",
        productImgUrl: product.productImgUrl || "",
        slug: product.slug || "",
        canonicalUrl,
        isCallForPrice: Boolean(product.isCallForPrice),
        isAvailable: product.isAvailable !== false,
        manufacturer: product.manufacturer || product.productSupplierName || "",
        categoryName: product.category?.name || "",
        priceInfo,
        score,
      };
    });

    const topEntry = rankedProducts[0];
    const normalizedQuery = normalizeSearchText(q);
    let didYouMean = null;
    if (topEntry && topEntry.score < 85 && topEntry.matchedText) {
      const normalizedMatch = normalizeSearchText(topEntry.matchedText);
      if (normalizedMatch && normalizedMatch !== normalizedQuery) {
        didYouMean = topEntry.matchedText;
      }
    }

    return res.status(200).json({
      success: true,
      query: q,
      didYouMean,
      categories: rankedCategories.map(({ category }) => ({
        _id: category._id,
        name: category.name,
        slug: category.slug,
        imageUrl: category.imageUrl || null,
      })),
      suggestions: topProducts,
    });
  } catch (error) {
    console.error("Error generating search suggestions:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to load search suggestions",
      suggestions: [],
      categories: [],
    });
  }
};

export const searchProducts = async (req, res) => {
  try {
    const search = req.query.search?.trim();
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    if (!search) {
      return res.status(400).json({
        success: false,
        message: "Search key is required"
      });
    }

    const searchQuery = {
      $or: [
        { productName: { $regex: `^${search}`, $options: "i" } },
        { productGeneric: { $regex: `^${search}`, $options: "i" } },
      ]
    };

    const products = await Products.find(searchQuery)
      .skip(skip)
      .limit(limit)
      .populate('category')
      .populate('subCategory');

    const totalProducts = await Products.countDocuments(searchQuery);

    if (products.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No products found",
        page,
        limit,
        totalProducts: 0,
        totalPages: 0,
        callForPriceHint: "Can't find the medicine you're looking for? Call our hotline for price and special order availability: +8801XXXXXXXXX"
      });
    }

    const productsWithDetails = products.map(p => {
      const priceInfo = computeEffectivePrice(p);
      const seo = buildProductSeo(p);
      const formattedDetails = {
        isMedicine: p.isMedicine || false,
        sellingUnit: p.sellingUnit || '',
        dosageForm: p.dosageForm || p.dose || '',
        packSize: p.packSize || '',
        strength: p.strength || '',
        prescriptionRequired: p.prescriptionRequired || false,
        manufacturer: p.manufacturer || p.productSupplierName || '',
        sideEffect: p.sideEffect || '',
      };
      return {
        ...p.toObject(),
        priceInfo,
        seo,
        formattedDetails
      };
    });

    res.status(200).json({
      success: true,
      page,
      limit,
      totalProducts,
      totalPages: Math.ceil(totalProducts / limit),
      products: productsWithDetails,
      message: "Product(s) found"
    });

  } catch (error) {
    console.error("Error searching product:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error"
    });
  }
};

// Get product count by category or subCategory
export const getProductCount = async (req, res) => {
  try {
    const { categoryId, subCategoryId } = req.query;

    if (!categoryId && !subCategoryId) {
      return res.status(400).json({
        success: false,
        message: "categoryId or subCategoryId is required"
      });
    }

    const filter = {};
    if (categoryId) filter.category = categoryId;
    if (subCategoryId) filter.subCategory = subCategoryId;

    const count = await Products.countDocuments(filter);

    return res.status(200).json({
      success: true,
      count
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// get pruduct by generic
export const getProductByGeneric = async (req, res) => {
  try {
    const { genericName } = req.params; 
    if (!genericName) {
      return res.status(400).json({
        success: false,
        message: "Generic name is required"
      });
    }

    const products = await Products.find({ productGeneric: genericName })
      .populate("category")
      .populate("subCategory");
    if (!products || products.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No products found for the given generic name"
      });
    } 
    return res.status(200).json({
      success: true,
      products
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  } 
};