import mongoose, { type SortOrder } from 'mongoose';
import { notifyInBackground } from '../services/alerts';
import type { RequestHandler } from 'express';
import Product, { type IProduct, type ProductCategory, type ProductCondition } from '../models/Product';
import Message from '../models/Message';
import { authUser, authUserId, verifyToken } from '../middleware/auth';
import { deleteImages } from '../services/cloudinary';
import type { ApiDataBody, ApiErrorBody, PaginatedBody, Pagination } from '../types/api';
import { asString, paginationOf, parseOptionalPaging, parsePaging, type PagingQuery } from '../utils/pagination';
import type { CreateProductBody, UpdateProductBody, UpdateProductStatusBody } from '../validation/schemas';

type IdParams = { id: string };
type DataResponse<T = unknown> = ApiDataBody<T> | ApiErrorBody;

interface ProductListQuery {
    keyword?: string;
    category?: string;
    subcategory?: string;
    condition?: string;
    college?: string;
    page?: string;
    limit?: string;
    sort?: string;
}


// @desc    Get all products (with filters & pagination)
// @route   GET /api/products
// @access  Public
export const getProducts: RequestHandler<unknown, PaginatedBody<unknown> | ApiErrorBody, unknown, ProductListQuery> = async (
    req,
    res
) => {
    try {
        const keyword = asString(req.query.keyword);
        const category = asString(req.query.category);
        const subcategory = asString(req.query.subcategory);
        const condition = asString(req.query.condition);
        const college = asString(req.query.college);
        const sort = asString(req.query.sort);
        // Clamp paging input: ?limit=100000 used to load the whole collection in one response.
        const { page, limit } = parsePaging(req.query);

        const query: mongoose.QueryFilter<IProduct> = { status: 'Available' };

        if (keyword) {
            query.$text = { $search: keyword };
        }
        // Casts: any string is a valid FILTER value; an unknown category just matches nothing.
        if (category) query.category = category as ProductCategory;
        if (subcategory) query.subcategory = subcategory;
        if (condition) query.condition = condition as ProductCondition;
        if (college) query.college = college; // In a full implementation, you'd match the user's college by default

        // Sorting
        let sortObj: Record<string, SortOrder | { $meta: 'textScore' }> = { createdAt: -1 };
        if (keyword) {
            // Sort by text score if searching
            sortObj = { score: { $meta: 'textScore' } };
        }
        if (sort === 'lowest') sortObj = { price: 1 };
        if (sort === 'highest') sortObj = { price: -1 };

        const products = await Product.paginate(query, {
            page,
            limit,
            sort: sortObj,
            populate: { path: 'seller', select: 'name avatar college isVerified rating' },
        });

        return res.status(200).json({
            success: true,
            data: products.docs,
            pagination: {
                total: products.totalDocs,
                limit: products.limit,
                page: products.page,
                pages: products.totalPages,
            },
        });
    } catch {
        return res.status(400).json({ success: false, error: 'Failed to fetch products' });
    }
};

// @desc    Get single product
// @route   GET /api/products/:id
// @access  Public
export const getProduct: RequestHandler<IdParams, DataResponse> = async (req, res) => {
    try {
        const product = await Product.findById(req.params.id).populate<{ seller: { _id: mongoose.Types.ObjectId } | null }>(
            'seller',
            'name avatar rating isVerified completedTransactions college'
        );

        if (!product) {
            return res.status(404).json({ success: false, error: 'Product not found' });
        }

        // Increment views unless the requester is the seller (we attempt to verify auth loosely here)
        // If the request isn't authenticated, we can't reliably know, so we increment.
        const headerToken = req.headers.authorization;
        let isOwner = false;
        if (headerToken && headerToken.startsWith('Bearer')) {
            try {
                const decoded = verifyToken(headerToken.split(' ')[1]);
                // TS caught: after populate, `seller` is null when the seller's account was
                // deleted. The old `product.seller._id` threw here (silently swallowed).
                if (product.seller && decoded.id === product.seller._id.toString()) {
                    isOwner = true;
                }
            } catch {
                // invalid token: treat as a visitor
            }
        }

        if (!isOwner) {
            await Product.updateOne({ _id: product._id }, { $inc: { views: 1 } });
            product.views += 1;
        }

        return res.status(200).json({ success: true, data: product });
    } catch (error) {
        console.error('GET Product Error:', error);
        if (error instanceof mongoose.Error.CastError) {
            return res.status(400).json({ success: false, error: 'PRODUCT_NOT_FOUND' });
        }
        return res.status(500).json({ success: false, error: 'SERVER_ERROR' });
    }
};

/** Fields a seller may set when creating or editing a listing. */
const EDITABLE_FIELDS = [
    'title',
    'price',
    'description',
    'condition',
    'category',
    'subcategory',
    'tags',
    'searchKeywords',
    'images',
] as const satisfies readonly (keyof UpdateProductBody & keyof IProduct)[];

