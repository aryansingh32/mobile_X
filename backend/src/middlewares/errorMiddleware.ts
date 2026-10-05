import { Request, Response, NextFunction } from 'express';
import logger from '../utils/logger';

/**
 * Terminal error handler.
 *
 * `err.message` used to be returned to the client unconditionally — only
 * `stack` was gated on NODE_ENV. That leaks internals verbatim: Prisma errors
 * name tables and columns, and a thrown `new Error('Insufficient coin
 * balance')` is fine to show while `PrismaClientKnownRequestError: Invalid
 * `prisma.user.findUnique()` invocation` is not.
 *
 * Errors raised deliberately by a controller carry `statusCode` (see the
 * `Object.assign(new Error(...), { statusCode })` pattern in walletController)
 * or `expose: true`; those messages are written for users and are passed
 * through. Everything else becomes a generic 500.
 */
export const errorHandler = (err: any, req: Request, res: Response, _next: NextFunction) => {
  const statusCode = Number(err?.statusCode)
    || (res.statusCode && res.statusCode !== 200 ? res.statusCode : 500);
  const isClientError = statusCode >= 400 && statusCode < 500;
  const isIntentional = isClientError || err?.expose === true;

  logger.error(err?.message ?? 'Unhandled error', {
    stack: err?.stack,
    statusCode,
    method: req.method,
    path: req.path,
    requestId: (req as any).id,
  });

  res.status(statusCode).json({
    error: isIntentional && err?.message ? err.message : 'Internal Server Error',
    ...(process.env.NODE_ENV === 'production' ? {} : { stack: err?.stack }),
  });
};
