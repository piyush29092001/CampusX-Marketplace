import { Router } from 'express';
import {
    getProducts,
    getProduct,
    createProduct,
    getMyListings,
    deleteProduct,
    updateProductStatus,
    updateProduct,
} from '../controllers/productController';
import { protect } from '../middleware/auth';

const router = Router();

router.get('/my-listings', protect, getMyListings);

router.route('/').get(getProducts).post(protect, createProduct);

router
    .route('/:id')
    .get(getProduct)
    .put(protect, updateProduct)
    .delete(protect, deleteProduct);

router.put('/:id/status', protect, updateProductStatus);

export default router;
