/**
 * Wanted alerts: users save "keyword + category + price range"; a new matching listing
 * emails them. sendEmail is mocked (tests/setup/mocks.js): nothing is really sent.
 */
const mongoose = require('mongoose');
const sendEmail = require('../utils/sendEmail').default;
const Alert = require('../models/Alert').default;
const { notifyMatchingAlerts, matchesAlert } = require('../services/alerts');
const { api, createUser, auth, productInput } = require('./helpers');

const newAlert = (user, body) => api().post('/api/alerts').set(auth(user)).send(body);
const publish = (seller, overrides = {}) => api().post('/api/products').set(auth(seller)).send(productInput(overrides));
/** Alert emails run after the response; wait until they are done. */
const settle = () => new Promise((r) => setTimeout(r, 150));
const emailedTo = () => sendEmail.mock.calls.map(([o]) => o.email);

describe('alerts API', () => {
    it('requires login (401)', async () => {
        const id = new mongoose.Types.ObjectId();
        for (const res of await Promise.all([
            api().get('/api/alerts'),
            api().post('/api/alerts').send({ keyword: 'x' }),
            api().patch(`/api/alerts/${id}`).send({ active: false }),
            api().delete(`/api/alerts/${id}`),
        ])) {
            expect(res.status).toBe(401);
        }
    });

    it('creates, lists, pauses and deletes my alerts', async () => {
        const me = await createUser();
        const created = await newAlert(me, { keyword: '  Casio Calculator ', category: 'STUDY & ACADEMICS', minPrice: '200', maxPrice: 1000 });
        expect(created.status).toBe(201);
        expect(created.body.data).toMatchObject({ keyword: 'casio calculator', minPrice: 200, maxPrice: 1000, active: true });
        expect(created.body.data.user).toBeUndefined();

        const list = await api().get('/api/alerts').set(auth(me));
        expect(list.body.data).toHaveLength(1);

        const id = created.body.data._id;
        const paused = await api().patch(`/api/alerts/${id}`).set(auth(me)).send({ active: false });
        expect(paused.body.data.active).toBe(false);

        expect((await api().delete(`/api/alerts/${id}`).set(auth(me))).status).toBe(200);
        expect(await Alert.countDocuments({ user: me._id })).toBe(0);
    });

    it('rejects empty alerts, min above max, unknown categories and negative prices', async () => {
        const me = await createUser();
        expect((await newAlert(me, {})).status).toBe(400);
        expect((await newAlert(me, { keyword: 'lamp', minPrice: 900, maxPrice: 100 })).status).toBe(400);
        expect((await newAlert(me, { category: 'WEAPONS' })).status).toBe(400);
        expect((await newAlert(me, { keyword: 'lamp', minPrice: -5 })).status).toBe(400);
        expect((await newAlert(me, { keyword: { $ne: null } })).status).toBe(400);
    });

    it('limits each user to 10 alerts', async () => {
        const me = await createUser();
        await Alert.insertMany(Array.from({ length: 10 }, (_, i) => ({ user: me._id, keyword: `k${i}` })));
        const res = await newAlert(me, { keyword: 'one more' });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('ALERT_LIMIT');
    });

    it("another user's alert cannot be changed or deleted (404)", async () => {
        const owner = await createUser();
        const other = await createUser();
        const id = (await newAlert(owner, { keyword: 'lamp' })).body.data._id;
        expect((await api().patch(`/api/alerts/${id}`).set(auth(other)).send({ active: false })).status).toBe(404);
        expect((await api().delete(`/api/alerts/${id}`).set(auth(other))).status).toBe(404);
        expect(await Alert.countDocuments({ _id: id, active: true })).toBe(1);
    });
});

describe('matching', () => {
    const listing = { title: 'Casio FX-991EX Calculator', description: 'barely used', category: 'STUDY & ACADEMICS', price: 900, tags: [], searchKeywords: [] };

    it('needs every keyword word, the category and the price range', () => {
        expect(matchesAlert({ keyword: 'casio calculator', category: '', minPrice: null, maxPrice: null }, listing)).toBe(true);
        expect(matchesAlert({ keyword: 'casio laptop', category: '', minPrice: null, maxPrice: null }, listing)).toBe(false);
        expect(matchesAlert({ keyword: '', category: 'ELECTRONICS', minPrice: null, maxPrice: null }, listing)).toBe(false);
        expect(matchesAlert({ keyword: '', category: 'STUDY & ACADEMICS', minPrice: 100, maxPrice: 899 }, listing)).toBe(false);
        expect(matchesAlert({ keyword: '', category: 'STUDY & ACADEMICS', minPrice: 900, maxPrice: 900 }, listing)).toBe(true);
    });
});

