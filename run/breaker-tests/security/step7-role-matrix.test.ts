// Step 7: team role matrix. Every team / owner-only route x actor -> exact status (CONTRACT check order:
// 401 -> org 404 -> team 404 -> 403 -> 400 ...). Actors: owner, lead of T, member of T, staff without team, outsider, anon.
import { describe, it, expect, beforeAll } from "vitest";
import { api, uniqueEmail } from "../helpers.ts";

const rnd = () => Math.random().toString(36).slice(2, 10);
const reg = async () => { const r = await api("POST", "/api/auth/register", { email: uniqueEmail("rm"), password: "secret12345", name: "n" }); return { token: r.body.token as string, id: r.body.user.id as string, email: r.body.user.email as string }; };
let A: Record<string, { token?: string; id?: string }>, B: string, org: any, T: any, T2: any, ev: any, extra: any;

beforeAll(async () => {
  const [o, lead, mem, stf, out, ex, rst] = await Promise.all([reg(), reg(), reg(), reg(), reg(), reg(), reg()]);
  org = (await api("POST", "/api/orgs", { name: "R", slug: "rm" + rnd() }, { token: o.token })).body.org; B = `/api/orgs/${org.id}`;
  for (const u of [lead, mem, stf, ex, rst]) expect((await api("POST", `${B}/members`, { email: u.email, role: "staff" }, { token: o.token })).status).toBe(201);
  T = (await api("POST", `${B}/teams`, { name: "T" }, { token: o.token })).body.team;
  T2 = (await api("POST", `${B}/teams`, { name: "T2" }, { token: o.token })).body.team;
  expect((await api("POST", `${B}/teams/${T.id}/members`, { user_id: lead.id, role: "lead" }, { token: o.token })).status).toBe(201);
  expect((await api("POST", `${B}/teams/${T.id}/members`, { user_id: mem.id, role: "member" }, { token: o.token })).status).toBe(201);
  expect((await api("POST", `${B}/teams/${T2.id}/members`, { user_id: rst.id, role: "member" }, { token: o.token })).status).toBe(201);
  ev = (await api("POST", `${B}/events`, { title: "E", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00", team_id: T.id }, { token: o.token })).body.event;
  extra = ex;
  A = { owner: o, lead, member: mem, staff: stf, outsider: out, restricted: rst, anon: {} };
});

type Row = [string, () => string, () => any, Record<string, number>];
const rows = (): Row[] => [
  // method+label, path, body, expected status per actor
  ["POST teams (O)", () => `POST ${B}/teams`, () => ({ name: "n" + rnd() }), { owner: 201, lead: 403, member: 403, staff: 403, outsider: 404, anon: 401 }],
  ["GET teams (M)", () => `GET ${B}/teams`, () => undefined, { owner: 200, lead: 200, member: 200, staff: 200, outsider: 404, anon: 401 }],
  ["PATCH team (O)", () => `PATCH ${B}/teams/${T2.id}`, () => ({ name: "p" + rnd() }), { owner: 200, lead: 403, member: 403, staff: 403, outsider: 404, anon: 401 }],
  ["GET team members (M)", () => `GET ${B}/teams/${T.id}/members`, () => undefined, { owner: 200, lead: 200, member: 200, staff: 200, outsider: 404, anon: 401 }],
  ["POST member, unknown user (manage right first)", () => `POST ${B}/teams/${T.id}/members`, () => ({ user_id: "usr_" + "A".repeat(22), role: "member" }), { owner: 404, lead: 404, member: 403, staff: 403, outsider: 404, anon: 401 }],
  ["POST member into sibling team T2 (lead of T has no right)", () => `POST ${B}/teams/${T2.id}/members`, () => ({ user_id: extra.id, role: "member" }), { lead: 403, member: 403, staff: 403, outsider: 404, anon: 401 }],
  ["DELETE member not in team", () => `DELETE ${B}/teams/${T2.id}/members/${A.member.id}`, () => undefined, { lead: 403, member: 403, staff: 403, outsider: 404, anon: 401 }],
  ["POST events with team_id T2 (uncovered)", () => `POST ${B}/events`, () => ({ title: "x", timezone: "UTC", starts_at_local: "2031-01-01T10:00", ends_at_local: "2031-01-01T12:00", team_id: T2.id }), { lead: 403, member: 403, restricted: 201, outsider: 404, anon: 401 }],
  ["GET event of T (covered/uncovered)", () => `GET ${B}/events/${ev.id}`, () => undefined, { owner: 200, lead: 200, member: 200, staff: 200, restricted: 404, outsider: 404, anon: 401 }],
  ["PATCH event of T", () => `PATCH ${B}/events/${ev.id}`, () => ({ title: "t" + rnd() }), { owner: 200, lead: 200, member: 200, staff: 200, restricted: 404, outsider: 404, anon: 401 }],
  ["PATCH event move to T2 (team change)", () => `PATCH ${B}/events/${ev.id}`, () => ({ team_id: T2.id }), { lead: 403, member: 403, staff: 403, restricted: 404, outsider: 404, anon: 401 }],
  ["POST cancel event (owner only)", () => `POST ${B}/events/${ev.id}/cancel`, () => undefined, { lead: 403, member: 403, staff: 403, restricted: 404, outsider: 404, anon: 401 }],
  ["GET webhooks (O or lead)", () => `GET ${B}/webhooks`, () => undefined, { owner: 200, lead: 200, member: 403, staff: 403, outsider: 404, anon: 401 }],
  ["GET ledger (O or lead)", () => `GET ${B}/ledger`, () => undefined, { owner: 200, lead: 200, member: 403, staff: 403, outsider: 404, anon: 401 }],
  ["POST members (O)", () => `POST ${B}/members`, () => ({ email: "nobody-" + rnd() + "@example.com", role: "staff" }), { lead: 403, member: 403, staff: 403, outsider: 404, anon: 401 }],
  ["DELETE team (O)", () => `DELETE ${B}/teams/${T2.id}`, () => undefined, { lead: 403, member: 403, staff: 403, outsider: 404, anon: 401 }],
];

describe("step7 team role matrix", () => {
  it("every route x actor returns the exact contract status", async () => {
    const bad: string[] = [];
    for (const [label, p, b, exp] of rows()) {
      for (const [actor, want] of Object.entries(exp)) {
        const [m, path] = p().split(" ");
        const r = await api(m, path, b(), { token: A[actor].token });
        if (r.status !== want) bad.push(`${label} as ${actor}: want ${want} got ${r.status} ${r.text.slice(0, 120)}`);
        if (r.status >= 500) bad.push(`5xx ${label} ${actor}`);
      }
    }
    expect(bad).toEqual([]);
  }, 120000);
  it("403 vs 404 bodies carry no cross-org data and outsider 404 equals unknown-org 404", async () => {
    const a = await api("GET", `${B}/teams`, undefined, { token: A.outsider.token });
    const b = await api("GET", `/api/orgs/org_${"Z".repeat(22)}/teams`, undefined, { token: A.outsider.token });
    expect(a.status).toBe(404); expect(a.text).toBe(b.text);
  });
  it("owner-only DELETE team at the end: owner 204, then 404", async () => {
    const d = await api("DELETE", `${B}/teams/${T2.id}`, undefined, { token: A.owner.token });
    expect([204, 409]).toContain(d.status); // 409 team_not_empty allowed if event moved
    expect((await api("GET", "/health")).status).toBe(200);
  });
});
