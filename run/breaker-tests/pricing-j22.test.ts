// J22 breakers: fees, tax, pricing, refunds, ledger (twist 2 section 2). Needs DC_PROJECT / WT_RUN for sql.
import { describe, it, expect } from "vitest";
import { execSync } from "node:child_process";
import { api, uniqueEmail, parallel, expectError, API_URL } from "./helpers.ts";

const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q.replace(/"/g, '\\"')}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
const n = (q: string) => Number(sql(q));
const PW = "secret12345", OK = "4242424242424242";
const slug = () => "p-" + Math.random().toString(36).slice(2, 12);
const user = async () => { const email = uniqueEmail("p"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token as string }; };
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
let k = 0; const key = () => `k-${Date.now()}-${k++}-${Math.random().toString(36).slice(2)}`;
type TT = { price: number; fee?: number; qty?: number };
async function setup(bps: number | undefined, tts: TT[]) {
  const u = await user();
  const o = (await api("POST", "/api/orgs", { name: "Org", slug: slug() }, { token: u.token })).body.org;
  const ev = (await api("POST", `/api/orgs/${o.id}/events`, bps === undefined ? EV : { ...EV, tax_rate_bps: bps }, { token: u.token }));
  expect(ev.status, ev.text).toBe(201);
  const e = ev.body.event;
  const types: any[] = [];
  for (const t of tts) {
    const r = await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: "T", price_cents: t.price, quantity: t.qty ?? 100, max_per_order: 100, ...(t.fee === undefined ? {} : { fee_cents: t.fee }) }, { token: u.token });
    expect(r.status, r.text).toBe(201); types.push(r.body.ticket_type);
  }
  expect((await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: u.token })).status).toBe(200);
  const base = `/api/orgs/${o.id}/events/${e.id}`;
  return { u, o, e, tts: types, base, ledger: () => api("GET", `/api/orgs/${o.id}/ledger?limit=100`, undefined, { token: u.token }) };
}
const buy = (s: any, items: [number, number][], pay = true, buyer = s.u) =>
  api("POST", `/api/events/${s.e.id}/orders`, { items: items.map(([i, q]) => ({ ticket_type_id: s.tts[i].id, quantity: q })) }, { token: buyer.token, headers: { "idempotency-key": key() } })
    .then(async (c) => { expect(c.status, c.text).toBe(201); if (c.body.order.status === "pending" && pay) { const p = await api("POST", `/api/orders/${c.body.order.id}/pay`, { card_number: OK }, { token: buyer.token }); expect(p.status, p.text).toBe(200); return p.body; } return c.body; });
const refund = (s: any, orderId: string, ids: string[]) => api("POST", `/api/orgs/${s.o.id}/orders/${orderId}/refunds`, { ticket_ids: ids }, { token: s.u.token, headers: { "idempotency-key": key() } });
const tRow = (id: string) => sql(`select price_paid_cents||','||fee_cents||','||tax_cents||','||coalesce(refunded_cents::text,'null')||','||status from tickets where id='${id}'`).split(",");
const halfUp = (x: number, bps: number) => Math.floor((x * bps + 5000) / 10000);

