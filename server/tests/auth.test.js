const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const { getAuth } = require('firebase-admin/auth');
const sendEmail = require('../utils/sendEmail').default;
const User = require('../models/User').default;
const { api, PASSWORD, uniqueEmail, createUser, auth, shape } = require('./helpers');

const signupBody = (overrides = {}) => ({
    name: 'New Student',
    email: uniqueEmail('signup'),
    password: PASSWORD,
    college: 'Test College',
    department: 'CSE',
    year: '2',
    ...overrides,
});

/** The OTP the API "emailed" on the most recent sendEmail call. */
const lastOtp = () => sendEmail.mock.calls.at(-1)[0].otp;

describe('POST /api/auth/register', () => {
    it('rejects a weak password with 400', async () => {
        const res = await api().post('/api/auth/register').send(signupBody({ password: 'weak' }));
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ success: false, error: 'Password does not meet requirements.' });
    });

    it('creates an unverified user, emails a 6-digit OTP and returns 201', async () => {
        const body = signupBody();
        const res = await api().post('/api/auth/register').send(body);

        expect(res.status).toBe(201);
        expect(res.body).toEqual({ success: true, message: 'OTP sent to email. Please verify.' });
        expect(sendEmail).toHaveBeenCalledWith({ email: body.email, otp: expect.stringMatching(/^\d{6}$/) });

        const user = await User.findOne({ email: body.email }).select('+password +otpHash');
        expect(user.emailVerified).toBe(false);
        expect(user.isVerified).toBe(true); // .ac.in domain => college-verified badge
        expect(user.password).not.toBe(PASSWORD); // hashed
        expect(user.otpHash).toBeTruthy();
    });

    it('re-sends an OTP (200) when the email exists but is not verified', async () => {
        const existing = await createUser({ emailVerified: false });
        const res = await api().post('/api/auth/register').send(signupBody({ email: existing.email }));
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, message: 'Your account is not verified yet. We have sent a new verification code.' });
    });

    it('rejects an already verified email with 400 EMAIL_ALREADY_REGISTERED', async () => {
        const existing = await createUser();
        const res = await api().post('/api/auth/register').send(signupBody({ email: existing.email }));
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ success: false, error: 'EMAIL_ALREADY_REGISTERED', message: 'This email is already registered.' });
    });

    it('rejects an email that belongs to a Google account with 400 AUTH_PROVIDER_GOOGLE', async () => {
        const existing = await createUser({ provider: 'google', password: undefined });
        const res = await api().post('/api/auth/register').send(signupBody({ email: existing.email }));
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('AUTH_PROVIDER_GOOGLE');
    });

    it('returns 422 EMAIL_DELIVERY_FAILED when the email provider fails', async () => {
        sendEmail.mockRejectedValueOnce(new Error('resend down'));
        const res = await api().post('/api/auth/register').send(signupBody());
        expect(res.status).toBe(422);
        expect(res.body).toEqual({
            success: false,
            code: 'EMAIL_DELIVERY_FAILED',
            message: 'Email could not be sent. Please check the email address or email service configuration.',
        });
    });
});

