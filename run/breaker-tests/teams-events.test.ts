// J17a: event x team role matrix built from Addendum A (work/twist-1.md).
import { describe, it, expect } from "vitest";
import { api, uniqueEmail, parallel } from "./helpers.ts";

const PW = "secret12345";
type U = { token: string; id: string };
const user = async (): Promise<U> => { const r = await api("POST", "/api/auth/register", { email: uniqueEmail("te"), password: PW, name: "T" }); return { token: r.body.token, id: r.body.user.id }; };
const slug = () => "s-" + Math.random().toString(36).slice(2, 12);
const EV = (title: string, team_id?: string | null) => ({ title, timezone: "UTC", starts_at_local: "2031-05-01T10:00", ends_at_local: "2031-05-01T12:00", ...(team_id === undefined ? {} : { team_id }) });

async function world() {
  const O = await user();
  const org = (await api("POST", "/api/orgs", { name: "O", slug: slug() }, { token: O.token })).body.org.id as string;
  const base = `/api/orgs/${org}`;
  const staff = async () => { const u = await user(); const r = await api("POST", `${base}/members`, { email: (await api("GET", "/api/me", undefined, { token: u.token })).body.user.email, role: "staff" }, { token: O.token }); expect(r.status).toBe(201); return u; };
  const team = async (name: string, parent?: string) => { const r = await api("POST", `${base}/teams`, parent ? { name, parent_team_id: parent } : { name }, { token: O.token }); expect(r.status, r.text).toBe(201); return r.body.team.id as string; };
  const put = async (t: string, u: U, role: string) => expect((await api("POST", `${base}/teams/${t}/members`, { user_id: u.id, role }, { token: O.token })).status).toBe(201);
  const T = await team("Toronto"), Mu = await team("Music", T), Ja = await team("Jazz", Mu), Sp = await team("Sports", T);
  const S0 = await staff(), Mm = await staff(), Lm = await staff(), Lt = await staff(), Ls = await staff(), Mj = await staff(), N = await user();
  await put(Mu, Mm, "member"); await put(Mu, Lm, "lead"); await put(T, Lt, "lead"); await put(Sp, Ls, "lead"); await put(Ja, Mj, "member");
  const mk = async (title: string, t: string | null) => { const r = await api("POST", `${base}/events`, EV(title, t), { token: O.token }); expect(r.status, r.text).toBe(201); expect(r.body.event.team_id).toBe(t); return r.body.event.id as string; };
  const ev = { E0: await mk("e0", null), ET: await mk("eT", T), EMu: await mk("eMu", Mu), EJa: await mk("eJa", Ja), ESp: await mk("eSp", Sp) };
  return { O, org, base, T, Mu, Ja, Sp, S0, Mm, Lm, Lt, Ls, Mj, N, ev, staff, team, put };
}
const ALL = ["E0", "ET", "EMu", "EJa", "ESp"];
const cover: Record<string, string[]> = {
  O: ALL, S0: ALL, Mm: ["E0", "EMu", "EJa"], Lm: ["E0", "EMu", "EJa"], Lt: ALL, Ls: ["E0", "ESp"], Mj: ["E0", "EJa"], N: [],
};

