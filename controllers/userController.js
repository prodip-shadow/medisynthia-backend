import mailVerification from '../email/mailVerification.js';
import { User } from '../models/userModel.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { Session } from '../models/sessionModel.js';
import { sendOtpMail } from '../email/sendOtpMail.js';
import { validatePasswordStrength } from '../utils/passwordUtils.js';
import {
  sanitizeEmail,
  sanitizeUsername,
  sanitizePhone,
  isValidEmail,
  isValidUsername,
  isValidPhone,
} from '../utils/inputSanitization.js';
import { blacklistToken } from '../utils/tokenBlacklist.js';

export const registerUser = async (req, res) => {
  try {
    const { username, email, password, phone, address, deliveryAddress } =
      req.body;

    if (!username || !email || !password || !phone) {
      return res.status(400).json({
        success: false,
        message: 'All fields are required!',
      });
    }

    // Sanitize and validate inputs
    if (!isValidEmail(email)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid email format',
      });
    }

    if (!isValidPhone(phone)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid phone number format',
      });
    }

    // Validate password strength
    const passwordValidation = validatePasswordStrength(password);
    if (!passwordValidation.isValid) {
      return res.status(400).json({
        success: false,
        message: 'Password does not meet security requirements',
        errors: passwordValidation.errors,
      });
    }

    const sanitizedEmail = sanitizeEmail(email);
    const sanitizedUsername = sanitizeUsername(username);
    const sanitizedPhone = sanitizePhone(phone);

    const existingUser = await User.findOne({ email: sanitizedEmail });

    if (existingUser && existingUser.isVerified) {
      return res.status(400).json({
        success: false,
        message: 'User already exists',
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const registrationOtp = Math.floor(
      100000 + Math.random() * 900000,
    ).toString();
    const registrationOtpExpired = new Date(Date.now() + 5 * 60 * 1000);

    let user = existingUser;

    if (user && !user.isVerified) {
      const isProfileComplete = Boolean(
        deliveryAddress?.street &&
          deliveryAddress?.city &&
          deliveryAddress?.state &&
          deliveryAddress?.postalCode &&
          deliveryAddress?.country,
      );

      user.username = sanitizedUsername;
      user.password = hashedPassword;
      user.phone = sanitizedPhone;
      user.isProfileComplete = isProfileComplete;
      user.address = {
        street: address?.street || '',
        city: address?.city || '',
        state: address?.state || '',
        postalCode: address?.postalCode || '',
        country: address?.country || 'Bangladesh',
      };
      user.deliveryAddress = {
        street: deliveryAddress?.street || '',
        city: deliveryAddress?.city || '',
        state: deliveryAddress?.state || '',
        postalCode: deliveryAddress?.postalCode || '',
        country: deliveryAddress?.country || 'Bangladesh',
      };
      user.registrationOtp = registrationOtp;
      user.registrationOtpExpired = registrationOtpExpired;
      user.token = null;
      await user.save();
    } else {
      const isProfileComplete = Boolean(
        deliveryAddress?.street &&
          deliveryAddress?.city &&
          deliveryAddress?.state &&
          deliveryAddress?.postalCode &&
          deliveryAddress?.country,
      );

      user = await User.create({
        username: sanitizedUsername,
        email: sanitizedEmail,
        password: hashedPassword,
        phone: sanitizedPhone,
        registrationOtp,
        registrationOtpExpired,
        isProfileComplete,
        address: {
          street: address?.street || '',
          city: address?.city || '',
          state: address?.state || '',
          postalCode: address?.postalCode || '',
          country: address?.country || 'Bangladesh',
        },
        deliveryAddress: {
          street: deliveryAddress?.street || '',
          city: deliveryAddress?.city || '',
          state: deliveryAddress?.state || '',
          postalCode: deliveryAddress?.postalCode || '',
          country: deliveryAddress?.country || 'Bangladesh',
        },
      });
    }

    await sendOtpMail(sanitizedEmail, registrationOtp, sanitizedUsername, {
      subject: 'OTP for Email Verification',
      title: 'Verify Your Email',
      message:
        'Use the one-time passcode (OTP) below to complete your registration.',
      expiryMinutes: 5,
    });

    return res.status(201).json({
      success: true,
      message: 'Registration successful. OTP has been sent to your email',
      data: {
        email: user.email,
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
        message: 'Email and OTP are required',
      });
    }

    const sanitizedEmail = sanitizeEmail(email);
    const user = await User.findOne({ email: sanitizedEmail });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    if (user.isVerified) {
      return res.status(400).json({
        success: false,
        message: 'User already verified',
      });
    }

    if (!user.registrationOtp || !user.registrationOtpExpired) {
      return res.status(400).json({
        success: false,
        message: 'OTP not generated. Please register again',
      });
    }

    if (user.registrationOtpExpired < new Date()) {
      return res.status(400).json({
        success: false,
        message: 'OTP has expired. Please request a new OTP',
      });
    }

    if (user.registrationOtp !== otp) {
      return res.status(400).json({
        success: false,
        message: 'Invalid OTP',
      });
    }

    user.isVerified = true;
    user.registrationOtp = null;
    user.registrationOtpExpired = null;
    user.token = null;
    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Email verified successfully',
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
        message: 'Email is required',
      });
    }

    const sanitizedEmail = sanitizeEmail(email);
    const user = await User.findOne({ email: sanitizedEmail });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    if (user.isVerified) {
      return res.status(400).json({
        success: false,
        message: 'User already verified',
      });
    }

    const registrationOtp = Math.floor(
      100000 + Math.random() * 900000,
    ).toString();
    user.registrationOtp = registrationOtp;
    user.registrationOtpExpired = new Date(Date.now() + 5 * 60 * 1000);
    await user.save();

    await sendOtpMail(user.email, registrationOtp, user.username, {
      subject: 'OTP for Email Verification',
      title: 'Verify Your Email',
      message:
        'Use the one-time passcode (OTP) below to complete your registration.',
      expiryMinutes: 5,
    });

    return res.status(200).json({
      success: true,
      message: 'OTP resent successfully',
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
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Authorization token is missing or invalid',
      });
    }

    const token = authHeader.split(' ')[1];

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.SECRET_KEY);
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        return res.status(400).json({
          success: false,
          message: 'The registration token has expired',
        });
      }
      return res.status(400).json({
        success: false,
        message: 'Token verification failed',
      });
    }
    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }
    if (user.isVerified) {
      return res.status(400).json({
        success: false,
        message: 'User already verified',
      });
    }

    user.token = null;
    user.isVerified = true;
    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Email verified successfully',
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
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Authorization token is missing',
      });
    }

    const token = authHeader.split(' ')[1];

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.SECRET_KEY);
    } catch (err) {
      return res.status(400).json({
        success: false,
        message: 'Token verification failed',
      });
    }
    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }
    if (user.isVerified === true) {
      return res.status(400).json({
        success: false,
        message: 'User already verified',
      });
    }

    const newToken = jwt.sign({ id: user._id }, process.env.SECRET_KEY, {
      expiresIn: '10m',
    });

    user.token = newToken;
    await user.save();

    const URL = process.env.FRONT_URL;

    // Resend verification email
    await mailVerification(newToken, user.email, user.username, URL);

    return res.status(200).json({
      success: true,
      message: 'Verification email resent successfully',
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
        message: 'All fields are required!',
      });
    }

    const user = await User.findOne({ email });
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User not found , Please create an account!',
      });
    }

    if (user.isVerified !== true) {
      return res.status(403).json({
        success: false,
        message: 'Verify your account first',
      });
    }

    if (user.isBlocked) {
      await logoutUser(req, res);
      return res.status(403).json({
        success: false,
        message: 'Your account is blocked!',
      });
    }

    const passwordCheck = await bcrypt.compare(password, user.password);
    if (!passwordCheck) {
      return res.status(401).json({
        success: false,
        message: 'Incorrect password',
      });
    }

    // check for session and delete it
    const existingSession = await Session.findOne({ userId: user._id });
    if (existingSession) {
      await Session.deleteOne({ userId: user._id });
    }

    // create a new session
    await Session.create({ userId: user._id });

    // generate access & refresh tokens
    const accessToken = jwt.sign({ id: user._id }, process.env.SECRET_KEY, {
      expiresIn: '10m',
    });
    const refreshToken = jwt.sign(
      { id: user._id },
      process.env.REFRESH_SECRET_KEY || process.env.SECRET_KEY,
      { expiresIn: '120d' },
    );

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
        authMethod: user.authMethod,
        isProfileComplete: user.isProfileComplete,
        deliveryAddress: user.deliveryAddress,
      },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({
      success: false,
      message: 'Internal Server Error',
    });
  }
};

