import crypto from 'crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import type { RequestHandler, Response } from 'express';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import User, { type UserDocument } from '../models/User';
import sendEmail from '../utils/sendEmail';
import { env } from '../config/env';
import { authUserId, verifyToken } from '../middleware/auth';
import type { ApiErrorBody, ApiMessageBody, AuthTokenBody, MeBody } from '../types/api';
import type {
    GoogleAuthBody,
    LoginBody,
    RefreshSessionBody,
    RegisterBody,
    ResendOtpBody,
    VerifyEmailBody,
} from '../validation/schemas';

// Initialize Firebase Admin SDK (only needs Project ID to verify ID tokens locally)
if (!getApps().length) {
    initializeApp({ projectId: 'ourwebsite-e4be9' });
}

type AuthResponse = AuthTokenBody | ApiErrorBody;
type MessageResponse = ApiMessageBody | ApiErrorBody;

/**
 * A session can be refreshed with its own JWT, but never beyond this age counted from
 * the real login. Without a cap, refreshing before expiry would keep a token alive forever.
 */
const MAX_SESSION_AGE_SECONDS = 30 * 24 * 60 * 60;

const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * @param authAt when the user really logged in (seconds). Pass it only when refreshing,
 *               so the new token keeps the original login time.
 */
const sendTokenResponse = (user: UserDocument, statusCode: number, res: Response<AuthResponse>, authAt = nowSeconds()) => {
    const token = jwt.sign({ id: user._id, email: user.email, role: user.role, authAt }, env.JWT_SECRET, {
        expiresIn: env.JWT_EXPIRE,
    });

    return res.status(statusCode).json({
        success: true,
        token,
        user: {
            id: user._id,
            name: user.name,
            email: user.email,
            college: user.college,
            department: user.department,
            avatar: user.avatar,
            isVerified: user.isVerified,
            emailVerified: user.emailVerified,
            role: user.role,
            provider: user.provider || 'local',
        },
    });
};

/** 6-digit code from a cryptographically secure source (upper bound is exclusive). */
const generateOTP = (): string => {
    return crypto.randomInt(100000, 1000000).toString();
};

/**
 * Wrong guesses allowed per code. A 6-digit code has 900,000 values, so 5 guesses give
 * an attacker a 1 in 180,000 chance; after that a new code must be requested.
 */
const MAX_OTP_ATTEMPTS = 5;

