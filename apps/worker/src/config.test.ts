import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

describe('worker config', () => {
  it('requires DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });
  it('applies a default poll interval', () => {
    expect(loadConfig({ DATABASE_URL: 'postgresql://x' }).WORKER_POLL_INTERVAL_MS).toBe(5000);
  });
  it('rejects a poll interval that would hammer the database', () => {
    expect(() => loadConfig({ DATABASE_URL: 'postgresql://x', WORKER_POLL_INTERVAL_MS: '10' })).toThrow();
  });
});
