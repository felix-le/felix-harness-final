import type { FastifyInstance } from 'fastify';
import { pool, withTx } from '../db.js';
import { notFound, payloadTooLarge, AppError } from '../errors.js';
import { EVT_ID_RE } from '../inventory.js';
import { registerMultipart, singleFile } from '../multipart.js';
import * as orgs from '../orgs/repo.js';
import { assertEventVisible } from '../orders/read.js';

export const COVER_MAX = 5242880;
const FRAMING = 65536; // multipart boundaries and headers around the file
const auth = { config: { auth: true }, bodyLimit: COVER_MAX + FRAMING };

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
/** Full magic bytes only; filename and Content-Type are never consulted. */
export function sniff(b: Buffer): 'image/png' | 'image/jpeg' | null {
  if (b.length >= PNG.length && b.subarray(0, PNG.length).equals(PNG)) return 'image/png';
  if (b.length >= JPEG.length && b.subarray(0, JPEG.length).equals(JPEG)) return 'image/jpeg';
  return null;
}

export default async function cover(app: FastifyInstance) {
  registerMultipart(app);

  app.put('/api/orgs/:orgId/events/:eventId/cover', auth, async (req) => {
    const { orgId, eventId } = req.params as { orgId: string; eventId: string };
    return withTx(async (tx) => {
      const org = orgs.isOrgId(orgId) && EVT_ID_RE.test(eventId) ? await orgs.getOrgFor(tx, orgId, req.user!.id) : null;
      if (!org) throw notFound();
      const ev = await tx.query(`SELECT id FROM events WHERE id = $1 AND org_id = $2 FOR UPDATE`, [eventId, orgId]);
      if (!ev.rowCount) throw notFound();
      await assertEventVisible(tx, orgId, eventId, req.user!.id, org.role);
      const file = singleFile(req);
      if (file.data.length > COVER_MAX) throw payloadTooLarge();
      const mime = sniff(file.data);
      if (!mime) throw new AppError(400, 'unsupported_media_type', 'Only PNG and JPEG images are accepted');
      await tx.query(
        `INSERT INTO event_covers (event_id, mime, bytes) VALUES ($1, $2, $3)
         ON CONFLICT (event_id) DO UPDATE SET mime = EXCLUDED.mime, bytes = EXCLUDED.bytes, updated_at = now()`,
        [eventId, mime, file.data],
      );
      await tx.query(`UPDATE events SET has_cover = true, updated_at = now() WHERE id = $1`, [eventId]);
      return { cover_url: `/api/events/${eventId}/cover` };
    });
  });

  // Public: only published events with a cover; draft, cancelled and unknown ids are 404.
  app.get('/api/events/:eventId/cover', async (req, reply) => {
    const { eventId } = req.params as { eventId: string };
    const { rows } = EVT_ID_RE.test(eventId)
      ? await pool.query(
          `SELECT c.mime, c.bytes FROM event_covers c JOIN events e ON e.id = c.event_id WHERE e.id = $1 AND e.status = 'published'`,
          [eventId],
        )
      : { rows: [] as any[] };
    if (!rows[0]) throw notFound();
    return reply
      .header('content-type', rows[0].mime)
      .header('content-security-policy', "default-src 'none'")
      .send(rows[0].bytes);
  });
}
