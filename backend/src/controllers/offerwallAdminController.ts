import { Response } from 'express';
import requestIp from 'request-ip';
import prisma from '../config/db';
import { AuthRequest } from '../middlewares/authMiddleware';
import { sendServerError } from '../utils/errorResponse';
import { addLedgerEntry } from '../services/ledgerService';
import { recordServerMetric } from '../services/missionService';

const paramInt = (value: unknown): number => parseInt(String(value ?? ''), 10);

const logAction = async (adminId: number, action: string, details: any) => {
  await prisma.auditLog.create({
    data: { adminId, action, details: JSON.stringify(details) },
  }).catch(() => undefined);
};

const TASK_TYPES = ['INSTALL', 'SURVEY', 'VIDEO', 'SIGNUP', 'REVIEW', 'OTHER'];

const validateNonNegativeInts = (fields: { value: unknown; name: string; min?: number }[]): string | null => {
  for (const { value, name, min = 0 } of fields) {
    if (value === undefined) continue;
    const n = Number(value);
    if (!Number.isFinite(n) || !Number.isInteger(n) || n < min) {
      return `${name} must be an integer >= ${min}`;
    }
  }
  return null;
};

export const getAdminOfferwallTasks = async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const tasks = await prisma.offerwallTask.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
      include: { _count: { select: { completions: true } } },
    });
    res.json({ data: tasks });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const createOfferwallTask = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { title, description, imageUrl, rewardCoins, type, externalUrl, sortOrder, isActive } = req.body;
    if (!title || !description || rewardCoins === undefined || !type) {
      res.status(400).json({ error: 'title, description, rewardCoins, and type are required' });
      return;
    }
    const validationError = validateNonNegativeInts([
      { value: rewardCoins, name: 'rewardCoins', min: 1 },
      { value: sortOrder, name: 'sortOrder' },
    ]);
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }
    const normalizedType = String(type).trim().toUpperCase();
    if (!TASK_TYPES.includes(normalizedType)) {
      res.status(400).json({ error: `type must be one of: ${TASK_TYPES.join(', ')}` });
      return;
    }
    const task = await prisma.offerwallTask.create({
      data: {
        title: String(title).trim().slice(0, 200),
        description: String(description).trim().slice(0, 1000),
        imageUrl: imageUrl ? String(imageUrl).trim() : null,
        rewardCoins: Number(rewardCoins),
        type: normalizedType,
        externalUrl: externalUrl ? String(externalUrl).trim() : null,
        sortOrder: sortOrder !== undefined ? Number(sortOrder) : 0,
        isActive: isActive ?? true,
        updatedBy: req.user.id,
      },
    });
    await logAction(req.user.id, 'CREATE_OFFERWALL_TASK', { id: task.id, title: task.title });
    res.status(201).json({ data: task });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const updateOfferwallTask = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = paramInt(req.params.id);
    const before = await prisma.offerwallTask.findUnique({ where: { id } });
    if (!before) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }

    const validationError = validateNonNegativeInts([
      { value: req.body.rewardCoins, name: 'rewardCoins', min: 1 },
      { value: req.body.sortOrder, name: 'sortOrder' },
    ]);
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }

    const data: any = {};
    if (req.body.title !== undefined) data.title = String(req.body.title).trim().slice(0, 200);
    if (req.body.description !== undefined) data.description = String(req.body.description).trim().slice(0, 1000);
    if (req.body.imageUrl !== undefined) data.imageUrl = req.body.imageUrl ? String(req.body.imageUrl).trim() : null;
    if (req.body.rewardCoins !== undefined) data.rewardCoins = Number(req.body.rewardCoins);
    if (req.body.type !== undefined) {
      const normalizedType = String(req.body.type).trim().toUpperCase();
      if (!TASK_TYPES.includes(normalizedType)) {
        res.status(400).json({ error: `type must be one of: ${TASK_TYPES.join(', ')}` });
        return;
      }
      data.type = normalizedType;
    }
    if (req.body.externalUrl !== undefined) data.externalUrl = req.body.externalUrl ? String(req.body.externalUrl).trim() : null;
    if (req.body.sortOrder !== undefined) data.sortOrder = Number(req.body.sortOrder);
    if (req.body.isActive !== undefined) data.isActive = !!req.body.isActive;
    data.updatedBy = req.user.id;

    const task = await prisma.offerwallTask.update({ where: { id }, data });
    await logAction(req.user.id, 'UPDATE_OFFERWALL_TASK', { id, before, after: task });
    res.json({ data: task });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const deleteOfferwallTask = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = paramInt(req.params.id);
    const before = await prisma.offerwallTask.findUnique({ where: { id } });
    if (!before) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }
    // Completions reference this task and must survive its deletion as a
    // historical/audit record of coins already paid out — deleting the task
    // itself (not its completion rows) is the same "keep the ledger honest"
    // reasoning CatalogItem uses for its own already-issued codes.
    await prisma.offerwallTask.delete({ where: { id } });
    await logAction(req.user.id, 'DELETE_OFFERWALL_TASK', { id, deleted: before });
    res.json({ message: 'Task deleted' });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

