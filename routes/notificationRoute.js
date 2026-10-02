import express from "express";
import {
  getUserNotifications,
  getUnreadNotificationCount,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  deleteNotification,
} from "../controllers/notificationController.js";
import { userAuthentication } from "../middleware/isAuthentication.js";

const router = express.Router();

// Protected routes (User / Admin authentication)
router.get("/", userAuthentication, getUserNotifications);
router.get("/unread-count", userAuthentication, getUnreadNotificationCount);
router.patch("/read-all", userAuthentication, markAllNotificationsAsRead);
router.patch("/:id/read", userAuthentication, markNotificationAsRead);
router.delete("/:id", userAuthentication, deleteNotification);

export default router;
