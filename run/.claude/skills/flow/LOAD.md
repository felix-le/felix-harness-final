# LOAD — correctness under load and robustness

"Under load" means concurrency and robustness, not scale. Checked by `test-breaker`.

The numbers below are starting defaults. On the day, each value is derived in `docs/CAPACITY.md` (step 1b) from assumed load inputs, and measured at G3.

## Capacity method (step 1b)
Two tiers, both in `docs/CAPACITY.md`:
1. **Business scale** (the story): registered users, DAU, actions per user per day → requests/day → average QPS (÷ 100,000 s) → peak = 2 × average. For a seed-stage product this is tiny.
2. **Grader load profile** (what we size for): virtual users, sustained arrival rate, spike rate, write share, and a separate race burst on one record. One compose stack, no horizontal scaling, so the grader's test is the real constraint.
3. Connections by Little's law: L = λ × W, where W **includes lock wait**, not only query time. Pool = L with headroom. Also check the closed model: VUs / RPS = the slowest response the grader's tool can tolerate before it self-throttles; `paced()` uses an open model so slow responses are not hidden.
4. Hot row (only when card C2 is on; details in `cards/C2-contention.md`): writes on one row serialise; ceiling ≈ 1 / hold time (round trips + commit fsync). Run-1 *inferred* h ≈ 0.5 ms (race 49 ms / 100 writes, not measured directly; see Measurement method); keep assuming 3–10 ms for a slower grader machine. Model the race test as a **separate burst** (drain time = burst × hold), judged on correctness, not p95. Keep the hold short: one conditional `UPDATE` for single-row changes, lock several rows in ascending id order only for multi-row updates (a transfer, a booking touching several rows).
5. Resources: storage = rows × row size (per day and per year for the business tier, per run for the grader); bandwidth = RPS × request/response size; CPU-heavy calls (argon2) as utilisation ρ = logins/s ÷ (min(libuv threads, cores) ÷ hash time), must stay < 1; never hold a DB connection while hashing; memory = process + pool + working set.
6. Typical latency per hop (network, validation, auth, DB, serialisation). These are typical values, not percentiles; the gap to the p95 target is the room for queueing.
7. Topology: one instance, no load balancer (one compose stack). State what limits first and the scale path (stateless API + JWT → replicas behind a load balancer, total pool ≤ Postgres `max_connections`; then the DB).
8. Trade-offs: vertical vs horizontal, SQL vs NoSQL, pessimistic vs optimistic locking, fail closed vs stay available (CAP only once there are replicas), idempotency, durability, cache or not, sync vs queue, isolation level, read replicas, pagination, hashing cost. Each choice cites a number, the cost accepted and when we would switch.
9. Measure the same profile at G3 (sustained, then spike) and record assumed vs measured: see Measurement method.

**One source for limits:** the body limit and every server timeout are derived by the planner in `docs/CAPACITY.md` §3. `SCAFFOLD.md` §5 only points there and keeps fallback numbers.

## Measurement method
This file keeps only **how to measure**. Numbers measured for the day's spec live in `docs/CAPACITY.md` §4. Every number must point to its source file and be `ran`.
- **h (lock hold time):** measure directly = race burst drain time ÷ number of writes (run-2 did this; run-1 only inferred it).
- **Sustained:** `paced()` + `latencyStats()` in one Node process.
- **Spike (several processes, no new package):** run N Node processes (`node:child_process`), each `paced()` at RPS/N, collect all raw latencies in one place, then call `latencyStats()` once. Default N = CPU cores − 2, max 8 (to be checked).
- **Client send lag:** record the send lag p95. Above 10 ms (threshold to be checked) the spike row is **INCONCLUSIVE** with that reason, never PASS (run-3: one process lagged p95 1374 ms at 500 RPS while the server had 0 5xx).
- **Any runtime change after step 7** (path outside the G3-reuse allowlist, `VERIFY.md`): re-run a short load and the invariant queries before G3.
- **argon2 hashes/s (card C1 token / roles):** a burst of 100 parallel registers and 100 parallel logins; record hashes/s and p95.
- **DB size:** measure on a **fresh DB** before and after exactly one load run, not the whole suite history. If you cannot, drop the row; never leave it INCONCLUSIVE and still PASS (`JUDGE-RULES.md`).
- Record the machine (CPU, whether the client shares the machine) next to every number.

Conclusion so far: keep assuming h = 3–10 ms for a slower grader machine. Run-2 measured h ≈ 0.7 ms and argon2 132/137 hashes/s. Pool and timeouts unchanged: no number shows a need.

## DB settings
| Item | Value |
|---|---|
| Pool | 20 |
| Pool wait | 5 s, then 503 JSON; never hang |
| `statement_timeout` | 5 s |
| Isolation | `READ COMMITTED` + `SELECT … FOR UPDATE` (not SERIALIZABLE) |
| Deadlock `40P01` | Retry up to 3 times, then 503; lock in a fixed order so it does not happen |
| Pool exhausted, lock/statement timeout, DB down | 503 `service_unavailable`, never 500 |

## Invariant patterns
- Unique rules as DB constraints; catch `23505` → 409.
- Simple invariants as `CHECK` constraints (for example `balance >= 0`).
- Atomic update: `UPDATE … WHERE <condition> RETURNING …` instead of read-then-write.
- Several rows: `FOR UPDATE` in ascending id order.
- History rows in the same transaction as the change.

The day's invariants: `work/domain/invariants.md`.

## Robustness
- `restart: unless-stopped`; catch every error, the process never dies.
- After a batch of bad requests, `/health` still returns 200.
- Healthcheck `/health` runs `SELECT 1`.
- 1000 parallel requests: none hangs; the server is alive afterwards.

## How the breaker tests it
Fire in parallel with `parallel()` from `breaker-tests/helpers.ts`, compare state before and after, then run the global invariant check. Load tests run on heavy jobs and at G3.
