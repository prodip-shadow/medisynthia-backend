import mongoose from "mongoose";

const connectionDB = async()=>{
    try {
        const conn = await mongoose.connect(process.env.DB_URL, {
            serverSelectionTimeoutMS: 10000, // 10 seconds timeout
        });
        console.log(`MongoDB Connected: ${conn.connection.host}`);
        return conn;
    } catch (error) {
        console.error("MongoDB connection error:", error.message);
        throw error;
    } 
}

export default connectionDB;