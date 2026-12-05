# Requirements (source: work/spec.md, time ET: not stamped, reader has no shell for `date`; orchestrator to stamp)

Spec line refs are work/spec.md:<line>.

## R — testable behaviours

### Runtime and global contract
R1 [SPEC] GET /api/health → 200 {"status":"ok"}, ready within 60 s of `docker compose up` (:33)
R2 [SPEC] API on http://localhost:8080, all routes under /api (:32)
R3 [SPEC] Data persists across `docker compose restart` (:34)
R4 [SPEC] App reads env ORDER_HOLD_SECONDS (default 600), WEBHOOK_RETRY_BASE_SECONDS (default 2), WEBHOOK_ALLOWED_HOSTS (default empty), defaults set in docker-compose.yml (:40-46)
R5 [SPEC] All money integer cents; all response timestamps UTC ISO 8601 with Z suffix (:36)
R6 [SPEC] IDs are opaque strings, not guessable (:37)
R7 [SPEC] Every non-2xx body is {"error":{"code","message"}} (:48-52)
R8 [SPEC] Status/code set exactly as the error-code table (:54-81); any 400 without a specific code is validation_error (:82)
R9 [SPEC] Multi-error precedence: 401, 404, 403, 400, then 409 (:67)
R10 [SPEC] Cross-tenant access is always 404, never 403; never reveal other tenant's resource (:65)
R11 [SPEC] Pagination on every list: ?limit= (default 50, max 100) and ?cursor=, body {"items":[...],"next_cursor":"..."|null}, oldest first (:84)
R12 [SPEC] limit > 100 treated as 100 (:84)
R13 [SPEC] limit < 1 → 400; cursor not issued by server → 400 (:84)
R14 [SPEC] Malformed input (bad JSON, wrong types, huge strings, unexpected fields) → 4xx, never 500/crash (:348)
R15 [SPEC] No secrets (passwords, tokens, webhook secrets, card numbers) in logs or in responses where they do not belong (:346)
R16 [SPEC] No hardcoded credentials in repo; config from env in docker-compose.yml (:347)
R17 [SPEC] p95 < 500 ms under 50 concurrent clients on public event list/detail, order detail, org order list, attendee list, ledger, order creation, with 100 events / 10,000 tickets / 5,000 ledger entries, default limit (:345)

### Auth
R18 [SPEC] POST /api/auth/register {email,password,name} → 201 {user, token} (:127)
R19 [SPEC] POST /api/auth/login {email,password} → 200 {user, token} (:128)
R20 [SPEC] POST /api/auth/logout (authenticated) → 204 (:129)
R21 [SPEC] GET /api/me → 200 {user} (:130)
R22 [SPEC] Password length 10..1024 chars, else 400; stored only as bcrypt/scrypt/argon2 hash (:141)
R23 [SPEC] Duplicate email on register (case-insensitive) → 409 email_taken (:142)
R24 [SPEC] Login failure → 401 unauthenticated, same message whether email exists or not (:143)
R25 [SPEC] Token expires after 24 h; expired/invalid/missing → 401 unauthenticated (:57,144)
R26 [SPEC] After logout the token is rejected with 401 (:144)
R27 [SPEC] More than 10 failed logins for one email in 60 s → 429 rate_limited for that email until window passes, even with right password (:145)
R28 [SPEC] user objects never include password hash or tokens (:149)

