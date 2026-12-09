import { Router } from 'express';
import { protect } from '../middleware/auth';
import { rateLimit } from '../rateLimit/middleware';
import { RULES } from '../rateLimit/rules';
import { isCloudinaryEnabled, signUpload } from '../services/cloudinary';

const router = Router();

// POST /api/uploads/signature
// Login required: only CollegeMart users may upload to our Cloudinary account.
// { enabled: false } when Cloudinary is not configured: the client then keeps photos
// as base64, exactly as before (local development, tests).
router.post('/signature', protect, rateLimit(RULES.uploadUser, 'user'), (_req, res) => {
    if (!isCloudinaryEnabled()) return res.json({ success: true, data: { enabled: false } });
    return res.json({ success: true, data: { enabled: true, ...signUpload() } });
});

export default router;
