import { describe, it, expect, beforeAll, afterAll } from "vitest";
import net from "node:net";
import { api, uniqueEmail, API_URL } from "../helpers.ts";

const PW = "secret12345";
const noLeak = (t: string) => expect(t).not.toMatch(/SELECT|INSERT|node_modules|\bpg\b|memberships|\$argon2|password_hash|at \S+ \(/i);
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
const reg = async () => (await api("POST", "/api/auth/register", { email: uniqueEmail("u"), password: PW, name: "n" })).body.token as string;
const EV = { title: "T", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00" };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 2)]);
let A: string, B: string, org: any, ev: any, evB: any, orgB: any;
const imp = (o = org, e = ev) => `/api/orgs/${o.id}/events/${e.id}/attendees/import`;
const cov = (o = org, e = ev) => `/api/orgs/${o.id}/events/${e.id}/cover`;

function mp(parts: { name?: string; filename?: string; ct?: string; body: Buffer | string; rawHead?: string }[], boundary = "BNDRY", opts: { close?: boolean; lf?: boolean } = {}) {
  const nl = opts.lf ? "\n" : "\r\n";
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const head = p.rawHead ?? `Content-Disposition: form-data; name="${p.name ?? "file"}"${p.filename !== undefined ? `; filename="${p.filename}"` : ""}${nl}${p.ct ? `Content-Type: ${p.ct}${nl}` : ""}`;
    chunks.push(Buffer.from(`--${boundary}${nl}${head}${nl}`), Buffer.isBuffer(p.body) ? p.body : Buffer.from(p.body), Buffer.from(nl));
  }
  if (opts.close !== false) chunks.push(Buffer.from(`--${boundary}--${nl}`));
  return Buffer.concat(chunks);
}
const send = (path: string, token: string, body: Buffer | Uint8Array, ct: string, method = "POST") =>
  fetch(API_URL + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": ct }, body: body as any })
    .then(async (r) => ({ status: r.status, text: await r.text(), headers: r.headers }));
const csv = (s: string | Buffer, extra: any = {}) => mp([{ filename: "a.csv", ct: "text/csv", body: s, ...extra }]);
const mpct = (b = "BNDRY") => `multipart/form-data; boundary=${b}`;
const ok4xx = (r: { status: number; text: string }) => { expect(r.status).toBeGreaterThanOrEqual(400); expect(r.status).toBeLessThan(500); noLeak(r.text); };

function rawHttp(path: string, token: string, head: string[], bodyParts: (Buffer | string)[], delayMs = 0, ct = mpct()): Promise<{ status: number; text: string }> {
  return new Promise((resolve) => {
    const u = new URL(API_URL);
    const s = net.connect(Number(u.port || 80), u.hostname);
    let buf = ""; let done = false;
    const fin = () => { if (done) return; done = true; const m = /^HTTP\/1\.1 (\d+)/.exec(buf); resolve({ status: m ? Number(m[1]) : 0, text: buf }); s.destroy(); };
    s.on("data", (d) => { buf += d.toString("latin1"); if (/^HTTP\/1\.1 \d+/.test(buf) && buf.includes("\r\n\r\n")) setTimeout(fin, 100); });
    s.on("close", fin); s.on("error", fin);
    setTimeout(fin, 15000);
    s.write([`POST ${path} HTTP/1.1`, `Host: ${u.host}`, `Authorization: Bearer ${token}`, `Content-Type: ${ct}`, "Connection: close", ...head, "", ""].join("\r\n"));
    (async () => { for (const p of bodyParts) { if (s.destroyed) return; s.write(p); if (delayMs) await new Promise((r) => setTimeout(r, delayMs)); } })();
  });
}

beforeAll(async () => {
  [A, B] = await Promise.all([reg(), reg()]);
  org = (await api("POST", "/api/orgs", { name: "A", slug: slug() }, { token: A })).body.org;
  orgB = (await api("POST", "/api/orgs", { name: "B", slug: slug() }, { token: B })).body.org;
  ev = (await api("POST", `/api/orgs/${org.id}/events`, EV, { token: A })).body.event;
  evB = (await api("POST", `/api/orgs/${orgB.id}/events`, EV, { token: B })).body.event;
  for (const [o, e, t] of [[org, ev, A], [orgB, evB, B]] as any[]) {
    await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: "GA", price_cents: 500, quantity: 5000 }, { token: t });
    await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: t });
  }
});
afterAll(async () => { expect((await api("GET", "/health")).status).toBe(200); });

