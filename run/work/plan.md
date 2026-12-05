# Plan (G1 draft) — Gatehouse

Inputs: `work/spec.md`, `work/requirements.md` (R1..R145, A1..A40), cards. Full contract: `docs/CONTRACT.md` (44 endpoints). Capacity: `docs/CAPACITY.md` §1–3. Domain pack: `work/domain/` (invariants I1..I26, attack cases X1..X46, decisions D1..D50). Clock: started 10:50, feature freeze 17:30 (moved from 16:30 at 14:55 by the human for twist 2).

## 0. Card table
| Card | On? | Mode (C1) | Reason | Spec line |
|---|---|---|---|---|
| C1 Identity & access | on | `roles` | Bearer tokens; owner/staff roles per org; attendee = non-member; 403 for members, 404 for non-members; public routes without auth | :38, :88, :105-119, :163-164 |
| C2 Contended resource | on | - | Overselling "most expensive bug"; same-key concurrency; double pay; double check-in; owners demoting each other; ledger balance; exactly-once webhooks | :189, :219, :224, :288, :148, :264, :333 |
| C3 State & time | on | - | Order/event/ticket statuses; hold expiry; sales window; DST gap/fold; permanent cancel | :95, :98, :182, :201, :210, :171-172, :185 |
| C4 Collections | on | - | Every list has `limit`/`cursor`; `?q=`; `?org=`; p95 on default limit | :84, :163, :279, :345 |
| Fallback: file upload | no card | - | Multipart CSV import (1 MB / 1,000 rows) and cover (5 MB, PNG/JPEG by content); limits and codes are the spec's (413 `payload_too_large`, 400 `unsupported_media_type`), not the fallback line's 415 (spec wins). Stored in Postgres (`BYTEA`), never executed, served with fixed `Content-Type` + `nosniff` | :280, :282, :301, :310-311 |
| Fallback: external API / webhook | no card | - | Outbound signed webhooks: outbox tables + in-process worker, 5 s timeout, 5 attempts, no redirects, SSRF guard at registration and at connect. Failures are recorded in deliveries (spec), no 503 path (spec wins). Test receiver runs inside the maker tests, no mock service in compose | :315-339 |
| Fallback: UI | no card | - | "There is no frontend" | :7 |
| Escape hatch (one piece) | proposed | - | Two in-process background loops (order-expiry sweeper 500 ms; webhook worker 500 ms), ≤ 30' inside J6 and J12. Risk: a loop dies. Named fallback: loops are wrapped in try/catch and re-armed; every request path also enforces expiry exactly (D23, I26) so correctness never depends on the sweeper; webhook deliveries would stall until restart (jobs are persistent) | :230, :331 |

Reader signals S1–S8 map: S1 C1, S2 C2, S3 C3, S4 C4, S5/S6/S7 fallback rows, S8 escape hatch row.

## 0b. Domain pack
`work/domain/contract-decisions.md` (D1–D50), `work/domain/invariants.md` (I1–I26), `work/domain/attack-cases.md` (X1–X46). Written this run.

T1 items used below (floor + cards): **T1-A** error shape and spec code set; **T1-B** check order 401→413→404→403→400→409; **T1-C** malformed input → 4xx, never 500 (bad JSON, types, huge strings, NUL, unexpected fields); **T1-D** framework cases (unknown route, 15,000-char id, content-type, oversize, trailing slash, HEAD/OPTIONS); **T1-E** auth in `onRequest` on every authed route + ownership/tenant in the query; **T1-F** pagination contract (limit/cursor/shape/order); **T1-G** boot/compose/env/health/root layout; **T1-H** logging and secrets; **T1-I** validation bounds and string caps; plus C2 T1 (atomic update + parallel test + invariant query), C3 T1 (every transition, expiry), C4 T1 (owner filter).

## 0c. Mapping table (every R and A)
| R/A | Invariant (I…) or T1 item | Card |
|---|---|---|
| R1, R2, R3, R4, R16, R143 | T1-G | T1 floor |
| R5 | I19, T1-A | C3 |
| R6 | T1-D, I10 | C1 |
| R7, R8 | T1-A, I20 | T1 floor |
| R9 | T1-B | T1 floor |
| R10 | I10 | C1 |
| R11, R12, R13 | T1-F, I16 | C4 |
| R14 | T1-C | T1 floor |
| R15 | T1-H, I17 | C1 |
| R17 | I16, CAPACITY §4 (load group, J14) | C4 |
| R18, R19, R20, R21 | T1-E, I24 | C1 |
| R22 | T1-I, I17 | C1 |
| R23 | I9 | C1, C2 |
| R24 | T1-E, I23 | C1 |
| R25, R26 | I24 | C1 |
| R27 | I23 | C1 |
| R28 | I17 | C1 |
| R29, R39, R40 | I10 | C1 |
| R30 | I9, T1-I | C1 |
| R31, R32, R33 | I10, I16 | C1, C4 |
| R34, R35, R36, R37 | I10, I8 | C1, C2 |
| R38 | I8 | C2 |
| R41 | I15, I10 | C3 |
| R42, R43 | I10, I16 | C1, C4 |
| R44, R52, R53, R54, R55, R56 | I15 | C3 |
| R45, R47 | I11 | C3 |
| R46 | I10, I21 | C1, C3 |
| R48, R49, R57 | I19, T1-I | C2 |
| R50, R51 | I10, I16 | C1, C4 |
| R58 | I11, I26 | C3 |
| R59, R60 | I1 | C2 |
| R61, R125, R126, R127, R128 | I25 | upload fallback |
| R62 | I21, I4 | C2, C3 |
| R63 | T1-D | T1 floor |
| R64, R65 | I6, I1, I10 | C2, C1 |
| R66, R77 | I1 | C2 |
| R67, R68 | T1-I, I1 | C2 |
| R69 | I11 | C3 |
| R70, R84 | I26 | C3 |
| R71 | I3 | C2 |
| R72, R73, R74, R75, R76 | I6 | C2 |
| R78, R79, R80 | I3, I17 | C2 |
| R81 | I17 | C1 |
| R82 | I3, I4 | C2 |
| R83 | I11, I1 | C3, C2 |
| R85, R86 | I10 | C1 |
| R87, R88, R89 | I10, I16 | C1, C4 |
| R90 | I11 | C3 |
| R91, R92 | I18 | C1 |
| R93, R98 | I6, I4 | C2 |
| R94, R95, R96, R97 | I22, I2, I11 | C2, C3 |
| R99 | I4, I13 | C2 |
| R100, R101, R102, R103 | I4, I5 | C2 |
| R104, R105, R106, R107, R108 | I12 | C2, C3 |
| R109, R110, R111 | I12, I1 | C2, C3 |
| R112, R113 | I7 | C2 |
| R114 | I7, I10 | C2, C1 |
| R115, R116 | I16, I10 | C4, C1 |
| R117, R118, R119, R120, R121, R122 | I22, I25 | C2, upload fallback |
| R123, R124 | I25 | upload fallback |
| R129, R130, R131, R132 | I13, I10, I17 | webhook fallback, C1 |
| R133, R134, R135, R136 | I13, I17 | webhook fallback |
| R137, R138, R139 | I13 | webhook fallback, C2 |
| R140, R141, R142 | I14 | webhook fallback |
| R144 | T1-G (root pointer files in J1) + J15 doc-reviewer | T1 floor |
| R145 | I1, I3, I4, I7 | C2 |
| A1, A2, A4 | T1-D | T1 floor |
| A3, A5 | T1-C | T1 floor |
| A6, A7, A20, A38 | T1-I | T1 floor |
| A8, A9 | I7 | C2, C3 |
| A10, A11, A35 | I10 | C1 |
| A12, A13, A25, A26, A27 | I16 | C4 |
| A14 | I10, I16 | C1 |
| A15, A16, A28 | I12 | C2 |
| A17, A18, A36 | I15 | C3 |
| A19 | I19, T1-I | C3 |
| A21, A22 | I6 | C2 |
| A23 | I22 | C2 |
| A24 | I4 | C2 |
| A29 | I21 | C2, C3 |
| A30 | I23 | C1 |
| A31 | I24 | C1 |
| A32, A33, A34 | I13 | webhook fallback |
| A37 | I11 | C3 |
| A39 | I25 | upload fallback |
| A40 | T1-G | T1 floor |

