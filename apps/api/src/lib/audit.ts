import type { Prisma, PrismaClient } from '../generated/prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

export interface AuditEntry {
  organizationId: string;
  actorId: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: Prisma.InputJsonValue;
  ipAddress?: string | null;
}

/**
 * Appends an audit record. Called with the transaction client of the change
 * being audited wherever possible, so the change and its audit entry commit or
 * roll back together. There is deliberately no update or delete counterpart.
 */
export async function audit(db: Db, entry: AuditEntry): Promise<void> {
  await db.auditLog.create({
    data: {
      organizationId: entry.organizationId,
      actorId: entry.actorId,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId ?? null,
      metadata: entry.metadata,
      ipAddress: entry.ipAddress?.slice(0, 45) ?? null,
    },
  });
}

/** Who performed an action, passed from the route into services. */
export interface AuditContext {
  actorId: string;
  ip?: string;
}
