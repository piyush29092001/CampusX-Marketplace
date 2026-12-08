import type { RateLimitRule } from './store';

/**
 * Every rate limit in one place, so the numbers are easy to review and tune.
 *
 * How the numbers were chosen:
 * - Per-IP limits are generous on purpose: students on campus Wi-Fi share one public IP
 *   (NAT), so 100 real people can look like one client. Per-IP limits stop bots and
 *   scripts, not classmates.
 * - Per-account (email) and per-user limits are tight, because one person never needs
 *   more than a handful of logins or AI calls in a few minutes.
 * - Only expensive or abusable routes are limited. A global limit on every request would
 *   cost one Redis call per request (latency and Upstash quota) for little benefit.
 */
export const RULES = {
    /** Login, OTP, Google and session refresh from one IP (bots, credential stuffing). */
    authIp: { name: 'auth-ip', limit: 100, windowSeconds: 15 * 60 },
    /** Password guesses against ONE account, even when spread over many IPs. */
    loginEmail: { name: 'login-email', limit: 10, windowSeconds: 15 * 60 },
    /** New sign-ups from one IP (fake accounts; each one also sends an email). */
    registerIp: { name: 'register-ip', limit: 20, windowSeconds: 60 * 60 },
    /** AI listing analysis per user: every call costs OpenRouter quota. */
    aiUser: { name: 'ai-user', limit: 20, windowSeconds: 60 * 60 },
    /** Messages per user (spam; each one can trigger an email). */
    messageUser: { name: 'message-user', limit: 30, windowSeconds: 60 },
    /** New conversations per user (mass-messaging sellers). */
    conversationUser: { name: 'conversation-user', limit: 20, windowSeconds: 10 * 60 },
    /** New listings per user. */
    listingUser: { name: 'listing-user', limit: 20, windowSeconds: 60 * 60 },
    /** Photo upload signatures per user (5 photos x a few listings, with retries). */
    uploadUser: { name: 'upload-user', limit: 60, windowSeconds: 60 * 60 },
} as const satisfies Record<string, RateLimitRule>;
