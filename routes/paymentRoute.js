import express from 'express';
import {
  initOrderPayment,
  sslPaymentSuccess,
  sslPaymentFail,
  sslPaymentCancel,
  sslPaymentIPN
} from '../controllers/paymentController.js';
import { optionalUserAuthentication } from '../middleware/isAuthentication.js';

const router = express.Router();

// Initialize SSLCommerz session for an existing order
router.post('/sslcommerz/init/:orderId', optionalUserAuthentication, initOrderPayment);

// SSLCommerz payment gateway callbacks (SSLCommerz uses HTTP POST)
router.post('/sslcommerz/success/:orderId', sslPaymentSuccess);
router.post('/sslcommerz/fail/:orderId', sslPaymentFail);
router.post('/sslcommerz/cancel/:orderId', sslPaymentCancel);
router.post('/sslcommerz/ipn', sslPaymentIPN);

// Also accept GET for callbacks in case of direct browser navigation or testing
router.get('/sslcommerz/success/:orderId', sslPaymentSuccess);
router.get('/sslcommerz/fail/:orderId', sslPaymentFail);
router.get('/sslcommerz/cancel/:orderId', sslPaymentCancel);

export default router;

