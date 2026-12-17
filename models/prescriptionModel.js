import mongoose from "mongoose";

const prescriptionSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: false,
        default: null
    },
    isGuest: { type: Boolean, default: false },
    guestPhone: { type: String, default: null },
    usedByOrderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order", default: null },
    notes: { type: String },
    status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending' },
    prescriptionUrl:{type:String},
    dateIssued: { type: Date, default: Date.now }
});

export const Prescription = mongoose.model("Prescription", prescriptionSchema);
