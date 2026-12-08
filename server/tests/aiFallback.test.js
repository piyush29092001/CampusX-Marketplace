/**
 * analyzeListing tries the next model when one is busy or broken.
 * fetch is mocked: nothing here calls OpenRouter.
 */
// tests/setup/mocks.js mocks this module for the API tests; here we test the real one.
const { analyzeListing, modelsToTry } = jest.requireActual('../ai/services/openRouterService');

const ok = (content) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) });
const fail = (status, text = 'busy') => ({ ok: false, status, text: async () => text });
const modelOf = (call) => JSON.parse(call[1].body).model;

describe('AI model fallback', () => {
    const saved = { ...process.env };
    let fetchSpy;
    beforeEach(() => {
        Object.assign(process.env, {
            OPENROUTER_API_KEY: 'test-key',
            OPENROUTER_MODEL: 'primary:free',
            OPENROUTER_FALLBACK_MODELS: 'backup-1:free, backup-2:free',
        });
        fetchSpy = jest.spyOn(global, 'fetch');
        jest.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
        process.env = { ...saved };
        jest.restoreAllMocks();
    });

    it('lists the primary model first, then the fallbacks, without duplicates', () => {
        process.env.OPENROUTER_FALLBACK_MODELS = 'backup-1:free,primary:free,';
        expect(modelsToTry()).toEqual(['primary:free', 'backup-1:free']);
    });

    it('uses the primary model when it answers', async () => {
        fetchSpy.mockResolvedValueOnce(ok('{"validProduct":true}'));
        await expect(analyzeListing({ productName: 'Lamp' })).resolves.toEqual({ validProduct: true });
        expect(fetchSpy.mock.calls.map(modelOf)).toEqual(['primary:free']);
    });

    it('moves on after a 429, a bad answer or a network error', async () => {
        fetchSpy
            .mockResolvedValueOnce(fail(429, 'rate-limited upstream'))
            .mockResolvedValueOnce(ok('sorry, I cannot'))
            .mockRejectedValueOnce(new Error('network down'));
        await expect(analyzeListing({ productName: 'Lamp' })).rejects.toThrow('All AI models failed');
        expect(fetchSpy.mock.calls.map(modelOf)).toEqual(['primary:free', 'backup-1:free', 'backup-2:free']);
    });

    it('reads JSON wrapped in fences or text', async () => {
        fetchSpy.mockResolvedValueOnce(fail(503)).mockResolvedValueOnce(ok('Here it is:\n```json\n{"validProduct":false}\n```'));
        await expect(analyzeListing({ productName: 'Lamp' })).resolves.toEqual({ validProduct: false });
    });

    it('stops at once on a bad API key (401): every model would fail the same way', async () => {
        fetchSpy.mockResolvedValueOnce(fail(401, 'invalid key'));
        await expect(analyzeListing({ productName: 'Lamp' })).rejects.toThrow('401');
        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('fails clearly without an API key, and calls nothing', async () => {
        delete process.env.OPENROUTER_API_KEY;
        await expect(analyzeListing({ productName: 'Lamp' })).rejects.toThrow('OPENROUTER_API_KEY');
        expect(fetchSpy).not.toHaveBeenCalled();
    });
});
