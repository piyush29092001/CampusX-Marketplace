/**
 * Socket.IO security tests: a real Socket.IO server on a throwaway HTTP server,
 * real socket.io-client connections, in-memory MongoDB.
 */
const http = require('http');
const { io: connect } = require('socket.io-client');
const { attachSocketServer } = require('../realtime/socketServer');
const Message = require('../models/Message').default;
const User = require('../models/User').default;
const { api, createUser, auth, tokenFor, createProduct } = require('./helpers');

let server;
let io;
let url;
const clients = [];

beforeAll(async () => {
    server = http.createServer();
    io = attachSocketServer(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${server.address().port}`;
});

afterEach(() => {
    clients.splice(0).forEach((c) => c.disconnect());
});

afterAll(async () => {
    io.close();
    await new Promise((resolve) => server.close(resolve));
});

/** Connects as a user and resolves once the handshake succeeded. */
const connectAs = (user) =>
    new Promise((resolve, reject) => {
        const client = connect(url, { auth: { token: tokenFor(user) }, transports: ['websocket'], reconnection: false });
        clients.push(client);
        client.on('connect', () => resolve(client));
        client.on('connect_error', reject);
    });

/** Resolves with the first payload of `event`, or rejects after `ms`. */
const next = (client, event, ms = 1500) =>
    new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no ${event} within ${ms}ms`)), ms);
        client.once(event, (payload) => {
            clearTimeout(timer);
            resolve(payload);
        });
    });

/** Resolves true if `event` does NOT arrive within `ms`. */
const silent = (client, event, ms = 400) =>
    new Promise((resolve) => {
        const timer = setTimeout(() => resolve(true), ms);
        client.once(event, () => {
            clearTimeout(timer);
            resolve(false);
        });
    });

/** Buyer starts a chat about the seller's product; returns ids and both users. */
const startChat = async () => {
    const seller = await createUser({ name: 'Seller' });
    const buyer = await createUser({ name: 'Buyer' });
    const product = await createProduct(seller);
    const res = await api().post('/api/messages/start').set(auth(buyer)).send({ productId: product._id });
    return { seller, buyer, convoId: res.body.data._id };
};

const sendHttp = (from, convoId, to, text = 'hello') =>
    api().post('/api/messages/send').set(auth(from)).send({ conversationId: convoId, receiverId: to._id, text });

describe('socket authentication', () => {
    it('rejects a connection without a valid token', async () => {
        const client = connect(url, { auth: { token: 'nope' }, transports: ['websocket'], reconnection: false });
        clients.push(client);
        await expect(next(client, 'connect_error')).resolves.toHaveProperty('message', 'Authentication fault');
    });

    it('rejects a valid token whose user was deleted', async () => {
        const user = await createUser();
        await User.deleteOne({ _id: user._id });
        await expect(connectAs(user)).rejects.toThrow('Authentication fault');
    });
});

describe('message_read', () => {
    it('marks messages read for a participant and tells the sender', async () => {
        const { seller, buyer, convoId } = await startChat();
        await sendHttp(buyer, convoId, seller);
        const sellerSocket = await connectAs(seller);
        const buyerSocket = await connectAs(buyer);

        const ownUpdate = next(sellerSocket, 'conversation_updated');
        const status = next(buyerSocket, 'message_status_updated');
        sellerSocket.emit('message_read', { conversationId: convoId, senderId: buyer._id.toString() });

        expect((await ownUpdate).unreadCounts[seller._id.toString()]).toBe(0);
        expect(await status).toEqual({ conversationId: convoId, status: 'read' });
        expect(await Message.countDocuments({ conversation: convoId, status: 'read' })).toBeGreaterThan(0);
    });

    it('ignores a user who is not in the conversation (no data leak, no read receipts)', async () => {
        const { seller, buyer, convoId } = await startChat();
        await sendHttp(buyer, convoId, seller);
        const stranger = await connectAs(await createUser());
        const buyerSocket = await connectAs(buyer);

        const noLeak = silent(stranger, 'conversation_updated');
        const noReceipt = silent(buyerSocket, 'message_status_updated');
        stranger.emit('message_read', { conversationId: convoId, senderId: buyer._id.toString() });

        expect(await noLeak).toBe(true);
        expect(await noReceipt).toBe(true);
    });

    it('ignores operator objects instead of ids', async () => {
        const { seller } = await startChat();
        const sellerSocket = await connectAs(seller);
        const none = silent(sellerSocket, 'conversation_updated');
        sellerSocket.emit('message_read', { conversationId: { $ne: null } });
        expect(await none).toBe(true);
    });
});

describe('typing events', () => {
    it('relays typing to the other participant', async () => {
        const { seller, buyer, convoId } = await startChat();
        const sellerSocket = await connectAs(seller);
        const buyerSocket = await connectAs(buyer);

        const typing = next(sellerSocket, 'typing_start');
        buyerSocket.emit('typing_start', { receiverId: seller._id.toString(), conversationId: convoId });
        expect(await typing).toEqual({ senderId: buyer._id.toString(), conversationId: convoId });
    });

    it('does not relay typing from someone outside the conversation', async () => {
        const { seller, convoId } = await startChat();
        const sellerSocket = await connectAs(seller);
        const stranger = await connectAs(await createUser());

        const none = silent(sellerSocket, 'typing_start');
        stranger.emit('typing_start', { receiverId: seller._id.toString(), conversationId: convoId });
        expect(await none).toBe(true);
    });
});

describe('delete_message', () => {
    it('tells the receiver after the sender deleted the message over HTTP', async () => {
        const { seller, buyer, convoId } = await startChat();
        const sent = await sendHttp(buyer, convoId, seller);
        const messageId = sent.body.data._id;
        await api().delete(`/api/messages/${messageId}`).set(auth(buyer));
        const sellerSocket = await connectAs(seller);
        const buyerSocket = await connectAs(buyer);

        const deleted = next(sellerSocket, 'message_deleted');
        buyerSocket.emit('delete_message', { messageId, conversationId: convoId, receiverId: seller._id.toString() });
        expect(await deleted).toEqual({ messageId, conversationId: convoId });
    });

    it('cannot make a message "look deleted" for someone else', async () => {
        const { seller, buyer, convoId } = await startChat();
        const sent = await sendHttp(buyer, convoId, seller);
        const sellerSocket = await connectAs(seller);
        const stranger = await connectAs(await createUser());

        const none = silent(sellerSocket, 'message_deleted');
        stranger.emit('delete_message', {
            messageId: sent.body.data._id,
            conversationId: convoId,
            receiverId: seller._id.toString(),
        });
        expect(await none).toBe(true);
    });
});

describe('message_delivered', () => {
    it('only the receiver can confirm delivery, and the real sender is told', async () => {
        const { seller, buyer, convoId } = await startChat();
        const sent = await sendHttp(buyer, convoId, seller);
        const messageId = sent.body.data._id;
        const buyerSocket = await connectAs(buyer);
        const sellerSocket = await connectAs(seller);

        // The buyer (sender) cannot confirm their own message.
        const none = silent(buyerSocket, 'message_status_updated');
        buyerSocket.emit('message_delivered', { messageId, conversationId: convoId, senderId: buyer._id.toString() });
        expect(await none).toBe(true);

        const status = next(buyerSocket, 'message_status_updated');
        sellerSocket.emit('message_delivered', { messageId, conversationId: convoId, senderId: 'ignored' });
        expect(await status).toEqual({ messageId, status: 'delivered' });
        expect((await Message.findById(messageId)).status).toBe('delivered');
    });
});
