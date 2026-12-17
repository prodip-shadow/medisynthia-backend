import express from 'express';
import { userAuthentication } from '../middleware/isAuthentication.js';
import { createRateLimiter, createEmailRateLimiter } from '../middleware/rateLimiter.js';
import { uploadProfileImage } from '../config/multerConfig.js';
import {
  changePassword,
  forgetPassword,
  loginUser,
  logoutUser,
  registerUser,
  verifyRegistrationOtp,
  resendRegistrationOtp,
  updateDeliveryAddress,
  updateUserBasicInfo,
  verification,
  verifyOtp,
  resendVerification,
  getUserProfile,
  refreshUserToken,
  googleAuth,
  getGoogleAuthUrl,
  googleAuthCallback,
  updateUserProfile,
  saveDiscountToProfile,
  getSavedDiscounts,
} from '../controllers/userController.js';
import {
  createComment,
  getCommentsByProduct,
  updateComment,
  deleteComment,
} from '../controllers/commentComtroller.js';
const router = express.Router();

// Rate limiters
const registerLimiter = createRateLimiter(5, 15 * 60 * 1000);
const loginLimiter = createRateLimiter(10, 15 * 60 * 1000);
const googleAuthLimiter = createRateLimiter(15, 15 * 60 * 1000);
const refreshLimiter = createRateLimiter(30, 15 * 60 * 1000);
const verifyTokenLimiter = createRateLimiter(10, 15 * 60 * 1000);
const resendVerifyLimiter = createRateLimiter(5, 15 * 60 * 1000);
const otpVerifyLimiter = createEmailRateLimiter(5, 15 * 60 * 1000);
const otpResendLimiter = createEmailRateLimiter(5, 10 * 60 * 1000);
const forgetLimiter = createEmailRateLimiter(5, 15 * 60 * 1000);
const resetOtpVerifyLimiter = createEmailRateLimiter(5, 15 * 60 * 1000);
const changePassLimiter = createEmailRateLimiter(5, 15 * 60 * 1000);

router.post('/register', registerLimiter, registerUser);
router.post('/verify-registration-otp', otpVerifyLimiter, verifyRegistrationOtp);
router.post('/resend-registration-otp', otpResendLimiter, resendRegistrationOtp);
router.post('/verify', verifyTokenLimiter, verification);
router.post('/resendverify', resendVerifyLimiter, resendVerification);

router.post('/login', loginLimiter, loginUser);
router.post('/google-auth', googleAuthLimiter, googleAuth);
router.get('/google/url', getGoogleAuthUrl);
router.get('/google/callback', googleAuthCallback);
router.post('/refresh-token', refreshLimiter, refreshUserToken);
router.post('/logout', userAuthentication, logoutUser);
router.post('/forget', forgetLimiter, forgetPassword);
router.post('/verifyotp/:email', resetOtpVerifyLimiter, verifyOtp);
router.post('/changepass/:email', changePassLimiter, changePassword);
router.put('/deleveryaddress', userAuthentication, updateDeliveryAddress);
router.put('/deliveryaddress', userAuthentication, updateDeliveryAddress);
router.put('/updatebasicaddress', userAuthentication, updateUserBasicInfo);
router.put('/profile', userAuthentication, uploadProfileImage.single('file'), updateUserProfile);
router.get('/profile', userAuthentication, getUserProfile);

// Saved promo discounts (#21)
router.post('/saved-discounts', userAuthentication, saveDiscountToProfile);
router.get('/saved-discounts', userAuthentication, getSavedDiscounts);

router.post('/comment', userAuthentication, createComment);
router.get('/comment/:productId', getCommentsByProduct);
router.put('/comment/:id', userAuthentication, updateComment);
router.delete('/comment/:id', userAuthentication, deleteComment);

export default router;
