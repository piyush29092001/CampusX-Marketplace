import type { Pagination } from '../types/api';

export const DEFAULT_PAGE_SIZE = 12;
export const MAX_PAGE_SIZE = 50;

/** Query-string values can arrive as arrays (?a=1&a=2); we only use plain strings. */
export const asString = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** Parses an integer query value; missing or invalid => fallback, then clamped to [min, max]. */
export const clampInt = (value: string | undefined, fallback: number, min: number, max: number): number => {
    const n = value === undefined ? NaN : parseInt(value, 10);
    return Math.min(Math.max(Number.isNaN(n) ? fallback : n, min), max);
};

/** Any parsed query string that may carry page/limit. */
export interface PagingQuery {
    page?: unknown;
    limit?: unknown;
}

export interface Paging {
    page: number;
    limit: number;
    skip: number;
}

/** Always-on paging (e.g. the product feed): defaults when the query has none. */
export const parsePaging = (query: PagingQuery, defaultLimit = DEFAULT_PAGE_SIZE): Paging => {
    const page = clampInt(asString(query.page), 1, 1, Number.MAX_SAFE_INTEGER);
    const limit = clampInt(asString(query.limit), defaultLimit, 1, MAX_PAGE_SIZE);
    return { page, limit, skip: (page - 1) * limit };
};

/**
 * Opt-in paging: null when the client sent neither ?page nor ?limit, so endpoints that
 * historically returned everything keep returning the exact same response to old clients.
 */
export const parseOptionalPaging = (query: PagingQuery, defaultLimit = DEFAULT_PAGE_SIZE): Paging | null =>
    query.page === undefined && query.limit === undefined ? null : parsePaging(query, defaultLimit);

/** The `pagination` object, same shape as GET /api/products has always returned. */
export const paginationOf = ({ page, limit }: Paging, total: number): Pagination => ({
    total,
    limit,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
});
