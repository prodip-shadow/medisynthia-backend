import { Notification } from "../models/notificationModel.js";

// Helper function to create and save notification in DB
export const createNotificationHelper = async ({ recipient, recipientRole = "user", title, message, type = "system", link = "", metadata = null }) => {
  try {
    const notification = await Notification.create({
      recipient,
      recipientRole,
      title,
      message,
      type,
      link,
      metadata,
    });
    return notification;
  } catch (error) {
    console.error("Error creating notification helper:", error);
    return null;
  }
};

// Get notifications for logged-in user or admin
export const getUserNotifications = async (req, res) => {
  try {
    const userId = req.user?._id;
    const userRole = req.user?.role || "user";
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    const isAdminRole = userRole === "admin" || userRole === "super_admin";
    let filter = {};
    if (isAdminRole) {
      filter = {
        $or: [
          { recipient: userId },
          { recipientRole: "admin" },
          { recipientRole: "all" },
        ],
      };
    } else {
      filter = {
        $or: [
          { recipient: userId },
          { recipientRole: "all" },
        ],
      };
    }

    const notifications = await Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const totalNotifications = await Notification.countDocuments(filter);
    const unreadCount = await Notification.countDocuments({ ...filter, isRead: false });

    res.status(200).json({
      success: true,
      unreadCount,
      totalNotifications,
      page,
      limit,
      totalPages: Math.ceil(totalNotifications / limit),
      notifications,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to fetch notifications",
      error: error.message,
    });
  }
};

// Get unread notification count
export const getUnreadNotificationCount = async (req, res) => {
  try {
    const userId = req.user?._id;
    const userRole = req.user?.role || "user";

    let filter = { isRead: false };
    const isAdminRole = userRole === "admin" || userRole === "super_admin";
    if (isAdminRole) {
      filter.$or = [
        { recipient: userId },
        { recipientRole: "admin" },
        { recipientRole: "all" },
      ];
    } else {
      filter.$or = [
        { recipient: userId },
        { recipientRole: "all" },
      ];
    }

    const unreadCount = await Notification.countDocuments(filter);
    const byTypeRows = await Notification.aggregate([
      { $match: filter },
      { $group: { _id: "$type", count: { $sum: 1 } } },
    ]);
    const unreadByType = {};
    for (const row of byTypeRows) {
      if (row?._id) unreadByType[row._id] = row.count;
    }

    res.status(200).json({
      success: true,
      unreadCount,
      unreadByType,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to fetch unread notification count",
      error: error.message,
    });
  }
};

// Mark notifications as read by type (for clearing route-specific admin badges)
export const markNotificationsReadByType = async (req, res) => {
  try {
    const userId = req.user?._id;
    const userRole = req.user?.role || "user";
    const { types } = req.body || {};

    if (!Array.isArray(types) || types.length === 0) {
      return res.status(400).json({
        success: false,
        message: "types array is required",
      });
    }

    const filter = {
      isRead: false,
      type: { $in: types },
    };
    const isAdminRole = userRole === "admin" || userRole === "super_admin";
    if (isAdminRole) {
      filter.$or = [
        { recipient: userId },
        { recipientRole: "admin" },
        { recipientRole: "all" },
      ];
    } else {
      filter.$or = [
        { recipient: userId },
        { recipientRole: "all" },
      ];
    }

    await Notification.updateMany(filter, { $set: { isRead: true } });

    return res.status(200).json({
      success: true,
      message: "Notifications marked as read by type",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to mark notifications by type",
      error: error.message,
    });
  }
};

// Mark single notification as read
export const markNotificationAsRead = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user?._id || req.admin;
    const userRole = req.user?.role || (req.admin ? "admin" : "user");
    const isAdminRole = Boolean(req.admin) || userRole === "admin" || userRole === "super_admin";

    const notification = await Notification.findById(id);

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: "Notification not found",
      });
    }

    const isOwner = notification.recipient && userId && notification.recipient.toString() === userId.toString();
    const isAdminNotification = isAdminRole && notification.recipientRole === "admin";
    if (!isOwner && !isAdminNotification) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized to modify this notification",
      });
    }

    notification.isRead = true;
    await notification.save();

    res.status(200).json({
      success: true,
      message: "Notification marked as read",
      notification,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to mark notification as read",
      error: error.message,
    });
  }
};

// Mark all notifications as read
export const markAllNotificationsAsRead = async (req, res) => {
  try {
    const userId = req.user?._id;
    const userRole = req.user?.role || "user";

    let filter = { isRead: false };
    const isAdminRole = userRole === "admin" || userRole === "super_admin";
    if (isAdminRole) {
      filter.$or = [
        { recipient: userId },
        { recipientRole: "admin" },
        { recipientRole: "all" },
      ];
    } else {
      filter.$or = [
        { recipient: userId },
        { recipientRole: "all" },
      ];
    }

    await Notification.updateMany(filter, { $set: { isRead: true } });

    res.status(200).json({
      success: true,
      message: "All notifications marked as read",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to mark all notifications as read",
      error: error.message,
    });
  }
};

// Delete notification
export const deleteNotification = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user?._id || req.admin;
    const userRole = req.user?.role || (req.admin ? "admin" : "user");
    const isAdminRole = Boolean(req.admin) || userRole === "admin" || userRole === "super_admin";

    const notification = await Notification.findById(id);

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: "Notification not found",
      });
    }

    const isOwner = notification.recipient && userId && notification.recipient.toString() === userId.toString();
    const isAdminNotification = isAdminRole && notification.recipientRole === "admin";
    if (!isOwner && !isAdminNotification) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized to delete this notification",
      });
    }

    await Notification.findByIdAndDelete(id);

    res.status(200).json({
      success: true,
      message: "Notification deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to delete notification",
      error: error.message,
    });
  }
};
