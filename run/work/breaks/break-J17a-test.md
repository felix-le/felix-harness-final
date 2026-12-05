# break-J17a-test (test-breaker, tier: ran)
Target http://localhost:8081 (wt-J17a, commit d141224). File: breaker-tests/teams-events.test.ts (5 tests, all pass).
Tree Toronto > {Music > Jazz, Sports}; actors O, S0 (no team), Mm (member Music), Lm (lead Music), Lt (lead Toronto), Ls (lead Sports), Mj (member Jazz), N (non-member), anon; events NULL/Toronto/Music/Jazz/Sports.

Verified, 0 disagreements with the addendum:
- GET / PATCH / publish: covered 200 (publish 409 no_ticket_types), uncovered 404 (never 403), N 404, anon 401, for every actor x event (45 cells x 3 routes).
- List filtering: exact covered set per actor, also with limit=1 cursor walk.
- Create: owner and no-team staff any team; staff in teams only null or covered team; foreign/unknown team 404; team_id wrong type 400.
- Move: owner any; Lt (leads both) Music->Sports 200; lead Sports->null 403; Lm Music<->Jazz 200, Music->Sports/Toronto/null 403; Ls (invisible event) 404; members, S0, null-event moves 403; same-value no-op 200; PATCH without team_id keeps team.
- Rule 3: lead removing last-team member 403; owner removal restores full list/get; non-last removal keeps restriction.
- Concurrency: 5 rounds of 6 parallel moves vs team DELETE: no 5xx, no orphan, DELETE 204/409 consistent, moves 200/404 consistent.

Guard proof: temporary break in a worktree, routes/events.ts:58 (`coveredEventSql(...)` replaced by `$3::text IS NOT NULL`, i.e. coverage not enforced in load()), stack :8094. Result: list/get/patch/publish test, move test, rule-3 test fail (uncovered 200 instead of 404). Torn down; `git diff --exit-code run/api/` rc=0.

Questions (CONTRACT/addendum silent, not failures):
Q1. Create with team_id of an existing, not-covered team by staff in teams: app answers 403; addendum says only "can set ... to no team or any team whose events they would cover". 403 assumed; 404 also plausible.
Q2. Move by a user who cannot see the event: 404 (consistent with rule 8).

Full suite (DC_PROJECT=j17a, :8081): 609 pass, 22 fail, 19 skipped. Failures not role-related to J17a: waitlist (12) / expiry (5) / ledger (1) / event-cancel (1) timeouts or missing container j13-db-1 (environment); security/webhook-delivery file fails to load. security/team-events.test.ts (3 failures) probes J17b/c routes (ticket types write, attendees.csv, other event sub-routes return 200 for an uncovered event) — expected until later jobs, owned by security-breaker.
