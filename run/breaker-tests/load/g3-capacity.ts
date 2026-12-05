// G3 capacity proof (docs/CAPACITY.md section 4). Run with node (type stripping), not vitest:
//   API_URL=http://localhost:8095 DC_PROJECT=clonel WT_RUN=<run dir> node breaker-tests/load/g3-capacity.ts
// Child mode (spike): node g3-capacity.ts child <rps> <seconds> <json config> -> prints JSON results on stdout.
import { execSync, spawn } from "node:child_process";
import { api, paced, parallel, latencyStats, uniqueEmail, API_URL } from "../helpers.ts";

const PW = "secret12345", CARD = "4242424242424242";
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
const DC = process.env.DC_PROJECT ?? "clonel";
const sql = (q: string) => execSync(`docker compose -p ${DC} exec -T db psql -U postgres -d app -At -c "${q.replace(/"/g, '\\"')}"`, { cwd: process.env.WT_RUN, encoding: "utf8" }).trim();
const slug = () => "s" + Math.random().toString(36).slice(2, 12);
let biggest = 0;
const track = (r: { text: string }) => { biggest = Math.max(biggest, Buffer.byteLength(r.text)); return r; };
const ik = () => `k-${Date.now()}-${Math.random().toString(36).slice(2)}`;

type Cfg = { token: string; orgId: string; orgSlug: string; events: string[]; loadEvent: string; loadTt: string; orders: string[]; buyerTok: string[]; buyerOrders: string[][]; attEvent: string };

function routeFor(i: number, c: Cfg): { name: string; run: () => Promise<any> } {
  const k = i % 10;
  const ev = c.events[i % c.events.length];
  if (k === 0 || k === 5) return { name: "POST order", run: () => api("POST", `/api/events/${c.loadEvent}/orders`, { items: [{ ticket_type_id: c.loadTt, quantity: 1 }] }, { token: c.buyerTok[i % c.buyerTok.length], headers: { "idempotency-key": ik() } }) };
  const r = [
    { name: "GET events list", run: () => api("GET", `/api/events?org=${c.orgSlug}`) },
    { name: "GET event detail", run: () => api("GET", `/api/events/${ev}`) },
    { name: "GET order detail", run: () => { const j = i % c.buyerTok.length; return api("GET", `/api/orders/${c.buyerOrders[j][i % c.buyerOrders[j].length]}`, undefined, { token: c.buyerTok[j] }); } },
    { name: "GET org orders", run: () => api("GET", `/api/orgs/${c.orgId}/orders`, undefined, { token: c.token }) },
    { name: "GET attendees", run: () => api("GET", `/api/orgs/${c.orgId}/events/${c.attEvent}/attendees`, undefined, { token: c.token }) },
    { name: "GET ledger", run: () => api("GET", `/api/orgs/${c.orgId}/ledger`, undefined, { token: c.token }) },
  ];
  return r[i % r.length] as any;
}

function summarize(label: string, rows: { name: string; status: number; ms: number; sendLagMs: number }[]) {
  const byRoute = new Map<string, typeof rows>();
  for (const r of rows) { (byRoute.get(r.name) ?? byRoute.set(r.name, []).get(r.name)!).push(r); }
  console.log(`--- ${label}: total ${rows.length}`);
  for (const [n, rs] of byRoute) { const s = latencyStats(rs); console.log(`  ${n.padEnd(18)} n=${s.count} ok=${s.ok} p50=${s.p50.toFixed(1)} p95=${s.p95.toFixed(1)} max=${s.max.toFixed(1)} 4xx=${s.errors4xx} 5xx=${s.errors5xx} net=${s.network}`); }
  const all = latencyStats(rows); const lag = rows.map((r) => r.sendLagMs).sort((a, b) => a - b);
  console.log(`  ALL n=${all.count} ok=${all.ok} p50=${all.p50.toFixed(1)} p95=${all.p95.toFixed(1)} max=${all.max.toFixed(1)} 4xx=${all.errors4xx} 5xx=${all.errors5xx} net=${all.network} sendLag p95=${lag[Math.ceil(0.95 * lag.length) - 1]?.toFixed(2)}ms max=${lag[lag.length - 1]?.toFixed(1)}ms`);
}

