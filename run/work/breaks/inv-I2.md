# inv-I2: F1 (whole-DB I2 failure) investigation

Verdict: TEST ARTEFACT (not a product bug). Tier: ran.

I2 (work/domain/invariants.md:8): sold_qty = count of tickets with status<>'void' per ticket type.

Fresh stack on main (project inv, port 8084), API only, then SQL read of sold_qty vs live tickets:
- a) buy 2, pay, refund 1: sold 1 / live 1 OK
- b) buy 2, pay, cancel event: 0 / 0 OK
- c) as b with a waitlist entry: 0 / 0 OK
- c2) refund 1 with a waitlist entry: 1 / 1 OK
- d) free order (2), refund 1: 1 / 1 OK
- e) buy 2, pay, check in 1, cancel event: 0 / 0 OK

Code read: api/src/refunds.ts:71 decrements sold_qty by voided count in the same tx as the void (:66).
api/src/events-cancel.ts:76 recomputes sold_qty = count(non-void) after the bulk void. Both match I2.

Cause: tests that hand-write sold_qty or tickets via SQL (tests/events.test.ts hand-sets sold_qty; tests that void
tickets via SQL without adjusting sold_qty). They leave rows in the shared DB that a whole-DB I2 query then flags.
Fix on the test side: make the whole-DB check ignore those fixtures, or have them keep sold_qty consistent.
Stack torn down. Nothing committed.
