import { describe, it, expect } from "vitest";
import { api, uniqueEmail, expectError, API_URL } from "./helpers.ts";

const PW = "secret12345";
const slug = () => "j9a-" + Math.random().toString(36).slice(2, 12);
const reg = async (name: string, email = uniqueEmail("a")) => { const r = await api("POST", "/api/auth/register", { email, password: PW, name }); if (r.status !== 201) throw new Error("reg " + r.text); return { email, name, token: r.body.token as string }; };
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
let k = 0; const key = () => `k-${Date.now()}-${k++}-${Math.random().toString(36).slice(2)}`;
async function setup(ttName = "GA") {
  const owner = await reg("Owner"), staff = await reg("Staff"), other = await reg("Other");
  const o = (await api("POST", "/api/orgs", { name: "Org", slug: slug() }, { token: owner.token })).body.org;
  await api("POST", `/api/orgs/${o.id}/members`, { email: staff.email, role: "staff" }, { token: owner.token });
  const e = (await api("POST", `/api/orgs/${o.id}/events`, EV, { token: owner.token })).body.event;
  const tt = (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: ttName, price_cents: 0, quantity: 500, max_per_order: 100 }, { token: owner.token })).body.ticket_type;
  const pub = await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: owner.token });
  if (pub.status !== 200) throw new Error("pub " + pub.text);
  const buy = async (buyer: { token: string }, qty = 1, ttx = tt) => {
    const r = await api("POST", `/api/events/${e.id}/orders`, { items: [{ ticket_type_id: ttx.id, quantity: qty }] }, { token: buyer.token, headers: { "idempotency-key": key() } });
    if (r.status !== 201) throw new Error("order " + r.text);
    return r.body.tickets as any[];
  };
  const base = `/api/orgs/${o.id}/events/${e.id}`;
  return { owner, staff, other, o, e, tt, buy, base, list: (qs: string, tok = owner.token) => api("GET", `${base}/attendees${qs}`, undefined, { token: tok }) };
}

