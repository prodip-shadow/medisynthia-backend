import { MedicineApplication } from '../models/medicineApplicationModel.js';
import { Retailer } from '../models/retailerModel.js';
import { broadcastLiveNotification } from '../socketHandlers/chatHandler.js';

// Store owner submits a new medicine application
export const submitMedicineApplication = async (req, res) => {
  try {
    const userId = req.user._id;
    const {
      medicineName,
      genericName,
      manufacturer,
      dosageForm,
      strength,
      prescriptionRequired,
      drugLicenseNo,
      notes,
    } = req.body;

    if (!medicineName || !drugLicenseNo) {
      return res.status(400).json({
        success: false,
        message: 'Medicine name and Drug License number are required',
      });
    }

    // Check if user has an associated retailer/store owner account
    const retailer = await Retailer.findOne({ userId });

    const newApplication = await MedicineApplication.create({
      storeOwnerId: userId,
      retailerId: retailer ? retailer._id : null,
      medicineName: medicineName.trim(),
      genericName: genericName ? genericName.trim() : '',
      manufacturer: manufacturer ? manufacturer.trim() : '',
      dosageForm: dosageForm ? dosageForm.trim() : '',
      strength: strength ? strength.trim() : '',
      prescriptionRequired: Boolean(prescriptionRequired),
      drugLicenseNo: drugLicenseNo.trim(),
      notes: notes ? notes.trim() : '',
      status: 'pending',
    });

    try {
      await broadcastLiveNotification({
        recipientRole: 'admin',
        title: 'New Medicine Application',
        message: `${medicineName.trim()} submitted for admin review`,
        type: 'new_medicine_application',
        link: '/medicine-applications',
        metadata: { applicationId: newApplication._id, medicineName: medicineName.trim() },
      });
    } catch (notifErr) {
      console.error('Live notification error on medicine application:', notifErr);
    }

    return res.status(201).json({
      success: true,
      message: 'Medicine application submitted successfully for admin review',
      application: newApplication,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Get current user's submitted medicine applications
export const getMyMedicineApplications = async (req, res) => {
  try {
    const userId = req.user._id;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    const applications = await MedicineApplication.find({ storeOwnerId: userId })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await MedicineApplication.countDocuments({ storeOwnerId: userId });

    return res.status(200).json({
      success: true,
      data: applications,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ================= ADMIN CONTROLLERS =================

// Admin views all medicine applications
export const getAllMedicineApplicationsAdmin = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    const { status, search } = req.query;

    const filter = {};
    if (status) filter.status = status;
    if (search) {
      filter.$or = [
        { medicineName: { $regex: search, $options: 'i' } },
        { genericName: { $regex: search, $options: 'i' } },
        { drugLicenseNo: { $regex: search, $options: 'i' } },
      ];
    }

    const applications = await MedicineApplication.find(filter)
      .populate('storeOwnerId', 'username email phone')
      .populate('retailerId', 'storeName ownerName phone verificationStatus')
      .populate('reviewedBy', 'username email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await MedicineApplication.countDocuments(filter);

    return res.status(200).json({
      success: true,
      data: applications,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Admin approves medicine application
export const approveMedicineApplicationAdmin = async (req, res) => {
  try {
    const { id } = req.params;
    const adminId = req.admin;

    const application = await MedicineApplication.findById(id);
    if (!application) {
      return res.status(404).json({
        success: false,
        message: 'Medicine application not found',
      });
    }

    application.status = 'approved';
    application.rejectionReason = '';
    application.reviewedBy = adminId || null;
    application.reviewedAt = new Date();
    await application.save();

    return res.status(200).json({
      success: true,
      message: 'Medicine application approved successfully',
      application,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Admin rejects medicine application
export const rejectMedicineApplicationAdmin = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body;
    const adminId = req.admin;

    const application = await MedicineApplication.findById(id);
    if (!application) {
      return res.status(404).json({
        success: false,
        message: 'Medicine application not found',
      });
    }

    application.status = 'rejected';
    application.rejectionReason = reason ? reason.trim() : 'Application does not comply with drug regulations';
    application.reviewedBy = adminId || null;
    application.reviewedAt = new Date();
    await application.save();

    return res.status(200).json({
      success: true,
      message: 'Medicine application rejected',
      application,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
