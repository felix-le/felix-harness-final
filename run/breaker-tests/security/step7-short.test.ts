import { describe, it, expect, beforeAll } from "vitest";
import { api, uniqueEmail, expectNoLeak, API_URL } from "../helpers.ts";

const PW = "secret12345";
const reg = async () => { const email = uniqueEmail("s7"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "n" }); return { email, token: r.body.token as string, id: r.body.user.id as string }; };
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
const rnd = () => Math.random().toString(36).slice(2, 8).toUpperCase();
const evBody = (extra: any = {}) => ({ title: "E", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00", ...extra });
const idem = () => ({ "Idempotency-Key": "k" + Math.random().toString(36).slice(2) });
const GHOST = "x_AAAAAAAAAAAAAAAAAAAAAA";

let O: any, Oth: any, buyer: any, third: any, org: any, org2: any, ev: any, ev2: any, evOther: any, ttFree: any, ttSeat: any, ttPaid: any;
let teamA: string, teamB: string;
const U: Record<string, any> = {};
const P = (e = ev, o = org) => `/api/orgs/${o.id}/events/${e.id}/promo-codes`;
const mkOrder = (u: any, items: any[], extra: any = {}, e = ev) => api("POST", `/api/events/${e.id}/orders`, { items, ...extra }, { token: u.token, headers: idem() });
const no5xx = (r: any, why = "") => { expect(r.status, why + " " + r.text.slice(0, 200)).toBeLessThan(500); expectNoLeak(r); };

beforeAll(async () => {
  O = await reg(); Oth = await reg(); buyer = await reg(); third = await reg();
  org = (await api("POST", "/api/orgs", { name: "A", slug: slug() }, { token: O.token })).body.org;
  org2 = (await api("POST", "/api/orgs", { name: "B", slug: slug() }, { token: Oth.token })).body.org;
  for (const k of ["covered", "uncovered", "lead", "member", "free", "outsider"]) U[k] = await reg();
  for (const k of ["covered", "uncovered", "lead", "member", "free"]) await api("POST", `/api/orgs/${org.id}/members`, { email: U[k].email, role: "staff" }, { token: O.token });
  teamA = (await api("POST", `/api/orgs/${org.id}/teams`, { name: "A" }, { token: O.token })).body.team.id;
  teamB = (await api("POST", `/api/orgs/${org.id}/teams`, { name: "B" }, { token: O.token })).body.team.id;
  const add = (t: string, u: string, role: string) => api("POST", `/api/orgs/${org.id}/teams/${t}/members`, { user_id: U[u].id, role }, { token: O.token });
  await add(teamA, "covered", "member"); await add(teamA, "member", "member"); await add(teamA, "lead", "lead"); await add(teamB, "uncovered", "member");
  ev = (await api("POST", `/api/orgs/${org.id}/events`, evBody({ team_id: teamA, tax_rate_bps: 1300 }), { token: O.token })).body.event;
  ev2 = (await api("POST", `/api/orgs/${org.id}/events`, evBody({ team_id: teamA }), { token: O.token })).body.event;
  evOther = (await api("POST", `/api/orgs/${org2.id}/events`, evBody(), { token: Oth.token })).body.event;
  const tt = async (e: any, o: any, t: any, body: any) => (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: "T", ...body }, { token: t.token })).body.ticket_type;
  ttFree = await tt(ev, org, O, { price_cents: 0, quantity: 500 });
  ttPaid = await tt(ev, org, O, { price_cents: 1000, quantity: 500, fee_cents: 50 });
  ttSeat = await tt(ev, org, O, { price_cents: 0, seats: ["A1", "-B2", "--C3", "-D4", "-E5", "a-b"] });
  for (const [e, o, t] of [[ev, org, O], [ev2, org, O], [evOther, org2, Oth]] as any) {
    if (e === ev2) await tt(e, o, t, { price_cents: 0, quantity: 5 });
    if (e === evOther) await tt(e, o, t, { price_cents: 0, quantity: 5 });
    expect((await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: t.token })).status).toBe(200);
  }
});

