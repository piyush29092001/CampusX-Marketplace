import express, { type ErrorRequestHandler } from 'express';
import cors from 'cors';
import { env } from './config/env';
import { allowedOrigins } from './config/cors';
import authRoutes from './routes/authRoutes';
import productRoutes from './routes/productRoutes';
import dashboardRoutes from './routes/dashboardRoutes';
import messageRoutes from './routes/messageRoutes';
import aiRoutes from './routes/aiRoutes';
import alertRoutes from './routes/alertRoutes';
import uploadRoutes from './routes/uploadRoutes';

const app = express();

// req.ip must be the real client IP for per-IP rate limits.
// On Vercel there is exactly one proxy in front of us, and it OVERWRITES X-Forwarded-For
// with the real client IP, so trusting one hop is safe. Locally (or anywhere without that
// proxy) the header is ignored: a client could otherwise fake it to dodge limits.
app.set('trust proxy', env.VERCEL ? 1 : false);

// Middleware
// 1. Echo the request origin in CORS headers, so even a 500 downstream still
//    reaches the browser with CORS headers (otherwise the real error is masked).
app.use(
    cors({
        origin: (origin, callback) => {
            callback(null, origin || '*');
        },
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization'],
    })
);

// 2. Strict whitelist enforcement downstream
app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && !allowedOrigins.includes(origin)) {
        return res.status(403).json({ error: 'Origin not allowed by CORS whitelist' });
    }
    return next();
});
// Listing images are still base64 inside JSON (Cloudinary is planned): up to 5 images,
// compressed to 2 MB each by the Sell page, is about 13.5 MB of base64. 15 MB covers that;
// 50 MB let one request tie up the server parsing huge bodies.
// (Vercel itself rejects bodies over 4.5 MB before they reach this code.)
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true }));

// Basic route
app.get('/', (req, res) => {
    res.json({ success: true, service: 'CollegeMart API' });
});

// Mount routers
app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/uploads', uploadRoutes);
app.use('/api/alerts', alertRoutes);

/**
 * Last-resort error handler (controllers catch their own errors; this mostly sees
 * body-parser errors such as malformed JSON or a body over the size limit).
 * - Uses the error's own status (400 bad JSON, 413 too large); those used to become 500.
 * - Stack traces only when NODE_ENV is exactly "development". Before, every other value
 *   (unset, "test", "staging") sent the stack, which exposes file paths and libraries.
 * - A 5xx message is generic outside development, for the same reason.
 * Response shape unchanged: { message, stack }.
 */
const errorHandler: ErrorRequestHandler = (err: Error & { status?: number }, req, res, _next) => {
    const ownStatus = typeof err.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : null;
    const statusCode = ownStatus ?? (res.statusCode >= 400 ? res.statusCode : 500);
    const isDev = env.NODE_ENV === 'development';
    if (statusCode >= 500) console.error(err);
    res.status(statusCode);
    res.json({
        message: statusCode >= 500 && !isDev ? 'Server error' : err.message,
        stack: isDev ? err.stack : null,
    });
};
app.use(errorHandler);

export default app;
