import { getAnalyzeListingPrompt } from '../prompts/analyzeListingPrompt';
import { env } from '../../config/env';
import type { ListingInput } from '../types';

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

/** How long one model may take before we give up on it and try the next one. */
const ATTEMPT_TIMEOUT_MS = 25_000;

type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

/** The part of OpenRouter's chat-completions response that we read. */
interface OpenRouterResponse {
    choices?: { message: { content: string | null } }[];
}

/**
 * The models to try, in order: OPENROUTER_MODEL first, then OPENROUTER_FALLBACK_MODELS.
 *
 * Why: free models are shared by everyone and are often "rate-limited upstream" (HTTP 429)
 * for minutes at a time. With a list, one busy model no longer means "AI is down".
 */
export const modelsToTry = (): string[] => {
    const all = [env.OPENROUTER_MODEL, ...env.OPENROUTER_FALLBACK_MODELS.split(',')].map((m) => m.trim()).filter(Boolean);
    return [...new Set(all)];
};

/** One call to one model. Throws on HTTP errors, timeouts, empty answers and non-JSON answers. */
const askModel = async (model: string, content: ContentPart[]): Promise<unknown> => {
    const response = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
            'HTTP-Referer': env.FRONTEND_URL || 'http://localhost:5173',
            'X-Title': 'CollegeMart Marketplace',
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model, messages: [{ role: 'user', content }], temperature: 0.2 }),
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
    });

    if (!response.ok) {
        const errBody = await response.text();
        throw new Error(`OpenRouter API fail: ${response.status} - ${errBody.slice(0, 300)}`);
    }

    const data = (await response.json()) as OpenRouterResponse;
    const rawText = data.choices?.[0]?.message?.content;
    if (!rawText) throw new Error('No answer returned from OpenRouter.');

    // Models often wrap JSON in ```json fences or add a sentence around it: keep the {...} part.
    const cleaned = rawText.replace(/```json/g, '').replace(/```/g, '').trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    try {
        return JSON.parse(start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned) as unknown;
    } catch {
        throw new Error('AI response was not valid JSON');
    }
};

/** Returns the model's parsed JSON. Its shape is unknown until validateAIResponse checks it. */
export const analyzeListing = async (productData: ListingInput, imageUris: string[] = []): Promise<unknown> => {
    if (!env.OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY is not set');

    const content: ContentPart[] = [{ type: 'text', text: getAnalyzeListingPrompt(productData, imageUris.length > 0) }];
    imageUris.forEach((uri) => content.push({ type: 'image_url', image_url: { url: uri } }));

    const errors: string[] = [];
    for (const model of modelsToTry()) {
        try {
            return await askModel(model, content);
        } catch (err) {
            const message = (err as Error).message;
            errors.push(`${model}: ${message}`);
            console.warn(`[AI] ${model} failed, trying the next model: ${message.slice(0, 200)}`);
            // A bad API key fails the same way on every model: stop early.
            if (message.includes('fail: 401')) break;
        }
    }
    throw new Error(`All AI models failed. ${errors.join(' | ')}`);
};
