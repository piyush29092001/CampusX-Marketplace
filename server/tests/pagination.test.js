/**
 * Opt-in pagination (performance phase): without ?page/?limit the responses are exactly
 * what they always were; with them, a `pagination` object is added.
 */
const Conversation = require('../models/Conversation').default;
const Message = require('../models/Message').default;
const { api, createUser, auth, createProduct } = require('./helpers');

describe('GET /api/products/my-listings', () => {
    const seed = async (n) => {
        const seller = await createUser();
        for (let i = 0; i < n; i++) {
            // createdAt spaced out so "newest first" is deterministic
            await createProduct(seller, { title: `P${i}`, createdAt: new Date(Date.now() - (n - i) * 1000) });
        }
        return seller;
    };

    it('without paging params: every listing, no pagination key (unchanged)', async () => {
        const seller = await seed(15);
        const res = await api().get('/api/products/my-listings').set(auth(seller));
        expect(res.body.data).toHaveLength(15);
        expect(res.body).not.toHaveProperty('pagination');
    });

    it('with ?page&limit: one page, newest first, plus pagination', async () => {
        const seller = await seed(12);
        const res = await api().get('/api/products/my-listings?page=2&limit=5').set(auth(seller));
        expect(res.body.data.map((p) => p.title)).toEqual(['P6', 'P5', 'P4', 'P3', 'P2']);
        expect(res.body.pagination).toEqual({ total: 12, limit: 5, page: 2, pages: 3 });
    });

    it('still counts inquiries for the listings on the page', async () => {
        const seller = await seed(3);
        const buyer = await createUser();
        const res0 = await api().get('/api/products/my-listings?limit=1').set(auth(seller));
        const newest = res0.body.data[0];
        const convo = await Conversation.create({ participants: [buyer._id, seller._id], product: newest._id });
        await Message.create({ conversation: convo._id, sender: buyer._id, receiver: seller._id, text: 'hi', productId: newest._id });

        const res = await api().get('/api/products/my-listings?limit=1').set(auth(seller));
        expect(res.body.data[0]).toMatchObject({ _id: newest._id, inquiries: 1 });
    });

    it('caps limit at 50', async () => {
        const seller = await seed(1);
        const res = await api().get('/api/products/my-listings?limit=999').set(auth(seller));
        expect(res.body.pagination.limit).toBe(50);
    });
});

describe('GET /api/messages/conversations', () => {
    const seed = async (n) => {
        const me = await createUser();
        for (let i = 0; i < n; i++) {
            const other = await createUser();
            await Conversation.create({
                participants: [me._id, other._id],
                lastMessage: `c${i}`,
                lastMessageAt: new Date(Date.now() - i * 1000), // c0 is the most recent
            });
        }
        return me;
    };

    it('without paging params: unchanged (no pagination key)', async () => {
        const me = await seed(3);
        const res = await api().get('/api/messages/conversations').set(auth(me));
        expect(res.body.data.map((c) => c.lastMessage)).toEqual(['c0', 'c1', 'c2']);
        expect(res.body).not.toHaveProperty('pagination');
    });

    it('with ?page&limit: older conversations are reachable', async () => {
        const me = await seed(5);
        const res = await api().get('/api/messages/conversations?page=2&limit=2').set(auth(me));
        expect(res.body.data.map((c) => c.lastMessage)).toEqual(['c2', 'c3']);
        expect(res.body.pagination).toEqual({ total: 5, limit: 2, page: 2, pages: 3 });
    });
});