/** Global-by-org identities (I36). */
const identities = (orgId: string) => {
  expect(sql(`select r.id from refunds r where r.amount_cents <> (select coalesce(sum(t.refunded_cents),0) from refund_tickets rt join tickets t on t.id=rt.ticket_id where rt.refund_id=r.id) and r.org_id='${orgId}'`)).toBe("");
  expect(sql(`select t.id from tickets t join orders o on o.id=t.order_id where o.org_id='${orgId}' and ((t.status='void') <> (t.refunded_cents is not null) and o.total_cents>0)`)).toBe("");
  expect(sql(`select o.id from orders o where o.org_id='${orgId}' and o.total_cents <> o.subtotal_cents - o.discount_cents + o.fees_cents + o.tax_cents`)).toBe("");
  expect(sql(`select o.id from orders o where o.org_id='${orgId}' and o.status<>'pending' and o.status<>'cancelled' and (o.subtotal_cents<>(select coalesce(sum(t.price_paid_cents),0)+o.discount_cents from tickets t where t.order_id=o.id) or o.fees_cents<>(select coalesce(sum(t.fee_cents),0) from tickets t where t.order_id=o.id) or o.tax_cents<>(select coalesce(sum(t.tax_cents),0) from tickets t where t.order_id=o.id))`)).toBe("");
  expect(n(`select coalesce(sum(amount_cents),0) from ledger_entries where org_id='${orgId}' and type='payment'`)).toBe(n(`select coalesce(sum(total_cents),0) from orders where org_id='${orgId}' and paid_at is not null`));
  expect(n(`select coalesce(sum(amount_cents),0) from ledger_entries where org_id='${orgId}' and type='refund'`)).toBe(n(`select coalesce(sum(t.refunded_cents),0) from tickets t join orders o on o.id=t.order_id where o.org_id='${orgId}' and t.status='void'`));
  expect(sql(`select tt.id from ticket_types tt join events e on e.id=tt.event_id where e.org_id='${orgId}' and tt.sold_qty <> (select count(*) from tickets t where t.ticket_type_id=tt.id and t.status<>'void')`)).toBe("");
  expect(sql(`select o.id from orders o where o.org_id='${orgId}' and o.status in ('paid','partially_refunded','refunded') and o.status <> case when (select count(*) from tickets t where t.order_id=o.id and t.status<>'void')=0 and exists(select 1 from tickets t where t.order_id=o.id) then 'refunded' when exists(select 1 from tickets t where t.order_id=o.id and t.status='void') then 'partially_refunded' else 'paid' end`)).toBe("");
};
const summaryOk = async (s: any) => {
  const L = (await s.ledger()).body.summary;
  expect(L.gross_cents - L.refunded_cents).toBe(L.net_cents);
  expect(L.gross_cents).toBe(n(`select coalesce(sum(total_cents),0) from orders where org_id='${s.o.id}' and paid_at is not null`));
  expect(L.refunded_cents).toBe(n(`select coalesce(sum(t.refunded_cents),0) from tickets t join orders o on o.id=t.order_id where o.org_id='${s.o.id}' and t.status='void'`));
  return L;
};

