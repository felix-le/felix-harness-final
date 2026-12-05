# Capacity assumptions and proof

The spec gives one traffic number (50 concurrent clients, p95 < 500 ms, spec :345). Everything else is estimated. We derived the config from that estimate, then measure the running app against it. Sections 1–3 (business scale, grader profile, derived config) are written by the planner before any code (approved at G1). In section 4 the planner fills the Assumed column at G1; the test-breaker fills only Measured and Verdict, with `ran` numbers. The load generator runs on the same machine as the app, so measured throughput is a lower bound. Planner and breaker are different agents, so nobody grades their own estimate.

These are back-of-the-envelope estimates, not production sizing. Where a number is a guess it says `hypothesis`; the measured column is what we trust.

## 1. Business scale (the product story)
What real users would need if this were a seed-stage product.

| # | Input | Value | Why |
|---|---|---|---|
| B1 | Registered users | 5,000 `hypothesis` | 20 organisations × ~250 attendees each; a seed-stage ticketing product |
| B2 | Daily active users (DAU) | 500 `hypothesis` | 10% of B1 |
| B3 | Actions per user per day (writes) | 4 `hypothesis` | login, create order, pay, one cancel/check-in/waitlist action |

Source: B1-B3 are hypotheses derived from the spec's 400 RPS peak and a 2,000-orders/day guess; no measured source exists.

```
Requests/day = B2 × B3                  = 500 × 4          = 2,000 writes/day
Average QPS  = Requests/day / 100,000 s = 2,000 / 100,000  = 0.02
Peak QPS     = 2 × average             = 2 × 0.02         = 0.04
```
Conclusion: real-user load is tiny. Even an on-sale rush of 1,000 buyers in 10 minutes is 1,000 / 600 s ≈ 1.7 orders/s. The grader's 50-client test (§2) is the real constraint, so we size for that.

## 2. Grader load profile (what we size for; assumed: the spec is silent except I1 and the p95 target)
| # | Input | Value | Why | Source |
|---|---|---|---|---|
| I1 | Concurrent virtual users | 50 | Spec :345 "under 50 concurrent clients" | spec |
| I2 | Sustained arrival rate × duration | 150 RPS × 60 s `hypothesis` | 50 VUs at ≤ 300 ms each cannot exceed ~165 RPS closed-loop; pick 150 | default |
| I3 | Spike rate × duration | 400 RPS × 10 s `hypothesis` | ~2.7 × sustained; 50 VUs at ≤ 125 ms (see check below) | default |
| I4 | Write share (state-changing requests) | 20% | Spec lists 7 routes, only order creation writes (14%); round up for setup writes | default |
| I5 | Race test (separate burst on one record) | 200 parallel `POST /orders` on one ticket type with `remaining` 50, plus 100 parallel same `Idempotency-Key`, 100 parallel check-ins of one code, 20 parallel `pay` of one order | Spec :189, :219, :224, :288 | default |

```
Total requests  = sustained + spike        = 150×60 + 400×10 = 9,000 + 4,000 = 13,000
Peak write RPS  = spike RPS × I4           = 400 × 0.20 = 80
Closed-model check = VUs / peak RPS        = 50 / 400 = 125 ms   max time per request before the grader self-throttles
                     (at the p95 limit 500 ms, 50 VUs deliver at most 50 / 0.5 = 100 RPS)
DB connections  = Σ peak RPS × W (Little's law, W = query + lock wait; hashing never holds a connection)
   reads : 320 RPS × (1 ms auth lookup + 4 ms main query = 5 ms)   = 1.6
   writes:  80 RPS × (1 ms auth + 15 ms transaction incl. lock wait = 16 ms) = 1.3
   total ≈ 2.9 ≈ 3 connections (hypothesis); pool 20 = 6.9 × headroom
Hot-row hold    h = round trips × RTT + commit = 6 × 0.4 ms + 1.5 ms = 3.9 ms ≈ 4 ms (hypothesis); we plan with 5 ms (slower grader machine, LOAD.md says 3-10 ms)
Hot-row ceiling = 1 / h                    = 1 / 0.005 s = 200 writes/s on one ticket type row
Race burst      = burst size × h           = 200 × 5 ms = 1.0 s for the last write (< 5 s target); the 20 pooled connections hold the lock queue:
                  worst lock wait = (20 − 1) × 5 ms = 95 ms ≪ lock_timeout 4 s
Rows after run  = 2,600 orders (13,000 × 20%) × ~7 rows (order, 1.5 items, idempotency key, outbox event, webhook job, attempt, tickets) = 18,200 rows
Storage ≈ 18,200 rows × 300 B = 5.5 MB (+ pre-loaded profile: 10,000 tickets × 350 B = 3.5 MB, 5,000 ledger × 200 B = 1 MB) ≈ 10 MB
Business peak vs grader peak = 400 / 0.04 = 10,000 ×
```

