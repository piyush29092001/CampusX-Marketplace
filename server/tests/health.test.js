const { api } = require('./helpers');

describe('GET /', () => {
    it('returns the health payload', async () => {
        const res = await api().get('/');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, service: 'CollegeMart API' });
    });
});

describe('CORS allow-list', () => {
    it('allows the configured frontend origin and echoes it back', async () => {
        const res = await api().get('/').set('Origin', 'http://localhost:5173');
        expect(res.status).toBe(200);
        expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    });

    it('rejects an unknown origin with 403', async () => {
        const res = await api().get('/').set('Origin', 'https://evil.example.com');
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'Origin not allowed by CORS whitelist' });
    });

    it('allows requests with no Origin header (server-to-server, curl)', async () => {
        const res = await api().get('/');
        expect(res.status).toBe(200);
    });
});
