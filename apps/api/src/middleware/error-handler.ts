import type { ErrorRequestHandler, RequestHandler } from 'express';
import { MulterError } from 'multer';
import type { Logger } from 'pino';
import { AppError } from '../lib/errors';

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` } });
};

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err, req, res, _next) => {
    if (err instanceof AppError) {
      res.status(err.status).json({
        error: { code: err.code, message: err.message, ...(err.details !== undefined && { details: err.details }) },
      });
      return;
    }
    if (err instanceof MulterError) {
      const map: Record<string, [number, string, string]> = {
        LIMIT_FILE_SIZE: [413, 'FILE_TOO_LARGE', 'A file is larger than the 10 MB limit'],
        LIMIT_FILE_COUNT: [400, 'TOO_MANY_FILES', 'Too many files in one message'],
        LIMIT_UNEXPECTED_FILE: [400, 'UNEXPECTED_FILE', 'Files must be sent in the "files" field (max 5)'],
      };
      const [status, code, message] = map[err.code] ?? [400, 'UPLOAD_ERROR', 'The upload could not be processed'];
      res.status(status).json({ error: { code, message } });
      return;
    }
    if (typeof err?.message === 'string' && /multipart|boundary|Unexpected end of form/i.test(err.message)) {
      res.status(400).json({ error: { code: 'MALFORMED_MULTIPART', message: 'The upload could not be processed' } });
      return;
    }
    // Malformed JSON body from express.json()
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON' } });
      return;
    }
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' } });
      return;
    }
    logger.error({ err, method: req.method, path: req.path }, 'Unhandled error');
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } });
  };
}
