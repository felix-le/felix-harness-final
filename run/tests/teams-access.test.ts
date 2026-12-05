// Role matrix for teams (twist-delta-1 groups R3, R4, R7; X73, X75). Every cell is asserted.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser, mkOrg } from './helpers/orgs.js';
import { mkApi, errIs, teamsPath, mkWorld, mkTeam, mkStaff, addTeamMember, rmTeamMember } from './helpers/teams.js';
import { coveredEventSql, ledEventSql } from '../api/src/teams/access.js';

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
const noAuth = (m: string, p: string, b?: unknown) => request(srv.baseUrl, m, p, { body: b });
type W = Awaited<ReturnType<typeof mkWorld>>;
const mkEvent = async (w: W, team: string | null) => {
  const ev = await api('POST', `/api/orgs/${w.org.id}/events`, w.owner.token, { title: 'E', timezone: 'UTC', starts_at_local: '2030-01-01T10:00', ends_at_local: '2030-01-01T12:00' });
  expect(ev.status).toBe(201);
  if (team) await pool.query(`UPDATE events SET team_id = $1 WHERE id = $2 AND org_id = $3`, [team, ev.body.event.id, w.org.id]);
  return ev.body.event.id as string;
};

describe('R3 teams routes x actors', () => {
  it('POST root: A 401, N 404, O 201, S0 / member / leads 403', async () => {
    const w = await mkWorld(srv.baseUrl);
    const p = teamsPath(w.org.id);
    errIs(await noAuth('POST', p, { name: 'r' }), 401, 'unauthenticated');
    errIs(await api('POST', p, w.outsider.token, { name: 'r' }), 404, 'not_found');
    expect((await api('POST', p, w.owner.token, { name: 'r' })).status).toBe(201);
    for (const a of [w.s0, w.sm, w.lm, w.la, w.ls]) errIs(await api('POST', p, a.token, { name: 'r' }), 403, 'forbidden');
    errIs(await api('POST', p, w.s0.token, {}), 403, 'forbidden'); // manage right before body
    errIs(await api('POST', p, w.sm.token, {}), 403, 'forbidden');
    errIs(await api('POST', p, w.lm.token, {}), 400, 'validation_error'); // a lead has manage right somewhere: body next
    errIs(await api('POST', teamsPath('org_nope'), w.owner.token, { name: 'r' }), 404, 'not_found');
  });
  it('POST child under TM: A 401, N 404, O 201, S0 / member / lead of TS 403, lead of TM or of ancestor T 201, lead of descendant only 403', async () => {
    const w = await mkWorld(srv.baseUrl);
    const p = teamsPath(w.org.id);
    const body = (n: string) => ({ name: n, parent_team_id: w.TM.id });
    errIs(await noAuth('POST', p, body('c')), 401, 'unauthenticated');
    errIs(await api('POST', p, w.outsider.token, body('c')), 404, 'not_found');
    const o = await api('POST', p, w.owner.token, body('c1'));
    expect(o.status).toBe(201);
    expect(o.body.team.parent_team_id).toBe(w.TM.id);
    for (const a of [w.s0, w.sm, w.ls]) errIs(await api('POST', p, a.token, body('c')), 403, 'forbidden');
    expect((await api('POST', p, w.lm.token, body('c2'))).status).toBe(201);
    expect((await api('POST', p, w.la.token, body('c3'))).status).toBe(201);
    const lj = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TMJ.id, lj.user.id, 'lead')).status).toBe(201);
    errIs(await api('POST', p, lj.token, body('c4')), 403, 'forbidden');
    expect((await api('POST', p, lj.token, { name: 'below', parent_team_id: w.TMJ.id })).status).toBe(201);
  });
  it('GET teams and GET members: A 401, N 404, every org member 200 (restricted included); unknown team 404', async () => {
    const w = await mkWorld(srv.baseUrl);
    for (const p of [teamsPath(w.org.id), teamsPath(w.org.id, w.TM.id, 'members')]) {
      errIs(await noAuth('GET', p), 401, 'unauthenticated');
      errIs(await api('GET', p, w.outsider.token), 404, 'not_found');
      for (const a of [w.owner, w.s0, w.sm, w.lm, w.la, w.ls]) {
        const r = await api('GET', p, a.token);
        expect(r.status).toBe(200);
        expect(Array.isArray(r.body.items)).toBe(true);
      }
    }
    errIs(await api('GET', teamsPath(w.org.id, 'team_nope', 'members'), w.owner.token), 404, 'not_found');
  });
  it('PATCH team: A 401, N 404, O 200, S0 / member / any lead (incl. parent lead) 403; unknown team 404 before 403; 403 before 400', async () => {
    const w = await mkWorld(srv.baseUrl);
    const p = teamsPath(w.org.id, w.TM.id);
    errIs(await noAuth('PATCH', p, { name: 'x' }), 401, 'unauthenticated');
    errIs(await api('PATCH', p, w.outsider.token, { name: 'x' }), 404, 'not_found');
    for (const a of [w.s0, w.sm, w.lm, w.la, w.ls]) errIs(await api('PATCH', p, a.token, { name: 'x' }), 403, 'forbidden');
    for (const a of [w.s0, w.lm]) errIs(await api('PATCH', teamsPath(w.org.id, 'team_nope'), a.token, { name: 'x' }), 404, 'not_found');
    for (const a of [w.s0, w.lm]) errIs(await api('PATCH', p, a.token, { bad: 1 }), 403, 'forbidden');
    expect((await api('PATCH', p, w.owner.token, { name: 'Music2' })).status).toBe(200);
    errIs(await api('PATCH', p, w.owner.token, { name: '' }), 400, 'validation_error');
  });
  it('DELETE team: A 401, N 404, O 204 or 409, S0 / member / any lead 403', async () => {
    const w = await mkWorld(srv.baseUrl);
    const leaf = await mkTeam(w.api, w.owner.token, w.org.id, 'leaf', w.TS.id);
    const p = teamsPath(w.org.id, leaf.id);
    errIs(await noAuth('DELETE', p), 401, 'unauthenticated');
    errIs(await api('DELETE', p, w.outsider.token), 404, 'not_found');
    for (const a of [w.s0, w.sm, w.lm, w.la, w.ls]) errIs(await api('DELETE', p, a.token), 403, 'forbidden');
    errIs(await api('DELETE', teamsPath(w.org.id, w.TS.id), w.owner.token), 409, 'team_not_empty');
    expect((await api('DELETE', p, w.owner.token)).status).toBe(204);
    for (const a of [w.s0, w.lm]) errIs(await api('DELETE', p, a.token), 404, 'not_found');
  });
  it('other-org team ids are 404 on every team route', async () => {
    const w = await mkWorld(srv.baseUrl);
    const o2 = await mkUser(srv.baseUrl);
    const { org: other } = await mkOrg(srv.baseUrl, o2.token);
    const foreign = await mkTeam(w.api, o2.token, other.id, 'F');
    const cases: Array<[string, string, unknown]> = [
      ['PATCH', '', { name: 'x' }],
      ['DELETE', '', undefined],
      ['GET', '/members', undefined],
      ['POST', '/members', { user_id: w.s0.user.id, role: 'member' }],
      ['DELETE', `/members/${w.s0.user.id}`, undefined],
    ];
    for (const [m, s, b] of cases) for (const a of [w.owner, w.lm, w.s0]) errIs(await api(m, teamsPath(w.org.id, foreign.id) + s, a.token, b), 404, 'not_found');
  });
});