## 2b. Resources (derived from §1 and §2)
| Resource | Business tier (per day / per year) | Grader run | Arithmetic |
|---|---|---|---|
| Storage: rows written | 14,000 rows/day; 5.1 M rows/year | 18,200 rows | 2,000 writes × 7 rows; 14,000 × 365 = 5.11 M; grader 2,600 × 7 |
| Storage: bytes | 4.2 MB/day; 1.5 GB/year | ≈ 10 MB incl. pre-load | 14,000 × 300 B = 4.2 MB; × 365 = 1.53 GB |
| Bandwidth in | negligible | 0.2 MB/s peak | 400 RPS × 0.5 KB; largest upload 5 MB, rare |
| Bandwidth out | negligible | ≈ 4 MB/s peak | 400 RPS × 80% reads × ~12 KB mean (list of 50 × ~600 B = 30 KB; detail 1–3 KB); largest response 100 items × 700 B = 70 KB; CSV export streamed in 5,000-row pages (10,000 rows × 150 B = 1.5 MB total, never fully buffered) |
| DB connections | < 1 | ≈ 3 average, 20 max | Little's law, §2 |
| CPU-heavy calls (argon2id, m=19,456 KiB, t=2, p=1) | 500 DAU × 1 login = 500/day, trivial | burst of 50 registers in 1 s: 50 × 40 ms = 2.0 core-s over 4 threads (`UV_THREADPOOL_SIZE=4`) = 0.5 s wall, ρ = 50 / (4 / 0.04) = 0.5 (< 1; ρ = 1.0 on a 2-core machine) | hash time 40 ms `hypothesis`; capacity = min(threads, cores) / hash time = 100 /s on ≥ 4 cores |
| Memory | - | ≈ 300 MB api | node 120 MB + pool 20 × 2 MB + argon2 4 × 19 MiB = 76 MB + upload buffers 4 × 5 MB = 20 MB (`hypothesis`; worst case 50 parallel x 5 MiB = 250 MB, accepted risk in DECISIONS) + working set 40 MB = 296 MB |

## 2c. Typical latency per hop (not percentiles; the gap to the p95 target is room for queueing)
| Hop | Budget | Note |
|---|---|---|
| Network (local) | 0.2 ms | same host / compose bridge |
| HTTP parse + body handling | 0.3 ms | hand validation with TypeBox `Value.Check` |
| Auth (opaque token → `sessions` PK lookup by SHA-256) | 1 ms | one indexed query per authed request; needed so logout revokes |
| DB query / transaction | reads 4 ms; order create 6 round trips ≈ 4 ms + commit 1.5 ms | list queries use `(owner key, seq)` indexes, limit ≤ 100 |
| Lock wait on a hot row | 0–95 ms | ≤ (pool 20 − 1) × h 5 ms |
| Serialise response | 0.5 ms | 30 KB JSON |
| **Total (typical)** | reads ≈ 6.0 ms (0.2+0.3+1+4+0.5); order create ≈ 7.5 ms (0.2+0.3+1+5.5+0.5); the earlier 7 and 12 ms were rounded up and kept as conservative (≤ 110 ms worst on a hot row) | well below the 500 ms p95 target (§4) |

