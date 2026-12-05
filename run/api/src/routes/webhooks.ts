import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Type } from '@sinclair/typebox';
import { pool, withTx } from '../db.js';
import { config } from '../config.js';
import { forbidden, notFound, validation } from '../errors.js';
import { parseBody } from '../validate.js';
import { buildPage, parsePage } from '../cursor.js';
import * as orgs from '../orgs/repo.js';
import * as repo from '../webhooks/registry.js';
import { leadsAnyTeam } from '../teams/access.js';
import { checkResolved } from '../webhooks/ssrf.js';

const auth = { config: { auth: true } };
const Create = Type.Object({
  url: Type.String({ minLength: 1, maxLength: 2048 }),
  events: Type.Array(Type.String({ maxLength: 100 }), { minItems: 1, maxItems: 50 }),
});
type P = { orgId: string; webhookId?: string };

// Caller must be a member (404) and an owner or a lead (403); path ids are checked before any body validation.
// `owner` is null for an owner (sees every org webhook, D54) and the caller's id for a lead (own webhooks only).
async function webhookActor(req: FastifyRequest): Promise<{ orgId: string; owner: string | null; scope: 'org' | 'lead' }> {
  const { orgId } = req.params as P;
  const me = orgs.isOrgId(orgId) ? await orgs.getOrgFor(pool, orgId, req.user!.id) : null;
  if (!me) throw notFound();
  if (me.role === 'owner') return { orgId, owner: null, scope: 'org' };
  if (!(await leadsAnyTeam(pool, orgId, req.user!.id))) throw forbidden();
  return { orgId, owner: req.user!.id, scope: 'lead' };
}

export default async function webhooks(app: FastifyInstance) {
  app.post('/api/orgs/:orgId/webhooks', auth, async (req, reply) => {
    const { orgId, scope: whScope } = await webhookActor(req);
    const b = parseBody(req, Create);
    const events = [...new Set(b.events)];
    if (events.some((e) => !(repo.EVENT_TYPES as readonly string[]).includes(e))) throw validation('Unknown event type');
    const chk = await checkResolved(b.url, config.webhookAllowedHosts);
    if (!chk.ok) throw validation('Webhook url not allowed');
    const out = await withTx((tx) => repo.createWebhook(tx, orgId, b.url, events, req.user!.id, whScope));
    return reply.status(201).send({ webhook: repo.toWebhook(out.row), secret: out.secret });
  });

  app.get('/api/orgs/:orgId/webhooks', auth, async (req) => {
    const { orgId, owner } = await webhookActor(req);
    const scope = `webhooks:${orgId}:${owner ?? 'all'}`;
    const { limit, afterSeq } = await parsePage(req.query as any, scope);
    const rows = await repo.listWebhooks(orgId, owner, afterSeq, limit + 1);
    return buildPage(rows, limit, scope, repo.toWebhook);
  });

  app.delete('/api/orgs/:orgId/webhooks/:webhookId', auth, async (req, reply) => {
    const { orgId, owner } = await webhookActor(req);
    const { webhookId } = req.params as P;
    if (!repo.isWebhookId(webhookId!) || !(await repo.deleteWebhook(orgId, owner, webhookId!))) throw notFound();
    return reply.status(204).send();
  });

  app.get('/api/orgs/:orgId/webhooks/:webhookId/deliveries', auth, async (req) => {
    const { orgId, owner } = await webhookActor(req);
    const { webhookId } = req.params as P;
    if (!repo.isWebhookId(webhookId!) || !(await repo.webhookInOrg(orgId, owner, webhookId!))) throw notFound();
    const scope = `deliveries:${webhookId}`;
    const { limit, afterSeq } = await parsePage(req.query as any, scope);
    const rows = await repo.listDeliveries(orgId, webhookId!, afterSeq, limit + 1);
    return buildPage(rows, limit, scope, repo.toDelivery);
  });
}