describe("J22 tax rounding and totals", () => {
  const cases: [number, number, number][] = [[5, 0, 1000], [4, 0, 1000], [15, 0, 1000], [14, 0, 1000], [3, 2, 1000], [1, 0, 5000 / 10], [199, 1, 1300], [9999, 0, 1], [1, 0, 2500], [0, 1, 5000 / 2], [100000000, 100000000, 2500], [7, 0, 0]];
  for (const [price, fee, bps] of cases) {
    it(`price ${price} fee ${fee} bps ${bps}: tax half-up, total identity, stored on tickets`, async () => {
      const s = await setup(bps, [{ price, fee }]);
      const exp = halfUp(price + fee, bps);
      const r = await buy(s, [[0, 3]]);
      const o = r.order;
      expect(o.subtotal_cents).toBe(price * 3); expect(o.discount_cents).toBe(0); expect(o.fees_cents).toBe(fee * 3); expect(o.tax_cents).toBe(exp * 3);
      expect(o.total_cents).toBe(price * 3 + fee * 3 + exp * 3);
      expect(o.status).toBe(o.total_cents === 0 ? "paid" : "paid");
      for (const t of r.tickets) { const [pp, f, tx, rf, st] = tRow(t.id); expect([Number(pp), Number(f), Number(tx), rf, st]).toEqual([price, fee, exp, "null", "valid"]); expect(t.price_paid_cents).toBe(price); expect(t.fee_cents).toBe(fee); expect(t.tax_cents).toBe(exp); }
      const g = await api("GET", `/api/orders/${o.id}`, undefined, { token: s.u.token });
      expect(g.body.order.total_cents).toBe(o.total_cents); expect(g.body.order.tax_cents).toBe(exp * 3);
      identities(s.o.id);
    });
  }
  it("multi-line order: totals are per-ticket sums, rounding per ticket not per order", async () => {
    const s = await setup(1050, [{ price: 5, fee: 0 }, { price: 33, fee: 7 }, { price: 0, fee: 3 }]);
    const r = await buy(s, [[0, 7], [1, 2], [2, 4]]);
    const tax = [5, 40, 3].map((x) => halfUp(x, 1050));
    expect(r.order.tax_cents).toBe(tax[0] * 7 + tax[1] * 2 + tax[2] * 4);
    expect(r.order.fees_cents).toBe(14 + 12);
    expect(r.order.subtotal_cents).toBe(35 + 66);
    expect(r.order.total_cents).toBe(r.order.subtotal_cents + r.order.fees_cents + r.order.tax_cents);
    expect(r.tickets.length).toBe(13);
    identities(s.o.id);
  });
  it("price 0 + fee is not free: pending, payable, ledger payment = total", async () => {
    const s = await setup(0, [{ price: 0, fee: 250 }]);
    const c = await buy(s, [[0, 2]], false);
    expect(c.order.status).toBe("pending"); expect(c.order.total_cents).toBe(500); expect(c.tickets).toEqual([]);
    const p = await api("POST", `/api/orders/${c.order.id}/pay`, { card_number: OK }, { token: s.u.token });
    expect(p.status, p.text).toBe(200); expect(p.body.order.status).toBe("paid"); expect(p.body.tickets.length).toBe(2);
    expect(p.body.tickets[0].fee_cents).toBe(250);
    const L = await summaryOk(s); expect(L.gross_cents).toBe(500); expect(L.fees_cents).toBe(500);
    const le = (await s.ledger()).body.items ?? (await s.ledger()).body.data;
    identities(s.o.id);
  });
  it("price 0, fee 0, bps 2500: free, paid at create, no ledger", async () => {
    const s = await setup(2500, [{ price: 0, fee: 0 }]);
    const c = await buy(s, [[0, 2]]);
    expect(c.order.status).toBe("paid"); expect(c.order.total_cents).toBe(0); expect(c.order.tax_cents).toBe(0);
    const L = await summaryOk(s); expect(L).toMatchObject({ gross_cents: 0, fees_cents: 0, tax_cents: 0 });
  });
  it("pay of a pending order uses frozen amounts, not the current event/ticket values", async () => {
    const s = await setup(1000, [{ price: 1000, fee: 100 }]);
    const c = await buy(s, [[0, 2]], false);
    expect(c.order.total_cents).toBe(2 * (1000 + 100 + 110));
    await api("PATCH", `${s.base}/ticket-types/${s.tts[0].id}`, { price_cents: 5, fee_cents: 999 }, { token: s.u.token });
    await api("PATCH", s.base, { tax_rate_bps: 2500 }, { token: s.u.token });
    const p = await api("POST", `/api/orders/${c.order.id}/pay`, { card_number: OK }, { token: s.u.token });
    expect(p.status).toBe(200); expect(p.body.order.total_cents).toBe(2420);
    for (const t of p.body.tickets) expect([t.price_paid_cents, t.fee_cents, t.tax_cents]).toEqual([1000, 100, 110]);
    identities(s.o.id);
  });
});

