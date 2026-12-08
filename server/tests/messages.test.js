const mongoose = require('mongoose');
const sendEmail = require('../utils/sendEmail').default;
const Conversation = require('../models/Conversation').default;
const Message = require('../models/Message').default;
const { api, createUser, auth, createProduct, shape } = require('./helpers');

/** Buyer pings the seller about a product, exactly like the "Contact seller" button. */
const startChat = async () => {
    const seller = await createUser({ name: 'Seller' });
    const buyer = await createUser({ name: 'Buyer' });
    const product = await createProduct(seller);
    const res = await api().post('/api/messages/start').set(auth(buyer)).send({ productId: product._id });
    return { seller, buyer, product, convoId: res.body.data._id, res };
};

const send = (from, convoId, to, body = {}) =>
    api()
        .post('/api/messages/send')
        .set(auth(from))
        .send({ conversationId: convoId, receiverId: to._id, text: 'Is it available?', ...body });

it('every /api/messages route requires auth (401)', async () => {
    const id = new mongoose.Types.ObjectId();
    const calls = [
        api().post('/api/messages/start'),
        api().post('/api/messages/send'),
        api().get('/api/messages/conversations'),
        api().get(`/api/messages/${id}`),
        api().delete(`/api/messages/conversations/${id}`),
        api().delete(`/api/messages/${id}`),
    ];
    for (const res of await Promise.all(calls)) expect(res.status).toBe(401);
});

describe('POST /api/messages/start', () => {
    it('returns 400 without a productId', async () => {
        const res = await api().post('/api/messages/start').set(auth(await createUser())).send({});
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ success: false, error: 'Product ID is required' });
    });

    it('returns 404 for an unknown product', async () => {
        const res = await api()
            .post('/api/messages/start')
            .set(auth(await createUser()))
            .send({ productId: new mongoose.Types.ObjectId() });
        expect(res.status).toBe(404);
    });

    it('returns 400 when messaging yourself', async () => {
        const seller = await createUser();
        const product = await createProduct(seller);
        const res = await api().post('/api/messages/start').set(auth(seller)).send({ productId: product._id });
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ success: false, error: 'You cannot message yourself' });
    });

    it('creates a conversation plus an automatic "interested" message', async () => {
        const { seller, buyer, product, convoId, res } = await startChat();

        expect(res.status).toBe(200);
        expect(shape(res.body)).toMatchSnapshot();
        expect(res.body.data.product._id).toBe(product._id.toString());
        expect(res.body.data.lastMessage).toBe('I am interested in this product.');
        expect(res.body.data.unreadCounts).toEqual({ [buyer._id]: 0, [seller._id]: 1 });

        const msgs = await Message.find({ conversation: convoId });
        expect(msgs).toHaveLength(1);
        expect(msgs[0]).toMatchObject({ productName: product.title, status: 'sent' });
    });

    it('reuses the same conversation for the same buyer/seller pair, even for another product', async () => {
        const { seller, buyer, convoId } = await startChat();
        const other = await createProduct(seller, { title: 'Second item' });

        const res = await api().post('/api/messages/start').set(auth(buyer)).send({ productId: other._id });

        expect(res.body.data._id).toBe(convoId);
        expect(res.body.data.product._id).toBe(other._id.toString());
        expect(await Conversation.countDocuments()).toBe(1);
    });

    it('un-hides a conversation the buyer had deleted, without showing old history', async () => {
        const { buyer, product, convoId } = await startChat();
        await api().delete(`/api/messages/conversations/${convoId}`).set(auth(buyer));

        await api().post('/api/messages/start').set(auth(buyer)).send({ productId: product._id });

        const convo = await Conversation.findById(convoId);
        expect(convo.hiddenFor).toHaveLength(0);
        const visible = await api().get(`/api/messages/${convoId}`).set(auth(buyer));
        expect(visible.body.data).toHaveLength(1); // only the new "interested" message
    });
});

