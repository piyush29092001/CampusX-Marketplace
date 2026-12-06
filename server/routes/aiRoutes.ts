import { Router } from 'express';
import { analyzeProductListing } from '../controllers/listingAIController';
import { validateBody } from '../middleware/validate';
import { analyzeListingBody } from '../validation/schemas';

const router = Router();

// POST /api/ai/analyze-listing
// KNOWN ISSUE (security phase): public and not rate-limited.
router.post('/analyze-listing', validateBody(analyzeListingBody), analyzeProductListing);

export default router;