### Orgs and members
R29 [SPEC] POST /api/orgs {name,slug} → 201 {org}; creator becomes owner (:131)
R30 [SPEC] Slug: lowercase letters, digits, hyphens, 3..40 chars, else 400; duplicate → 409 slug_taken (:146)
R31 [SPEC] GET /api/orgs → 200 paginated orgs of the caller, each with caller's `role` (:132)
R32 [SPEC] GET /api/orgs/{orgId} (member) → 200 {org}; non-member → 404 (:133,117)
R33 [SPEC] GET /api/orgs/{orgId}/members (member) → 200 paginated {user, role} (:134)
R34 [SPEC] POST /api/orgs/{orgId}/members (owner) {email, role} → 201 {user, role} (:135)
R35 [SPEC] Add member: unknown user email → 404; already member (any role) → 409 already_member (:147)
R36 [SPEC] PATCH /api/orgs/{orgId}/members/{userId} (owner) {role} → 200 {user, role}; non-member target → 404 (:136,147)
R37 [SPEC] DELETE /api/orgs/{orgId}/members/{userId} (owner) → 204; non-member target → 404 (:137,147)
R38 [SPEC] Removing or demoting the last owner → 409 last_owner, including two owners demoting each other concurrently (:148)
R39 [SPEC] Member forbidden from an action in own org → 403 forbidden; non-member → 404 for anything in org (:117)
R40 [SPEC] Permission matrix: owner-only = cancel events, refunds, ledger, manage members, manage webhooks; owner+staff = view org/events/orders, create/edit/publish events and ticket types, check-in, attendees, CSV import/export, covers; attendee gets 404 on org-internal routes (:105-115)

### Events and ticket types
R41 [SPEC] POST /api/orgs/{orgId}/events (owner, staff) {title,description,timezone,starts_at_local,ends_at_local} → 201 {event} status draft (:155)
R42 [SPEC] GET /api/orgs/{orgId}/events (member) → 200 paginated, all statuses (:156)
R43 [SPEC] GET /api/orgs/{orgId}/events/{eventId} (member) → 200 {event, ticket_types}, any status (:157)
R44 [SPEC] PATCH event (owner, staff) changes only fields sent → 200 {event} (:158,177)
R45 [SPEC] POST .../publish (owner, staff) → 200 {event}; no ticket types → 409 no_ticket_types; already published → 200 no change (:159,178)
R46 [SPEC] POST .../cancel (owner only) → 200 {event}; staff → 403 forbidden (:160,109)
R47 [SPEC] Edit/publish/cancel a cancelled event, or add/edit its ticket types → 409 event_cancelled (:179)
R48 [SPEC] POST .../ticket-types (owner, staff) {name,price_cents,quantity,max_per_order,sales_start,sales_end} → 201 {ticket_type} (:161)
R49 [SPEC] PATCH .../ticket-types/{ttId} (owner, staff) any create field → 200 {ticket_type} (:162)
R50 [SPEC] GET /api/events (no auth) → 200 paginated published events only; ?org={slug} filters; unknown slug → empty list (:163)
R51 [SPEC] GET /api/events/{eventId} (no auth) → 200 {event, ticket_types} for published only; draft/cancelled → 404 (:164,180)
R52 [SPEC] timezone must be IANA name; unknown → 400 validation_error (:168)
R53 [SPEC] starts_at_local / ends_at_local are offset-less wall-clock (e.g. 2027-03-14T10:00); responses include local times and starts_at, ends_at in UTC (:169-170)
R54 [SPEC] Non-existent local time (DST gap, e.g. 2027-03-14T02:30 Toronto) → 400 invalid_local_time (:171)
R55 [SPEC] Ambiguous local time (DST fall back) resolves to the earlier occurrence (:172)
R56 [SPEC] ends_at must be after starts_at, else 400 (:173)
R57 [SPEC] price_cents integer 0..100,000,000; quantity 1..1,000,000; max_per_order 1..1,000, default 10; else 400 (:181)
R58 [SPEC] sales_start/sales_end UTC timestamps, each optional; no sales_end → open until event starts; sales always close when event starts (:182)
R59 [SPEC] Ticket type responses include `remaining` = quantity − (sold + held by pending orders) (:183)
R60 [SPEC] Lowering quantity below sold+held → 409 quantity_below_sold (:184)
R61 [SPEC] Event objects include cover_url (null if no cover) (:313)
R62 [SPEC] Cancel event: voids every non-void ticket (incl. checked-in), refunds each paid one (ledger refund entries + order.refunded webhooks), cancels pending orders, clears waitlist, then fires event.cancelled; drafts and started events can be cancelled; permanent (:185)
R63 [SPEC] No event delete route (:121)

