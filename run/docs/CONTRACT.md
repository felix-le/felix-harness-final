# Contract (DRAFT for G1)

Approved at G1 (and G2 for twist changes). Source of truth for maker and breaker tests. The spec (`work/spec.md`) wins over everything here; line refs are spec lines.

## 0. Global conventions

**Error body (every non-2xx):** `{"error":{"code":"<code>","message":"<text>"}}` (spec :48-52, nested shape; the harness template's flat shape is NOT used). Messages are fixed strings, never echo secrets or raw input.

**Statuses and codes (exactly the spec list, :54-81).** Reachable codes only. Three safety-net codes exist outside the spec list and must be unreachable in tests: `500 internal`, `503 service_unavailable` (pool exhausted / lock timeout / DB down), and no other. Unknown route or wrong method -> `404 not_found`.

**Check order (spec :67), final:** `401` -> `413` (body over limit, framework level) -> `404` -> `403` -> `400` -> `409` (-> `402` last, pay only).
**Order create check order (N15 decided, single source; same as :106):** `401` -> `404` event -> `400` static validation -> idempotency lookup (replay original 201 / `409 idempotency_conflict`) -> `400 invalid_promo_code` -> `409 sales_closed` -> `409 promo_code_already_used` -> `409 promo_code_exhausted` -> `409 sold_out` / `409 seat_unavailable` (full text in Orders, payments). **Pay check order (D21, X20):** `401` -> `404` -> `403` -> `400 invalid_card` -> `409 invalid_order_state` -> `402 payment_declined`.
**Expiry first:** order create, waitlist join and import call `expireDue(tx, ticketTypeIds)` under the ticket-type lock first; after J8, public `remaining` is 0 while the waitlist is non-empty as a consequence of I12 (release and promotion run in one transaction); the public query never joins `waitlist_entries`.
- 401: auth runs in a global `onRequest` hook for every route marked `auth` (before body read). Public routes ignore any `Authorization` header (A11).
- 404: path resource missing, **or** not visible to caller (non-member of org, cross-tenant, draft/cancelled on public routes).
- 403: member lacks the role (owner-only action as staff); buyer-only order action by an owner/staff of the order's org who is not the buyer.
- 400: body / query / header validation. Body validation runs **inside the handler after 404 and 403**, never as a framework pre-validation. Malformed JSON, wrong Content-Type, wrong types, huge strings, NUL bytes all -> `400 validation_error` at that point (A3, A5).
- 409: state conflicts (incl. `idempotency_conflict`, `sold_out`, `sales_closed`).
- Oversize body: `413 payload_too_large`, but a missing token on an authed route is `401` first (auth hook is registered before the oversize hook).

**IDs (R6, A1).** Opaque strings `<prefix>_<22 chars base64url>` from `crypto.randomBytes(16)`, prefixes `usr org evt tt ord tkt ref led whk dlv wl prm`. **Malformed id and missing id are the same status: `404 not_found`**, for any string up to 65,536 chars (spec :67 puts 404 before 400, and ids are opaque so no format can be "invalid"). Malformed ids never reach SQL. Headers up to 70,000 B are accepted (`http.maxHeaderSize`); X18 uses 65,000 chars.

**Pagination (R11-R13).** Every list: `?limit=` (integer string `1..`; default 50; `>100` -> 100; `<1`, non-integer, empty, repeated -> `400 validation_error`), `?cursor=` (opaque; HMAC-signed `{seq, scope}`; not issued by this server, tampered, or issued for another list/filter -> `400 validation_error`). Body `{"items":[...],"next_cursor":"..."|null}`, oldest first by `seq` (insert order). `next_cursor` is null when fewer than `limit+1` rows exist.

**Time (R5).** Responses: UTC ISO 8601 with milliseconds and `Z` (`2027-03-14T14:00:00.000Z`). Money: integer cents, JSON numbers (never floats, max 2^53-1; DB `BIGINT`).

**Auth.** `Authorization: Bearer <opaque token>`, 256-bit random, stored as SHA-256 in `sessions`, 24 h life, revoked on logout. Missing / malformed / unknown / expired / revoked -> `401 unauthenticated`.

**Request bodies.** JSON (`application/json`) except the two multipart routes. Unknown body fields ignored, never stored. Max JSON body 128 KiB (`413 payload_too_large`). Upload routes have their own limits (see Cover, Import).

**Response headers (all):** `X-Content-Type-Options: nosniff`; JSON responses `Cache-Control: no-store`.

**Logging.** Never log bodies, `Authorization`, card numbers, secrets (pino redact list in config).

## 1. Object shapes (fields exactly as listed)

| Object | Fields |
|---|---|
| user | `id, email, name, created_at` |
| org | `id, name, slug, created_at` (`GET /orgs` items add `role`) |
| member item | `{user, role}` |
| team | `id, org_id, name, parent_team_id (null for a root), created_at` |
| team member item | `{user, role}` (`role` lead\|member); POST returns `{team_id, user, role}` |
| event | `id, org_id, title, description, timezone, starts_at_local, ends_at_local, starts_at, ends_at, status, cover_url (null|"/api/events/{id}/cover"), team_id (null|team id), tax_rate_bps, created_at, updated_at`; local times `YYYY-MM-DDTHH:mm` (`:ss` only if seconds != 0) |
| ticket_type | `id, event_id, name, price_cents, fee_cents, quantity, max_per_order, sales_start, sales_end, seated, remaining, created_at` (`sales_*` null when omitted; for a seated type `quantity` = seat count and `remaining` = quantity - sold - held, i.e. the available seats) |
| order | `id, event_id, user_id, status, subtotal_cents, discount_cents, fees_cents, tax_cents, total_cents, items:[{ticket_type_id, quantity, unit_price_cents, seats?}], expires_at, card_last4 (null|"4242"), created_at, paid_at (null|ts)`. `status` is the **effective** status (pending past `expires_at` reads as `expired`); `items[].seats` (labels as created, request order) only on a seated line; `total_cents = subtotal - discount + fees + tax` |
| ticket | `id, order_id (null for comp), event_id, ticket_type_id, ticket_type_name, holder_email, holder_name, seat (null|label), code (viewer rule, see Transfers), status, price_cents, price_paid_cents, fee_cents, tax_cents, refunded_cents (null until void), transfer_count (0..3), checked_in_at (null|ts), created_at` |
| promo_code | `id, code (upper-cased), discount_type (percent\|amount), discount_value, max_redemptions (null|int), redemptions, ticket_type_ids (empty = all types), starts_at (null|ts), ends_at (null|ts), active, created_at`; wrapped as `{promo_code}` on create/PATCH |
| seat item | `{label, status}` (status `available\|held\|sold`) |
| refund | `id, order_id, amount_cents, ticket_ids, created_at` |
| ledger entry | `id, order_id, type, amount_cents, created_at` |
| webhook | `id, url, events, created_at` (+ `secret` only in the 201 create response) |
| delivery | `id, webhook_id, event_id, type, attempt, status_code (null|int), created_at` |

## 2. Endpoints

Legend: auth `-` public, `U` any user, `M` member, `O` owner, `S` owner or staff (a non-member is always 404), `V` an `S` caller who must also cover the event (see Event visibility), `OL` owner or a lead of the event (see Leads). "404" lists the lookup that fails; 403 only where stated.

### Auth, me

| Method path | Auth | Request | Success | Errors |
|---|---|---|---|---|
| GET /api/health | - | - | 200 `{"status":"ok"}` | - |
| POST /api/auth/register | - | `email` (<=254, valid), `password` (10..1024 chars), `name` (1..200) | 201 `{user, token}` | 400 validation_error; 409 email_taken (case-insensitive) |
| POST /api/auth/login | - | `email`, `password` | 200 `{user, token}` | 400 validation_error; 401 unauthenticated (same message for unknown email and wrong password); 429 rate_limited (>10 failures for that lowercased email in 60 s, even with right password) |
| POST /api/auth/logout | U | - | 204 | 401 |
| GET /api/me | U | - | 200 `{user}` | 401 |

### Orgs, members

| Method path | Auth | Request | Success | Errors |
|---|---|---|---|---|
| POST /api/orgs | U | `name` (1..200), `slug` (`^[a-z0-9-]{3,40}$`) | 201 `{org}`; creator = owner | 400; 409 slug_taken |
| GET /api/orgs | U | - | 200 list of org+`role` (callers' memberships) | 400 (limit/cursor) |
| GET /api/orgs/{orgId} | M | - | 200 `{org}` | 404 |
| GET /api/orgs/{orgId}/members | M | - | 200 list `{user, role}` | 404; 400 |
| POST /api/orgs/{orgId}/members | O | `email`, `role` (`owner`\|`staff`) | 201 `{user, role}` | 404 org / unknown user email; 403 staff; 400; 409 already_member |
| PATCH /api/orgs/{orgId}/members/{userId} | O | `role` | 200 `{user, role}` | 404 org / target not member; 403; 400; 409 last_owner |
| DELETE /api/orgs/{orgId}/members/{userId} | O | - | 204 (hard delete; an owner may remove self) | 404; 403; 409 last_owner |

### Teams (twist 1, J16)

Auth: `M` any org member; `O` owner; `L` owner or lead (see rules). Depth: root = level 1, max 5.

| Method path | Auth | Request | Success | Errors |
|---|---|---|---|---|
| POST /api/orgs/{orgId}/teams | O root; O or lead of the parent or of an ancestor for a child | `name` (1..200), `parent_team_id?` | 201 `{team}` | 404 org / parent (callers with a manage right somewhere); 403; 400 team_too_deep |
| GET /api/orgs/{orgId}/teams | M | - | 200 list of team | 404; 400 |
| PATCH /api/orgs/{orgId}/teams/{teamId} | O | `name?`, `parent_team_id?` (null = root), at least one | 200 `{team}` | 404 org / team / parent; 403; 400 validation_error, team_cycle, team_too_deep |
| DELETE /api/orgs/{orgId}/teams/{teamId} | O | - | 204 (memberships removed) | 404; 403; 409 team_not_empty (child team or event) |
| GET .../teams/{teamId}/members | M | - | 200 list `{user, role}` | 404; 400 |
| POST .../teams/{teamId}/members | O, or lead of the team or an ancestor | `user_id`, `role` (`lead`\|`member`) | 201 `{team_id, user, role}` | 404 org / team / user not an org member; 403; 400; 409 already_member (any role) |
| DELETE .../teams/{teamId}/members/{userId} | same as add | - | 204 | 404 org / team / user not in the team; 403 |

Check order (one rule): 401 -> org 404 -> team 404 -> manage-right 403 -> body 400 -> body `user_id` / `parent_team_id` 404 -> first-team / subtree 403 -> cycle 400 -> depth 400 -> 409. A caller with no manage right gets 403 even for an unknown `user_id`; POST with no manage right anywhere gets 403 for an unknown `parent_team_id`, a manager gets 404 (M4). A lead adds a user only if the user is in a team inside the union of the subtrees of all teams the lead leads (D53); only an owner adds a user to their first team or removes one from their last team (lead: 403, self-removal included). Deleting an org member deletes that user's team rows. Events carry `team_id` (see Event visibility). POST teams with `parent_team_id` explicitly `null` is a root team and owner-only. Errors: 400 `team_too_deep`, `team_cycle`; 409 `team_not_empty`, `already_member`.

### Events, ticket types

| Method path | Auth | Request | Success | Errors |
|---|---|---|---|---|
| POST /api/orgs/{orgId}/events | S | `team_id?` (null = no team), `title` (1..200), `description` (0..5000, default ""), `timezone` (IANA), `starts_at_local`, `ends_at_local` (`YYYY-MM-DDTHH:mm[:ss]`, no offset), `tax_rate_bps?` (0..2500, default 0) | 201 `{event}` status draft | 404 org / `team_id` of another org or unknown team; 403 `team_id` the caller does not cover; 400 validation_error / invalid_local_time (DST gap) / ends<=starts |
| GET /api/orgs/{orgId}/events | M | - | 200 list, all statuses, only events the caller covers | 404; 400 |
| GET /api/orgs/{orgId}/events/{eventId} | M | - | 200 `{event, ticket_types}` | 404 (incl. uncovered event for restricted staff) |
| PATCH /api/orgs/{orgId}/events/{eventId} | V | any create field, incl. `team_id` (rules in Event visibility; same value = no-op 200) | 200 `{event}` | 404 (incl. invisible, `team_id` of another org or unknown); 403 team change not allowed; 400 (re-validated against stored other value and tz); 409 event_cancelled |
| POST .../events/{eventId}/publish | V | - | 200 `{event}` (already published: 200, no change) | 404; 409 event_cancelled, no_ticket_types |
| POST .../events/{eventId}/cancel | O | - | 200 `{event}` (cascade, see Event cancel); owner-only, a lead gets 403 | 404 (invisible first); 403 staff or lead; 409 event_cancelled |
| POST .../events/{eventId}/ticket-types | V | `name` (1..200), `price_cents` 0..100000000, `fee_cents?` 0..100000000 (default 0), exactly one of `quantity` 1..1000000 or `seats` (1..5000 labels, each 1..10 chars of `A-Za-z0-9-`, unique ignoring case; both or neither = 400), `max_per_order` 1..1000 (default 10), `sales_start?`, `sales_end?` (UTC ISO with Z or offset; stored UTC; start<end) | 201 `{ticket_type}` | 404; 400; 409 event_cancelled |
| PATCH .../ticket-types/{ttId} | V | any create field | 200 `{ticket_type}` | 404; 400 (also `seats`, or `quantity`, on a seated type); 409 event_cancelled, quantity_below_sold |
| GET /api/events | - | `?org=<slug>` | 200 list of published events (with `team_id`) (unknown slug -> empty list) | 400 (limit/cursor) |
| GET /api/events/{eventId} | - | - | 200 `{event, ticket_types}` | 404 (draft, cancelled, unknown) |

DST rules: gap -> 400 `invalid_local_time`; fold -> earlier occurrence. Sales close at `min(sales_end, starts_at)`; `starts_at` check is inclusive (`now >= starts_at` is closed).

### Orders, payments

| Method path | Auth | Request | Success | Errors |
|---|---|---|---|---|
| POST /api/events/{eventId}/orders | U | header `Idempotency-Key` (1..255, 0x20-0x7E), `items:[{ticket_type_id, quantity (int>=1) XOR seats (1..5000 labels)}]` (1..100 lines), `promo_code?` (string or null) | 201 `{order, tickets}`; pending has `tickets: []`; free order is `paid` with tickets, `expires_at` set, no ledger | 404 event (draft/cancelled/unknown); 400 validation_error (bad key, bad items, tt not of this event, quantity on a seated line, seats on an unseated line, unknown or duplicate seat, non-string `promo_code`), max_per_order_exceeded (seats count), invalid_promo_code; 409 idempotency_conflict, sales_closed, promo_code_already_used, promo_code_exhausted, sold_out, seat_unavailable |
| POST /api/orders/{orderId}/pay | U (buyer) | `card_number` (string) | 200 `{order, tickets}` | 404 (not buyer and not org member); 403 (org owner/staff, not buyer); 400 invalid_card (anything but the 2 test cards); 409 invalid_order_state (not pending or past `expires_at`); 402 payment_declined (`4000000000000002`, order stays pending) Order of checks: 404 -> 403 -> 400 -> 409 -> 402 (see :12). |
| POST /api/orders/{orderId}/cancel | U (buyer) | - | 200 `{order}` | 404; 403 as above; 409 invalid_order_state |
| GET /api/orders/{orderId} | U | - | 200 `{order, tickets}` buyer, or owner/staff of event's org who covers the event | 404 (not buyer and event not covered: same body as unknown id) |
| GET /api/me/orders | U | - | 200 list of orders | 400 |
| GET /api/me/tickets | U | - | 200 list of tickets with `lower(holder_email)=lower(caller email)` (current holder, follows transfers), all statuses | 400 |
| GET /api/orgs/{orgId}/orders | S | - | 200 list of orders for org's events the caller covers | 404; 400 |

Check-order for create (single source, D72): 401 -> 404 event -> 400 static (header, items, tt of other event, quantity-for-seated, seats-for-unseated, unknown or duplicate seat label, `promo_code` not a string, max_per_order counting seats) -> idempotency lookup (replay 201 original / 409 conflict; a replay wins even if the code was since deactivated or exhausted or the seat is now taken, and touches no promo or seat) -> 400 `invalid_promo_code` -> 409 `sales_closed` -> 409 `promo_code_already_used` -> 409 `promo_code_exhausted` -> 409 `sold_out` / `seat_unavailable`. All state checks and writes run in one transaction; a failed request stores nothing and holds no seat or redemption. Idempotency: key unique per `(user, scope)`; body identity = event id + lines merged by ticket_type_id and sorted + seats (lower-cased, sorted) + `promo_code` (trimmed, upper-cased; null or absent = none), so a different code, or code versus none, is 409 `idempotency_conflict`; a failed request (any non-201) stores nothing; replay returns the stored status+body; keys kept 24 h (cleanup at 48 h).

### Refunds, ledger, waitlist

| Method path | Auth | Request | Success | Errors |
|---|---|---|---|---|
| POST /api/orgs/{orgId}/orders/{orderId}/refunds | OL (lead of the order's event) | header `Idempotency-Key`; `ticket_ids` (1..1000 distinct after dedupe) | 201 `{refund, order}` | 404 org / order not in org / event not visible to caller; 403 staff or lead of another event; 400 validation_error (bad key, empty), ticket not of this order (or unknown id); 409 idempotency_conflict, invalid_order_state, already_refunded, ticket_checked_in |
| GET /api/orgs/{orgId}/ledger | O, or lead (entries of led events only) | - | 200 `{items, next_cursor, summary:{gross_cents, refunded_cents, net_cents, fees_cents, tax_cents}}`; `summary` covers the same entries in the same snapshot; lead of no events: 200 empty, zeros | 404; 403 non-lead staff; 400 |
| POST /api/events/{eventId}/ticket-types/{ttId}/waitlist | U | - | 201 `{position}` | 404 (event not published/unknown, tt not of event); 409 sales_closed (event started), not_sold_out, already_on_waitlist |
| DELETE /api/events/{eventId}/ticket-types/{ttId}/waitlist | U | - | 204 | 404 (event/tt unknown or not on list) |
| GET /api/events/{eventId}/ticket-types/{ttId}/waitlist/me | U | - | 200 `{position}` | 404 |

Refund order of checks: ticket ids belong to the order (400) -> order status paid|partially_refunded (409 invalid_order_state) -> per ticket in request order: void -> 409 already_refunded, checked_in -> 409 ticket_checked_in. All-or-nothing. A refund of a free order writes a ledger `refund` entry of 0.

### Check-in, attendees, CSV, cover

| Method path | Auth | Request | Success | Errors |
|---|---|---|---|---|
| POST /api/orgs/{orgId}/events/{eventId}/check-in | V | `code` (string 1..128) | 200 `{ticket}` (with `seat`) | 404 org/event/unknown code (a pre-transfer code is unknown)/code of another event; 400; 409 already_checked_in, ticket_void |
| GET .../events/{eventId}/attendees | V | `?q=` (<=200 chars) | 200 list of tickets (all statuses) | 404; 400 |
| POST .../events/{eventId}/attendees/import | V | multipart `file` (<=1,048,576 bytes, <=1,000 data rows, UTF-8, header `email,name,ticket_type`) | 200 `{imported, errors:[{row, reason}]}` (imported tickets cost 0; a row for a seated type is invalid, reason `seated_ticket_type`) | 404; 400 (not multipart, no file, bad UTF-8, bad header); 413 payload_too_large; 409 sold_out (nothing created), event_cancelled |
| GET .../events/{eventId}/attendees.csv | V | - | 200 `text/csv; charset=utf-8`, header `ticket_id,email,name,ticket_type,seat,status,checked_in_at` (`seat` empty for unseated; email is the current holder), every cell whose first non-whitespace char is one of `= + - @ TAB CR` prefixed with `'`, RFC 4180 quoting, `Content-Disposition: attachment` | 404 |
| PUT .../events/{eventId}/cover | V | multipart `file` (PNG/JPEG by magic bytes, <=5,242,880 bytes) | 200 `{cover_url}` | 404; 400 unsupported_media_type, validation_error (no file); 413 payload_too_large |
| GET /api/events/{eventId}/cover | - | - | 200 image bytes, sniffed `Content-Type` (`image/png`\|`image/jpeg`), `nosniff`, `Content-Security-Policy: default-src 'none'` | 404 (unknown, draft, cancelled, no cover) |

### Webhooks

| Method path | Auth | Request | Success | Errors |
|---|---|---|---|---|
| POST /api/orgs/{orgId}/webhooks | O or any lead | `url` (<=2048, http/https, no userinfo), `events` (1..50 names, each one of the 6 types, deduped) | 201 `{webhook, secret}` | 404; 403; 400 (scheme, blocked address unless host in `WEBHOOK_ALLOWED_HOSTS`, bad events) |
| GET /api/orgs/{orgId}/webhooks | O (all), lead (own only) | - | 200 list, no secrets | 404; 403; 400 |
| DELETE /api/orgs/{orgId}/webhooks/{webhookId} | O (any), lead (own only) | - | 204 (hard delete; pending deliveries dropped) | 404 (incl. another lead's id); 403 non-lead staff |
| GET .../webhooks/{webhookId}/deliveries | O (any), lead (own only; others' 404) | - | 200 list of attempts, oldest first | 404; 403; 400 |

Delivery: `POST` JSON `{"id","type","created_at","data"}`; headers `X-Gatehouse-Timestamp` (Unix s), `X-Gatehouse-Signature: sha256=<hex HMAC-SHA256(secret, ts + "." + raw_body)>`; `data` shapes: `order.paid` `{order, tickets}`; `order.refunded` `{order, refund}`; `ticket.checked_in` `{ticket}`; `waitlist.promoted` `{order}`; `event.cancelled` `{event}`; `ticket.transferred` `{ticket, from_email, to_email}` (both emails lower-cased; `from_email` is the old holder); tickets in webhooks have `code` removed. 5 s timeout, no redirects followed, non-2xx/redirect/timeout = failure, 5 attempts, wait `BASE * 2^(attempt-1)` s after each failed attempt.

Webhook ownership: a webhook created by an owner has scope `org` and receives every event as before. One created by a lead has scope `lead`: at fire time it gets a delivery job only if its creator is still an org member and leads the event (applied on every path that writes delivery jobs, incl. the cancel cascade; a NULL creator receives nothing; queued jobs are not re-filtered). A lead removed from his team keeps his webhooks, which receive nothing until he leads events again. Webhook object shape is unchanged.

### Event visibility and leads (twist 1, Addendum A)
A team's subtree is the team plus its descendants. A user **covers** an event if it has no team or its team is in the subtree of a team the user belongs to; a user **leads** an event if its team is in the subtree of a team where he is lead (never for an event without a team). Restricted = org staff in at least one team; owners and staff in no team see everything; access never flows up or sideways. Buyers, public routes, `/me/*`, waitlist and a buyer's own orders and tickets are unaffected.

**404-first rule:** on every route that takes an event or something inside it (the 15 event-scoped routes: event get, patch, publish, cancel, ticket-types create and patch, attendees, attendees.csv, import, cover PUT, check-in, staff order read, order cancel / pay as non-buyer, refunds, and the filtered lists), a restricted caller on an uncovered event gets `404 not_found` with the same body as an unknown id, after the org-membership 404 and before any 403, 400 or 409. Events, orders, attendees, ledger and CSV are filtered by the same rule; list cursors are scoped to the caller kind, so a replayed owner cursor is `400` for a restricted caller.

`team_id`: on create a team of another org or unknown is 404; owner and unrestricted staff may set any team or null; restricted staff only null or a team they cover, otherwise 403 (an uncovered team of their own org is 403). Changing to a different value needs the owner role, or leading both the current and the new team (leading via an ancestor lead role counts); a lead can never set null, and only an owner changes an event that has no team. Other visible staff get 403, invisible 404. The same value is a no-op 200. Refunds: owner, or lead of the order's event. Event cancel stays owner-only.

### Event cancel cascade (one transaction)
Event -> `cancelled`; every non-void ticket -> `void` (checked-in too, comp too); each order with `total_cents>0` and voided tickets: one `refund` row (reason `event_cancelled`) + one ledger `refund` entry = sum of voided `price_paid + fee + tax` (stored as `refunded_cents` on each ticket in the same transaction) + order -> `refunded` + `order.refunded` outbox row; free paid orders: tickets void, order -> `refunded`, no ledger, no webhook; pending orders -> `cancelled`; waitlist entries of the event deleted; `sold_qty` recomputed; `event.cancelled` outbox row last. The cascade inserts `refund_tickets` for every voided ticket of an order with `total_cents>0` under the `event_cancelled` refund row; set-based statements, constant statement count.

### Promo codes (twist 2, J23)

Auth `V` (owner, or staff covering the event). Every org member is owner or staff, so there is no 403 cell: anonymous 401, non-member and uncovered staff 404 (same body as an unknown id), owner and covered staff succeed.

| Method path | Auth | Request | Success | Errors |
|---|---|---|---|---|
| POST /api/orgs/{orgId}/events/{eventId}/promo-codes | V | `code` (4..32 of `A-Za-z0-9-`, stored upper-cased), `discount_type` (`percent` value 1..100 \| `amount` value 1..2^53-1), `discount_value`, `max_redemptions?` (>=1 or null), `ticket_type_ids?` (types of this event; empty/omitted = all), `starts_at?`, `ends_at?` (UTC ISO; starts < ends), `active?` (default true) | 201 `{promo_code}` (`redemptions` 0) | 404; 400 validation_error (bad code, value, foreign ticket type, window); 409 promo_code_taken (case-insensitive, per event), event_cancelled |
| GET .../promo-codes | V | `?limit&cursor` | 200 list of promo_code, creation order | 404 (uncovered event is 404, never an empty list); 400 |
| PATCH .../promo-codes/{promoId} | V | `max_redemptions?` (int or null), `ends_at?` (ts or null), `active?`; at least one | 200 `{promo_code}` | 404; 400 validation_error (any other known field, empty body, `ends_at` <= `starts_at`); 409 max_redemptions_below_used, event_cancelled |

There is no DELETE (unknown method = 404). `redemptions` = live holding orders: a pending order past `expires_at`, a cancelled and an expired order do not count (D76). A one-sided window is open on the missing side (D63). Order create with a promo: the code is trimmed and upper-cased; unknown, inactive, outside its window, or covering none of the ordered types = 400 `invalid_promo_code`; a malformed code (not 4..32 of `A-Za-z0-9-`) is also `invalid_promo_code`; `null` = no code. One redemption per order, taken at create; the cap and once-per-user hold under parallel orders. A redemption is released when its pending order expires or is cancelled, and for pending orders at event cancel; never on refund and never for a paid order (a paid-then-refunded order still blocks reuse, D62). Waitlist promotions use no promo. `promo_code_already_used` (same user, a live redemption) is checked before `promo_code_exhausted` (D73).

### Seats (twist 2, J24a, J24b)

| Method path | Auth | Request | Success | Errors |
|---|---|---|---|---|
| GET /api/events/{eventId}/ticket-types/{ttId}/seats | - | `?limit&cursor` | 200 `{items:[{label, status}], next_cursor}` in creation order; `status` `available\|held\|sold` | 404 (event not published, unknown, tt of another event, or tt not seated); 400 (limit/cursor) |

A held seat of a pending order past `expires_at` reads `available` and may be taken at once (D76). A seated line orders `seats: [labels]` (matched ignoring case, stored as created): `quantity` on a seated type, `seats` on an unseated type, an unknown label, or the same seat twice (also across merged lines) is 400 validation_error; an unavailable seat is 409 `seat_unavailable` and nothing is held. Tickets carry `seat` (null if unseated). Seats are freed on expiry, cancel, refund (a refunded ticket's seat) and event cancel. A waitlist promotion on a seated type gives the first waiter a pending order for the lowest available seat. Check-in, attendee list and CSV show the seat.

### Tickets, transfers (twist 2, J25)

| Method path | Auth | Request | Success | Errors |
|---|---|---|---|---|
| GET /api/tickets/{ticketId} | U (current holder) | - | 200 `{ticket}` (with `code`) | 404 (unknown, malformed, or caller is not the holder: the earlier buyer, an org owner or staff all get 404) |
| POST /api/tickets/{ticketId}/transfer | U (current holder) | `to_email` (trimmed, valid, <=254, not the holder's own, compared ignoring case) | 200 `{ticket}` without `code` | 404 not holder / unknown; 400 validation_error (bad or same-as-holder `to_email`); 409 ticket_void, ticket_checked_in, transfer_closed (event not published or already started), transfer_limit_reached (4th transfer) |

Check order: 401 -> 404 (not the holder) -> 400 -> 409 in the order listed. Holder = `lower(holder_email)` equals the caller's email. A transfer sets `holder_email` (stored lower-cased, D70) to `to_email`, issues a new `code`, adds 1 to `transfer_count` (starts 0, max 3), and keeps id, order, seat and amounts. The old code is unknown at once (check-in 404). No idempotency: a repeat by the old holder is 404 (D71). Transfer, check-in and refund race on the ticket row; exactly one wins and the loser gets its stated 409/404. Complimentary (imported) tickets can be transferred. **Code visibility (viewer rule):** `code` is returned only to the current holder and to org owner/staff of the event (team scope as Event visibility); the buyer of a transferred ticket sees the ticket in `GET /orders/{id}` and `/me/orders` with `holder_email` but no `code`, and `/me/tickets` follows the current holder. This applies to order create/get/pay/refund, `/me/*`, attendee list, check-in and the transfer response itself. A refund goes to the order buyer, and the refunded ticket is void for the new holder.

### Fees, tax, pricing (twist 2, Addendum B, J22)
- ticket_type adds `fee_cents` (0..100000000, default 0, create and PATCH, 400 outside); event adds `tax_rate_bps` (0..2500, default 0, create and PATCH, 400 outside). Integers only.
- Per ticket at order create: `price_paid = price - discount` (discount 0 until promo codes), `fee = fee_cents`, `tax = floor(((price_paid + fee) * tax_rate_bps + 5000) / 10000)` (half up). Amounts are frozen on the order and copied to the tickets at payment; later price, fee or tax changes never touch existing orders.
- order adds `subtotal_cents` (sum of list prices), `discount_cents`, `fees_cents`, `tax_cents`; `total_cents = subtotal - discount + fees + tax`. An order is free (status `paid` at once, tickets issued, no ledger entry) iff `total_cents = 0`; price 0 with a fee is not free.
- ticket adds `price_paid_cents`, `fee_cents`, `tax_cents`, `refunded_cents` (null until void). `price_cents` stays the list price. Imported tickets cost 0.
- Refund of a ticket = `price_paid + tax` (the fee is kept); event cancel refunds `price_paid + fee + tax`. `refunded_cents` is written in the same UPDATE as the void; `refund.amount_cents` = sum of `refunded_cents` of its tickets (I36).
- Ledger: payment entry = `total_cents`. Summary adds `fees_cents` (fees of tickets of ever-paid orders minus fees actually refunded) and `tax_cents` (tax of tickets of ever-paid orders that are not void); `net_cents = gross - refunded`.
- Order-create check order (D72, judge C2): 401 -> 404 event -> 400 static validation -> idempotency lookup (replay wins) -> 400 `invalid_promo_code` -> 409 `sales_closed` -> 409 `promo_code_already_used` -> 409 `promo_code_exhausted` -> 409 `sold_out` / `seat_unavailable`; one transaction, a failed request stores nothing. J22 ships the two no-op hooks (`resolvePromo`, `reserveSeats`) at this position.
- `serializeTicket(ticket, viewer)` is the single ticket serializer; since J25 `code` goes only to the current holder and to org owner/staff (see Transfers).
- Promo discount (J23): per eligible ticket `percent` = floor(price * value / 100), `amount` = min(value, price); fee and tax apply to every ticket; `discount_cents` sums the ticket discounts.
- Twist 2 error codes (all in the standard error body; contended conflicts are 409/404, never 5xx): 400 `invalid_promo_code`; 409 `promo_code_taken`, `promo_code_exhausted`, `promo_code_already_used`, `max_redemptions_below_used`, `seat_unavailable`, `transfer_closed`, `transfer_limit_reached`, `ticket_void`, `ticket_checked_in`; `event_cancelled` also for promo POST/PATCH (D64).

## 3. Ambiguities resolved
See `work/plan.md` decision table (ids A1..A40, N1..N20) and `work/domain/contract-decisions.md` (D1..) for the chosen values, kept in sync at G1.
