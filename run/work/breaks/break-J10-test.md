# break-J10-test (test-breaker, job J10 import + cover)
Target http://localhost:8082 (branch job/J10-import-cover, HEAD 8f34443). Tests: breaker-tests/import-cover.test.ts. Raw: work/raw/J10-import-cover.txt.
Result: 17 passed / 0 failed / 0 skipped (ran, BODY_LIMIT=131072). PROFILE unchanged (no J10 field needed; contended probe stays J5 orders).

Covered: exact 1,048,576 B CSV 200 / +1 413; chunked 3 MB and lying Content-Length no 5xx; 1,000 rows 200 / 1,001 413; BOM+CRLF+quoted multi-line name, errors rows [2,3] from 1, no order, price 0; malformed multipart (6 shapes) 400 for import and cover; sold_out 409 nothing created; import vs parallel orders never oversell; 20 parallel imports of 3 on 30 units = exactly 10 succeed; cover exact 5 MiB 200 / +1 413, chunked 6 MB 413; PNG/JPEG by magic, replace changes type, gif/svg/html/partial-magic/webp/empty/text 400 unsupported_media_type; polyglot PNG 200 served image/png + nosniff + CSP; GET 404 unknown/draft/no cover; 401, non-member 404, cross-tenant 404, staff 200.

## Guard proof (ran)
Break (temp worktree, absolute path .../proof/run/api/src/routes/import.ts ~line 59-60): removed the `SELECT ... FROM ticket_types ... FOR UPDATE` lock and the `expireDue` call. Stack :8084 (-p proof). Run x3: "imports racing parallel orders never oversell" FAILED every time (issued 32, 42, 42 > 30 units); the other 16 passed. Torn down, worktree removed. Real repo: `git diff --exit-code run/api/` = 0.

## Findings
- No failures on J10 behaviour.
- Q1 (contract silent, low): header with columns in another order (`name,email,ticket_type`) or an extra column is accepted (200, 0 rows). Code matches columns by name. Contract says header `email,name,ticket_type`; not asserted.
- NOT RUN: event_cancelled import 409 and cancelled-event cover 404 (cancel route is job J13); attendees list / attendees.csv checks of imported names (routes absent), ledger check replaced by SQL (no order, tickets order_id null, price 0).
- Full breaker suite on :8082 also shows failures NOT from J10: expiry.test (needs EXPIRY_HOLD stack), orders.test cancelled-event x2 (J13), framework body-limit Content-Length (BODY_LIMIT env default 10240 vs stack 131072), security/webhook-delivery (spawnSync /bin/sh ENOENT, env). Raw full run: 8 failed / 384 passed / 19 skipped.
