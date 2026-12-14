import express from 'express';
import { 
  getProduct,
  getProductById,
  getProductBySlug,
  addProduct,
  updateProduct,
  deleteProduct,
  isAvailable,
  searchProducts,
  getSearchSuggestions,
  updateProductDiscount,
  removeProductDiscount,
  getProductDiscount,
  getProductCount 
} from '../controllers/productController.js';
import { uploadProductImage } from '../config/multerConfig.js';
import { adminAuthentication } from '../middleware/isAuthentication.js';


const router = express.Router();

router.get('/getproduct', getProduct);
router.get('/getall', getProduct);
router.get('/suggestions', getSearchSuggestions);
router.get('/getproduct-admin',adminAuthentication,getProduct);
router.get('/search', searchProducts);
router.get('/slug/:slug', getProductBySlug);
router.get('/getproduct/:id',getProductById);
router.post('/addproduct',adminAuthentication,uploadProductImage.single('file'),addProduct)
router.put('/updateproduct/:id',adminAuthentication,uploadProductImage.single('file'),updateProduct);
router.delete('/deleteproduct/:id',adminAuthentication,deleteProduct);
router.put('/isavailable/:id',adminAuthentication,isAvailable);
router.put('/discount/:id',adminAuthentication,updateProductDiscount);
router.delete('/discount/:id',adminAuthentication,removeProductDiscount);
router.get('/discount/:id',getProductDiscount);

router.get('/count', getProductCount);

export default router;
