import { v2 as cloudinary } from "cloudinary";
import fs from "fs";

export const isCloudinaryConfigured = () => {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
      process.env.CLOUDINARY_API_KEY?.trim() &&
      process.env.CLOUDINARY_API_SECRET?.trim()
  );
};

const configureCloudinary = () => {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME?.trim(),
    api_key: process.env.CLOUDINARY_API_KEY?.trim(),
    api_secret: process.env.CLOUDINARY_API_SECRET?.trim(),
  });
};

export const cleanupLocalFile = (fileOrPath) => {
  const filePath = typeof fileOrPath === "string" ? fileOrPath : fileOrPath?.path;
  if (filePath && fs.existsSync(filePath)) {
    try {
      fs.unlinkSync(filePath);
    } catch (err) {
      console.warn("Failed to remove temp file:", filePath, err.message);
    }
  }
};

export const cleanupLocalFiles = (files = []) => {
  for (const file of files) {
    cleanupLocalFile(file);
  }
};

export const uploadToCloudinary = async (filePath, folder = "medisynthia/chat") => {
  if (!isCloudinaryConfigured()) {
    throw new Error("Cloudinary is not configured in environment variables");
  }
  configureCloudinary();

  const result = await cloudinary.uploader.upload(filePath, {
    folder,
    resource_type: "auto",
  });

  return result.secure_url;
};

export const uploadFileAndCleanup = async (file, folder = "medisynthia", localSubdir = "") => {
  if (!file?.path) {
    throw new Error("No uploaded file path found");
  }

  if (isCloudinaryConfigured()) {
    try {
      return await uploadToCloudinary(file.path, folder);
    } finally {
      cleanupLocalFile(file);
    }
  }

  // Fallback to local uploads/ path when Cloudinary credentials are not set in .env
  const subDir = localSubdir || folder.replace(/^medisynthia\/?/, "");
  return subDir ? `/uploads/${subDir}/${file.filename}` : `/uploads/${file.filename}`;
};

export const deleteFromCloudinary = async (imageUrl) => {
  if (!imageUrl || typeof imageUrl !== "string" || !imageUrl.includes("res.cloudinary.com")) {
    return;
  }
  if (!isCloudinaryConfigured()) return;

  try {
    configureCloudinary();
    // Extract public_id after /upload/(v123456/)?
    const match = imageUrl.match(/\/upload\/(?:v\d+\/)?(.+?)\.[a-zA-Z0-9]+(?:\?.*)?$/);
    if (match?.[1]) {
      await cloudinary.uploader.destroy(match[1], { resource_type: "image" });
    }
  } catch (err) {
    console.warn("Failed to delete old Cloudinary asset:", err.message);
  }
};

export default cloudinary;

