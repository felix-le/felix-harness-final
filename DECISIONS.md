# Decisions

Every place where the spec is silent or ambiguous, with the option the build uses. Source: the G1-approved decision table (`run/work/plan.md` §1) and `run/work/domain/contract-decisions.md` (D1..D50). The spec (`run/work/spec.md`) wins wherever it speaks; rows labelled SPEC restate the spec, NGAM (implied) and THEM (extra) are our reading. The gate decisions and accepted risks of each job are appended to `run/docs/DECISIONS.md` by the scribe.

## A and N rows (decision table)

| Id | Label | Question | Chosen option | Source |
|---|---|---|---|---|
| A1 | implied | Status for a malformed id (15,000 chars) on an id route | 404 `not_found` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A2 | implied | Unknown route or wrong method | 404 `not_found` (error shape) | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A3 | implied | Non-JSON Content-Type on a JSON route | 400 `validation_error` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A4 | implied | JSON body over the limit | 413 `payload_too_large` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A5 | implied | Wrong field types (`"quantity":"2"`) | 400 `validation_error` without coercion | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A6 | implied | Invalid `role` on member add/patch | 400 `validation_error` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A7 | implied | Webhook `events` empty or with unknown type | 400 `validation_error` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A8 | SPEC | Check-in on a cancelled event's ticket | 409 `ticket_void` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A9 | implied | Check-in time window | allowed at any time unless the event is cancelled | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A10 | SPEC | Pay/cancel an order that is not yours, caller not in the org | 404 `not_found` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A11 | implied | Invalid token on a public route | ignore the header | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A12 | implied | `/me/tickets`: include void tickets | all statuses | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A13 | implied | Attendee list: include void and comp tickets | yes, all statuses | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A14 | implied | Holder name for `?q=` and export | buyer's name (CSV name for imports) | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A15 | implied | Waitlist promotion vs `max_per_order` | ignore it (1 ticket) | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A16 | implied | Join waitlist while holding a pending order of that type | allowed | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A17 | implied | Event time PATCH after publish or sales | allowed unless cancelled | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A18 | implied | PATCH with only one local time | validate against the stored other value | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A19 | implied | Ticket type `sales_start >= sales_end` | 400 `validation_error` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A20 | implied | Order line quantity 0, negative, 1.5, empty items | 400 `validation_error` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A21 | implied | Same key, same body, different event | `idempotency_conflict` (event id is part of the body) | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A22 | implied | Refund without/with bad `Idempotency-Key` | 400 `validation_error` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A23 | implied | Refund `ticket_ids` empty or duplicated | empty → 400, duplicates deduped | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A24 | implied | Refund of a free order (total 0) | allowed, ledger `refund` entry of 0 | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A25 | implied | Filters on order lists | none | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A26 | implied | List order key | insert order (`seq`) | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A27 | implied | Cursor | signed, bound to its list | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A28 | SPEC | DELETE waitlist response | 204, empty body | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A29 | implied | Event cancel and comp tickets | void, no ledger | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A30 | implied | Login failure counter on success | not reset (sliding window) | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A31 | implied | Token format | opaque random token, hash stored | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A32 | implied | Webhook `data` shape | see CONTRACT.md:140 | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A33 | implied | Deliveries list rows | one row per attempt | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A34 | implied | `order.refunded` on event cancel | one per refunded order | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A35 | implied | Public cover of a draft event | 404 | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A36 | implied | Publish with `starts_at` in the past | allowed | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A37 | SPEC | Order before a ticket type's `sales_start` | 409 `sales_closed` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A38 | implied | String length caps | caps per D10 (email 254, names 200, description 5000, url 2048) | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A39 | implied | Cover storage | `BYTEA` in Postgres | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| A40 | implied | Repo layout | root `docker-compose.yml` including `run/docker-compose.yml`, root README/HARNESS/DECISIONS pointers | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N1 | implied | Multipart parsing without a new package | hand-written parser (`multipart.ts`) | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N2 | implied | Webhook host that does not resolve at registration | accept (delivery fails, `status_code` null) | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N3 | implied | Webhook URL with `user:pw@` | 400 `validation_error` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N4 | SPEC | Refund of a void ticket in an order already `refunded` | 409 `invalid_order_state` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N5 | implied | `order.paid` for free orders (direct and promoted) | fires | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N6 | implied | Promote the waitlist when ticket-type `quantity` is raised | yes | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N7 | SPEC | Pay: invalid card on a non-pending order | 400 `invalid_card` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N8 | implied | Order outside the sales window and sold out at once | 409 `sales_closed` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N9 | implied | Login limiter state | in-process map | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N10 | implied | Order expiry mechanism | exact check at every use plus a 500 ms sweeper | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N11 | implied | Duplicate ticket type names in one event | allowed | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N12 | implied | Import `ticket_type` matching | exact name | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N13 | implied | `cover_url` form | relative `/api/events/{id}/cover` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N14 | implied | Local time echo | `YYYY-MM-DDTHH:mm` (`:ss` only if non-zero) | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N15 | implied | Idempotent replay after the event was cancelled | 404 (event lookup first) | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N16 | implied | Timestamp precision | milliseconds `.000Z` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N17 | implied | Event cancel of a free paid order | tickets void, no ledger, no webhook | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N18 | implied | Slug with uppercase | 400 `validation_error` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N19 | implied | Pool exhausted / DB down | 503 `service_unavailable` | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |
| N20 | implied | Check-in `code` case | exact match | plan §1 (G1 approved); contract in `run/docs/CONTRACT.md` |