## 0d. QUESTIONS override table
| Q | Spec quote | Decision | DECISIONS entry | Proving test |
|---|---|---|---|---|
| Q3 | "Authenticated requests send `Authorization: Bearer <token>`", "Tokens expire after 24 hours. After logout, that token is rejected" | roles mode; opaque revocable token, argon2id | D6, D47 | tests/auth.test.ts; breaker-tests/auth.test.ts |
| Q4 | "Cross-tenant access is always a 404, never a 403"; "A member forbidden ... gets 403" | non-member 404, member lacking role 403, order pay/cancel non-buyer: 403 for org owner/staff else 404 | D5 | tests/tenancy.test.ts (every route × caller kind) |
| Q5 | "return the first that applies in this order: 401, 404, 403, 400, then 409" | order 401→413→404→403→400→409 (402 last); body validated inside the handler | D5, D3 | tests/framework.test.ts (precedence matrix X20) |
| Q6 | "IDs are opaque strings" | prefixed random ids; malformed = missing = 404 | D1 | tests/framework.test.ts (X18, 15,000-char id) |
| Q7 | "All money is in integer cents"; "`price_cents` is an integer from 0 to 100,000,000" | BIGINT + CHECK; 0 allowed; free order created `paid` | D20 | tests/events.test.ts, tests/orders.test.ts |
| Q8 | "UTC ISO 8601 with a `Z` suffix"; "Local time that doesn't exist ... `invalid_local_time`"; "resolves to the **earlier** occurrence" | `time.ts` resolver on `Intl`; sales close at start | D12, D14 | tests/time.test.ts (X23) |
| Q9 | "`?limit=` (default 50, max 100) and `?cursor=`", "A cursor the server didn't issue, returns 400" | keyset by `seq`, signed cursor | D44 | tests/pagination.test.ts (X21) |
| Q10 | "The same key with a different body returns 409 `idempotency_conflict`"; "A request that failed doesn't use up its key" | key row in the order transaction | D19 | tests/idempotency.test.ts (X2-X4) |
| Q11 | "Order statuses: `pending`, `paid`, ..."; refund/cancel rules | transition table in `tests/state-transitions.test.ts` built from plan §4 | D23, D30 | tests/state-transitions.test.ts |
| Q12 | "A file over 5 MB ... 413 `payload_too_large`"; "Anything else returns 400 `unsupported_media_type`" | 400/413 per spec, not 415 | D43 | tests/cover.test.ts, tests/import.test.ts (X32, X34) |
| Q13 | "Any non-2xx response, a redirect, or no response within 5 seconds is a failure"; "Retry up to 5 attempts" | outbox worker; no 503 path | D40, D41 | tests/webhook-delivery.test.ts (X37) |
| Q14 | "More than 10 failed logins for one email within 60 seconds returns 429" | login limiter only (spec beats harness "no rate limiting"); no other limiter anywhere | D7 | tests/auth.test.ts (X13); breaker load run asserts 0 × 429 elsewhere |
| Q15 | "`GET /api/health` returns `200 {"status":"ok"}`"; env vars with defaults in `docker-compose.yml` | health at `/api/health`; env defaults in compose; no seed/reset endpoint | D49 | tests/framework.test.ts; clean-clone check (VERIFY §6) |
| Q16 | "There is no way to delete an event"; DELETE exists for members, webhooks, waitlist | hard delete for members/webhooks/waitlist; no event delete route; ledger append-only | D11, D41 | tests/members.test.ts, tests/webhooks.test.ts, tests/ledger.test.ts |

## 1. Decision table
Label: [SPEC] spec requires, [NGẦM] implied, [THÊM] extra. Options are unordered; no default is marked.

| Id | Label | Question | Option 1 | Option 2 |
|---|---|---|---|---|
| A1 | [NGẦM] | Status for a malformed id (15,000 chars) on an id route | 404 `not_found` | 400 `validation_error` |
| A2 | [NGẦM] | Unknown route or wrong method | 404 `not_found` (error shape) | 405 `method_not_allowed` |
| A3 | [NGẦM] | Non-JSON Content-Type on a JSON route | 415 | 400 `validation_error` |
| A4 | [NGẦM] | JSON body over the limit | 413 `payload_too_large` | 400 `validation_error` |
| A5 | [NGẦM] | Wrong field types (`"quantity":"2"`) | coerce, then validate | 400 `validation_error` without coercion |
| A6 | [NGẦM] | Invalid `role` on member add/patch | 400 `validation_error` | ignore it and use `staff` |
| A7 | [NGẦM] | Webhook `events` empty or with unknown type | drop unknown types, 400 only if empty | 400 `validation_error` |
| A8 | [SPEC] | Check-in on a cancelled event's ticket | 409 `event_cancelled` | 409 `ticket_void` |
| A9 | [NGẦM] | Check-in time window | allowed at any time unless the event is cancelled | only while `now < ends_at` |
| A10 | [SPEC] | Pay/cancel an order that is not yours, caller not in the org | 404 `not_found` | 403 `forbidden` |
| A11 | [NGẦM] | Invalid token on a public route | ignore the header | 401 `unauthenticated` |
| A12 | [NGẦM] | `/me/tickets`: include void tickets | all statuses | `valid` and `checked_in` only |
| A13 | [NGẦM] | Attendee list: include void and comp tickets | yes, all statuses | exclude void |
| A14 | [NGẦM] | Holder name for `?q=` and export | buyer's name (CSV name for imports) | null unless imported |
| A15 | [NGẦM] | Waitlist promotion vs `max_per_order` | ignore it (1 ticket) | skip a user who exceeds it |
| A16 | [NGẦM] | Join waitlist while holding a pending order of that type | allowed | 409 `not_sold_out` |
| A17 | [NGẦM] | Event time PATCH after publish or sales | allowed unless cancelled | 400 when tickets were sold |
| A18 | [NGẦM] | PATCH with only one local time | validate against the stored other value | require both together |
| A19 | [NGẦM] | Ticket type `sales_start >= sales_end` | accept | 400 `validation_error` |
| A20 | [NGẦM] | Order line quantity 0, negative, 1.5, empty items | 400 `validation_error` | ignore the bad line |
| A21 | [NGẦM] | Same key, same body, different event | `idempotency_conflict` (event id is part of the body) | replay the original order |
| A22 | [NGẦM] | Refund without/with bad `Idempotency-Key` | process without idempotency | 400 `validation_error` |
| A23 | [NGẦM] | Refund `ticket_ids` empty or duplicated | empty → 400, duplicates deduped | both 400 |
| A24 | [NGẦM] | Refund of a free order (total 0) | allowed, ledger `refund` entry of 0 | 409 `invalid_order_state` |
| A25 | [NGẦM] | Filters on order lists | none | `?status=` |
| A26 | [NGẦM] | List order key | insert order (`seq`) | `created_at`, then id |
| A27 | [NGẦM] | Cursor | signed, bound to its list | plain base64 of the position |
| A28 | [SPEC] | DELETE waitlist response | 204, empty body | 200 `{}` |
| A29 | [NGẦM] | Event cancel and comp tickets | void, no ledger | void plus a 0-amount ledger entry |
| A30 | [NGẦM] | Login failure counter on success | not reset (sliding window) | reset on success |
| A31 | [NGẦM] | Token format | JWT HS256 plus revocation table | opaque random token, hash stored |
| A32 | [NGẦM] | Webhook `data` shape | see CONTRACT.md:140 | `{order}` for every order event |
| A33 | [NGẦM] | Deliveries list rows | one row per attempt | one row per logical delivery |
| A34 | [NGẦM] | `order.refunded` on event cancel | one per refunded order | one per voided ticket |
| A35 | [NGẦM] | Public cover of a draft event | 404 | 200 |
| A36 | [NGẦM] | Publish with `starts_at` in the past | allowed | 400 `validation_error` |
| A37 | [SPEC] | Order before a ticket type's `sales_start` | 409 `sales_closed` | 400 `validation_error` |
| A38 | [NGẦM] | String length caps | caps per D10 (email 254, names 200, description 5000, url 2048) | no caps |
| A39 | [NGẦM] | Cover storage | `BYTEA` in Postgres | file in a volume |
| A40 | [NGẦM] | Repo layout | root `docker-compose.yml` including `run/docker-compose.yml`, root README/HARNESS/DECISIONS pointers | app moved to the repo root |
| N1 | [NGẦM] | Multipart parsing without a new package | hand-written parser (`multipart.ts`) | ask the judge to approve `@fastify/multipart` |
| N2 | [NGẦM] | Webhook host that does not resolve at registration | accept (delivery fails, `status_code` null) | 400 `validation_error` |
| N3 | [NGẦM] | Webhook URL with `user:pw@` | accept | 400 `validation_error` |
| N4 | [SPEC] | Refund of a void ticket in an order already `refunded` | 409 `already_refunded` | 409 `invalid_order_state` |
| N5 | [NGẦM] | `order.paid` for free orders (direct and promoted) | fires | does not fire |
| N6 | [NGẦM] | Promote the waitlist when ticket-type `quantity` is raised | yes | no, units go on public sale |
| N7 | [SPEC] | Pay: invalid card on a non-pending order | 409 `invalid_order_state` | 400 `invalid_card` |
| N8 | [NGẦM] | Order outside the sales window and sold out at once | 409 `sold_out` | 409 `sales_closed` |
| N9 | [NGẦM] | Login limiter state | database table | in-process map |
| N10 | [NGẦM] | Order expiry mechanism | exact check at every use plus a 500 ms sweeper | sweeper only |
| N11 | [NGẦM] | Duplicate ticket type names in one event | allowed | 400 `validation_error` |
| N12 | [NGẦM] | Import `ticket_type` matching | exact name | case-insensitive, trimmed |
| N13 | [NGẦM] | `cover_url` form | absolute URL built from the `Host` header | relative `/api/events/{id}/cover` |
| N14 | [NGẦM] | Local time echo | `YYYY-MM-DDTHH:mm` (`:ss` only if non-zero) | always `YYYY-MM-DDTHH:mm:ss` |
| N15 | [NGẦM] | Idempotent replay after the event was cancelled | 404 (event lookup first) | replay the stored 201 |
| N16 | [NGẦM] | Timestamp precision | milliseconds `.000Z` | seconds only |
| N17 | [NGẦM] | Event cancel of a free paid order | tickets void, no ledger, no webhook | 0-amount refund entry and webhook |
| N18 | [NGẦM] | Slug with uppercase | 400 `validation_error` | lowercase it |
| N19 | [NGẦM] | Pool exhausted / DB down | 503 `service_unavailable` | 500 `internal` |
| N20 | [NGẦM] | Check-in `code` case | exact match | case-insensitive |

