import { sendOtpMailAdmin } from '../email/sendOtpMailAdmin.js';
import { Admin } from '../models/adminModel.js';
import { Session } from '../models/sessionModel.js';
import { User } from '../models/userModel.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mailVerification from '../email/mailVerification.js';
import { sendOtpMail } from '../email/sendOtpMail.js';
import { validatePasswordStrength } from '../utils/passwordUtils.js';
import { sanitizeEmail, sanitizeUsername, sanitizePhone, isValidEmail, isValidUsername, isValidPhone } from '../utils/inputSanitization.js';
import { blacklistToken, isTokenBlacklisted } from '../utils/tokenBlacklist.js';
import { parseCookies, setAuthCookies, clearAuthCookies } from '../utils/cookieHelper.js';
import dotenv from 'dotenv'
import mongoose from 'mongoose';
import crypto from 'crypto';
dotenv.config();

const getRefreshSecret = () => {
  if (process.env.REFRESH_SECRET_KEY) {
    return process.env.REFRESH_SECRET_KEY;
  }
  return crypto.createHmac('sha256', process.env.SECRET_KEY || '').update('refresh-token-secret').digest('hex');
};

// Register Admin
export const registerAdmin = async (req, res) => {
  try {
    let { username, email, password, phone } = req.body;

    if (!username || !email || !password || !phone) {
      return res.status(400).json({
        success: false,
        message: "All fields are required!",
      });
    }

    // Sanitize inputs
    email = sanitizeEmail(email);
    username = sanitizeUsername(username);
    phone = sanitizePhone(phone);

    // Validate inputs
    if (!isValidEmail(email)) {
      return res.status(400).json({
        success: false,
        message: "Invalid email format"
      });
    }

    if (!isValidUsername(username)) {
      return res.status(400).json({
        success: false,
        message: "Username must be 3-30 characters"
      });
    }

    if (!isValidPhone(phone)) {
      return res.status(400).json({
        success: false,
        message: "Invalid phone number format"
      });
    }

    // Validate password strength
    const passwordValidation = validatePasswordStrength(password);
    if (!passwordValidation.isValid) {
      return res.status(400).json({
        success: false,
        message: "Password does not meet security requirements",
        errors: passwordValidation.errors
      });
    }

    const existingAdmin = await Admin.findOne({ email });
    if (existingAdmin && existingAdmin.isVerified) {
      return res.status(400).json({
        success: false,
        message: "User already exists",
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    let admin;
    if (existingAdmin) {
      existingAdmin.username = username;
      existingAdmin.password = hashedPassword;
      existingAdmin.phone = phone;
      admin = await existingAdmin.save();
    } else {
      admin = await Admin.create({
        username,
        email,
        password: hashedPassword,
        phone
      });
    }

    const token = jwt.sign({ id: admin._id }, process.env.SECRET_KEY, { expiresIn: "10m" });
    const superAdminEmail = process.env.SUPER_ADMIN_EMAIL;
    const adminRUL = process.env.ADMIN_URL;
    await mailVerification(token, superAdminEmail, admin.username, adminRUL);
    admin.token = token;
    await admin.save();

    return res.status(201).json({
      success: true,
      message: "Admin registered successfully. Please verify your email",
      superAdminEmail
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Admin Sign Up verification
export const verification = async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Authorization token is missing or invalid"
      });
    }

    const token = authHeader.split(" ")[1];
    let decoded;
    try {
      decoded = jwt.verify(token, process.env.SECRET_KEY);
    } catch (err) {
      if (err.name === "TokenExpiredError") {
        return res.status(400).json({
          success: false,
          message: "The registration token has expired"
        });
      }
      return res.status(400).json({
        success: false,
        message: "Token verification failed"
      });
    }

    const admin = await Admin.findById(decoded.id);
    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin not found"
      });
    }
    if (admin.isVerified) {
      return res.status(400).json({
        success: false,
        message: "Admin already verified!"
      })
    }
    admin.token = null;
    admin.isVerified = true;
    await admin.save();

    return res.status(200).json({
      success: true,
      message: "Email verified successfully"
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

export const resendMailForVerification = async (req, res) => {
  try {
    const email = req.params.email;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: "Email is required"
      });
    }

    const admin = await Admin.findOne({ email });

    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin not found"
      });
    }

    if (admin.isVerified) {
      return res.status(400).json({
        success: false,
        message: "Admin already verified"
      });
    }

    const token = jwt.sign(
      { id: admin._id },
      process.env.SECRET_KEY,
      { expiresIn: "10m" }
    );

    admin.token = token;
    await admin.save();
    const superAdminEmail = process.env.SUPER_ADMIN_EMAIL;
    const adminURL = process.env.ADMIN_URL;
    await mailVerification(token, superAdminEmail, admin.username, adminURL);
    return res.status(200).json({
      success: true,
      message: "Verification email resent to Super Admin"
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// resend admin login otp
export const resendOtp = async (req, res) => {
  try {
    const email = req.params.email;
    const admin = await Admin.findOne({ email });
    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin not found"
      });
    }
    if (!admin.isVerified) {
      return res.status(403).json({
        success: false,
        message: "You are not a verified admin"
      });
    }
    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpExpired = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes
    admin.otp = otp;
    admin.otpExpired = otpExpired;
    await admin.save();
    await sendOtpMailAdmin(email, otp, admin.username);
    return res.status(200).json({
      success: true,
      message: "A new OTP has been sent to your email"
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
}


// Admin Login (generates OTP)
export const adminLoggedIn = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "All fields are required"
      });
    }

    const admin = await Admin.findOne({ email });
    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin not found"
      });
    }


    if (!admin.isVerified) {
      return res.status(403).json({
        success: false,
        message: "You are not a verified admin"
      });
    }

    if (admin.isBlocked) {
      return res.status(403).json({
        success: false,
        message: "Your account is blocked!"
      })
    }

    const matchPass = await bcrypt.compare(password, admin.password);
    if (!matchPass) {
      return res.status(401).json({
        success: false,
        message: "Incorrect password"
      });
    }

    // Generate OTP
    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpExpired = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    admin.otp = otp;
    admin.otpExpired = otpExpired;
    await admin.save();

    await sendOtpMailAdmin(email, otp, admin.username);

    return res.status(200).json({
      success: true,
      message: "An OTP has been sent to your email"
    });
  } catch (error) {
    console.error("Login error:", error);
    return res.status(500).json({
      success: false,
      message: "Server error, please try again later"
    });
  }
};


