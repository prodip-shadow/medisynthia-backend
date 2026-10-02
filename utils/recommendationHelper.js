/**
 * Helper utility to parse and format cookie-based search history & product interest tracking
 */

// Parse raw cookie string to extract user_interests payload
export const parseInterestCookie = (cookieString) => {
  if (!cookieString || typeof cookieString !== 'string') {
    return { searchHistory: [], categoryIds: [], subCategoryIds: [] };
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
      return {
        searchHistory: Array.isArray(parsed.searchHistory) ? parsed.searchHistory : [],
        categoryIds: Array.isArray(parsed.categoryIds) ? parsed.categoryIds : [],
        subCategoryIds: Array.isArray(parsed.subCategoryIds) ? parsed.subCategoryIds : [],
      };
    }
  } catch (err) {
    console.error('Error parsing user_interests cookie:', err.message);
  }

  return { searchHistory: [], categoryIds: [], subCategoryIds: [] };
};

// Format interest payload into stringified JSON for Set-Cookie header
export const formatInterestCookie = (interests) => {
  const payload = {
    searchHistory: (interests.searchHistory || []).slice(0, 10), // keep latest 10 searches
    categoryIds: (interests.categoryIds || []).slice(0, 10),     // keep latest 10 categories
    subCategoryIds: (interests.subCategoryIds || []).slice(0, 10), // keep latest 10 subcategories
  };
  return JSON.stringify(payload);
};