## 2d. Topology and load balancing
- Today: one `api` container + one `postgres:16-alpine` container in one compose stack (root `docker-compose.yml` includes `run/docker-compose.yml`). No load balancer: 400 RPS peak needs ≈ 3 connections and ≈ 0.5 of the argon2 capacity (§2b); one node-process has room.
- What limits first: the hot ticket-type row for order create/pay/refund (ceiling 200 writes/s, §2), then argon2 CPU during a registration burst on a 2-core machine, then the pool (20) if more than ~1,000 requests queue on one hot row for more than 5 s.
- Scale path: tokens and idempotency keys live in Postgres, so the API is stateless except two in-process pieces: the login limiter (per-email counter; move to the DB or Redis before N > 1) and the background loops (order-expiry sweeper, webhook worker; both use `FOR UPDATE SKIP LOCKED`, safe with N replicas). Then N API replicas behind a load balancer (total pool N × 20 ≤ Postgres `max_connections` 100, so N ≤ 5), then read replicas for the public lists, then partition by organisation.

## 2e. Trade-offs (each one decided by the numbers above)
| Decision | Option A | Option B | Chosen | Why (cite §1–2d) | Cost we accept | We would switch when |
|---|---|---|---|---|---|---|
| Scaling | Vertical (one bigger node) | Horizontal (replicas + load balancer) | A, one node | Peak 400 RPS needs ≈ 3 DB connections and ρ 0.5 argon2 (§2, §2b); business peak is 0.04 QPS | One process: a crash drops in-flight requests until `restart: unless-stopped` brings it back (~2 s) | Measured p95 spike > 500 ms with CPU of `api` > 80%, or business peak > 100 QPS |
| Data store | SQL (ACID) | NoSQL | A, PostgreSQL 16 | Overselling is the most expensive bug (spec :189); needs a hot-row lock of h ≈ 5 ms and `CHECK sold_qty <= quantity`; 18,200 rows/run is tiny | Single writer: 200 writes/s ceiling per ticket type | One ticket type must take > 150 writes/s sustained (above 75% of the 200/s ceiling) |
| Concurrency control | Pessimistic (`FOR UPDATE`) | Optimistic (version + retry) | A, lock ticket-type rows in ascending id order | 200 parallel orders on 50 units: optimistic would retry ≈ 150 losers × several rounds; pessimistic drains in 200 × 5 ms = 1.0 s with 0 retries | Waiters hold pool connections: ≤ 20 × 5 ms = 95 ms | Race drain time measured > 3 s, or deadlock retries > 0 |
| Under failure | Fail closed (error, never wrong) | Stay available (maybe stale) | A, fail closed | Money and inventory must be right (§2 race profile); one Postgres node, so no partition to trade against (no CAP choice yet) | 503 while DB is down; never serve stale `remaining` | A read replica exists and a stale public list is acceptable |
| Cache | None | Redis / in-memory | A, none | Reads cost ≈ 7 ms (§2c) against a 500 ms target: 70× margin; opaque tokens must be revoked at once on logout, a cache would break R26 | Every authed request does one session query (+1 ms, 1.6 of 2.9 connections) | Measured read p95 > 250 ms, or auth query > 20% of DB time |
| Processing | Synchronous | Queue + worker | Mixed: API synchronous; webhooks and order expiry via DB outbox + in-process worker | Spec :331 demands async webhooks; deliveries ≤ 37/s (2,600 / 70 s) and each may take 5 s | Webhook latency ≤ 0.5 s poll + backoff; at-least-once transport (a crash mid-attempt may resend; the logical delivery is one row) | deliveries/s sustained > 37 with receiver p50 > 0.5 s, or > 100/s |
| Isolation level | READ COMMITTED + row locks | SERIALIZABLE | A | Every contended write locks the ticket-type row first (§2 hot row); SERIALIZABLE would abort ≈ 150 of 200 racers with 40001 | Correctness depends on lock order discipline (ticket types asc, then orders), enforced by code review + race tests | A write path is found that needs a predicate no row lock covers |
| Read scaling | Single DB | Read replicas | A, single DB | 320 read RPS × 5 ms = 1.6 connections; 100-event/10,000-ticket profile is 10 MB (§2) | Reads share the writer | Reads > 60% of DB CPU at the spike |
| List endpoints | Spec shape (no pagination) | Pagination | B, keyset pagination (spec mandates it) | Largest response is 100 items × 700 B = 70 KB (§2b); unbounded export would be 1.5 MB, so CSV streams in pages | Cursor signing code + an `(owner, seq)` index per list | n/a (spec requires it) |
| Idempotency | None | `Idempotency-Key` | B (spec :213, :256) | 100 parallel same-key requests must create 1 order (§2 I5) | One row per key (≈ 2,600 per run, 0.8 MB); inserted in the same transaction as the order so a failed request keeps no key | n/a (spec requires it) |
| Durability | One volume | Backups / WAL archive / standby | A, one named volume | Spec only needs `docker compose restart` persistence (:34); business tier grows 1.5 GB/year (§2b) | RPO = everything since the last volume snapshot; RTO = manual restore | Real paying users, or volume > 1 GB (§2b: 1.5 GB/year): add nightly pg_dump + WAL archive |
| Password hashing cost | Strong (slow) | Fast | A, argon2id m=19,456 KiB t=2 p=1 | 40 ms/hash gives 100 hashes/s on 4 threads; burst of 50 registers uses ρ 0.5 (§2b) | A 2-core grader saturates at ρ 1.0 during a 50-register burst | Measured < 60 hashes/s: drop to m=12,288 KiB, t=2 |
| Login rate limiter store | In-process memory | Database table | A, in-memory map keyed by lowercased email | Two steps, no reservation: (a) before hashing, if failures(email_lc, last 60 s) >= 10 -> 429; (b) after a failed verify, atomically push timestamp, newCount > 10 -> 429 else 401. 429 adds no timestamp. Correct logins never touch the counter. No DB round trip on the login path (§2c: login holds no connection while hashing); 10 attempts/60 s | State lost on restart; not shared between replicas | N replicas > 1 (§2d) |
| Order hold expiry | Cron sweeper only | Sweeper + lazy check at read/write | B | Spec :230 demands 409 "even if still pending": every path compares `expires_at` with `clock_timestamp()`; the sweeper (500 ms) only materialises state and promotes the waitlist | Up to 0.5 s between expiry and waitlist promotion | Waitlist promotion lag measured > 2 s |

