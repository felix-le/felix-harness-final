// J17a: events x teams role matrix (twist-delta-1 R1 routes 1-3, R2 events list, R5 create/move, X77 event half, X78, X79).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, request, type TestServer } from './helpers/http.js';
import { setupDb, closeDb, pool } from './helpers/db.js';
import { mkUser } from './helpers/orgs.js';
import { mkApi, errIs, teamsPath, mkWorld, mkTeam, mkStaff, addTeamMember } from './helpers/teams.js';
import { mkTicketType } from './helpers/events.js';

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
const body = (over: Record<string, unknown> = {}) => ({ title: 'E', timezone: 'UTC', starts_at_local: '2030-01-01T10:00', ends_at_local: '2030-01-01T12:00', ...over });

/** World + extra actors: sp member of T, sd member of TMJ, sn member of TS, ld lead of TMJ, lb lead of TM and TS. */
async function world() {
  const w = await mkWorld(srv.baseUrl);
  const [sp, sd, sn, ld, lb] = [await mkStaff(srv.baseUrl, w.owner.token, w.org.id), await mkStaff(srv.baseUrl, w.owner.token, w.org.id), await mkStaff(srv.baseUrl, w.owner.token, w.org.id), await mkStaff(srv.baseUrl, w.owner.token, w.org.id), await mkStaff(srv.baseUrl, w.owner.token, w.org.id)];
  for (const [t, u, r] of [[w.T, sp, 'member'], [w.TMJ, sd, 'member'], [w.TS, sn, 'member'], [w.TMJ, ld, 'lead'], [w.TM, lb, 'lead'], [w.TS, lb, 'lead']] as const) {
    expect((await addTeamMember(w.api, w.owner.token, w.org.id, t.id, u.user.id, r)).status).toBe(201);
  }
  const mk = async (team: string | null) => {
    const r = await api('POST', `/api/orgs/${w.org.id}/events`, w.owner.token, body(team ? { team_id: team } : {}));
    expect(r.status).toBe(201);
    return r.body.event.id as string;
  };
  return { ...w, sp, sd, sn, ld, lb, mk };
}
type W = Awaited<ReturnType<typeof world>>;
const base = (w: W, e: string) => `/api/orgs/${w.org.id}/events/${e}`;
const visible = (w: W) => ({ O: w.owner, S0: w.s0, Sc: w.sm, Sp: w.sp, L: w.lm, La: w.la });
const invisible = (w: W) => ({ Sd: w.sd, Sn: w.sn, Ls: w.ls, Ld: w.ld });

describe('R1 routes 1-3 x actors', () => {
  it('GET event', async () => {
    const w = await world();
    const e = await w.mk(w.TM.id);
    errIs(await noAuth('GET', base(w, e)), 401, 'unauthenticated');
    errIs(await api('GET', base(w, e), w.outsider.token), 404, 'not_found');
    for (const [k, a] of Object.entries(visible(w))) {
      const r = await api('GET', base(w, e), a.token);
      expect([k, r.status]).toEqual([k, 200]);
      expect(r.body.event.team_id).toBe(w.TM.id);
    }
    for (const [k, a] of Object.entries(invisible(w))) {
      const r = await api('GET', base(w, e), a.token);
      expect([k, r.status, r.body.error.code]).toEqual([k, 404, 'not_found']);
    }
  });
  it('PATCH event (non-team fields), 404 before 403 and 400', async () => {
    const w = await world();
    const e = await w.mk(w.TM.id);
    errIs(await noAuth('PATCH', base(w, e), { title: 'x' }), 401, 'unauthenticated');
    errIs(await api('PATCH', base(w, e), w.outsider.token, { title: 'x' }), 404, 'not_found');
    for (const [k, a] of Object.entries(visible(w))) {
      const r = await api('PATCH', base(w, e), a.token, { title: `t-${k}` });
      expect([k, r.status]).toEqual([k, 200]);
      expect(r.body.event.title).toBe(`t-${k}`);
    }
    for (const [k, a] of Object.entries(invisible(w))) {
      for (const b of [{ title: 'x' }, { title: '' }, { team_id: w.TS.id }]) {
        const r = await api('PATCH', base(w, e), a.token, b);
        expect([k, r.status, r.body.error.code]).toEqual([k, 404, 'not_found']);
      }
    }
    errIs(await api('PATCH', base(w, e), w.sm.token, { title: '' }), 400, 'validation_error');
  });
  it('POST publish', async () => {
    const w = await world();
    const e = await w.mk(w.TM.id);
    expect((await mkTicketType(srv.baseUrl, w.owner.token, w.org.id, e)).res.status).toBe(201);
    errIs(await noAuth('POST', `${base(w, e)}/publish`), 401, 'unauthenticated');
    errIs(await api('POST', `${base(w, e)}/publish`, w.outsider.token), 404, 'not_found');
    for (const [k, a] of Object.entries(invisible(w))) {
      const r = await api('POST', `${base(w, e)}/publish`, a.token);
      expect([k, r.status]).toEqual([k, 404]);
    }
    expect((await api('GET', base(w, e), w.owner.token)).body.event.status).toBe('draft');
    for (const [k, a] of Object.entries(visible(w))) {
      const r = await api('POST', `${base(w, e)}/publish`, a.token);
      expect([k, r.status]).toEqual([k, 200]);
    }
    // each visible actor can publish a fresh event too
    const e2 = await w.mk(w.TM.id);
    await mkTicketType(srv.baseUrl, w.owner.token, w.org.id, e2);
    expect((await api('POST', `${base(w, e2)}/publish`, w.lm.token)).status).toBe(200);
  });
  it('E0 (no team): owner, S0, restricted staff and all leads succeed', async () => {
    const w = await world();
    const e = await w.mk(null);
    for (const a of [w.owner, w.s0, w.sm, w.sp, w.sd, w.sn, w.lm, w.la, w.ls, w.ld]) {
      expect((await api('GET', base(w, e), a.token)).status).toBe(200);
      expect((await api('PATCH', base(w, e), a.token, { title: 'z' })).status).toBe(200);
    }
  });
});

