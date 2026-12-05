# C3 — State & time

Things have a state (held, cancelled, expired) and a time (slot, expiry). Common mistakes: overlapping bookings, cancelling twice, still usable after expiry, comparing times with two different clocks.

| Row | Content |
|---|---|
| **Signals** | status, cancel, confirm, expire, `expires_at`, `start_time` / `end_time`, overlap, "in the past", "before it starts", slot, schedule |
| **Invariants** | Only the state transitions the spec allows · no two items overlap in time on one resource (if the spec forbids it) · expired items are no longer usable · `start < end` |
| **T1 items** | Every state transition; overlap check under parallel load; expiry |
| **Attack cases** | Time edges: back-to-back `end == start`, overlap by 1 minute, fully contained, identical · parallel bookings of one slot → exactly 1 succeeds · cancel twice · cancel someone else's · cancel after it started · time in the past · `end <= start` · use after expiry · malformed time / no time zone |
| **Default codes** | Illegal transition: 409 · overlap: 409 · expired: **410 Gone** if the spec uses it, else 404 · bad time / in the past / `end <= start`: 400 or 422 per spec; silent → 400 |
| **Load** | Parallel booking burst on one slot (right/wrong) · overlap-check time on a big table (index on resource + time) |
| **Code hint** | **One clock:** every time comparison uses the DB's `now()`, UTC; ISO-8601 with `Z` in and out. Transition: `UPDATE … SET status = $new WHERE id = $1 AND status = $expected` (0 rows → 409 or 404). No overlap: `EXCLUDE USING gist (resource_id WITH =, tstzrange(start_time, end_time) WITH &&) WHERE (status = 'confirmed')` (needs `btree_gist`), catch `23P01` → 409. Expiry computed at read time (`expires_at <= now()`), no cron |

**Non-JSON success** (e.g. redirect `302` + `Location`, empty body): exactly as the spec says. The JSON error shape applies to errors only (`06-judge-rules.md` §3).