async function child() {
  const [, , , rps, secs, cfgJson, offset] = process.argv;
  const c: Cfg = JSON.parse(cfgJson);
  const off = Number(offset);
  const res = await paced(Number(rps), Number(secs), (i) => { const r = routeFor(i + off, c).run(); return r.then(track); });
  const out = res.map((r, i) => ({ name: routeFor(i + off, c).name, status: r.status, ms: r.ms, sendLagMs: r.sendLagMs }));
  process.stdout.write("RESULT" + JSON.stringify({ out, biggest }) + "\n");
}

async function main() {
  const t0 = Date.now();
  console.log(`G3 capacity run ${new Date().toString()} API_URL=${API_URL}`);
  console.log("DB size fresh (before seed):", sql("SELECT pg_database_size(current_database())"));
  const reg = async (p = "u") => { const r = await api("POST", "/api/auth/register", { email: uniqueEmail(p), password: PW, name: "n" }); if (r.status !== 201) throw new Error("reg " + r.text); return r.body.token as string; };
  const owner = await reg("own");
  const org = (await api("POST", "/api/orgs", { name: "Org", slug: slug() }, { token: owner })).body.org;
  const mkEvent = async (qty: number, price = 1000) => {
    const e = (await api("POST", `/api/orgs/${org.id}/events`, EV, { token: owner })).body.event;
    const t = await api("POST", `/api/orgs/${org.id}/events/${e.id}/ticket-types`, { name: "GA", price_cents: price, quantity: qty, max_per_order: 10 }, { token: owner });
    if (t.status !== 201) throw new Error("tt " + t.text);
    const p = await api("POST", `/api/orgs/${org.id}/events/${e.id}/publish`, undefined, { token: owner }); if (p.status !== 200) throw new Error("pub " + p.text);
    return { ev: e.id as string, tt: t.body.ticket_type.id as string };
  };
  // seed: 100 events, 5,000 paid orders x 2 tickets = 10,000 tickets, 5,000 ledger entries
  const evs: { ev: string; tt: string }[] = [];
  for (let i = 0; i < 100; i++) evs.push(await mkEvent(1000));
  const buyers = await parallel(50, () => reg("b"));
  const buyerOrders: string[][] = buyers.map(() => []);
  let seeded = 0;
  await parallel(50, async (j) => {
    for (let n = 0; n < 100; n++) {
      const e = evs[(j * 100 + n) % 100];
      const o = await api("POST", `/api/events/${e.ev}/orders`, { items: [{ ticket_type_id: e.tt, quantity: 2 }] }, { token: buyers[j], headers: { "idempotency-key": ik() } });
      if (o.status !== 201) throw new Error("seed order " + o.text);
      const p = await api("POST", `/api/orders/${o.body.order.id}/pay`, { card_number: CARD }, { token: buyers[j] });
      if (p.status !== 200) throw new Error("seed pay " + p.text);
      buyerOrders[j].push(o.body.order.id); seeded++;
    }
  });
  const load = await mkEvent(1_000_000);
  console.log(`seed done in ${((Date.now() - t0) / 1000).toFixed(0)}s: orders=${seeded}`);
  const tickets = sql("SELECT count(*) FROM tickets"), ledger = sql("SELECT count(*) FROM ledger_entries"), evCount = sql("SELECT count(*) FROM events");
  console.log(`dataset: events=${evCount} tickets=${tickets} ledger_entries=${ledger}`);
  const cfg: Cfg = { token: owner, orgId: org.id, orgSlug: org.slug, events: evs.map((e) => e.ev), loadEvent: load.ev, loadTt: load.tt, orders: [], buyerTok: buyers, buyerOrders, attEvent: evs[0].ev };
  // warm-up check: each route answers 2xx
  for (let i = 0; i < 12; i++) { const r = routeFor(i, cfg); const x = await r.run(); console.log(`  warm ${r.name} -> ${x.status}`); }

  const allRows = `SELECT sum((xpath('/row/c/text()', query_to_xml('select count(*) as c from public.'||quote_ident(tablename), false, true, '')))[1]::text::bigint) FROM pg_tables WHERE schemaname='public'`;
  const rowsBefore = sql(allRows), sizeBefore = sql("SELECT pg_database_size(current_database())");
  console.log(`BEFORE load run: rows=${rowsBefore} db_bytes=${sizeBefore}`);

  // sustained 150 RPS x 60 s, one process
  const sus = await paced(150, 60, (i) => routeFor(i, cfg).run().then(track));
  summarize("SUSTAINED 150 RPS x 60 s (1 process)", sus.map((r, i) => ({ name: routeFor(i, cfg).name, status: r.status, ms: r.ms, sendLagMs: r.sendLagMs })));
  console.log("  achieved RPS", (sus.length / 60).toFixed(1));

  // spike 400 RPS x 10 s, N child processes, each 50 RPS
  const N = 8, per = 400 / N;
  const stats = setInterval(() => {}, 1000);
  const cpuProc = spawn("sh", ["-c", `sleep 3; for i in 1 2 3 4; do docker stats --no-stream --format 'CPU {{.Name}} {{.CPUPerc}}'; sleep 1.5; done`], { stdio: ["ignore", "inherit", "inherit"] });
  const kids = Array.from({ length: N }, (_, k) => new Promise<any>((resolve) => {
    const p = spawn("node", [new URL(import.meta.url).pathname, "child", String(per), "10", JSON.stringify(cfg), String(k * 100000)], { stdio: ["ignore", "pipe", "inherit"], env: process.env });
    let buf = ""; p.stdout.on("data", (d) => (buf += d)); p.on("close", () => { const line = buf.split("\n").find((l) => l.startsWith("RESULT")); resolve(line ? JSON.parse(line.slice(6)) : { out: [], biggest: 0 }); });
  }));
  const parts = await Promise.all(kids); clearInterval(stats); await new Promise((r) => cpuProc.on("close", r));
  const spikeRows = parts.flatMap((p) => p.out); for (const p of parts) biggest = Math.max(biggest, p.biggest);
  summarize(`SPIKE 400 RPS x 10 s (${N} processes x ${per} RPS)`, spikeRows);
  console.log("  achieved RPS (all children)", (spikeRows.length / 10).toFixed(1));

  const rowsAfter = sql(allRows), sizeAfter = sql("SELECT pg_database_size(current_database())");
  console.log(`AFTER load run: rows=${rowsAfter} (+${Number(rowsAfter) - Number(rowsBefore)}) db_bytes=${sizeAfter} (+${Number(sizeAfter) - Number(sizeBefore)})`);
  console.log("largest response body seen (bytes):", biggest);

  // race burst: 200 parallel POST orders on one ticket type with 50 units
  const race = await mkEvent(50);
  const racers = await parallel(50, () => reg("r"));
  const tr = performance.now();
  const rr = await parallel(200, (i) => api("POST", `/api/events/${race.ev}/orders`, { items: [{ ticket_type_id: race.tt, quantity: 1 }] }, { token: racers[i % 50], headers: { "idempotency-key": ik() } }));
  const drain = performance.now() - tr;
  const cnt: Record<string, number> = {}; for (const r of rr) cnt[r.status] = (cnt[r.status] ?? 0) + 1;
  console.log(`RACE 200 parallel orders on 50 units: statuses ${JSON.stringify(cnt)} drain ${drain.toFixed(0)} ms, h = ${(drain / 200).toFixed(2)} ms/write, 5xx=${rr.filter((r) => r.status >= 500).length}`);
  console.log("  held/sold check:", sql(`SELECT sold_qty, quantity FROM ticket_types WHERE id='${race.tt}'`), "pending qty:", sql(`SELECT COALESCE(sum(oi.quantity),0) FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE oi.ticket_type_id='${race.tt}' AND o.status='pending'`));
  // 100 parallel same Idempotency-Key
  const k1 = ik(); const big = await mkEvent(1000);
  const same = await parallel(100, () => api("POST", `/api/events/${big.ev}/orders`, { items: [{ ticket_type_id: big.tt, quantity: 1 }] }, { token: racers[0], headers: { "idempotency-key": k1 } }));
  const ids = new Set(same.filter((r) => r.status === 201 || r.status === 200).map((r) => r.body?.order?.id)); const sc: Record<string, number> = {}; for (const r of same) sc[r.status] = (sc[r.status] ?? 0) + 1;
  console.log(`IDEMPOTENCY 100 parallel same key: statuses ${JSON.stringify(sc)} distinct order ids ${ids.size}; orders in DB with that event+user: ${sql(`SELECT count(*) FROM orders WHERE event_id='${big.ev}'`)}`);
  // 100 parallel check-ins of one code; 20 parallel pay of one order
  const o1 = await api("POST", `/api/events/${big.ev}/orders`, { items: [{ ticket_type_id: big.tt, quantity: 1 }] }, { token: racers[1], headers: { "idempotency-key": ik() } });
  const pays = await parallel(20, () => api("POST", `/api/orders/${o1.body.order.id}/pay`, { card_number: CARD }, { token: racers[1] }));
  const pc: Record<string, number> = {}; for (const r of pays) pc[r.status] = (pc[r.status] ?? 0) + 1;
  const code = pays.find((r) => r.status === 200)?.body.tickets[0].code;
  console.log(`PAY 20 parallel: statuses ${JSON.stringify(pc)} ledger payment rows: ${sql(`SELECT count(*) FROM ledger_entries WHERE order_id='${o1.body.order.id}' AND type='payment'`)} tickets: ${sql(`SELECT count(*) FROM tickets WHERE order_id='${o1.body.order.id}'`)}`);
  const cis = await parallel(100, () => api("POST", `/api/orgs/${org.id}/events/${big.ev}/check-in`, { code }, { token: owner }));
  const cc: Record<string, number> = {}; for (const r of cis) cc[r.status] = (cc[r.status] ?? 0) + 1;
  console.log(`CHECK-IN 100 parallel one code: statuses ${JSON.stringify(cc)}`);
  // argon2
  const emails = Array.from({ length: 100 }, () => uniqueEmail("h"));
  const ta = performance.now(); const regs = await parallel(100, (i) => api("POST", "/api/auth/register", { email: emails[i], password: PW, name: "n" })); const da = performance.now() - ta;
  const tb = performance.now(); const logs = await parallel(100, (i) => api("POST", "/api/auth/login", { email: emails[i], password: PW })); const db = performance.now() - tb;
  const p95 = (rs: any[]) => latencyStats(rs).p95.toFixed(0);
  console.log(`ARGON2 100 parallel registers: ${(100 / (da / 1000)).toFixed(1)} /s total ${da.toFixed(0)} ms p95 ${p95(regs)} ms ok=${regs.filter((r) => r.status === 201).length}; 100 parallel logins: ${(100 / (db / 1000)).toFixed(1)} /s total ${db.toFixed(0)} ms p95 ${p95(logs)} ms ok=${logs.filter((r) => r.status === 200).length}`);
  // invariants
  console.log("HEALTH:", (await api("GET", "/health")).status);
  const inv: [string, string][] = [
    ["I1 oversold", `SELECT id FROM ticket_types tt WHERE sold_qty + COALESCE((SELECT SUM(oi.quantity) FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE oi.ticket_type_id=tt.id AND o.status='pending' AND o.expires_at>clock_timestamp()),0) > quantity`],
    ["I2 sold_qty", `SELECT tt.id FROM ticket_types tt WHERE tt.sold_qty <> (SELECT count(*) FROM tickets t WHERE t.ticket_type_id=tt.id AND t.status<>'void')`],
    ["I3 paid once", `SELECT o.id FROM orders o WHERE o.paid_at IS NOT NULL AND o.total_cents>0 AND (SELECT count(*) FROM ledger_entries l WHERE l.order_id=o.id AND l.type='payment')<>1`],
    ["I3b tickets=items", `SELECT o.id FROM orders o WHERE o.paid_at IS NOT NULL AND (SELECT count(*) FROM tickets t WHERE t.order_id=o.id) <> (SELECT sum(quantity) FROM order_items oi WHERE oi.order_id=o.id)`],
    ["I4 ledger = paid orders", `SELECT 1 WHERE (SELECT COALESCE(sum(amount_cents),0) FROM ledger_entries WHERE type='payment') <> (SELECT COALESCE(sum(total_cents),0) FROM orders WHERE paid_at IS NOT NULL)`],
    ["I11 paid_at<=expires_at", `SELECT id FROM orders WHERE paid_at > expires_at`],
    ["I7 checked_in ts", `SELECT id FROM tickets WHERE status='checked_in' AND checked_in_at IS NULL`],
  ];
  for (const [n, q] of inv) { let r: string; try { r = sql(q); } catch (e: any) { r = "QUERY ERROR " + String(e.stderr ?? e.message).slice(0, 200); } console.log(`INVARIANT ${n}: ${r === "" ? "0 rows (holds)" : r}`); }
  console.log("5xx in 100 parallel same-key / pay / check-in:", [...same, ...pays, ...cis].filter((r) => r.status >= 500).length);
  console.log(`total wall ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

if (process.argv[2] === "child") await child(); else await main();
