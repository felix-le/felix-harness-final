# break J3 test (orgs/members) - ran, API_URL=http://localhost:8081, BODY_LIMIT=131072
Tests: orgs.test.ts (14, all pass), framework.test.ts (17 pass incl. long-id 3000/9000/15000 on GET /api/orgs/:id, oversize body, contended slug race), auth.test.ts 34 pass, security/* pass except 1. Skipped: 0.
Checked: 401 -> 404 -> 403 -> 400 -> 409 order, roles, last_owner, pagination 400s, parallel demote/remove races (15 iters each, never 0 owners, no 5xx), duplicate-add race.
Profile updated: idRoute /api/orgs/:id, idRouteMethods [] (only GET in CONTRACT), contended = parallel POST /api/orgs same slug.
## Failures
- security/orgs.test.ts "SQLi in name/slug/email/role/path never 5xx or leaks" (another breaker's file): noLeak regex /SELECT/ matches the 201 body echoing the caller's own name `a%' UNION SELECT 1--`. Test false positive, not an app defect (parameterised, stored verbatim). Severity: none for app.
