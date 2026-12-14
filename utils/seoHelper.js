/**
 * utils/seoHelper.js
 * Utilities for dynamic SEO generation and URL-friendly slug creation.
 */

/**
 * Generate a clean, URL-friendly slug from text.
 * @param {string} text
 * @returns {string}
 */
export const slugify = (text) => {
  if (!text) return "";
  return text
    .toString()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // strip combining diacritics
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "") // remove non-word, non-whitespace, non-hyphen chars
    .replace(/[\s_-]+/g, "-") // swap any spaces or underscores with single hyphen
    .replace(/^-+|-+$/g, ""); // trim leading or trailing hyphens
};

/**
 * Resolve configured frontend base URL without trailing slash.
 * @returns {string}
 */
export const getFrontendBaseUrl = () => {
  const raw =
    process.env.FRONT_URL ||
    process.env.FRONTEND_URL ||
    process.env.SITE_URL ||
    "";
  return raw.trim().replace(/\/+$/, "");
};

/**
 * Resolve absolute image URL when BACKEND_URL is configured.
 * @param {string} rawImg
 * @returns {string}
 */
const resolveAbsoluteImageUrl = (rawImg) => {
  if (!rawImg || typeof rawImg !== "string") return "";
  const trimmed = rawImg.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const backendUrl = (process.env.BACKEND_URL || "").trim().replace(/\/+$/, "");
  const normalizedPath = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return backendUrl ? `${backendUrl}${normalizedPath}` : normalizedPath;
};

/**
 * Normalize a product canonical URL to the live frontend route `/product/{slug-or-id}`.
 * Fixes common `/products/...` (plural) typos, missing leading slashes, and full URLs
 * pointing to the same storefront so DB values stay clean and consistent.
 * @param {string} rawCanonical
 * @param {string} slug
 * @param {string|Object} fallbackId
 * @returns {string}
 */
export const normalizeProductCanonicalPath = (rawCanonical, slug, fallbackId = "") => {
  const identifier = slug || (fallbackId ? String(fallbackId) : "");
  const defaultPath = identifier ? `/product/${identifier}` : "/products";

  if (!rawCanonical || typeof rawCanonical !== "string") {
    return defaultPath;
  }

  let value = rawCanonical.trim();
  if (!value) return defaultPath;

  // If a full URL was supplied, extract its pathname so DB canonicalUrl stays environment-independent
  if (/^https?:\/\//i.test(value)) {
    try {
      const parsed = new URL(value);
      value = parsed.pathname || "";
    } catch {
      return defaultPath;
    }
  }

  // Ensure leading slash and strip trailing slashes
  if (!value.startsWith("/")) {
    value = `/${value}`;
  }
  value = value.replace(/\/+$/, "");

  // Normalize plural `/products/<segment>` -> singular `/product/<segment>`
  if (/^\/products\/[^/]+$/i.test(value)) {
    value = value.replace(/^\/products\//i, "/product/");
  }

  // Must match `/product/<non-empty-segment>`; otherwise fall back to canonical product path
  if (!/^\/product\/[^/]+$/i.test(value)) {
    return defaultPath;
  }

  return value;
};

/**
 * Build dynamic SEO metadata object for a product.
 * @param {Object} product - Product document or object
 * @returns {Object|null} SEO metadata object including OpenGraph and Schema.org structured data
 */
export const buildProductSeo = (product) => {
  if (!product) return null;

  const name = product.productName || "Product";
  const strength = product.strength ? ` ${product.strength}` : "";
  const genericName =
    typeof product.productGeneric === "object"
      ? product.productGeneric?.name || ""
      : product.productGeneric || "";
  const generic = genericName ? ` (${genericName})` : "";
  const categoryName =
    typeof product.category === "object" ? product.category?.name || "" : "";
  const brandName =
    product.manufacturer ||
    product.productSupplierName ||
    product.productSuplier ||
    (typeof product.supplier === "object" ? product.supplier?.name : "") ||
    "MediSynthia";

  // Dynamic SEO Title
  const metaTitle =
    product.metaTitle?.trim() ||
    `${name}${strength}${generic} - Buy Online | MediSynthia`;

  // Dynamic SEO Meta Description
  let metaDescription = product.metaDescription?.trim();
  if (!metaDescription) {
    const rawDesc = product.productDescription?.replace(/<[^>]*>?/gm, "").trim() || "";
    const shortDesc = rawDesc ? `${rawDesc.slice(0, 130)}... ` : "";
    metaDescription = `Buy ${name}${strength}${generic} online at MediSynthia. ${shortDesc}Fast home delivery, genuine medicine guaranteed.`;
  }

  // Keywords
  const defaultKeywords = [
    name,
    genericName,
    product.strength,
    categoryName,
    brandName !== "MediSynthia" ? brandName : "",
    "buy medicine online",
    "online pharmacy bangladesh",
  ].filter(Boolean);

  const keywords =
    Array.isArray(product.keywords) && product.keywords.length > 0
      ? product.keywords
      : defaultKeywords;

  const slug = product.slug || slugify(name);
  const canonicalPath = normalizeProductCanonicalPath(
    product.canonicalUrl,
    slug,
    product._id
  );
  const siteUrl = getFrontendBaseUrl();
  const absoluteUrl = siteUrl ? `${siteUrl}${canonicalPath}` : canonicalPath;
  const imageUrl = resolveAbsoluteImageUrl(product.productImgUrl || "");

  const basePrice = Number(product.productPrice) || 0;
  const discountPct = Number(product.discountPercentage) || 0;
  const effectivePrice =
    discountPct > 0
      ? +(basePrice * (1 - discountPct / 100)).toFixed(2)
      : basePrice;
  const isCallForPrice = Boolean(product.isCallForPrice) || basePrice <= 0;
  const inStock = product.isAvailable !== false;

  const offerSchema = {
    "@type": "Offer",
    url: absoluteUrl,
    priceCurrency: "BDT",
    availability: inStock
      ? "https://schema.org/InStock"
      : "https://schema.org/OutOfStock",
    itemCondition: "https://schema.org/NewCondition",
  };
  if (!isCallForPrice) {
    offerSchema.price = effectivePrice.toFixed(2);
  }

  return {
    slug,
    title: metaTitle,
    description: metaDescription,
    metaTitle,
    metaDescription,
    keywords,
    canonicalUrl: canonicalPath,
    canonicalPath,
    absoluteUrl,
    openGraph: {
      title: metaTitle,
      description: metaDescription,
      type: "website",
      url: absoluteUrl,
      siteName: "MediSynthia",
      locale: "en_BD",
      images: imageUrl ? [{ url: imageUrl, alt: name }] : [],
    },
    twitterCard: {
      card: "summary_large_image",
      title: metaTitle,
      description: metaDescription,
      image: imageUrl,
    },
    structuredData: {
      "@context": "https://schema.org",
      "@type": "Product",
      name: `${name}${strength}`,
      url: absoluteUrl,
      image: imageUrl ? [imageUrl] : [],
      description: metaDescription,
      sku: product.productId || String(product._id || ""),
      brand: {
        "@type": "Brand",
        name: brandName,
      },
      offers: offerSchema,
    },
  };
};
