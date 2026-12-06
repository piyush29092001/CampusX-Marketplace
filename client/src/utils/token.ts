import type { TokenPayload } from '../types/api';

export const TOKEN_KEY = 'lumina_token';

/**
 * Reads the payload of our JWT (without verifying it: the server does that).
 * Throws on a malformed token, exactly like the inline JSON.parse(atob(...)) calls
 * it replaces, so each caller keeps its own try/catch behaviour.
 */
export const decodeToken = (token: string): TokenPayload => JSON.parse(atob(token.split('.')[1])) as TokenPayload;
