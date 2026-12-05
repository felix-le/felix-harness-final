# Gate G2 (twist 1, Addendum A: Teams)

Verdict: APPROVE WITH CONDITIONS (3 blocking conditions, 0 escalations). One planner diff run, then J16 starts. Rule basis: JUDGE-RULES §9b, TWIST §3.1.
All evidence below is tier `read` (files only; nothing ran at G2, no shell). Sources: `work/twist-1.md` (spec), `work/twist-delta-1.md` (delta), `docs/CONTRACT.md`, `work/spec.md`, `api/src/routes/*` (grep).

## Role matrix check (organizer emphasis: ROLES MUST BE CORRECT)
Each group was checked cell by cell against twist-1.md rules 1-9, "Managing teams", "Events and teams" and "Leads", and against the original spec lines that still apply (spec.md:105-119, :160, :243-244, :319-322).
| Group | Result | Source lines |
|---|---|---|
| Actor/visibility set (O, S0, Sc, Sp, L, La visible; Sd, Sn, Ls, Ld invisible) | Correct. Rule 7: access flows down only, so Sp sees E and Sd does not. Rule 4 plus the "covers" definition make a NULL-team event visible to everyone | twist-1:23-25, 34-36 |
| R1 event routes (404 before 403 before 400) | Correct (rule 8). The count of 15 is right: 11 in R1, plus cancel, pay, order cancel, refunds | twist-1:36; delta:26, 144 |
| R1b pay / order cancel of another's order: O, S0 and covering staff 403, non-covering staff 404, buyer always succeeds | Correct. Spec.md:119 is kept for owner and staff; rule 8 turns it into 404 for invisible events; rule 9 covers the buyer | twist-1:36, 38 |
| R1c event cancel: owner-only, lead and member 403, invisible 404 | Correct. Rule 5 lists only refunds, ledger and webhooks for leads; spec.md:160 stays owner-only | twist-1:33; spec.md:160 |
| R3 team CRUD (root owner-only; child by lead of the parent or an ancestor; PATCH and DELETE owner-only; GET for any member) | Correct | twist-1:9-17, 41 |
| R4 member add and remove (first-team and last-team owner-only, self-removal included, 409 `already_member` for any role, 404 for not-in-team) | Correct, apart from the D53 wording (C1) and the X75 order conflict (C3) | twist-1:42-45 |
| R5 event team_id on create and move (owner; lead of current AND new team; never to null for non-owners; same value is a no-op) | Correct. Leading via an ancestor is the delta's reading of "leads an event" (twist-1:25); accepted | twist-1:50-55 |
| R6 refunds (lead of E 201; lead of another visible event 403; invisible 404), ledger (filtered rows and summary), webhooks (lead creates, lists and deletes own only) | Correct. Non-lead staff stay 403 (spec.md:243-244, :319-322) | twist-1:57-62 |
| R7 rule 3 and owner bypass | Correct | twist-1:30-32, 45 |
No cell is wrong. The only role-level change is the D53 reading in C1.

## Decisions asked
| Id | Decision | Rule applied |
|---|---|---|
| D53 | Reject as written; take the amended form in C1 (union of the subtrees the caller leads) | §1 [SPEC] wording "their subtree ... that subtree" (twist-1:42); §6 closest to wording |
| D54 | Approve: the owner lists and deletes every org webhook; a lead only their own | §1 [SPEC] rule 2 "owners keep full access ... as before" (twist-1:31), "lead only sees and deletes their own" (twist-1:61) |
| D55 | Approve: the same team_id on PATCH is a no-op | §1 [SPEC] "Changing an existing event's team_id" (twist-1:52); §6 less code |
| D57 | Approve: public event objects include team_id | §1 [SPEC] "returned on every event object" (twist-1:19); §3 response fields = spec fields |
| D58 | Approve: a lead-scoped webhook with a NULL creator receives nothing | §1 priority 3 security (least privilege); spec silent |
| D59 | Approve as accepted risk: jobs already queued stay; no re-filter at retry | §1 [SPEC] "when the event fires" (twist-1:61); needs a DECISIONS row (owner in Missed M2) |
| D51, D52, D56 | Approve (one lock order org -> membership -> team; filter at write time) | §1 priority 4 invariants under load; hard rule 7 |
| G2-E1..E3 | None. Every open item is decided by spec wording or by §1 priority order | §7 (human rule: escalate only outside the spec) |

