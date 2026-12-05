// Waitlist (R104-R111, I12): FIFO per ticket type. Join, leave, release and promotion all run under the
// ticket-type row lock, so a non-empty waitlist after commit means public remaining is 0.
import { config } from './config.js';
import { withTx, type Tx } from './db.js';
import { conflict, notFound } from './errors.js';
import { newId } from './ids.js';
import { EVT_ID_RE, TT_ID_RE } from './inventory.js';
import { emit } from './outbox-stub.js';
import { expireDue } from './orders/expiry.js';
import { ORDER_COLS, issueTickets, toOrder } from './orders/tickets.js';
import { insertPricedOrder, priceLines } from './orders/pricing.js';
import { holdLowestSeat, saveOrderSeats } from './seats/seats.js';

const FREE_SQL = `(t.quantity - t.sold_qty - COALESCE((SELECT SUM(oi.quantity) FROM order_items oi JOIN orders o ON o.id = oi.order_id
   WHERE oi.ticket_type_id = t.id AND o.status = 'pending' AND o.expires_at > clock_timestamp()), 0))::bigint`;

// A caller can promote and then fail on its own check (order create: expired hold feeds the waitlist, the buyer then
// gets 409 sold_out), which rolls the promotion back. The hook therefore schedules one settle run per ticket type:
// its own transaction waits for the ticket-type lock (so it runs after the caller ended), expires and promotes
// again; when the caller committed, it finds nothing to do.
const settling = new Set<Tx>();

function scheduleSettle(ids: string[]): void {
  setTimeout(() => {
    void (async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          await withTx(async (tx) => {
            settling.add(tx); // pooled client: clear the mark when this transaction's work ends
            try {
              await promoteWaitlist(tx, ids, true);
            } finally {
              settling.delete(tx);
            }
          });
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
        }
      }
    })();
  }, 0);
}

/** Lock the ticket types (ascending id) and hand free units to the first waiters. Caller holds the event lock when it has one. */
export async function promoteWaitlist(tx: Tx, ticketTypeIds: string[], settle = false): Promise<void> {
  const ids = [...new Set(ticketTypeIds)].sort();
  if (!ids.length) return;
  await tx.query(`SELECT id FROM ticket_types WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE`, [ids]);
  if (settle) await expireDue(tx, ids);
  else if (!settling.has(tx)) {
    const w = await tx.query(`SELECT DISTINCT ticket_type_id FROM waitlist_entries WHERE ticket_type_id = ANY($1::text[])`, [ids]);
    if (w.rowCount) scheduleSettle(w.rows.map((r: any) => r.ticket_type_id));
  }
  const { rows: tts } = await tx.query(
    `SELECT t.id, t.event_id, t.name, t.price_cents, t.fee_cents, t.seated, e.tax_rate_bps, e.org_id, ${FREE_SQL} AS free
       FROM ticket_types t JOIN events e ON e.id = t.event_id
      WHERE t.id = ANY($1::text[]) AND e.status = 'published' ORDER BY t.id`,
    [ids],
  );
  for (const t of tts) {
    if (t.free <= 0) continue;
    const { rows: waiters } = await tx.query(
      `DELETE FROM waitlist_entries WHERE id IN (SELECT id FROM waitlist_entries WHERE ticket_type_id = $1 ORDER BY seq LIMIT $2)
       RETURNING user_id, seq`,
      [t.id, t.free],
    );
    waiters.sort((a: any, b: any) => a.seq - b.seq);
    for (const w of waiters) await promoteOne(tx, t, w.user_id);
  }
}

