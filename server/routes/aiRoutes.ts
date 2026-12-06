import { Router } from 'express';
import { analyzeProductListing } from '../controllers/listingAIController';
import { protect } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { analyzeListingBody } from '../validation/schemas';

const router = Router();

// POST /api/ai/analyze-listing
// Login required: every call costs OpenRouter quota. (Rate limiting comes in the Redis phase.)
router.post('/analyze-listing', protect, validateBody(analyzeListingBody), analyzeProductListing);

export default router;