describe('R2 events list filtered', () => {
  it('restricted staff see covered + no-team only; owner and S0 see all; cursors valid; empty 200', async () => {
    const w = await world();
    const e0 = await w.mk(null), eT = await w.mk(w.T.id), eM = await w.mk(w.TM.id), eS = await w.mk(w.TS.id), eJ = await w.mk(w.TMJ.id);
    const list = async (t: string) => {
      const ids: string[] = [];
      let cur: string | undefined;
      for (let i = 0; i < 10; i++) {
        const r = await api('GET', `/api/orgs/${w.org.id}/events?limit=1${cur ? `&cursor=${cur}` : ''}`, t);
        expect(r.status).toBe(200);
        ids.push(...r.body.items.map((x: any) => x.id));
        cur = r.body.next_cursor ?? undefined;
        if (!cur) break;
      }
      return ids.sort();
    };
    const all = [e0, eT, eM, eS, eJ].sort();
    expect(await list(w.owner.token)).toEqual(all);
    expect(await list(w.s0.token)).toEqual(all);
    expect(await list(w.sm.token)).toEqual([e0, eM, eJ].sort()); // member of TM covers TM and TMJ
    expect(await list(w.sp.token)).toEqual(all); // member of T covers whole subtree
    expect(await list(w.sd.token)).toEqual([e0, eJ].sort());
    expect(await list(w.ls.token)).toEqual([e0, eS].sort());
    expect(await list(w.ld.token)).toEqual([e0, eJ].sort());
    const empty = await mkWorld(srv.baseUrl);
    const r = await api('GET', `/api/orgs/${empty.org.id}/events`, empty.sm.token);
    expect(r.status).toBe(200);
    expect(r.body.items).toEqual([]);
    errIs(await noAuth('GET', `/api/orgs/${w.org.id}/events`), 401, 'unauthenticated');
    errIs(await api('GET', `/api/orgs/${w.org.id}/events`, w.outsider.token), 404, 'not_found');
  });
  it('public get/list show team_id for everyone', async () => {
    const w = await world();
    const e = await w.mk(w.TM.id);
    await mkTicketType(srv.baseUrl, w.owner.token, w.org.id, e);
    expect((await api('POST', `${base(w, e)}/publish`, w.owner.token)).status).toBe(200);
    const g = await noAuth('GET', `/api/events/${e}`);
    expect(g.status).toBe(200);
    expect(g.body.event.team_id).toBe(w.TM.id);
    const l = await noAuth('GET', `/api/events?org=${w.org.slug}&limit=100`);
    expect(l.body.items.find((x: any) => x.id === e)?.team_id).toBe(w.TM.id);
  });
});

