// J14 fixtures: set-based SQL seed for the load profile (CAPACITY §2: 100 events, 10,000 tickets, 5,000 ledger rows).
// Invariants kept: I2 (sold_qty = non-void tickets), I3 (one payment ledger row per paid order, tickets = items qty),
// I4 (ledger gross = sum of paid totals), paid_at <= expires_at.
import { pool } from './db.js';
import { request } from './http.js';
import { mkUser, mkOrg } from './orgs.js';

export type PerfFx = { owner: { token: string; email: string }; buyer: { token: string; email: string }; orgId: string; eventId: string };

export async function seedPerf(baseUrl: string): Promise<PerfFx> {
  const owner = await mkUser(baseUrl, 'Perf Owner');
  const buyer = await mkUser(baseUrl, 'Perf Buyer');
  const { org } = await mkOrg(baseUrl, owner.token);
  const orgId: string = org.id;
  const pad = (p: string) => `'${p}_' || lpad(g::text, 22, '0')`;
  const q = (sql: string, args: unknown[] = []) => pool.query(sql, args);
  // 100 published events, one ticket type each; event 1 carries every ticket (worst case for attendees).
  await q(
    `INSERT INTO events (id, org_id, title, timezone, starts_local, ends_local, starts_at, ends_at, status)
     SELECT ${pad('evt')}, $1, 'Perf ' || g, 'UTC', '2027-06-10 10:00', '2027-06-10 12:00',
            '2027-06-10 10:00+00', '2027-06-10 12:00+00', 'published' FROM generate_series(1, 100) g`, [orgId]);
  await q(
    `INSERT INTO ticket_types (id, event_id, name, price_cents, quantity, max_per_order, sold_qty)
     SELECT ${pad('tt')}, ${pad('evt')}, 'GA', 1000, 1000000, 10, CASE WHEN g = 1 THEN 10000 ELSE 0 END
       FROM generate_series(1, 100) g`);
  const ev1 = `evt_${'1'.padStart(22, '0')}`, tt1 = `tt_${'1'.padStart(22, '0')}`;
  const { rows: u } = await q(`SELECT id FROM users WHERE email_lc = $1`, [buyer.email.toLowerCase()]);
  // 5,000 paid orders x 2 tickets = 10,000 tickets, 5,000 payment ledger rows.
  await q(
    `INSERT INTO orders (id, user_id, event_id, org_id, status, total_cents, subtotal_cents, expires_at, paid_at, card_last4)
     SELECT ${pad('ord')}, $1, $2, $3, 'paid', 2000, 2000, now() + interval '1 hour', now(), '4242' FROM generate_series(1, 5000) g`,
    [u[0].id, ev1, orgId]);
  await q(
    `INSERT INTO order_items (order_id, ticket_type_id, quantity, unit_price_cents, paid_unit_cents)
     SELECT ${pad('ord')}, $1::text, 2, 1000, 1000 FROM generate_series(1, 5000) g`, [tt1]);
  await q(
    `INSERT INTO tickets (id, order_id, event_id, ticket_type_id, holder_email, holder_email_lc, holder_name, code, status, price_cents, price_paid_cents)
     SELECT 'tkt_' || lpad((g * 2 + s)::text, 22, '0'), ${pad('ord')}, $1::text, $2::text, $3::text, lower($3::text), 'Holder ' || g,
            'code' || lpad((g * 2 + s)::text, 40, '0'), 'valid', 1000, 1000
       FROM generate_series(1, 5000) g, generate_series(0, 1) s`,
    [ev1, tt1, buyer.email]);
  await q(
    `INSERT INTO ledger_entries (id, org_id, order_id, type, amount_cents)
     SELECT ${pad('led')}, $1, ${pad('ord')}, 'payment', 2000 FROM generate_series(1, 5000) g`, [orgId]);
  await q(`ANALYZE`);
  return { owner, buyer, orgId, eventId: ev1 };
}

/** p95 of `n` GETs, `conc` in flight at once. Returns ms and the set of statuses seen. */
export async function measure(baseUrl: string, path: string, token: string | undefined, n = 60, conc = 10) {
  const lat: number[] = [];
  const statuses = new Set<number>();
  for (let i = 0; i < n; i += conc) {
    await Promise.all(Array.from({ length: Math.min(conc, n - i) }, async () => {
      const t = performance.now();
      const r = await request(baseUrl, 'GET', path, { token });
      lat.push(performance.now() - t);
      statuses.add(r.status);
    }));
  }
  lat.sort((a, b) => a - b);
  return { p95: lat[Math.ceil(lat.length * 0.95) - 1], max: lat[lat.length - 1], statuses };
}
