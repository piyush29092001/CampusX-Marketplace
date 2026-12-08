import type http from 'http';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import mongoose from 'mongoose';
import Message from '../models/Message';
import Conversation from '../models/Conversation';
import User from '../models/User';
import { verifyToken } from '../middleware/auth';
import { allowedOrigins } from '../config/cors';
import { getUserSockets, setRealtime, type OnlineUsers, type TypedServer } from './index';
import type { ClientToServerEvents, InterServerEvents, ServerToClientEvents, SocketData } from '../types/socket';

type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;

/**
 * Socket payloads come straight from the browser, so the TypeScript event types are only
 * a promise. These schemas check them at runtime: ids must be real ObjectId strings
 * (this also blocks operator objects such as { "$ne": null } reaching a query).
 */
const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), 'not an ObjectId');
const conversationPayload = z.object({ conversationId: objectId });
const messagePayload = z.object({ messageId: objectId });

/**
 * Returns the OTHER participant of a conversation the user belongs to, or null when the
 * user is not a participant. This is the membership check every event goes through.
 */
const otherParticipantOf = async (conversationId: string, userId: string): Promise<string | null> => {
    const conversation = await Conversation.findOne({ _id: conversationId, participants: userId }).select('participants');
    if (!conversation) return null;
    const other = conversation.participants.find((p) => p.toString() !== userId);
    return other ? other.toString() : null;
};

/**
 * Attaches Socket.IO to an HTTP server. Used by server.ts (and by the socket tests,
 * which attach it to a throwaway server). Vercel never runs this.
 *
 * Security rules (each was missing before the security phase):
 * - CORS uses the same allow-list as the HTTP API (it was "*").
 * - A token whose user was deleted is rejected, like `protect` does.
 * - Every event checks that the user belongs to the conversation, and the server
 *   decides who receives the event. Ids sent by the client (senderId, receiverId)
 *   are no longer trusted.
 */