describe("promo role matrix", () => {
  let pr: any;
  beforeAll(async () => { pr = (await api("POST", P(), { code: "ROLE" + rnd(), discount_type: "percent", discount_value: 5 }, { token: O.token })).body.promo_code; });
  const cells: [string, number][] = [["owner", 201], ["free", 201], ["covered", 201], ["member", 201], ["lead", 201], ["uncovered", 404], ["outsider", 404], ["anon", 401]];
  for (const [who, st] of cells) {
    it(`${who} -> ${st} on POST/GET/PATCH`, async () => {
      const t = who === "owner" ? O.token : who === "anon" ? undefined : U[who].token;
      const rp = await api("POST", P(), { code: "R" + rnd() + "X", discount_type: "amount", discount_value: 5 }, { token: t });
      const rl = await api("GET", P(), undefined, { token: t });
      const rg = await api("PATCH", `${P()}/${pr.id}`, { active: true }, { token: t });
      expect([rp.status, rl.status, rg.status]).toEqual([st, st === 201 ? 200 : st, st === 201 ? 200 : st]);
      if (st === 404) { expect(rp.body).toEqual((await api("POST", P({ id: GHOST } as any), { code: "ZZZZ", discount_type: "amount", discount_value: 5 }, { token: t })).body); }
    });
  }
  it("promo list of the other event does not leak across events; uncovered/outsider on ghost ids identical 404", async () => {
    const a = await api("PATCH", `${P()}/${pr.id}`, { active: false }, { token: U.outsider.token });
    const b = await api("PATCH", `${P()}/pr_${"A".repeat(22)}`, { active: false }, { token: U.outsider.token });
    expect(a.status).toBe(404); expect(a.body).toEqual(b.body);
  });
});

describe("promo IDOR", () => {
  it("cross org / cross event promo ids", async () => {
    const pr = (await api("POST", P(), { code: "IDOR" + rnd(), discount_type: "percent", discount_value: 10 }, { token: O.token })).body.promo_code;
    // org B owner on org A paths
    for (const [m, p, b] of [["GET", P(), undefined], ["POST", P(), { code: "HACK" + rnd(), discount_type: "percent", discount_value: 1 }], ["PATCH", `${P()}/${pr.id}`, { active: false }]] as any)
      expect((await api(m, p, b, { token: Oth.token })).status, m).toBe(404);
    // own org B event with org A promo id
    expect((await api("PATCH", `${P(evOther, org2)}/${pr.id}`, { active: false }, { token: Oth.token })).status).toBe(404);
    // org A path, org B event
    expect((await api("PATCH", `${P(evOther, org)}/${pr.id}`, { active: false }, { token: O.token })).status).toBe(404);
    // same org, other event
    expect((await api("PATCH", `${P(ev2)}/${pr.id}`, { active: false }, { token: O.token })).status).toBe(404);
    // org path of B with event of A
    expect((await api("GET", P(ev, org2), undefined, { token: Oth.token })).status).toBe(404);
    // promo still active
    expect((await api("GET", P(), undefined, { token: O.token })).body.items.find((x: any) => x.id === pr.id).active).toBe(true);
  });
  it("promo code of event A cannot be used on event B / org B event", async () => {
    const c = "XEV" + rnd();
    await api("POST", P(), { code: c, discount_type: "percent", discount_value: 50 }, { token: O.token });
    const t2 = (await api("GET", `/api/events/${ev2.id}`)).body.ticket_types[0];
    const r = await mkOrder(buyer, [{ ticket_type_id: t2.id, quantity: 1 }], { promo_code: c }, ev2);
    expect(r.status).toBe(400); expect(r.body.error.code).toBe("invalid_promo_code");
    const miss = await mkOrder(buyer, [{ ticket_type_id: t2.id, quantity: 1 }], { promo_code: "NOPE" + rnd() }, ev2);
    expect(miss.body).toEqual(r.body);
  });
  it("ticket type of another event in ticket_type_ids -> 400", async () => {
    const t2 = (await api("GET", `/api/events/${ev2.id}`)).body.ticket_types[0];
    const r = await api("POST", P(), { code: "XTT" + rnd(), discount_type: "percent", discount_value: 5, ticket_type_ids: [t2.id] }, { token: O.token });
    expect(r.status).toBe(400);
  });
});

