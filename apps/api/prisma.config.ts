import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// `prisma generate` does not need a database, but Prisma still validates the
// config. A placeholder lets `npm install` (postinstall -> generate) succeed on
// machines without DATABASE_URL, e.g. the Vercel build of the web app.
// Migrations always run with the real DATABASE_URL.
// Migrations use DIRECT_DATABASE_URL when set (Neon: the non-pooled URL), because
// schema changes should not go through a transaction-mode connection pooler.
// `||`, not `??`: .env.example ships `DIRECT_DATABASE_URL=` (empty), which must
// fall back to DATABASE_URL instead of becoming an empty connection URL.
const url =
  process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL || 'postgresql://placeholder:placeholder@localhost:5432/placeholder';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    url,
    // Only needed by `prisma migrate dev` / `migrate diff --from-migrations` (an empty scratch database).
    ...(process.env.SHADOW_DATABASE_URL && { shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL }),
  },
});
