# C2 — Contended resource

Something limited (money, seats, stock, quota, a counter, a unique code) changed by many requests at the same time. Mistakes here lose money, oversell seats, undercount clicks. Hidden tests almost surely fire parallel requests here.

| Row | Content |
|---|---|
| **Signals** | balance, stock, quantity, capacity, seats, quota, limit, counter, `click_count`, "only one must succeed", "unique", "concurrent" |
| **Invariants** | Never past the limit (balance ≥ 0, bookings ≤ capacity) · totals conserved on a move (nothing created or lost) · no lost update (counter = number of successful requests) · unique values really unique |
| **T1 items** | Every operation that changes this resource: atomic update + parallel test + invariant query after load |
| **Attack cases** | N parallel requests, enough for only K → exactly K succeed, the rest 409/422 · opposite-direction updates A↔B in parallel → no hang, total unchanged · 1000 parallel increments → count is exactly 1000 · 2 parallel requests with the same unique value → 1 × 201, 1 × 409 · creating does not count; reading stats does not count · past the number limit (2^53−1) → 4xx, data unchanged |
| **Default codes** | Not enough / sold out: per spec; silent → 409 (contention) or 422 (business rule), write it in CONTRACT · duplicate unique value: 409 |
| **Load** | **Hot row:** writes on one row run one at a time; ceiling ≈ 1 / lock hold time *h*. Measure *h* = race drain time ÷ number of writes. The race is its own burst, judged right/wrong, not by p95 (`10-load.md §2`) |
| **Code hint** | One row: `UPDATE … SET x = x - $1 WHERE id = $2 AND x >= $1 RETURNING …` (0 rows → tell 404 from 409 with one owner-filtered SELECT). Several rows: `SELECT … WHERE id = ANY($1) ORDER BY id FOR UPDATE`. Counter: `UPDATE … SET n = n + 1` (never read-then-write). History in the same transaction. **Generated unique codes** (short code, alias): UNIQUE constraint, catch `23505` and generate again, max 5 tries. Idempotency keys only if the spec asks |
