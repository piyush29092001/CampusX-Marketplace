import mongoose from 'mongoose';
import type { RequestHandler } from 'express';
import { authUserId } from '../middleware/auth';
import Alert, { MAX_ALERTS_PER_USER } from '../models/Alert';
import type { ApiDataBody, ApiErrorBody } from '../types/api';
import type { CreateAlertBody, UpdateAlertBody } from '../validation/schemas';

type DataResponse<T = unknown> = ApiDataBody<T> | ApiErrorBody;

const PUBLIC_FIELDS = 'keyword category minPrice maxPrice active lastNotifiedAt createdAt';

// @desc    My wanted alerts
// @route   GET /api/alerts
// @access  Private
export const getMyAlerts: RequestHandler<unknown, DataResponse> = async (req, res) => {
    try {
        const alerts = await Alert.find({ user: authUserId(req) }).select(PUBLIC_FIELDS).sort({ createdAt: -1 }).lean();
        return res.status(200).json({ success: true, data: alerts });
    } catch {
        return res.status(500).json({ success: false, error: 'Failed to fetch alerts' });
    }
};

// @desc    Create a wanted alert
// @route   POST /api/alerts
// @access  Private
export const createAlert: RequestHandler<unknown, DataResponse, CreateAlertBody> = async (req, res) => {
    try {
        const userId = authUserId(req);
        if ((await Alert.countDocuments({ user: userId })) >= MAX_ALERTS_PER_USER) {
            return res
                .status(400)
                .json({ success: false, error: 'ALERT_LIMIT', message: `You can keep up to ${MAX_ALERTS_PER_USER} alerts. Delete one first.` });
        }
        const { keyword, category, minPrice, maxPrice } = req.body;
        const alert = await Alert.create({ user: userId, keyword, category, minPrice, maxPrice });
        const { user: _owner, ...data } = alert.toObject();
        return res.status(201).json({ success: true, data });
    } catch (error) {
        // Mongoose validation (e.g. an unknown category) -> 400 with its message.
        if (error instanceof mongoose.Error.ValidationError) {
            return res.status(400).json({ success: false, error: 'Invalid alert', message: error.message });
        }
        return res.status(500).json({ success: false, error: 'Failed to create alert' });
    }
};

// @desc    Pause or resume one of my alerts
// @route   PATCH /api/alerts/:id
// @access  Private (owner)
export const updateAlert: RequestHandler<{ id: string }, DataResponse, UpdateAlertBody> = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, error: 'Alert not found' });
        // Filtering by owner means another user's alert is simply "not found".
        const alert = await Alert.findOneAndUpdate(
            { _id: req.params.id, user: authUserId(req) },
            { $set: { active: req.body.active } },
            { new: true }
        ).select(PUBLIC_FIELDS);
        if (!alert) return res.status(404).json({ success: false, error: 'Alert not found' });
        return res.status(200).json({ success: true, data: alert });
    } catch {
        return res.status(500).json({ success: false, error: 'Failed to update alert' });
    }
};

// @desc    Delete one of my alerts
// @route   DELETE /api/alerts/:id
// @access  Private (owner)
export const deleteAlert: RequestHandler<{ id: string }, DataResponse> = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ success: false, error: 'Alert not found' });
        const result = await Alert.deleteOne({ _id: req.params.id, user: authUserId(req) });
        if (result.deletedCount === 0) return res.status(404).json({ success: false, error: 'Alert not found' });
        return res.status(200).json({ success: true, data: {} });
    } catch {
        return res.status(500).json({ success: false, error: 'Failed to delete alert' });
    }
};