### Orders and payments
R64 [SPEC] POST /api/events/{eventId}/orders (auth) {items:[{ticket_type_id,quantity}]} + Idempotency-Key header → 201 {order, tickets} (:193)
R65 [SPEC] Order on draft, cancelled or unknown event → 404 (:205)
R66 [SPEC] All-or-nothing: any line unfillable → nothing held, 409 sold_out (:206)
R67 [SPEC] Ticket type not belonging to this event → 400 validation_error (:207)
R68 [SPEC] Lines of same ticket type summed; total > max_per_order → 400 max_per_order_exceeded (:208)
R69 [SPEC] Outside sales window or after event start → 409 sales_closed (:209)
R70 [SPEC] Successful order holds inventory for ORDER_HOLD_SECONDS and returns expires_at (:210)
R71 [SPEC] Order total 0 → created directly `paid`, tickets issued immediately, no ledger entry (:211)
R72 [SPEC] Idempotency-Key required, 1..255 printable ASCII, else 400; scoped per user; remembered >= 24 h (:215)
R73 [SPEC] Same key + same body → original response with same status, nothing new created; line order and line splitting do not change body identity (:216)
R74 [SPEC] Same key + different body → 409 idempotency_conflict (:217)
R75 [SPEC] A failed request does not consume its key (:218)
R76 [SPEC] Concurrent requests with same key produce exactly one order (:219)
R77 [SPEC] Never oversell a ticket type under concurrent order requests (:189)
R78 [SPEC] POST /api/orders/{orderId}/pay (buyer) {card_number} → 200 {order, tickets} (:194)
R79 [SPEC] Card 4242424242424242 succeeds; 4000000000000002 → 402 payment_declined, order stays pending; any other → 400 invalid_card (:223)
R80 [SPEC] Pay on non-pending order → 409 invalid_order_state; paying twice never charges twice or issues tickets twice (:224)
R81 [SPEC] Full card number never stored or logged; card_last4 may be stored (:225)
R82 [SPEC] Successful payment writes one `payment` ledger entry for order total and issues one ticket per unit (:226)
R83 [SPEC] POST /api/orders/{orderId}/cancel (buyer) → 200 {order}; pending only, else 409 invalid_order_state; releases inventory immediately (:195,231)
R84 [SPEC] Unpaid orders past expires_at become `expired`, inventory released; pay/cancel after expires_at → 409 invalid_order_state even if still shown pending (:230)
R85 [SPEC] GET /api/orders/{orderId} → 200 {order, tickets} for buyer, or owner/staff of event's org; others 404 (:196,114)
R86 [SPEC] Pay/cancel someone else's order: 403 for owner/staff of that org, 404 for anyone else (:119)
R87 [SPEC] GET /api/me/orders → 200 paginated caller's orders (:197)
R88 [SPEC] GET /api/me/tickets → 200 paginated tickets whose holder_email is caller's email (:198)
R89 [SPEC] GET /api/orgs/{orgId}/orders (owner, staff) → 200 paginated orders for org's events (:199)
R90 [SPEC] Order statuses: pending, paid, cancelled, expired, partially_refunded, refunded (:201)
R91 [SPEC] Ticket code has >= 128 bits randomness, not guessable/sequential (:236)
R92 [SPEC] Ticket holder_email defaults to buyer's email (:237)

