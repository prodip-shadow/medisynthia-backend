import { v2 as cloudinary } from "cloudinary";

export const isCloudinaryConfigured = () => {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
      process.env.CLOUDINARY_API_KEY?.trim() &&
      process.env.CLOUDINARY_API_SECRET?.trim()
  );
};

export const uploadToCloudinary = async (filePath, folder = "medisynthia/chat") => {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME?.trim(),
    api_key: process.env.CLOUDINARY_API_KEY?.trim(),
    api_secret: process.env.CLOUDINARY_API_SECRET?.trim(),
  });

  const result = await cloudinary.uploader.upload(filePath, {
    folder,
    resource_type: "auto",
  });

  return result.secure_url;
};

export default cloudinary;

