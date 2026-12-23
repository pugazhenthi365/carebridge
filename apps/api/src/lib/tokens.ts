import { createHash, randomBytes } from 'node:crypto';

/**
 * Opaque random tokens for sessions, email verification and password reset.
 * 32 bytes = 256 bits of entropy, base64url-encoded (43 chars, URL-safe).
 * Only the SHA-256 hash is stored. A fast hash is fine here (unlike passwords)
 * because the input is already high-entropy and cannot be brute-forced.
 */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