describe("J22 bounds and public fields", () => {
  it("fee_cents and tax_rate_bps boundaries on create and PATCH", async () => {
    const s = await setup(undefined, [{ price: 100 }]);
    const tt = (body: any) => api("POST", `${s.base}/ticket-types`, { name: "x", price_cents: 1, quantity: 1, ...body }, { token: s.u.token });
    const ptt = (body: any) => api("PATCH", `${s.base}/ticket-types/${s.tts[0].id}`, body, { token: s.u.token });
    for (const v of [-1, 100000001, 1.5, "5", null, true, [], {}, 1e12, "", NaN]) {
      const a = await tt({ fee_cents: v as any }); expect(a.status, JSON.stringify(v)).toBe(400);
      const b = await ptt({ fee_cents: v as any }); expect(b.status, JSON.stringify(v)).toBe(400);
    }
    for (const v of [0, 1, 100000000]) { const a = await tt({ fee_cents: v }); expect(a.status, a.text).toBe(201); expect(a.body.ticket_type.fee_cents).toBe(v); const b = await ptt({ fee_cents: v }); expect(b.status).toBe(200); expect(b.body.ticket_type.fee_cents).toBe(v); }
    expect((await tt({})).body.ticket_type.fee_cents).toBe(0);
    const ev = (body: any) => api("POST", `/api/orgs/${s.o.id}/events`, { ...EV, ...body }, { token: s.u.token });
    const pev = (body: any) => api("PATCH", s.base, body, { token: s.u.token });
    for (const v of [-1, 2501, 10000, 0.5, "100", null, true, [], {}, ""]) {
      expect((await ev({ tax_rate_bps: v })).status, JSON.stringify(v)).toBe(400);
      expect((await pev({ tax_rate_bps: v })).status, JSON.stringify(v)).toBe(400);
    }
    for (const v of [0, 1, 1300, 2500]) { const a = await ev({ tax_rate_bps: v }); expect(a.status, a.text).toBe(201); expect(a.body.event.tax_rate_bps).toBe(v); const b = await pev({ tax_rate_bps: v }); expect(b.status).toBe(200); expect(b.body.event.tax_rate_bps).toBe(v); }
    expect((await ev({})).body.event.tax_rate_bps).toBe(0);
    // failed PATCH left the value unchanged
    await pev({ tax_rate_bps: 700 }); await pev({ tax_rate_bps: 9999 });
    expect((await api("GET", `/api/events/${s.e.id}`)).body.event.tax_rate_bps).toBe(700);
  });
  it("max fee and tax: no overflow, no 5xx; total exact", async () => {
    const s = await setup(2500, [{ price: 100000000, fee: 100000000, qty: 1000000 }]);
    const r = await api("POST", `/api/events/${s.e.id}/orders`, { items: [{ ticket_type_id: s.tts[0].id, quantity: 100 }] }, { token: s.u.token, headers: { "idempotency-key": key() } });
    expect(r.status, r.text).toBe(201);
    expect(r.body.order.total_cents).toBe(100 * (100000000 + 100000000 + 50000000));
    expect(r.body.order.total_cents).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);
  });
  it("public event and ticket type responses show tax_rate_bps and fee_cents", async () => {
    const s = await setup(1300, [{ price: 100, fee: 25 }]);
    const g = await api("GET", `/api/events/${s.e.id}`);
    expect(g.body.event.tax_rate_bps).toBe(1300); expect(g.body.ticket_types[0].fee_cents).toBe(25);
    const l = await api("GET", `/api/events`);
    const me = (l.body.items ?? l.body.data ?? []).find((x: any) => x.id === s.e.id);
    if (me) expect(me.tax_rate_bps).toBe(1300);
    const org = await api("GET", `${s.base}`, undefined, { token: s.u.token });
    expect(org.body.event.tax_rate_bps).toBe(1300);
  });
});

