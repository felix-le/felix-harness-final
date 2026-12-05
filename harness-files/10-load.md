# 10 — Correctness under load and robustness

**In short:** judging criterion 3 means **concurrency and robustness**, not scale. Estimate the load with arithmetic, measure it at G3, and never let a normal conflict turn into a 5xx. Checked by the **test-breaker**.

## 0. Capacity estimate (step 1b)

System-design thinking in **two tiers**:

1. **Tier A, business scale (the story):** registered users, DAU, actions per user per day → requests per day → average QPS (÷ 100,000 s) → peak = 2 × average. For a seed-stage startup this is tiny.
2. **Tier B, the judges' load test (the numbers that drive config):** virtual users, sustained rate, spike, write share, share aimed at one row (hot row). The app runs as one compose stack with no horizontal scaling, so the load test is the real constraint.
3. **DB connections** by Little's law: L = λ × W, where W **includes lock wait**, not only query time. Pool = L plus headroom. Also check the closed model: virtual users / RPS = the slowest response the judges' tool tolerates before it throttles itself; `paced()` uses an open model so slow responses are not hidden.
4. **Hot row (only when card C2 is on, details in cards/C2-contention.md):** writes on one row run one at a time; ceiling ≈ 1 / lock hold time (round trips + commit fsync). The race is **a separate burst** (drain time = writes × hold time), judged right / wrong, not by p95. Keep locks short: one conditional `UPDATE` for a one-row change; lock several rows (`ORDER BY id FOR UPDATE`) only for multi-row updates (a transfer, a booking touching several rows). **Insert-time overlap checks** (C3) under parallel load can create wait cycles; see cards/C3-state-time.md.
5. **Resources:** storage = rows × row size (per day / year for tier A, per judging run for tier B); bandwidth = RPS × request / response size; CPU-heavy calls (argon2) as utilisation ρ = logins/s ÷ (min(libuv threads, cores) ÷ hash time), must stay < 1; never hold a DB connection while hashing; memory = process + pool + working set.
6. **Typical latency per hop** (network, validation, auth, DB, serialisation). These are typical values, not percentiles (percentiles do not add up); the gap to the p95 target is the room for queueing.
7. **Topology:** one instance, no load balancer (one compose stack). State what breaks first and the scale path (stateless API + tokens → replicas behind a load balancer, total pool ≤ `max_connections`; then the DB).
8. **Trade-offs:** vertical vs horizontal scaling, SQL vs NoSQL, pessimistic vs optimistic locking, fail closed vs stay available (CAP only applies once there are replicas), idempotency, durability, caching, sync vs queue, isolation level, read replicas, pagination, password-hash cost. Each choice cites a number, the cost accepted and when we would switch.
9. **Measure again** the same tier-B profile at G3 (sustained, then spike) as §0b says, with the assumption next to each measured number.

**Tone:** the author is an engineer with little hands-on experience of large systems, so the docs must show *enough knowledge, honestly*: show the arithmetic instead of showing off; use terms (QPS, Little, CAP, vertical / horizontal) only where the numbers need them; mark unmeasured numbers `hypothesis`; no "enterprise-grade" or "infinitely scalable"; the Limits section says plainly what we do not know. Judges and recruiters trust measured numbers more than claims.

Worth stating in the docs: real user load is hundreds of times smaller than the load test. Saying so, instead of designing for scale, is a sign of experienced system design.

The result lives in `docs/CAPACITY.md`. The planner writes §1–3 (tier A, tier B, config); the human answers at most 3 questions (wait for the human's reply; defaults shown, never auto-applied on a timer); the test-breaker fills §4.

The numbers in §1 below are **starting defaults**. On the day every number needs a derivation in CAPACITY.

## 0b. How to measure

The core keeps only **how to measure**; the numbers of a spec live with that spec. Every number points to its source file and is `ran`.

- **h (lock hold time):** measured directly = race burst drain time ÷ number of writes.
- **argon2 hashes/s (C1 `token` / `roles`):** a burst of 100 parallel registers and 100 parallel logins; record hashes/s and p95.
- **DB size:** measured on a **fresh DB** before and after exactly one load run, not the whole suite history. If it cannot be measured, drop the row; never leave it INCONCLUSIVE and still PASS (06-judge-rules.md §7b).
- Record the machine (CPU, whether the client runs on the same machine) next to every number.
- **Sustained:** `paced()` + `latencyStats()` in one Node process.
- **Spike (several processes, no new package):** run N Node processes (`node:child_process`), each `paced()` at RPS / N, collect all raw latencies in one place, then call `latencyStats()` once. Default N = CPU cores − 2, at most 8 (to be checked).
- **Client send lag:** record the p95 of the send lag. Above 10 ms (threshold to be checked) the spike row is **INCONCLUSIVE** with that reason, never PASS.
- **Partly overlapping parallel writes (C2 + C3):** 50 requests on one resource with shifted time ranges; expect 0 × 5xx.

### Defaults (hypothesis until run-5)

| Item | Default target |
|---|---|
| 200 RPS × 60 s, spike 500 RPS × 10 s | 0 × 5xx |
| p95 sustained | < 300 ms |
| p95 spike | < 1 s |
| h (lock hold time) | 3–10 ms |
| argon2 | ≈ 80 hashes/s |
| 50 opposite-direction transfer pairs | no deadlock |

Keep assuming h = 3–10 ms until measured.

**One source for limits:** the body limit and every timeout are derived by the planner in `docs/CAPACITY.md` §3; 08-stack-scaffold.md §4 only points there and keeps fallbacks.

## 1. DB config (Q91–Q95)

| Item | Value |
|---|---|
| Pool | 20 connections |
| Pool exhausted | a request waits at most 5 s, then gets a JSON 503. Never hangs |
| `statement_timeout` | 5 s |
| Isolation | `READ COMMITTED` + `SELECT … FOR UPDATE` (no SERIALIZABLE) |
| Deadlock (40P01) | retry at most 3 times, then 503 — **except a normal conflict between requests**, which is a 409 or a retry with jitter (C3). Lock in a fixed order to avoid deadlocks in the first place |

## 2. Invariant patterns

- **Unique:** a DB constraint; catch `23505` and answer 409 (Q96).
- **CHECK:** simple invariants live in the DB, e.g. `CHECK (balance >= 0)`.
- **Atomic update:** `UPDATE … WHERE <condition> RETURNING …` instead of read-then-write.
- **Several rows:** `FOR UPDATE` in ascending id order.
- **History rows** in the same transaction as the change.

The day's invariants: `work/domain/invariants.md` (from cards C2, C3).

## 3. Robustness

- [ ] `restart: unless-stopped`. Catch every error; the process never dies (Q98)
- [ ] One bad request never brings the server down: breakers send dirty requests, then check `/health` is still OK
- [ ] 1000 parallel requests: none hangs, the server is alive afterwards (W28)
- [ ] The `/health` check runs `SELECT 1` (Q100)

## 4. How the breaker checks

- Fire in parallel as §0b says, then compare state before and after.
- After every load run, run the global invariant queries.
- Load tests are their own group, run on T1 jobs and at G3 (Q127). Any `api/` change after step 7 → run again (05-verify.md §6).
