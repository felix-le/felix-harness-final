# SECURITY — general checklist

Checked by `security-breaker`. The day's cases: `work/domain/attack-cases.md`.

"Auth and tokens" and "Ownership" apply only when card C1 is `token` / `roles`. Mode `none`: skip them and focus on Input, Leaks, Infrastructure and enumeration of ids / codes (same 404 shape for all of them).

## Auth and tokens
- The token format is our choice (the spec defines behaviour). Default JWT HS256 with the algorithm pinned. `alg: none` or another secret → 401.
- Token holds only `sub` and `exp`. Lifetime 1 hour. No refresh token.
- Malformed header (no `Bearer`, empty, extra spaces) → 401. Unknown user in a valid token → 401.
- Wrong login name and wrong password give the same code and message. The code always runs argon2 verify (against a dummy hash when the user is missing), but breakers do not measure time.
- No rate limiting; record it in DECISIONS as a known risk.

## Ownership (IDOR)
- Every resource query has `AND owner_id = $user` in the repository layer.
- Missing and not-yours return the same 404.
- IDs follow the type in the CONTRACT (uuid, integer or short code). A malformed ID → 404.
- A very long id, **up to Node's header limit** (test 3000, 9000, 15000 chars; above ≈ 16 KB Node answers 431, record it as information only): (auth) no token → 401, with token → 404; (no auth) always 404. Never 414 or Fastify's own body (`SCAFFOLD.md` §5). Run-2: 8000 passed, 9000 still gave 404 before 401 until fix 3c.
- An unknown route (not in the contract) → 404, also without a token. **No** global auth (contract: unknown route → 404).

## Input
- Parameterised SQL only.
- `coerceTypes: false`; wrong type → 400.
- Length limits on every string field (from the spec or CONTRACT; e.g. password 8–128, email ≤ 254); a NUL byte in **any** string field → 400.
- Body above the limit in `docs/CAPACITY.md` §3 (fallback **10 KB**) → 413, both with `Content-Length` and sent **chunked**. Broken or empty JSON → 400; wrong Content-Type → 415.
- **Stalled body** (declares a body, then never sends it, slowloris style): the socket is closed after the stall timer (fallback 5 s), never held forever.
- **Integers (money, counts, quantities, counters):** input ≤ 2^53−1; additions checked for overflow in SQL or with BigInt, never with a JS number. Above → 400 or 422, never 201 (run-2: a transfer past 2^53−1 returned 201 until fix 5b).
- `__proto__` / `constructor` keys rejected (Fastify default), with a test.
- Unknown fields ignored, never stored.
- A NUL byte (`\u0000`) in any string field → 400, never 500.

## Leaks
- DB stopped, pool exhausted, lock/statement timeout → **503 `service_unavailable`**, never 500.
- 500 returns the generic `internal` error only.
- No response ever contains SQL, table names or a stack trace.
- Logs never contain bodies, passwords or tokens.

## Infrastructure
- Postgres has no host port. Container runs as non-root.
- **No JWT secret is committed.** Empty `JWT_SECRET` → random secret at start; README says how to set it.
- **Check secrets beyond JWT:** every committed default (for example `POSTGRES_PASSWORD: dev` in compose) is documented as used only inside the compose network, with the DB port closed; README says how to change it.
- No helmet, no CORS (pure API) **unless the spec requires them** (`harness-files/QUESTIONS.md` Q1/Q2); the choice and any spec override are recorded in DECISIONS.
- Lockfile committed, `npm ci` in Docker, `npm audit --omit=dev` at G3.
