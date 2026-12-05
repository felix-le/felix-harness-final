# Twist delta 2 — Addendum B: promo codes, fees/tax, reserved seats, transfers
Twist source: work/twist-2.md · received at step G2 (twist 2), elapsed ****4:03**** (14:53 ET)

Schedule (human change): feature freeze 17:30. All delta jobs must merge by 17:30. After that only a shortened step 7 (changed areas + invariants I27-I32), docs, and G3 before 19:00 (fixed). T2 jobs are cut first, then T3.

Classification (TWIST.md §6): new endpoint, new field, changed business rule, new concurrency rule, changed data shape. Id numbering assumes the last R is R172 and the last job is J21; the architect renumbers if STATUS differs.

## Changes (new R lines)
| Id | Twist says | CONTRACT section | Tier |
|---|---|---|---|
| R173 | Promo create/list/patch under /api/orgs/{orgId}/events/{eventId}/promo-codes; owner+staff; team scope as Addendum A; code 4-32 [A-Za-z0-9-], upper-cased, unique per event case-insensitive (`promo_code_taken` 409); only max_redemptions/ends_at/active patchable, other field 400 validation_error; below-used 409 `max_redemptions_below_used`; no delete | Promo codes | T1 |
| R174 | Promo fields and validation: discount_type percent/amount, value 1-100 / >=1, ticket_type_ids from this event (else 400), starts_at<ends_at (else 400), active default true, response has id, redemptions, created_at | Promo codes | T1 |
| R175 | Order create takes optional `promo_code`: nonexistent/inactive/outside window/no eligible type all 400 `invalid_promo_code`; `promo_code_exhausted` 409; `promo_code_already_used` 409 (pending or paid; refunds do not release) | Orders | T1 |
| R176 | One redemption per order, counted at create, released on expire/cancel before paid, never on refund or event cancel; cap and once-per-user hold under parallel orders; replay is not a second redemption; waitlist promotions use no promo | Orders, Concurrency | T1 |
| R177 | Idempotency hash includes promo_code (upper-cased) and sorted seats per line; different code or code-vs-none → 409 `idempotency_conflict` | Idempotency | T1 |
| R178 | Ticket type `fee_cents` 0..100,000,000 default 0 (create, PATCH, public); event `tax_rate_bps` 0..2500 default 0 (create, PATCH, public) | Events, Ticket types | T1 |
| R179 | Per-ticket price_paid_cents = price - promo discount (percent floor, amount min(v, price), eligible types only), fee_cents, tax_cents = half-up((paid+fee)*bps/10000); stored at create, immutable; integer math | Pricing | T1 |
| R180 | Order returns subtotal_cents, discount_cents, fees_cents, tax_cents, total_cents; free (created paid) only when total_cents = 0 | Orders | T1 |
| R181 | Refund = price_paid+tax per ticket (no fee); event cancel = paid+fee+tax; void ticket stores refunded_cents; refund amount_cents = sum of its tickets' refunded_cents | Refunds, Cancel | T1 |
| R182 | Ledger: payment entry = total_cents; summary gains fees_cents, tax_cents (charged, not refunded); gross = total of every order ever paid; refunded = sum(refunded_cents of void tickets); net = gross - refunded | Ledger | T1 |
| R183 | CSV import tickets cost 0 (price, fee, tax); rows for a seated type invalid, reported in `errors` | Import | T2 |
| R184 | Seated ticket type: create with `seats` (1-5000 labels, 1-10 chars [A-Za-z0-9-], unique case-insensitive) XOR `quantity`; both/neither 400; PATCH seats/quantity on seated 400; `seated` in responses; remaining = available seats | Ticket types | T1 |
| R185 | GET /api/events/{id}/ticket-types/{ttId}/seats paginated `{label,status}` in creation order; published only (else 404); available/held/sold | Seats | T1 |
| R186 | Seated order line uses `seats` (not quantity); quantity-for-seated, seats-for-unseated, unknown label, duplicate seat → 400 validation_error; unavailable → 409 `seat_unavailable`, nothing held; max_per_order counts seats; tickets carry `seat` (null if unseated) | Orders | T1 |
| R187 | Seat never held/sold twice under parallel overlapping orders; each request 201/409, never 5xx/timeout; freed seats available again; waitlist gives freed seat to first in line as pending order for that seat | Concurrency, Waitlist | T1 (core), T2 (waitlist part) |
| R188 | Check-in, attendee list, CSV export show seat; export `seat` column right after `ticket_type`; export/attendees show current holder | Check-in, Export | T2 |
| R189 | POST /api/tickets/{id}/transfer {to_email} and GET /api/tickets/{id}: only current holder (email match, case-insensitive); everyone else, including earlier buyer, 404 | Transfers | T1 |
| R190 | Void → 409 `ticket_void`; checked_in → 409 `ticket_checked_in`; event not published or started → 409 `transfer_closed`; bad or same-as-holder email → 400 validation_error; 4th → 409 `transfer_limit_reached`; transfer_count starts 0 | Transfers | T1 |
| R191 | Transfer sets holder_email, new code, transfer_count+1; keeps id, order, seat, prices; old code → check-in 404 at once | Transfers | T1 |
| R192 | Races transfer vs check-in, vs refund, vs transfer: exactly one winner, loser gets stated 409/404 | Concurrency | T1 |
| R193 | After transfer only new holder and org owner/staff see new code; GET /orders/{id} and /me/orders show buyer all tickets with holder_email but no `code` for tickets held by others; /me/tickets follows current holder | Orders, Tickets | T1 |
| R194 | Refund still goes to order buyer; refunded transferred ticket is void for new holder | Refunds | T1 |
| R195 | Webhook `ticket.transferred` (ticket without code + from_email, to_email) added to the type list | Webhooks | T2 |
| R196 | New error codes in the CONTRACT error shape: invalid_promo_code (400); promo_code_taken, promo_code_exhausted, promo_code_already_used, max_redemptions_below_used, seat_unavailable, transfer_closed, transfer_limit_reached (409); conflicts never 5xx | Errors | T1 |
| R197 | Role matrix: promo routes owner+staff; attendee 403; non-member 404; team-scoped staff only for covered events (else 404). Seat map public; ticket routes holder-only | Roles | T1 |