// @desc    Create new product
// @route   POST /api/products
// @access  Private
export const createProduct: RequestHandler<unknown, DataResponse, CreateProductBody> = async (req, res) => {
    try {
        const user = authUser(req);

        // Only listing fields the seller may set. Before, the whole body was saved, so a
        // client could set views, status or the AI price estimate on their own listing.
        const fields: Record<string, unknown> = {};
        EDITABLE_FIELDS.forEach((field) => {
            if (req.body[field] !== undefined) fields[field] = req.body[field];
        });

        // Mongoose casts numeric strings ("900") and validates enums.
        const product = await Product.create({
            ...fields,
            seller: user._id,
            // Always the seller's own college: a listing cannot claim another campus.
            college: user.college || 'Not Specified',
        });

        // Wanted alerts: email matching users after the response (never delays or fails this request).
        void notifyInBackground(product);

        return res.status(201).json({ success: true, data: product });
    } catch (error) {
        console.error('CREATE API ERROR:', error);
        return res
            .status(400)
            .json({ success: false, error: (error instanceof Error && error.message) || 'Could not create product' });
    }
};

// @desc    Get logged in user's products
// @route   GET /api/products/my-listings
// @access  Private
export const getMyListings: RequestHandler<
    unknown,
    DataResponse | (ApiDataBody<unknown> & { pagination: Pagination }),
    unknown,
    PagingQuery
> = async (req, res) => {
    try {
        const userId = authUserId(req);
        // Opt-in: without ?page/?limit every listing is returned, exactly as before.
        const paging = parseOptionalPaging(req.query);

        let query = Product.find({ seller: userId }).sort('-createdAt');
        if (paging) query = query.skip(paging.skip).limit(paging.limit);
        const [products, total] = await Promise.all([
            query.lean(),
            paging ? Product.countDocuments({ seller: userId }) : Promise.resolve(0),
        ]);

        // Only count inquiries for the listings in this response (same numbers, less work).
        const inquiriesAggr = await Message.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
            {
                $match: {
                    receiver: new mongoose.Types.ObjectId(userId),
                    productId: { $in: products.map((p) => p._id) }, // ObjectIds: aggregate() does not cast
                },
            },
            { $group: { _id: { sender: '$sender', productId: '$productId' } } },
            { $group: { _id: '$_id.productId', count: { $sum: 1 } } },
        ]);

        const inquiryMap: Record<string, number> = {};
        inquiriesAggr.forEach((agg) => {
            inquiryMap[agg._id.toString()] = agg.count;
        });

        const productsWithInquiries = products.map((p) => ({
            ...p,
            inquiries: inquiryMap[p._id.toString()] || 0,
        }));

        if (paging) {
            return res
                .status(200)
                .json({ success: true, data: productsWithInquiries, pagination: paginationOf(paging, total) });
        }
        return res.status(200).json({ success: true, data: productsWithInquiries });
    } catch (error) {
        console.error('getMyListings Error:', error);
        return res.status(500).json({ success: false, error: 'Failed to fetch your listings' });
    }
};

// @desc    Update a product (Edit Listing)
// @route   PUT /api/products/:id
// @access  Private
export const updateProduct: RequestHandler<IdParams, DataResponse, UpdateProductBody> = async (req, res) => {
    try {
        const product = await Product.findById(req.params.id);
        if (!product) {
            return res.status(404).json({ success: false, error: 'Product not found' });
        }

        // Ownership check
        if (product.seller.toString() !== authUserId(req)) {
            return res.status(403).json({ success: false, error: 'You are not authorized to edit this listing.' });
        }

        const previousImages = [...product.images];

        EDITABLE_FIELDS.forEach((field) => {
            const value = req.body[field];
            if (value !== undefined) {
                // Mongoose validates/casts each value on save (e.g. enum, numeric strings).
                product.set(field, value);
            }
        });

        await product.save();
        // Photos the seller removed are deleted from Cloudinary (only our own; best effort).
        await deleteImages(previousImages.filter((url) => !product.images.includes(url)));
        return res.status(200).json({ success: true, data: product });
    } catch (error) {
        console.error('UPDATE API ERROR:', error);
        return res
            .status(400)
            .json({ success: false, error: (error instanceof Error && error.message) || 'Failed to update product' });
    }
};

// @desc    Delete a product
// @route   DELETE /api/products/:id
// @access  Private
export const deleteProduct: RequestHandler<IdParams, DataResponse> = async (req, res) => {
    try {
        const product = await Product.findById(req.params.id);
        if (!product) {
            return res.status(404).json({ success: false, error: 'Product not found' });
        }
        if (product.seller.toString() !== authUserId(req)) {
            return res.status(403).json({ success: false, error: 'User not authorized to delete this product' });
        }
        await product.deleteOne();
        await deleteImages(product.images);
        return res.status(200).json({ success: true, data: {} });
    } catch {
        return res.status(500).json({ success: false, error: 'Failed to delete product' });
    }
};

// @desc    Change product status
// @route   PUT /api/products/:id/status
// @access  Private
export const updateProductStatus: RequestHandler<IdParams, DataResponse, UpdateProductStatusBody> = async (req, res) => {
    try {
        const product = await Product.findById(req.params.id);
        if (!product) return res.status(404).json({ success: false, error: 'Product not found' });
        if (product.seller.toString() !== authUserId(req)) return res.status(403).json({ success: false, error: 'Not authorized' });

        // An invalid status fails Mongoose validation on save (500, known behaviour).
        product.set('status', req.body.status || product.status);
        await product.save();
        return res.status(200).json({ success: true, data: product });
    } catch {
        return res.status(500).json({ success: false, error: 'Failed to update status' });
    }
};