describe('a new listing emails matching alerts', () => {
    it('emails users whose alert matches, not the others, and never the seller', async () => {
        const seller = await createUser();
        const wantsIt = await createUser();
        const tooCheap = await createUser();
        const otherThing = await createUser();
        await newAlert(wantsIt, { keyword: 'calculator', minPrice: 500, maxPrice: 1000 });
        await newAlert(tooCheap, { keyword: 'calculator', maxPrice: 300 });
        await newAlert(otherThing, { keyword: 'cycle' });
        await newAlert(seller, { keyword: 'calculator' });

        const res = await publish(seller, { title: 'Casio FX-991EX Calculator', price: 900 });
        expect(res.status).toBe(201);
        await settle();

        expect(emailedTo()).toEqual([wantsIt.email]);
        const mail = sendEmail.mock.calls[0][0];
        expect(mail.subject).toContain('Casio FX-991EX Calculator');
        expect(mail.html).toContain(`/product/${res.body.data._id}`);
        expect(mail.html).toContain('/alerts');
        expect(mail.subject).toMatch(/just listed on CollegeMart$/);
        expect(mail.subject).not.toMatch(/hurry/i);
        expect(mail.html).toContain('CollegeMart');
        expect(mail.html).toContain('https://example.com/a.jpg'); // the listing's photo
        expect(mail.unsubscribeUrl).toMatch(/\/alerts$/);
    });

    it('one email per user per listing, then a 15 minute cooldown per alert', async () => {
        const seller = await createUser();
        const buyer = await createUser();
        await newAlert(buyer, { keyword: 'calculator' });
        await newAlert(buyer, { category: 'STUDY & ACADEMICS' });

        await publish(seller);
        await settle();
        expect(emailedTo()).toEqual([buyer.email]); // two matching alerts, one email

        sendEmail.mockClear();
        await publish(seller, { title: 'Another calculator' });
        await settle();
        expect(sendEmail).not.toHaveBeenCalled(); // cooling down
    });

    it('skips paused alerts and unverified emails, and HTML-escapes the title', async () => {
        const seller = await createUser();
        const paused = await createUser();
        const unverified = await createUser({ emailVerified: false });
        const ok = await createUser();
        const p = (await newAlert(paused, { keyword: 'lamp' })).body.data._id;
        await api().patch(`/api/alerts/${p}`).set(auth(paused)).send({ active: false });
        await Alert.create({ user: unverified._id, keyword: 'lamp' });
        await newAlert(ok, { keyword: 'lamp' });

        await publish(seller, { title: 'Desk lamp <script>x</script>', category: 'HOSTEL & LIVING', price: 300 });
        await settle();
        expect(emailedTo()).toEqual([ok.email]);
        expect(sendEmail.mock.calls[0][0].html).not.toContain('<script>');
    });

    it('a failing email never fails the listing, and does not start the cooldown', async () => {
        const seller = await createUser();
        const buyer = await createUser();
        await newAlert(buyer, { keyword: 'calculator' });
        sendEmail.mockRejectedValueOnce(new Error('Resend down'));
        jest.spyOn(console, 'error').mockImplementation(() => {});

        const res = await publish(seller);
        expect(res.status).toBe(201);
        await settle();
        expect((await Alert.findOne({ user: buyer._id })).lastNotifiedAt).toBeNull();
        console.error.mockRestore();
    });

    it('notifyMatchingAlerts returns how many users were emailed', async () => {
        const seller = await createUser();
        const buyer = await createUser();
        await newAlert(buyer, { keyword: 'calculator' });
        const n = await notifyMatchingAlerts({ ...productInput(), _id: new mongoose.Types.ObjectId(), seller: seller._id });
        expect(n).toBe(1);
    });
});