describe('R4 team members x actors (order manage 403 -> user 404 -> first-team/subtree 403)', () => {
  const add = (w: W, token: string | undefined, team: string, userId: unknown, role: unknown = 'member') =>
    request(srv.baseUrl, 'POST', teamsPath(w.org.id, team, 'members'), { token, body: { user_id: userId, role } });
  const rm = (w: W, token: string | undefined, team: string, uid: string) => request(srv.baseUrl, 'DELETE', teamsPath(w.org.id, team, 'members', uid), { token });
  const GHOST = 'usr_AAAAAAAAAAAAAAAAAAAAAA';

  it('owner: any org member (in no team), lead or member 201; non-org-member and unknown 404', async () => {
    const w = await mkWorld(srv.baseUrl);
    const a = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    const b = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    expect((await add(w, w.owner.token, w.TM.id, a.user.id, 'lead')).status).toBe(201);
    expect((await add(w, w.owner.token, w.TS.id, b.user.id, 'member')).status).toBe(201);
    errIs(await add(w, w.owner.token, w.TM.id, w.outsider.user.id), 404, 'not_found');
    errIs(await add(w, w.owner.token, w.TM.id, GHOST), 404, 'not_found');
    errIs(await add(w, w.owner.token, w.TM.id, 'garbage'), 404, 'not_found');
    expect((await add(w, w.owner.token, w.TS.id, w.owner.user.id, 'member')).status).toBe(201);
  });
  it('lead adds a user in a team of own subtree: 201 (D53: lead of T, user only in TM, add to TS)', async () => {
    const w = await mkWorld(srv.baseUrl);
    const r = await add(w, w.la.token, w.TS.id, w.sm.user.id, 'member');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ team_id: w.TS.id, role: 'member' });
    expect((await add(w, w.lm.token, w.TMJ.id, w.sm.user.id, 'lead')).status).toBe(201);
  });
  it('C1: lead of TM and TS, user only in TS, add to TM -> 201 (union of subtrees); single lead of TM -> 403', async () => {
    const w = await mkWorld(srv.baseUrl);
    const both = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    for (const t of [w.TM, w.TS]) expect((await addTeamMember(w.api, w.owner.token, w.org.id, t.id, both.user.id, 'lead')).status).toBe(201);
    const onlyTS = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, onlyTS.user.id, 'member')).status).toBe(201);
    expect((await add(w, both.token, w.TM.id, onlyTS.user.id)).status).toBe(201);
    const onlyTS2 = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, onlyTS2.user.id, 'member')).status).toBe(201);
    errIs(await add(w, w.lm.token, w.TM.id, onlyTS2.user.id), 403, 'forbidden');
  });
  it('lead adds user in no team 403; sibling-only user 403; descendant lead into ancestor 403; sibling lead 403; unknown team 404', async () => {
    const w = await mkWorld(srv.baseUrl);
    const none = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    errIs(await add(w, w.lm.token, w.TM.id, none.user.id), 403, 'forbidden');
    errIs(await add(w, w.la.token, w.TS.id, none.user.id), 403, 'forbidden');
    const sib = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, sib.user.id, 'member')).status).toBe(201);
    errIs(await add(w, w.lm.token, w.TM.id, sib.user.id), 403, 'forbidden');
    const lj = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TMJ.id, lj.user.id, 'lead')).status).toBe(201);
    errIs(await add(w, lj.token, w.TM.id, w.sm.user.id), 403, 'forbidden');
    errIs(await add(w, w.ls.token, w.TM.id, w.sm.user.id), 403, 'forbidden');
    errIs(await add(w, w.ls.token, 'team_nope', w.sm.user.id), 404, 'not_found');
  });
  it('member / S0 / A / N add: 403 / 403 / 401 / 404', async () => {
    const w = await mkWorld(srv.baseUrl);
    errIs(await add(w, w.sm.token, w.TM.id, w.s0.user.id), 403, 'forbidden');
    errIs(await add(w, w.s0.token, w.TM.id, w.sm.user.id), 403, 'forbidden');
    errIs(await add(w, undefined, w.TM.id, w.s0.user.id), 401, 'unauthenticated');
    errIs(await add(w, w.outsider.token, w.TM.id, w.s0.user.id), 404, 'not_found');
  });
  it('X75 order: no manage right + non-member -> 403; manager + non-member / unknown -> 404; manager + user in no team -> 403; body 400 after 403', async () => {
    const w = await mkWorld(srv.baseUrl);
    errIs(await add(w, w.s0.token, w.TM.id, w.outsider.user.id), 403, 'forbidden');
    errIs(await add(w, w.sm.token, w.TM.id, GHOST), 403, 'forbidden');
    errIs(await add(w, w.ls.token, w.TM.id, w.outsider.user.id), 403, 'forbidden');
    errIs(await add(w, w.lm.token, w.TM.id, w.outsider.user.id), 404, 'not_found');
    errIs(await add(w, w.lm.token, w.TM.id, GHOST), 404, 'not_found');
    const none = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    errIs(await add(w, w.lm.token, w.TM.id, none.user.id), 403, 'forbidden');
    errIs(await add(w, w.s0.token, w.TM.id, undefined, 'admin'), 403, 'forbidden');
    errIs(await add(w, w.lm.token, w.TM.id, undefined, 'admin'), 400, 'validation_error');
    errIs(await add(w, w.lm.token, w.TM.id, w.sm.user.id, 'admin'), 400, 'validation_error');
    errIs(await add(w, w.lm.token, w.TM.id, w.sm.user.id, null), 400, 'validation_error');
    errIs(await request(srv.baseUrl, 'POST', teamsPath(w.org.id, w.TM.id, 'members'), { token: w.lm.token, body: '{bad' }), 400, 'validation_error');
  });
  it('already in team, any role: 409 after 403 and 404', async () => {
    const w = await mkWorld(srv.baseUrl);
    errIs(await add(w, w.lm.token, w.TM.id, w.sm.user.id, 'lead'), 409, 'already_member');
    errIs(await add(w, w.owner.token, w.TM.id, w.sm.user.id, 'member'), 409, 'already_member');
    errIs(await add(w, w.sm.token, w.TM.id, w.sm.user.id, 'member'), 403, 'forbidden');
  });
  it('remove: owner non-last 204; owner last 204; lead with other team 204; lead last 403; self last 403 / non-last 204; ancestor lead removes in subtree', async () => {
    const w = await mkWorld(srv.baseUrl);
    const u = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    for (const t of [w.TM, w.TS]) expect((await addTeamMember(w.api, w.owner.token, w.org.id, t.id, u.user.id, 'member')).status).toBe(201);
    expect((await rm(w, w.owner.token, w.TS.id, u.user.id)).status).toBe(204);
    errIs(await rm(w, w.lm.token, w.TM.id, u.user.id), 403, 'forbidden');
    expect((await rm(w, w.owner.token, w.TM.id, u.user.id)).status).toBe(204);
    expect((await pool.query(`SELECT 1 FROM team_members WHERE user_id = $1`, [u.user.id])).rowCount).toBe(0);
    const v = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    for (const t of [w.TM, w.TS]) expect((await addTeamMember(w.api, w.owner.token, w.org.id, t.id, v.user.id, 'member')).status).toBe(201);
    expect((await rm(w, w.lm.token, w.TM.id, v.user.id)).status).toBe(204);
    errIs(await rm(w, w.ls.token, w.TS.id, v.user.id), 403, 'forbidden');
    const x = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    for (const t of [w.TMJ, w.TS]) expect((await addTeamMember(w.api, w.owner.token, w.org.id, t.id, x.user.id, 'lead')).status).toBe(201);
    expect((await rm(w, w.la.token, w.TMJ.id, x.user.id)).status).toBe(204);
    errIs(await rm(w, w.lm.token, w.TM.id, w.lm.user.id), 403, 'forbidden');
    expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, w.lm.user.id, 'member')).status).toBe(201);
    expect((await rm(w, w.lm.token, w.TM.id, w.lm.user.id)).status).toBe(204);
  });
  it('remove: not in team 404; lead outside subtree 403; member / S0 403; A 401; N 404; manage before 404 for no manage right', async () => {
    const w = await mkWorld(srv.baseUrl);
    errIs(await rm(w, w.owner.token, w.TS.id, w.sm.user.id), 404, 'not_found');
    errIs(await rm(w, w.lm.token, w.TM.id, w.s0.user.id), 404, 'not_found');
    errIs(await rm(w, w.lm.token, w.TM.id, 'garbage'), 404, 'not_found');
    errIs(await rm(w, w.lm.token, w.TM.id, w.outsider.user.id), 404, 'not_found');
    errIs(await rm(w, w.ls.token, w.TM.id, w.sm.user.id), 403, 'forbidden');
    errIs(await rm(w, w.sm.token, w.TM.id, w.sm.user.id), 403, 'forbidden');
    errIs(await rm(w, w.s0.token, w.TM.id, w.sm.user.id), 403, 'forbidden');
    errIs(await rm(w, undefined, w.TM.id, w.sm.user.id), 401, 'unauthenticated');
    errIs(await rm(w, w.outsider.token, w.TM.id, w.sm.user.id), 404, 'not_found');
    errIs(await rm(w, w.s0.token, w.TM.id, w.s0.user.id), 403, 'forbidden');
  });
  it('GET members: org member 200, N 404, A 401; org member removal 204 deletes team rows', async () => {
    const w = await mkWorld(srv.baseUrl);
    const p = teamsPath(w.org.id, w.TM.id, 'members');
    expect((await api('GET', p, w.s0.token)).status).toBe(200);
    errIs(await api('GET', p, w.outsider.token), 404, 'not_found');
    errIs(await noAuth('GET', p), 401, 'unauthenticated');
    expect((await api('DELETE', `/api/orgs/${w.org.id}/members/${w.lm.user.id}`, w.owner.token)).status).toBe(204);
    expect((await api('GET', p, w.owner.token)).body.items.map((i: any) => i.user.id)).toEqual([w.sm.user.id]);
  });
});

