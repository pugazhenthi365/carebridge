import type { AppContext } from '../context';
import { membershipUserId, notifyStaff, supervisorUserIds } from '../modules/notifications/notifications.service';

/**
 * Finds tickets whose SLA deadline has passed and marks them breached, once.
 * The UPDATE is conditional on the flag still being false, so running several
 * workers (or overlapping runs) cannot double-notify: only the run that flips
 * the flag sends notifications. Paused tickets (PENDING / ON_HOLD) cannot
 * breach their resolution target.
 */
export async function runSlaCheck(ctx: AppContext, now = new Date()): Promise<{ firstResponse: number; resolution: number }> {
  const db = ctx.prisma;
  let firstResponse = 0;
  let resolution = 0;

  const frCandidates = await db.ticket.findMany({
    where: { firstResponseBreached: false, firstRespondedAt: null, firstResponseDueAt: { lt: now }, status: { notIn: ['RESOLVED', 'CLOSED'] } },
    select: { id: true, organizationId: true, number: true, subject: true, assigneeMembershipId: true },
    take: 500,
  });
  for (const t of frCandidates) {
    const flipped = await db.$transaction(async (tx) => {
      const { count } = await tx.ticket.updateMany({ where: { id: t.id, firstResponseBreached: false }, data: { firstResponseBreached: true } });
      if (count === 0) return false;
      const recipients = [await membershipUserId(tx, t.assigneeMembershipId), ...(await supervisorUserIds(tx, t.organizationId))];
      await notifyStaff(tx, recipients, { organizationId: t.organizationId, type: 'SLA_BREACHED', ticketId: t.id, title: `SLA breached: first response on #${t.number}`, body: t.subject });
      return true;
    });
    if (flipped) firstResponse++;
  }

  const resCandidates = await db.ticket.findMany({
    where: { resolutionBreached: false, slaPausedAt: null, resolutionDueAt: { lt: now }, status: { notIn: ['RESOLVED', 'CLOSED', 'PENDING', 'ON_HOLD'] } },
    select: { id: true, organizationId: true, number: true, subject: true, assigneeMembershipId: true },
    take: 500,
  });
  for (const t of resCandidates) {
    const flipped = await db.$transaction(async (tx) => {
      const { count } = await tx.ticket.updateMany({ where: { id: t.id, resolutionBreached: false }, data: { resolutionBreached: true } });
      if (count === 0) return false;
      const recipients = [await membershipUserId(tx, t.assigneeMembershipId), ...(await supervisorUserIds(tx, t.organizationId))];
      await notifyStaff(tx, recipients, { organizationId: t.organizationId, type: 'SLA_BREACHED', ticketId: t.id, title: `SLA breached: resolution of #${t.number}`, body: t.subject });
      return true;
    });
    if (flipped) resolution++;
  }
  return { firstResponse, resolution };
}
