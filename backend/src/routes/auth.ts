import { Router } from 'express';
import { googleLogin, adminGoogleLogin, adminLogout } from '../controllers/authController';
import { authLimiter } from '../middlewares/securityMiddleware';
import { authenticateAdmin } from '../middlewares/authMiddleware';

const router = Router();

router.post('/google', authLimiter, googleLogin);

// Admin panel sign-in — issues a short-lived, revocable admin-audience token
// rather than the 30-day mobile token this used to hand out.
router.post('/admin/google', authLimiter, adminGoogleLogin);
router.post('/admin/logout', authenticateAdmin, adminLogout);

export default router;