## 3. Derived config
This section is the **one source** for the body limit and every server timeout; `SCAFFOLD.md` §5 only points here and keeps fallbacks (body 10 KB, `requestTimeout` 30 s, `headersTimeout` 15 s, stall timer 5 s). The maker copies these values into `config.ts`.

| Setting | Value | Derived from |
|---|---|---|
| DB pool | 20 | §2: 2.9 average connections, 20 covers the race burst (the lock queue is bounded by pool size) |
| Pool wait → 503 | 5 s | §2: worst lock wait 95 ms + queue of 180 racers × 5 ms = 0.9 s ≪ 5 s |
| `statement_timeout` | 5 s | §2c: transactions ≈ 7.5 ms; event-cancel cascade of 10,000 tickets ≈ 1–2 s (hypothesis) |
| Locking | `FOR UPDATE` on ticket-type rows, ascending id, then conditional `UPDATE` on orders; event row first (FOR SHARE, FOR UPDATE for cancel), deadlock retry max 3 | §2: h = 5 ms, race drain 1.0 s < pool wait 5 s |
| Body limit (`bodyLimit`, above → 413) | 131,072 B (128 KiB) JSON; cover route 5,242,880 + 16,384 B; import route 1,048,576 + 16,384 B | Largest JSON is a refund of 1,000 ids x ~29 B = 29 KB; 128 KiB = 4.5x headroom; the 16 KiB covers multipart framing; exact file size checked after parse (413) |
| `requestTimeout` / `connectionTimeout` | 30 s | > pool wait 5 s + statement 5 s; covers a 5 MB upload on a slow client |
| `headersTimeout` | 15 s | fallback |
| Body stall timer (`drainStallMs`) | 5 s | fallback (slowloris bound) |
| `lock_timeout` | 4 s | below `statement_timeout`; worst lock wait is 95 ms (§2) |
| argon2id | m=19,456 KiB, t=2, p=1; `UV_THREADPOOL_SIZE=4` | §2b ρ 0.5 |
| Login limiter | 10 failures / 60 s per lowercased email; map capped at 100,000 keys, swept every 60 s | spec :145; memory 100,000 × ~100 B = 10 MB |
| Session TTL | 24 h; expired rows purged hourly | spec :144 |
| Order-expiry sweeper | every 500 ms, batch 100 | §2e (0.5 s lag) |
| Webhook worker | poll 500 ms (immediately again if batch full), batch 50, max 20 in flight, claim lease 30 s, per-attempt timeout 5 s, attempts 5, delay `WEBHOOK_RETRY_BASE_SECONDS × 2^(attempt−1)`; claim = one `UPDATE ... WHERE (event_id,webhook_id) IN (SELECT ... FOR UPDATE SKIP LOCKED LIMIT 50) RETURNING`, `next_attempt_at=now()+30s` is the lease, attempts incremented at claim; no pool connection during HTTP | §2e: 37 deliveries/s needed; capacity worst case 20 in flight / 5 s = 4 deliveries/s (`hypothesis`; 100/s only for fast receivers). The 4/s figure is the worst case (receiver always takes 5 s). The 37/s need is met when the receiver answers in <= 0.5 s (20 in flight / 0.5 s = 40/s, hypothesis); the hidden receiver is local, so G3 measures the real drain of 2,600 events |
| Idempotency key retention | 24 h guaranteed, purge at 48 h | spec :215 "at least 24 hours" |
| Cursor signing | HMAC-SHA256 with `CURSOR_SECRET`: generated once, stored in a one-row table at migration 000 (survives restart) unless env set | spec :84 "cursor the server didn't issue → 400" |
| Env (compose) | `ORDER_HOLD_SECONDS: ${ORDER_HOLD_SECONDS:-600}`, `WEBHOOK_RETRY_BASE_SECONDS: ${WEBHOOK_RETRY_BASE_SECONDS:-2}`, `WEBHOOK_ALLOWED_HOSTS: ${WEBHOOK_ALLOWED_HOSTS:-}` | spec :40, :339 |

