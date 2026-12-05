# break-J17a-security (job 17a, team-scoped event routes)
Tests: breaker-tests/security/team-events.test.ts (28 tests: 25 pass, 3 fail, same 2 root causes). Run against :8081. `git diff --exit-code run/api/` = 0.

## F1 (HIGH, roles) Uncovered staff can WRITE ticket types on an event they cannot see
Staff M is a member of team t1 only; event E belongs to team t2 (sibling). Spec rule 4 and 8 require 404.
    curl -X POST $API/api/orgs/$ORG/events/$EV/ticket-types -H "authorization: Bearer $M_TOKEN" -H 'content-type: application/json' -d '{"name":"GA","price_cents":1,"quantity":1}'
    -> 201 (expected 404; a nonexistent event id gives 404)
Same route on GET returns 404, so the guard is missing only on POST (PATCH on a real ticket type not reached in probe, retest after fix).

## F2 (MED, existence leak) Attendee routes return 200/400 for an uncovered event
    GET  /api/orgs/$ORG/events/$EV/attendees      -> 200 {"items":[],"next_cursor":null}   (missing event: 404)
    GET  /api/orgs/$ORG/events/$EV/attendees.csv  -> 200 header-only CSV                   (missing: 404)
    POST /api/orgs/$ORG/events/$EV/attendees/import -> 400 validation_error (missing: 404; guard runs after body check)
Rows are filtered (empty), but the status code distinguishes "exists but not yours" from "missing". Spec rule 8 names attendees and CSV explicitly.

## Passing (no finding)
GET/PATCH/publish/orders/ticket-types GET/check-in/cover/ledger/webhooks on uncovered event = 404 identical to missing; cascade coverage (parent member sees child, not sibling); list + cursor filtering; create into uncovered/cross-org/ghost team; moves (non-lead 403, lead to null 403, lead to non-led 403, combined title+team 403 leaves title); type confusion and SQLi in team_id (400/404, no leak); mass assignment (teamId, team_ids, org_id, __proto__); races (move/create vs team delete, lead nulling vs membership removal) never 500 and no orphan team reference.
Note: same-team no-op PATCH by a plain member returns 200 (benign, not flagged).
