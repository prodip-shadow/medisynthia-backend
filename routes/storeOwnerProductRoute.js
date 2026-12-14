import express from 'express';
import {
  getStoreOwnerProducts,
  addStoreOwnerProduct,
  updateStoreOwnerProduct,
  deleteStoreOwnerProduct,
  getStoreOwnerDashboardStats,
  getStoreProductsAdmin,
  approveStoreProductsAdmin,
  rejectStoreProductAdmin,
} from '../controllers/storeOwnerProductController.js';
import { userAuthentication, isVerifiedSeller, adminAuthentication } from '../middleware/isAuthentication.js';
import { uploadProductImage } from '../config/multerConfig.js';

const router = express.Router();

// ================= ADMIN APPROVAL ROUTES =================
router.get('/admin/all', adminAuthentication, getStoreProductsAdmin);
router.patch('/admin/approve', adminAuthentication, approveStoreProductsAdmin);
router.patch('/admin/reject/:id', adminAuthentication, rejectStoreProductAdmin);

// Apply authentication & verified seller middleware across store owner product routes
router.use(userAuthentication, isVerifiedSeller);

// ================= STORE OWNER PRODUCT MANAGEMENT ROUTES =================
router.get('/my-products', getStoreOwnerProducts);
router.post('/add', uploadProductImage.single('productImgUrl'), addStoreOwnerProduct);
router.put('/update/:id', uploadProductImage.single('productImgUrl'), updateStoreOwnerProduct);
router.delete('/delete/:id', deleteStoreOwnerProduct);
router.get('/stats', getStoreOwnerDashboardStats);

export default router;
