import { pino, type Logger } from 'pino';

export function createLogger(level: string): Logger {
  return pino({
    level,
    // Never log credentials or session tokens, even by accident.
    redact: {
      paths: ['password', '*.password', 'newPassword', 'currentPassword', 'token', '*.token', 'req.headers.cookie'],
      censor: '[redacted]',
    },
  });
}

export type { Logger };
