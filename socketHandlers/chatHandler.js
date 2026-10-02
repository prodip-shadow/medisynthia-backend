import Chat from "../models/chatModel.js";
import { createNotificationHelper } from "../controllers/notificationController.js";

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
    // Handle errors
    socket.on("error", (error) => {
      console.error("Socket error:", error);
    });

    // User joins their personal channel
    socket.on("joinUser", (userId) => {
      if (userId) {
        socket.join(userId.toString());

        // If this is an admin joining, also join the 'admin' room for receiving messages & notifications
        if (userId === 'admin' || userId === 'super_admin') {
          socket.join('admin');
        }
      }
    });

    // Handle live custom notification event from client
    socket.on("sendLiveNotification", async (data) => {
      try {
        const { recipientId, recipientRole, title, message, type, link, metadata } = data;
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
        const { senderId, receiverId, message, senderType } = data;
        
        if (!senderId || !receiverId) {
          return;
        }

        if (!message) {
          socket.emit("error", { message: "Message content is required" });
          return;
        }

        // Save message to database
        const chatMessage = new Chat({
          senderId,
          receiverId,
          message,
          senderType: senderType || 'user',
          timestamp: new Date()
        });

        await chatMessage.save();

        // Emit to the receiver
        io.to(receiverId.toString()).emit("receiveDirectMessage", {
          _id: chatMessage._id,
          senderId,
          receiverId,
          message,
          senderType,
          timestamp: chatMessage.timestamp
        });

        // Also emit to admin channel if message is being sent to "admin"
        if (receiverId === 'admin') {
          io.to('admin').emit("receiveDirectMessage", {
            _id: chatMessage._id,
            senderId,
            receiverId,
            message,
            senderType,
            timestamp: chatMessage.timestamp
          });
        }

        // Also send back to sender for confirmation
        socket.emit("messageSent", {
          _id: chatMessage._id,
          senderId,
          receiverId,
          message,
          senderType,
          timestamp: chatMessage.timestamp
        });

      } catch (error) {
        console.error("Error sending message:", error);
        socket.emit("error", { message: "Failed to send message" });
      }
    });

    // Handle file messages (for already uploaded files)
    socket.on("sendFileMessage", async (data) => {
      try {
        const { senderId, receiverId, fileUrl, fileName, fileSize, fileType, senderType, message } = data;
        
        if (!senderId || !receiverId || !fileUrl) {
          socket.emit("error", { message: "Sender, receiver and file URL are required" });
          return;
        }

        // Save file message to database
        const chatMessage = new Chat({
          senderId,
          receiverId,
          message: message || '',
          fileUrl,
          fileName,
          fileSize,
          fileType,
          senderType,
          timestamp: new Date()
        });

        await chatMessage.save();

        // Emit to the receiver
        io.to(receiverId.toString()).emit("receiveDirectMessage", {
          _id: chatMessage._id,
          senderId,
          receiverId,
          message: chatMessage.message,
          fileUrl: chatMessage.fileUrl,
          fileName: chatMessage.fileName,
          fileSize: chatMessage.fileSize,
          fileType: chatMessage.fileType,
          senderType,
          timestamp: chatMessage.timestamp
        });

        // Also emit to admin channel if message is being sent to "admin"
        if (receiverId === 'admin') {
          io.to('admin').emit("receiveDirectMessage", {
            _id: chatMessage._id,
            senderId,
            receiverId,
            message: chatMessage.message,
            fileUrl: chatMessage.fileUrl,
            fileName: chatMessage.fileName,
            fileSize: chatMessage.fileSize,
            fileType: chatMessage.fileType,
            senderType,
            timestamp: chatMessage.timestamp
          });
        }

        // Also send back to sender for confirmation
        socket.emit("messageSent", {
          _id: chatMessage._id,
          senderId,
          receiverId,
          message: chatMessage.message,
          fileUrl: chatMessage.fileUrl,
          fileName: chatMessage.fileName,
          fileSize: chatMessage.fileSize,
          fileType: chatMessage.fileType,
          senderType,
          timestamp: chatMessage.timestamp
        });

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