// Outbox: one event row plus one job per webhook of the org subscribed to the type, in the caller's transaction (I13).
import type { Tx } from '../db.js';
import { newId } from '../ids.js';
import { ledEventSql } from '../teams/access.js';

/** Ticket `code` never leaves the app in a webhook (I17). */
function strip(data: any): any {
  if (!data || typeof data !== 'object') return data;
  const out = { ...data };
  const clean = (t: any) => {
    if (t && typeof t === 'object') {
      const { code: _c, ...rest } = t;
      return rest;
    }
    return t;
  };
  if (Array.isArray(out.tickets)) out.tickets = out.tickets.map(clean);
  if (out.ticket) out.ticket = clean(out.ticket);
  return out;
}

/**
 * R168 / I31: SQL condition on webhook alias `w` deciding who gets a job. 'org' hooks always; 'lead' hooks only when the
 * creator is non-NULL, a non-owner org member, and leads the event (`eventParam`, a text parameter) right now.
 * A NULL event parameter means org scope only. No re-filter at retry (D59).
 */
export const leadScopeHookFilterSql = (w: string, eventParam: string) =>
  `(${w}.scope = 'org' OR (${w}.scope = 'lead' AND ${w}.created_by IS NOT NULL AND ${eventParam}::text IS NOT NULL
     AND EXISTS (SELECT 1 FROM memberships lm WHERE lm.org_id = ${w}.org_id AND lm.user_id = ${w}.created_by AND lm.role <> 'owner')
     AND EXISTS (SELECT 1 FROM events lev WHERE lev.id = ${eventParam}::text AND lev.org_id = ${w}.org_id
                   AND ${ledEventSql('lev', `${w}.org_id`, `${w}.created_by`)})))`;

export async function insertEvent(tx: Tx, orgId: string, type: string, data: unknown, eventId: string | null = null): Promise<string> {
  const id = newId('whe');
  const createdAt = new Date().toISOString();
  const payload = JSON.stringify({ id, type, created_at: createdAt, data: strip(data) });
  await tx.query(`INSERT INTO webhook_events (id, org_id, type, payload) VALUES ($1, $2, $3, $4)`, [id, orgId, type, payload]);
  await tx.query(
    `INSERT INTO webhook_jobs (event_id, webhook_id)
     SELECT $1, w.id FROM webhooks w WHERE w.org_id = $2 AND $3 = ANY (w.events) AND ${leadScopeHookFilterSql('w', '$4')}`,
    [id, orgId, type, eventId],
  );
  return id;
}