const validatePassword = (password: string): boolean => {
    const minLength = 8;
    const hasUpperCase = /[A-Z]/.test(password);
    const hasLowerCase = /[a-z]/.test(password);
    const hasNumbers = /\d/.test(password);
    const hasSpecialChar = /[!@#$%^&*(),.?":{}|<>]/.test(password);
    return password.length >= minLength && hasUpperCase && hasLowerCase && hasNumbers && hasSpecialChar;
};

const isCollegeEmail = (email: string): boolean => email.endsWith('.edu') || email.endsWith('.ac.in');

export const register: RequestHandler<unknown, MessageResponse, RegisterBody> = async (req, res) => {
    try {
        const { name, email, password, college, department } = req.body;
        const year = req.body.year === undefined ? undefined : String(req.body.year);

        // TS caught: password can be missing. The old code crashed inside validatePassword
        // and answered "Registration failed."; now it gets the specific message.
        if (!password || !validatePassword(password)) {
            return res.status(400).json({ success: false, error: 'Password does not meet requirements.' });
        }

        const existingUser = await User.findOne({ email });
        let user: UserDocument;

        const otp = generateOTP();
        const salt = await bcrypt.genSalt(10);
        const otpHash = await bcrypt.hash(otp, salt);
        const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

        if (existingUser) {
            // If a Google-only user tries to register with email/password, block it
            if (existingUser.provider === 'google' && existingUser.emailVerified) {
                return res.status(400).json({
                    success: false,
                    error: 'AUTH_PROVIDER_GOOGLE',
                    message: 'This email is registered with Google Sign-In. Please use Google to log in.',
                });
            }

            if (existingUser.emailVerified) {
                return res
                    .status(400)
                    .json({ success: false, error: 'EMAIL_ALREADY_REGISTERED', message: 'This email is already registered.' });
            }

            existingUser.otpHash = otpHash;
            existingUser.otpExpiresAt = otpExpiresAt;
            existingUser.otpAttempts = 0;
            existingUser.password = password;
            // name is required by the schema; an empty value fails validation on save, as before.
            existingUser.name = name as string;
            existingUser.provider = 'local';
            existingUser.college = college || existingUser.college;
            existingUser.department = department || existingUser.department;
            existingUser.year = year || existingUser.year;

            await existingUser.save();
            user = existingUser;
        } else {
            user = await User.create({
                name,
                email,
                password,
                provider: 'local',
                college: college || 'Lumina University',
                department: department || 'General',
                year: year || '1',
                emailVerified: false,
                otpHash,
                otpExpiresAt,
                // email missing => this throws and the catch answers 400, as before
                isVerified: isCollegeEmail(email as string),
            });
        }

        try {
            await sendEmail({ email: user.email, otp });
            if (existingUser) {
                return res
                    .status(200)
                    .json({ success: true, message: 'Your account is not verified yet. We have sent a new verification code.' });
            }
            return res.status(201).json({ success: true, message: 'OTP sent to email. Please verify.' });
        } catch (err) {
            console.error('Email send failed', err);
            return res.status(422).json({
                success: false,
                code: 'EMAIL_DELIVERY_FAILED',
                message: 'Email could not be sent. Please check the email address or email service configuration.',
            });
        }
    } catch (error) {
        console.error(error);
        return res.status(400).json({ success: false, error: 'Registration failed.' });
    }
};

export const verifyEmail: RequestHandler<unknown, MessageResponse, VerifyEmailBody> = async (req, res) => {
    try {
        const { email, otp } = req.body;

        if (!email || !otp) {
            return res.status(400).json({ success: false, error: 'Please provide email and OTP' });
        }

        const user = await User.findOne({ email }).select('+otpHash +otpExpiresAt');

        if (!user) {
            return res.status(400).json({ success: false, error: 'Invalid verification.' });
        }

        if (user.emailVerified) {
            return res.status(200).json({ success: true, message: 'This email is already verified. Please log in.' });
        }

        // TS caught: otpExpiresAt/otpHash are optional. Without an OTP on file the old code
        // fell through to bcrypt.compare(otp, undefined), which throws (500).
        // Same result is kept here; the check just makes it explicit.
        if (!user.otpExpiresAt || !user.otpHash) {
            throw new Error('No OTP on file for this user');
        }

        if (user.otpExpiresAt.getTime() < Date.now()) {
            return res.status(400).json({
                success: false,
                error: 'OTP_EXPIRED',
                message: 'This verification code has expired. Please request a new one.',
            });
        }

        // Count this guess atomically BEFORE checking it, so parallel requests cannot
        // all read "0 attempts" and get unlimited guesses. `$not: { $gte }` also matches
        // users created before this field existed.
        const counted = await User.updateOne(
            { _id: user._id, otpAttempts: { $not: { $gte: MAX_OTP_ATTEMPTS } } },
            { $inc: { otpAttempts: 1 } }
        );
        if (counted.modifiedCount === 0) {
            return res.status(400).json({
                success: false,
                error: 'OTP_EXPIRED',
                message: 'Too many wrong attempts. Please request a new code.',
            });
        }

        const isMatch = await bcrypt.compare(otp, user.otpHash);
        if (!isMatch) {
            return res
                .status(400)
                .json({ success: false, error: 'INVALID_OTP', message: 'Invalid verification code. Please try again.' });
        }

        user.emailVerified = true;
        user.otpHash = undefined;
        user.otpExpiresAt = undefined;
        user.otpAttempts = undefined;
        await user.save();

        return res.status(200).json({ success: true, message: 'Email verified successfully.' });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ success: false, error: 'Verification failed.' });
    }
};

