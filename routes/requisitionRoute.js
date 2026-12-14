import express from 'express';
import {
  createRequisition,
  getOpenRequisitionsFeed,
  getMyRequisitions,
  fulfillRequisition,
  getChallanDetails,
  updateChallanDeliveryStatus,
  getAllRequisitionsAdmin,
  fulfillRequisitionByAdmin,
  updateRequisition,
  deleteRequisition,
  respondToFulfillmentOffer,
} from '../controllers/requisitionController.js';
import { userAuthentication, adminAuthentication, userOrAdminAuthentication, isVerifiedSeller } from '../middleware/isAuthentication.js';

const router = express.Router();

// ================= RETAILER / STORE OWNER REQUISITION ROUTES =================
router.post('/create', userAuthentication, isVerifiedSeller, createRequisition);
router.get('/feed', userAuthentication, getOpenRequisitionsFeed);
router.get('/my-requests', userAuthentication, getMyRequisitions);
router.put('/:id', userOrAdminAuthentication, updateRequisition);
router.delete('/:id', userOrAdminAuthentication, deleteRequisition);
router.post('/fulfill/:id', userAuthentication, isVerifiedSeller, fulfillRequisition);
router.patch('/:requisitionId/fulfillment/:fulfillmentId/respond', userAuthentication, isVerifiedSeller, respondToFulfillmentOffer);
router.get('/challan/:challanNumber', userOrAdminAuthentication, getChallanDetails);
router.patch('/challan/:challanNumber/status', userOrAdminAuthentication, updateChallanDeliveryStatus);

// ================= ADMIN OVERSIGHT & FULFILLMENT ROUTES =================
router.get('/admin/all', adminAuthentication, getAllRequisitionsAdmin);
router.post('/admin/fulfill/:id', adminAuthentication, fulfillRequisitionByAdmin);

export default router;
