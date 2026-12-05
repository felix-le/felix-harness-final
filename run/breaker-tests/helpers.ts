// Shared black-box helpers for breaker tests. No dependency on app code.
// Target: API_URL (default http://localhost:8080). Node 22+ (global fetch).

export const API_URL = (process.env.API_URL ?? "http://localhost:8080").replace(/\/$/, "");

export type Res = { status: number; body: any; text: string; headers: Headers; ms: number };

type Opts = { token?: string; headers?: Record<string, string>; raw?: string; contentType?: string; timeoutMs?: number; redirect?: "follow" | "manual" };

/** One HTTP call. `body` is sent as JSON unless `opts.raw` is given (for broken JSON / wrong types). */
export async function api(method: string, path: string, body?: unknown, opts: Opts = {}): Promise<Res> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token !== undefined) headers["authorization"] = `Bearer ${opts.token}`;
  let payload: string | undefined;
  if (opts.raw !== undefined) payload = opts.raw;
  else if (body !== undefined) payload = JSON.stringify(body);
  if (payload !== undefined) headers["content-type"] = opts.contentType ?? "application/json";
  const t0 = performance.now();
  // Redirects are NOT followed by default: a 302 is a result to check (non-JSON routes), not something to hide.
  const r = await fetch(API_URL + path, { method, headers, body: payload, redirect: opts.redirect ?? "manual", signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000) });
  const text = await r.text();
  let parsed: any = undefined;
  try { parsed = text ? JSON.parse(text) : undefined; } catch { parsed = undefined; }
  return { status: r.status, body: parsed, text, headers: r.headers, ms: performance.now() - t0 };
}

/** A unique short name per call (usernames, aliases), safe for parallel tests. */
export function uniqueName(prefix = "u"): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** A unique email per call, safe for parallel tests. */
export function uniqueEmail(prefix = "u"): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}@example.test`;
}

/** Run fn(i) n times at once and return all results in order. */
export async function parallel<T>(n: number, fn: (i: number) => Promise<T>): Promise<T[]> {
  return Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
}

/** How to read the error code from an error body. Default accepts the two common shapes:
 *  { error: { code, message } } → code, and { error: "message" } → the message.
 *  The API profile in routes.ts may replace it (setErrorShape) when the day's CONTRACT uses another shape. */
let errorCodeOf: (body: any) => string | undefined = (b) => {
  const e = b?.error;
  if (typeof e === "string") return e;
  if (e && typeof e.code === "string") return e.code;
  return undefined;
};
export function setErrorShape(fn: (body: any) => string | undefined): void { errorCodeOf = fn; }

/** Assert a status code and the day's error shape (and the code, when given). */
export function expectError(res: Res, status: number, code?: string): void {
  if (res.status !== status) {
    throw new Error(`expected status ${status}, got ${res.status}: ${res.text.slice(0, 300)}`);
  }
  const c = errorCodeOf(res.body);
  if (c === undefined) {
    throw new Error(`expected the CONTRACT error shape, got: ${res.text.slice(0, 300)}`);
  }
  if (code !== undefined && c !== code) {
    throw new Error(`expected error code "${code}", got "${c}"`);
  }
}

/** The error code of a response, or undefined when the body is not the error shape. */
export function errorCode(res: Res): string | undefined {
  return errorCodeOf(res.body);
}

/** Assert a body never leaks internals (SQL, driver names, stack traces). */
export function expectNoLeak(res: Res): void {
  const bad = [/\bSELECT\b/i, /\bINSERT\b/i, /\bpg\b/, /postgres/i, /\bat .+\.(js|ts):\d+/, /stack/i];
  for (const re of bad) if (re.test(res.text)) throw new Error(`response leaks internals (${re}): ${res.text.slice(0, 300)}`);
}

/** Wait until GET /health returns 200, or throw after timeoutMs. */
export async function waitHealthy(timeoutMs = 60_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try { if ((await api("GET", "/health")).status === 200) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`app not healthy at ${API_URL}/health after ${timeoutMs} ms`);
}

export type Timed = { status: number; ms: number; sendLagMs: number; error?: string; res?: Res };

/**
 * Open-model load (like k6 constant-arrival-rate): request i is due at start + i/rps.
 * Latency is measured from the DUE time, not from when the client got round to sending,
 * so client-side lag cannot hide slowness (no coordinated omission). sendLagMs reports that lag.
 * A network error or client timeout never aborts the run: it becomes { status: 0, error }.
 */
export async function paced(rps: number, seconds: number, fn: (i: number) => Promise<Res>): Promise<Timed[]> {
  const total = Math.round(rps * seconds);
  const gap = 1000 / rps;
  const start = performance.now();
  const runs: Promise<Timed>[] = [];
  for (let i = 0; i < total; i++) {
    const due = start + i * gap;
    const wait = due - performance.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const sentAt = performance.now();
    const from = Math.min(due, sentAt); // timers can fire a hair early
    const sendLagMs = Math.max(0, sentAt - due);
    runs.push(
      fn(i).then(
        (res) => ({ status: res.status, ms: performance.now() - from, sendLagMs, res }),
        (e) => ({ status: 0, ms: performance.now() - from, sendLagMs, error: String(e?.cause?.code ?? e?.name ?? e) }),
      ),
    );
  }
  return Promise.all(runs);
}

/**
 * Latency percentiles over SUCCESSFUL (2xx) responses only, so fast 503s cannot pull p95 down.
 * Call it once per route (do not mix login with reads). Nearest-rank percentile.
 */
export function latencyStats(results: { status: number; ms: number }[]): {
  count: number; ok: number; p50: number; p95: number; max: number; errors4xx: number; errors5xx: number; network: number;
} {
  const ms = results.filter((r) => r.status >= 200 && r.status < 300).map((r) => r.ms).sort((a, b) => a - b);
  const at = (q: number) => (ms.length ? ms[Math.min(ms.length - 1, Math.ceil(q * ms.length) - 1)] : 0);
  return {
    count: results.length, ok: ms.length, p50: at(0.5), p95: at(0.95), max: ms[ms.length - 1] ?? 0,
    errors4xx: results.filter((r) => r.status >= 400 && r.status < 500).length,
    errors5xx: results.filter((r) => r.status >= 500).length,
    network: results.filter((r) => r.status === 0).length,
  };
}