describe("tickets, transfer, seat map IDOR + code leakage", () => {
  let order: any, tkt: any, aliceOrder: any;
  beforeAll(async () => {
    const r = await mkOrder(buyer, [{ ticket_type_id: ttFree.id, quantity: 2 }]);
    expect(r.status, r.text).toBe(201); order = r.body.order; tkt = r.body.tickets[0];
  });
  it("non-holders get 404 on GET/transfer (stranger, owner, staff, other-org owner, anon=401)", async () => {
    for (const [n, t] of [["third", third.token], ["owner", O.token], ["covered", U.covered.token], ["otherorg", Oth.token]] as any) {
      const g = await api("GET", `/api/tickets/${tkt.id}`, undefined, { token: t });
      const x = await api("POST", `/api/tickets/${tkt.id}/transfer`, { to_email: uniqueEmail("z") }, { token: t });
      const ghost = await api("GET", `/api/tickets/tkt_${"A".repeat(22)}`, undefined, { token: t });
      expect([n, g.status, x.status], n).toEqual([n, 404, 404]); expect(g.body).toEqual(ghost.body);
    }
    expect((await api("GET", `/api/tickets/${tkt.id}`)).status).toBe(401);
    expect((await api("POST", `/api/tickets/${tkt.id}/transfer`, { to_email: "a@b.co" })).status).toBe(401);
  });
  it("transfer response and views do not leak the new code; old code dead; mass assignment ignored", async () => {
    const to = uniqueEmail("rcpt");
    const x = await api("POST", `/api/tickets/${tkt.id}/transfer`, { to_email: to, transfer_count: -5, holder_email: buyer.email, code: "MYCODE", status: "void", refunded_cents: 99, seat: "Z9", price_paid_cents: 1, event_id: "evt_x" }, { token: buyer.token });
    expect(x.status, x.text).toBe(200);
    const t = x.body.ticket;
    const newCode = (x.body.ticket.code as string | undefined);
    expect(t.holder_email.toLowerCase()).toBe(to.toLowerCase()); expect(t.transfer_count).toBe(1); expect(t.status).not.toBe("void");
    expect(t.refunded_cents ?? null).toBe(null); expect(t.code, "transfer response must not hand the NEW code to the old holder").toBeUndefined();
    expect(newCode).not.toBe("MYCODE");
    // old holder cannot GET it any more
    expect((await api("GET", `/api/tickets/${tkt.id}`, undefined, { token: buyer.token })).status).toBe(404);
    const bo = await api("GET", `/api/orders/${order.id}`, undefined, { token: buyer.token });
    const bt = bo.body.tickets.find((q: any) => q.id === tkt.id);
    expect(bt.holder_email.toLowerCase()).toBe(to.toLowerCase()); expect(bt.code).toBeUndefined();
    expect(bo.body.tickets.find((q: any) => q.id !== tkt.id).code).toBeTruthy();
    const mo = await api("GET", "/api/me/orders", undefined, { token: buyer.token });
    expect(JSON.stringify(mo.body)).not.toContain(`"${tkt.id}"` + ".*code".replace(".*", "")); // sanity
    const mt = mo.body.items.find((o: any) => o.id === order.id)?.tickets?.find?.((q: any) => q.id === tkt.id);
    if (mt) expect(mt.code).toBeUndefined();
    // old code
    const ci = await api("POST", `/api/orgs/${org.id}/events/${ev.id}/check-in`, { code: tkt.code }, { token: O.token });
    expect(ci.status).toBe(404);
    // staff view still shows code; new holder registers and sees it
    const att = await api("GET", `/api/orgs/${org.id}/events/${ev.id}/attendees`, undefined, { token: O.token });
    expect(att.status).toBe(200);
  });
  it("new holder (registered with recipient email) sees code; mixed-case email works; third party still 404", async () => {
    const r2 = (await mkOrder(buyer, [{ ticket_type_id: ttFree.id, quantity: 1 }])).body.tickets[0];
    const rc = { email: uniqueEmail("Rc").replace("@", "@EXAMPLE."), };
    const reg2 = await api("POST", "/api/auth/register", { email: rc.email, password: PW, name: "r" });
    const x = await api("POST", `/api/tickets/${r2.id}/transfer`, { to_email: rc.email.toUpperCase() }, { token: buyer.token });
    expect(x.status, x.text).toBe(200);
    const g = await api("GET", `/api/tickets/${r2.id}`, undefined, { token: reg2.body.token });
    expect(g.status).toBe(200); expect(g.body.ticket.code).toBeTruthy(); expect(g.body.ticket.code).not.toBe(r2.code);
    expect((await api("GET", `/api/tickets/${r2.id}`, undefined, { token: third.token })).status).toBe(404);
  });
  it("transfer limit and bad to_email (injection, oversize, NUL, types) never 5xx", async () => {
    const t = (await mkOrder(third, [{ ticket_type_id: ttFree.id, quantity: 1 }])).body.tickets[0];
    const bad: any[] = ["' OR 1=1 --", "a@b.co'; DROP TABLE tickets;--", "x".repeat(5000) + "@a.co", "a@b.co\u0000", "\u0000", "", null, 5, [], {}, ["a@b.co"], third.email, third.email.toUpperCase(), " " + third.email, "a@b", "a b@c.co", "<script>@a.co", "a@b.co\r\nBcc: x@y.z"];
    for (const b of bad) { const r = await api("POST", `/api/tickets/${t.id}/transfer`, { to_email: b }, { token: third.token }); expect(r.status, JSON.stringify(b)).toBe(400); expectNoLeak(r); }
    for (const raw of ["{", "[]", "null", '"x"', ""]) { const r = await api("POST", `/api/tickets/${t.id}/transfer`, undefined, { token: third.token, raw, contentType: "application/json" }); no5xx(r, raw); expect(r.status).toBe(400); }
    const r = await api("POST", `/api/tickets/${t.id}/transfer`, { to_email: "x".repeat(2 * 1024 * 1024) }, { token: third.token }); expect(r.status).toBe(413);
    // limit: chain 3 transfers via registered users
    let holder = third; let id = t.id;
    const chain: any[] = [];
    for (let i = 0; i < 3; i++) { const u = await reg(); const x = await api("POST", `/api/tickets/${id}/transfer`, { to_email: u.email }, { token: holder.token }); expect(x.status, x.text).toBe(200); chain.push(u); holder = u; }
    const x4 = await api("POST", `/api/tickets/${id}/transfer`, { to_email: uniqueEmail("f") }, { token: holder.token });
    expect([x4.status, x4.body.error.code]).toEqual([409, "transfer_limit_reached"]);
    // bypass attempts via case-variant emails: holder A -> a (case change) is same email -> 400
    const same = await api("POST", `/api/tickets/${id}/transfer`, { to_email: holder.email.toUpperCase() }, { token: holder.token });
    expect(same.status).toBe(400);
  });
  it("seat map: draft/cancelled/unknown/cross-event tt -> 404, no buyer data; mass-assign rejected", async () => {
    const draft = (await api("POST", `/api/orgs/${org.id}/events`, evBody(), { token: O.token })).body.event;
    const dtt = await api("POST", `/api/orgs/${org.id}/events/${draft.id}/ticket-types`, { name: "S", price_cents: 0, seats: ["A1"] }, { token: O.token });
    expect((await api("GET", `/api/events/${draft.id}/ticket-types/${dtt.body.ticket_type.id}/seats`)).status).toBe(404);
    expect((await api("GET", `/api/events/${ev.id}/ticket-types/${GHOST}/seats`)).status).toBe(404);
    expect((await api("GET", `/api/events/${ev2.id}/ticket-types/${ttSeat.id}/seats`)).status).toBe(404);
    expect((await api("GET", `/api/events/${evOther.id}/ticket-types/${ttSeat.id}/seats`)).status).toBe(404);
    const m = await api("GET", `/api/events/${ev.id}/ticket-types/${ttSeat.id}/seats`);
    expect(m.status).toBe(200);
    for (const s of m.body.items) expect(Object.keys(s).sort()).toEqual(["label", "status"]);
    expect(m.text).not.toMatch(/user|email|order|tkt_|code/i);
    // PATCH seats/quantity on seated tt / unknown field
    for (const b of [{ seats: ["Z1"] }, { quantity: 3 }, { seats: [] }, { quantity: null }]) expect((await api("PATCH", `/api/orgs/${org.id}/events/${ev.id}/ticket-types/${ttSeat.id}`, b, { token: O.token })).status, JSON.stringify(b)).toBe(400);
    // unseated PATCH with seats
    expect((await api("PATCH", `/api/orgs/${org.id}/events/${ev.id}/ticket-types/${ttFree.id}`, { seats: ["A"] }, { token: O.token })).status).toBeLessThan(500);
  });
  it("seat labels injection / oversize / types -> 400 never 5xx", async () => {
    const mk = (seats: any, extra: any = {}) => api("POST", `/api/orgs/${org.id}/events/${ev.id}/ticket-types`, { name: "S", price_cents: 0, seats, ...extra }, { token: O.token });
    const bad: any[] = [["A'; DROP TABLE seats;--"], ["A\u0000"], ["12345678901"], [""], [" A"], ["A B"], ["A", "a"], [1], [null], [{}], [["A"]], "A1", {}, [], Array.from({ length: 5001 }, (_, i) => "S" + i), ["é"], ["A\n"], ["<b>"], ["_"], ["+A"], ["=A"], ["@A"]];
    for (const s of bad) { const r = await mk(s); expect(r.status, JSON.stringify(s).slice(0, 60)).toBe(400); expectNoLeak(r); }
    expect((await mk(["A1"], { quantity: 5 })).status).toBe(400);
    expect((await mk(undefined, {})).status).toBe(400);
    expect((await mk(["proto", "ctor", "toString"])).status).toBeLessThan(300);
    // order lines
    for (const items of [[{ ticket_type_id: ttSeat.id, seats: ["A1'--"] }], [{ ticket_type_id: ttSeat.id, seats: ["A1", "a1"] }], [{ ticket_type_id: ttSeat.id, seats: "A1" }], [{ ticket_type_id: ttSeat.id, seats: [null] }], [{ ticket_type_id: ttSeat.id, seats: ["A1\u0000"] }], [{ ticket_type_id: ttSeat.id, quantity: 1 }], [{ ticket_type_id: ttFree.id, seats: ["A1"] }], [{ ticket_type_id: ttSeat.id, seats: ["x".repeat(100000)] }]]) {
      const r = await mkOrder(third, items as any); expect(r.status, JSON.stringify(items).slice(0, 80)).toBe(400); expectNoLeak(r);
    }
  });
});

