import { ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_FILES, MESSAGE_BODY_MAX } from '@carebridge/shared';
import type { RequestHandler } from 'express';
import multer from 'multer';

/**
 * Accepts either JSON (no files) or multipart/form-data with up to
 * ATTACHMENT_MAX_FILES files in the "files" field.
 *
 * Files are kept in memory (never written to a temporary folder) and limits
 * are enforced while streaming, so an oversized upload is cut off as soon as it
 * crosses the limit rather than after it has been fully received.
 *
 * CSRF note: multipart/form-data is a "simple" content type that a foreign
 * site's form could submit without a CORS preflight. Such a request is still
 * blocked: the SameSite=Lax cookie is not sent on cross-site POSTs, and the
 * originCheck middleware rejects foreign Origin headers before this runs.
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: ATTACHMENT_MAX_BYTES,
    files: ATTACHMENT_MAX_FILES,
    fields: 10,
    fieldSize: MESSAGE_BODY_MAX * 4, // UTF-8 worst case
    parts: ATTACHMENT_MAX_FILES + 10,
  },
}).array('files', ATTACHMENT_MAX_FILES);

export const acceptAttachments: RequestHandler = (req, res, next) => {
  if (!req.is('multipart/form-data')) {
    req.files = [];
    return next();
  }
  upload(req, res, next);
};

/** Uploaded files, with the browser's file name decoded as UTF-8 (busboy reports latin1). */
export function uploadedFiles(files: unknown): { originalName: string; data: Uint8Array }[] {
  if (!Array.isArray(files)) return [];
  return (files as Express.Multer.File[]).map((f) => ({
    originalName: Buffer.from(f.originalname, 'latin1').toString('utf8'),
    data: new Uint8Array(f.buffer.buffer, f.buffer.byteOffset, f.buffer.byteLength),
  }));
}
