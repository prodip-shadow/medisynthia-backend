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
import { adminAuthentication, userAuthentication, optionalUserAuthentication } from '../middleware/isAuthentication.js';

const router = express.Router();

/* ================= ADMIN ROUTES ================= */
router.post('/admin/create', adminAuthentication, createCoupon);
router.get('/admin/all', adminAuthentication, getAllCoupons);
router.get('/admin/:id', adminAuthentication, getCouponById);
router.put('/admin/:id', adminAuthentication, updateCoupon);
router.delete('/admin/:id', adminAuthentication, deleteCoupon);
router.patch('/admin/:id/status', adminAuthentication, toggleCouponStatus);

/* ================= USER & GUEST ROUTES ================= */
router.post('/validate', optionalUserAuthentication, validateAndApplyCoupon);
router.post('/apply', optionalUserAuthentication, validateAndApplyCoupon);

export default router;
