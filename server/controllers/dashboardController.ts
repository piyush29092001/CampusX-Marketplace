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

        const activeListingsCount = await Product.countDocuments({ seller: userId, status: 'Available' });

        // Aggregate total views
        // KNOWN BUG (kept for this phase, pinned by tests/dashboard.test.js):
        // aggregate() does not cast types, so the string userId never equals the
        // ObjectId stored in `seller` and totalViews is always 0.
        // TypeScript did NOT catch this: Mongoose types $match as a loose filter.
        const viewsAggregation = await Product.aggregate<{ totalViews: number }>([
            { $match: { seller: userId } },
            { $group: { _id: null, totalViews: { $sum: '$views' } } },
        ]);
        const totalViews = viewsAggregation.length > 0 ? viewsAggregation[0].totalViews : 0;

        // Calculate distinct buyer inquiries (1 buyer + 1 product = 1 inquiry)
        const inquiryAggregation = await Message.aggregate([
            { $match: { receiver: new mongoose.Types.ObjectId(userId), productId: { $ne: null } } },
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
                itemsSold: 0,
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
