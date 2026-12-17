import { adminLoggedIn, adminOTPVerify, blockUser, blockAdmin, changePassword, forgetPassword, getAllAdmins, getAdminById, getAdminStats, getAllUser, getUserById, logoutAdmin, registerAdmin, resendOtp, searchAdmin, searchUser, unblockUser, unblockAdmin, verification, verifyOtp, resendMailForVerification, refreshAdminToken, requestDeleteAdminOtp, deleteAdminWith2FA } from '../controllers/adminController.js';
import { toggleApproveComment,updateComment,deleteComment ,replyToComment, getCommentsByProductAdmin } from '../controllers/commentComtroller.js';
import express from 'express'
import { adminAuthentication } from '../middleware/isAuthentication.js';
import { createRateLimiter, createEmailRateLimiter } from '../middleware/rateLimiter.js';
import {deletePrescriptionsBeforeDate, getPrescriptionById, updatePrescriptionStatus} from '../controllers/prescriptionController.js'
import { getAllPrescriptions, deletePrescription } from '../controllers/prescriptionController.js';
import {
  createCoupon,
  getAllCoupons,
  getCouponById,
  updateCoupon,
  deleteCoupon,
  toggleCouponStatus,
} from '../controllers/couponController.js';
const router = express.Router()

// Rate limiters
const registerLimiter = createRateLimiter(5, 10 * 60 * 1000); // 5 attempts per 10 minutes
const loginLimiter = createRateLimiter(5, 60 * 1000); // 5 attempts per 60 seconds (lockout duration: 60 seconds)
const emailLimiter = createEmailRateLimiter(25, 60 * 60 * 1000); // 3 attempts per hour
const otpVerifyLimiter = createEmailRateLimiter(10, 10 * 60 * 1000); // 10 attempts per 10 minutes for OTP verification
const otpResendLimiter = createEmailRateLimiter(5, 5 * 60 * 1000); // 5 attempts per 5 minutes for OTP resend
const forgetPasswordLimiter = createEmailRateLimiter(5, 15 * 60 * 1000); // 5 attempts per 15 minutes
const passwordResetOtpLimiter = createEmailRateLimiter(5, 15 * 60 * 1000); // 5 attempts per 15 minutes
const changePassLimiter = createEmailRateLimiter(5, 15 * 60 * 1000); // 5 attempts per 15 minutes

router.post('/register', registerLimiter, registerAdmin);
router.post('/verify', verification);
router.post('/resend-email/:email', emailLimiter, resendMailForVerification)
router.post('/login', loginLimiter, adminLoggedIn);
router.post('/refresh-token', refreshAdminToken);
router.post('/verify/:email', otpVerifyLimiter, adminOTPVerify);
router.post('/resend-otp/:email', otpResendLimiter, resendOtp);
router.get('/alluser', adminAuthentication, getAllUser);
router.get('/user/:userId', adminAuthentication, getUserById);
router.get('/search-user', adminAuthentication, searchUser);
router.patch('/block-user/:userId', adminAuthentication, blockUser);
router.patch('/unblock-user/:userId', adminAuthentication, unblockUser);
router.post('/logout', adminAuthentication, logoutAdmin);
router.post('/forget', forgetPasswordLimiter, forgetPassword);
router.post('/verifyotp/:email', passwordResetOtpLimiter, verifyOtp);
router.post('/changepass/:email', changePassLimiter, changePassword);


router.get('/getuser',adminAuthentication,getAllUser);
// router.get('/get-prescription',adminAuthentication,getUserPrescriptions);
router.get('/get-all-prescription',adminAuthentication,getAllPrescriptions);
router.get('/prescription/:id', adminAuthentication, getPrescriptionById);
router.put('/prescription/:id/status', adminAuthentication, updatePrescriptionStatus);
router.delete('/delete-prescription', adminAuthentication, deletePrescription);
router.delete("/delete-prescriptions-before-date", adminAuthentication, deletePrescriptionsBeforeDate);

// ================= ADMIN MANAGEMENT ROUTES =================
router.get('/all-admin', adminAuthentication, getAllAdmins);
router.get('/search-admin', adminAuthentication, searchAdmin);
router.get('/admin/:id', adminAuthentication, getAdminById);
router.patch('/block-admin/:adminId', adminAuthentication, blockAdmin);
router.patch('/unblock-admin/:adminId', adminAuthentication, unblockAdmin);
router.get('/admin-stats', adminAuthentication, getAdminStats);
router.post('/delete-request-otp', adminAuthentication, requestDeleteAdminOtp);
router.post('/delete-confirm-2fa', adminAuthentication, deleteAdminWith2FA);

// ================= COMMENT MANAGEMENT ROUTES =================
router.post("/comment/reply/:commentId", adminAuthentication, replyToComment);
router.get("/comment/:productId", adminAuthentication, getCommentsByProductAdmin);
router.patch("/comment/approve/:commentId", adminAuthentication, toggleApproveComment);
router.put("/comment/:id", adminAuthentication, updateComment);
router.delete("/comment/:id", adminAuthentication, deleteComment);

// ================= COUPON MANAGEMENT ROUTES =================
router.post('/coupon/create', adminAuthentication, createCoupon);
router.get('/coupon/all', adminAuthentication, getAllCoupons);
router.get('/coupon/:id', adminAuthentication, getCouponById);
router.put('/coupon/:id', adminAuthentication, updateCoupon);
router.delete('/coupon/:id', adminAuthentication, deleteCoupon);
router.patch('/coupon/:id/status', adminAuthentication, toggleCouponStatus);

export default router;

