import { Response } from 'express';
import { Prisma } from '@prisma/client';
import crypto from 'crypto';
import prisma from '../config/db';
import { addLedgerEntry, getBalance } from '../services/ledgerService';
import { payReferralCommission } from '../services/referralService';
import { AuthRequest } from '../middlewares/authMiddleware';
import requestIp from 'request-ip';
import { sendServerError, sendControllerError } from '../utils/errorResponse';

export const getCatalog = async (req: AuthRequest, res: Response) => {
  try {
    const items = await prisma.catalogItem.findMany({
      where: { active: true },
      orderBy: { coinCost: 'asc' },
    });
    const codeCounts = await prisma.catalogCode.groupBy({
      by: ['catalogItemId', 'status'],
      where: { catalogItemId: { in: items.map((item) => item.id) } },
      _count: { _all: true },
    });
    const countsByItem = new Map<number, Record<string, number>>();
    for (const row of codeCounts) {
      const counts = countsByItem.get(row.catalogItemId) ?? {};
      counts[row.status] = row._count._all;
      countsByItem.set(row.catalogItemId, counts);
    }
    res.json({
      data: items.map((item) => {
        const availableCodes = countsByItem.get(item.id)?.AVAILABLE ?? 0;
        const issuedCodes = countsByItem.get(item.id)?.ISSUED ?? 0;
        const hasCodeInventory = availableCodes + issuedCodes > 0;
        const availableStock = hasCodeInventory ? availableCodes : item.stock;
        return {
          ...item,
          availableStock,
          soldOut: availableStock !== -1 && availableStock <= 0,
          codeBacked: hasCodeInventory,
        };
      }),
    });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

const UPI_PATTERN = /^[A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9.-]{1,63}$/;
const PHONE_PATTERN = /^\+?[0-9]{10,15}$/;

const badRequest = (message: string) => Object.assign(new Error(message), { statusCode: 400 });

// Serializable transactions abort with P2034 when they conflict; that is a
// "try again", not a server error, so a double-tap or contention shouldn't
// surface as a 500.
const withSerializableRetry = async <T>(run: () => Promise<T>, attempts = 3): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error: any) {
      if (error?.code === 'P2034' && attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, 50 * attempt + Math.random() * 50));
        continue;
      }
      throw error;
    }
  }
};

