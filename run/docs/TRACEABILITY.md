# Traceability

| R id | Requirement | Code | Tests (maker) | Tests (breaker) | Status |
|---|---|---|---|---|---|
| R146-R152 | Team CRUD and team members, rights, check order | `api/src/routes/teams.ts`, `api/src/teams/repo.ts` | `tests/teams.test.ts`, `tests/teams-access.test.ts` | pending J21 breaker | Done (J16) |
| R153, R163, R164 | Event `team_id` on create, edit, every object, public | `api/src/routes/events.ts`, `api/src/routes/public-events.ts` | `tests/events-teams.test.ts`, `tests/teams.test.ts` (B6) | pending J21 breaker | Done (J17a) |
| R154-R157, R159 | Manage rights, union rule D53, last-team rule, already_member | `api/src/teams/access.ts` | `tests/teams-access.test.ts`, `tests/teams.test.ts` | pending J21 breaker | Done (J16) |
| R158 | Org member removal deletes team rows | `api/src/orgs/repo.ts` | `tests/teams.test.ts` (X83), `tests/teams-access.test.ts` | pending J21 breaker | Done (J16) |
| R160-R162 | covers / leads predicates, 404-first on 15 event routes, buyers unaffected | `api/src/teams/access.ts`, event-scoped routes | `tests/event-scope.test.ts`, `tests/events-teams.test.ts`, `tests/teams-access.test.ts` | pending J21 breaker | Done (J17a, J17b) |
| R165, R166 | Lead refunds and lead-scoped ledger with matching summary | `api/src/routes/refunds.ts`, `api/src/routes/ledger.ts` | `tests/lead-money.test.ts`, `tests/refunds.test.ts`, `tests/ledger.test.ts` | pending J21 breaker | Done (J18) |
| R167, R168 | Lead-owned webhooks, fire-time filter | `api/src/routes/webhooks.ts`, `api/src/webhooks/outbox.ts`, `api/src/events-cancel.ts` | `tests/lead-webhooks.test.ts`, `tests/webhooks.test.ts` | pending J21 breaker | Done (J19) |
| R169, R170 | Depth 5, cycle, new error codes | `api/src/constraints/teams.ts` | `tests/teams.test.ts` | pending J21 breaker | Done (J16) |
| R171 | Lock rule org -> membership -> team | `api/src/teams/repo.ts` | `tests/teams.test.ts` (X74, X76), `tests/events-teams.test.ts` (X77, X78) | pending J21 breaker | Done (J16, J17a); J20 race and guard-proof files not present in this branch |
| R172 | Role matrix as tables | test tables in `tests/helpers/teams.ts` | `tests/teams-access.test.ts`, `tests/events-teams.test.ts`, `tests/event-scope.test.ts`, `tests/lead-money.test.ts`, `tests/lead-webhooks.test.ts` | pending J21 breaker | Done in maker tests |
