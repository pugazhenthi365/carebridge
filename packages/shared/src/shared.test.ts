import { describe, expect, it } from 'vitest';
import { hasAtLeastRole, isStaffRole, loginSchema, registerSchema, resetPasswordSchema } from './index';

describe('roles', () => {
  it('ranks staff roles hierarchically', () => {
    expect(hasAtLeastRole('ADMIN', 'MANAGER')).toBe(true);
    expect(hasAtLeastRole('MANAGER', 'MANAGER')).toBe(true);
    expect(hasAtLeastRole('TEAM_LEAD', 'MANAGER')).toBe(false);
    expect(hasAtLeastRole('AGENT', 'AGENT')).toBe(true);
  });

  it('never treats a customer as staff', () => {
    expect(isStaffRole('CUSTOMER')).toBe(false);
    expect(hasAtLeastRole('CUSTOMER', 'AGENT')).toBe(false);
    expect(hasAtLeastRole('ADMIN', 'CUSTOMER')).toBe(false);
  });
});

describe('auth schemas', () => {
  it('normalises email to lower case and trims it', () => {
    const parsed = registerSchema.parse({ name: ' Ana ', email: '  Ana@Example.COM ', password: 'longpassword1' });
    expect(parsed.email).toBe('ana@example.com');
    expect(parsed.name).toBe('Ana');
  });

  it('rejects weak passwords on registration', () => {
    expect(registerSchema.safeParse({ name: 'A', email: 'a@b.co', password: 'short1' }).success).toBe(false);
    expect(registerSchema.safeParse({ name: 'A', email: 'a@b.co', password: 'onlyletterslong' }).success).toBe(false);
  });

  it('does not apply the password policy on login', () => {
    expect(loginSchema.safeParse({ email: 'a@b.co', password: 'x' }).success).toBe(true);
  });

  it('rejects malformed tokens', () => {
    expect(resetPasswordSchema.safeParse({ token: 'abc', password: 'longpassword1' }).success).toBe(false);
  });
});