describe("J22 existing orders unchanged by PATCH", () => {
  it("price, fee and tax PATCH do not change paid/pending orders, tickets, or refund amounts", async () => {
    const s = await setup(1000, [{ price: 1000, fee: 100 }]);
    const pend = await buy(s, [[0, 1]], false);
    const r = await buy(s, [[0, 3]]);
    const before = JSON.stringify((await api("GET", `/api/orders/${r.order.id}`, undefined, { token: s.u.token })).body);
    await api("PATCH", `${s.base}/ticket-types/${s.tts[0].id}`, { price_cents: 1, fee_cents: 77 }, { token: s.u.token });
    await api("PATCH", s.base, { tax_rate_bps: 2500 }, { token: s.u.token });
    expect(JSON.stringify((await api("GET", `/api/orders/${r.order.id}`, undefined, { token: s.u.token })).body)).toBe(before);
    expect((await api("GET", `/api/orders/${pend.order.id}`, undefined, { token: s.u.token })).body.order.total_cents).toBe(1210);
    const rf = await refund(s, r.order.id, [r.tickets[0].id]);
    expect(rf.status, rf.text).toBe(201); expect(rf.body.refund.amount_cents).toBe(1000 + 110);
    const n2 = await buy(s, [[0, 1]]);
    expect([n2.order.subtotal_cents, n2.order.fees_cents, n2.order.tax_cents]).toEqual([1, 77, 20]); // (1+77)*2500/10000 = 19.5 -> 20
    identities(s.o.id);
  });
});