async function promoteOne(tx: Tx, t: any, userId: string): Promise<void> {
  const priced = priceLines([{ ticket_type_id: t.id, name: t.name, quantity: 1, unit_price_cents: Number(t.price_cents), fee_cents: Number(t.fee_cents) }], Number(t.tax_rate_bps));
  const free = priced.total === 0;
  const orderId = newId('ord');
  await insertPricedOrder(tx, { id: orderId, userId, eventId: t.event_id, orgId: t.org_id, free, holdSeconds: config.orderHoldSeconds, source: 'waitlist', priced });
  // seated type: the freed seat (lowest available by creation order) goes to this order, under the ticket type lock
  let line: any = priced.lines[0];
  if (t.seated) {
    const label = await holdLowestSeat(tx, orderId, t.id);
    if (!label) throw new Error('seated waitlist promotion found no free seat');
    await saveOrderSeats(tx, orderId, new Map([[t.id, [label]]]));
    line = { ...line, seats: [label] };
  }
  const u = (await tx.query(`SELECT email, name FROM users WHERE id = $1`, [userId])).rows[0];
  const tickets = free ? await issueTickets(tx, orderId, t.event_id, u, [line]) : [];
  const { rows } = await tx.query(`SELECT ${ORDER_COLS} FROM orders o WHERE o.id = $1`, [orderId]);
  const order = toOrder(rows[0], [line]);
  await emit(tx, t.org_id, 'waitlist.promoted', { order }, t.event_id);
  if (free) await emit(tx, t.org_id, 'order.paid', { order, tickets: tickets.map(({ code: _c, ...x }: any) => x) }, t.event_id);
}

/** Resolve (event, ticket type) ids; lock event FOR SHARE then the ticket type. 404 when unknown / not visible. */
async function lockTarget(tx: Tx, eventId: string, ttId: string, publishedOnly: boolean, lockTt: boolean) {
  if (!EVT_ID_RE.test(eventId) || !TT_ID_RE.test(ttId)) throw notFound();
  const ev = (await tx.query(`SELECT id, starts_at FROM events WHERE id = $1 ${publishedOnly ? `AND status = 'published'` : ''} FOR SHARE`, [eventId])).rows[0];
  if (!ev) throw notFound();
  const tt = (await tx.query(`SELECT id FROM ticket_types WHERE id = $1 AND event_id = $2 ${lockTt ? 'FOR UPDATE' : ''}`, [ttId, eventId])).rows[0];
  if (!tt) throw notFound();
  return ev;
}

const positionOf = async (tx: Tx, ttId: string, userId: string): Promise<number | null> => {
  const { rows } = await tx.query(
    `SELECT (SELECT count(*) FROM waitlist_entries x WHERE x.ticket_type_id = w.ticket_type_id AND x.seq <= w.seq)::int AS pos
       FROM waitlist_entries w WHERE w.ticket_type_id = $1 AND w.user_id = $2`,
    [ttId, userId],
  );
  return rows[0] ? rows[0].pos : null;
};

export async function joinWaitlist(tx: Tx, userId: string, eventId: string, ttId: string): Promise<{ position: number }> {
  const ev = await lockTarget(tx, eventId, ttId, true, true);
  await expireDue(tx, [ttId]);
  const { rows } = await tx.query(
    `SELECT ((t.sales_start IS NOT NULL AND clock_timestamp() < t.sales_start) OR (t.sales_end IS NOT NULL AND clock_timestamp() >= t.sales_end)
             OR clock_timestamp() >= $2::timestamptz) AS closed, ${FREE_SQL} AS free
       FROM ticket_types t WHERE t.id = $1`,
    [ttId, ev.starts_at],
  );
  if (rows[0].closed) throw conflict('Sales are closed', 'sales_closed');
  if ((await positionOf(tx, ttId, userId)) !== null) throw conflict('Already on the waitlist', 'already_on_waitlist');
  if (rows[0].free > 0) throw conflict('Tickets are still available', 'not_sold_out');
  await tx.query(`INSERT INTO waitlist_entries (id, ticket_type_id, user_id) VALUES ($1, $2, $3)`, [newId('wl'), ttId, userId]);
  return { position: (await positionOf(tx, ttId, userId))! };
}

export async function leaveWaitlist(tx: Tx, userId: string, eventId: string, ttId: string): Promise<void> {
  await lockTarget(tx, eventId, ttId, false, true);
  const r = await tx.query(`DELETE FROM waitlist_entries WHERE ticket_type_id = $1 AND user_id = $2`, [ttId, userId]);
  if (!r.rowCount) throw notFound();
}

export async function myPosition(tx: Tx, userId: string, eventId: string, ttId: string): Promise<{ position: number }> {
  await lockTarget(tx, eventId, ttId, true, false);
  const position = await positionOf(tx, ttId, userId);
  if (position === null) throw notFound();
  return { position };
}
