// Teams (twist 1, Addendum A). Check order (C3): 401 -> org 404 -> team 404 -> manage-right 403 -> body 400
// -> body user_id / parent_team_id 404 -> first-team / subtree 403 -> cycle 400 -> depth 400 -> 409.
// Mutations take lockOrgFor first, then the target user's membership row (D51, D52).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Type } from '@sinclair/typebox';
import { pool, withTx, type Tx } from '../db.js';
import { conflict, forbidden, notFound, validation, AppError } from '../errors.js';
import { newId } from '../ids.js';
import { parseBody } from '../validate.js';
import { buildPage, parsePage } from '../cursor.js';
import * as orgs from '../orgs/repo.js';
import * as repo from '../teams/repo.js';
import { leadsAnyTeam, leadsOnPath, targetInLeadUnion } from '../teams/access.js';

const auth = { config: { auth: true } };
const MAX_DEPTH = 5;
const tooDeep = () => new AppError(400, 'team_too_deep', 'Teams nest at most 5 levels');
const cycle = () => new AppError(400, 'team_cycle', 'A team cannot be its own ancestor');

const Name = Type.String({ minLength: 1, maxLength: 200 });
const CreateTeam = Type.Object({ name: Name, parent_team_id: Type.Optional(Type.Union([Type.String({ maxLength: 200 }), Type.Null()])) });
const PatchTeam = Type.Object({ name: Type.Optional(Name), parent_team_id: Type.Optional(Type.Union([Type.String({ maxLength: 200 }), Type.Null()])) });
const AddTeamMember = Type.Object({ user_id: Type.String({ maxLength: 200 }), role: Type.Union([Type.Literal('lead'), Type.Literal('member')]) });

type P = { orgId: string; teamId?: string; userId?: string };

