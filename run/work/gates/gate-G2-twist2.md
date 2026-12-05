# Gate G2 (twist 2, Addendum B: promo codes, fees/tax, reserved seats, transfers)

Verdict: APPROVE WITH CONDITIONS (5 blocking conditions, 0 escalations). One planner diff run, then J22 starts. Rule basis: JUDGE-RULES §9b, TWIST §3.1, §5 (freeze row), §7.
Evidence tier for every line below is `read` (no shell, nothing ran at G2). Sources: `work/twist-2.md` (spec, line refs below), `work/twist-delta-2.md` (delta), `docs/CONTRACT.md`, `docs/DECISIONS.md`, `work/domain/*` (grep for ids only), `work/gates/gate-G2.md` (previous gate). I did not read the arch review; its blocking points reached me only through the orchestrator's summary and I judge each on the rules.

## Delta checks (§9b)
| Check | Result | Source |
|---|---|---|
| New R map | R173-R197 each map to an invariant (I27-I32 renumbered), an X id, or a role-matrix group; no R without a test owner except R188/R195/R187-waitlist (T2, named in J24b/J25b) | delta:9-35, :58-79 |
| Broken old rules | B1-B14 each name old tests to change; changed by name inside each job. Approved | delta:38-53 |
| Cards | C1-C4 only, 4 total. New signals (promo cap, seats, transfer races) are covered by C2/C3. Approved | delta:82-88 |
| Error codes | 8 new codes in the CONTRACT shape (twist-2:179-199). Contended conflicts (promo cap, seat, transfer race) are 409/404, never 5xx. Approved with condition C2 on order | twist-2:184 |
| Id collision | Confirmed: D51-D60 already exist (DECISIONS.md:24-27), twist 1 used I27-I32 and X70-X86 (gate-G2.md:44). Delta ids must move. Blocking C1 | delta:58-72 |
| GET /api/tickets/{id} | New route: no `/api/tickets` in `api/src` or CONTRACT (grep, no match). So no old buyer access exists to remove; risk row "medium" is lowered to low | delta:117 |
| Time | Received 14:53 (twist-2:1), freeze 17:30 = 2h37 for all delta jobs; chain J22 (40') then J23/J24a/J25 parallel (hypothesis 60-75' each plus breakers). Fits only with no slack. See Missed M1 | delta:4, :91 |

## Decisions on the delta's options and open questions
| Id | Decision (Approve / Reject / Amend) | Rule applied |
|---|---|---|
| D51 promo code unique case-insensitive | Approve | §1 [SPEC] "matched without regard to case" (twist-2:25); §6 |
| D52 paid-then-refunded order still blocks reuse and still counts toward the cap | Approve (no escalation) | §1 [SPEC] "pending or was paid" and "Refunds never release" (twist-2:46, :48); text decides |
| D53 one-sided window open on the missing side; PATCH ends_at null allowed; max_redemptions may be raised or set null | Approve | §1 [SPEC] silent on these; §6 less code and no field rejected |
| D54 promo on a cancelled event | Amend: promo POST and PATCH on a cancelled event = 409 `event_cancelled` (same as ticket-type create/PATCH, CONTRACT.md:105-106); promo GET list works; order create already 404 (CONTRACT.md:116); redemptions untouched | §3 defaults and existing cancelled-event rules; §6 closest to existing contract |
| D55 duplicate seat labels at create (case-insensitive) | Approve: 400 `validation_error` | §3 Always (body invalid 400); twist-2:101 |
| D56 seat map non-published = 404; imported tickets transferable | Approve | §3 (resource not public = 404; CONTRACT.md:15); twist-2:146 "valid ticket" |
| D57 partly eligible order | Approve: discount on eligible tickets only, fee and tax on all, one redemption | twist-2:71, :74 |
| D58 summary fees/tax = non-void tickets | Reject as written; see C3 (fees stay charged on normally refunded tickets) | §1 [SPEC] "charged and not refunded", "Fees are not refunded" (twist-2:83, :91) |
| D59 amount discount no upper bound, capped per ticket | Approve | twist-2:27, :74 |
| D60 to_email compared and stored lower-cased | Amend: compare case-insensitively (twist-2:142); store lower-cased is accepted (D25 stores original case for order holders, so CONTRACT states the difference); same-as-holder uses the lower-cased comparison | §1 [SPEC]; §6 |
| D61 no transfer idempotency; repeat by old holder = 404 | Approve | twist-2:142, :167 |
| GET /api/tickets/{id} holder-only | Approve: org owner/staff and the earlier buyer get 404 | §1 [SPEC] "Anyone else gets 404" (twist-2:142); the staff exception applies only to the code in lists |
| Risk if J24b/J25b are cut | Accept, with the split in C4 (output-only part of J24b is not cut early) | §1 priority 2; TWIST §5 |
| G2-E1..E3 | None. Every open point is decided by the spec wording or by §1 priority order | §7 |

