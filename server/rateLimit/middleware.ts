import crypto from 'crypto';
import type { Request, RequestHandler } from 'express';
import { getRateLimitStore, type RateLimitRule } from './store';
import type { ApiErrorBody } from '../types/api';

/**
 * Who a rule counts against:
 * - ip:    the client IP (req.ip; see `trust proxy` in app.ts)
 * - user:  the logged-in user (use after `protect`)
 * - email: the email in the body, lowercased (use after validateBody), so password
 *          guessing on ONE account is limited even when spread over many IPs
 * Returning null skips the rule (e.g. no email in the body: the controller answers 400).
 */
export type KeySource = 'ip' | 'user' | 'email';

const keyOf = (req: Request, source: KeySource): string | null => {
    switch (source) {
        case 'ip':
            return req.ip ?? req.socket.remoteAddress ?? null;
        case 'user':
            return req.user ? req.user._id.toString() : null;
        case 'email': {
            const email: unknown = (req.body as { email?: unknown } | undefined)?.email;
            return typeof email === 'string' && email ? email.trim().toLowerCase() : null;
        }
    }
};

/**
 * Keys are hashed before they reach the store: Redis never holds raw emails or IPs
 * (personal data), only fixed-length digests that still identify the same client.
 */
const hashKey = (value: string) => crypto.createHash('sha256').update(value).digest('hex').slice(0, 32);

/**
 * Express middleware: counts the request and answers 429 when the rule's limit is reached.
 *
 * - The 429 body uses the same shape the API already uses for resend-otp's cooldown:
 *   { success: false, error: 'RATE_LIMIT', message }.
 * - Standard headers tell clients when to retry (Retry-After, RateLimit-*).
 * - Fail open: if the store errors (Redis down), the request goes through. A short outage
 *   of the limiter should not take login down for every user.
 */
export const rateLimit =
    (rule: RateLimitRule, source: KeySource): RequestHandler =>
    async (req, res, next) => {
        const raw = keyOf(req, source);
        if (!raw) return next();

        try {
            const result = await getRateLimitStore().hit(rule, `${source}:${hashKey(raw)}`);
            const retryAfter = Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000));

            res.setHeader('RateLimit-Limit', String(result.limit));
            res.setHeader('RateLimit-Remaining', String(result.remaining));
            res.setHeader('RateLimit-Reset', String(retryAfter));

            if (!result.allowed) {
                res.setHeader('Retry-After', String(retryAfter));
                return res.status(429).json({
                    success: false,
                    error: 'RATE_LIMIT',
                    message: `Too many requests. Please try again in ${retryAfter} seconds.`,
                } satisfies ApiErrorBody);
            }
        } catch (error) {
            console.error(`[rate-limit] ${rule.name} check failed, allowing request:`, error);
        }
        return next();
    };
