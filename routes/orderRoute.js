import {
    createOrder,
    createGuestOrder,
    getUserOrders,
    getOrderById,
    trackOrder,
    getOrderInvoice,
    updateOrderStatus,
    cancelOrder,
    createOrderForCustomer,
    getAllOrders,
    getOrdersByUserId,
    getOrderStatuses,
    updateOrderByUser,
    updateOrderByAdmin,
    updateOrderItems,
    updateShippingAddress,
    deleteOrder,
    confirmOrderDelivery,
    confirmDeliveryByRider,
    dispatchOrderToDeliveryApp,
    getDeliveryCarriers,
    handleDeliveryAppWebhook,
    getParcelTracking,
    getAdminOrderStats,
} from "../controllers/orderController.js";

import { userAuthentication, adminAuthentication, optionalUserAuthentication } from "../middleware/isAuthentication.js";
import { createRateLimiter } from "../middleware/rateLimiter.js";
import express from 'express';

const router = express.Router();
const deliveryConfirmLimiter = createRateLimiter(10, 15 * 60 * 1000);

const optionalAdminForRider = (req, res, next) => {
    if (req.headers.authorization && req.headers.authorization.startsWith("Bearer ")) {
        return adminAuthentication(req, res, next);
    }
    return next();
};

// Delivery App & Courier Integration Routes (#9, #23)
router.get('/delivery/carriers', getDeliveryCarriers);
router.post('/delivery/confirm', deliveryConfirmLimiter, optionalAdminForRider, confirmDeliveryByRider);
router.post('/delivery/webhook', handleDeliveryAppWebhook);
router.get('/delivery/track/:trackingCode', getParcelTracking);
router.post('/admin/orders/:orderId/dispatch-delivery', adminAuthentication, dispatchOrderToDeliveryApp);

// Guest Order Route (No Auth required)
router.post('/guest/create', createGuestOrder);
router.get('/track/:orderId', trackOrder);

// Invoice Routes (User/Guest & Admin)
router.get('/orders/:orderId/invoice', optionalUserAuthentication, getOrderInvoice);
router.get('/admin/orders/:orderId/invoice', adminAuthentication, getOrderInvoice);

// Order routes
router.get('/user', userAuthentication, getUserOrders);
router.route('/orders')
    .get(userAuthentication, getUserOrders)
    .post(userAuthentication, createOrder);

router.route('/orders/:orderId')
    .get(userAuthentication, getOrderById)
    .put(userAuthentication, cancelOrder);

// Update order items (before shipment)
router.put('/orders/:orderId/items', userAuthentication, updateOrderItems);

// Update shipping address (before shipment)
router.put('/orders/:orderId/address', userAuthentication, updateShippingAddress);

// Admin routes
router.route('/admin/orders/create')
    .post(adminAuthentication, createOrderForCustomer);

// Update order status (separate route)
router.put('/admin/orders/:orderId', adminAuthentication, updateOrderStatus);
router.post('/admin/orders/:orderId/confirm-delivery', adminAuthentication, confirmOrderDelivery);

// Delete order (admin only)
router.delete('/admin/orders/:orderId', adminAuthentication, deleteOrder);

// Get order by ID for admin
router.get('/admin/orders/:orderId', adminAuthentication, getOrderById);

// Get all orders for admin
router.get('/admin/orders', adminAuthentication, getAllOrders);
router.get('/admin/stats', adminAuthentication, getAdminOrderStats);

// Get orders by user ID for admin
router.get('/admin/user-orders/:userId', adminAuthentication, getOrdersByUserId);

// Get order by ID for admin (alternative route)
router.get('/getOrderById/:id', adminAuthentication, getOrderById);

// Get order statuses (for admin dropdown)
router.get('/statuses', adminAuthentication, getOrderStatuses);


// update order for user and admin
router.put('/update-order/:orderId',userAuthentication,updateOrderByUser);
router.put('/admin/update-order',adminAuthentication,updateOrderByAdmin);


export default router;
