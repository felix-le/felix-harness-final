# G3 security pass, main c1256ce (ran; compose g3sec :8093, scratch receiver g3sec-recv). Raw: work/raw/g3-security.txt
Verdict: 0 product findings.
- security/ full run: 22 files pass, 465 pass / 3 fail / 42 skipped. Failures were env or timing, not product: event-scope (hardcoded J17B_DB) and event-cancel (DB_CONTAINER) defaulted to s7b-db-1; X52 x2 (attempts 4 vs 5, third attempt missing) are the known load-dependent D1 timing under full parallel run.
- Rerun event-scope, event-cancel, step7-webhooks-real with env set: 75/75 pass, 0 fail.
- Sweep: SQLi path ids 404 same shape; 2.1 MB body 413; health 200. Some sweep paths (/orgs list, /auth/login) are guessed and returned 404, so they prove nothing; the 25 files cover auth/IDOR/leaks/injection.
- Note: test env var names are inconsistent across files (SEC_DB_CONTAINER, J17B_DB, DB_CONTAINER, DC_PROJECT).
- git diff --exit-code api/ = 0. Stack down -v.
