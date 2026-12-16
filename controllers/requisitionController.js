import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { Requisition } from '../models/requisitionModel.js';
import { Retailer } from '../models/retailerModel.js';
import { Admin } from '../models/adminModel.js';
import { broadcastLiveNotification } from '../socketHandlers/chatHandler.js';
import '../models/userModel.js';

/**
 * 1. Store Owner creates a new medicine requisition (চাহিদা তালিকা তৈরি)
 */
export const createRequisition = async (req, res) => {
  try {
    const userId = req.user._id;
    const { items, notes, targetType, targetStore } = req.body;
    const validTargetType = ['retailer', 'store_owner', 'all'].includes(targetType)
      ? targetType
      : 'store_owner';

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'At least one medicine item is required in the requisition list',
      });
    }

    // Find the requesting store
    let retailer = req.retailer;
    if (!retailer) {
      retailer = await Retailer.findOne({ userId, verificationStatus: 'approved' });
    }

    if (!retailer) {
      return res.status(403).json({
        success: false,
        message: 'Only verified retailers and store owners can create medicine requisitions',
      });
    }

    // Validate items
    const validatedItems = items.map((item) => {
      if (!item.medicineName || !item.quantityRequired) {
        throw new Error('Each item must have a medicineName and quantityRequired');
      }
      return {
        medicineName: item.medicineName.trim(),
        genericName: item.genericName ? item.genericName.trim() : '',
        strength: item.strength ? item.strength.trim() : '',
        quantityRequired: Number(item.quantityRequired),
        unit: item.unit ? item.unit.trim() : 'box',
        urgency: ['normal', 'urgent', 'emergency'].includes(item.urgency) ? item.urgency : 'normal',
        notes: item.notes ? item.notes.trim() : '',
      };
    });

    let resolvedTargetStore = null;
    if (validTargetType === 'retailer') {
      if (!targetStore) {
        return res.status(400).json({
          success: false,
          message: 'Please select a target retailer store',
        });
      }
      if (!mongoose.Types.ObjectId.isValid(targetStore)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid target retailer ID',
        });
      }
      if (targetStore.toString() === retailer._id.toString()) {
        return res.status(400).json({
          success: false,
          message: 'You cannot send a requisition to your own store',
        });
      }
      const targetRetailerDoc = await Retailer.findOne({
        _id: targetStore,
        verificationStatus: 'approved',
      }).select('_id');
      if (!targetRetailerDoc) {
        return res.status(404).json({
          success: false,
          message: 'Selected target retailer not found or not verified',
        });
      }
      resolvedTargetStore = targetRetailerDoc._id;
    }

    const newRequisition = await Requisition.create({
      requestingStore: retailer._id,
      requestedBy: userId,
      targetType: validTargetType,
      targetStore: resolvedTargetStore,
      items: validatedItems,
      notes: notes ? notes.trim() : '',
      status: 'open',
    });

    const populated = await Requisition.findById(newRequisition._id)
      .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('targetStore', 'storeName ownerName phone sellerType storeAddress')
      .populate('requestedBy', 'username email phone');

    try {
      await broadcastLiveNotification({
        recipientRole: 'admin',
        title: 'New Retailer Order / Requisition',
        message: `New Requisition #${populated?.requisitionId || newRequisition.requisitionId} from ${retailer.storeName || 'Retailer'} (${validatedItems.length} item${validatedItems.length > 1 ? 's' : ''})`,
        type: 'new_requisition',
        link: '/requisitions?tab=not_supplied',
        metadata: {
          requisitionId: newRequisition._id,
          targetType: validTargetType,
          storeName: retailer.storeName || '',
          tab: 'not_supplied',
        },
      });
    } catch (notifErr) {
      console.error('Live notification error on requisition creation:', notifErr);
    }

    return res.status(201).json({
      success: true,
      message: 'Medicine requisition created successfully',
      requisition: populated,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * 2. View open requisitions feed (অন্যান্য দোকানদার ও সেন্ট্রাল অ্যাডমিন যারা ওষুধ সরবরাহ করতে পারবে)
 */
export const getOpenRequisitionsFeed = async (req, res) => {
  try {
    const userId = req.user?._id;
    let retailer = req.retailer;
    if (!retailer && userId) {
      retailer = await Retailer.findOne({ userId });
    }

    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;
    const { search, urgency, status, targetType } = req.query;

    const filter = {};
    if (status) {
      filter.status = status;
    } else if (retailer) {
      filter.$or = [
        { status: { $in: ['open', 'partially_fulfilled'] } },
        { 'fulfillments.supplyingStore': retailer._id },
      ];
    } else {
      filter.status = { $in: ['open', 'partially_fulfilled'] };
    }

    // Exclude current retailer store's own requisitions from the market feed
    if (req.query.includeOwn !== 'true') {
      if (retailer) {
        filter.requestingStore = { $ne: retailer._id };
      }
      if (userId) {
        filter.requestedBy = { $ne: userId };
      }
    }

    if (urgency) {
      filter['items.urgency'] = urgency;
    }

    if (targetType === 'retailer') {
      filter.targetType = 'retailer';
    } else if (targetType === 'store_owner') {
      filter.$and = filter.$and || [];
      filter.$and.push({
        $or: [
          { targetType: 'store_owner' },
          { targetType: { $exists: false } },
          { targetType: 'all' },
        ],
      });
    }

    // Only show open/untargeted requisitions OR requisitions targeted specifically to this retailer
    if (req.query.includeOwn !== 'true') {
      filter.$and = filter.$and || [];
      if (retailer) {
        filter.$and.push({
          $or: [
            { targetStore: null },
            { targetStore: { $exists: false } },
            { targetStore: retailer._id },
          ],
        });
      } else {
        filter.$and.push({
          $or: [
            { targetStore: null },
            { targetStore: { $exists: false } },
          ],
        });
      }
    }

    if (search) {
      filter.$and = filter.$and || [];
      filter.$and.push({
        $or: [
          { 'items.medicineName': { $regex: search, $options: 'i' } },
          { 'items.genericName': { $regex: search, $options: 'i' } },
        ],
      });
    }

    const requisitions = await Requisition.find(filter)
      .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('targetStore', 'storeName ownerName phone sellerType storeAddress')
      .populate('requestedBy', 'username email phone')
      .populate('fulfillments.supplyingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('fulfillments.suppliedBy', 'username email phone')
      .populate('fulfillments.suppliedByAdmin', 'username email phone role')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Requisition.countDocuments(filter);

    return res.status(200).json({
      success: true,
      data: requisitions,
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

/**
 * 3. Get current store's created requisitions & their fulfillment statuses
 */
export const getMyRequisitions = async (req, res) => {
  try {
    const userId = req.user._id;
    const retailer = await Retailer.findOne({ userId });

    if (!retailer) {
      return res.status(404).json({
        success: false,
        message: 'No associated store found for this account',
      });
    }

    const { statusTab = 'all', targetType } = req.query;

    const baseFilter = { requestingStore: retailer._id };
    if (targetType === 'retailer') {
      baseFilter.targetType = 'retailer';
    } else if (targetType === 'store_owner') {
      baseFilter.$or = [
        { targetType: 'store_owner' },
        { targetType: { $exists: false } },
        { targetType: 'all' },
      ];
    }

    const activeDeliveryStatuses = [
      'pending_confirmation',
      'confirmed',
      'ready_for_pickup',
      'dispatched',
    ];

    const statusConditions = {
      pending: {
        status: 'open',
        'fulfillments.deliveryStatus': { $nin: [...activeDeliveryStatuses, 'received'] },
      },
      supplied: {
        status: { $ne: 'cancelled' },
        'fulfillments.deliveryStatus': { $in: activeDeliveryStatuses },
      },
      delivered: {
        status: { $ne: 'cancelled' },
        'fulfillments.deliveryStatus': 'received',
        $nor: [{ 'fulfillments.deliveryStatus': { $in: activeDeliveryStatuses } }],
      },
      cancelled: {
        status: 'cancelled',
      },
    };

    const activeStatusTab = ['pending', 'supplied', 'delivered', 'cancelled'].includes(statusTab)
      ? statusTab
      : 'all';

    const queryFilter =
      activeStatusTab !== 'all'
        ? { $and: [baseFilter, statusConditions[activeStatusTab]] }
        : baseFilter;

    const [requisitions, allCount, pendingCount, suppliedCount, deliveredCount, cancelledCount] =
      await Promise.all([
        Requisition.find(queryFilter)
          .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
          .populate('requestedBy', 'username email phone')
          .populate('fulfillments.supplyingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
          .populate('fulfillments.suppliedBy', 'username email phone')
          .populate('fulfillments.suppliedByAdmin', 'username email phone role')
          .sort({ createdAt: -1 }),
        Requisition.countDocuments(baseFilter),
        Requisition.countDocuments({ $and: [baseFilter, statusConditions.pending] }),
        Requisition.countDocuments({ $and: [baseFilter, statusConditions.supplied] }),
        Requisition.countDocuments({ $and: [baseFilter, statusConditions.delivered] }),
        Requisition.countDocuments({ $and: [baseFilter, statusConditions.cancelled] }),
      ]);

    return res.status(200).json({
      success: true,
      data: requisitions,
      statusTab: activeStatusTab,
      tabCounts: {
        all: allCount,
        pending: pendingCount,
        supplied: suppliedCount,
        delivered: deliveredCount,
        cancelled: cancelledCount,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * 4. Fulfill a requisition by another store (দোকানদার টিকমার্ক দিয়ে কনফার্ম করবে এবং অটো চালান তৈরি হবে)
 */
export const fulfillRequisition = async (req, res) => {
  try {
    const userId = req.user._id;
    const { id } = req.params;
    const { items, notes } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Supplied items list is required',
      });
    }

    // Find the supplying store
    let supplyingRetailer = req.retailer;
    if (!supplyingRetailer) {
      supplyingRetailer = await Retailer.findOne({ userId, verificationStatus: 'approved' });
    }

    if (!supplyingRetailer) {
      return res.status(403).json({
        success: false,
        message: 'Only verified retailers or store owners can supply medicines',
      });
    }

    const requisition = await Requisition.findById(id);
    if (!requisition) {
      return res.status(404).json({
        success: false,
        message: 'Requisition not found',
      });
    }

    // Prevent fulfilling own store's requisition
    if (requisition.requestingStore.toString() === supplyingRetailer._id.toString()) {
      return res.status(400).json({
        success: false,
        message: 'You cannot fulfill a requisition created by your own store',
      });
    }

    // If targeted to a specific retailer, only that retailer can fulfill it
    if (
      requisition.targetStore &&
      requisition.targetStore.toString() !== supplyingRetailer._id.toString()
    ) {
      return res.status(403).json({
        success: false,
        message: 'This requisition is addressed to a different retailer store',
      });
    }

    if (requisition.status === 'fulfilled' || requisition.status === 'cancelled') {
      return res.status(400).json({
        success: false,
        message: `This requisition is already ${requisition.status}`,
      });
    }

    // Filter confirmed items
    const confirmedItems = items.filter((item) => item.isConfirmed !== false && Number(item.quantitySupplied) > 0);
    if (confirmedItems.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please checkmark and provide quantities for at least one medicine',
      });
    }

    let totalFulfillmentAmount = 0;
    const formattedSuppliedItems = confirmedItems.map((item) => {
      const qty = Number(item.quantitySupplied);
      const unitPrice = Number(item.unitPrice) || 0;
      const total = +(qty * unitPrice).toFixed(2);
      totalFulfillmentAmount += total;

      return {
        medicineName: item.medicineName,
        quantitySupplied: qty,
        unitPrice,
        totalPrice: total,
        isConfirmed: true,
      };
    });

    // Generate unique Invoice Number (e.g. INV-261014-9821)
    const timestamp = Date.now().toString().slice(-6);
    const random = Math.floor(1000 + Math.random() * 9000);
    const challanNumber = `INV-${timestamp}-${random}`;
    const fulfillmentId = `FUL-${timestamp}-${random}`;

    const newFulfillment = {
      fulfillmentId,
      supplyingStore: supplyingRetailer._id,
      suppliedBy: userId,
      items: formattedSuppliedItems,
      totalAmount: +totalFulfillmentAmount.toFixed(2),
      challanNumber,
      deliveryStatus: 'pending_confirmation',
      notes: notes ? notes.trim() : '',
      createdAt: new Date(),
    };

    requisition.fulfillments.push(newFulfillment);

    // Recalculate requisition status (only confirmed/active fulfillments count toward fulfilled)
    const activeFulfillments = requisition.fulfillments.filter((f) =>
      ['confirmed', 'ready_for_pickup', 'dispatched', 'received'].includes(f.deliveryStatus)
    );
    const totalRequiredCount = requisition.items.reduce((sum, item) => sum + item.quantityRequired, 0);
    const totalSuppliedSoFar = activeFulfillments.reduce((sum, f) => {
      return sum + f.items.reduce((fSum, item) => fSum + item.quantitySupplied, 0);
    }, 0);

    if (activeFulfillments.length === 0) {
      requisition.status = 'open';
    } else if (totalSuppliedSoFar >= totalRequiredCount) {
      requisition.status = 'fulfilled';
    } else {
      requisition.status = 'partially_fulfilled';
    }

    await requisition.save();

    if (requisition.requestedBy) {
      await broadcastLiveNotification({
        recipientId: requisition.requestedBy,
        recipientRole: 'user',
        title: 'New Supply Offer Received',
        message: `${supplyingRetailer.storeName} sent offer #${challanNumber} for Requisition #${requisition.requisitionId}. Please confirm to proceed with dispatch.`,
        type: 'order_update',
        link: '/dashboard',
        metadata: { requisitionId: requisition.requisitionId, challanNumber },
      });
    }

    // Fetch updated with full population for Challan preview
    const populated = await Requisition.findById(requisition._id)
      .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('requestedBy', 'username email phone')
      .populate('fulfillments.supplyingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('fulfillments.suppliedBy', 'username email phone')
      .populate('fulfillments.suppliedByAdmin', 'username email phone role');

    const createdFulfillment = populated.fulfillments.find((f) => f.challanNumber === challanNumber);

    return res.status(200).json({
      success: true,
      message: `Offer #${challanNumber} sent to retailer for confirmation!`,
      challanNumber,
      fulfillment: createdFulfillment,
      supplyingStore: createdFulfillment?.supplyingStore,
      requestingStore: populated.requestingStore,
      requisition: populated,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * 5. Get full Challan details for print/PDF generation
 */
export const getChallanDetails = async (req, res) => {
  try {
    const { challanNumber } = req.params;

    const requisition = await Requisition.findOne({ 'fulfillments.challanNumber': challanNumber })
      .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('requestedBy', 'username email phone')
      .populate('fulfillments.supplyingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('fulfillments.suppliedBy', 'username email phone')
      .populate('fulfillments.suppliedByAdmin', 'username email phone role');

    if (!requisition) {
      return res.status(404).json({
        success: false,
        message: 'Challan not found',
      });
    }

    const fulfillment = requisition.fulfillments.find((f) => f.challanNumber === challanNumber);
    if (!fulfillment) {
      return res.status(404).json({
        success: false,
        message: 'Fulfillment challan not found',
      });
    }

    // Determine supplying store info:
    const supplyingStoreInfo = fulfillment.supplyingStore || {
      storeName: fulfillment.supplyingStoreName || 'MediSynthia Central Supply (Admin Depot)',
      ownerName: fulfillment.suppliedByAdmin?.username || 'Platform Administration',
      phone: fulfillment.suppliedByAdmin?.phone || '01900000000',
      tradeLicenseNo: 'GOV-MEDISYNTHIA-HQ-2026',
      drugLicenseNo: 'DGDA-CENTRAL-DHAKA-01',
      storeAddress: {
        street: 'Central Medical Supply Depot, Tejgaon',
        city: 'Dhaka',
        state: 'Dhaka',
        postalCode: '1208',
        country: 'Bangladesh',
      },
    };

    const suppliedByInfo = fulfillment.suppliedBy || fulfillment.suppliedByAdmin || {
      username: 'Platform Admin',
      email: 'admin@medisynthia.com',
    };

    const challanData = {
      challanNumber: fulfillment.challanNumber,
      fulfillmentId: fulfillment.fulfillmentId,
      date: fulfillment.createdAt,
      createdAt: fulfillment.createdAt,
      deliveryStatus: fulfillment.deliveryStatus,
      receivedAt: fulfillment.receivedAt,
      notes: fulfillment.notes,
      supplyingStore: supplyingStoreInfo,
      suppliedBy: suppliedByInfo,
      requestingStore: requisition.requestingStore,
      requestedBy: requisition.requestedBy,
      items: fulfillment.items,
      totalAmount: fulfillment.totalAmount,
      requisitionId: requisition.requisitionId,
    };

    return res.status(200).json({
      success: true,
      challan: challanData,
      // Provide top-level keys for backwards-compatibility with all frontend access patterns
      supplyingStore: supplyingStoreInfo,
      suppliedBy: suppliedByInfo,
      requestingStore: requisition.requestingStore,
      requestedBy: requisition.requestedBy,
      fulfillment: {
        ...(fulfillment.toObject ? fulfillment.toObject() : fulfillment),
        supplyingStore: supplyingStoreInfo,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * 6. Update Challan delivery status (e.g. marked as 'received' by receiving store)
 */
export const updateChallanDeliveryStatus = async (req, res) => {
  try {
    const { challanNumber } = req.params;
    const { deliveryStatus, password } = req.body;

    if (!['pending_confirmation', 'confirmed', 'rejected', 'ready_for_pickup', 'dispatched', 'received'].includes(deliveryStatus)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid delivery status.',
      });
    }

    const requisition = await Requisition.findOne({ 'fulfillments.challanNumber': challanNumber })
      .populate('requestingStore', 'storeName');
    if (!requisition) {
      return res.status(404).json({
        success: false,
        message: 'Challan not found',
      });
    }

    const fulfillment = requisition.fulfillments.find((f) => f.challanNumber === challanNumber);
    if (!fulfillment) {
      return res.status(404).json({
        success: false,
        message: 'Fulfillment challan not found',
      });
    }

    if (
      (deliveryStatus === 'dispatched' || deliveryStatus === 'received') &&
      ['pending_confirmation', 'rejected'].includes(fulfillment.deliveryStatus)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Retailer must confirm this offer before medicines can be dispatched or marked delivered.',
      });
    }

    // Lock status change 5 minutes after delivery ('received'): only Super Admin with password can override
    if (fulfillment.deliveryStatus === 'received' && deliveryStatus !== 'received') {
      const FIVE_MINUTES_MS = 5 * 60 * 1000;
      const deliveredAtMs = fulfillment.receivedAt
        ? new Date(fulfillment.receivedAt).getTime()
        : 0;
      const isWithinFiveMinutes =
        deliveredAtMs > 0 && Date.now() - deliveredAtMs <= FIVE_MINUTES_MS;

      if (!isWithinFiveMinutes) {
        if (!req.admin) {
          return res.status(403).json({
            success: false,
            message: 'Delivery status is locked after 5 minutes. Only Super Admin can modify it.',
          });
        }

        const requesterAdmin = await Admin.findById(req.admin);
        const isSuperAdmin =
          requesterAdmin &&
          (requesterAdmin.role === 'super_admin' ||
            requesterAdmin.email === process.env.SUPER_ADMIN_EMAIL);

        if (!isSuperAdmin) {
          return res.status(403).json({
            success: false,
            message: 'Delivery status is locked after 5 minutes. Only Super Admin can modify it.',
          });
        }

        if (!password || !String(password).trim()) {
          return res.status(400).json({
            success: false,
            requirePassword: true,
            message: 'Please enter your Super Admin password to change status after 5 minutes.',
          });
        }

        const isMatch = await bcrypt.compare(String(password), requesterAdmin.password);
        if (!isMatch) {
          return res.status(401).json({
            success: false,
            requirePassword: true,
            message: 'Incorrect Super Admin password.',
          });
        }
      }

      fulfillment.receivedAt = null;
    }

    fulfillment.deliveryStatus = deliveryStatus;
    if (deliveryStatus === 'confirmed') {
      fulfillment.confirmedAt = new Date();
    }
    if (deliveryStatus === 'received') {
      fulfillment.receivedAt = new Date();
    }

    await requisition.save();

    if (deliveryStatus === 'dispatched' && requisition.requestedBy) {
      await broadcastLiveNotification({
        recipientId: requisition.requestedBy,
        recipientRole: 'user',
        title: 'Requisition Medicines Dispatched',
        message: `Medicines for offer #${challanNumber} (${requisition.requisitionId}) have been dispatched!`,
        type: 'order_update',
        link: '/dashboard',
        metadata: { requisitionId: requisition.requisitionId, challanNumber },
      });
    } else if (deliveryStatus === 'received') {
      const storeLabel = requisition.requestingStore?.storeName || 'Retailer';
      if (req.admin && requisition.requestedBy) {
        await broadcastLiveNotification({
          recipientId: requisition.requestedBy,
          recipientRole: 'user',
          title: 'Requisition Delivered',
          message: `Offer #${challanNumber} (${requisition.requisitionId}) has been marked as Delivered.`,
          type: 'order_update',
          link: '/dashboard',
          metadata: { requisitionId: requisition.requisitionId, challanNumber },
        });
      } else if (fulfillment.isPlatformFulfillment || fulfillment.suppliedByAdmin) {
        await broadcastLiveNotification({
          recipientRole: 'admin',
          title: 'Requisition Medicines Received',
          message: `${storeLabel} confirmed receipt of #${challanNumber} (${requisition.requisitionId}).`,
          type: 'new_requisition',
          link: '/requisitions?tab=delivered',
          metadata: { requisitionId: requisition.requisitionId, challanNumber, tab: 'delivered' },
        });
      } else if (fulfillment.suppliedBy) {
        await broadcastLiveNotification({
          recipientId: fulfillment.suppliedBy,
          recipientRole: 'user',
          title: 'Requisition Medicines Received',
          message: `${storeLabel} confirmed receipt of #${challanNumber} (${requisition.requisitionId}).`,
          type: 'order_update',
          link: '/dashboard',
          metadata: { requisitionId: requisition.requisitionId, challanNumber },
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: `Challan status updated to ${deliveryStatus}`,
      fulfillment,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * 7. Admin views all requisitions and inter-pharmacy transfers across platform
 */
export const getAllRequisitionsAdmin = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;
    const { status, search, tab } = req.query;

    const baseFilter = {};
    if (status) baseFilter.status = status;
    if (search) {
      baseFilter.$or = [
        { requisitionId: { $regex: search, $options: 'i' } },
        { 'items.medicineName': { $regex: search, $options: 'i' } },
        { 'fulfillments.challanNumber': { $regex: search, $options: 'i' } },
      ];
    }

    const activeDeliveryStatuses = [
      'pending_confirmation',
      'confirmed',
      'ready_for_pickup',
      'dispatched',
    ];

    const tabConditions = {
      not_supplied: {
        status: { $ne: 'cancelled' },
        'fulfillments.deliveryStatus': { $nin: [...activeDeliveryStatuses, 'received'] },
      },
      supplied: {
        'fulfillments.deliveryStatus': { $in: activeDeliveryStatuses },
      },
      delivered: {
        'fulfillments.deliveryStatus': 'received',
        $nor: [{ 'fulfillments.deliveryStatus': { $in: activeDeliveryStatuses } }],
      },
    };

    const activeTab = ['not_supplied', 'supplied', 'delivered'].includes(tab) ? tab : 'all';
    const queryFilter =
      activeTab !== 'all'
        ? { $and: [baseFilter, tabConditions[activeTab]] }
        : baseFilter;

    const [requisitions, total, allCount, notSuppliedCount, suppliedCount, deliveredCount] =
      await Promise.all([
        Requisition.find(queryFilter)
          .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
          .populate('targetStore', 'storeName ownerName phone sellerType storeAddress')
          .populate('requestedBy', 'username email phone')
          .populate('fulfillments.supplyingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
          .populate('fulfillments.suppliedBy', 'username email phone')
          .populate('fulfillments.suppliedByAdmin', 'username email phone role')
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit),
        Requisition.countDocuments(queryFilter),
        Requisition.countDocuments(baseFilter),
        Requisition.countDocuments({ $and: [baseFilter, tabConditions.not_supplied] }),
        Requisition.countDocuments({ $and: [baseFilter, tabConditions.supplied] }),
        Requisition.countDocuments({ $and: [baseFilter, tabConditions.delivered] }),
      ]);

    return res.status(200).json({
      success: true,
      data: requisitions,
      tab: activeTab,
      tabCounts: {
        all: allCount,
        not_supplied: notSuppliedCount,
        supplied: suppliedCount,
        delivered: deliveredCount,
      },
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

/**
 * 8. Admin / SuperAdmin fulfills a retailer's requisition directly from Admin Dashboard B2B page
 * (এডমিন/সুপারএডমিন রিটেইলারের চাহিদা অনুযায়ী ঔষধ সরবরাহ ও চালান ইস্যু করতে পারবে)
 */
export const fulfillRequisitionByAdmin = async (req, res) => {
  try {
    const adminId = req.admin || req.user?._id;
    const { id } = req.params;
    const { items, supplyingStoreId, notes } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Supplied items list is required',
      });
    }

    const requisition = await Requisition.findById(id);
    if (!requisition) {
      return res.status(404).json({
        success: false,
        message: 'Requisition not found',
      });
    }

    if (requisition.status === 'fulfilled' || requisition.status === 'cancelled') {
      return res.status(400).json({
        success: false,
        message: `This requisition is already ${requisition.status}`,
      });
    }

    // Filter confirmed items
    const confirmedItems = items.filter((item) => item.isConfirmed !== false && Number(item.quantitySupplied) > 0);
    if (confirmedItems.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Please checkmark and provide quantities for at least one medicine',
      });
    }

    let supplyingRetailer = null;
    let supplyingStoreName = 'MediSynthia Central Supply (Admin Depot)';
    if (supplyingStoreId && supplyingStoreId !== 'central' && supplyingStoreId !== 'admin') {
      supplyingRetailer = await Retailer.findById(supplyingStoreId);
      if (supplyingRetailer) {
        supplyingStoreName = supplyingRetailer.storeName;
      }
    }

    let totalFulfillmentAmount = 0;
    const formattedSuppliedItems = confirmedItems.map((item) => {
      const qty = Number(item.quantitySupplied);
      const unitPrice = Number(item.unitPrice) || 0;
      const total = +(qty * unitPrice).toFixed(2);
      totalFulfillmentAmount += total;

      return {
        medicineName: item.medicineName,
        quantitySupplied: qty,
        unitPrice,
        totalPrice: total,
        isConfirmed: true,
      };
    });

    const timestamp = Date.now().toString().slice(-6);
    const random = Math.floor(1000 + Math.random() * 9000);
    const challanNumber = `INV-${timestamp}-${random}`;
    const fulfillmentId = `FUL-${timestamp}-${random}`;

    const newFulfillment = {
      fulfillmentId,
      supplyingStore: supplyingRetailer ? supplyingRetailer._id : null,
      supplyingStoreName,
      suppliedByAdmin: adminId,
      suppliedBy: null,
      isPlatformFulfillment: !supplyingRetailer,
      items: formattedSuppliedItems,
      totalAmount: +totalFulfillmentAmount.toFixed(2),
      challanNumber,
      deliveryStatus: 'pending_confirmation',
      notes: notes ? notes.trim() : '',
      createdAt: new Date(),
    };

    requisition.fulfillments.push(newFulfillment);

    // Recalculate requisition status (only confirmed/active fulfillments count)
    const activeFulfillments = requisition.fulfillments.filter((f) =>
      ['confirmed', 'ready_for_pickup', 'dispatched', 'received'].includes(f.deliveryStatus)
    );
    const totalRequiredCount = requisition.items.reduce((sum, item) => sum + item.quantityRequired, 0);
    const totalSuppliedSoFar = activeFulfillments.reduce((sum, f) => {
      return sum + f.items.reduce((fSum, item) => fSum + item.quantitySupplied, 0);
    }, 0);

    if (activeFulfillments.length === 0) {
      requisition.status = 'open';
    } else if (totalSuppliedSoFar >= totalRequiredCount) {
      requisition.status = 'fulfilled';
    } else {
      requisition.status = 'partially_fulfilled';
    }

    await requisition.save();

    if (requisition.requestedBy) {
      await broadcastLiveNotification({
        recipientId: requisition.requestedBy,
        recipientRole: 'user',
        title: 'Admin Supply Offer Received',
        message: `${supplyingStoreName} sent offer #${challanNumber} for Requisition #${requisition.requisitionId}. Please confirm to proceed with dispatch.`,
        type: 'order_update',
        link: '/dashboard',
        metadata: { requisitionId: requisition.requisitionId, challanNumber },
      });
    }

    const populated = await Requisition.findById(requisition._id)
      .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('requestedBy', 'username email phone')
      .populate('fulfillments.supplyingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('fulfillments.suppliedBy', 'username email phone')
      .populate('fulfillments.suppliedByAdmin', 'username email phone role');

    const createdFulfillment = populated.fulfillments.find((f) => f.challanNumber === challanNumber);

    return res.status(200).json({
      success: true,
      message: `Offer #${challanNumber} sent to retailer for confirmation!`,
      challanNumber,
      fulfillment: createdFulfillment,
      supplyingStore: createdFulfillment?.supplyingStore || {
        storeName: supplyingStoreName,
      },
      requestingStore: populated.requestingStore,
      requisition: populated,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * 9. Update a requisition (দোকানদার নিজের রিকুইজিশন এডিট করতে পারবে)
 */
export const updateRequisition = async (req, res) => {
  try {
    const userId = req.user?._id;
    const { id } = req.params;
    const { items, notes } = req.body;

    const requisition = await Requisition.findById(id);
    if (!requisition) {
      return res.status(404).json({
        success: false,
        message: 'Requisition not found',
      });
    }

    let retailer = req.retailer;
    if (!retailer && userId) {
      retailer = await Retailer.findOne({ userId });
    }

    const isAdmin = req.admin || req.user?.role === 'admin' || req.user?.role === 'super_admin';
    const isOwner =
      (retailer && requisition.requestingStore.toString() === retailer._id.toString()) ||
      (userId && requisition.requestedBy.toString() === userId.toString());

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to edit this requisition',
      });
    }

    if (requisition.status === 'fulfilled') {
      return res.status(400).json({
        success: false,
        message: 'Fulfilled requisitions cannot be edited',
      });
    }

    if (requisition.status === 'cancelled') {
      return res.status(400).json({
        success: false,
        message: 'Cancelled requisitions cannot be edited',
      });
    }

    if (items && Array.isArray(items)) {
      if (items.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'At least one medicine item is required',
        });
      }

      // Check if fulfillments already exist
      if (requisition.fulfillments && requisition.fulfillments.length > 0) {
        for (const it of items) {
          const suppliedTotal = requisition.fulfillments.reduce((sum, f) => {
            const found = f.items.find(
              (fi) => fi.medicineName.toLowerCase() === it.medicineName.toLowerCase()
            );
            return sum + (found?.quantitySupplied || 0);
          }, 0);

          if (Number(it.quantityRequired) < suppliedTotal) {
            return res.status(400).json({
              success: false,
              message: `Quantity for "${it.medicineName}" cannot be less than already supplied quantity (${suppliedTotal})`,
            });
          }
        }
      }

      const validatedItems = items.map((item) => {
        if (!item.medicineName || !item.quantityRequired) {
          throw new Error('Each item must have a medicineName and quantityRequired');
        }
        return {
          medicineName: item.medicineName.trim(),
          genericName: item.genericName ? item.genericName.trim() : '',
          strength: item.strength ? item.strength.trim() : '',
          quantityRequired: Number(item.quantityRequired),
          unit: item.unit ? item.unit.trim() : 'box',
          urgency: ['normal', 'urgent', 'emergency'].includes(item.urgency) ? item.urgency : 'normal',
          notes: item.notes ? item.notes.trim() : '',
        };
      });

      requisition.items = validatedItems;
    }

    if (notes !== undefined) {
      requisition.notes = notes.trim();
    }

    // Re-evaluate status if fulfillments exist
    if (requisition.fulfillments && requisition.fulfillments.length > 0) {
      const activeFulfillments = requisition.fulfillments.filter((f) =>
        ['confirmed', 'ready_for_pickup', 'dispatched', 'received'].includes(f.deliveryStatus)
      );
      const totalRequiredCount = requisition.items.reduce((sum, item) => sum + item.quantityRequired, 0);
      const totalSuppliedSoFar = activeFulfillments.reduce((sum, f) => {
        return sum + f.items.reduce((fSum, item) => fSum + item.quantitySupplied, 0);
      }, 0);

      if (activeFulfillments.length === 0) {
        requisition.status = 'open';
      } else if (totalSuppliedSoFar >= totalRequiredCount) {
        requisition.status = 'fulfilled';
      } else {
        requisition.status = 'partially_fulfilled';
      }
    }

    await requisition.save();

    const populated = await Requisition.findById(requisition._id)
      .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('requestedBy', 'username email phone')
      .populate('fulfillments.supplyingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('fulfillments.suppliedBy', 'username email phone')
      .populate('fulfillments.suppliedByAdmin', 'username email phone role');

    return res.status(200).json({
      success: true,
      message: 'Requisition updated successfully',
      requisition: populated,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * 10. Delete / Cancel a requisition (দোকানদার নিজের রিকুইজিশন ডিলিট বা ক্যান্সেল করতে পারবে)
 */
export const deleteRequisition = async (req, res) => {
  try {
    const userId = req.user?._id;
    const { id } = req.params;

    const requisition = await Requisition.findById(id);
    if (!requisition) {
      return res.status(404).json({
        success: false,
        message: 'Requisition not found',
      });
    }

    let retailer = req.retailer;
    if (!retailer && userId) {
      retailer = await Retailer.findOne({ userId });
    }

    const isAdmin = req.admin || req.user?.role === 'admin' || req.user?.role === 'super_admin';
    const isOwner =
      (retailer && requisition.requestingStore.toString() === retailer._id.toString()) ||
      (userId && requisition.requestedBy.toString() === userId.toString());

    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to delete this requisition',
      });
    }

    // Fulfilled requisitions cannot be deleted or cancelled
    if (requisition.status === 'fulfilled') {
      return res.status(400).json({
        success: false,
        message: 'Fulfilled requisitions cannot be deleted or cancelled.',
      });
    }

    // If fulfillments exist on a partially fulfilled requisition, mark status as cancelled
    if (requisition.fulfillments && requisition.fulfillments.length > 0) {
      requisition.status = 'cancelled';
      await requisition.save();

      return res.status(200).json({
        success: true,
        message: 'Requisition has existing fulfilled challans; status has been marked as cancelled.',
        requisition,
      });
    }

    // If no fulfillments yet, safely delete
    await Requisition.findByIdAndDelete(id);

    return res.status(200).json({
      success: true,
      message: 'Requisition deleted successfully',
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/**
 * 11. Requesting Retailer confirms or rejects a supply offer before dispatch
 */
export const respondToFulfillmentOffer = async (req, res) => {
  try {
    const userId = req.user?._id;
    const retailer = req.retailer || (userId ? await Retailer.findOne({ userId }) : null);
    const { requisitionId, fulfillmentId } = req.params;
    const { action, reason } = req.body;

    if (!['confirm', 'reject'].includes(action)) {
      return res.status(400).json({
        success: false,
        message: 'Action must be either "confirm" or "reject".',
      });
    }

    const requisition = await Requisition.findById(requisitionId)
      .populate('requestingStore', 'storeName ownerName phone');

    if (!requisition) {
      return res.status(404).json({
        success: false,
        message: 'Requisition not found',
      });
    }

    const isOwner =
      (requisition.requestedBy && userId && requisition.requestedBy.toString() === userId.toString()) ||
      (requisition.requestingStore && retailer && requisition.requestingStore._id.toString() === retailer._id.toString());

    if (!isOwner) {
      return res.status(403).json({
        success: false,
        message: 'Only the requesting retailer can confirm or decline this supply offer.',
      });
    }

    const fulfillment = requisition.fulfillments.find(
      (f) => f._id.toString() === fulfillmentId || f.fulfillmentId === fulfillmentId
    );

    if (!fulfillment) {
      return res.status(404).json({
        success: false,
        message: 'Supply offer not found',
      });
    }

    if (fulfillment.deliveryStatus !== 'pending_confirmation') {
      return res.status(400).json({
        success: false,
        message: `This offer has already been ${fulfillment.deliveryStatus.replace(/_/g, ' ')}.`,
      });
    }

    if (action === 'confirm') {
      fulfillment.deliveryStatus = 'confirmed';
      fulfillment.confirmedAt = new Date();
    } else {
      fulfillment.deliveryStatus = 'rejected';
      fulfillment.rejectedAt = new Date();
      fulfillment.rejectionReason = (reason || '').trim();
    }

    // Recalculate overall requisition status
    const activeFulfillments = requisition.fulfillments.filter((f) =>
      ['confirmed', 'ready_for_pickup', 'dispatched', 'received'].includes(f.deliveryStatus)
    );
    const totalRequiredCount = requisition.items.reduce((sum, item) => sum + item.quantityRequired, 0);
    const totalSuppliedSoFar = activeFulfillments.reduce((sum, f) => {
      return sum + f.items.reduce((fSum, item) => fSum + item.quantitySupplied, 0);
    }, 0);

    if (activeFulfillments.length === 0) {
      requisition.status = 'open';
    } else if (totalSuppliedSoFar >= totalRequiredCount) {
      requisition.status = 'fulfilled';
    } else {
      requisition.status = 'partially_fulfilled';
    }

    await requisition.save();

    const storeLabel = requisition.requestingStore?.storeName || 'Retailer';
    const isAdminSupply = fulfillment.isPlatformFulfillment || Boolean(fulfillment.suppliedByAdmin);

    if (action === 'confirm') {
      if (isAdminSupply) {
        await broadcastLiveNotification({
          recipientRole: 'admin',
          title: 'Requisition Offer Confirmed',
          message: `${storeLabel} confirmed offer #${fulfillment.challanNumber} (${requisition.requisitionId}). Ready to dispatch!`,
          type: 'new_requisition',
          link: '/requisitions?tab=supplied',
          metadata: { requisitionId: requisition.requisitionId, challanNumber: fulfillment.challanNumber, tab: 'supplied' },
        });
      } else if (fulfillment.suppliedBy) {
        await broadcastLiveNotification({
          recipientId: fulfillment.suppliedBy,
          recipientRole: 'user',
          title: 'Supply Offer Confirmed',
          message: `${storeLabel} confirmed your offer #${fulfillment.challanNumber} (${requisition.requisitionId}). Ready to send!`,
          type: 'order_update',
          link: '/dashboard',
          metadata: { requisitionId: requisition.requisitionId, challanNumber: fulfillment.challanNumber },
        });
      }
    } else {
      if (isAdminSupply) {
        await broadcastLiveNotification({
          recipientRole: 'admin',
          title: 'Requisition Offer Declined',
          message: `${storeLabel} declined offer #${fulfillment.challanNumber} (${requisition.requisitionId}).`,
          type: 'new_requisition',
          link: '/requisitions?tab=not_supplied',
          metadata: { requisitionId: requisition.requisitionId, challanNumber: fulfillment.challanNumber, tab: 'not_supplied' },
        });
      } else if (fulfillment.suppliedBy) {
        await broadcastLiveNotification({
          recipientId: fulfillment.suppliedBy,
          recipientRole: 'user',
          title: 'Supply Offer Declined',
          message: `${storeLabel} declined your offer #${fulfillment.challanNumber} (${requisition.requisitionId}).`,
          type: 'order_update',
          link: '/dashboard',
          metadata: { requisitionId: requisition.requisitionId, challanNumber: fulfillment.challanNumber },
        });
      }
    }

    const populated = await Requisition.findById(requisition._id)
      .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('targetStore', 'storeName ownerName phone sellerType storeAddress')
      .populate('requestedBy', 'username email phone')
      .populate('fulfillments.supplyingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('fulfillments.suppliedBy', 'username email phone')
      .populate('fulfillments.suppliedByAdmin', 'username email phone role');

    return res.status(200).json({
      success: true,
      message:
        action === 'confirm'
          ? `Offer #${fulfillment.challanNumber} confirmed! Supplier can now dispatch the medicines.`
          : `Offer #${fulfillment.challanNumber} declined.`,
      requisition: populated,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