## 2. Contract draft
Complete draft in `docs/CONTRACT.md` (44 endpoints: method, path, auth, request, success, every status with its code; object shapes; check order; pagination; webhook delivery). Not repeated here (diffs only after review).

Hot decisions inside it: body validation inside handlers after 404/403 (no Fastify pre-validation; a no-op validator compiler keeps TypeBox schemas for OpenAPI only); custom JSON/`*` content-type parsers never throw, they hand the handler a sentinel so a bad body is a 400 raised after 404/403; global auth hook registered before the oversize hook; id strings of any length → 404.

## 3. Data model
`id TEXT PRIMARY KEY` (prefixed random), `seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE` for keyset paging, timestamps `timestamptz`. Migrations (reserved number ranges so parallel jobs never collide): 000 base (J1), 010 auth (J2), 020 orgs (J3), 030 events/ticket types/orders skeleton (J4), 040 tickets+idempotency (J5), 050 ledger (J6), 060 refunds (J7), 070 waitlist (J8), 080 covers (J10), 090 webhooks (J11), 100 indexes (J14).

```sql
-- 010 auth (J2)
users(id, seq, email text NOT NULL, email_lc text NOT NULL CONSTRAINT users_email_lc_key UNIQUE, name text NOT NULL, password_hash text NOT NULL, created_at)
sessions(token_hash text PRIMARY KEY, user_id FK users ON DELETE CASCADE, expires_at timestamptz NOT NULL, revoked_at timestamptz, created_at)  -- idx (user_id), (expires_at)
-- 020 orgs (J3)
orgs(id, seq, name, slug text NOT NULL CONSTRAINT orgs_slug_key UNIQUE CONSTRAINT orgs_slug_format_chk CHECK (slug ~ '^[a-z0-9-]{3,40}$'), created_at)
memberships(org_id FK orgs, user_id FK users, role text NOT NULL CONSTRAINT memberships_role_chk CHECK (role IN ('owner','staff')), seq, created_at, PRIMARY KEY (org_id, user_id))  -- idx (user_id, seq)
-- 030 events (J4)
events(id, seq, org_id FK orgs, title, description, timezone, starts_local timestamp, ends_local timestamp, starts_at timestamptz, ends_at timestamptz,
  status text CONSTRAINT events_status_chk CHECK (status IN ('draft','published','cancelled')), has_cover bool DEFAULT false, created_at, updated_at,
  CONSTRAINT events_times_chk CHECK (ends_at > starts_at))  -- idx (org_id, seq), (status, seq) WHERE status='published'
ticket_types(id, seq, event_id FK events, name, price_cents bigint CONSTRAINT tt_price_chk CHECK (price_cents BETWEEN 0 AND 100000000),
  quantity int CONSTRAINT tt_qty_chk CHECK (quantity BETWEEN 1 AND 1000000), max_per_order int NOT NULL DEFAULT 10 CONSTRAINT tt_max_chk CHECK (max_per_order BETWEEN 1 AND 1000),
  sales_start timestamptz, sales_end timestamptz, sold_qty int NOT NULL DEFAULT 0 CONSTRAINT tt_sold_chk CHECK (sold_qty >= 0 AND sold_qty <= quantity),
  created_at, CONSTRAINT tt_window_chk CHECK (sales_start IS NULL OR sales_end IS NULL OR sales_start < sales_end))  -- idx (event_id, seq)
orders(id, seq, user_id FK users, event_id FK events, org_id FK orgs, status text CONSTRAINT orders_status_chk CHECK (status IN ('pending','paid','cancelled','expired','partially_refunded','refunded')),
  total_cents bigint CONSTRAINT orders_total_chk CHECK (total_cents >= 0), expires_at timestamptz NOT NULL, card_last4 text, source text NOT NULL DEFAULT 'purchase' CHECK (source IN ('purchase','waitlist')), paid_at timestamptz, created_at)
  -- idx (user_id, seq), (org_id, seq), (event_id), partial (expires_at) WHERE status='pending'
order_items(order_id FK orders, ticket_type_id FK ticket_types, quantity int CONSTRAINT oi_qty_chk CHECK (quantity >= 1), unit_price_cents bigint NOT NULL, PRIMARY KEY (order_id, ticket_type_id))  -- idx (ticket_type_id)
-- 040 tickets, idempotency (J5)
tickets(id, seq, order_id FK orders NULL, event_id FK events, ticket_type_id FK ticket_types, holder_email, holder_email_lc, holder_name, code text NOT NULL CONSTRAINT tickets_code_key UNIQUE,
  status text CONSTRAINT tickets_status_chk CHECK (status IN ('valid','void','checked_in')), price_cents bigint NOT NULL, checked_in_at timestamptz, created_at,
  CONSTRAINT tickets_checkin_chk CHECK (status <> 'checked_in' OR checked_in_at IS NOT NULL))  -- idx (event_id, seq), (holder_email_lc, seq), (order_id), (ticket_type_id) WHERE status<>'void'
idempotency_keys(user_id FK users, scope text, key text, request_hash text NOT NULL, status_code int NOT NULL, response jsonb NOT NULL, created_at, PRIMARY KEY (user_id, scope, key))  -- idx (created_at)
-- 050 ledger (J6)
ledger_entries(id, seq, org_id FK orgs, order_id FK orders, refund_id text NULL, type text CONSTRAINT ledger_type_chk CHECK (type IN ('payment','refund')), amount_cents bigint CONSTRAINT ledger_amount_chk CHECK (amount_cents >= 0), created_at)
  UNIQUE INDEX ledger_payment_once_idx ON (order_id) WHERE type='payment'; idx (org_id, seq); trigger ledger_append_only BEFORE UPDATE OR DELETE RAISE EXCEPTION
-- 060 refunds (J7)
refunds(id, seq, org_id FK, order_id FK, amount_cents bigint CHECK (>=0), reason text CHECK IN ('refund','event_cancelled'), created_at)
refund_tickets(refund_id FK refunds, ticket_id FK tickets, CONSTRAINT refund_tickets_pkey PRIMARY KEY (ticket_id))   -- a ticket is refunded at most once
-- 070 waitlist (J8)
waitlist_entries(id, seq, ticket_type_id FK ticket_types, user_id FK users, created_at, CONSTRAINT waitlist_tt_user_key UNIQUE (ticket_type_id, user_id))  -- idx (ticket_type_id, seq)
-- 080 covers (J10)
event_covers(event_id PRIMARY KEY FK events, mime text CHECK IN ('image/png','image/jpeg'), bytes bytea NOT NULL, updated_at)
-- 090 webhooks (J11)
webhooks(id, seq, org_id FK orgs, url, events text[] NOT NULL CONSTRAINT webhooks_events_chk CHECK (cardinality(events) BETWEEN 1 AND 5), secret text NOT NULL, created_at)  -- idx (org_id, seq)
webhook_events(id PRIMARY KEY, org_id FK orgs, type text, payload text NOT NULL, created_at)       -- payload = raw JSON body, written once
webhook_jobs(event_id FK webhook_events, webhook_id FK webhooks ON DELETE CASCADE, status text CHECK IN ('pending','delivered','failed'), attempts int DEFAULT 0 CHECK (attempts <= 5), next_attempt_at timestamptz, PRIMARY KEY (event_id, webhook_id))  -- partial idx (next_attempt_at) WHERE status='pending'
webhook_deliveries(id, seq, webhook_id FK webhooks ON DELETE CASCADE, event_id, type, attempt int, status_code int NULL, error text NULL, created_at)  -- idx (webhook_id, seq)
```
Lock order everywhere (one total order): event row → ticket types (ascending id) → org row → orders/tickets rows (ascending id). Event cancel takes the event row `FOR UPDATE`. Order create, import, waitlist join, pay, refund and check-in take the event row `FOR SHARE` first, then re-check `status='published'` (and not started where the spec says so) under that lock; a cancelled event returns the normal 404/409. Cancel takes the org row `FOR KEY SHARE`-or-stronger only after the ticket types. `withTx` retries `40P01` and `40001` up to 3 times with 10-50 ms jitter, then answers `503 service_unavailable`, never 500. Sweeper and expiry in other paths use `FOR UPDATE SKIP LOCKED` on orders.

