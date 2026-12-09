/**
 * App-level hardening: error handler, body size limit, Vercel entry when the DB is down.
 */
const request = require('supertest');
const { api } = require('./helpers');

jest.mock('../config/db', () => ({ __esModule: true, default: jest.fn() }));
const connectDB = require('../config/db').default;
const handler = require('../api/index').default;

describe('error handler', () => {
    it('answers malformed JSON with 400 and no stack trace', async () => {
        const res = await api().post('/api/auth/login').set('Content-Type', 'application/json').send('{bad json');
        expect(res.status).toBe(400);
        expect(res.body.stack).toBeNull();
        expect(Object.keys(res.body).sort()).toEqual(['message', 'stack']);
    });

    it('answers a body over the 15 MB limit with 413', async () => {
        const huge = JSON.stringify({ images: ['x'.repeat(16 * 1024 * 1024)] });
        const res = await api().post('/api/auth/login').set('Content-Type', 'application/json').send(huge);
        expect(res.status).toBe(413);
        expect(res.body.stack).toBeNull();
    });

    it('shows stack traces only when NODE_ENV is "development"', async () => {
        const saved = process.env.NODE_ENV;
        process.env.NODE_ENV = 'development';
        try {
            const res = await api().post('/api/auth/login').set('Content-Type', 'application/json').send('{bad');
            expect(res.body.stack).toEqual(expect.stringContaining('SyntaxError'));
        } finally {
            process.env.NODE_ENV = saved;
        }
    });
});

describe('Vercel entry (api/index.ts)', () => {
    it('answers 503 at once when the database is unreachable, with CORS for the app', async () => {
        connectDB.mockRejectedValueOnce(new Error('ECONNREFUSED'));
        const res = await request(handler).get('/api/products').set('Origin', 'http://localhost:5173');
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ success: false, error: 'Service temporarily unavailable' });
        expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    });

    it('hands the request to Express when the database is connected', async () => {
        connectDB.mockResolvedValueOnce(undefined);
        const res = await request(handler).get('/');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, service: 'CollegeMart API' });
    });
});
