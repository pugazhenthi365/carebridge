import { can, type Permission } from '@carebridge/shared';
import type { Request, RequestHandler } from 'express';
import type { AppContext } from '../context';
import { AppError, forbidden, unauthorized } from '../lib/errors';
import { isUuid } from '../lib/validation';

/**
 * Tenant boundary for every /api/orgs/:orgId/... route.
 *
 * Resolves the caller's ACTIVE membership in the organization named in the URL
 * and stores it on req.membership. Handlers then take the organization id ONLY
 * from req.membership, never from the body or query, so a request cannot reach
 * another tenant's data by changing an id.
 *
 * Non-members, disabled members and unknown/malformed ids all get the same 404,
 * so the API never confirms that an organization exists to outsiders.
 *
 * The lookup runs on every request (no caching), so disabling or removing a
 * membership takes effect immediately, even for sessions that are still open.
 */
export function orgContext(ctx: AppContext): RequestHandler {
  return async (req, _res, next) => {
    if (!req.auth) return next(unauthorized());
    const orgId = req.params.orgId;
    const notFound = new AppError(404, 'ORG_NOT_FOUND', 'Organization not found');
    if (typeof orgId !== 'string' || !isUuid(orgId)) return next(notFound);

    const membership = await ctx.prisma.membership.findUnique({
      where: { userId_organizationId: { userId: req.auth.user.id, organizationId: orgId } },
      select: { id: true, organizationId: true, role: true, status: true },
    });
    if (!membership || membership.status !== 'ACTIVE') return next(notFound);

    req.membership = { id: membership.id, organizationId: membership.organizationId, role: membership.role };
    next();
  };
}

/** Role-based check against the shared permission map. Must run after orgContext. */
export function requirePermission(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!req.membership) return next(unauthorized());
    if (!can(req.membership.role, permission)) return next(forbidden());
    next();
  };
}

/** The authenticated caller as an actor inside the current organization. */
export function actorOf(req: Request) {
  return {
    membershipId: req.membership!.id,
    organizationId: req.membership!.organizationId,
    role: req.membership!.role,
    userId: req.auth!.user.id,
    userName: req.auth!.user.name,
    ip: req.ip,
  };
}