## Breaks (old behaviour that no longer holds)
| Id | Old rule / endpoint | New behaviour | Old test to change or delete |
|---|---|---|---|
| B1 | Order total = sum of price; free iff price 0 | total includes fee and tax; free iff total_cents = 0 | tests/orders.test.ts free-order cases; tests/payments.test.ts totals; tests/lead-money.test.ts; breaker-tests/orders.test.ts; breaker-tests/lead-money.test.ts |
| B2 | Refund = price_paid | price_paid + tax, no fee; event cancel adds fee | tests/refunds.test.ts amounts; tests/event-cancel.test.ts totals; breaker-tests/refunds.test.ts; breaker-tests/event-cancel.test.ts |
| B3 | Ledger payment = price sum; refunded = sum of refund entries | payment = total_cents; refunded = sum of void-ticket refunded_cents; summary has fees_cents, tax_cents | tests/ledger.test.ts; breaker-tests/ledger.test.ts |
| B4 | Ticket type create requires `quantity`; remaining = quantity - sold | quantity XOR seats; seated remaining = available seats | tests/events.test.ts ticket-type create/validation; tests/inventory-race.test.ts; breaker-tests/events.test.ts |
| B5 | Order line = {ticket_type_id, quantity} | seated line uses `seats`; quantity for seated 400 | tests/orders.test.ts line validation; breaker-tests/orders.test.ts |
| B6 | Idempotency hash = event + sorted lines | adds promo_code and sorted seats | tests/idempotency.test.ts hash cases |
| B7 | Holder and code fixed at order | change on transfer; code hidden from buyer when transferred | tests/checkin.test.ts; tests/attendees.test.ts; tests/secrets.test.ts; breaker-tests/checkin.test.ts; breaker-tests/security/checkin.test.ts |
| B8 | /me/tickets by order-time holder | by current holder_email | tests/orders.test.ts me/tickets cases |
| B9 | CSV export columns | `seat` after `ticket_type` | tests/csv-export.test.ts header; breaker-tests/attendees.test.ts |
| B10 | Import ticket price from ticket type | price, fee, tax = 0; seated rows invalid | tests/import.test.ts; breaker-tests/import-cover.test.ts |
| B11 | Void ticket stores no amount | stores refunded_cents (also on event cancel) | tests/state-transitions.test.ts void cases |
| B12 | Webhook type list | adds ticket.transferred | tests/webhooks.test.ts; breaker-tests/webhooks.test.ts |
| B13 | Expiry/cancel frees only quantity | also frees redemption and seats in same transaction | tests/expiry.test.ts; tests/waitlist.test.ts |
| B14 | Route profile and counts | new routes in breaker-tests/routes.ts; constraint names in constraintCodes map | tests/teams-routes-count.test.ts; tests/tenancy.test.ts; breaker-tests/security/event-scope-roles.test.ts; tests/constraints.test.ts |

