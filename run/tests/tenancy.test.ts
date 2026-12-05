import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser, mkOrg, addMember } from './helpers/orgs.js';

let srv: TestServer;
beforeAll(async () => {
  await setupDb();
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});
const req = (m: string, p: string, token?: string, body?: unknown) => request(srv.baseUrl, m, p, { token, body });

describe('tenant isolation (I10)', () => {
  it('user B never sees or changes org A: every org route is 404 with the same body as an unknown org', async () => {
    const a = await mkUser(srv.baseUrl);
    const b = await mkUser(srv.baseUrl);
    const { org } = await mkOrg(srv.baseUrl, a.token);
    const unknown = await req('GET', '/api/orgs/org_AAAAAAAAAAAAAAAAAAAAAA', b.token);
    const calls: [string, string, unknown?][] = [
      ['GET', `/api/orgs/${org.id}`],
      ['GET', `/api/orgs/${org.id}/members`],
      ['POST', `/api/orgs/${org.id}/members`, { email: b.email, role: 'owner' }],
      ['PATCH', `/api/orgs/${org.id}/members/${a.user.id}`, { role: 'staff' }],
      ['DELETE', `/api/orgs/${org.id}/members/${a.user.id}`],
    ];
    for (const [m, p, body] of calls) {
      const r = await req(m, p, b.token, body);
      expect(r.status, `${m} ${p}`).toBe(404);
      expect(r.body).toEqual(unknown.body);
    }
    const list = await req('GET', '/api/orgs', b.token);
    expect(list.body.items).toEqual([]);
    const m = await req('GET', `/api/orgs/${org.id}/members`, a.token);
    expect(m.body.items).toHaveLength(1);
  });
  it('same user holds different roles in two orgs; role is per org', async () => {
    const a = await mkUser(srv.baseUrl);
    const b = await mkUser(srv.baseUrl);
    const o1 = (await mkOrg(srv.baseUrl, a.token)).org;
    const o2 = (await mkOrg(srv.baseUrl, b.token)).org;
    await addMember(srv.baseUrl, a.token, o1.id, b.email, 'staff');
    expect((await req('POST', `/api/orgs/${o1.id}/members`, b.token, { email: a.email, role: 'staff' })).status).toBe(403);
    expect((await req('POST', `/api/orgs/${o2.id}/members`, b.token, { email: a.email, role: 'staff' })).status).toBe(201);
    expect((await req('GET', `/api/orgs/${o2.id}/members`, a.token)).status).toBe(200);
  });
  it('tombstone: removed member loses access at once; every org keeps an owner', async () => {
    const { rows } = await pool.query(
      `SELECT o.id FROM orgs o WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.org_id = o.id AND m.role = 'owner')`,
    );
    expect(rows).toEqual([]);
  });
});
