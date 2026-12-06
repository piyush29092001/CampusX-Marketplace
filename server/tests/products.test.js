const mongoose = require('mongoose');
const Product = require('../models/Product').default;
const Message = require('../models/Message').default;
const Conversation = require('../models/Conversation').default;
const { api, createUser, auth, productInput, createProduct, shape } = require('./helpers');

const missingId = () => new mongoose.Types.ObjectId().toString();

describe('GET /api/products', () => {
    it('returns available products with the seller populated and pagination info', async () => {
        const seller = await createUser();
        await createProduct(seller);
        await createProduct(seller, { status: 'Sold' });
        await createProduct(seller, { status: 'Draft' });

        const res = await api().get('/api/products');

        expect(res.status).toBe(200);
        expect(shape(res.body)).toMatchSnapshot();
        expect(res.body.data).toHaveLength(1); // only status=Available
        expect(res.body.pagination).toEqual({ total: 1, limit: 12, page: 1, pages: 1 });
        expect(res.body.data[0].seller).toEqual({
            _id: seller._id.toString(),
            name: seller.name,
            avatar: seller.avatar,
            college: seller.college,
            isVerified: true,
        });
    });

    it('caps limit at 50 and repairs invalid page/limit values', async () => {
        const seller = await createUser();
        await createProduct(seller);
        const big = await api().get('/api/products?limit=100000');
        expect(big.body.pagination.limit).toBe(50);
        const bad = await api().get('/api/products?limit=abc&page=-3');
        expect(bad.status).toBe(200);
        expect(bad.body.pagination).toMatchObject({ limit: 12, page: 1 });
    });

    it('paginates with page and limit', async () => {
        const seller = await createUser();
        for (let i = 0; i < 5; i++) await createProduct(seller, { title: `Item ${i}` });

        const res = await api().get('/api/products?page=2&limit=2');
        expect(res.body.data).toHaveLength(2);
        expect(res.body.pagination).toEqual({ total: 5, limit: 2, page: 2, pages: 3 });
    });

    it('sorts newest first by default', async () => {
        const seller = await createUser();
        await createProduct(seller, { title: 'Old' });
        await new Promise((r) => setTimeout(r, 10));
        await createProduct(seller, { title: 'New' });
        const res = await api().get('/api/products');
        expect(res.body.data.map((p) => p.title)).toEqual(['New', 'Old']);
    });

    it('sorts by price with sort=lowest / sort=highest', async () => {
        const seller = await createUser();
        await createProduct(seller, { price: 500 });
        await createProduct(seller, { price: 100 });
        await createProduct(seller, { price: 300 });

        const low = await api().get('/api/products?sort=lowest');
        expect(low.body.data.map((p) => p.price)).toEqual([100, 300, 500]);
        const high = await api().get('/api/products?sort=highest');
        expect(high.body.data.map((p) => p.price)).toEqual([500, 300, 100]);
    });

    it('filters by category, subcategory, condition and college', async () => {
        const seller = await createUser({ college: 'IIT X' });
        await createProduct(seller, { category: 'ELECTRONICS', subcategory: 'Phones', condition: 'Good', college: 'IIT X' });
        await createProduct(seller, { category: 'ELECTRONICS', subcategory: 'Laptops', condition: 'Fair', college: 'IIT X' });
        await createProduct(seller, { category: 'HOSTEL & LIVING', college: 'NIT Y' });

        const count = async (qs) => (await api().get(`/api/products?${qs}`)).body.data.length;
        expect(await count('category=ELECTRONICS')).toBe(2);
        expect(await count('category=ELECTRONICS&subcategory=Phones')).toBe(1);
        expect(await count('condition=Fair')).toBe(1);
        expect(await count('college=NIT%20Y')).toBe(1);
    });

    it('searches title/keywords with the text index', async () => {
        const seller = await createUser();
        await createProduct(seller, { title: 'Arduino Uno kit', searchKeywords: ['arduino'] });
        await createProduct(seller, { title: 'Hostel mattress', category: 'HOSTEL & LIVING', searchKeywords: ['mattress'] });

        const res = await api().get('/api/products?keyword=arduino');
        expect(res.status).toBe(200);
        expect(res.body.data.map((p) => p.title)).toEqual(['Arduino Uno kit']);
    });
});

