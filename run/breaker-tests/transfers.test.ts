import { describe, it, expect } from "vitest";
import { api, uniqueEmail, parallel, expectError, API_URL } from "./helpers.ts";
import { execSync } from "node:child_process";

const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
const PW = "secret12345";
const slug = () => "j25-" + Math.random().toString(36).slice(2, 12);
const user = async (email = uniqueEmail("o")) => { const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); if (r.status !== 201) throw new Error("reg " + r.text); return { email, token: r.body.token as string }; };
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
let k = 0; const key = () => `k-${Date.now()}-${k++}-${Math.random().toString(36).slice(2)}`;
const NOTKT = "tkt_AAAAAAAAAAAAAAAAAAAAAA";

async function setup() {
  const owner = await user(), staff = await user(), buyer = await user(), friend = await user(), stranger = await user();
  const o = (await api("POST", "/api/orgs", { name: "Org", slug: slug() }, { token: owner.token })).body.org;
  await api("POST", `/api/orgs/${o.id}/members`, { email: staff.email, role: "staff" }, { token: owner.token });
  const e = (await api("POST", `/api/orgs/${o.id}/events`, EV, { token: owner.token })).body.event;
  const free = (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: "GA", price_cents: 0, quantity: 100, max_per_order: 100 }, { token: owner.token })).body.ticket_type;
  const paid = (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: "Paid", price_cents: 500, quantity: 100, max_per_order: 100 }, { token: owner.token })).body.ticket_type;
  expect((await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: owner.token })).status).toBe(200);
  const buy = async (tt: any, qty: number, who = buyer) => {
    const r = await api("POST", `/api/events/${e.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: qty }] }, { token: who.token, headers: { "idempotency-key": key() } });
    if (r.status !== 201) throw new Error("order " + r.text);
    if (r.body.order.status === "pending") { const p = await api("POST", `/api/orders/${r.body.order.id}/pay`, { card_number: "4242424242424242" }, { token: who.token }); if (p.status !== 200) throw new Error("pay " + p.text); return p.body; }
    return r.body;
  };
  const tr = (id: string, tok: string | undefined, to: any) => api("POST", `/api/tickets/${id}/transfer`, { to_email: to }, { token: tok });
  const get = (id: string, tok?: string) => api("GET", `/api/tickets/${id}`, undefined, { token: tok });
  const ci = (code: any, tok = owner.token) => api("POST", `/api/orgs/${o.id}/events/${e.id}/check-in`, { code }, { token: tok });
  const refund = (oid: string, ids: string[]) => api("POST", `/api/orgs/${o.id}/orders/${oid}/refunds`, { ticket_ids: ids }, { token: owner.token, headers: { "idempotency-key": key() } });
  return { owner, staff, buyer, friend, stranger, o, e, free, paid, buy, tr, get, ci, refund };
}

describe("transfer: happy path and visibility", () => {
  it("200 ticket without code; new code differs; holder_email lower-cased; count 1; id/order kept", async () => {
    const s = await setup();
    const b = await s.buy(s.free, 1); const t = b.tickets[0];
    expect(t.code).toBeTruthy();
    const to = s.friend.email.toUpperCase().replace("@EXAMPLE.TEST", "@example.test");
    const r = await s.tr(t.id, s.buyer.token, to.toUpperCase());
    expect(r.status, r.text).toBe(200);
    expect(r.body.ticket.code).toBeUndefined();
    expect(r.body.ticket.id).toBe(t.id); expect(r.body.ticket.order_id).toBe(t.order_id);
    expect(r.body.ticket.holder_email).toBe(to.toLowerCase());
    expect(r.body.ticket.status).toBe("valid");
    expect(r.body.ticket.price_cents).toBe(t.price_cents);
    if ("transfer_count" in r.body.ticket) expect(r.body.ticket.transfer_count).toBe(1);
    // new holder GET sees code, different from old
    const g = await s.get(t.id, s.friend.token);
    expect(g.status).toBe(200); expect(g.body.ticket.code).toBeTruthy(); expect(g.body.ticket.code).not.toBe(t.code);
    // buyer and others 404, same body as unknown
    const unk = await s.get(NOTKT, s.buyer.token);
    for (const tok of [s.buyer.token, s.stranger.token, s.staff.token, s.owner.token]) { const x = await s.get(t.id, tok); expectError(x, 404); expect(x.text).toBe(unk.text); }
    // me/tickets follows holder
    const mine = await api("GET", "/api/me/tickets", undefined, { token: s.friend.token });
    expect(mine.body.items?.map((x: any) => x.id) ?? mine.body.map?.((x: any) => x.id)).toContain(t.id);
    const old = await api("GET", "/api/me/tickets", undefined, { token: s.buyer.token });
    expect(old.text).not.toContain(t.id);
    // old code 404, new code works
    expectError(await s.ci(t.code), 404);
    expect((await s.ci(g.body.ticket.code)).status).toBe(200);
  });
  it("order views hide code for transferred ticket, show holder_email; untransferred keep code; staff view shows code", async () => {
    const s = await setup();
    const b = await s.buy(s.free, 2); const [t0, t1] = b.tickets;
    expect((await s.tr(t0.id, s.buyer.token, s.friend.email)).status).toBe(200);
    const check = (tickets: any[]) => {
      const a = tickets.find((x) => x.id === t0.id), c = tickets.find((x) => x.id === t1.id);
      expect(a.code).toBeUndefined(); expect(a.holder_email).toBe(s.friend.email.toLowerCase());
      expect(c.code).toBe(t1.code);
    };
    const o1 = await api("GET", `/api/orders/${b.order.id}`, undefined, { token: s.buyer.token });
    expect(o1.status).toBe(200); check(o1.body.tickets);
    const mo = await api("GET", "/api/me/orders", undefined, { token: s.buyer.token });
    expect(mo.status).toBe(200);
    expect(mo.text).not.toContain(t0.code);
    const o2 = await api("GET", `/api/orders/${b.order.id}`, undefined, { token: s.owner.token });
    const nt = o2.body.tickets.find((x: any) => x.id === t0.id);
    expect(nt.code).toBeTruthy(); expect(nt.code).not.toBe(t0.code);
    // attendee list shows current holder
    const at = await api("GET", `/api/orgs/${s.o.id}/events/${s.e.id}/attendees`, undefined, { token: s.staff.token });
    expect(JSON.stringify(at.body)).toContain(s.friend.email.toLowerCase());
    const csv = await api("GET", `/api/orgs/${s.o.id}/events/${s.e.id}/attendees.csv`, undefined, { token: s.staff.token });
    expect(csv.text).toContain(s.friend.email.toLowerCase());
    // old code leaks nowhere for buyer
    const all = o1.text + mo.text;
    expect(all).not.toContain(t0.code);
  });
  it("recipient without account can be target; later registers (mixed case) and holds", async () => {
    const s = await setup();
    const t = (await s.buy(s.free, 1)).tickets[0];
    const em = uniqueEmail("late");
    expect((await s.tr(t.id, s.buyer.token, em)).status).toBe(200);
    const late = await user(em.replace("late", "LATE"));
    // case: registered email differs in case from stored lower
    const g = await s.get(t.id, late.token);
    expect(g.status, g.text).toBe(200); expect(g.body.ticket.code).toBeTruthy();
  });
  it("holder with mixed-case account email can transfer (case-insensitive holder)", async () => {
    const s = await setup();
    const mixed = await user("MiXed-" + Date.now() + "@Example.Test");
    const t = (await s.buy(s.free, 1, mixed)).tickets[0];
    expect((await s.get(t.id, mixed.token)).status).toBe(200);
    expect((await s.tr(t.id, mixed.token, s.friend.email)).status).toBe(200);
  });
  it("imported ticket is transferable by its holder", async () => {
    const s = await setup();
    const em = uniqueEmail("imp"); const imp = await user(em);
    const fd = new FormData(); fd.set("file", new Blob([`email,name,ticket_type\n${em},Imp,GA\n`], { type: "text/csv" }), "a.csv");
    const ir = await fetch(`${API_URL}/api/orgs/${s.o.id}/events/${s.e.id}/attendees/import`, { method: "POST", headers: { authorization: `Bearer ${s.owner.token}` }, body: fd });
    expect(ir.status).toBe(200);
    const mine = await api("GET", "/api/me/tickets", undefined, { token: imp.token });
    const list = mine.body.items ?? mine.body; const t = list[0];
    expect(t).toBeTruthy();
    const r = await s.tr(t.id, imp.token, s.friend.email);
    expect(r.status, r.text).toBe(200);
  });
});

describe("transfer: errors and order", () => {
  it("auth + ids: 401 anon on both routes, unknown/long/garbage id 404", async () => {
    const s = await setup();
    const t = (await s.buy(s.free, 1)).tickets[0];
    expectError(await s.tr(t.id, undefined, s.friend.email), 401);
    expectError(await s.get(t.id), 401);
    expectError(await s.tr(t.id, "garbage", s.friend.email), 401);
    for (const id of [NOTKT, "x".repeat(5000), "nope", "%00", "tkt_" + "A".repeat(500)]) {
      expectError(await s.tr(id, s.buyer.token, s.friend.email), 404);
      expectError(await s.get(id, s.buyer.token), 404);
    }
  });
  it("404 before 400: non-holder with bad body gets 404; holder with bad body gets 400", async () => {
    const s = await setup();
    const t = (await s.buy(s.free, 1)).tickets[0];
    expectError(await s.tr(t.id, s.stranger.token, "garbage"), 404);
    expectError(await s.tr(t.id, s.stranger.token, undefined), 404);
    expectError(await s.tr(t.id, s.owner.token, s.friend.email), 404); // owner is not the holder
    expectError(await s.tr(t.id, s.staff.token, s.friend.email), 404);
    for (const bad of ["garbage", "", " ", "a@b", "a b@c.de", 5, null, undefined, "a@@b.co", "a".repeat(260) + "@b.co", s.buyer.email, s.buyer.email.toUpperCase(), "  " + s.buyer.email + " "]) {
      const r = await s.tr(t.id, s.buyer.token, bad);
      expectError(r, 400);
    }
    expectError(await api("POST", `/api/tickets/${t.id}/transfer`, undefined, { token: s.buyer.token, raw: "{bad" , }), 400);
    expectError(await api("POST", `/api/tickets/${t.id}/transfer`, undefined, { token: s.buyer.token, raw: "[]" }), 400);
    expect((await s.get(t.id, s.buyer.token)).body.ticket.holder_email).toBe(s.buyer.email.toLowerCase());
  });
  it("400 before 409: void ticket + invalid email -> 400; void + valid -> ticket_void", async () => {
    const s = await setup();
    const b = await s.buy(s.paid, 1); const t = b.tickets[0];
    expect((await s.refund(b.order.id, [t.id])).status).toBe(201);
    expectError(await s.tr(t.id, s.buyer.token, "garbage"), 400);
    expectError(await s.tr(t.id, s.buyer.token, s.friend.email), 409, "ticket_void");
  });
  it("ticket_checked_in; GET of checked-in ticket still works for holder", async () => {
    const s = await setup();
    const t = (await s.buy(s.free, 1)).tickets[0];
    expect((await s.ci(t.code)).status).toBe(200);
    expectError(await s.tr(t.id, s.buyer.token, s.friend.email), 409, "ticket_checked_in");
    expect((await s.get(t.id, s.buyer.token)).status).toBe(200);
  });
  it("transfer_closed: started, cancelled, draft event", async () => {
    const s = await setup();
    const ts = (await s.buy(s.free, 3)).tickets;
    sql(`UPDATE events SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id='${s.e.id}'`);
    expectError(await s.tr(ts[0].id, s.buyer.token, s.friend.email), 409, "transfer_closed");
    expectError(await s.tr(ts[0].id, s.buyer.token, "bad"), 400);
    sql(`UPDATE events SET starts_at = now() + interval '1 day', ends_at = now() + interval '2 day' WHERE id='${s.e.id}'`);
    expect((await s.tr(ts[0].id, s.buyer.token, s.friend.email)).status).toBe(200);
    const c = await api("POST", `/api/orgs/${s.o.id}/events/${s.e.id}/cancel`, undefined, { token: s.owner.token });
    expect(c.status).toBe(200);
    // cancel voids tickets: void wins over closed
    const r = await s.tr(ts[1].id, s.buyer.token, s.friend.email);
    expectError(r, 409);
    expect(["ticket_void", "transfer_closed"]).toContain(r.body.error.code);
  });
  it("limit: 3 transfers ok (round trip allowed through third parties), 4th -> transfer_limit_reached; count 3 at DB", async () => {
    const s = await setup();
    const t = (await s.buy(s.free, 1)).tickets[0];
    const hops = [s.buyer, s.friend, s.stranger, s.staff];
    for (let i = 0; i < 3; i++) expect((await s.tr(t.id, hops[i].token, hops[i + 1].email)).status).toBe(200);
    expectError(await s.tr(t.id, hops[3].token, s.buyer.email), 409, "transfer_limit_reached");
    expectError(await s.tr(t.id, hops[3].token, "bad"), 400);
    expect(sql(`SELECT transfer_count FROM tickets WHERE id='${t.id}'`)).toBe("3");
    expect((await s.get(t.id, hops[3].token)).status).toBe(200);
  });
  it("refund of transferred ticket by owner voids it for new holder; new holder transfer -> ticket_void", async () => {
    const s = await setup();
    const b = await s.buy(s.paid, 1); const t = b.tickets[0];
    expect((await s.tr(t.id, s.buyer.token, s.friend.email)).status).toBe(200);
    expect((await s.refund(b.order.id, [t.id])).status).toBe(201);
    const g = await s.get(t.id, s.friend.token);
    expect(g.body.ticket.status).toBe("void");
    expectError(await s.tr(t.id, s.friend.token, s.stranger.email), 409, "ticket_void");
  });
  it("transfer to self-case-variant of holder is 400, not a count bump", async () => {
    const s = await setup();
    const t = (await s.buy(s.free, 1)).tickets[0];
    expectError(await s.tr(t.id, s.buyer.token, s.buyer.email.toUpperCase()), 400);
    expect(sql(`SELECT transfer_count FROM tickets WHERE id='${t.id}'`)).toBe("0");
  });
  it("injection-ish to_email does not 5xx", async () => {
    const s = await setup();
    const t = (await s.buy(s.free, 1)).tickets[0];
    for (const v of ["a'; DROP TABLE tickets;--@x.co", "\u0000@x.co", "a@x.co\u0000", "<script>@x.co", "é@ü.co", "a@x.co,b@y.co"]) {
      const r = await s.tr(t.id, s.buyer.token, v);
      expect(r.status, v).toBeLessThan(500);
    }
  });
});

describe("transfer: races", () => {
  it("double transfer of same ticket: exactly one 200, others 404, no 5xx", async () => {
    const s = await setup();
    for (let round = 0; round < 5; round++) {
      const t = (await s.buy(s.free, 1)).tickets[0];
      const tos = Array.from({ length: 8 }, () => uniqueEmail("to"));
      const rs = await parallel(8, (i) => s.tr(t.id, s.buyer.token, tos[i]));
      expect(rs.filter((r) => r.status === 200).length, rs.map((r) => r.status).join()).toBe(1);
      expect(rs.filter((r) => r.status === 404).length).toBe(7);
      expect(sql(`SELECT transfer_count FROM tickets WHERE id='${t.id}'`)).toBe("1");
    }
  });
  it("transfer vs old-code check-in: exactly one outcome, consistent", async () => {
    const s = await setup();
    for (let round = 0; round < 12; round++) {
      const t = (await s.buy(s.free, 1)).tickets[0];
      const [a, c] = await Promise.all([s.tr(t.id, s.buyer.token, s.friend.email), s.ci(t.code)]);
      expect(a.status, a.text).toBeLessThan(500); expect(c.status, c.text).toBeLessThan(500);
      if (a.status === 200) { expect(c.status).toBe(404); expect(sql(`SELECT status FROM tickets WHERE id='${t.id}'`)).toBe("valid"); }
      else { expectError(a, 409, "ticket_checked_in"); expect(c.status).toBe(200); expect(sql(`SELECT status FROM tickets WHERE id='${t.id}'`)).toBe("checked_in"); }
    }
  });
  it("transfer vs refund: void -> transfer 409 ticket_void, or transferred then refunded", async () => {
    const s = await setup();
    for (let round = 0; round < 12; round++) {
      const b = await s.buy(s.paid, 1); const t = b.tickets[0];
      const [a, r] = await Promise.all([s.tr(t.id, s.buyer.token, s.friend.email), s.refund(b.order.id, [t.id])]);
      expect(a.status, a.text).toBeLessThan(500); expect(r.status, r.text).toBeLessThan(500);
      expect(r.status, r.text).toBe(201); // refund must succeed either way (not checked in)
      expect(sql(`SELECT status FROM tickets WHERE id='${t.id}'`)).toBe("void");
      if (a.status !== 200) expectError(a, 409, "ticket_void");
    }
  });
  it("transfer vs transfer-chain: concurrent transfers by successive holders never exceed 3", async () => {
    const s = await setup();
    const t = (await s.buy(s.free, 1)).tickets[0];
    const people = await Promise.all(Array.from({ length: 6 }, () => user()));
    await s.tr(t.id, s.buyer.token, people[0].email);
    const rs = await parallel(12, (i) => s.tr(t.id, people[i % 6].token, uniqueEmail("x")));
    for (const r of rs) expect(r.status).toBeLessThan(500);
    expect(Number(sql(`SELECT transfer_count FROM tickets WHERE id='${t.id}'`))).toBeLessThanOrEqual(3);
  });
  it("transfer vs event cancel: no 5xx, consistent", async () => {
    const s = await setup();
    const ts = (await s.buy(s.free, 6)).tickets;
    const rs = await Promise.all([api("POST", `/api/orgs/${s.o.id}/events/${s.e.id}/cancel`, undefined, { token: s.owner.token }), ...ts.map((t) => s.tr(t.id, s.buyer.token, s.friend.email))]);
    for (const r of rs) expect(r.status, r.text).toBeLessThan(500);
    expect(sql(`SELECT count(*) FROM tickets WHERE event_id='${s.e.id}' AND status<>'void'`)).toBe("0");
  });
});

describe("transfer: security", () => {
  it("code never in any ticket-bearing response for the wrong viewer", async () => {
    const s = await setup();
    const b = await s.buy(s.free, 1); const t = b.tickets[0];
    const r = await s.tr(t.id, s.buyer.token, s.friend.email);
    const newCode = sql(`SELECT code FROM tickets WHERE id='${t.id}'`);
    expect(r.text).not.toContain(newCode); expect(r.text).not.toContain(t.code);
    for (const p of [`/api/orders/${b.order.id}`, `/api/me/orders`, `/api/me/tickets`]) {
      const x = await api("GET", p, undefined, { token: s.buyer.token });
      expect(x.text, p).not.toContain(newCode); expect(x.text, p).not.toContain(t.code);
    }
    for (const p of [`/api/orders/${b.order.id}`, `/api/me/orders`, `/api/me/tickets`, `/api/tickets/${t.id}`]) {
      const x = await api("GET", p, undefined, { token: s.stranger.token });
      expect(x.text, p).not.toContain(newCode);
    }
    const x = await api("GET", `/api/orders/${b.order.id}`, undefined, { token: s.stranger.token });
    expectError(x, 404);
    // an old code cannot be used by anyone, incl. as the new code in another event org
    expectError(await s.ci(t.code, s.staff.token), 404);
  });
  it("buyer-after-transfer cannot transfer again or read; new holder-of-other-ticket IDOR", async () => {
    const s = await setup();
    const a = (await s.buy(s.free, 1)).tickets[0]; const c = (await s.buy(s.free, 1, s.stranger)).tickets[0];
    await s.tr(a.id, s.buyer.token, s.friend.email);
    expectError(await s.tr(a.id, s.buyer.token, s.stranger.email), 404);
    expectError(await s.tr(c.id, s.buyer.token, s.buyer.email), 404);
    expectError(await s.get(c.id, s.buyer.token), 404);
    expect(sql(`SELECT holder_email FROM tickets WHERE id='${c.id}'`)).toBe(s.stranger.email.toLowerCase());
  });
  it("recipient who registers later with same email in other case cannot be pre-empted; mass-assignment in body ignored", async () => {
    const s = await setup();
    const t = (await s.buy(s.free, 1)).tickets[0];
    const r = await api("POST", `/api/tickets/${t.id}/transfer`, { to_email: s.friend.email, status: "void", transfer_count: -5, holder_email: s.stranger.email, code: "x" }, { token: s.buyer.token });
    expect([200, 400]).toContain(r.status);
    if (r.status === 200) { expect(r.body.ticket.holder_email).toBe(s.friend.email.toLowerCase()); expect(r.body.ticket.status).toBe("valid"); expect(sql(`SELECT transfer_count FROM tickets WHERE id='${t.id}'`)).toBe("1"); }
  });
});