export default async function teams(app: FastifyInstance) {
  /** Org lock + caller membership (404), then the handler. */
  async function inOrg<T>(req: FastifyRequest, fn: (tx: Tx, orgId: string, me: { role: orgs.Role }, uid: string) => Promise<T>): Promise<T> {
    const { orgId } = req.params as P;
    return withTx(async (tx) => {
      const me = orgs.isOrgId(orgId) ? await orgs.lockOrgFor(tx, orgId, req.user!.id) : null;
      if (!me) throw notFound();
      return fn(tx, orgId, me, req.user!.id);
    });
  }
  async function readOrg(req: FastifyRequest): Promise<string> {
    const { orgId } = req.params as P;
    const org = orgs.isOrgId(orgId) ? await orgs.getOrgFor(pool, orgId, req.user!.id) : null;
    if (!org) throw notFound();
    return orgId;
  }

  app.post('/api/orgs/:orgId/teams', auth, async (req, reply) => {
    const team = await inOrg(req, async (tx, orgId, me, uid) => {
      const owner = me.role === 'owner';
      if (!owner && !(await leadsAnyTeam(tx, orgId, uid))) throw forbidden(); // no manage right anywhere
      const b = parseBody(req, CreateTeam);
      let parent: any = null;
      if (b.parent_team_id != null) {
        parent = await repo.getTeam(tx, orgId, b.parent_team_id);
        if (!parent) throw notFound();
      }
      if (!owner && !(parent && (await leadsOnPath(tx, orgId, uid, parent.id)))) throw forbidden();
      const depth = parent ? parent.depth + 1 : 1;
      if (depth > MAX_DEPTH) throw tooDeep();
      return repo.insertTeam(tx, newId('team'), orgId, b.name, parent?.id ?? null, depth);
    });
    return reply.status(201).send({ team: repo.toTeam(team) });
  });

  app.get('/api/orgs/:orgId/teams', auth, async (req) => {
    const orgId = await readOrg(req);
    const scope = `teams:${orgId}`;
    const { limit, afterSeq } = await parsePage(req.query as any, scope);
    return buildPage(await repo.listTeams(orgId, afterSeq, limit + 1), limit, scope, repo.toTeam);
  });

  app.patch('/api/orgs/:orgId/teams/:teamId', auth, async (req) => {
    const { teamId } = req.params as P;
    const row = await inOrg(req, async (tx, orgId, me) => {
        const team = await repo.getTeam(tx, orgId, teamId!);
        if (!team) throw notFound();
        if (me.role !== 'owner') throw forbidden();
        const b = parseBody(req, PatchTeam);
        if (b.name === undefined && b.parent_team_id === undefined) throw validation();
        let parent: any = null;
        const moving = b.parent_team_id !== undefined;
        if (moving && b.parent_team_id !== null) {
          parent = await repo.getTeam(tx, orgId, b.parent_team_id!);
          if (!parent) throw notFound();
        }
        if (moving) {
          const sub = await repo.subtree(tx, orgId, team.id);
          if (parent && sub.some((s) => s.id === parent.id)) throw cycle(); // self or descendant
          const newDepth = parent ? parent.depth + 1 : 1;
          const height = Math.max(...sub.map((s) => s.depth)) - team.depth + 1;
          if (newDepth + height - 1 > MAX_DEPTH) throw tooDeep();
          await repo.moveTeam(tx, orgId, team.id, parent?.id ?? null, sub.map((s) => s.id), newDepth - team.depth);
        }
        if (b.name !== undefined) await repo.setName(tx, orgId, team.id, b.name);
        return repo.getTeam(tx, orgId, team.id);
      });
    return { team: repo.toTeam(row) };
  });

  app.delete('/api/orgs/:orgId/teams/:teamId', auth, async (req, reply) => {
    const { teamId } = req.params as P;
    await inOrg(req, async (tx, orgId, me) => {
      const team = await repo.getTeam(tx, orgId, teamId!);
      if (!team) throw notFound();
      if (me.role !== 'owner') throw forbidden();
      if (await repo.hasChildrenOrEvents(tx, orgId, team.id)) throw conflict('Team has child teams or events', 'team_not_empty');
      await repo.deleteTeam(tx, orgId, team.id); // memberships go with it (ON DELETE CASCADE)
    });
    return reply.status(204).send();
  });

  app.get('/api/orgs/:orgId/teams/:teamId/members', auth, async (req) => {
    const orgId = await readOrg(req);
    const { teamId } = req.params as P;
    const team = await repo.getTeam(pool, orgId, teamId!);
    if (!team) throw notFound();
    const scope = `team-members:${team.id}`;
    const { limit, afterSeq } = await parsePage(req.query as any, scope);
    return buildPage(await repo.listTeamMembers(orgId, team.id, afterSeq, limit + 1), limit, scope, orgs.toMember);
  });

  app.post('/api/orgs/:orgId/teams/:teamId/members', auth, async (req, reply) => {
    const { teamId } = req.params as P;
    const out = await inOrg(req, async (tx, orgId, me, uid) => {
      const team = await repo.getTeam(tx, orgId, teamId!);
      if (!team) throw notFound();
      const owner = me.role === 'owner';
      if (!owner && !(await leadsOnPath(tx, orgId, uid, team.id))) throw forbidden();
      const b = parseBody(req, AddTeamMember);
      const target = orgs.isUserId(b.user_id) ? await orgs.memberRow(tx, orgId, b.user_id) : null;
      if (!target) throw notFound();
      await repo.lockMembership(tx, orgId, b.user_id);
      if (!owner && !(await targetInLeadUnion(tx, orgId, uid, b.user_id))) throw forbidden(); // first-team / subtree rule
      if (await repo.isTeamMember(tx, orgId, team.id, b.user_id)) throw conflict('Already a member of this team', 'already_member');
      await repo.insertTeamMember(tx, orgId, team.id, b.user_id, b.role); // race: team_members_pkey -> 409 already_member
      return { team_id: team.id, user: orgs.toMember(target).user, role: b.role };
    });
    return reply.status(201).send(out);
  });

  app.delete('/api/orgs/:orgId/teams/:teamId/members/:userId', auth, async (req, reply) => {
    const { teamId, userId } = req.params as P;
    await inOrg(req, async (tx, orgId, me, uid) => {
      const team = await repo.getTeam(tx, orgId, teamId!);
      if (!team) throw notFound();
      const owner = me.role === 'owner';
      if (!owner && !(await leadsOnPath(tx, orgId, uid, team.id))) throw forbidden();
      if (!orgs.isUserId(userId!) || !(await repo.lockMembership(tx, orgId, userId!))) throw notFound();
      if (!(await repo.isTeamMember(tx, orgId, team.id, userId!))) throw notFound();
      if (!owner && (await repo.teamCountOf(tx, orgId, userId!)) <= 1) throw forbidden(); // only an owner removes a last team
      await repo.deleteTeamMember(tx, orgId, team.id, userId!);
    });
    return reply.status(204).send();
  });
}
