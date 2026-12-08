import jwt from 'jsonwebtoken';
import type { Request, RequestHandler } from 'express';
import User, { type UserDocument } from '../models/User';
import { env } from '../config/env';
import type { ApiErrorBody } from '../types/api';

/** What we put inside our JWTs (see authController.sendTokenResponse). */
export interface JwtPayload {
    id: string;
    email?: string;
    role?: string;
    /** When the user really logged in (seconds). Kept when a session is refreshed. */
    authAt?: number;
    /** Issued-at (seconds), added by jsonwebtoken. */
    iat?: number;
}

/** Verifies a JWT and narrows the result to our payload shape. Throws if invalid. */
export const verifyToken = (token: string): JwtPayload => {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    if (typeof decoded === 'string' || typeof decoded.id !== 'string') {
        throw new Error('Malformed token payload');
    }
    return decoded as JwtPayload;
};

/**
 * The logged-in user, for handlers mounted behind `protect`.
 * Throws (caught by the handler's try/catch) if `protect` was forgotten on the route.
 */
export const authUser = (req: Pick<Request, 'user'>): UserDocument => {
    if (!req.user) throw new Error('authUser() used on a route without the protect middleware');
    return req.user;
};

/** The logged-in user's id as a string (see authUser). */
export const authUserId = (req: Pick<Request, 'user'>): string => authUser(req)._id.toString();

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

        // A valid token can outlive its user (account deleted): reject it like a bad token.
        const user = await User.findById(decoded.id);
        if (!user) {
            return res.status(401).json({ success: false, error: 'Not authorized to access this route' } satisfies ApiErrorBody);
        }
        req.user = user;

        return next();
    } catch {
        return res.status(401).json({ success: false, error: 'Not authorized to access this route' } satisfies ApiErrorBody);
    }
};
