import mongoose from 'mongoose';
import type { RequestHandler } from 'express';
import { authUserId } from '../middleware/auth';
import Conversation from '../models/Conversation';
import Message, { type IMessage, type MessageType } from '../models/Message';
import Product from '../models/Product';
import User from '../models/User';
import sendEmail from '../utils/sendEmail';
import { escapeHtml } from '../utils/escapeHtml';
import { getRealtime, getUserSockets } from '../realtime';
import type { ApiDataBody, ApiErrorBody, Pagination } from '../types/api';
import { paginationOf, parseOptionalPaging, type PagingQuery } from '../utils/pagination';
import type { SendMessageBody, StartConversationBody } from '../validation/schemas';

type DataResponse<T = unknown> = ApiDataBody<T> | ApiErrorBody;

/** Conversations returned per request (the inbox has always shown the 50 most recent). */
const INBOX_PAGE_SIZE = 50;

const populateConversation = (id: mongoose.Types.ObjectId | string) =>
    Conversation.findById(id)
        .populate('participants', 'name avatar isVerified')
        .populate('product', 'title price images status');

const isParticipant = (participants: mongoose.Types.ObjectId[], userId: string) =>
    participants.some((p) => p.toString() === userId);

// @desc    Start or Get Conversation by Product ID & Seller
// @route   POST /api/messages/start
// @access  Private
export const startConversation: RequestHandler<unknown, DataResponse, StartConversationBody> = async (req, res) => {
    try {
        const { productId } = req.body;
        const buyerId = authUserId(req);

        if (!productId) {
            return res.status(400).json({ success: false, error: 'Product ID is required' });
        }

        const product = await Product.findById(productId);
        if (!product) {
            return res.status(404).json({ success: false, error: 'Product not found' });
        }

        const sellerId = product.seller.toString();

        if (buyerId === sellerId) {
            return res.status(400).json({ success: false, error: 'You cannot message yourself' });
        }

        // CORE LOOKUP: find EXACTLY one conversation for this pair
        let conversation = await Conversation.findOne({
            participants: { $all: [buyerId, sellerId], $size: 2 },
        });

        if (!conversation) {
            // First time they've ever talked — create ONE definitive thread
            conversation = await Conversation.create({
                participants: [buyerId, sellerId],
                product: productId,
                hiddenFor: [],
                unreadCounts: new Map([
                    [buyerId, 0],
                    [sellerId, 0],
                ]),
            });
        } else {
            // Existing thread found! Reactivate it for the current user by removing them from hiddenFor.
            let updated = false;

            if (isParticipant(conversation.hiddenFor, buyerId)) {
                const now = new Date();
                await Conversation.updateOne(
                    { _id: conversation._id },
                    {
                        $pull: { hiddenFor: buyerId },
                        $set: { [`clearedAt.${buyerId}`]: now },
                    }
                );
                conversation.hiddenFor = conversation.hiddenFor.filter((id) => id.toString() !== buyerId);
                conversation.clearedAt.set(buyerId, now);
                updated = true;
            }

            // Always update the Conversation's product cache to the latest context
            // so the inbox view correctly reflects the latest intent.
            if (!conversation.product || conversation.product.toString() !== productId.toString()) {
                conversation.set('product', productId);
                updated = true;
            }

            if (updated) {
                await conversation.save();
            }
        }

        // Add the product-context message ("I am interested...")
        const initialText = `I am interested in this product.`;

        const newMessage = await Message.create({
            conversation: conversation._id,
            sender: buyerId,
            receiver: sellerId,
            text: initialText,
            productId: product._id,
            productName: product.title,
            status: 'sent',
        });

        // Update conversation metadata
        conversation.lastMessage = initialText;
        conversation.lastMessageAt = newMessage.createdAt;
        const currentUnread = conversation.unreadCounts.get(sellerId) || 0;
        conversation.unreadCounts.set(sellerId, currentUnread + 1);
        await conversation.save();

        // Broadcast instantly if Socket.IO is running (local server only, not Vercel)
        try {
            const realtime = getRealtime();
            if (realtime) {
                const receiverSockets = getUserSockets(realtime.onlineUsers, sellerId);
                const populatedConversation = await populateConversation(conversation._id);

                receiverSockets.forEach((sId) => {
                    realtime.io.to(sId).emit('new_message', newMessage);
                    realtime.io.to(sId).emit('conversation_updated', populatedConversation);
                });
            }
        } catch (err) {
            console.error('Socket emit skipped during startConversation:', err);
        }

        const populated = await populateConversation(conversation._id);

        return res.status(200).json({ success: true, data: populated });
    } catch (error) {
        console.error('[startConversation] error:', error);
        return res.status(500).json({ success: false, error: 'Failed to start conversation' });
    }
};