**Constraint name → error code** (a test enumerates `pg_constraint` and fails on any name missing from `api/src/constraints.ts`; each job registers its own names in `api/src/constraints/<job>.ts`):

| Constraint | Surfaces as | Constraint | Surfaces as |
|---|---|---|---|
| `users_email_lc_key` | 409 `email_taken` | `orgs_slug_key` | 409 `slug_taken` |
| `orgs_slug_format_chk`, `events_times_chk`, `tt_price_chk`, `tt_qty_chk`, `tt_max_chk`, `tt_window_chk`, `oi_qty_chk`, `webhooks_events_chk`, `memberships_role_chk` | 400 `validation_error` (validated earlier; this is the backstop) | `memberships_pkey` | 409 `already_member` |
| `tt_sold_chk` | 409 `sold_out` (order/import), 409 `quantity_below_sold` (PATCH) | `waitlist_tt_user_key` | 409 `already_on_waitlist` |
| `ledger_payment_once_idx` | 409 `invalid_order_state` | `refund_tickets_pkey` | 409 `already_refunded` |
| `tickets_code_key` | regenerate code, max 5 tries | `idempotency_keys_pkey` | replay/409 `idempotency_conflict` |
| `*_status_chk`, `tickets_checkin_chk`, `ledger_type_chk`, `ledger_amount_chk`, `webhook_jobs_*` | unreachable by design (code bug if hit); registered as `internal` so the test still lists them | FK violations `23503` | 404 `not_found` |
| trigger `ledger_append_only` (`P0001`) | unreachable (bug) | `22021`, `22P02` | 400 `validation_error` |

## 4. Invariants
Full table with enforcement query and proving test: `work/domain/invariants.md` (I1–I26). Enforcement summary:
- Inventory (I1, I2, I12, I22, I26): ticket-type row lock in ascending id, `sold_qty` counter with `CHECK`, `remaining = quantity − sold_qty − Σ unexpired pending items`; waitlist non-empty ⇒ remaining 0 by running release+promotion in the same transaction (`inventory.onInventoryReleased` hook, no-op in J1, implemented in J8).
- Money (I3, I4, I5, I18): conditional pending→paid `UPDATE`, partial unique payment entry, append-only trigger, ticket price copied at issue.
- Idempotency (I6): key row inside the business transaction; replay returns stored status and body.
- Roles (I8, I9, I10, I23, I24): org row lock for membership changes; `memberships` join in every org query; signed lookups.
- State machine (I11, I21): conditional `UPDATE ... WHERE status = <expected>`; cancel cascade in one transaction.
  - Order: `pending→paid` (pay, free create) · `pending→cancelled` (buyer, event cancel) · `pending→expired` (time) · `paid→partially_refunded→refunded` (refund) · `paid|partially_refunded→refunded` (event cancel). Event: `draft→published→cancelled`, `draft→cancelled`. Ticket: `valid→checked_in`, `valid→void`, `checked_in→void` (event cancel only); I21 holds because every state-changing path locks the event row first (FOR SHARE vs cancel FOR UPDATE).
- Webhooks (I13, I14): outbox in the same transaction; `FOR UPDATE SKIP LOCKED` claim with 30 s lease; connect-time IP validation.
- Time (I15), lists (I16), secrets (I17), uploads (I25), error mapping (I20): see domain file.

## 5. Job list
Tier per R clause: **T1** everything except the clauses listed in §6; T2 and T3 clauses are named there. A job takes its highest tier. All jobs: new maker, own branch/worktree, tests in `tests/`, migration number from the reserved range, routes auto-loaded from `api/src/routes/*.ts` (J1 provides the loader, so no shared registration file is edited), constraint names registered in their own `api/src/constraints/<job>.ts`.

