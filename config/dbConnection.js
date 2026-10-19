import mongoose from "mongoose";
import dns from "node:dns";

// Force Node.js to resolve IPv4 addresses first (prevents EAI_AGAIN on NAT64/IPv6 networks)
try {
  dns.setDefaultResultOrder("ipv4first");
} catch (e) {
  // Ignore in environments where not supported
}

// Ensure public DNS resolver fallback to prevent system stub resolver timeouts
try {
  dns.setServers(["8.8.8.8", "1.1.1.1", "8.8.4.4"]);
} catch (e) {
  // Ignore if custom DNS cannot be configured in the container/environment
}

const connectionDB = async (retries = 3) => {
  try {
    const conn = await mongoose.connect(process.env.DB_URL, {
      serverSelectionTimeoutMS: 15000, // 15 seconds timeout
      connectTimeoutMS: 15000,
      family: 4, // Force IPv4 to avoid broken IPv6 lookups
    });
    console.log(`MongoDB Connected: ${conn.connection.host}`);
    return conn;
  } catch (error) {
    console.error("MongoDB connection error:", error.message);
    if (retries > 0) {
      console.log(`Retrying MongoDB connection (${retries} attempts left)...`);
      await new Promise((res) => setTimeout(res, 2000));
      return connectionDB(retries - 1);
    }
    throw error;
  }
};

export default connectionDB;