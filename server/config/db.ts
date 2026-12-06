import mongoose from 'mongoose';
import { env } from './env';

let isConnected = false;

const connectDB = async (): Promise<void> => {
    if (isConnected) {
        console.log('=> using existing database connection');
        return;
    }

    try {
        // MONGO_URI may be undefined; mongoose then throws and we log it below (same as before).
        const conn = await mongoose.connect(env.MONGO_URI as string);
        isConnected = conn.connections[0].readyState === 1;
        console.log(`MongoDB Connected: ${conn.connection.host}`);
    } catch (error) {
        console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
        if (env.NODE_ENV !== 'production') {
            process.exit(1);
        }
    }
};

export default connectDB;
