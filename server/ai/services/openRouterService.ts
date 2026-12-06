import { getAnalyzeListingPrompt } from '../prompts/analyzeListingPrompt';
import { env } from '../../config/env';
import type { ListingInput } from '../types';

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

/** The part of OpenRouter's chat-completions response that we read. */
interface OpenRouterResponse {
    choices?: { message: { content: string } }[];
}

/** Returns the model's parsed JSON. Its shape is unknown until validateAIResponse checks it. */
export const analyzeListing = async (productData: ListingInput, imageUris: string[] = []): Promise<unknown> => {
    try {
        console.log(`[AI DEBUG] Product name: ${productData.productName}`);
        console.log(`[AI DEBUG] Image received: ${imageUris.length > 0 ? 'YES' : 'NO'}`);
        if (imageUris.length > 0) {
            console.log(`[AI DEBUG] Image format: ${imageUris[0].substring(0, 30)}...`);
            console.log(`[AI DEBUG] Image data length: ${imageUris[0].length}`);
        }
        console.log(`[AI DEBUG] Backend request received: YES`);

        const systemPrompt = getAnalyzeListingPrompt(productData, imageUris.length > 0);

        const contentArray: ContentPart[] = [{ type: 'text', text: systemPrompt }];

        imageUris.forEach((uri) => {
            contentArray.push({ type: 'image_url', image_url: { url: uri } });
        });

        const requestBody = {
            model: env.OPENROUTER_MODEL,
            messages: [{ role: 'user', content: contentArray }],
            temperature: 0.2,
        };

        console.log(`[AI DEBUG] OpenRouter request started: YES`);

        const response = await fetch(ENDPOINT, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
                'HTTP-Referer': 'http://localhost:5173',
                'X-Title': 'LUMINA_Marketplace',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(requestBody),
        });

        console.log(`[AI DEBUG] HTTP status: ${response.status} ${response.statusText}`);

        if (!response.ok) {
            const errBody = await response.text();
            console.log(`[AI DEBUG] OpenRouter response: ${errBody}`);
            throw new Error(`OpenRouter API fail: ${response.status} - ${errBody}`);
        }

        const data = (await response.json()) as OpenRouterResponse;
        console.log(`[AI DEBUG] Frontend received response: YES`);

        if (!data.choices || data.choices.length === 0) {
            throw new Error('No choices returned from OpenRouter.');
        }

        let rawText = data.choices[0].message.content;
        rawText = rawText.replace(/```json/g, '').replace(/```/g, '').trim();

        try {
            return JSON.parse(rawText) as unknown;
        } catch {
            console.error('Failed to parse OpenRouter response as JSON:', rawText);
            throw new Error('AI response was not valid JSON');
        }
    } catch (error) {
        console.error('Error calling OpenRouter API:', error);
        // Do NOT replace real error with AI_SERVICE_UNAVAILABLE as requested
        throw error;
    }
};