describe('POST /api/auth/verify-email', () => {
    const registerAndGetOtp = async () => {
        const body = signupBody();
        await api().post('/api/auth/register').send(body);
        return { email: body.email, otp: lastOtp() };
    };

    it('requires email and otp (400)', async () => {
        const res = await api().post('/api/auth/verify-email').send({});
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ success: false, error: 'Please provide email and OTP' });
    });

    it('returns 400 for an unknown email', async () => {
        const res = await api().post('/api/auth/verify-email').send({ email: 'nobody@x.ac.in', otp: '123456' });
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ success: false, error: 'Invalid verification.' });
    });

    it('verifies the email with the correct OTP', async () => {
        const { email, otp } = await registerAndGetOtp();
        const res = await api().post('/api/auth/verify-email').send({ email, otp });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, message: 'Email verified successfully.' });
        expect((await User.findOne({ email })).emailVerified).toBe(true);
    });

    it('rejects a wrong OTP with 400 INVALID_OTP', async () => {
        const { email, otp } = await registerAndGetOtp();
        const wrong = otp === '111111' ? '222222' : '111111';
        const res = await api().post('/api/auth/verify-email').send({ email, otp: wrong });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('INVALID_OTP');
    });

    it('locks the code after 5 wrong attempts, even if the 6th is correct', async () => {
        const { email, otp } = await registerAndGetOtp();
        const wrong = otp === '111111' ? '222222' : '111111';
        for (let i = 0; i < 5; i++) {
            const res = await api().post('/api/auth/verify-email').send({ email, otp: wrong });
            expect(res.body.error).toBe('INVALID_OTP');
        }
        const res = await api().post('/api/auth/verify-email').send({ email, otp });
        expect(res.status).toBe(400);
        expect(res.body).toEqual({
            success: false,
            error: 'OTP_EXPIRED',
            message: 'Too many wrong attempts. Please request a new code.',
        });
        expect((await User.findOne({ email })).emailVerified).toBe(false);
    });

    it('counts parallel wrong guesses (no race past the limit)', async () => {
        const { email, otp } = await registerAndGetOtp();
        const wrong = otp === '111111' ? '222222' : '111111';
        const results = await Promise.all(
            Array.from({ length: 10 }, () => api().post('/api/auth/verify-email').send({ email, otp: wrong }))
        );
        expect(results.filter((r) => r.body.error === 'INVALID_OTP')).toHaveLength(5);
        expect((await User.findOne({ email }).select('+otpAttempts')).otpAttempts).toBe(5);
    });

    it('a new code from resend-otp resets the attempt counter', async () => {
        const { email } = await registerAndGetOtp();
        await User.updateOne({ email }, { otpAttempts: 5, otpExpiresAt: new Date(Date.now() + 60 * 1000) });
        await api().post('/api/auth/resend-otp').send({ email });
        const res = await api().post('/api/auth/verify-email').send({ email, otp: lastOtp() });
        expect(res.status).toBe(200);
    });

    it('rejects an expired OTP with 400 OTP_EXPIRED', async () => {
        const { email, otp } = await registerAndGetOtp();
        await User.updateOne({ email }, { otpExpiresAt: new Date(Date.now() - 1000) });
        const res = await api().post('/api/auth/verify-email').send({ email, otp });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('OTP_EXPIRED');
    });

    it('returns 200 when the email is already verified', async () => {
        const user = await createUser();
        const res = await api().post('/api/auth/verify-email').send({ email: user.email, otp: '000000' });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, message: 'This email is already verified. Please log in.' });
    });
});

describe('POST /api/auth/resend-otp', () => {
    it('requires an email (400)', async () => {
        const res = await api().post('/api/auth/resend-otp').send({});
        expect(res.status).toBe(400);
    });

    it('returns 400 for an unknown user', async () => {
        const res = await api().post('/api/auth/resend-otp').send({ email: 'nobody@x.ac.in' });
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ success: false, error: 'User does not exist.' });
    });

    it('returns 400 EMAIL_ALREADY_VERIFIED for a verified user', async () => {
        const user = await createUser();
        const res = await api().post('/api/auth/resend-otp').send({ email: user.email });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('EMAIL_ALREADY_VERIFIED');
    });

    it('enforces a 60-second cooldown with 429 RATE_LIMIT', async () => {
        const user = await createUser({ emailVerified: false, otpExpiresAt: new Date(Date.now() + 10 * 60 * 1000) });
        const res = await api().post('/api/auth/resend-otp').send({ email: user.email });
        expect(res.status).toBe(429);
        expect(res.body.error).toBe('RATE_LIMIT');
        expect(res.body.message).toMatch(/^Please wait \d+ seconds before requesting another code\.$/);
    });

    it('sends a new OTP after the cooldown', async () => {
        const user = await createUser({ emailVerified: false, otpExpiresAt: new Date(Date.now() + 8 * 60 * 1000) });
        const res = await api().post('/api/auth/resend-otp').send({ email: user.email });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, message: 'A new verification code has been sent.' });
        expect(sendEmail).toHaveBeenCalledTimes(1);
    });
});

