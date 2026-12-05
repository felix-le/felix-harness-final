# Break report J12 (test-breaker) - webhook delivery worker

Verdict: PASS (no contract failure found). Date: 2026-12-05. Target: worktree app, stack `-p j12b` on :8084 (WEBHOOK_ALLOWED_HOSTS=host.docker.internal, WEBHOOK_RETRY_BASE_SECONDS=1) + host receiver :9777.
Command: `J12_DELIVERY=1 J12_COMPOSE_DIR=<run> J12_PROJECT=j12b API_URL=http://localhost:8084 npm --prefix breaker-tests test -- webhook-delivery.test.ts`
File: `breaker-tests/webhook-delivery.test.ts`. Raw: `work/raw/j12-breaker-delivery.txt` (webhook-delivery.test.ts: 10 passed, 0 failed, 0 skipped; the 6 skipped come from security-breaker file, not mine).

| Id | Check | Result |
|---|---|---|
| X48 | allow-listed host delivers; JSON body = stored payload; delivered row; deliveries list exact fields, attempt 1, status 200 | pass |
| X51 | HMAC over ts + "." + exact raw bytes (whitespace + unicode payload); wrong secret/reserialised/other ts differ | pass |
| X52 | 500s: exactly 5 attempts, gaps within base*2^(n-1) .. +2.5 s, none after, list [1..5], job failed:5 | pass |
| X50 | 302 = failure (status_code 302), target never hit, job stays pending for retry | pass |
| X53 | slow receiver (9 s): attempt recorded at ~5 s, status_code null | pass |
| X49/X54 | non-allow-listed name resolving to private IP, localhost, 127.0.0.1, [::1], 0.0.0.0, 169.254.169.254, 2130706433, 0x7f.1, 127.1 inserted directly in DB: zero connections, each logged with status null | pass |
| X55 | 40 events one webhook: each POSTed once; app restart mid-delivery: no duplicate while lease holds, <=2 hits, unique attempt numbers, attempts<=5 | pass |
| extra | DELETE webhook stops further POSTs, jobs gone; registry 400 on loopback/metadata URLs | pass |

## Guard proof (ran, proof worktree, removed afterwards)
- Break A: `api/src/webhooks/delivery.ts:24` `if (!allowed && addrs.some(...))` -> `if (false && ...)`. Result: X49/X54 test RED (`expected 1 to be +0`: receiver was reached through the non-allow-listed name). Real code: green. (First attempt used `*.localhost`, which `check()` blocks by name, so the test was too weak; replaced by `rebind.brk-zz.example` via compose extra_hosts override.)
- Break B: `api/src/webhooks/worker.ts:11` `LEASE_SECONDS = 15` -> `0`. Result: X55 restart test RED (`expected 2 to be 1`, duplicate POST while first still in flight). The 40-event concurrency test stayed green under B (single app instance; SKIP LOCKED covers it), so the lease is proven by the restart test only.
- `git -C wt-J12 diff --exit-code run/api/` = 0. Extra stacks (j12b, proof) torn down, proof worktree removed.

## Observations (not contract failures)
1. Low: head-of-line blocking. `tick()` awaits `Promise.allSettled` for the whole claimed batch (<=10), so one slow receiver (5 s deadline) delays every other job in the batch by up to 5 s. Seen as a flaky timing in my own test; contract only fixes the waits as minimums. Repro: seed 10 jobs, one on a hanging receiver.
2. Seam: no public route emits events before J5/J13, so events are seeded by SQL (outbox shape). Delivery from real order.paid etc. is NOT RUN.
3. Restart mid-delivery: the interrupted attempt consumes an attempt (documented at-least-once on crash); a 2nd POST appears only after the 15 s lease.
4. Full breaker suite on :8082: 307 pass, 1 fail (`framework.test.ts` oversize body > 10240 B expects 413; stack BODY_LIMIT=131072, config mismatch, not J12), `security/webhook-delivery.test.ts` fails to load (other breaker's file, not mine).
