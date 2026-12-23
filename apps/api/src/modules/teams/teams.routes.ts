import { addTeamMemberSchema, teamSchema, updateTeamSchema } from '@carebridge/shared';
import { Router } from 'express';
import type { AppContext } from '../../context';
import { idParam } from '../../lib/validation';
import { actorOf, requirePermission } from '../../middleware/org-context';
import { validateBody } from '../../middleware/validate';
import { TeamsService } from './teams.service';

/** /api/orgs/:orgId/teams */
export function teamsRoutes(ctx: AppContext): Router {
  const router = Router({ mergeParams: true });
  const teams = new TeamsService(ctx);
  const teamId = (v: unknown) => idParam(v, 'TEAM_NOT_FOUND', 'Team not found');
  const memberId = (v: unknown) => idParam(v, 'MEMBER_NOT_FOUND', 'Member not found');

  router.get('/', requirePermission('teams.read'), async (req, res) => {
    res.json({ teams: await teams.list(req.membership!.organizationId) });
  });

  router.post('/', requirePermission('teams.manage'), validateBody(teamSchema), async (req, res) => {
    res.status(201).json({ team: await teams.create(req.membership!.organizationId, req.body, { actorId: req.auth!.user.id, ip: req.ip }) });
  });

  router.get('/:teamId', requirePermission('teams.read'), async (req, res) => {
    res.json({ team: await teams.get(req.membership!.organizationId, teamId(req.params.teamId)) });
  });

  router.patch('/:teamId', requirePermission('teams.manage'), validateBody(updateTeamSchema), async (req, res) => {
    res.json({ team: await teams.update(req.membership!.organizationId, teamId(req.params.teamId), req.body, { actorId: req.auth!.user.id, ip: req.ip }) });
  });

  router.delete('/:teamId', requirePermission('teams.manage'), async (req, res) => {
    await teams.remove(req.membership!.organizationId, teamId(req.params.teamId), { actorId: req.auth!.user.id, ip: req.ip });
    res.status(204).end();
  });

  router.post('/:teamId/members', requirePermission('teams.members.manage'), validateBody(addTeamMemberSchema), async (req, res) => {
    res.status(201).json({ team: await teams.addMember(actorOf(req), teamId(req.params.teamId), req.body.membershipId) });
  });

  router.delete('/:teamId/members/:membershipId', requirePermission('teams.members.manage'), async (req, res) => {
    await teams.removeMember(actorOf(req), teamId(req.params.teamId), memberId(req.params.membershipId));
    res.status(204).end();
  });

  return router;
}
