import mailVerification from "../email/mailVerification.js";
import { User } from "../models/userModel.js";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { OAuth2Client } from "google-auth-library";
import { Session } from "../models/sessionModel.js";
import { sendOtpMail } from "../email/sendOtpMail.js";
import { validatePasswordStrength } from "../utils/passwordUtils.js";
import {
  sanitizeEmail,
  sanitizeUsername,
  sanitizePhone,
  isValidEmail,
  isValidUsername,
  isValidPhone,
} from "../utils/inputSanitization.js";
import { blacklistToken, isTokenBlacklisted } from "../utils/tokenBlacklist.js";
import { Retailer } from "../models/retailerModel.js";
import { PendingRegistration } from "../models/pendingRegistrationModel.js";
import { uploadFileAndCleanup, deleteFromCloudinary, cleanupLocalFile } from "../config/cloudinary.js";
import { parseCookies, setAuthCookies, clearAuthCookies } from "../utils/cookieHelper.js";
import crypto from "crypto";

const getRefreshSecret = () => {
  if (process.env.REFRESH_SECRET_KEY) {
    return process.env.REFRESH_SECRET_KEY;
  }
  return crypto.createHmac("sha256", process.env.SECRET_KEY || "").update("refresh-token-secret").digest("hex");
};

export const registerUser = async (req, res) => {
  try {
    const { username, email, password, phone, address, deliveryAddress } =
      req.body;

    if (!username || !email || !password || !phone) {
      return res.status(400).json({
        success: false,
        message: "All fields are required!",
      });
    }

    // Sanitize and validate inputs
    if (!isValidEmail(email)) {
      return res.status(400).json({
        success: false,
        message: "Invalid email format",
      });
    }

    if (!isValidPhone(phone)) {
      return res.status(400).json({
        success: false,
        message: "Invalid phone number format",
      });
    }

    // Validate password strength
    const passwordValidation = validatePasswordStrength(password);
    if (!passwordValidation.isValid) {
      return res.status(400).json({
        success: false,
        message: "Password does not meet security requirements",
        errors: passwordValidation.errors,
      });
    }

    const sanitizedEmail = sanitizeEmail(email);
    const sanitizedUsername = sanitizeUsername(username);
    const sanitizedPhone = sanitizePhone(phone);

    const existingUser = await User.findOne({ email: sanitizedEmail });

    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: "An account with this email already exists. Please log in.",
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const registrationOtp = crypto.randomInt(100000, 1000000).toString();
    const registrationOtpExpired = new Date(Date.now() + 10 * 60 * 1000);

    const isRetailer = Boolean(req.body.isRetailer || req.body.storeName || req.body.tradeLicenseNo);
    const retailerData = isRetailer ? {
      sellerType: req.body.sellerType === "store_owner" ? "store_owner" : "retailer",
      storeName: req.body.storeName?.trim() || `${sanitizedUsername}'s Pharmacy`,
      ownerName: req.body.ownerName?.trim() || sanitizedUsername,
      phone: req.body.contactPhone?.trim() || req.body.phone?.trim() || sanitizedPhone,
      tradeLicenseNo: req.body.tradeLicenseNo?.trim() || `TL-${Date.now().toString().slice(-6)}`,
      drugLicenseNo: req.body.drugLicenseNo?.trim() || "",
      nidNo: req.body.nidNo?.trim() || `NID-${Date.now().toString().slice(-10)}`,
      storeAddress: req.body.storeAddress || {
        street: address?.street || "",
        city: address?.city || "Dhaka",
        state: address?.state || "Dhaka",
        postalCode: address?.postalCode || "1200",
        country: "Bangladesh",
      },
    } : null;

    // Save strictly to PendingRegistration. DO NOT save in User or Retailer collection yet!
    await PendingRegistration.findOneAndUpdate(
      { email: sanitizedEmail },
      {
        email: sanitizedEmail,
        username: sanitizedUsername,
        phone: sanitizedPhone,
        password: hashedPassword,
        address: address || {},
        deliveryAddress: deliveryAddress || {},
        otp: registrationOtp,
        otpExpires: registrationOtpExpired,
        isRetailer,
        retailerData,
      },
      { upsert: true, new: true }
    );

    await sendOtpMail(sanitizedEmail, registrationOtp, sanitizedUsername, {
      subject: "OTP for Email Verification",
      title: "Verify Your Email",
      message: "Use the one-time passcode (OTP) below to complete your registration.",
      expiryMinutes: 10,
    });

    return res.status(201).json({
      success: true,
      message: "OTP has been sent to your email. Please verify OTP to complete registration.",
      data: {
        email: sanitizedEmail,
        isRetailer,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

export const verifyRegistrationOtp = async (req, res) => {
  try {
    const { email, otp } = req.body;

    if (!email || !otp) {
      return res.status(400).json({
        success: false,
        message: "Email and OTP are required",
      });
    }

    const sanitizedEmail = sanitizeEmail(email);

    // 1. Check PendingRegistration (Account is not saved until OTP matches)
    const pending = await PendingRegistration.findOne({ email: sanitizedEmail });

    if (pending) {
      if (pending.otpExpires < new Date()) {
        return res.status(400).json({
          success: false,
          message: "OTP has expired. Please request a new OTP",
        });
      }

      if (pending.otp !== otp.trim()) {
        return res.status(400).json({
          success: false,
          message: "Invalid OTP code",
        });
      }

      // Check if user already exists
      let existingUser = await User.findOne({ email: sanitizedEmail });
      if (existingUser) {
        await PendingRegistration.deleteOne({ _id: pending._id });
        return res.status(400).json({
          success: false,
          message: "Account is already registered. Please log in.",
        });
      }

      // ONLY NOW: Permanently save the User in MongoDB
      const isProfileComplete = Boolean(pending.deliveryAddress?.street);
      const user = await User.create({
        username: pending.username,
        email: pending.email,
        password: pending.password,
        phone: pending.phone,
        isVerified: true,
        role: pending.isRetailer ? "retailer" : "user",
        isProfileComplete,
        address: pending.address || {},
        deliveryAddress: pending.deliveryAddress || {},
      });

      // ONLY NOW: If Retailer, permanently save the Retailer in MongoDB
      if (pending.isRetailer && pending.retailerData) {
        await Retailer.create({
          userId: user._id,
          sellerType: pending.retailerData.sellerType || "retailer",
          storeName: pending.retailerData.storeName || `${user.username}'s Pharmacy`,
          ownerName: pending.retailerData.ownerName || user.username,
          phone: pending.retailerData.phone || user.phone,
          tradeLicenseNo: pending.retailerData.tradeLicenseNo || `TL-${Date.now().toString().slice(-6)}`,
          drugLicenseNo: pending.retailerData.drugLicenseNo || "",
          nidNo: pending.retailerData.nidNo || `NID-${Date.now().toString().slice(-10)}`,
          storeAddress: pending.retailerData.storeAddress || {},
          verificationStatus: "pending",
        });
      }

      // Remove from PendingRegistration
      await PendingRegistration.deleteOne({ _id: pending._id });

      // Issue session tokens so user is auto-logged-in for delivery address setup
      const accessToken = jwt.sign({ id: user._id, tokenType: "user" }, process.env.SECRET_KEY, {
        expiresIn: "10m",
      });
      const refreshToken = jwt.sign(
        { id: user._id, tokenType: "refresh" },
        getRefreshSecret(),
        { expiresIn: "120d" }
      );

      await Session.deleteMany({ userId: user._id });
      await Session.create({
        userId: user._id,
        refreshToken,
        expiresAt: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000),
      });

      user.isLoggedIn = true;
      await user.save();

      setAuthCookies(res, { accessToken, refreshToken, prefix: "user" });

      return res.status(200).json({
        success: true,
        message: "Registration completed and verified successfully!",
        accessToken,
        refreshToken,
        user: {
          id: user._id,
          email: user.email,
          username: user.username,
          phone: user.phone,
          photoURL: user.photoURL,
          role: user.role,
          isProfileComplete: user.isProfileComplete,
          deliveryAddress: user.deliveryAddress,
        },
      });
    }

    // 2. Fallback for legacy unverified user
    const legacyUser = await User.findOne({ email: sanitizedEmail });
    if (!legacyUser) {
      return res.status(404).json({
        success: false,
        message: "The email is not registered yet. Please create an account!",
      });
    }

    if (legacyUser.isVerified) {
      return res.status(400).json({
        success: false,
        message: "Account already verified and active. Please log in.",
      });
    }

    if (!legacyUser.registrationOtp || legacyUser.registrationOtp !== otp.trim()) {
      return res.status(400).json({
        success: false,
        message: "Invalid OTP code",
      });
    }

    legacyUser.isVerified = true;
    legacyUser.registrationOtp = null;
    legacyUser.registrationOtpExpired = null;
    legacyUser.isLoggedIn = true;
    await legacyUser.save();

    const accessToken = jwt.sign({ id: legacyUser._id, tokenType: "user" }, process.env.SECRET_KEY, {
      expiresIn: "10m",
    });
    const refreshToken = jwt.sign(
      { id: legacyUser._id, tokenType: "refresh" },
      getRefreshSecret(),
      { expiresIn: "120d" }
    );

    await Session.deleteMany({ userId: legacyUser._id });
    await Session.create({
      userId: legacyUser._id,
      refreshToken,
      expiresAt: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000),
    });

    setAuthCookies(res, { accessToken, refreshToken, prefix: "user" });

    return res.status(200).json({
      success: true,
      message: "Registration fulfilled and verified successfully!",
      accessToken,
      refreshToken,
      user: {
        id: legacyUser._id,
        email: legacyUser.email,
        username: legacyUser.username,
        phone: legacyUser.phone,
        photoURL: legacyUser.photoURL,
        role: legacyUser.role,
        isProfileComplete: legacyUser.isProfileComplete,
        deliveryAddress: legacyUser.deliveryAddress,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

export const resendRegistrationOtp = async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: "Email is required",
      });
    }

    const sanitizedEmail = sanitizeEmail(email);

    // 1. Check PendingRegistration
    const pending = await PendingRegistration.findOne({ email: sanitizedEmail });
    if (pending) {
      const newOtp = crypto.randomInt(100000, 1000000).toString();
      pending.otp = newOtp;
      pending.otpExpires = new Date(Date.now() + 10 * 60 * 1000);
      await pending.save();

      await sendOtpMail(sanitizedEmail, newOtp, pending.username, {
        subject: "New OTP for Email Verification",
        title: "Verify Your Email",
        message: "Use the one-time passcode (OTP) below to complete your registration.",
        expiryMinutes: 10,
      });

      return res.status(200).json({
        success: true,
        message: "New OTP sent to your email successfully",
      });
    }

    // Fallback for legacy user
    const user = await User.findOne({ email: sanitizedEmail });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "The email is not registered yet. Please create an account!",
      });
    }

    if (user.isVerified) {
      return res.status(400).json({
        success: false,
        message: "Account is already verified. Please log in.",
      });
    }

    const newOtp = crypto.randomInt(100000, 1000000).toString();
    user.registrationOtp = newOtp;
    user.registrationOtpExpired = new Date(Date.now() + 10 * 60 * 1000);
    await user.save();

    await sendOtpMail(user.email, newOtp, user.username, {
      subject: "New OTP for Email Verification",
      title: "Verify Your Email",
      message: "Use the one-time passcode (OTP) below to complete your registration.",
      expiryMinutes: 10,
    });

    return res.status(200).json({
      success: true,
      message: "New OTP sent to your email successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

export const verification = async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Authorization token is missing or invalid",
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
          message: "The registration token has expired",
        });
      }
      return res.status(400).json({
        success: false,
        message: "Token verification failed",
      });
    }
    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }
    if (user.isVerified) {
      return res.status(400).json({
        success: false,
        message: "User already verified",
      });
    }

    user.token = null;
    user.isVerified = true;
    await user.save();

    return res.status(200).json({
      success: true,
      message: "Email verified successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

export const resendVerification = async (req, res) => {
  try {
    const { email } = req.body || {};

    if (email) {
      const sanitizedEmail = sanitizeEmail(email);

      const pending = await PendingRegistration.findOne({ email: sanitizedEmail });
      if (pending) {
        const newOtp = crypto.randomInt(100000, 1000000).toString();
        pending.otp = newOtp;
        pending.otpExpires = new Date(Date.now() + 10 * 60 * 1000);
        await pending.save();

        await sendOtpMail(sanitizedEmail, newOtp, pending.username, {
          subject: "New OTP for Email Verification",
          title: "Verify Your Email",
          message: "Use the one-time passcode (OTP) below to complete your registration.",
          expiryMinutes: 10,
        });

        return res.status(200).json({
          success: true,
          message: "New OTP sent to your email successfully",
        });
      }

      const userByEmail = await User.findOne({ email: sanitizedEmail });
      if (!userByEmail) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }
      if (userByEmail.isVerified === true) {
        return res.status(400).json({
          success: false,
          message: "User already verified",
        });
      }

      const newToken = jwt.sign({ id: userByEmail._id }, process.env.SECRET_KEY, {
        expiresIn: "10m",
      });
      userByEmail.token = newToken;
      await userByEmail.save();

      await mailVerification(newToken, userByEmail.email, userByEmail.username, process.env.FRONT_URL);

      return res.status(200).json({
        success: true,
        message: "Verification email resent successfully",
      });
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(400).json({
        success: false,
        message: "Email or authorization token is required",
      });
    }

    const token = authHeader.split(" ")[1];

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.SECRET_KEY, { ignoreExpiration: true });
    } catch (err) {
      return res.status(400).json({
        success: false,
        message: "Token verification failed",
      });
    }
    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }
    if (user.isVerified === true) {
      return res.status(400).json({
        success: false,
        message: "User already verified",
      });
    }

    const newToken = jwt.sign({ id: user._id }, process.env.SECRET_KEY, {
      expiresIn: "10m",
    });

    user.token = newToken;
    await user.save();

    const URL = process.env.FRONT_URL;

    // Resend verification email
    await mailVerification(newToken, user.email, user.username, URL);

    return res.status(200).json({
      success: true,
      message: "Verification email resent successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

export const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "All fields are required!",
      });
    }

    const sanitizedEmail = sanitizeEmail(email);
    const user = await User.findOne({ email: sanitizedEmail });
    if (!user) {
      return res.status(401).json({
        success: false,
        message: "This email is not registered yet. Please create an account!",
      });
    }

    const retailer = await Retailer.findOne({ userId: user._id });

    if (user.isVerified !== true) {
      return res.status(403).json({
        success: false,
        isUnverified: true,
        email: user.email,
        isRetailer: Boolean(retailer),
        retailerStatus: retailer?.verificationStatus || null,
        message:
          "Verify your account first. An OTP code was sent to your email during registration.",
      });
    }

    if (user.isBlocked) {
      await Session.deleteMany({ userId: user._id });
      if (user.isLoggedIn) {
        user.isLoggedIn = false;
        await user.save();
      }
      return res.status(403).json({
        success: false,
        message: "Your account is blocked!",
      });
    }

    if (!user.password) {
      return res.status(400).json({
        success: false,
        message: "This account uses Google Sign-In. Please sign in with Google.",
      });
    }

    const passwordCheck = await bcrypt.compare(password, user.password);
    if (!passwordCheck) {
      return res.status(401).json({
        success: false,
        message: "Incorrect password",
      });
    }

    // generate access & refresh tokens
    const accessToken = jwt.sign({ id: user._id, tokenType: "user" }, process.env.SECRET_KEY, {
      expiresIn: "10m",
    });
    const refreshToken = jwt.sign(
      { id: user._id, tokenType: "refresh" },
      getRefreshSecret(),
      { expiresIn: "120d" },
    );

    // check for session and delete it
    const existingSession = await Session.findOne({ userId: user._id });
    if (existingSession) {
      await Session.deleteOne({ userId: user._id });
    }

    // create a new session
    await Session.create({
      userId: user._id,
      refreshToken,
      expiresAt: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000),
    });

    const isProfileComplete = Boolean(
      user.deliveryAddress &&
      user.deliveryAddress.street &&
      user.deliveryAddress.city &&
      user.deliveryAddress.state &&
      user.deliveryAddress.postalCode &&
      user.deliveryAddress.country,
    );

    user.isProfileComplete = isProfileComplete;
    user.isLoggedIn = true;
    await user.save();

    setAuthCookies(res, { accessToken, refreshToken, prefix: "user" });

    return res.status(200).json({
      success: true,
      message: `Welcome back ${user.username}`,
      accessToken,
      refreshToken,
      user: {
        id: user._id,
        email: user.email,
        username: user.username,
        phone: user.phone,
        role: user.role || (retailer ? "retailer" : "user"),
        isRetailer: Boolean(retailer),
        retailerStatus: retailer?.verificationStatus || null,
        authMethod: user.authMethod,
        isProfileComplete: user.isProfileComplete,
        deliveryAddress: user.deliveryAddress,
      },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

export const logoutUser = async (req, res) => {
  try {
    const userId = req.user._id;
    const cookies = parseCookies(req.headers.cookie);
    const token = req.headers.authorization?.split(" ")[1] || cookies.userAccessToken;

    // Blacklist the access token
    if (token) {
      await blacklistToken(token, "access", userId);
    }

    const refreshToken = req.body?.refreshToken || req.headers["x-refresh-token"] || cookies.userRefreshToken;
    if (refreshToken) {
      await blacklistToken(refreshToken, "refresh", userId);
    }

    await Session.deleteMany({ userId });
    await User.findByIdAndUpdate(userId, { isLoggedIn: false });
    clearAuthCookies(res, "user");
    res.status(200).json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

export const forgetPassword = async (req, res) => {
  try {
    const rawEmail = req.body?.email;

    if (!rawEmail) {
      return res.status(400).json({
        success: false,
        message: "Email is required",
      });
    }

    const email = String(rawEmail).trim().toLowerCase();
    const user = await User.findOne({ email });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const otp = crypto.randomInt(100000, 1000000).toString();

    const otpExpired = new Date(Date.now() + 10 * 60 * 1000);

    user.otp = otp;
    user.otpExpired = otpExpired;

    await user.save();
    await sendOtpMail(email, otp, user.username);

    // send response
    return res.status(200).json({
      success: true,
      message: "OTP sent successful, please check your email",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

export const verifyOtp = async (req, res) => {
  const { otp } = req.body;
  const email = String(req.params.email || "").trim().toLowerCase();
  if (!otp) {
    return res.status(400).json({
      success: false,
      message: "OTP is required",
    });
  }

  try {
    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }
    if (!user.otp || !user.otpExpired) {
      return res.status(400).json({
        success: false,
        message: "OTP not generated or already verified",
      });
    }
    if (user.otpExpired < new Date()) {
      return res.status(400).json({
        success: false,
        message: "OTP has expired. Please request to resend OTP",
      });
    }

    if (otp !== user.otp) {
      return res.status(400).json({
        success: false,
        message: "Invalid OTP",
      });
    }

    const resetToken = crypto.randomBytes(32).toString("hex");
    const hashedResetToken = crypto.createHash("sha256").update(resetToken).digest("hex");

    user.otp = null;
    user.otpExpired = null;
    user.resetPasswordToken = hashedResetToken;
    user.resetPasswordExpires = new Date(Date.now() + 15 * 60 * 1000);
    await user.save();

    return res.status(200).json({
      success: true,
      message: "OTP verified successfully",
      resetToken,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

export const changePassword = async (req, res) => {
  const emailParam = req.params.email;

  // Validate email parameter exists
  if (!emailParam || emailParam.trim() === "") {
    return res.status(400).json({
      success: false,
      message: "Email is required",
    });
  }

  // Validate email format
  if (!isValidEmail(emailParam)) {
    return res.status(400).json({
      success: false,
      message: "Invalid email format",
    });
  }

  // Sanitize email input
  const email = sanitizeEmail(emailParam);

  // Validate password fields
  const { password, confirmPassword } = req.body;
  const resetToken = req.body.resetToken || req.headers["x-reset-token"];

  if (!resetToken) {
    return res.status(400).json({
      success: false,
      message: "Reset token is required",
    });
  }

  if (!password || !confirmPassword) {
    return res.status(400).json({
      success: false,
      message: "All fields required",
    });
  }

  if (password !== confirmPassword) {
    return res.status(400).json({
      success: false,
      message: "Password does not match",
    });
  }

  // Validate password strength
  const passwordValidation = validatePasswordStrength(password);
  if (!passwordValidation.isValid) {
    return res.status(400).json({
      success: false,
      message: "Password does not meet security requirements",
      errors: passwordValidation.errors,
    });
  }

  try {
    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const hashedResetToken = crypto.createHash("sha256").update(resetToken).digest("hex");
    if (!user.resetPasswordToken || !user.resetPasswordExpires || user.resetPasswordToken !== hashedResetToken) {
      return res.status(400).json({
        success: false,
        message: "Invalid reset token",
      });
    }

    if (user.resetPasswordExpires < new Date()) {
      return res.status(400).json({
        success: false,
        message: "Reset token has expired. Please request a new OTP",
      });
    }

    const hashPass = await bcrypt.hash(password, 10);
    user.password = hashPass;
    user.resetPasswordToken = null;
    user.resetPasswordExpires = null;
    user.isLoggedIn = false;
    await user.save();

    await Session.deleteMany({ userId: user._id });

    return res.status(200).json({
      success: true,
      message: "Password changed successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Update delivery address
export const updateDeliveryAddress = async (req, res) => {
  const userId = req.user._id;
  try {
    const { street, city, state } = req.body;
    const postalCode = req.body.postalCode || req.body.zipCode;
    const country = req.body.country || "Bangladesh";

    if (!street || !city || !state) {
      return res.status(400).json({
        success: false,
        message: "Street, city, and state are required for delivery address",
      });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Update only the fields provided
    user.deliveryAddress = {
      street: street?.trim() || user.deliveryAddress?.street || "",
      city: city?.trim() || user.deliveryAddress?.city || "",
      state: state?.trim() || user.deliveryAddress?.state || "",
      postalCode: (postalCode || user.deliveryAddress?.postalCode || "").toString().trim(),
      country: country?.trim() || user.deliveryAddress?.country || "Bangladesh",
    };

    // Mark profile as complete if required delivery address fields are filled
    user.isProfileComplete = Boolean(
      user.deliveryAddress.street &&
      user.deliveryAddress.city &&
      user.deliveryAddress.state &&
      user.deliveryAddress.postalCode &&
      user.deliveryAddress.country,
    );

    await user.save();

    return res.status(200).json({
      success: true,
      message: "Delivery address updated successfully",
      isProfileComplete: user.isProfileComplete,
      deliveryAddress: user.deliveryAddress,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Update basic user info
export const updateUserBasicInfo = async (req, res) => {
  try {
    // Assuming userAuthentication middleware sets req.user
    const userId = req.user._id;
    const { username, phone, address } = req.body;

    if (!username && !phone && !address) {
      return res.status(400).json({
        success: false,
        message: "At least one field must be provided to update",
      });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Update fields only if provided
    if (username) user.username = username;
    if (phone) user.phone = phone;

    // Update address partially
    if (address) {
      user.address = {
        street: address.street ?? user.address?.street ?? "",
        city: address.city ?? user.address?.city ?? "",
        state: address.state ?? user.address?.state ?? "",
        postalCode: address.postalCode ?? address.zipCode ?? user.address?.postalCode ?? "",
        country: address.country ?? user.address?.country ?? "Bangladesh",
      };
    }

    await user.save();

    return res.status(200).json({
      success: true,
      message: "User basic info updated successfully",
      data: {
        username: user.username,
        email: user.email,
        phone: user.phone,
        address: user.address,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Get user profile
export const getUserProfile = async (req, res) => {
  try {
    const userId = req.user._id;

    const user = await User.findById(userId).select(
      "-password -otp -otpExpired -token -registrationOtp -registrationOtpExpired -resetPasswordToken -resetPasswordExpires",
    );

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

// Update user profile (username, phone, photoURL, address, deliveryAddress)
export const updateUserProfile = async (req, res) => {
  try {
    const userId = req.user._id;
    const { username, phone, photoURL, address, deliveryAddress } = req.body;
    const file = req.file;

    const user = await User.findById(userId);
    if (!user) {
      cleanupLocalFile(file);
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Update basic info
    if (username) user.username = username;
    if (phone) user.phone = phone;

    // Handle Profile Picture (#22) -> Upload to Cloudinary
    if (file) {
      const previousPhoto = user.photoURL;
      user.photoURL = await uploadFileAndCleanup(file, "medisynthia/profiles");
      await deleteFromCloudinary(previousPhoto);
    } else if (photoURL) {
      const trimmedPhotoURL = String(photoURL).trim();
      if (!/^https?:\/\//i.test(trimmedPhotoURL)) {
        return res.status(400).json({
          success: false,
          message: "Invalid photoURL: must start with http:// or https://",
        });
      }
      user.photoURL = trimmedPhotoURL;
    }

    // Update address if provided
    if (address) {
      const pCode = address.postalCode || address.zipCode || user.address?.postalCode || "";
      user.address = {
        street: address.street || user.address?.street || "",
        city: address.city || user.address?.city || "",
        state: address.state || user.address?.state || "",
        postalCode: pCode,
        zipCode: pCode,
        country: address.country || user.address?.country || "Bangladesh",
      };
    }

    // Update delivery address if provided
    if (deliveryAddress) {
      const dpCode = deliveryAddress.postalCode || deliveryAddress.zipCode || user.deliveryAddress?.postalCode || "";
      user.deliveryAddress = {
        street: deliveryAddress.street || user.deliveryAddress?.street || "",
        city: deliveryAddress.city || user.deliveryAddress?.city || "",
        state: deliveryAddress.state || user.deliveryAddress?.state || "",
        postalCode: dpCode,
        zipCode: dpCode,
        country:
          deliveryAddress.country ||
          user.deliveryAddress?.country ||
          "Bangladesh",
      };
      if (user.deliveryAddress.street && user.deliveryAddress.city && user.deliveryAddress.state) {
        user.isProfileComplete = true;
      }
    }

    await user.save();

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      data: {
        username: user.username,
        email: user.email,
        phone: user.phone,
        photoURL: user.photoURL,
        address: user.address,
        deliveryAddress: user.deliveryAddress,
        isProfileComplete: user.isProfileComplete,
        savedDiscounts: user.savedDiscounts,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Save a promo discount / coupon code to user profile (#21)
export const saveDiscountToProfile = async (req, res) => {
  try {
    const userId = req.user._id;
    const { couponCode, title, discountAmount } = req.body;

    if (!couponCode) {
      return res.status(400).json({
        success: false,
        message: "Coupon code is required",
      });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }

    // Check if already saved
    const exists = user.savedDiscounts.some(
      (d) => d.couponCode.toUpperCase() === couponCode.toUpperCase(),
    );

    if (exists) {
      return res.status(400).json({
        success: false,
        message: "Discount coupon already saved to your profile",
      });
    }

    user.savedDiscounts.push({
      couponCode: couponCode.toUpperCase(),
      title: title || "Special Promo Discount",
      discountAmount: Number(discountAmount) || 0,
      savedAt: new Date(),
    });

    await user.save();

    return res.status(200).json({
      success: true,
      message: "Discount coupon saved to profile successfully",
      savedDiscounts: user.savedDiscounts,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Get saved discounts from user profile (#21)
export const getSavedDiscounts = async (req, res) => {
  try {
    const userId = req.user._id;
    const user = await User.findById(userId).select("savedDiscounts");
    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }

    return res.status(200).json({
      success: true,
      savedDiscounts: user.savedDiscounts || [],
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const refreshUserToken = async (req, res) => {
  try {
    const cookies = parseCookies(req.headers.cookie);
    const refreshToken = req.body?.refreshToken || cookies.userRefreshToken;

    if (!refreshToken) {
      return res.status(400).json({
        success: false,
        message: "Refresh token is required",
      });
    }

    const blacklisted = await isTokenBlacklisted(refreshToken);
    if (blacklisted) {
      return res.status(401).json({
        success: false,
        message: "Refresh token has been revoked. Please login again.",
      });
    }

    try {
      const decoded = jwt.verify(
        refreshToken,
        getRefreshSecret(),
      );
      if (decoded.tokenType && decoded.tokenType !== "refresh") {
        return res.status(401).json({
          success: false,
          message: "Invalid token type",
        });
      }

      const user = await User.findById(decoded.id);

      if (!user) {
        return res.status(401).json({
          success: false,
          message: "User not found",
        });
      }

      if (!user.isVerified) {
        return res.status(403).json({
          success: false,
          message: "User account is not verified",
        });
      }

      if (user.isBlocked) {
        return res.status(403).json({
          success: false,
          message: "Your account is blocked!",
        });
      }

      const activeSession = await Session.findOne({ userId: user._id, refreshToken });
      if (!activeSession) {
        return res.status(401).json({
          success: false,
          message: "Session expired or revoked. Please login again.",
        });
      }

      const newAccessToken = jwt.sign(
        { id: user._id, tokenType: "user" },
        process.env.SECRET_KEY,
        { expiresIn: "10m" },
      );

      setAuthCookies(res, { accessToken: newAccessToken, prefix: "user" });

      return res.status(200).json({
        success: true,
        message: "Token refreshed successfully",
        accessToken: newAccessToken,
      });
    } catch (error) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired refresh token",
      });
    }
  } catch (error) {
    console.error("Token refresh error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

/**
 * Google Authentication Handler (Google OAuth 2.0 — no Firebase)
 * Accepts either:
 *   - `code`    : authorization code from Google Identity Services popup
 *                 (exchanged here with GOOGLE_CLIENT_SECRET), or
 *   - `idToken` : a Google-issued ID token.
 * User info is taken ONLY from the verified Google payload, then the user is
 * created/updated in MongoDB.
 */
export const googleAuth = async (req, res) => {
  try {
    const { code, idToken } = req.body;

    if (!code && !idToken) {
      return res.status(400).json({
        success: false,
        message: "Missing required field: code or idToken",
      });
    }

    if (!process.env.GOOGLE_CLIENT_ID) {
      return res.status(500).json({
        success: false,
        message: "GOOGLE_CLIENT_ID is missing in .env",
      });
    }

    let payload;
    try {
      if (code) {
        if (!process.env.GOOGLE_CLIENT_SECRET) {
          return res.status(500).json({
            success: false,
            message: "GOOGLE_CLIENT_SECRET is missing in .env",
          });
        }
        // "postmessage" is the redirect_uri used by the GIS popup code flow
        const client = new OAuth2Client(
          process.env.GOOGLE_CLIENT_ID,
          process.env.GOOGLE_CLIENT_SECRET,
          "postmessage",
        );
        const { tokens } = await client.getToken(code);
        const ticket = await client.verifyIdToken({
          idToken: tokens.id_token,
          audience: process.env.GOOGLE_CLIENT_ID,
        });
        payload = ticket.getPayload();
      } else {
        const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
        const ticket = await client.verifyIdToken({
          idToken,
          audience: process.env.GOOGLE_CLIENT_ID,
        });
        payload = ticket.getPayload();
      }
    } catch (tokenError) {
      console.warn("Google token verification failed:", tokenError.message);
      return res.status(401).json({
        success: false,
        message: "Invalid or expired Google credentials",
      });
    }

    if (!payload?.email || payload.email_verified === false) {
      return res.status(401).json({
        success: false,
        message: "Google account email is not verified",
      });
    }

    const email = payload.email;
    const name = payload.name || payload.email.split("@")[0];
    const photoURL = payload.picture || null;

    // Verify email format
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({
        success: false,
        message: "Invalid email format",
      });
    }

    const sanitizedEmail = sanitizeEmail(email);
    const sanitizedUsername = sanitizeUsername(name || email.split("@")[0]);

    try {
      // Check if user already exists by email
      let user = await User.findOne({ email: sanitizedEmail });

      if (user) {
        // User exists - update Google auth data
        user.googleId = email; // Update Google ID
        user.authMethod = "google"; // Set auth method

        if (photoURL) {
          user.photoURL = photoURL; // Update profile picture
        }

        if (!user.isVerified) {
          user.isVerified = true; // Google users are verified
        }

        user.isLoggedIn = true;
        await user.save();
      } else {
        // Create new user with Google auth data
        user = await User.create({
          username: sanitizedUsername,
          email: sanitizedEmail,
          password: null, // No password for Google auth
          phone: null, // Optional for Google auth users
          googleId: email, // Store Google ID
          photoURL: photoURL || null, // Store profile picture URL
          authMethod: "google", // Set authentication method
          isVerified: true, // Google users are pre-verified
          isLoggedIn: true,
          isProfileComplete: false, // New user needs onboarding/delivery location setup
          address: {
            street: "",
            city: "",
            state: "",
            postalCode: "",
            country: "Bangladesh",
          },
          deliveryAddress: {
            street: "",
            city: "",
            state: "",
            postalCode: "",
            country: "Bangladesh",
          },
        });
      }

      // Check if user is blocked
      if (user.isBlocked) {
        return res.status(403).json({
          success: false,
          message: "Your account has been blocked. Please contact support.",
        });
      }

      // Create session
      const existingSession = await Session.findOne({ userId: user._id });
      if (existingSession) {
        await Session.deleteOne({ userId: user._id });
      }

      // Generate JWT tokens
      const accessToken = jwt.sign(
        { id: user._id, email: user.email, tokenType: "user" },
        process.env.SECRET_KEY,
        { expiresIn: "10m" },
      );

      const refreshToken = jwt.sign(
        { id: user._id, tokenType: "refresh" },
        getRefreshSecret(),
        { expiresIn: "120d" },
      );

      // Save refresh token to session
      await Session.create({
        userId: user._id,
        refreshToken,
        expiresAt: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000),
      });

      setAuthCookies(res, { accessToken, refreshToken, prefix: "user" });

      return res.status(200).json({
        success: true,
        message: "Google authentication successful",
        accessToken,
        refreshToken,
        user: {
          id: user._id,
          email: user.email,
          username: user.username,
          photoURL: user.photoURL,
          authMethod: user.authMethod,
          isProfileComplete: user.isProfileComplete || false,
          deliveryAddress: user.deliveryAddress,
        },
      });
    } catch (error) {
      console.error("Google auth database error:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to process Google authentication",
        error:
          process.env.NODE_ENV === "development" ? error.message : undefined,
      });
    }
  } catch (error) {
    console.error("Google auth validation error:", error);
    return res.status(500).json({
      success: false,
      message: "Google authentication failed",
    });
  }
};

/**
 * Generate Google OAuth URL for browser login
 */
export const getGoogleAuthUrl = (req, res) => {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    return res.status(500).json({
      success: false,
      message: "GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is missing in .env",
    });
  }

  const redirectUri = `${req.protocol}://${req.get("host")}/user/google/callback`;

  const oauth2Client = new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    redirectUri,
  );

  const scopes = [
    "https://www.googleapis.com/auth/userinfo.profile",
    "https://www.googleapis.com/auth/userinfo.email",
  ];

  const url = oauth2Client.generateAuthUrl({
    access_type: "offline",
    scope: scopes,
    prompt: "consent",
  });

  return res.status(200).json({
    success: true,
    message: "Google authentication URL generated successfully",
    url,
  });
};

/**
 * Handle Google OAuth Callback
 */
export const googleAuthCallback = async (req, res) => {
  const { code } = req.query;

  if (!code) {
    return res.status(400).json({
      success: false,
      message: "Authorization code missing in callback request",
    });
  }

  try {
    const redirectUri = `${req.protocol}://${req.get("host")}/user/google/callback`;
    const oauth2Client = new OAuth2Client(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      redirectUri,
    );

    const { tokens } = await oauth2Client.getToken(code);
    oauth2Client.setCredentials(tokens);

    const ticket = await oauth2Client.verifyIdToken({
      idToken: tokens.id_token,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload();
    if (!payload?.email || payload.email_verified === false) {
      return res.status(403).json({
        success: false,
        message: "Google email is not verified",
      });
    }
    const email = sanitizeEmail(payload.email);
    const name = sanitizeUsername(payload.name || email.split("@")[0]);
    const photoURL = payload.picture || null;

    let user = await User.findOne({ email });

    if (user) {
      if (user.isBlocked) {
        return res.status(403).json({
          success: false,
          message: "Your account is blocked!",
        });
      }
      user.googleId = email;
      user.authMethod = "google";
      if (photoURL) user.photoURL = photoURL;
      if (!user.isVerified) user.isVerified = true;
      user.isLoggedIn = true;
      await user.save();
    } else {
      user = await User.create({
        username: name,
        email,
        password: null,
        phone: null,
        googleId: email,
        photoURL,
        authMethod: "google",
        isVerified: true,
        isLoggedIn: true,
        isProfileComplete: false,
        address: {
          street: "",
          city: "",
          state: "",
          postalCode: "",
          country: "Bangladesh",
        },
        deliveryAddress: {
          street: "",
          city: "",
          state: "",
          postalCode: "",
          country: "Bangladesh",
        },
      });
    }

    const existingSession = await Session.findOne({ userId: user._id });
    if (existingSession) {
      await Session.deleteOne({ userId: user._id });
    }

    const accessToken = jwt.sign(
      { id: user._id, email: user.email, tokenType: "user" },
      process.env.SECRET_KEY,
      { expiresIn: "10m" },
    );

    const refreshToken = jwt.sign(
      { id: user._id, tokenType: "refresh" },
      getRefreshSecret(),
      { expiresIn: "120d" },
    );

    await Session.create({
      userId: user._id,
      refreshToken,
      expiresAt: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000),
    });

    setAuthCookies(res, { accessToken, refreshToken, prefix: "user" });

    return res.status(200).json({
      success: true,
      message: "Google authentication via URL callback successful",
      accessToken,
      refreshToken,
      user: {
        id: user._id,
        email: user.email,
        username: user.username,
        photoURL: user.photoURL,
        authMethod: user.authMethod,
        isProfileComplete: user.isProfileComplete || false,
        deliveryAddress: user.deliveryAddress,
      },
    });
  } catch (error) {
    console.error("Google Callback Error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to complete Google authentication via callback",
      error: error.message,
    });
  }
};
