import { Router } from 'express';
import { analyzeProductListing } from '../controllers/listingAIController';
import { protect } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { rateLimit } from '../rateLimit/middleware';
import { RULES } from '../rateLimit/rules';
import { analyzeListingBody } from '../validation/schemas';

const router = Router();

// POST /api/ai/analyze-listing
// Login required and limited per user: every call costs OpenRouter quota.
router.post('/analyze-listing', protect, rateLimit(RULES.aiUser, 'user'), validateBody(analyzeListingBody), analyzeProductListing);

export default router;
