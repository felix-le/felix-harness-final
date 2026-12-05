import { describe, it, expect } from "vitest";
import { api, uniqueEmail, expectError } from "./helpers.ts";

const PW = "secret12345";
const reg = async (name: string, email = uniqueEmail("s")) => { const r = await api("POST", "/api/auth/register", { email, password: PW, name }); if (r.status !== 201) throw new Error(r.text); return { email, token: r.body.token as string }; };
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
let k = 0; const key = () => `k-${Date.now()}-${k++}-${Math.random().toString(36).slice(2)}`;
function parseCsv(t: string): string[][] { const rows: string[][] = []; let row: string[] = [], c = "", q = false; for (let i = 0; i < t.length; i++) { const ch = t[i]; if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; } else if (ch === '"') q = true; else if (ch === ",") { row.push(c); c = ""; } else if (ch === "\r") { } else if (ch === "\n") { row.push(c); rows.push(row); row = []; c = ""; } else c += ch; } return rows; }
async function setup() {
  const owner = await reg("Owner"), staff = await reg("Staff"), other = await reg("Other"), buyer = await reg("Buyer");
  const o = (await api("POST", "/api/orgs", { name: "Org", slug: "s24-" + Math.random().toString(36).slice(2, 10) }, { token: owner.token })).body.org;
  await api("POST", `/api/orgs/${o.id}/members`, { email: staff.email, role: "staff" }, { token: owner.token });
  const e = (await api("POST", `/api/orgs/${o.id}/events`, EV, { token: owner.token })).body.event;
  const base = `/api/orgs/${o.id}/events/${e.id}`;
  const seated = (await api("POST", `${base}/ticket-types`, { name: "VIP", price_cents: 0, seats: ["A1", "-B2", "C3", "-5", "d-4"], max_per_order: 10 }, { token: owner.token })).body.ticket_type;
  const plain = (await api("POST", `${base}/ticket-types`, { name: "GA", price_cents: 0, quantity: 10, max_per_order: 10 }, { token: owner.token })).body.ticket_type;
  const pub = await api("POST", `${base}/publish`, undefined, { token: owner.token }); if (pub.status !== 200) throw new Error(pub.text);
  const order = async (items: any[]) => { const r = await api("POST", `/api/events/${e.id}/orders`, { items }, { token: buyer.token, headers: { "idempotency-key": key() } }); if (r.status !== 201) throw new Error(r.text); return r.body.tickets as any[]; };
  return { owner, staff, other, buyer, o, e, base, seated, plain, order };
}

describe("J24b1 seat in check-in / attendees / CSV", () => {
  it("check-in response shows seat string for seated, null for unseated", async () => {
    const s = await setup();
    const ts = await s.order([{ ticket_type_id: s.seated.id, seats: ["A1"] }]);
    const tp = await s.order([{ ticket_type_id: s.plain.id, quantity: 1 }]);
    const a = await api("POST", `${s.base}/check-in`, { code: ts[0].code }, { token: s.owner.token });
    expect(a.status).toBe(200); expect(a.body.ticket.seat).toBe("A1");
    const b = await api("POST", `${s.base}/check-in`, { code: tp[0].code }, { token: s.staff.token });
    expect(b.status).toBe(200); expect(b.body.ticket).toHaveProperty("seat", null);
    const again = await api("POST", `${s.base}/check-in`, { code: ts[0].code }, { token: s.owner.token });
    expect(again.status).toBe(409); // already checked in unchanged
  });
  it("attendee list shows seat or null; staff ok; non-member 404; 401", async () => {
    const s = await setup();
    const ts = await s.order([{ ticket_type_id: s.seated.id, seats: ["A1", "-B2"] }]);
    await s.order([{ ticket_type_id: s.plain.id, quantity: 1 }]);
    const r = await api("GET", `${s.base}/attendees`, undefined, { token: s.staff.token });
    expect(r.status).toBe(200);
    const seats = r.body.items.map((x: any) => x.seat);
    expect(seats.filter((x: any) => x !== null).sort()).toEqual(["-B2", "A1"]);
    expect(seats.filter((x: any) => x === null).length).toBe(1);
    for (const x of r.body.items) expect(x).toHaveProperty("seat");
    expectError(await api("GET", `${s.base}/attendees`, undefined, { token: s.other.token }), 404);
    expectError(await api("GET", `${s.base}/attendees`), 401);
    expectError(await api("GET", `${s.base}/attendees.csv`, undefined, { token: s.other.token }), 404);
    expectError(await api("GET", `${s.base}/attendees.csv`), 401);
    expect(ts.length).toBe(2);
  });
  it("CSV: header seat after ticket_type; seat cell; empty for unseated; injection neutralised in seat column", async () => {
    const s = await setup();
    const ts = await s.order([{ ticket_type_id: s.seated.id, seats: ["A1", "-B2", "C3", "-5", "d-4"] }]);
    await s.order([{ ticket_type_id: s.plain.id, quantity: 1 }]);
    const r = await api("GET", `${s.base}/attendees.csv`, undefined, { token: s.staff.token });
    expect(r.status).toBe(200);
    expect(r.text.startsWith("ticket_id,email,name,ticket_type,seat,status,checked_in_at\r\n")).toBe(true);
    const rows = parseCsv(r.text);
    for (const x of rows) expect(x.length).toBe(7);
    const byId = new Map(rows.slice(1).map((x) => [x[0], x]));
    for (const t of ts) {
      const cell = byId.get(t.id)![4];
      if (/^-/.test(t.seat)) expect(cell).toBe("'" + t.seat); else expect(cell).toBe(t.seat);
      expect(byId.get(t.id)![3]).toBe("VIP");
    }
    const unseated = rows.slice(1).filter((x) => x[3] === "GA");
    expect(unseated.length).toBe(1); expect(unseated[0][4]).toBe("");
    for (const x of rows.slice(1)) expect(x[4]).not.toMatch(/^[=+\-@]/);
  });
  it("seat in output is a label string, never 'null'/'undefined'", async () => {
    const s = await setup();
    await s.order([{ ticket_type_id: s.plain.id, quantity: 1 }]);
    const r = await api("GET", `${s.base}/attendees.csv`, undefined, { token: s.owner.token });
    expect(r.text).not.toMatch(/null|undefined/);
  });
});