const HDR = "email,name,ticket_type\r\n";
describe("import: multipart framing", () => {
  it("no boundary / no multipart / empty boundary / missing file part -> 400", async () => {
    for (const ct of ["multipart/form-data", "multipart/form-data; boundary=", "multipart/form-data; boundary=\"\"", "text/csv", "application/json", "multipart/mixed; boundary=BNDRY"]) {
      const r = await send(imp(), A, csv(HDR + "a@b.co,N,GA"), ct); ok4xx(r); expect(r.status).toBe(400);
    }
    const r = await send(imp(), A, mp([{ name: "other", filename: "a.csv", body: HDR }]), mpct()); expect(r.status).toBe(400);
    const r2 = await send(imp(), A, Buffer.alloc(0), mpct()); expect(r2.status).toBe(400);
  });
  it("two file parts, no closing boundary, boundary in content, LF only, nested -> never 5xx", async () => {
    const good = HDR + "a@b.co,N,GA";
    const cases: [string, Buffer, string][] = [
      ["dup", mp([{ filename: "a.csv", body: good }, { filename: "b.csv", body: good }]), mpct()],
      ["noclose", mp([{ filename: "a.csv", body: good }], "BNDRY", { close: false }), mpct()],
      ["boundary-in-content", mp([{ filename: "a.csv", body: HDR + "x@y.co,--BNDRY,GA" }]), mpct()],
      ["lf", mp([{ filename: "a.csv", body: good }], "BNDRY", { lf: true }), mpct()],
      ["nested", mp([{ filename: "a.csv", body: mp([{ filename: "i.csv", body: good }], "INNER") }]), mpct()],
      ["nested-ct", mp([{ name: "file", rawHead: 'Content-Disposition: form-data; name="file"\r\nContent-Type: multipart/mixed; boundary=INNER\r\n', body: mp([{ filename: "i.csv", body: good }], "INNER") }]), mpct()],
      ["longboundary", mp([{ filename: "a.csv", body: good }], "B".repeat(5000)), mpct("B".repeat(5000))],
      ["quotedboundary", mp([{ filename: "a.csv", body: good }]), 'multipart/form-data; boundary="BNDRY"'],
      ["boundary-special", mp([{ filename: "a.csv", body: good }], "a'b(c)"), mpct("a'b(c)")],
      ["junk-preamble", Buffer.concat([Buffer.from("junk\r\n"), mp([{ filename: "a.csv", body: good }])]), mpct()],
      ["name-no-quotes", mp([{ rawHead: "Content-Disposition: form-data; name=file\r\n", body: good }]), mpct()],
      ["no-disposition", mp([{ rawHead: "X-A: b\r\n", body: good }]), mpct()],
      ["only-boundary", Buffer.from("--BNDRY--"), mpct()],
      ["bare-dashes", Buffer.from("--BNDRY"), mpct()],
      ["nul-in-head", mp([{ rawHead: 'Content-Disposition: form-data; name="file"; filename="a\u0000.csv"\r\n', body: good }]), mpct()],
    ];
    for (const [n, b, ct] of cases) { const r = await send(imp(), A, b, ct); expect(r.status, n).toBeLessThan(500); noLeak(r.text); }
    // no-close variant must not import silently as success with garbage; just not 5xx (recorded)
  });
  it("huge header line / many parts / many headers -> 4xx fast, no 5xx", async () => {
    const t0 = Date.now();
    const big = mp([{ name: "file", rawHead: `Content-Disposition: form-data; name="file"; filename="${"a".repeat(900_000)}"\r\n`, body: HDR }]);
    const r = await send(imp(), A, big, mpct()); expect(r.status).toBeLessThan(500); noLeak(r.text);
    const noNl = Buffer.concat([Buffer.from("--BNDRY\r\n"), Buffer.alloc(900_000, 0x41)]);
    const r2 = await send(imp(), A, noNl, mpct()); expect(r2.status).toBeLessThan(500);
    const parts = Array.from({ length: 20000 }, (_, i) => ({ name: "f" + i, body: "x" }));
    const r3 = await send(imp(), A, mp([...parts, { filename: "a.csv", body: HDR + "a@b.co,N,GA" }]), mpct());
    expect(r3.status).toBeLessThan(500);
    const heads = "X-H: v\r\n".repeat(50000);
    const r4 = await send(imp(), A, mp([{ rawHead: `Content-Disposition: form-data; name="file"\r\n${heads}`, body: HDR }]), mpct());
    expect(r4.status).toBeLessThan(500);
    expect(Date.now() - t0).toBeLessThan(30000);
    expect((await api("GET", "/health")).status).toBe(200);
  });
  it("filename path traversal / odd names never affect result (no 5xx, no leak)", async () => {
    for (const fn of ["../../etc/passwd", "..\\..\\x.csv", "/etc/passwd", "a\r\nb.csv", "a\";x=\"y", "%2e%2e/x", "x".repeat(10000), "'; DROP TABLE tickets;--"]) {
      const r = await send(imp(), A, csv(HDR, { filename: fn.replace(/\r\n/g, "") }), mpct()); expect(r.status, fn).toBeLessThan(500); noLeak(r.text);
      const r2 = await send(cov(), A, mp([{ filename: fn.replace(/\r\n/g, ""), ct: "image/png", body: PNG }]), mpct(), "PUT"); expect(r2.status, fn).toBeLessThan(500); noLeak(r2.text);
    }
    const g = await fetch(`${API_URL}/api/events/${ev.id}/cover`); expect([200, 404]).toContain(g.status);
  });
});

