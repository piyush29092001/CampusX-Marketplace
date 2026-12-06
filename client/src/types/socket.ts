/**
 * Socket.IO events, mirrored from server/types/socket.ts.
 * Passing these to `Socket<...>` makes socket.on/emit type-checked in the browser.
 */
import type { Conversation, Id, Message, MessageStatus } from './api';

export interface ServerToClientEvents {
    user_online: (userId: Id) => void;
    user_offline: (userId: Id) => void;
    new_message: (message: Message) => void;
    conversation_updated: (conversation: Conversation) => void;
    message_status_updated: (payload: { messageId?: Id; conversationId?: Id; status: MessageStatus }) => void;
    typing_start: (payload: { senderId: Id; conversationId: Id }) => void;
    typing_stop: (payload: { senderId: Id; conversationId: Id }) => void;
    message_deleted: (payload: { messageId: Id; conversationId: Id }) => void;
    /** Never sent by the current server; Messages.tsx still listens for it (no-op). */
    message_sent: (message: Message) => void;
}

export interface ClientToServerEvents {
    message_delivered: (payload: { messageId: Id; conversationId: Id; senderId: Id }) => void;
    message_read: (payload: { conversationId: Id; senderId: Id }) => void;
    typing_start: (payload: { receiverId: Id; conversationId: Id }) => void;
    typing_stop: (payload: { receiverId: Id; conversationId: Id }) => void;
    delete_message: (payload: { messageId: Id; conversationId: Id; receiverId: Id }) => void;
}