describe("events x actors", () => {
  it("GET / PATCH / publish exact status per actor x event; list filtered", async () => {
    const w = await world();
    const bad: string[] = [];
    for (const [a, covered] of Object.entries(cover)) {
      const tok = (w as any)[a].token;
      for (const [k, id] of Object.entries(w.ev)) {
        const ok = covered.includes(k);
        const g = await api("GET", `${w.base}/events/${id}`, undefined, { token: tok });
        if (g.status !== (ok ? 200 : 404)) bad.push(`GET ${a} ${k} ${g.status}`);
        const p = await api("PATCH", `${w.base}/events/${id}`, { description: "d-" + a }, { token: tok });
        if (p.status !== (ok ? 200 : 404)) bad.push(`PATCH ${a} ${k} ${p.status}`);
        const pu = await api("POST", `${w.base}/events/${id}/publish`, undefined, { token: tok });
        // no ticket types: covered -> 409 no_ticket_types, uncovered -> 404
        if (pu.status !== (ok ? 409 : 404)) bad.push(`PUBLISH ${a} ${k} ${pu.status}`);
        if (!ok && pu.status === 404 && g.status === 404) { /* never 403 */ }
      }
      const l = await api("GET", `${w.base}/events?limit=100`, undefined, { token: tok });
      if (a === "N") { if (l.status !== 404) bad.push(`LIST N ${l.status}`); continue; }
      const ids = l.body.items.map((e: any) => e.id).sort();
      const want = covered.map((k) => (w.ev as any)[k]).sort();
      if (JSON.stringify(ids) !== JSON.stringify(want)) bad.push(`LIST ${a} got ${ids.length} want ${want.length}`);
      // cursor pagination, limit 1
      const seen: string[] = []; let cur: string | undefined;
      for (let i = 0; i < 10; i++) {
        const r = await api("GET", `${w.base}/events?limit=1${cur ? "&cursor=" + encodeURIComponent(cur) : ""}`, undefined, { token: tok });
        if (r.status !== 200) { bad.push(`CUR ${a} ${r.status}`); break; }
        seen.push(...r.body.items.map((e: any) => e.id)); cur = r.body.next_cursor; if (!cur) break;
      }
      if (JSON.stringify(seen.sort()) !== JSON.stringify(want)) bad.push(`CURSOR ${a} got ${seen.length} want ${want.length}`);
    }
    for (const id of Object.values(w.ev)) { expect((await api("GET", `${w.base}/events/${id}`)).status).toBe(401); expect((await api("PATCH", `${w.base}/events/${id}`, { description: "x" })).status).toBe(401); }
    expect((await api("GET", `${w.base}/events`)).status).toBe(401);
    expect(bad).toEqual([]);
  });

  it("create: team_id rules", async () => {
    const w = await world();
    const c = (u: U, t: string | null | undefined) => api("POST", `${w.base}/events`, EV("c", t), { token: u.token });
    const ghost = "team_AAAAAAAAAAAAAAAAAAAAAA";
    const o2 = await user(); const org2 = (await api("POST", "/api/orgs", { name: "O2", slug: slug() }, { token: o2.token })).body.org.id;
    const foreign = (await api("POST", `/api/orgs/${org2}/teams`, { name: "F" }, { token: o2.token })).body.team.id;
    const exp: [string, U, string | null | undefined, number][] = [];
    for (const t of [null, undefined, w.T, w.Mu, w.Ja, w.Sp]) exp.push(["O", w.O, t, 201], ["S0", w.S0, t, 201]);
    exp.push(["Mm", w.Mm, null, 201], ["Mm", w.Mm, w.Mu, 201], ["Mm", w.Mm, w.Ja, 201], ["Mm", w.Mm, w.T, 403], ["Mm", w.Mm, w.Sp, 403],
      ["Lm", w.Lm, w.Mu, 201], ["Lm", w.Lm, w.T, 403], ["Lt", w.Lt, w.Sp, 201], ["Lt", w.Lt, w.Ja, 201], ["Ls", w.Ls, w.Mu, 403], ["Ls", w.Ls, w.Sp, 201], ["Mj", w.Mj, w.Mu, 403], ["Mj", w.Mj, w.Ja, 201]);
    for (const u of [w.O, w.S0, w.Mm, w.Lt]) exp.push(["x", u, ghost, 404], ["x", u, foreign, 404]);
    const bad: string[] = [];
    for (const [n, u, t, s] of exp) { const r = await c(u, t); if (r.status !== s) bad.push(`${n} team=${t} got ${r.status} want ${s} ${r.text.slice(0, 80)}`); }
    expect((await c(w.N, w.Mu)).status).toBe(404);
    expect((await api("POST", `${w.base}/events`, EV("c", 5 as any), { token: w.O.token })).status).toBe(400);
    expect(bad).toEqual([]);
  });

  it("move team_id", async () => {
    const w = await world();
    const mv = (u: U, id: string, t: string | null) => api("PATCH", `${w.base}/events/${id}`, { team_id: t }, { token: u.token });
    const fresh = async (t: string | null) => (await api("POST", `${w.base}/events`, EV("m", t), { token: w.O.token })).body.event.id as string;
    const bad: string[] = [];
    const chk = async (n: string, r: any, s: number, team?: string | null) => { if (r.status !== s) bad.push(`${n} got ${r.status} want ${s} ${r.text.slice(0, 80)}`); else if (s === 200 && team !== undefined && r.body.event.team_id !== team) bad.push(`${n} team_id ${r.body.event.team_id}`); };
    // owner any
    const e1 = await fresh(w.Mu);
    await chk("O->Sp", await mv(w.O, e1, w.Sp), 200, w.Sp); await chk("O->null", await mv(w.O, e1, null), 200, null); await chk("O->T", await mv(w.O, e1, w.T), 200, w.T);
    // Lt leads both current and new
    const e2 = await fresh(w.Mu);
    await chk("Lt Mu->Sp", await mv(w.Lt, e2, w.Sp), 200, w.Sp);
    await chk("Lt Sp->null", await mv(w.Lt, e2, null), 403);
    // Lm leads Mu only
    const e3 = await fresh(w.Mu);
    await chk("Lm Mu->Ja", await mv(w.Lm, e3, w.Ja), 200, w.Ja);
    await chk("Lm Ja->Mu", await mv(w.Lm, e3, w.Mu), 200, w.Mu);
    await chk("Lm Mu->Sp", await mv(w.Lm, e3, w.Sp), 403);
    await chk("Lm Mu->T", await mv(w.Lm, e3, w.T), 403);
    await chk("Lm Mu->null", await mv(w.Lm, e3, null), 403);
    // Ls leads new (Sp) but not current (Mu): cannot even see -> 404
    await chk("Ls Mu->Sp (invisible)", await mv(w.Ls, e3, w.Sp), 404);
    // lead of new but not current, visible: Lt moves? Lt leads all. use Lm on event in Mu->  covered by above. Lm: current Ja (lead via subtree), new Mu ok.
    // member
    await chk("Mm Mu->Ja", await mv(w.Mm, e3, w.Ja), 403);
    await chk("Mm Mu->null", await mv(w.Mm, e3, null), 403);
    await chk("Mj Ja->Ja same", await mv(w.Mj, await fresh(w.Ja), w.Ja), 200, w.Ja);
    // member, same-value no-op on visible event
    await chk("Mm Mu->Mu noop", await mv(w.Mm, e3, w.Mu), 200, w.Mu);
    await chk("Lm Mu->Mu noop", await mv(w.Lm, e3, w.Mu), 200, w.Mu);
    // null event: S0 (no team) not lead, 403 to move; lead 403
    const e0 = await fresh(null);
    await chk("S0 null->Mu", await mv(w.S0, e0, w.Mu), 403);
    await chk("Lt null->Mu", await mv(w.Lt, e0, w.Mu), 403);
    await chk("Mm null->Mu", await mv(w.Mm, e0, w.Mu), 403);
    await chk("S0 null->null noop", await mv(w.S0, e0, null), 200, null);
    await chk("O null->Mu", await mv(w.O, e0, w.Mu), 200, w.Mu);
    // no-team staff on team event, not a lead
    await chk("S0 Mu->Sp", await mv(w.S0, e3, w.Sp), 403);
    // 404 team of other org / unknown, for an actor who can see
    await chk("O ghost", await mv(w.O, e3, "team_AAAAAAAAAAAAAAAAAAAAAA"), 404);
    await chk("Lm ghost", await mv(w.Lm, e3, "team_AAAAAAAAAAAAAAAAAAAAAA"), 404);
    // patch without team_id leaves it
    const r = await api("PATCH", `${w.base}/events/${e3}`, { title: "zz" }, { token: w.Lm.token });
    if (r.body.event?.team_id !== w.Mu) bad.push("title patch changed team");
    expect(bad).toEqual([]);
  });

  it("rule 3: last-team removal by owner restores full visibility; lead cannot", async () => {
    const w = await world();
    const bad: string[] = [];
    const ids = Object.values(w.ev).sort();
    const lst = async (u: U) => (await api("GET", `${w.base}/events?limit=100`, undefined, { token: u.token })).body.items.map((e: any) => e.id).sort();
    if ((await lst(w.Ls)).length !== 2) bad.push("Ls pre");
    const lr = await api("DELETE", `${w.base}/teams/${w.Sp}/members/${w.Ls.id}`, undefined, { token: w.Lt.token });
    if (lr.status !== 403) bad.push("lead removed last team " + lr.status);
    const r = await api("DELETE", `${w.base}/teams/${w.Sp}/members/${w.Ls.id}`, undefined, { token: w.O.token });
    if (r.status !== 204) bad.push("owner remove " + r.status);
    if (JSON.stringify(await lst(w.Ls)) !== JSON.stringify(ids)) bad.push("Ls list not full");
    for (const id of ids) if ((await api("GET", `${w.base}/events/${id}`, undefined, { token: w.Ls.token })).status !== 200) bad.push("Ls get " + id);
    // member with two teams: removing one keeps restriction
    await w.put(w.Sp, w.Mm, "member");
    await api("DELETE", `${w.base}/teams/${w.Sp}/members/${w.Mm.id}`, undefined, { token: w.O.token });
    if ((await api("GET", `${w.base}/events/${w.ev.ET}`, undefined, { token: w.Mm.token })).status !== 404) bad.push("Mm regained after non-last removal");
    // role change visibility: Mm removed from last team -> full
    await api("DELETE", `${w.base}/teams/${w.Mu}/members/${w.Mm.id}`, undefined, { token: w.O.token });
    if ((await api("GET", `${w.base}/events/${w.ev.ET}`, undefined, { token: w.Mm.token })).status !== 200) bad.push("Mm not restored");
    expect(bad).toEqual([]);
  });

  it("concurrency: parallel event moves vs team delete: no orphan, team_not_empty", async () => {
    const w = await world();
    const bad: string[] = [];
    for (let round = 0; round < 5; round++) {
      const t = await w.team("X" + round);
      const evs = await Promise.all(Array.from({ length: 6 }, async () => (await api("POST", `${w.base}/events`, EV("c"), { token: w.O.token })).body.event.id as string));
      const res = await parallel(7, (i) => i === 6 ? api("DELETE", `${w.base}/teams/${t}`, undefined, { token: w.O.token }) : api("PATCH", `${w.base}/events/${evs[i]}`, { team_id: t }, { token: w.O.token }));
      for (const r of res) if (r.status >= 500) bad.push("5xx " + r.text.slice(0, 80));
      const del = res[6]; const mvs = res.slice(0, 6);
      const gone = (await api("GET", `${w.base}/teams`, undefined, { token: w.O.token })).body.items.every((x: any) => x.id !== t);
      for (const [i, id] of evs.entries()) {
        const e = (await api("GET", `${w.base}/events/${id}`, undefined, { token: w.O.token })).body.event;
        if (e.team_id === t && gone) bad.push(`orphan round ${round}`);
        if (mvs[i].status === 200 && e.team_id !== t) bad.push("200 but not moved");
        if (mvs[i].status === 404 && !gone) bad.push("404 but team lives");
      }
      if (del.status === 204 && !gone) bad.push("204 but alive");
      if (del.status === 409 && gone) bad.push("409 but gone");
      if (![204, 409].includes(del.status)) bad.push("del " + del.status);
    }
    expect(bad).toEqual([]);
  });
});
