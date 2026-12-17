import mongoose from "mongoose";
import { Prescription } from "../models/prescriptionModel.js";
import { Order } from "../models/orderModel.js";
import { Products } from "../models/productModel.js";
import { Coupon } from "../models/couponModel.js";
import fs from "fs";
import path from "path";
import { uploadFileAndCleanup, deleteFromCloudinary, cleanupLocalFile } from "../config/cloudinary.js";
import { broadcastLiveNotification } from "../socketHandlers/chatHandler.js";
import { normalizePhone } from "../utils/phoneHelper.js";
import { sendGuestPrescriptionStatusEmail } from "../email/orderConfirmationMail.js";

const UPLOADS_DIR = path.join(process.cwd(), "uploads");

// Ensure uploads directory exists
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// Ensure prescriptions directory exists
const PRESCRIPTION_DIR = path.join(UPLOADS_DIR, "prescriptions");
if (!fs.existsSync(PRESCRIPTION_DIR)) {
  fs.mkdirSync(PRESCRIPTION_DIR, { recursive: true });
}

export const uploadPrescription = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id || null;
    const isGuest = !userId;
    const data = req.body;
    const file = req.file;

    if (!data || !data.notes) {
      cleanupLocalFile(file);
      return res.status(400).json({
        success: false,
        message: "Notes field is required!",
      });
    }

    if (isGuest && (!data?.guestPhone || !String(data.guestPhone).trim())) {
      cleanupLocalFile(file);
      return res.status(400).json({
        success: false,
        message: "Guest phone number is required!",
      });
    }

    if (!file) {
      return res.status(400).json({
        success: false,
        message: "Prescription file is required.",
      });
    }

    const prescriptionUrl = await uploadFileAndCleanup(file, "medisynthia/prescriptions");

    const prescription = await Prescription.create({
      userId,
      isGuest,
      guestPhone: isGuest ? normalizePhone(data.guestPhone) : null,
      notes: data.notes,
      prescriptionUrl,
    });

    try {
      await broadcastLiveNotification({
        recipientRole: "admin",
        title: "New Prescription Uploaded",
        message: `A customer uploaded a new prescription for review`,
        type: "new_prescription",
        link: "/prescription-uploaded",
        metadata: { prescriptionId: prescription._id },
      });
    } catch (notifErr) {
      console.error("Live notification error on prescription upload:", notifErr);
    }

    res.status(201).json({
      success: true,
      message: "Prescription uploaded successfully!",
      prescription,
    });
  } catch (error) {
    console.error("Upload prescription error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// ✅ Update prescription (replace file & notes)
export const updatePrescription = async (req, res) => {
  try {
    const { id } = req.params;
    const data = req.body;
    const file = req.file;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      cleanupLocalFile(file);
      return res.status(400).json({ success: false, message: "Invalid prescription ID" });
    }

    const prescription = await Prescription.findById(id);
    if (!prescription) {
      cleanupLocalFile(file);
      return res.status(404).json({ success: false, message: "Prescription not found" });
    }

    const requesterId = (req.user?._id || req.user?.id)?.toString();
    const isAdmin = Boolean(req.admin) || ['admin', 'super_admin'].includes(req.user?.role);
    if (!isAdmin && (!requesterId || prescription.userId?.toString() !== requesterId)) {
      cleanupLocalFile(file);
      return res.status(403).json({ success: false, message: "Not authorized to update this prescription" });
    }

    // Delete old file if new one is uploaded
    if (file) {
      const oldUrl = prescription.prescriptionUrl;
      prescription.prescriptionUrl = await uploadFileAndCleanup(file, "medisynthia/prescriptions");
      if (oldUrl && oldUrl.startsWith("/uploads/")) {
        const oldFileName = path.basename(oldUrl);
        const oldFilePath = path.join(PRESCRIPTION_DIR, oldFileName);
        if (fs.existsSync(oldFilePath)) {
          fs.unlinkSync(oldFilePath);
        }
      } else {
        await deleteFromCloudinary(oldUrl);
      }
    }

    if (data.notes !== undefined) {
      prescription.notes = data.notes;
    }

    if (prescription.status === 'Approved' && (file || data.notes !== undefined)) {
      prescription.status = 'Pending';
      if (prescription.usedByOrderId) {
        const linkedOrder = await Order.findById(prescription.usedByOrderId).select('orderStatus').lean();
        if (!linkedOrder || linkedOrder.orderStatus === 'Cancelled') {
          prescription.usedByOrderId = null;
        }
      }
    }

    await prescription.save();

    res.status(200).json({
      success: true,
      message: "Prescription updated successfully!",
      prescription,
    });
  } catch (error) {
    console.error("Update prescription error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// ✅ Delete prescription
export const deletePrescription = async (req, res) => {
  try {
    // Support both path params and query params
    const id = req.params.id || req.query.id;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid prescription ID" });
    }

    const prescription = await Prescription.findById(id);
    if (!prescription) {
      return res.status(404).json({ success: false, message: "Prescription not found" });
    }

    const requesterId = (req.user?._id || req.user?.id)?.toString();
    const isAdmin = Boolean(req.admin) || ['admin', 'super_admin'].includes(req.user?.role);
    if (!isAdmin && (!requesterId || prescription.userId?.toString() !== requesterId)) {
      return res.status(403).json({ success: false, message: "Not authorized to delete this prescription" });
    }

    // Delete file (local or Cloudinary)
    if (prescription.prescriptionUrl) {
      if (prescription.prescriptionUrl.startsWith("/uploads/")) {
        const fileName = path.basename(prescription.prescriptionUrl);
        const filePath = path.join(PRESCRIPTION_DIR, fileName);
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } else {
        await deleteFromCloudinary(prescription.prescriptionUrl);
      }
    }

    await prescription.deleteOne();

    res.status(200).json({
      success: true,
      message: "Prescription deleted successfully",
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get prescriptions for the authenticated user
export const getUserPrescriptions = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const filter = { userId };
    const prescriptions = await Prescription.find(filter)
      .populate("userId", "username email phone photoURL")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Prescription.countDocuments(filter);

    res.status(200).json({
      success: true,
      currentPage: page,
      totalPages: Math.ceil(total / limit),
      totalItems: total,
      prescriptions,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

//  Get all prescriptions with pagination (Admin only)
export const getAllPrescriptions = async (req, res) => {
  try {
    // page=1&limit=10
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const prescriptions = await Prescription.find()
      .populate("userId", "username email phone photoURL")
      .sort({ createdAt: -1 }) // newest first
      .skip(skip)
      .limit(limit);

    const total = await Prescription.countDocuments();

    res.status(200).json({
      success: true,
      currentPage: page,
      totalPages: Math.ceil(total / limit),
      totalItems: total,
      prescriptions,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// Get prescriptions by user ID (Admin only)
export const getPrescriptionsByUserId = async (req, res) => {
  try {
    const { userId } = req.params;

    const prescriptions = await Prescription.find({ userId })
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      prescriptions,
      count: prescriptions.length
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};




// ✅ Get prescription by ID (for admin viewing details)
export const getPrescriptionById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid prescription ID" });
    }

    const prescription = await Prescription.findById(id).populate('userId', 'username email phone photoURL');
    
    if (!prescription) {
      return res.status(404).json({ success: false, message: "Prescription not found" });
    }

    res.status(200).json({
      success: true,
      prescription,
    });
  } catch (error) {
    console.error("Get prescription by ID error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// ✅ Update prescription status (for admin)
export const updatePrescriptionStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, reviewNotes, rejectionReason } = req.body;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid prescription ID" });
    }

    if (!status) {
      return res.status(400).json({ success: false, message: "Status is required" });
    }

    // Validate status value
    const validStatuses = ['Pending', 'Approved', 'Rejected'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ 
        success: false, 
        message: `Invalid status. Allowed values: ${validStatuses.join(', ')}` 
      });
    }

    const updateData = { status };
    if (status === 'Rejected') {
      updateData.usedByOrderId = null;
    }
    if (reviewNotes !== undefined) {
      updateData.reviewNotes = String(reviewNotes).trim();
    }
    if (rejectionReason !== undefined) {
      updateData.rejectionReason = String(rejectionReason).trim();
    }

    const prescription = await Prescription.findByIdAndUpdate(
      id,
      updateData,
      { new: true }
    ).populate('userId', 'username email phone photoURL');

    if (!prescription) {
      return res.status(404).json({ success: false, message: "Prescription not found" });
    }

    if (status === 'Rejected') {
      const pendingOrders = await Order.find({
        prescriptionId: prescription._id,
        orderStatus: 'Pending',
      });
      for (const order of pendingOrders) {
        const prevOrder = await Order.findOneAndUpdate(
          { _id: order._id, orderStatus: { $ne: 'Cancelled' } },
          { $set: { orderStatus: 'Cancelled' } },
          { new: false }
        );
        if (!prevOrder) continue;

        for (const item of prevOrder.items || []) {
          const qty = Number(item.quantity);
          if (!item.productId || !Number.isInteger(qty) || qty < 1) continue;
          try {
            await Products.findByIdAndUpdate(item.productId, { $inc: { stock: qty } });
          } catch (stockErr) {
            console.error(`Warning: Failed to restore stock for product ${item.productId}:`, stockErr.message);
          }
        }

        const couponCode = prevOrder.coupon?.code || prevOrder.couponCode;
        if (couponCode) {
          try {
            await Coupon.findOneAndUpdate(
              { code: couponCode, usedCount: { $gt: 0 } },
              {
                $inc: { usedCount: -1 },
                $pull: { usedBy: { orderId: prevOrder.orderId } },
              }
            );
          } catch (couponErr) {
            console.error(`Warning: Failed to roll back coupon ${couponCode}:`, couponErr.message);
          }
        }
      }
    }

    if (status === 'Approved' || status === 'Rejected') {
      const targetUserId = prescription.userId?._id || prescription.userId;
      const reasonText =
        status === 'Rejected' && (rejectionReason || reviewNotes)
          ? ` Reason: ${(rejectionReason || reviewNotes).toString().trim()}`
          : reviewNotes
            ? ` Note: ${reviewNotes.toString().trim()}`
            : '';
      try {
        await broadcastLiveNotification({
          recipientId: targetUserId,
          recipientRole: "user",
          title: status === 'Approved' ? "Prescription Approved" : "Prescription Rejected",
          message: `Your prescription has been ${status.toLowerCase()}.${reasonText}`,
          type: "prescription_status",
          link: "/profile",
          metadata: {
            prescriptionId: prescription._id,
            status,
            reviewNotes: reviewNotes ? String(reviewNotes).trim() : "",
            rejectionReason: rejectionReason ? String(rejectionReason).trim() : "",
          },
        });
      } catch (notifErr) {
        console.error("Live notification error on prescription status update:", notifErr);
      }

      if (prescription.isGuest || !targetUserId) {
        try {
          const linkedOrders = await Order.find({ prescriptionId: prescription._id });
          const reason = (rejectionReason || reviewNotes || '').toString().trim();
          for (const linkedOrder of linkedOrders) {
            if (linkedOrder.guestInfo?.email) {
              sendGuestPrescriptionStatusEmail({
                to: linkedOrder.guestInfo.email,
                customerName: linkedOrder.guestInfo.name,
                orderId: linkedOrder.orderId,
                status,
                reason,
              }).catch((emailErr) => {
                console.error("Warning: Failed to send guest prescription status email:", emailErr.message);
              });
            }
          }
        } catch (orderLookupErr) {
          console.error("Warning: Failed to look up guest orders for prescription email:", orderLookupErr.message);
        }
      }
    }

    res.status(200).json({
      success: true,
      message: "Prescription status updated successfully",
      prescription,
    });
  } catch (error) {
    console.error("Update prescription status error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// Delete prescriptions on or before a specific date
export const deletePrescriptionsBeforeDate = async (req, res) => {
  try {
    const { date } = req.body; // e.g., "2025-09-01"

    if (!date) return res.status(400).json({ success: false, message: "Date is required." });

    const targetDate = new Date(date);
    targetDate.setHours(23, 59, 59, 999); // include entire day

    // Find prescriptions issued on or before the date
    const prescriptions = await Prescription.find({
      $or: [
        { dateIssued: { $lte: targetDate } },
        { createdAt: { $lte: targetDate } }
      ]
    });

    // Delete files if exist
    for (const prescription of prescriptions) {
      const url = prescription.prescriptionUrl || prescription.fileUrl;
      if (url) {
        if (url.startsWith("/uploads/")) {
          const fileName = path.basename(url);
          const filePath = path.join(PRESCRIPTION_DIR, fileName);
          if (fs.existsSync(filePath)) {
            try {
              fs.unlinkSync(filePath);
            } catch (fileErr) {
              console.warn(`Could not delete file: ${filePath}`, fileErr.message);
            }
          }
        } else {
          await deleteFromCloudinary(url);
        }
      }
    }

    // Delete prescription documents
    await Prescription.deleteMany({ _id: { $in: prescriptions.map(p => p._id) } });

    res.status(200).json({
      success: true,
      message: `${prescriptions.length} prescriptions on or before ${date} deleted successfully.`,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: "Server error." });
  }
};
