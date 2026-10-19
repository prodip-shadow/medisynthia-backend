import express from 'express';
import { userAuthentication } from '../middleware/isAuthentication.js';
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

router.post('/register', registerUser);
router.post('/verify-registration-otp', verifyRegistrationOtp);
router.post('/resend-registration-otp', resendRegistrationOtp);
router.post('/verify', verification);
router.post('/resendverify', resendVerification);

router.post('/login', loginUser);
router.post('/google-auth', googleAuth);
router.get('/google/url', getGoogleAuthUrl);
router.get('/google/callback', googleAuthCallback);
router.post('/refresh-token', refreshUserToken);
router.post('/logout', userAuthentication, logoutUser);
router.post('/forget', forgetPassword);
router.post('/verifyotp/:email', verifyOtp);
router.post('/changepass/:email', changePassword);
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
