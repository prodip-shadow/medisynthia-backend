import multer from "multer";
import path from "path";
import fs from "fs"; // <-- import fs to check/create folder
import { fileURLToPath } from "url";
import { dirname } from "path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Product images storage - save to uploads/products/
const productStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        const productDir = path.join(__dirname, "../uploads/products");

        
        if (!fs.existsSync(productDir)) {
            fs.mkdirSync(productDir, { recursive: true });
        }

        cb(null, productDir);
    },
    filename: (req, file, cb) => {
        cb(null, Date.now() + path.extname(file.originalname));
    }
});

const productFileFilter = (req, file, cb) => {
    const allowedExt = [".jpg", ".jpeg", ".png", ".gif", ".webp"];
    const allowedMimeTypes = ["image/jpeg", "image/jpg", "image/png", "image/gif", "image/webp"];
    const ext = path.extname(file.originalname).toLowerCase();

    if (allowedExt.includes(ext) && allowedMimeTypes.includes(file.mimetype)) {
        cb(null, true);
    } else {
        cb(new Error("Only image files (.jpg, .jpeg, .png, .gif, .webp) are allowed"), false);
    }
};

const MAX_IMAGE_SIZE = 5 * 1024 * 1024; // 5MB

// Export for product uploads
export const uploadProductImage = multer({
    storage: productStorage,
    fileFilter: productFileFilter,
    limits: { fileSize: MAX_IMAGE_SIZE }
});

// Profile images storage - save to uploads/profiles/
const profileStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        const profileDir = path.join(__dirname, "../uploads/profiles");
        if (!fs.existsSync(profileDir)) {
            fs.mkdirSync(profileDir, { recursive: true });
        }
        cb(null, profileDir);
    },
    filename: (req, file, cb) => {
        cb(null, Date.now() + path.extname(file.originalname));
    }
});

export const uploadProfileImage = multer({
    storage: profileStorage,
    fileFilter: productFileFilter,
    limits: { fileSize: MAX_IMAGE_SIZE }
});

// Default export for backward compatibility
export const uploads = uploadProductImage;
