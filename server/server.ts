import http from 'http';
import { Server } from 'socket.io';
import app from './app';
import connectDB from './config/db';
import { env } from './config/env';
import Message from './models/Message';
import Conversation from './models/Conversation';
import { verifyToken } from './middleware/auth';
import { getUserSockets, setRealtime, type OnlineUsers, type TypedServer } from './realtime';

// Long-running server (local dev, Docker). Vercel uses api/index.ts instead and
// has no Socket.IO.

// Connect to database
void connectDB();

const server = http.createServer(app);

// Setup Socket.IO with typed events (see types/socket.ts)
const io: TypedServer = new Server(server, {
    cors: {
        origin: '*', // KNOWN ISSUE (security phase): should use the same allow-list as app.ts
        methods: ['GET', 'POST'],
    },
});

// Active User Mapping (Support Multi-Device)
const onlineUsers: OnlineUsers = new Map(); // userId => Set(socket.id)
setRealtime(io, onlineUsers);

// Middleware for Socket Auth
io.use((socket, next) => {
    try {
        const token: unknown = socket.handshake.auth.token;
        if (typeof token !== 'string' || !token) return next(new Error('Authentication fault'));
        socket.data.user = verifyToken(token);
        return next();
    } catch {
        return next(new Error('Authentication fault'));
    }
});

io.on('connection', (socket) => {
    const userId = socket.data.user.id;
    if (!onlineUsers.has(userId)) onlineUsers.set(userId, new Set());
    onlineUsers.get(userId)!.add(socket.id);

    console.log(`\n[SOCKET CONNECT]\nuserId: ${userId}\nsocketId: ${socket.id}`);

    // Broadcast presence
    io.emit('user_online', userId);

    socket.on('send_message', () => {
        // [DEPRECATED ON VERCEL] Message persistence moved to HTTP POST /api/messages/send.
        console.log(`\n[SOCKET SEND_MESSAGE SKIPPED IN FAVOR OF HTTP]`);
    });

    socket.on('message_delivered', async ({ messageId, senderId }) => {
        try {
            // Receiver claims they got the message. Update status.
            await Message.findOneAndUpdate(
                { _id: messageId, receiver: userId, status: 'sent' },
                { status: 'delivered', deliveredAt: new Date() }
            );

            console.log(`\n[MESSAGE DELIVERY]\nmessageId: ${messageId}`);

            getUserSockets(onlineUsers, String(senderId)).forEach((sId) => {
                io.to(sId).emit('message_status_updated', { messageId, status: 'delivered' });
            });
        } catch (e) {
            console.error('Socket Delivered Error', e);
        }
    });

    // KNOWN ISSUE (security phase): no check that this user belongs to the conversation.
    socket.on('message_read', async ({ conversationId, senderId }) => {
        try {
            const result = await Message.updateMany(
                { conversation: conversationId, receiver: userId, status: { $ne: 'read' } },
                { $set: { status: 'read', readAt: new Date() } }
            );

            const conversation = await Conversation.findById(conversationId);
            if (conversation) {
                conversation.unreadCounts.set(userId, 0);
                await conversation.save();

                // Populate before emitting so frontend gets full participant objects
                const populatedConvo = await Conversation.findById(conversationId)
                    .populate('participants', 'name avatar isVerified')
                    .populate('product', 'title price images status');

                // Update my own sockets to reflect 0 unread
                getUserSockets(onlineUsers, userId).forEach((sId) => io.to(sId).emit('conversation_updated', populatedConvo));
            }

            if (result.modifiedCount > 0) {
                getUserSockets(onlineUsers, String(senderId)).forEach((sId) => {
                    io.to(sId).emit('message_status_updated', { conversationId, status: 'read' });
                });
            }
        } catch (e) {
            console.error('Socket Read Error', e);
        }
    });

    socket.on('typing_start', ({ receiverId, conversationId }) => {
        getUserSockets(onlineUsers, String(receiverId)).forEach((sId) =>
            io.to(sId).emit('typing_start', { senderId: userId, conversationId })
        );
    });

    socket.on('typing_stop', ({ receiverId, conversationId }) => {
        getUserSockets(onlineUsers, String(receiverId)).forEach((sId) =>
            io.to(sId).emit('typing_stop', { senderId: userId, conversationId })
        );
    });

    // Forward delete_message event to receiver (always deletedForEveryone)
    socket.on('delete_message', ({ messageId, conversationId, receiverId }) => {
        getUserSockets(onlineUsers, String(receiverId)).forEach((sId) =>
            io.to(sId).emit('message_deleted', { messageId, conversationId })
        );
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

const PORT = env.PORT;

server.listen(PORT, () => {
    console.log(`Server running in ${env.NODE_ENV} mode on port ${PORT}`);
});
