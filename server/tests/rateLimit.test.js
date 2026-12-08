/**
 * Rate limiting (Redis phase). Tests run on the in-memory store (see setup/env.js);
 * the same middleware runs on Upstash Redis in production.
 */
const { analyzeListing } = require('../ai/services/openRouterService');
const store = require('../rateLimit/store');
const { RULES } = require('../rateLimit/rules');
const { api, PASSWORD, createUser, auth, createProduct, uniqueEmail } = require('./helpers');

const login = (email, password = 'Wrong-pass1!') => api().post('/api/auth/login').send({ email, password });

/** Sends `n` requests one after another and returns the responses. */
const times = async (n, fn) => {
    const out = [];
    for (let i = 0; i < n; i++) out.push(await fn(i));
    return out;
};

describe('login: per-account limit', () => {
    it(`allows ${RULES.loginEmail.limit} attempts per email, then answers 429 RATE_LIMIT`, async () => {
        const user = await createUser();
        const results = await times(RULES.loginEmail.limit, () => login(user.email));
        expect(results.every((r) => r.status === 401)).toBe(true);

        const blocked = await login(user.email, PASSWORD); // even the right password
        expect(blocked.status).toBe(429);
        expect(blocked.body).toEqual({
            success: false,
            error: 'RATE_LIMIT',
            message: expect.stringMatching(/^Too many requests\. Please try again in \d+ seconds\.$/),
        });
        expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
        expect(Number(blocked.headers['retry-after'])).toBeLessThanOrEqual(RULES.loginEmail.windowSeconds);
    });

    it('treats the email case-insensitively and leaves other accounts alone', async () => {
        const user = await createUser();
        await times(RULES.loginEmail.limit, () => login(user.email.toUpperCase()));
        expect((await login(user.email)).status).toBe(429);

        const other = await createUser();
        expect((await login(other.email, PASSWORD)).status).toBe(200);
    });

    it('sends RateLimit headers on allowed requests', async () => {
        const user = await createUser();
        const res = await login(user.email, PASSWORD);
        expect(res.status).toBe(200);
        // Two rules run on /login (per IP, then per email); the later one sets the final headers.
        expect(res.headers['ratelimit-limit']).toBe(String(RULES.loginEmail.limit));
        expect(res.headers['ratelimit-remaining']).toBe(String(RULES.loginEmail.limit - 1));
    });
});

describe('per-IP limits', () => {
    it(`register: ${RULES.registerIp.limit} sign-ups per IP per hour`, async () => {
        const results = await times(RULES.registerIp.limit + 1, () =>
            api().post('/api/auth/register').send({ email: uniqueEmail('rl') }) // 400: no password; still counted
        );
        expect(results.slice(0, -1).every((r) => r.status === 400)).toBe(true);
        expect(results.at(-1).status).toBe(429);
    });

    it('auth routes share one per-IP budget', async () => {
        const { limit } = RULES.authIp;
        await times(limit, (i) =>
            api()
                .post(i % 2 ? '/api/auth/verify-email' : '/api/auth/resend-otp')
                .send({ email: 'nobody@x.ac.in', otp: '123456' })
        );
        expect((await api().post('/api/auth/google').send({})).status).toBe(429);
    });

    it('ignores a client-supplied X-Forwarded-For when not behind Vercel (cannot dodge limits)', async () => {
        const results = await times(RULES.registerIp.limit + 1, (i) =>
            api().post('/api/auth/register').set('X-Forwarded-For', `203.0.113.${i}`).send({})
        );
        expect(results.at(-1).status).toBe(429);
    });

    it('on Vercel, counts per X-Forwarded-For (Vercel overwrites it with the real client IP)', async () => {
        let app;
        const saved = process.env.VERCEL;
        process.env.VERCEL = '1';
        jest.isolateModules(() => {
            app = require('../app').default;
        });
        process.env.VERCEL = saved;

        const request = require('supertest');
        const from = (ip) => request(app).post('/api/auth/register').set('X-Forwarded-For', ip).send({});
        await times(RULES.registerIp.limit, () => from('203.0.113.1'));
        expect((await from('203.0.113.1')).status).toBe(429);
        expect((await from('203.0.113.2')).status).toBe(400); // a different student is unaffected
    });
});

