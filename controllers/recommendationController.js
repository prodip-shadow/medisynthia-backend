import { Products } from "../models/productModel.js";
import { User } from "../models/userModel.js";
import mongoose from "mongoose";
import {
  parseInterestCookie,
  formatInterestCookie,
  normalizeInterests,
  mergeInterests,
} from "../utils/recommendationHelper.js";
import { computeEffectivePrice } from "./productController.js";
import { buildProductSeo } from "../utils/seoHelper.js";

const MAX_RECOMMENDED_BADGES = 6;
const MIN_BADGE_SCORE = 50;
const REPEAT_VIEW_THRESHOLD = 2;

const parseCsvParam = (val) => {
  if (!val || typeof val !== "string") return [];
  return val
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
};

const parseViewCountsParam = (val) => {
  const counts = {};
  if (!val || typeof val !== "string") return counts;
  for (const entry of val.split(",")) {
    const [rawId, rawCount] = entry.split(":");
    const id = rawId?.trim();
    const num = Math.floor(Number(rawCount));
    if (id && Number.isFinite(num) && num >= 1) {
      counts[id] = Math.min(99, num);
    }
  }
  return counts;
};

const addUniqueCaseInsensitive = (arr, value) => {
  if (!value || typeof value !== "string") return;
  const trimmed = value.trim();
  if (!trimmed) return;
  if (!arr.some((item) => item.toLowerCase() === trimmed.toLowerCase())) {
    arr.push(trimmed);
  }
};

const addUniqueId = (arr, value) => {
  if (!value) return;
  const str = value.toString();
  if (str && !arr.includes(str)) {
    arr.push(str);
  }
};