export const logoutUser = async (req, res) => {
  try {
    const userId = req.user._id;
    const token = req.headers.authorization?.split(' ')[1];

    // Blacklist the access token
    if (token) {
      await blacklistToken(token, 'access', userId);
    }

    await Session.deleteMany({ userId });
    await User.findByIdAndUpdate(userId, { isLoggedIn: false });
    res.status(200).json({
      success: true,
      message: 'Logged out successfully',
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
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: 'Email is required',
      });
    }

    const user = await User.findOne({ email });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();

    const otpExpired = new Date(Date.now() + 10 * 60 * 1000);

    user.otp = otp;
    user.otpExpired = otpExpired;

    await user.save();
    await sendOtpMail(email, otp, user.username);

    // send response
    return res.status(200).json({
      success: true,
      message: 'OTP sent successful, please check your email',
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
  const email = req.params.email;
  if (!otp) {
    return res.status(400).json({
      success: false,
      message: 'OTP is required',
    });
  }

  try {
    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }
    if (!user.otp || !user.otpExpired) {
      return res.status(400).json({
        success: false,
        message: 'OTP not generated or already verified',
      });
    }
    if (user.otpExpired < new Date()) {
      return res.status(400).json({
        success: false,
        message: 'OTP has expired. Please request to resend OTP',
      });
    }

    if (otp !== user.otp) {
      return res.status(400).json({
        success: false,
        message: 'Invalid OTP',
      });
    }

    user.otp = null;
    user.otpExpired = null;
    await user.save();

    return res.status(200).json({
      success: true,
      message: 'OTP verified successfully ',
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
  if (!emailParam || emailParam.trim() === '') {
    return res.status(400).json({
      success: false,
      message: 'Email is required',
    });
  }

  // Validate email format
  if (!isValidEmail(emailParam)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid email format',
    });
  }

  // Sanitize email input
  const email = sanitizeEmail(emailParam);

  // Validate password fields
  const { password, confirmPassword } = req.body;
  if (!password || !confirmPassword) {
    return res.status(400).json({
      success: false,
      message: 'All fields required',
    });
  }

  if (password !== confirmPassword) {
    return res.status(400).json({
      success: false,
      message: 'Password does not match',
    });
  }

  // Validate password strength
  const passwordValidation = validatePasswordStrength(password);
  if (!passwordValidation.isValid) {
    return res.status(400).json({
      success: false,
      message: 'Password does not meet security requirements',
      errors: passwordValidation.errors,
    });
  }

  try {
    const user = await User.findOne({ email });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }
    const hashPass = await bcrypt.hash(password, 10);
    user.password = hashPass;
    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Password changed successfully',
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
    const { street, city, state, postalCode, country } = req.body;

    if (!street || !city || !state || !postalCode || !country) {
      return res.status(400).json({
        success: false,
        message: 'All fields are required',
      });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    // Update only the fields provided
    user.deliveryAddress = {
      street: street ?? user.deliveryAddress.street,
      city: city ?? user.deliveryAddress.city,
      state: state ?? user.deliveryAddress.state,
      postalCode: postalCode ?? user.deliveryAddress.postalCode,
      country: country ?? user.deliveryAddress.country,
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
      message: 'Delivery address updated successfully',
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
        message: 'At least one field must be provided to update',
      });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    // Update fields only if provided
    if (username) user.username = username;
    if (phone) user.phone = phone;

    // Update address partially
    if (address) {
      user.address = {
        street: address.street ?? user.address.street,
        city: address.city ?? user.address.city,
        state: address.state ?? user.address.state,
        postalCode: address.postalCode ?? user.address.postalCode,
        country: address.country ?? user.address.country,
      };
    }

    await user.save();

    return res.status(200).json({
      success: true,
      message: 'User basic info updated successfully',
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
      '-password -otp -otpExpired -token',
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found',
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
      return res.status(404).json({
        success: false,
        message: 'User not found',
      });
    }

    // Update basic info
    if (username) user.username = username;
    if (phone) user.phone = phone;

    // Handle Profile Picture (#22)
    if (file) {
      user.photoURL = `/uploads/profiles/${file.filename}`;
    } else if (photoURL) {
      user.photoURL = photoURL;
    }

    // Update address if provided
    if (address) {
      user.address = {
        street: address.street || user.address?.street || '',
        city: address.city || user.address?.city || '',
        state: address.state || user.address?.state || '',
        zipCode:
          address.zipCode ||
          address.postalCode ||
          user.address?.zipCode ||
          user.address?.postalCode ||
          '',
        country: address.country || user.address?.country || 'Bangladesh',
      };
    }

    // Update delivery address if provided
    if (deliveryAddress) {
      user.deliveryAddress = {
        street: deliveryAddress.street || user.deliveryAddress?.street || '',
        city: deliveryAddress.city || user.deliveryAddress?.city || '',
        state: deliveryAddress.state || user.deliveryAddress?.state || '',
        zipCode:
          deliveryAddress.zipCode ||
          deliveryAddress.postalCode ||
          user.deliveryAddress?.zipCode ||
          user.deliveryAddress?.postalCode ||
          '',
        country:
          deliveryAddress.country ||
          user.deliveryAddress?.country ||
          'Bangladesh',
      };
    }

    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      data: {
        username: user.username,
        email: user.email,
        phone: user.phone,
        photoURL: user.photoURL,
        address: user.address,
        deliveryAddress: user.deliveryAddress,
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
        message: 'Coupon code is required',
      });
    }

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // Check if already saved
    const exists = user.savedDiscounts.some(
      (d) => d.couponCode.toUpperCase() === couponCode.toUpperCase(),
    );

    if (exists) {
      return res.status(400).json({
        success: false,
        message: 'Discount coupon already saved to your profile',
      });
    }

    user.savedDiscounts.push({
      couponCode: couponCode.toUpperCase(),
      title: title || 'Special Promo Discount',
      discountAmount: Number(discountAmount) || 0,
      savedAt: new Date(),
    });

    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Discount coupon saved to profile successfully',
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
    const user = await User.findById(userId).select('savedDiscounts');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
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
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({
        success: false,
        message: 'Refresh token is required',
      });
    }

    try {
      const decoded = jwt.verify(
        refreshToken,
        process.env.REFRESH_SECRET_KEY || process.env.SECRET_KEY,
      );
      const user = await User.findById(decoded.id);

      if (!user) {
        return res.status(401).json({
          success: false,
          message: 'User not found',
        });
      }

      const newAccessToken = jwt.sign(
        { id: user._id },
        process.env.SECRET_KEY,
        { expiresIn: '10m' },
      );

      return res.status(200).json({
        success: true,
        message: 'Token refreshed successfully',
        accessToken: newAccessToken,
      });
    } catch (error) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired refresh token',
      });
    }
  } catch (error) {
    console.error('Token refresh error:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
};

/**
 * Google Authentication Handler
 * Verifies Google ID token and creates/updates user in MongoDB
 */
export const googleAuth = async (req, res) => {
  try {
    let { idToken, name, email, photoURL } = req.body;

    // Validate required fields
    if (!idToken && (!email || !name)) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields: idToken or email/name',
      });
    }

    // Verify token with Google OAuth Client if GOOGLE_CLIENT_ID is set
    if (process.env.GOOGLE_CLIENT_ID && idToken) {
      try {
        const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
        const ticket = await client.verifyIdToken({
          idToken,
          audience: process.env.GOOGLE_CLIENT_ID,
        });
        const payload = ticket.getPayload();
        if (payload) {
          email = payload.email || email;
          name = payload.name || name;
          photoURL = payload.picture || photoURL;
        }
      } catch (tokenError) {
        console.warn('Google ID token verification notice:', tokenError.message);
      }
    }

    // Verify email format
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid email format',
      });
    }

    const sanitizedEmail = sanitizeEmail(email);
    const sanitizedUsername = sanitizeUsername(name || email.split('@')[0]);

    try {
      // Check if user already exists by email
      let user = await User.findOne({ email: sanitizedEmail });

      if (user) {
        // User exists - update Google auth data
        user.googleId = email; // Update Google ID
        user.authMethod = 'google'; // Set auth method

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
          authMethod: 'google', // Set authentication method
          isVerified: true, // Google users are pre-verified
          isLoggedIn: true,
          isProfileComplete: false, // New user needs onboarding/delivery location setup
          address: {
            street: '',
            city: '',
            state: '',
            postalCode: '',
            country: 'Bangladesh',
          },
          deliveryAddress: {
            street: '',
            city: '',
            state: '',
            postalCode: '',
            country: 'Bangladesh',
          },
        });
      }

      // Check if user is blocked
      if (user.isBlocked) {
        return res.status(403).json({
          success: false,
          message: 'Your account has been blocked. Please contact support.',
        });
      }

      // Create session
      const existingSession = await Session.findOne({ userId: user._id });
      if (existingSession) {
        await Session.deleteOne({ userId: user._id });
      }

      // Generate JWT tokens
      const accessToken = jwt.sign(
        { id: user._id, email: user.email },
        process.env.SECRET_KEY,
        { expiresIn: '10m' },
      );

      const refreshToken = jwt.sign(
        { id: user._id },
        process.env.REFRESH_SECRET_KEY || process.env.SECRET_KEY,
        { expiresIn: '120d' },
      );

      // Save refresh token to session
      await Session.create({
        userId: user._id,
        refreshToken,
        expiresAt: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000),
      });

      return res.status(200).json({
        success: true,
        message: 'Google authentication successful',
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
      console.error('Google auth database error:', error);
      return res.status(500).json({
        success: false,
        message: 'Failed to process Google authentication',
        error:
          process.env.NODE_ENV === 'development' ? error.message : undefined,
      });
    }
  } catch (error) {
    console.error('Google auth validation error:', error);
    return res.status(500).json({
      success: false,
      message: 'Google authentication failed',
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
      message: 'GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is missing in .env',
    });
  }

  const redirectUri = `${req.protocol}://${req.get('host')}/api/user/google/callback`;

  const oauth2Client = new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    redirectUri,
  );

  const scopes = [
    'https://www.googleapis.com/auth/userinfo.profile',
    'https://www.googleapis.com/auth/userinfo.email',
  ];

  const url = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: scopes,
    prompt: 'consent',
  });

  return res.status(200).json({
    success: true,
    message: 'Google authentication URL generated successfully',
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
      message: 'Authorization code missing in callback request',
    });
  }

  try {
    const redirectUri = `${req.protocol}://${req.get('host')}/api/user/google/callback`;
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
    const email = sanitizeEmail(payload.email);
    const name = sanitizeUsername(payload.name || email.split('@')[0]);
    const photoURL = payload.picture || null;

    let user = await User.findOne({ email });

    if (user) {
      user.googleId = email;
      user.authMethod = 'google';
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
        authMethod: 'google',
        isVerified: true,
        isLoggedIn: true,
        isProfileComplete: false,
        address: { street: '', city: '', state: '', postalCode: '', country: 'Bangladesh' },
        deliveryAddress: { street: '', city: '', state: '', postalCode: '', country: 'Bangladesh' },
      });
    }

    const existingSession = await Session.findOne({ userId: user._id });
    if (existingSession) {
      await Session.deleteOne({ userId: user._id });
    }

    const accessToken = jwt.sign(
      { id: user._id, email: user.email },
      process.env.SECRET_KEY,
      { expiresIn: '10m' },
    );

    const refreshToken = jwt.sign(
      { id: user._id },
      process.env.REFRESH_SECRET_KEY || process.env.SECRET_KEY,
      { expiresIn: '120d' },
    );

    await Session.create({
      userId: user._id,
      refreshToken,
      expiresAt: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000),
    });

    return res.status(200).json({
      success: true,
      message: 'Google authentication via URL callback successful',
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
    console.error('Google Callback Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to complete Google authentication via callback',
      error: error.message,
    });
  }
};

