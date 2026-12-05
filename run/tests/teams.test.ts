import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser, mkOrg } from './helpers/orgs.js';
import { mkApi, errIs, teamsPath, mkWorld, mkTeam, mkStaff, addTeamMember, rmTeamMember, EVENT_SCOPED_ROUTES } from './helpers/teams.js';
import { constraintFor, loadConstraints } from '../api/src/constraints.js';

let srv: TestServer;
beforeAll(async () => {
  await setupDb();
  srv = await startServer();
});
afterAll(async () => {
  await srv.close();
  await closeDb();
});
const api = (m: string, p: string, t?: string, b?: unknown) => mkApi(srv.baseUrl)(m, p, t, b);

describe('teams: shape and CRUD', () => {
  it('create 201, list 200 paginated, ids opaque, name rules', async () => {
    const w = await mkWorld(srv.baseUrl);
    const r = await api('POST', teamsPath(w.org.id), w.owner.token, { name: 'Alpha' });
    expect(r.status).toBe(201);
    expect(Object.keys(r.body)).toEqual(['team']);
    expect(r.body.team).toMatchObject({ name: 'Alpha', parent_team_id: null, org_id: w.org.id });
    expect(r.body.team.id).toMatch(/^team_[A-Za-z0-9_-]{22}$/);
    const l = await api('GET', teamsPath(w.org.id) + '?limit=2', w.s0.token);
    expect(l.status).toBe(200);
    expect(l.body.items.length).toBe(2);
    expect(l.body.next_cursor).toBeTruthy();
    const l2 = await api('GET', teamsPath(w.org.id) + `?limit=2&cursor=${encodeURIComponent(l.body.next_cursor)}`, w.s0.token);
    expect(l2.body.items.length).toBe(2);
    for (const t of [...l.body.items, ...l2.body.items]) expect(Object.keys(t).sort()).toEqual(['created_at', 'id', 'name', 'org_id', 'parent_team_id']);
    for (const body of [{}, { name: '' }, { name: 'x'.repeat(201) }, { name: 5 }, { name: 'a', parent_team_id: 5 }]) errIs(await api('POST', teamsPath(w.org.id), w.owner.token, body), 400, 'validation_error');
    expect((await api('POST', teamsPath(w.org.id), w.owner.token, { name: 'x'.repeat(200) })).status).toBe(201);
    errIs(await api('GET', teamsPath(w.org.id) + '?limit=0', w.owner.token), 400, 'validation_error');
  });
  it('PATCH name, reparent, to null; GET members shape; org-scoped team ids', async () => {
    const w = await mkWorld(srv.baseUrl);
    const p = await api('PATCH', teamsPath(w.org.id, w.TS.id), w.owner.token, { name: 'Sport2' });
    expect(p.status).toBe(200);
    expect(p.body.team).toMatchObject({ id: w.TS.id, name: 'Sport2', parent_team_id: w.T.id });
    expect((await api('PATCH', teamsPath(w.org.id, w.TS.id), w.owner.token, { parent_team_id: null })).body.team.parent_team_id).toBeNull();
    const both = await api('PATCH', teamsPath(w.org.id, w.TS.id), w.owner.token, { name: 'S3', parent_team_id: w.TM.id });
    expect(both.body.team).toMatchObject({ name: 'S3', parent_team_id: w.TM.id });
    errIs(await api('PATCH', teamsPath(w.org.id, w.TS.id), w.owner.token, {}), 400, 'validation_error');
    const m = await api('GET', teamsPath(w.org.id, w.TM.id, 'members'), w.s0.token);
    expect(m.status).toBe(200);
    expect(m.body.items.map((x: any) => [x.user.id, x.role])).toEqual([[w.sm.user.id, 'member'], [w.lm.user.id, 'lead']]);
    expect(Object.keys(m.body.items[0]).sort()).toEqual(['role', 'user']);
    expect(m.body.next_cursor).toBeNull();
    const o2 = await mkUser(srv.baseUrl);
    const { org: other } = await mkOrg(srv.baseUrl, o2.token);
    errIs(await api('GET', teamsPath(other.id, w.TM.id, 'members'), o2.token), 404, 'not_found');
    errIs(await api('PATCH', teamsPath(other.id, w.TM.id), o2.token, { name: 'x' }), 404, 'not_found');
    errIs(await api('GET', teamsPath(w.org.id, 'team_nope'), w.owner.token), 404, 'not_found');
  });
  it('add member 201 shape {team_id,user,role}; bad bodies 400; remove 204', async () => {
    const w = await mkWorld(srv.baseUrl);
    const u = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    const r = await addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, u.user.id, 'member');
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ team_id: w.TS.id, user: u.user, role: 'member' });
    for (const body of [{}, { user_id: u.user.id }, { user_id: u.user.id, role: 'admin' }, { user_id: 5, role: 'lead' }, { role: 'lead' }])
      errIs(await api('POST', teamsPath(w.org.id, w.TM.id, 'members'), w.owner.token, body), 400, 'validation_error');
    expect((await rmTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, u.user.id)).status).toBe(204);
  });
});

