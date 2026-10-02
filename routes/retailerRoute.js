import express from 'express';
import {
  applyForRetailer,
  getMyRetailerStatus,
  getAllSellersAdmin,
  verifySellerAdmin,
  rejectSellerAdmin,
} from '../controllers/retailerController.js';
import { userAuthentication, adminAuthentication } from '../middleware/isAuthentication.js';

const router = express.Router();

// ================= USER / SELLER ROUTES =================
router.post('/apply', userAuthentication, applyForRetailer);
router.get('/my-status', userAuthentication, getMyRetailerStatus);

// ================= ADMIN VERIFICATION ROUTES =================
router.get('/admin/all', adminAuthentication, getAllSellersAdmin);
router.patch('/admin/verify/:id', adminAuthentication, verifySellerAdmin);
router.patch('/admin/reject/:id', adminAuthentication, rejectSellerAdmin);

export default router;