export const attachSocketServer = (httpServer: http.Server): TypedServer => {
    const io: TypedServer = new Server(httpServer, {
        cors: { origin: allowedOrigins, methods: ['GET', 'POST'] },
    });

    const onlineUsers: OnlineUsers = new Map(); // userId => Set(socket.id)
    setRealtime(io, onlineUsers);

    const emitToUser = <E extends keyof ServerToClientEvents>(
        userId: string,
        event: E,
        ...args: Parameters<ServerToClientEvents[E]>
    ) => {
        getUserSockets(onlineUsers, userId).forEach((sId) => io.to(sId).emit(event, ...args));
    };

    io.use(async (socket, next) => {
        try {
            const token: unknown = socket.handshake.auth.token;
            if (typeof token !== 'string' || !token) return next(new Error('Authentication fault'));
            const payload = verifyToken(token);
            if (!(await User.exists({ _id: payload.id }))) return next(new Error('Authentication fault'));
            socket.data.user = payload;
            return next();
        } catch {
            return next(new Error('Authentication fault'));
        }
    });

    io.on('connection', (socket: TypedSocket) => {
        const userId = socket.data.user.id;
        let sockets = onlineUsers.get(userId);
        if (!sockets) {
            sockets = new Set();
            onlineUsers.set(userId, sockets);
        }
        sockets.add(socket.id);

        console.log(`\n[SOCKET CONNECT]\nuserId: ${userId}\nsocketId: ${socket.id}`);

        // Broadcast presence
        io.emit('user_online', userId);

        // Typing events fire on every keystroke, so the membership lookup is cached per
        // connection: conversationId -> other participant (null = not a member).
        const typingTargets = new Map<string, string | null>();
        const typingTarget = async (conversationId: string) => {
            if (!typingTargets.has(conversationId)) {
                typingTargets.set(conversationId, await otherParticipantOf(conversationId, userId));
            }
            return typingTargets.get(conversationId) ?? null;
        };

        socket.on('send_message', () => {
            // [DEPRECATED ON VERCEL] Message persistence moved to HTTP POST /api/messages/send.
            console.log(`\n[SOCKET SEND_MESSAGE SKIPPED IN FAVOR OF HTTP]`);
        });

        socket.on('message_delivered', async (payload) => {
            try {
                const parsed = messagePayload.safeParse(payload);
                if (!parsed.success) return;
                const { messageId } = parsed.data;

                // Only the receiver can confirm delivery; the status goes to the real sender.
                const message = await Message.findOneAndUpdate(
                    { _id: messageId, receiver: userId, status: 'sent' },
                    { status: 'delivered', deliveredAt: new Date() }
                );
                if (!message) return;

                console.log(`\n[MESSAGE DELIVERY]\nmessageId: ${messageId}`);
                emitToUser(message.sender.toString(), 'message_status_updated', { messageId, status: 'delivered' });
            } catch (e) {
                console.error('Socket Delivered Error', e);
            }
        });

        socket.on('message_read', async (payload) => {
            try {
                const parsed = conversationPayload.safeParse(payload);
                if (!parsed.success) return;
                const { conversationId } = parsed.data;

                // Membership check: before, any user could mark any conversation as read and
                // receive its participants and product in the conversation_updated reply.
                const conversation = await Conversation.findOne({ _id: conversationId, participants: userId });
                if (!conversation) return;

                const result = await Message.updateMany(
                    { conversation: conversationId, receiver: userId, status: { $ne: 'read' } },
                    { $set: { status: 'read', readAt: new Date() } }
                );

                conversation.unreadCounts.set(userId, 0);
                await conversation.save();

                // Populate before emitting so frontend gets full participant objects
                const populatedConvo = await Conversation.findById(conversationId)
                    .populate('participants', 'name avatar isVerified')
                    .populate('product', 'title price images status');

                // Update my own sockets to reflect 0 unread
                emitToUser(userId, 'conversation_updated', populatedConvo);

                const other = conversation.participants.find((p) => p.toString() !== userId);
                if (result.modifiedCount > 0 && other) {
                    emitToUser(other.toString(), 'message_status_updated', { conversationId, status: 'read' });
                }
            } catch (e) {
                console.error('Socket Read Error', e);
            }
        });

        const relayTyping = (event: 'typing_start' | 'typing_stop') => async (payload: unknown) => {
            try {
                const parsed = conversationPayload.safeParse(payload);
                if (!parsed.success) return;
                const { conversationId } = parsed.data;
                const target = await typingTarget(conversationId);
                if (target) emitToUser(target, event, { senderId: userId, conversationId });
            } catch (e) {
                console.error('Socket Typing Error', e);
            }
        };
        socket.on('typing_start', relayTyping('typing_start'));
        socket.on('typing_stop', relayTyping('typing_stop'));

        // The HTTP DELETE already removed the message; this only tells the receiver live.
        socket.on('delete_message', async (payload) => {
            try {
                const parsed = messagePayload.safeParse(payload);
                if (!parsed.success) return;
                const message = await Message.findOne({
                    _id: parsed.data.messageId,
                    sender: userId,
                    deletedForEveryone: true,
                });
                if (!message) return;
                emitToUser(message.receiver.toString(), 'message_deleted', {
                    messageId: message._id.toString(),
                    conversationId: message.conversation.toString(),
                });
            } catch (e) {
                console.error('Socket Delete Error', e);
            }
        });

        socket.on('disconnect', () => {
            console.log(`\n[SOCKET DISCONNECT]\nuserId: ${userId}\nsocketId: ${socket.id}`);
            const userSockets = onlineUsers.get(userId);
            if (userSockets) {
                userSockets.delete(socket.id);
                if (userSockets.size === 0) {
                    onlineUsers.delete(userId);
                    io.emit('user_offline', userId);
                }
            }
        });
    });

    return io;
};
