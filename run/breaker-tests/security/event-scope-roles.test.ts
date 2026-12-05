import { describe, it, expect, beforeAll } from "vitest";
import { execSync } from "node:child_process";
import { api, uniqueEmail, API_URL } from "../helpers.ts";

// Role matrix for J17b. Tree: Toronto > { Music > Jazz, Sports }. Events are placed into teams by SQL because the
// event create/patch team_id route belongs to J17a (not on this branch).
const PW = "secret12345";
const DC = process.env.DC_PROJECT ?? "j17b";
const sql = (q: string) => execSync(`docker exec ${DC}-db-1 psql -U postgres -d app -qAtc ${JSON.stringify(q)}`).toString();
const reg = async () => { const email = uniqueEmail("rm"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "n" }); return { email, token: r.body.token as string, id: r.body.user.id as string }; };
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
const body = (title = "E") => ({ title, timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" });
const GHOST = "evt_AAAAAAAAAAAAAAAAAAAAAA";

type U = { email: string; token: string; id: string };
let O: U, B: U, org: any, X: U;
const users: Record<string, U> = {};
const teams: Record<string, string> = {};
const evs: Record<string, any> = {}; // key -> {id, ttFree, ttPaid, freeTicket, pending}
const KEYS = ["none", "T", "Mu", "Ja", "Sp"];
const E = (id: string, p = "") => `/api/orgs/${org.id}/events/${id}${p}`;

// who covers what (expected from the addendum)
const cover: Record<string, string[] | "all"> = {
  owner: "all", staffNone: "all", leadT: "all",
  memMu: ["none", "Mu", "Ja"], leadMu: ["none", "Mu", "Ja"],
  memJa: ["none", "Ja"],
  leadSp: ["none", "Sp"], memSp: ["none", "Sp"],
};
const sees = (u: string, ev: string) => cover[u] === "all" || (cover[u] as string[]).includes(ev);
const ACTORS = Object.keys(cover);
const tok = (u: string) => (u === "owner" ? O.token : users[u].token);

const png = () => { const b = Buffer.alloc(200); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); return b; };
async function mp(method: string, path: string, token: string, field: string, data: Buffer, filename: string, ctype: string) {
  const fd = new FormData(); fd.append(field, new Blob([data], { type: ctype }), filename);
  const r = await fetch(API_URL + path, { method, headers: { authorization: `Bearer ${token}` }, body: fd });
  const text = await r.text(); let b: any; try { b = JSON.parse(text); } catch {}
  return { status: r.status, body: b, text };
}
const importCsv = (ev: string, t: string) => mp("POST", E(ev, "/attendees/import"), t, "file", Buffer.from("email,name,ticket_type\n"), "a.csv", "text/csv");

beforeAll(async () => {
  O = await reg(); B = await reg(); X = await reg();
  org = (await api("POST", "/api/orgs", { name: "A", slug: slug() }, { token: O.token })).body.org;
  for (const k of ["staffNone", "memMu", "leadMu", "leadT", "memJa", "leadSp", "memSp", "nonmember"]) users[k] = await reg();
  for (const k of Object.keys(users)) if (k !== "nonmember") expect((await api("POST", `/api/orgs/${org.id}/members`, { email: users[k].email, role: "staff" }, { token: O.token })).status).toBe(201);
  const mk = async (name: string, parent?: string) => (await api("POST", `/api/orgs/${org.id}/teams`, parent ? { name, parent_team_id: parent } : { name }, { token: O.token })).body.team.id as string;
  teams.T = await mk("Toronto"); teams.Mu = await mk("Music", teams.T); teams.Ja = await mk("Jazz", teams.Mu); teams.Sp = await mk("Sports", teams.T);
  const add = async (t: string, u: string, role: string) => expect((await api("POST", `/api/orgs/${org.id}/teams/${teams[t]}/members`, { user_id: users[u].id, role }, { token: O.token })).status).toBe(201);
  await add("Mu", "memMu", "member"); await add("Mu", "leadMu", "lead"); await add("T", "leadT", "lead");
  await add("Ja", "memJa", "member"); await add("Sp", "leadSp", "lead"); await add("Sp", "memSp", "member");
  for (const k of KEYS) {
    const ev = (await api("POST", `/api/orgs/${org.id}/events`, body("ev-" + k), { token: O.token })).body.event;
    const ttFree = (await api("POST", E(ev.id, "/ticket-types"), { name: "Free", price_cents: 0, quantity: 100 }, { token: O.token })).body.ticket_type;
    const ttPaid = (await api("POST", E(ev.id, "/ticket-types"), { name: "Paid", price_cents: 500, quantity: 100 }, { token: O.token })).body.ticket_type;
    expect((await api("POST", E(ev.id, "/publish"), undefined, { token: O.token })).status).toBe(200);
    const buy = async (tt: any, n: number) => { const r = await api("POST", `/api/events/${ev.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: n }] }, { token: B.token, headers: { "Idempotency-Key": "k" + Math.random().toString(36).slice(2) } }); expect(r.status, r.text).toBe(201); return r.body; };
    const free = await buy(ttFree, 4), pend = await buy(ttPaid, 1);
    evs[k] = { id: ev.id, ttFree, ttPaid, tickets: free.tickets, freeOrder: free.order, pending: pend.order };
    if (k !== "none") sql(`UPDATE events SET team_id='${teams[k]}' WHERE id='${ev.id}'`);
  }
});

const same = (a: any, b: any, why: string) => { expect(a.status, why).toBe(b.status); expect(a.body ?? a.text, why).toEqual(b.body ?? b.text); };

describe("J17b role matrix: invisible = 404 identical to missing, before 403/400", () => {
  type Rt = { name: string; call: (ev: string, t: string, e: any) => Promise<any>; visibleOk: (s: number) => boolean };
  const routes: Rt[] = [
    { name: "ticket-types POST", call: (ev, t) => api("POST", E(ev, "/ticket-types"), { name: "GA", price_cents: 1, quantity: 1 }, { token: t }), visibleOk: s => s === 201 },
    { name: "ticket-types POST (bad body)", call: (ev, t) => api("POST", E(ev, "/ticket-types"), { name: 5 }, { token: t }), visibleOk: s => s === 400 },
    { name: "ticket-types PATCH", call: (ev, t, e) => api("PATCH", E(ev, `/ticket-types/${e.ttFree.id}`), { name: "renamed" }, { token: t }), visibleOk: s => s === 200 },
    { name: "ticket-types PATCH (bad body)", call: (ev, t, e) => api("PATCH", E(ev, `/ticket-types/${e.ttFree.id}`), { price_cents: "x" }, { token: t }), visibleOk: s => s === 400 },
    { name: "attendees", call: (ev, t) => api("GET", E(ev, "/attendees"), undefined, { token: t }), visibleOk: s => s === 200 },
    { name: "attendees?q", call: (ev, t) => api("GET", E(ev, "/attendees?q=" + "a".repeat(300)), undefined, { token: t }), visibleOk: s => s === 400 },
    { name: "attendees.csv", call: (ev, t) => api("GET", E(ev, "/attendees.csv"), undefined, { token: t }), visibleOk: s => s === 200 },
    { name: "import", call: (ev, t) => importCsv(ev, t) as any, visibleOk: s => s === 200 },
    { name: "import (not multipart)", call: (ev, t) => api("POST", E(ev, "/attendees/import"), { x: 1 }, { token: t }), visibleOk: s => s === 400 },
    { name: "cover PUT", call: (ev, t) => mp("PUT", E(ev, "/cover"), t, "file", png(), "c.png", "image/png") as any, visibleOk: s => s === 200 },
    { name: "cover PUT (bad)", call: (ev, t) => mp("PUT", E(ev, "/cover"), t, "file", Buffer.from("notanimage"), "c.png", "image/png") as any, visibleOk: s => s === 400 },
    { name: "check-in (bad body)", call: (ev, t) => api("POST", E(ev, "/check-in"), {}, { token: t }), visibleOk: s => s === 400 },
    { name: "check-in (unknown code)", call: (ev, t) => api("POST", E(ev, "/check-in"), { code: "nope" }, { token: t }), visibleOk: s => s === 404 },
  ];
  for (const rt of routes) {
    it(rt.name + " x actors x events", async () => {
      const bad: string[] = [];
      const ghostByActor: Record<string, any> = {};
      for (const a of ACTORS) {
        ghostByActor[a] = await rt.call(GHOST, tok(a), evs.none);
        for (const k of KEYS) {
          const r = await rt.call(evs[k].id, tok(a), evs[k]);
          if (sees(a, k)) { if (a !== "owner" && !rt.visibleOk(r.status)) bad.push(`${a}/${k} visible -> ${r.status}`); if (a === "owner" && r.status === 404 && rt.name.indexOf("unknown") < 0) bad.push(`owner/${k} 404`); }
          else if (r.status !== ghostByActor[a].status || JSON.stringify(r.body ?? r.text) !== JSON.stringify(ghostByActor[a].body ?? ghostByActor[a].text)) bad.push(`${a}/${k} invisible -> ${r.status} vs missing ${ghostByActor[a].status}`);
        }
      }
      expect(bad).toEqual([]);
    });
  }
  it("non-member and anonymous", async () => {
    for (const rt of routes) {
      const nm = await rt.call(evs.none.id, users.nonmember.token, evs.none); expect(nm.status, rt.name).toBe(404);
    }
    const an = await api("GET", E(evs.Mu.id, "/attendees")); expect(an.status).toBe(401);
  });
});

describe("J17b check-in with real codes", () => {
  it("covering staff checks in, invisible gets 404 and ticket stays valid, code of another event is 404", async () => {
    for (const k of KEYS) {
      const t0 = evs[k].tickets[0], t1 = evs[k].tickets[1], t2 = evs[k].tickets[2];
      for (const a of ACTORS) {
        if (sees(a, k)) continue;
        const r = await api("POST", E(evs[k].id, "/check-in"), { code: t0.code }, { token: tok(a) });
        expect(r.status, `${a}/${k}`).toBe(404);
      }
      const bad = ACTORS.filter(a => !sees(a, k));
      if (bad.length) { const g = await api("GET", E(evs[k].id, "/attendees"), undefined, { token: O.token }); expect(g.body.items.find((x: any) => x.id === t0.id).status).not.toBe("checked_in"); }
      const vis = ACTORS.filter(a => sees(a, k));
      const r1 = await api("POST", E(evs[k].id, "/check-in"), { code: t1.code }, { token: tok(vis.find(a => a !== "owner")!) }); expect(r1.status, k).toBe(200);
      const r2 = await api("POST", E(evs[k].id, "/check-in"), { code: t2.code }, { token: O.token }); expect(r2.status).toBe(200);
    }
    // ticket of event Mu used on event none by a covering user: 404
    const r = await api("POST", E(evs.none.id, "/check-in"), { code: evs.Mu.tickets[3].code }, { token: users.staffNone.token }); expect(r.status).toBe(404);
  });
});

describe("J17b attendee list / CSV / orders rows are filtered", () => {
  it("attendee list rows and ?q and csv show only covered events' tickets (via single event), invisible empty-200 is not allowed", async () => {
    for (const a of ACTORS) for (const k of KEYS) {
      const l = await api("GET", E(evs[k].id, "/attendees?q=" + encodeURIComponent("@")), undefined, { token: tok(a) });
      const c = await api("GET", E(evs[k].id, "/attendees.csv"), undefined, { token: tok(a) });
      if (sees(a, k)) { expect(l.status, `${a}/${k}`).toBe(200); expect(c.status).toBe(200); expect(c.text).toContain("ticket_id,email,name"); }
      else { expect(l.status, `${a}/${k}`).toBe(404); expect(c.status).toBe(404); expect(c.text).not.toContain("@"); }
    }
  });
  it("org orders list: exactly the covered events' orders, all pages, with cursor replay across callers", async () => {
    const orderEv: Record<string, string> = {}; for (const k of KEYS) { orderEv[evs[k].freeOrder.id] = k; orderEv[evs[k].pending.id] = k; }
    const walk = async (t: string, limit = 1, q = "") => { const out: any[] = []; let cur: string | null = null; for (let i = 0; i < 40; i++) { const r: any = await api("GET", `/api/orgs/${org.id}/orders?limit=${limit}${cur ? "&cursor=" + encodeURIComponent(cur) : ""}${q}`, undefined, { token: t }); expect(r.status, r.text).toBe(200); out.push(...r.body.items); cur = r.body.next_cursor; if (!cur) break; } return out; };
    for (const a of ACTORS) {
      const items = await walk(tok(a));
      const mine = items.filter(o => orderEv[o.id]); const keys = new Set(mine.map(o => orderEv[o.id]));
      for (const k of KEYS) expect(keys.has(k), `${a} sees orders of ${k}`).toBe(sees(a, k));
      expect(mine.length).toBe(KEYS.filter(k => sees(a, k)).length * 2);
      expect(new Set(items.map(o => o.id)).size).toBe(items.length);
    }
    // cursor replay: a cursor minted for one caller used by every other caller
    const cursors: Record<string, string> = {};
    for (const a of ACTORS) { const r: any = await api("GET", `/api/orgs/${org.id}/orders?limit=1`, undefined, { token: tok(a) }); if (r.body.next_cursor) cursors[a] = r.body.next_cursor; }
    for (const [from, c] of Object.entries(cursors)) for (const a of ACTORS) {
      const r: any = await api("GET", `/api/orgs/${org.id}/orders?limit=100&cursor=${encodeURIComponent(c)}`, undefined, { token: tok(a) });
      expect(r.status, `${from}->${a}`).toBeLessThan(500);
      if (r.status === 200) for (const o of r.body.items) if (orderEv[o.id]) expect(sees(a, orderEv[o.id]), `cursor of ${from} used by ${a} leaked ${orderEv[o.id]}`).toBe(true);
    }
    const nm = await api("GET", `/api/orgs/${org.id}/orders`, undefined, { token: users.nonmember.token }); expect(nm.status).toBe(404);
  });
});

describe("J17b staff order read, pay, cancel non-buyer", () => {
  it("GET /api/orders/{id}: buyer 200, covering staff 200, invisible 404 == missing, nonmember 404", async () => {
    const missing = await api("GET", "/api/orders/ord_AAAAAAAAAAAAAAAAAAAAAA", undefined, { token: O.token });
    for (const k of KEYS) {
      const id = evs[k].freeOrder.id;
      expect((await api("GET", `/api/orders/${id}`, undefined, { token: B.token })).status).toBe(200);
      for (const a of ACTORS) { const r = await api("GET", `/api/orders/${id}`, undefined, { token: tok(a) }); expect(r.status, `${a}/${k}`).toBe(sees(a, k) ? 200 : 404); if (!sees(a, k)) { expect(r.body).toEqual(missing.body); } }
      expect((await api("GET", `/api/orders/${id}`, undefined, { token: users.nonmember.token })).status).toBe(404);
      expect((await api("GET", `/api/orders/${id}`)).status).toBe(401);
    }
  });
  it("pay / cancel by non-buyer: visible 403, invisible 404 (before 400 invalid_card), order untouched; buyer unaffected", async () => {
    const missing = await api("POST", "/api/orders/ord_AAAAAAAAAAAAAAAAAAAAAA/pay", { card_number: "zzz" }, { token: O.token });
    for (const k of KEYS) {
      const id = evs[k].pending.id;
      for (const a of ACTORS) {
        const p = await api("POST", `/api/orders/${id}/pay`, { card_number: "not-a-card" }, { token: tok(a) });
        const c0 = await api("POST", `/api/orders/${id}/pay`, { card_number: "4242424242424242" }, { token: tok(a) });
        const ca = await api("POST", `/api/orders/${id}/cancel`, undefined, { token: tok(a) });
        const exp = sees(a, k) ? 403 : 404;
        expect([p.status, c0.status, ca.status], `${a}/${k}`).toEqual([exp, exp, exp]);
        if (exp === 404) { expect(p.body).toEqual(missing.body); }
      }
      for (const t of [users.nonmember.token]) expect((await api("POST", `/api/orders/${id}/cancel`, undefined, { token: t })).status).toBe(404);
      const st = await api("GET", `/api/orders/${id}`, undefined, { token: B.token }); expect(st.body.order.status).toBe("pending");
    }
    // buyer still pays (first two events) and cancels (the others)
    expect((await api("POST", `/api/orders/${evs.Mu.pending.id}/pay`, { card_number: "4242424242424242" }, { token: B.token })).status).toBe(200);
    expect((await api("POST", `/api/orders/${evs.Ja.pending.id}/cancel`, undefined, { token: B.token })).status).toBe(200);
  });
});

describe("J17b event cancel is owner-only", () => {
  it("visible non-owner 403, invisible 404 (identical to missing), owner 200", async () => {
    const missing = await api("POST", E(GHOST, "/cancel"), undefined, { token: O.token });
    const fresh = async (k: string) => { const ev = (await api("POST", `/api/orgs/${org.id}/events`, body("c" + k), { token: O.token })).body.event; if (k !== "none") sql(`UPDATE events SET team_id='${teams[k]}' WHERE id='${ev.id}'`); return ev.id as string; };
    for (const k of KEYS) {
      const id = await fresh(k);
      for (const a of ACTORS.filter(a => a !== "owner")) {
        const r = await api("POST", E(id, "/cancel"), undefined, { token: tok(a) });
        expect(r.status, `${a}/${k}`).toBe(sees(a, k) ? 403 : 404);
        if (!sees(a, k)) { expect(r.body).toEqual(missing.body); }
      }
      expect((await api("POST", E(id, "/cancel"), undefined, { token: users.nonmember.token })).status).toBe(404);
      expect((await api("POST", E(id, "/cancel"))).status).toBe(401);
      expect((await api("GET", E(id), undefined, { token: O.token })).body.event.status).toBe("draft");
      expect((await api("POST", E(id, "/cancel"), undefined, { token: O.token })).status).toBe(200);
    }
  });
});

describe("J17b rule 9: buyers and public unaffected by teams", () => {
  it("buyer own orders/tickets and public routes work for team events", async () => {
    const mo: any = await api("GET", "/api/me/orders?limit=100", undefined, { token: B.token });
    const ids = new Set(mo.body.items.map((o: any) => o.id));
    for (const k of KEYS) { expect(ids.has(evs[k].freeOrder.id), k).toBe(true); expect((await api("GET", `/api/events/${evs[k].id}`)).status).toBe(200); }
    const mt: any = await api("GET", "/api/me/tickets?limit=100", undefined, { token: B.token }); expect(mt.status).toBe(200);
    expect(mt.body.items.length).toBeGreaterThanOrEqual(KEYS.length * 4);
    // a covered staff member who is also a buyer on an event they cannot see keeps their buyer access
    const mine = await api("POST", `/api/events/${evs.Sp.id}/orders`, { items: [{ ticket_type_id: evs.Sp.ttFree.id, quantity: 1 }] }, { token: users.memMu.token, headers: { "Idempotency-Key": "buyer-staff-1" } });
    expect(mine.status, mine.text).toBe(201);
    expect((await api("GET", `/api/orders/${mine.body.order.id}`, undefined, { token: users.memMu.token })).status).toBe(200);
    const ppay = await api("POST", `/api/events/${evs.Sp.id}/orders`, { items: [{ ticket_type_id: evs.Sp.ttPaid.id, quantity: 1 }] }, { token: users.memMu.token, headers: { "Idempotency-Key": "buyer-staff-2" } });
    expect((await api("POST", `/api/orders/${ppay.body.order.id}/pay`, { card_number: "4242424242424242" }, { token: users.memMu.token })).status).toBe(200);
    expect((await api("POST", `/api/orders/${ppay.body.order.id}/cancel`, undefined, { token: users.memMu.token })).status).toBe(409);
  });
});