export const resendOtp: RequestHandler<unknown, MessageResponse, ResendOtpBody> = async (req, res) => {
    try {
        const { email } = req.body;
        if (!email) {
            return res.status(400).json({ success: false, error: 'Please provide email.' });
        }

        const user = await User.findOne({ email }).select('+otpExpiresAt');

        if (!user) {
            return res.status(400).json({ success: false, error: 'User does not exist.' });
        }

        if (user.emailVerified) {
            return res.status(400).json({
                success: false,
                error: 'EMAIL_ALREADY_VERIFIED',
                message: 'This email is already verified. Please log in.',
            });
        }

        const nineMinutesFromNow = Date.now() + 9 * 60 * 1000;
        if (user.otpExpiresAt && user.otpExpiresAt.getTime() > nineMinutesFromNow) {
            const timeDiff = Math.ceil((user.otpExpiresAt.getTime() - nineMinutesFromNow) / 1000);
            return res.status(429).json({
                success: false,
                error: 'RATE_LIMIT',
                message: `Please wait ${timeDiff} seconds before requesting another code.`,
            });
        }

        const otp = generateOTP();
        const salt = await bcrypt.genSalt(10);
        user.otpHash = await bcrypt.hash(otp, salt);
        user.otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
        user.otpAttempts = 0;
        await user.save();

        try {
            await sendEmail({ email: user.email, otp });
            return res.status(200).json({ success: true, message: 'A new verification code has been sent.' });
        } catch (err) {
            console.error('Email send failed', err);
            return res.status(422).json({
                success: false,
                code: 'EMAIL_DELIVERY_FAILED',
                message: 'Email could not be sent. Please check the email address or email service configuration.',
            });
        }
    } catch (error) {
        console.error(error);
        return res.status(500).json({ success: false, error: 'Failed to resend OTP.' });
    }
};

export const login: RequestHandler<unknown, AuthResponse, LoginBody> = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ success: false, error: 'Please provide an email and password' });
        }

        const user = await User.findOne({ email }).select('+password');
        if (!user) {
            return res
                .status(401)
                .json({ success: false, error: 'ACCOUNT_NOT_FOUND', message: 'Account not found. Please sign up first.' });
        }

        // Block Google-only users from password login
        if (user.provider === 'google' && !user.password) {
            return res.status(401).json({
                success: false,
                error: 'AUTH_PROVIDER_GOOGLE',
                message: 'This account uses Google Sign-In. Please continue with Google.',
            });
        }

        const isMatch = await user.matchPassword(password);
        if (!isMatch) {
            return res
                .status(401)
                .json({ success: false, error: 'INVALID_CREDENTIALS', message: 'Invalid credentials. Please try again.' });
        }

        if (!user.emailVerified) {
            // Was Math.random(), which is predictable; every OTP now uses crypto.
            const otp = generateOTP();
            const salt = await bcrypt.genSalt(10);
            user.otpHash = await bcrypt.hash(otp, salt);
            user.otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
            user.otpAttempts = 0;
            await user.save();

            try {
                await sendEmail({ email: user.email, otp });
                return res.status(401).json({
                    success: false,
                    error: 'EMAIL_NOT_VERIFIED',
                    message: 'Your account is not verified yet. We have sent a new verification code to your email.',
                });
            } catch (err) {
                console.error('Email send failed', err);
                return res.status(422).json({
                    success: false,
                    error: 'EMAIL_DELIVERY_FAILED',
                    message: 'Email could not be sent. Please check the email address or email service configuration.',
                });
            }
        }

        return sendTokenResponse(user, 200, res);
    } catch (error) {
        console.error(error);
        return res.status(400).json({ success: false, error: 'Login failed', message: 'A server error occurred during login.' });
    }
};

