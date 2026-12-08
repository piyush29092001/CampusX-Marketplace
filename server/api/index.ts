import type { IncomingMessage, ServerResponse } from 'http';
import app from '../app';
import connectDB from '../config/db';
import { allowedOrigins } from '../config/cors';

// Vercel Serverless Entry Point
export default async function handler(req: IncomingMessage, res: ServerResponse) {
    // Connect (or reuse the cached connection) before handing over to Express.
    // Without a database every route would hang and time out, so answer 503 right away.
    try {
        await connectDB();
    } catch (e) {
        console.error('Vercel DB Connection Error:', e);
        res.statusCode = 503;
        res.setHeader('Content-Type', 'application/json');
        // Express (and its CORS middleware) never runs here; without this header the
        // browser would report a CORS error instead of the real 503.
        const origin = req.headers.origin;
        if (origin && allowedOrigins.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
        res.end(JSON.stringify({ success: false, error: 'Service temporarily unavailable' }));
        return;
    }

    return app(req, res); // Forward request into the Express logic
}
