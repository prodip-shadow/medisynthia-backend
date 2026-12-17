import express from 'express'
import { deletePrescription, getAllPrescriptions, getPrescriptionsByUserId, getUserPrescriptions, updatePrescription, uploadPrescription } from '../controllers/prescriptionController.js';
import { userAuthentication, adminAuthentication } from '../middleware/isAuthentication.js';
import { uploads } from '../config/prescriptionUploadConfig.js';
import { createRateLimiter } from '../middleware/rateLimiter.js';
const router = express.Router();

const guestUploadLimiter = createRateLimiter(10, 15 * 60 * 1000);

const handlePrescriptionUpload = (req, res, next) => {
  uploads.single('file')(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        success: false,
        message: err.message || "Invalid prescription file",
      });
    }
    next();
  });
};

router.post('/upload', userAuthentication, handlePrescriptionUpload, uploadPrescription);
router.post('/guest/upload', guestUploadLimiter, handlePrescriptionUpload, uploadPrescription);
router.put('/update/:id', userAuthentication, handlePrescriptionUpload, updatePrescription);
router.delete('/delete/:id', userAuthentication, deletePrescription);
router.get('/user/:userId', adminAuthentication, getPrescriptionsByUserId);
router.get('/get-prescription', userAuthentication, getUserPrescriptions);
router.get('/admin/all', adminAuthentication, getAllPrescriptions);

export default router;
