import dotenv from 'dotenv';
import type { SignOptions } from 'jsonwebtoken';

dotenv.config();

/**
 * Typed access to environment variables.
 *
 * Getters (not constants) so each value is read when it is used, exactly like the
 * old `process.env.X` calls. Tests and Vercel can set variables after import.
 */
export const env = {
    get NODE_ENV(): string | undefined {
        return process.env.NODE_ENV;
    },
    get PORT(): string | number {
        return process.env.PORT || 5000;
    },
    get MONGO_URI(): string | undefined {
        return process.env.MONGO_URI;
    },
    get FRONTEND_URL(): string | undefined {
        return process.env.FRONTEND_URL;
    },
    /** Throws if missing. Every caller already runs inside a try/catch, as before. */
    get JWT_SECRET(): string {
        const value = process.env.JWT_SECRET;
        if (!value) throw new Error('JWT_SECRET is not set');
        return value;
    },
    /**
     * jsonwebtoken types expiresIn as a narrow template type ("7d", "1h", ...).
     * An env var is just a string, so it is cast here, in one place.
     * Defaults to 7d: when unset, jsonwebtoken would issue tokens that NEVER expire.
     */
    get JWT_EXPIRE(): SignOptions['expiresIn'] {
        return (process.env.JWT_EXPIRE || '7d') as SignOptions['expiresIn'];
    },
    get OPENROUTER_API_KEY(): string | undefined {
        return process.env.OPENROUTER_API_KEY;
    },
    get OPENROUTER_MODEL(): string {
        return process.env.OPENROUTER_MODEL || 'google/gemma-4-26b-a4b-it:free';
    },
    /** Comma-separated models tried in order when OPENROUTER_MODEL is busy or failing. */
    get OPENROUTER_FALLBACK_MODELS(): string {
        return (
            process.env.OPENROUTER_FALLBACK_MODELS ??
            'meta/muse-ember-1.1:free,google/gemma-4-31b-it:free,nvidia/nemotron-3.5-super-vl:free'
        );
    },
    get RESEND_API_KEY(): string | undefined {
        return process.env.RESEND_API_KEY;
    },
    get RESEND_FROM_EMAIL(): string {
        return process.env.RESEND_FROM_EMAIL || 'CollegeMart <onboarding@resend.dev>';
    },
    /**
     * Gmail SMTP (a Google "App password", not the account password). Both set => every
     * email goes through Gmail, which can mail any address without owning a domain.
     * Unset => Resend, as before.
     */
    get GMAIL_USER(): string | undefined {
        return process.env.GMAIL_USER || undefined;
    },
    get GMAIL_APP_PASSWORD(): string | undefined {
        // Google shows it as 4 groups of 4 letters; spaces are not part of it.
        return process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, '') || undefined;
    },
    /** Upstash Redis (REST). Both set => shared rate limits; otherwise in-memory limits. */
    get UPSTASH_REDIS_REST_URL(): string | undefined {
        return process.env.UPSTASH_REDIS_REST_URL;
    },
    get UPSTASH_REDIS_REST_TOKEN(): string | undefined {
        return process.env.UPSTASH_REDIS_REST_TOKEN;
    },
    /** Cloudinary (listing photos). All three set => photos go to Cloudinary; otherwise base64 as before. */
    get CLOUDINARY_CLOUD_NAME(): string | undefined {
        return process.env.CLOUDINARY_CLOUD_NAME;
    },
    get CLOUDINARY_API_KEY(): string | undefined {
        return process.env.CLOUDINARY_API_KEY;
    },
    get CLOUDINARY_API_SECRET(): string | undefined {
        return process.env.CLOUDINARY_API_SECRET;
    },
    /** Folder for listing photos, so they are easy to find (and never mixed with other uploads). */
    get CLOUDINARY_FOLDER(): string {
        return process.env.CLOUDINARY_FOLDER || 'campusx/listings';
    },
    /** Set to "1" by Vercel on every deployment. */
    get VERCEL(): boolean {
        return process.env.VERCEL === '1';
    },
};
