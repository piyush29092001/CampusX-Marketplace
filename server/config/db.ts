import mongoose from 'mongoose';
import { env } from './env';

/** The connection attempt in progress, shared by concurrent cold-start requests. */
let connecting: Promise<typeof mongoose> | null = null;

/**
 * Connects once and reuses the connection (serverless instances stay warm between requests).
 *
 * Throws when the database is unreachable. Before, the error was only logged in production,
 * so every request went on to Mongoose and hung until its 10 s buffer timeout. Now the
 * caller decides: api/index.ts answers 503 at once, server.ts exits.
 */
const connectDB = async (): Promise<void> => {
    // readyState 1 = connected. (A boolean flag stayed "true" after a dropped connection.)
    if (mongoose.connection.readyState === 1) return;

    if (!env.MONGO_URI) throw new Error('MONGO_URI is not set');

    try {
        connecting ??= mongoose.connect(env.MONGO_URI, { serverSelectionTimeoutMS: 5000 });
        const conn = await connecting;
        console.log(`MongoDB Connected: ${conn.connection.host}`);
    } catch (error) {
        connecting = null; // let the next request try again
        console.error(`MongoDB connection error: ${error instanceof Error ? error.message : String(error)}`);
        throw error;
    }
};

export default connectDB;