// @desc    Get user's conversations
// @route   GET /api/messages/conversations
// @access  Private
export const getConversations: RequestHandler<
    unknown,
    DataResponse | (ApiDataBody<unknown> & { pagination: Pagination }),
    unknown,
    PagingQuery
> = async (req, res) => {
    try {
        const userId = authUserId(req);
        const filter = { participants: userId, hiddenFor: { $ne: userId } };
        // Opt-in: without ?page/?limit, the 50 most recent conversations, exactly as before.
        // With it, older conversations (beyond 50) become reachable.
        const paging = parseOptionalPaging(req.query, INBOX_PAGE_SIZE);

        // The receiver's app has checked in, so everything sent to them is now "delivered"
        // (the sender's double tick). On Vercel there is no socket to confirm delivery, so
        // this is where it happens. Uses the { receiver, status } index; usually 0 matches.
        await Message.updateMany({ receiver: userId, status: 'sent' }, { $set: { status: 'delivered', deliveredAt: new Date() } });

        const conversations = await Conversation.find(filter)
            .select('-__v')
            .populate('participants', 'name avatar isVerified')
            .populate('product', 'title price images status')
            .sort({ lastMessageAt: -1 })
            .skip(paging?.skip ?? 0)
            .limit(paging?.limit ?? INBOX_PAGE_SIZE);

        if (paging) {
            const total = await Conversation.countDocuments(filter);
            return res.status(200).json({ success: true, data: conversations, pagination: paginationOf(paging, total) });
        }
        return res.status(200).json({ success: true, data: conversations });
    } catch {
        return res.status(500).json({ success: false, error: 'Failed to fetch conversations' });
    }
};

// @desc    Get messages for a conversation
// @route   GET /api/messages/:conversationId
// @access  Private
export const getMessages: RequestHandler<{ conversationId: string }, DataResponse, unknown, { page?: string }> = async (
    req,
    res
) => {
    try {
        const { conversationId } = req.params;
        // TS caught: query values are strings; the old code did ("2" - 1) * 50 by implicit coercion.
        const page = Number(req.query.page ?? 1);
        const limit = 50;
        const userId = authUserId(req);

        const conversation = await Conversation.findById(conversationId);
        if (!conversation) {
            return res.status(404).json({ success: false, error: 'Conversation not found' });
        }

        // Verify participant
        if (!isParticipant(conversation.participants, userId)) {
            return res.status(403).json({ success: false, error: 'Unauthorized to view this conversation' });
        }

        const filter: mongoose.QueryFilter<IMessage> = { conversation: conversationId };
        const userClearedAt = conversation.clearedAt.get(userId);
        if (userClearedAt) {
            filter.createdAt = { $gt: userClearedAt };
        }

        const messages = await Message.find(filter)
            .populate('replyTo', 'sender text imageUrl type deletedForEveryone')
            .sort({ createdAt: -1 })
            .skip((page - 1) * limit)
            .limit(limit);

        // Mark unread messages as read
        await Message.updateMany(
            { conversation: conversationId, receiver: userId, status: { $ne: 'read' } },
            { $set: { status: 'read', readAt: new Date() } }
        );

        // Reset unread counts for this user
        conversation.unreadCounts.set(userId, 0);
        await conversation.save();

        return res.status(200).json({
            success: true,
            data: messages.reverse(), // reverse back to chronological for frontend
        });
    } catch (error) {
        console.error('[getMessages] error:', error);
        return res.status(500).json({ success: false, error: 'Failed to fetch messages' });
    }
};

// @desc    What changed in a conversation since `since`: new messages, and messages whose
//          status changed (delivered/read ticks) or that were deleted. Polled by the open
//          chat every few seconds, because Socket.IO cannot run on Vercel serverless.
//          Like opening the chat, it marks messages sent to this user as read.
// @route   GET /api/messages/:conversationId/updates?since=<ISO date from serverTime>
// @access  Private
export const getMessageUpdates: RequestHandler<
    { conversationId: string },
    (ApiDataBody<unknown> & { serverTime: string }) | ApiErrorBody,
    unknown,
    { since?: string }
