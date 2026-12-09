import type { Location } from 'react-router-dom';

/** Where the login page should send the user afterwards (kept in router state, not the URL). */
export interface AuthRedirectState {
    from?: Pick<Location, 'pathname' | 'search'>;
    reason?: string;
}

/** A safe in-app path to return to after login, or '/' (never an external URL). */
export const returnPath = (state: unknown): string => {
    const from = (state as AuthRedirectState | null)?.from;
    if (!from || typeof from.pathname !== 'string' || !from.pathname.startsWith('/') || from.pathname.startsWith('//')) {
        return '/';
    }
    if (['/login', '/signup', '/verify'].includes(from.pathname)) return '/';
    return from.pathname + (from.search || '');
};