### Refunds, ledger, waitlist
R93 [SPEC] POST /api/orgs/{orgId}/orders/{orderId}/refunds (owner) {ticket_ids} + Idempotency-Key → 201 {refund, order} (:243)
R94 [SPEC] Refund only for paid or partially_refunded orders, else 409 invalid_order_state (:251)
R95 [SPEC] Refund amount = sum of those tickets' prices; refunded tickets become void and inventory released (:252-253)
R96 [SPEC] Order becomes refunded when all tickets void, else partially_refunded (:254)
R97 [SPEC] Refund ticket from another order → 400; already void → 409 already_refunded; checked-in → 409 ticket_checked_in; any failure → nothing refunded (:255)
R98 [SPEC] Refund idempotent like orders: same key never refunds twice (:256)
R99 [SPEC] Each refund writes one `refund` ledger entry and fires order.refunded (:257)
R100 [SPEC] GET /api/orgs/{orgId}/ledger (owner) → 200 {items, next_cursor, summary} (:244)
R101 [SPEC] summary {gross_cents, refunded_cents, net_cents} covers whole org regardless of page; net = gross − refunded (:261,263)
R102 [SPEC] Ledger entries append-only (:262)
R103 [SPEC] gross_cents = total of every order ever paid (any current status); refunded_cents = total price of every ticket voided by refund or event cancellation; holds after concurrent buy/refund (:264)
R104 [SPEC] POST /api/events/{eventId}/ticket-types/{ttId}/waitlist (auth) → 201 {position} (:245)
R105 [SPEC] Join waitlist needs published, not-started event (else 404 or 409 sales_closed) and remaining = 0 (else 409 not_sold_out); duplicate → 409 already_on_waitlist (:268)
R106 [SPEC] DELETE .../waitlist → 204; not on list → 404 (:246,269)
R107 [SPEC] GET .../waitlist/me → 200 {position}, 404 if not on list (:247)
R108 [SPEC] Waitlist positions start at 1, FIFO; others move up when someone leaves or is promoted (:269)
R109 [SPEC] On inventory release (cancel, expiry, refund) first in line gets an automatic `pending` order for 1 ticket held ORDER_HOLD_SECONDS, is removed from waitlist, waitlist.promoted webhook fires; price 0 → order `paid` (:270)
R110 [SPEC] Each released unit promotes one person; if promoted order expires/cancels, next person promoted (:271)
R111 [SPEC] Released inventory returns to public sale only when waitlist is empty (:272)

### Check-in, attendees, CSV, cover
R112 [SPEC] POST /api/orgs/{orgId}/events/{eventId}/check-in (owner, staff) {code} → 200 {ticket}; valid ticket → checked_in with checked_in_at (:278,287)
R113 [SPEC] Second check-in → 409 already_checked_in; two simultaneous scans of same code: exactly one 200 (:288)
R114 [SPEC] Void ticket check-in → 409 ticket_void; unknown code or ticket of another event → 404 (:289)
R115 [SPEC] GET .../attendees (owner, staff) → 200 paginated tickets with holder and status (:279)
R116 [SPEC] ?q= case-insensitive substring match on holder name or email; % and _ literal (:279,293)
R117 [SPEC] POST .../attendees/import (owner, staff) multipart `file` → 200 {imported, errors} (:280)
R118 [SPEC] Import CSV columns email,name,ticket_type with header; ticket_type is a ticket type name of this event; UTF-8 (:297)
R119 [SPEC] Each valid row issues one complimentary ticket (price 0, no order, no ledger entry) (:298)
R120 [SPEC] Invalid rows skipped, reported errors:[{row,reason}] with row counted from 1 over data rows; valid rows still imported (:299)
R121 [SPEC] Valid rows needing more than `remaining` for any ticket type → whole import 409 sold_out, nothing created (:300)
R122 [SPEC] Import file > 1,048,576 bytes or > 1,000 data rows → 413 payload_too_large (:301)
R123 [SPEC] GET .../attendees.csv (owner, staff) → 200 text/csv, columns ticket_id,email,name,ticket_type,status,checked_in_at, every ticket in every status (:281,305)
R124 [SPEC] CSV export safe in Excel/Sheets whatever attendees typed as name (formula injection) (:306)
R125 [SPEC] PUT .../cover (owner, staff) multipart `file` → 200 {cover_url} (:282)
R126 [SPEC] Cover accepts PNG and JPEG only, detected by content not filename/Content-Type; else 400 unsupported_media_type (:310)
R127 [SPEC] Cover > 5,242,880 bytes → 413 payload_too_large (:311)
R128 [SPEC] GET /api/events/{eventId}/cover (no auth, published events) → 200 image bytes with correct Content-Type; new upload replaces old (:283,312)