// 1. Get personalized recommended products (browser cache + logged-in user DB + generic expansion)
export const getRecommendedProducts = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.max(1, parseInt(req.query.limit) || 90);
    const skip = (page - 1) * limit;

    // 1. Collect interests from cookie + optional client query params (browser cache)
    const cookieInterests = parseInterestCookie(req.headers.cookie);
    const clientInterests = normalizeInterests({
      searchHistory: [
        ...parseCsvParam(req.query.searches),
        ...(req.query.search ? [req.query.search.trim()] : []),
      ],
      generics: parseCsvParam(req.query.generics),
      categoryIds: [
        ...parseCsvParam(req.query.categories),
        ...(req.query.category ? [req.query.category] : []),
      ],
      subCategoryIds: [
        ...parseCsvParam(req.query.subCategories),
        ...(req.query.subCategory ? [req.query.subCategory] : []),
      ],
      viewedProductIds: parseCsvParam(req.query.viewed),
      cartProductIds: parseCsvParam(req.query.cart),
      viewCounts: parseViewCountsParam(req.query.viewCounts),
    });

    let merged = mergeInterests(clientInterests, cookieInterests);

    // 2. If logged in, merge with MongoDB user.interests and persist any newer client interests
    if (req.user?._id) {
      try {
        const userDoc = await User.findById(req.user._id).select("interests");
        if (userDoc) {
          const dbInterests = userDoc.interests ? normalizeInterests(userDoc.interests) : normalizeInterests({});
          merged = mergeInterests(merged, dbInterests);
          // Keep DB synced with latest merged interests
          userDoc.interests = { ...merged, updatedAt: new Date() };
          await userDoc.save();
        }
      } catch (dbErr) {
        console.warn("User interests DB sync warning:", dbErr.message);
      }
    }

    const hasInterests =
      merged.searchHistory.length > 0 ||
      merged.generics.length > 0 ||
      merged.categoryIds.length > 0 ||
      merged.subCategoryIds.length > 0 ||
      merged.viewedProductIds.length > 0 ||
      merged.cartProductIds.length > 0;

    // Identify products with repeated view intent (>= 2 views)
    const repeatViewedProductIds = merged.viewedProductIds.filter(
      (id) => (merged.viewCounts?.[id] || 1) >= REPEAT_VIEW_THRESHOLD
    );

    // Badge qualification requires real intent (search, cart, or repeat views >= 2),
    // not a single casual product click or category browse.
    const hasStrongIntent =
      merged.searchHistory.length > 0 ||
      merged.cartProductIds.length > 0 ||
      repeatViewedProductIds.length > 0;

    // 3. Expand searched terms & viewed/cart products into their generics & categories
    // e.g. searching "Napa" discovers generic "Paracetamol" so ALL Paracetamol brands are recommended!
    // Separate strong-intent expansions (badge-eligible) from all expansions (gentle ranking).
    const expandedGenerics = [...merged.generics];
    const expandedCategoryIds = [...merged.categoryIds];
    const expandedSubCategoryIds = [...merged.subCategoryIds];

    const strongGenerics = [];
    const strongCategoryIds = [];
    const strongSubCategoryIds = [];

    if (hasInterests) {
      const lookupOr = [];
      const searchTerms = merged.searchHistory.slice(0, 6);
      const searchRegexes = searchTerms.map((term) => {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(escaped, "i");
      });

      for (const regex of searchRegexes) {
        lookupOr.push({ productName: regex });
        lookupOr.push({ productGeneric: regex });
      }
      const validProdIds = [
        ...merged.viewedProductIds,
        ...merged.cartProductIds,
      ].filter((id) => mongoose.Types.ObjectId.isValid(id));
      if (validProdIds.length > 0) {
        lookupOr.push({ _id: { $in: validProdIds } });
      }

      const strongSeedIdSet = new Set([
        ...merged.cartProductIds,
        ...repeatViewedProductIds,
      ]);

      if (lookupOr.length > 0) {
        const seedProducts = await Products.find({ $or: lookupOr })
          .select("productName productGeneric category subCategory")
          .limit(30)
          .lean();

        for (const sp of seedProducts) {
          const spId = sp._id.toString();
          const matchesSearch = searchRegexes.some(
            (rx) => rx.test(sp.productName || "") || rx.test(sp.productGeneric || "")
          );
          const isStrongSeed = strongSeedIdSet.has(spId) || matchesSearch;

          if (sp.productGeneric && sp.productGeneric.trim()) {
            addUniqueCaseInsensitive(expandedGenerics, sp.productGeneric);
            if (isStrongSeed) {
              addUniqueCaseInsensitive(strongGenerics, sp.productGeneric);
            }
          }
          if (sp.category) {
            addUniqueId(expandedCategoryIds, sp.category);
            if (isStrongSeed) {
              addUniqueId(strongCategoryIds, sp.category);
            }
          }
          if (sp.subCategory) {
            addUniqueId(expandedSubCategoryIds, sp.subCategory);
            if (isStrongSeed) {
              addUniqueId(strongSubCategoryIds, sp.subCategory);
            }
          }
        }
      }
    }

    // 4. Fetch available products and rank by smart preference score
    const allProducts = await Products.find({
      isAvailable: true,
      approvalStatus: { $nin: ["pending", "rejected"] },
    })
      .populate("category", "name slug")
      .populate("subCategory", "name slug")
      .populate("supplier", "name")
      .sort({ averageRating: -1, totalReviews: -1, createdAt: -1 })
      .lean();

    const total = allProducts.length;
    const strongGenericSet = new Set(strongGenerics.map((g) => g.toLowerCase()));

    const scoredProducts = allProducts.map((p) => {
      let personalScore = 0;
      let badgeScore = 0;
      const pid = p._id.toString();
      const nameLower = (p.productName || "").toLowerCase();
      const genLower = (p.productGeneric || "").toLowerCase();
      const catId = p.category?._id?.toString() || p.category?.toString() || "";
      const subId = p.subCategory?._id?.toString() || p.subCategory?.toString() || "";

      if (hasInterests) {
        // Cart products: strong purchase intent (contributes to both ranking and badge)
        const cartIdx = merged.cartProductIds.indexOf(pid);
        if (cartIdx !== -1) {
          const cartPts = Math.max(60, 95 - cartIdx * 6);
          personalScore += cartPts;
          badgeScore += cartPts;
        }

        // Viewed products: repeat views (>= 2) qualify for badge; single casual view only gently boosts ranking
        const viewIdx = merged.viewedProductIds.indexOf(pid);
        if (viewIdx !== -1) {
          const viewCount = merged.viewCounts?.[pid] || 1;
          if (viewCount >= REPEAT_VIEW_THRESHOLD) {
            const repeatPts = Math.min(80, Math.max(45, 55 + (viewCount - REPEAT_VIEW_THRESHOLD) * 10 - viewIdx * 4));
            personalScore += repeatPts;
            badgeScore += repeatPts;
          } else {
            personalScore += Math.max(10, 22 - viewIdx * 2);
          }
        }

        // Direct search term match in product name / generic (strong intent)
        merged.searchHistory.forEach((term, idx) => {
          const t = term.toLowerCase();
          const weight = Math.max(0.4, 1 - idx * 0.12);
          if (nameLower === t || genLower === t) {
            const pts = 90 * weight;
            personalScore += pts;
            badgeScore += pts;
          } else if (nameLower.includes(t) || genLower.includes(t)) {
            const pts = 65 * weight;
            personalScore += pts;
            badgeScore += pts;
          }
        });

        // Strong generic expansion match (from search, cart, or repeat views)
        strongGenerics.forEach((gen, idx) => {
          const g = gen.toLowerCase();
          const weight = Math.max(0.45, 1 - idx * 0.1);
          if (genLower && (genLower === g || genLower.includes(g) || g.includes(genLower))) {
            const pts = 50 * weight;
            personalScore += pts;
            badgeScore += pts;
          }
        });

        // Casual generic match (e.g. from a single view): gentle ranking boost only, no badge points
        expandedGenerics.forEach((gen, idx) => {
          const g = gen.toLowerCase();
          if (strongGenericSet.has(g)) return;
          const weight = Math.max(0.45, 1 - idx * 0.1);
          if (genLower && (genLower === g || genLower.includes(g) || g.includes(genLower))) {
            personalScore += 20 * weight;
          }
        });

        // Subcategory & Category match (gentle ranking boost; small badge tie-breaker only if already strong)
        const subIdx = expandedSubCategoryIds.indexOf(subId);
        if (subIdx !== -1) {
          personalScore += Math.max(8, 18 - subIdx * 2);
        }
        const catIdx = expandedCategoryIds.indexOf(catId);
        if (catIdx !== -1) {
          personalScore += Math.max(5, 12 - catIdx * 1.5);
        }

        if (badgeScore > 0) {
          if (strongSubCategoryIds.includes(subId)) badgeScore += 10;
          if (strongCategoryIds.includes(catId)) badgeScore += 6;
        }
      }

      const popularityScore =
        (Number(p.averageRating) || 0) * 2 +
        Math.min(Number(p.totalReviews) || 0, 10) * 0.4;

      return {
        product: p,
        personalScore,
        badgeScore,
        totalScore: personalScore + popularityScore,
      };
    });

    if (hasInterests) {
      scoredProducts.sort((a, b) => {
        if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
        return new Date(b.product.createdAt) - new Date(a.product.createdAt);
      });
    }

    const pageSlice = scoredProducts.slice(skip, skip + limit);

    // Cap "Recommended" badges proportionally to catalog size (e.g. 1 badge for a 7-product store, up to 6 max)
    const maxRecommendedBadges =
      total > 0
        ? Math.min(MAX_RECOMMENDED_BADGES, Math.max(1, Math.floor(total * 0.25)))
        : 0;

    // Mark only top strongest qualified matches with the "Recommended" badge
    let badgeCount = 0;
    const recommendedWithDetails = pageSlice.map(({ product: p, badgeScore }) => {
      const priceInfo = computeEffectivePrice(p);
      const seo = buildProductSeo(p);
      const showBadge =
        page === 1 &&
        hasStrongIntent &&
        badgeScore >= MIN_BADGE_SCORE &&
        badgeCount < maxRecommendedBadges;

      if (showBadge) badgeCount += 1;

      return {
        ...p,
        priceInfo,
        seo,
        isRecommended: showBadge,
      };
    });

    return res.status(200).json({
      success: true,
      isPersonalized: hasInterests,
      page,
      limit,
      totalProducts: total,
      totalPages: Math.ceil(total / limit) || 1,
      userInterests: {
        recentSearches: merged.searchHistory.slice(0, 5),
        genericsTracked: expandedGenerics.slice(0, 5),
        categoriesTracked: expandedCategoryIds.length,
        subCategoriesTracked: expandedSubCategoryIds.length,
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

// 2. Track search / product view / cart / category into cookie AND logged-in user DB
export const trackInterestCookie = async (req, res) => {
  try {
    const {
      searchKeyword,
      genericName,
      categoryId,
      subCategoryId,
      productId,
      actionType,
      viewCount,
    } = req.body || {};

    let currentInterests = parseInterestCookie(req.headers.cookie);

    if (req.user?._id) {
      const userDoc = await User.findById(req.user._id).select("interests");
      if (userDoc?.interests) {
        currentInterests = mergeInterests(currentInterests, userDoc.interests);
      }
    }

    if (searchKeyword && typeof searchKeyword === "string" && searchKeyword.trim() !== "") {
      const cleanKey = searchKeyword.trim();
      currentInterests.searchHistory = [
        cleanKey,
        ...currentInterests.searchHistory.filter((k) => k.toLowerCase() !== cleanKey.toLowerCase()),
      ];
    }

    if (genericName && typeof genericName === "string" && genericName.trim() !== "") {
      const cleanGen = genericName.trim();
      currentInterests.generics = [
        cleanGen,
        ...currentInterests.generics.filter((g) => g.toLowerCase() !== cleanGen.toLowerCase()),
      ];
    }

    if (categoryId && mongoose.Types.ObjectId.isValid(categoryId)) {
      currentInterests.categoryIds = [
        categoryId,
        ...currentInterests.categoryIds.filter((id) => id !== categoryId),
      ];
    }

    if (subCategoryId && mongoose.Types.ObjectId.isValid(subCategoryId)) {
      currentInterests.subCategoryIds = [
        subCategoryId,
        ...currentInterests.subCategoryIds.filter((id) => id !== subCategoryId),
      ];
    }

    if (productId && mongoose.Types.ObjectId.isValid(productId)) {
      if (actionType === "cart") {
        currentInterests.cartProductIds = [
          productId,
          ...currentInterests.cartProductIds.filter((id) => id !== productId),
        ];
      } else {
        const wasViewed = currentInterests.viewedProductIds.includes(productId);
        currentInterests.viewedProductIds = [
          productId,
          ...currentInterests.viewedProductIds.filter((id) => id !== productId),
        ];
        const prevCount = currentInterests.viewCounts?.[productId] || (wasViewed ? 1 : 0);
        const parsedClientCount = Math.floor(Number(viewCount));
        const nextCount =
          Number.isFinite(parsedClientCount) && parsedClientCount >= 1
            ? Math.max(prevCount, Math.min(99, parsedClientCount))
            : Math.min(99, prevCount + 1);
        currentInterests.viewCounts = {
          ...(currentInterests.viewCounts || {}),
          [productId]: nextCount,
        };
      }
    }

    currentInterests = normalizeInterests(currentInterests);

    if (req.user?._id) {
      await User.findByIdAndUpdate(req.user._id, {
        $set: {
          interests: {
            ...currentInterests,
            updatedAt: new Date(),
          },
        },
      });
    }

    const cookieValue = formatInterestCookie(currentInterests);

    res.cookie("user_interests", cookieValue, {
      maxAge: 30 * 24 * 60 * 60 * 1000,
      httpOnly: false,
      sameSite: "lax",
      path: "/",
    });

    return res.status(200).json({
      success: true,
      message: "User interest tracked successfully",
      userInterests: currentInterests,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// 3. Sync browser cache interests with logged-in user's DB record
export const syncUserInterests = async (req, res) => {
  try {
    const clientInterests = normalizeInterests(req.body || {});
    const cookieInterests = parseInterestCookie(req.headers.cookie);
    let merged = mergeInterests(clientInterests, cookieInterests);

    if (req.user?._id) {
      const userDoc = await User.findById(req.user._id).select("interests");
      if (userDoc) {
        const dbInterests = userDoc.interests ? normalizeInterests(userDoc.interests) : normalizeInterests({});
        merged = mergeInterests(merged, dbInterests);
        userDoc.interests = {
          ...merged,
          updatedAt: new Date(),
        };
        await userDoc.save();
      }
    }

    const cookieValue = formatInterestCookie(merged);
    res.cookie("user_interests", cookieValue, {
      maxAge: 30 * 24 * 60 * 60 * 1000,
      httpOnly: false,
      sameSite: "lax",
      path: "/",
    });

    return res.status(200).json({
      success: true,
      userInterests: merged,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