## Domain pack changes
| File | Add / change | Id |
|---|---|---|
| work/domain/invariants.md | I27 promo redemptions <= max_redemptions and `redemptions` = live holding orders; one conditional `UPDATE promo_codes SET redemptions=redemptions+1 WHERE id=$1 AND (max IS NULL OR redemptions<max) RETURNING` in the order transaction; release in the same transaction as expire/cancel | I27 |
| work/domain/invariants.md | I28 one live redemption per (promo,user): partial UNIQUE on promo_redemptions(promo_id,user_id) WHERE released_at IS NULL; 23505 → 409 promo_code_already_used | I28 |
| work/domain/invariants.md | I29 a seat is held/sold by at most one live order: `UPDATE seats SET status='held' WHERE id = ANY($1) AND status='available'` with row-count check, ids ascending, same transaction as order | I29 |
| work/domain/invariants.md | I30 order total = sum(price_paid+fee+tax); void ticket refunded_cents <= paid+fee+tax; ledger gross/refunded/net identities (check queries) | I30 |
| work/domain/invariants.md | I31 transfer = conditional `UPDATE tickets ... WHERE id=$1 AND status='valid' AND lower(holder_email)=$2 AND transfer_count<3 RETURNING`; check-in and refund use the same row conditional; CHECK transfer_count <= 3 | I31 |
| work/domain/invariants.md | I32 tax half-up in BIGINT: (x*bps + 5000) / 10000 | I32 |
| work/domain/contract-decisions.md | D51 promo code unique case-insensitive (UNIQUE(event_id, code_lc)); D52 paid-then-refunded order still counts as used; D53 one-sided window open on missing side, PATCH ends_at null allowed, max_redemptions may be raised or set null; D54 promo on cancelled event follows the existing cancelled-event rules, redemptions untouched; D55 duplicate seat labels at create (case-insensitive) → 400 validation_error; D56 seat map for non-published → 404, imported (complimentary) tickets transferable; D57 partly eligible order: discount on eligible tickets only, fee/tax on all; D58 summary fees/tax = non-void tickets of paid orders; D59 amount discount has no upper bound (capped per ticket by price); D60 to_email compared and stored lower-cased; D61 no transfer idempotency, repeat by old holder → 404 | D51-D61 |
| work/domain/attack-cases.md | X68 50 parallel orders same promo, max 5 → exactly 5 × 201, rest 409 exhausted (guard proof: drop the conditional UPDATE) | X68 |
| | X69 20 parallel same-user same-code orders → 1 × 201, rest 409 already_used (drop partial unique) | X69 |
| | X70 expire/cancel pending promo order releases (count -1, reuse OK); refund and event cancel do not release | X70 |
| | X71 replay with promo → same body, +1 redemption only; different code or code-vs-none → 409 idempotency_conflict | X71 |
| | X72 promo boundaries: code length 3/4/32/33, underscore, mixed-case duplicate, percent 0/1/100/101, amount 0/1, ends_at == starts_at, foreign ticket_type_ids, PATCH non-editable field, lower below used, DELETE not found | X72 |
| | X73 math: percent floor, amount > price, mixed eligible lines, tax half-up .5 cases, bps 0/2500/2501, fee 0/100000000/100000001, price 0 + fee not free, fully discounted + fee | X73 |
| | X74 total identity per order response; later price/fee/tax change leaves old orders unchanged | X74 |
| | X75 refund excludes fee; event cancel includes fee; sum refunded_cents = amount_cents; ledger net and summary fees/tax | X75 |
| | X76 30 overlapping seat orders in parallel → each seat in at most one order, only 201/409, 0 × 5xx | X76 |
| | X77 seat validation: dup in line, unknown, case-insensitive match, quantity on seated, seats on unseated, both/neither at create, 0/5001 labels, 11-char label, dup labels, PATCH seats/quantity, max_per_order counts seats | X77 |
| | X78 seat lifecycle: expiry/cancel/refund free seats; waitlist seat promotion; import seated rows in `errors`; seat map order, pagination, 404 for draft | X78 |
| | X79 transfer races: vs check-in old code, vs refund, 10 parallel transfers (1 × 200, rest 404), 4th → 409 | X79 |
| | X80 transfer access: buyer after transfer 404, other user 404, staff 404 on holder routes, very long id, invalid/same-holder to_email (case variants) 400, void/checked-in/started/draft states, old code 404, new code works | X80 |
| | X81 code leakage: buyer sees no `code` for transferred tickets; old holder's /me/tickets empty; webhook has no code; owner/staff attendee list shows new holder and seat | X81 |
| | X82 promo role matrix: anonymous 401, attendee 403, non-member 404, team staff outside coverage 404, owner/staff OK | X82 |

