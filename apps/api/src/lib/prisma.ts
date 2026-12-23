import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

/**
 * Prisma 7 uses the TypeScript query engine with a driver adapter, so the
 * client talks to PostgreSQL through node-postgres (`pg`). Keeping the pool
 * small suits Neon's free tier and an 8 GB development machine.
 */
export function createPrismaClient(databaseUrl: string): PrismaClient {
  const adapter = new PrismaPg({ connectionString: databaseUrl, max: 10 });
  return new PrismaClient({ adapter });
}

export type { PrismaClient };
