# break-J12-security: webhook delivery worker (security-breaker)

Verdict: no vulnerability found. 6 tests, 6 pass, 0 fail, 0 skipped. Tier: ran. Stack: compose project `j12sec` (API 8083,
`WEBHOOK_ALLOWED_HOSTS=receiver`, `WEBHOOK_RETRY_BASE_SECONDS=1`) plus a node receiver container; torn down after the run.
Test file: `breaker-tests/security/webhook-delivery.test.ts` (needs that stack; env vars SEC_* override names).
Repro: `API_URL=http://localhost:8083 npm --prefix breaker-tests exec vitest run security/webhook-delivery.test.ts`.

| Case | Attack | Result |
|---|---|---|
| X51 | HMAC recompute, tamper body/ts, other secret, secret on the wire | signature = `sha256=HMAC(secret, ts.raw)`; secret absent from headers and body; tamper fails |
| X50 | 302 to allow-listed :9001, 307 to 169.254.169.254 | attempt rows 302 / 307, Location never requested |
| X53 | silent receiver, endless drip, 2 GB stream | hang ends ~5 s `status_code null`; /health < 500 ms meanwhile; API memory < 400 MiB |
| X49 | rows inserted by SQL: receiver private IP, `[::ffff:ip]`, 127.0.0.1, `[::1]`, 169.254.169.254, `2130706433`, `0x7f.1`, localhost, `*.localhost`, userinfo, ftp, file | all `null` status, error `blocked: ...`, zero receiver hits |
| X47/X48 rebinding | name unresolvable at registration (201), later docker alias to private IP | delivery `blocked address`, zero receiver hits (guarded lookup at connect works) |

Not run (no emitter): X54 (two loops / crash), X55 (subscription filter), X52 (retry timing) belong to the test-breaker; no route calls `emit`, so only SQL-injected events were possible.

Observations (not exploits, read tier):
- `outbox.ts` `strip` removes `code` only from `data.tickets[]` and `data.ticket`; a ticket nested elsewhere (e.g. `order.tickets`) would keep `code`. Contract shapes do not nest it today; re-check when J5/J6/J7 call `emit`.
- Allow-listed host (`receiver`) bypasses the private-IP check by design (spec :339); an allow-listed name that is repointed is trusted.
