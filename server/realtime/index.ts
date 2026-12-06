import type { Server } from 'socket.io';
import type { ClientToServerEvents, InterServerEvents, ServerToClientEvents, SocketData } from '../types/socket';

export type TypedServer = Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;

/** userId -> socket ids of that user's open tabs/devices */
export type OnlineUsers = Map<string, Set<string>>;

/**
 * Replaces app.set('io') / app.get('io'), which returned `any`.
 *
 * Only server.ts (local / long-running server) calls setRealtime().
 * On Vercel serverless it is never called, so getRealtime() returns null and
 * controllers skip live updates, exactly as before.
 */
let realtime: { io: TypedServer; onlineUsers: OnlineUsers } | null = null;

export const setRealtime = (io: TypedServer, onlineUsers: OnlineUsers): void => {
    realtime = { io, onlineUsers };
};

export const getRealtime = () => realtime;

export const getUserSockets = (onlineUsers: OnlineUsers, userId: string): string[] =>
    onlineUsers.has(userId) ? Array.from(onlineUsers.get(userId)!) : [];
