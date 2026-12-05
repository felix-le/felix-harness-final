# break-J20-security

Verdict: PASS. No role break found. Tier: ran (21 tests, 21 pass, 0 fail, 0 skipped), API_URL=http://localhost:8081, DC_PROJECT=j20.
Tests: breaker-tests/security/teams-chain.test.ts. `git diff --exit-code run/api/` = 0. /health 200 after the batch.

Chains covered (each a test, expected status from work/twist-1.md):
- Lead creates child team C under own team: ok. Adds a no-team confederate: 403 (first team). Root team, child under sibling or ancestor, PATCH or DELETE team: 403. In-subtree user added: 201, repeat 409 already_member.
- Lead self-promotes to an ancestor team: 403. Lead manages members of a sibling or ancestor team: 403.
- Lead removing self from last team: 403, still lead and still scoped (sibling event 404). Lead, ancestor lead or member removing someone's last team: 403. Two-team lead may leave one, the last gets 403. Owner removal: 204, user regains full staff access but is no longer lead (refund, ledger, webhook = 403).
- Event moves: lead to sibling, ancestor or no team: 403. Invisible event: 404, body identical to a missing event. No-team event pulled in: 403. Create with an uncovered team_id: never 201. Foreign-org team_id: 404.
- Owner moves a lead's event out: refund 404 (body equals unknown order), attendees 404, ledger omits it.
- Money: member and no-team staff get refund and ledger 403. Sibling, ancestor and no-team events: 404, 404, 403. Lead ledger and filtered ledger exclude foreign orders.
- Webhooks: lead hooks are private (others 404, same body as missing id; staff and member 403). Created while lead, then event moved out: no jobs. Moved back to subtree: jobs. Demoted lead: hook kept but mute, routes 403. Owner hook gets all. Refund fires only to hooks of leads of that event.
- Lead removed from org: team memberships gone, all routes 404, no leak. Cross-org team or user: 404.

Observation, not a defect: a lead may promote an in-subtree member to lead of a child team (spec allows it).
