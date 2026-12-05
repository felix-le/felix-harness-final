// J25b breakers: ticket.transferred webhook (twist-2 §4). Live receiver on host; needs WEBHOOK_ALLOWED_HOSTS=host.docker.internal, retry base 1.
// DC_PROJECT / WT_RUN for SQL (team_id seam, webhook_jobs counts).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import { execSync } from "node:child_process";
import { api, uniqueEmail, parallel } from "./helpers.ts";

const sql = (q: string) => execSync(`docker compose -p ${process.env.DC_PROJECT ?? "s7b"} exec -T db psql -U postgres -d app -At -c "${q.replace(/"/g, '\\"')}"`, { cwd: process.env.WT_RUN ?? "/Users/mc.vietanhicloud.com/Downloads/git/felix-harness-final/run", encoding: "utf8" }).trim();
const PW = "secret12345", OK = "4242424242424242", RPORT = Number(process.env.J25B_RECV_PORT ?? 9795), HOST = "host.docker.internal";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rnd = () => Math.random().toString(36).slice(2, 10);
let k = 0; const key = () => `k-${Date.now()}-${k++}-${rnd()}`;
const EV = { title: "Ev", description: "d", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" };
const hits: { path: string; raw: string }[] = [];
const hitsFor = (t: string) => hits.filter((h) => h.path.includes(t)).map((h) => ({ ...h, json: JSON.parse(h.raw) }));
let server: http.Server;
beforeAll(async () => {
  server = http.createServer((req, res) => { const c: Buffer[] = []; req.on("data", (x) => c.push(x)); req.on("end", () => { hits.push({ path: req.url ?? "", raw: Buffer.concat(c).toString() }); res.writeHead(200); res.end("ok"); }); });
  await new Promise<void>((r) => server.listen(RPORT, "0.0.0.0", r));
});
afterAll(() => { server?.close(); });

const user = async (p = "u") => { const email = uniqueEmail(p); const r = await api("POST", "/api/auth/register", { email, password: PW, name: "T" }); return { email, token: r.body.token as string, id: r.body.user.id as string }; };
async function org() {
  const owner = await user("o");
  const o = (await api("POST", "/api/orgs", { name: "O", slug: "w-" + rnd() + rnd() }, { token: owner.token })).body.org;
  return { owner, o };
}
async function evt(w: { owner: any; o: any }, team?: string) {
  const e = (await api("POST", `/api/orgs/${w.o.id}/events`, EV, { token: w.owner.token })).body.event;
  if (team) sql(`update events set team_id='${team}' where id='${e.id}'`);
  const tt = (await api("POST", `/api/orgs/${w.o.id}/events/${e.id}/ticket-types`, { name: "GA", price_cents: 0, quantity: 100, max_per_order: 100 }, { token: w.owner.token })).body.ticket_type;
  expect((await api("POST", `/api/orgs/${w.o.id}/events/${e.id}/publish`, undefined, { token: w.owner.token })).status).toBe(200);
  return { e, tt };
}
const hook = async (w: any, tok: string, tag: string, events = ["ticket.transferred"], u = w.owner) => {
  const r = await api("POST", `/api/orgs/${w.o.id}/webhooks`, { url: `http://${HOST}:${RPORT}/${tag}`, events }, { token: u.token });
  expect(r.status, r.text).toBe(201); return r.body.webhook.id as string;
};
const buy = async (eid: string, tt: string, who: any, q = 1) => {
  const r = await api("POST", `/api/events/${eid}/orders`, { items: [{ ticket_type_id: tt, quantity: q }] }, { token: who.token, headers: { "idempotency-key": key() } });
  expect(r.status, r.text).toBe(201); return r.body;
};
const tr = (id: string, tok: string, to: string) => api("POST", `/api/tickets/${id}/transfer`, { to_email: to }, { token: tok });
const transferredHits = (tag: string) => hitsFor(tag).filter((h) => h.json.type === "ticket.transferred");

describe("J25b ticket.transferred webhook", () => {
  it("real delivery: one per transfer, no code anywhere, from/to correct, ticket fields", async () => {
    const w = await org(); const tag = "a-" + rnd();
    await hook(w, "", tag);
    const { e, tt } = await evt(w);
    const buyer = await user("b"), friend = await user("f"), third = uniqueEmail("t");
    const b = await buy(e.id, tt.id, buyer); const t = b.tickets[0];
    const r1 = await tr(t.id, buyer.token, friend.email.toUpperCase().replace("@EXAMPLE.TEST", "@Example.Test"));
    expect(r1.status, r1.text).toBe(200);
    await sleep(3000);
    let hs = transferredHits(tag);
    expect(hs.length).toBe(1);
    const p = hs[0].json, raw = hs[0].raw;
    expect(raw).not.toContain(t.code);
    expect(raw).not.toContain(r1.body.ticket.code ?? "NOPE");
    const newCode = (await api("GET", `/api/tickets/${t.id}`, undefined, { token: friend.token })).body.ticket.code;
    expect(newCode).toBeTruthy(); expect(raw).not.toContain(newCode);
    const flat = JSON.stringify(p);
    expect(/"code"\s*:/.test(flat)).toBe(false);
    expect(p.data.ticket.code).toBeUndefined();
    expect(p.data.ticket.id).toBe(t.id);
    expect(p.data.from_email).toBe(buyer.email.toLowerCase());
    expect(p.data.to_email).toBe(friend.email.toLowerCase());
    expect(p.data.ticket.holder_email).toBe(friend.email.toLowerCase());
    expect(p.data.ticket.order_id).toBe(t.order_id);
    if ("transfer_count" in p.data.ticket) expect(p.data.ticket.transfer_count).toBe(1);
    // second hop: friend -> third; from is friend now
    expect((await tr(t.id, friend.token, third)).status).toBe(200);
    await sleep(3000);
    hs = transferredHits(tag);
    expect(hs.length).toBe(2);
    const p2 = hs.map((h) => h.json).find((x) => x.data.to_email === third.toLowerCase());
    expect(p2.data.from_email).toBe(friend.email.toLowerCase());
    expect(hs.map((h) => h.raw).join()).not.toContain(newCode);
    // distinct event ids
    expect(new Set(hs.map((h) => h.json.id)).size).toBe(2);
  }, 30000);

  it("failed transfers emit nothing (400, 404, void, checked-in, limit, closed)", async () => {
    const w = await org(); const tag = "f-" + rnd();
    const hid = await hook(w, "", tag);
    const { e, tt } = await evt(w);
    const buyer = await user("b"), other = await user("x");
    const b = await buy(e.id, tt.id, buyer, 4); const [t0, t1, t2, t3] = b.tickets;
    const before = () => sql(`select count(*) from webhook_events where org_id='${w.o.id}' and type='ticket.transferred'`);
    expect(before()).toBe("0");
    expect((await tr(t0.id, buyer.token, "not-an-email")).status).toBe(400);
    expect((await tr(t0.id, buyer.token, buyer.email)).status).toBe(400);
    expect((await tr(t0.id, other.token, uniqueEmail("z"))).status).toBe(404);
    expect((await tr("tkt_AAAAAAAAAAAAAAAAAAAAAA", buyer.token, uniqueEmail("z"))).status).toBe(404);
    expect((await api("POST", `/api/tickets/${t0.id}/transfer`, { to_email: uniqueEmail("z") })).status).toBe(401);
    // checked in
    expect((await api("POST", `/api/orgs/${w.o.id}/events/${e.id}/check-in`, { code: t1.code }, { token: w.owner.token })).status).toBe(200);
    expect((await tr(t1.id, buyer.token, uniqueEmail("z"))).status).toBe(409);
    // void via refund
    const rf = await api("POST", `/api/orgs/${w.o.id}/orders/${b.order.id}/refunds`, { ticket_ids: [t2.id] }, { token: w.owner.token, headers: { "idempotency-key": key() } });
    expect(rf.status, rf.text).toBeLessThan(300);
    expect((await tr(t2.id, buyer.token, uniqueEmail("z"))).status).toBe(409);
    // limit: t3 transferred 3 times by chain, 4th fails
    let holder = buyer; const chain: any[] = [];
    for (let i = 0; i < 3; i++) { const nx = await user("c"); expect((await tr(t3.id, holder.token, nx.email)).status).toBe(200); holder = nx; chain.push(nx); }
    expect(before()).toBe("3");
    expect((await tr(t3.id, holder.token, uniqueEmail("z"))).status).toBe(409);
    // closed (event started) : force starts_at past
    sql(`update events set starts_at = now() - interval '1 hour' where id='${e.id}'`);
    expect((await tr(t0.id, buyer.token, uniqueEmail("z"))).status).toBe(409);
    expect(before()).toBe("3");
    await sleep(3000);
    expect(transferredHits(tag).length).toBe(3);
    void hid;
  }, 40000);

  it("two parallel transfers of one ticket emit exactly one event", async () => {
    const w = await org(); const tag = "p-" + rnd();
    await hook(w, "", tag);
    const { e, tt } = await evt(w);
    const buyer = await user("b");
    const tix = (await buy(e.id, tt.id, buyer, 6)).tickets;
    for (const t of tix) {
      const res = await parallel(6, (i) => tr(t.id, buyer.token, uniqueEmail("p" + i)));
      expect(res.map((r) => r.status).sort()).toEqual([200, 404, 404, 404, 404, 404]);
    }
    expect(sql(`select count(*) from webhook_events where org_id='${w.o.id}' and type='ticket.transferred'`)).toBe("6");
    await sleep(4000);
    const hs = transferredHits(tag);
    expect(hs.length).toBe(6);
    expect(new Set(hs.map((h) => h.json.data.ticket.id)).size).toBe(6);
  }, 40000);

  it("subscription filter and other orgs: only subscribers of this type in this org get it", async () => {
    const w = await org(), w2 = await org(); const tag = "s-" + rnd();
    await hook(w, "", tag + "-on");
    await hook(w, "", tag + "-off", ["order.paid", "ticket.checked_in"]);
    await hook(w2, "", tag + "-other", ["ticket.transferred", "order.paid"]);
    const { e, tt } = await evt(w);
    await evt(w2);
    const buyer = await user("b"), friend = await user("f");
    const b = await buy(e.id, tt.id, buyer);
    expect((await tr(b.tickets[0].id, buyer.token, friend.email)).status).toBe(200);
    await sleep(3500);
    expect(transferredHits(tag + "-on").length).toBe(1);
    expect(transferredHits(tag + "-off").length).toBe(0);
    expect(hitsFor(tag + "-other").length).toBe(0);
    expect(hitsFor(tag + "-off").filter((h) => h.json.type === "ticket.transferred").length).toBe(0);
  }, 30000);

  it("team / lead scoping like other types", async () => {
    const w = await org(); const tag = "t-" + rnd();
    const tm = async (name: string) => { const r = await api("POST", `/api/orgs/${w.o.id}/teams`, { name }, { token: w.owner.token }); expect(r.status, r.text).toBe(201); return r.body.team.id as string; };
    const A = await tm("A"), B = await tm("B");
    const lead = async (team: string) => { const u = await user("l"); expect((await api("POST", `/api/orgs/${w.o.id}/members`, { email: u.email, role: "staff" }, { token: w.owner.token })).status).toBe(201); expect((await api("POST", `/api/orgs/${w.o.id}/teams/${team}/members`, { user_id: u.id, role: "lead" }, { token: w.owner.token })).status).toBe(201); return u; };
    const LA = await lead(A), LB = await lead(B);
    await hook(w, "", tag + "-own");
    await hook(w, "", tag + "-la", ["ticket.transferred"], LA);
    await hook(w, "", tag + "-lb", ["ticket.transferred"], LB);
    const ea = await evt(w, A), eb = await evt(w, B), en = await evt(w);
    const buyer = await user("b");
    for (const x of [ea, eb, en]) { const b = await buy(x.e.id, x.tt.id, buyer); expect((await tr(b.tickets[0].id, buyer.token, uniqueEmail("n"))).status).toBe(200); }
    await sleep(4000);
    const evIds = (t: string) => transferredHits(t).map((h) => h.json.data.ticket.event_id).sort();
    expect(evIds(tag + "-own")).toEqual([ea.e.id, eb.e.id, en.e.id].sort());
    expect(evIds(tag + "-la")).toEqual([ea.e.id]);
    expect(evIds(tag + "-lb")).toEqual([eb.e.id]);
  }, 40000);
});
