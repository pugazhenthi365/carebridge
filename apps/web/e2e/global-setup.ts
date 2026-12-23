import { execSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';

/** Fresh database + demo seed before the whole run. */
export default async function globalSetup() {
  const url = process.env.E2E_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/carebridge_e2e';
  if (!/e2e/i.test(new URL(url).pathname)) throw new Error(`Refusing to wipe "${url}": the database name must contain "e2e".`);
  const apiDir = path.join(import.meta.dirname, '..', '..', 'api');
  // Empty the outbox but keep the folder (the API server may already be running).
  const outbox = path.join(import.meta.dirname, '.outbox');
  rmSync(outbox, { recursive: true, force: true });
  mkdirSync(outbox, { recursive: true });

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  if (process.env.TEST_MIGRATOR === 'sql') {
    const dir = path.join(apiDir, 'prisma', 'migrations');
    for (const m of readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
      await client.query(readFileSync(path.join(dir, m, 'migration.sql'), 'utf8'));
    }
  }
  await client.end();
  const env = { ...process.env, DATABASE_URL: url, NODE_ENV: 'test', LOG_LEVEL: 'warn' };
  if (process.env.TEST_MIGRATOR !== 'sql') execSync('npx prisma migrate deploy', { cwd: apiDir, env, stdio: 'inherit' });
  execSync('npx tsx scripts/seed.ts', { cwd: apiDir, env, stdio: 'inherit' });
}
