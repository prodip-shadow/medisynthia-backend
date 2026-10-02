import express from 'express';
import {
  submitMedicineApplication,
  getMyMedicineApplications,
  getAllMedicineApplicationsAdmin,
  approveMedicineApplicationAdmin,
  rejectMedicineApplicationAdmin,
} from '../controllers/medicineApplicationController.js';
import { userAuthentication, adminAuthentication } from '../middleware/isAuthentication.js';

const router = express.Router();

// ================= STORE OWNER / APPLICANT ROUTES =================
router.post('/submit', userAuthentication, submitMedicineApplication);
router.get('/my-applications', userAuthentication, getMyMedicineApplications);

// ================= ADMIN REVIEW & APPROVAL ROUTES =================
router.get('/admin/all', adminAuthentication, getAllMedicineApplicationsAdmin);
router.patch('/admin/approve/:id', adminAuthentication, approveMedicineApplicationAdmin);
router.patch('/admin/reject/:id', adminAuthentication, rejectMedicineApplicationAdmin);

export default router;
