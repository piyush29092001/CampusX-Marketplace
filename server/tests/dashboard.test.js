const Message = require('../models/Message').default;
const Conversation = require('../models/Conversation').default;
const { api, createUser, auth, createProduct, shape } = require('./helpers');

describe('GET /api/dashboard/overview', () => {
    it('requires auth (401)', async () => {
        expect((await api().get('/api/dashboard/overview')).status).toBe(401);
    });

    it('returns the seller metrics', async () => {
        const seller = await createUser();
        const buyer = await createUser();
        const p1 = await createProduct(seller, { views: 10 });
        await createProduct(seller, { views: 5 });
        await createProduct(seller, { status: 'Sold' });

        const convo = await Conversation.create({ participants: [buyer._id, seller._id], product: p1._id });
        await Message.create({ conversation: convo._id, sender: buyer._id, receiver: seller._id, text: 'hi', productId: p1._id });

        const res = await api().get('/api/dashboard/overview').set(auth(seller));

        expect(res.status).toBe(200);
        expect(shape(res.body)).toMatchSnapshot();
        expect(res.body.data).toMatchObject({ activeListings: 2, itemsSold: 0, buyerInquiries: 1 });
        expect(res.body.data.recentTransactions).toHaveLength(3);
    });

    // KNOWN BUG (fix planned): the aggregation matches `seller` (an ObjectId) against the
    // user id as a string, so nothing matches and total views is always 0.
    it('CURRENT BEHAVIOUR: totalViews is always 0', async () => {
        const seller = await createUser();
        await createProduct(seller, { views: 10 });
        const res = await api().get('/api/dashboard/overview').set(auth(seller));
        expect(res.body.data.totalViews).toBe(0);
    });
});