> = async (req, res) => {
    try {
        const { conversationId } = req.params;
        const userId = authUserId(req);

        const since = new Date(req.query.since ?? '');
        if (Number.isNaN(since.getTime())) {
            return res.status(400).json({ success: false, error: 'since must be a date' });
        }

        if (!mongoose.isValidObjectId(conversationId)) {
            return res.status(404).json({ success: false, error: 'Conversation not found' });
        }
        const conversation = await Conversation.findById(conversationId);
        if (!conversation) {
            return res.status(404).json({ success: false, error: 'Conversation not found' });
        }
        if (!isParticipant(conversation.participants, userId)) {
            return res.status(403).json({ success: false, error: 'Unauthorized to view this conversation' });
        }

        // Mark incoming messages read first, so their new status is in this same answer.
        const read = await Message.updateMany(
            { conversation: conversationId, receiver: userId, status: { $ne: 'read' } },
            { $set: { status: 'read', readAt: new Date() } }
        );
        if (read.modifiedCount > 0 || (conversation.unreadCounts.get(userId) ?? 0) > 0) {
            conversation.unreadCounts.set(userId, 0);
            await conversation.save();
        }

        // 2 s of overlap: serverless instances' clocks can differ slightly. The client merges
        // by _id, so a message seen twice is harmless; a message missed would not be.
        // Taken after our own writes and before the read: anything that changes while we
        // read is picked up next time.
        const serverTime = new Date();
        const filter: mongoose.QueryFilter<IMessage> = {
            conversation: conversationId,
            updatedAt: { $gt: new Date(since.getTime() - 2000) },
        };
        const userClearedAt = conversation.clearedAt.get(userId);
        if (userClearedAt) filter.createdAt = { $gt: userClearedAt };

        const messages = await Message.find(filter)
            .populate('replyTo', 'sender text imageUrl type deletedForEveryone')
            .sort({ createdAt: 1 })
            .limit(200);

        return res.status(200).json({ success: true, data: messages, serverTime: serverTime.toISOString() });
    } catch (error) {
        console.error('[getMessageUpdates] error:', error);
        return res.status(500).json({ success: false, error: 'Failed to fetch message updates' });
    }
};

// @desc    Delete conversation from user's inbox (per-user hide)
// @route   DELETE /api/messages/conversations/:conversationId
// @access  Private
export const deleteConversation: RequestHandler<{ conversationId: string }, DataResponse> = async (req, res) => {
    try {
        const { conversationId } = req.params;
        const userId = authUserId(req);

        const conversation = await Conversation.findById(conversationId);
        if (!conversation) return res.status(404).json({ success: false, error: 'Conversation not found' });

        if (!isParticipant(conversation.participants, userId)) {
            return res.status(403).json({ success: false, error: 'Unauthorized' });
        }

        // Hide for this user and set clearedAt = now, so if the thread is ever
        // re-opened they don't see the history before this deletion.
        await Conversation.updateOne(
            { _id: conversationId, participants: userId },
            {
                $addToSet: { hiddenFor: userId },
                $set: { [`clearedAt.${userId}`]: new Date() },
            }
        );

        return res.status(200).json({ success: true, data: {} });
    } catch {
        return res.status(500).json({ success: false, error: 'Failed to delete conversation' });
    }
};

// @desc    Delete a single message for everyone
// @route   DELETE /api/messages/:messageId
// @access  Private (sender only)
export const deleteMessage: RequestHandler<{ messageId: string }, DataResponse> = async (req, res) => {
    try {
        const { messageId } = req.params;
        const userId = authUserId(req);

        const message = await Message.findById(messageId);
        if (!message) return res.status(404).json({ success: false, error: 'Message not found' });

        // Only the sender can delete a message for everyone
        if (message.sender.toString() !== userId) {
            return res.status(403).json({ success: false, error: 'Only the sender can delete a message' });
        }

        message.deletedForEveryone = true;
        message.text = '';
        message.imageUrl = '';

        await message.save();
        return res.status(200).json({ success: true, data: { _id: message._id } });
    } catch {
        return res.status(500).json({ success: false, error: 'Failed to delete message' });
    }
};

