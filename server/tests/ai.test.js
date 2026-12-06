const { analyzeListing } = require('../ai/services/openRouterService');
const { validateAIResponse } = require('../ai/utils/validateAIResponse');
const { api, createUser, auth, shape } = require('./helpers');

/** POST as a logged-in user (the endpoint requires a login since the security phase). */
const analyze = async (payload) => api().post('/api/ai/analyze-listing').set(auth(await createUser())).send(payload);

const body = { productName: 'Casio FX-991EX', category: 'STUDY & ACADEMICS' };

describe('POST /api/ai/analyze-listing', () => {
    it('returns the AI result filled out to the full schema', async () => {
        analyzeListing.mockResolvedValueOnce({ validProduct: true, productName: 'Casio FX-991EX', recommendedPrice: 800 });

        const res = await analyze(body);

        expect(res.status).toBe(200);
        expect(shape(res.body)).toMatchSnapshot();
        expect(res.body).toMatchObject({ productName: 'Casio FX-991EX', recommendedPrice: 800, category: 'ELECTRONICS' });
        expect(analyzeListing).toHaveBeenCalledWith(expect.objectContaining(body), []);
    });

    it('passes image data through to the AI service', async () => {
        analyzeListing.mockResolvedValueOnce({ validProduct: true });
        await analyze({ ...body, productImages: ['data:image/jpeg;base64,AAA'] });
        expect(analyzeListing).toHaveBeenCalledWith(expect.anything(), ['data:image/jpeg;base64,AAA']);
    });

    it('returns invalid-product results as-is', async () => {
        analyzeListing.mockResolvedValueOnce({ validProduct: false });
        const res = await analyze({ productName: 'asdfgh' });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ validProduct: false, message: 'Please enter a valid product name.' });
    });

    it('returns 503 aiUnavailable when the AI call fails', async () => {
        analyzeListing.mockRejectedValueOnce(new Error('OpenRouter API fail: 429'));
        const res = await analyze(body);
        expect(res.status).toBe(503);
        expect(res.body).toEqual({
            success: false,
            aiUnavailable: true,
            message: 'AI assistance is temporarily unavailable. You can continue manually.',
        });
    });

    // Fixed in the security phase: anyone could spend the OpenRouter quota.
    it('requires a login (401) and never calls the AI without one', async () => {
        const res = await api().post('/api/ai/analyze-listing').send(body);
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ success: false, error: 'Not authorized to access this route' });
        expect(analyzeListing).not.toHaveBeenCalled();
    });
});

describe('validateAIResponse (unit)', () => {
    it('rejects non-objects', () => {
        expect(() => validateAIResponse(null)).toThrow('Response is not a valid object');
        expect(() => validateAIResponse('text')).toThrow();
    });

    it('fills safe defaults for missing fields', () => {
        const out = validateAIResponse({ tags: 'not-an-array' });
        expect(out.tags).toEqual([]);
        expect(out.priceRange).toEqual({ min: 0, max: 0 });
        expect(out.condition).toBe('GOOD');
    });
});
