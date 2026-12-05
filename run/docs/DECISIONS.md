# Decisions

Every gate decision, every default used without an answer, and everything we chose not to do. Table only, from the first row — no bullet preamble (a mixed format needed a duplication fix in the 2026-12-03 run).

| Id | Time ET | Decision | Rule / reason | Gate | Who (judge / human / default) |
|---|---|---|---|---|---|
| D-G1-1 | 11:23 | M1 N4/D30 refund in fully refunded order = `invalid_order_state`; accepted risk, medium hidden-test risk | G1 Missed M1; spec :251 | G1 | judge |
| D-G1-2 | 11:23 | M2 A22/D46 refund without `Idempotency-Key` = 400; accepted risk: a helper may omit the key | G1 Missed M2; spec :215, :256 | G1 | judge |
| D-G1-3 | 11:23 | M6 N13 relative `cover_url`; accepted risk, medium | G1 Missed M6; §1.3 no Host reflection | G1 | judge |
| D-G1-4 | 11:23 | M11 `package.json` in `run/`, differs from JUDGE-RULES §10 layout text | G1 Missed M11; A40 | G1 | judge |
| D-G1-5 | 11:23 | M13 first commit 7ade3c6 at 10:44:33 ET, before 10:45; kept | G1 Missed M13; risk belongs to the human | G1 | human |
| D-G1-6 | 11:23 | M14 250 MB worst-case upload memory with hand-written multipart parser (N1); accepted risk | G1 Missed M14; guarded by X56/X59 | G1 | judge |
| D-G1-7 | 11:23 | A31 opaque tokens, differs from SCAFFOLD.md:22 JWT hint | Logout revokes at once (spec :144), no `@fastify/jwt` | G1 | judge |
| D-G1-8 | 11:23 | C-4 total lock order (event → ticket types asc → org → orders/tickets asc) and 40P01/40001 retry (max 3, then 503) | G1 C-4; CARD C2 rule 7; spec :185, :189 | G1 | judge |
| G1-V | 11:23 | Result: CONDITIONAL APPROVE; closes when C-1..C-5 diffs land and the judge re-reads them. Escalations: 0 | gate-G1.md | G1 | judge |
| G1-CARDS | 11:23 | Cards C1 `roles`, C2, C3, C4 (4 of max 4); escape hatch = one in-process loop runner; domain pack (3 files) and mapping table R1..R145, A1..A40 approved | JUDGE-RULES §9 | G1 | judge |
| G1-TIERS | 11:23 | J1-J13 (J1, J2, J3, J4, J11, J5, J12, J6, J9, J7, J10, J8, J13) T1; J14 T2; J15 T3 only with C-5; T2 clauses in T1 jobs stay in the job, cut last-but-one | gate-G1.md Tiers | G1 | judge |
| G1-PAIRS | 11:23 | Parallel pairs J4 ∥ J11, J5 ∥ J12, J6 ∥ J9, J7 ∥ J10 approved subject to C-2, C-3; serial J1 → J2 → J3, pairs, J8 → J13 → J14 → J15 | §9 disjoint files | G1 | judge |
| G1-C1 | 11:23 | C-1: one order-create check order (401 → 404 → 400 → idempotency → 409 sales_closed → 409 sold_out) and one pay order (404 → 403 → 400 → 409 → 402) | §1.1 spec :67 | G1 | judge |
| G1-C2 | 11:23 | C-2: waitlist halves of X62/X67 become J8 tests; `expireDue` created in J5; `remaining`=0 stated as consequence of I12 | §1.2, §1.4 | G1 | judge |
| G1-C3 | 11:23 | C-3: J1 owns `tests/helpers/{http,db}.ts` and `api/src/jobs/loop.ts`; stubs listed in the job that fills them | §9 disjoint files | G1 | judge |
| G1-C4 | 11:23 | C-4: total lock order event → ticket types asc → org → orders/tickets asc; FOR SHARE on event row; 40P01/40001 retry max 3; J13 race test | §1.4; CARD C2 rule 7 | G1 | judge |
| G1-C5 | 11:23 | C-5: R144 split; R144a minimum README/HARNESS/DECISIONS in J1 (T1, never cut); R144b polish in J15 (T3) | §1.1 spec :24-26 | G1 | judge |
| D51 | 13:28 | One lock rule: team create/move/delete, member add/remove take `lockOrgFor` first, then the target user's membership row `FOR UPDATE`, then count teams (org -> membership -> team) | twist-delta-1 R171 | G2 | judge |
| D52 | 13:28 | Membership row lock makes "last team" counting race-free (X74) | R171 | G2 | judge |
| D53 | 13:28 | A lead adds a user only if the user is in a team of the union of subtrees of all teams the lead leads and the target team is inside it | C1 | G2 | judge |
| D54-D60 | 13:28 | Webhook ownership and lead-filter decisions (owner sees all; same team_id on PATCH no-op; filter at emit time; public events carry team_id; NULL-creator lead hook receives nothing; queued jobs stay; edge cases accepted); implemented in J17a/J19 | twist-delta-1 | G2 | judge |
| M6 | 13:28 | Accepted risk: a lead moving an event down via an ancestor lead role counts as "leading the new team" | twist-delta-1 M6 | G2 | judge |
| D53-U | 13:28 | D53 union reading: a lead adds a user only if the user is in a team inside the union of subtrees of all teams he leads and the target team is in that union | Addendum "that subtree" ambiguous; tests/teams-access.test.ts | G2 | judge |
| D54-O | 13:28 | D54 owner lists and deletes all org webhooks; a lead only his own | Addendum "lead only sees own"; owner full access (rule 2) | G2 | judge |
| D57-P | 13:28 | D57 public event objects carry `team_id` | Addendum "returned on every event object" | G2 | judge |
| D58-N | 13:28 | D58 a lead-scope webhook with NULL creator receives nothing; org-scope still receives | Fail closed | G2 | judge |
| D60-E | 13:28 | D60 edge cases accepted: org hook survives owner demotion; lead hook of a promoted creator gets nothing; hooks of a removed member persist | tests/lead-webhooks.test.ts | G2 | judge |
| D-C-403 | 13:28 | Event create with `team_id` of an uncovered team of the caller's own org = 403 (other org or unknown = 404) | Addendum "Events and teams"; tests/events-teams.test.ts | G2 | default |
| D-T-ROOT | 13:28 | POST team with `parent_team_id: null` explicit = root team, owner-only (same as omitted) | Addendum "Only org owners can create root teams" | G2 | default |
| D61 | 16:04 | Promo code unique per event, case-insensitive (`UNIQUE(event_id, code_lc)`) | twist-2 "matched without regard to case" | G2 twist 2 | judge |
| D62 | 16:04 | Accepted risk (medium): a paid-then-refunded order still blocks promo reuse and still counts toward the cap; refunds never release | twist-2 "pending or was paid", "Refunds never release" | G2 twist 2 | judge |
| D63 | 16:04 | One-sided window is open on the missing side; PATCH `ends_at` null allowed; `max_redemptions` may be raised or set null | spec silent; less code | G2 twist 2 | judge |
| D64 | 16:04 | Promo POST and PATCH on a cancelled event = 409 `event_cancelled`; list works; event cancel releases pending orders' redemptions, paid orders keep theirs | existing cancelled-event rules; accepted risk, medium | G2 twist 2 | judge |
| D65 | 16:04 | Duplicate seat labels at create (case-insensitive) = 400 validation_error | body invalid = 400 | G2 twist 2 | judge |
| D66 | 16:04 | Seat map of a non-published event or an unseated type = 404; imported (complimentary) tickets are transferable | resource not public = 404; "valid ticket" | G2 twist 2 | judge |
| D67 | 16:04 | Partly eligible order: discount on eligible tickets only, fee and tax on all, one redemption | twist-2 lines 71, 74 | G2 twist 2 | judge |
| D68 | 16:04 | Summary `fees_cents` = fees of ever-paid orders' tickets minus fees actually refunded (event cancel); `tax_cents` = tax of non-void tickets of ever-paid orders; accepted risk, medium | "charged and not refunded"; judge C3 replaced the delta's D58 | G2 twist 2 | judge |
| D69 | 16:04 | Amount discount has no bound below 2^53-1 and is capped per ticket by its price | twist-2 :27, :74 | G2 twist 2 | judge |
| D70 | 16:04 | `to_email` is trimmed, compared ignoring case and stored lower-cased (order holders keep original case, D25); accepted: trimming is not in the spec | twist-2 :142; judge amend | G2 twist 2 | judge |
| D71 | 16:04 | No transfer idempotency; a repeat by the old holder is 404 | twist-2 :142, :167 | G2 twist 2 | judge |
| D72 | 16:04 | Order-create check order: 401, 404 event, 400 static, idempotency lookup, `invalid_promo_code`, `sales_closed`, `promo_code_already_used`, `promo_code_exhausted`, `sold_out` / `seat_unavailable`; accepted risk, medium: `invalid_promo_code` comes before `sales_closed` | judge C2 | G2 twist 2 | judge |
| D73 | 16:04 | Accepted risk (medium): `promo_code_already_used` is checked before `promo_code_exhausted` (spec line 46 literal), which differs from the judge C2 list order | arch review #11; M10 | G2 twist 2 | planner |
| D74 | 16:04 | `promo_code`: null = absent; trimmed and upper-cased; non-string 400 validation_error; malformed 400 invalid_promo_code | spec silent | G2 twist 2 | planner |
| D75 | 16:04 | Promo PATCH: known non-editable fields, empty body, `ends_at` <= `starts_at` = 400 validation_error; unknown names ignored | spec silent; Unknown body fields ignored (CONTRACT §0) | G2 twist 2 | planner |
| D76 | 16:04 | A pending order past `expires_at` that the sweeper has not processed reads as released for seats and promo counts (clock-based effective status) | judge C4a | G2 twist 2 | judge |
| M10-a | 16:04 | Accepted risk: `GET /api/tickets/{id}` is holder-only; the earlier buyer and org owner/staff get 404; the transfer 200 never carries `code` | judge C5; twist-2 "Anyone else gets 404" | G2 twist 2 | judge |
| M10-b | 16:04 | Accepted: removing the row locks in the refund path (order, tickets, ticket types) is not detectable black-box (33/33 tests pass without them); the conditional UPDATEs carry correctness | break-J22-twist2 guard proof 2/3 | step 7 | default |
| M10-c | 16:04 | Accepted: `refunded_cents` is null on every ticket that is not void | CONTRACT ticket shape | G2 twist 2 | default |

