import express from 'express';
import {
  getStoreOwnerProducts,
  addStoreOwnerProduct,
  updateStoreOwnerProduct,
  deleteStoreOwnerProduct,
  getStoreOwnerDashboardStats,
} from '../controllers/storeOwnerProductController.js';
import { userAuthentication, isVerifiedSeller } from '../middleware/isAuthentication.js';
import upload from '../middleware/upload.js';

const router = express.Router();

// Apply authentication & verified seller middleware across all store owner product routes
router.use(userAuthentication, isVerifiedSeller);

// ================= STORE OWNER PRODUCT MANAGEMENT ROUTES =================
router.get('/my-products', getStoreOwnerProducts);
router.post('/add', upload.single('productImgUrl'), addStoreOwnerProduct);
router.put('/update/:id', upload.single('productImgUrl'), updateStoreOwnerProduct);
router.delete('/delete/:id', deleteStoreOwnerProduct);
router.get('/stats', getStoreOwnerDashboardStats);

export default router;
