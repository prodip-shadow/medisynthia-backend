import express from "express";
import {
  getUserNotifications,
  getUnreadNotificationCount,
  markNotificationsReadByType,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  deleteNotification,
} from "../controllers/notificationController.js";
import { userOrAdminAuthentication } from "../middleware/isAuthentication.js";

const router = express.Router();

// Protected routes (User / Admin authentication)
router.get("/", userOrAdminAuthentication, getUserNotifications);
router.get("/unread-count", userOrAdminAuthentication, getUnreadNotificationCount);
router.patch("/read-all", userOrAdminAuthentication, markAllNotificationsAsRead);
router.patch("/read-by-type", userOrAdminAuthentication, markNotificationsReadByType);
router.patch("/:id/read", userOrAdminAuthentication, markNotificationAsRead);
router.delete("/:id", userOrAdminAuthentication, deleteNotification);

export default router;