## 4. Proof: assumed vs measured (`ran` only)
| Check | Assumed | Measured | Test | Verdict |
|---|---|---|---|---|
| Peak RPS sustained, no errors | 150 RPS × 60 s sustained, 400 RPS × 10 s spike, 0 errors | 150.0 RPS x 60 s (9,000 req) and 400.0 RPS x 10 s (4,000 req, 8 client processes): 0 5xx, 0 network errors, 0 4xx | g3-capacity.ts | PASS |
| p95 latency, sustained | < 300 ms | 6.7 ms overall (slowest route GET ledger 13.2 ms; POST order 6.5 ms), 2xx only | g3-capacity.ts | PASS |
| p95 latency, spike | < 1 s | 15.1 ms overall (POST order 19.9 ms, max 71.7 ms); client send lag p95 1.36 ms (< 10 ms, conclusive) | g3-capacity.ts | PASS |
| 5xx errors | 0 | 0 in all phases (sustained, spike, race, idempotency, pay, check-in, argon2) | g3-capacity.ts | PASS |
| Race burst on one record: invariants hold, done < 5 s, 0 5xx | 200 racers on 50 units → exactly 50 × 201; drain ≈ 1.0 s | 200 parallel orders on 50 units: 50 x 201 + 150 x 409, 0 5xx, drain 501 ms; sold+held = 50 of 50; 100 parallel same Idempotency-Key: 100 x 201, 1 order id, 1 row; 20 parallel pay: 1 x 200 + 19 x 409, 1 payment row; 100 parallel check-in: 1 x 200 + 99 x 409 | g3-capacity.ts | PASS |
| Rows / DB size after one load run (fresh DB, before vs after; if not measurable, delete this row, never INCONCLUSIVE + PASS) | ≈ 18,200 rows, ≈ 5.5 MB added | Before 35,334 rows / 37,993,495 B (after seed of 5,000 paid orders, 100 events, 10,000 tickets, 5,000 ledger entries; fresh empty DB was 9,567,255 B); after the 13,000-request run 43,134 rows (+7,800) / 42,646,551 B (+4.65 MB). 2,600 orders x 3 rows (order, item, key) = 7,800 | g3-capacity.ts | PASS (fewer rows than assumed 18,200: no tickets or webhooks for pending orders) |
| Largest response body seen | ≤ 70 KB | 24,992 B (list at default limit) | g3-capacity.ts | PASS |
| Global invariant query after the run | holds | I1, I2, I3, I3b, I4, I7, I11 queries: 0 rows each | g3-capacity.ts | PASS |
| Server alive after the run (`/health` 200) | yes | /health 200 | g3-capacity.ts | PASS |
| CPU of `api` / `db` containers at the spike (`docker stats`) | api < 80%, db < 60% | during spike (docker stats, % of one core, 16-core host): api 28.2% / 26.4%, db 57.0% / 55.7% (two samples in the 10 s window). Both under the targets (api < 80%, db < 60%); db is close to its limit on this reading | g3-capacity.ts + docker stats | PASS (db margin small) |
| Client send lag (from `paced()`) | < 10 ms | sustained p95 0.85 ms (max 6.2 ms); spike p95 1.36 ms (max 4.3 ms) | g3-capacity.ts | PASS |
| argon2 hashes per second (100 parallel registers, 100 parallel logins; hashes/s and p95) | ≥ 100 hashes/s on ≥ 4 cores | 100 parallel registers 301.7 /s (331 ms total, p95 317 ms); 100 parallel logins 303.0 /s (330 ms, p95 317 ms), all 100 ok each | g3-capacity.ts | PASS |
| Hot-row hold time h (measured directly: race burst drain time ÷ writes) | ≈ 5 ms | 500.7 ms drain / 200 writes = 2.50 ms per write (includes client and HTTP overhead, so an upper bound on h) | g3-capacity.ts | PASS (< 5 ms) |