## Blocking conditions (5; each is a planner diff, never the full CONTRACT)
| Id | Condition | Owner |
|---|---|---|
| C1 | Renumber to avoid collisions: I27-I32 become I33-I38, D51-D61 become D61-D71, X68-X82 become X87-X101. Update every cross reference (delta text, "I27-I32" in the schedule line, job files, J27, X ids in Breaks). Keep R173-R197 only if STATUS confirms the last R is R172 (STATUS.md:60 shows twist 1 ended at R171/R172 work; planner checks `grep -c` of CONTRACT) | planner (diff) |
| C2 | Order-create check order, written once in CONTRACT and the delta: `401` -> `404` event -> `400` static validation (header, items, seat labels unknown/duplicate/case, quantity-for-seated, seats-for-unseated, promo_code format, tt of other event, max_per_order counting seats) -> **idempotency lookup** (hash = event + lines merged by tt + seats lower-cased and sorted + promo upper-cased; replay returns the stored 201 and touches no promo, seat or redemption; differing code or code-vs-none = 409 `idempotency_conflict`) -> state checks in this order: `400 invalid_promo_code`, `409 sales_closed`, `409 promo_code_exhausted`, `409 promo_code_already_used`, `409 sold_out` / `409 seat_unavailable`. A replay must win even if the code was deactivated, exhausted or the seat is now held. All state checks and writes (promo UPDATE, seat UPDATE, order insert) in one transaction; a failed request stores nothing. Test: replay after deactivation and after the seat sold out | planner (diff); J23 + J24a tests |
| C3 | Money accounting. Refund per ticket = `price_paid + tax`, event cancel = `price_paid + fee + tax` (twist-2:83-84). Summary `fees_cents` = fees of tickets in paid orders minus fees actually refunded (so a normally refunded ticket keeps its fee; a ticket voided by event cancel does not); `tax_cents` = tax of tickets in paid orders not void. Replace D58. Add check query I36: net = sum over tickets of paid orders of (price_paid + fee + tax - refunded_cents), and `refund.amount_cents = sum(refunded_cents)` of its tickets. Tests: refund one ticket with a fee, then cancel the event; zero-fee case; tax half-up .5 case. J22 fixes the stored `refunded_cents` in the same transaction as the void | planner (diff); J22 test |
| C4 | Seat and promo state under expiry, and where guards ship. (a) A pending order past `expires_at` that the sweeper has not yet processed reads as released: the seat map shows `available`, `remaining` counts the seat, order create may take the seat (lazy release of that order in the same transaction, ids ascending), and promo `redemptions`, `promo_code_exhausted` and `promo_code_already_used` ignore it. Reuse the existing lazy-expiry path used for quantity (N-id in J14); do not add a second mechanism. (b) Guard proofs ship with the code (hard rule 7, gate-G2.md:39 precedent): J24a owns I29 guard proof (drop the conditional seat UPDATE, test must fail), seat validation X-cases, PATCH seats/quantity 400, max_per_order counting seats, release on expiry/cancel/refund, 5,000-label create in one bulk statement; J23 owns the guard proofs for I27 and I28. (c) Split J24b: J24b1 = import rejects seated rows + seat in check-in, attendee list and CSV `seat` column (output only, T2, cut last of the T2 work); J24b2 = waitlist seat promotion (T2, cut with J25b). Cut order: J25b, J24b2, J27 trimmed, J24b1 | planner (diff); J23, J24a tests |
| C5 | Transfer and code visibility. (a) One viewer-aware ticket serializer `serializeTicket(ticket, viewer)`; J22 introduces it with today's behaviour, J25 changes the rule. `code` is returned only to the current holder (email match, case-insensitive) and to org owner/staff of the event (team scope as Addendum A). It applies to every ticket-bearing response: order create/get/pay/refund, `/me/orders`, `/me/tickets`, GET ticket, **the transfer 200 itself (the caller is the old holder, so no `code`)**, attendee list, check-in, webhook payloads. (b) Transfer is one conditional `UPDATE tickets ... WHERE id=$1 AND status='valid' AND lower(holder_email)=$2 AND transfer_count<3 AND <event published and not started> RETURNING`; on 0 rows a diagnostic read in the same transaction picks the response in this order: not holder or unknown = 404, then `ticket_void`, `ticket_checked_in`, `transfer_closed`, `transfer_limit_reached`. Body 400 (`to_email` invalid or same as holder) comes after the 404 and before the 409s. Check-in is one conditional `UPDATE ... WHERE code=$1 AND status='valid'`, so the old code returns 404 after a transfer. Transfer takes only the ticket row lock (plain read of the event, no event or order lock) so it cannot deadlock with refund (order then tickets ascending) or event cancel. (c) Tests in J25: transfer vs old-code check-in, vs refund, 10 parallel transfers = 1 x 200 and rest 404, 4th = 409, 0 x 5xx; guard proof for the conditional UPDATE | planner (diff); J25 tests |

