// Outbox: one event row plus one job per webhook of the org subscribed to the type, in the caller's transaction (I13).
import type { Tx } from '../db.js';
import { newId } from '../ids.js';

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

export async function insertEvent(tx: Tx, orgId: string, type: string, data: unknown): Promise<string> {
  const id = newId('whe');
  const createdAt = new Date().toISOString();
  const payload = JSON.stringify({ id, type, created_at: createdAt, data: strip(data) });
  await tx.query(`INSERT INTO webhook_events (id, org_id, type, payload) VALUES ($1, $2, $3, $4)`, [id, orgId, type, payload]);
  await tx.query(
    `INSERT INTO webhook_jobs (event_id, webhook_id)
     SELECT $1, w.id FROM webhooks w WHERE w.org_id = $2 AND $3 = ANY (w.events)`,
    [id, orgId, type],
  );
  return id;
}