describe('R5 / X79 event team_id on create', () => {
  const create = (w: W, t: string, team: unknown) => api('POST', `/api/orgs/${w.org.id}/events`, t, body({ team_id: team }));
  it('owner: any team or null; S0: any team and null', async () => {
    const w = await world();
    for (const a of [w.owner, w.s0]) {
      for (const t of [w.T.id, w.TM.id, w.TS.id, null]) {
        const r = await create(w, a.token, t);
        expect([r.status, r.body.event?.team_id]).toEqual([201, t]);
      }
    }
  });
  it('Sc/Sp: covered or null 201, else 403', async () => {
    const w = await world();
    expect((await create(w, w.sm.token, w.TM.id)).status).toBe(201);
    expect((await create(w, w.sm.token, w.TMJ.id)).status).toBe(201);
    expect((await create(w, w.sm.token, null)).status).toBe(201);
    errIs(await create(w, w.sm.token, w.TS.id), 403, 'forbidden');
    errIs(await create(w, w.sm.token, w.T.id), 403, 'forbidden');
    for (const t of [w.T.id, w.TM.id, w.TS.id, w.TMJ.id, null]) expect((await create(w, w.sp.token, t)).status).toBe(201);
  });
  it('leads: L covered 201 uncovered 403; La subtree 201; Ls TS only; lead of both', async () => {
    const w = await world();
    expect((await create(w, w.lm.token, w.TM.id)).status).toBe(201);
    errIs(await create(w, w.lm.token, w.TS.id), 403, 'forbidden');
    for (const t of [w.T.id, w.TM.id, w.TS.id, w.TMJ.id]) expect((await create(w, w.la.token, t)).status).toBe(201);
    errIs(await create(w, w.ls.token, w.TM.id), 403, 'forbidden');
    expect((await create(w, w.ls.token, w.TS.id)).status).toBe(201);
    expect((await create(w, w.lb.token, w.TM.id)).status).toBe(201);
    expect((await create(w, w.lb.token, w.TS.id)).status).toBe(201);
  });
  it('order: 401, org 404, team 404 (other org / unknown / malformed) before 403 before 400; same-org staff 404 first', async () => {
    const w = await world();
    const w2 = await mkWorld(srv.baseUrl);
    errIs(await noAuth('POST', `/api/orgs/${w.org.id}/events`, body()), 401, 'unauthenticated');
    errIs(await create(w, w.outsider.token, w.TM.id), 404, 'not_found');
    for (const bad of [w2.TM.id, 'team_nope', 'x']) {
      for (const a of [w.owner, w.s0, w.sm, w.ls]) errIs(await create(w, a.token, bad), 404, 'not_found');
    }
    errIs(await api('POST', `/api/orgs/${w.org.id}/events`, w.sm.token, { team_id: w.TS.id }), 403, 'forbidden'); // 403 before 400
    errIs(await api('POST', `/api/orgs/${w.org.id}/events`, w.sm.token, { team_id: w.TM.id }), 400, 'validation_error');
    errIs(await create(w, w.owner.token, 5), 400, 'validation_error');
  });
});

