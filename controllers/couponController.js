import { Coupon } from '../models/couponModel.js';
import mongoose from 'mongoose';
import { normalizePhone } from '../utils/phoneHelper.js';

/**
 * Helper function to validate coupon eligibility and calculate discount.
 * @param {Object} coupon - Coupon document
 * @param {number} subtotal - Subtotal amount of the cart/order
 * @param {string|mongoose.Types.ObjectId} userId - User ID (optional)
 * @returns {{ valid: boolean, message?: string, discountAmount?: number, finalSubtotal?: number }}
 */
export const calculateCouponDiscount = (coupon, subtotal, userId = null, guestIdentifier = null) => {
  if (!coupon) {
    return { valid: false, message: 'Coupon not found' };
  }

  if (!coupon.isActive) {
    return { valid: false, message: 'This coupon is currently inactive' };
  }

  const now = new Date();
  if (coupon.startDate && now < new Date(coupon.startDate)) {
    return { valid: false, message: 'This coupon is not active yet' };
  }

  if (coupon.expiryDate && now > new Date(coupon.expiryDate)) {
    return { valid: false, message: 'This coupon has expired' };
  }

  if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
    return { valid: false, message: 'This coupon has reached its total usage limit' };
  }

  if (userId && Array.isArray(coupon.usedBy)) {
    const userUsageCount = coupon.usedBy.filter(
      (u) => u.userId && u.userId.toString() === userId.toString()
    ).length;

    if (userUsageCount >= coupon.usageLimitPerUser) {
      return {
        valid: false,
        message: `You have already used this coupon the maximum allowed times (${coupon.usageLimitPerUser})`,
      };
    }
  } else if (guestIdentifier && Array.isArray(coupon.usedBy)) {
    const normalizedGuest = normalizePhone(guestIdentifier) || String(guestIdentifier).trim();
    const guestUsageCount = coupon.usedBy.filter((u) => {
      if (!u.guestIdentifier) return false;
      const storedGuest = normalizePhone(u.guestIdentifier) || String(u.guestIdentifier).trim();
      return storedGuest === normalizedGuest;
    }).length;

    if (guestUsageCount >= coupon.usageLimitPerUser) {
      return {
        valid: false,
        message: `This coupon has already been used the maximum allowed times (${coupon.usageLimitPerUser})`,
      };
    }
  }

  const orderSubtotal = Number(subtotal) || 0;
  if (orderSubtotal < (coupon.minOrderAmount || 0)) {
    return {
      valid: false,
      message: `Minimum order subtotal of ৳${coupon.minOrderAmount} is required to apply this coupon`,
    };
  }

  let discountAmount = 0;
  if (coupon.discountType === 'percentage') {
    discountAmount = +((orderSubtotal * coupon.discountValue) / 100).toFixed(2);
    if (coupon.maxDiscountAmount && discountAmount > coupon.maxDiscountAmount) {
      discountAmount = Number(coupon.maxDiscountAmount);
    }
  } else if (coupon.discountType === 'fixed') {
    discountAmount = Math.min(Number(coupon.discountValue), orderSubtotal);
  }

  discountAmount = Math.max(0, +discountAmount.toFixed(2));
  const finalSubtotal = Math.max(0, +(orderSubtotal - discountAmount).toFixed(2));

  return {
    valid: true,
    discountAmount,
    finalSubtotal,
  };
};

