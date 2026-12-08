import type { RequestHandler } from 'express';
import type { z } from 'zod';
import type { ApiErrorBody } from '../types/api';

/**
 * Validates req.body against a Zod schema and replaces it with the parsed value.
 *
 * - A missing body is treated as {} so controllers keep giving their own
 *   "please provide X" messages, exactly as before.
 * - Typed as a plain RequestHandler so it can sit in front of any controller
 *   (Express infers a route's types from its first handler).
 * - On failure: 400 { success: false, error, message, details }. It uses the same
 *   `success`/`error`/`message` keys the frontend already reads.
 */
export const validateBody =
    (schema: z.ZodType): RequestHandler =>
    (req, res, next) => {
        const result = schema.safeParse(req.body ?? {});
        if (!result.success) {
            return res.status(400).json({
                success: false,
                error: 'Invalid request body',
                message: 'Invalid request body',
                details: result.error.issues.map((issue) => ({
                    path: issue.path.join('.'),
                    message: issue.message,
                })),
            } satisfies ApiErrorBody);
        }
        req.body = result.data;
        return next();
    };
