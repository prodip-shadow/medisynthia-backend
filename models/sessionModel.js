import mongoose from "mongoose";


const sessionSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.ObjectId,
        ref: 'User'
    },
    refreshToken: {
        type: String,
        default: null
    },
    expiresAt: {
        type: Date,
        index: { expires: 0 }
    }
})


export const Session = mongoose.model("Session",sessionSchema)