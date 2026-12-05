# break-J11-security

Tests: breaker-tests/security/webhooks.test.ts (69 tests: 67 pass, 1 skipped (DNS names, sandbox DNS unreliable), 1 FAIL expected on BRK-1). Tier: ran.

## BRK-1 (medium): deep JSON body gives 500 on POST webhooks
Repro:
  python3 -c "print('{\"url\":\"http://93.184.216.34/\",\"events\":[\"order.paid\"],\"d\":'+'{\"a\":'*5000+'1'+'}'*5000+'}')" > deep.json
  curl -i localhost:8082/api/orgs/$ORG/webhooks -H "authorization: Bearer $T" -H 'content-type: application/json' --data @deep.json
Result: 500 {"error":{"code":"internal"}}. Log: RangeError Maximum call stack size exceeded at structuredClone, api/dist/validate.js:32 check() <- parseBody <- routes/webhooks.js:28. Expected 400. No leak in body; server stays healthy. Likely affects every route that uses parseBody.

## INFO-1 (low): unresolvable hostnames accepted at registration
http://receiver.evil.com/ , http://evil-receiver/ , http://metadata.google.internal./ return 201 when DNS gives ENOTFOUND (fail open on NXDOMAIN). Delivery-time guard is the real defence (not exercised here, no receiver). Spec says "resolves to private" so arguably conforming; DNS-rebinding relies on delivery re-check (X49 is a test-breaker case).
## INFO-2: example.com resolves to 127.0.0.1 inside the container and is correctly rejected (400).

## Held (all pass)
44 IP encodings/IPv6/userinfo/trailing dot/port/unicode/non-http schemes/2049-char and 1 MB URL all 400 or 413; secret only in 201 create, never in list, deliveries or errors; IDOR across orgs 404 identical to missing org; mass assignment (org_id, secret, id, created_at) ignored; SQLi, __proto__, type confusion, NUL, long ids: no 5xx, no leak; 2 MB body 413/400; 40-burst create fine; /health 200 after.
Not covered: X49-X55 need a live receiver (delivery-time behaviour) - NOT RUN.

## Re-run 1
BRK-1 fixed. Depth 5000 -> 400 validation_error; depth 30000 -> 413 payload_too_large; depth 65 -> 400; depth 63 -> 201; depth 5 -> 201. No 500. Full breaker-tests/security/webhooks.test.ts: 68 pass, 1 skipped (DNS), 0 fail. /health 200. `git diff --exit-code run/api/` = 0. Tier: ran.