| Job | R ids | Tier | Files | Order | File-independent of |
|---|---|---|---|---|---|
| J1-scaffold | R1-R4, R6-R9, R11-R16, R63, R143, R144a (minimum content) | T1 | `package.json`, `package-lock.json`, `tsconfig.json`, `Dockerfile`, `run/docker-compose.yml` (env defaults as `${VAR:-default}`: `ORDER_HOLD_SECONDS:-600`, `WEBHOOK_RETRY_BASE_SECONDS:-2`, `WEBHOOK_ALLOWED_HOSTS:-`, `UV_THREADPOOL_SIZE=4`, test service with `WEBHOOK_ALLOWED_HOSTS=localhost,127.0.0.1`), **repo-root** `docker-compose.yml` (`include: [{path: run/docker-compose.yml}]`; fallback if `include` unsupported: duplicate service definitions with `build.context: run`), repo-root `README.md`, `HARNESS.md`, `DECISIONS.md` (real minimum, not stubs, A40): README = architecture paragraph, `docker compose up`, how to run tests (`docker compose run --build --rm test`), known limitations list; HARNESS.md = setup + file map; DECISIONS.md = every D, A and N row of the decision table with the chosen option and spec line; J1 test `tests/framework.test.ts > root docs exist` (README.md, HARNESS.md, DECISIONS.md non-empty; README contains `docker compose up` and `Known limitations`), `api/src/{server,app,config,db,errors,ids,cursor,validate,hooks,outbox-stub,inventory-stub,constraints}.ts`, `api/src/routes/{_loader,health}.ts`, `api/migrations/000_base.sql`, `tests/{framework,pagination,constraints}.test.ts`, `api/src/jobs/loop.ts` (`runLoop(name, fn, intervalMs)`: try/catch around `fn`, logs, always re-arms, `unref`, stop handle for tests), `tests/helpers/http.ts` (request client, register/login), `tests/helpers/db.ts` (DB reset by `TRUNCATE`, pool); tests add `tests/loop.test.ts` (a throwing `fn` is called again) | 1 | none (first) |
| J2-auth | R18-R28 | T1 | `api/src/auth/*`, `api/src/routes/auth.ts`, `api/migrations/010_auth.sql`, `tests/auth.test.ts`, `tests/secrets.test.ts` | 2 | none |
| J3-orgs | R29-R40 | T1 | `api/src/orgs/access.ts`, `api/src/routes/orgs.ts`, `api/migrations/020_orgs.sql`, `tests/{orgs,members,tenancy}.test.ts` | 3 | none |
| J4-events | R41-R45, R47-R61 | T1 | `api/src/time.ts`, `api/src/inventory.ts`, `api/src/routes/{events,ticket-types,public-events}.ts`, `api/migrations/030_events.sql`, `tests/{events,time}.test.ts` | 4 | J11 |
| J11-webhook-registry | R129-R133, R140-R142 (registration side), outbox emit | T1 | `api/src/webhooks/{ssrf,registry,outbox}.ts`, `api/src/routes/webhooks.ts`, `api/migrations/090_webhooks.sql`, `tests/{webhooks,ssrf}.test.ts`, `api/src/outbox-stub.ts` (J11 replaces the body with `emit`; the exported signature stays) | 4 | J4 |
| J5-orders-create | R64-R77, R91, R92 | T1 | `api/src/orders/{create,idempotency,tickets,expiry}.ts` (`expireDue(tx, ticketTypeIds)`: under the ticket-type lock, `UPDATE orders SET status='expired' WHERE status='pending' AND expires_at <= clock_timestamp() ...`, then `inventory.onInventoryReleased(tx, ids)`, a no-op stub until J8; does not read `waitlist_entries`), `api/src/routes/orders-create.ts`, `api/migrations/040_tickets.sql`, `tests/{orders,idempotency,inventory-race}.test.ts` | 5 | J12 |
| J12-webhook-delivery | R134-R139, R140-R142 (delivery side) | T1 | `api/src/webhooks/{worker,delivery}.ts` (worker uses `api/src/jobs/loop.ts`, does not edit it), `tests/webhook-delivery.test.ts` | 5 | J5 |
| J6-pay-cancel-expiry | R78-R90, R145 (pay/double-pay) | T1 | `api/src/orders/{pay,cancel,read}.ts`, `api/src/jobs/sweeper.ts` (uses `api/src/jobs/loop.ts`, does not edit it), `api/src/routes/orders.ts`, `api/migrations/050_ledger.sql`, `tests/{payments,expiry,state-transitions}.test.ts` | 6 | J9 |
| J9-checkin-attendees-export | R112-R116, R123, R124 | T1 (check-in is C2) | `api/src/routes/{checkin,attendees}.ts`, `api/src/csv-write.ts`, `tests/{checkin,attendees,csv-export}.test.ts` | 6 | J6 |
| J7-refunds-ledger | R93-R103 | T1 | `api/src/refunds.ts`, `api/src/routes/{refunds,ledger}.ts`, `api/migrations/060_refunds.sql`, `tests/{refunds,ledger}.test.ts` | 7 | J10 |
| J10-import-cover | R117-R122, R125-R128 | T1 (import is C2) | `api/src/{multipart,csv-read}.ts`, `api/src/routes/{import,cover}.ts`, `api/migrations/080_covers.sql`, `tests/{import,cover}.test.ts` | 7 | J7 |
| J8-waitlist | R104-R111 | T1 | `api/src/waitlist.ts`, `api/src/routes/waitlist.ts`, `api/migrations/070_waitlist.sql`, `tests/waitlist.test.ts`, `api/src/inventory-stub.ts` (J8 replaces the body with `onInventoryReleased`; signature unchanged) | 8 | none |
| J13-event-cancel | R46, R62 | T1 | `api/src/events-cancel.ts`, `api/src/routes/event-cancel.ts`, `tests/event-cancel.test.ts` | 9 | none |
| J14-perf-indexes | R17 | T2 | `api/migrations/100_indexes.sql`, `tests/perf.test.ts` (seed: 100 events, 10,000 tickets, 5,000 ledger) | 10 | J15 |
| J15-docs | R144b (polish only), BEYOND-SPEC, TRACEABILITY | T3 | `README.md` (root + `run/`), `HARNESS.md`, `DECISIONS.md`, `docs/*` | 11 | J14 |

### G1 revision (arch-review-G1)
- J1: compose env as `${VAR:-default}`; J1 test: `docker compose config` with `ORDER_HOLD_SECONDS=3` exported shows `3`.
- J2: tests X63 `limiter bucket is the lowercased email`; X64 `parallel failures decide atomically, successes not limited`; X65 `block lifts when the window passes`; X66 `unknown emails are limited without enumeration` (tests/auth.test.ts); implement per CAPACITY §2e.
- J5: creates `expireDue`; test `tests/expiry.test.ts` (J5 adds the file, J6 extends it) `expired hold frees units for the next buyer under lock`. J6: sweeper calls `expireDue`; test `sweeper materialises expiry`. J8 (only): `tests/waitlist.test.ts > expired hold feeds waitlist before new buyer` (X67), polls <= 2 s (M9).
- J9: `tests/csv-export.test.ts > neutralises after leading whitespace and in every column` (X61).
- J10 (8): `cover.test.ts` exact limit passes with framing, +1 byte is 413 (X56); `import.test.ts` chunked oversize is 413 (X56); row and byte limits trigger independently (X57); partial import with row numbers from 1 (X58); malformed multipart is 400 (X59, import); same for cover (X59); `cover.test.ts` detection uses full magic bytes only (X60); `import.test.ts` import races with parallel orders, all-or-nothing (X62, no waitlist, J10). J8 adds `tests/waitlist.test.ts > import respects waitlist (X62)`: the J8 maker calls the J10 import route (J10 is merged before J8).
- J11 (3): `ssrf.test.ts` blocks every reserved range and IP encoding (X47); allow-list matches exact hostname ignoring case (X48); `webhooks.test.ts` only subscribed, existing webhooks get jobs (X55). SSRF module: `ssrf.ts` on `net.BlockList`, `check(url, allowList)`.
- J12 (7): `webhook-delivery.test.ts` allow-listed host delivers (X48); delivery-time check covers IP literals (X49); redirect is a failure and never followed (X50); signature verifies over raw body and fails when tampered (X51); retries 5 times with base x 2^(n-1) (X52); 5 s total deadline and async (X53); claim is exclusive and survives restart (X54).
- J13: set-based cascade; test `event-cancel.test.ts > cancel of 2,000 paid orders < 2 s`; test inserts `refund_tickets`; test `event-cancel.test.ts > cancel races with 50 parallel order creates, 20 pays, 10 refunds, 20 check-ins`: 0 responses with 5xx, I1, I4, I21 queries hold afterwards, no pending order or valid ticket on the cancelled event. J1 owns `withTx` (`api/src/db.ts`) with a unit test that a forced 40P01 is retried.
- Breaker: `breaker-tests/webhook-restart.test.ts` (X54), `breaker-tests/login-limit.test.ts` (X64, X65 with 61 s wait).

