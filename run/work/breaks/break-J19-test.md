# break-J19-test: lead-owned webhooks (twist 1 "Leads", rules 2 and 7)

Date 2026-12-05, stack :8083 (compose -p j19), branch job/J19-twist1-webhook-owner @ aa80b86. File: breaker-tests/webhook-lead.test.ts (9 tests). Tier: ran.
Command: `DC_PROJECT=j19 WT_RUN=<wt-J19/run> API_URL=http://localhost:8083 npm --prefix breaker-tests test -- webhook-lead` -> 9 passed, 0 failed, 0 skipped.

## Verdict: no failures. Every role cell agrees with the addendum.

| Actor | POST webhooks | GET webhooks | DELETE | GET deliveries |
|---|---|---|---|---|
| owner | 201 | 200, all webhooks (D54) | 204 any | 200 any |
| lead (any team) | 201 | 200, only own | 204 own; another lead's / owner's id 404; ancestor lead's id 404 | own 200, others 404 |
| staff, no team | 403 | 403 | 403 (also for unknown id) | 403 |
| team member | 403 | 403 | 403 | 403 |
| non-member | 404 | 404 | 404 | - |
| anonymous | 401 | 401 | 401 | - |
| lead of org X in org Y | 404 | 404 | - | - |

Lead removed from last team: now plain staff, 403 on all routes, rows kept (owner still lists them); re-added as member 403; re-added as lead: lists own again.

## Fire-time filter (jobs inspected in webhook_jobs by SQL per org, 5 event types)
Events in teams none / R / A / A1 / B (tree R > A > A1, R > B); hooks of owner and of leads of R, A, A1, B, all subscribed to all 5 types. Per event: order.paid, ticket.checked_in, order.refunded (owner refund), waitlist.promoted, then cancel cascade (order.refunded +1, event.cancelled).
Recipients are exactly: none -> O; R -> O, LR; A -> O, LR, LA; A1 -> O, LR, LA, LA1; B -> O, LR, LB. Ancestors', siblings' and no-team events never reach a lead hook; owner hook gets everything. event.cancelled creates jobs for subscribed owner webhooks (the J13 NOT RUN item is now ran).
Dynamic: lead removed -> 0 jobs; re-added -> jobs; lead demoted to member -> 0; lead of unrelated team -> 0; lead removed from org -> 0; event moved A -> B -> none -> A1 and team A re-parented under B change recipients at fire time. Event-type subscription still respected.

## Guard proof (ran)
Break: removed `AND ${leadScopeHookFilterSql('w', '$3')}` and its parameter from the event.cancelled INSERT, api/src/events-cancel.ts:93 (throwaway worktree, stack :8085, project proof19). Result: 2 of 9 fail, only for that reason ("none after cancel LR: expected { 'event.cancelled': 1 } to deeply equal {}", and the unrelated-lead test). Proof worktree and stack removed. `git -C wt-J19 diff --exit-code run/api/` exit 0.

## Notes and questions (not failures)
1. WHITE-BOX SEAM: event `team_id` is not settable through the API on this branch (POST /events ignores it, returns team_id null; that is J17a). The tests set and move `events.team_id` by SQL. Rerun the moved-event test through the API once J17a is merged.
2. Refund by a lead (rule 5) is not in this job (403 on this branch); the test refunds as owner only.
3. docs/CONTRACT.md still lists webhook routes as "O" only (CONTRACT lines 153-156); it does not mention leads or scope. Doc gap, not an app failure.
4. Spec silent: a lead-scoped webhook whose creator is later promoted to org owner receives nothing (filter requires role <> owner). Owner-created hooks keep org scope even if the owner is later demoted. Not tested as pass/fail.
5. Lead hooks of a user removed from the org stay in the table but receive nothing (tested 0 jobs).
