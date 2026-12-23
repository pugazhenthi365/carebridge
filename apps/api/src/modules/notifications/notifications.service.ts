import type { AppContext } from '../../context';
import type { NotificationType, Prisma, PrismaClient } from '../../generated/prisma/client';
import { AppError } from '../../lib/errors';

type Db = PrismaClient | Prisma.TransactionClient;

export interface StaffNotification {
  organizationId: string;
  type: NotificationType;
  ticketId?: string | null;
  title: string;
  body?: string | null;
}

export const excerpt = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/**
 * Creates in-app notifications for STAFF only. Whatever user ids a caller
 * passes, recipients are re-checked against ACTIVE staff memberships of the
 * organization in the same query, so a customer can never receive one — even
 * by mistake — and internal-note excerpts stay internal. The acting user is
 * never notified about their own action.
 */
export async function notifyStaff(db: Db, userIds: (string | null | undefined)[], n: StaffNotification, exceptUserId?: string) {
  const wanted = [...new Set(userIds.filter((u): u is string => !!u && u !== exceptUserId))];
  if (wanted.length === 0) return 0;
  const staff = await db.membership.findMany({
    where: { organizationId: n.organizationId, userId: { in: wanted }, status: 'ACTIVE', role: { not: 'CUSTOMER' } },
    select: { userId: true },
  });
  if (staff.length === 0) return 0;
  await db.notification.createMany({
    data: staff.map((s) => ({
      organizationId: n.organizationId,
      userId: s.userId,
      type: n.type,
      ticketId: n.ticketId ?? null,
      title: n.title.slice(0, 200),
      body: n.body ? n.body.slice(0, 500) : null,
    })),
  });
  return staff.length;
}

/** Active admins, managers and team leads: who hears about new and unassigned work. */
export async function supervisorUserIds(db: Db, organizationId: string): Promise<string[]> {
  const rows = await db.membership.findMany({
    where: { organizationId, status: 'ACTIVE', role: { in: ['ADMIN', 'MANAGER', 'TEAM_LEAD'] } },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}

export async function membershipUserId(db: Db, membershipId: string | null): Promise<string | null> {
  if (!membershipId) return null;
  return (await db.membership.findUnique({ where: { id: membershipId }, select: { userId: true } }))?.userId ?? null;
}

export class NotificationsService {
  constructor(private readonly ctx: AppContext) {}

  async list(userId: string, organizationId: string, q: { unreadOnly: boolean; limit: number }) {
    const where = { userId, organizationId, ...(q.unreadOnly && { readAt: null }) };
    const [items, unread] = await Promise.all([
      this.ctx.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: q.limit,
        include: { ticket: { select: { number: true } } },
      }),
      this.ctx.prisma.notification.count({ where: { userId, organizationId, readAt: null } }),
    ]);
    return {
      unread,
      items: items.map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        body: n.body,
        ticketId: n.ticketId,
        ticketNumber: n.ticket?.number ?? null,
        readAt: n.readAt?.toISOString() ?? null,
        createdAt: n.createdAt.toISOString(),
      })),
    };
  }

  async markRead(userId: string, organizationId: string, id: string) {
    const { count } = await this.ctx.prisma.notification.updateMany({
      where: { id, userId, organizationId, readAt: null },
      data: { readAt: new Date() },
    });
    if (count === 0) {
      const exists = await this.ctx.prisma.notification.count({ where: { id, userId, organizationId } });
      if (!exists) throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
    }
  }

  async markAllRead(userId: string, organizationId: string) {
    const { count } = await this.ctx.prisma.notification.updateMany({ where: { userId, organizationId, readAt: null }, data: { readAt: new Date() } });
    return count;
  }
}
