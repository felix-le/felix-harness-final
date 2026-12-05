// J9 fixtures: a published event with free ticket types; tickets come from free orders (no SQL seeds of tickets).
import { request } from './http.js';
import { mkUser } from './orgs.js';
import { mkTeam, mkEvent, mkTicketType } from './events.js';
import { pool } from './db.js';

export type Fx = Awaited<ReturnType<typeof mkFx>>;

export async function mkFx(baseUrl: string, tts: Record<string, unknown>[] = [{}]) {
  const team = await mkTeam(baseUrl);
  const { event } = await mkEvent(baseUrl, team.owner.token, team.org.id);
  const types: any[] = [];
  for (const o of tts) types.push((await mkTicketType(baseUrl, team.owner.token, team.org.id, event.id, { price_cents: 0, ...o })).tt);
  await request(baseUrl, 'POST', `/api/orgs/${team.org.id}/events/${event.id}/publish`, { token: team.owner.token });
  return { ...team, event, types, base: `/api/orgs/${team.org.id}/events/${event.id}` };
}

/** Buy `qty` free tickets as a fresh user named `name`; returns the buyer. */
export async function buyFree(baseUrl: string, fx: Fx, name = 'Buyer', qty = 1, ttIdx = 0) {
  const buyer = await mkUser(baseUrl, name);
  const r = await request(baseUrl, 'POST', `/api/events/${fx.event.id}/orders`, {
    token: buyer.token,
    headers: { 'idempotency-key': `k-${Math.random().toString(36).slice(2)}` },
    body: { items: [{ ticket_type_id: fx.types[ttIdx].id, quantity: qty }] },
  });
  if (r.status !== 201) throw new Error(`order failed ${r.status} ${r.text}`);
  return buyer;
}

export async function ticketsOf(eventId: string) {
  const { rows } = await pool.query(`SELECT id, code, status, holder_email FROM tickets WHERE event_id = $1 ORDER BY seq`, [eventId]);
  return rows as { id: string; code: string; status: string; holder_email: string }[];
}

/** Void a ticket keeping I2 (sold_qty counts non-void tickets). */
export async function voidTicket(id: string) {
  const { rows } = await pool.query(`UPDATE tickets SET status = 'void' WHERE id = $1 AND status <> 'void' RETURNING ticket_type_id`, [id]);
  await pool.query(`UPDATE ticket_types SET sold_qty = sold_qty - 1 WHERE id = $1`, [rows[0].ticket_type_id]);
}

/** Minimal RFC 4180 parser: rows of cells. */
export function parseCsv(s: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\r' && s[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
