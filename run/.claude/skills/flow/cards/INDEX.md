# Trigger cards

Every spec is different, but the same kinds of problems come back: who may do what, many requests fighting over something limited, state and time, lists. Each kind is a prepared **card**. The reader lists the spec's signals; the planner switches on the matching cards; from the cards + the spec the planner writes the **domain pack** in `work/domain/` (templates below).

## 1. Which cards

| Card | Switch on when the spec has | Required? |
|---|---|---|
| [C1 Identity & access](C1-identity.md) | users or none, tokens, "my …", owner, roles (admin…) | **Always on**; pick `mode: none \| token \| roles` |
| [C2 Contended resource](C2-contention.md) | something limited changed by many requests at once: money, seats, stock, quota, counters, unique codes | When present |
| [C3 State & time](C3-state-time.md) | status (booked / cancelled / expired), time ranges, overlap, expiry, "in the past" | When present |
| [C4 Collections](C4-collections.md) | list endpoints, filters, sort, pagination, search | When present |

- **Max 4 cards** (C1 + up to 3). The planner writes why each card is on or off, citing spec lines.
- The judge rejects G1 if a spec signal has no card and no fallback line (`JUDGE-RULES.md` §9).

## 2. No card (one fallback line)

| Spec asks for | Do |
|---|---|
| File upload | Size limit (413) and type limit (415), store in a volume, never execute; breaker tries `../`. Record in DECISIONS |
| External API / webhook | Adapter + mock service in compose, bounded timeout + retry, upstream failure → 503. Record in DECISIONS |
| UI | Only if the spec requires it: a minimal static page through the escape hatch (`SCAFFOLD.md` §1) |

## 3. Domain pack templates (`work/domain/`)

The planner writes these 3 files at step 2; the judge approves them at G1.

**`work/domain/contract-decisions.md`**
```
| Id | Situation (spec is silent) | Decision | Card / rule | Risk if hidden tests think otherwise |
| D1 | Booking exactly back-to-back (end == start) | Allowed | C3 | low |
```

**`work/domain/invariants.md`**
```
| Id | Invariant (one sentence) | Enforced by (DB / code) | Check query | Proving test | Card |
| I1 | No two confirmed bookings overlap on one resource | exclusion constraint | SELECT … overlap | tests/booking.test.ts | C3 |
```

**`work/domain/attack-cases.md`**
```
| Id | Case | Expected | Temporary break (guard proof) | Card |
| X1 | 100 parallel bookings of the same slot | exactly 1 × 201, rest 409 | drop the constraint | C2, C3 |
| X18 | Very long id (15,000 chars) on an id route | expected status: from CONTRACT (malformedIdStatus), never assume 404 | remove the id-format validation | — |
```

**Mapping table (required, in `work/plan.md`):** every R and A in `work/requirements.md` points to at least one invariant (I…) or T1 item. The judge checks it at G1.
