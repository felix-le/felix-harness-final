import { describe, it, expect } from "vitest";
import http from "node:http";
import { execSync } from "node:child_process";
import { api, uniqueEmail, parallel, expectError, API_URL } from "./helpers.ts";

const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q.replace(/"/g, '\\"')}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
const PW = "secret12345";
const slug = () => "s-" + Math.random().toString(36).slice(2, 12);
const user = async () => { const email = uniqueEmail("o"); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token as string }; };
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
async function setup(qty = 5000, publish = true) {
  const u = await user();
  const o = (await api("POST", "/api/orgs", { name: "Org", slug: slug() }, { token: u.token })).body.org;
  const e = (await api("POST", `/api/orgs/${o.id}/events`, EV, { token: u.token })).body.event;
  const tt = (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: "GA", price_cents: 1000, quantity: qty }, { token: u.token })).body.ticket_type;
  if (publish) await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: u.token });
  return { u, o, e, tt, base: `/api/orgs/${o.id}/events/${e.id}` };
}
const staffOf = async (o: any, owner: any) => { const s = await user(); await api("POST", `/api/orgs/${o.id}/members`, { email: s.email, role: "staff" }, { token: owner.token }); return s; };

async function up(method: string, path: string, token: string | undefined, content: Uint8Array | string, o: { field?: string; filename?: string; ctype?: string } = {}) {
  const fd = new FormData();
  fd.append(o.field ?? "file", new Blob([content as any], { type: o.ctype ?? "application/octet-stream" }), o.filename ?? "f.bin");
  const r = await fetch(API_URL + path, { method, body: fd, headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(30000) });
  const text = await r.text(); let body: any; try { body = JSON.parse(text); } catch {}
  return { status: r.status, body, text, headers: r.headers };
}
function rawReq(method: string, path: string, token: string, headers: Record<string, string>, chunks: Buffer[]): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(API_URL + path);
    const rq = http.request({ host: u.hostname, port: u.port, path: u.pathname, method, headers: { authorization: `Bearer ${token}`, ...headers } }, (res) => {
      let t = ""; res.on("data", (d) => (t += d)); res.on("end", () => resolve({ status: res.statusCode!, text: t }));
    });
    rq.on("error", (e) => { (e as any).code === "EPIPE" || (e as any).code === "ECONNRESET" ? resolve({ status: -1, text: String(e) }) : reject(e); });
    for (const c of chunks) rq.write(c);
    rq.end();
  });
}
const png = (n: number) => { const b = Buffer.alloc(n, 7); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); return b; };
const jpg = (n: number) => { const b = Buffer.alloc(n, 7); Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(b); return b; };
const csv = (rows: string[]) => "email,name,ticket_type\n" + rows.join("\n") + (rows.length ? "\n" : "");
const row = (i: number, tt = "GA", name = "N") => `p${i}-${Math.random().toString(36).slice(2, 8)}@example.com,${name},${tt}`;
const remaining = async (eid: string) => { const r = await api("GET", `/api/events/${eid}`); return r.body.ticket_types[0].remaining as number; };
const attendeeCount = async (s: any) => Number(sql(`select count(*) from tickets where event_id='${s.e.id}'`));