### Webhooks
R129 [SPEC] POST /api/orgs/{orgId}/webhooks (owner) {url, events:[...]} → 201 {webhook, secret}; secret shown only here (:319)
R130 [SPEC] GET /api/orgs/{orgId}/webhooks (owner) → 200 paginated, no secrets (:320)
R131 [SPEC] DELETE /api/orgs/{orgId}/webhooks/{webhookId} (owner) → 204 (:321)
R132 [SPEC] GET .../webhooks/{webhookId}/deliveries (owner) → 200 paginated attempts each with status_code (null if no response) and created_at (:322)
R133 [SPEC] Event types: order.paid, order.refunded, ticket.checked_in, waitlist.promoted, event.cancelled (:324)
R134 [SPEC] Delivery is POST JSON {"id","type","created_at","data"}; id unique per event, same on every retry; data holds API-shaped objects e.g. {"order":{...}} (:328)
R135 [SPEC] Ticket codes never sent in webhooks (:329)
R136 [SPEC] Headers X-Gatehouse-Timestamp (Unix s) and X-Gatehouse-Signature: sha256=<hex> = HMAC-SHA256(secret, timestamp + "." + raw_body) (:330)
R137 [SPEC] Delivery asynchronous; never slows or fails the triggering request (:331)
R138 [SPEC] Non-2xx, redirect, or no response in 5 s = failure; redirects never followed; up to 5 attempts total, wait WEBHOOK_RETRY_BASE_SECONDS x 2^(attempt-1) after each failed attempt (:332)
R139 [SPEC] Exactly one logical delivery per subscribed webhook per triggering action, even under concurrency and across app restart (:333)
R140 [SPEC] Only http/https URLs accepted (else 400) (:337)
R141 [SPEC] URLs whose host resolves to loopback, private, link-local or cloud metadata address → 400 at registration and at delivery time (:338)
R142 [SPEC] Hosts in WEBHOOK_ALLOWED_HOSTS (exact, case-insensitive) exempt from the block (:339)

### Submission
R143 [SPEC] `docker compose up` from repo root starts everything, no other setup (:23)
R144 [SPEC] README.md (architecture, how to run tests, known limitations), HARNESS.md, DECISIONS.md at repo root; harness files included (:24-26)
R145 [SPEC] Correct concurrency: no overselling, no double payment, no double check-in, ledger balances (:355)

