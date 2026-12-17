import mongoose from "mongoose";

const notificationSchema = new mongoose.Schema(
  {
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: false, // null or undefined means system-wide broadcast / admin target
    },
    recipientRole: {
      type: String,
      enum: ["user", "admin", "all"],
      default: "user",
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    message: {
      type: String,
      required: true,
      trim: true,
    },
    type: {
      type: String,
      enum: [
        "order_status",
        "prescription_status",
        "delivery_status",
        "new_order",
        "new_requisition",
        "new_retailer",
        "new_prescription",
        "new_medicine_application",
        "new_store_product",
        "payment_received",
        "chat_message",
        "promo",
        "system",
      ],
      default: "system",
    },
    isRead: {
      type: Boolean,
      default: false,
    },
    link: {
      type: String,
      default: "",
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: null, // e.g. { orderId: "ORD123", productId: "..." }
    },
  },
  { timestamps: true }
);

// Index for fast querying user unread notifications
notificationSchema.index({ recipient: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ recipientRole: 1, isRead: 1, createdAt: -1 });

export const Notification = mongoose.model("Notification", notificationSchema);