describe('teams: constraints (X76, delete half of X77, M4)', () => {
  it('cycle: parent=self, parent=child, parent=descendant -> 400 team_cycle', async () => {
    const w = await mkWorld(srv.baseUrl);
    const p = (id: string, parent: string | null) => api('PATCH', teamsPath(w.org.id, id), w.owner.token, { parent_team_id: parent });
    errIs(await p(w.T.id, w.T.id), 400, 'team_cycle');
    errIs(await p(w.T.id, w.TM.id), 400, 'team_cycle');
    errIs(await p(w.T.id, w.TMJ.id), 400, 'team_cycle');
    errIs(await p(w.TM.id, w.TMJ.id), 400, 'team_cycle');
    expect((await p(w.TM.id, w.TS.id)).status).toBe(200);
    expect((await p(w.T.id, null)).status).toBe(200);
  });
  it('depth: level 5 ok, level 6 -> 400 team_too_deep; subtree height counts on move; PATCH null ok', async () => {
    const w = await mkWorld(srv.baseUrl);
    const o = w.owner.token;
    let parent = (await mkTeam(w.api, o, w.org.id, 'L1')).id;
    const ids = [parent];
    for (let i = 2; i <= 5; i++) {
      parent = (await mkTeam(w.api, o, w.org.id, `L${i}`, parent)).id;
      ids.push(parent);
    }
    errIs(await api('POST', teamsPath(w.org.id), o, { name: 'L6', parent_team_id: ids[4] }), 400, 'team_too_deep');
    // TM (height 2: TM > TMJ) under level-4 team would reach level 6
    errIs(await api('PATCH', teamsPath(w.org.id, w.TM.id), o, { parent_team_id: ids[3] }), 400, 'team_too_deep');
    expect((await api('PATCH', teamsPath(w.org.id, w.TMJ.id), o, { parent_team_id: ids[3] })).status).toBe(200); // height 1 under level 4 -> level 5
    // moving T (height 3: T > TM > TMJ) under L2 -> level 5 ... TMJ at 5? T=3, TM=4, TMJ=5 ok only if TMJ still under TM
    expect((await api('PATCH', teamsPath(w.org.id, w.TS.id), o, { parent_team_id: ids[4] })).status).toBe(400); // TS under level 5 -> 6
    // depth of moved subtree updated: move TM (>TMJ gone) under L2 -> TM level 3
    expect((await api('PATCH', teamsPath(w.org.id, w.TM.id), o, { parent_team_id: ids[1] })).status).toBe(200);
    const rows = await pool.query(`SELECT id, depth FROM teams WHERE org_id = $1`, [w.org.id]);
    const d = Object.fromEntries(rows.rows.map((r) => [r.id, r.depth]));
    expect(d[w.TM.id]).toBe(3);
    expect((await api('PATCH', teamsPath(w.org.id, w.TM.id), o, { parent_team_id: null })).status).toBe(200);
    expect((await pool.query(`SELECT depth FROM teams WHERE id = $1`, [w.TM.id])).rows[0].depth).toBe(1);
  });
  it('depth of descendants follows a move of an ancestor (whole subtree updated)', async () => {
    const w = await mkWorld(srv.baseUrl);
    const o = w.owner.token;
    const root2 = await mkTeam(w.api, o, w.org.id, 'R2');
    expect((await api('PATCH', teamsPath(w.org.id, w.T.id), o, { parent_team_id: root2.id })).status).toBe(200);
    const d = Object.fromEntries((await pool.query(`SELECT id, depth FROM teams WHERE org_id = $1`, [w.org.id])).rows.map((r) => [r.id, r.depth]));
    expect([d[root2.id], d[w.T.id], d[w.TM.id], d[w.TS.id], d[w.TMJ.id]]).toEqual([1, 2, 3, 3, 4]);
  });
  it('X76 concurrent moves forming a cycle: one 200, one 400 team_cycle', async () => {
    const w = await mkWorld(srv.baseUrl);
    const a = await mkTeam(w.api, w.owner.token, w.org.id, 'A');
    const b = await mkTeam(w.api, w.owner.token, w.org.id, 'B');
    for (let i = 0; i < 4; i++) {
      const [r1, r2] = await Promise.all([
        api('PATCH', teamsPath(w.org.id, a.id), w.owner.token, { parent_team_id: b.id }),
        api('PATCH', teamsPath(w.org.id, b.id), w.owner.token, { parent_team_id: a.id }),
      ]);
      expect([r1.status, r2.status].sort()).toEqual([200, 400]);
      for (const r of [r1, r2]) if (r.status === 400) expect(r.body.error.code).toBe('team_cycle');
      await api('PATCH', teamsPath(w.org.id, a.id), w.owner.token, { parent_team_id: null });
      await api('PATCH', teamsPath(w.org.id, b.id), w.owner.token, { parent_team_id: null });
    }
  });
  it('delete: child -> 409 team_not_empty; event -> 409; empty 204 and memberships removed; 404 after', async () => {
    const w = await mkWorld(srv.baseUrl);
    const o = w.owner.token;
    errIs(await api('DELETE', teamsPath(w.org.id, w.T.id), o), 409, 'team_not_empty');
    // event with team (SQL seed keeps I28: same org)
    const ev = await api('POST', `/api/orgs/${w.org.id}/events`, o, { title: 'E', timezone: 'UTC', starts_at_local: '2030-01-01T10:00', ends_at_local: '2030-01-01T12:00' });
    expect(ev.status).toBe(201);
    expect(ev.body.event.team_id).toBeNull();
    await pool.query(`UPDATE events SET team_id = $1 WHERE id = $2 AND org_id = $3`, [w.TS.id, ev.body.event.id, w.org.id]);
    errIs(await api('DELETE', teamsPath(w.org.id, w.TS.id), o), 409, 'team_not_empty');
    expect((await api('GET', `/api/orgs/${w.org.id}/events/${ev.body.event.id}`, o)).body.event.team_id).toBe(w.TS.id);
    await pool.query(`UPDATE events SET team_id = NULL WHERE id = $1`, [ev.body.event.id]);
    expect((await api('DELETE', teamsPath(w.org.id, w.TS.id), o)).status).toBe(204);
    expect((await pool.query(`SELECT 1 FROM team_members WHERE team_id = $1`, [w.TS.id])).rowCount).toBe(0);
    errIs(await api('DELETE', teamsPath(w.org.id, w.TS.id), o), 404, 'not_found');
    // leaf with members
    expect((await api('DELETE', teamsPath(w.org.id, w.TMJ.id), o)).status).toBe(204);
    expect((await api('DELETE', teamsPath(w.org.id, w.TM.id), o)).status).toBe(204);
    expect((await pool.query(`SELECT 1 FROM team_members WHERE team_id = $1`, [w.TM.id])).rowCount).toBe(0);
    // sm now in no team: rule 3 applies again (still 200 on lists)
    expect((await api('GET', teamsPath(w.org.id), w.sm.token)).status).toBe(200);
  });
  it('M4: child under nonexistent / other-org parent -> 404 for managers, 403 for no manage right', async () => {
    const w = await mkWorld(srv.baseUrl);
    const o2 = await mkUser(srv.baseUrl);
    const { org: other } = await mkOrg(srv.baseUrl, o2.token);
    const foreign = await mkTeam(w.api, o2.token, other.id, 'Foreign');
    const bodies = [{ name: 'c', parent_team_id: 'team_AAAAAAAAAAAAAAAAAAAAAA' }, { name: 'c', parent_team_id: 'bogus' }, { name: 'c', parent_team_id: foreign.id }];
    for (const b of bodies) {
      errIs(await api('POST', teamsPath(w.org.id), w.owner.token, b), 404, 'not_found');
      errIs(await api('POST', teamsPath(w.org.id), w.lm.token, b), 404, 'not_found');
      errIs(await api('POST', teamsPath(w.org.id), w.s0.token, b), 403, 'forbidden');
      errIs(await api('POST', teamsPath(w.org.id), w.sm.token, b), 403, 'forbidden');
    }
    errIs(await api('PATCH', teamsPath(w.org.id, w.TS.id), w.owner.token, { parent_team_id: foreign.id }), 404, 'not_found');
    errIs(await api('PATCH', teamsPath(w.org.id, w.TS.id), w.s0.token, { parent_team_id: foreign.id }), 403, 'forbidden');
  });
  it('already_member 409 whatever the role; remove non-member 404', async () => {
    const w = await mkWorld(srv.baseUrl);
    errIs(await addTeamMember(w.api, w.owner.token, w.org.id, w.TM.id, w.sm.user.id, 'member'), 409, 'already_member');
    errIs(await addTeamMember(w.api, w.owner.token, w.org.id, w.TM.id, w.sm.user.id, 'lead'), 409, 'already_member');
    errIs(await addTeamMember(w.api, w.owner.token, w.org.id, w.TM.id, w.lm.user.id, 'member'), 409, 'already_member');
    errIs(await rmTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, w.sm.user.id), 404, 'not_found');
  });
  it('team name 5xx-free: duplicate names allowed', async () => {
    const w = await mkWorld(srv.baseUrl);
    expect((await api('POST', teamsPath(w.org.id), w.owner.token, { name: 'Toronto' })).status).toBe(201);
  });
});