export const claimCouponUsage = async ({ code, userId = null, guestIdentifier = null, orderId = null }) => {
  if (!code) return null;
  const cleanCode = code.toString().trim().toUpperCase();
  const normalizedGuest = guestIdentifier ? normalizePhone(guestIdentifier) || String(guestIdentifier).trim() : null;

  const usageEntry = {
    userId: userId || null,
    guestIdentifier: normalizedGuest,
    orderId: orderId || null,
    usedAt: new Date(),
  };

  const limitFilter = {
    $or: [
      { usageLimit: null },
      { usageLimit: { $exists: false } },
      { $expr: { $lt: ['$usedCount', '$usageLimit'] } },
    ],
  };

  const perUserFilter = userId
    ? {
        $expr: {
          $lt: [
            {
              $size: {
                $filter: {
                  input: { $ifNull: ['$usedBy', []] },
                  as: 'u',
                  cond: { $eq: ['$$u.userId', new mongoose.Types.ObjectId(userId)] },
                },
              },
            },
            { $ifNull: ['$usageLimitPerUser', 1] },
          ],
        },
      }
    : normalizedGuest
      ? {
          $expr: {
            $lt: [
              {
                $size: {
                  $filter: {
                    input: { $ifNull: ['$usedBy', []] },
                    as: 'u',
                    cond: { $eq: ['$$u.guestIdentifier', normalizedGuest] },
                  },
                },
              },
              { $ifNull: ['$usageLimitPerUser', 1] },
            ],
          },
        }
      : null;

  const andConditions = [limitFilter];
  if (perUserFilter) {
    andConditions.push(perUserFilter);
  }

  return Coupon.findOneAndUpdate(
    {
      code: cleanCode,
      isActive: true,
      $and: andConditions,
    },
    {
      $inc: { usedCount: 1 },
      $push: { usedBy: usageEntry },
    },
    { new: true }
  );
};

export const rollbackCouponUsage = async ({ code, orderId = null }) => {
  if (!code) return null;
  const cleanCode = code.toString().trim().toUpperCase();
  const update = {
    $inc: { usedCount: -1 },
  };
  if (orderId) {
    update.$pull = { usedBy: { orderId } };
  }
  return Coupon.findOneAndUpdate(
    { code: cleanCode, usedCount: { $gt: 0 } },
    update,
    { new: true }
  );
};

/* ==========================================================================
   ADMIN CONTROLLERS (Coupon Management & Optimization)
   ========================================================================== */

/**
 * Admin: Create a new coupon
 */
export const createCoupon = async (req, res) => {
  try {
    const {
      code,
      description,
      discountType,
      discountValue: rawDiscountValue,
      discountAmount,
      maxDiscountAmount,
      minOrderAmount,
      startDate,
      expiryDate,
      usageLimit,
      usageLimitPerUser,
      isActive,
    } = req.body;

    const discountValue = rawDiscountValue !== undefined ? rawDiscountValue : discountAmount;

    if (!code || !expiryDate || discountValue === undefined || discountValue === null || discountValue === '') {
      return res.status(400).json({
        success: false,
        message: 'Code, discountValue, and expiryDate are required fields',
      });
    }

    const cleanCode = code.toString().trim().toUpperCase();

    // Check duplicate
    const existing = await Coupon.findOne({ code: cleanCode });
    if (existing) {
      return res.status(409).json({
        success: false,
        message: `Coupon with code '${cleanCode}' already exists`,
      });
    }

    const val = Number(discountValue);
    if (isNaN(val) || val < 0) {
      return res.status(400).json({
        success: false,
        message: 'discountValue must be a non-negative number',
      });
    }

    const type = discountType || 'percentage';
    if (!['percentage', 'fixed'].includes(type)) {
      return res.status(400).json({
        success: false,
        message: "discountType must be either 'percentage' or 'fixed'",
      });
    }

    if (type === 'percentage' && val > 100) {
      return res.status(400).json({
        success: false,
        message: 'Percentage discount cannot exceed 100%',
      });
    }

    const expiry = new Date(expiryDate);
    if (isNaN(expiry.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Invalid expiryDate format',
      });
    }

    const start = startDate ? new Date(startDate) : new Date();
    if (isNaN(start.getTime())) {
      return res.status(400).json({
        success: false,
        message: 'Invalid startDate format',
      });
    }

    if (expiry <= start) {
      return res.status(400).json({
        success: false,
        message: 'expiryDate must be after startDate',
      });
    }

    const coupon = await Coupon.create({
      code: cleanCode,
      description: description?.trim() || '',
      discountType: type,
      discountValue: val,
      maxDiscountAmount: maxDiscountAmount !== undefined && maxDiscountAmount !== '' ? Number(maxDiscountAmount) : null,
      minOrderAmount: minOrderAmount !== undefined && minOrderAmount !== '' ? Number(minOrderAmount) : 0,
      startDate: start,
      expiryDate: expiry,
      usageLimit: usageLimit !== undefined && usageLimit !== '' ? Number(usageLimit) : null,
      usageLimitPerUser: usageLimitPerUser ? Number(usageLimitPerUser) : 1,
      isActive: isActive !== undefined ? (isActive === true || isActive === 'true') : true,
    });

    return res.status(201).json({
      success: true,
      message: 'Coupon created successfully',
      coupon,
    });
  } catch (error) {
    console.error('Create Coupon Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error creating coupon',
      error: error.message,
    });
  }
};