// OTP Verification and Login
export const adminOTPVerify = async (req, res) => {
  try {
    const { otp } = req.body;
    const email = req.params.email;

    if (!email || !otp) {
      return res.status(400).json({
        success: false,
        message: "Email and OTP are required"
      });
    }

    const admin = await Admin.findOne({ email });
    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin not found"
      });
    }

    if (!admin.isVerified) {
      return res.status(403).json({
        success: false,
        message: "You are not a verified admin"
      });
    }

    if (!admin.otp || admin.otpExpired < new Date()) {
      return res.status(400).json({
        success: false,
        message: "OTP has expired or not generated"
      });
    }

    if (admin.otp !== otp) {
      return res.status(400).json({
        success: false,
        message: "Incorrect OTP"
      });
    }

    // Clear OTP
    admin.otp = null;
    admin.otpExpired = null;

    const accessToken = jwt.sign({ id: admin._id, tokenType: 'admin' }, process.env.SECRET_KEY, { expiresIn: "10m" });
    const refreshToken = jwt.sign({ id: admin._id, tokenType: 'refresh' }, getRefreshSecret(), { expiresIn: "120d" });

    // Remove old sessions
    await Session.deleteMany({ userId: admin._id });

    // Create new session
    await Session.create({
      userId: admin._id,
      refreshToken,
      expiresAt: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000),
    });

    admin.isLoggedIn = true;
    await admin.save();

    setAuthCookies(res, { accessToken, refreshToken, prefix: 'admin' });

    return res.status(200).json({
      success: true,
      message: "OTP verified successfully. Admin logged in.",
      accessToken,
      refreshToken,
      admin: {
        id: admin._id,
        username: admin.username,
        email: admin.email,
        role: admin.role,
        isVerified: admin.isVerified
      }
    });
  } catch (error) {
    console.error("OTP verification error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error, please try later"
    });
  }
};