describe('teams: member removal and org removal (X73-X74, X83)', () => {
  it('X83 org member removal removes all team rows; re-add = no team', async () => {
    const w = await mkWorld(srv.baseUrl);
    expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, w.sm.user.id, 'member')).status).toBe(201);
    expect((await pool.query(`SELECT 1 FROM team_members WHERE org_id = $1 AND user_id = $2`, [w.org.id, w.sm.user.id])).rowCount).toBe(2);
    expect((await w.api('DELETE', `/api/orgs/${w.org.id}/members/${w.sm.user.id}`, w.owner.token)).status).toBe(204);
    expect((await pool.query(`SELECT 1 FROM team_members WHERE org_id = $1 AND user_id = $2`, [w.org.id, w.sm.user.id])).rowCount).toBe(0);
    const re = await w.api('POST', `/api/orgs/${w.org.id}/members`, w.owner.token, { email: w.sm.email, role: 'staff' });
    expect(re.status).toBe(201);
    expect((await pool.query(`SELECT 1 FROM team_members WHERE org_id = $1 AND user_id = $2`, [w.org.id, w.sm.user.id])).rowCount).toBe(0);
    // teams of other orgs untouched
    const o2 = await mkUser(srv.baseUrl);
    const { org: other } = await mkOrg(srv.baseUrl, o2.token);
    expect((await w.api('GET', teamsPath(other.id), o2.token)).body.items).toEqual([]);
  });
  it('X74 parallel last-team removals: user in 2 teams, two leads remove one each: never 0 teams by leads, no 5xx', async () => {
    for (let round = 0; round < 6; round++) {
      const w = await mkWorld(srv.baseUrl);
      const u = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
      expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TM.id, u.user.id, 'member')).status).toBe(201);
      expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, u.user.id, 'member')).status).toBe(201);
      const [r1, r2] = await Promise.all([rmTeamMember(w.api, w.lm.token, w.org.id, w.TM.id, u.user.id), rmTeamMember(w.api, w.ls.token, w.org.id, w.TS.id, u.user.id)]);
      expect([r1.status, r2.status].sort()).toEqual([204, 403]);
      expect((await pool.query(`SELECT 1 FROM team_members WHERE org_id = $1 AND user_id = $2`, [w.org.id, u.user.id])).rowCount).toBe(1);
    }
  });
  it('X74b parallel self-removal by a lead from his two teams: one remains', async () => {
    const w = await mkWorld(srv.baseUrl);
    expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, w.lm.user.id, 'lead')).status).toBe(201);
    const [a, b] = await Promise.all([rmTeamMember(w.api, w.lm.token, w.org.id, w.TM.id, w.lm.user.id), rmTeamMember(w.api, w.lm.token, w.org.id, w.TS.id, w.lm.user.id)]);
    expect([a.status, b.status].sort()).toEqual([204, 403]);
  });
  it('concurrent add of same member: one 201, one 409 already_member', async () => {
    const w = await mkWorld(srv.baseUrl);
    const u = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    const [a, b] = await Promise.all([addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, u.user.id, 'member'), addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, u.user.id, 'lead')]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
  });
});

