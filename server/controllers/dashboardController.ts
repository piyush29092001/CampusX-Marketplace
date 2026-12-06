import mongoose from 'mongoose';
import type { RequestHandler } from 'express';
import { authUserId } from '../middleware/auth';
import Product from '../models/Product';
import Message from '../models/Message';
import type { ApiDataBody, ApiErrorBody, DashboardOverview } from '../types/api';

// @desc    Get dashboard metrics for logged in user
// @route   GET /api/dashboard/overview
// @access  Private
export const getOverview: RequestHandler<unknown, ApiDataBody<DashboardOverview> | ApiErrorBody> = async (req, res) => {
    try {
        const userId = authUserId(req);

        const sellerId = new mongoose.Types.ObjectId(userId);
        const activeListingsCount = await Product.countDocuments({ seller: userId, status: 'Available' });
        const itemsSold = await Product.countDocuments({ seller: userId, status: 'Sold' });

        // Aggregate total views.
        // aggregate() does NOT cast types the way find() does, so the id must already be an
        // ObjectId. Matching the string id (the old code) found nothing: totalViews was always 0.
        // TypeScript did not catch this: Mongoose types $match as a loose filter.
        const viewsAggregation = await Product.aggregate<{ totalViews: number }>([
            { $match: { seller: sellerId } },
            { $group: { _id: null, totalViews: { $sum: '$views' } } },
        ]);
        const totalViews = viewsAggregation.length > 0 ? viewsAggregation[0].totalViews : 0;

        // Calculate distinct buyer inquiries (1 buyer + 1 product = 1 inquiry)
        const inquiryAggregation = await Message.aggregate([
            { $match: { receiver: sellerId, productId: { $ne: null } } },
            { $group: { _id: { sender: '$sender', productId: '$productId' } } },
        ]);
        const buyerInquiries = inquiryAggregation.length;

        // Fetch recent transactions (not used in new UI but kept for API stability)
        const recentTransactions = await Product.find({ seller: userId })
            .select('title price status createdAt images')
            .sort('-updatedAt')
            .limit(5);

        return res.status(200).json({
            success: true,
            data: {
                activeListings: activeListingsCount,
                itemsSold,
                totalViews,
                buyerInquiries,
                recentTransactions,
            },
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ success: false, error: 'Server Error loading dashboard' });
    }
};