## A — ambiguities (spec silent or unclear)
A1 Malformed vs missing id format (e.g. 15,000-char id)? Default: malformed = 400 validation_error, missing = 404; but cross-tenant/unknown stays 404. Planner to state both in CONTRACT (Q6)
A2 Unknown route status? Default: 404 not_found in error shape
A3 Wrong Content-Type on JSON routes? Spec has 400 unsupported_media_type only for covers. Default: 400 validation_error for non-JSON body on JSON routes (no 415 in spec table)
A4 Body too large on non-upload routes? Default: 413 payload_too_large
A5 Missing/invalid field types on register/login/org/etc.? Default: 400 validation_error
A6 Invalid role value on member add/patch? Default: 400 validation_error
A7 Webhook `events` empty or containing unknown types? Default: 400 validation_error
A8 Check-in when event cancelled or ticket for another event? Spec: other-event = 404; cancelled tickets are void → 409 ticket_void
A9 Check-in before event starts / after it ends? Default: allowed (spec gives no window)
A10 Pay/cancel order from a non-member who is not buyer: 404 (spec :119); expired-order pay = 409 invalid_order_state
A11 Auth ordering for public routes with a bad token (GET /api/events with invalid Authorization)? Default: ignore token on public routes
A12 GET /api/me/tickets: include void tickets? Default: all statuses
A13 Attendees list: includes void tickets and imported comp tickets? Default: yes, all statuses (export says every ticket every status)
A14 Imported ticket holder name source (CSV name) vs user name for ?q= and export; holder with no user account? Default: store holder name/email on ticket; name from CSV, else buyer name
A15 Waitlist promotion for user who also lacks max_per_order headroom: Default: promotion ignores max_per_order (1 ticket)
A16 Waitlist join when user already holds pending order? Default: allowed
A17 Event PATCH of starts/ends after tickets sold or after publish? Default: allowed unless cancelled; re-validate ends > starts and DST rules
A18 Event PATCH with only one of local times: validate against stored other value. Default: yes
A19 Ticket-type PATCH sales_start > sales_end? Default: 400 validation_error
A20 Order quantity <= 0 or non-integer, empty items? Default: 400 validation_error
A21 Idempotency-Key reuse across different events or users: scoped per user only; same key different event path with same body? Default: body (incl. event id) compared; different event = idempotency_conflict
A22 Refund Idempotency-Key missing/invalid? Default: 400 validation_error (spec says "same way as orders")
A23 Refund with empty or duplicate ticket_ids? Default: empty → 400; duplicates deduped
A24 Refund amount for comp (price 0) tickets or free orders (no ledger payment)? Default: refund entry amount 0 not written?? spec silent; default: free orders not refundable (invalid_order_state not applicable, status paid) — planner to decide, flag risk vs R103
A25 Org order list / my orders filters (?status=)? Spec silent. Default: none
A26 Public event list `?org=` combined with pagination order (oldest first by created or starts_at?)? Default: created order, id tiebreak
A27 Cursor format and validity across filters: opaque; invalid → 400
A28 Waitlist `position` field name and shape for DELETE: 204 empty (spec). OK
A29 Does cancelling event refund comped (imported) tickets? Spec: refunds only those "paid for"; comp tickets voided without ledger. Default as spec
A30 Failed-login counter: reset on success? counts per email lowercased; unknown emails also counted? Default: count per lowercased email regardless of existence (avoids enumeration)
A31 Token format/storage (opaque vs JWT)? Spec silent; logout requires server-side revocation. Default: opaque random token hashed in DB
A32 Webhook delivery data shapes for each event type (e.g. ticket.checked_in data = {ticket}, event.cancelled = {event})? Default: {order}, {order}, {ticket}, {order}/{ticket}?, {event}; planner to decide, exclude codes
A33 Webhook delivery record per attempt vs per logical delivery: deliveries list shows attempts (spec :322); retry timer persisted across restart
A34 Webhooks for orders of cancelled event: order.refunded per refunded order, one per order or per ticket? Default: one per order per cancel action
A35 Draft event `GET /api/events/{id}/cover`: 404 (published only). Default: 404 for draft/cancelled
A36 Does publish require starts_at in the future? Spec silent. Default: no
A37 Order create on an event whose ticket_type sales_start is in the future: sales_closed (spec :209). OK
A38 Max length for strings (title, name, description, email)? Spec silent. Default: cap (e.g. 255/5000), over → 400
A39 Event cover storage: volume persistence across restart (Data persists, :34). Default: store in volume/DB
A40 Repo root vs run/ layout: submission files and docker-compose.yml must be at repo root (:22-26); human chose root wrapper into run/. Flag for planner/judge: `docker compose up` from root must work on a clean clone

