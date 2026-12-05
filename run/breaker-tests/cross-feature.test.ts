// Step 7 (short) cross-feature: promo + seats + fees + tax, refund, event cancel, transfer. DC_PROJECT / WT_RUN for sql.
import { describe, it, expect } from "vitest";
import { execSync } from "node:child_process";
import { api, uniqueEmail } from "./helpers.ts";

const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q.replace(/"/g, '\\"')}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
const PW = "secret12345", OK = "4242424242424242";
let k = 0; const key = () => `x-${Date.now()}-${k++}-${Math.random()}`;
const user = async () => { const email = uniqueEmail("x"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token as string }; };
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00", tax_rate_bps: 1300 };
const halfUp = (x: number, bps: number) => Math.floor((x * bps + 5000) / 10000);

async function setup() {
  const u = await user(), buyer = await user(), friend = await user();
  const o = (await api("POST", "/api/orgs", { name: "O", slug: "x-" + Math.random().toString(36).slice(2, 12) }, { token: u.token })).body.org;
  const e = (await api("POST", `/api/orgs/${o.id}/events`, EV, { token: u.token })).body.event;
  const base = `/api/orgs/${o.id}/events/${e.id}`;
  const seated = (await api("POST", `${base}/ticket-types`, { name: "S", price_cents: 1001, fee_cents: 150, seats: ["A1", "A2", "A3", "A4"], max_per_order: 10 }, { token: u.token })).body.ticket_type;
  const plain = (await api("POST", `${base}/ticket-types`, { name: "P", price_cents: 777, fee_cents: 33, quantity: 50, max_per_order: 10 }, { token: u.token })).body.ticket_type;
  await api("POST", `${base}/publish`, undefined, { token: u.token });
  const promo = (await api("POST", `${base}/promo-codes`, { code: "P" + Math.random().toString(36).slice(2, 8), discount_type: "percent", discount_value: 15 }, { token: u.token })).body.promo_code;
  const order = async (items: any[], who = buyer, promo_code?: string) => {
    const c = await api("POST", `/api/events/${e.id}/orders`, { items, ...(promo_code ? { promo_code } : {}) }, { token: who.token, headers: { "idempotency-key": key() } });
    expect(c.status, c.text).toBe(201);
    const p = await api("POST", `/api/orders/${c.body.order.id}/pay`, { card_number: OK }, { token: who.token });
    expect(p.status, p.text).toBe(200); return p.body;
  };
  const ledger = async () => (await api("GET", `/api/orgs/${o.id}/ledger`, undefined, { token: u.token })).body.summary;
  const refund = (oid: string, ids: string[]) => api("POST", `/api/orgs/${o.id}/orders/${oid}/refunds`, { ticket_ids: ids }, { token: u.token, headers: { "idempotency-key": key() } });
  const seatMap = async () => { const r = await api("GET", `/api/events/${e.id}/ticket-types/${seated.id}/seats?limit=100`); if (r.status !== 200) return { _status: r.status } as any; return Object.fromEntries(r.body.items.map((x: any) => [x.label, x.status])); };
  return { u, buyer, friend, o, e, base, seated, plain, promo, order, ledger, refund, seatMap };
}
const identities = (orgId: string) => {
  expect(sql(`select id from orders where org_id='${orgId}' and total_cents <> subtotal_cents - discount_cents + fees_cents + tax_cents`)).toBe("");
  expect(sql(`select o.id from orders o where o.org_id='${orgId}' and o.status not in ('pending','cancelled') and (o.fees_cents<>(select coalesce(sum(fee_cents),0) from tickets t where t.order_id=o.id) or o.tax_cents<>(select coalesce(sum(tax_cents),0) from tickets t where t.order_id=o.id) or o.subtotal_cents-o.discount_cents<>(select coalesce(sum(price_paid_cents),0) from tickets t where t.order_id=o.id))`)).toBe("");
  expect(sql(`select r.id from refunds r join orders o on o.id=r.order_id where o.org_id='${orgId}' and r.amount_cents <> (select coalesce(sum(t.refunded_cents),0) from refund_tickets rt join tickets t on t.id=rt.ticket_id where rt.refund_id=r.id)`)).toBe("");
};

describe("cross-feature: promo + seats + fees + tax", () => {
  it("one order with all three: amounts, refund one seated, then event cancel; ledger identities hold", async () => {
    const s = await setup();
    const paid = await s.order([{ ticket_type_id: s.seated.id, seats: ["A1", "A3"] }, { ticket_type_id: s.plain.id, quantity: 2 }], s.buyer, s.promo.code);
    const o = paid.order, T = paid.tickets;
    expect(T).toHaveLength(4);
    const disc = (p: number) => Math.floor(p * 15 / 100);
    const pp = (p: number) => p - disc(p);
    const exp = (p: number, f: number) => ({ pp: pp(p), f, tax: halfUp(pp(p) + f, 1300) });
    const es = exp(1001, 150), ep = exp(777, 33);
    expect(o.subtotal_cents).toBe(2 * 1001 + 2 * 777);
    expect(o.fees_cents).toBe(2 * 150 + 2 * 33);
    expect(o.tax_cents).toBe(2 * es.tax + 2 * ep.tax);
    expect(o.total_cents).toBe(o.subtotal_cents - o.discount_cents + o.fees_cents + o.tax_cents);
    expect(o.discount_cents).toBeGreaterThan(0);
    const seatsOf = T.filter((t: any) => t.ticket_type_id === s.seated.id).map((t: any) => t.seat).sort();
    expect(seatsOf).toEqual(["A1", "A3"]);
    expect(await s.seatMap()).toEqual({ A1: "sold", A2: "available", A3: "sold", A4: "available" });
    let L = await s.ledger(); expect(L.gross_cents).toBe(o.total_cents); expect(L.fees_cents).toBe(o.fees_cents); expect(L.tax_cents).toBe(o.tax_cents);
    identities(s.o.id);
    // refund one seated ticket: paid + tax, fee kept; seat freed
    const st = T.find((t: any) => t.seat === "A1");
    const r = await s.refund(o.id, [st.id]); expect(r.status, r.text).toBe(201);
    expect(r.body.refund.amount_cents).toBe(es.pp + es.tax);
    expect(await s.seatMap()).toMatchObject({ A1: "available", A3: "sold" });
    L = await s.ledger(); expect(L.net_cents).toBe(L.gross_cents - L.refunded_cents); expect(L.refunded_cents).toBe(es.pp + es.tax);
    identities(s.o.id);
    // cancel event: rest refunded paid+fee+tax
    const c = await api("POST", `${s.base}/cancel`, undefined, { token: s.u.token }); expect(c.status, c.text).toBe(200);
    L = await s.ledger();
    const keptFee = es.f; // fee of the normally refunded ticket stays
    expect(L.refunded_cents).toBe(o.total_cents - keptFee);
    expect(L.net_cents).toBe(keptFee); expect(L.fees_cents).toBe(keptFee); expect(L.tax_cents).toBe(0);
    expect(sql(`select count(*) from tickets t join orders o on o.id=t.order_id where o.org_id='${s.o.id}' and t.status<>'void'`)).toBe("0");
    expect(sql(`select count(*) from tickets t join orders o on o.id=t.order_id where o.org_id='${s.o.id}' and t.refunded_cents is null`)).toBe("0");
    { const m = await s.seatMap(); if (!m._status) expect(m).toEqual({ A1: "available", A2: "available", A3: "available", A4: "available" }); else expect(m._status).toBe(404); }
    identities(s.o.id);
    expect(sql(`select redemptions from promo_codes where id='${s.promo.id}'`)).toBe(sql(`select count(*) from promo_redemptions where promo_id='${s.promo.id}' and released_at is null`));
  });
});

describe("cross-feature: transfer", () => {
  it("transfer of a seated, discounted, fee+tax ticket keeps seat and money; then refund by owner org; new holder cannot be double-booked", async () => {
    const s = await setup();
    const paid = await s.order([{ ticket_type_id: s.seated.id, seats: ["A2", "A4"] }], s.buyer, s.promo.code);
    const t = paid.tickets.find((x: any) => x.seat === "A2");
    const before = sql(`select price_paid_cents||','||fee_cents||','||tax_cents||','||seat||','||ticket_type_id from tickets where id='${t.id}'`);
    const tr = await api("POST", `/api/tickets/${t.id}/transfer`, { to_email: s.friend.email }, { token: s.buyer.token });
    expect(tr.status, tr.text).toBe(200);
    expect(tr.body.ticket.seat).toBe("A2");
    expect([tr.body.ticket.price_paid_cents, tr.body.ticket.fee_cents, tr.body.ticket.tax_cents]).toEqual(before.split(",").slice(0, 3).map(Number));
    expect(sql(`select price_paid_cents||','||fee_cents||','||tax_cents||','||seat||','||ticket_type_id from tickets where id='${t.id}'`)).toBe(before);
    expect(await s.seatMap()).toMatchObject({ A2: "sold", A4: "sold" });
    // new holder cannot be sold the same seat again
    const again = await api("POST", `/api/events/${s.e.id}/orders`, { items: [{ ticket_type_id: s.seated.id, seats: ["A2"] }] }, { token: s.friend.token, headers: { "idempotency-key": key() } });
    expect(again.status).toBe(409);
    // ledger unchanged by transfer
    const L0 = await s.ledger(); expect(L0.gross_cents).toBe(paid.order.total_cents);
    // transfer then refund by org
    const r = await s.refund(paid.order.id, [t.id]); expect(r.status, r.text).toBe(201);
    const [pp, f, tx] = before.split(",").map(Number);
    expect(r.body.refund.amount_cents).toBe(pp + tx);
    expect(await s.seatMap()).toMatchObject({ A2: "available", A4: "sold" });
    // refunded ticket cannot be transferred again; ledger consistent
    const tr2 = await api("POST", `/api/tickets/${t.id}/transfer`, { to_email: s.buyer.email }, { token: s.friend.token });
    expect(tr2.status).toBeGreaterThanOrEqual(400); expect(tr2.status).toBeLessThan(500);
    const L = await s.ledger(); expect(L.refunded_cents).toBe(pp + tx); expect(L.net_cents).toBe(L.gross_cents - L.refunded_cents);
    expect(L.fees_cents).toBe(2 * f);
    identities(s.o.id);
    // cancel event after transfer: all voided, ledger zero tax
    expect((await api("POST", `${s.base}/cancel`, undefined, { token: s.u.token })).status).toBe(200);
    const L2 = await s.ledger(); expect(L2.tax_cents).toBe(0); expect(L2.net_cents).toBe(f);
    { const m = await s.seatMap(); if (!m._status) expect(m).toEqual({ A1: "available", A2: "available", A3: "available", A4: "available" }); else expect(m._status).toBe(404); }
    identities(s.o.id);
  });
});