export const requestWithdrawal = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user.id;
    const { catalogItemId: rawCatalogItemId, destinationId, size, color, deliveryAddress, mobileNumber, requestId } = req.body;
    const catalogItemId = Number(rawCatalogItemId);

    if (!Number.isInteger(catalogItemId) || catalogItemId <= 0) {
      res.status(400).json({ error: 'catalogItemId is required' });
      return;
    }

    // Admin kill switch (Feature Flags → cash_withdrawal_enabled). It was seeded
    // and shown as "Emergency disable for UPI/cash redemption" but nothing
    // read it, so flipping it in an incident did nothing.
    const cashFlag = await prisma.featureFlag.findUnique({ where: { key: 'cash_withdrawal_enabled' } });
    const cashRedemptionsEnabled = cashFlag ? cashFlag.enabled : true;

    // Get min withdrawal from config
    const minConfig = await prisma.appConfig.findUnique({ where: { key: 'min_withdrawal_coins' } });
    const minCoins = minConfig ? parseInt(minConfig.value) : 500;

    const clientIp = requestIp.getClientIp(req) || 'unknown';
    const withdrawal = await withSerializableRetry(() => prisma.$transaction(async (tx) => {
      const item = await tx.catalogItem.findUnique({ where: { id: catalogItemId } });
      if (!item || !item.active) {
        throw Object.assign(new Error('Catalog item not found or inactive'), { statusCode: 404 });
      }

      if (!cashRedemptionsEnabled && (item.type === 'UPI' || item.type === 'CUSTOM')) {
        throw Object.assign(new Error('Cash redemptions are temporarily paused. Gift cards are still available.'), { statusCode: 503 });
      }

      if (item.stock !== -1 && item.stock <= 0) {
        throw Object.assign(new Error('Item is out of stock'), { statusCode: 400 });
      }

      if (item.coinCost < minCoins) {
        throw Object.assign(new Error(`Minimum withdrawal is ${minCoins} coins`), { statusCode: 400 });
      }

      const availableCode = item.type === 'VOUCHER'
        ? await tx.catalogCode.findFirst({
            where: { catalogItemId: item.id, status: 'AVAILABLE' },
            orderBy: { createdAt: 'asc' },
          })
        : null;
      if (item.type === 'VOUCHER' && !availableCode) {
        throw Object.assign(new Error('Voucher is out of stock'), { statusCode: 400 });
      }

      const cleanDestinationId = destinationId ? String(destinationId).trim().slice(0, 160) : '';
      if (item.type !== 'VOUCHER' && item.type !== 'PHYSICAL' && !cleanDestinationId) {
        throw Object.assign(new Error('destinationId is required for this reward'), { statusCode: 400 });
      }
      if (item.type === 'UPI' && !UPI_PATTERN.test(cleanDestinationId)) {
        throw badRequest('Enter a valid UPI ID (for example name@bank)');
      }

      if (item.type === 'PHYSICAL') {
        if (!deliveryAddress || !mobileNumber) {
          throw Object.assign(new Error('Delivery address and mobile number are required for physical items'), { statusCode: 400 });
        }
        const address = String(deliveryAddress).trim();
        if (address.length < 10 || address.length > 500) throw badRequest('Delivery address must be 10-500 characters');
        if (!PHONE_PATTERN.test(String(mobileNumber).trim())) throw badRequest('Enter a valid mobile number');
        if ((size && String(size).length > 30) || (color && String(color).length > 30)) {
          throw badRequest('Size and color are too long');
        }
      }

      // A client-supplied requestId (stable across a retried/double-tapped
      // submission of the same modal, see WalletScreen.tsx's
      // withdrawalRequestIdRef) makes this idempotency key deterministic, so
      // addLedgerEntry's unique-constraint write below rejects a genuine
      // duplicate instead of silently debiting coins twice. Older clients
      // that don't send one fall back to a random key — no dedup, same as
      // before, but never a hard failure for them.
      const idempotencyKey = requestId
        ? `withdrawal-request:${userId}:${catalogItemId}:${String(requestId).slice(0, 120)}`
        : `withdrawal-request:${userId}:${catalogItemId}:${crypto.randomUUID()}`;
      await addLedgerEntry(
        userId,
        -item.coinCost,
        'WITHDRAWAL',
        clientIp,
        idempotencyKey,
        undefined,
        tx
      );

      const withdrawal = await tx.withdrawal.create({
        data: {
          userId,
          amountCoins: item.coinCost,
          amountInr: item.inrValue,
          status: availableCode ? 'APPROVED' : 'PENDING',
          riskScoreAtTime: req.user?.riskScore || 0,
          payoutMethod: item.type,
          destinationId: availableCode ? 'CATALOG_CODE_INVENTORY' : cleanDestinationId,
          catalogItemId: item.id,
          size: item.type === 'PHYSICAL' ? size : null,
          color: item.type === 'PHYSICAL' ? color : null,
          deliveryAddress: item.type === 'PHYSICAL' ? deliveryAddress : null,
          mobileNumber: item.type === 'PHYSICAL' ? mobileNumber : null,
        },
      });

      let issuedCode: typeof availableCode = null;
      if (availableCode) {
        const codeUpdate = await tx.catalogCode.updateMany({
          where: { id: availableCode.id, status: 'AVAILABLE' },
          data: {
            status: 'ISSUED',
            withdrawalId: withdrawal.id,
            issuedAt: new Date(),
          },
        });
        if (codeUpdate.count !== 1) {
          throw Object.assign(new Error('Voucher is out of stock'), { statusCode: 400 });
        }
        issuedCode = availableCode;
      }

      // Only pay referral commission here for withdrawals that are instantly
      // finalized (a voucher code was issued — status is APPROVED and can't be
      // reversed). A PENDING withdrawal (UPI/physical/custom awaiting admin
      // review) must NOT be paid here: it can still be rejected, and there's
      // no clawback path for a bonus already paid out. adminController.ts's
      // processWithdrawal already pays this same bonus (same `withdrawal:${id}`
      // idempotency key) at the moment a PENDING withdrawal is approved — paying
      // it here too would both double-pay on approval (idempotency-key
      // collision) and leak it forever on rejection.
      if (availableCode) {
        await payReferralCommission(tx, withdrawal.id, userId, item.coinCost);
      }

      if (item.stock !== -1) {
        const stockUpdate = await tx.catalogItem.updateMany({
          where: { id: item.id, stock: { gt: 0 } },
          data: { stock: { decrement: 1 } },
        });
        if (stockUpdate.count !== 1) {
          throw Object.assign(new Error('Item is out of stock'), { statusCode: 400 });
        }
      }

      return { withdrawal, issuedCode };
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    }));

    res.json({
      message: withdrawal.issuedCode ? 'Voucher code issued' : 'Withdrawal request submitted',
      data: withdrawal.withdrawal,
      redemptionCode: withdrawal.issuedCode
        ? {
            code: withdrawal.issuedCode.code,
            serialNumber: withdrawal.issuedCode.serialNumber,
            note: withdrawal.issuedCode.note,
          }
        : null,
    });
  } catch (error: any) {
    if (error.code === 'P2002') {
      res.status(409).json({ error: 'This withdrawal request was already submitted.' });
      return;
    }
    sendControllerError(res, error);
  }
};

export const getHistory = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user.id;
    const cursor = req.query.cursor ? parseInt(req.query.cursor as string) : undefined;
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 20, 1), 100);

    const entries = await prisma.coinLedger.findMany({
      where: { userId },
      orderBy: { timestamp: 'desc' },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = entries.length > limit;
    const data = hasMore ? entries.slice(0, limit) : entries;
    const nextCursor = hasMore ? data[data.length - 1]?.id : null;

    res.json({ data, nextCursor });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const postSuggestion = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user.id;
    const { message } = req.body;

    if (!message || message.length > 200) {
      res.status(400).json({ error: 'Message is required and must be under 200 characters' });
      return;
    }

    const suggestion = await prisma.rewardSuggestion.create({
      data: { userId, message },
    });

    res.json({ message: 'Suggestion submitted', data: suggestion });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const getSuggestions = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user.id;
    const suggestions = await prisma.rewardSuggestion.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ data: suggestions });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const getMyWithdrawals = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user.id;
    const cursor = req.query.cursor ? parseInt(req.query.cursor as string) : undefined;
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 20, 1), 100);

    const withdrawals = await prisma.withdrawal.findMany({
      where: { userId },
      orderBy: { requestedAt: 'desc' },
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: {
        catalogCode: {
          select: {
            code: true,
            serialNumber: true,
            note: true,
            catalogItem: { select: { name: true, imageUrl: true, type: true } },
          },
        },
      }
    });

    const hasMore = withdrawals.length > limit;
    const data = hasMore ? withdrawals.slice(0, limit) : withdrawals;
    const nextCursor = hasMore ? data[data.length - 1]?.id : null;

    res.json({ data, nextCursor });
  } catch (error: any) {
    sendServerError(res, error);
  }
};
