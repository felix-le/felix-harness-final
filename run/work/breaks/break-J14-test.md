# break-J14-test (2026-12-05 12:35 EST, tier ran)
Target http://localhost:8083 (wt-J14, BODY_LIMIT 131072). Numbers: work/raw/J14-perf.txt.
Verdict: PASS for R17 on every list route present on this branch; ledger list NOT RUN.

Seed (independent, via API only): 100 events + 20 (orgB), 5,200 paid orders x2 tickets = 10,400 tickets, 5,200 ledger rows, DB 35.7 MB.

| Route (60 req each) | p95 ms | 5xx |
|---|---|---|
| GET /api/events (default / limit=100) | 3.0 / 1.9 | 0 |
| GET /api/orgs/A/events?limit=100 | 1.9 | 0 |
| GET /api/orgs/A/orders?limit=100 (5,000 rows) | 2.8 | 0 |
| GET /api/me/orders, /api/me/tickets | 2.2 / 1.8 | 0 |
| attendees (+q) / attendees.csv | 1.9 / 2.1 / 1.8 | 0 |
| /api/orgs, members, event detail | 1.4 / 1.5 / 1.2 | 0 |
| Full cursor walk orders 5000 rows (50 pages) | p95 2.9, no dup, no gap | 0 |
Burst 50 concurrent: /api/events 30 s: 36,635 req, 1,221 rps, p95 53.1 ms, 0 5xx, 0 net err. orgA orders 15 s: 19,522 req, p95 42.9 ms, 0 5xx. Spike used one Node process (not the multi-process grader profile; client lag not measured: spike is indicative, not INCONCLUSIVE-proof). Container CPU after load ~1% api.

## Findings
- F1 (question, medium): GET /api/orgs/{orgId}/ledger returns 404 on this branch (route lives in J7, not merged). Ledger-list p95 on 5,000 rows is NOT RUN; re-run after J7 merges. The ledger indexes exist (ledger_org_seq_idx, ledger_org_type_idx).
- F2 (env, info): full existing breaker suite vs 8083: 413 pass / 20 fail / 19 skipped. All failures are environmental: sql() helper "spawnSync /bin/sh ENOENT" (17), small-hold expiry tests need ORDER_HOLD_SECONDS stack, framework 10240 B limit test vs BODY_LIMIT 131072, ledger route absent (J7), webhook-delivery fetch failed (no receiver). None touch list performance. Raw: work/raw/J14-breaker-suite.txt. Counted NOT RUN, not pass.
- Index set seen: events_org_seq, events_published_seq, orders_org_seq, orders_user_seq, tickets_event_seq, tickets_holder_seq, ledger_org_seq.
git diff --exit-code run/api/ = 0.
