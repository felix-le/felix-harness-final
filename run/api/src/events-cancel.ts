// Event cancel cascade (one transaction, constant statement count). Lock order (G1 C-4):
// event row FOR UPDATE -> ticket types ascending id -> orders ascending id -> tickets (bulk).
// Every competing path holds the event row FOR SHARE first, so none can interleave with the cascade.
import type { Tx } from './db.js';
import { newId } from './ids.js';
import { conflict, notFound } from './errors.js';
import { leadScopeHookFilterSql } from './webhooks/outbox.js';
import { releaseEventSeats } from './seats/seats.js';
import { lockPromos, releaseDead } from './promo/redeem.js';
import { EVENT_COLS, EVT_ID_RE, toEvent } from './inventory.js';

/** Random id of the form `<prefix>_<22 base64url chars>` generated in SQL (16 bytes from an md5 of a v4 uuid). */
const SQL_ID = (prefix: string) => `'${prefix}_' || translate(rtrim(encode(decode(md5(gen_random_uuid()::text), 'hex'), 'base64'), '='), '+/', '-_')`;
const ISO = (col: string) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

export async function cancelEvent(tx: Tx, orgId: string, eventId: string) {
  const ev = EVT_ID_RE.test(eventId) ? (await tx.query(`SELECT id, status FROM events WHERE id = $1 AND org_id = $2 FOR UPDATE`, [eventId, orgId])).rows[0] : null;
  if (!ev) throw notFound();
  if (ev.status === 'cancelled') throw conflict('Event is cancelled', 'event_cancelled');

  await tx.query(`SELECT id FROM ticket_types WHERE event_id = $1 ORDER BY id FOR UPDATE`, [eventId]);
  const promoIds = (await tx.query(`SELECT id FROM promo_codes WHERE event_id = $1 ORDER BY id`, [eventId])).rows.map((r: any) => r.id as string);
  await lockPromos(tx, promoIds); // ticket types -> promo rows -> orders (T2.4)
  await tx.query(`SELECT id FROM orders WHERE event_id = $1 ORDER BY id FOR UPDATE`, [eventId]);

  // Tickets to void, then void them.
  await tx.query(
    `CREATE TEMP TABLE cx_t ON COMMIT DROP AS
       SELECT t.id, t.order_id, (t.price_paid_cents + t.fee_cents + t.tax_cents) AS refund_cents FROM tickets t WHERE t.event_id = $1 AND t.status <> 'void'`,
    [eventId],
  );
  await tx.query(`UPDATE tickets t SET status = 'void', refunded_cents = cx_t.refund_cents FROM cx_t WHERE t.id = cx_t.id`);

  // Paid orders with money and voided tickets: one refund each.
  await tx.query(
    `CREATE TEMP TABLE cx_o ON COMMIT DROP AS
       SELECT o.id AS order_id, ${SQL_ID('ref')} AS refund_id, ${SQL_ID('whe')} AS whe_id, ${SQL_ID('led')} AS led_id,
              SUM(c.refund_cents)::bigint AS amount, clock_timestamp() AS created_at
         FROM orders o JOIN cx_t c ON c.order_id = o.id
        WHERE o.event_id = $1 AND o.status IN ('paid', 'partially_refunded') AND o.total_cents > 0
        GROUP BY o.id`,
    [eventId],
  );
  await tx.query(`INSERT INTO refunds (id, org_id, order_id, amount_cents, reason, created_at) SELECT refund_id, $1, order_id, amount, 'event_cancelled', created_at FROM cx_o`, [orgId]);
  await tx.query(
    `INSERT INTO refund_tickets (refund_id, ticket_id, pos)
       SELECT x.refund_id, c.id, ROW_NUMBER() OVER (PARTITION BY x.refund_id ORDER BY c.id) FROM cx_t c JOIN cx_o x ON x.order_id = c.order_id`,
  );
  await tx.query(`INSERT INTO ledger_entries (id, org_id, order_id, refund_id, type, amount_cents) SELECT led_id, $1, order_id, refund_id, 'refund', amount FROM cx_o`, [orgId]);

  // Order outbox rows (payload = the order.refunded webhook body), built from the post-cascade order state.
  await tx.query(
    `UPDATE orders SET status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE 'refunded' END
      WHERE event_id = $1 AND status IN ('pending', 'paid', 'partially_refunded')`,
    [eventId],
  );
  await releaseDead(tx, promoIds); // pending orders became cancelled above; paid orders keep their redemption (D64)
  await tx.query(
    `INSERT INTO webhook_events (id, org_id, type, payload, created_at)
       SELECT x.whe_id, $1, 'order.refunded',
              jsonb_build_object('id', x.whe_id, 'type', 'order.refunded', 'created_at', ${ISO('clock_timestamp()')},
                'data', jsonb_build_object(
                  'order', jsonb_build_object('id', o.id, 'event_id', o.event_id, 'user_id', o.user_id, 'status', o.status, 'subtotal_cents', o.subtotal_cents, 'discount_cents', o.discount_cents, 'fees_cents', o.fees_cents, 'tax_cents', o.tax_cents, 'total_cents', o.total_cents,
                     'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('ticket_type_id', i.ticket_type_id, 'quantity', i.quantity, 'unit_price_cents', i.unit_price_cents) ORDER BY i.ticket_type_id)
                                          FROM order_items i WHERE i.order_id = o.id), '[]'::jsonb),
                     'expires_at', ${ISO('o.expires_at')}, 'card_last4', o.card_last4, 'created_at', ${ISO('o.created_at')}, 'paid_at', ${ISO('o.paid_at')}),
                  'refund', jsonb_build_object('id', x.refund_id, 'order_id', o.id, 'amount_cents', x.amount,
                     'ticket_ids', (SELECT jsonb_agg(rt.ticket_id ORDER BY rt.pos) FROM refund_tickets rt WHERE rt.refund_id = x.refund_id),
                     'created_at', ${ISO('x.created_at')})))::text,
              clock_timestamp() -- taken after the locks; event.cancelled below is inserted later
         FROM cx_o x JOIN orders o ON o.id = x.order_id`,
    [orgId],
  );
  await tx.query(
    `INSERT INTO webhook_jobs (event_id, webhook_id)
       SELECT x.whe_id, w.id FROM cx_o x JOIN webhooks w ON w.org_id = $1 AND 'order.refunded' = ANY (w.events) AND ${leadScopeHookFilterSql('w', '$2')}`,
    [orgId, eventId],
  );

  await releaseEventSeats(tx, eventId);
  await tx.query(`DELETE FROM waitlist_entries WHERE ticket_type_id IN (SELECT id FROM ticket_types WHERE event_id = $1)`, [eventId]);
  await tx.query(
    `UPDATE ticket_types tt SET sold_qty = (SELECT count(*) FROM tickets t WHERE t.ticket_type_id = tt.id AND t.status <> 'void') WHERE tt.event_id = $1`,
    [eventId],
  );
  await tx.query(`UPDATE events SET status = 'cancelled', updated_at = now() WHERE id = $1`, [eventId]);
  const row = (await tx.query(`SELECT ${EVENT_COLS} FROM events e WHERE e.id = $1`, [eventId])).rows[0];
  // event.cancelled outbox row: last of the event's rows (clock_timestamp() after the locks and the refunded rows).
  const evId = newId('whe');
  const payload = JSON.stringify({ event: toEvent(row) });
  await tx.query(
    `INSERT INTO webhook_events (id, org_id, type, payload, created_at)
       VALUES ($1, $2, 'event.cancelled',
               jsonb_build_object('id', $1::text, 'type', 'event.cancelled', 'created_at', ${ISO('clock_timestamp()')}, 'data', $3::jsonb)::text,
               clock_timestamp())`,
    [evId, orgId, payload],
  );
  await tx.query(
    `INSERT INTO webhook_jobs (event_id, webhook_id) SELECT $1, w.id FROM webhooks w WHERE w.org_id = $2 AND 'event.cancelled' = ANY (w.events) AND ${leadScopeHookFilterSql('w', '$3')}`,
    [evId, orgId, eventId],
  );
  return row;
}
