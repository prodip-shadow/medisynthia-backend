import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import { User } from '../models/userModel.js';
import { Admin } from '../models/adminModel.js';
import { Retailer } from '../models/retailerModel.js';
import { isTokenBlacklisted } from '../utils/tokenBlacklist.js';
import { logoutUser } from '../controllers/userController.js';
dotenv.config();
export const userAuthentication = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Access token is missing or invalid",
      });
    }

    const token = authHeader.split(" ")[1];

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

    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    if(user.isBlocked){
      await logoutUser(req,res);
      return res.status(403).json({
        success:false,
        message:"Your account is blocked!"
      })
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
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Access token is missing or invalid",
      });
    }

    const token = authHeader.split(" ")[1];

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

    
    let admin = await Admin.findById(decoded.id);
    
    // If not found in Admin collection, check User collection (admin might use user account)
    if (!admin) {
      admin = await User.findById(decoded.id);
      if (!admin) {
        return res.status(404).json({
          success: false,
          message: "Admin not found",
        });
      }
    }
    if(admin.isBlocked){
      return res.status(403).json({
        success:false,
        message:"Your account is blocked!"
      })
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
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Access token is missing or invalid",
      });
    }

    const token = authHeader.split(" ")[1];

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

    let account = await Admin.findById(decoded.id);
    let role = account?.role || "admin";
    if (!account) {
      account = await User.findById(decoded.id);
      role = "user";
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
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      req.user = null;
      return next();
    }
    const token = authHeader.split(" ")[1];
    if (!token || token === "null" || token === "undefined") {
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