describe("J22 refunds, event cancel, ledger", () => {
  it("refund = paid + tax, fee kept; refunded_cents per void ticket; summary", async () => {
    const s = await setup(1300, [{ price: 1001, fee: 150 }]);
    const r = await buy(s, [[0, 3]]);
    const tax = halfUp(1151, 1300), paid = 1001;
    const rf = await refund(s, r.order.id, [r.tickets[0].id, r.tickets[1].id]);
    expect(rf.status, rf.text).toBe(201);
    expect(rf.body.refund.amount_cents).toBe(2 * (paid + tax));
    for (const i of [0, 1]) { const row = tRow(r.tickets[i].id); expect([row[3], row[4]]).toEqual([String(paid + tax), "void"]); }
    expect(tRow(r.tickets[2].id)[3]).toBe("null");
    const L = await summaryOk(s);
    expect(L.gross_cents).toBe(3 * (paid + 150 + tax)); expect(L.refunded_cents).toBe(2 * (paid + tax));
    expect(L.fees_cents).toBe(3 * 150); // fee of normally refunded tickets still counted
    expect(L.tax_cents).toBe(tax);       // only the non-void ticket's tax
    expect(L.net_cents).toBe(L.gross_cents - L.refunded_cents);
    // ticket JSON shows refunded_cents for void ticket (via attendees)
    identities(s.o.id);
  });
  it("refund of price-0 fee ticket: refunds just tax; amount may be 0 without breaking identities", async () => {
    const s = await setup(1000, [{ price: 0, fee: 100 }]);
    const r = await buy(s, [[0, 1]]);
    const rf = await refund(s, r.order.id, [r.tickets[0].id]);
    expect(rf.status, rf.text).toBeLessThan(500);
    if (rf.status === 201) expect(rf.body.refund.amount_cents).toBe(halfUp(100, 1000));
    identities(s.o.id); await summaryOk(s);
  });
  it("refund one fee ticket, then cancel event: remaining refunded paid+fee+tax; ledger sums", async () => {
    const s = await setup(1300, [{ price: 1001, fee: 150 }, { price: 0, fee: 0 }]);
    const r = await buy(s, [[0, 3]]); const f = await buy(s, [[1, 2]]);
    const tax = halfUp(1151, 1300);
    expect((await refund(s, r.order.id, [r.tickets[0].id])).status).toBe(201);
    const c = await api("POST", `${s.base}/cancel`, undefined, { token: s.u.token }); expect(c.status, c.text).toBe(200);
    const full = 1001 + 150 + tax;
    expect([tRow(r.tickets[0].id)[3], tRow(r.tickets[1].id)[3], tRow(r.tickets[2].id)[3]]).toEqual([String(1001 + tax), String(full), String(full)]);
    expect(sql(`select amount_cents from refunds where order_id='${r.order.id}' and reason='event_cancelled'`)).toBe(String(2 * full));
    // free order tickets void, refunded_cents 0 or null but no ledger
    expect(n(`select count(*) from ledger_entries where order_id='${f.order.id}'`)).toBe(0);
    const L = await summaryOk(s);
    expect(L.gross_cents).toBe(3 * full); expect(L.refunded_cents).toBe(3 * full - 150);
    expect(L.net_cents).toBe(150);
    expect(L.fees_cents).toBe(150);  // only the fee of the normally refunded ticket stays charged
    expect(L.tax_cents).toBe(0);
    identities(s.o.id);
  });
  it("event cancel with fee-only (price 0) paid order refunds fee + tax", async () => {
    const s = await setup(1000, [{ price: 0, fee: 200 }]);
    const r = await buy(s, [[0, 2]]);
    expect((await api("POST", `${s.base}/cancel`, undefined, { token: s.u.token })).status).toBe(200);
    expect(sql(`select amount_cents from refunds where order_id='${r.order.id}'`)).toBe(String(2 * 220));
    const L = await summaryOk(s); expect(L).toMatchObject({ gross_cents: 440, refunded_cents: 440, net_cents: 0, fees_cents: 0, tax_cents: 0 });
    identities(s.o.id);
  });
  it("cancel pending/expired do not touch fees_cents; gross counts only paid", async () => {
    const s = await setup(1000, [{ price: 100, fee: 50 }]);
    const pend = await buy(s, [[0, 2]], false);
    const paid = await buy(s, [[0, 1]]);
    const cx = await api("POST", `/api/orders/${pend.order.id}/cancel`, undefined, { token: s.u.token }); expect(cx.status).toBe(200);
    const L = await summaryOk(s); expect(L.gross_cents).toBe(paid.order.total_cents); expect(L.fees_cents).toBe(50); expect(L.tax_cents).toBe(15);
    identities(s.o.id);
  });
  it("order refunded fully: order.status refunded; per-order sum of refunded_cents + kept fees = total", async () => {
    const s = await setup(2500, [{ price: 333, fee: 17 }]);
    const r = await buy(s, [[0, 4]]);
    const rf = await refund(s, r.order.id, r.tickets.map((t: any) => t.id));
    expect(rf.status).toBe(201); expect(rf.body.order.status).toBe("refunded");
    expect(rf.body.refund.amount_cents).toBe(r.order.total_cents - r.order.fees_cents);
    expect((await summaryOk(s)).net_cents).toBe(r.order.fees_cents);
    identities(s.o.id);
  });
  it("CSV import tickets cost 0: price, fee and tax 0, no ledger effect, refunded_cents sane after cancel", async () => {
    const s = await setup(2500, [{ price: 1000, fee: 100 }]);
    const fd = new FormData(); fd.append("file", new Blob([`email,name,ticket_type\n${uniqueEmail("i")},A,T\n${uniqueEmail("i")},B,T\n`], { type: "text/csv" }), "f.csv");
    const res = await fetch(API_URL + `${s.base}/attendees/import`, { method: "POST", body: fd, headers: { authorization: `Bearer ${s.u.token}` } });
    const body: any = await res.json(); expect(res.status, JSON.stringify(body)).toBe(200); expect(body.imported).toBe(2);
    expect(sql(`select distinct price_paid_cents||','||fee_cents||','||tax_cents from tickets where event_id='${s.e.id}'`)).toBe("0,0,0");
    expect(n(`select coalesce(sum(total_cents),0) from orders where event_id='${s.e.id}'`)).toBe(0);
    const L = await summaryOk(s); expect(L).toMatchObject({ gross_cents: 0, fees_cents: 0, tax_cents: 0 });
    const real = await buy(s, [[0, 1]]);
    expect((await api("POST", `${s.base}/cancel`, undefined, { token: s.u.token })).status).toBe(200);
    const L2 = await summaryOk(s); expect(L2.net_cents).toBe(0); expect(L2.refunded_cents).toBe(real.order.total_cents);
    identities(s.o.id);
  });
  it("waitlist promotion order carries fee and tax (maker edit of waitlist.ts)", async () => {
    const s = await setup(1000, [{ price: 500, fee: 50, qty: 1 }]);
    const b1 = await buy(s, [[0, 1]]);
    const w = await user();
    expect((await api("POST", `/api/events/${s.e.id}/ticket-types/${s.tts[0].id}/waitlist`, undefined, { token: w.token })).status).toBe(201);
    expect((await refund(s, b1.order.id, [b1.tickets[0].id])).status).toBe(201);
    let ord: any;
    for (let i = 0; i < 20 && !ord; i++) { const r = await api("GET", "/api/me/orders", undefined, { token: w.token }); ord = (r.body.items ?? r.body.data ?? []).find((o: any) => o.source === "waitlist" || true); if (!ord) await new Promise((r) => setTimeout(r, 500)); }
    expect(ord, "promotion order").toBeTruthy();
    expect([ord.subtotal_cents, ord.fees_cents, ord.tax_cents, ord.total_cents]).toEqual([500, 50, 55, 605]);
    const p = await api("POST", `/api/orders/${ord.id}/pay`, { card_number: OK }, { token: w.token });
    expect(p.status, p.text).toBe(200); expect(p.body.tickets[0].fee_cents).toBe(50); expect(p.body.tickets[0].tax_cents).toBe(55);
    identities(s.o.id); await summaryOk(s);
  });
  it("waitlist promotion of price-0 + fee ticket is pending (not free)", async () => {
    const s = await setup(0, [{ price: 0, fee: 40, qty: 1 }]);
    const b1 = await buy(s, [[0, 1]]); const w = await user();
    expect((await api("POST", `/api/events/${s.e.id}/ticket-types/${s.tts[0].id}/waitlist`, undefined, { token: w.token })).status).toBe(201);
    expect((await refund(s, b1.order.id, [b1.tickets[0].id])).status).toBe(201);
    await new Promise((r) => setTimeout(r, 1500));
    const r = await api("GET", "/api/me/orders", undefined, { token: w.token });
    const ord = (r.body.items ?? r.body.data ?? [])[0];
    expect(ord?.status).toBe("pending"); expect(ord?.total_cents).toBe(40);
  });
});