describe("import: body size / lying length / slow", () => {
  it("1,048,577 bytes file -> 413; 1,001 rows -> 413", async () => {
    const r = await send(imp(), A, csv(HDR + "a".repeat(1_048_577)), mpct()); expect(r.status).toBe(413); noLeak(r.text);
    const rows = Array.from({ length: 1001 }, (_, i) => `a${i}@b.co,N,GA`).join("\n");
    const r2 = await send(imp(), A, csv(HDR + rows), mpct()); expect(r2.status).toBe(413);
  });
  it("chunked 3 MB without Content-Length -> 413, not buffered forever", async () => {
    const head = Buffer.from(`--BNDRY\r\nContent-Disposition: form-data; name="file"; filename="a.csv"\r\n\r\n${HDR}`);
    const chunk = Buffer.alloc(64 * 1024, 0x61);
    const parts: Buffer[] = [head];
    for (let i = 0; i < 48; i++) parts.push(chunk);
    const framed = parts.flatMap((p) => [Buffer.from(p.length.toString(16) + "\r\n"), p, Buffer.from("\r\n")]);
    framed.push(Buffer.from("0\r\n\r\n"));
    const r = await rawHttp(imp(), A, ["Transfer-Encoding: chunked"], framed);
    expect(r.status === 413 || r.status === 400 || r.status === 0, r.text.slice(0, 200)).toBe(true);
    expect(r.status).not.toBe(200); expect(r.status).not.toBe(500);
    expect((await api("GET", "/health")).status).toBe(200);
  });
  it("lying Content-Length: 1000 but bigger body / smaller body", async () => {
    const body = csv(HDR + "a".repeat(2_000_000));
    const r = await rawHttp(imp(), A, ["Content-Length: 1000"], [body]);
    expect([400, 413, 0]).toContain(r.status);
    const small = csv(HDR + "a@b.co,N,GA");
    const r2 = await rawHttp(imp(), A, [`Content-Length: ${small.length + 5000}`], [small]); // never completes
    expect(r2.status).not.toBe(500); expect(r2.status).not.toBe(200);
    expect((await api("GET", "/health")).status).toBe(200);
  }, 30000);
  it("slow-drip body does not block other requests", async () => {
    const small = csv(HDR + "a@b.co,N,GA");
    const slow = rawHttp(imp(), A, [`Content-Length: ${small.length}`], [small.subarray(0, 10), small.subarray(10, 20), small.subarray(20)], 300);
    const t0 = Date.now();
    expect((await api("GET", "/health")).status).toBe(200);
    expect(Date.now() - t0).toBeLessThan(2000);
    const r = await slow; expect(r.status).not.toBe(500);
  }, 30000);
  it("cover 5 MiB+1 -> 413; 5 MiB exactly -> 200", async () => {
    const mk = (n: number) => Buffer.concat([PNG, Buffer.alloc(n - PNG.length, 3)]);
    const over = await send(cov(), A, mp([{ filename: "a.png", body: mk(5242881) }]), mpct(), "PUT"); expect(over.status).toBe(413);
    const ex = await send(cov(), A, mp([{ filename: "a.png", body: mk(5242880) }]), mpct(), "PUT"); expect(ex.status).toBe(200);
  });
  it("cover chunked 6 MB -> 413", async () => {
    const head = Buffer.from(`--BNDRY\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\n\r\n`);
    const chunk = Buffer.alloc(256 * 1024, 7);
    const ps: Buffer[] = [Buffer.concat([head, PNG])]; for (let i = 0; i < 24; i++) ps.push(chunk);
    const framed = ps.flatMap((p) => [Buffer.from(p.length.toString(16) + "\r\n"), p, Buffer.from("\r\n")]); framed.push(Buffer.from("0\r\n\r\n"));
    const r = await rawHttp(cov(), A, ["Transfer-Encoding: chunked"], framed).then((x) => x);
    expect(r.status).not.toBe(200); expect(r.status).not.toBe(500);
  });
});