## Blocking conditions (3; each needs a planner diff, no full CONTRACT)
| Id | Condition | Owner |
|---|---|---|
| C1 | R155, D53, X75, R4 rows: a lead adds a user only if the user is in a team inside the subtree of any team the lead leads (the union of the lead's own subtrees), and the target team must also be in that union. Keep the tested cases: lead of T, user in TM, add to TS gives 201; user in no team gives 403; user only in a sibling subtree gives 403. Add one case: lead of TM and of TS, user only in TS, add to TM gives 201 | planner (diff); J16 test |
| C2 | File ownership of the 15 routes: publish, GET event and PATCH event live in `api/src/routes/events.ts` (events.ts:92, 98, 122), which J17a edits, but J17b's text claims "publish" and its files list has no events.ts. Fix: J17a owns coverage for those 3 routes and their cells in its own test; J17b owns the other 12 routes; the J16 route table tags each route with its owning job. X71 (count = 15, all routes) runs after the J17a, J17b and J19 merges, so no job needs another job's code to pass. J17b rebases on J17a before its breakers | planner (diff); J16 helper |
| C3 | X75 says non-member `user_id` gives 404 "before 403", while R4 and the check order say the manage-right 403 comes first. Write one rule: manage 403 -> user 404 -> first-team and subtree 403. X75 and R4 must both state it; an unknown or other-org `parent_team_id` on POST gives 404 only after the manage right is known, and 403 for callers with no manage right anywhere | planner (diff); J16 test |
Also move the first guard tests earlier (part of C3's diff, no extra condition): X74 and X76 and the team-delete half of X77 belong to J16; the event-create half of X77 and X78 belong to J17a (hard rule 7: guards ship with the code that needs them). J20 keeps the guard proofs (remove the guard, the test must fail), X82 and cross-feature races.

## Delta checks (§9b)
- New R mapping: R146-R172 each map to I27-I32, X70-X86 or a role-matrix group; checked all 27 ids (delta:11-37).
- Broken old rules: B1-B10 each name the old test to change. No old test is deleted, all changes are additive (delta:41-55). Approved.
- Cards: C1-C4 only, 4 total, no new signal without a card (delta:129-136). Approved.
- Error codes: 4 new codes in the existing shape; contended conflicts map to 409/400/404, never 5xx (constraint registry, delta:84-96). Approved.
- Contract diff (delta:57-64): approved. J16 edits CONTRACT now; J21 may only fix wording, no behaviour (contract changes only at a gate, hard rule 9).
- Time: critical path 155' (hypothesis, unmeasured) vs elapsed 2:13 at twist arrival (twist-1.md:1; run_start 10:50). A 9 h build leaves about 6 h 45', so it fits even at x1.5 for breaker time (M7 of G1). Usage: no reading yet (see Missed M5).

## Tiers and parallel pairs
| Job | Tier | Decision |
|---|---|---|
| J16 | T1 | Approved; first job, prerequisite of all |
| J17a, J17b, J19 | T1 | Approved. Parallel set J17a, J17b, J19 after J16, only with C2 applied (three makers, disjoint files: J19 shares one `routes/checkin.ts` hunk with J17b) |
| J18, J20 | T1 | Approved; serial |
| J21 | T1 matrix, T3 docs | Approved. J15 unparks after J21 |
Merge order: J16, J17a, J17b (rebase on J17a), J19 (rebase on J17b), J18, J20, J21. J18 depends on J17a, J17b and J19 as drawn. Cut order: J21 docs first, then X83, then X82; never X84, X85 or any role-matrix row (this overrides delta:259, where X84-X86 were cuttable).

## Missed (nobody has checked yet; every line has an owner, §11)
| Id | What | Owner |
|---|---|---|
| M1 | J16 is large (migrations, 7 routes, predicates, serializer, member removal, helpers, R3/R4/R7 tests) with a 45' estimate. If the maker passes 600k tokens (SKILL.md:94) split it into J16a (migrations, predicates, serializer, helpers, member removal) and J16b (routes, R3, R4) | orchestrator, at the J16 usage reading |
| M2 | Webhook edge cases the addendum leaves open: an org-scope hook keeps receiving everything after its owner is demoted; a lead-scope hook after its creator is promoted to owner receives nothing; hooks of a removed org member persist. Add D60 as an accepted-risk row plus D59 row in DECISIONS, and one test in J19 | planner (D60) + scribe (DECISIONS) + J19 test |
| M3 | Cursor scope for restricted callers (caller kind and user id) and `?q=` leak (X72) not yet reviewed; migrations, `visibleOrder` query and CSV streaming filter location also unreviewed (delta:290) | J17b test X72; test-breaker in J21 |
| M4 | A lead creating a team under a parent that does not exist: 404 vs 403 (see C3 wording) | J16 test |
| M5 | `work/STATUS.md:26` shows `last_usage_reading` as "—"; TWIST §7 needs a reading before J16 (budget 15 pts for G2) | orchestrator: one usage reading before J16; scribe: token-proxy row |
| M6 | Lead moves an event down via an ancestor lead role (L: TM to TMJ gives 200) is the delta's reading of "leading the new team"; a hidden test could mean an explicit lead row on the new team (low risk) | accepted-risk row in DECISIONS (scribe) |
| M7 | G1 Missed lines re-checked (§11): M1, M2, M6, M13, M14 have rows D-G1-1..6 (DECISIONS.md:7-12, tier `read`). M3, M4, M5, M7-M12, M15 owners (jobs and orchestrator) were not re-verified here: `NOT RUN` | scribe, before G3 |
| M8 | Concurrent teams work adds `lockOrgFor` waits on event create with team_id; a pool or lock-timeout path (503) test for the new lock sites is not planned | J20 test (503 path, pre-G3 #9) |
