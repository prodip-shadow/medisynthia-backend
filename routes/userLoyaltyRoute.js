import express from 'express';
import { getUserLoyaltyStatus } from '../controllers/userLoyaltyController.js';
import { userAuthentication } from '../middleware/isAuthentication.js';

const router = express.Router();

// ================= USER LOYALTY & BUYING HISTORY DISCOUNT ROUTES =================
router.get('/my-status', userAuthentication, getUserLoyaltyStatus);

export default router;
