import { describe, it, expect } from "vitest";
import { api, uniqueEmail, parallel, expectError } from "./helpers.ts";
import { execSync } from "node:child_process";

const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
// The SQL fixtures below bend the state; undo it so the whole-database invariant queries (ledger.test.ts) stay true.
const restoreFixture = (eid: string) => {
  sql(`UPDATE tickets SET status='valid' WHERE event_id='${eid}' AND status='void'`);
  sql(`UPDATE ticket_types tt SET sold_qty=(SELECT count(*) FROM tickets t WHERE t.ticket_type_id=tt.id AND t.status<>'void') WHERE tt.event_id='${eid}'`);
  sql(`UPDATE events SET status='published' WHERE id='${eid}'`);
};
const PW = "secret12345";
const slug = () => "j9-" + Math.random().toString(36).slice(2, 12);
const user = async (name = "T", email = uniqueEmail("o")) => { const r = await api("POST", "/api/auth/register", { email, password: PW, name }); if (r.status !== 201) throw new Error("reg " + r.text); return { email, token: r.body.token as string, id: r.body.user.id as string }; };
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
let k = 0; const key = () => `k-${Date.now()}-${k++}-${Math.random().toString(36).slice(2)}`;
async function setup(ttName = "GA") {
  const owner = await user(), staff = await user(), other = await user();
  const o = (await api("POST", "/api/orgs", { name: "Org", slug: slug() }, { token: owner.token })).body.org;
  await api("POST", `/api/orgs/${o.id}/members`, { email: staff.email, role: "staff" }, { token: owner.token });
  const mkEv = async () => {
    const e = (await api("POST", `/api/orgs/${o.id}/events`, EV, { token: owner.token })).body.event;
    const free = (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: ttName, price_cents: 0, quantity: 100, max_per_order: 100 }, { token: owner.token })).body.ticket_type;
    const paid = (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: "Paid", price_cents: 500, quantity: 100, max_per_order: 100 }, { token: owner.token })).body.ticket_type;
    const p = await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: owner.token });
    if (p.status !== 200) throw new Error("pub " + p.text);
    return { e, free, paid };
  };
  const ev = await mkEv();
  const buy = async (ee: any, tt: any, qty: number, buyer = owner) => {
    const r = await api("POST", `/api/events/${ee.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: qty }] }, { token: buyer.token, headers: { "idempotency-key": key() } });
    if (r.status !== 201) throw new Error("order " + r.text);
    if (r.body.order.status === "pending") { const p = await api("POST", `/api/orders/${r.body.order.id}/pay`, { card_number: "4242424242424242" }, { token: buyer.token }); if (p.status !== 200) throw new Error("pay " + p.text); return p.body; }
    return r.body;
  };
  return { owner, staff, other, o, ev, mkEv, buy, ci: (eid: string, code: any, tok: string, oid = o.id) => api("POST", `/api/orgs/${oid}/events/${eid}/check-in`, { code }, { token: tok }) };
}
const NOPE = "evt_AAAAAAAAAAAAAAAAAAAAAA";

describe("check-in contract", () => {
  it("200 {ticket} checked_in with timestamp; staff and owner; second -> 409", async () => {
    const s = await setup();
    const t = (await s.buy(s.ev.e, s.ev.free, 2)).tickets;
    const r = await s.ci(s.ev.e.id, t[0].code, s.staff.token);
    expect(r.status).toBe(200);
    expect(Object.keys(r.body)).toEqual(["ticket"]);
    expect(r.body.ticket.status).toBe("checked_in"); expect(r.body.ticket.id).toBe(t[0].id);
    expect(Date.parse(r.body.ticket.checked_in_at)).toBeGreaterThan(Date.now() - 60000);
    expect(r.body.ticket.checked_in_at).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    expect(Object.keys(r.body.ticket)).toEqual(expect.arrayContaining(["checked_in_at","code","created_at","event_id","fee_cents","holder_email","holder_name","id","order_id","price_cents","price_paid_cents","refunded_cents","seat","status","tax_cents","ticket_type_id","ticket_type_name"]));
    expectError(await s.ci(s.ev.e.id, t[0].code, s.owner.token), 409, "already_checked_in");
    expectError(await s.ci(s.ev.e.id, t[0].code, s.staff.token), 409, "already_checked_in");
    const r2 = await s.ci(s.ev.e.id, t[1].code, s.owner.token);
    expect(r2.status).toBe(200);
  });
  it("paid ticket checks in; code case-sensitive; code with whitespace is unknown", async () => {
    const s = await setup();
    const t = (await s.buy(s.ev.e, s.ev.free, 1)).tickets[0];
    expectError(await s.ci(s.ev.e.id, t.code.toLowerCase() === t.code ? t.code.toUpperCase() : t.code.toLowerCase(), s.owner.token), 404);
    expectError(await s.ci(s.ev.e.id, " " + t.code, s.owner.token), 404);
    expect((await s.ci(s.ev.e.id, t.code, s.owner.token)).status).toBe(200);
  });
  it("auth: 401 no token, 404 non-member and attendee, unknown org/event/code 404", async () => {
    const s = await setup();
    const t = (await s.buy(s.ev.e, s.ev.free, 1, s.other)).tickets[0];
    expectError(await api("POST", `/api/orgs/${s.o.id}/events/${s.ev.e.id}/check-in`, { code: t.code }), 401);
    expectError(await api("POST", `/api/orgs/${s.o.id}/events/${s.ev.e.id}/check-in`, { code: t.code }, { token: "garbage" }), 401);
    expectError(await s.ci(s.ev.e.id, t.code, s.other.token), 404); // attendee, not member
    expectError(await s.ci(NOPE, t.code, s.owner.token), 404);
    expectError(await s.ci(s.ev.e.id, t.code, s.owner.token, "org_AAAAAAAAAAAAAAAAAAAAAA"), 404);
    expectError(await s.ci(s.ev.e.id, "nonexistent-code", s.owner.token), 404);
    // other org's owner
    const o2 = await user(); const org2 = (await api("POST", "/api/orgs", { name: "O2", slug: slug() }, { token: o2.token })).body.org;
    expectError(await s.ci(s.ev.e.id, t.code, o2.token), 404);
    expectError(await s.ci(s.ev.e.id, t.code, o2.token, org2.id), 404); // event not in org2
    // untouched
    expect((await s.ci(s.ev.e.id, t.code, s.owner.token)).status).toBe(200);
  });
  it("check order: 404 before 400 (bad body on unknown event), 400 on bad code shapes", async () => {
    const s = await setup();
    expectError(await api("POST", `/api/orgs/${s.o.id}/events/${NOPE}/check-in`, {}, { token: s.owner.token }), 404);
    expectError(await api("POST", `/api/orgs/${s.o.id}/events/${s.ev.e.id}/check-in`, {}, { token: s.other.token }), 404); // non-member before 400
    for (const body of [{}, { code: "" }, { code: 5 }, { code: null }, { code: ["a"] }, { code: "x".repeat(129) }, { code: "a\u0000b" }, { code: {} }, { code: true }]) {
      expectError(await api("POST", `/api/orgs/${s.o.id}/events/${s.ev.e.id}/check-in`, body, { token: s.owner.token }), 400, "validation_error");
    }
    expectError(await api("POST", `/api/orgs/${s.o.id}/events/${s.ev.e.id}/check-in`, undefined, { token: s.owner.token, raw: "{bad", contentType: "application/json" }), 400, "validation_error");
    expectError(await api("POST", `/api/orgs/${s.o.id}/events/${s.ev.e.id}/check-in`, undefined, { token: s.owner.token, raw: "code=x", contentType: "text/plain" }), 400, "validation_error");
    expect((await api("POST", `/api/orgs/${s.o.id}/events/${s.ev.e.id}/check-in`, { code: "x".repeat(128) }, { token: s.owner.token })).status).toBe(404); // 128 allowed -> unknown
    // 409 vs 404: unknown code never 409
  });
  it("SQL-ish / LIKE-ish code is just unknown", async () => {
    const s = await setup();
    await s.buy(s.ev.e, s.ev.free, 1);
    for (const c of ["%", "_", "' OR '1'='1", "a%", "\\"]) expectError(await s.ci(s.ev.e.id, c, s.owner.token), 404);
  });
  it("ticket of another event of same org -> 404; of other org -> 404", async () => {
    const s = await setup();
    const ev2 = await s.mkEv();
    const t2 = (await s.buy(ev2.e, ev2.free, 1)).tickets[0];
    expectError(await s.ci(s.ev.e.id, t2.code, s.owner.token), 404);
    const o2 = await user(); const org2 = (await api("POST", "/api/orgs", { name: "O2", slug: slug() }, { token: o2.token })).body.org;
    const e3 = (await api("POST", `/api/orgs/${org2.id}/events`, EV, { token: o2.token })).body.event;
    expectError(await s.ci(e3.id, t2.code, o2.token, org2.id), 404);
    expect((await s.ci(ev2.e.id, t2.code, s.owner.token)).status).toBe(200);
  });
  it("void ticket -> 409 ticket_void (set via SQL; no pay/refund route in J9)", async () => {
    const s = await setup();
    const o = await s.buy(s.ev.e, s.ev.free, 2);
    const [a, b] = o.tickets;
    sql(`WITH v AS (UPDATE tickets SET status='void' WHERE id='${a.id}' RETURNING ticket_type_id) UPDATE ticket_types SET sold_qty = sold_qty - 1 WHERE id IN (SELECT ticket_type_id FROM v)`); // keep I2 true for the whole-DB check in ledger.test.ts
    expectError(await s.ci(s.ev.e.id, a.code, s.owner.token), 409, "ticket_void");
    expect((await s.ci(s.ev.e.id, b.code, s.owner.token)).status).toBe(200);
    const l = await api("GET", `/api/orgs/${s.o.id}/events/${s.ev.e.id}/attendees`, undefined, { token: s.owner.token });
    expect(l.body.items.find((x: any) => x.id === a.id).status).toBe("void");
    expect(l.body.items.find((x: any) => x.id === a.id).checked_in_at).toBeNull();
    restoreFixture(s.ev.e.id);
  });
  it("event cancelled (SQL): void tickets -> 409 ticket_void; valid ticket on cancelled event is not checked in", async () => {
    const s = await setup();
    const o = await s.buy(s.ev.e, s.ev.free, 2);
    await s.ci(s.ev.e.id, o.tickets[0].code, s.owner.token);
    sql(`UPDATE tickets SET status='void' WHERE event_id='${s.ev.e.id}'`);
    sql(`UPDATE ticket_types SET sold_qty = 0 WHERE event_id='${s.ev.e.id}'`);
    sql(`UPDATE events SET status='cancelled' WHERE id='${s.ev.e.id}'`);
    expectError(await s.ci(s.ev.e.id, o.tickets[1].code, s.owner.token), 409, "ticket_void");
    expectError(await s.ci(s.ev.e.id, o.tickets[0].code, s.owner.token), 409, "ticket_void");
    restoreFixture(s.ev.e.id);
  });
  it("cancelled event but ticket still valid (inconsistent SQL state): must not be checked in", async () => {
    const s = await setup();
    const o = await s.buy(s.ev.e, s.ev.free, 1);
    sql(`UPDATE events SET status='cancelled' WHERE id='${s.ev.e.id}'`);
    const r = await s.ci(s.ev.e.id, o.tickets[0].code, s.owner.token);
    expect(r.status).toBe(409);
    restoreFixture(s.ev.e.id);
  });
});

describe("check-in race (X8)", () => {
  it("100 parallel check-ins of one code -> exactly 1 x 200, 99 x 409 already_checked_in", async () => {
    const s = await setup();
    const t = (await s.buy(s.ev.e, s.ev.free, 1)).tickets[0];
    const rs = await parallel(100, (i) => s.ci(s.ev.e.id, t.code, i % 2 ? s.staff.token : s.owner.token));
    expect(rs.filter((r) => r.status === 200).length).toBe(1);
    expect(rs.filter((r) => r.status === 409 && r.body?.error?.code === "already_checked_in").length).toBe(99);
    expect(rs.filter((r) => r.status >= 500).length).toBe(0);
    const l = await api("GET", `/api/orgs/${s.o.id}/events/${s.ev.e.id}/attendees`, undefined, { token: s.owner.token });
    expect(l.body.items.filter((x: any) => x.status === "checked_in").length).toBe(1);
  }, 60000);
  it("parallel check-ins of different codes all succeed once each", async () => {
    const s = await setup();
    const ts = (await s.buy(s.ev.e, s.ev.free, 30)).tickets;
    const rs = await parallel(60, (i) => s.ci(s.ev.e.id, ts[i % 30].code, s.owner.token));
    expect(rs.filter((r) => r.status === 200).length).toBe(30);
    expect(rs.filter((r) => r.status === 409).length).toBe(30);
  }, 60000);
  it("checked_in_at is not changed by later attempts; check-in of ticket does not leak codes in 409", async () => {
    const s = await setup();
    const t = (await s.buy(s.ev.e, s.ev.free, 1)).tickets[0];
    await s.ci(s.ev.e.id, t.code, s.owner.token);
    const a = await api("GET", `/api/orgs/${s.o.id}/events/${s.ev.e.id}/attendees`, undefined, { token: s.owner.token });
    const at1 = a.body.items[0].checked_in_at;
    const r = await s.ci(s.ev.e.id, t.code, s.owner.token);
    expect(r.text).not.toContain(t.code);
    const b = await api("GET", `/api/orgs/${s.o.id}/events/${s.ev.e.id}/attendees`, undefined, { token: s.owner.token });
    expect(b.body.items[0].checked_in_at).toBe(at1);
  });
  it("owner-removed staff cannot check in (404)", async () => {
    const s = await setup();
    const t = (await s.buy(s.ev.e, s.ev.free, 1)).tickets[0];
    await api("DELETE", `/api/orgs/${s.o.id}/members/${(await api("GET", "/api/me", undefined, { token: s.staff.token })).body.user.id}`, undefined, { token: s.owner.token });
    expectError(await s.ci(s.ev.e.id, t.code, s.staff.token), 404);
  });
});