describe('POST /api/messages/send', () => {
    it('stores the message, updates the conversation and returns both', async () => {
        const { seller, buyer, convoId } = await startChat();
        const res = await send(buyer, convoId, seller);

        expect(res.status).toBe(200);
        expect(shape(res.body)).toMatchSnapshot();
        expect(res.body.data).toMatchObject({ text: 'Is it available?', type: 'text', status: 'sent', sender: buyer._id.toString() });
        expect(res.body.conversation.lastMessage).toBe('Is it available?');
        expect(res.body.conversation.unreadCounts[seller._id]).toBe(2);
    });

    it('shows [IMAGE] as the last message for image messages', async () => {
        const { seller, buyer, convoId } = await startChat();
        const res = await send(buyer, convoId, seller, { type: 'image', text: '', imageUrl: 'https://img' });
        expect(res.body.conversation.lastMessage).toBe('[IMAGE]');
        expect(res.body.data.imageUrl).toBe('https://img');
    });

    it('returns 403 when the sender is not in the conversation', async () => {
        const { seller, convoId } = await startChat();
        const res = await send(await createUser(), convoId, seller);
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ success: false, error: 'Unauthorized to send to this conversation' });
    });

    // Fixed in the security phase: any user id used to be accepted as receiver.
    it('returns 403 when the receiver is not in the conversation', async () => {
        const { buyer, convoId } = await startChat();
        const stranger = await createUser();
        const res = await send(buyer, convoId, stranger);
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ success: false, error: 'Receiver is not part of this conversation' });
        expect(await Message.countDocuments()).toBe(1); // only the automatic first message
    });

    it('returns 403 when the sender names themself as receiver', async () => {
        const { buyer, convoId } = await startChat();
        const res = await send(buyer, convoId, buyer);
        expect(res.status).toBe(403);
    });

    it('accepts a reply to a message in the same conversation', async () => {
        const { seller, buyer, convoId } = await startChat();
        const first = await send(buyer, convoId, seller);
        const res = await send(seller, convoId, buyer, { replyTo: first.body.data._id });
        expect(res.status).toBe(200);
        expect(res.body.data.replyTo).toBe(first.body.data._id);
    });

    it('rejects a reply that quotes a message from another conversation (400)', async () => {
        const a = await startChat();
        const b = await startChat();
        const secret = await send(a.buyer, a.convoId, a.seller, { text: 'private' });
        const res = await send(b.buyer, b.convoId, b.seller, { replyTo: secret.body.data._id });
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ success: false, error: 'Invalid reply target' });
    });

    it('rejects a malformed replyTo id (400)', async () => {
        const { seller, buyer, convoId } = await startChat();
        const res = await send(buyer, convoId, seller, { replyTo: 'not-an-id' });
        expect(res.status).toBe(400);
    });

    // KNOWN BUG (fix planned): without Socket.IO (which is the case on Vercel),
    // the "offline receiver" email branch is never reached.
    it('CURRENT BEHAVIOUR: sends no offline email when Socket.IO is not running', async () => {
        const { seller, buyer, convoId } = await startChat();
        await send(buyer, convoId, seller);
        expect(sendEmail).not.toHaveBeenCalled();
    });
});

describe('GET /api/messages/conversations', () => {
    it('lists my conversations, newest activity first, hiding deleted ones', async () => {
        const a = await startChat();
        const b = await startChat();
        // Reuse buyer A as the buyer in a second chat
        const seller3 = await createUser();
        const p3 = await createProduct(seller3);
        const third = await api().post('/api/messages/start').set(auth(a.buyer)).send({ productId: p3._id });

        await api().delete(`/api/messages/conversations/${a.convoId}`).set(auth(a.buyer));

        const res = await api().get('/api/messages/conversations').set(auth(a.buyer));
        expect(res.status).toBe(200);
        expect(shape(res.body)).toMatchSnapshot();
        expect(res.body.data.map((c) => c._id)).toEqual([third.body.data._id]);
        expect(res.body.data.map((c) => c._id)).not.toContain(b.convoId);
    });
});

describe('GET /api/messages/:conversationId', () => {
    it('returns messages oldest-first and marks them read for the reader', async () => {
        const { seller, buyer, convoId } = await startChat();
        await send(buyer, convoId, seller, { text: 'second' });

        const res = await api().get(`/api/messages/${convoId}`).set(auth(seller));

        expect(res.status).toBe(200);
        expect(shape(res.body)).toMatchSnapshot();
        expect(res.body.data.map((m) => m.text)).toEqual(['I am interested in this product.', 'second']);
        expect(await Message.countDocuments({ receiver: seller._id, status: 'read' })).toBe(2);
        const convo = await Conversation.findById(convoId);
        expect(convo.get(`unreadCounts.${seller._id}`)).toBe(0);
    });

    it('returns 403 for a non-participant', async () => {
        const { convoId } = await startChat();
        const res = await api().get(`/api/messages/${convoId}`).set(auth(await createUser()));
        expect(res.status).toBe(403);
    });

    it('returns 404 for an unknown conversation', async () => {
        const res = await api().get(`/api/messages/${new mongoose.Types.ObjectId()}`).set(auth(await createUser()));
        expect(res.status).toBe(404);
    });
});

