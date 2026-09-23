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
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "") // remove non-word, non-whitespace, non-hyphen chars
    .replace(/[\s_-]+/g, "-")  // swap any spaces or underscores with single hyphen
    .replace(/^-+|-+$/g, ""); // trim leading or trailing hyphens
};

/**
 * Build dynamic SEO metadata object for a product.
 * @param {Object} product - Product document or object
 * @returns {Object} SEO metadata object including OpenGraph and Schema.org structured data
 */
export const buildProductSeo = (product) => {
  if (!product) return null;

  const name = product.productName || "Product";
  const strength = product.strength ? ` ${product.strength}` : "";
  const generic = product.productGeneric ? ` (${product.productGeneric})` : "";
  const categoryName = product.category?.name || "";
  
  // Dynamic SEO Title
  const metaTitle = product.metaTitle?.trim() || 
    `${name}${strength}${generic} - Buy Online | MediSynthia`;

  // Dynamic SEO Meta Description
  let metaDescription = product.metaDescription?.trim();
  if (!metaDescription) {
    const rawDesc = product.productDescription?.replace(/<[^>]*>?/gm, "") || "";
    const shortDesc = rawDesc ? `${rawDesc.slice(0, 130)}... ` : "";
    metaDescription = `Buy ${name}${strength}${generic} online at MediSynthia. ${shortDesc}Fast home delivery, genuine medicine guaranteed.`;
  }

  // Keywords
  const defaultKeywords = [
    name,
    product.productGeneric,
    product.strength,
    categoryName,
    "buy medicine online",
    "online pharmacy bangladesh"
  ].filter(Boolean);

  const keywords = Array.isArray(product.keywords) && product.keywords.length > 0
    ? product.keywords
    : defaultKeywords;

  const slug = product.slug || slugify(name);
  const canonicalUrl = product.canonicalUrl || `/product/${slug}`;
  const imageUrl = product.productImgUrl || "";
  const price = Number(product.productPrice) || 0;
  const inStock = product.isAvailable !== false;

  return {
    slug,
    metaTitle,
    metaDescription,
    keywords,
    canonicalUrl,
    openGraph: {
      title: metaTitle,
      description: metaDescription,
      type: "website",
      url: canonicalUrl,
      images: imageUrl ? [{ url: imageUrl, alt: name }] : []
    },
    twitterCard: {
      card: "summary_large_image",
      title: metaTitle,
      description: metaDescription,
      image: imageUrl
    },
    structuredData: {
      "@context": "https://schema.org/",
      "@type": "Product",
      name: `${name}${strength}`,
      image: imageUrl ? [imageUrl] : [],
      description: metaDescription,
      sku: product.productId || String(product._id || ""),
      offers: {
        "@type": "Offer",
        priceCurrency: "BDT",
        price: product.isCallForPrice ? "Call for Price" : price.toFixed(2),
        availability: inStock 
          ? "https://schema.org/InStock" 
          : "https://schema.org/OutOfStock",
        url: canonicalUrl
      }
    }
  };
};
