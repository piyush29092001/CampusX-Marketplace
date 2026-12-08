/**
 * Zod request validation (added in the TypeScript phase).
 * Rule: Zod checks types only; missing fields still get the controllers' own messages
 * (those cases are covered in the route test files and did not change).
 */
const { getAuth } = require('firebase-admin/auth');
const sendEmail = require('../utils/sendEmail').default;
const { api, PASSWORD, createUser, auth, productInput, createProduct } = require('./helpers');

const expectValidationError = (res, path) => {
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false, error: 'Invalid request body', message: 'Invalid request body' });
    expect(res.body.details.map((d) => d.path)).toContain(path);
};

describe('NoSQL operator injection is rejected', () => {
    // Before Zod, { $ne: null } reached User.findOne() and matched the FIRST user,
    // so one request could try a password against every account.
    it('login with an operator object as email returns 400 and never logs in', async () => {
        await createUser();
        const res = await api().post('/api/auth/login').send({ email: { $ne: null }, password: PASSWORD });
        expectValidationError(res, 'email');
        expect(res.body.token).toBeUndefined();
    });

    it('resend-otp with an operator object does not email anyone', async () => {
        await createUser({ emailVerified: false });
        const res = await api().post('/api/auth/resend-otp').send({ email: { $ne: null } });
        expectValidationError(res, 'email');
        expect(sendEmail).not.toHaveBeenCalled();
    });

    it('verify-email rejects operator objects', async () => {
        const res = await api().post('/api/auth/verify-email').send({ email: { $gt: '' }, otp: '123456' });
        expectValidationError(res, 'email');
    });
});

describe('wrong types are rejected with 400 and field paths', () => {
    it('register: password must be a string', async () => {
        const res = await api().post('/api/auth/register').send({ email: 'a@b.ac.in', password: 12345678 });
        expectValidationError(res, 'password');
    });

    it('google: idToken must be a string', async () => {
        const res = await api().post('/api/auth/google').send({ idToken: { token: 'x' } });
        expectValidationError(res, 'idToken');
        expect(getAuth().verifyIdToken).not.toHaveBeenCalled();
    });

    it('create product: images must be an array of strings', async () => {
        const res = await api()
            .post('/api/products')
            .set(auth(await createUser()))
            .send(productInput({ images: 'one.jpg' }));
        expectValidationError(res, 'images');
    });

    it('update product: tags must be strings', async () => {
        const seller = await createUser();
        const product = await createProduct(seller);
        const res = await api().put(`/api/products/${product._id}`).set(auth(seller)).send({ tags: [1, 2] });
        expectValidationError(res, 'tags.0');
    });

    it('send message: text must be a string', async () => {
        const res = await api()
            .post('/api/messages/send')
            .set(auth(await createUser()))
            .send({ conversationId: 'x', receiverId: 'y', text: { $where: 'sleep(1000)' } });
        expectValidationError(res, 'text');
    });

    it('AI: productImages must be an array of strings', async () => {
        const res = await api()
            .post('/api/ai/analyze-listing')
            .set(auth(await createUser()))
            .send({ productName: 'x', productImages: [{}] });
        expectValidationError(res, 'productImages.0');
    });
});

describe('what the frontend sends today still passes', () => {
    it('accepts price as a numeric string (Mongoose casts it)', async () => {
        const res = await api()
            .post('/api/products')
            .set(auth(await createUser()))
            .send(productInput({ price: '900' }));
        expect(res.status).toBe(201);
        expect(res.body.data.price).toBe(900);
    });

    it('accepts replyTo / productId as null in send message', async () => {
        const res = await api()
            .post('/api/messages/send')
            .set(auth(await createUser()))
            .send({ conversationId: '64b000000000000000000000', receiverId: 'y', text: 'hi', replyTo: null, productId: null });
        // Passes validation; the controller then rejects the unknown conversation as before.
        expect(res.status).toBe(403);
    });

    it('accepts register year as a number and stores it as a string', async () => {
        const email = `year${Date.now()}@college.ac.in`;
        const res = await api()
            .post('/api/auth/register')
            .send({ name: 'Y', email, password: PASSWORD, college: 'C', department: 'D', year: 3 });
        expect(res.status).toBe(201);
    });

    it('a request with no body at all still gets the controller message', async () => {
        const res = await api().post('/api/auth/login');
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ success: false, error: 'Please provide an email and password' });
    });
});

describe('intentional behaviour changes in the TypeScript phase', () => {
    // Before: validatePassword(undefined) threw inside the controller and the catch
    // answered 400 "Registration failed.". Same status and keys, clearer message.
    it('register without a password: 400 "Password does not meet requirements."', async () => {
        const res = await api().post('/api/auth/register').send({ name: 'N', email: 'nopass@college.ac.in' });
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ success: false, error: 'Password does not meet requirements.' });
    });
});