describe('R5 / X78 move event', () => {
  const move = (w: W, t: string, e: string, team: unknown) => api('PATCH', base(w, e), t, { team_id: team });
  it('owner: any move, to null, same value 200', async () => {
    const w = await world();
    const e = await w.mk(w.TM.id);
    for (const t of [w.TS.id, null, w.TMJ.id, w.TMJ.id]) {
      const r = await move(w, w.owner.token, e, t);
      expect([r.status, r.body.event?.team_id]).toEqual([200, t]);
    }
  });
  it('L: TM -> TMJ 200 (M6); TM -> TS 403; to null 403', async () => {
    const w = await world();
    const e = await w.mk(w.TM.id);
    errIs(await move(w, w.lm.token, e, w.TS.id), 403, 'forbidden');
    errIs(await move(w, w.lm.token, e, null), 403, 'forbidden');
    expect((await move(w, w.lm.token, e, w.TM.id)).status).toBe(200); // same value
    expect((await move(w, w.lm.token, e, w.TMJ.id)).status).toBe(200);
    expect((await api('GET', base(w, e), w.owner.token)).body.event.team_id).toBe(w.TMJ.id);
  });
  it('La: TM -> TS 200, TS -> TMJ 200, to null 403', async () => {
    const w = await world();
    const e = await w.mk(w.TM.id);
    expect((await move(w, w.la.token, e, w.TS.id)).status).toBe(200);
    expect((await move(w, w.la.token, e, w.TMJ.id)).status).toBe(200);
    errIs(await move(w, w.la.token, e, null), 403, 'forbidden');
  });
  it('lead of both TM and TS: TM -> TS 200, to null 403', async () => {
    const w = await world();
    const e = await w.mk(w.TM.id);
    expect((await move(w, w.lb.token, e, w.TS.id)).status).toBe(200);
    errIs(await move(w, w.lb.token, e, null), 403, 'forbidden');
  });
  it('lead of new team only (visible via no-team event): E0 -> TS 403; lead of current only 403', async () => {
    const w = await world();
    const e0 = await w.mk(null);
    errIs(await move(w, w.ls.token, e0, w.TS.id), 403, 'forbidden');
    errIs(await move(w, w.la.token, e0, w.TS.id), 403, 'forbidden'); // E0 has no current team to lead
    const eS = await w.mk(w.TS.id);
    errIs(await move(w, w.ls.token, eS, w.TM.id), 403, 'forbidden'); // leads current only
    const eM = await w.mk(w.TM.id);
    errIs(await move(w, w.ls.token, eM, w.TS.id), 404, 'not_found'); // leads new only, cannot see
  });
  it('staff members 403 (visible), invisible 404, other org team 404, unknown 404, A 401, N 404', async () => {
    const w = await world();
    const w2 = await mkWorld(srv.baseUrl);
    const e = await w.mk(w.TM.id);
    for (const a of [w.s0, w.sm, w.sp]) {
      for (const t of [w.TS.id, w.TMJ.id, null]) errIs(await move(w, a.token, e, t), 403, 'forbidden');
      expect((await move(w, a.token, e, w.TM.id)).status).toBe(200); // same value no-op
    }
    for (const a of [w.sd, w.sn, w.ls, w.ld]) errIs(await move(w, a.token, e, w.TS.id), 404, 'not_found');
    for (const a of [w.owner, w.lm, w.sm, w.s0]) {
      errIs(await move(w, a.token, e, w2.TM.id), 404, 'not_found');
      errIs(await move(w, a.token, e, 'team_nope'), 404, 'not_found');
    }
    errIs(await noAuth('PATCH', base(w, e), { team_id: null }), 401, 'unauthenticated');
    errIs(await move(w, w.outsider.token, e, null), 404, 'not_found');
    errIs(await move(w, w.owner.token, e, 7), 400, 'validation_error');
    expect((await api('GET', base(w, e), w.owner.token)).body.event.team_id).toBe(w.TM.id);
  });
  it('concurrent moves of one event by owner and lead end in a valid final state', async () => {
    const w = await world();
    const e = await w.mk(w.TM.id);
    const rs = await Promise.all([move(w, w.owner.token, e, w.TS.id), move(w, w.la.token, e, w.TMJ.id), move(w, w.lm.token, e, w.TMJ.id), move(w, w.owner.token, e, w.TM.id)]);
    for (const r of rs) expect([200, 403, 404]).toContain(r.status);
    const fin = (await api('GET', base(w, e), w.owner.token)).body.event.team_id;
    expect([w.TM.id, w.TS.id, w.TMJ.id]).toContain(fin);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM events e WHERE e.id = $1 AND (e.team_id IS NULL OR EXISTS (SELECT 1 FROM teams t WHERE t.id = e.team_id AND t.org_id = e.org_id))`, [e]);
    expect(rows[0].n).toBe(1);
  });
});

describe('X77 event-create half: create into team vs team delete, no orphan', () => {
  it('either event exists and delete 409, or delete 204 and create 404', async () => {
    for (let i = 0; i < 6; i++) {
      const w = await world();
      const team = await mkTeam(w.api, w.owner.token, w.org.id, `Tmp${i}`);
      const [c, d] = await Promise.all([
        api('POST', `/api/orgs/${w.org.id}/events`, w.owner.token, body({ team_id: team.id })),
        api('DELETE', teamsPath(w.org.id, team.id), w.owner.token),
      ]);
      if (c.status === 201) errIs(d, 409, 'team_not_empty');
      else { expect(c.status).toBe(404); expect(d.status).toBe(204); }
      const { rows } = await pool.query(`SELECT count(*)::int AS n FROM events e WHERE e.org_id = $1 AND e.team_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.id = e.team_id)`, [w.org.id]);
      expect(rows[0].n).toBe(0);
    }
  });
});
void mkUser;
