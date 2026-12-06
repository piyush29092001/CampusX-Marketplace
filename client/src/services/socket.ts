import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../types/socket';

export type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socket: AppSocket | null = null;

/**
 * Returns the shared socket, creating it on the first call that passes a token.
 * Returns null when there is no socket yet and no token was given.
 */
export function getSocket(token: string): AppSocket;
export function getSocket(token?: string | null): AppSocket | null;
export function getSocket(token?: string | null): AppSocket | null {
    if (!socket && token) {
        socket = io(import.meta.env.VITE_API_URL, { auth: { token } });
    }
    return socket;
}

export const disconnectSocket = (): void => {
    if (socket) {
        socket.disconnect();
        socket = null;
    }
};
