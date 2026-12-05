# Break: step 7 security (main @ da3ba98)

Stack: own compose project `s7sec` on :8085 (db `s7sec-db-1`), WEBHOOK_ALLOWED_HOSTS=receiver, retry base 1 s, receiver container alias `receiver`. Raw: work/raw/step7-sec-2.txt, work/raw/step7-sec-2-webhooks.txt.

## Result
- 22 files in breaker-tests/security (webhook-delivery.test.ts excluded: needs the j12 receiver admin sinks :9100/:9001, NOT RUN).
- Full parallel run: 469 pass / 3 fail / 1 skip, all 3 in step7-webhooks-real.test.ts (see D1). The same file alone: 5/5 pass (twice). Everything else green (auth, IDOR, role matrix, injection, oversize, FK, CSV, leaks, upload, teams-chain, webhook-lead).
- `git diff --exit-code api/` exits 0.

## Covered
Auth on 45 routes (missing/empty/alg none/tampered/logged-out), org IDOR (404 never 403), team role matrix (16 route rows x 6-7 actors: owner, lead, member, unrestricted staff, restricted staff, outsider, anon -> exact status), injection/type-confusion/NUL/proto on every write field, 128 KiB+1 -> 413 (401 first), 2 MB, 100k password, FK/lifecycle/concurrent team ops -> no 5xx, stored CSV injection import -> attendees.csv neutralised, leaks, real-emit webhooks X52 (5 attempts / 3 on success), X54 (20 parallel pays = 20 posts, restart mid-retry <= 5), X55 (scope, late hook, deleted hook, no ticket code).

## Findings
No confirmed contract or security defect.

D1 (low, load-dependent, hypothesis on cause): webhook delivery is delayed or retries drift under heavy load.
- Alone: X52 gaps 1.0, 2.1, 4.0, 8.0 s. Observed once 1.02, 2.10, 5.23, 8.25 (+1.23 s vs the +-0.6 s of X52); 2 of 6 isolated runs exceeded 1.2 s.
- During the full parallel suite (other orgs generating jobs) X52 saw 2 of 5 attempts after 22 s, X54 saw 0 of 20 deliveries after 8 s, X55 saw 0 deliveries after 5 s. Cause not proven (shared single worker queue across orgs is my guess). No data loss seen when waiting longer in isolation.
- Repro: start stack (receiver alias `receiver`, WEBHOOK_ALLOWED_HOSTS=receiver, WEBHOOK_RETRY_BASE_SECONDS=1), run `npm --prefix breaker-tests test -- security/` and compare with `-- security/step7-webhooks-real`.

## Not run
security/webhook-delivery.test.ts (X47-X53 SSRF / redirect / slow-drip): receiver admin harness absent.
