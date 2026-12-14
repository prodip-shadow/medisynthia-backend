import express from 'express';
import {
  applyForRetailer,
  getMyRetailerStatus,
  getApprovedRetailersList,
  getAllSellersAdmin,
  verifySellerAdmin,
  rejectSellerAdmin,
  getRetailerHistoryAdmin,
} from '../controllers/retailerController.js';
import { userAuthentication, adminAuthentication } from '../middleware/isAuthentication.js';

const router = express.Router();

// ================= USER / SELLER ROUTES =================
router.post('/apply', userAuthentication, applyForRetailer);
router.get('/my-status', userAuthentication, getMyRetailerStatus);
router.get('/approved-stores', userAuthentication, getApprovedRetailersList);

// ================= ADMIN VERIFICATION & HISTORY ROUTES =================
router.get('/admin/all', adminAuthentication, getAllSellersAdmin);
router.get('/admin/history/:id', adminAuthentication, getRetailerHistoryAdmin);
router.patch('/admin/verify/:id', adminAuthentication, verifySellerAdmin);
router.patch('/admin/reject/:id', adminAuthentication, rejectSellerAdmin);

export default router;
