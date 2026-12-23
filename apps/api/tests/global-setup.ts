import { execSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/**
 * Runs once before the whole test run: wipes the test database and applies
 * every migration, so tests always run against the real current schema.
 *
 * TEST_DATABASE_URL must point at a disposable database — it is wiped.
 */
const DEFAULT_TEST_DB = 'postgresql://postgres:postgres@localhost:5432/carebridge_test';
const apiRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export default async function globalSetup() {
  const url = process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DB;
  if (!/test/i.test(new URL(url).pathname)) {
    throw new Error(`Refusing to wipe "${url}": the test database name must contain "test".`);
  }

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');

    if (process.env.TEST_MIGRATOR === 'sql') {
      // Fallback for sandboxes where Prisma's migration engine binary cannot be
      // downloaded: apply the committed migration.sql files in order.
      const dir = join(apiRoot, 'prisma', 'migrations');
      const migrations = readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();
      for (const name of migrations) {
        await client.query(readFileSync(join(dir, name, 'migration.sql'), 'utf8'));
      }
    }
  } finally {
    await client.end();
  }

  if (process.env.TEST_MIGRATOR !== 'sql') {
    execSync('npx prisma migrate deploy', {
      cwd: apiRoot,
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'inherit',
    });
  }
}