describe('POST /api/auth/login', () => {
    it('requires email and password (400)', async () => {
        const res = await api().post('/api/auth/login').send({ email: 'a@b.ac.in' });
        expect(res.status).toBe(400);
    });

    it('returns 401 ACCOUNT_NOT_FOUND for an unknown email', async () => {
        const res = await api().post('/api/auth/login').send({ email: 'nobody@x.ac.in', password: PASSWORD });
        expect(res.status).toBe(401);
        expect(res.body.error).toBe('ACCOUNT_NOT_FOUND');
    });

    it('returns 401 INVALID_CREDENTIALS for a wrong password', async () => {
        const user = await createUser();
        const res = await api().post('/api/auth/login').send({ email: user.email, password: 'Wrong!123' });
        expect(res.status).toBe(401);
        expect(res.body.error).toBe('INVALID_CREDENTIALS');
    });

    it('returns 401 AUTH_PROVIDER_GOOGLE for a Google-only account', async () => {
        const user = await createUser({ provider: 'google', password: undefined });
        const res = await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
        expect(res.status).toBe(401);
        expect(res.body.error).toBe('AUTH_PROVIDER_GOOGLE');
    });

    it('returns 401 EMAIL_NOT_VERIFIED and emails a fresh OTP for an unverified account', async () => {
        const user = await createUser({ emailVerified: false });
        const res = await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
        expect(res.status).toBe(401);
        expect(res.body.error).toBe('EMAIL_NOT_VERIFIED');
        expect(sendEmail).toHaveBeenCalledTimes(1);
    });

    it('returns a JWT and the user profile on success', async () => {
        const user = await createUser();
        const res = await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD });

        expect(res.status).toBe(200);
        expect(shape(res.body)).toMatchSnapshot();
        const decoded = jwt.verify(res.body.token, process.env.JWT_SECRET);
        expect(decoded).toMatchObject({ id: user._id.toString(), email: user.email, role: 'user' });
        expect(res.body.user).not.toHaveProperty('password');
    });
});

describe('POST /api/auth/google', () => {
    const verifyIdToken = getAuth().verifyIdToken;

    it('returns 400 when no idToken is sent', async () => {
        const res = await api().post('/api/auth/google').send({});
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ success: false, error: 'No token provided' });
    });

    it('returns 401 when Firebase rejects the token', async () => {
        verifyIdToken.mockRejectedValueOnce(new Error('bad token'));
        const res = await api().post('/api/auth/google').send({ idToken: 'bad' });
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ success: false, error: 'Invalid Google Identity token' });
    });

    it('creates a password-less Google user on first sign-in', async () => {
        const email = uniqueEmail('google');
        verifyIdToken.mockResolvedValueOnce({ email, name: 'G User', picture: 'https://pic' });
        const res = await api().post('/api/auth/google').send({ idToken: 'ok' });

        expect(res.status).toBe(200);
        expect(shape(res.body)).toMatchSnapshot();
        expect(res.body.user).toMatchObject({ email, provider: 'google', avatar: 'https://pic', emailVerified: true });
    });

    it('logs in an existing local user and marks their email verified', async () => {
        const user = await createUser({ emailVerified: false });
        verifyIdToken.mockResolvedValueOnce({ email: user.email, name: 'x' });
        const res = await api().post('/api/auth/google').send({ idToken: 'ok' });

        expect(res.status).toBe(200);
        expect(res.body.user.provider).toBe('local');
        expect((await User.findById(user._id)).emailVerified).toBe(true);
    });
});

