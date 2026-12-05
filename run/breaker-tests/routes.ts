// API profile for the framework test kit (framework.test.ts, manual/db-stop.test.ts).
//
// TODO(test-breaker of job 1): fill PROFILE from docs/CONTRACT.md of the day.
// The maker cannot write here: the guard hook lets only breakers write breaker-tests/.
// While PROFILE is null, or a field is missing, every profile-dependent test FAILS with a
// clear message. Nothing is guessed and nothing is skipped (VERIFY.md §1, §5b).
// Fill PROFILE by editing the `= null` declaration in place. NEVER append a second
// `export const PROFILE`. The file must contain exactly one.
//
// Do not copy another spec's values. The two blocks at the end are EXAMPLES only.

import { api, setErrorShape, uniqueEmail, type Res } from "./helpers.ts";

export type ApiProfile = {
  /** Path prefix of the day's API: "" or "/api" (CONTRACT). Unknown-route probes use it. */
  prefix: string;
  /** Id type in paths (CONTRACT): "uuid" | "integer" | "code" (short string such as a short-link code). */
  idType: "uuid" | "integer" | "code";
  /** An id with the right format that does not exist (e.g. a random UUID, 999999999, "zzzzzzzz"). */
  missingId: string;
  /** An id with the WRONG format for idType, URL-safe (it is put in the path as is): e.g. "abc" for integer, "not-a-uuid" for uuid, "a.b" for a code. */
  badId: string;
  /** Status the CONTRACT assigns to a wrong-format id (e.g. 400 when the spec mandates 400 for malformed uuids). Filled by the job-1 test-breaker from docs/CONTRACT.md. Never default to 404. */
  malformedIdStatus: number;
  /** Status the CONTRACT assigns to a right-format id that does not exist. Optional; defaults to 404. */
  missingIdStatus?: number;
  /** Card C1 mode: "none" (no auth anywhere), "bearer" (token / roles, `Authorization: Bearer`) or "header"
   *  (a credential in a custom header such as X-Api-Key; the CONTRACT names it, cards/C1 §2). */
  auth: "none" | "bearer" | "header";
  /** Required when auth = "header": the header name from the CONTRACT (e.g. "X-Api-Key"). */
  headerName?: string;
  /** A GET route template with ":id". Long-id, enumeration and DB-stop probes use it. May be public. Never change `idRoute` to force auth coverage — use `authIdRoute`, or record NOT RUN. */
  idRoute: string;
  /** An id route that requires auth (for the token cases). Omit when no id route requires auth; the token cases are then NOT RUN with that reason, never FAIL. */
  authIdRoute?: string;
  /** A POST route that accepts a JSON body. Oversize / stalled body probes are sent here. */
  postRoute: string;
  /** A request whose body carries a string with a NUL byte (\u0000); the app must answer 400. */
  nulProbe: { method: string; path: string; body: Record<string, unknown>; auth: boolean };
  /** Required when auth = "bearer" or "header": a valid token / credential for a fresh random user (per the CONTRACT). */
  getToken?: () => Promise<string>;
  /** Reads the error code from an error body. Omit when the CONTRACT uses { error: { code, message } }. */
  errorCode?: (body: any) => string | undefined;
  /** Other methods the CONTRACT allows on idRoute's path (e.g. ["DELETE", "PATCH"]). Each gets the bad-id and missing-id probes. [] = GET only. */
  idRouteMethods?: string[];
  /** Card C2/C3 contention probe: run(i, token) sends the i-th of n parallel writes on ONE contended resource
   *  (partly overlapping where the spec has ranges). The kit asserts 0 × 5xx (only 2xx / 4xx).
   *  Tokens are created ONCE in beforeAll (in small batches — see framework.test.ts, D-25), never inside run().
   *  `token` is the credential from getToken() (or "" when auth is "none"); run() sends it as the CONTRACT requires.
   *  No contended write in the CONTRACT → { none: "<reason>" }: the test prints NOT RUN with that reason. */
  contended?: { n?: number; run: (i: number, token: string) => Promise<Res> } | { none: string };
  /** Routes that do NOT answer JSON on success (e.g. a 302 redirect). Each run() creates what it needs. */
  nonJson?: { name: string; run: () => Promise<Res>; status: number; header?: string }[];
};

let contendedEv: Promise<{ oid: string; ord: string; tok: string; tix: string[] }> | undefined;
// J20/J21: teams (Addendum A). One shared org with a team tree, a staff user and an event, used by the odd-numbered contended writes.
let contendedTeams: Promise<{ oid: string; tok: string; a: string; b: string; uid: string; ev: string }> | undefined;
const contendedSlug = "race-" + Math.random().toString(36).slice(2, 10);

