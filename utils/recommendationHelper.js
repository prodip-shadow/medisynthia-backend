/**
 * Helper utility to parse, format, and merge cookie/cache/DB-based user interests
 */

const EMPTY_INTERESTS = () => ({
  searchHistory: [],
  generics: [],
  categoryIds: [],
  subCategoryIds: [],
  viewedProductIds: [],
  cartProductIds: [],
  viewCounts: {},
});

const dedupeLimit = (arr = [], limit = 15, caseInsensitive = false) => {
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = caseInsensitive ? trimmed.toLowerCase() : trimmed;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= limit) break;
  }
  return out;
};

export const normalizeViewCounts = (rawCounts = {}, viewedProductIds = [], limit = 20) => {
  const out = {};
  if (!rawCounts || typeof rawCounts !== 'object' || Array.isArray(rawCounts)) {
    return out;
  }

  const orderedKeys = [
    ...(Array.isArray(viewedProductIds) ? viewedProductIds : []),
    ...Object.keys(rawCounts),
  ];

  for (const key of orderedKeys) {
    if (typeof key !== 'string') continue;
    const trimmed = key.trim();
    if (!trimmed || Object.prototype.hasOwnProperty.call(out, trimmed)) continue;
    const num = Math.floor(Number(rawCounts[trimmed]));
    if (!Number.isFinite(num) || num < 1) continue;
    out[trimmed] = Math.min(99, num);
    if (Object.keys(out).length >= limit) break;
  }

  return out;
};

export const normalizeInterests = (raw = {}) => {
  const viewedProductIds = dedupeLimit(raw.viewedProductIds || [], 20, false);
  return {
    searchHistory: dedupeLimit(raw.searchHistory || [], 15, true),
    generics: dedupeLimit(raw.generics || [], 15, true),
    categoryIds: dedupeLimit(raw.categoryIds || [], 15, false),
    subCategoryIds: dedupeLimit(raw.subCategoryIds || [], 15, false),
    viewedProductIds,
    cartProductIds: dedupeLimit(raw.cartProductIds || [], 20, false),
    viewCounts: normalizeViewCounts(raw.viewCounts || {}, viewedProductIds, 20),
  };
};

export const mergeInterests = (primary = {}, secondary = {}) => {
  const a = normalizeInterests(primary);
  const b = normalizeInterests(secondary);

  const mergedViewCounts = { ...b.viewCounts };
  for (const [pid, count] of Object.entries(a.viewCounts)) {
    mergedViewCounts[pid] = Math.max(mergedViewCounts[pid] || 0, count);
  }

  return normalizeInterests({
    searchHistory: [...a.searchHistory, ...b.searchHistory],
    generics: [...a.generics, ...b.generics],
    categoryIds: [...a.categoryIds, ...b.categoryIds],
    subCategoryIds: [...a.subCategoryIds, ...b.subCategoryIds],
    viewedProductIds: [...a.viewedProductIds, ...b.viewedProductIds],
    cartProductIds: [...a.cartProductIds, ...b.cartProductIds],
    viewCounts: mergedViewCounts,
  });
};

// Parse raw cookie string to extract user_interests payload
export const parseInterestCookie = (cookieString) => {
  if (!cookieString || typeof cookieString !== 'string') {
    return EMPTY_INTERESTS();
  }

  try {
    const cookies = cookieString.split(';').reduce((acc, current) => {
      const [name, ...value] = current.trim().split('=');
      if (name && value) {
        acc[name] = decodeURIComponent(value.join('='));
      }
      return acc;
    }, {});

    if (cookies.user_interests) {
      const parsed = JSON.parse(cookies.user_interests);
      return normalizeInterests(parsed);
    }
  } catch (err) {
    console.error('Error parsing user_interests cookie:', err.message);
  }

  return EMPTY_INTERESTS();
};

// Format interest payload into stringified JSON for Set-Cookie header
export const formatInterestCookie = (interests) => {
  return JSON.stringify(normalizeInterests(interests));
};