describe('POST /api/auth/refresh-session', () => {
    const verifyIdToken = getAuth().verifyIdToken;

    it('issues a new JWT from a valid Firebase token', async () => {
        const user = await createUser();
        verifyIdToken.mockResolvedValueOnce({ email: user.email });
        const res = await api().post('/api/auth/refresh-session').send({ firebaseIdToken: 'ok' });
        expect(res.status).toBe(200);
        expect(res.body.token).toEqual(expect.any(String));
    });

    it('returns 401 for an invalid Firebase token', async () => {
        verifyIdToken.mockRejectedValueOnce(new Error('bad'));
        const res = await api().post('/api/auth/refresh-session').send({ firebaseIdToken: 'bad' });
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ success: false, error: 'Invalid Firebase token' });
    });

    it('returns 401 when the Firebase user has no account', async () => {
        verifyIdToken.mockResolvedValueOnce({ email: 'ghost@x.ac.in' });
        const res = await api().post('/api/auth/refresh-session').send({ firebaseIdToken: 'ok' });
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ success: false, error: 'User not found' });
    });

    it('issues a new JWT from a valid existing JWT', async () => {
        const user = await createUser();
        const res = await api().post('/api/auth/refresh-session').set(auth(user)).send({});
        expect(res.status).toBe(200);
        expect(res.body.user.id).toBe(user._id.toString());
    });

    it('keeps the original login time (authAt) in the refreshed token', async () => {
        const user = await createUser();
        const authAt = Math.floor(Date.now() / 1000) - 10 * 24 * 3600; // logged in 10 days ago
        const old = jwt.sign({ id: user._id, authAt }, process.env.JWT_SECRET, { expiresIn: '1h' });
        const res = await api().post('/api/auth/refresh-session').set('Authorization', `Bearer ${old}`).send({});
        expect(res.status).toBe(200);
        expect(jwt.decode(res.body.token).authAt).toBe(authAt);
    });

    it('refuses to refresh a session older than 30 days (401)', async () => {
        const user = await createUser();
        const authAt = Math.floor(Date.now() / 1000) - 31 * 24 * 3600;
        const old = jwt.sign({ id: user._id, authAt }, process.env.JWT_SECRET, { expiresIn: '1h' });
        const res = await api().post('/api/auth/refresh-session').set('Authorization', `Bearer ${old}`).send({});
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ success: false, error: 'Token expired or invalid' });
    });

    it('a fresh login sets authAt and a 7-day expiry by default', async () => {
        const user = await createUser();
        const saved = process.env.JWT_EXPIRE;
        delete process.env.JWT_EXPIRE;
        try {
            const res = await api().post('/api/auth/login').send({ email: user.email, password: PASSWORD });
            const payload = jwt.decode(res.body.token);
            expect(payload.exp - payload.iat).toBe(7 * 24 * 3600);
            expect(Math.abs(payload.authAt - payload.iat)).toBeLessThanOrEqual(1);
        } finally {
            if (saved === undefined) delete process.env.JWT_EXPIRE;
            else process.env.JWT_EXPIRE = saved;
        }
    });

    it('returns 401 for an invalid JWT', async () => {
        const res = await api().post('/api/auth/refresh-session').set('Authorization', 'Bearer nope').send({});
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ success: false, error: 'Token expired or invalid' });
    });

    it('returns 401 when nothing is provided', async () => {
        const res = await api().post('/api/auth/refresh-session').send({});
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ success: false, error: 'No valid authentication provided' });
    });
});

describe('GET /api/auth/me', () => {
    it('returns 401 without a token', async () => {
        const res = await api().get('/api/auth/me');
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ success: false, error: 'Not authorized to access this route' });
    });

    it('returns 401 with a token signed by another secret', async () => {
        const forged = jwt.sign({ id: '64b000000000000000000000' }, 'wrong-secret');
        const res = await api().get('/api/auth/me').set('Authorization', `Bearer ${forged}`);
        expect(res.status).toBe(401);
    });

    it('returns the current user profile', async () => {
        const user = await createUser();
        const res = await api().get('/api/auth/me').set(auth(user));
        expect(res.status).toBe(200);
        expect(shape(res.body)).toMatchSnapshot();
        expect(res.body.user.email).toBe(user.email);
    });

    // Fixed in the security phase: used to crash with 500.
    it('rejects a valid token whose user was deleted (401)', async () => {
        const user = await createUser();
        const headers = auth(user);
        await User.deleteOne({ _id: user._id });
        const res = await api().get('/api/auth/me').set(headers);
        expect(res.status).toBe(401);
        expect(res.body).toEqual({ success: false, error: 'Not authorized to access this route' });
    });
});

// Sanity check that the OTP hash really is bcrypt (documents the storage format).
it('stores OTPs as bcrypt hashes, never in plain text', async () => {
    const body = signupBody();
    await api().post('/api/auth/register').send(body);
    const user = await User.findOne({ email: body.email }).select('+otpHash');
    expect(await bcrypt.compare(lastOtp(), user.otpHash)).toBe(true);
});
