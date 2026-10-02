import express from 'express';
import {
  getRecommendedProducts,
  trackInterestCookie,
} from '../controllers/recommendationController.js';

const router = express.Router();

// ================= PRODUCT RECOMMENDATION ROUTES =================
router.get('/products', getRecommendedProducts);
router.post('/track-interest', trackInterestCookie);

export default router;
