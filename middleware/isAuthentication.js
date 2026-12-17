import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import { User } from '../models/userModel.js';
import { Admin } from '../models/adminModel.js';
import { Retailer } from '../models/retailerModel.js';
import { isTokenBlacklisted, blacklistToken } from '../utils/tokenBlacklist.js';
import { Session } from '../models/sessionModel.js';
import { parseCookies } from '../utils/cookieHelper.js';
dotenv.config();

const extractBearerOrCookieToken = (req, cookieKeys = []) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.split(' ')[1];
    if (bearer && bearer !== 'null' && bearer !== 'undefined') {
      return bearer;
    }
  }
  const cookies = parseCookies(req.headers.cookie);
  for (const key of cookieKeys) {
    const val = cookies[key];
    if (val && val !== 'null' && val !== 'undefined') {
      return val;
    }
  }
  return null;
};

const revokeBlockedUserSession = async (userId, token) => {
  try {
    if (token) {
      await blacklistToken(token, 'access', userId);
    }
    await Session.deleteMany({ userId });
    await User.findByIdAndUpdate(userId, { isLoggedIn: false });
  } catch (err) {
    console.error('Error revoking blocked user session:', err);
  }
};
export const userAuthentication = async (req, res, next) => {
  try {
    const token = extractBearerOrCookieToken(req, ["userAccessToken"]);

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Access token is missing or invalid",
      });
    }

    // Check if token is blacklisted
    const blacklisted = await isTokenBlacklisted(token);
    if (blacklisted) {
      return res.status(401).json({
        success: false,
        message: "Access token has been revoked. Please login again."
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.SECRET_KEY);
    } catch (error) {
      if (error.name === "TokenExpiredError") {
        return res.status(401).json({
          success: false,
          message: "Access token has expired, use refreshToken to generate again",
        });
      }
      return res.status(400).json({
        success: false,
        message: "Access token is invalid",
      });
    }

    if (decoded.tokenType && decoded.tokenType !== "user") {
      return res.status(403).json({
        success: false,
        message: "Invalid token type for user authentication",
      });
    }

    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    if (user.isBlocked) {
      await revokeBlockedUserSession(user._id, token);
      return res.status(403).json({
        success: false,
        message: "Your account is blocked!",
      });
    }
    req.user = user;
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

export const adminAuthentication = async (req, res, next) => {
  try {
    const token = extractBearerOrCookieToken(req, ["adminAccessToken"]);

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Access token is missing or invalid",
      });
    }

    // Check if token is blacklisted
    const blacklisted = await isTokenBlacklisted(token);
    if (blacklisted) {
      return res.status(401).json({
        success: false,
        message: "Access token has been revoked. Please login again."
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.SECRET_KEY);
    } catch (error) {
      if (error.name === "TokenExpiredError") {
        return res.status(401).json({
          success: false,
          message: "Access token has expired, use refreshToken to generate again",
        });
      }
      return res.status(400).json({
        success: false,
        message: "Access token is invalid",
      });
    }

    if (decoded.tokenType && decoded.tokenType !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Invalid token type for admin authentication",
      });
    }

    const admin = await Admin.findById(decoded.id);
    if (!admin) {
      return res.status(401).json({
        success: false,
        message: "Admin not found",
      });
    }

    if (!admin.isVerified) {
      return res.status(403).json({
        success: false,
        message: "Admin account is not verified",
      });
    }

    if (!['admin', 'super_admin'].includes(admin.role)) {
      return res.status(403).json({
        success: false,
        message: "Access denied. Admin privileges required.",
      });
    }

    if (admin.isBlocked) {
      return res.status(403).json({
        success: false,
        message: "Your account is blocked!",
      });
    }

    req.admin = admin._id;
    req.user = admin;
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

export const userOrAdminAuthentication = async (req, res, next) => {
  try {
    const token = extractBearerOrCookieToken(req, ["adminAccessToken", "userAccessToken"]);

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Access token is missing or invalid",
      });
    }

    const blacklisted = await isTokenBlacklisted(token);
    if (blacklisted) {
      return res.status(401).json({
        success: false,
        message: "Access token has been revoked. Please login again.",
      });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.SECRET_KEY);
    } catch (error) {
      if (error.name === "TokenExpiredError") {
        return res.status(401).json({
          success: false,
          message: "Access token has expired, use refreshToken to generate again",
        });
      }
      return res.status(400).json({
        success: false,
        message: "Access token is invalid",
      });
    }

    if (decoded.tokenType && !["user", "admin"].includes(decoded.tokenType)) {
      return res.status(403).json({
        success: false,
        message: "Invalid token type",
      });
    }

    let account = null;
    let role = null;
    if (decoded.tokenType === "admin") {
      account = await Admin.findById(decoded.id);
      if (account) {
        if (!account.isVerified || !['admin', 'super_admin'].includes(account.role)) {
          return res.status(403).json({
            success: false,
            message: "Admin account is not verified or lacks privileges",
          });
        }
        role = account.role;
      }
    } else if (decoded.tokenType === "user") {
      account = await User.findById(decoded.id);
      role = "user";
    } else {
      account = await Admin.findById(decoded.id);
      if (account) {
        if (!account.isVerified || !['admin', 'super_admin'].includes(account.role)) {
          return res.status(403).json({
            success: false,
            message: "Admin account is not verified or lacks privileges",
          });
        }
        role = account.role;
      } else {
        account = await User.findById(decoded.id);
        role = "user";
      }
    }

    if (!account) {
      return res.status(404).json({
        success: false,
        message: "Account not found",
      });
    }

    if (account.isBlocked) {
      return res.status(403).json({
        success: false,
        message: "Your account is blocked!",
      });
    }

    req.user = account;
    req.user.role = role;
    if (role === "admin" || role === "super_admin") {
      req.admin = account._id;
    }
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};


export const isVerifiedSeller = async (req, res, next) => {
  try {
    if (!req.user || !req.user._id) {
      return res.status(401).json({
        success: false,
        message: "User authentication required",
      });
    }

    const retailer = await Retailer.findOne({
      userId: req.user._id,
      verificationStatus: 'approved',
    });

    if (!retailer) {
      return res.status(403).json({
        success: false,
        message: "Access denied. Verified Retailer or Store Owner account is required.",
      });
    }

    req.retailer = retailer;
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

export const optionalUserAuthentication = async (req, res, next) => {
  try {
    const token = extractBearerOrCookieToken(req, ["userAccessToken"]);
    if (!token) {
      req.user = null;
      return next();
    }
    const blacklisted = await isTokenBlacklisted(token);
    if (blacklisted) {
      req.user = null;
      return next();
    }
    try {
      const decoded = jwt.verify(token, process.env.SECRET_KEY);
      if (decoded.tokenType && decoded.tokenType !== "user") {
        req.user = null;
        return next();
      }
      const user = await User.findById(decoded.id);
      if (user && !user.isBlocked) {
        req.user = user;
      } else {
        req.user = null;
      }
    } catch (e) {
      req.user = null;
    }
    next();
  } catch (err) {
    req.user = null;
    next();
  }
};