describe("import: CSV content", () => {
  it("BOM, UTF-16, invalid UTF-8, NUL, overlong -> 400/200 never 500", async () => {
    const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(HDR + "bom@b.co,N,GA")]);
    expect((await send(imp(), A, csv(bom), mpct())).status).toBe(200);
    const u16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(HDR, "utf16le")]);
    const r = await send(imp(), A, csv(u16), mpct()); expect(r.status).toBe(400);
    const bad = Buffer.concat([Buffer.from(HDR + "a@b.co,"), Buffer.from([0xc3, 0x28, 0xff, 0xfe]), Buffer.from(",GA")]);
    const r2 = await send(imp(), A, csv(bad), mpct()); expect(r2.status).toBe(400); noLeak(r2.text);
    const over = Buffer.concat([Buffer.from(HDR + "a@b.co,"), Buffer.from([0xc0, 0xaf]), Buffer.from(",GA")]);
    expect((await send(imp(), A, csv(over), mpct())).status).toBe(400);
    const nul = await send(imp(), A, csv(HDR + "n\u0000@b.co,N\u0000,GA\u0000"), mpct()); expect(nul.status).toBeLessThan(500); noLeak(nul.text);
    const hdrBad = await send(imp(), A, csv("email,name\r\na@b.co,N"), mpct()); expect(hdrBad.status).toBe(400);
    expect((await send(imp(), A, csv(""), mpct())).status).toBeLessThan(500);
  });
  it("quote bombs / unterminated quotes / many columns -> fast, no 5xx", async () => {
    const t0 = Date.now();
    for (const s of [HDR + '"' .repeat(500_000), HDR + 'a@b.co,"' + "x".repeat(900_000), HDR + 'a@b.co,"' + '""'.repeat(400_000) + '",GA',
      HDR + Array.from({ length: 200_000 }, () => "a").join(","), HDR + ('"\n'.repeat(300_000)), HDR + "\r".repeat(900_000), HDR + "a@b.co,N,GA,extra,more\n,,,\n,\n"]) {
      const r = await send(imp(), A, csv(s), mpct()); expect(r.status).toBeLessThan(500); noLeak(r.text);
    }
    expect(Date.now() - t0).toBeLessThan(40000);
    expect((await api("GET", "/health")).status).toBe(200);
  }, 60000);
  it("SQL / proto strings in cells are data, not code", async () => {
    const rows = ["x'; DROP TABLE tickets;--@b.co,N,GA", "a@b.co,'||(SELECT 1)||',GA", "a@b.co,N,__proto__", "b@b.co,constructor,GA", "c@b.co,N,GA' OR '1'='1"].join("\n");
    const r = await send(imp(), A, csv(HDR + rows), mpct()); expect(r.status).toBeLessThan(500); noLeak(r.text);
    if (r.status === 200) expect(r.body ?? JSON.parse(r.text)).toBeTruthy();
    const l = await api("GET", `/api/orgs/${org.id}/events/${ev.id}/attendees`, undefined, { token: A });
    if (l.status === 404) { console.warn("NOT RUN: attendees list route absent on this branch (J9 not merged)"); return; }
    expect(l.status).toBe(200);
  });
  it("CSV injection stored by import is neutralised in attendees.csv", async () => {
    const names = ["=HYPERLINK(\"http://evil\",\"x\")", "+1+1", "-2+3", "@SUM(A1)", "\tTAB", "\rCR", " =lead-space", "ok"];
    const q = (s: string) => '"' + s.replace(/"/g, '""') + '"';
    const rows = names.map((n, i) => `inj${i}${Date.now()}@b.co,${q(n)},GA`).join("\r\n");
    const r = await send(imp(), A, csv(HDR + rows), mpct()); expect(r.status).toBe(200);
    const e = await fetch(`${API_URL}/api/orgs/${org.id}/events/${ev.id}/attendees.csv`, { headers: { authorization: `Bearer ${A}` } });
    if (e.status === 404) { console.warn("NOT RUN: attendees.csv absent on this branch (J9 not merged); import accepted payload:", r.text.slice(0, 80)); return; }
    expect(e.status).toBe(200); expect(e.headers.get("content-type")).toMatch(/^text\/csv/); expect(e.headers.get("content-disposition")).toMatch(/attachment/i);
    const text = await e.text();
    // every record cell: no cell may begin (after whitespace) with a formula char unprefixed
    const cells: string[] = []; let cur = "", inq = false, start = true;
    for (let i = 0; i < text.length; i++) { const c = text[i];
      if (inq) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inq = false; } else cur += c; }
      else if (c === '"' && cur === "") inq = true; else if (c === "," || c === "\n") { cells.push(cur.replace(/\r$/, "")); cur = ""; } else cur += c; }
    cells.push(cur);
    for (const c of cells) expect(c, JSON.stringify(c)).not.toMatch(/^\s*[=+\-@\t\r]/);
    expect(text).toContain("'=HYPERLINK");
  });
});

