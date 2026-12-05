# Beyond the spec

Risks the spec does not mention, and how they are handled. **Every row has a passing test.** No test, no row.

| Id | Risk | Decision | Code | Test |
|---|---|---|---|---|
| D51 | Concurrent team changes could deadlock or corrupt the tree | One lock order: org -> target user's membership row -> team count | `api/src/teams/repo.ts`, `api/src/routes/teams.ts` | `tests/teams.test.ts` (X76 concurrent cycle moves, concurrent add of same member) |
| D52 | Two leads removing a user's two teams at once could leave 0 teams | Membership row `FOR UPDATE` makes last-team counting race-free | `api/src/teams/repo.ts` | `tests/teams.test.ts` (X74, X74b) |
| D53 | Addendum "that subtree" is ambiguous for leads of several teams | Union of the subtrees of all teams the lead leads; the user and the target team must both be inside it | `api/src/teams/access.ts` | `tests/teams-access.test.ts` (C1 union case, D53 case) |
| D54 | Who sees which webhooks | Owner lists and deletes all org webhooks; a lead only his own, others' ids 404 | `api/src/routes/webhooks.ts` | `tests/lead-webhooks.test.ts` (owner creates, lists and deletes any webhook) |
| D55 | PATCH with the current `team_id` | No-op 200, no right check beyond visibility | `api/src/routes/events.ts` | `tests/events-teams.test.ts` (same value 200) |
| D56 | When the lead filter applies | At fire time only (emit and cancel cascade), never at registration or retry | `api/src/webhooks/outbox.ts`, `api/src/events-cancel.ts` | `tests/lead-webhooks.test.ts` (R168 cancel cascade lead filter, X81) |
| D57 | Public event objects | Carry `team_id` like owner objects | event serializer, `api/src/routes/public-events.ts` | `tests/events-teams.test.ts` (public get/list show team_id), `tests/teams.test.ts` (B6) |
| D58 | Lead webhook with NULL creator | Receives nothing; an org-scope hook with NULL creator still receives | `api/src/webhooks/outbox.ts` | `tests/lead-webhooks.test.ts` (D58) |
| D59 | Jobs already queued when a lead is removed | Stay and are delivered; nothing new is queued (accepted risk) | `api/src/webhooks/outbox.ts` | `tests/lead-webhooks.test.ts` (queued job stays, nothing new) |
| D60 | Webhook edge cases after role changes | Org-scope hook keeps receiving after its owner is demoted; lead hook of a creator promoted to owner receives nothing; hooks of a removed org member persist | `api/src/webhooks/outbox.ts` | `tests/lead-webhooks.test.ts` (D60) |
