import jwt from 'jsonwebtoken';
import type { RequestHandler } from 'express';
import User from '../models/User';
import { env } from '../config/env';
import type { ApiErrorBody } from '../types/api';

/** What we put inside our JWTs (see authController.sendTokenResponse). */
export interface JwtPayload {
    id: string;
    email?: string;
    role?: string;
}

/** Verifies a JWT and narrows the result to our payload shape. Throws if invalid. */
export const verifyToken = (token: string): JwtPayload => {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    if (typeof decoded === 'string' || typeof decoded.id !== 'string') {
        throw new Error('Malformed token payload');
    }
    return decoded as JwtPayload;
};

// Protect routes
export const protect: RequestHandler = async (req, res, next) => {
    let token: string | undefined;

    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
        // Set token from Bearer token in header
        token = req.headers.authorization.split(' ')[1];
    }

    // Make sure token exists
    if (!token) {
        return res.status(401).json({ success: false, error: 'Not authorized to access this route' } satisfies ApiErrorBody);
    }

    try {
        const decoded = verifyToken(token);

        // KNOWN BUG (kept as-is in this phase): if the user was deleted this is null
        // and the request continues. Typed as `UserDocument | null` so TS makes
        // every controller acknowledge it.
        req.user = await User.findById(decoded.id);

        return next();
    } catch {
        return res.status(401).json({ success: false, error: 'Not authorized to access this route' } satisfies ApiErrorBody);
    }
};
