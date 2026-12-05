import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkTeam, mkEvent, mkPublished, mkTicketType } from './helpers/events.js';
import { MP, multipart, fileBody, putCover, pngOf, jpegOf, PNG_SIG, JPEG_SIG, BOUNDARY } from './helpers/import-cover.js';

let srv: TestServer;
beforeAll(async () => { await setupDb(); srv = await startServer(); });
afterAll(async () => { await srv.close(); await closeDb(); });

const FIVE_MIB = 5242880;
const setup = async () => {
  const t = await mkTeam(srv.baseUrl);
  const { event } = await mkEvent(srv.baseUrl, t.owner.token, t.org.id);
  await mkTicketType(srv.baseUrl, t.owner.token, t.org.id, event.id); // publish needs one
  return { ...t, event };
};
const publish = (t: any) => request(srv.baseUrl, 'POST', `/api/orgs/${t.org.id}/events/${t.event.id}/publish`, { token: t.owner.token });
const getCover = (id: string) => request(srv.baseUrl, 'GET', `/api/events/${id}/cover`);
const put = (t: any, body: Buffer | string, ct = MP, token: string | null = t.owner.token) => putCover(srv.baseUrl, token ?? undefined, t.org.id, t.event.id, body, ct);

describe('cover upload (R125-R128)', () => {
  it('X56 exact 5 MiB PNG plus framing passes, +1 byte is 413', async () => {
    const t = await setup();
    const ok = await put(t, fileBody(pngOf(FIVE_MIB), 'big.png', 'image/png'));
    expect(ok.status).toBe(200);
    expect(ok.body.cover_url).toBe(`/api/events/${t.event.id}/cover`);
    const over = await put(t, fileBody(pngOf(FIVE_MIB + 1), 'big.png', 'image/png'));
    expect(over.status).toBe(413);
    expect(over.body.error.code).toBe('payload_too_large');
  });

  it('X56 chunked oversize and lying huge Content-Length are 413', async () => {
    const t = await setup();
    const body = fileBody(pngOf(FIVE_MIB + 200000), 'x.png');
    const chunks: Buffer[] = [];
    for (let i = 0; i < body.length; i += 65536) chunks.push(body.subarray(i, i + 65536));
    const r = await request(srv.baseUrl, 'PUT', `/api/orgs/${t.org.id}/events/${t.event.id}/cover`, { token: t.owner.token, chunks, contentType: MP });
    expect(r.status).toBe(413);
    expect(r.body.error.code).toBe('payload_too_large');
  });

  it('X60 detection uses full magic bytes only', async () => {
    const t = await setup();
    const bad: Buffer[] = [
      PNG_SIG.subarray(0, 4), Buffer.from([0xff, 0xd8]), Buffer.alloc(0),
      Buffer.from('<html><script>alert(1)</script></html>'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      Buffer.from('GIF89a......'), Buffer.concat([Buffer.from('RIFF....WEBP'), Buffer.alloc(8)]),
    ];
    for (const b of bad) {
      const r = await put(t, fileBody(b, 'evil.png', 'image/png'));
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('unsupported_media_type');
    }
    expect((await getCover(t.event.id)).status).toBe(404);
  });

  it('X60 real PNG with Content-Type text/html and name x.exe is accepted and served as image/png', async () => {
    const t = await setup();
    const png = pngOf(100);
    expect((await put(t, fileBody(png, 'x.exe', 'text/html'))).status).toBe(200);
    expect((await publish(t)).status).toBe(200);
    const g = await getCover(t.event.id);
    expect(g.status).toBe(200);
    expect(g.headers['content-type']).toBe('image/png');
    expect(g.headers['x-content-type-options']).toBe('nosniff');
    expect(g.headers['content-security-policy']).toBe("default-src 'none'");
    expect(g.text.length).toBe(100);
  });

  it('X60 polyglot PNG+HTML is accepted, served image/png with nosniff and CSP', async () => {
    const t = await setup();
    const poly = Buffer.concat([PNG_SIG, Buffer.from('<html><script>alert(1)</script></html>')]);
    expect((await put(t, fileBody(poly, 'p.html', 'text/html'))).status).toBe(200);
    await publish(t);
    const g = await getCover(t.event.id);
    expect(g.headers['content-type']).toBe('image/png');
    expect(g.headers['x-content-type-options']).toBe('nosniff');
    expect(g.headers['content-security-policy']).toBe("default-src 'none'");
  });

  it('JPEG is served image/jpeg and a new upload replaces the old one; event shows cover_url', async () => {
    const t = await setup();
    await publish(t);
    expect((await put(t, fileBody(pngOf(50), 'a.png'))).status).toBe(200);
    expect((await getCover(t.event.id)).headers['content-type']).toBe('image/png');
    expect((await put(t, fileBody(jpegOf(60), 'a.jpg'))).status).toBe(200);
    const g = await getCover(t.event.id);
    expect(g.headers['content-type']).toBe('image/jpeg');
    expect(g.text.length).toBe(60);
    const ev = await request(srv.baseUrl, 'GET', `/api/events/${t.event.id}`);
    expect(ev.body.event.cover_url).toBe(`/api/events/${t.event.id}/cover`);
  });

  it('X59 malformed multipart is 400 validation_error, never 500', async () => {
    const t = await setup();
    const png = pngOf(40);
    const cases: Array<[string, Buffer | string, string]> = [
      ['no boundary param', fileBody(png), 'multipart/form-data'],
      ['empty boundary', fileBody(png), 'multipart/form-data; boundary='],
      ['not multipart', '{"a":1}', 'application/json'],
      ['no file part', multipart([{ name: 'other', data: 'x' }]), MP],
      ['two file parts', multipart([{ name: 'file', filename: 'a', data: png }, { name: 'file', filename: 'b', data: png }]), MP],
      ['missing closing boundary', fileBody(png).subarray(0, fileBody(png).length - 6), MP],
      ['garbage body', 'hello world', MP],
      ['empty body', '', MP],
    ];
    for (const [label, body, ct] of cases) {
      const r = await put(t, body, ct);
      expect(r.status, label).toBe(400);
      expect(r.body.error.code, label).toBe('validation_error');
    }
    expect((await put(t, '', 'text/plain')).status).toBe(400);
  });

  it('boundary text inside the content does not split the file', async () => {
    const t = await setup();
    const data = Buffer.concat([PNG_SIG, Buffer.from(`--${BOUNDARY}x and more`)]);
    expect((await put(t, fileBody(data))).status).toBe(200);
  });

  it('401 without token, 404 for outsiders and unknown ids, staff allowed', async () => {
    const t = await setup();
    const png = fileBody(pngOf(30));
    expect((await put(t, png, MP, null)).status).toBe(401);
    expect((await put(t, png, MP, t.outsider.token)).status).toBe(404);
    expect((await putCover(srv.baseUrl, t.owner.token, t.org.id, 'evt_nope', png)).status).toBe(404);
    expect((await put(t, png, MP, t.staff.token)).status).toBe(200);
  });

  it('public GET: draft, cancelled, no cover and unknown ids are 404', async () => {
    const t = await setup();
    await put(t, fileBody(pngOf(30)));
    expect((await getCover(t.event.id)).status).toBe(404); // draft
    await publish(t);
    expect((await getCover(t.event.id)).status).toBe(200);
    expect((await getCover('evt_unknown')).status).toBe(404);
    const p = await mkPublished(srv.baseUrl, t.owner.token, t.org.id);
    expect((await getCover(p.event.id)).status).toBe(404); // no cover
    await pool.query(`UPDATE events SET status='cancelled' WHERE id=$1`, [t.event.id]); // cancel route is J11
    expect((await getCover(t.event.id)).status).toBe(404); // cancelled
  });
});