// Logout Admin
export const logoutAdmin = async (req, res) => {
  try {
    const userId = req.admin;
    const cookies = parseCookies(req.headers.cookie);
    const token = req.headers.authorization?.split(" ")[1] || cookies.adminAccessToken;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized"
      });
    }

    // Blacklist the access token
    if (token) {
      await blacklistToken(token, 'access', null, userId);
    }

    const refreshToken = req.body?.refreshToken || req.headers['x-refresh-token'] || cookies.adminRefreshToken;
    if (refreshToken) {
      await blacklistToken(refreshToken, 'refresh', null, userId);
    }

    await Session.deleteMany({ userId });

    const admin = await Admin.findById(userId);
    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin not found"
      });
    }

    admin.isLoggedIn = false;
    await admin.save();
    clearAuthCookies(res, 'admin');

    return res.status(200).json({
      success: true,
      message: "Logged out successfully"
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};



// Forget Password (Send OTP) 
export const forgetPassword = async (req, res) => {
  try {
    const rawEmail = req.body?.email;
    if (!rawEmail) {
      return res.status(400).json({
        success: false,
        message: "Email is required"
      });
    }

    const email = String(rawEmail).trim().toLowerCase();
    const admin = await Admin.findOne({ email });
    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin not found"
      });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    admin.otp = otp;
    admin.otpExpired = Date.now() + 10 * 60 * 1000; // 10 minutes
    await admin.save();

    await sendOtpMail(email, otp, admin.username);

    return res.status(200).json({
      success: true,
      message: "OTP sent successfully, please check your email"
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Verify OTP for Password Reset
export const verifyOtp = async (req, res) => {
  try {
    const { otp } = req.body;
    const email = String(req.params.email || "").trim().toLowerCase();

    if (!otp) {
      return res.status(400).json({
        success: false,
        message: "OTP is required"
      });
    }

    const admin = await Admin.findOne({ email });
    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin not found"
      });
    }

    if (!admin.otp || !admin.otpExpired) {
      return res.status(400).json({
        success: false,
        message: "OTP not generated or already verified"
      });
    }

    if (admin.otpExpired < new Date()) {
      return res.status(400).json({
        success: false,
        message: "OTP has expired. Please request a new OTP"
      });
    }

    if (admin.otp !== otp) {
      return res.status(400).json({
        success: false,
        message: "Invalid OTP"
      });
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    const hashedResetToken = crypto.createHash('sha256').update(resetToken).digest('hex');

    admin.otp = null;
    admin.otpExpired = null;
    admin.resetPasswordToken = hashedResetToken;
    admin.resetPasswordExpires = new Date(Date.now() + 15 * 60 * 1000);
    await admin.save();

    return res.status(200).json({
      success: true,
      message: "OTP verified successfully",
      resetToken
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Change Password
export const changePassword = async (req, res) => {
  try {
    const email = req.params.email;
    const { password, confirmPassword } = req.body;
    const resetToken = req.body.resetToken || req.headers['x-reset-token'];

    if (!email) {
      return res.status(404).json({
        success: false,
        message: "Email not found"
      });
    }

    if (!resetToken) {
      return res.status(400).json({
        success: false,
        message: "Reset token is required"
      });
    }

    if (!password || !confirmPassword) {
      return res.status(400).json({
        success: false,
        message: "All fields are required"
      });
    }

    if (password !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: "Password does not match"
      });
    }

    // Validate password strength
    const passwordValidation = validatePasswordStrength(password);
    if (!passwordValidation.isValid) {
      return res.status(400).json({
        success: false,
        message: "Password does not meet security requirements",
        errors: passwordValidation.errors
      });
    }

    const admin = await Admin.findOne({ email });
    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin not found"
      });
    }

    const hashedResetToken = crypto.createHash('sha256').update(resetToken).digest('hex');
    if (!admin.resetPasswordToken || !admin.resetPasswordExpires || admin.resetPasswordToken !== hashedResetToken) {
      return res.status(400).json({
        success: false,
        message: "Invalid reset token"
      });
    }

    if (admin.resetPasswordExpires < new Date()) {
      return res.status(400).json({
        success: false,
        message: "Reset token has expired. Please request a new OTP"
      });
    }

    const hashPass = await bcrypt.hash(password, 10);
    admin.password = hashPass;
    admin.resetPasswordToken = null;
    admin.resetPasswordExpires = null;
    admin.isLoggedIn = false;
    await admin.save();

    await Session.deleteMany({ userId: admin._id });

    return res.status(200).json({
      success: true,
      message: "Password changed successfully"
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

//get all user
export const getAllUser = async (req, res) => {
  try {
    // Get page & limit from query, default: page=1, limit=10
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;

    const skip = (page - 1) * limit;

    // Fetch users with pagination
    const users = await User.find()
      .select("-password -token -otp -otpExpired -registrationOtp -registrationOtpExpired -resetPasswordToken -resetPasswordExpires")
      .skip(skip)
      .limit(limit);

    // Get total count for pagination metadata
    const totalUsers = await User.countDocuments();

    return res.status(200).json({
      success: true,
      data: users,
      pagination: {
        total: totalUsers,
        page,
        limit,
        totalPages: Math.ceil(totalUsers / limit),
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Get single user by ID for Admin
export const getUserById = async (req, res) => {
  try {
    const { userId } = req.params;
    const user = await User.findById(userId).select("-password -token -otp -otpExpired -registrationOtp -registrationOtpExpired");
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }
    return res.status(200).json({
      success: true,
      data: user,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

//search user
export const searchUser = async (req, res) => {
  try {
    const search = req.query.search?.trim();

    if (!search) {
      return res.status(400).json({
        success: false,
        message: "Search key is required"
      });
    }

    const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    const user = await User.find({
      $or: [
        { username: { $regex: `^${escapedSearch}`, $options: "i" } },
        { email: { $regex: `^${escapedSearch}`, $options: "i" } },
        { phone: { $regex: `^${escapedSearch}`, $options: "i" } },
      ]
    })
      .select('-password -otp -otpExpired -token -registrationOtp -registrationOtpExpired -resetPasswordToken -resetPasswordExpires')
      .limit(20);

    if (user.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No users found"
      });
    }

    res.status(200).json({
      success: true,
      results: user,
      message: "User(s) found"
    });

  } catch (error) {
    console.error("Error searching user:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error"
    });
  }
};

// Block user
export const blockUser = async (req, res) => {
  try {
    const userId = req.params.userId;

    const user = await User.findByIdAndUpdate(
      userId,
      { isBlocked: true },
      { new: true }
    ).select("-password");

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found"
      });
    }

    return res.status(200).json({
      success: true,
      message: "User blocked successfully",
      data: user
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Unblock user
export const unblockUser = async (req, res) => {
  try {
    const userId = req.params.userId;

    const user = await User.findByIdAndUpdate(
      userId,
      { isBlocked: false },
      { new: true }
    ).select("-password");

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found"
      });
    }

    return res.status(200).json({
      success: true,
      message: "User unblocked successfully",
      data: user
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// ================= ADMIN MANAGEMENT =================

// Get all admins with pagination
export const getAllAdmins = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    const admins = await Admin.find()
      .select("-password -otp -otpExpired -token -resetPasswordToken -resetPasswordExpires -deleteOtp -deleteOtpExpired")
      .skip(skip)
      .limit(limit)
      .sort({ createdAt: -1 });

    const totalAdmins = await Admin.countDocuments();

    return res.status(200).json({
      success: true,
      data: admins,
      pagination: {
        total: totalAdmins,
        page,
        limit,
        totalPages: Math.ceil(totalAdmins / limit),
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Search admins
export const searchAdmin = async (req, res) => {
  try {
    const search = req.query.search?.trim();

    if (!search) {
      return res.status(400).json({
        success: false,
        message: "Search key is required"
      });
    }

    const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    const admins = await Admin.find({
      $or: [
        { username: { $regex: escapedSearch, $options: "i" } },
        { email: { $regex: escapedSearch, $options: "i" } },
        { phone: { $regex: escapedSearch, $options: "i" } },
      ]
    })
      .select("-password -otp -otpExpired -token -resetPasswordToken -resetPasswordExpires -deleteOtp -deleteOtpExpired")
      .limit(20);

    if (admins.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No admins found"
      });
    }

    return res.status(200).json({
      success: true,
      results: admins,
      message: "Admin(s) found"
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error"
    });
  }
};

// Get admin by ID
export const getAdminById = async (req, res) => {
  try {
    const adminId = req.params.id;

    let admin;
    if (mongoose.Types.ObjectId.isValid(adminId)) {
      admin = await Admin.findById(adminId).select("-password -otp -otpExpired -token -resetPasswordToken -resetPasswordExpires -deleteOtp -deleteOtpExpired");
    } else {
      admin = await Admin.findOne({ email: adminId }).select("-password -otp -otpExpired -token -resetPasswordToken -resetPasswordExpires -deleteOtp -deleteOtpExpired");
    }

    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin not found"
      });
    }

    return res.status(200).json({
      success: true,
      data: admin
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Block admin
export const blockAdmin = async (req, res) => {
  try {
    const requesterId = req.admin;
    const adminId = req.params.adminId;

    const requesterAdmin = await Admin.findById(requesterId);
    if (!requesterAdmin) {
      return res.status(404).json({ success: false, message: "Requester admin not found" });
    }

    const isSuper = requesterAdmin.role === 'super_admin' || requesterAdmin.email === process.env.SUPER_ADMIN_EMAIL;
    if (!isSuper) {
      return res.status(403).json({
        success: false,
        message: "Access denied. Only Super Admin can block/deactivate admins."
      });
    }

    if (requesterAdmin._id.toString() === adminId.toString()) {
      return res.status(400).json({
        success: false,
        message: "Super Admin cannot block or deactivate their own account."
      });
    }

    const admin = await Admin.findByIdAndUpdate(
      adminId,
      { isBlocked: true },
      { new: true }
    ).select("-password -otp -otpExpired -token");

    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin not found"
      });
    }

    return res.status(200).json({
      success: true,
      message: "Admin blocked successfully",
      data: admin
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Unblock admin
export const unblockAdmin = async (req, res) => {
  try {
    const requesterId = req.admin;
    const adminId = req.params.adminId;

    const requesterAdmin = await Admin.findById(requesterId);
    if (!requesterAdmin) {
      return res.status(404).json({ success: false, message: "Requester admin not found" });
    }

    const isSuper = requesterAdmin.role === 'super_admin' || requesterAdmin.email === process.env.SUPER_ADMIN_EMAIL;
    if (!isSuper) {
      return res.status(403).json({
        success: false,
        message: "Access denied. Only Super Admin can unblock/activate admins."
      });
    }

    if (requesterAdmin._id.toString() === adminId.toString()) {
      return res.status(400).json({
        success: false,
        message: "Super Admin cannot perform this action on their own account."
      });
    }

    const admin = await Admin.findByIdAndUpdate(
      adminId,
      { isBlocked: false },
      { new: true }
    ).select("-password -otp -otpExpired -token");

    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "Admin not found"
      });
    }

    return res.status(200).json({
      success: true,
      message: "Admin unblocked successfully",
      data: admin
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// Get admin statistics
export const getAdminStats = async (req, res) => {
  try {
    const total = await Admin.countDocuments();
    const verified = await Admin.countDocuments({ isVerified: true });
    const loggedIn = await Admin.countDocuments({ isLoggedIn: true });
    const blocked = await Admin.countDocuments({ isBlocked: true });

    return res.status(200).json({
      success: true,
      data: {
        total,
        verified,
        loggedIn,
        blocked
      }
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

export const refreshAdminToken = async (req, res) => {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const refreshToken = req.body?.refreshToken || cookies.adminRefreshToken;

    if (!refreshToken) {
      return res.status(400).json({
        success: false,
        message: "Refresh token is required"
      });
    }

    const blacklisted = await isTokenBlacklisted(refreshToken);
    if (blacklisted) {
      return res.status(401).json({
        success: false,
        message: "Refresh token has been revoked. Please login again."
      });
    }

    try {
      const decoded = jwt.verify(refreshToken, getRefreshSecret());
      if (decoded.tokenType && decoded.tokenType !== 'refresh') {
        return res.status(401).json({
          success: false,
          message: "Invalid token type"
        });
      }

      const admin = await Admin.findById(decoded.id);

      if (!admin) {
        return res.status(401).json({
          success: false,
          message: "Admin not found"
        });
      }

      if (!admin.isVerified) {
        return res.status(403).json({
          success: false,
          message: "Admin account is not verified"
        });
      }

      if (admin.isBlocked) {
        return res.status(403).json({
          success: false,
          message: "Your account is blocked!"
        });
      }

      const activeSession = await Session.findOne({ userId: admin._id, refreshToken });
      if (!activeSession) {
        return res.status(401).json({
          success: false,
          message: "Session expired or revoked. Please login again."
        });
      }

      const newAccessToken = jwt.sign({ id: admin._id, tokenType: 'admin' }, process.env.SECRET_KEY, { expiresIn: "10m" });

      setAuthCookies(res, { accessToken: newAccessToken, prefix: 'admin' });

      return res.status(200).json({
        success: true,
        message: "Token refreshed successfully",
        accessToken: newAccessToken
      });
    } catch (error) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired refresh token"
      });
    }
  } catch (error) {
    console.error("Token refresh error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  }
};

// ================= SUPER ADMIN 2FA DELETE ADMIN =================

// Step 1: Super Admin requests 2FA OTP to delete an admin account
export const requestDeleteAdminOtp = async (req, res) => {
  try {
    const superAdminId = req.admin;
    const { targetAdminId, password } = req.body;

    if (!targetAdminId || !password) {
      return res.status(400).json({
        success: false,
        message: 'Target Admin ID and Super Admin password are required',
      });
    }

    const superAdmin = await Admin.findById(superAdminId);
    if (!superAdmin) {
      return res.status(404).json({ success: false, message: 'Super Admin not found' });
    }

    // Verify Super Admin privilege (role check or env SUPER_ADMIN_EMAIL check)
    const isSuper = superAdmin.role === 'super_admin' || superAdmin.email === process.env.SUPER_ADMIN_EMAIL;
    if (!isSuper) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Only Super Admin can request admin deletion.',
      });
    }

    // Verify Super Admin password credential
    const matchPass = await bcrypt.compare(password, superAdmin.password);
    if (!matchPass) {
      return res.status(401).json({
        success: false,
        message: 'Invalid Super Admin password credential',
      });
    }

    // Prevent Super Admin from deleting themselves
    if (superAdmin._id.toString() === targetAdminId.toString()) {
      return res.status(400).json({
        success: false,
        message: 'Super Admin cannot delete their own account',
      });
    }

    // Verify target admin exists
    const targetAdmin = await Admin.findById(targetAdminId);
    if (!targetAdmin) {
      return res.status(404).json({ success: false, message: 'Target Admin not found' });
    }

    // Generate 6-digit delete OTP (valid for 5 minutes)
    const deleteOtp = crypto.randomInt(100000, 1000000).toString();
    const deleteOtpExpired = new Date(Date.now() + 5 * 60 * 1000);

    superAdmin.deleteOtp = deleteOtp;
    superAdmin.deleteOtpExpired = deleteOtpExpired;
    await superAdmin.save();

    // Send 2FA OTP to Super Admin email
    await sendOtpMailAdmin(superAdmin.email, deleteOtp, superAdmin.username);

    return res.status(200).json({
      success: true,
      message: `Step 1 complete. Security 2FA OTP sent to Super Admin email (${superAdmin.email})`,
      targetAdmin: {
        id: targetAdmin._id,
        username: targetAdmin.username,
        email: targetAdmin.email,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Step 2: Confirm 2FA OTP & Password to delete admin account permanently
export const deleteAdminWith2FA = async (req, res) => {
  try {
    const superAdminId = req.admin;
    const { targetAdminId, password, otp } = req.body;

    if (!targetAdminId || !password || !otp) {
      return res.status(400).json({
        success: false,
        message: 'Target Admin ID, Super Admin password, and 2FA OTP are required',
      });
    }

    const superAdmin = await Admin.findById(superAdminId);
    if (!superAdmin) {
      return res.status(404).json({ success: false, message: 'Super Admin not found' });
    }

    // Verify Super Admin privilege
    const isSuper = superAdmin.role === 'super_admin' || superAdmin.email === process.env.SUPER_ADMIN_EMAIL;
    if (!isSuper) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. Only Super Admin can delete admins.',
      });
    }

    // 1. Verify credential (Password)
    const matchPass = await bcrypt.compare(password, superAdmin.password);
    if (!matchPass) {
      return res.status(401).json({
        success: false,
        message: 'Invalid Super Admin password credential',
      });
    }

    // 2. Verify 2FA OTP
    if (!superAdmin.deleteOtp || !superAdmin.deleteOtpExpired) {
      return res.status(400).json({
        success: false,
        message: 'Deletion 2FA OTP not requested or expired. Please request OTP first.',
      });
    }

    if (superAdmin.deleteOtpExpired < new Date()) {
      return res.status(400).json({
        success: false,
        message: '2FA OTP has expired. Please request a new OTP.',
      });
    }

    if (superAdmin.deleteOtp !== otp.toString().trim()) {
      return res.status(400).json({
        success: false,
        message: 'Incorrect 2FA OTP code. Deletion cancelled.',
      });
    }

    // Target Admin check & Delete
    const targetAdmin = await Admin.findById(targetAdminId);
    if (!targetAdmin) {
      return res.status(404).json({ success: false, message: 'Target Admin not found' });
    }

    if (targetAdmin._id.toString() === superAdmin._id.toString()) {
      return res.status(400).json({
        success: false,
        message: 'Super Admin cannot delete their own account',
      });
    }

    // Perform deletion & reset 2FA OTP
    await Admin.findByIdAndDelete(targetAdminId);

    superAdmin.deleteOtp = null;
    superAdmin.deleteOtpExpired = null;
    await superAdmin.save();

    return res.status(200).json({
      success: true,
      message: `Admin '${targetAdmin.username}' (${targetAdmin.email}) deleted permanently with 2-step verification.`,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