describe("import/cover: cross-org and auth", () => {
  it("B cannot import/cover into A's event (404); URL mixing org/event -> 404; no token 401", async () => {
    const f = csv(HDR + "a@b.co,N,GA");
    expect((await send(imp(), B, f, mpct())).status).toBe(404);
    expect((await send(imp(orgB, ev), B, f, mpct())).status).toBe(404);
    expect((await send(imp(org, evB), A, f, mpct())).status).toBe(404);
    expect((await send(cov(), B, mp([{ filename: "a.png", body: PNG }]), mpct(), "PUT")).status).toBe(404);
    expect((await send(cov(orgB, ev), B, mp([{ filename: "a.png", body: PNG }]), mpct(), "PUT")).status).toBe(404);
    const n = await fetch(API_URL + imp(), { method: "POST", headers: { "content-type": mpct() }, body: f as any }); expect(n.status).toBe(401);
    const n2 = await fetch(API_URL + cov(), { method: "PUT", headers: { "content-type": mpct() }, body: f as any }); expect(n2.status).toBe(401);
    expect((await send(imp(org, { id: "evt_" + "A".repeat(22) } as any), A, f, mpct())).status).toBe(404);
    expect((await send(imp(org, { id: "x".repeat(10000) } as any), A, f, mpct())).status).toBeLessThan(500);
    // B never sees A's attendees after the attempts
    expect((await api("GET", `/api/orgs/${org.id}/events/${ev.id}/attendees`, undefined, { token: B })).status).toBe(404);
  });
});