export const PROFILE: ApiProfile | null = {
  prefix: "/api",
  idType: "code",
  missingId: "org_AAAAAAAAAAAAAAAAAAAAAA",
  badId: "a.b",
  malformedIdStatus: 404,
  missingIdStatus: 404,
  auth: "bearer",
  idRoute: "/api/orgs/:id",
  authIdRoute: "/api/me?probe=:id",
  postRoute: "/api/auth/register",
  nulProbe: { method: "POST", path: "/api/auth/register", body: { email: "nul@example.com", password: "secret12345", name: "a\u0000b" }, auth: false },
  getToken: async () => {
    const email = uniqueEmail("fw"), password = "secret12345";
    const r = await api("POST", "/api/auth/register", { email, password, name: "fw" });
    return r.body.token;
  },
  idRouteMethods: [], // CONTRACT: only GET exists on /api/orgs/{orgId}
  // J7: parallel refunds on ONE paid order (10 tickets), overlapping ticket sets, distinct keys: only 201 / 409, never 5xx.
  // The kit token is a fresh non-member, so run() refunds as the org owner created in the shared setup.
  contended: { n: 24, run: async (i) => {
    contendedEv ??= (async () => {
      const u = await api("POST", "/api/auth/register", { email: uniqueEmail("ce"), password: "secret12345", name: "o" });
      const t = u.body.token;
      const o = (await api("POST", "/api/orgs", { name: "Org", slug: "c-" + contendedSlug }, { token: t })).body.org;
      const e = (await api("POST", `/api/orgs/${o.id}/events`, { title: "E", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" }, { token: t })).body.event;
      const tt = (await api("POST", `/api/orgs/${o.id}/events/${e.id}/ticket-types`, { name: "GA", price_cents: 100, quantity: 50 }, { token: t })).body.ticket_type;
      await api("POST", `/api/orgs/${o.id}/events/${e.id}/publish`, undefined, { token: t });
      const c = await api("POST", `/api/events/${e.id}/orders`, { items: [{ ticket_type_id: tt.id, quantity: 10 }] }, { token: t, headers: { "idempotency-key": "c-" + contendedSlug } });
      const p = await api("POST", `/api/orders/${c.body.order.id}/pay`, { card_number: "4242424242424242" }, { token: t });
      return { oid: o.id as string, ord: c.body.order.id as string, tok: t as string, tix: p.body.tickets.map((x: any) => x.id as string) };
    })();
    if (i % 2 === 1) {
      // teams: parallel add of the SAME user to one team (one 201, the rest 409 already_member), moves of team a <-> b (one 200, one 400 team_cycle)
      // and event moves between the teams (200) -- only 2xx / 4xx are allowed, never 5xx / 503.
      contendedTeams ??= (async () => {
        const u = await api("POST", "/api/auth/register", { email: uniqueEmail("ct"), password: "secret12345", name: "o" });
        const t = u.body.token;
        const o = (await api("POST", "/api/orgs", { name: "OrgT", slug: "ct-" + contendedSlug }, { token: t })).body.org;
        const mk = async (name: string) => (await api("POST", `/api/orgs/${o.id}/teams`, { name }, { token: t })).body.team.id as string;
        const su = await api("POST", "/api/auth/register", { email: uniqueEmail("cs"), password: "secret12345", name: "s" });
        await api("POST", `/api/orgs/${o.id}/members`, { email: su.body.user.email, role: "staff" }, { token: t });
        const ev = (await api("POST", `/api/orgs/${o.id}/events`, { title: "E", timezone: "UTC", starts_at_local: "2031-06-01T10:00", ends_at_local: "2031-06-01T12:00" }, { token: t })).body.event;
        return { oid: o.id as string, tok: t as string, a: await mk("A"), b: await mk("B"), uid: su.body.user.id as string, ev: ev.id as string };
      })();
      const c = await contendedTeams;
      const k = i % 12;
      if (k === 1) return api("POST", `/api/orgs/${c.oid}/teams/${c.a}/members`, { user_id: c.uid, role: "member" }, { token: c.tok });
      if (k === 3) return api("PATCH", `/api/orgs/${c.oid}/teams/${c.a}`, { parent_team_id: c.b }, { token: c.tok });
      if (k === 5) return api("PATCH", `/api/orgs/${c.oid}/teams/${c.b}`, { parent_team_id: c.a }, { token: c.tok });
      if (k === 7) return api("PATCH", `/api/orgs/${c.oid}/events/${c.ev}`, { team_id: c.a }, { token: c.tok });
      if (k === 9) return api("PATCH", `/api/orgs/${c.oid}/events/${c.ev}`, { team_id: c.b }, { token: c.tok });
      return api("POST", `/api/orgs/${c.oid}/teams/${c.a}/members`, { user_id: c.uid, role: "lead" }, { token: c.tok });
    }
    const x = await contendedEv;
    return api("POST", `/api/orgs/${x.oid}/orders/${x.ord}/refunds`, { ticket_ids: [x.tix[i % 10], x.tix[(i + 1) % 10], x.tix[(i + 2) % 10]] }, { token: x.tok, headers: { "idempotency-key": `c-${i}-${Math.random()}` } });
  } },
};

/** Return the filled profile or throw a loud, explicit failure. Never skip, never guess. */
export function requireProfile(): ApiProfile {
  const p = PROFILE as ApiProfile | null;
  if (!p) {
    throw new Error(
      "breaker-tests/routes.ts is not filled: PROFILE is null. " +
        "The test-breaker of job 1 must fill it from docs/CONTRACT.md before these tests can pass.",
    );
  }
  const missing = (["prefix", "idType", "missingId", "badId", "malformedIdStatus", "auth", "idRoute", "postRoute", "nulProbe"] as const)
    .filter((k) => (p as any)[k] === undefined);
  if (missing.length) throw new Error(`routes.ts: PROFILE is missing ${missing.join(", ")}`);
  if (!p.idRoute.includes(":id")) throw new Error(`routes.ts: idRoute must contain ":id", got "${p.idRoute}"`);
  if (p.authIdRoute && !p.authIdRoute.includes(":id")) throw new Error(`routes.ts: authIdRoute must contain ":id", got "${p.authIdRoute}"`);
  if (p.auth !== "none" && !p.getToken) throw new Error(`routes.ts: auth is "${p.auth}" but getToken is missing`);
  if (p.auth === "header" && !p.headerName) throw new Error("routes.ts: auth is \"header\" but headerName is missing");
  if (p.errorCode) setErrorShape(p.errorCode);
  return p;
}

/** Auth options for a request: a bearer token, a custom-header credential, or nothing (auth = "none"). */
export async function authOpts(p: ApiProfile): Promise<{ token?: string; headers?: Record<string, string> }> {
  if (p.auth === "bearer") return { token: await p.getToken!() };
  if (p.auth === "header") return { headers: { [p.headerName!]: await p.getToken!() } };
  return {};
}

/** Substitute an id into a route template. */
export const withId = (route: string, id: string) => route.replace(":id", id);

// Keep `api` referenced so the examples below type-check when uncommented.
void api;

/* ---------------------------------------------------------------------------
 * EXAMPLE A (bearer auth, integer ids, /api prefix). Do not uncomment as-is on the day.
 *
 * import { uniqueName } from "./helpers.ts";
 * export const PROFILE: ApiProfile | null = {
 *   prefix: "/api", idType: "integer", missingId: "999999999", badId: "abc", auth: "bearer",
 *   idRoute: "/api/bookings/:id", postRoute: "/api/bookings",
 *   nulProbe: { method: "POST", path: "/api/users/register", body: { username: "a\u0000b", password: "secret123" }, auth: false },
 *   getToken: async () => {
 *     const username = uniqueName("fw"), password = "secret123";
 *     await api("POST", "/api/users/register", { username, password });
 *     return (await api("POST", "/api/users/login", { username, password })).body.token;
 *   },
 * };
 *
 * EXAMPLE B (no auth, short-code ids, no prefix, a 302 redirect route).
 *
 * export const PROFILE: ApiProfile | null = {
 *   prefix: "", idType: "code", missingId: "zzzzzzzz", badId: "a.b", auth: "none",
 *   idRoute: "/api/links/:id/stats", postRoute: "/api/shorten",
 *   nulProbe: { method: "POST", path: "/api/shorten", body: { url: "https://a.b/\u0000" }, auth: false },
 *   nonJson: [{ name: "redirect", status: 302, header: "location", run: async () => {
 *     const c = (await api("POST", "/api/shorten", { url: "https://example.com/x" })).body.code;
 *     return api("GET", `/${c}`);
 *   } }],
 * };
 * ------------------------------------------------------------------------- */