Human overrides of a judge decision after a gate are recorded here too.

## Not done, and why
| Item | Why |
|---|---|
| X52 | 16:16 | Receiver saw 9 attempts vs cap 5: test artifact (breaker filter overcounted `/fail*` hits); DB rows exactly 5; `tests/webhook-attempts.test.ts` proves the cap with 3 workers and lease expiry (J29, ran) | doc review 2; `work/raw/step7-short-webhooks.txt` | step 8 | orchestrator |
| D1 | 16:16 | Webhook retry gap drift: J31 fixed the cause (the worker awaited all claimed deliveries); J32 removed the test-side interference (maker tests share a database with a running app). Evidence: `work/breaks/` break-J31 | spec gives attempt cap, not gap timing | step 8 / G3 | orchestrator |
| L-1 | 17:40 | Layout deviation: `Build-spec.md` is outside the layout list; the human's spec source, kept; nothing deleted | check-layout lists it | G3 C4 | orchestrator |
| L-2 | 17:40 | Layout deviation: `tools/snapshot.sh` is outside the layout list; helper added for record snapshots; nothing deleted | check-layout lists it | G3 C4 | orchestrator |
| L-3 | 17:40 | Layout deviation: `work/.gitattributes` is outside the layout list; line-ending and merge rules for work records; nothing deleted | check-layout lists it | G3 C4 | orchestrator |
| L-4 | 17:40 | Layout deviation: `work/addendum.md` is outside the layout list; twist 2 addendum text kept as a record; nothing deleted | check-layout lists it | G3 C4 | orchestrator |
| L-5 | 17:40 | Layout deviation: `work/breaks/inv-I2.md` is outside the layout list; invariant I2 break record kept with the breaks; nothing deleted | check-layout lists it | G3 C4 | orchestrator |
| L-6 | 17:40 | Layout deviation: `work/gates/gate-G2-twist2.md` is outside the layout list; separate G2 record for twist 2; nothing deleted | check-layout lists it | G3 C4 | orchestrator |
| L-7 | 17:40 | Layout deviation: `work/plan-g1-conditions.md` is outside the layout list; G1 judge conditions plan, kept as record; nothing deleted | check-layout lists it | G3 C4 | orchestrator |
| L-8 | 17:40 | Layout deviation: `work/plan-g1-revision.md` is outside the layout list; G1 plan revision, kept as record; nothing deleted | check-layout lists it | G3 C4 | orchestrator |
| L-9 | 17:40 | Layout deviation: `work/reviews/harness-review-consult.md` is outside the layout list; consult review of the harness, kept as record; nothing deleted | check-layout lists it | G3 C4 | orchestrator |
| L-10 | 17:40 | Layout deviation: `work/reviews/harness-review-external.md` is outside the layout list; external review of the harness, kept as record; nothing deleted | check-layout lists it | G3 C4 | orchestrator |
| L-11 | 17:40 | `work/twist2.md` is the human's untracked upload; saved verbatim as `work/twist-2.md` | human upload | G3 C4 | orchestrator |
| L-12 | 17:47 | `breaker-tests/load/g3-capacity.ts` kept: the load script that measured CAPACITY §4 at G3 (no Vitest load file existed) | evidence source for CAPACITY §4 | G3 C2 | orchestrator |
