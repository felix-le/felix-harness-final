# Capacity assumptions and proof

The spec gives no traffic numbers. We estimated them, derived the config from that estimate, then measured the running app against it. Sections 1–3 (business scale, grader profile, derived config) are written by the planner before any code (approved at G1). In section 4 the planner fills the Assumed column at G1; the test-breaker fills only Measured and Verdict, with `ran` numbers. The load generator runs on the same machine as the app, so measured throughput is a lower bound. Planner and breaker are different agents, so nobody grades their own estimate.

These are back-of-the-envelope estimates, not production sizing. Where a number is a guess it says `hypothesis`; the measured column is what we trust.

## 1. Business scale (the product story)
What real users would need if this were a seed-stage product.

| # | Input | Value | Why |
|---|---|---|---|
| B1 | Registered users | | |
| B2 | Daily active users (DAU) | | |
| B3 | Actions per user per day (writes) | | |

```
Requests/day = B2 × B3                  = …
Average QPS  = Requests/day / 100,000 s = …   (a day ≈ 86,400 s, rounded)
Peak QPS     = 2 × average              = …
```
Conclusion: … (usually: real-user load is tiny; the grader's load test is the real constraint, so we size for that).

## 2. Grader load profile (what we size for; assumed: the spec is silent)
| # | Input | Value | Why | Source |
|---|---|---|---|---|
| I1 | Concurrent virtual users | | | default / human |
| I2 | Sustained arrival rate × duration | | | |
| I3 | Spike rate × duration | | | |
| I4 | Write share (state-changing requests) | | | |
| I5 | Race test (separate burst on one record) | | | |

Source = `default` (planner's assumption) or `human` (answered at step 1b).

```
Total requests  = sustained + spike                   = …
Peak write RPS  = spike RPS × I4                      = …
Closed-model check = VUs / peak RPS                   = …   max time per request before the grader self-throttles
DB connections  = peak RPS × (query time + lock wait) = …   (Little's law: L = λ × W; W = time a connection is held: query + lock wait, not pool wait)
Hot-row hold    h = round trips × RTT + commit        = …   (hypothesis until measured; run-1 implied ≈ 0.5 ms on a fast dev machine)
Hot-row ceiling = 1 / h                               = …   writes/s on one row
Race burst      = burst size × h                      = …   time for the last write; pool held meanwhile
Rows after run  = …          Storage ≈ …              (rows × row size)
Business peak vs grader peak = … ×
```

## 2b. Resources (derived from §1 and §2)
| Resource | Business tier (per day / per year) | Grader run | Arithmetic |
|---|---|---|---|
| Storage: rows written | | | writes × rows per write |
| Storage: bytes | | | rows × row size (data + index) |
| Bandwidth in | | | RPS × avg request size |
| Bandwidth out | | | RPS × avg response size (watch unbounded lists) |
| DB connections | | | Little's law, §2 |
| CPU-heavy calls (password hashing) | | | logins/s × hash time ÷ threads; also the registration burst at test start |
| Memory | | | process + pool + working set |

## 2c. Typical latency per hop (not percentiles; the gap to the p95 target is room for queueing)
| Hop | Budget | Note |
|---|---|---|
| Network (local) | | |
| HTTP parse + validation | | |
| Auth (JWT verify) | | |
| DB query / transaction | | |
| Lock wait on a hot row | | |
| Serialise response | | |
| **Total (typical)** | | well below the §4 p95 target |

## 2d. Topology and load balancing
- Today: … (instances, why no load balancer).
- What limits first: … (DB, CPU, hot row).
- Scale path: … (stateless API + JWT → N replicas behind a load balancer; total pool N × pool ≤ Postgres `max_connections`; then DB: read replicas, partition by account).

## 2e. Trade-offs (each one decided by the numbers above)
| Decision | Option A | Option B | Chosen | Why (cite §1–2d) | Cost we accept | We would switch when |
|---|---|---|---|---|---|---|
| Scaling | Vertical (one bigger node) | Horizontal (replicas + load balancer) | | | | |
| Data store | SQL (ACID) | NoSQL | | | | |
| Concurrency control | Pessimistic (`FOR UPDATE`) | Optimistic (version + retry) | | | | |
| Under failure | Fail closed (error, never wrong) | Stay available (maybe stale) | | | | |
| Cache | None | Redis / in-memory | | | | |
| Processing | Synchronous | Queue + worker | | | | |
| Isolation level | READ COMMITTED + row locks | SERIALIZABLE | | | | |
| Read scaling | Single DB | Read replicas | | | | |
| List endpoints | Spec shape (no pagination) | Pagination | | | | |
| Idempotency | None | `Idempotency-Key` | | | | |
| Durability | One volume | Backups / WAL archive / standby | | | | |
| Password hashing cost | Strong (slow) | Fast | | | | |

## 3. Derived config
This section is the **one source** for the body limit and every server timeout; `SCAFFOLD.md` §5 only points here and keeps fallbacks (body 10 KB, `requestTimeout` 30 s, `headersTimeout` 15 s, stall timer 5 s). The maker copies these values into `config.ts`.

| Setting | Value | Derived from |
|---|---|---|
| DB pool | | DB connections in §2, with headroom |
| Pool wait → 503 | | |
| `statement_timeout` | | |
| Locking | | Hot-row hold time, race burst drain vs pool wait |
| Body limit (`bodyLimit`, above → 413) | | Largest real request in the contract × headroom (fallback 10 KB) |
| `requestTimeout` / `connectionTimeout` | | > pool wait + `statement_timeout`, so the app answers 503 before Node cuts the socket (fallback 30 s) |
| `headersTimeout` | | (fallback 15 s) |
| Body stall timer (`drainStallMs`) | | Stalled-body (slowloris) bound (fallback 5 s) |
| `lock_timeout` | | Below `statement_timeout` (fallback 4 s) |

## 4. Proof: assumed vs measured (`ran` only)
| Check | Assumed | Measured | Test | Verdict |
|---|---|---|---|---|
| Peak RPS sustained, no errors | | | | |
| p95 latency, sustained | < 300 ms | | | |
| p95 latency, spike | < 1 s | | | |
| 5xx errors | 0 | | | |
| Race burst on one record: invariants hold, done < 5 s, 0 5xx | | | | |
| Rows / DB size after one load run (fresh DB, before vs after; if not measurable, delete this row, never INCONCLUSIVE + PASS) | | | | |
| Largest response body seen | | | | |
| Global invariant query after the run | holds | | | |
| Server alive after the run (`/health` 200) | yes | | | |
| CPU of `api` / `db` containers at the spike (`docker stats`) | | | | |
| Client send lag (from `paced()`) | < 10 ms | | | |
| argon2 hashes per second (100 parallel registers, 100 parallel logins; hashes/s and p95) | | | | |
| Hot-row hold time h (measured directly: race burst drain time ÷ writes) | | | | |

Machine: … (CPU; client on the same machine or not) · Date: … · Command: …

## 5. Limits
What breaks first if the load is higher than assumed, and what we would change next. Include durability (RPO/RTO) and idempotency for a real product.

Note on terms: CAP applies to replicated systems during a network partition. With one Postgres node, the honest name for our choice is *fail closed*; CAP becomes relevant on the scale path, once replicas exist.
