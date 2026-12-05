# break-J3-security
Verdict: PASS (0 findings). Tier: ran against http://localhost:8081. Tests: breaker-tests/security/orgs.test.ts, 21 passed / 0 failed / 0 skipped.
Covered: non-member IDOR on all org/member routes (404, same body as missing org, no user-existence leak); staff 403 on add/patch/delete members; staff cannot self-promote; sole-owner demote/remove -> 409 last_owner; parallel mutual demotion keeps >=1 owner; removed member loses access; mass assignment (owner_id, org_id, user_id, role, id, created_at) ignored; SQLi in name/slug/email/role/path params; slug/name/role/email type confusion, NUL, __proto__; 401 on missing/bad token; 60k-char ids -> 404; 404-before-400; 40-org burst; /health 200 after.
Note: query-sqli payload echoed in name is stored literally (expected).
NOT RUN: guard proof (worktree mutation) for T1 - not performed in this run; orchestrator should run it or accept the gap. Repro sample:
curl -s -XPATCH localhost:8081/api/orgs/<orgA>/members/<userA> -H "Authorization: Bearer <tokenB>" -H 'content-type: application/json' -d '{"role":"staff"}'  # 404
