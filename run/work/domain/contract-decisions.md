# Contract decisions (spec is silent; recorded in DECISIONS.md by the scribe/final docs job)

Values below are the planner's proposal; the judge picks per the plan's decision table at G1 and this file is updated to match.

| Id | Situation (spec is silent) | Decision | Card / rule | Risk if hidden tests think otherwise |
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
| D26 | Waitlist promotion ignores `max_per_order`; promoted free ticket → `paid` order with ticket | | C2 | low |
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