const COMPLETION_STATUSES = ['PENDING', 'CREDITED', 'REJECTED'];

export const getOfferwallCompletions = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { taskId, status } = req.query;
    const where: any = {};
    if (typeof taskId === 'string' && taskId.trim()) where.taskId = parseInt(taskId, 10);
    if (typeof status === 'string' && status.trim()) {
      const normalized = status.trim().toUpperCase();
      if (!COMPLETION_STATUSES.includes(normalized)) {
        res.status(400).json({ error: `status must be one of: ${COMPLETION_STATUSES.join(', ')}` });
        return;
      }
      where.status = normalized;
    }

    const completions = await prisma.offerwallCompletion.findMany({
      where,
      // Pending claims first so the review queue is what an operator sees.
      orderBy: [{ status: 'asc' }, { completedAt: 'desc' }],
      take: 500,
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
    });

    const pendingCount = await prisma.offerwallCompletion.count({ where: { status: 'PENDING' } });
    res.json({ data: completions, pendingCount });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

/**
 * POST /api/admin/offerwall/completions/:id/review — approve or reject a
 * self-attested task completion.
 *
 * Approving is the only path that credits coins for a client-claimed task
 * (see the note on POST /complete). The ledger write and the status update
 * share one transaction, and the idempotency key is derived from the
 * completion row's id, so a double-tapped Approve can never pay twice.
 */
export const reviewOfferwallCompletion = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = parseInt(String(req.params.id ?? ''), 10);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: 'Invalid completion id' });
      return;
    }

    const action = String(req.body.action ?? '').trim().toUpperCase();
    if (action !== 'APPROVE' && action !== 'REJECT') {
      res.status(400).json({ error: 'action must be APPROVE or REJECT' });
      return;
    }

    const adminNotes = req.body.adminNotes ? String(req.body.adminNotes).trim().slice(0, 1000) : null;

    const completion = await prisma.offerwallCompletion.findUnique({ where: { id } });
    if (!completion) {
      res.status(404).json({ error: 'Completion not found' });
      return;
    }
    if (completion.status !== 'PENDING') {
      res.status(409).json({ error: `This completion was already ${completion.status.toLowerCase()}` });
      return;
    }

    if (action === 'REJECT') {
      // Conditional on PENDING: two reviewers acting at once could otherwise
      // mark an already-credited completion REJECTED (coins paid, record lies).
      const flipped = await prisma.offerwallCompletion.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'REJECTED', reviewedAt: new Date(), reviewedBy: req.user.id, adminNotes },
      });
      if (flipped.count !== 1) {
        res.status(409).json({ error: 'This completion was already reviewed' });
        return;
      }
      const updated = await prisma.offerwallCompletion.findUnique({ where: { id } });
      await logAction(req.user.id, 'REJECT_OFFERWALL_COMPLETION', { id, userId: completion.userId });
      res.json({ data: updated });
      return;
    }

    const clientIp = requestIp.getClientIp(req) || 'unknown';
    try {
      const updated = await prisma.$transaction(async (tx) => {
        const flipped = await tx.offerwallCompletion.updateMany({
          where: { id, status: 'PENDING' },
          data: { status: 'CREDITED', reviewedAt: new Date(), reviewedBy: req.user.id, adminNotes },
        });
        if (flipped.count !== 1) {
          throw Object.assign(new Error('already reviewed'), { code: 'P2002' });
        }
        if (completion.rewardCoins > 0) {
          await addLedgerEntry(
            completion.userId,
            completion.rewardCoins,
            'OFFERWALL_TASK',
            clientIp,
            `offerwall-completion-${completion.id}`,
            undefined,
            tx,
          );
        }
        return tx.offerwallCompletion.findUnique({ where: { id } });
      });

      // Offerwall missions advance only on a reviewed, credited completion.
      await recordServerMetric(completion.userId, { OFFERWALL: 1 });

      await logAction(req.user.id, 'CREDIT_OFFERWALL_COMPLETION', {
        id, userId: completion.userId, rewardCoins: completion.rewardCoins,
      });
      res.json({ data: updated });
    } catch (error: any) {
      if (error.code === 'P2002') {
        res.status(409).json({ error: 'This completion was already reviewed' });
        return;
      }
      throw error;
    }
  } catch (error: any) {
    sendServerError(res, error);
  }
};
