# Gate G1 (judge)

Result: CONDITIONAL APPROVE. Cards, domain pack, mapping table, tiers and the four parallel pairs are approved. G1 does not close until one planner run lands diffs for C-1..C-5 (diffs only, never the full CONTRACT). The judge re-reads those diffs only. This is not a whole-plan rejection (0 of 2 used). Escalations: 0 (G1-E: none).

Inputs read: `work/plan.md` (incl. G1 revision block), `docs/CONTRACT.md`, `docs/CAPACITY.md` §1-3, `work/domain/*`, `work/requirements.md`, `work/spec.md`. Not read: `work/reviews/`, any reasoning column. Evidence tier of this gate: `read` (no shell, `work/checks.md` has no rows, `work/raw/` not consulted); arithmetic re-computed by hand, tier `read`.

## Blocking conditions (5; each needs a plan/contract diff; owner = planner, one run)
| Id | Condition | Evidence | Rule |
|---|---|---|---|
| C-1 | CONTRACT contradicts itself on the order-create check order. §0 says `401 -> idempotency lookup -> 404 event -> 400 -> 409`; §2 says `401 -> 404 event -> 400 -> idempotency lookup -> 409 sales_closed -> 409 sold_out`. Keep §2 (spec :67 puts 409 last; N15 Option 1 = 404 first). Rewrite CONTRACT.md:12 to match :106. Also state the pay order once: `404 -> 403 -> 400 invalid_card -> 409 invalid_order_state -> 402` (D21, X20 already say it; CONTRACT:99 does not). | CONTRACT.md:12 vs :106; plan.md:191; attack-cases.md:26 | §1.1 SPEC :67, §3 check order must be one final order |
| C-2 | Job order breaks two tests. (a) X62 "import respects waitlist" is assigned to J10 (plan.md:297, order 7) but `waitlist_entries` is created in J8 (migration 070, order 8). (b) X67 is assigned to J5/J6/J8/J10 (plan.md:296) but needs a waitlist; `expireDue` lives in J6 `orders/expiry.ts` (plan.md:283) yet J5 (order 5) must call it. Fix: waitlist halves of X62 and X67 become J8 tests; `expireDue` is created in J5 (or J5 uses only the `expires_at > clock_timestamp()` predicate and J6 adds the sweeper); CONTRACT.md:13 "public `remaining` returns 0 while the waitlist is non-empty" is stated as a consequence of I12 (release + promotion in one transaction), not a query that joins `waitlist_entries` before 070. | plan.md:276-287, :296-297; CONTRACT.md:13; invariants.md:18 | §1.2 hidden test, §1.4 invariants under load; a maker cannot make its own acceptance test green |
| C-3 | Shared files have no owner, which breaks the parallel pairs. (a) `outbox-stub.ts` is filled by J11 and `inventory-stub.ts` by J8, but neither job lists the stub in its files (plan.md:276, :280, :287, :303). (b) No job owns shared test helpers (register, org, event, ticket type, order, DB reset); J1 lists only 3 test files. (c) Two loops (sweeper J6, webhook worker J12) need one loop runner. Fix: J1 creates `tests/helpers/{http,db}.ts` and `api/src/jobs/loop.ts` (try/catch + re-arm); each later job adds only `tests/helpers/<job>.ts`; stubs are listed in the file list of the job that fills them. | plan.md:276, :280, :287, :303 | §9 pairs must have disjoint files; SCAFFOLD escape hatch "one piece" |
| C-4 | Lock order is incomplete and one race is not tested. Plan lists `ticket types -> org -> orders/tickets` (plan.md:246) but event cancel locks the event row first (invariants.md:27, CONTRACT.md:143) and order create takes an FK key-share lock on the event row after the ticket-type locks. That gives a deadlock (40P01) or an order created on an event cancelled a moment earlier (I21). Fix: one total order `event row -> ticket types asc -> org -> orders/tickets asc`; order create, import and waitlist join take the event row `FOR SHARE` first and re-check `status='published'` and not started under the lock; `40P01`/`40001` retried (max 3), never 500. Add J13 test: parallel orders + pay + refund + check-in racing cancel gives 0 x 5xx, I1, I4, I21 hold. | plan.md:246, :267, :300; invariants.md:27 | §1.4 invariants under load; CARD C2 rule 7 (row locks in ascending order); spec :185, :189 |
| C-5 | Tier rejected: R144 is entirely T3 / cut-first (plan.md:310, J15 row :290). README (architecture, run tests, known limitations), HARNESS.md and DECISIONS.md are spec submission items (:24-26). A cut of J15 would leave pointer stubs only, which fails a [SPEC] item. Split R144: the minimum content (README run/test/limitations, HARNESS.md setup + file map, DECISIONS.md with every D and decision-table row) is written in J1 and appended by the scribe at each job boundary (T1 floor, never cut); J15 keeps only polish, BEYOND-SPEC and TRACEABILITY (T3). | plan.md:276, :290, :310; spec.md:24-26 | §1.1 SPEC; `/speedup` never cuts spec acceptance criteria (SKILL.md) |