describe('GET /api/products/:id', () => {
    it('returns the product with seller details', async () => {
        const seller = await createUser();
        const product = await createProduct(seller);
        const res = await api().get(`/api/products/${product._id}`);
        expect(res.status).toBe(200);
        expect(shape(res.body)).toMatchSnapshot();
        expect(res.body.data.title).toBe(product.title);
    });

    it('increments views for visitors but not for the seller', async () => {
        const seller = await createUser();
        const visitor = await createUser();
        const product = await createProduct(seller);

        const anon = await api().get(`/api/products/${product._id}`);
        expect(anon.body.data.views).toBe(1);
        await api().get(`/api/products/${product._id}`).set(auth(visitor));
        await api().get(`/api/products/${product._id}`).set(auth(seller));

        expect((await Product.findById(product._id)).views).toBe(2);
    });

    it('returns 404 for an id that does not exist', async () => {
        const res = await api().get(`/api/products/${missingId()}`);
        expect(res.status).toBe(404);
        expect(res.body).toEqual({ success: false, error: 'Product not found' });
    });

    it('returns 400 PRODUCT_NOT_FOUND for a malformed id', async () => {
        const res = await api().get('/api/products/not-an-id');
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ success: false, error: 'PRODUCT_NOT_FOUND' });
    });
});

describe('POST /api/products', () => {
    it('requires auth (401)', async () => {
        const res = await api().post('/api/products').send(productInput());
        expect(res.status).toBe(401);
    });

    it('creates a listing owned by the caller, with college from their profile', async () => {
        const user = await createUser({ college: 'BITS Z' });
        const res = await api().post('/api/products').set(auth(user)).send(productInput());

        expect(res.status).toBe(201);
        expect(shape(res.body)).toMatchSnapshot();
        expect(res.body.data).toMatchObject({ seller: user._id.toString(), college: 'BITS Z', status: 'Available', views: 0 });
    });

    it('ignores a seller id sent in the body', async () => {
        const user = await createUser();
        const other = await createUser();
        const res = await api().post('/api/products').set(auth(user)).send(productInput({ seller: other._id }));
        expect(res.body.data.seller).toBe(user._id.toString());
    });

    it('returns 400 with the Mongoose message when validation fails', async () => {
        const user = await createUser();
        const res = await api().post('/api/products').set(auth(user)).send(productInput({ title: undefined, images: [] }));
        expect(res.status).toBe(400);
        expect(res.body.success).toBe(false);
        expect(res.body.error).toMatch(/Please add a title/);
    });

    // Fixed in the security phase: the whole body used to be saved.
    it('ignores fields the seller must not control (views, status, AI price, seller, college)', async () => {
        const user = await createUser({ college: 'BITS Z' });
        const other = await createUser();
        const res = await api()
            .post('/api/products')
            .set(auth(user))
            .send(productInput({ views: 9999, status: 'Sold', aiEstimatedPrice: 1, seller: other._id, college: 'Fake U' }));
        expect(res.status).toBe(201);
        expect(res.body.data).toMatchObject({ views: 0, status: 'Available', seller: user._id.toString(), college: 'BITS Z' });
        expect(res.body.data.aiEstimatedPrice).toBeUndefined();
    });
});

