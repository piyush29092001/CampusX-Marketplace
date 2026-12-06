import { Router } from 'express';
import { register, login, verifyEmail, resendOtp, getMe, googleAuth, refreshSession } from '../controllers/authController';
import { protect } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { rateLimit } from '../rateLimit/middleware';
import { RULES } from '../rateLimit/rules';
import {
    googleAuthBody,
    loginBody,
    refreshSessionBody,
    registerBody,
    resendOtpBody,
    verifyEmailBody,
} from '../validation/schemas';

const router = Router();

// Order: the per-IP check runs first (cheapest, rejects floods before any parsing work);
// the per-email check needs the validated body.
const authIp = rateLimit(RULES.authIp, 'ip');

router.post('/register', rateLimit(RULES.registerIp, 'ip'), validateBody(registerBody), register);
router.post('/login', authIp, validateBody(loginBody), rateLimit(RULES.loginEmail, 'email'), login);
router.post('/verify-email', authIp, validateBody(verifyEmailBody), verifyEmail); // + 5-guess limit per code
router.post('/resend-otp', authIp, validateBody(resendOtpBody), resendOtp); // + 60 s cooldown per account
router.post('/google', authIp, validateBody(googleAuthBody), googleAuth);
router.post('/refresh-session', authIp, validateBody(refreshSessionBody), refreshSession);
router.get('/me', protect, getMe);

export default router;
