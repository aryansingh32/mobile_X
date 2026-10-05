import { Router } from 'express';
import crypto from 'crypto';
import { addLedgerEntry } from '../services/ledgerService';
import requestIp from 'request-ip';
import prisma from '../config/db';
import { authenticate } from '../middlewares/authMiddleware';
import { sendServerError } from '../utils/errorResponse';
import { recordServerMetric } from '../services/missionService';

const router = Router();
const MAX_OFFERWALL_REWARD_PER_CALL = Number(process.env.MAX_OFFERWALL_REWARD_PER_CALL || 5000);

// Constant-time string compare — a plain `===` on attacker-influenced input
// leaks how many leading characters matched via response timing.
const secretsMatch = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

// GET /api/webhooks/offerwall/tasks — admin-managed task catalog, minus
// whatever this user has already completed (completed tasks disappear from
// the list rather than showing a disabled "done" state, matching how a
// typical offerwall surfaces available offers).
router.get('/tasks', authenticate, async (req: any, res) => {
  try {
    const userId = req.user.id;
    const completedTaskIds = await prisma.offerwallCompletion.findMany({
      where: { userId },
      select: { taskId: true },
    });
    const completedIds = completedTaskIds
      .map((c) => c.taskId)
      .filter((id): id is number => id !== null);
    const tasks = await prisma.offerwallTask.findMany({
      where: {
        isActive: true,
        id: { notIn: completedIds },
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        title: true,
        description: true,
        imageUrl: true,
        rewardCoins: true,
        type: true,
        externalUrl: true,
      },
    });
    res.json({ data: tasks });
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// GET /api/webhooks/offerwall/completions — the caller's own claims.
//
// Needed because completions are now reviewed rather than paid instantly:
// the task disappears from /tasks the moment it's claimed, so without this
// the user watches it vanish with no record and no idea whether the coins
// are coming. Returns their own rows only.
router.get('/completions', authenticate, async (req: any, res) => {
  try {
    const completions = await prisma.offerwallCompletion.findMany({
      where: { userId: req.user.id },
      orderBy: { completedAt: 'desc' },
      take: 50,
      select: {
        id: true,
        taskTitle: true,
        rewardCoins: true,
        status: true,
        completedAt: true,
        reviewedAt: true,
      },
    });

    const pendingCoins = completions
      .filter((c) => c.status === 'PENDING')
      .reduce((sum, c) => sum + c.rewardCoins, 0);

    res.json({ data: completions, pendingCoins });
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// POST /api/webhooks/offerwall/complete — self-attested completion.
//
// No third-party network verifies these, so the client's word is the ONLY
// evidence a task was done. This used to credit coins immediately, which made
// it a straightforward faucet: any authenticated user could POST a taskId for
// any active task and be paid without doing anything at all.
//
// It now records a PENDING claim and pays nothing. An operator reviews it in
// the admin panel (Offerwall → Completions) and approves or rejects, at which
// point the coins are credited — the same review model already used for
// affiliate purchases and withdrawals. Genuine, network-verified rewards
// still arrive through /postback below, which is unaffected.
router.post('/complete', authenticate, async (req: any, res) => {
  try {
    const userId = req.user.id;
    const taskId = parseInt(req.body.taskId, 10);
    if (!Number.isInteger(taskId)) {
      res.status(400).json({ error: 'taskId is required' });
      return;
    }

    const task = await prisma.offerwallTask.findUnique({ where: { id: taskId } });
    if (!task || !task.isActive) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }

    try {
      await prisma.offerwallCompletion.create({
        data: {
          userId,
          taskId,
          taskTitle: task.title,
          rewardCoins: task.rewardCoins,
          status: 'PENDING',
        },
      });
    } catch (e: any) {
      if (e.code === 'P2002') {
        // unique(userId, taskId) — already claimed, whatever its review state.
        const existing = await prisma.offerwallCompletion.findFirst({
          where: { userId, taskId },
          select: { status: true },
        });
        res.json({
          message: existing?.status === 'CREDITED' ? 'Already credited' : 'Already submitted for review',
          coinsEarned: 0,
          status: existing?.status ?? 'PENDING',
        });
        return;
      }
      throw e;
    }

    res.json({
      message: 'Submitted for review',
      coinsEarned: 0,
      pendingCoins: task.rewardCoins,
      status: 'PENDING',
    });
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// GET /api/webhooks/offerwall/wall — real third-party offerwall network entry
// point. Admin sets `offerwall_provider_enabled` and `offerwall_wall_url` via
// the admin panel (Economy Control → Offerwall Provider); the latter is
// whatever wall URL the chosen network (AdGate Media, OfferToro, CPX
// Research, Torox, ...) gives you, with `{{USER_ID}}` / `{{DEVICE_ID}}`
// placeholders substituted here so the same template works for any network's
// expected subid/user-id query param name. The network's own S2S reward
// callback still lands on /postback above, authenticated by
// OFFERWALL_POSTBACK_SECRET — this route only ever hands back a URL to open,
// it never grants coins itself.
router.get('/wall', authenticate, async (req: any, res) => {
  try {
    const [enabledConfig, urlConfig] = await Promise.all([
      prisma.appConfig.findUnique({ where: { key: 'offerwall_provider_enabled' } }),
      prisma.appConfig.findUnique({ where: { key: 'offerwall_wall_url' } }),
    ]);
    const enabled = enabledConfig?.value?.trim().toLowerCase() === 'true';
    const template = urlConfig?.value?.trim();

    if (!enabled || !template) {
      res.json({ enabled: false, url: null });
      return;
    }

    const deviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId : '';
    const url = template
      .replaceAll('{{USER_ID}}', String(req.user.id))
      .replaceAll('{{DEVICE_ID}}', encodeURIComponent(deviceId));

    res.json({ enabled: true, url });
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// GET/POST /api/webhooks/offerwall/postback — real offerwall network webhook.
//
// This is deliberately NOT behind verifyApiSignature: that scheme signs a
// JSON body with x-api-signature/x-api-timestamp/x-api-nonce headers using
// this app's own API_CLIENT_SECRET, which is a contract between us and our
// own mobile client — no third-party offerwall network can or will ever
// produce it. (index.ts's requireSignature already exempts this exact path
// for that reason; a prior version of this route re-applied the check
// anyway, which meant no real network's postback could ever have succeeded
// here.) Third-party postbacks are authenticated instead the way virtually
// every offerwall network expects: a static secret token embedded in the
// postback URL template you configure in the network's dashboard, checked
// with a constant-time compare below.
//
// Most networks (CPX Research, AdGate Media, OfferToro, Torox, ...) call
// this as a plain server-to-server GET with query-string params, not a POST
// with a JSON body — this accepts both, and reads params from whichever of
// req.query / req.body actually has them.
const OFFERWALL_POSTBACK_SECRET = process.env.OFFERWALL_POSTBACK_SECRET;

router.all('/postback', async (req, res) => {
  try {
    if (!OFFERWALL_POSTBACK_SECRET) {
      // Fail closed: with no secret configured, there is no way to tell a
      // real network callback from anyone else who finds this URL, so
      // reject everything rather than accept unauthenticated reward grants.
      res.status(503).json({ error: 'Offerwall postback is not configured' });
      return;
    }

    const params = { ...req.query, ...req.body } as Record<string, unknown>;
    const suppliedSecret = params.secret ?? params.security_key ?? params.secure_key;
    if (typeof suppliedSecret !== 'string' || !secretsMatch(suppliedSecret, OFFERWALL_POSTBACK_SECRET)) {
      res.status(401).json({ error: 'Invalid or missing postback secret' });
      return;
    }

    const userId = params.userId ?? params.user_id ?? params.subId ?? params.sub_id;
    const amount = params.amount ?? params.payout ?? params.reward;
    const transactionId = params.transactionId ?? params.transaction_id ?? params.txn_id ?? params.click_id;

    const parsedUserId = Number(userId);
    const parsedAmount = Number(amount);
    if (!Number.isInteger(parsedUserId) || parsedUserId <= 0) {
      return res.status(400).json({ error: 'userId must be a positive integer' });
    }
    if (!Number.isInteger(parsedAmount) || parsedAmount <= 0 || parsedAmount > MAX_OFFERWALL_REWARD_PER_CALL) {
      return res.status(400).json({ error: `amount must be a positive integer up to ${MAX_OFFERWALL_REWARD_PER_CALL}` });
    }
    if (!transactionId || typeof transactionId !== 'string') {
      return res.status(400).json({ error: 'transactionId is required' });
    }

    const clientIp = requestIp.getClientIp(req) || 'unknown';
    const user = await prisma.user.findUnique({ where: { id: parsedUserId } });
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.banned) return res.status(403).json({ error: 'User is banned' });
    try {
      await addLedgerEntry(user.id, parsedAmount, 'OFFERWALL_POSTBACK', clientIp, transactionId.slice(0, 200));
    } catch (e: any) {
      // Networks retry postbacks; a duplicate transaction is a success, not a
      // 500 that makes them keep retrying.
      if (e?.code === 'P2002') return res.json({ message: 'Already processed' });
      throw e;
    }
    await recordServerMetric(user.id, { OFFERWALL: 1 });
    res.json({ message: 'Offerwall reward processed successfully' });
  } catch (error: any) {
    sendServerError(res, error);
  }
});

export default router;
