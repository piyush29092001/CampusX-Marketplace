import express, { type ErrorRequestHandler } from 'express';
import cors from 'cors';
import { env } from './config/env';
import authRoutes from './routes/authRoutes';
import productRoutes from './routes/productRoutes';
import dashboardRoutes from './routes/dashboardRoutes';
import messageRoutes from './routes/messageRoutes';
import aiRoutes from './routes/aiRoutes';

const app = express();

// Middleware
const allowedOrigins = [
    env.FRONTEND_URL ? env.FRONTEND_URL.replace(/\/$/, '') : null,
    'http://localhost:5173',
    'http://localhost:3000',
].filter((origin): origin is string => Boolean(origin));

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
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true }));

// Basic route
app.get('/', (req, res) => {
    res.json({ success: true, service: 'CampusX API' });
});

// Mount routers
app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/ai', aiRoutes);

// Setup basic error handling middleware
const errorHandler: ErrorRequestHandler = (err: Error, req, res, _next) => {
    const statusCode = res.statusCode === 200 ? 500 : res.statusCode;
    res.status(statusCode);
    res.json({
        message: err.message,
        stack: env.NODE_ENV === 'production' ? null : err.stack,
    });
};
app.use(errorHandler);

export default app;