// @desc    Send a message via HTTP
// @route   POST /api/messages/send
// @access  Private
export const sendMessage: RequestHandler<
    unknown,
    (ApiDataBody<unknown> & { conversation: unknown }) | ApiErrorBody,
    SendMessageBody
> = async (req, res) => {
    try {
        const { conversationId, receiverId, type, text, imageUrl, replyTo, productId, productName } = req.body;
        const senderId = authUserId(req);

        const conversation = await Conversation.findById(conversationId);
        // TS caught: the old `participants.includes(senderId)` compared ObjectIds with a
        // string. It only worked because Mongoose arrays cast the argument.
        if (!conversation || !isParticipant(conversation.participants, senderId)) {
            return res.status(403).json({ success: false, error: 'Unauthorized to send to this conversation' });
        }

        // The receiver must be the OTHER participant. Before, any user id was accepted,
        // so a user could message (and trigger emails to) anyone on the platform.
        if (!receiverId || receiverId === senderId || !isParticipant(conversation.participants, receiverId)) {
            return res.status(403).json({ success: false, error: 'Receiver is not part of this conversation' });
        }

        // A reply must quote a message from this same conversation. Otherwise the reply
        // preview (populated on GET) would leak the text of someone else's message.
        if (replyTo) {
            const quoted = mongoose.isValidObjectId(replyTo)
                ? await Message.exists({ _id: replyTo, conversation: conversation._id })
                : null;
            if (!quoted) {
                return res.status(400).json({ success: false, error: 'Invalid reply target' });
            }
        }

        const newMessage = await Message.create({
            conversation: conversationId,
            sender: senderId,
            receiver: receiverId,
            // Zod only checks it is a string; Mongoose's enum rejects anything but text/image.
            type: (type || 'text') as MessageType,
            text: text || '',
            imageUrl: imageUrl || '',
            replyTo: replyTo || null,
            productId: productId || null,
            productName: productName || null,
            status: 'sent',
        });
        // Message.create validated that a receiver exists, so this is always set.
        const receiver = newMessage.receiver.toString();

        // TS caught: `text` can be undefined (image messages); lastMessage is a string field.
        conversation.lastMessage = type === 'image' ? '[IMAGE]' : (text as string);
        conversation.lastMessageAt = new Date();

        const currentUnread = conversation.unreadCounts.get(receiver) || 0;
        conversation.unreadCounts.set(receiver, currentUnread + 1);
        await conversation.save();

        const populatedConversation = await populateConversation(conversation._id);

        // Progressive enhancement: emit to live sockets if Socket.IO runs on this instance.
        try {
            const realtime = getRealtime();

            if (realtime) {
                const receiverSockets = getUserSockets(realtime.onlineUsers, receiver);

                if (receiverSockets.length > 0) {
                    receiverSockets.forEach((sId) => {
                        realtime.io.to(sId).emit('new_message', newMessage);
                        realtime.io.to(sId).emit('conversation_updated', populatedConversation);
                    });
                } else {
                    // Offline email fallback: no active sockets for the receiver.
                    // KNOWN BUG: never reached on Vercel, where Socket.IO does not run.
                    const receiverUser = await User.findById(receiver);
                    if (receiverUser && receiverUser.email) {
                        const preview = type === 'image' ? '[IMAGE ATTACHMENT]' : text || '';
                        // The HTML version escapes user text; the plain-text version needs no escaping.
                        sendEmail({
                            email: receiverUser.email,
                            subject: `New message received on CollegeMart`,
                            html: `
                            <h2>You have a new unread message on CollegeMart!</h2>
                            <p><strong>From:</strong> A user on CollegeMart</p>
                            <p><strong>Message:</strong> ${escapeHtml(preview)}</p>
                            <p><a href="https://campus-x-marketplace-asrh.vercel.app/messages">Log in to your account</a> to reply to this message!</p>
                        `,
                            text: `You have a new unread message on CollegeMart!\n\nMessage: ${preview}\n\nLog in to reply.`,
                        }).catch((e: unknown) => console.error('Offline Email Delivery Error in sendMessage:', e));
                    }
                }
            }
        } catch (socketError) {
            console.error('Socket emission failed gracefully via sendMessage HTTP endpoint:', socketError);
        }

        return res.status(200).json({ success: true, data: newMessage, conversation: populatedConversation });
    } catch (error) {
        console.error('[sendMessage] error:', error);
        return res.status(500).json({ success: false, error: 'Failed to send message' });
    }
};
