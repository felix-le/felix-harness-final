import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Type } from '@sinclair/typebox';
import { pool, withTx } from '../db.js';
import { conflict, forbidden, notFound } from '../errors.js';
import { newId } from '../ids.js';
import { parseBody } from '../validate.js';
import { buildPage, parsePage } from '../cursor.js';
import * as repo from '../orgs/repo.js';

const auth = { config: { auth: true } };

const CreateOrg = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 200 }),
  slug: Type.String({ pattern: '^[a-z0-9-]{3,40}$' }),
});
const Role = Type.Union([Type.Literal('owner'), Type.Literal('staff')]);
const AddMember = Type.Object({ email: Type.String({ minLength: 1, maxLength: 254 }), role: Role });
const PatchMember = Type.Object({ role: Role });

type P = { orgId: string; userId?: string };
const lastOwner = () => conflict('Organization must keep an owner', 'last_owner');

export default async function orgs(app: FastifyInstance) {
  app.post('/api/orgs', auth, async (req, reply) => {
    const b = parseBody(req, CreateOrg);
    const org = await withTx((tx) => repo.createOrg(tx, newId('org'), b.name, b.slug, req.user!.id)); // dup slug -> 409 slug_taken
    return reply.status(201).send({ org: repo.toOrg(org) });
  });

  app.get('/api/orgs', auth, async (req) => {
    const scope = `orgs:${req.user!.id}`;
    const { limit, afterSeq } = await parsePage(req.query as any, scope);
    const rows = await repo.listOrgsFor(req.user!.id, afterSeq, limit + 1);
    return buildPage(rows, limit, scope, (r: any) => ({ ...repo.toOrg(r), role: r.role }));
  });

  app.get('/api/orgs/:orgId', auth, async (req) => {
    const { orgId } = req.params as P;
    const org = repo.isOrgId(orgId) ? await repo.getOrgFor(pool, orgId, req.user!.id) : null;
    if (!org) throw notFound();
    return { org: repo.toOrg(org) };
  });

  app.get('/api/orgs/:orgId/members', auth, async (req) => {
    const { orgId } = req.params as P;
    const org = repo.isOrgId(orgId) ? await repo.getOrgFor(pool, orgId, req.user!.id) : null;
    if (!org) throw notFound();
    const scope = `members:${orgId}`;
    const { limit, afterSeq } = await parsePage(req.query as any, scope);
    const rows = await repo.listMembers(orgId, afterSeq, limit + 1);
    return buildPage(rows, limit, scope, repo.toMember);
  });

  app.post('/api/orgs/:orgId/members', auth, async (req, reply) => {
    const { orgId } = req.params as P;
    const out = await withTx(async (tx) => {
      const me = repo.isOrgId(orgId) ? await repo.lockOrgFor(tx, orgId, req.user!.id) : null;
      if (!me) throw notFound();
      if (me.role !== 'owner') throw forbidden();
      const b = parseBody(req, AddMember);
      const uid = await repo.findUserByEmail(tx, b.email.toLowerCase());
      if (!uid) throw notFound();
      return repo.addMember(tx, orgId, uid, b.role); // dup -> memberships_pkey -> 409 already_member
    });
    return reply.status(201).send(repo.toMember(out));
  });

  // Shared prelude: lock org, caller must be a member (404) and owner (403); target must be a member (404 before 403).
  async function ownerAction(req: FastifyRequest, fn: (tx: any, target: any, orgId: string, userId: string, me: { role: repo.Role }) => Promise<unknown>) {
    const { orgId, userId } = req.params as P;
    return withTx(async (tx) => {
      const me = repo.isOrgId(orgId) ? await repo.lockOrgFor(tx, orgId, req.user!.id) : null;
      if (!me) throw notFound();
      const target = repo.isUserId(userId!) ? await repo.memberRow(tx, orgId, userId!) : null;
      if (!target) throw notFound();
      if (me.role !== 'owner') throw forbidden();
      return fn(tx, target, orgId, userId!, me);
    });
  }

  app.patch('/api/orgs/:orgId/members/:userId', auth, async (req) =>
    repo.toMember(
      await ownerAction(req, async (tx, target, orgId, userId) => {
        const b = parseBody(req, PatchMember);
        if (target.role === 'owner' && b.role !== 'owner' && (await repo.ownerCount(tx, orgId)) <= 1) throw lastOwner();
        await repo.setRole(tx, orgId, userId, b.role);
        return repo.memberRow(tx, orgId, userId);
      }),
    ),
  );

  app.delete('/api/orgs/:orgId/members/:userId', auth, async (req, reply) => {
    await ownerAction(req, async (tx, target, orgId, userId) => {
      if (target.role === 'owner' && (await repo.ownerCount(tx, orgId)) <= 1) throw lastOwner();
      await repo.removeMember(tx, orgId, userId);
    });
    return reply.status(204).send();
  });
}
