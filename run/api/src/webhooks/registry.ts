import { randomBytes } from 'node:crypto';
import { pool, type Tx } from '../db.js';
import { newId } from '../ids.js';

const WH_ID_RE = /^whk_[A-Za-z0-9_-]{22}$/;
export const isWebhookId = (s: string) => WH_ID_RE.test(s);

export const EVENT_TYPES = ['order.paid', 'order.refunded', 'ticket.checked_in', 'waitlist.promoted', 'event.cancelled', 'ticket.transferred'] as const;

export const toWebhook = (r: any) => ({ id: r.id, url: r.url, events: r.events as string[], created_at: r.created_at.toISOString() });
export const toDelivery = (r: any) => ({
  id: r.id,
  webhook_id: r.webhook_id,
  event_id: r.event_id,
  type: r.type,
  attempt: r.attempt,
  status_code: r.status_code ?? null,
  created_at: r.created_at.toISOString(),
});

export async function createWebhook(tx: Tx, orgId: string, url: string, events: string[], createdBy: string, scope: 'org' | 'lead') {
  const secret = `whsec_${randomBytes(32).toString('hex')}`;
  const { rows } = await tx.query(
    `INSERT INTO webhooks (id, org_id, url, events, secret, created_by, scope) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, url, events, created_at`,
    [newId('whk'), orgId, url, events, secret, createdBy, scope],
  );
  return { row: rows[0], secret };
}

/** `owner`: the caller's id when a lead (sees own only, D54), null for an owner (sees all). */
export async function listWebhooks(orgId: string, owner: string | null, afterSeq: number | null, limitPlus1: number) {
  const { rows } = await pool.query(
    `SELECT id, url, events, created_at, seq FROM webhooks
      WHERE org_id = $1 AND ($4::text IS NULL OR created_by = $4) AND ($2::bigint IS NULL OR seq > $2) ORDER BY seq LIMIT $3`,
    [orgId, afterSeq, limitPlus1, owner],
  );
  return rows;
}

export async function deleteWebhook(orgId: string, owner: string | null, id: string): Promise<boolean> {
  const r = await pool.query(`DELETE FROM webhooks WHERE id = $1 AND org_id = $2 AND ($3::text IS NULL OR created_by = $3)`, [id, orgId, owner]);
  return (r.rowCount ?? 0) > 0;
}

export async function webhookInOrg(orgId: string, owner: string | null, id: string): Promise<boolean> {
  const r = await pool.query(`SELECT 1 FROM webhooks WHERE id = $1 AND org_id = $2 AND ($3::text IS NULL OR created_by = $3)`, [id, orgId, owner]);
  return (r.rowCount ?? 0) > 0;
}

export async function listDeliveries(orgId: string, webhookId: string, afterSeq: number | null, limitPlus1: number) {
  const { rows } = await pool.query(
    `SELECT d.id, d.webhook_id, d.event_id, d.type, d.attempt, d.status_code, d.created_at, d.seq
       FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id
      WHERE w.id = $1 AND w.org_id = $2 AND ($3::bigint IS NULL OR d.seq > $3)
      ORDER BY d.seq LIMIT $4`,
    [webhookId, orgId, afterSeq, limitPlus1],
  );
  return rows;
}