## Signals (for the trigger cards, .claude/skills/flow/cards/INDEX.md §1)
S1 C1 mode roles: "Authenticated requests send `Authorization: Bearer <token>`" (:38); "within an org, a user has exactly one role: owner or staff" (:88); "Cross-tenant access is always a 404, never a 403" (:65); 403 for members, 404 for non-members (:117). Public routes exist with no auth (:163-164, :283)
S2 C2 "Overselling a ticket type even once is the most expensive bug" (:189); "Concurrent requests with the same key must still produce exactly one order" (:219); "Paying twice must never charge twice" (:224); "exactly one gets 200" (:288); "two owners demote each other at the same moment" (:148); "ledger balance" (:264,355); "Every triggering action produces exactly one logical delivery ... under concurrency" (:333)
S3 C3 "Order statuses: pending, paid, cancelled, expired, partially_refunded, refunded" (:201); "holds its inventory for ORDER_HOLD_SECONDS ... expires_at" (:210); "Sales always close when the event starts" (:182); DST gap/fall-back (:171-172); event status draft/published/cancelled (:95,179); ticket status valid/void/checked_in (:98); "Cancelling is permanent" (:185)
S4 C4 "Every list endpoint accepts ?limit= (default 50, max 100) and ?cursor=" (:84); "?q= to search by name or email" (:279); "?org={slug}" (:163); "p95 ... default limit" (:345)
S5 fallback: file upload — multipart CSV import (:280) and cover upload (:282); 1 MB / 5 MB limits → 413 payload_too_large, type → 400 unsupported_media_type (spec overrides fallback line's 415, see Q12)
S6 fallback: external API / webhook — outbound webhooks with HMAC, retry, SSRF block (:315-339); spec defines its own retry/timeout, no 503 path (Q13 override)
S7 fallback: UI — none ("There is no frontend", :7); no card
S8 extra (no card in INDEX): async job/retry scheduler (webhook retries, order expiry, waitlist promotion) and SSRF guard; planner to place under C3 or a decision row

## QUESTIONS overrides (harness-files/QUESTIONS.md Part B)
Q1 silent → default (no CORS; spec: "no frontend", :7; no Origin/CORS mentioned)
Q2 silent → default (no static page/websocket; scheduled behaviour such as order expiry and webhook retry is implied by :230,:332 but not a required "scheduled job" artifact; planner to decide implementation)
Q3 spec says "Authorization: Bearer <token>" (:38), tokens expire 24 h (:144), logout revokes (:144), passwords 10..1024 with bcrypt/scrypt/argon2 (:141) → override (mode roles; token format opaque/any, not necessarily HS256 JWT since logout must revoke)
Q4 spec says "Cross-tenant access is always a 404, never a 403" (:65) and member-forbidden = 403 (:117), order pay/cancel non-buyer owner/staff = 403 (:119) → override per endpoint; unknown route silent → default 404
Q5 spec says error body {"error":{"code","message"}} (:48-51), exact code list (:69-80), order "401, 404, 403, 400, then 409" (:67) → override (note: 404 before 400 differs from default 400→404)
Q6 silent on id type ("IDs are opaque strings", :37) and prefix is /api (:32) → partial override; malformed-id and missing-id statuses silent → default malformed 400, missing 404; trailing slash silent
Q7 spec says "All money is in integer cents" (:36), price_cents 0..100,000,000 (:181), total 0 → paid directly (:211), no rounding needed → override (zero allowed; negative → 400)
Q8 spec says UTC "Z" timestamps (:36), local time + IANA tz, DST gap 400 invalid_local_time, fold = earlier (:166-172), sales close at event start (:182), hold expiry (:230); back-to-back silent → default → override
Q9 spec says limit default 50 max 100, cursor, {"items","next_cursor"}, oldest first, invalid limit/cursor 400 (:84) → override (C4 defaults replaced; no filters except ?org=, ?q=)
Q10 spec says Idempotency-Key semantics (:213-219, :256) and heavy concurrency (:189) → override (same key+body → original response same status; diff body → 409 idempotency_conflict; failed request does not use key)
Q11 spec says order statuses (:201), event/ticket statuses (:95,98), per-transition rules (:230-231, :251-255, :178-179) → override (transition table to be built by planner from these lines)
Q12 spec says covers PNG/JPEG by content sniffing, >5 MB → 413, wrong type → 400 unsupported_media_type (:310-311); CSV >1 MB or >1000 rows → 413 (:301) → override (400 not 415)
Q13 spec says outbound webhooks, 5 s timeout, 5 attempts, backoff base x 2^(attempt-1), no redirects, SSRF block (:326-339) → override (no 503; failures recorded in deliveries)
Q14 spec says request/upload limits 1 MB CSV and 5 MB cover (:301,:311), login rate limit 10/60 s per email (:145), "Rate limiting" otherwise silent; p95 < 500 ms under 50 clients (:345) → override (the harness ban on rate limiting yields only to the spec's login limit R27; no other rate limiting)
Q15 spec says env vars ORDER_HOLD_SECONDS, WEBHOOK_RETRY_BASE_SECONDS, WEBHOOK_ALLOWED_HOSTS with defaults in docker-compose.yml (:40-46), port 8080 (:32), /api/health (:33), tests reset by `docker compose down -v` (:34) → override (no seed/reset endpoint)
Q16 spec says "There is no way to delete an event. Cancel it instead." (:121); DELETE exists for members, webhooks, waitlist (:137,:321,:246) → override (hard vs soft silent → default hard delete for those; ledger append-only :262)

## Twist delta (only for a twist)
none yet. Spec line 17 warns "Addenda will be released partway through, and they are part of the scored spec."
