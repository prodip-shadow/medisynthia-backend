import express from 'express';
import {
  createCoupon,
  getAllCoupons,
  getCouponById,
  updateCoupon,
  deleteCoupon,
  toggleCouponStatus,
  validateAndApplyCoupon,
} from '../controllers/couponController.js';
import { adminAuthentication, userAuthentication } from '../middleware/isAuthentication.js';

const router = express.Router();

/* ================= ADMIN ROUTES ================= */
router.post('/admin/create', adminAuthentication, createCoupon);
router.get('/admin/all', adminAuthentication, getAllCoupons);
router.get('/admin/:id', adminAuthentication, getCouponById);
router.put('/admin/:id', adminAuthentication, updateCoupon);
router.delete('/admin/:id', adminAuthentication, deleteCoupon);
router.patch('/admin/:id/status', adminAuthentication, toggleCouponStatus);

/* ================= USER ROUTES ================= */
router.post('/validate', userAuthentication, validateAndApplyCoupon);
router.post('/apply', userAuthentication, validateAndApplyCoupon);

export default router;
