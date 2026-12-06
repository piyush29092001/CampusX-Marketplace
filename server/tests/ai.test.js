const { analyzeListing } = require('../ai/services/openRouterService');
const { validateAIResponse } = require('../ai/utils/validateAIResponse');
const { api, shape } = require('./helpers');

const body = { productName: 'Casio FX-991EX', category: 'STUDY & ACADEMICS' };

describe('POST /api/ai/analyze-listing', () => {
    it('returns the AI result filled out to the full schema', async () => {
        analyzeListing.mockResolvedValueOnce({ validProduct: true, productName: 'Casio FX-991EX', recommendedPrice: 800 });

        const res = await api().post('/api/ai/analyze-listing').send(body);

        expect(res.status).toBe(200);
        expect(shape(res.body)).toMatchSnapshot();
        expect(res.body).toMatchObject({ productName: 'Casio FX-991EX', recommendedPrice: 800, category: 'ELECTRONICS' });
        expect(analyzeListing).toHaveBeenCalledWith(expect.objectContaining(body), []);
    });

    it('passes image data through to the AI service', async () => {
        analyzeListing.mockResolvedValueOnce({ validProduct: true });
        await api().post('/api/ai/analyze-listing').send({ ...body, productImages: ['data:image/jpeg;base64,AAA'] });
        expect(analyzeListing).toHaveBeenCalledWith(expect.anything(), ['data:image/jpeg;base64,AAA']);
    });

    it('returns invalid-product results as-is', async () => {
        analyzeListing.mockResolvedValueOnce({ validProduct: false });
        const res = await api().post('/api/ai/analyze-listing').send({ productName: 'asdfgh' });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ validProduct: false, message: 'Please enter a valid product name.' });
    });

    it('returns 503 aiUnavailable when the AI call fails', async () => {
        analyzeListing.mockRejectedValueOnce(new Error('OpenRouter API fail: 429'));
        const res = await api().post('/api/ai/analyze-listing').send(body);
        expect(res.status).toBe(503);
        expect(res.body).toEqual({
            success: false,
            aiUnavailable: true,
            message: 'AI assistance is temporarily unavailable. You can continue manually.',
        });
    });

    // KNOWN ISSUE (fix planned): no auth and no rate limit on a paid AI endpoint.
    it('CURRENT BEHAVIOUR: works without a login token', async () => {
        analyzeListing.mockResolvedValueOnce({ validProduct: true });
        const res = await api().post('/api/ai/analyze-listing').send(body);
        expect(res.status).toBe(200);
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
