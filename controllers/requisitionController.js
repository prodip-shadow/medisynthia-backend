import { Requisition } from '../models/requisitionModel.js';
import { Retailer } from '../models/retailerModel.js';

/**
 * 1. Store Owner creates a new medicine requisition (চাহিদা তালিকা তৈরি)
 */
export const createRequisition = async (req, res) => {
  try {
    const userId = req.user._id;
    const { items, notes } = req.body;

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
      items: validatedItems,
      notes: notes ? notes.trim() : '',
      status: 'open',
    });

    const populated = await Requisition.findById(newRequisition._id)
      .populate('requestingStore', 'storeName ownerName phone storeAddress sellerType')
      .populate('requestedBy', 'username email');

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
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;
    const { search, urgency, status } = req.query;

    const filter = {};
    if (status) {
      filter.status = status;
    } else {
      filter.status = { $in: ['open', 'partially_fulfilled'] };
    }

    if (urgency) {
      filter['items.urgency'] = urgency;
    }

    if (search) {
      filter.$or = [
        { 'items.medicineName': { $regex: search, $options: 'i' } },
        { 'items.genericName': { $regex: search, $options: 'i' } },
      ];
    }

    const requisitions = await Requisition.find(filter)
      .populate('requestingStore', 'storeName ownerName phone storeAddress sellerType')
      .populate('requestedBy', 'username email')
      .populate('fulfillments.supplyingStore', 'storeName ownerName phone')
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
      .populate('fulfillments.supplyingStore', 'storeName ownerName phone storeAddress')
      .populate('fulfillments.suppliedBy', 'username email')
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

    // Generate unique Challan Number (e.g. CHAL-261014-9821)
    const timestamp = Date.now().toString().slice(-6);
    const random = Math.floor(1000 + Math.random() * 9000);
    const challanNumber = `CHAL-${timestamp}-${random}`;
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
      .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo')
      .populate('requestedBy', 'username email')
      .populate('fulfillments.supplyingStore', 'storeName ownerName phone storeAddress tradeLicenseNo')
      .populate('fulfillments.suppliedBy', 'username email');

    const createdFulfillment = populated.fulfillments.find((f) => f.challanNumber === challanNumber);

    return res.status(200).json({
      success: true,
      message: `Challan #${challanNumber} generated successfully! Medicines confirmed.`,
      challanNumber,
      fulfillment: createdFulfillment,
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
      .populate('requestingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo')
      .populate('requestedBy', 'username email phone')
      .populate('fulfillments.supplyingStore', 'storeName ownerName phone storeAddress tradeLicenseNo drugLicenseNo')
      .populate('fulfillments.suppliedBy', 'username email phone');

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

    return res.status(200).json({
      success: true,
      challan: {
        challanNumber: fulfillment.challanNumber,
        fulfillmentId: fulfillment.fulfillmentId,
        date: fulfillment.createdAt,
        deliveryStatus: fulfillment.deliveryStatus,
        receivedAt: fulfillment.receivedAt,
        notes: fulfillment.notes,
        supplyingStore: fulfillment.supplyingStore,
        suppliedBy: fulfillment.suppliedBy,
        requestingStore: requisition.requestingStore,
        requestedBy: requisition.requestedBy,
        items: fulfillment.items,
        totalAmount: fulfillment.totalAmount,
        requisitionId: requisition.requisitionId,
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
      .populate('requestingStore', 'storeName ownerName phone storeAddress sellerType')
      .populate('requestedBy', 'username email')
      .populate('fulfillments.supplyingStore', 'storeName ownerName phone')
      .populate('fulfillments.suppliedBy', 'username email')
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
