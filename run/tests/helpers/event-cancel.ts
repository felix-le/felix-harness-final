// J13 fixtures: sales through the API only (no SQL seeds), plus the cancel call and the invariant probes.
import { request } from './http.js';
import { pool } from './db.js';
import { mkTeam } from './events.js';
import { mkUser } from './orgs.js';
import { key } from './orders-create.js';
import { OK_CARD } from './pay-cancel-expiry.js';

export const cancelEvent = (baseUrl: string, token: string | undefined, orgId: string, eventId: string) =>
  request(baseUrl, 'POST', `/api/orgs/${orgId}/events/${eventId}/cancel`, { token });

export type Sale = Awaited<ReturnType<typeof mkSaleTeam>>;

/** Org (owner, staff), published event with the given ticket types, one buyer. */
export async function mkSaleTeam(baseUrl: string, tts: Record<string, unknown>[]) {
  const team = await mkTeam(baseUrl);
  const ev = await request(baseUrl, 'POST', `/api/orgs/${team.org.id}/events`, {
    token: team.owner.token,
    body: { title: 'Cx', timezone: 'UTC', starts_at_local: '2027-06-10T10:00', ends_at_local: '2027-06-10T12:00' },
  });
  const event = ev.body.event;
  const types: any[] = [];
  for (const o of tts) {
    const r = await request(baseUrl, 'POST', `/api/orgs/${team.org.id}/events/${event.id}/ticket-types`, { token: team.owner.token, body: o });
    types.push(r.body.ticket_type);
  }
  await request(baseUrl, 'POST', `/api/orgs/${team.org.id}/events/${event.id}/publish`, { token: team.owner.token });
  const buyer = await mkUser(baseUrl);
  return { ...team, event, types, buyer };
}

export const order = (baseUrl: string, token: string, eventId: string, ttId: string, quantity = 1) =>
  request(baseUrl, 'POST', `/api/events/${eventId}/orders`, { token, headers: { 'idempotency-key': key() }, body: { items: [{ ticket_type_id: ttId, quantity }] } });

export const pay = (baseUrl: string, token: string, orderId: string) =>
  request(baseUrl, 'POST', `/api/orders/${orderId}/pay`, { token, body: { card_number: OK_CARD } });

/** Run `fn` over `items` with at most `n` in flight. */
export async function pool_<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

/** Post-cancel state checks (I21 plus the I1/I2/I4 parts a cancel can break). Returns violations; [] is clean. */
export async function cancelViolations(eventId: string, orgId: string): Promise<string[]> {
  const q = async (name: string, sql: string, args: unknown[]) => ((await pool.query(sql, args)).rowCount ? [name] : []);
  return [
    ...(await q('I21 live ticket', `SELECT 1 FROM tickets WHERE event_id = $1 AND status <> 'void'`, [eventId])),
    ...(await q('I21 pending order', `SELECT 1 FROM orders WHERE event_id = $1 AND status IN ('pending', 'paid', 'partially_refunded')`, [eventId])),
    ...(await q('I21 waitlist', `SELECT 1 FROM waitlist_entries w JOIN ticket_types t ON t.id = w.ticket_type_id WHERE t.event_id = $1`, [eventId])),
    ...(await q('I1/I2 sold_qty', `SELECT 1 FROM ticket_types WHERE event_id = $1 AND sold_qty <> (SELECT count(*) FROM tickets x WHERE x.ticket_type_id = ticket_types.id AND x.status <> 'void')`, [eventId])),
    ...(await q(
      'I4 ledger',
      `SELECT 1 FROM (
         SELECT (SELECT COALESCE(sum(l.amount_cents), 0) FROM ledger_entries l JOIN orders o ON o.id = l.order_id WHERE o.event_id = $1 AND l.org_id = $2 AND l.type = 'payment') AS pay,
                (SELECT COALESCE(sum(l.amount_cents), 0) FROM ledger_entries l JOIN orders o ON o.id = l.order_id WHERE o.event_id = $1 AND l.org_id = $2 AND l.type = 'refund') AS ref,
                (SELECT COALESCE(sum(t.price_cents), 0) FROM tickets t JOIN orders o ON o.id = t.order_id WHERE t.event_id = $1 AND o.total_cents > 0 AND o.paid_at IS NOT NULL AND t.status = 'void') AS voided,
                (SELECT COALESCE(sum(total_cents), 0) FROM orders WHERE event_id = $1 AND paid_at IS NOT NULL) AS paid
       ) s WHERE pay <> paid OR ref <> voided`,
      [eventId, orgId],
    )),
  ];
}