## Cards
| Card | On/off after twist | Signal (twist line) |
|---|---|---|
| C1 Identity | On (roles, unchanged) | new org routes role matrix (9); holder-only ticket routes (142); code visibility (155-158) |
| C2 Contended | On | promo cap and once-per-user (49); seats never twice (122); transfer races (161-166) |
| C3 State & time | On | promo window/active (31); transfer_closed (147); release on expire/cancel (48); seat states (112) |
| C4 Collections | On | promo list and seat map pagination (18, 110) |
No new card needed. Max 4 respected.

## Jobs to redo or add
Merge deadline 17:30 for all. J22 first (about 40 min); J23, J24a, J25 in parallel after it, each with its own migration file and route module; J23 and J24a both touch order create, so J22 leaves no-op hooks (promo resolver, seat reserver). Test rewrites for B1-B14 are done inside each job by the maker, by name.
| Job | Why | Tier | Affected existing tests (grep) |
|---|---|---|---|
| J22 Pricing core: fee_cents, tax_rate_bps, ticket price/fee/tax, order totals, free rule, refunded_cents, refund/cancel amounts, ledger + summary, import zero price, error codes, hooks | R178-R182, R183 price part, R196 | T1 | `grep -l "total_cents\|amount_cents\|price_paid_cents\|gross_cents" tests breaker-tests`: orders, payments, refunds, event-cancel, ledger, lead-money, import, events, state-transitions |
| J23 Promo codes: table, CRUD (+routes.ts, team scope), redemption in order create, release in expiry/cancel, idempotency hash | R173-R177, R197 | T1 (prereq J22) | tests/orders.test.ts, tests/idempotency.test.ts, tests/expiry.test.ts, tests/event-scope.test.ts, tests/teams-routes-count.test.ts, tests/constraints.test.ts |
| J24a Seats core: seated type create/patch, seat table, seat map, order line seats, hold/release in create/expiry/cancel/refund, seat_unavailable | R184-R187 core | T1 (prereq J22) | tests/events.test.ts, tests/inventory-race.test.ts, tests/orders.test.ts, tests/expiry.test.ts, tests/idempotency.test.ts, tests/pagination.test.ts |
| J25 Transfers: routes, code swap, count, code visibility, /me/tickets by holder, old-code check-in 404, races with check-in/refund | R189-R194 | T1 (prereq J22) | tests/checkin.test.ts, tests/attendees.test.ts, tests/secrets.test.ts, tests/refunds.test.ts, tests/orders.test.ts |
| J24b Seats extras: waitlist seat promotion, import rejects seated, seat in check-in/attendees/export + `seat` column | R183 seat part, R187 waitlist, R188 | T2 (prereq J24a), cut first | tests/waitlist.test.ts, tests/import.test.ts, tests/csv-export.test.ts, tests/attendees.test.ts, tests/checkin.test.ts |
| J25b Webhook `ticket.transferred` | R195 | T2 (prereq J25), cut with J24b | tests/webhooks.test.ts, tests/webhook-delivery.test.ts, breaker-tests/webhooks.test.ts |
| J27 Docs: CONTRACT R173-R197, DECISIONS D51-D61, TWIST-LOG, TRACEABILITY, README | G2/G3 record | T2, after freeze, parallel with shortened step 7 | none |
Cut order if behind: J25b, J24b (waitlist part first), then J27 trimmed. J22, J23, J24a, J25 are never cut.
Post-freeze (17:30-G3): shortened step 7 on changed areas and I27-I32 only (X68-X82), then docs, then G3 before 19:00.

## Risks if hidden tests think otherwise
| Situation the twist leaves open | Decision | Risk |
|---|---|---|
| Promo code uniqueness case | Case-insensitive unique | low |
| "was paid" includes later refunded | Still blocks reuse | medium |
| One-sided window; ends_at null on PATCH; raise max | open side; null and raise allowed | low-medium |
| Promo on cancelled event | Existing cancelled-event rules; redemptions untouched | medium |
| Duplicate labels at create | 400 validation_error | low |
| Seat map non-published | 404 | low |
| transfer_count starts 0; complimentary tickets transferable | yes | low |
| Fees/tax in summary after refund | non-void tickets of paid orders only | medium |
| Partly eligible promo order | discount on eligible only; one redemption | low |
| Same user, parallel promo orders with different keys | one wins, others 409 already_used | low |
| GET /api/tickets/{id} may already exist | holder-only; old buyer access removed | medium |
| Tight schedule: J24b/J25b cut | waitlist seat, import seat rejection, seat in export, ticket.transferred webhook may fail hidden tests | medium |
