import { Products } from "../models/productModel.js";
import mongoose from "mongoose";
import { parseInterestCookie, formatInterestCookie } from "../utils/recommendationHelper.js";
import { computeEffectivePrice } from "./productController.js";
import { buildProductSeo } from "../utils/seoHelper.js";

// 1. Get recommended products based on cookie search history and interest
export const getRecommendedProducts = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 12;
    const skip = (page - 1) * limit;

    // Parse interests from request cookies or query overrides
    const cookieInterests = parseInterestCookie(req.headers.cookie);

    let categoryIds = cookieInterests.categoryIds || [];
    let subCategoryIds = cookieInterests.subCategoryIds || [];
    let searchHistory = cookieInterests.searchHistory || [];

    // Allow query overrides if sent directly from client
    if (req.query.category && mongoose.Types.ObjectId.isValid(req.query.category)) {
      categoryIds = [req.query.category, ...categoryIds];
    }
    if (req.query.subCategory && mongoose.Types.ObjectId.isValid(req.query.subCategory)) {
      subCategoryIds = [req.query.subCategory, ...subCategoryIds];
    }
    if (req.query.search) {
      searchHistory = [req.query.search.trim(), ...searchHistory];
    }

    // Filter out invalid ObjectIds
    const validCategoryIds = categoryIds
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    const validSubCategoryIds = subCategoryIds
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    const searchRegexes = searchHistory
      .filter((term) => typeof term === "string" && term.trim() !== "")
      .slice(0, 5)
      .map((term) => new RegExp(`\\b${term.trim()}`, "i"));

    // Build matching query
    const matchConditions = [];

    if (validCategoryIds.length > 0) {
      matchConditions.push({ category: { $in: validCategoryIds } });
    }
    if (validSubCategoryIds.length > 0) {
      matchConditions.push({ subCategory: { $in: validSubCategoryIds } });
    }
    if (searchRegexes.length > 0) {
      searchRegexes.forEach((regex) => {
        matchConditions.push({ productName: regex });
        matchConditions.push({ productGeneric: regex });
      });
    }

    let filter = { isAvailable: true };
    if (matchConditions.length > 0) {
      filter.$or = matchConditions;
    }

    // Query recommended products based on interest
    let products = await Products.find(filter)
      .populate("category", "name slug")
      .populate("subCategory", "name slug")
      .populate("supplier", "name")
      .sort({ averageRating: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit);

    let isFallback = false;

    // Fallback: If no products match cookie interests or cookie is empty (new visitor), return top-rated/trending
    if (!products || products.length === 0) {
      isFallback = true;
      products = await Products.find({ isAvailable: true })
        .populate("category", "name slug")
        .populate("subCategory", "name slug")
        .populate("supplier", "name")
        .sort({ averageRating: -1, totalReviews: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit);
    }

    const total = isFallback
      ? await Products.countDocuments({ isAvailable: true })
      : await Products.countDocuments(filter);

    const recommendedWithDetails = products.map((p) => {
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
      isPersonalized: !isFallback,
      page,
      limit,
      totalProducts: total,
      totalPages: Math.ceil(total / limit),
      userInterests: {
        recentSearches: searchHistory.slice(0, 5),
        categoriesTracked: validCategoryIds.length,
        subCategoriesTracked: validSubCategoryIds.length,
      },
      products: recommendedWithDetails,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// 2. Endpoint to explicitly track search keyword / category view into client cookie
export const trackInterestCookie = async (req, res) => {
  try {
    const { searchKeyword, categoryId, subCategoryId } = req.body;

    const currentInterests = parseInterestCookie(req.headers.cookie);

    if (searchKeyword && typeof searchKeyword === "string" && searchKeyword.trim() !== "") {
      const cleanKey = searchKeyword.trim();
      currentInterests.searchHistory = [cleanKey, ...currentInterests.searchHistory.filter((k) => k !== cleanKey)];
    }

    if (categoryId && mongoose.Types.ObjectId.isValid(categoryId)) {
      currentInterests.categoryIds = [categoryId, ...currentInterests.categoryIds.filter((id) => id !== categoryId)];
    }

    if (subCategoryId && mongoose.Types.ObjectId.isValid(subCategoryId)) {
      currentInterests.subCategoryIds = [subCategoryId, ...currentInterests.subCategoryIds.filter((id) => id !== subCategoryId)];
    }

    const cookieValue = formatInterestCookie(currentInterests);

    // Set 30-day persistent cookie
    res.cookie("user_interests", cookieValue, {
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
      httpOnly: false, // client JS readable
      sameSite: "lax",
      path: "/",
    });

    return res.status(200).json({
      success: true,
      message: "Search history and interest tracked in cookie successfully",
      userInterests: currentInterests,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
