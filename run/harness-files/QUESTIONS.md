# QUESTIONS — confirm before the run, and ask the spec (before G1)

**Why this file exists:** this core carries defaults (no CORS, 404 for "not yours", one error shape, …). A default applies **only when the spec is silent** (`01-principles.md` rule 5: the spec wins). If the spec says otherwise and nobody asks, the default silently breaks hidden tests. Part A is for Felix to confirm on the day. Part B is answered by the reader from the spec text; the planner turns every override into a plan row, a DECISIONS entry, and a proving test **before G1**. The 1-page brief at `/start` lists both sets of answers so Felix confirms them.

## Part A — Felix confirms before the run (at `/preflight` / kickoff)

Record every answer in `work/STATUS.md` and `docs/DECISIONS.md` with the time. No answer → the default in the last column applies and is recorded as assumed.

| Id | Confirm | Why it matters | Default if no answer |
|---|---|---|---|
| O1 | Is third-party AI (Muse / Gemini APIs) allowed, or Claude only? | Switches the architect reviewer at G1/G2 (`02-agents.md`) | Not allowed → Opus/Sonnet review alone |
| O2 | Will hidden tests call the API from a **browser** (CORS / preflight), or server-to-server only? | Decides Q1 below: no CORS vs exact CORS config | Server-to-server → no CORS |
| O3 | Is any **frontend / static page** expected, or backend API only? | A required page goes through the escape hatch (`08-stack-scaffold.md` §1) | Backend API only |
| O4 | How exactly will you run the submission? (`docker compose up` only, which port, any env vars you set?) | The app must start clean with no other setup | `docker compose up`, port 8080, no required env |
| O5 | When does the **twist** arrive, and in what format (text / file / sealed parts)? | Twist intake strips sealed grading parts; timing drives the freeze plan | Mid-day, sealed format handled by `/twist` |
| O6 | When must the repo become **public**, and what must it contain (harness files, chat-logs)? | Only Felix switches the repo to public, at submit | Public at submit, harness + chat logs included |
| O7 | Is internet access / external API use allowed during the day? | External calls need an adapter + mock (Q13) and keys in `.env` | No external calls unless the spec requires them |

## Part B — the reader asks the spec (spec-override traps)

**How to answer:** for each question write one line in `work/requirements.md` under `## QUESTIONS overrides`: `Q<n> spec says <quote + line> → override` or `Q<n> silent → default`. Never guess an override without a spec quote.

| Id | Ask the spec | Core default if silent | If the spec says otherwise | Proving test (breaker) |
|---|---|---|---|---|
| Q1 | Does a **browser** call this API? CORS, `Origin`, preflight `OPTIONS`, `Access-Control-*`? | No CORS, no helmet (pure API) | `@fastify/cors` with exactly the spec's origins/methods/headers; never `*` with credentials; record in DECISIONS | Preflight from an allowed and a disallowed origin; credentials + wildcard check |
| Q2 | Is a **static page, websocket, or scheduled job** required? | HTTP JSON API only | One extra piece via the escape hatch (`08-stack-scaffold.md` §1): ≤30' estimate, risk, named fallback, judge approves at G1 | The extra piece answers; fallback path returns the recorded code |
| Q3 | **Auth:** none, token, or roles? Which header, token format, expiry, password rules? | Card C1 mode from signals; `Authorization: Bearer`, HS256 JWT, argon2 | Spec's header/format/rules win; C1 mode and CONTRACT follow the spec | Missing/expired/wrong-format token → spec's code; role boundary (admin vs user) |
| Q4 | **Not yours:** another user's resource → 404 or 403? Unknown route → ? | 404 for "not yours" (same as missing); unknown route 404 | Spec's codes win, per endpoint if they differ | IDOR on get/update/delete/list; unknown route with and without token |
| Q5 | **Error shape and order:** body shape, `code` values, auth → validation → ownership order? | One CONTRACT error shape; auth, then validation, then ownership | Spec's shape/codes/order win everywhere, Fastify defaults never leak | Every error path returns the spec shape; wrong-order probes (bad token + bad body) |
| Q6 | **Ids and paths:** id type (UUID / int / string), path prefix (`/api` or none), trailing slash? **Plus:** the malformed-id status and the missing-id status, as two separate values | Id type and prefix come from the CONTRACT; ids are not assumed UUIDs | Spec's id type/prefix win; `maxParamLength: 65536` stays. The planner copies both statuses into CONTRACT (`malformedIdStatus`, `missingIdStatus`). If the spec is silent, the reader states the default explicitly and records it as a decision: malformed id = 400 (a validation error), missing id = 404 | Missing id, wrong-format id, very long id (≤15000 chars) |
| Q7 | **Money and numbers:** cents or decimal, rounding, currency, negative/zero allowed? | Integer cents, server computes totals | Spec's unit/rounding win; CHECK constraints not stricter than the validator | Boundary values: 0, negative, rounding edge, client-sent total ignored |
| Q8 | **Time:** timezone, date format, expiry, back-to-back ranges (`end == start`), "in the past"? | UTC timestamps; card C3 defaults in the domain pack | Spec's timezone/format/boundary win | Overlap, back-to-back, expired, past-date probes |
| Q9 | **Lists:** pagination style, default/max limit, sort, filters, search? | Card C4 defaults in the domain pack | Spec's pagination/sort/filter win | Limit over max, empty list, filter combinations, stable sort |
| Q10 | **Contention:** limited stock/money/quota, unique codes, parallel writes? Idempotency-Key? | Card C2: transaction + locking, exactly-once effects | Spec's limit/idempotency semantics win (same key + same body → original; different body → conflict) | Parallel writes on one resource; same-key replay; cancel twice |
| Q11 | **State machine:** allowed transitions, who may transition, terminal states? | Card C3 state defaults in the domain pack | Spec's transition table win | Every illegal transition; transition by the wrong owner/role |
| Q12 | **File upload:** size, types, storage, download route? | No upload (fallback line in `cards/INDEX.md` §2 if present) | Size → 413, type → 415, store in a volume, never execute | `../` path, oversize, wrong type, download of another user's file |
| Q13 | **External API / webhook:** which upstream, timeout, retry, failure answer? | None (fallback line if present) | Adapter + mock in compose, bounded timeout/retry, upstream failure → 503 | Upstream down/slow; duplicate webhook delivery |
| Q14 | **Limits:** body size, rate limit, request timeout? | CAPACITY §3 values (fallbacks: body 10 KB → 413, timeout 30 s) | Spec's limits win; CAPACITY §3 records the source line | Body over limit, slow request, burst over rate limit |
| Q15 | **Config and secrets:** required env vars, port, seed data, reset endpoint? | No `.env` needed; defaults in compose; empty `JWT_SECRET` → random per start; port 8080 | Spec's env/port/seed win; **never** add a seed/reset endpoint the spec does not require | Clean `docker compose up` with no setup; `/health` 200 |
| Q16 | **Delete and data:** hard or soft delete, cascade, retention? | Hard delete unless a card says otherwise | Spec's delete semantics win | Delete then get/list; delete with dependents |

**Twist:** re-answer every question against the twist text at G2. A twist override is recorded the same way (DECISIONS + proving test) and old R ids are kept.

**Record:** every override lands in `docs/DECISIONS.md` (spec quote → decision → where in code → proving test) and in the planner's mapping table (`work/plan.md`). An override with no proving test blocks G1.
