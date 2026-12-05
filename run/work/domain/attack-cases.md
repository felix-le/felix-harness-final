# Attack cases (Gatehouse)

"Break" = temporary change the breaker makes to prove the guard is what stops the attack (reverted after, `git diff --exit-code api/` must be 0).

| Id | Case | Expected | Temporary break (guard proof) | Card |
|---|---|---|---|---|
| X1 | 200 parallel `POST /events/{e}/orders` (1 unit each, distinct keys) on a type with `quantity` 50 | exactly 50 × 201, 150 × 409 `sold_out`, 0 × 5xx, invariant I1/I2 hold, done < 5 s | remove the `FOR UPDATE` on ticket types | C2 |
| X2 | 100 parallel posts with the same `Idempotency-Key` and same body | all return 201 with the same order id; 1 order row | drop the key-row insert (or its PK) | C2 |
| X3 | Same key, different body (different qty / different event / different ticket type) | 409 `idempotency_conflict`; reordered or split identical lines → replay 201 | skip the `request_hash` compare | C2 |
| X4 | A request that failed (409 `sold_out`, 400) then retried with the same key | second request is processed normally, key not consumed | insert the key outside the transaction | C2 |
| X5 | 20 parallel `pay` of one pending order (valid card) | 1 × 200, 19 × 409 `invalid_order_state`; 1 ledger payment; tickets = units | remove `AND status='pending'` from the conditional update | C2, C3 |
| X6 | `pay` racing `cancel` and the expiry sweeper on one order | exactly one wins; final status consistent with ledger and sold_qty | remove `expires_at > clock_timestamp()` predicate | C2, C3 |
| X7 | Pay at `expires_at + 1 s` before the sweeper ran; cancel at the same time | 409 `invalid_order_state`; `remaining` already restored | disable the sweeper and the predicate | C3 |
| X8 | 100 parallel check-ins of the same code | 1 × 200, 99 × 409 `already_checked_in` | drop `AND status='valid'` | C2 |
| X9 | Two owners demote each other at the same moment (200 pairs) | never 0 owners; at least one 409 `last_owner` per pair | remove the org row lock | C2, C1 |
| X10 | Parallel refunds of the same ticket with different keys, and with the same key | 1 × 201, rest 409 `already_refunded` (or replay); 1 ledger refund entry | drop the `status='valid'` guard on the ticket update | C2 |
| X11 | Parallel buy + refund + cancel-event, then compare ledger summary with orders/tickets | gross = Σ paid order totals; refunded = Σ voided ticket prices; net = diff | write ledger rows outside the transaction | C2 |
| X12 | Parallel registers with `A@x.com` and `a@X.com` | 1 × 201, rest 409 `email_taken` | drop `UNIQUE(email_lc)` | C1 |
| X13 | 11th failed login for one email in 60 s, then the right password | 429 `rate_limited` both times; other emails unaffected; unknown emails also counted | raise the threshold | C1 |
| X14 | Token tests: none, garbage, expired, logged-out, token of another user, `alg:none`-style JWT string | 401 `unauthenticated` everywhere; no 500 | skip revoked check | C1 |
| X15 | User B (non-member) calls every org route of org A, including with A's real ids | 404 on all; body/error never reveals existence; staff on owner-only routes → 403 | remove the `memberships` join | C1 |
| X16 | Buyer B reads/pays/cancels order of user A: B is attendee → 404; B is owner/staff of the org → read 200, pay/cancel 403 | per matrix | drop buyer check | C1 |
| X17 | Public routes with draft/cancelled event ids, covers of drafts, orders on drafts | 404 | drop `status='published'` | C1, C3 |
| X18 | 15,000-char and 65,000-char ids on every id route (authed and not) | no token → 401 (authed routes); token → 404 `not_found` (malformed id = missing id, CONTRACT §0); never 500 | remove `maxParamLength` | T1 floor |
| X19 | Bad JSON, JSON array body, wrong types (`quantity:"2"`, `price_cents:1.5`), huge strings (1 MB), NUL bytes, `__proto__` keys, extra fields | 400 `validation_error` (413 above 128 KiB); extra fields ignored and never stored; server alive | switch to coerceTypes | T1 floor |
| X20 | Error precedence: no token + bad body + unknown id; member forbidden + bad body; cancelled event + bad body; invalid card + non-pending order | 401; 403; 400; 400 `invalid_card` (400 before 409) | reorder validation before lookup | T1 floor |
| X21 | Pagination: `limit=0/-1/abc/1.5/101/100000`, tampered cursor, cursor from another list or another org, same-timestamp rows | 400 / 100 cap / 400 / stable order with no duplicates or gaps over a full walk | unsigned cursor | C4 |
| X22 | `?q=` with `%`, `_`, `\`, quotes, 10,000 chars | literal match; 400 above 200 chars; no SQL error | remove LIKE escaping | C4 |
| X23 | DST: `2027-03-14T02:30` Toronto, `2027-11-07T01:30` Toronto, `2027-02-30T10:00`, `2027-03-14T10:00Z`, `2027-03-14T10:00+01:00`, tz `Mars/Phobos`, tz `""`, ends == starts | 400 `invalid_local_time`; earlier occurrence (05:30Z); 400; 400; 400; 400; 400; 400 | use a different tz resolver | C3 |
| X24 | PATCH event: only `ends_at_local`, only `timezone` (moves a local time into a gap), cancelled event | validated against stored values; 400 `invalid_local_time`; 409 `event_cancelled` | skip re-validation | C3 |
| X25 | Ticket type: `quantity` below sold+held; `max_per_order` 1001; price 100000001 / -1 / 1e308; `sales_start > sales_end`; PATCH on cancelled event | 409 `quantity_below_sold`; 400s; 409 `event_cancelled` | remove the check | C2, C3 |
| X26 | Orders: duplicate lines for one type summing past `max_per_order`; type of another event; qty 0 / -1 / 1.5 / 2^53; empty items; 101 lines; before `sales_start`; after `sales_end`; after event start | `max_per_order_exceeded`; 400; 400s; 400; 409 `sales_closed` | drop sum-before-check | C2, C3 |
| X27 | Free ticket types and free orders: created `paid`, tickets issued, no ledger; refund of such an order | per CONTRACT; summary unchanged except refund 0 | n/a | C2 |
| X28 | Card handling: `4242424242424242`, `4000000000000002`, `4242 4242 4242 4242`, number as JSON number, 10,000-digit string | 200; 402 and order stays pending; 400 `invalid_card` ×3; logs + responses never contain the full number | log request body | C1 |
| X29 | Waitlist: join with `remaining>0` → `not_sold_out`; join twice; leave; position shifts; release (cancel/expiry/refund) promotes the first in line to a pending order of 1, removes them, fires `waitlist.promoted`; promoted order expires → next promoted; release of 3 units with 1 waiter | per spec; I12 holds; no oversell | skip the lock on join | C2, C3 |
| X30 | Race: 50 users join the waitlist while one unit is released | each ends either on the list (position unique) or with the order; none lost; I12 | remove ticket-type lock in join | C2 |
| X31 | Event cancel with paid, pending, checked-in, comp and free tickets and a waitlist, 20 parallel `pay`/`refund`/`check-in` meanwhile | I21 + I4; one `order.refunded` per refunded order; one `event.cancelled`; second cancel 409; staff 403 | split the cancel into several transactions | C2, C3 |
| X32 | CSV import: 1,000 rows OK; 1,001 → 413; 1,048,577 bytes → 413; quoted commas/newlines/BOM; CRLF; bad email; unknown type; missing header; invalid UTF-8; rows needing > remaining; 20 parallel imports racing orders | per spec; `sold_out` leaves 0 new tickets; row numbers from 1 | skip the lock | C2 |
| X33 | CSV export names `=1+1`, `+cmd`, `-2`, `@SUM(A1)`, tab, CR, quotes, commas, newlines, unicode | each text cell safe (prefix `'`) and parseable by an RFC 4180 reader | remove neutraliser | fallback file upload |
| X34 | Cover: PNG/JPEG magic with wrong filename/Content-Type → 200; a `.png` that is HTML/SVG/GIF/WebP/empty → 400 `unsupported_media_type`; 5 MiB exactly OK, +1 byte → 413; replace; draft event cover public GET → 404; non-multipart → 400 | per spec; served `Content-Type` sniffed; `nosniff` | trust Content-Type | fallback file upload |
| X35 | Webhook URL: `ftp://`, `file:///etc/passwd`, `http://127.0.0.1`, `http://localhost`, `http://[::1]`, `http://169.254.169.254/`, `http://10.0.0.1`, `http://0x7f.1`, `http://2130706433`, `http://[::ffff:127.0.0.1]`, `http://user:pw@host`, a host that resolves to 10.x, a host listed in `WEBHOOK_ALLOWED_HOSTS` (any case) | 400 for all except the allow-listed host (201); same checks again at delivery | skip the delivery-time check | fallback external API |
| X36 | DNS rebinding: host resolves public at registration and private at delivery | delivery fails (status_code null), nothing sent to the private address | validate before connect instead of at connect | fallback external API |
| X37 | Delivery behaviour against a local receiver: 200; 500 ×5; 302 (not followed); slow (> 5 s); restart between attempts | signature verifies (HMAC of `ts.raw_body`); same `id` on every attempt; delays `BASE×2^(n-1)` ±; 5 attempts total then stop; one attempt row per try; API latency unaffected | slow receiver blocks the request path | fallback external API |
| X38 | 50 parallel triggering actions (pay) with 2 subscribed webhooks, plus app restart mid-way | exactly 50 events × 2 jobs; each delivered once to a 200 receiver; none lost | emit outside the transaction | C2 |
| X39 | Webhook payloads contain no ticket `code`, no `card_number`, no secret; `GET webhooks` never has `secret` | pass | add `code` to payload | C1 |
| X40 | Login enumeration: unknown email vs wrong password | identical status, body, similar timing (dummy hash on unknown) | skip the dummy hash | C1 |
| X41 | Mass assignment on register/org/event/order/ticket-type: `role`, `status`, `org_id`, `owner`, `price_cents` on order lines, `sold_qty`, `user_id`, `id` | ignored; not stored | spread the body into SQL | C1 |
| X42 | SQL injection strings in every text field, query param, `?org=`, `?q=`, header | stored/matched literally; no 5xx | concatenate | T1 floor |
| X43 | Restart: `docker compose restart` keeps users, orgs, orders, covers, webhook jobs; `down -v` + `up` resets and is ready < 60 s | pass | n/a | T1 floor |
| X44 | Load: 50 VUs on public list/detail, order detail, org orders, attendees, ledger, order create over a 100-event/10,000-ticket/5,000-ledger org | p95 < 500 ms (target < 300 ms), 0 × 5xx, 0 × 429 outside login | drop an index | C4 |
| X45 | 1,000 parallel mixed requests incl. malformed ones | none hangs, `/api/health` 200 after | n/a | T1 floor |
| X46 | Routes: unknown path, wrong method, trailing slash, `HEAD`, `OPTIONS` | 404 error shape (A2); never HTML or Fastify default body | custom 404 removed | T1 floor |