describe("cover: type spoofing and safe serving", () => {
  const put = (body: Buffer, o: any = {}) => send(cov(), A, mp([{ filename: "a.png", ct: "image/png", body, ...o }]), mpct(), "PUT");
  const get = () => fetch(`${API_URL}/api/events/${ev.id}/cover`);
  it("HTML / SVG / script-SVG / GIF / WebP / empty / truncated claiming image/png -> 400 unsupported_media_type", async () => {
    const bodies: Buffer[] = [Buffer.from("<html><script>alert(1)</script></html>"), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>'),
      Buffer.from('<?xml version="1.0"?><svg/>'), Buffer.from("GIF89a" + "x".repeat(20)), Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 ")]), Buffer.alloc(0),
      Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from([0xff, 0xd8]), Buffer.concat([Buffer.from("  \n"), PNG]), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), PNG]), Buffer.from("%PDF-1.4")];
    for (const b of bodies) { const r = await put(b); expect(r.status, b.subarray(0, 12).toString("latin1")).toBe(400); expect(JSON.parse(r.text).error?.code ?? JSON.parse(r.text).code).toBe("unsupported_media_type"); }
  });
  it("PNG with text/html content-type and x.exe name served as image/png + nosniff + CSP", async () => {
    await api("POST", `/api/orgs/${org.id}/events/${ev.id}/publish`, undefined, { token: A });
    const r = await put(PNG, { ct: "text/html", filename: "x.exe" }); expect(r.status).toBe(200);
    const g = await get(); expect(g.status).toBe(200);
    expect(g.headers.get("content-type")).toBe("image/png");
    expect(g.headers.get("x-content-type-options")).toBe("nosniff");
    expect(g.headers.get("content-security-policy")).toMatch(/default-src 'none'/);
    expect(g.headers.get("content-disposition") ?? "").not.toMatch(/\.html|\.svg/i);
  });
  it("polyglot PNG+HTML served image/png, nosniff, CSP; JPEG sniffed as jpeg regardless of declared type", async () => {
    const poly = Buffer.concat([PNG, Buffer.from("<html><script>alert(document.domain)</script></html>")]);
    expect((await put(poly, { ct: "text/html", filename: "a.html" })).status).toBe(200);
    let g = await get(); expect(g.headers.get("content-type")).toBe("image/png"); expect(g.headers.get("x-content-type-options")).toBe("nosniff"); expect(g.headers.get("content-security-policy")).toMatch(/default-src 'none'/);
    expect((await put(JPG, { ct: "image/svg+xml", filename: "a.svg" })).status).toBe(200);
    g = await get(); expect(g.headers.get("content-type")).toBe("image/jpeg"); expect(g.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await g.arrayBuffer()).equals(JPG)).toBe(true);
    expect(g.headers.get("set-cookie")).toBeNull();
  });
  it("cover GET: unknown/malformed id 404 same shape, no leak; cancelled/draft 404", async () => {
    const a = await fetch(`${API_URL}/api/events/evt_${"A".repeat(22)}/cover`); const b = await fetch(`${API_URL}/api/events/${"x".repeat(15000)}/cover`);
    const c = await fetch(`${API_URL}/api/events/${encodeURIComponent("' OR 1=1--")}/cover`); const d = await fetch(`${API_URL}/api/events/..%2f..%2fetc%2fpasswd/cover`);
    for (const r of [a, b, c, d]) { expect([404, 400]).toContain(r.status); noLeak(await r.text()); }
    const dr = (await api("POST", `/api/orgs/${org.id}/events`, EV, { token: A })).body.event;
    await send(cov(org, dr), A, mp([{ filename: "a.png", body: PNG }]), mpct(), "PUT");
    expect((await fetch(`${API_URL}/api/events/${dr.id}/cover`)).status).toBe(404);
  });
  it("cover multipart: no file / two files / not multipart -> 400, never 5xx", async () => {
    expect((await send(cov(), A, mp([{ name: "x", filename: "a.png", body: PNG }]), mpct(), "PUT")).status).toBe(400);
    const two = await send(cov(), A, mp([{ filename: "a.png", body: PNG }, { filename: "b.png", body: JPG }]), mpct(), "PUT"); expect(two.status).toBeLessThan(500);
    expect((await send(cov(), A, PNG, "image/png", "PUT")).status).toBe(400);
    expect((await send(cov(), A, Buffer.from("{}"), "application/json", "PUT")).status).toBe(400);
  });
  it("20 parallel mixed uploads do not crash server", async () => {
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => i % 2 ? put(PNG) : send(imp(), A, csv(HDR + `p${i}${Date.now()}@b.co,N,GA`), mpct())));
    for (const r of rs) expect(r.status).toBeLessThan(500);
  });
});
