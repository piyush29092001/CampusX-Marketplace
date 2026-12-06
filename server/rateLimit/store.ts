import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { env } from '../config/env';

/** One rate-limit rule: at most `limit` requests per `windowSeconds` for one key. */
export interface RateLimitRule {
    /** Short name, also used as the Redis key prefix (rl:<name>:...). */
    name: string;
    limit: number;
    windowSeconds: number;
}

export interface RateLimitResult {
    allowed: boolean;
    limit: number;
    remaining: number;
    /** When the window resets (ms since epoch). */
    resetAt: number;
}

/** Counts one request for `key` under `rule`. */
export interface RateLimitStore {
    readonly kind: 'redis' | 'memory';
    hit(rule: RateLimitRule, key: string): Promise<RateLimitResult>;
}

/**
 * Redis store (Upstash, over HTTPS).
 *
 * Why Redis: on Vercel every request may run on a different serverless instance, each with
 * its own memory. An in-memory counter would let an attacker spread guesses over many
 * instances. Redis is one shared counter for all of them.
 * Why Upstash's REST client: it speaks HTTP, so there is no TCP connection to keep open
 * (serverless functions are frozen between requests and would leak connections).
 * Algorithm: sliding window, so a burst at the edge of two windows cannot double the limit.
 */
export const createRedisStore = (redis: Redis): RateLimitStore => {
    const limiters = new Map<string, Ratelimit>();
    const limiterFor = (rule: RateLimitRule) => {
        let limiter = limiters.get(rule.name);
        if (!limiter) {
            limiter = new Ratelimit({
                redis,
                limiter: Ratelimit.slidingWindow(rule.limit, `${rule.windowSeconds} s`),
                prefix: `rl:${rule.name}`,
                // If Redis does not answer within 1 s, let the request through (fail open).
                timeout: 1000,
            });
            limiters.set(rule.name, limiter);
        }
        return limiter;
    };

    return {
        kind: 'redis',
        async hit(rule, key) {
            const res = await limiterFor(rule).limit(key);
            return { allowed: res.success, limit: res.limit, remaining: res.remaining, resetAt: res.reset };
        },
    };
};

/**
 * In-memory store: fixed window per key. Used when Upstash is not configured
 * (local development, tests). Correct for ONE process only; see createRedisStore.
 */
export const createMemoryStore = (now: () => number = Date.now): RateLimitStore & { reset(): void } => {
    const windows = new Map<string, { count: number; resetAt: number }>();
    let lastSweep = now();

    return {
        kind: 'memory',
        reset() {
            windows.clear();
        },
        async hit(rule, key) {
            const t = now();
            // Drop expired windows once a minute so the map cannot grow forever.
            if (t - lastSweep > 60_000) {
                for (const [k, w] of windows) if (w.resetAt <= t) windows.delete(k);
                lastSweep = t;
            }

            const id = `${rule.name}:${key}`;
            let w = windows.get(id);
            if (!w || w.resetAt <= t) {
                w = { count: 0, resetAt: t + rule.windowSeconds * 1000 };
                windows.set(id, w);
            }
            w.count += 1;
            return {
                allowed: w.count <= rule.limit,
                limit: rule.limit,
                remaining: Math.max(0, rule.limit - w.count),
                resetAt: w.resetAt,
            };
        },
    };
};

let store: RateLimitStore | null = null;
const memoryStore = createMemoryStore();

/** Picks the store once: Redis when both Upstash variables are set, memory otherwise. */
export const getRateLimitStore = (): RateLimitStore => {
    if (store) return store;
    if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
        store = createRedisStore(new Redis({ url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN }));
    } else {
        if (env.NODE_ENV === 'production') {
            console.warn(
                '[rate-limit] UPSTASH_REDIS_REST_URL/TOKEN not set: using in-memory limits, which are per instance only.'
            );
        }
        store = memoryStore;
    }
    return store;
};

/** Tests: start every test with empty counters (memory store only). */
export const resetRateLimits = (): void => memoryStore.reset();
