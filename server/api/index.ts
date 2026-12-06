import type { IncomingMessage, ServerResponse } from 'http';
import app from '../app';
import connectDB from '../config/db';

// Vercel Serverless Entry Point
export default async function handler(req: IncomingMessage, res: ServerResponse) {
    // Connect (or reuse the cached connection) before handing over to Express.
    // A failure is logged and the request still goes to Express, as before.
    try {
        await connectDB();
    } catch (e) {
        console.error('Vercel DB Connection Error:', e);
    }

    return app(req, res); // Forward request into the Express logic
}