describe('GET /api/products/my-listings', () => {
    it('requires auth (401)', async () => {
        expect((await api().get('/api/products/my-listings')).status).toBe(401);
    });

    it("returns all of the caller's listings (any status) with distinct inquiry counts", async () => {
        const seller = await createUser();
        const buyerA = await createUser();
        const buyerB = await createUser();
        const p1 = await createProduct(seller, { title: 'P1' });
        await createProduct(seller, { title: 'P2', status: 'Sold' });
        await createProduct(buyerA, { title: 'Not mine' });

        const convo = await Conversation.create({ participants: [buyerA._id, seller._id], product: p1._id });
        const msg = (sender) => ({ conversation: convo._id, sender: sender._id, receiver: seller._id, text: 'hi', productId: p1._id });
        // buyer A asks twice about P1 => still 1 inquiry; buyer B once => 2 total
        await Message.create([msg(buyerA), msg(buyerA), msg(buyerB)]);

        const res = await api().get('/api/products/my-listings').set(auth(seller));
        expect(res.status).toBe(200);
        expect(shape(res.body)).toMatchSnapshot();
        const byTitle = Object.fromEntries(res.body.data.map((p) => [p.title, p.inquiries]));
        expect(byTitle).toEqual({ P1: 2, P2: 0 });
    });
});

describe('PUT /api/products/:id', () => {
    it('lets the owner edit allowed fields only', async () => {
        const seller = await createUser();
        const product = await createProduct(seller);
        const res = await api()
            .put(`/api/products/${product._id}`)
            .set(auth(seller))
            .send({ title: 'Edited', price: 1, status: 'Sold', views: 500 });

        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({ title: 'Edited', price: 1, status: 'Available', views: 0 });
    });

    it('returns 403 for someone else', async () => {
        const product = await createProduct(await createUser());
        const res = await api().put(`/api/products/${product._id}`).set(auth(await createUser())).send({ title: 'x' });
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ success: false, error: 'You are not authorized to edit this listing.' });
    });

    it('returns 404 for a missing product', async () => {
        const res = await api().put(`/api/products/${missingId()}`).set(auth(await createUser())).send({});
        expect(res.status).toBe(404);
    });

    it('returns 400 for an invalid value', async () => {
        const seller = await createUser();
        const product = await createProduct(seller);
        const res = await api().put(`/api/products/${product._id}`).set(auth(seller)).send({ condition: 'Broken' });
        expect(res.status).toBe(400);
        expect(res.body.success).toBe(false);
    });
});

describe('PUT /api/products/:id/status', () => {
    it('lets the owner change status', async () => {
        const seller = await createUser();
        const product = await createProduct(seller);
        const res = await api().put(`/api/products/${product._id}/status`).set(auth(seller)).send({ status: 'Sold' });
        expect(res.status).toBe(200);
        expect(res.body.data.status).toBe('Sold');
    });

    it('returns 403 for someone else', async () => {
        const product = await createProduct(await createUser());
        const res = await api().put(`/api/products/${product._id}/status`).set(auth(await createUser())).send({ status: 'Sold' });
        expect(res.status).toBe(403);
        expect(res.body).toEqual({ success: false, error: 'Not authorized' });
    });

    it('CURRENT BEHAVIOUR: an invalid status returns 500 (validation error is not mapped to 400)', async () => {
        const seller = await createUser();
        const product = await createProduct(seller);
        const res = await api().put(`/api/products/${product._id}/status`).set(auth(seller)).send({ status: 'Gone' });
        expect(res.status).toBe(500);
        expect(res.body).toEqual({ success: false, error: 'Failed to update status' });
    });
});

describe('DELETE /api/products/:id', () => {
    it('lets the owner delete', async () => {
        const seller = await createUser();
        const product = await createProduct(seller);
        const res = await api().delete(`/api/products/${product._id}`).set(auth(seller));
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, data: {} });
        expect(await Product.findById(product._id)).toBeNull();
    });

    it('returns 403 for someone else and keeps the product', async () => {
        const product = await createProduct(await createUser());
        const res = await api().delete(`/api/products/${product._id}`).set(auth(await createUser()));
        expect(res.status).toBe(403);
        expect(await Product.findById(product._id)).not.toBeNull();
    });

    it('returns 404 for a missing product', async () => {
        const res = await api().delete(`/api/products/${missingId()}`).set(auth(await createUser()));
        expect(res.status).toBe(404);
    });
});
