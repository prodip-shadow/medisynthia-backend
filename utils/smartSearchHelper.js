/**
 * Smart / Typo-tolerant fuzzy search helper for medicines and healthcare products.
 * Handles exact, prefix, substring, multi-word, phonetic, and Levenshtein fuzzy matching.
 */

export const normalizeSearchText = (value = "") =>
  String(value)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export const phoneticNormalize = (word = "") => {
  let w = normalizeSearchText(word).replace(/\s+/g, "");
  if (!w) return "";
  w = w
    .replace(/ph/g, "f")
    .replace(/ck/g, "k")
    .replace(/qu/g, "k")
    .replace(/c([eiy])/g, "s$1")
    .replace(/c/g, "k")
    .replace(/z/g, "s")
    .replace(/y/g, "i")
    .replace(/ee/g, "i")
    .replace(/ea/g, "i")
    .replace(/oo/g, "u")
    .replace(/([a-z])\1+/g, "$1");
  return w;
};

export const levenshteinDistance = (a = "", b = "") => {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const prev = new Array(n + 1);
  const curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a[i - 1];
    for (let j = 1; j <= n; j++) {
      const cost = ca === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
};

const bigramSimilarity = (a = "", b = "") => {
  if (a.length < 2 || b.length < 2) return 0;
  const mapA = new Map();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    mapA.set(bg, (mapA.get(bg) || 0) + 1);
  }
  let intersection = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = mapA.get(bg) || 0;
    if (count > 0) {
      mapA.set(bg, count - 1);
      intersection++;
    }
  }
  return (2 * intersection) / (a.length + b.length - 2);
};

const maxAllowedDistance = (len) => {
  if (len <= 2) return 0;
  if (len <= 4) return 1;
  if (len <= 7) return 2;
  if (len <= 9) return 3;
  return 4;
};

export const scoreTokenMatch = (queryToken, targetToken) => {
  if (!queryToken || !targetToken) return 0;
  if (targetToken === queryToken) return 100;
  if (targetToken.startsWith(queryToken)) return 92;
  if (targetToken.includes(queryToken) && queryToken.length >= 3) return 82;

  const maxLen = Math.max(queryToken.length, targetToken.length);
  const rawDist = levenshteinDistance(queryToken, targetToken);
  const phonQ = phoneticNormalize(queryToken);
  const phonT = phoneticNormalize(targetToken);
  const phonDist = levenshteinDistance(phonQ, phonT);
  const phonMaxLen = Math.max(phonQ.length, phonT.length, 1);

  const bestDist = Math.min(rawDist, phonDist);
  const threshold = maxAllowedDistance(maxLen);

  const rawSim = 1 - rawDist / maxLen;
  const phonSim = 1 - phonDist / phonMaxLen;
  const biSim = Math.max(
    bigramSimilarity(queryToken, targetToken),
    bigramSimilarity(phonQ, phonT)
  );

  // Prefix-boost if first 3 chars match or phonetically match
  const prefixBonus =
    queryToken.length >= 3 &&
    (targetToken.startsWith(queryToken.slice(0, 3)) ||
      phonT.startsWith(phonQ.slice(0, 3)))
      ? 6
      : 0;

  if (bestDist <= threshold || biSim >= 0.55) {
    const combined = Math.max(rawSim, phonSim) * 0.65 + biSim * 0.35;
    return Math.min(80, Math.round(combined * 76 + prefixBonus));
  }

  return 0;
};

export const scoreTextMatch = (query, target) => {
  const q = normalizeSearchText(query);
  const t = normalizeSearchText(target);
  if (!q || !t) return 0;

  if (t === q) return 100;
  if (t.startsWith(q)) return 94;
  if (t.includes(q)) return 85;

  const qTokens = q.split(" ").filter(Boolean);
  const tTokens = t.split(" ").filter(Boolean);
  if (qTokens.length === 0 || tTokens.length === 0) return 0;

  let totalScore = 0;
  let matchedTokens = 0;

  for (const qt of qTokens) {
    let bestTokenScore = 0;
    for (const tt of tTokens) {
      const s = scoreTokenMatch(qt, tt);
      if (s > bestTokenScore) bestTokenScore = s;
      if (bestTokenScore === 100) break;
    }
    if (bestTokenScore >= 42) {
      matchedTokens++;
      totalScore += bestTokenScore;
    }
  }

  if (matchedTokens === 0) return 0;
  const coverage = matchedTokens / qTokens.length;
  return Math.round((totalScore / qTokens.length) * (0.4 + 0.6 * coverage));
};

export const scoreProduct = (product, query) => {
  const fields = [
    { value: product.productName, weight: 1.0 },
    { value: product.productGeneric, weight: 0.95 },
    { value: product.productSupplierName || product.manufacturer, weight: 0.8 },
    {
      value: Array.isArray(product.keywords) ? product.keywords.join(" ") : "",
      weight: 0.85,
    },
    { value: product.category?.name, weight: 0.72 },
    { value: product.subCategory?.name, weight: 0.7 },
    { value: product.description, weight: 0.48 },
  ];

  let bestScore = 0;
  let bestMatchedText = "";

  for (const { value, weight } of fields) {
    if (!value) continue;
    const rawScore = scoreTextMatch(query, value);
    const weighted = Math.round(rawScore * weight);
    if (weighted > bestScore) {
      bestScore = weighted;
      bestMatchedText = String(value);
    }
  }

  return { score: bestScore, matchedText: bestMatchedText };
};

export const rankProductsBySmartSearch = (products, query, { minScore = 40 } = {}) => {
  const q = normalizeSearchText(query);
  if (!q) return [];

  return products
    .map((product) => {
      const { score, matchedText } = scoreProduct(product, q);
      return { product, score, matchedText };
    })
    .filter((entry) => entry.score >= minScore)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const availA = a.product.isAvailable ? 1 : 0;
      const availB = b.product.isAvailable ? 1 : 0;
      if (availB !== availA) return availB - availA;
      return new Date(b.product.createdAt || 0) - new Date(a.product.createdAt || 0);
    });
};

export const rankCategoriesBySmartSearch = (categories, query, { minScore = 45 } = {}) => {
  const q = normalizeSearchText(query);
  if (!q) return [];

  return categories
    .map((cat) => ({
      category: cat,
      score: Math.max(scoreTextMatch(q, cat.name), scoreTextMatch(q, cat.slug || "")),
    }))
    .filter((entry) => entry.score >= minScore)
    .sort((a, b) => b.score - a.score);
};
