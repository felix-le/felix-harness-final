# break-J11-test (test-breaker, 2026-12-05T17:02Z)
Target: wt-J11 app, API_URL=http://localhost:8082 (BODY_LIMIT=131072). Tests: breaker-tests/webhooks.test.ts (16 tests: registry 10, SSRF 4, allow-list 2).
Verdict: PASS. Result 16/16 pass, 0 skipped when ALLOW_API_URL=http://localhost:8084 (second stack, WEBHOOK_ALLOWED_HOSTS="Hooks.Example.Test,127.0.0.1"); without it the 2 allow-list tests are skipped = NOT RUN.
Command: API_URL=http://localhost:8082 ALLOW_API_URL=http://localhost:8084 npx vitest run --dir . webhooks.test.ts --exclude 'security/**'
Covered: 201 fields/secret only at create, dedupe events, 5 types / 0 / 6 / unknown rejected, scheme/userinfo/length 2048/NUL, check order 401>404>403>400, staff 403 and non-member 404 on all 4 routes, cross-tenant id 404, pagination 400, parallel create x15, ~80 blocked URL forms (decimal/hex/octal/short, ::1, v4-mapped, ULA, link-local, CGNAT, metadata, userinfo/backslash tricks) all 400, 14 public look-alikes accepted, allow-list exact + case-insensitive.

## Guard proof (ran)
Break: removed line 12 of run/api/src/webhooks/ssrf.ts (CGNAT 100.64.0.0/10) in a temp worktree of job/J11-webhook-registry, stack on :8085. Test "blocked addresses and encodings" went red for exactly 100.64.0.1, 100.127.255.255, 100.100.100.200, 100.64.0.0 (-> 201); other 13 tests green. Worktree and stack discarded. Real tree: git diff --exit-code run/api/ = 0.

## Not failures (environment / questions)
- Q1 CONTRACT lists no GET-one or PATCH webhook; test asserts 404/405 and no mutation (passes).
- E1 In the sandbox, container DNS resolves example.com to 127.0.0.1, so https://example.com/ is rightly rejected (resolved-address check). Tests use an unresolvable .invalid host (accepted per D37).
- E2 Full kit suite (excluding security/): 78 pass, 2 fail, 2 skipped. Fails are environmental: framework oversize Content-Length expects 413 above 10240 B but stack runs BODY_LIMIT=131072; manual/db-stop is a manual-only test that must not run in a suite.
- PROFILE in routes.ts left unchanged: every field still follows the CONTRACT (no webhook-specific need).
No R-level failures.
