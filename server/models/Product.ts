import { Schema, model, type HydratedDocument, type PaginateModel, type Types } from 'mongoose';
import mongoosePaginate from 'mongoose-paginate-v2';

export const PRODUCT_CATEGORIES = ['ELECTRONICS', 'STUDY & ACADEMICS', 'VEHICLES & MOBILITY', 'HOSTEL & LIVING'] as const;
export const PRODUCT_CONDITIONS = ['Like New', 'Good', 'Fair', 'Poor'] as const;
export const PRODUCT_STATUSES = ['Available', 'Sold', 'Draft'] as const;

export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];
export type ProductCondition = (typeof PRODUCT_CONDITIONS)[number];
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export interface IProduct {
    title: string;
    description: string;
    price: number;
    category: ProductCategory;
    subcategory?: string;
    tags: string[];
    searchKeywords: string[];
    condition: ProductCondition;
    images: string[];
    seller: Types.ObjectId;
    college: string;
    status: ProductStatus;
    views: number;
    aiEstimatedPrice?: {
        min?: number;
        max?: number;
        recommended?: number;
        reasoning?: string;
    };
    aiConditionAnalysis?: string;
    createdAt: Date;
    updatedAt: Date;
}

export type ProductDocument = HydratedDocument<IProduct>;

function arrayLimit(val: string[]): boolean {
    return val.length > 0 && val.length <= 5;
}

const productSchema = new Schema<IProduct>(
    {
        title: {
            type: String,
            required: [true, 'Please add a title'],
            trim: true,
            maxlength: [100, 'Title cannot be more than 100 characters'],
        },
        description: {
            type: String,
            required: [true, 'Please add a description'],
        },
        price: {
            type: Number,
            required: [true, 'Please add a price'],
        },
        category: {
            type: String,
            required: [true, 'Please select a category'],
            enum: PRODUCT_CATEGORIES,
        },
        subcategory: {
            type: String,
        },
        tags: {
            type: [String],
            default: [],
        },
        searchKeywords: {
            type: [String],
            default: [],
        },
        condition: {
            type: String,
            required: [true, 'Please select the condition'],
            enum: PRODUCT_CONDITIONS,
        },
        images: {
            type: [String],
            required: true,
            validate: [arrayLimit, 'You need at least one image and max 5 images'],
        },
        seller: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        college: {
            type: String,
            required: true,
        },
        status: {
            type: String,
            enum: PRODUCT_STATUSES,
            default: 'Available',
        },
        views: {
            type: Number,
            default: 0,
        },
        aiEstimatedPrice: {
            min: Number,
            max: Number,
            recommended: Number,
            reasoning: String,
        },
        aiConditionAnalysis: {
            type: String,
        },
    },
    {
        timestamps: true,
    }
);

// Indexes (see scripts/benchmark.js for before/after numbers).
// Order inside a compound index follows the ESR rule: Equality fields first (status,
// category, seller), then the Sort field (createdAt), so MongoDB reads rows already in order
// and stops after `limit` instead of sorting the whole collection.
// Home/search feed: available listings, newest first.
productSchema.index({ status: 1, createdAt: -1 });
// Category pages.
productSchema.index({ status: 1, category: 1, createdAt: -1 });
// My Listings and the dashboard (seller + optional status).
productSchema.index({ seller: 1, createdAt: -1 });

// Text index for optimized, normalized searches
productSchema.index(
    {
        title: 'text',
        description: 'text',
        category: 'text',
        subcategory: 'text',
        tags: 'text',
        searchKeywords: 'text',
    },
    {
        weights: {
            title: 10,
            category: 8,
            subcategory: 8,
            searchKeywords: 6,
            tags: 5,
            description: 1,
        },
        name: 'TextSearchIndex',
    }
);

productSchema.plugin(mongoosePaginate);

const Product = model<IProduct, PaginateModel<IProduct>>('Product', productSchema);

export default Product;
