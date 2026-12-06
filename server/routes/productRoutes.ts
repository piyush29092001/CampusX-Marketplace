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
import { validateBody } from '../middleware/validate';
import { rateLimit } from '../rateLimit/middleware';
import { RULES } from '../rateLimit/rules';
import { createProductBody, updateProductBody, updateProductStatusBody } from '../validation/schemas';

const router = Router();

router.get('/my-listings', protect, getMyListings);

router
    .route('/')
    .get(getProducts)
    .post(protect, rateLimit(RULES.listingUser, 'user'), validateBody(createProductBody), createProduct);

router
    .route('/:id')
    .get(getProduct)
    .put(protect, validateBody(updateProductBody), updateProduct)
    .delete(protect, deleteProduct);

router.put('/:id/status', protect, validateBody(updateProductStatusBody), updateProductStatus);

export default router;
