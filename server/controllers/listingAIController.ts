import type { RequestHandler } from 'express';
import { analyzeListing } from '../ai/services/openRouterService';
import { validateAIResponse } from '../ai/utils/validateAIResponse';
import type { ListingAnalysis } from '../ai/types';
import type { AIUnavailableBody } from '../types/api';
import type { AnalyzeListingBody } from '../validation/schemas';

export const analyzeProductListing: RequestHandler<unknown, ListingAnalysis | AIUnavailableBody, AnalyzeListingBody> = async (
    req,
    res
) => {
    try {
        const productData = req.body;
        // Image data URLs (base64) from the Sell page, if any
        const imageUris = req.body.productImages || [];

        const rawAiData = await analyzeListing(productData, imageUris);
        const validatedData = validateAIResponse(rawAiData);

        return res.status(200).json(validatedData);
    } catch (error) {
        console.error('Error in analyzeProductListing:', error);
        return res.status(503).json({
            success: false,
            aiUnavailable: true,
            message: 'AI assistance is temporarily unavailable. You can continue manually.',
        });
    }
};
