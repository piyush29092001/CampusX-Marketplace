import { Router } from 'express';
import { analyzeProductListing } from '../controllers/listingAIController';

const router = Router();

// POST /api/ai/analyze-listing
// KNOWN ISSUE (security phase): public and not rate-limited.
router.post('/analyze-listing', analyzeProductListing);

export default router;