describe('DELETE /api/messages/conversations/:conversationId', () => {
    it('hides the conversation for me only', async () => {
        const { seller, buyer, convoId } = await startChat();
        const res = await api().delete(`/api/messages/conversations/${convoId}`).set(auth(buyer));
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, data: {} });

        const sellerView = await api().get('/api/messages/conversations').set(auth(seller));
        expect(sellerView.body.data).toHaveLength(1);
    });

    it('returns 403 for a non-participant', async () => {
        const { convoId } = await startChat();
        const res = await api().delete(`/api/messages/conversations/${convoId}`).set(auth(await createUser()));
        expect(res.status).toBe(403);
    });
});

describe('DELETE /api/messages/:messageId', () => {
    it('lets the sender delete for everyone (content wiped, record kept)', async () => {
        const { seller, buyer, convoId } = await startChat();
        const sent = await send(buyer, convoId, seller);
        const res = await api().delete(`/api/messages/${sent.body.data._id}`).set(auth(buyer));

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, data: { _id: sent.body.data._id } });
        const msg = await Message.findById(sent.body.data._id);
        expect(msg).toMatchObject({ deletedForEveryone: true, text: '', imageUrl: '' });
    });

    it('returns 403 for the receiver', async () => {
        const { seller, buyer, convoId } = await startChat();
        const sent = await send(buyer, convoId, seller);
        const res = await api().delete(`/api/messages/${sent.body.data._id}`).set(auth(seller));
        expect(res.status).toBe(403);
    });

    it('returns 404 for an unknown message', async () => {
        const res = await api().delete(`/api/messages/${new mongoose.Types.ObjectId()}`).set(auth(await createUser()));
        expect(res.status).toBe(404);
    });
});

describe('delivery and read ticks without sockets (polling, as on Vercel)', () => {
    const updates = (user, convoId, since) =>
        api().get(`/api/messages/${convoId}/updates`).query({ since }).set(auth(user));

    it('the receiver loading their inbox marks messages "delivered"', async () => {
        const { seller, buyer, convoId } = await startChat();
        const sent = await send(buyer, convoId, seller);
        expect((await Message.findById(sent.body.data._id)).status).toBe('sent');

        const res = await api().get('/api/messages/conversations').set(auth(seller));
        expect(res.status).toBe(200);
        expect((await Message.findById(sent.body.data._id)).status).toBe('delivered');
        // The sender's own inbox never marks their outgoing messages delivered.
        const other = await send(seller, convoId, buyer);
        await api().get('/api/messages/conversations').set(auth(seller));
        expect((await Message.findById(other.body.data._id)).status).toBe('sent');
    });

    it('updates: returns only what changed since `since`, and marks incoming messages read', async () => {
        const { seller, buyer, convoId } = await startChat();
        const first = await updates(seller, convoId, new Date(0).toISOString());
        expect(first.status).toBe(200);
        expect(typeof first.body.serverTime).toBe('string');
        expect(first.body.data.every((m) => m.status === 'read')).toBe(true); // seller is viewing

        // Nothing new: once past the 2 s overlap, older messages are not sent again.
        await new Promise((r) => setTimeout(r, 2100));
        const quiet = await updates(seller, convoId, new Date().toISOString());
        expect(quiet.body.data).toEqual([]);

        const sent = await send(buyer, convoId, seller, { text: 'still there?' });
        const next = await updates(seller, convoId, quiet.body.serverTime);
        expect(next.body.data.map((m) => m.text)).toEqual(['still there?']);
        expect(next.body.data[0].status).toBe('read');
        expect(next.body.data[0]._id).toBe(sent.body.data._id);

        // The buyer's next check sees their message's new status (the read tick).
        const forBuyer = await updates(buyer, convoId, quiet.body.serverTime);
        expect(forBuyer.body.data.find((m) => m._id === sent.body.data._id).status).toBe('read');
        const convo = await Conversation.findById(convoId);
        expect(convo.unreadCounts.get(String(seller._id))).toBe(0);
    });

    it('updates: 400 without a valid since, 403 for non-participants, 404 for unknown chats, 401 without login', async () => {
        const { seller, convoId } = await startChat();
        const stranger = await createUser();
        expect((await api().get(`/api/messages/${convoId}/updates`).set(auth(seller))).status).toBe(400);
        expect((await updates(stranger, convoId, new Date().toISOString())).status).toBe(403);
        expect((await updates(seller, new mongoose.Types.ObjectId(), new Date().toISOString())).status).toBe(404);
        expect((await api().get(`/api/messages/${convoId}/updates?since=${new Date().toISOString()}`)).status).toBe(401);
    });
});