## D rows (contract decisions)

| Id | Situation (spec is silent) | Decision | Card / rule | Hidden-test risk |
|---|---|---|---|---|
| D1 | Malformed id (any string, 15,000 chars) vs missing id | Both `404 not_found`; ids are opaque, 404 precedes 400 in spec :67 | T1 floor | low |
| D2 | Unknown route / wrong method | 404 `not_found` in error shape | T1 | low |
| D3 | Non-JSON Content-Type or bad JSON on a JSON route | 400 `validation_error`, raised after 404/403 | T1 | low |
| D4 | Oversize JSON body (> 128 KiB) | 413 `payload_too_large` | T1 | low |
| D5 | Check order | 401 → 413 → 404 → 403 → 400 → 409 (→ 402 pay) | T1 | medium (spec order is explicit) |
| D6 | Token format | Opaque 256-bit random, SHA-256 stored, 24 h, revocable | C1 | low |
| D7 | Failed-login counter | Per lowercased email, unknown emails counted, not reset on success, in-process, 10 per 60 s | C1 | medium |
| D8 | Public route with bad `Authorization` | Ignored | C1 | low |
| D9 | Invalid role in member add/patch, unknown webhook event type, empty `events` | 400 `validation_error` | C1 | low |
| D10 | Registering email/name/title limits | email ≤ 254, name/title/org name ≤ 200, description ≤ 5000, tt name ≤ 200, url ≤ 2048 → 400 above | T1 | low |
| D11 | Member removes self / last-owner via DELETE | allowed unless last owner (409) | C2 | low |
| D12 | Event PATCH partial times / tz change | Re-resolve both local times with the new tz against stored values; gap → `invalid_local_time` | C3 | low |
| D13 | Publish when `starts_at` already past | Allowed | C3 | low |
| D14 | Sales close | `now >= starts_at` closed; `sales_end` exclusive; `sales_start` inclusive | C3 | low |
| D15 | Ticket type `sales_start >= sales_end` | 400 `validation_error` | C3 | low |
| D16 | Duplicate ticket type names in one event | Allowed; CSV import matches exact name, first by creation order | C3 | low |
| D17 | Order lines: quantity ≤ 0 / non-integer / empty / > 100 lines | 400 `validation_error` | C2 | low |
| D18 | Precedence between `sales_closed` and `sold_out` | `sales_closed` first | C2/C3 | low |
| D19 | Idempotency scope | Per user and kind (`order`, `refund`); body identity includes event id (order) or order id (refund); replay returns the stored response even if state changed since | C2 | medium |
| D20 | Free order | `paid`, tickets issued, `expires_at` set but unused, `order.paid` webhook fires, no ledger | C2 | medium |
| D21 | Pay with an invalid card on a non-pending order | 400 `invalid_card` first (400 before 409) | T1 | medium |
| D22 | Pending order tickets | none until paid: `tickets: []` | C2 | medium |
| D23 | Effective status | Reads show `expired` once `expires_at` has passed even if the sweeper has not run | C3 | low |
| D24 | `/me/tickets` and attendees include `void` tickets | all statuses | C4 | low |
| D25 | Ticket holder name | buyer's user name (CSV: name column); `holder_email` stored with original case, matched case-insensitively | C1 | low |
| D26 | Waitlist promotion and `max_per_order`; promoted free ticket | Promotion ignores `max_per_order` (1 ticket); a promoted free ticket becomes a `paid` order with its ticket | C2 | low |
| D27 | Waitlist promotion also on quantity increase | yes (keeps FIFO and invariant I12) | C2/C3 | low |
| D28 | Waitlist join when user already holds a pending order or ticket | allowed | C2 | low |
| D29 | Refund of free/comp-only order | allowed, ledger `refund` entry amount 0, `order.refunded` fires | C2 | medium |
| D30 | Refund on order in status `refunded` with a void ticket | `invalid_order_state` (order state is checked before ticket state) | C3 | medium |
| D31 | Empty / duplicate `ticket_ids` | empty → 400; duplicates deduped | C2 | low |
| D32 | Event cancel and comp/free orders | comp and free tickets voided, no ledger/webhook for free orders; paid orders: one refund + one `order.refunded` per order | C2 | medium |
| D33 | Check-in on draft event or outside time window | allowed unless cancelled (then tickets are void → 409 `ticket_void`) | C3 | low |
| D34 | Import into cancelled event | 409 `event_cancelled`; draft event allowed | C3 | low |
| D35 | CSV import blank lines, header case, column order | blank lines skipped (not counted); header names case-insensitive, any order, must contain the three; extra columns ignored; each row reason is a short slug (`invalid_email`, `missing_name`, `unknown_ticket_type`, `wrong_column_count`) | T1 | low |
| D36 | `cover_url` form | relative path `/api/events/{id}/cover` | C1 | low |
| D37 | Webhook registration: unresolvable host | accepted (delivery will fail with `status_code` null); resolvable to a blocked address → 400 | fallback | medium |
| D38 | Webhook URL with userinfo (`user:pw@`) | 400 | fallback | low |
| D39 | Webhook `order.paid` for free orders and promoted free orders | fires; promotion also fires `waitlist.promoted` | C2 | medium |
| D40 | Webhook data shapes | see CONTRACT Webhooks; `code` stripped | fallback | medium |
| D41 | Webhooks of events whose org webhook was deleted before delivery | job dropped (cascade) | C2 | low |
| D42 | Event-cancel `order.refunded` | one per refunded order (not per ticket) | C2 | medium |
| D43 | Multipart parsing | hand-written minimal parser (no new package) | fallback | low |
| D44 | List ordering and cursor | `seq` ascending (insert order), HMAC-signed cursor bound to list scope | C4 | low |
| D45 | `?org=` with pagination | same order; unknown slug → empty list | C4 | low |
| D46 | `Idempotency-Key` on refund missing/invalid | 400 `validation_error` | T1 | low |
| D47 | Password rules | length counted in Unicode code points 10..1024; no composition rules; NUL rejected | C1 | low |
| D48 | Safety-net codes outside spec list | `internal` (500), `service_unavailable` (503) only if infrastructure fails; unmapped constraint = bug caught by the constraints test | T1 | low |
| D49 | Root layout | repo root holds `docker-compose.yml` (`include: run/docker-compose.yml`), README.md, HARNESS.md, DECISIONS.md; app and harness in `run/` | T1 | medium (clean-clone check mandatory) |
| D50 | Logging | pino default request log (method, url, status, time); redact `authorization`, `card_number`, `password`, `secret` | C1 | low |

