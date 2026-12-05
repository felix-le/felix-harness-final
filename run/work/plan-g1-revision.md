# G1 revision diffs (planner). To be applied verbatim; no Edit tool was available in this run.

## A. Planner reply (append under `## Planner reply` in work/reviews/arch-review-G1.md)
1 accepted (blocking): spec:40/:339; compose uses `${VAR:-default}`.
2 accepted: spec:145 limits failed logins only; no reservation (X64).
3 accepted: spec:270-272; `expireDue` under the lock (X67).
4 accepted: IP literals checked explicitly; `http.request`, not fetch.
5 accepted: `net.BlockList`, WHATWG normalisation (X47).
6 accepted: `ssrf.check(url, allowList)` takes the list as a parameter.
7 accepted: single-statement claim, `next_attempt_at` is the lease.
8 accepted: AbortController 5 s total deadline, 64 KiB body cap, `Number()` for base seconds.
9 accepted: set-based cascade, J13 timing test (2,000 paid orders < 2 s).
10 accepted: cascade inserts `refund_tickets`.
11 accepted: spec:216 "original response"; idempotency lookup directly after 401 (resolves N15 to replay).
12 accepted: I7 form used in the migration.
13 accepted: text fix (29 B, ×4.5).
14 accepted: cursor secret stored in a one-row table at migration 000.
15 accepted: keep 401→413→404; record in DECISIONS (spec:67 has no 413).
16 accepted: both figures labelled `hypothesis`.
17 accepted: record asymmetry D29/D32 in DECISIONS.
18 accepted: neutralise after leading whitespace, all cells, `Content-Disposition: attachment`.
Gap consult: X47-X66 accepted. Disagreements resolved spec-wins: polyglot PNG = 200 (:310); header case lenient D35 (:297 silent); neutralise all cells (#18). No dummy hash on 429. In-process limiter map kept (CAPACITY §2d).

## B. docs/CAPACITY.md §3 changes
- Env row -> `ORDER_HOLD_SECONDS: ${ORDER_HOLD_SECONDS:-600}`, `WEBHOOK_RETRY_BASE_SECONDS: ${WEBHOOK_RETRY_BASE_SECONDS:-2}`, `WEBHOOK_ALLOWED_HOSTS: ${WEBHOOK_ALLOWED_HOSTS:-}` (spec :40, :339).
- §2e limiter row: "Two steps, no reservation: (a) before hashing, if failures(email_lc, last 60 s) >= 10 -> 429; (b) after a failed verify, atomically push timestamp, newCount > 10 -> 429 else 401. 429 adds no timestamp. Correct logins never touch the counter."
- Body-limit row: "1,000 ids x ~29 B = 29 KB; 128 KiB = 4.5x headroom".
- Cursor row: `CURSOR_SECRET` generated once, stored in a one-row table at migration 000 (survives restart) unless env set.
- Webhook worker row: claim = one `UPDATE ... WHERE (event_id,webhook_id) IN (SELECT ... FOR UPDATE SKIP LOCKED LIMIT 50) RETURNING`, `next_attempt_at=now()+30s` is the lease, attempts incremented at claim; no pool connection during HTTP; capacity worst case 20 in flight / 5 s = 4 deliveries/s (`hypothesis`; 100/s only for fast receivers).
- Memory row: "upload buffers 4 x 5 MB" -> `hypothesis`; add 50 parallel x 5 MiB = 250 MB worst case, accepted risk in DECISIONS.

## C. docs/CONTRACT.md changes
- Create check order: 401 -> idempotency lookup (replay original / 409 conflict) -> 404 event -> 400 -> 409 sales_closed -> 409 sold_out (N15 decided).
- Cancel cascade (l.141): inserts `refund_tickets` for every voided ticket of an order with `total_cents>0` under the `event_cancelled` refund row; set-based statements, constant count.
- Order create, waitlist join, import: call `expireDue(tx, ticketTypeIds)` under the ticket-type lock first; public `remaining` returns 0 while the waitlist is non-empty.
- Export: prefix `'` when first non-whitespace char in `= + - @ \t \r`, every cell; `Content-Disposition: attachment`.

## D. work/domain/invariants.md changes
- I14: delivery guard = explicit `isIP` literal check + lookup with `all:true` rejecting if any address blocked; `net.BlockList` in `ssrf.ts`; `http/https.request`, never follow redirects.
- I23: check-before-hash + decide-on-failure-increment (no reservation).
- I26/I12: `expireDue` under the lock (X67).
- I7: migration uses I7's CHECK text.

## E. work/plan.md job changes
- J1: compose env as `${VAR:-default}`; J1 test: `docker compose config` with `ORDER_HOLD_SECONDS=3` exported shows `3`.
- J2: tests X63 `limiter bucket is the lowercased email`; X64 `parallel failures decide atomically, successes not limited`; X65 `block lifts when the window passes`; X66 `unknown emails are limited without enumeration` (tests/auth.test.ts); implement per CAPACITY §2e.
- J5/J6/J8/J10: `expireDue` under lock; test `tests/expiry.test.ts > expired hold feeds waitlist before new buyer` (X67).
- J9: `tests/csv-export.test.ts > neutralises after leading whitespace and in every column` (X61).
- J10 (8): `cover.test.ts` exact limit passes with framing, +1 byte is 413 (X56); `import.test.ts` chunked oversize is 413 (X56); row and byte limits trigger independently (X57); partial import with row numbers from 1 (X58); malformed multipart is 400 (X59, import); same for cover (X59); `cover.test.ts` detection uses full magic bytes only (X60); `import.test.ts` import respects waitlist and races (X62).
- J11 (3): `ssrf.test.ts` blocks every reserved range and IP encoding (X47); allow-list matches exact hostname ignoring case (X48); `webhooks.test.ts` only subscribed, existing webhooks get jobs (X55). SSRF module: `ssrf.ts` on `net.BlockList`, `check(url, allowList)`.
- J12 (7): `webhook-delivery.test.ts` allow-listed host delivers (X48); delivery-time check covers IP literals (X49); redirect is a failure and never followed (X50); signature verifies over raw body and fails when tampered (X51); retries 5 times with base x 2^(n-1) (X52); 5 s total deadline and async (X53); claim is exclusive and survives restart (X54).
- J13: set-based cascade; test `event-cancel.test.ts > cancel of 2,000 paid orders < 2 s`; test inserts `refund_tickets`.
- Breaker: `breaker-tests/webhook-restart.test.ts` (X54), `breaker-tests/login-limit.test.ts` (X64, X65 with 61 s wait).
- Missed owners: refund check order, 400-vs-429 order (400 first), multipart memory 250 MB -> accepted-risk rows in docs/DECISIONS.md; JUDGE-RULES/card wording and R-by-R mapping check -> J15 TRACEABILITY pass + doc-reviewer.
