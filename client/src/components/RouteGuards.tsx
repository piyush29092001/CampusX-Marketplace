import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import useStore from '../store/useStore';
import { returnPath, type AuthRedirectState } from '../utils/authRedirect';

/**
 * Route guards: the one place that decides who may open which page.
 *
 * The API already refuses every private request without a valid token (the server is the
 * real security boundary). These guards are about the user experience: a visitor who is not
 * logged in is sent to the login page BEFORE filling in a listing that could never be saved,
 * and comes back to the page they wanted once they have logged in.
 */

const REASONS: Record<string, string> = {
    '/sell': 'Log in or sign up to sell a product.',
    '/messages': 'Log in to see your messages.',
    '/profile': 'Log in to see your dashboard.',
    '/alerts': 'Log in to get alerts for products you want.',
};

/** Only logged-in users. Others go to /login, then come back here. */
export const RequireAuth = ({ children }: { children: ReactNode }) => {
    const isAuthenticated = useStore((s) => s.isAuthenticated);
    const location = useLocation();
    if (!isAuthenticated) {
        const state: AuthRedirectState = {
            from: { pathname: location.pathname, search: location.search },
            reason: REASONS[location.pathname] ?? 'Please log in to continue.',
        };
        return <Navigate to="/login" replace state={state} />;
    }
    return <>{children}</>;
};

/** Only visitors (login, sign-up, verify). A logged-in user is sent on instead. */
export const GuestOnly = ({ children }: { children: ReactNode }) => {
    const isAuthenticated = useStore((s) => s.isAuthenticated);
    const location = useLocation();
    if (isAuthenticated) return <Navigate to={returnPath(location.state)} replace />;
    return <>{children}</>;
};
