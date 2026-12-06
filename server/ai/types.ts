/** What the seller typed in the Sell form (POST /api/ai/analyze-listing body). */
export interface ListingInput {
    productName?: string;
    category?: string;
    brand?: string;
    model?: string;
    purchaseYear?: string | number;
    originalPrice?: string | number;
    additionalInformation?: string;
}

/** The normalised AI result returned to the frontend (validateAIResponse output). */
export interface AnalyzedListing {
    validProduct: true;
    productName: string;
    category: string;
    subcategory: string;
    tags: string[];
    searchKeywords: string[];
    brand: string;
    model: string;
    condition: string;
    conditionConfidence: string;
    estimatedAge: string;
    visibleFeatures: string[];
    includedItems: string[];
    visibleDamage: string[];
    priceRange: { min: number; max: number };
    recommendedPrice: number;
    priceReason: string;
    descriptions: { short35: string; medium55: string; detailed80: string };
}

/** When the AI decides the product name is nonsense, its object is passed through. */
export interface InvalidListing {
    validProduct: false;
    message: string;
    [key: string]: unknown;
}

export type ListingAnalysis = AnalyzedListing | InvalidListing;
