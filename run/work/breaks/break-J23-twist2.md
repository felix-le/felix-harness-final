# break J23 (promo codes) at a8d2be6, stack j23 :8092, hold 4s
Verdict: PASS, 0 J23 failures. No R-level break found.
- breaker-tests/promo.test.ts: 48/48 pass, 0 skipped (work/raw/break-J23-run2.txt). Covers validation, PATCH, invalid_promo_code x5 (same message), exhausted, already_used (pending/paid/refunded), release on cancel/expiry (unswept)/never on refund, event cancel, idempotency replay/conflict, math, role matrix, concurrency (50 parallel cap-N, same-user x30, churn, crossed 2 promos x 2 types, PATCH race), SQL invariants.
- Guard proof cap (worktree, redeem.ts:~83 predicate `redemptions < max_redemptions` removed AND promo_cap_ck removed from 150_promo.sql): 8 fail (cap N -> 50 wins, etc.), work/raw/break-J23-proof-cap.txt.
- Guard proof one-per-user (redeem.ts:~71 `if (used.rowCount) throw` disabled AND promo_redemptions_live_user made non-unique): 5 fail (30 parallel same user -> 30 redemptions), work/raw/break-J23-proof-user.txt.
- Defense in depth: each guard is doubled by the DB constraint; tests only fail when both are removed (expected).
- Full breaker suite on this stack (hold 4): 63 fail / 731 pass / 65 skipped (work/raw/break-J23-full.txt). Not J23: spawnSync ENOENT (old tests' sql() cwd points at other worktrees), exact-key shape tests from before J22 (fee/tax fields), stale ledger summary shape, tests needing default hold. Orchestrator: re-run full suite with a default-hold stack and updated old tests at merge.
- Questions (contract silent): unknown extra fields on promo create accepted or 400; ` idem ` trimmed code on replay with same key accepted or conflict (either seen as ok).
- `git diff --exit-code api/` exit 0. Proof worktree removed, stacks down -v.
