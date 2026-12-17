const getCookieOptions = (maxAge) => {
  const isProd = process.env.NODE_ENV === 'production';
  const options = {
    httpOnly: true,
    sameSite: isProd ? 'none' : 'lax',
    secure: isProd,
    path: '/',
  };
  if (typeof maxAge === 'number') {
    options.maxAge = maxAge;
  }
  return options;
};

export const parseCookies = (cookieHeader = '') => {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') {
    return cookies;
  }

  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
};

export const setAuthCookies = (res, { accessToken, refreshToken, prefix = 'user' }) => {
  if (!res || typeof res.cookie !== 'function') return;
  const cookiePrefix = prefix === 'admin' ? 'admin' : 'user';

  if (accessToken) {
    res.cookie(
      `${cookiePrefix}AccessToken`,
      accessToken,
      getCookieOptions(10 * 60 * 1000)
    );
  }

  if (refreshToken) {
    res.cookie(
      `${cookiePrefix}RefreshToken`,
      refreshToken,
      getCookieOptions(120 * 24 * 60 * 60 * 1000)
    );
  }
};

export const clearAuthCookies = (res, prefix = 'user') => {
  if (!res || typeof res.clearCookie !== 'function') return;
  const cookiePrefix = prefix === 'admin' ? 'admin' : 'user';
  const options = getCookieOptions();

  res.clearCookie(`${cookiePrefix}AccessToken`, options);
  res.clearCookie(`${cookiePrefix}RefreshToken`, options);
};