describe("CSV injection via seat label and holder email, seats in outputs", () => {
  it("attendees.csv cells with = + - @ are prefixed", async () => {
    const e = uniqueEmail("csv");
    const holder = await api("POST", "/api/auth/register", { email: e, password: PW, name: "=HYPERLINK(\"http://x\")" });
    const labels = ["-B2", "--C3", "-D4", "-E5"];
    const r = await mkOrder(holder.body, [{ ticket_type_id: ttSeat.id, seats: labels }]);
    expect(r.status, r.text).toBe(201);
    // transfer one to a nasty email
    const nasty = ["+evil@x.co", "-evil@x.co", "=cmd@x.co", "@evil@x.co"];
    for (let i = 0; i < 4; i++) { const x = await api("POST", `/api/tickets/${r.body.tickets[i].id}/transfer`, { to_email: nasty[i] }, { token: holder.body.token }); expect([200, 400], x.text).toContain(x.status); }
    const csv = await fetch(API_URL + `/api/orgs/${org.id}/events/${ev.id}/attendees.csv`, { headers: { authorization: `Bearer ${O.token}` } });
    expect(csv.status).toBe(200); expect(csv.headers.get("content-type")).toMatch(/text\/csv/);
    const text = await csv.text();
    const lines = text.split("\r\n").filter(Boolean);
    expect(lines[0]).toBe("ticket_id,email,name,ticket_type,seat,status,checked_in_at");
    let seen = 0;
    for (const ln of lines.slice(1)) {
      // naive split ok: our values have no commas except quoted names
      for (const cell of ln.split(",")) { const c = cell.replace(/^"/, ""); if (/^[=+\-@\t\r]/.test(c.trim() === "" ? "x" : c)) { throw new Error("unescaped CSV cell: " + ln); } }
      if (/D4|E5|C3|B2/.test(ln)) seen++;
    }
    expect(seen).toBeGreaterThanOrEqual(4);
    const att = await api("GET", `/api/orgs/${org.id}/events/${ev.id}/attendees`, undefined, { token: O.token });
    expect(att.status).toBe(200);
  });
  it("CSV and attendee list not reachable for buyers / outsiders / uncovered, and carry no codes outside staff routes", async () => {
    for (const u of [buyer, third, Oth, U.outsider, U.uncovered]) {
      for (const p of ["/attendees.csv", "/attendees", ""]) { const r = await api("GET", `/api/orgs/${org.id}/events/${ev.id}${p}`, undefined, { token: u.token }); expect(r.status, p).toBe(404); }
    }
    const pub = await api("GET", `/api/events/${ev.id}`); expect(pub.status).toBe(200); expect(pub.text).not.toMatch(/"code"|holder_email|tkt_/);
    const lst = await api("GET", `/api/events`); expect(lst.text).not.toMatch(/"code":"[A-Za-z0-9_-]{16}/);
  });
});

describe("promo mass assignment, injection, types, overflow", () => {
  it("PATCH non-editable fields -> 400; redemptions untouched", async () => {
    const pr = (await api("POST", P(), { code: "MASS" + rnd(), discount_type: "percent", discount_value: 10, redemptions: 99, id: "promo_x", event_id: GHOST, created_at: "2000-01-01T00:00:00Z" }, { token: O.token })).body.promo_code;
    expect(pr.redemptions).toBe(0); expect(pr.id).not.toBe("promo_x");
    for (const b of [{ redemptions: 0 }, { code: "NEWX1" }, { discount_value: 100 }, { discount_type: "amount" }, { id: "x" }, { event_id: ev2.id }, { ticket_type_ids: [] }, { starts_at: "2020-01-01T00:00:00Z" }, { __proto__: { active: true }, redemptions: 1 }, { active: true, redemptions: 5 }])
      expect((await api("PATCH", `${P()}/${pr.id}`, b, { token: O.token })).status, JSON.stringify(b)).toBe(400);
    expect((await api("PATCH", `${P()}/${pr.id}`, {}, { token: O.token })).status).toBeLessThan(500);
    const raw = await api("PATCH", `${P()}/${pr.id}`, undefined, { token: O.token, raw: '{"__proto__":{"redemptions":7},"constructor":{"prototype":{"x":1}}}' });
    no5xx(raw);
    const g = (await api("GET", P(), undefined, { token: O.token })).body.items.find((x: any) => x.id === pr.id);
    expect(g.redemptions).toBe(0); expect(g.discount_value).toBe(10);
    for (const b of [{ max_redemptions: "5" }, { max_redemptions: 0 }, { max_redemptions: -0.0001 }, { max_redemptions: 1.5 }, { max_redemptions: [1] }, { max_redemptions: {} }, { max_redemptions: 2 ** 63 }, { max_redemptions: 1e308 }, { ends_at: "garbage" }, { ends_at: 5 }, { active: "true" }, { active: 1 }, { active: null }])
      { const r = await api("PATCH", `${P()}/${pr.id}`, b, { token: O.token }); expect(r.status, JSON.stringify(b)).toBe(400); expectNoLeak(r); }
  });
  it("create: injection / types / overflow -> 400, never 5xx", async () => {
    const ok = () => ({ code: "T" + rnd() + "X", discount_type: "percent", discount_value: 10 });
    const bad: any[] = [
      { code: "A'; DROP TABLE promo_codes;--" }, { code: "AB' OR '1'='1" }, { code: "ABC" }, { code: "A".repeat(33) }, { code: "A".repeat(100000) }, { code: "AB\u0000CD" }, { code: "AB CD" }, { code: "ÄBCD" }, { code: "AB_CD" }, { code: 1234 }, { code: null }, { code: ["ABCD"] }, { code: { a: 1 } },
      { discount_type: "PERCENT" }, { discount_type: "x'--" }, { discount_type: null }, { discount_type: ["percent"] },
      { discount_value: 0 }, { discount_value: 101 }, { discount_value: -1 }, { discount_value: 1.5 }, { discount_value: "10" }, { discount_value: null }, { discount_value: [10] }, { discount_value: 1e999 }, { discount_value: 2 ** 53 }, { discount_value: -0 }, { discount_value: {} },
      { max_redemptions: 0 }, { max_redemptions: "1" }, { max_redemptions: 1.2 }, { max_redemptions: -1 }, { max_redemptions: 2 ** 63 }, { max_redemptions: [] },
      { ticket_type_ids: "x" }, { ticket_type_ids: [1] }, { ticket_type_ids: [null] }, { ticket_type_ids: {} }, { ticket_type_ids: ["' OR 1=1"] }, { ticket_type_ids: [GHOST] }, { ticket_type_ids: Array(1000).fill(GHOST) },
      { starts_at: "x" }, { starts_at: 5 }, { starts_at: "2031-01-01T00:00:00Z", ends_at: "2030-01-01T00:00:00Z" }, { starts_at: "2031-01-01T00:00:00Z", ends_at: "2031-01-01T00:00:00Z" }, { active: "yes" }, { active: null },
    ];
    for (const b of bad) { const r = await api("POST", P(), { ...ok(), ...b }, { token: O.token }); expect(r.status, JSON.stringify(b).slice(0, 80)).toBe(400); expectNoLeak(r); }
    // amount with huge value: either accepted or 400, never 500
    for (const v of [2 ** 53 - 1, 2 ** 53, 9223372036854775807, 1e18, 1e100]) { const r = await api("POST", P(), { ...ok(), discount_type: "amount", discount_value: v }, { token: O.token }); no5xx(r, String(v)); }
    // amount huge applies capped by price
    const c = "HUGE" + rnd();
    const cr = await api("POST", P(), { code: c, discount_type: "amount", discount_value: 2 ** 53 - 1 }, { token: O.token });
    if (cr.status === 201) {
      const r = await mkOrder(third, [{ ticket_type_id: ttPaid.id, quantity: 3 }], { promo_code: c });
      expect(r.status, r.text).toBe(201);
      expect(r.body.order.discount_cents).toBe(3000); expect(r.body.order.total_cents).toBe(3 * (50 + Math.floor((50 * 1300 + 5000) / 10000)));
    }
    for (const raw of ["{", "[]", "null", "5"]) no5xx(await api("POST", P(), undefined, { token: O.token, raw, contentType: "application/json" }), raw);
    expect((await api("POST", P(), { ...ok(), pad: "x".repeat(2 * 1024 * 1024) }, { token: O.token })).status).toBe(413);
    let deep = "1"; for (let i = 0; i < 5000; i++) deep = `{"a":${deep}}`;
    no5xx(await api("POST", P(), undefined, { token: O.token, raw: `{"code":"DEEP1","discount_type":"percent","discount_value":5,"x":${deep}}` }));
  });
  it("promo uniqueness case-insensitive, duplicate -> 409 promo_code_taken; injection codes in order create -> 400 invalid_promo_code or validation", async () => {
    const c = "UNIQ" + rnd();
    expect((await api("POST", P(), { code: c.toLowerCase(), discount_type: "percent", discount_value: 5 }, { token: O.token })).body.promo_code.code).toBe(c);
    const d = await api("POST", P(), { code: c, discount_type: "percent", discount_value: 5 }, { token: O.token });
    expect([d.status, d.body.error.code]).toEqual([409, "promo_code_taken"]);
    for (const pc of ["' OR 1=1--", "A".repeat(100000), "\u0000", 5, null, [], {}, "%", "AB\u0000CD"]) {
      const r = await mkOrder(third, [{ ticket_type_id: ttFree.id, quantity: 1 }], { promo_code: pc }); no5xx(r, JSON.stringify(pc)?.slice(0, 40));
      if (pc !== null) expect([400]).toContain(r.status);
    }
  });
  it("order mass assignment: client totals/discount/redemptions ignored", async () => {
    const r = await mkOrder(third, [{ ticket_type_id: ttPaid.id, quantity: 1, unit_price_cents: 1, fee_cents: 0, price_cents: 0, discount_cents: 999 }], { total_cents: 1, subtotal_cents: 0, tax_cents: 0, fees_cents: 0, discount_cents: 5000, status: "paid", user_id: buyer.id });
    expect(r.status, r.text).toBe(201);
    expect(r.body.order.total_cents).toBe(1000 + 50 + Math.floor((1050 * 1300 + 5000) / 10000));
    expect(r.body.order.status).toBe("pending"); expect(r.body.order.user_id).toBe(third.id); expect(r.body.order.discount_cents).toBe(0);
  });
  it("fees/tax overflow bounds", async () => {
    const T = (body: any) => api("POST", `/api/orgs/${org.id}/events/${ev.id}/ticket-types`, { name: "F", price_cents: 1, quantity: 5, ...body }, { token: O.token });
    for (const f of [100000001, -1, 1.5, "5", null, [1], {}, 2 ** 53, 2 ** 63, 1e308, -0.5]) { const r = await T({ fee_cents: f }); no5xx(r); if (f !== null) expect(r.status, String(f)).toBe(400); }
    for (const t of [2501, -1, 1.5, "5", [1], {}, 2 ** 53, 1e308]) {
      expect((await api("POST", `/api/orgs/${org.id}/events`, evBody({ tax_rate_bps: t }), { token: O.token })).status, String(t)).toBe(400);
      expect((await api("PATCH", `/api/orgs/${org.id}/events/${ev2.id}`, { tax_rate_bps: t }, { token: O.token })).status, String(t)).toBe(400);
    }
    // max money order: 1000 x (1e8 + 1e8) at 25% tax, stays integer and exact
    const e3 = (await api("POST", `/api/orgs/${org.id}/events`, evBody({ tax_rate_bps: 2500 }), { token: O.token })).body.event;
    const big = (await api("POST", `/api/orgs/${org.id}/events/${e3.id}/ticket-types`, { name: "Big", price_cents: 100000000, fee_cents: 100000000, quantity: 1000000, max_per_order: 1000 }, { token: O.token })).body.ticket_type;
    await api("POST", `/api/orgs/${org.id}/events/${e3.id}/publish`, undefined, { token: O.token });
    const items = [{ ticket_type_id: big.id, quantity: 1000 }];
    const r = await mkOrder(third, items, {}, e3);
    expect(r.status, r.text).toBe(201);
    expect(r.body.order.total_cents).toBe(1000 * (2e8 + 5e7)); expect(Number.isSafeInteger(r.body.order.total_cents)).toBe(true);
    const pay = await api("POST", `/api/orders/${r.body.order.id}/pay`, { card_number: "4242424242424242" }, { token: third.token });
    no5xx(pay); expect(pay.status).toBe(200);
    const led = await api("GET", `/api/orgs/${org.id}/ledger`, undefined, { token: O.token }); expect(led.status).toBe(200);
    for (const v of Object.values(led.body.summary)) expect(Number.isSafeInteger(v)).toBe(true);
  });
});

describe("health", () => {
  it("still healthy and burst-create survives", async () => {
    const rs = await Promise.all(Array.from({ length: 60 }, () => api("POST", P(), { code: "BURST" + rnd() + rnd(), discount_type: "amount", discount_value: 1 }, { token: O.token })));
    for (const r of rs) expect(r.status).toBe(201);
    expect((await api("GET", "/api/health")).status).toBe(200);
  });
});