describe("J10 CSV import", () => {
  it("X56 exact 1,048,576-byte file passes; +1 -> 413", async () => {
    const s = await setup(2000);
    const lines: string[] = []; for (let i = 0; i < 1000; i++) lines.push(row(i, "GA", "x"));
    let base = csv(lines); const need = 1048576 - Buffer.byteLength(base);
    expect(need).toBeGreaterThan(0);
    // pad the last row's name
    lines[999] = row(999, "GA", "x".repeat(need + 1));
    const body = csv(lines); expect(Buffer.byteLength(body)).toBe(1048576);
    const r = await up("POST", `${s.base}/attendees/import`, s.u.token, body, { ctype: "text/csv" });
    expect(r.status, r.text).toBe(200);
    expect(r.body.imported + r.body.errors.length).toBe(1000);
    const r2 = await up("POST", `${s.base}/attendees/import`, s.u.token, body + "\n", { ctype: "text/csv" });
    expectError(r2 as any, 413, "payload_too_large");
  });
  it("X56 chunked oversize / lying length -> 413, server survives", async () => {
    const s = await setup();
    const b = "----bk"; const head = Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="a.csv"\r\nContent-Type: text/csv\r\n\r\n`);
    const tail = Buffer.from(`\r\n--${b}--\r\n`);
    const chunks = [head]; for (let i = 0; i < 3; i++) chunks.push(Buffer.alloc(1024 * 1024, 0x61)); chunks.push(tail);
    const r = await rawReq("POST", `${s.base}/attendees/import`, s.u.token, { "content-type": `multipart/form-data; boundary=${b}`, "transfer-encoding": "chunked" }, chunks);
    expect([413, -1]).toContain(r.status); if (r.status === 413) expect(r.text).toContain("payload_too_large");
    const lie = await rawReq("POST", `${s.base}/attendees/import`, s.u.token, { "content-type": `multipart/form-data; boundary=${b}`, "content-length": "1000" }, [Buffer.concat(chunks)]).catch(() => ({ status: -2, text: "" }));
    expect(lie.status).not.toBe(500);
    expect((await api("GET", "/health")).status).toBe(200);
  });
  it("X57 1,000 rows ok vs 1,001 -> 413 (small bytes)", async () => {
    const s = await setup(3000);
    const ok = await up("POST", `${s.base}/attendees/import`, s.u.token, csv(Array.from({ length: 1000 }, (_, i) => row(i))));
    expect(ok.status, ok.text).toBe(200); expect(ok.body.imported).toBe(1000);
    const bad = await up("POST", `${s.base}/attendees/import`, s.u.token, csv(Array.from({ length: 1001 }, (_, i) => row(i))));
    expectError(bad as any, 413, "payload_too_large");
    expect(await remaining(s.e.id)).toBe(2000);
  });
  it("X58 BOM+CRLF+quoted; partial errors rows from 1; comp tickets", async () => {
    const s = await setup(50);
    const body = "﻿email,name,ticket_type\r\n" + `a${Date.now()}@example.com,"Smith, ""Jo""\nX",GA\r\n` + `not-an-email,B,GA\r\n` + `c${Date.now()}@example.com,C,Nope\r\n` + `d${Date.now()}@example.com,D,GA\r\n`;
    const r = await up("POST", `${s.base}/attendees/import`, s.u.token, body);
    expect(r.status, r.text).toBe(200);
    expect(r.body.imported).toBe(2);
    expect(r.body.errors.map((e: any) => e.row)).toEqual([2, 3]);
    expect(await remaining(s.e.id)).toBe(48);
    expect(sql(`select count(*) from tickets where event_id='${s.e.id}' and holder_name like 'Smith, "Jo"%'`)).toBe("1"); // quoted name survives (attendees list/csv not yet routed: NOT RUN)
    expect(sql(`select count(*) from orders where event_id='${s.e.id}'`)).toBe("0"); // no order (ledger not yet routed: NOT RUN)
    expect(sql(`select count(*) from tickets where event_id='${s.e.id}' and (order_id is not null or price_cents<>0)`)).toBe("0");
  });
  it("header / UTF-8 / multipart errors -> 400", async () => {
    const s = await setup();
    const fails: string[] = [];
    for (const bad of ["email,name\na@example.com,x\n", "a@example.com,x,GA\n", ""]) {
      const r = await up("POST", `${s.base}/attendees/import`, s.u.token, bad); if (r.status !== 400) fails.push(JSON.stringify(bad) + " -> " + r.status + " " + r.text);
    }
    expect(fails).toEqual([]);
  });
  it("bad UTF-8 and missing file field -> 400", async () => {
    const s = await setup();
    expectError(await up("POST", `${s.base}/attendees/import`, s.u.token, Buffer.from([0x65, 0x6d, 0xff, 0xfe, 0xc3, 0x28])) as any, 400);
    expectError(await up("POST", `${s.base}/attendees/import`, s.u.token, csv([row(1)]), { field: "other" }) as any, 400);
  });
  it("X59 malformed multipart -> 400 (import and cover), never 5xx", async () => {
    const s = await setup();
    for (const path of [`${s.base}/attendees/import`, `${s.base}/cover`]) {
      const method = path.endsWith("cover") ? "PUT" : "POST";
      const cases: [Record<string, string>, string][] = [
        [{ "content-type": "application/json" }, "{}"],
        [{ "content-type": "multipart/form-data" }, "x"],
        [{ "content-type": "multipart/form-data; boundary=zz" }, "garbage no boundary"],
        [{ "content-type": "multipart/form-data; boundary=zz" }, "--zz\r\nContent-Disposition: form-data; name=\"file\"\r\n\r\nunterminated"],
        [{ "content-type": "multipart/form-data; boundary=zz" }, "--zz--\r\n"],
        [{ "content-type": "multipart/form-data; boundary=zz" }, "--zz\r\nno-header-end"],
      ];
      for (const [h, body] of cases) {
        const r = await rawReq(method, path, s.u.token, { ...h, "content-length": String(Buffer.byteLength(body)) }, [Buffer.from(body)]);
        expect(r.status, `${path} ${body.slice(0, 20)} -> ${r.text}`).toBe(400);
      }
    }
  });
  it("sold_out -> 409 and nothing created", async () => {
    const s = await setup(3);
    const before = await attendeeCount(s);
    const r = await up("POST", `${s.base}/attendees/import`, s.u.token, csv([row(1), row(2), row(3), row(4)]));
    expectError(r as any, 409, "sold_out");
    expect(await attendeeCount(s)).toBe(before); expect(await remaining(s.e.id)).toBe(3);
  });
  it("imports racing parallel orders never oversell", async () => {
    const s = await setup(30);
    const buyers = await Promise.all(Array.from({ length: 10 }, () => user()));
    const res = await parallel(20, async (i) => {
      if (i % 2 === 0) { const r = await up("POST", `${s.base}/attendees/import`, s.u.token, csv([row(i), row(i + 100), row(i + 200)])); return { k: "imp", st: r.status, n: r.body?.imported ?? 0 }; }
      const r = await api("POST", `/api/events/${s.e.id}/orders`, { items: [{ ticket_type_id: s.tt.id, quantity: 2 }] }, { token: buyers[i >> 1].token, headers: { "idempotency-key": `r-${i}-${Math.random()}` } });
      return { k: "ord", st: r.status, n: r.status === 201 ? 2 : 0 };
    });
    for (const r of res) expect([200, 201, 409]).toContain(r.st);
    const issued = res.reduce((a, r) => a + r.n, 0);
    expect(issued).toBeLessThanOrEqual(30);
    const rem = await remaining(s.e.id);
    expect(rem).toBe(30 - issued); expect(rem).toBeGreaterThanOrEqual(0);
  });
  it("20 parallel imports of 3 on 30 units: exactly 10 succeed", async () => {
    const s = await setup(30);
    const res = await parallel(20, (i) => up("POST", `${s.base}/attendees/import`, s.u.token, csv([row(i), row(i + 100), row(i + 200)])));
    const ok = res.filter((r) => r.status === 200).length;
    expect(res.every((r) => r.status === 200 || r.status === 409)).toBe(true);
    expect(ok).toBe(10); expect(await remaining(s.e.id)).toBe(0);
  });
  it("auth: 401, non-member 404, staff ok, cancelled event 409", async () => {
    const s = await setup();
    expectError(await up("POST", `${s.base}/attendees/import`, undefined, csv([row(1)])) as any, 401);
    const x = await user();
    expectError(await up("POST", `${s.base}/attendees/import`, x.token, csv([row(1)])) as any, 404);
    const o2 = await setup();
    expectError(await up("POST", `/api/orgs/${o2.o.id}/events/${s.e.id}/attendees/import`, o2.u.token, csv([row(1)])) as any, 404);
    const st = await staffOf(s.o, s.u);
    expect((await up("POST", `${s.base}/attendees/import`, st.token, csv([row(1)]))).status).toBe(200);
    // event_cancelled (cancel is job J13): NOT RUN
  });
});

describe("J10 cover", () => {
  it("exact 5 MiB PNG ok, +1 -> 413, get returns bytes with headers", async () => {
    const s = await setup();
    const r = await up("PUT", `${s.base}/cover`, s.u.token, png(5242880), { filename: "x.txt", ctype: "text/plain" });
    expect(r.status, r.text).toBe(200); expect(r.body.cover_url).toBe(`/api/events/${s.e.id}/cover`);
    expectError(await up("PUT", `${s.base}/cover`, s.u.token, png(5242881)) as any, 413, "payload_too_large");
    const g = await fetch(API_URL + r.body.cover_url);
    expect(g.status).toBe(200); expect(g.headers.get("content-type")).toBe("image/png");
    expect(g.headers.get("x-content-type-options")).toBe("nosniff");
    expect(g.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect((await g.arrayBuffer()).byteLength).toBe(5242880);
    const ev = await api("GET", `/api/events/${s.e.id}`); expect(ev.body.event.cover_url).toBe(r.body.cover_url);
  });
  it("chunked oversize cover -> 413", async () => {
    const s = await setup(); const b = "----bk";
    const chunks = [Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\n\r\n`), png(6 * 1024 * 1024), Buffer.from(`\r\n--${b}--\r\n`)];
    const r = await rawReq("PUT", `${s.base}/cover`, s.u.token, { "content-type": `multipart/form-data; boundary=${b}`, "transfer-encoding": "chunked" }, chunks);
    expect([413, -1]).toContain(r.status);
  });
  it("X60 magic bytes: jpeg by content, replace changes type; wrong types 400 unsupported_media_type", async () => {
    const s = await setup();
    await up("PUT", `${s.base}/cover`, s.u.token, png(100));
    const j = await up("PUT", `${s.base}/cover`, s.u.token, jpg(100), { filename: "a.png", ctype: "image/png" });
    expect(j.status).toBe(200);
    expect((await fetch(API_URL + `/api/events/${s.e.id}/cover`)).headers.get("content-type")).toBe("image/jpeg");
    const bads: [string, Uint8Array | string][] = [
      ["gif", Buffer.from("GIF89a" + "x".repeat(50))], ["svg", '<svg xmlns="http://www.w3.org/2000/svg"/>'], ["html", "<html></html>"],
      ["png prefix short", Buffer.from([0x89, 0x50, 0x4e, 0x47])], ["png partial sig", Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0b]), Buffer.alloc(50)])],
      ["jpeg 2 bytes", Buffer.from([0xff, 0xd8])], ["webp", Buffer.from("RIFF\0\0\0\0WEBPVP8 ")], ["empty", ""], ["text", "hello"],
    ];
    for (const [n, c] of bads) {
      const r = await up("PUT", `${s.base}/cover`, s.u.token, c, { filename: "a.png", ctype: "image/png" });
      expect(r.status, n + " " + r.text).toBe(400); if (n !== "empty") expect(r.body?.error?.code, n).toBe("unsupported_media_type");
    }
    expect((await fetch(API_URL + `/api/events/${s.e.id}/cover`)).headers.get("content-type")).toBe("image/jpeg");
    expectError(await up("PUT", `${s.base}/cover`, s.u.token, png(10), { field: "img" }) as any, 400, "validation_error");
  });
  it("polyglot PNG (html appended) accepted, served as image/png only", async () => {
    const s = await setup();
    const p = Buffer.concat([png(64), Buffer.from("<script>alert(1)</script>")]);
    expect((await up("PUT", `${s.base}/cover`, s.u.token, p)).status).toBe(200);
    const g = await fetch(API_URL + `/api/events/${s.e.id}/cover`);
    expect(g.headers.get("content-type")).toBe("image/png"); expect(g.headers.get("x-content-type-options")).toBe("nosniff");
  });
  it("GET 404 for no cover, draft, cancelled, unknown", async () => {
    const s = await setup();
    expect((await fetch(API_URL + `/api/events/${s.e.id}/cover`)).status).toBe(404);
    await up("PUT", `${s.base}/cover`, s.u.token, png(20));
    expect((await fetch(API_URL + `/api/events/${s.e.id}/cover`)).status).toBe(200);
    // cancelled event cover 404 (cancel is job J13): NOT RUN
    const d = await setup(10, false);
    expect((await up("PUT", `${d.base}/cover`, d.u.token, png(20))).status).toBe(200);
    expect((await fetch(API_URL + `/api/events/${d.e.id}/cover`)).status).toBe(404);
    expect((await fetch(API_URL + `/api/events/evt_AAAAAAAAAAAAAAAAAAAAAA/cover`)).status).toBe(404);
    expect((await fetch(API_URL + `/api/events/garbage/cover`)).status).toBe(404);
  });
  it("auth: 401, cross-tenant/non-member 404, staff ok", async () => {
    const s = await setup();
    expectError(await up("PUT", `${s.base}/cover`, undefined, png(20)) as any, 401);
    const x = await user();
    expectError(await up("PUT", `${s.base}/cover`, x.token, png(20)) as any, 404);
    const o2 = await setup();
    expectError(await up("PUT", `/api/orgs/${o2.o.id}/events/${s.e.id}/cover`, o2.u.token, png(20)) as any, 404);
    const st = await staffOf(s.o, s.u);
    expect((await up("PUT", `${s.base}/cover`, st.token, png(20))).status).toBe(200);
  });
});
