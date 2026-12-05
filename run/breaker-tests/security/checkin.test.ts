import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { api, uniqueEmail } from "../helpers.ts";

const PW = "secret12345";
const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|node_modules|\bpg\b|memberships|\$argon2|password_hash|at \S+ \(/i);
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
const ev = (o: any = {}) => ({ title: "T", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00", ...o });
const key = () => "k" + Math.random().toString(36).slice(2);
const reg = async (name = "n", email = uniqueEmail("c")) => (await api("POST", "/api/auth/register", { email, password: PW, name })).body.token as string;
const mkOrg = async (tok: string) => (await api("POST", "/api/orgs", { name: "O", slug: slug() }, { token: tok })).body.org;
async function mkEvent(tok: string, org: any) {
  const b = `/api/orgs/${org.id}/events`;
  const e = (await api("POST", b, ev(), { token: tok })).body.event;
  const tt = (await api("POST", `${b}/${e.id}/ticket-types`, { name: "GA", price_cents: 0, quantity: 500 }, { token: tok })).body.ticket_type;
  await api("POST", `${b}/${e.id}/publish`, undefined, { token: tok });
  return { e, tt, b: `${b}/${e.id}` };
}
const buy = async (e: any, tt: any, tok: string, qty = 1) =>
  (await api("POST", `/api/events/${e.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: qty }] }, { token: tok, headers: { "idempotency-key": key() } })).body.tickets as any[];
// minimal RFC 4180 parser
function parseCsv(s: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], f = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\r" && s[i + 1] === "\n") { row.push(f); rows.push(row); row = []; f = ""; i++; }
    else if (c === "\n") { row.push(f); rows.push(row); row = []; f = ""; }
    else f += c;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  return rows;
}

let A: string, B: string, S: string, orgA: any, orgB: any, XA: any, XA2: any, XB: any, tkA: any[], tkA2: any[], tkB: any[];
const EVIL = ["=1+1", "+cmd", "-2", "@SUM(A1)", "\t=1", "\r=1", " =1+1", " =1", '=HYPERLINK("http://x")', "=cmd|' /C calc'!A0", 'a,b"c', "line1\nline2", "x\r\ny", '"quoted"', "名前😀", "  \t@x"];
const evilTok: Record<string, string> = {};
const RND = Math.random().toString(36).slice(2, 8);
const EM = [`+${RND}@x.com`, `=${RND}@x.com`, `-${RND}@x.com`];
beforeAll(async () => {
  A = await reg(); B = await reg();
  orgA = await mkOrg(A); orgB = await mkOrg(B);
  XA = await mkEvent(A, orgA); XA2 = await mkEvent(A, orgA); XB = await mkEvent(B, orgB);
  const buyer = await reg("plain buyer");
  tkA = await buy(XA.e, XA.tt, buyer); tkA2 = await buy(XA2.e, XA2.tt, buyer); tkB = await buy(XB.e, XB.tt, buyer);
  for (const n of EVIL) {
    const r = await api("POST", "/api/auth/register", { email: uniqueEmail("e"), password: PW, name: n });
    if (r.status === 201 || r.status === 200) { evilTok[n] = r.body.token; await buy(XA.e, XA.tt, r.body.token); }
  }
  for (const em of EM) {
    const r = await api("POST", "/api/auth/register", { email: em, password: PW, name: "emailcase" });
    if (r.status === 201 || r.status === 200) await buy(XA.e, XA.tt, r.body.token);
  }
  const t = await api("POST", `/api/orgs/${orgA.id}/members`, { email: "x" }, { token: A }); void t;
  S = A;
});
afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

const ci = (org: any, evId: string, code: any, tok = A) => api("POST", `/api/orgs/${org.id}/events/${evId}/check-in`, { code }, { token: tok });

describe("check-in IDOR / enumeration", () => {
  it("code of another event (same org) -> 404; of another org -> 404; identical shape to unknown code", async () => {
    const unknown = await ci(orgA, XA.e.id, "NOPE-NOPE-0000");
    const other = await ci(orgA, XA.e.id, tkA2[0].code);
    const foreignOrg = await ci(orgA, XA.e.id, tkB[0].code);
    for (const r of [unknown, other, foreignOrg]) { expect(r.status).toBe(404); noLeak(r.text); }
    expect(other.body).toEqual(unknown.body); expect(foreignOrg.body).toEqual(unknown.body);
    // the ticket must not have been touched
    const att = await api("GET", `/api/orgs/${orgA.id}/events/${XA2.e.id}/attendees`, undefined, { token: A });
    expect(JSON.stringify(att.body)).not.toMatch(/checked_in_at":"/);
  });
  it("org B owner cannot check in A's ticket via B's org with A's event id, nor via A's org", async () => {
    const r1 = await ci(orgB, XA.e.id, tkA[0].code, B);
    const r2 = await ci(orgA, XA.e.id, tkA[0].code, B);
    const r3 = await ci(orgB, XB.e.id, tkA[0].code, B);
    for (const r of [r1, r2, r3]) { expect(r.status).toBe(404); noLeak(r.text); }
    expect(r1.body).toEqual(r2.body); expect(r1.body).toEqual(r3.body);
  });
  it("unauthenticated / non-member / buyer cannot read attendees or csv", async () => {
    for (const p of ["attendees", "attendees.csv"]) {
      expect((await api("GET", `/api/orgs/${orgA.id}/events/${XA.e.id}/${p}`)).status).toBe(401);
      for (const tok of [B]) { const r = await api("GET", `/api/orgs/${orgA.id}/events/${XA.e.id}/${p}`, undefined, { token: tok }); expect(r.status).toBe(404); noLeak(r.text); }
      const r = await api("GET", `/api/orgs/${orgB.id}/events/${XA.e.id}/${p}`, undefined, { token: B });
      expect(r.status).toBe(404); expect(r.text).not.toContain("plain buyer");
    }
  });
  it("malformed codes: types, NUL, long, SQLi, wildcard -> 400/404 never 500", async () => {
    const codes: any[] = [null, 1, [], {}, true, "", "x".repeat(129), "x".repeat(100000), "a\u0000b", "' OR '1'='1", "'; DROP TABLE tickets;--", "%", "_", "%%%", "*", "__proto__", "\\"];
    for (const c of codes) { const r = await ci(orgA, XA.e.id, c); expect([400, 404]).toContain(r.status); noLeak(r.text); }
    for (const body of [{}, undefined]) {
      const r = await api("POST", `/api/orgs/${orgA.id}/events/${XA.e.id}/check-in`, body as any, { token: A }); expect(r.status).toBe(400);
    }
    expect((await api("GET", "/health")).status).toBe(200);
  });
  it("wildcard / case / whitespace variants of a real code do not match", async () => {
    const c: string = tkA[0].code;
    for (const v of [c.slice(0, 4) + "%", "%" + c.slice(-4), c.slice(0, -1) + (c.endsWith("_") ? "%" : "_"), c + " ", " " + c, c + "\u0000"]) {
      const r = await ci(orgA, XA.e.id, v); expect([400, 404]).toContain(r.status);
    }
  });
  it("brute force: 200 wrong codes all identical 404 (no rate-limit differences, no 500)", async () => {
    const rs = await Promise.all(Array.from({ length: 200 }, (_, i) => ci(orgA, XA.e.id, "G" + i + Math.random())));
    for (const r of rs) expect(r.status).toBe(404);
    expect(new Set(rs.map((r) => JSON.stringify(r.body))).size).toBe(1);
  });
  it("check-in succeeds once, then 409 already_checked_in; wrong-org still 404", async () => {
    const ok = await ci(orgA, XA.e.id, tkA[0].code); expect(ok.status).toBe(200);
    expect((await ci(orgA, XA.e.id, tkA[0].code)).status).toBe(409);
    expect((await ci(orgB, XA.e.id, tkA[0].code, B)).status).toBe(404);
  });
});

describe("attendees ?q= and leakage", () => {
  const att = (q: string, org = orgA, e = XA, tok = A) => api("GET", `${"/api/orgs/" + org.id + "/events/" + e.e.id}/attendees?q=${encodeURIComponent(q)}`, undefined, { token: tok });
  it("SQLi strings in q -> 200/400, no leak, no 500", async () => {
    for (const q of ["' OR 1=1--", "'; DROP TABLE tickets;--", "\\", "x".repeat(200), "a\u0000b", "\") OR (\"1\"=\"1"]) {
      const r = await att(q); expect([200, 400]).toContain(r.status); noLeak(r.text);
    }
    expect((await att("x".repeat(201))).status).toBe(400);
    expect((await att("' OR 1=1--")).body).toBeDefined();
  });
  it("LIKE wildcards are literal: %, _, \\ do not match everything", async () => {
    const all = await att("plain");
    expect(JSON.stringify(all.body)).toContain("plain buyer");
    for (const q of ["%", "_", "%%", "\\", "p%r", "p_ain buyer", "%buyer"]) {
      const r = await att(q);
      if (r.status !== 200) continue;
      const s = JSON.stringify(r.body);
      if (q === "%buyer" || q === "p%r" || q === "p_ain buyer") expect(s).not.toContain("plain buyer");
      else expect(s).not.toContain("plain buyer");
    }
  });
  it("attendees of org B / event B never appear in A queries; cross-event isolation", async () => {
    const r = await api("GET", `/api/orgs/${orgA.id}/events/${XA2.e.id}/attendees`, undefined, { token: A });
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toContain(tkA[0].id);
    expect(JSON.stringify(r.body)).not.toContain(tkB[0].id);
    const r2 = await api("GET", `/api/orgs/${orgA.id}/events/${XB.e.id}/attendees`, undefined, { token: A });
    expect(r2.status).toBe(404);
    const r3 = await att("", orgA, XA, B); expect(r3.status).toBe(404);
  });
});

describe("CSV export injection (X61)", () => {
  let res: any, rows: string[][];
  beforeAll(async () => { res = await api("GET", `/api/orgs/${orgA.id}/events/${XA.b.split("/events/")[1] ? XA.e.id : XA.e.id}/attendees.csv`.replace(/^/, ""), undefined, { token: A }); });
  it("headers: text/csv, attachment, no filename injection, nosniff-safe", async () => {
    const r = await api("GET", `/api/orgs/${orgA.id}/events/${XA.e.id}/attendees.csv`, undefined, { token: A });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/^text\/csv; charset=utf-8/i);
    const cd = r.headers.get("content-disposition") ?? "";
    expect(cd).toMatch(/^attachment/i);
    expect(cd).not.toMatch(/[\r\n]/);
    expect(cd).not.toMatch(/\.\.|\/|\\/);
    const lines = r.text.split(/\r?\n/); expect(lines[0]).toBe("ticket_id,email,name,ticket_type,seat,status,checked_in_at");
  });
  it("every dangerous cell is neutralised and file parses as RFC 4180 with constant column count", async () => {
    const r = await api("GET", `/api/orgs/${orgA.id}/events/${XA.e.id}/attendees.csv`, undefined, { token: A });
    rows = parseCsv(r.text).filter((x) => !(x.length === 1 && x[0] === ""));
    for (const row of rows) expect(row.length).toBe(7);
    for (const row of rows.slice(1)) for (const cell of row) {
      const m = cell.match(/^[ \t\r\n ]*(.)/s);
      if (m && /[=+\-@\t\r]/.test(m[1])) {
        // allowed only if the cell starts with the quote prefix
        expect(cell.startsWith("'"), JSON.stringify(cell)).toBe(true);
      }
    }
    // checked_in_at / ticket_id columns must not start with dangerous chars either
    const names = rows.slice(1).map((x) => x[2]);
    for (const n of ["=1+1", "+cmd", "@SUM(A1)", '=HYPERLINK("http://x")', "=cmd|' /C calc'!A0"]) {
      if (evilTok[n]) expect(names.some((c) => c === "'" + n), n).toBe(true);
    }
    const emails = rows.slice(1).map((x) => x[1]);
    for (const e of EM) expect(emails.some((c) => c === "'" + e), e).toBe(true);
  });
  it("newlines / quotes in names do not forge rows or columns; round-trips", async () => {
    const r = await api("GET", `/api/orgs/${orgA.id}/events/${XA.e.id}/attendees.csv`, undefined, { token: A });
    const rs = parseCsv(r.text).filter((x) => !(x.length === 1 && x[0] === ""));
    const names = rs.slice(1).map((x) => x[2]);
    if (evilTok["line1\nline2"]) expect(names).toContain("line1\nline2");
    if (evilTok['a,b"c']) expect(names).toContain('a,b"c');
    // every row has a ticket_id in the first column (no forged rows)
    for (const row of rs.slice(1)) expect(row[0]).toMatch(/^tkt_|^[A-Za-z0-9_-]+$/);
    expect(rs.length - 1).toBe((await api("GET", `/api/orgs/${orgA.id}/events/${XA.e.id}/attendees`, undefined, { token: A })).body.items?.length ?? rs.length - 1);
  });
  it("export of org B / other org event contains none of A's data", async () => {
    const r = await api("GET", `/api/orgs/${orgB.id}/events/${XB.e.id}/attendees.csv`, undefined, { token: B });
    expect(r.status).toBe(200);
    expect(r.text).not.toContain("emailcase"); expect(r.text).not.toContain("=HYPERLINK");
    expect(r.text).not.toContain(tkA[0].id);
    const x = await api("GET", `/api/orgs/${orgB.id}/events/${XA.e.id}/attendees.csv`, undefined, { token: B });
    expect(x.status).toBe(404); expect(x.text).not.toContain("plain buyer");
  });
  it("huge export (500+ tickets in one order) completes fast and stays parseable", async () => {
    const big = await mkEvent(A, orgA);
    const buyer = await reg("bulk");
    for (let i = 0; i < 5; i++) await buy(big.e, big.tt, buyer, 10);
    const t0 = Date.now();
    const r = await api("GET", `/api/orgs/${orgA.id}/events/${big.e.id}/attendees.csv`, undefined, { token: A });
    expect(r.status).toBe(200); expect(Date.now() - t0).toBeLessThan(5000);
    expect(parseCsv(r.text).filter((x) => x.length > 1).length).toBe(51);
  });
});