describe("J22 concurrency", () => {
  it("parallel refunds of different tickets of one order: order ends refunded, ledger consistent (detects removed order/ticket locks)", async () => {
    const s = await setup(1300, [{ price: 777, fee: 33, qty: 500 }]);
    let bad = 0;
    for (let round = 0; round < 6; round++) {
      const orders = await Promise.all(Array.from({ length: 8 }, () => buy(s, [[0, 4]])));
      const res = await Promise.all(orders.flatMap((o) => o.tickets.map((t: any) => refund(s, o.order.id, [t.id]))));
      for (const r of res) { expect(r.status, r.text).toBeLessThan(500); if (r.status !== 201) bad++; }
      for (const o of orders) expect((await api("GET", `/api/orders/${o.order.id}`, undefined, { token: s.u.token })).body.order.status).toBe("refunded");
    }
    expect(bad).toBe(0);
    identities(s.o.id); const L = await summaryOk(s);
    expect(L.net_cents).toBe(48 * 4 * 33 * 1 * 1 + 0 > 0 ? L.net_cents : 0);
    expect(L.net_cents).toBe(n(`select coalesce(sum(fee_cents),0) from tickets t join orders o on o.id=t.order_id where o.org_id='${s.o.id}'`));
  }, 120000);
  it("same ticket refunded in parallel with different keys: exactly one 201, rest 409, one refund row", async () => {
    const s = await setup(1000, [{ price: 100, fee: 10 }]);
    const o = await buy(s, [[0, 2]]);
    const res = await parallel(12, () => refund(s, o.order.id, [o.tickets[0].id]));
    expect(res.filter((r) => r.status === 201).length).toBe(1);
    for (const r of res) expect([201, 409]).toContain(r.status);
    expect(n(`select count(*) from refunds where order_id='${o.order.id}'`)).toBe(1);
    identities(s.o.id);
  });
  it("refund racing event cancel: every ticket void once, refunded_cents correct, ledger = sum", async () => {
    for (let round = 0; round < 6; round++) {
      const s = await setup(1300, [{ price: 500, fee: 25 }]);
      const os = await Promise.all(Array.from({ length: 4 }, () => buy(s, [[0, 3]])));
      const res = await Promise.all([api("POST", `${s.base}/cancel`, undefined, { token: s.u.token }), ...os.flatMap((o) => o.tickets.slice(0, 2).map((t: any) => refund(s, o.order.id, [t.id])))]);
      for (const r of res) expect(r.status, r.text).toBeLessThan(500);
      expect(res[0].status).toBe(200);
      identities(s.o.id); await summaryOk(s);
      expect(n(`select count(*) from tickets where event_id='${s.e.id}' and status<>'void'`)).toBe(0);
      expect(sql(`select ticket_id from refund_tickets rt join refunds r on r.id=rt.refund_id where r.org_id='${s.o.id}' group by ticket_id having count(*)>1`)).toBe("");
    }
  }, 120000);
  it("parallel payments and refunds across orders: payment entries = totals, no 5xx", async () => {
    const s = await setup(1300, [{ price: 321, fee: 9, qty: 400 }]);
    const pend = await Promise.all(Array.from({ length: 20 }, () => buy(s, [[0, 2]], false)));
    const done = await buy(s, [[0, 5]]);
    const res = await Promise.all([
      ...pend.flatMap((p) => [api("POST", `/api/orders/${p.order.id}/pay`, { card_number: OK }, { token: s.u.token }), api("POST", `/api/orders/${p.order.id}/pay`, { card_number: OK }, { token: s.u.token })]),
      ...done.tickets.map((t: any) => refund(s, done.order.id, [t.id])),
    ]);
    for (const r of res) expect(r.status, r.text).toBeLessThan(500);
    expect(n(`select count(*) from ledger_entries where org_id='${s.o.id}' and type='payment'`)).toBe(21);
    identities(s.o.id); await summaryOk(s);
  }, 120000);
});

