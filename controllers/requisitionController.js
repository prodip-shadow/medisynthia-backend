import { Requisition } from '../models/requisitionModel.js';
import { Retailer } from '../models/retailerModel.js';
import { broadcastLiveNotification } from '../socketHandlers/chatHandler.js';
import '../models/userModel.js';
import '../models/adminModel.js';

/**
 * 1. Store Owner creates a new medicine requisition (চাহিদা তালিকা তৈরি)
 */
export const createRequisition = async (req, res) => {
  try {
    const userId = req.user._id;
    const { items, notes, targetType } = req.body;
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

    const newRequisition = await Requisition.create({
      requestingStore: retailer._id,
      requestedBy: userId,
      targetType: validTargetType,
      items: validatedItems,
      notes: notes ? notes.trim() : '',
      status: 'open',
    });

    const populated = await Requisition.findById(newRequisition._id)
      .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('requestedBy', 'username email phone');

    try {
      await broadcastLiveNotification({
        recipientRole: 'admin',
        title: 'New Retailer Order / Requisition',
        message: `New Requisition #${populated?.requisitionId || newRequisition.requisitionId} from ${retailer.storeName || 'Retailer'} (${validatedItems.length} item${validatedItems.length > 1 ? 's' : ''})`,
        type: 'new_requisition',
        link: '/requisitions',
        metadata: {
          requisitionId: newRequisition._id,
          targetType: validTargetType,
          storeName: retailer.storeName || '',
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

    const requisitions = await Requisition.find({ requestingStore: retailer._id })
      .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('requestedBy', 'username email phone')
      .populate('fulfillments.supplyingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('fulfillments.suppliedBy', 'username email phone')
      .populate('fulfillments.suppliedByAdmin', 'username email phone role')
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      data: requisitions,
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
      deliveryStatus: 'ready_for_pickup',
      notes: notes ? notes.trim() : '',
      createdAt: new Date(),
    };

    requisition.fulfillments.push(newFulfillment);

    // Check if requisition is fully or partially fulfilled
    const totalRequiredCount = requisition.items.reduce((sum, item) => sum + item.quantityRequired, 0);
    const totalSuppliedSoFar = requisition.fulfillments.reduce((sum, f) => {
      return sum + f.items.reduce((fSum, item) => fSum + item.quantitySupplied, 0);
    }, 0);

    if (totalSuppliedSoFar >= totalRequiredCount) {
      requisition.status = 'fulfilled';
    } else {
      requisition.status = 'partially_fulfilled';
    }

    await requisition.save();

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
      message: `Challan #${challanNumber} generated successfully! Medicines confirmed.`,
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
    const { deliveryStatus } = req.body;

    if (!['ready_for_pickup', 'dispatched', 'received'].includes(deliveryStatus)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid delivery status. Must be ready_for_pickup, dispatched, or received.',
      });
    }

    const requisition = await Requisition.findOne({ 'fulfillments.challanNumber': challanNumber });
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

    fulfillment.deliveryStatus = deliveryStatus;
    if (deliveryStatus === 'received') {
      fulfillment.receivedAt = new Date();
    }

    await requisition.save();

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
    const { status, search } = req.query;

    const filter = {};
    if (status) filter.status = status;
    if (search) {
      filter.$or = [
        { requisitionId: { $regex: search, $options: 'i' } },
        { 'items.medicineName': { $regex: search, $options: 'i' } },
        { 'fulfillments.challanNumber': { $regex: search, $options: 'i' } },
      ];
    }

    const requisitions = await Requisition.find(filter)
      .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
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
      deliveryStatus: 'ready_for_pickup',
      notes: notes ? notes.trim() : (supplyingRetailer ? `Supplied via ${supplyingStoreName} (Admin assigned)` : 'Dispatched from MediSynthia Central Supply Depot'),
      createdAt: new Date(),
    };

    requisition.fulfillments.push(newFulfillment);

    // Check if requisition is fully or partially fulfilled
    const totalRequiredCount = requisition.items.reduce((sum, item) => sum + item.quantityRequired, 0);
    const totalSuppliedSoFar = requisition.fulfillments.reduce((sum, f) => {
      return sum + f.items.reduce((fSum, item) => fSum + item.quantitySupplied, 0);
    }, 0);

    if (totalSuppliedSoFar >= totalRequiredCount) {
      requisition.status = 'fulfilled';
    } else {
      requisition.status = 'partially_fulfilled';
    }

    await requisition.save();

    const populated = await Requisition.findById(requisition._id)
      .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('requestedBy', 'username email phone')
      .populate('fulfillments.supplyingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo sellerType')
      .populate('fulfillments.suppliedBy', 'username email phone')
      .populate('fulfillments.suppliedByAdmin', 'username email phone role');

    const createdFulfillment = populated.fulfillments.find((f) => f.challanNumber === challanNumber);

    return res.status(200).json({
      success: true,
      message: `Challan #${challanNumber} generated successfully! Medicines supplied to retailer.`,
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
      const totalRequiredCount = requisition.items.reduce((sum, item) => sum + item.quantityRequired, 0);
      const totalSuppliedSoFar = requisition.fulfillments.reduce((sum, f) => {
        return sum + f.items.reduce((fSum, item) => fSum + item.quantitySupplied, 0);
      }, 0);

      if (totalSuppliedSoFar >= totalRequiredCount) {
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
