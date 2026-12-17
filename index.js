import dns from "node:dns";
try {
  dns.setDefaultResultOrder("ipv4first");
} catch (e) {}

import express from "express";
import dotenv from "dotenv";
import { createServer } from "http";
import { Server } from "socket.io";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import connectionDB from "./config/dbConnection.js";
import uploadRoute from './routes/uploadRoute.js';
import cors from "cors";
import { User } from "./models/userModel.js";
import { Admin } from "./models/adminModel.js";
import { isTokenBlacklisted } from "./utils/tokenBlacklist.js";
import { parseCookies } from "./utils/cookieHelper.js";

// Import routes
import userRoute from './routes/userRoute.js';
import productRoute from './routes/productRoute.js';
import adminRoute from './routes/adminRoute.js';
import addRoute from './routes/addRoute.js';
import cartRoute from './routes/cartRoute.js';
import orderRoute from './routes/orderRoute.js';
import prescriptionRoute from './routes/prescriptionRoute.js';
import category from './routes/categoryRoute.js';
import subcategory from './routes/subCategoryRoute.js';
import chatRoute from './routes/chatRoute.js';
import contactRoute from './routes/contactRoute.js';
import supplierRoute from './routes/supplierRoute.js';
import genericRoute from './routes/genericRoute.js';
import couponRoute from './routes/couponRoute.js';
import notificationRoute from './routes/notificationRoute.js';
import retailerRoute from './routes/retailerRoute.js';
import medicineApplicationRoute from './routes/medicineApplicationRoute.js';
import storeOwnerProductRoute from './routes/storeOwnerProductRoute.js';
import recommendationRoute from './routes/recommendationRoute.js';
import userLoyaltyRoute from './routes/userLoyaltyRoute.js';
import requisitionRoute from './routes/requisitionRoute.js';
import paymentRoute from './routes/paymentRoute.js';

// Import socket handler
import setupChatHandlers from "./socketHandlers/chatHandler.js";

dotenv.config();
const PORT = process.env.PORT || 3000;

// Parse CORS origins from environment variables
const corsOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map(url => url.trim()).filter(Boolean)
  : [];

const allowedOrigins = corsOrigins.length > 0
  ? corsOrigins
  : (process.env.NODE_ENV === 'production' ? [] : ['http://localhost:3000', 'http://localhost:5173']);

const corsOriginCheck = (origin, callback) => {
  // Allow requests with no origin (e.g., mobile apps, curl, server-to-server)
  if (!origin) return callback(null, true);
  if (allowedOrigins.includes(origin)) {
    return callback(null, true);
  }
  return callback(new Error('Not allowed by CORS'));
};

// Express app
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Security headers middleware
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// CORS Configuration
const corsOptions = {
  origin: corsOriginCheck,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD'],
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
};

app.use(cors(corsOptions));
// Body parsing with explicit size limits
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

app.use('/upload', uploadRoute);

// Serve only public catalog upload folders (never prescriptions or chat)
app.use("/uploads/products", express.static("uploads/products"));
app.use("/uploads/category", express.static("uploads/category"));
app.use("/uploads/subCategory", express.static("uploads/subCategory"));
app.use("/uploads/suppliers", express.static("uploads/suppliers"));
app.use("/uploads/carousel", express.static("uploads/carousel"));

// Health check endpoint
app.get('/health', (req, res) => {
  const dbStatus = mongoose.connection.readyState === 1 ? 'connected' : 'disconnected';
  res.status(200).json({
    status: 'ok',
    database: dbStatus,
    timestamp: new Date().toISOString()
  });
});

