# 09 — General security checklist

**In short:** what the security-breaker always attacks. §1 and §2 apply only when card C1 is `token` / `roles`; with mode `none`, skip them and focus on §3 (input), §4 (leaks), §5 (infrastructure) and enumeration of ids / codes.

Checked by **security-breaker**. The day's cases are in `work/domain/attack-cases.md` (from `cards/INDEX.md`).

## 1. Auth and tokens (C1 `token` / `roles`)

- [ ] The token format is our choice (the spec defines behaviour). Default JWT HS256 with the algorithm **pinned** on verify. `alg: none` or another secret → 401 (W11)
- [ ] The token holds only `sub` and `exp`; it expires after 1 hour unless the spec says otherwise; no refresh token (Q41, W13)
- [ ] A malformed header (no `Bearer`, no token, extra spaces) → 401 (Q42, W14)
- [ ] The user in the token no longer exists → 401 (W42)
- [ ] A wrong login name and a wrong password give **the same code and message** (W20). The code always runs argon2 against a dummy hash so timing is similar, but **breakers do not measure time**: there is no reliable threshold inside Docker (review 2A.9)
- [ ] No rate limiting; recorded in DECISIONS as a known risk (W19)

## 2. Ownership (IDOR) (C1 `token` / `roles`)

- [ ] Every resource query has `AND owner_id = $user`, in the repository layer (W3)
- [ ] "Does not exist" and "not yours" both return the same 404, **unless the spec or twist says otherwise** (an explicit code wins; record it in DECISIONS, F6, S15)
- [ ] Secret comparison: constant-time compare is [IMPLIED] T2. If it is not built, record the accepted risk in DECISIONS with the compensating owner-filter query (F10)
- [ ] Ids follow the type in the CONTRACT (UUID, integer or short code). A malformed id → 404 (Q43, Q44, W36)
- [ ] (Every spec; the token part only with C1 `token` / `roles`, mode `none` is always 404) A very long id **up to Node's header limit** (3000, 9000, 15000 chars; above ≈ 16 KB Node answers 431, information only): no token → 401, with token → 404, never 414 or an odd body (`08-stack-scaffold.md §2`)
- [ ] An unknown route (not in the contract) → 404, also without a token. **No** global auth

## 3. Input (every spec)

- [ ] Parameterised queries only, never string-built SQL (W31)
- [ ] Type coercion off; a wrong type → 400 (W4, W6)
- [ ] Length limits on every string field (from the spec or CONTRACT; e.g. password 8–128, email ≤ 254, trimmed and lower-cased) (Q39, W10, W35)
- [ ] A body over the limit in `docs/CAPACITY.md` §3 (fallback **10 KB**) → 413, both with `Content-Length` and sent **chunked**. Broken or empty JSON → 400. Wrong Content-Type → 415 (W32, W33, Q90)
- [ ] **Stalled body** (declares a body, never sends it, slowloris style): the socket closes after the stall timer (fallback 5 s), never held forever
- [ ] **Integers (money, counts, quantities, counters):** input ≤ 2^53−1; additions overflow-checked in SQL or BigInt, never with a JS number. Above → 400 or 422, never 201
- [ ] `__proto__` and `constructor` keys blocked (Fastify does it by default; a test still proves it) (W34)
- [ ] Unknown body fields are ignored and never stored (Q89)
- [ ] A NUL byte (`\u0000`) in **any** string field → 400, never 500

## 4. Leaks

- [ ] DB down, pool exhausted, lock / statement timeout → **503**, never 500. A **normal conflict** between requests is a 409 or a retry, never a 5xx (`cards/C3-state-time.md`)
- [ ] A 500 returns only the generic internal error in the CONTRACT's error shape (Q40)
- [ ] Responses never contain SQL, table names or stack traces; breakers grep responses for `SELECT` and `pg` (W39)
- [ ] Logs never record bodies, passwords or tokens (Q99, W40)

## 5. Infrastructure

- [ ] Postgres does not publish its port (Q110)
- [ ] The container runs as a non-root user (Q153)
- [ ] **No default JWT secret in the repo.** An empty `JWT_SECRET` makes the app generate `randomBytes(32)` at start; the README says how to set it (Q154)
- [ ] **Secrets beyond the JWT:** every committed default (e.g. `POSTGRES_PASSWORD: dev` in compose) is stated as internal to the compose network, with the DB port closed; the README says how to change it
- [ ] No helmet, no CORS **unless the spec requires them** (`QUESTIONS.md` Q1/Q2): spec silent → none, recorded in DECISIONS; spec requires CORS → exactly the spec's origins/methods/headers, never `*` with credentials, preflight tested from allowed + disallowed origins (Q155, Q156)
- [ ] The lockfile is committed, the Dockerfile uses `npm ci`, and `npm audit --omit=dev` runs at G3
