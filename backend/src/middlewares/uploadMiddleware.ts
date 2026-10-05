import { Request, Response, NextFunction } from 'express';
import multer from 'multer';

/**
 * In-memory multipart upload for one file. Size limits are enforced while
 * streaming, so an oversized upload is rejected without buffering it all.
 */
export const singleUpload = (field: string, maxBytes: number) => {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 30, fieldSize: 64 * 1024 },
  }).single(field);

  return (req: Request, res: Response, next: NextFunction) => {
    upload(req, res, (err: any) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        const message = err.code === 'LIMIT_FILE_SIZE'
          ? `File is too large (max ${Math.round(maxBytes / (1024 * 1024))} MB)`
          : `Upload rejected: ${err.message}`;
        res.status(400).json({ error: message });
        return;
      }
      next(err);
    });
  };
};
