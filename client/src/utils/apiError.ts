import type { ApiError } from '../types/api';

/**
 * The server's own message for errors the user can act on, or null.
 * - RATE_LIMIT: "Too many requests. Please try again in N seconds." (429)
 * - OTP_EXPIRED: the code expired or was locked after too many wrong guesses
 * Other errors keep each page's generic toast (their messages are not written for users).
 */
const USER_FACING_ERRORS = new Set(['RATE_LIMIT', 'OTP_EXPIRED']);

export const userFacingMessage = (data: Partial<ApiError> | undefined): string | null =>
    data?.error && USER_FACING_ERRORS.has(data.error) && data.message ? data.message : null;