export const googleAuth: RequestHandler<unknown, AuthResponse, GoogleAuthBody> = async (req, res) => {
    try {
        const { idToken } = req.body;
        if (!idToken) return res.status(400).json({ success: false, error: 'No token provided' });

        const decodedToken = await getAuth().verifyIdToken(idToken);
        const { name, picture } = decodedToken;
        // TS caught: Firebase types `email` as optional (e.g. phone-number sign-in).
        // Before, a missing email fell through to User.create(), failed the "required"
        // validation and landed in the catch (401). Same 401 now, but explicit.
        const email = decodedToken.email;
        if (!email) throw new Error('Google token has no email');

        let user = await User.findOne({ email });
        if (!user) {
            // Create Google user WITHOUT a password
            user = await User.create({
                name: (name as string | undefined) || 'Google User',
                email,
                provider: 'google',
                college: 'Unknown (Google)',
                department: 'Unknown (Google)',
                year: '1',
                emailVerified: true,
                isVerified: isCollegeEmail(email),
                avatar: picture || 'default.jpg',
            });
        } else {
            // Existing user logging in via Google — mark email verified.
            // Local users keep their provider and password (dual auth: password + google).
            user.emailVerified = true;
            await user.save();
        }

        return sendTokenResponse(user, 200, res);
    } catch (error) {
        console.error('Google Auth Error:', error);
        return res.status(401).json({ success: false, error: 'Invalid Google Identity token' });
    }
};

// @desc    Refresh session — reissue JWT from Firebase ID token or existing valid JWT
// @route   POST /api/auth/refresh-session
// @access  Public (but requires valid Firebase token or existing JWT)
export const refreshSession: RequestHandler<unknown, AuthResponse, RefreshSessionBody> = async (req, res) => {
    try {
        const { firebaseIdToken } = req.body;

        // Strategy 1: Firebase ID token (for Google users or any Firebase-authenticated user)
        if (firebaseIdToken) {
            try {
                const decodedToken = await getAuth().verifyIdToken(firebaseIdToken);
                // Same missing-email guard as googleAuth.
                if (!decodedToken.email) throw new Error('Firebase token has no email');

                const user = await User.findOne({ email: decodedToken.email });
                if (!user) {
                    return res.status(401).json({ success: false, error: 'User not found' });
                }

                return sendTokenResponse(user, 200, res);
            } catch (firebaseErr) {
                console.error('Firebase token verification failed:', (firebaseErr as Error).message);
                return res.status(401).json({ success: false, error: 'Invalid Firebase token' });
            }
        }

        // Strategy 2: Existing JWT in Authorization header (for local users)
        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer')) {
            const token = authHeader.split(' ')[1];
            try {
                const decoded = verifyToken(token);
                // Tokens issued before this change have no authAt: fall back to iat.
                const authAt = decoded.authAt ?? decoded.iat ?? 0;
                if (nowSeconds() - authAt > MAX_SESSION_AGE_SECONDS) {
                    return res.status(401).json({ success: false, error: 'Token expired or invalid' });
                }

                const user = await User.findById(decoded.id);
                if (!user) {
                    return res.status(401).json({ success: false, error: 'User not found' });
                }

                return sendTokenResponse(user, 200, res, authAt);
            } catch {
                return res.status(401).json({ success: false, error: 'Token expired or invalid' });
            }
        }

        return res.status(401).json({ success: false, error: 'No valid authentication provided' });
    } catch (error) {
        console.error('Refresh session error:', error);
        return res.status(500).json({ success: false, error: 'Session refresh failed' });
    }
};

export const getMe: RequestHandler<unknown, MeBody | ApiErrorBody> = async (req, res) => {
    try {
        const user = await User.findById(authUserId(req));

        if (!user) return res.status(404).json({ success: false, error: 'User not found' });

        return res.status(200).json({
            success: true,
            user: {
                id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                emailVerified: user.emailVerified,
                college: user.college,
                department: user.department,
                provider: user.provider || 'local',
            },
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ success: false, error: 'Server error' });
    }
};