/**
 * Admin: Get all coupons with filters and pagination
 */
export const getAllCoupons = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const search = req.query.search?.trim();
    const status = req.query.status; // 'active', 'inactive', 'expired'
    const discountType = req.query.discountType;

    const filter = {};

    if (search) {
      filter.$or = [
        { code: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
      ];
    }

    if (discountType) {
      filter.discountType = discountType;
    }

    const now = new Date();
    if (status === 'active') {
      filter.isActive = true;
      filter.expiryDate = { $gte: now };
    } else if (status === 'inactive') {
      filter.isActive = false;
    } else if (status === 'expired') {
      filter.expiryDate = { $lt: now };
    }

    const skip = (page - 1) * limit;
    const coupons = await Coupon.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Coupon.countDocuments(filter);

    return res.status(200).json({
      success: true,
      page,
      limit,
      totalCoupons: total,
      totalPages: Math.ceil(total / limit),
      coupons,
    });
  } catch (error) {
    console.error('Get All Coupons Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching coupons',
      error: error.message,
    });
  }
};

/**
 * Admin: Get coupon by ID
 */
export const getCouponById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Valid Coupon ID is required',
      });
    }

    const coupon = await Coupon.findById(id).populate('usedBy.userId', 'name email phone');
    if (!coupon) {
      return res.status(404).json({
        success: false,
        message: 'Coupon not found',
      });
    }

    return res.status(200).json({
      success: true,
      coupon,
    });
  } catch (error) {
    console.error('Get Coupon Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error fetching coupon',
      error: error.message,
    });
  }
};

/**
 * Admin: Update/Optimize coupon rules
 */
export const updateCoupon = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Valid Coupon ID is required',
      });
    }

    const coupon = await Coupon.findById(id);
    if (!coupon) {
      return res.status(404).json({
        success: false,
        message: 'Coupon not found',
      });
    }

    const data = req.body;
    const updatedFields = {};

    if (data.code) {
      const cleanCode = data.code.toString().trim().toUpperCase();
      const existing = await Coupon.findOne({ code: cleanCode, _id: { $ne: id } });
      if (existing) {
        return res.status(409).json({
          success: false,
          message: `Coupon with code '${cleanCode}' already exists`,
        });
      }
      updatedFields.code = cleanCode;
    }

    if (data.description !== undefined) updatedFields.description = data.description.trim();

    if (data.discountType) {
      if (!['percentage', 'fixed'].includes(data.discountType)) {
        return res.status(400).json({
          success: false,
          message: "discountType must be either 'percentage' or 'fixed'",
        });
      }
      updatedFields.discountType = data.discountType;
    }

    const discountVal = data.discountValue !== undefined ? data.discountValue : data.discountAmount;
    if (discountVal !== undefined && discountVal !== null && discountVal !== '') {
      const val = Number(discountVal);
      if (isNaN(val) || val < 0) {
        return res.status(400).json({
          success: false,
          message: 'discountValue must be a non-negative number',
        });
      }
      const type = updatedFields.discountType || coupon.discountType;
      if (type === 'percentage' && val > 100) {
        return res.status(400).json({
          success: false,
          message: 'Percentage discount cannot exceed 100%',
        });
      }
      updatedFields.discountValue = val;
    }

    if (data.maxDiscountAmount !== undefined) {
      updatedFields.maxDiscountAmount = data.maxDiscountAmount !== '' ? Number(data.maxDiscountAmount) : null;
    }

    if (data.minOrderAmount !== undefined) {
      updatedFields.minOrderAmount = Number(data.minOrderAmount) || 0;
    }

    if (data.startDate) {
      updatedFields.startDate = new Date(data.startDate);
    }

    if (data.expiryDate) {
      const expiry = new Date(data.expiryDate);
      if (isNaN(expiry.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Invalid expiryDate format',
        });
      }
      updatedFields.expiryDate = expiry;
    }

    if (data.usageLimit !== undefined) {
      updatedFields.usageLimit = data.usageLimit !== '' ? Number(data.usageLimit) : null;
    }

    if (data.usageLimitPerUser !== undefined) {
      updatedFields.usageLimitPerUser = Number(data.usageLimitPerUser) || 1;
    }

    if (data.isActive !== undefined) {
      updatedFields.isActive = data.isActive === true || data.isActive === 'true';
    }

    const updatedCoupon = await Coupon.findByIdAndUpdate(
      id,
      { $set: updatedFields },
      { new: true, runValidators: true }
    );

    return res.status(200).json({
      success: true,
      message: 'Coupon updated successfully',
      coupon: updatedCoupon,
    });
  } catch (error) {
    console.error('Update Coupon Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error updating coupon',
      error: error.message,
    });
  }
};

