# break-J18-test (lead refunds + lead-scoped ledger)
Target: :8081 (J18 worktree). Tests: breaker-tests/lead-money.test.ts (8 tests, all pass; tier ran).
Matrix checked against Addendum A: owner all (incl. no-team); lead Music -> Music+Jazz 201, Toronto/Sports 404, no-team 403; lead Toronto -> all descendants + own 201, no-team 403; lead Sports on Music/Jazz/Toronto 404, no-team 403; lead(Sports)+member(Music) on Music 403; member/no-team staff 403 on visible; member on invisible 404; non-member 404; anon 401; other-org 404.
Ledger: scoped items + summary equal sums; exact numbers; cursor walk no leak; summary stable across pages; cross-caller cursor replay 400 (lead->lead, lead<->owner); staff leading nothing 403; owner in a team keeps full ledger; lead removed/demoted 403 at once; event moved out of scope -> empty + zero summary.
Atomicity: 5 rounds x 8 parallel lead/owner refunds of one ticket: exactly 1x201, rest 409 already_refunded, one refund ledger row.
Guard proof: dropped led-event filter from the ledger summary (ledger.ts summary query -> `WHERE org_id = $1`): 3 of 8 tests fail on summary values; reverted (temp worktree removed). `git diff --exit-code run/api/` = 0.
Failures: none. Role cells disagreeing with addendum: none.
Notes: CONTRACT.md still lists refunds/ledger as owner-only (O); docs lag the addendum (question for the doc job, not a failure).
