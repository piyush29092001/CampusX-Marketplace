import { env } from './env';

/**
 * Browser origins allowed to call the API and open sockets.
 * One list for both, so HTTP and Socket.IO can never disagree.
 */
export const allowedOrigins: string[] = [
    env.FRONTEND_URL ? env.FRONTEND_URL.replace(/\/$/, '') : null,
    'http://localhost:5173',
    'http://localhost:3000',
].filter((origin): origin is string => Boolean(origin));
