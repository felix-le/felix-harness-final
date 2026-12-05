import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { startServer, request, type TestServer, type Res } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { AppError } from '../api/src/errors.js';
import { parsePage, buildPage, encodeCursor, decodeCursor, resetCursorSecretCache } from '../api/src/cursor.js';

type Row = { id: string; seq: number };
const ROWS: Row[] = Array.from({ length: 120 }, (_, i) => ({ id: `row_${i + 1}`, seq: (i + 1) * 3 }));

let srv: TestServer;

function listRoute(scope: string) {
  return async (req: { query: unknown }) => {
    const { limit, afterSeq } = await parsePage(req.query as Record<string, unknown>, scope);
    const rows = ROWS.filter((r) => afterSeq === null || r.seq > afterSeq).slice(0, limit + 1);
    return buildPage(rows, limit, scope);
  };
}

beforeAll(async () => {
  await setupDb();
  srv = await startServer((app: FastifyInstance) => {
    app.get('/t/list-a', listRoute('list-a') as never);
    app.get('/t/list-b', listRoute('list-b') as never);
  });
});

afterAll(async () => {
  await srv.close();
  await closeDb();
});

const get = (path: string): Promise<Res> => request(srv.baseUrl, 'GET', path);
const isValidation = (r: Res) => {
  expect(r.status).toBe(400);
  expect(r.body.error.code).toBe('validation_error');
};

describe('limit', () => {
  it('defaults to 50', async () => {
    const r = await get('/t/list-a');
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(50);
    expect(typeof r.body.next_cursor).toBe('string');
  });
  it('limit=1 and limit=100 are honoured', async () => {
    expect((await get('/t/list-a?limit=1')).body.items).toHaveLength(1);
    expect((await get('/t/list-a?limit=100')).body.items).toHaveLength(100);
  });
  it('limit above 100 is capped at 100', async () => {
    expect((await get('/t/list-a?limit=101')).body.items).toHaveLength(100);
    expect((await get('/t/list-a?limit=100000')).body.items).toHaveLength(100);
  });
  it.each(['0', '-1', '1.5', '', 'abc', '1e2', '%205', '0x10', '+5', '9007199254740993'])('limit=%s is 400', async (v) => {
    isValidation(await get(`/t/list-a?limit=${v}`));
  });
  it('a repeated limit is 400', async () => {
    isValidation(await get('/t/list-a?limit=1&limit=2'));
  });
});

describe('cursor walk', () => {
  it('pages oldest first by seq, no gaps or repeats, null cursor at the end', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const r: Res = await get(`/t/list-a?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      expect(r.status).toBe(200);
      expect(Object.keys(r.body).sort()).toEqual(['items', 'next_cursor']);
      seen.push(...r.body.items.map((x: Row) => x.id));
      cursor = r.body.next_cursor;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(ROWS.map((r) => r.id));
  });
  it('exactly limit rows left: next_cursor is null (needs limit+1 rows for a cursor)', async () => {
    const first = await get('/t/list-a?limit=100');
    const second = await get(`/t/list-a?limit=20&cursor=${encodeURIComponent(first.body.next_cursor)}`);
    expect(second.body.items).toHaveLength(20);
    expect(second.body.next_cursor).toBeNull();
  });
  it('cursor and limit combine', async () => {
    const first = await get('/t/list-a?limit=10');
    const second = await get(`/t/list-a?limit=5&cursor=${encodeURIComponent(first.body.next_cursor)}`);
    expect(second.body.items.map((x: Row) => x.id)).toEqual(ROWS.slice(10, 15).map((r) => r.id));
  });
  it('tampered, empty, garbage, repeated and foreign-scope cursors are 400', async () => {
    const first = await get('/t/list-a?limit=10');
    const c: string = first.body.next_cursor;
    const flipped = c.slice(0, -2) + (c.endsWith('AA') ? 'BB' : 'AA');
    isValidation(await get(`/t/list-a?cursor=${encodeURIComponent(flipped)}`));
    isValidation(await get('/t/list-a?cursor='));
    isValidation(await get('/t/list-a?cursor=not-a-cursor'));
    isValidation(await get(`/t/list-a?cursor=${Buffer.from('{"s":3,"c":"list-a"}').toString('base64url')}`));
    isValidation(await get(`/t/list-a?cursor=${encodeURIComponent(c)}&cursor=${encodeURIComponent(c)}`));
    isValidation(await get(`/t/list-b?cursor=${encodeURIComponent(c)}`));
  });
});

describe('cursor functions', () => {
  it('round-trips and is bound to its scope', async () => {
    const c = await encodeCursor(42, 'x');
    expect(await decodeCursor(c, 'x')).toBe(42);
    await expect(decodeCursor(c, 'y')).rejects.toBeInstanceOf(AppError);
  });
  it('the secret is stored in the database and survives a restart', async () => {
    const c = await encodeCursor(7, 'persist');
    const row = await pool.query('SELECT cursor_secret FROM app_secrets');
    expect(row.rowCount).toBe(1);
    resetCursorSecretCache();
    expect(await decodeCursor(c, 'persist')).toBe(7);
  });
  it('buildPage slices to limit and sets next_cursor from the last returned row', async () => {
    const page = await buildPage([{ seq: 1 }, { seq: 2 }, { seq: 3 }], 2, 's');
    expect(page.items).toHaveLength(2);
    expect(await decodeCursor(page.next_cursor as string, 's')).toBe(2);
    const last = await buildPage([{ seq: 1 }, { seq: 2 }], 2, 's');
    expect(last.next_cursor).toBeNull();
  });
});
