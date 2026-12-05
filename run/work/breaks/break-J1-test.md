# Break J1 (test-breaker) - commit 2850cdc, API_URL=http://localhost:8081
Verdict: PASS for the scaffold surface (conditional, see F1).
PROFILE filled in place in breaker-tests/routes.ts (grep -c '^export const PROFILE' = 1), from CONTRACT: prefix /api, malformed and missing id both 404, bearer auth, idRoute /api/events/:id, authIdRoute /api/orgs/:id, postRoute /api/auth/register, contended = none (no contended write in J1).
Kit run (BODY_LIMIT=131072 to match the 128 KiB contract; kit default 10240 gives a false 413 failure): 23 pass, 6 fail, 0 skipped. Raw: work/raw/J1-breaker.txt.
Clean clone (git clone of job/J1-scaffold, root compose, API_PORT=8083, project cleanj1, no .env): /health 200; down -v done.
git diff --exit-code run/api/: 0.

## Findings
F1 (info, not a J1 defect): 6 kit tests fail only because routes from later jobs do not exist yet (/api/auth/register, /api/orgs/:id answer 404): NUL byte -> 400; wrong-secret token -> 401; alg:none token -> 401; long id 3000/9000/15000 -> 401 without token. Expect green after the auth job. Re-run then.
F2 (question): kit default BODY_LIMIT is 10240 but the contract limit is 128 KiB; set BODY_LIMIT=131072 in npm scripts or CI for later runs.
F3 (note): oversize-body 413 on an unknown route passes with BODY_LIMIT=131072 (404 route, 413 still returned).
