# break-J17b-test (job 17b, event-scoped routes 404-first)
Test file: breaker-tests/security/event-scope-roles.test.ts (21 tests, 21 pass, 0 fail, 0 skipped) against :8082. Raw run 2026-12-05 13:49.
Tree Toronto > {Music > Jazz, Sports}; actors owner, staffNone, leadT, memMu, leadMu, memJa, leadSp, memSp, non-member, anonymous, buyer; events none/T/Mu/Ja/Sp (team set by SQL: J17a not on this branch).
Coverage: ticket-types POST/PATCH (+bad body), attendees (+bad q), csv, import (+non-multipart), cover PUT (+bad), check-in (bad body, unknown code, real codes), GET /api/orders/{id}, pay/cancel non-buyer, event cancel, org orders list (all pages, cursor replay all caller pairs), rule 9 buyer/public.
J17a F1 (sibling ticket-types write) and F2 (attendees/csv/import on uncovered event): FIXED, 404 identical to missing event, also before body validation.
Role cells that disagree with addendum: none.
Guard proof: ticket-types.ts:43 assertEventVisible commented out in a throwaway worktree (:8087) -> 4 tests fail (ticket-types POST/PATCH x ok/bad body), nothing else; worktree removed. `git diff --exit-code run/api/` = 0.
Notes/questions:
- Branch job/J17b is not rebased on J17a (events.ts ignores team_id on create/PATCH; job file says rebase before breakers). J17a's team-events suite cannot run here (beforeAll fails: team_id null).
- Not tested here (J17a/other): ledger, webhooks, refunds for leads.
