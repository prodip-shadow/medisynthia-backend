import mongoose from "mongoose";
import Chat from "../models/chatModel.js";
import { Admin } from "../models/adminModel.js";
import { createNotificationHelper } from "../controllers/notificationController.js";

const isAllowedRecipientForUser = async (receiverId) => {
  const target = receiverId?.toString();
  if (!target) return false;
  if (target === "admin") return true;
  if (!mongoose.Types.ObjectId.isValid(target)) return false;
  const adminExists = await Admin.exists({ _id: target });
  return Boolean(adminExists);
};

let globalIO = null;

export const getIO = () => globalIO;

// Helper to broadcast live notification via Socket.IO
export const broadcastLiveNotification = async ({ recipientId, recipientRole = "user", title, message, type = "system", link = "", metadata = null }) => {
  try {
    // 1. Save notification to Database
    const savedNotification = await createNotificationHelper({
      recipient: recipientId,
      recipientRole,
      title,
      message,
      type,
      link,
      metadata,
    });

    if (!globalIO) return savedNotification;

    const payload = {
      notification: savedNotification,
      title,
      message,
      type,
      link,
      metadata,
      createdAt: savedNotification ? savedNotification.createdAt : new Date(),
    };

    // 2. Emit live socket event to target recipient/room
    if (recipientId) {
      globalIO.to(recipientId.toString()).emit("receiveLiveNotification", payload);
    } else if (recipientRole === "admin") {
      globalIO.to("admin").emit("receiveLiveNotification", payload);
    } else {
      globalIO.emit("receiveLiveNotification", payload); // Broadcast to all
    }

    return savedNotification;
  } catch (error) {
    console.error("Error broadcasting live notification:", error);
    return null;
  }
};

const setupChatHandlers = (io) => {
  globalIO = io;

  io.on("connection", (socket) => {
    if (!socket.user || !socket.user.id) {
      socket.disconnect(true);
      return;
    }

    // Automatically join authenticated user's own room (and 'admin' if admin)
    socket.join(socket.user.id.toString());
    if (socket.user.type === "admin") {
      socket.join("admin");
    }

    // Handle errors
    socket.on("error", (error) => {
      console.error("Socket error:", error);
    });

    // User joins their personal channel (authorized only)
    socket.on("joinUser", (userId) => {
      if (!userId) return;
      const requestedRoom = userId.toString();

      if (requestedRoom === "admin" || requestedRoom === "super_admin") {
        if (socket.user.type !== "admin") {
          socket.emit("error", { message: "Unauthorized room access" });
          return;
        }
        socket.join("admin");
        return;
      }

      if (socket.user.type === "admin" || socket.user.id.toString() === requestedRoom) {
        socket.join(requestedRoom);
      } else {
        socket.emit("error", { message: "Unauthorized room access" });
      }
    });

    // Handle live custom notification event from client (admin only)
    socket.on("sendLiveNotification", async (data) => {
      try {
        if (socket.user.type !== "admin") {
          socket.emit("error", { message: "Unauthorized: admin access required" });
          return;
        }
        const { recipientId, recipientRole, title, message, type, link, metadata } = data || {};
        await broadcastLiveNotification({
          recipientId,
          recipientRole,
          title,
          message,
          type,
          link,
          metadata,
        });
      } catch (err) {
        console.error("Socket live notification error:", err);
      }
    });

    // Send direct message to a specific user
    socket.on("sendDirectMessage", async (data) => {
      try {
        const senderId = socket.user.id.toString();
        const senderType = socket.user.type === "admin" ? "admin" : "user";
        const { receiverId, message } = data || {};

        if (!receiverId) {
          return;
        }

        if (senderType !== "admin") {
          const allowed = await isAllowedRecipientForUser(receiverId);
          if (!allowed) {
            socket.emit("error", { message: "Unauthorized: users can only message support admins" });
            return;
          }
        }

        if (!message || typeof message !== "string" || !message.trim()) {
          socket.emit("error", { message: "Message content is required" });
          return;
        }

        // Save message to database
        const chatMessage = new Chat({
          senderId,
          receiverId: receiverId.toString(),
          message,
          senderType,
          timestamp: new Date()
        });

        await chatMessage.save();

        const payload = {
          _id: chatMessage._id,
          senderId,
          receiverId: receiverId.toString(),
          message,
          senderType,
          timestamp: chatMessage.timestamp
        };

        // Emit to the receiver (when receiverId is 'admin', this emits once to the 'admin' room)
        io.to(receiverId.toString()).emit("receiveDirectMessage", payload);

        // Also send back to sender for confirmation
        socket.emit("messageSent", payload);

      } catch (error) {
        console.error("Error sending message:", error);
        socket.emit("error", { message: "Failed to send message" });
      }
    });

    // Handle file messages (for already uploaded files)
    socket.on("sendFileMessage", async (data) => {
      try {
        const senderId = socket.user.id.toString();
        const senderType = socket.user.type === "admin" ? "admin" : "user";
        const { receiverId, fileUrl, fileName, fileSize, fileType, message } = data || {};

        if (!receiverId || !fileUrl) {
          socket.emit("error", { message: "Receiver and file URL are required" });
          return;
        }

        if (senderType !== "admin") {
          const allowed = await isAllowedRecipientForUser(receiverId);
          if (!allowed) {
            socket.emit("error", { message: "Unauthorized: users can only message support admins" });
            return;
          }
        }

        const hasUploadedFile = await Chat.exists({ fileUrl: String(fileUrl), senderId });
        if (!hasUploadedFile) {
          socket.emit("error", { message: "Unauthorized: file was not uploaded by sender" });
          return;
        }

        // Save file message to database
        const chatMessage = new Chat({
          senderId,
          receiverId: receiverId.toString(),
          message: message || '',
          fileUrl,
          fileName,
          fileSize,
          fileType,
          senderType,
          timestamp: new Date()
        });

        await chatMessage.save();

        const payload = {
          _id: chatMessage._id,
          senderId,
          receiverId: receiverId.toString(),
          message: chatMessage.message,
          fileUrl: chatMessage.fileUrl,
          fileName: chatMessage.fileName,
          fileSize: chatMessage.fileSize,
          fileType: chatMessage.fileType,
          senderType,
          timestamp: chatMessage.timestamp
        };

        // Emit to the receiver (when receiverId is 'admin', this emits once to the 'admin' room)
        io.to(receiverId.toString()).emit("receiveDirectMessage", payload);

        // Also send back to sender for confirmation
        socket.emit("messageSent", payload);

      } catch (error) {
        console.error("Error sending file message:", error);
        socket.emit("error", { message: "Failed to send file message" });
      }
    });

    socket.on("disconnect", () => {
    });
  });
};

export default setupChatHandlers;