## Tiers and parallel jobs
| Job | Tier | Decision |
|---|---|---|
| J22 pricing core | T1 | Approved, first, prerequisite of all. Hard timebox 40'. If it passes 45', split refunds/ledger (R181-R182) into J22b, which may run beside J23/J24a but merges before J25 (J25 edits refund paths) |
| J23, J24a, J25 | T1 | Approved as parallel makers after J22, only with C2 and C5 applied. J23 and J24a both touch order create: J22 leaves the two no-op hooks; merge order J23, then J24a (rebase), then J25. Disjoint migrations and route modules |
| J24b1 | T2 | Approved (new, C4). Prereq J24a |
| J24b2, J25b | T2 | Approved, cut first |
| J27 docs | T2 | Approved; may start after the freeze; no CONTRACT behaviour change (hard rule 9) |
Cut order if behind: J25b, J24b2, J27 trim, J24b1. Never J22, J23, J24a, J25, and never an I27-I38 guard or a role-matrix row (X for roles) per TWIST §7.

## Missed (nobody has checked yet; every line has an owner, §11)
| Id | What | Owner |
|---|---|---|
| M1 | Schedule has no slack: freeze 17:30, 2h37 from receipt. Rule: any job not merged at 16:45 is cut to its T1 core; anything unmerged at 17:30 is parked and written as an accepted-risk row in TWIST-LOG and DECISIONS (TWIST §5 "After 17:30") | orchestrator (checks at 16:45 and 17:30) |
| M2 | Usage: no reading in STATUS for this twist (TWIST §7 needs U0 before J22 and a reserve of 30 pts). Not seen in files at G2 | orchestrator + scribe, token-proxy row before J22 |
| M3 | 5,000-label seated create: body size limit, seat table bulk insert time, seat map pagination default and cap, and the `seats` page for a 5,000-seat type under load | J24a test; test-breaker step 7 |
| M4 | Partly eligible order with price 0 + fee, 100% discount + fee, and 100,000,000 x 1000 tickets overflow in BIGINT (`(x*bps+5000)/10000`) | J22 test X-price boundary; test-breaker |
| M5 | Webhook `ticket.transferred` payload goes through the same serializer (no `code`); `transfer_count` appears in ticket responses; webhooks for lead-scoped hooks (twist 1 filter) on a transferred ticket | J25b test (or accepted risk if cut) |
| M6 | Promo list pagination cap and cursor scope for team-scoped staff (events they do not cover must return 404, not an empty list) | J23 test X role matrix |
| M7 | Previous gate (twist 1, gate-G2.md:58-68) re-read: M2 and M6 have DECISIONS rows (DECISIONS.md:27-33, tier `read`); M1, M3, M4, M5, M7 owners not re-verified; M8 (503 path for lock sites) has no evidence row in `work/checks.md` that I can match (grep count 8 hits for 503/lockOrgFor/J20, not read line by line) | scribe, before G3; pre-G3 #9 |
| M8 | New 503/lock paths added by the promo and seat UPDATEs and transfer: pool, lock and statement timeout tests (pre-G3 #9) | J23, J24a, J25 each add one; orchestrator checks at pre-G3 |
| M9 | Old tests to change by name for B1-B14 were listed from the delta, not verified against the repo (`NOT RUN`: no shell) | each maker runs the grep listed in its job; scribe records the file list |
| M10 | Hidden-test risk accepted: D52 (refunded order blocks promo reuse), summary fee/tax reading (C3), transfer code hidden even in the transfer response, order of `invalid_promo_code` before `sales_closed` | scribe: accepted-risk rows in DECISIONS (D61-D71 range), planner right after the gate |
