import express from 'express';
import {
  createRequisition,
  getOpenRequisitionsFeed,
  getMyRequisitions,
  fulfillRequisition,
  getChallanDetails,
  updateChallanDeliveryStatus,
  getAllRequisitionsAdmin,
} from '../controllers/requisitionController.js';
import { userAuthentication, adminAuthentication, userOrAdminAuthentication, isVerifiedSeller } from '../middleware/isAuthentication.js';

const router = express.Router();

// ================= RETAILER / STORE OWNER REQUISITION ROUTES =================
router.post('/create', userAuthentication, isVerifiedSeller, createRequisition);
router.get('/feed', userAuthentication, getOpenRequisitionsFeed);
router.get('/my-requests', userAuthentication, getMyRequisitions);
router.post('/fulfill/:id', userAuthentication, isVerifiedSeller, fulfillRequisition);
router.get('/challan/:challanNumber', userOrAdminAuthentication, getChallanDetails);
router.patch('/challan/:challanNumber/status', userAuthentication, updateChallanDeliveryStatus);

// ================= ADMIN OVERSIGHT ROUTE =================
router.get('/admin/all', adminAuthentication, getAllRequisitionsAdmin);

export default router;
