import type { FastifyInstance } from 'fastify';
import { withTx } from '../db.js';
import { conflict, notFound, payloadTooLarge, validation } from '../errors.js';
import { newId } from '../ids.js';
import { EVT_ID_RE, HELD_SQL } from '../inventory.js';
import { decodeUtf8, parseCsv } from '../csv-read.js';
import { registerMultipart, singleFile } from '../multipart.js';
import { expireDue } from '../orders/expiry.js';
import { newCode } from '../orders/tickets.js';
import * as orgs from '../orgs/repo.js';
import { assertEventVisible } from '../orders/read.js';

const CSV_MAX = 1048576;
const MAX_ROWS = 1000;
const FRAMING = 65536;
const auth = { config: { auth: true }, bodyLimit: CSV_MAX + FRAMING };
const EMAIL_RE = /^[^\s@,;"<>()[\]\\]+@[^\s@,;"<>()[\]\\]+\.[^\s@,;"<>()[\]\\]+$/;

export default async function importRoute(app: FastifyInstance) {
  registerMultipart(app);

  app.post('/api/orgs/:orgId/events/:eventId/attendees/import', auth, async (req) => {
    const { orgId, eventId } = req.params as { orgId: string; eventId: string };
    return withTx(async (tx) => {
      const org = orgs.isOrgId(orgId) && EVT_ID_RE.test(eventId) ? await orgs.getOrgFor(tx, orgId, req.user!.id) : null;
      if (!org) throw notFound();
      // lock order: event row (FOR SHARE), then ticket types ascending id
      const ev = await tx.query(`SELECT status FROM events WHERE id = $1 AND org_id = $2 FOR SHARE`, [eventId, orgId]);
      if (!ev.rows[0]) throw notFound();
      await assertEventVisible(tx, orgId, eventId, req.user!.id, org.role);

      const file = singleFile(req);
      if (file.data.length > CSV_MAX) throw payloadTooLarge();
      const rows = parseCsv(decodeUtf8(file.data));
      if (!rows.length) throw validation('Missing header row');
      const header = rows[0].map((h) => h.trim().toLowerCase());
      const col = { email: header.indexOf('email'), name: header.indexOf('name'), tt: header.indexOf('ticket_type') };
      if (col.email < 0 || col.name < 0 || col.tt < 0) throw validation('Header must contain email, name, ticket_type');
      const data = rows.slice(1);
      if (data.length > MAX_ROWS) throw payloadTooLarge('Too many rows');
      if (ev.rows[0].status === 'cancelled') throw conflict('Event is cancelled', 'event_cancelled');

      const types = await tx.query(`SELECT id, name, price_cents, seated FROM ticket_types WHERE event_id = $1 ORDER BY seq`, [eventId]);
      const byName = new Map<string, string>(); // exact name, first by creation order (D16)
      const seated = new Set<string>(types.rows.filter((t: any) => t.seated).map((t: any) => t.id as string));
      for (const t of types.rows) if (!byName.has(t.name)) byName.set(t.name, t.id);

      const errors: Array<{ row: number; reason: string }> = [];
      const valid: Array<{ email: string; name: string; tt: string }> = [];
      data.forEach((r, idx) => {
        const row = idx + 1;
        if (r.length !== header.length) return void errors.push({ row, reason: 'wrong_column_count' });
        const email = r[col.email].trim();
        const name = r[col.name].trim();
        if (!email || email.length > 254 || !EMAIL_RE.test(email)) return void errors.push({ row, reason: 'invalid_email' });
        if (!name || name.length > 200 || name.includes('\u0000')) return void errors.push({ row, reason: 'missing_name' });
        const tt = byName.get(r[col.tt]);
        if (!tt) return void errors.push({ row, reason: 'unknown_ticket_type' });
        if (seated.has(tt)) return void errors.push({ row, reason: 'seated_ticket_type' }); // imported tickets carry no seat (I35)
        valid.push({ email, name, tt });
      });
      if (!valid.length) return { imported: 0, errors };

      const need = new Map<string, number>();
      for (const v of valid) need.set(v.tt, (need.get(v.tt) ?? 0) + 1);
      const ids = [...need.keys()].sort();
      await tx.query(`SELECT id FROM ticket_types WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE`, [ids]);
      await expireDue(tx, ids);
      const rem = await tx.query(
        `SELECT t.id, (t.quantity - t.sold_qty - ${HELD_SQL}) AS remaining FROM ticket_types t WHERE t.id = ANY($1::text[])`,
        [ids],
      );
      for (const r of rem.rows) if (Number(r.remaining) < need.get(r.id)!) throw conflict('Not enough tickets remaining', 'sold_out');

      await tx.query(
        `INSERT INTO tickets (id, order_id, event_id, ticket_type_id, holder_email, holder_email_lc, holder_name, code, price_cents)
         SELECT u.id, NULL, $1, u.tt, u.email, lower(u.email), u.name, u.code, 0
           FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[]) AS u(id, tt, email, name, code)`,
        [eventId, valid.map(() => newId('tkt')), valid.map((v) => v.tt), valid.map((v) => v.email), valid.map((v) => v.name), valid.map(() => newCode())],
      );
      await tx.query(
        `UPDATE ticket_types t SET sold_qty = t.sold_qty + u.n
           FROM unnest($1::text[], $2::int[]) AS u(id, n) WHERE t.id = u.id`,
        [ids, ids.map((i) => need.get(i)!)],
      );
      return { imported: valid.length, errors };
    });
  });
}