Parallel pairs (own worktrees, disjoint files and migration ranges): **J4 ∥ J11**, **J5 ∥ J12**, **J6 ∥ J9**, **J7 ∥ J10**. Serial: J1 → J2 → J3, then the pairs in order, then J8 → J13 → J14 → J15. Dependencies: J4 needs J3; J5 needs J4 (orders skeleton and `inventory.ts`); J6, J9, J10 need J5 (tickets); J7 needs J6 (pay, ledger); J8 needs J6 and J7 (release hooks); J13 needs J7, J8, J11. Cross-job seams are two stubs created in J1 and filled later: `outbox-stub` → J11 (`emit(tx, orgId, type, data)`), `inventory-stub` → J8 (`onInventoryReleased(tx, ticketTypeIds)`); J5/J6/J7 call both from the start. Both stubs are listed in the Files of the job that fills them; no other job edits them. Each job adds `tests/helpers/<job-slug>.ts` for its own fixtures (org, event, ticket type, order builders) and never edits `http.ts`/`db.ts` after J1, so parallel pairs stay file-disjoint; J3 adds `tests/helpers/orgs.ts`, J4 `events.ts`, J5 `orders.ts`; later jobs import them read-only.

Estimate: J1-J3 serial 75', four pairs 100', J8 + J13 50', J14 + J15 20' ≈ 245' ≈ 4.1 h of T1/T2/T3 timeboxes before breaker wall time; feature freeze 16:30 leaves ≈ 5.5 h from 11:00. Slack ≈ 1.4 h; J14/J15 are the cut buffer. Each job's job file lists affected existing tests by `grep` on the files it touches (J4+ touch only their own files, so the lists are short).

Known risks to review: (1) J5 and J6 share `api/src/orders/*`; they are serial, not a pair. (2) J1 is large (compose wrapper + helpers); it is T1 and must include the clean-clone check from the repo root. (3) Multipart and CSV parsers are hand-written (N1): both have attack cases X32/X34.

## 6. R ranking (drop first)
1. **T3** (cut first): R144b polish, BEYOND-SPEC prose, TRACEABILITY formatting. R144a (J1 minimum README/HARNESS/DECISIONS) is T1 and never cut.
2. **T2**: R17 tuning (J14; indexes are created with each table anyway), R61/R125-R128 covers, R116 `?q=`, R123 export columns, R130/R132 webhook list/deliveries lists. Cutting covers also drops `event_covers`; `cover_url` stays null.
3. **T1, never cut**: everything else, including R124 (CSV injection), R113 (double check-in), R117-R122 (import), R140-R142 (SSRF), R27 (login limiter).

## Missed owners
refund check order, 400-vs-429 order (400 first), multipart memory 250 MB -> accepted-risk rows in docs/DECISIONS.md; JUDGE-RULES/card wording and R-by-R mapping check -> J15 TRACEABILITY pass + doc-reviewer.

## Missed owners (G1 gate)
C-1..C-5 and M1..M15 are owned as listed in `work/plan-g1-conditions.md`; the planner copies the edits into plan.md, CONTRACT.md, invariants.md and CAPACITY.md in the same run that the orchestrator applies this file.

## Schedule change 14:55 ET (human, twist 2)
Feature freeze moved 16:30 → 17:30 for the twist 2 delta jobs. After 17:30: shortened step 7 (changed areas + invariants), docs (J15 + twist records), G3 before 19:00 (fixed; commits after 19:00 are ignored). Cut order if short: T3, then T2 of the twist plan; never the deadline.