describe('teams: tables, I28, constraints registry', () => {
  it('route table shape: 15 rows, numbered 1..15, tagged with an owning job', () => {
    expect(EVENT_SCOPED_ROUTES.length).toBe(15);
    expect(EVENT_SCOPED_ROUTES.map((r) => r.n)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    for (const r of EVENT_SCOPED_ROUTES) expect(r.job).toMatch(/^J1[78]/);
    expect(EVENT_SCOPED_ROUTES.filter((r) => r.job === 'J17a').length).toBe(3);
    expect(EVENT_SCOPED_ROUTES.filter((r) => r.job === 'J17b').length).toBe(11);
    expect(EVENT_SCOPED_ROUTES.filter((r) => r.job === 'J18').length).toBe(1);
  });
  it('I28 check queries return 0 rows after a busy workload', async () => {
    const w = await mkWorld(srv.baseUrl);
    await api('PATCH', teamsPath(w.org.id, w.TM.id), w.owner.token, { parent_team_id: w.TS.id });
    const q = async (sql: string) => (await pool.query(sql)).rows;
    expect(await q(`SELECT 1 FROM teams c JOIN teams p ON p.id = c.parent_team_id WHERE c.org_id <> p.org_id`)).toEqual([]);
    expect(await q(`SELECT 1 FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.org_id <> t.org_id`)).toEqual([]);
    expect(await q(`SELECT 1 FROM events e JOIN teams t ON t.id = e.team_id WHERE e.org_id <> t.org_id`)).toEqual([]);
    expect(await q(`SELECT 1 FROM team_members m LEFT JOIN memberships s ON s.org_id = m.org_id AND s.user_id = m.user_id WHERE s.user_id IS NULL`)).toEqual([]);
    expect(
      await q(`WITH RECURSIVE p(id, d) AS (SELECT id, 1 FROM teams WHERE parent_team_id IS NULL UNION ALL SELECT t.id, p.d + 1 FROM teams t JOIN p ON t.parent_team_id = p.id)
               SELECT 1 FROM teams t LEFT JOIN p ON p.id = t.id WHERE p.id IS NULL OR p.d <> t.depth OR t.depth > 5`),
    ).toEqual([]);
  });
  it('constraint names map to 4xx codes, never 5xx', async () => {
    await loadConstraints();
    const want: Record<string, [number, string]> = {
      teams_depth_chk: [400, 'team_too_deep'],
      teams_no_self_parent_chk: [400, 'team_cycle'],
      team_members_pkey: [409, 'already_member'],
      team_members_role_chk: [400, 'validation_error'],
      teams_name_chk: [400, 'validation_error'],
    };
    for (const [n, [s, c]] of Object.entries(want)) expect(constraintFor(n)).toEqual({ status: s, code: c });
    const { rows } = await pool.query(
      `SELECT c.conname FROM pg_constraint c WHERE c.conrelid IN ('teams'::regclass, 'team_members'::regclass) OR c.conname = 'events_team_fk'`,
    );
    expect(rows.length).toBeGreaterThan(8);
    for (const r of rows.filter((x) => !/_(pkey|seq_key|id_org_key)$/.test(x.conname))) {
      const info = constraintFor(r.conname);
      expect(info, r.conname).toBeDefined();
      expect(info!.status, r.conname).toBeLessThan(500);
    }
  });
  it('event object carries team_id null (B6), also on the public route', async () => {
    const w = await mkWorld(srv.baseUrl);
    const ev = await api('POST', `/api/orgs/${w.org.id}/events`, w.owner.token, { title: 'E', timezone: 'UTC', starts_at_local: '2030-01-01T10:00', ends_at_local: '2030-01-01T12:00' });
    expect(ev.body.event).toHaveProperty('team_id', null);
    expect((await api('GET', `/api/orgs/${w.org.id}/events`, w.owner.token)).body.items[0]).toHaveProperty('team_id', null);
  });
});