describe('per-user limits', () => {
    it(`AI analysis: ${RULES.aiUser.limit} calls per user per hour, other users unaffected`, async () => {
        analyzeListing.mockResolvedValue({ validProduct: true });
        const user = await createUser();
        const call = (u) => api().post('/api/ai/analyze-listing').set(auth(u)).send({ productName: 'Casio' });

        await times(RULES.aiUser.limit, () => call(user));
        expect((await call(user)).status).toBe(429);
        expect(analyzeListing).toHaveBeenCalledTimes(RULES.aiUser.limit); // the blocked call never reached the AI

        expect((await call(await createUser())).status).toBe(200);
    });

    it(`messages: ${RULES.messageUser.limit} per user per minute`, async () => {
        const seller = await createUser();
        const buyer = await createUser();
        const product = await createProduct(seller);
        const start = await api().post('/api/messages/start').set(auth(buyer)).send({ productId: product._id });
        const send = () =>
            api()
                .post('/api/messages/send')
                .set(auth(buyer))
                .send({ conversationId: start.body.data._id, receiverId: seller._id, text: 'hi' });

        const results = await times(RULES.messageUser.limit + 1, send);
        expect(results.slice(0, -1).every((r) => r.status === 200)).toBe(true);
        expect(results.at(-1).status).toBe(429);
    });

    it('unauthenticated requests are rejected by protect before any counting', async () => {
        const res = await api().post('/api/ai/analyze-listing').send({});
        expect(res.status).toBe(401);
    });
});

describe('privacy and resilience', () => {
    it('never stores raw emails or IPs as keys (only SHA-256 digests)', async () => {
        const spy = jest.spyOn(store.getRateLimitStore(), 'hit');
        const user = await createUser();
        await login(user.email);
        const keys = spy.mock.calls.map(([, key]) => key);
        expect(keys).toHaveLength(2); // per IP + per email
        keys.forEach((k) => expect(k).toMatch(/^(ip|email):[0-9a-f]{32}$/));
        expect(keys.join()).not.toContain(user.email);
        spy.mockRestore();
    });

    it('fails open: if the store errors (e.g. Redis down), the request still goes through', async () => {
        const spy = jest.spyOn(store.getRateLimitStore(), 'hit').mockRejectedValue(new Error('ECONNRESET'));
        const user = await createUser();
        const res = await login(user.email, PASSWORD);
        expect(res.status).toBe(200);
        spy.mockRestore();
    });
});

describe('memory store (unit)', () => {
    it('counts per key within a window and starts over when the window ends', async () => {
        let now = 1_000_000;
        const mem = store.createMemoryStore(() => now);
        const rule = { name: 't', limit: 2, windowSeconds: 10 };

        expect((await mem.hit(rule, 'a')).allowed).toBe(true);
        expect((await mem.hit(rule, 'a')).remaining).toBe(0);
        expect((await mem.hit(rule, 'a')).allowed).toBe(false);
        expect((await mem.hit(rule, 'b')).allowed).toBe(true); // separate key

        now += 10_000;
        expect(await mem.hit(rule, 'a')).toEqual({ allowed: true, limit: 2, remaining: 1, resetAt: now + 10_000 });
    });
});

/**
 * Real Upstash check, skipped unless a TEST database is given explicitly:
 *   RATE_LIMIT_REDIS_TEST_URL=... RATE_LIMIT_REDIS_TEST_TOKEN=... npx jest rateLimit
 * (Separate variable names so the app's own Upstash keys are never used by tests.)
 */
const redisUrl = process.env.RATE_LIMIT_REDIS_TEST_URL;
const redisToken = process.env.RATE_LIMIT_REDIS_TEST_TOKEN;
(redisUrl && redisToken ? describe : describe.skip)('Upstash Redis store (integration)', () => {
    it('blocks after the limit with a sliding window', async () => {
        const { Redis } = require('@upstash/redis');
        const redisStore = store.createRedisStore(new Redis({ url: redisUrl, token: redisToken }));
        const rule = { name: `test-${Date.now()}`, limit: 3, windowSeconds: 30 };
        const results = [];
        for (let i = 0; i < 4; i++) results.push(await redisStore.hit(rule, 'k'));
        expect(results.map((r) => r.allowed)).toEqual([true, true, true, false]);
        expect(results[3].resetAt).toBeGreaterThan(Date.now());
    });
});
