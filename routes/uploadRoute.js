import express from "express";
import fs from "fs";
import path from "path";
import mongoose from "mongoose";
import { fileURLToPath } from "url";
import upload from "../middleware/upload.js";
import Chat from "../models/chatModel.js";
import { Admin } from "../models/adminModel.js";
import { getIO } from "../socketHandlers/chatHandler.js";
import { isCloudinaryConfigured, uploadToCloudinary } from "../config/cloudinary.js";
import { userOrAdminAuthentication } from "../middleware/isAuthentication.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CHAT_DIR = path.resolve(__dirname, "../chat");

const router = express.Router();

// Handle file uploads (authenticated users or admins only)
router.post("/", userOrAdminAuthentication, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const isAdmin = Boolean(req.admin) || ['admin', 'super_admin'].includes(req.user?.role);
    const senderId = (req.admin || req.user?._id || req.user?.id)?.toString();
    const senderType = isAdmin ? "admin" : "user";
    const { receiverId, message } = req.body;

    if (!senderId || !receiverId) {
      // Clean up the uploaded file if validation fails
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(400).json({ error: "Receiver ID is required" });
    }

    if (!isAdmin) {
      const target = receiverId.toString();
      const isAllowedAdmin =
        target === "admin" ||
        (mongoose.Types.ObjectId.isValid(target) && Boolean(await Admin.exists({ _id: target })));
      if (!isAllowedAdmin) {
        if (req.file && fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
        return res.status(403).json({ error: "Unauthorized: users can only message support admins" });
      }
    }

    let fileUrl = `/chat/${req.file.filename}`;
    if (isCloudinaryConfigured()) {
      // Upload file to Cloudinary and remove temporary local file
      fileUrl = await uploadToCloudinary(req.file.path, "medisynthia/chat");
      if (req.file && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
    }

    // Save URL in database
    const chatMessage = new Chat({
      senderId,
      receiverId,
      message: message || '', // Optional text message with file
      fileUrl,
      fileName: req.file.originalname,
      fileSize: req.file.size,
      fileType: req.file.mimetype,
      senderType,
      timestamp: new Date()
    });

    await chatMessage.save();

    const payload = {
      _id: chatMessage._id,
      senderId,
      receiverId,
      message: chatMessage.message,
      fileUrl: chatMessage.fileUrl,
      fileName: chatMessage.fileName,
      fileSize: chatMessage.fileSize,
      fileType: chatMessage.fileType,
      senderType,
      timestamp: chatMessage.timestamp,
      read: false,
    };

    // Emit live socket event to receiver and admin room
    const io = getIO();
    if (io) {
      io.to(receiverId.toString()).emit("receiveDirectMessage", payload);
      if (senderType === "user") {
        io.to("admin").emit("receiveDirectMessage", payload);
      }
    }

    res.json({
      success: true,
      message: "File uploaded successfully",
      data: payload,
    });
  } catch (error) {
    console.error("Error uploading file:", error);
    
    // Clean up the uploaded file if error occurs
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    
    res.status(500).json({ 
      success: false,
      error: "Internal server error" 
    });
  }
});

// Get file by filename (authenticated & authorized)
router.get("/:filename", userOrAdminAuthentication, async (req, res) => {
  try {
    const safeFilename = path.basename(req.params.filename || "");
    if (!safeFilename || safeFilename === "." || safeFilename === "..") {
      return res.status(400).json({ error: "Invalid filename" });
    }

    const resolvedPath = path.resolve(CHAT_DIR, safeFilename);
    if (!resolvedPath.startsWith(CHAT_DIR + path.sep)) {
      return res.status(403).json({ error: "Access denied" });
    }

    const isAdmin = Boolean(req.admin) || ['admin', 'super_admin'].includes(req.user?.role);
    const requesterId = (req.user?._id || req.user?.id)?.toString();
    if (!isAdmin) {
      const chatRecord = await Chat.findOne({ fileUrl: `/chat/${safeFilename}` }).lean();
      if (!chatRecord || (chatRecord.senderId !== requesterId && chatRecord.receiverId !== requesterId)) {
        return res.status(403).json({ error: "Access denied" });
      }
    }

    if (fs.existsSync(resolvedPath)) {
      res.sendFile(resolvedPath);
    } else {
      res.status(404).json({ error: "File not found" });
    }
  } catch (error) {
    console.error("Error serving file:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;