import { Router } from 'express';
import { register, login, verifyEmail, resendOtp, getMe, googleAuth, refreshSession } from '../controllers/authController';
import { protect } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import {
    googleAuthBody,
    loginBody,
    refreshSessionBody,
    registerBody,
    resendOtpBody,
    verifyEmailBody,
} from '../validation/schemas';

const router = Router();

router.post('/register', validateBody(registerBody), register);
router.post('/login', validateBody(loginBody), login);
router.post('/verify-email', validateBody(verifyEmailBody), verifyEmail);
router.post('/resend-otp', validateBody(resendOtpBody), resendOtp);
router.post('/google', validateBody(googleAuthBody), googleAuth);
router.post('/refresh-session', validateBody(refreshSessionBody), refreshSession);
router.get('/me', protect, getMe);

export default router;