## Run decisions (taken during the build)

| Id | Decision | Reason |
|---|---|---|
| R-1 | The first commit (7ade3c6, dated 10:44:33 ET, pushed 10:46:57) is kept as is; no force-push | The human decided at 10:5x; commit time is before 10:45, a risk that belongs to the human (G1 Missed M13) |
| R-2 | Root `docker-compose.yml` is a wrapper that `include`s `run/docker-compose.yml`; root README, HARNESS and DECISIONS point into `run/` | The spec asks for `docker compose up` from the repo root; the app and harness live in `run/` (A40, D49); clean-clone check is mandatory |
| R-3 | The ticket `code` is shown in the attendee list and in order and ticket reads for the buyer | The log records that the spec allows it (J9, 12:21); webhook payloads strip `code` |
| R-4 | A webhook with an event type outside the five known ones is rejected with 400 `validation_error` | Unknown types would never fire (A7, D9); failing early is clearer |
| R-5 | Check-in on a cancelled event's ticket returns 409 `ticket_void` | Cancel voids every ticket (A8); found and fixed after the J9 test-breaker run (commit 9ca5d2e) |
| R-6 | Opaque session tokens (hash stored in Postgres) instead of the JWT hint in SCAFFOLD.md | Logout must revoke at once (spec :144); no `@fastify/jwt` (D-G1-7) |
| R-7 | Refund in a fully refunded order is `invalid_order_state`; refund without `Idempotency-Key` is 400 | Accepted risk at G1 (D-G1-1, D-G1-2): medium hidden-test risk |
| R-8 | Public `remaining` is 0 while a waitlist is non-empty | Release and promotion share one transaction (I12); fixed after J8 breaker finding F1 (commit 13230bd) |
| R-9 | Webhook registration accepts a host that does not resolve; the connect-time check enforces the block | A name may resolve later; the guard that matters runs at delivery (D37) |
| R-10 | `package.json` lives in `run/`, not the repo root | Everything harness and app code sits under `run/` (D-G1-4, A40) |
| R-11 | Muse and Gemini were allowed as architect advisers this run | Organizer gate at preflight; advice only, Opus reconciles (see `HARNESS.md`) |

## Not decided by the spec and not built

| Item | Why |
|---|---|
| Rate limiting beyond the spec's login limit | The spec names only the login limit (429 after 10 failures per email in 60 s); anything else would change described behaviour |
| JWT tokens, an ORM, extra npm packages | Outside the approved stack list; opaque tokens and hand-written multipart cover the need |
| Backups and replication | One database node; see Known limitations in `README.md` and `run/docs/CAPACITY.md` §5 |
