import { listMembersQuerySchema, updateMemberSchema } from '@carebridge/shared';
import { Router } from 'express';
import type { AppContext } from '../../context';
import { idParam, parseQuery } from '../../lib/validation';
import { actorOf, requirePermission } from '../../middleware/org-context';
import { validateBody } from '../../middleware/validate';
import { MembersService } from './members.service';

/** /api/orgs/:orgId/members */
export function membersRoutes(ctx: AppContext): Router {
  const router = Router({ mergeParams: true });
  const members = new MembersService(ctx);
  const memberId = (v: unknown) => idParam(v, 'MEMBER_NOT_FOUND', 'Member not found');

  router.get('/', requirePermission('members.read'), async (req, res) => {
    const { type } = parseQuery(listMembersQuerySchema, req.query);
    res.json({ members: await members.list(req.membership!.organizationId, type) });
  });

  router.patch('/:membershipId', requirePermission('members.manage'), validateBody(updateMemberSchema), async (req, res) => {
    res.json({ member: await members.update(actorOf(req), memberId(req.params.membershipId), req.body) });
  });

  router.delete('/:membershipId', requirePermission('members.manage'), async (req, res) => {
    await members.remove(actorOf(req), memberId(req.params.membershipId));
    res.status(204).end();
  });

  return router;
}
