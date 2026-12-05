import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb } from './helpers/db.js';
import { mkFx, buyFree, ticketsOf, parseCsv } from './helpers/checkin-attendees-export.js';

let srv: TestServer;
beforeAll(async () => { await setupDb(); srv = await startServer(); });
afterAll(async () => { await srv.close(); await closeDb(); });
const get = (p: string, token?: string) => request(srv.baseUrl, 'GET', p, { token });

describe('csv export', () => {
  it('headers, columns, every status, RFC 4180 quoting', async () => {
    const fx = await mkFx(srv.baseUrl, [{ name: 'Gen, "Admission"' }]);
    await buyFree(srv.baseUrl, fx, 'Ann, "The" Great\nLine2');
    await buyFree(srv.baseUrl, fx, 'Bob');
    const [t1] = await ticketsOf(fx.event.id);
    await request(srv.baseUrl, 'POST', `${fx.base}/check-in`, { token: fx.staff.token, body: { code: t1.code } });
    const r = await get(`${fx.base}/attendees.csv`, fx.staff.token);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(r.headers['content-disposition']).toMatch(/^attachment/);
    const rows = parseCsv(r.text);
    expect(rows[0]).toEqual(['ticket_id', 'email', 'name', 'ticket_type', 'seat', 'status', 'checked_in_at']);
    expect(rows.length).toBe(3);
    expect(rows[1][0]).toBe(t1.id);
    expect(rows[1][2]).toBe('Ann, "The" Great\nLine2');
    expect(rows[1][3]).toBe('Gen, "Admission"');
    expect(rows[1][5]).toBe('checked_in');
    expect(rows[1][6]).toMatch(/Z$/);
    expect(rows[2][5]).toBe('valid');
    expect(rows[2][6]).toBe('');
  });

  it('404 outsider/unknown event; 401', async () => {
    const fx = await mkFx(srv.baseUrl);
    expect((await get(`${fx.base}/attendees.csv`, fx.outsider.token)).status).toBe(404);
    expect((await get(`/api/orgs/${fx.org.id}/events/evt_nope/attendees.csv`, fx.owner.token)).status).toBe(404);
    expect((await get(`${fx.base}/attendees.csv`)).status).toBe(401);
  });

  it('neutralises after leading whitespace and in every column', async () => {
    const fx = await mkFx(srv.baseUrl, [{ name: '@SUM(A1)' }, { name: '-tt' }]);
    const evil = [' =1+1', ' =1', '=HYPERLINK("http://x")', '+1', '-2', '@x', '\t=1', '\r=1', '  \t @a', ' =cmd'];
    for (const n of evil) await buyFree(srv.baseUrl, fx, n);
    await buyFree(srv.baseUrl, fx, 'Safe Name', 1, 1);
    const r = await get(`${fx.base}/attendees.csv`, fx.owner.token);
    const rows = parseCsv(r.text).slice(1);
    expect(rows.length).toBe(evil.length + 1);
    for (const row of rows) {
      for (const cell of row) {
        const m = cell.match(/^[\s  ]*(.)/);
        if (m && /[=+\-@\t\r]/.test(m[1])) throw new Error(`unsafe cell ${JSON.stringify(cell)}`);
      }
    }
    expect(rows.map((x) => x[2])).toEqual([...evil.map((n) => `'${n}`), 'Safe Name']);
    expect(rows[0][3]).toBe(`'@SUM(A1)`);
    expect(rows[evil.length][3]).toBe(`'-tt`);
    // emails of the "+..." style are not used here; checked_in_at is empty, not neutralised
    expect(rows[0][6]).toBe('');
  });

  it('neutralises emails starting with + - = @', async () => {
    const fx = await mkFx(srv.baseUrl);
    await buyFree(srv.baseUrl, fx, 'Ok');
    const { pool } = await import('./helpers/db.js');
    await pool.query(`UPDATE tickets SET holder_email = '+1@x.com', holder_email_lc = '+1@x.com' WHERE event_id = $1`, [fx.event.id]);
    const rows = parseCsv((await get(`${fx.base}/attendees.csv`, fx.owner.token)).text);
    expect(rows[1][1]).toBe(`'+1@x.com`);
  });
});
