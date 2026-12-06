import http from 'http';
import app from './app';
import connectDB from './config/db';
import { env } from './config/env';
import { attachSocketServer } from './realtime/socketServer';

// Long-running server (local dev, Docker): HTTP + Socket.IO.
// Vercel uses api/index.ts instead and has no Socket.IO.

// Connect to database
void connectDB();

const server = http.createServer(app);
attachSocketServer(server);

const PORT = env.PORT;

server.listen(PORT, () => {
    console.log(`Server running in ${env.NODE_ENV} mode on port ${PORT}`);
});