HEAD re-run (G3 C2, same load script, `work/raw/g3-4-capacity.txt`, 17:32 ET, at HEAD as recorded in `work/checks.md` row 176). The volume was reused, not fresh, so its row counts are not comparable to the fresh-DB run above (the raw file's "DB size fresh (before seed)" line is the script label).

| Measure | c1256ce (fresh DB, 16:44–16:46) | HEAD (volume reused, 17:32) | Raw |
|---|---|---|---|
| p95, sustained 150 RPS × 60 s (9,000 req) | 6.7 ms overall | 8.4 ms overall | `g3-4-capacity.txt` |
| p95, spike 400 RPS × 10 s (4,000 req) | 15.1 ms overall | 21.9 ms overall | `g3-4-capacity.txt` |
| 5xx · 4xx · network errors, sustained and spike | 0 · 0 · 0 | 0 · 0 · 0 | `g3-4-capacity.txt` |
| Invariant queries after the run | 0 rows | 0 rows (7 invariants, `work/checks.md` row 176) | `g3-4-capacity.txt` |

Machine: Apple M4 Max, 16 cores, Docker 16 CPUs / 8.3 GB; client on the same machine (lower bound) · Date: 2026-12-05 16:44-16:46 EST · Command: `API_URL=http://localhost:8095 DC_PROJECT=clonel WT_RUN=<clone>/run node breaker-tests/load/g3-capacity.ts` on a fresh `git clone` of c1256ce (no .env), project clonel; raw `work/raw/g3-capacity.txt`. Mix: 20% POST order, 80% reads over the 6 spec routes at default limit; dataset 101 events, 10,000 tickets, 5,000 ledger entries.

## 5. Limits
What we do not know yet: every `hypothesis` above (hash time 40 ms, h 5 ms, 7 rows per order, response sizes) is unmeasured until G3. What breaks first if load is higher than assumed: (1) one hot ticket type above ~200 writes/s (a very large on-sale); next change: move `sold_qty` to a pre-sharded counter set (4 rows per ticket type) and sum on read. (2) argon2 on a 2-core grader during a registration burst; next change: lower memory cost. (3) The ledger summary is a `SUM` over all org entries (5,000 rows ≈ 2 ms); above ~100,000 entries per org keep running totals in a table updated in the same transaction. (4) The login limiter and the background loops are single-instance by design (§2d).

Durability: one Postgres volume, no backups: RPO = last volume snapshot, RTO = manual. A real product needs nightly `pg_dump` + WAL archiving (RPO ≈ minutes). Idempotency: orders and refunds have keys retained 24–48 h; `pay`, `cancel` and `check-in` are idempotent by state (the second call is a 409, never a second effect).

Note on terms: CAP applies to replicated systems during a network partition. With one Postgres node, the honest name for our choice is *fail closed*; CAP becomes relevant on the scale path, once replicas exist.
