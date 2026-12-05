# ADR-0001: Locking and contention strategy

- **Status:** Accepted
- **Date:** 2026-12-05

## Context
Stock, payments, refunds, waitlist promotion, CSV import and event cancel all change the same rows (ticket types, orders, tickets, ledger) under concurrent requests. The spec demands no overselling and no double effect, and the hidden tests will race requests. The decision came from the G1 architect review (condition C-4) and is enforced by breaker race tests.

## Decision
- Every contended change runs in one transaction (`withTx` in `api/src/db.ts`) and takes row locks in a single total order: event (`FOR SHARE`), ticket types in ascending id (`FOR UPDATE`), org, then orders and tickets in ascending id.
- Order expiry (`expireDue`) runs under the ticket-type lock first, so stock released by expiry is seen by the same transaction that sells it. The 500 ms sweeper takes the same locks; correctness never depends on it because every read checks `expires_at`.
- State changes use conditional statements (`UPDATE ... WHERE status = 'pending' RETURNING`), never read-then-write. History rows (ledger, refund, outbox) are written in the same transaction.
- Deadlock (`40P01`) and serialization failure (`40001`) are retried up to 3 times; after that the request fails with 503 `service_unavailable`.
- Waitlist promotion happens in the transaction that released the stock, so public `remaining` is 0 while the waitlist is non-empty (invariant I12).
- Idempotency keys are unique per user and kind; a failed request stores nothing.

## Options considered
- **Optimistic version columns with retry.** Rejected: under a hot ticket type most attempts would fail and retry.
- **Serializable isolation everywhere.** Rejected: more aborts and harder to bound latency; explicit locks give the same safety with a known order.
- **Pre-sharded counters.** Kept as the scale path if one ticket type exceeds about 200 writes/s (`CAPACITY.md` §5).

## Consequences
- One hot ticket type serialises its writers; the assumed hold time is about 5 ms (unmeasured until the final gate).
- Any new code path touching these tables must follow the lock order or it can deadlock; the 3-retry rule is a safety net, not a design.
- Proven by guard proofs: removing the ticket-type `FOR UPDATE` oversold (60 sold on 50 units in J5; 42 issued on 30 in J10); removing the pay status guard turned 7 tests red (J6).