describe("attendees list", () => {
  it("200 {items,next_cursor}; owner and staff; all statuses; non-member 404; no token 401", async () => {
    const s = await setup();
    const a = await reg("Alice"); const t = await s.buy(a, 3);
    await api("POST", `${s.base}/check-in`, { code: t[0].code }, { token: s.owner.token });
    const r = await s.list("");
    expect(r.status).toBe(200); expect(Object.keys(r.body).sort()).toEqual(["items", "next_cursor"]);
    expect(r.body.items.length).toBe(3); expect(r.body.next_cursor).toBeNull();
    expect(r.body.items.map((x: any) => x.id)).toEqual(t.map((x: any) => x.id)); // oldest first
    expect(r.body.items[0].status).toBe("checked_in"); expect(r.body.items[1].status).toBe("valid");
    expect(r.body.items[0].holder_name).toBe("Alice"); expect(r.body.items[0].holder_email).toBe(a.email);
    expect((await s.list("", s.staff.token)).status).toBe(200);
    expectError(await s.list("", s.other.token), 404);
    expectError(await api("GET", `${s.base}/attendees`), 401);
    expectError(await api("GET", `/api/orgs/${s.o.id}/events/evt_AAAAAAAAAAAAAAAAAAAAAA/attendees`, undefined, { token: s.owner.token }), 404);
    expectError(await api("GET", `/api/orgs/org_AAAAAAAAAAAAAAAAAAAAAA/events/${s.e.id}/attendees`, undefined, { token: s.owner.token }), 404);
  });
  it("event of another org -> 404; list is scoped to that event only", async () => {
    const s = await setup(); const s2 = await setup();
    const a = await reg("OnlyHere"); await s.buy(a, 1);
    await s2.buy(await reg("Elsewhere"), 1);
    expectError(await api("GET", `/api/orgs/${s2.o.id}/events/${s.e.id}/attendees`, undefined, { token: s2.owner.token }), 404);
    const r = await s.list("");
    expect(r.body.items.map((x: any) => x.holder_name)).toEqual(["OnlyHere"]);
  });
  it("attendee-visible 'code' field: spec/contract allow ticket shape (note only)", async () => {
    const s = await setup(); await s.buy(await reg("C"), 1);
    const r = await s.list("");
    expect(Object.keys(r.body.items[0])).toEqual(expect.arrayContaining(["checked_in_at","code","created_at","event_id","fee_cents","holder_email","holder_name","id","order_id","price_cents","price_paid_cents","refunded_cents","seat","status","tax_cents","ticket_type_id","ticket_type_name"]));
  });
  it("?q= case-insensitive substring of name or email", async () => {
    const s = await setup();
    const a = await reg("Zed Marshall", `zq-ann${Math.random().toString(36).slice(2,8)}@Example.com`); const b = await reg("Bob Builder", uniqueEmail("zzbob"));
    await s.buy(a); await s.buy(b);
    expect((await s.list("?q=MARSH")).body.items.length).toBe(1);
    expect((await s.list("?q=zq-ANN")).body.items.length).toBe(1);
    expect((await s.list("?q=builder")).body.items[0].holder_name).toBe("Bob Builder");
    expect((await s.list("?q=zzbob")).body.items.length).toBe(1);
    expect((await s.list("?q=nobody-here")).body.items).toEqual([]);
    expect((await s.list("?q=")).body.items.length).toBe(2);
    expect((await s.list("?q=%20")).body.items.length).toBe(2); // space occurs in "Zed Marshall"? only one has space
  });
  it("? q with %, _, \\ matched literally", async () => {
    const s = await setup();
    const names = ["100% Pure", "a_b", "axb", "back\\slash", "plain"];
    for (const n of names) await s.buy(await reg(n));
    const q = async (v: string) => (await s.list("?q=" + encodeURIComponent(v))).body.items.map((x: any) => x.holder_name).sort();
    expect(await q("%")).toEqual(["100% Pure"]);
    expect(await q("0%")).toEqual(["100% Pure"]);
    expect(await q("_")).toEqual(["a_b"]);
    expect(await q("a_b")).toEqual(["a_b"]);
    expect(await q("\\")).toEqual(["back\\slash"]);
    expect(await q("%%")).toEqual([]);
    expect(await q("\\%")).toEqual([]);
    expect(await q("\\_")).toEqual([]);
    expect(await q("p%e")).toEqual([]);
    expect(await q("'; DROP TABLE tickets;--")).toEqual([]);
    expect((await s.list("")).body.items.length).toBe(5);
  });
  it("q validation: 200 chars ok, 201 -> 400, repeated q -> 400, NUL -> 400 never 500", async () => {
    const s = await setup(); await s.buy(await reg("V"));
    expect((await s.list("?q=" + "a".repeat(200))).status).toBe(200);
    expectError(await s.list("?q=" + "a".repeat(201)), 400, "validation_error");
    expectError(await s.list("?q=a&q=b"), 400, "validation_error");
    const nul = await s.list("?q=a%00b");
    expect(nul.status).toBeLessThan(500);
    expect(nul.status).toBe(400);
    expect((await s.list("?q=%F0%9F%98%80")).status).toBe(200);
    expect((await s.list("?q=%E0%A4%A")).status).toBeLessThan(500);
  });
  it("order of checks: 404 before 400 on bad q; non-member + bad q -> 404", async () => {
    const s = await setup();
    expectError(await s.list("?q=" + "a".repeat(300), s.other.token), 404);
    expectError(await api("GET", `/api/orgs/${s.o.id}/events/evt_AAAAAAAAAAAAAAAAAAAAAA/attendees?limit=0`, undefined, { token: s.owner.token }), 404);
  });
  it("pagination: limit, cursor walk covers all once; default 50, cap 100; bad limit/cursor 400", async () => {
    const s = await setup();
    const a = await reg("Pager"); const t = await s.buy(a, 7);
    const seen: string[] = []; let cur: string | null = null; let pages = 0;
    do {
      const r = await s.list(`?limit=3${cur ? "&cursor=" + encodeURIComponent(cur) : ""}`);
      expect(r.status).toBe(200); seen.push(...r.body.items.map((x: any) => x.id)); cur = r.body.next_cursor; pages++;
    } while (cur && pages < 10);
    expect(pages).toBe(3); expect(seen).toEqual(t.map((x: any) => x.id));
    const exact = await s.list("?limit=7"); expect(exact.body.next_cursor).toBeNull();
    for (const bad of ["limit=0", "limit=-1", "limit=abc", "limit=", "limit=1.5", "limit=1&limit=2", "cursor=garbage", "cursor="]) expectError(await s.list("?" + bad), 400, "validation_error");
    expect((await s.list("?limit=1000")).status).toBe(200);
    const big = await setup(); await big.buy(await reg("B"), 100); await big.buy(await reg("B2"), 20);
    expect((await big.list("")).body.items.length).toBe(50);
    expect((await big.list("?limit=1000")).body.items.length).toBe(100);
  });
  it("cursor scope: from another event, another q, or tampered -> 400; q+cursor continues", async () => {
    const s = await setup(); const s2 = await setup();
    await s.buy(await reg("Scope"), 4); await s2.buy(await reg("Scope"), 4);
    const p1 = await s.list("?limit=2"); const c = p1.body.next_cursor; expect(c).toBeTruthy();
    expectError(await s2.list(`?limit=2&cursor=${encodeURIComponent(c)}`, s2.owner.token), 400, "validation_error");
    expectError(await s.list(`?limit=2&q=Scope&cursor=${encodeURIComponent(c)}`), 400, "validation_error"); // other filter
    expectError(await s.list(`?limit=2&cursor=${encodeURIComponent(c.slice(0, -2) + (c.endsWith("AA") ? "BB" : "AA"))}`), 400, "validation_error");
    // cursor of org events list / members list reused -> 400
    const ev = await api("GET", `/api/orgs/${s.o.id}/events?limit=1`, undefined, { token: s.owner.token });
    if (ev.body.next_cursor) expectError(await s.list(`?cursor=${encodeURIComponent(ev.body.next_cursor)}`), 400, "validation_error");
    const q1 = await s.list("?limit=2&q=Scope"); expect(q1.body.next_cursor).toBeTruthy();
    const q2 = await s.list(`?limit=2&q=Scope&cursor=${encodeURIComponent(q1.body.next_cursor)}`);
    expect(q2.status).toBe(200); expect(q2.body.items.length).toBe(2);
    expect(new Set([...q1.body.items, ...q2.body.items].map((x: any) => x.id)).size).toBe(4);
  });
  it("same-seq stability: new ticket during paging does not duplicate", async () => {
    const s = await setup(); const a = await reg("S"); await s.buy(a, 3);
    const p1 = await s.list("?limit=2"); await s.buy(a, 1);
    const p2 = await s.list(`?limit=2&cursor=${encodeURIComponent(p1.body.next_cursor)}`);
    const ids = [...p1.body.items, ...p2.body.items].map((x: any) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

// ---- CSV ----
function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let f = ""; let q = false; let i = 0;
  for (; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') { if (f !== "") throw new Error("quote inside unquoted field"); q = true; }
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\r" && text[i + 1] === "\n") { row.push(f); rows.push(row); row = []; f = ""; i++; }
    else if (c === "\n" || c === "\r") throw new Error("bare newline outside quotes at " + i);
    else f += c;
  }
  if (q) throw new Error("unterminated quote");
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const csv = (s: any, tok = s.owner.token) => api("GET", `${s.base}/attendees.csv`, undefined, { token: tok });

describe("CSV export", () => {
  it("headers, columns, CRLF, rows, all statuses, checked_in_at ISO", async () => {
    const s = await setup("Early, \"Bird\"");
    const a = await reg("Ann"); const t = await s.buy(a, 2);
    await api("POST", `${s.base}/check-in`, { code: t[0].code }, { token: s.owner.token });
    const r = await csv(s);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(r.headers.get("content-disposition")).toMatch(/^attachment/);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.text.startsWith("ticket_id,email,name,ticket_type,seat,status,checked_in_at\r\n")).toBe(true);
    expect(r.text.endsWith("\r\n")).toBe(true);
    expect(r.text.replace(/\r\n/g, "").includes("\n")).toBe(false);
    const rows = parseCsv(r.text);
    expect(rows.length).toBe(3); for (const x of rows) expect(x.length).toBe(7);
    expect(rows[1][0]).toBe(t[0].id); expect(rows[1][1]).toBe(a.email); expect(rows[1][2]).toBe("Ann");
    expect(rows[1][3]).toBe("Early, \"Bird\""); expect(rows[1][4]).toBe(""); expect(rows[1][5]).toBe("checked_in");
    expect(rows[1][6]).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    expect(rows[2][5]).toBe("valid"); expect(rows[2][6]).toBe("");
    expect(r.text).not.toContain(t[0].code);
  });
  it("empty event -> header only; staff ok; non-member 404; 401; unknown event 404", async () => {
    const s = await setup();
    const r = await csv(s, s.staff.token); expect(r.status).toBe(200);
    expect(r.text).toBe("ticket_id,email,name,ticket_type,seat,status,checked_in_at\r\n");
    expectError(await csv(s, s.other.token), 404);
    expectError(await api("GET", `${s.base}/attendees.csv`), 401);
    expectError(await api("GET", `/api/orgs/${s.o.id}/events/evt_AAAAAAAAAAAAAAAAAAAAAA/attendees.csv`, undefined, { token: s.owner.token }), 404);
  });
  it("X61: neutralised after leading whitespace in every column", async () => {
    const WS = ["", " ", "\t", " ", " ", "  \t "];
    const trig = ["=", "+", "-", "@"];
    const s = await setup("@SUM(A1)");
    const names: string[] = [];
    for (const w of WS) for (const c of trig) names.push(`${w}${c}1+1`);
    names.push(' =1+1', ' =1', '=HYPERLINK("http://x")', "\t=cmd", "\r=cmd", "\n=cmd", "​=1", "﻿=1");
    for (const n of names) await s.buy(await reg(n, uniqueEmail("x")));
    const rnd = Math.random().toString(36).slice(2, 9); const emails = [`+${rnd}@x.com`, `=${rnd}@x.com`, `-${rnd}@x.com`]; for (const em of emails) { const r = await api("POST", "/api/auth/register", { email: em, password: PW, name: "plain" }); expect(r.status).toBe(201); await s.buy({ token: r.body.token }); }
    const r = await csv(s);
    const rows = parseCsv(r.text);
    for (const x of rows) expect(x.length).toBe(7);
    const bad: string[] = [];
    for (const x of rows.slice(1)) for (const [ci, cell] of x.entries()) {
      if (/^[\s  ]*[=+\-@]/.test(cell) && !cell.startsWith("'")) bad.push(`col${ci}:${JSON.stringify(cell)}`);
    }
    expect(bad).toEqual([]);
    for (const em of emails) expect(rows.map((x) => x[1])).toContain("'" + em);
    // every ticket_type cell was "@SUM(A1)"
    for (const x of rows.slice(1)) expect(x[3]).toBe("'@SUM(A1)");
    // each name, after dropping the leading ', is the original (no data loss), and tickets count equals rows
    const got = rows.slice(1).map((x) => x[2]);
    for (const n of ['=HYPERLINK("http://x")']) expect(got).toContain("'" + n);
    expect(got).toContain("' =1+1"); expect(got).toContain("' =1");
    expect(rows.length - 1).toBeGreaterThanOrEqual(names.length);
  });
  it("X61b: status/ticket_id/checked_in_at never prefixed; ISO timestamps and ids unchanged", async () => {
    const s = await setup(); const t = await s.buy(await reg("N"), 1);
    await api("POST", `${s.base}/check-in`, { code: t[0].code }, { token: s.owner.token });
    const row = parseCsv((await csv(s)).text)[1];
    expect(row[0]).toBe(t[0].id); expect(row[5]).toBe("checked_in"); expect(row[6].startsWith("'")).toBe(false);
  });
  it("quotes, commas, newlines, unicode round-trip (modulo neutraliser)", async () => {
    const s = await setup();
    const names = ['He said "hi"', "a,b,c", "line1\nline2", "crlf\r\nx", "\"", ",", "ünï 😀 日本", "ends with space ", "x=1"];
    for (const n of names) await s.buy(await reg(n));
    const rows = parseCsv((await csv(s)).text);
    for (const x of rows) expect(x.length).toBe(7);
    const got = rows.slice(1).map((x) => x[2]);
    for (const n of names) expect(got).toContain(n);
    expect(rows.length).toBe(names.length + 1);
  });
  it("big name (200 chars) and many rows parse", async () => {
    const s = await setup(); await s.buy(await reg("=" + "z".repeat(199)), 60);
    const rows = parseCsv((await csv(s)).text); expect(rows.length).toBe(61);
    expect(rows[1][2]).toBe("'=" + "z".repeat(199));
  });
});
void API_URL;
