import mongoose from "mongoose";

const adminSchema = new mongoose.Schema({
    username: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    phone:{type:String,required:true},
    isVerified: { type: Boolean, default: false },
    isLoggedIn: { type: Boolean, default: false },
    isBlocked:{type:Boolean,default:false},
    role: { type: String, enum: ['admin', 'super_admin'], default: 'admin' },
    token: { type: String, default: null },
    otp: { type: String, default: null },
    otpExpired: { type: Date, default: null },
    resetPasswordToken: { type: String, default: null },
    resetPasswordExpires: { type: Date, default: null },
    deleteOtp: { type: String, default: null },
    deleteOtpExpired: { type: Date, default: null },
}, { timestamps: true });

export const Admin = mongoose.model("Admin", adminSchema);