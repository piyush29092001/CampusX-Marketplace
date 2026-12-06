/**
 * Socket.IO event contracts. The generic parameters of `Server<...>` use these,
 * so `socket.on('message_read', ...)` and `io.emit('user_online', ...)` are
 * type-checked: a typo in an event name or payload field fails to compile.
 */
import type { JwtPayload } from '../middleware/auth';
import type { MessageStatus } from '../models/Message';

/** Events the server sends to browsers. */
export interface ServerToClientEvents {
    user_online: (userId: string) => void;
    user_offline: (userId: string) => void;
    new_message: (message: unknown) => void;
    conversation_updated: (conversation: unknown) => void;
    message_status_updated: (payload: { messageId?: string; conversationId?: string; status: MessageStatus }) => void;
    typing_start: (payload: { senderId: string; conversationId: string }) => void;
    typing_stop: (payload: { senderId: string; conversationId: string }) => void;
    message_deleted: (payload: { messageId: string; conversationId: string }) => void;
}

/**
 * Events browsers send to the server.
 * These types describe what the client sends; the server still validates every payload
 * at runtime (realtime/socketServer.ts) and ignores senderId/receiverId: it works out
 * who should receive an event from the conversation itself.
 */
export interface ClientToServerEvents {
    /** Deprecated: messages are sent over HTTP now. Kept so old clients don't error. */
    send_message: (data: unknown) => void;
    message_delivered: (payload: { messageId: string; conversationId: string; senderId: string }) => void;
    message_read: (payload: { conversationId: string; senderId: string }) => void;
    typing_start: (payload: { receiverId: string; conversationId: string }) => void;
    typing_stop: (payload: { receiverId: string; conversationId: string }) => void;
    delete_message: (payload: { messageId: string; conversationId: string; receiverId: string }) => void;
}

export type InterServerEvents = Record<string, never>;

/** Per-connection data, set by the auth middleware in realtime/socketServer.ts. */
export interface SocketData {
    user: JwtPayload;
}