// Routes
app.use('/user', userRoute);
app.use('/product', productRoute);
app.use('/admin', adminRoute);
app.use('/banneradd', addRoute);
app.use('/cart', cartRoute);
app.use('/order', orderRoute);
app.use('/prescription', prescriptionRoute);
app.use('/category', category);
app.use('/subcategory', subcategory);
app.use('/supplier', supplierRoute);
app.use('/generic', genericRoute);
app.use('/api/chat', chatRoute);
app.use('/coupon', couponRoute);
app.use('/notification', notificationRoute);
app.use('/retailer', retailerRoute);
app.use('/api/retailer', retailerRoute);
app.use('/medicine-application', medicineApplicationRoute);
app.use('/api/medicine-application', medicineApplicationRoute);
app.use('/store-owner-product', storeOwnerProductRoute);
app.use('/api/store-owner-product', storeOwnerProductRoute);
app.use('/recommendation', recommendationRoute);
app.use('/loyalty', userLoyaltyRoute);
app.use('/user-loyalty', userLoyaltyRoute);
app.use('/requisition', requisitionRoute);
app.use('/api/requisition', requisitionRoute);
app.use('/payment', paymentRoute);
app.use('/api/payment', paymentRoute);
app.use('/', contactRoute);

// 404 handler (must come before global error handler)
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found',
    path: req.path
  });
});

// Global error handling middleware
app.use((err, req, res, next) => {
  console.error('Unhandled Error:', err);

  const status = err.status || err.statusCode || 500;
  const isProd = process.env.NODE_ENV === 'production';

  res.status(status).json({
    success: false,
    message: isProd && status >= 500 ? 'Internal Server Error' : (err.message || 'Internal Server Error'),
    error: process.env.NODE_ENV === 'development' ? err.stack : undefined
  });
});

// HTTP server
const httpServer = createServer(app);
// Socket.IO server with CORS allowlist and JWT authentication
const io = new Server(httpServer, {
  cors: {
    origin: corsOriginCheck,
    methods: ['GET', 'POST'],
    credentials: true
  },
});

io.use(async (socket, next) => {
  try {
    const authHeader = socket.handshake.auth?.token || socket.handshake.headers?.authorization;
    const cookies = parseCookies(socket.handshake.headers?.cookie);
    const cookieToken = cookies.adminAccessToken || cookies.userAccessToken;

    let token = null;
    if (authHeader && typeof authHeader === "string") {
      token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : authHeader.trim();
    } else if (cookieToken && typeof cookieToken === "string") {
      token = cookieToken.trim();
    }

    if (!token || token === "null" || token === "undefined") {
      return next(new Error("Authentication required"));
    }

    const blacklisted = await isTokenBlacklisted(token);
    if (blacklisted) {
      return next(new Error("Token has been revoked"));
    }

    const decoded = jwt.verify(token, process.env.SECRET_KEY);
    if (!decoded?.id) {
      return next(new Error("Invalid token"));
    }

    let account = null;
    let isAdmin = false;

    if (decoded.tokenType !== "user") {
      account = await Admin.findById(decoded.id);
      if (account) {
        isAdmin = true;
      }
    }

    if (!account && decoded.tokenType !== "admin") {
      account = await User.findById(decoded.id);
    }

    if (!account || account.isBlocked) {
      return next(new Error("Authentication failed"));
    }

    socket.user = {
      id: account._id.toString(),
      role: isAdmin ? (account.role || "admin") : (account.role || "user"),
      type: isAdmin ? "admin" : "user",
    };

    return next();
  } catch (err) {
    return next(new Error("Authentication failed"));
  }
});

// Setup chat handlers
setupChatHandlers(io);

// Connect to database and start server
connectionDB()
  .then((conn) => {
    if (conn || mongoose.connection.readyState === 1) {
      httpServer.listen(PORT, () => {
        console.log(`🚀 Server is running on port ${PORT}`);
      });
    }

  })
  .catch((err) => {
    console.error("Database connection failed:", err.message);

    process.exit(1);
  });

const gracefulShutdown = (signal) => {
  console.log(`${signal} received. Shutting down gracefully...`);
  httpServer.close(async () => {
    try {
      await mongoose.connection.close();
    } catch (err) {
      console.error("Error closing MongoDB connection:", err.message);
    }
    process.exit(0);
  });
};

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));