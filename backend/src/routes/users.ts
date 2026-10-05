import { Router } from 'express';
import { authenticate } from '../middlewares/authMiddleware';
import { claimDailyBonus, claimDailyMissions, getProfile, syncStreak, getTransactions, trackActivity, getNotifications, markNotificationRead, deleteAccount } from '../controllers/userController';
import { registerFingerprint } from '../controllers/fingerprintController';
import prisma from '../config/db';
import { getDailyMissionsForUser } from '../services/missionService';
import { sendServerError } from '../utils/errorResponse';

const router = Router();

router.get('/profile', authenticate, getProfile);
router.post('/daily-bonus', authenticate, claimDailyBonus);
router.post('/streak/sync', authenticate, syncStreak);
router.get('/transactions', authenticate, getTransactions);
router.post('/activity', authenticate, trackActivity);
router.get('/notifications', authenticate, getNotifications);
router.put('/notifications/:notificationId/read', authenticate, markNotificationRead);
router.delete('/account', authenticate, deleteAccount);
router.post('/fingerprint', authenticate, registerFingerprint);

// FCM token registration
router.put('/fcm-token', authenticate, async (req: any, res) => {
  try {
    const { fcmToken } = req.body;
    if (typeof fcmToken !== 'string' || !fcmToken || fcmToken.length > 4096) {
      return res.status(400).json({ error: 'fcmToken is required' });
    }
    await prisma.user.update({ where: { id: req.user.id }, data: { fcmToken } });
    res.json({ message: 'FCM token updated' });
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// Daily missions — live missions only, with yesterday's progress shown as 0.
router.get('/missions/daily', authenticate, async (req: any, res) => {
  try {
    const [missions, bonusRow] = await Promise.all([
      getDailyMissionsForUser(req.user.id),
      prisma.appConfig.findUnique({ where: { key: 'daily_mission_bonus_coins' } }),
    ]);
    const bonusCoins = Number.parseInt(bonusRow?.value ?? '100', 10);
    res.json({ data: missions, bonusCoins: Number.isFinite(bonusCoins) ? bonusCoins : 100 });
  } catch (error: any) {
    sendServerError(res, error);
  }
});

router.post('/missions/daily/claim', authenticate, claimDailyMissions);

export default router;