## Decision table (Option 1 / Option 2 as printed in plan.md:135-196)
| Id | Decision | Rule applied |
|---|---|---|
| A1 | Option 1 (404) | §1.1: ids opaque (:37), 404 before 400 (:67); no malformed class exists, so the §3 default (400) does not apply; both statuses stated at CONTRACT:21 |
| A2 | Option 1 | §3 always: unknown route 404 |
| A3 | Option 2 (400) | §1.1: status table :54-63 has no 415 and "use exactly these codes" (:69); beats the §3 default |
| A4 | Option 1 | §1.1 :63 (413) |
| A5 | Option 2 | §3 400; hidden test "wrong types" (:348) |
| A6 | Option 1 | §3 400 |
| A7 | Option 2 | §1.1 :56 invalid input is 400; silent dropping stores what was not sent; §6 |
| A8 | Option 2 (`ticket_void`) | §1.1 :289; `event_cancelled` (:179) lists no check-in |
| A9 | Option 1 | §6: spec has no window (:287-289); less code |
| A10 | Option 1 | §1.1 :119 |
| A11 | Option 1 | §1.2: public routes need no auth (:163-164) |
| A12 | Option 1 | §1.1 :198 no status filter |
| A13 | Option 1 | §1.1 :305 every status |
| A14 | Option 1 | §1.1 :279 search needs a name |
| A15 | Option 1 | §1.1 :270 "pending order for 1 ticket" |
| A16 | Option 1 | §1.1 :268 lists only remaining=0 and duplicates |
| A17 | Option 1 | §1.1 :177, :179 block only cancelled |
| A18 | Option 1 | §1.1 :173 needs the stored other value |
| A19 | Option 2 (400) | §3 invalid input 400 |
| A20 | Option 1 | §3 400; :206 all-or-nothing |
| A21 | Option 1 | §1.1 :217 different body is a conflict |
| A22 | Option 2 (400) | §6 closest to wording: :256 "same way as orders", :215 required, :243 lists the header (risk, Missed M2) |
| A23 | Option 1 | §3 400 on empty; dedupe harmless |
| A24 | Option 1 | §1.1 :257 "each refund writes one refund entry"; amount 0 keeps :264 true |
| A25 | Option 1 | §4 no extra behaviour; spec lists no filter |
| A26 | Option 1 | §1.1 :84 oldest first by unique `seq` |
| A27 | Option 1 | §1.1 :84 cursor not issued by us is 400 |
| A28 | Option 1 | §1.1 :246 `204` |
| A29 | Option 1 | §1.1 :185 refunds only "paid for"; :264 sums stay equal |
| A30 | Option 1 | §1.1 :145 "even with the right password", sliding window |
| A31 | Option 2 (opaque) | §1.1 :144 logout rejects the token; less code, no `@fastify/jwt` (§6); SCAFFOLD.md:22 says JWT is not a contract; recorded as a choice differing from SCAFFOLD, with reason |
| A32 | Option 1 | §1.1 :329; CONTRACT:140 wins over the table text (`order.paid` = `{order, tickets}`, codes stripped) |
| A33 | Option 1 | §1.1 :322 "list of attempts" |
| A34 | Option 1 | §1.1 :185, :257 one refund per order |
| A35 | Option 1 | §1.1 :180, :283 |
| A36 | Option 1 | §6: spec silent; :185 allows started events; less code |
| A37 | Option 1 | §1.1 :209 |
| A38 | Option 1 | §2 hidden test "huge strings" (:348); [NGẦM] needs BEYOND-SPEC row + test |
| A39 | Option 1 | §1.1 :34 one store, one volume |
| A40 | Option 1 | human decision A40; spec :22-23; clean-clone check (VERIFY §6) mandatory |
| N1 | Option 1 (hand-written) | §4 package outside SCAFFOLD list forbidden; not needed, so no §7 escalation; guarded by X56/X59 |
| N2 | Option 1 | §1.1 :338 rejects only hosts that resolve to blocked addresses |
| N3 | Option 2 (400) | §1.3 security: userinfo in a stored URL leaks via list and logs (:346); hidden-test risk low |
| N4 | Option 2 (`invalid_order_state`) | §6 literal :251 "others return 409 invalid_order_state"; medium risk, Missed M1 |
| N5 | Option 1 | §1.1 :211, :270, :333 |
| N6 | Option 1 | §1.1 :269 FIFO; avoids queue jumping, keeps I12; needs BEYOND-SPEC row + J8 test |
| N7 | Option 2 (400) | §1.1 :67 400 before 409; :223 |
| N8 | Option 2 (`sales_closed`) | §1.1 :209 window is a precondition; D18 |
| N9 | Option 2 (in-process) | §1.1 :145; tests reset with `down -v` (:34); CAPACITY.md:92; single node stated |
| N10 | Option 1 | §1.1 :230 "even if still pending" |
| N11 | Option 1 | §6 less code |
| N12 | Option 1 | §1.1 :297 "a ticket type name" |
| N13 | Option 2 (relative) | §1.3 no Host reflection; :313 gives no form; medium risk, Missed M6 |
| N14 | Option 1 | §1.1 :169 example `HH:mm` |
| N15 | Option 1 (404) | §1.1 :67; CONTRACT:12 contradicts, see C-1 |
| N16 | Option 1 | §1.1 :36 |
| N17 | Option 1 | §1.1 :185 |
| N18 | Option 1 | §1.1 :146 |
| N19 | Option 1 (503) | §2 [NGẦM] safety net; BEYOND-SPEC row + 503-path tests (pre-G3 #9) |
| N20 | Option 1 | §6 codes are random, exact match is less code |

## Cards, domain pack, mapping (JUDGE-RULES §9)
- Cards: C1 `roles` with reason, C2, C3, C4 = 4 (max 4). S1-S8 each map to a card or a fallback row (plan.md:17). Approved.
- Escape hatch: approved as one piece, "in-process loop runner" shared by sweeper and webhook worker, <= 30', named fallback in plan.md:15 (see C-3c).
- Domain pack: 3 files present (`contract-decisions.md`, `invariants.md`, `attack-cases.md`). Approved.
- Mapping table (plan.md:24-112): checked R1..R145 and A1..A40 against `work/requirements.md`; every id appears with an invariant or T1 item (tier `read`). Approved.
- Q3, Q14: R27 login limiter is spec-mandated (:145); accepted, no other limiter allowed (§4). No escalation: security items A30/A31/N9 are all decided by spec lines (human rule: escalate only outside the spec).

## Tiers
- J1 T1 (always). J2, J3, J4, J11, J5, J12, J6, J9, J7, J10, J8, J13 T1 (contested, state, auth, upload and webhook items are T1 items of C1/C2/C3 or prerequisites). Approved.
- J14 T2 (R17 tuning, indexes also made per table): approved; the G3 load group still runs.
- J15 T3: approved only with C-5 (R144 minimum moves to T1).
- T2 clauses in T1 jobs (R61, R116, R123, R125-R128, R130, R132) stay in the T1 job and are cut last-but-one only (plan.md:311); the job keeps the higher tier.
- T1 floor items T1-A..T1-I each point to a test file (plan.md:21, :276). No floor clause is below T1 except R144 (C-5).

## Parallel pairs
Approved, subject to C-2 and C-3: J4 || J11, J5 || J12, J6 || J9, J7 || J10 (disjoint files, disjoint migration ranges 030/090, 040/-, 050/-, 060/080; dependencies checked: J11 needs J3, J12 needs J11, J9 needs J5, J10 needs J5, J7 needs J6). Serial: J1 -> J2 -> J3, then pairs, then J8 -> J13 -> J14 -> J15.

## Capacity (JUDGE-RULES §5)
- Arithmetic re-computed, all match (tier `read`): CAPACITY.md §1 (2,000/day, 0.02, 0.04 QPS), §2 (13,000 requests, 80 write RPS, 125 ms, 2.9 connections, h 3.9 ms, 200/s, 1.0 s, 95 ms, 18,200 rows, ~10 MB, 10,000x), §2b (5.11 M rows, 1.53 GB, 4 MB/s, rho 0.5 and 1.0, 296 MB).
- Every §3 value points to a §2/§2e line or a spec line; §4 Assumed column is filled. §2e rows have number, cost and trigger, with the gaps in M4-M6. Approved.

## Missed (nobody has checked yet; every line has an owner, JUDGE-RULES §11)
| Id | What | Owner |
|---|---|---|
| M1 | N4 / D30: refund of a ticket in a fully refunded order returns `invalid_order_state`; a hidden test may expect `already_refunded`. Medium risk | accepted-risk row in DECISIONS (scribe) + pinned test `tests/refunds.test.ts` (J7) |
| M2 | A22 / D46: refund without `Idempotency-Key` is 400; a hidden helper may omit the key | accepted-risk row in DECISIONS (scribe) + J7 test |
| M3 | X18 expects 404 for a 65,000-char id (attack-cases.md:24) but CONTRACT.md:21 says Node answers 431 above ~16 KB | J1 maker (set `maxHeaderSize` or cut X18 to <= 15,000 chars); test-breaker confirms |
| M4 | CAPACITY.md:70 totals do not sum: reads 0.2+0.3+1+4+0.5 = 6.0 ms (written 7); order create 0.2+0.3+1+5.5+0.5 = 7.5 ms (written 12). Conservative, config unchanged | planner, same G1 run (CAPACITY fix) |
| M5 | CAPACITY.md:113 worst case 4 deliveries/s is below the 37/s need (:85); the switch trigger (100/s) is the batch limit, not the worst case. Hidden receiver is local and fast | planner (one sentence); test-breaker measures drain at G3 |
| M6 | CAPACITY §1 has no source column (B1-B3 `hypothesis`); Durability row (:90) trigger has no number; N13 relative `cover_url` | planner (CAPACITY note); N13 in DECISIONS (scribe) |
| M7 | Plan estimate 245' (plan.md:305) excludes breaker wall time for 13 T1 jobs; slack 1.4 h may be gone by J8 | orchestrator: log overruns in STATUS; cut order J15 polish, J14, T2 clauses |
| M8 | `invariants.md:13` I7 CHECK text differs from `tickets_checkin_chk` (plan.md:228); A32 table text differs from CONTRACT:140 | planner aligns in the G1 run; J5 maker uses plan.md text |
| M9 | After a hold expires, `GET waitlist/me` and promotion lag the sweeper by up to 0.5 s | J8 test polls <= 2 s; test-breaker X29/X67 |
| M10 | [NGẦM] rows needing BEYOND-SPEC entries with tests: N5, N6, D27, A24, A38, N19, N3 | J15 BEYOND-SPEC + named job test (J8 for N6, J1 for A38/N19) |
| M11 | Layout: JUDGE-RULES §10 #8/#11 say `package.json (repo root)`, plan puts it in `run/`; `python3 tools/check-layout.py --phase g3 --clean-clone` never run | J1 maker + orchestrator run once after J1 and record a `checks.md` row |
| M12 | `work/STATUS.md:18` "Last green commit 9adf5e6" and `:16` "10:45 G1 deadline" look stale; `git log` is not in `work/checks.md`, so STATUS vs git is `NOT RUN` | scribe |
| M13 | First commit 7ade3c6 is dated 10:44:33 ET (STATUS.md:40), before the spec's 10:45 limit (spec.md:16). Human decided to keep it | accepted-risk row in DECISIONS (scribe); the risk belongs to the human |
| M14 | Hand-written multipart parser (N1) and 250 MB worst-case upload memory (plan.md:315) | security-breaker X56/X59 in J10; accepted-risk row exists in plan |
| M15 | argon2 native build on the Docker base image and `docker compose include` support (needs Compose >= 2.20; plan has a fallback) | J1 maker; clean-clone check (VERIFY §6) |
