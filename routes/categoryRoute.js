import express from "express";
import { addCategory, getCategory, deleteCategory, updateCategory, searchCategory, getCategoryBySlug } from "../controllers/categoryControllers.js";
import { uploadCategoryImage } from "../config/categoryImage.js";
import { adminAuthentication } from "../middleware/isAuthentication.js";

const router = express.Router();

const uploadCategoryFields = uploadCategoryImage.fields([
  { name: "image", maxCount: 1 },
  { name: "banner", maxCount: 1 },
]);

router.post("/", adminAuthentication, uploadCategoryFields, addCategory);
router.get("/", getCategory);
router.get("/slug/:slug", getCategoryBySlug);
router.get("/admin/", adminAuthentication, getCategory);
router.delete("/:id", adminAuthentication, deleteCategory);
router.put("/:id", adminAuthentication, uploadCategoryFields, updateCategory);
router.get('/searchcategory', searchCategory);


export default router;