/**
 * Admin: Delete coupon
 */
export const deleteCoupon = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Valid Coupon ID is required',
      });
    }

    const coupon = await Coupon.findByIdAndDelete(id);
    if (!coupon) {
      return res.status(404).json({
        success: false,
        message: 'Coupon not found',
      });
    }

    return res.status(200).json({
      success: true,
      message: `Coupon '${coupon.code}' deleted successfully`,
    });
  } catch (error) {
    console.error('Delete Coupon Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error deleting coupon',
      error: error.message,
    });
  }
};

/**
 * Admin: Toggle coupon active status
 */
export const toggleCouponStatus = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Valid Coupon ID is required',
      });
    }

    const coupon = await Coupon.findById(id);
    if (!coupon) {
      return res.status(404).json({
        success: false,
        message: 'Coupon not found',
      });
    }

    coupon.isActive = !coupon.isActive;
    await coupon.save();

    return res.status(200).json({
      success: true,
      message: `Coupon status changed to ${coupon.isActive ? 'Active' : 'Inactive'}`,
      coupon,
    });
  } catch (error) {
    console.error('Toggle Coupon Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error toggling coupon status',
      error: error.message,
    });
  }
};

/* ==========================================================================
   USER CONTROLLERS (Validate & Apply Coupon)
   ========================================================================== */

/**
 * User: Validate coupon and calculate discount preview
 */
export const validateAndApplyCoupon = async (req, res) => {
  try {
    const { code, subtotal } = req.body;
    const userId = req.user?._id;

    if (!code) {
      return res.status(400).json({
        success: false,
        message: 'Coupon code is required',
      });
    }

    const cleanCode = code.toString().trim().toUpperCase();
    const coupon = await Coupon.findOne({ code: cleanCode });

    if (!coupon) {
      return res.status(404).json({
        success: false,
        message: 'Invalid coupon code',
      });
    }

    if (subtotal === undefined || subtotal === null || isNaN(Number(subtotal)) || Number(subtotal) <= 0) {
      return res.status(400).json({
        success: false,
        message: 'A valid positive subtotal is required to apply a coupon',
      });
    }

    const orderSubtotal = Number(subtotal);
    const calculation = calculateCouponDiscount(coupon, orderSubtotal, userId);

    if (!calculation.valid) {
      return res.status(400).json({
        success: false,
        message: calculation.message,
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Coupon is valid and applied successfully',
      coupon: {
        code: coupon.code,
        description: coupon.description,
        discountType: coupon.discountType,
        discountValue: coupon.discountValue,
      },
      discountAmount: calculation.discountAmount,
      originalSubtotal: orderSubtotal,
      finalSubtotal: calculation.finalSubtotal,
    });
  } catch (error) {
    console.error('Validate Coupon Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Error validating coupon',
      error: error.message,
    });
  }
};
