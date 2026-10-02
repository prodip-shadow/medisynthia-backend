import { Retailer } from '../models/retailerModel.js';
import { User } from '../models/userModel.js';

// User applies to become a Retail Seller or Store Owner
export const applyForRetailer = async (req, res) => {
  try {
    const userId = req.user._id;
    const {
      sellerType,
      storeName,
      ownerName,
      phone,
      tradeLicenseNo,
      drugLicenseNo,
      nidNo,
      storeAddress,
    } = req.body;

    if (!storeName || !ownerName || !phone || !tradeLicenseNo || !nidNo) {
      return res.status(400).json({
        success: false,
        message: 'Store name, owner name, phone, trade license, and NID are required',
      });
    }

    const type = sellerType === 'store_owner' ? 'store_owner' : 'retailer';

    // Check if user already submitted a retailer application
    const existing = await Retailer.findOne({ userId });
    if (existing) {
      if (existing.verificationStatus === 'pending') {
        return res.status(400).json({
          success: false,
          message: 'Your application is currently pending admin verification',
          retailer: existing,
        });
      }
      if (existing.verificationStatus === 'approved') {
        return res.status(400).json({
          success: false,
          message: 'You are already a verified seller',
          retailer: existing,
        });
      }
      // If rejected previously, allow updating and re-submitting application
      existing.sellerType = type;
      existing.storeName = storeName.trim();
      existing.ownerName = ownerName.trim();
      existing.phone = phone.trim();
      existing.tradeLicenseNo = tradeLicenseNo.trim();
      existing.drugLicenseNo = drugLicenseNo ? drugLicenseNo.trim() : '';
      existing.nidNo = nidNo.trim();
      existing.storeAddress = storeAddress || existing.storeAddress;
      existing.verificationStatus = 'pending';
      existing.rejectionReason = '';
      await existing.save();

      return res.status(200).json({
        success: true,
        message: 'Re-application submitted successfully for verification',
        retailer: existing,
      });
    }

    const newRetailer = await Retailer.create({
      userId,
      sellerType: type,
      storeName: storeName.trim(),
      ownerName: ownerName.trim(),
      phone: phone.trim(),
      tradeLicenseNo: tradeLicenseNo.trim(),
      drugLicenseNo: drugLicenseNo ? drugLicenseNo.trim() : '',
      nidNo: nidNo.trim(),
      storeAddress: storeAddress || {},
      verificationStatus: 'pending',
    });

    return res.status(201).json({
      success: true,
      message: 'Application submitted successfully. Waiting for admin verification.',
      retailer: newRetailer,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Get current user's seller/retailer status
export const getMyRetailerStatus = async (req, res) => {
  try {
    const userId = req.user._id;
    const retailer = await Retailer.findOne({ userId }).populate('userId', 'username email phone');

    if (!retailer) {
      return res.status(404).json({
        success: false,
        message: 'No seller application found for this user',
        isSeller: false,
      });
    }

    return res.status(200).json({
      success: true,
      isSeller: true,
      verificationStatus: retailer.verificationStatus,
      retailer,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// ================= ADMIN CONTROLLERS =================

// Get all sellers/retailers for admin review
export const getAllSellersAdmin = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    const { status, sellerType, search } = req.query;

    const filter = {};
    if (status) filter.verificationStatus = status;
    if (sellerType) filter.sellerType = sellerType;
    if (search) {
      filter.$or = [
        { storeName: { $regex: search, $options: 'i' } },
        { ownerName: { $regex: search, $options: 'i' } },
        { tradeLicenseNo: { $regex: search, $options: 'i' } },
      ];
    }

    const sellers = await Retailer.find(filter)
      .populate('userId', 'username email phone photoURL')
      .populate('verifiedBy', 'username email')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Retailer.countDocuments(filter);

    return res.status(200).json({
      success: true,
      data: sellers,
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

// Admin verifies / approves seller
export const verifySellerAdmin = async (req, res) => {
  try {
    const { id } = req.params;
    const adminId = req.admin;

    const retailer = await Retailer.findById(id);
    if (!retailer) {
      return res.status(404).json({
        success: false,
        message: 'Seller application not found',
      });
    }

    retailer.verificationStatus = 'approved';
    retailer.rejectionReason = '';
    retailer.verifiedBy = adminId || null;
    retailer.verifiedAt = new Date();
    await retailer.save();

    return res.status(200).json({
      success: true,
      message: `${retailer.sellerType === 'store_owner' ? 'Store Owner' : 'Retailer'} approved and verified successfully`,
      retailer,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Admin rejects seller application
export const rejectSellerAdmin = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body;
    const adminId = req.admin;

    const retailer = await Retailer.findById(id);
    if (!retailer) {
      return res.status(404).json({
        success: false,
        message: 'Seller application not found',
      });
    }

    retailer.verificationStatus = 'rejected';
    retailer.rejectionReason = reason ? reason.trim() : 'Application did not meet verification criteria';
    retailer.verifiedBy = adminId || null;
    retailer.verifiedAt = new Date();
    await retailer.save();

    return res.status(200).json({
      success: true,
      message: 'Seller application rejected',
      retailer,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
