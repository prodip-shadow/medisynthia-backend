import express from 'express';
import {
  getRecommendedProducts,
  trackInterestCookie,
  syncUserInterests,
} from '../controllers/recommendationController.js';
import { optionalUserAuthentication } from '../middleware/isAuthentication.js';

const router = express.Router();

// ================= PRODUCT RECOMMENDATION ROUTES =================
router.get('/products', optionalUserAuthentication, getRecommendedProducts);
router.post('/track-interest', optionalUserAuthentication, trackInterestCookie);
router.post('/sync', optionalUserAuthentication, syncUserInterests);

export default router;