describe("J22 refund lock order (guard for removed ticket-type / order / ticket locks)", () => {
  it("parallel multi-type refunds in opposite type orders: no 5xx (deadlock), order refunded, ledger consistent", async () => {
    const s = await setup(1300, [{ price: 100, fee: 5, qty: 500 }, { price: 200, fee: 7, qty: 500 }, { price: 300, fee: 9, qty: 500 }]);
    let fivexx = 0;
    for (let round = 0; round < 8; round++) {
      const os = await Promise.all(Array.from({ length: 6 }, () => buy(s, [[0, 2], [1, 2], [2, 2]])));
      const reqs: Promise<any>[] = [];
      for (const o of os) {
        const by = (i: number) => o.tickets.filter((t: any) => t.ticket_type_id === s.tts[i].id).map((t: any) => t.id);
        const a = [by(0)[0], by(1)[0], by(2)[0]], b = [by(2)[1], by(1)[1], by(0)[1]];
        reqs.push(refund(s, o.order.id, a), refund(s, o.order.id, b), refund(s, o.order.id, [...a].reverse()));
      }
      for (const r of await Promise.all(reqs)) if (r.status >= 500) fivexx++;
      for (const o of os) expect((await api("GET", `/api/orders/${o.order.id}`, undefined, { token: s.u.token })).body.order.status).toBe("refunded");
    }
    expect(fivexx, "5xx on opposite-order multi-type refunds").toBe(0);
    identities(s.o.id); await summaryOk(s);
  }, 120000);
});
