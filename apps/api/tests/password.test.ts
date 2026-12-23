import { describe, expect, it } from 'vitest';
import { hashPassword, needsRehash, verifyPassword } from '../src/lib/password';
import { generateToken, hashToken } from '../src/lib/tokens';

describe('password hashing (scrypt)', () => {
  it('verifies the correct password and rejects a wrong one', async () => {
    const hash = await hashPassword('correct-horse-42');
    expect(hash.startsWith('scrypt$16384$8$5$')).toBe(true);
    expect(await verifyPassword('correct-horse-42', hash)).toBe(true);
    expect(await verifyPassword('correct-horse-43', hash)).toBe(false);
  });

  it('uses a random salt, so equal passwords give different hashes', async () => {
    const [a, b] = await Promise.all([hashPassword('same-password-1'), hashPassword('same-password-1')]);
    expect(a).not.toBe(b);
  });

  it('rejects malformed stored hashes instead of throwing', async () => {
    expect(await verifyPassword('x', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('x', 'bcrypt$1$2$3$4$5')).toBe(false);
  });

  it('flags hashes made with weaker parameters for rehash', async () => {
    expect(needsRehash(await hashPassword('abc-123-def'))).toBe(false);
    expect(needsRehash('scrypt$1024$8$1$c2FsdA==$aGFzaA==')).toBe(true);
  });
});

describe('opaque tokens', () => {
  it('generates 43-char URL-safe tokens with a 64-char hex hash', () => {
    const token = generateToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(generateToken()).not.toBe(token);
  });
});
