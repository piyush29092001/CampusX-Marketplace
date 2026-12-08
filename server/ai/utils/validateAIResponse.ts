import type { ListingAnalysis } from '../types';

/**
 * The model's JSON is untrusted. This fills every field the frontend reads with a
 * safe default, so a partial AI answer never breaks the Sell page.
 *
 * Input is `unknown` (not `any`): we must check it before reading it.
 */
export const validateAIResponse = (data: unknown): ListingAnalysis => {
    if (!data || typeof data !== 'object') {
        throw new Error('Response is not a valid object');
    }

    // Safe to index now: we know it is a non-null object.
    const d = data as Record<string, any>;

    if (d.validProduct === false) {
        if (!d.message) {
            d.message = 'Please enter a valid product name.';
        }
        return d as ListingAnalysis; // Return early if it's explicitly invalid
    }

    // Default structural checks for valid product parsing based on new schema
    return {
        validProduct: true,
        productName: d.productName || 'Unknown Product',
        category: d.category || 'ELECTRONICS',
        subcategory: d.subcategory || 'Other Electronics',
        tags: Array.isArray(d.tags) ? d.tags : [],
        searchKeywords: Array.isArray(d.searchKeywords) ? d.searchKeywords : [],
        brand: d.brand || 'Unknown',
        model: d.model || '',
        condition: d.condition || 'GOOD',
        conditionConfidence: d.conditionConfidence || 'LOW',
        estimatedAge: d.estimatedAge || 'AGE_NOT_PROVIDED',
        visibleFeatures: Array.isArray(d.visibleFeatures) ? d.visibleFeatures : [],
        includedItems: Array.isArray(d.includedItems) ? d.includedItems : [],
        visibleDamage: Array.isArray(d.visibleDamage) ? d.visibleDamage : [],
        priceRange: {
            min: d.priceRange?.min || 0,
            max: d.priceRange?.max || 0,
        },
        recommendedPrice: d.recommendedPrice || 0,
        priceReason: d.priceReason || 'Estimate based on market depreciation.',
        descriptions: {
            short35: d.descriptions?.short35 || 'Product description unavailable.',
            medium55: d.descriptions?.medium55 || 'Detailed description unavailable.',
            detailed80: d.descriptions?.detailed80 || 'Full review description unavailable.',
        },
    };
};