## Twist 2 (Addendum B) — planner pass after G2 (APPROVE WITH CONDITIONS C1-C5)
Base: last R = R172, last job = J21 (grep of docs: no R173+; confirmed). New: R173-R197, I33-I38, D61-D76, X87-X101, migrations 140+. Cards unchanged: C1 roles, C2, C3, C4 (4 of 4). Freeze 17:30; G3 before 19:00. Renumbering (C1): I27-I32 -> I33-I38, D51-D61 -> D61-D71, X68-X82 -> X87-X101. Twist 1 domain rows (I27-I32, D51-D60, X70-X86) are not yet in work/domain/*; scribe merges them before J27. Delta file's old ids are stale; this section wins.

### T2.1 Mapping (R -> invariant / attack)
| R/A | Invariant or T1 item | Card |
|---|---|---|
| R173, R174, R197 | X87b role matrix = X101 (cells: anon 401, non-member 404, uncovered staff 404, owner/covered staff 2xx; no 403 cell); X91 boundaries | C1 |
| R175, R176 | I33, I34, X87, X88, X89, X90 | C2 |
| R177 | idempotency order (check order), X90 | C2 |
| R178, R179, R180 | I36, I38, X92, X93 | T1 |
| R181, R182 | I36, X94 | T1 |
| R183 | X97 (import seat rows), tier T2 (price part in J22) | C4 |
| R184, R185, R186 | I35, X96 | C2/C4 |
| R187 | I35, X95; waitlist seat part X97 | C2 |
| R188 | X97 output columns | T2 |
| R189-R194 | I37, X98, X99, X100 | C1/C2 |
| R195 | X100 webhook no code | T2 |
| R196 | error-code table below | T1 |

### T2.2 Decision table (two options each, order mixed)
| Id | Label | Question | Option 1 | Option 2 |
|---|---|---|---|---|
| D61 | [SPEC] | Promo code uniqueness case | UNIQUE(event_id, code_lc) | UNIQUE(event_id, code) exact |
| D62 | [SPEC] | Paid then refunded order and already_used/cap | still counts | released on refund |
| D63 | [NGẦM] | One-sided window, PATCH ends_at null, raise max | open side, null and raise allowed | both sides required, null rejected |
| D64 | [NGẦM] | Promo on cancelled event; event cancel and redemptions | POST/PATCH 409 event_cancelled, GET ok; cascade releases pending orders' redemption, paid keep it | all redemptions kept |
| D65 | [NGẦM] | Duplicate seat labels at create (case-insensitive) | 400 validation_error | silently de-duplicate |
| D66 | [NGẦM] | Seat map non-published; imported tickets transferable | 404; transferable | 409; not transferable |
| D67 | [SPEC] | Partly eligible order | discount on eligible tickets only, fee and tax on all, one redemption | order rejected invalid_promo_code |
| D68 | [SPEC] | Summary fees_cents / tax_cents | fees = fees of ever-paid orders' tickets minus fees actually refunded (event-cancel void); tax = tax of non-void tickets of ever-paid orders | both = non-void tickets only |
| D69 | [NGẦM] | Amount discount upper bound | up to 2^53-1 (isSafeInteger), per ticket min(v, price) | cap at 100,000,000 |
| D70 | [SPEC] | to_email compare and store | compare case-insensitive, store lower-cased | store as given |
| D71 | [SPEC] | Transfer idempotency | none; repeat by old holder = 404 | idempotent by key |
| D72 | [SPEC] | Order-create check order | 401, 404 event, 400 static, idempotency lookup, invalid_promo_code, sales_closed, already_used, exhausted, sold_out/seat_unavailable | promo 409s after stock |
| D73 | [SPEC] | Same user, cap 1, second order | promo_code_exhausted | promo_code_already_used |
| D74 | [NGẦM] | promo_code input forms | null = absent; trimmed, upper-cased; non-string 400 validation_error; malformed (3 chars, underscore, empty after trim) 400 invalid_promo_code | empty string treated as absent |
| D75 | [NGẦM] | Promo PATCH rules | known non-editable fields, empty PATCH, ends_at <= starts_at all 400 validation_error; unknown names ignored | any extra field 400 |
| D76 | [NGẦM] | Expired-unswept pending order vs seat/promo | counts as released (effective status by expires_at > clock_timestamp()); release materialised under promo/seat locks | only after sweeper |
Notes: the planner's choice per row is recorded in docs/DECISIONS.md by the scribe; D72 follows judge C2 text with D73 = option 2 (spec line 46 literal; arch #11): already_used is checked before exhausted. This differs from the C2 list order (exhausted, then already_used) and is a medium accepted-risk row (M10).

### T2.3 Data model (migrations 140_fees_tax.sql J22, 150_promo.sql J23, 160_seats.sql J24a, 170_transfers.sql J25)
| Table / column | Definition | Constraint -> error |
|---|---|---|
| ticket_types.fee_cents | BIGINT NOT NULL DEFAULT 0 | tt_fee_range CHECK 0..100000000 -> 400 validation_error |
| ticket_types.seated | BOOLEAN NOT NULL DEFAULT false; quantity stays = seat count (remaining = quantity - sold_qty - held, I1 expression; seat rows are for map and holds only) | n/a |
| events.tax_rate_bps | BIGINT NOT NULL DEFAULT 0 | ev_tax_range CHECK 0..2500 -> 400 |
| tickets.price_paid_cents, fee_cents, tax_cents, refunded_cents | BIGINT NOT NULL DEFAULT 0 (refunded_cents NULL until void); backfill price_paid = price_cents, fee 0, tax 0; void rows refunded = old refund share | tk_amounts CHECK >= 0, tk_refunded_le CHECK refunded <= paid+fee+tax -> never surfaced (internal) |
| orders.subtotal_cents, discount_cents, fees_cents, tax_cents | BIGINT NOT NULL DEFAULT 0; backfill subtotal = total, others 0; total = subtotal - discount + fees + tax | ord_total_identity CHECK |
| orders.promo_id | UUID NULL FK promo_codes | n/a |
| promo_codes | id, event_id FK, code, code_lc, discount_type CHECK IN ('percent','amount'), discount_value BIGINT CHECK >=1 (percent <=100 via promo_pct_range), ticket_type_ids UUID[] (empty = all), starts_at, ends_at, CHECK (ends_at > starts_at when both), max_redemptions BIGINT NULL CHECK >=1, redemptions BIGINT NOT NULL DEFAULT 0 CHECK >=0, CHECK (max_redemptions IS NULL OR redemptions <= max_redemptions), active BOOL DEFAULT true, created_at | promo_event_code_lc UNIQUE(event_id, code_lc) -> 409 promo_code_taken; promo_cap_ck -> 409 promo_code_exhausted (backstop, should not fire); promo_window_ck, promo_pct_range -> 400 validation_error |
| promo_redemptions | id, promo_id FK, order_id UNIQUE FK, user_id FK, created_at, released_at NULL | promo_redemptions_live_user UNIQUE(promo_id,user_id) WHERE released_at IS NULL -> 409 promo_code_already_used |
| seats | id, ticket_type_id FK, label, seq BIGINT, status IN ('available','held','sold'), order_id NULL FK, ticket_id NULL | seats_tt_label_lc UNIQUE(ticket_type_id, lower(label)) -> 400 validation_error (create) ; seats_status_ck; seats_tt_seq UNIQUE(ticket_type_id, seq) |
| order_items.seats | TEXT[] NULL (labels as ordered); tickets.seat TEXT NULL | n/a |
| tickets.transfer_count | INT NOT NULL DEFAULT 0 | tk_transfer_ck CHECK 0..3 -> 409 transfer_limit_reached (backstop) |
| indexes | tickets(lower(holder_email)), tickets(code) already UNIQUE, seats(ticket_type_id, seq), promo_redemptions(promo_id) WHERE released_at IS NULL | |
Every new constraint name is added to the constraintCodes map in the same job (B14).

### T2.4 Lock order (all write paths: create, expire, cancel, refund, waitlist promotion)
event row FOR SHARE -> ticket-type rows ascending id -> promo rows ascending id (`SELECT ... ORDER BY id FOR UPDATE`) -> seat rows ascending id (all seat writes under the ticket-type lock) -> orders -> tickets ascending id. Transfer takes only the ticket row lock (plain read of event; judge C5b), so it cannot deadlock with refund/cancel. Test: two promos x two ticket types crossed, parallel create + expire + cancel, 0 x 5xx.

### T2.5 Invariants (I33-I38)
| Id | Invariant | Enforced by | Proving test |
|---|---|---|---|
| I33 | promo redemptions <= max_redemptions; `redemptions` = live holding orders | one `UPDATE promo_codes SET redemptions=redemptions+1 WHERE id=$1 AND active AND (starts_at IS NULL OR starts_at<=clock_timestamp()) AND (ends_at IS NULL OR ends_at>clock_timestamp()) AND (max_redemptions IS NULL OR redemptions<max_redemptions) RETURNING`; on 0 rows re-read once to classify; PATCH max = one conditional UPDATE `WHERE id=$1 AND ($2 IS NULL OR redemptions<=$2)`; CHECKs; release in same transaction as expire/cancel; before checks, under the promo lock, release rows of pending orders with expires_at<=clock_timestamp() (set released_at, redemptions -= n; sweeper and expireDue skip released rows); GET/list compute the effective count the same way | X87 + guard proof (drop conditional UPDATE: test fails), X89 sweeper-off cross-type case |
| I34 | one live redemption per (promo,user) | partial UNIQUE index; 23505 -> 409 promo_code_already_used; pre-check already_used before the cap UPDATE | X88 + guard proof (drop index) |
| I35 | seat held/sold by at most one live order; count(seats held or sold) = sold_qty + held | conditional `UPDATE seats SET status='held', order_id=$o WHERE id = ANY(ids ascending) AND (status='available' OR effective-expired)` with row-count = requested; same transaction as order; effective status uses orders.expires_at > clock_timestamp() in seat map, hold and remaining | X95, X96 + guard proof (drop conditional seat UPDATE), sweeper-off tiny-hold test |
| I36 | total = sum(price_paid+fee+tax); refund.amount_cents = sum(refunded_cents); net = sum over tickets of paid orders of (price_paid+fee+tax - coalesce(refunded_cents,0)); net >= fees_cents + tax_cents | stored at create, void sets refunded_cents in the same transaction; check queries in tests | X92, X94 (refund one fee ticket then cancel event; zero fee; .5 tax) |
| I37 | transfer, check-in and refund on one ticket: exactly one wins | transfer = conditional `UPDATE tickets SET holder_email,code,transfer_count+1 WHERE id=$1 AND status='valid' AND lower(holder_email)=$2 AND transfer_count<3 AND <event published, not started> RETURNING`; on 0 rows diagnostic read: 404 not holder, then ticket_void, ticket_checked_in, transfer_closed, transfer_limit_reached; check-in UPDATE `WHERE code=$1 AND status='valid'` (id+code, 0 rows -> re-look-up by code: none 404, checked_in 409); CHECK transfer_count<=3 | X99 + guard proofs (drop code predicate; drop holder predicate) |
| I38 | tax = (x*bps+5000)/10000 in BIGINT, x = paid+fee; no overflow (max 2e8*2500 = 5e11 < 2^53) | SQL/TS integer math, no floats | X93 |

### T2.6 Attack cases (renumbered; X87 = old X68 ... X101 = old X82)
X87 50 parallel orders same promo, max 5 -> 5 x 201, rest 409 exhausted. X88 20 parallel same-user same-code (different keys) -> 1 x 201, rest 409 already_used; also cap 1 + same user twice -> already_used. X89 release: expire/cancel releases (sweeper off, cross-type), reuse OK; refund and paid-order keep; event cancel releases pending orders only. X90 replay with promo -> same body, +1 redemption only, even after deactivation/exhaustion/seat sold; different code or code-vs-none -> 409 idempotency_conflict; seats order-insensitive and case-insensitive in hash. X91 promo boundaries (3/4/32/33, underscore, mixed-case dup, percent 0/1/100/101, amount 0/1/2^53-1/2^53, ends=starts, foreign tt ids, PATCH known non-editable/empty, lower below used, DELETE 404, one-sided window). X92 math (percent floor, amount > price, mixed lines, bps 0/2500/2501, fee 0/1e8/1e8+1, price 0 + fee not free, 100% + fee). X93 tax half-up .5 cases. X94 total identity; later price/fee/tax change leaves old orders; refund excludes fee, cancel includes fee, sum refunded = amount, summary fees/tax after partial refund; old row read-back after migration. X95 30 overlapping seat orders parallel -> each seat in <=1 order, only 201/409, 0 x 5xx. X96 seat validation (dup in line, dup across merged lines, unknown, case-insensitive, quantity on seated, seats on unseated, both/neither, 0/5001 labels, 11-char, dup labels, PATCH seats/quantity, max_per_order counts seats, 5,000-label create one bulk statement + seat map pagination). X97 seat lifecycle: expiry/cancel/refund free seats, waitlist seat promotion, import seated rows in `errors`, seat map order and 404 on draft, seat in check-in/attendees/export. X98 transfer access (buyer after transfer 404, other 404, staff 404 on holder routes, 401 anonymous on both, long id, bad/same-holder email case variants 400, void/checked-in/started/draft, old code 404, new code works, check order 404 -> 400 -> 409s, void-by-cancel gives ticket_void). X99 transfer races (vs old-code check-in, vs refund, 10 parallel = 1 x 200 rest 404, 4th 409, 0 x 5xx). X100 code leakage (transfer 200 has no code, buyer no code on transferred tickets, old holder /me/tickets empty, webhook no code, owner/staff see new code and seat). X101 promo role matrix (cells in T2.1).

### T2.7 Contract diff (applied by J22 to docs/CONTRACT.md at G2; J27 trims wording only)
New/changed endpoints (11): POST/GET `/api/orgs/{orgId}/events/{eventId}/promo-codes`, PATCH `.../promo-codes/{promoId}` (owner+staff, team scope); GET `/api/events/{id}/ticket-types/{ttId}/seats?cursor&limit` (public, published only else 404, `{items:[{label,status}], next_cursor}` creation order); POST `/api/tickets/{ticketId}/transfer` `{to_email}` -> 200 `{ticket}` (no code); GET `/api/tickets/{ticketId}` (holder only); changed: POST `/api/events/{id}/orders` (+`promo_code`, line `seats`), ticket-type create (`seats` XOR `quantity`, `fee_cents`), PATCH (`fee_cents`; seats/quantity 400 on seated), event create/PATCH (`tax_rate_bps`).
Shapes: promo_code `{id, code (UPPER), discount_type, discount_value, max_redemptions|null, redemptions, ticket_type_ids, starts_at|null, ends_at|null, active, created_at}`. ticket_type adds `fee_cents`, `seated`; seated `remaining` = quantity - sold - held. event adds `tax_rate_bps`. order adds `subtotal_cents, discount_cents, fees_cents, tax_cents, total_cents`; free iff total_cents = 0. ticket adds `seat|null, price_paid_cents, fee_cents, tax_cents, refunded_cents|null, transfer_count, holder_email`; `code` per viewer rule only. Ledger payment entry = total_cents; summary adds `fees_cents`, `tax_cents`; gross = ever-paid totals; refunded = sum refunded_cents of void tickets; net = gross - refunded. Export header `seat` after `ticket_type`. Webhook types + `ticket.transferred` `{ticket (no code), from_email, to_email}`.
Order-create check order (D72): 401, 404 event, 400 static (header, lines, seat labels unknown/duplicate/case, quantity-for-seated, seats-for-unseated, promo_code type/format, foreign tt, max_per_order counting seats), idempotency lookup (hash = event + lines merged by tt + seats lower-cased sorted + promo trimmed upper-cased, null = absent; replay returns stored 201, touches no promo/seat), 400 invalid_promo_code, 409 sales_closed, 409 promo_code_already_used, 409 promo_code_exhausted, 409 sold_out / seat_unavailable. One transaction; failed request stores nothing.
Viewer-aware `serializeTicket(ticket, viewer)`: `code` only to current holder (email, case-insensitive) and org owner/staff (team scope); used by order create/get/pay/refund, /me/orders, /me/tickets, GET ticket, transfer 200, attendees, check-in, webhooks.
Errors added: 400 invalid_promo_code; 409 promo_code_taken, promo_code_exhausted, promo_code_already_used, max_redemptions_below_used, seat_unavailable, transfer_closed, transfer_limit_reached; 409 event_cancelled for promo POST/PATCH on cancelled event (D64). Other 400s = validation_error.
Cascade text: event cancel refunds paid + fee + tax per ticket (stores refunded_cents), cancels pending orders and releases their promo redemption and seats in the same transaction; paid orders keep redemption. Refund (normal) = price_paid + tax per ticket.

### T2.8 Constraint -> code additions
promo_event_code_lc 409 promo_code_taken; promo_redemptions_live_user 409 promo_code_already_used; promo_cap_ck 409 promo_code_exhausted; promo_window_ck/promo_pct_range/tt_fee_range/ev_tax_range 400 validation_error; seats_tt_label_lc 400 validation_error; tk_transfer_ck 409 transfer_limit_reached; ord_total_identity, tk_amounts, tk_refunded_le internal (a failure is a bug; mapped 500 only via safety net, proved unreachable by X92/X94).

### T2.9 Job list (twist 2)
| Job | R ids | Tier | Files | Order | File-independent of |
|---|---|---|---|---|---|
| J22 pricing core + hooks + serializer + CONTRACT diff | R178-R182, R183 price, R196 | T1 | migrations/140, pricing module, orders/refunds/ledger/import/events, serializeTicket, docs/CONTRACT.md | 1 (40' hard) | none |
| J23 promo | R173-R177, R197 | T1 | migrations/150, promo module, expiry/cancel release | 2 after J22 | J24a, J25 except order-create hook |
| J24a seats core (+import reject seated, waitlist seat promotion, waitlist join) | R184-R187 | T1 | migrations/160, seats module | 2 after J22 | J23, J25 |
| J25 transfers | R189-R194 | T1 | migrations/170, tickets routes, check-in UPDATE | start parallel with J22 (see note), merge after J22 | J23, J24a |
| J24b1 seat in check-in/attendees/export | R188 | T2 | attendees, export, check-in serializers | after J24a | J23, J25 |
| J24b2 waitlist tests + remainder of waitlist seat part | R187 waitlist part | T2 | waitlist module | after J24a | |
| J25b webhook ticket.transferred | R195 | T2 | webhooks/outbox | after J25 | |
| J27 docs | all | T2 | docs/ only | after freeze | |
Note (arch #7, blocking, accepted): import rejects seated rows and waitlist promotion of seated types move into J24a (otherwise cutting J24b leaves seatless tickets breaking I35). J24b2 keeps the extra waitlist tests only; J24b1 keeps output columns.
J25 parallel with J22: YES for the route module, migration 170, conditional UPDATEs and tests (no pricing logic). It rebases on J22 for `serializeTicket` and merges after J22 (merge order J22, J23, J24a, J25). Hard rule: J25 touches refund paths only for `status` conditional; rebase conflict risk accepted.
Cut order: J25b, J24b2, J27 trim, J24b1. Never J22, J23, J24a, J25; never an I33-I38 guard or role-matrix row.
16:45 rule: any job not merged at 16:45 is cut to its T1 core (J22: fee/tax/total/refund; J23: create + cap + once-per-user + release; J24a: create, map, hold/release, seat_unavailable; J25: transfer + code swap + old-code 404); rest parked as accepted-risk rows in TWIST-LOG and DECISIONS. Orchestrator checks 16:45 and 17:30. J22 over 45' -> split refunds/ledger as J22b (merges before J25).

## Missed owners (G2 twist 2)
M1 schedule -> orchestrator 16:45/17:30 check. M2 usage U0 + token-proxy row before J22 -> orchestrator + scribe. M3 5,000-label create, body size, seat page cap -> J24a test (X96) + step 7. M4 BIGINT overflow -> J22 X92/X93. M5 webhook serializer no code, transfer_count in responses, lead-scoped hooks -> J25b (or accepted risk). M6 promo list pagination cap, cursor scope, team 404 not empty -> J23 X101. M7 twist 1 missed rows -> scribe before G3. M8 503/lock-timeout paths -> J23, J24a, J25 one test each. M9 affected old tests -> each maker runs the grep in its job file. M10 accepted-risk rows D62, D68, D73, transfer no-code, invalid_promo_code before sales_closed -> scribe, DECISIONS.

## Schedule change 17:05 ET (human, second)
Feature freeze moved 17:30 → 18:15. Until 18:15 only fix-sized jobs, and only for a real problem found by the G3 rerun. After 18:15 docs and checks only. 19:00 submit deadline is fixed: tag submission, push and cleanup finish before 19:00.
