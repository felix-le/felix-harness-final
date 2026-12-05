// Event / ticket type shapes and SQL shared by the event routes (J4). J5 reuses HELD_SQL and the row mappers.
import { pool, type Tx } from './db.js';
import { formatLocal, parseLocal } from './time.js';

type Db = Tx | typeof pool;

export const EVT_ID_RE = /^evt_[A-Za-z0-9_-]{22}$/;
export const TT_ID_RE = /^tt_[A-Za-z0-9_-]{22}$/;

/** Units held by pending, unexpired orders for the ticket type `t` (an alias in the caller's query). */
export const HELD_SQL = `COALESCE((SELECT SUM(oi.quantity) FROM order_items oi JOIN orders o ON o.id = oi.order_id
   WHERE oi.ticket_type_id = t.id AND o.status = 'pending' AND o.expires_at > now()), 0)::bigint`;

export const EVENT_COLS = `e.id, e.seq, e.org_id, e.title, e.description, e.timezone,
  to_char(e.starts_local, 'YYYY-MM-DD"T"HH24:MI:SS') AS starts_local_s, to_char(e.ends_local, 'YYYY-MM-DD"T"HH24:MI:SS') AS ends_local_s,
  e.starts_at, e.ends_at, e.status, e.has_cover, e.tax_rate_bps, e.team_id, e.created_at, e.updated_at`;

export const TT_COLS = `t.id, t.seq, t.event_id, t.name, t.price_cents, t.fee_cents, t.quantity, t.max_per_order, t.sales_start, t.sales_end,
  t.sold_qty, t.seated, t.created_at, (CASE WHEN EXISTS (SELECT 1 FROM waitlist_entries w WHERE w.ticket_type_id = t.id) THEN 0
    ELSE t.quantity - t.sold_qty - ${HELD_SQL} END) AS remaining_raw`;

const localStr = (s: string) => formatLocal(parseLocal(s)!);
const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const toEvent = (r: any) => ({
  id: r.id,
  org_id: r.org_id,
  title: r.title,
  description: r.description,
  timezone: r.timezone,
  starts_at_local: localStr(r.starts_local_s),
  ends_at_local: localStr(r.ends_local_s),
  starts_at: r.starts_at.toISOString(),
  ends_at: r.ends_at.toISOString(),
  status: r.status,
  cover_url: r.has_cover ? `/api/events/${r.id}/cover` : null,
  tax_rate_bps: Number(r.tax_rate_bps ?? 0),
  team_id: r.team_id ?? null,
  created_at: r.created_at.toISOString(),
  updated_at: r.updated_at.toISOString(),
});

export const toTicketType = (r: any) => ({
  id: r.id,
  event_id: r.event_id,
  name: r.name,
  price_cents: r.price_cents,
  fee_cents: Number(r.fee_cents ?? 0),
  quantity: r.quantity,
  seated: !!r.seated,
  max_per_order: r.max_per_order,
  sales_start: iso(r.sales_start),
  sales_end: iso(r.sales_end),
  remaining: Math.max(0, Number(r.remaining_raw)),
  created_at: r.created_at.toISOString(),
});

export async function ticketTypesOf(db: Db, eventId: string) {
  const { rows } = await db.query(`SELECT ${TT_COLS} FROM ticket_types t WHERE t.event_id = $1 ORDER BY t.seq`, [eventId]);
  return rows.map(toTicketType);
}
