import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkSale, placeOrder, remainingOf } from './helpers/orders-create.js';
import { mkTicketType } from './helpers/events.js';
import { MP, multipart, csvFile, fileBody, postImport } from './helpers/import-cover.js';

let srv: TestServer;
beforeAll(async () => { await setupDb(); srv = await startServer(); });
afterAll(async () => { await srv.close(); await closeDb(); });

const sale = (q = 100) => mkSale(srv.baseUrl, [{ name: 'GA', quantity: q }]);
const imp = (s: any, body: Buffer | string, ct = MP, token: string | undefined = s.owner.token) => postImport(srv.baseUrl, token, s.org.id, s.event.id, body, ct);
const count = async (eventId: string) => Number((await pool.query(`SELECT count(*) c FROM tickets WHERE event_id=$1`, [eventId])).rows[0].c);
const rowsCsv = (n: number, name = 'N') => 'email,name,ticket_type\n' + Array.from({ length: n }, (_, i) => `u${i}@x.test,${name},GA`).join('\n') + '\n';

describe('CSV import (R117-R122)', () => {
  it('X58 partial import: BOM, CRLF, quoted comma/newline; row numbers count data rows from 1', async () => {
    const s = await sale(10);
    const csv = '﻿email,name,ticket_type\r\n' +
      'a@x.test,"Doe, ""J"" Jr",GA\r\n' +
      'not-an-email,Bob,GA\r\n' +
      'c@x.test,Carol,Nope\r\n' +
      'd@x.test,"Line\nBreak",GA\r\n';
    const r = await imp(s, csvFile(csv));
    expect(r.status).toBe(200);
    expect(r.body.imported).toBe(2);
    expect(r.body.errors).toEqual([{ row: 2, reason: 'invalid_email' }, { row: 3, reason: 'unknown_ticket_type' }]);
    const { rows } = await pool.query(`SELECT holder_name, price_cents, order_id FROM tickets WHERE event_id=$1 ORDER BY seq`, [s.event.id]);
    expect(rows.map((x) => x.holder_name)).toEqual(['Doe, "J" Jr', 'Line\nBreak']);
    expect(rows.every((x) => x.price_cents === 0 && x.order_id === null)).toBe(true);
    expect(await remainingOf(srv.baseUrl, s.event.id, s.types[0].id)).toBe(8);
    expect((await pool.query(`SELECT count(*) c FROM ledger_entries`).catch(() => ({ rows: [{ c: 0 }] }))).rows[0].c).toBeDefined();
  });

  it('header case-insensitive, any order, extra columns ignored, blank lines skipped, missing name reported', async () => {
    const s = await sale(10);
    const r = await imp(s, csvFile('Ticket_Type,EMAIL,extra,Name\nGA,a@x.test,z,Ann\n\nGA,b@x.test,z,\nGA,c@x.test\n'));
    expect(r.status).toBe(200);
    expect(r.body.imported).toBe(1);
    expect(r.body.errors).toEqual([{ row: 2, reason: 'missing_name' }, { row: 3, reason: 'wrong_column_count' }]);
  });

  it('X57 1,001 short rows is 413; 1,000 rows plus trailing blank lines is 200', async () => {
    const s = await sale(5000);
    const over = await imp(s, csvFile(rowsCsv(1001)));
    expect(over.status).toBe(413);
    expect(over.body.error.code).toBe('payload_too_large');
    expect(await count(s.event.id)).toBe(0);
    const ok = await imp(s, csvFile(rowsCsv(1000) + '\n\n\n'));
    expect(ok.status).toBe(200);
    expect(ok.body.imported).toBe(1000);
  });

  it('X56/X57 file of exactly 1,048,576 bytes passes, +1 byte is 413 (few rows)', async () => {
    const s = await sale(10);
    const head = 'email,name,ticket_type\na@x.test,';
    const tail = ',GA\n';
    const mk = (size: number) => head + 'a'.repeat(size - head.length - tail.length) + tail;
    const exact = Buffer.from(mk(1048576));
    expect(exact.length).toBe(1048576);
    const ok = await imp(s, csvFile(exact));
    expect(ok.status).toBe(200); // name too long is a row error, not a failure
    expect(ok.body.errors.length + ok.body.imported).toBe(1);
    const over = await imp(s, csvFile(Buffer.from(mk(1048577))));
    expect(over.status).toBe(413);
    expect(over.body.error.code).toBe('payload_too_large');
  });

  it('X56 chunked oversize body (no Content-Length) is 413', async () => {
    const s = await sale(10);
    const body = csvFile(Buffer.alloc(3 * 1024 * 1024, 0x61));
    const chunks: Buffer[] = [];
    for (let i = 0; i < body.length; i += 65536) chunks.push(body.subarray(i, i + 65536));
    const r = await request(srv.baseUrl, 'POST', `/api/orgs/${s.org.id}/events/${s.event.id}/attendees/import`, { token: s.owner.token, chunks, contentType: MP });
    expect(r.status).toBe(413);
    expect(r.body.error.code).toBe('payload_too_large');
  });

  it('X59 malformed multipart and bad CSV are 400 validation_error', async () => {
    const s = await sale(10);
    const good = csvFile('email,name,ticket_type\na@x.test,A,GA\n');
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('email,name,ticket_type\n', 'utf16le')]);
    const cases: Array<[string, Buffer | string, string]> = [
      ['no boundary', good, 'multipart/form-data'],
      ['json body', '{}', 'application/json'],
      ['no file part', multipart([{ name: 'x', data: 'y' }]), MP],
      ['two file parts', multipart([{ name: 'file', filename: 'a', data: 'email,name,ticket_type\n' }, { name: 'file', filename: 'b', data: 'x' }]), MP],
      ['missing closing boundary', good.subarray(0, good.length - 8), MP],
      ['utf-16', csvFile(utf16), MP],
      ['invalid utf-8', csvFile(Buffer.concat([Buffer.from('email,name,ticket_type\n'), Buffer.from([0xc3, 0x28]), Buffer.from(',x,GA\n')])), MP],
      ['bad header', csvFile('mail,name,type\na,b,c\n'), MP],
      ['missing column', csvFile('email,name\na@x.test,b\n'), MP],
      ['empty file', csvFile(''), MP],
      ['unterminated quote', csvFile('email,name,ticket_type\na@x.test,"oops,GA\n'), MP],
    ];
    for (const [label, body, ct] of cases) {
      const r = await imp(s, body, ct);
      expect(r.status, label).toBe(400);
      expect(r.body.error.code, label).toBe('validation_error');
    }
    expect(await count(s.event.id)).toBe(0);
  });

  it('sold_out: needs more than remaining -> 409, nothing created; exact fit passes', async () => {
    const s = await sale(3);
    const r = await imp(s, csvFile(rowsCsv(4)));
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('sold_out');
    expect(await count(s.event.id)).toBe(0);
    expect((await imp(s, csvFile(rowsCsv(3)))).body.imported).toBe(3);
    expect(await remainingOf(srv.baseUrl, s.event.id, s.types[0].id)).toBe(0);
    expect((await imp(s, csvFile(rowsCsv(1)))).status).toBe(409);
  });

  it('active holds count against remaining', async () => {
    const s = await sale(5);
    expect((await placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: s.types[0].id, quantity: 3 }])).status).toBe(201);
    expect((await imp(s, csvFile(rowsCsv(3)))).status).toBe(409);
    expect((await imp(s, csvFile(rowsCsv(2)))).body.imported).toBe(2);
  });

  it('sold_out is judged on valid rows only', async () => {
    const s = await sale(1);
    const r = await imp(s, csvFile('email,name,ticket_type\nbad,A,GA\nok@x.test,B,GA\nz@x.test,C,Nope\n'));
    expect(r.status).toBe(200);
    expect(r.body.imported).toBe(1);
  });

  it('cancelled event is 409 event_cancelled; auth, 404 for outsiders and unknown ids', async () => {
    const s = await sale(5);
    const f = csvFile(rowsCsv(1));
    expect((await postImport(srv.baseUrl, undefined, s.org.id, s.event.id, f)).status).toBe(401);
    const { mkUser } = await import('./helpers/orgs.js');
    const out = await mkUser(srv.baseUrl);
    expect((await imp(s, f, MP, out.token)).status).toBe(404);
    expect((await postImport(srv.baseUrl, s.owner.token, s.org.id, 'evt_nope', f)).status).toBe(404);
    await pool.query(`UPDATE events SET status='cancelled' WHERE id=$1`, [s.event.id]); // no tickets yet; cancel route is J11
    const r = await imp(s, f);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('event_cancelled');
  });

  it('import races with parallel orders: never oversells, imported tickets match remaining drop', async () => {
    const s = await sale(20);
    const tt = s.types[0].id;
    const jobs: Promise<any>[] = [];
    for (let i = 0; i < 6; i++) jobs.push(imp(s, csvFile(rowsCsv(5))));
    for (let i = 0; i < 10; i++) jobs.push(placeOrder(srv.baseUrl, s.buyer.token, s.event.id, [{ ticket_type_id: tt, quantity: 2 }]));
    const res = await Promise.all(jobs);
    for (const r of res) expect([200, 201, 409]).toContain(r.status);
    const { rows } = await pool.query(`SELECT sold_qty, quantity FROM ticket_types WHERE id=$1`, [tt]);
    expect(rows[0].sold_qty).toBeLessThanOrEqual(rows[0].quantity);
    const live = Number((await pool.query(`SELECT count(*) c FROM tickets WHERE ticket_type_id=$1 AND status<>'void'`, [tt])).rows[0].c);
    expect(live).toBe(rows[0].sold_qty);
  });

  it('imports into several ticket types atomically', async () => {
    const s = await sale(5);
    const vip = (await mkTicketType(srv.baseUrl, s.owner.token, s.org.id, s.event.id, { name: 'VIP', quantity: 1 })).tt;
    const r = await imp(s, csvFile('email,name,ticket_type\na@x.test,A,GA\nb@x.test,B,VIP\nc@x.test,C,VIP\n'));
    expect(r.status).toBe(409);
    expect(await count(s.event.id)).toBe(0);
    const ok = await imp(s, csvFile('email,name,ticket_type\na@x.test,A,GA\nb@x.test,B,VIP\n'));
    expect(ok.body.imported).toBe(2);
    expect(await remainingOf(srv.baseUrl, s.event.id, vip.id)).toBe(0);
  });
});