describe('R7 rule 3 and owner unaffected; X73', () => {
  it('X73 owner removes last team: user is covered like S0 at once; lead 403; staff promoted to owner passes at once', async () => {
    const w = await mkWorld(srv.baseUrl);
    const evTS = await mkEvent(w, w.TS.id);
    const covers = async (uid: string) => (await pool.query(`SELECT ${coveredEventSql('e', '$1', '$2')} AS c FROM events e WHERE e.id = $3`, [w.org.id, uid, evTS])).rows[0].c;
    expect(await covers(w.sm.user.id)).toBe(false); // member of TM only: TS event invisible
    expect((await rmTeamMember(w.api, w.owner.token, w.org.id, w.TM.id, w.sm.user.id)).status).toBe(204);
    expect(await covers(w.sm.user.id)).toBe(true); // rule 3 again, same session
    errIs(await rmTeamMember(w.api, w.lm.token, w.org.id, w.TM.id, w.lm.user.id), 403, 'forbidden');
    expect((await api('PATCH', `/api/orgs/${w.org.id}/members/${w.lm.user.id}`, w.owner.token, { role: 'owner' })).status).toBe(200);
    expect((await rmTeamMember(w.api, w.lm.token, w.org.id, w.TM.id, w.lm.user.id)).status).toBe(204);
    expect((await api('POST', teamsPath(w.org.id), w.lm.token, { name: 'ownerRoot' })).status).toBe(201);
  });
  it('R7 owner in teams = owner in none; demote -> team rules from next request; org removal 404', async () => {
    const w = await mkWorld(srv.baseUrl);
    const o2 = await mkStaff(srv.baseUrl, w.owner.token, w.org.id);
    expect((await api('PATCH', `/api/orgs/${w.org.id}/members/${o2.user.id}`, w.owner.token, { role: 'owner' })).status).toBe(200);
    expect((await addTeamMember(w.api, w.owner.token, w.org.id, w.TS.id, o2.user.id, 'member')).status).toBe(201);
    expect((await api('POST', teamsPath(w.org.id), o2.token, { name: 'rootByOwnerInTeam' })).status).toBe(201);
    expect((await api('PATCH', teamsPath(w.org.id, w.TM.id), o2.token, { name: 'Renamed' })).status).toBe(200);
    expect((await rmTeamMember(w.api, o2.token, w.org.id, w.TS.id, o2.user.id)).status).toBe(204);
    expect((await addTeamMember(w.api, o2.token, w.org.id, w.TS.id, o2.user.id, 'lead')).status).toBe(201);
    expect((await api('PATCH', `/api/orgs/${w.org.id}/members/${o2.user.id}`, w.owner.token, { role: 'staff' })).status).toBe(200);
    errIs(await api('POST', teamsPath(w.org.id), o2.token, { name: 'r' }), 403, 'forbidden');
    errIs(await api('PATCH', teamsPath(w.org.id, w.TM.id), o2.token, { name: 'x' }), 403, 'forbidden');
    errIs(await rmTeamMember(w.api, o2.token, w.org.id, w.TS.id, o2.user.id), 403, 'forbidden');
    expect((await api('DELETE', `/api/orgs/${w.org.id}/members/${o2.user.id}`, w.owner.token)).status).toBe(204);
    errIs(await api('GET', teamsPath(w.org.id), o2.token), 404, 'not_found');
  });
  it('coveredEventSql / ledEventSql against events.team_id: no team covers all; in team covers subtree and NULL; never up or sideways', async () => {
    const w = await mkWorld(srv.baseUrl);
    const E = { none: await mkEvent(w, null), T: await mkEvent(w, w.T.id), TM: await mkEvent(w, w.TM.id), TS: await mkEvent(w, w.TS.id), TMJ: await mkEvent(w, w.TMJ.id) };
    const cov = async (uid: string) =>
      Object.fromEntries(
        (await pool.query(`SELECT e.id, ${coveredEventSql('e', '$1', '$2')} AS c, ${ledEventSql('e', '$1', '$2')} AS l FROM events e WHERE e.org_id = $1`, [w.org.id, uid])).rows.map((r) => [r.id, [r.c, r.l]]),
      );
    const row = (m: Record<string, boolean[]>) => [m[E.none], m[E.T], m[E.TM], m[E.TS], m[E.TMJ]];
    expect(row(await cov(w.s0.user.id))).toEqual([[true, false], [true, false], [true, false], [true, false], [true, false]]);
    expect(row(await cov(w.sm.user.id))).toEqual([[true, false], [false, false], [true, false], [false, false], [true, false]]);
    expect(row(await cov(w.lm.user.id))).toEqual([[true, false], [false, false], [true, true], [false, false], [true, true]]);
    expect(row(await cov(w.la.user.id))).toEqual([[true, false], [true, true], [true, true], [true, true], [true, true]]);
    expect(row(await cov(w.ls.user.id))).toEqual([[true, false], [false, false], [false, false], [true, true], [false, false]]);
    const other = await mkUser(srv.baseUrl);
    const o2 = await mkOrg(srv.baseUrl, other.token);
    expect((await pool.query(`SELECT ${coveredEventSql('e', '$1', '$2')} AS c FROM events e WHERE e.id = $3`, [o2.org.id, w.sm.user.id, E.TM])).rows[0].c).toBe(true); // no team in that org
  });
});
