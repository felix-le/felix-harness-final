# Twist delta 1 (rev 2) — Addendum A: nested Teams and team-scoped access
Twist source: work/twist-1.md · received at step G2-twist, elapsed ****2:13**** (13:03 ET, given by the orchestrator). Rev 2 applies the accepted findings of work/reviews/arch-review-G2.md (answers are in its `## Planner reply`).

Catalogue §6 types: New endpoint (teams x7) + New field (events.team_id) + Changed business rule (access) + New role (team lead) + Changed data shape (webhook owner) + New concurrency rule (last-team, tree moves). Cards after twist: C1 (mode `roles` extended: org role x team role), C2, C3, C4. No new card. Tiers: everything here is T1 (access control, tenancy, money visibility); only docs rows are T3. Prerequisite jobs of a T1 job are T1.

Facts read from code (`read`): refunds, ledger and webhooks routes are owner-only (`me.role !== 'owner'` -> 403); other org routes use `getOrgFor` / `lockOrgFor` (api/src/orgs/repo.ts:51-55, `orgs ... FOR UPDATE`). J13 (event cancel) is merged (commit 0134ada): `api/src/routes/event-cancel.ts` is owner-only (CONTRACT:86, "403 staff"); `api/src/events-cancel.ts` writes `webhook_jobs` by raw SQL (lines 69, 92, per review, re-grep in job). The only staff order routes are `GET /api/orgs/:orgId/orders` (orders.ts:40) and `GET /api/orders/:orderId`; there is no `/orgs/{o}/orders/{id}` route.

## Changes (new R lines)
| Id | Twist says | CONTRACT section | Tier |
|---|---|---|---|
| R146 | POST /api/orgs/{orgId}/teams: body name (1..200), parent_team_id optional; 201 `{team}` = {id, org_id, name, parent_team_id, created_at}. Root: owner only. Child: owner, or lead of the parent or any ancestor of it | Teams (new) | T1 |
| R147 | GET /api/orgs/{orgId}/teams: any org member (owner or staff, even a restricted one); paginated by seq; items {id, name, parent_team_id} (+org_id, created_at) | Teams | T1 |
| R148 | PATCH teams/{teamId}: owner only; name and/or parent_team_id (`null` = make root, allowed on PATCH only; non-string non-null 400); 200 `{team}`; empty body 400; cycle 400 `team_cycle`; depth 400 `team_too_deep` (checks the moved team's whole subtree height) | Teams | T1 |
| R149 | DELETE teams/{teamId}: owner only; 204; 409 `team_not_empty` if it has child teams or events; memberships are removed with it | Teams | T1 |
| R150 | GET teams/{teamId}/members: any org member; paginated by `team_members.seq`; items `{user:{id,email,name}, role}` | Teams | T1 |
| R151 | POST teams/{teamId}/members: body user_id, role in (lead, member); 201 `{team_id, user, role}`; rights in R154-R156; user not an org member -> 404; already in this team (any role) -> 409 `already_member` | Teams | T1 |
| R152 | DELETE teams/{teamId}/members/{userId}: 204; not in the team -> 404; rights in R154-R156 | Teams | T1 |
| R153 | Events gain `team_id` (nullable) on create and PATCH and on every event object (owner list/get, public list/get, publish, cancel responses). Omitted on create = null. Old rows = null. Public routes show team_id too ("returned on every event object") | Events | T1 |
| R154 | Manage-team rights: owner anywhere. Lead of team T or of any ancestor of T ("lead in T's root path") may add/remove members and leads in T and create child teams under T. Nobody else (staff, members, leads of siblings/descendants) -> 403 | Teams | T1 |
| R155 | Lead adds only a user who is already in some team of the subtree of the team the lead's authority comes from (any team the lead leads that is T or an ancestor of T; the union reduces to the subtree of the highest led ancestor). Adding a user in no such team (including a user in no team at all) -> 403. Only an owner adds a user to their first team | Teams | T1 |
| R156 | Removing a user from their last team: owner only; a lead gets 403, including a lead removing themselves. A lead may remove from T when the user has another team. After an owner removes the last team, the user is "staff in no team" again (rule 3) | Teams | T1 |
| R157 | A user may be in many teams, one role per team. Adding someone in that team returns 409 `already_member` whatever the role (no role change through POST) | Teams | T1 |
| R158 | Org member removal (existing DELETE /api/orgs/{orgId}/members/{userId}) also deletes all their team_members rows of that org in the same transaction; the last-team rule does not apply. Deleting a team deletes its team_members. Removed leads keep their webhooks (no delivery until they lead again) | Teams / Members | T1 |
| R159 | Join needs org membership: user_id not an org member -> 404 `not_found`. Owners may be in teams; it changes nothing for them (owner bypass in every predicate) | Teams | T1 |
| R160 | Definitions (SQL predicates, one module `api/src/teams/access.ts`): subtree(T) = T + descendants; covers(u, e) = e.team_id IS NULL OR e.team_id IN subtree of any team of u; leads(u, e) = e.team_id IN subtree of any team where u is lead (never for team_id NULL); restricted(u) = org role staff AND u has >= 1 team in that org. Owner: unrestricted | Access | T1 |
| R161 | Event-scoped staff routes (15, the single route table in `tests/helpers/teams.ts`, X71 asserts count = 15): GET event, PATCH event, publish, **event cancel (owner-only: visible non-owner 403, invisible 404)**, ticket-types POST, ticket-types PATCH, attendees, attendees.csv, attendees/import, cover PUT, check-in, refunds, `GET /api/orders/{orderId}` when the caller is org staff (not the buyer), pay (non-buyer), order cancel (non-buyer). A restricted staff caller on an event they do not cover gets 404 (not 403), after org membership (404) and before role (403) and body (400). Lists filtered by the same predicate: `GET /api/orgs/{o}/events`, `GET /api/orgs/{o}/orders`, attendee lists, CSV, ledger | Access | T1 |
| R162 | Buyers and public: GET /api/events*, POST /api/events/{id}/orders, /me/*, waitlist routes, pay/cancel/read of the caller's own order are unaffected by teams, even if the buyer is also org staff in a team that does not cover the event. A restricted staff buying a ticket for an event they do not cover is a normal buyer. Staff-path resolution in `visibleOrder`: caller is the buyer -> buyer path; else covers(). Same 404 body both ways | Access | T1 |
| R163 | Event create with team_id: team of another org or unknown -> 404; unrestricted staff and owner may set any team of the org or null; restricted staff may set null or a team whose events they cover (team in their subtrees), else 403. Order: org 404 -> team 404 -> 403 -> body 400 | Events | T1 |
| R164 | Event PATCH changing team_id (value differs from stored): owner; or caller leads the event's current team AND the new team (leads(u, current) and new team in a subtree of a team they lead); new team null -> 403 for non-owners; event with team_id NULL and non-owner -> 403. Any other staff who can see the event -> 403; who cannot see it -> 404. Same value as stored is a no-op (D55: no right needed beyond ordinary event edit; test: same value by Sc 200, different value by Sc 403). Team of other org -> 404 (before 403) | Events | T1 |
| R165 | Refunds route: caller may be owner, or a lead who leads the order's event. Lead of another event but cannot see it -> 404; can see but not lead (member or covering lead-of-other-branch) -> 403. Non-lead staff -> 403 as before (visible) or 404 (invisible) | Leads | T1 |
| R166 | Ledger route: owner sees all; a lead (lead of any team) sees only entries whose order's event they lead; `summary` computed over the same entries, in the same snapshot. A lead leading no events gets 200 with empty items and zeros. Non-lead staff 403 as before | Leads | T1 |
| R167 | Webhooks: POST/GET/DELETE and deliveries open to owner and to any lead (lead of any team). Webhook gets owner columns (created_by user, `scope` = 'org' if created by an owner, 'lead' if by a lead). Owner sees and deletes every webhook of the org (D54); a lead lists only their own, deletes only their own, other ids (own org) -> 404; deliveries of someone else's webhook -> 404. Non-lead staff 403 | Leads | T1 |
| R168 | Delivery filtering at fire time, **on every path that writes `webhook_jobs`**: (a) `emit(tx, orgId, type, data, eventId)` and (b) the two raw INSERTs in `api/src/events-cancel.ts` (cancel cascade: `order.refunded`, `event.cancelled`). Both use one shared SQL fragment `leadScopeHookFilterSql` in `api/src/webhooks/outbox.ts`: a webhook with scope 'lead' gets a job only if its creator is non-NULL, still an org member, and leads the event at that moment. Scope 'org' unchanged. A NULL creator (user deleted, FK SET NULL) receives nothing. No re-filter at retry (jobs already written stay; DECISIONS D59). Missing eventId = org-scope only | Webhooks | T1 |
| R169 | Constraints: root = level 1, max level 5; create/move that makes any team deeper -> 400 `team_too_deep`; parent is itself or a descendant -> 400 `team_cycle` (cycle checked before depth); parent in another org or unknown -> 404 | Teams | T1 |
| R170 | New error codes in the existing error shape: 400 team_too_deep, team_cycle; 409 team_not_empty, already_member (already registered for org members; reused). Contended conflicts never 5xx | Errors | T1 |
| R171 | Concurrency, one lock rule (D51): team create/move/delete, event create with team_id, event team_id change, and member add/remove all take `lockOrgFor` (org row `FOR UPDATE`) first, then the target user's membership row `FOR UPDATE` (member add/remove, D52), then count teams. Order: org -> membership -> team. No team-row `FOR SHARE`. The org lock gives a consistent covers() snapshot; FK insert plus `ON DELETE RESTRICT` already stops delete/create orphans | Invariants | T1 |
| R172 | Role matrix (below) is the acceptance table for access; one test per row group, generated from a table so every cell is asserted | Access | T1 |

Check order for team and member routes (applies to R146-R152): 401 -> org 404 -> team 404 -> caller-can-manage-this-team 403 -> body 400 -> body `user_id` / `parent_team_id` 404 -> first-team and subtree 403 -> cycle 400 -> depth 400 -> 409. Error order for event routes: 401 -> org 404 -> event 404 (invisible included) -> 403 -> body 400 -> 409.

## Breaks (old behaviour that no longer holds)
| Id | Old rule / endpoint | New behaviour | Old test to change or delete |
|---|---|---|---|
| B1 | Refunds route: owner only, staff 403 (api/src/routes/refunds.ts line 14) | Owner or lead of the order's event; invisible event 404 | tests/refunds.test.ts: any test "staff refund -> 403" stays for a staff who is in no team and not a lead (keep, rename to "staff in no team"); add lead cases |
| B2 | Ledger: owner only (api/src/routes/ledger.ts line 14); summary over all org entries | Owner all; lead filtered rows + summary; summary query gets the same join | tests/ledger.test.ts: summary tests unchanged for owner; add lead cases; keep staff 403 only for non-lead staff |
| B3 | Webhooks routes: owner only via `ownerOrg` (api/src/routes/webhooks.ts) | Owner or lead; ownership filter on list/delete/deliveries | tests/webhooks.test.ts, tests/ssrf.test.ts (registration path): staff 403 assertions stay for non-lead staff; owner list tests unchanged |
| B4 | `emit(tx, orgId, type, data)` infers nothing today and creates a job for every subscribed webhook of the org (api/src/webhooks/outbox.ts, outbox-stub.ts, webhooks/registry.ts) | New signature `emit(tx, orgId, type, data, eventId)`; `eventId` is passed explicitly, never inferred from `data`. Lead-scoped hooks filtered by `leads(creator, eventId)`. All call sites change in J19 (list in J19 files): `api/src/refunds.ts` (~:91), `api/src/waitlist.ts` (~:85-86), `api/src/orders/pay.ts` (~:58), `api/src/orders/create.ts` (~:87), `api/src/routes/checkin.ts` (~:40). The cancel cascade INSERTs in `api/src/events-cancel.ts` (~:69, :92) use the shared SQL fragment | tests/webhook-delivery.test.ts: fixtures create owner webhooks only; add helper fields; no assertion removed. Unit test per event type: eventId given -> lead filter applied; eventId missing -> org-scope only |
| B5 | All staff see all org events/orders/attendees/ledger/CSV (R41-R43, R87-R89, R112-R116, R93-R103) | Restricted staff (>= 1 team) only covered events; invisible -> 404 | tests/tenancy.test.ts (route x caller kind matrix): extend with team callers; tests/events.test.ts, orders.test.ts, attendees.test.ts, csv-export.test.ts, checkin.test.ts, import.test.ts, cover.test.ts: staff fixtures have no teams, so unchanged; add filter cases |
| B6 | Event object has no team_id (R41/R45 shape tests) | team_id present (null by default) on every event object incl. public (D57) | tests/events.test.ts shape asserts that use `toEqual` on the whole event object -> add `team_id: null`; same in tests/helpers/events.ts if it compares keys; public list and get shape tests |
| B7 | Member removal deletes only memberships | Also deletes the user's team_members of that org in the same tx | tests/members.test.ts removal test: add team assertion (no old assertion breaks) |
| B8 | Org-wide staff access: "owner role demotion/removal invariants" I8 | Unchanged for org role; add: staff role change to/from owner does not touch team rows; staff -> owner removes restrictions from the next request, owner -> staff applies them | none |
| B9 | pay/cancel by a non-buyer: "403 for org owner/staff else 404" (D5; CONTRACT:16, 99-100) | Same for owner, S0 and covering staff (403, owner included as non-buyer); a restricted staff on an event they do not cover gets 404 | tests/payments.test.ts / tests/tenancy.test.ts: add the restricted case; no old assertion deleted |
| B10 | J13 event cancel (merged, 0134ada): owner 200, staff 403 (CONTRACT:86) | Still **owner-only** (visible non-owner 403). New: invisible event for restricted staff -> 404 (before the role check). Cascade, refunds and webhooks it emits are unchanged in behaviour, but its `webhook_jobs` inserts (`events-cancel.ts`) now pass the lead filter (R168) | tests/event-cancel.test.ts: existing assertions stay; J17b adds cancel x actors (R1c); J19 adds "cancel emits nothing to a lead who does not lead E" |

No old test needs deleting; all breaks are additive on fixtures with no teams (rule 3 keeps old access). Error check order in CONTRACT stays 401 -> 413 -> 404 -> 403 -> 400 -> 409; the new 404s (invisible event, other-org team, non-member user) come before 403.

## Contract diff (docs/CONTRACT.md, edited only by the twist job J16 at G2; J21 finalises)
- Add section Teams: 7 endpoints (R146-R152), object `team`, `team_member`, statuses and codes.
- Event object: `team_id: string|null` (events create/patch/get/list/public, publish, cancel).
- Access section: replace "owner/staff" wording with the covers/leads definitions (R160) and the role matrix below. Event cancel stays owner-only.
- Refunds, ledger, webhooks: "Auth" lines change from "org owner" to "org owner or lead (scoped)".
- Webhook object: unchanged shape (no owner field exposed); delivery rules add the lead filter (emit and cancel cascade).
- Error list: team_too_deep, team_cycle, team_not_empty, already_member (409 already exists for org members, same code).
- Endpoints: +7 (teams). Total taken from the CONTRACT route table at J16, not asserted here.

## Data model diff (migrations: 110 teams and 120 events.team_id both in J16; 130 webhook owner in J19)
```sql
-- 110_teams.sql (J16)
teams(id TEXT PK, seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE, org_id FK orgs, name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  parent_team_id text NULL, depth int NOT NULL CONSTRAINT teams_depth_chk CHECK (depth BETWEEN 1 AND 5), created_at,
  CONSTRAINT teams_parent_fk FOREIGN KEY (parent_team_id) REFERENCES teams(id) ON DELETE RESTRICT,
  CONSTRAINT teams_no_self_parent_chk CHECK (parent_team_id IS DISTINCT FROM id))   -- idx (org_id, seq), (parent_team_id)
team_members(team_id FK teams ON DELETE CASCADE, org_id FK orgs, user_id FK users, role text NOT NULL CONSTRAINT team_members_role_chk CHECK (role IN ('lead','member')),
  seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE, created_at,
  CONSTRAINT team_members_pkey PRIMARY KEY (team_id, user_id),
  FOREIGN KEY (org_id, user_id) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE)  -- idx (team_id, seq), (org_id, user_id), (user_id, role)
-- 120_events_team.sql (J16, so coveredEventSql / ledEventSql are testable in J16)
ALTER TABLE events ADD COLUMN team_id text NULL, ADD CONSTRAINT events_team_fk FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE RESTRICT;  -- idx (team_id)
-- 130_webhook_owner.sql (J19)
ALTER TABLE webhooks ADD COLUMN created_by text NULL REFERENCES users(id) ON DELETE SET NULL, ADD COLUMN scope text NOT NULL DEFAULT 'org' CONSTRAINT webhooks_scope_chk CHECK (scope IN ('org','lead'));
```
Old webhook rows: scope 'org' (owner-made). A lead-scoped webhook with NULL `created_by` receives nothing (D58). Same-org rules (I28) are checked in SQL by the I28 check queries: `team.org_id = parent.org_id`, `team_members.org_id = teams.org_id`, `events.org_id = teams.org_id` (all must return 0 violating rows) and `depth` equals the length of the parent path (recursive CTE; 0 mismatches). `depth` is stored and, on a move, the whole subtree is updated in the same tx; the recursive CTE on parent_team_id (max 5 levels) is used for access checks, so `depth` only feeds the CHECK and the too-deep test. Composite `(org_id, id)` FKs: optional, not planned.

Constraint registry (api/src/constraints/teams.ts), name -> code. Code pre-checks existence and org first (404), so FK errors are only for races:
| Constraint | Operation | Code |
|---|---|---|
| `teams_parent_fk` | team delete with children (23503) | 409 `team_not_empty` |
| `teams_parent_fk` | team create/move, parent deleted in a race | 404 `not_found` (retry-free; org lock makes this unreachable, kept as a net) |
| `events_team_fk` | team delete with events (23503) | 409 `team_not_empty` |
| `events_team_fk` | event create/patch, team deleted in a race | 404 `not_found` (same net) |
| `team_members_pkey` | member add | 409 `already_member` |
| `team_members_role_chk` | member add | 400 `validation_error` (the handler validates first) |
| `teams_no_self_parent_chk` | team move to self | 400 `team_cycle` |
| `teams_depth_chk` | create/move too deep | 400 `team_too_deep` |
| `webhooks_scope_chk` | webhook create | 400 `validation_error` (handler sets scope; unreachable) |
Mapping is keyed by (constraint, operation), not by name alone. No path returns 5xx.

Decisions (D51+, proposed; D53, D54, D57 kept as defaults by the planner): D51 one lock rule: `lockOrgFor` (org row `FOR UPDATE`) first for team create/move/delete, event create with team_id, event team_id change, member add/remove (org -> membership -> team); D52 membership row lock for last-team counting; D53 lead adds from the subtree of the highest led ancestor on T's root path (test: lead of T, user in TM, add to TS -> 201; lead of TM, user only in TS -> 403); D54 owner lists/deletes all webhooks; D55 same team_id on PATCH is a no-op; D56 filter at emit/cascade time only; D57 public event objects include team_id; D58 lead-scoped webhook with NULL creator receives nothing; D59 `webhook_jobs` already queued stay after a lead is removed (accepted risk, no re-filter at retry).

## Domain pack changes
| File | Add / change | Id |
|---|---|---|
| work/domain/invariants.md | I27 restricted staff never read or change an event they do not cover (every event-scoped route returns 404; query test lists all route x caller cells) | I27 |
| work/domain/invariants.md | I28 team tree: acyclic, depth <= 5 and equal to path length, same org for parent, team_members and events.team_id; check queries return 0 rows | I28 |
| work/domain/invariants.md | I29 a user in a team that is not the last one is never left with 0 teams by a lead (count after = count before - 1 >= 1); only an owner takes it to 0; N parallel removals never leave a user with a lead-forbidden 0 | I29 |
| work/domain/invariants.md | I30 ledger rows, summary, refunds and lead webhook jobs only for events the actor leads: `summary` = sums of the same filtered rows | I30 |
| work/domain/invariants.md | I31 a webhook_jobs row exists for a lead-scoped webhook only if its creator led the event at write time, **whichever path wrote it (emit or cancel cascade)** | I31 |
| work/domain/invariants.md | I32 no team has events or children when deleted (FK RESTRICT + 409); no orphan team_members | I32 |
| work/domain/contract-decisions.md | D51-D59 above | D51-D59 |
| work/domain/attack-cases.md | X70 Toronto > Music member reads Toronto event, Toronto > Sports event, root event: 404 each; reads own team event 200; reads sub-team event (Toronto > Music > Jazz) 200 (flows down) | X70 |
| | X71 invisible event on every event-scoped route (15 routes, generated from the one route table, count asserted) as restricted staff: 404, same body as unknown id | X71 |
| | X72 restricted staff list endpoints (events, orders, attendees, CSV, ledger) contain none of the invisible items; cursor from an unfiltered owner list replayed by restricted staff yields no leak (cursor scope includes caller kind and user id for restricted callers); `?q=` does not leak | X72 |
| | X73 rule 3: staff in teams, owner removes last team, same staff immediately sees all events; lead cannot do that (403); lead removing self from last team 403; removal from a non-last team by lead 204 | X73 |
| | X74 parallel removals: a user in 2 teams, two leads remove one each concurrently: exactly one 204 and one 403 (or 204/204 only if the user ends with >= 1 team; never 0 by leads); 0 x 5xx | X74 |
| | X75 lead adds user in no team: 403; adds user in a team of their subtree: 201; lead of T, user in TM, add to TS: 201 (D53); adds user from a sibling subtree: 403; add existing member with other role: 409 `already_member`; non-org-member user_id: 404 (before 403); unknown user_id: 404 | X75 |
| | X76 cycle and depth: parent = self 400 `team_cycle`; parent = child 400 `team_cycle`; level 5 creation 201, level 6 400 `team_too_deep`; move a subtree of height 2 under a level-4 team 400 `team_too_deep`; `parent_team_id: null` on PATCH 200 (root); two concurrent moves that together create a cycle: one 200, one 400 `team_cycle`, never a cycle in DB | X76 |
| | X77 delete team with child 409, with event 409 `team_not_empty`; concurrent event create into a team vs team delete: either event exists and delete 409, or delete 204 and create 404; never an orphan; delete removes memberships | X77 |
| | X78 move event: owner 200; lead of both teams 200; lead of current only 403; lead of new only 403 (event may be invisible -> 404 if they do not cover it); to null as lead 403; as owner 200; same value 200 (Sc same value 200, different value 403); team of other org 404; staff member 403 | X78 |
| | X79 create event with team_id: restricted staff, team they cover 201; sibling team 403; null 201; other org team 404; staff in no team any team 201 | X79 |
| | X80 lead refund/ledger/webhook: lead of Toronto refunds order of Toronto > Music event 201; lead of Toronto > Music refunds Toronto event order 404; member 403; ledger rows and summary match; owner ledger bigger | X80 |
| | X81 webhook ownership and filter: lead A creates hook, lead B lists (empty), B deletes A's id 404, B reads A's deliveries 404; owner sees both and deletes A's 204; owner hook receives all events; A's hook receives only led-event events; **event cancel of an event A does not lead gives A's hook no `order.refunded` / `event.cancelled` job, cancel of an event A leads gives them**; NULL-creator hook receives nothing; after A is removed from the team A's hook is kept and receives nothing; A re-added as lead -> receives again (only for events after, jobs not back-filled) | X81 |
| | X82 emit filtering at fire time (needs event move, so it runs in J20): event moved from team A to B between create and pay: order.paid goes to hooks of B's leads only | X82 |
| | X83 org member removal removes all team rows; re-adding to org gives a user in no team (full staff access again, intended) | X83 |
| | X84 buyer unaffected: restricted staff buys own ticket for invisible event, sees own order via /me/orders and GET /api/orders/{id}, pays and cancels it; cannot see attendees (404) | X84 |
| | X85 owner who is also in teams: unchanged; owner can create root team, PATCH, DELETE, cancel event; staff-in-team gets 403 on PATCH/DELETE team and on root create; lead 403 on root create | X85 |
| | X86 bodies: name empty/too long/NUL, role other than lead/member 400, parent_team_id non-string non-null 400 on POST and PATCH (null is valid only on PATCH), unknown extra fields ignored per existing rule; 15,000-char team ids 404 | X86 |
| breaker-tests/routes.ts | API profile: 7 team routes added with their id params (J21) | - |

## Cards
| Card | On/off after twist | Signal (twist line) |
|---|---|---|
| C1 Identity & access | on, mode `roles` extended (org role x team role x per-event scope); T1 role matrix | "permissions inherit down the tree", rules 1-9, "Managing teams" |
| C2 Contended resource | on; adds last-team removal, tree move vs cycle/depth, team delete vs event create, webhook fire-time filter | "Only an org owner can remove a user from their last team", "Deleting a team with child teams or events" |
| C3 State & time | on, unchanged (emit evaluated at fire time) | "when the event fires" |
| C4 Collections | on; new lists (teams, team members) plus filtered existing lists | "paginated list of teams", "lists ... filtered by the same rule" |
No "no card" row.

## ROLE MATRIX (T1, R172; every cell is a test assertion; each cell re-verified against work/twist-1.md rules 1-9, "Managing teams", "Events and teams", "Leads")
Actors, for event E owned by team `Toronto > Music` (TM), unless stated. Tree: Toronto (T) > Music (TM) > Jazz (TMJ); Toronto > Sports (TS); root Berlin (B).
- A anonymous (no token). N authenticated non-member of the org. B buyer (own order). O org owner. S0 staff in no team. Sc staff/member of TM (covers E, not lead). Sp member of T (ancestor team): covers E because T's subtree contains TM (access flows down). Sd member of TMJ (descendant team): does NOT cover E (rule 7, never up). Sn member of TS (sibling) or of B: does not cover E. L lead of TM (leads E). La lead of T (ancestor; covers and leads E). Ls lead of TS (sibling; does not cover E). Ld lead of TMJ (descendant; does not cover E).
- Visible for E: O, S0, Sc, Sp, L, La. Invisible (404 on every event route, before 403 and before body 400, rule 8): Sd, Sn, Ls, Ld.

### Group R1: event-scoped staff routes, non-cancel (test file tests/teams-access.test.ts, test `event-scoped routes x actors`)
Routes (success generator): GET event; PATCH event (non-team fields); POST publish; POST/PATCH ticket-types; GET attendees; GET attendees.csv; POST attendees/import; PUT cover; POST check-in; GET `/api/orders/{id}` as staff (not buyer). Success code is the one already in CONTRACT. Not in this generator: event cancel (R1c), pay and order cancel (R1b), refunds (R6), `GET /api/orgs/{o}/orders` (list, R2).
| Actor | Expected |
|---|---|
| A | 401 |
| N | 404 (org hidden) |
| O | success code of the route |
| S0 | success |
| Sc, Sp, L, La (cover E) | success |
| Sd, Sn, Ls, Ld (do not cover E) | 404 `not_found` (never 403), including a malformed body (404 before 400) |
| B (buyer) on org routes | 404 if non-member; for own order via /api/orders/{id}: success |
Event with no team (E0): O, S0, every restricted staff, all leads: success (everyone covers NULL team events). Lists: restricted staff see E0 + covered; never others.

### Group R1b: pay and order cancel of another buyer's order (same test file, test `pay cancel non-buyer x actors`)
| Actor (not the buyer) | Expected |
|---|---|
| A | 401 |
| N | 404 |
| O | 403 (non-buyer, D5; CONTRACT:16, 99-100) |
| S0 | 403 |
| Sc, Sp, L, La (cover E) | 403 |
| Sd, Sn, Ls, Ld (do not cover E) | 404 |
| The buyer (own order) | success, regardless of team coverage (R162) |

### Group R1c: event cancel (test `event cancel x actors`; owner-only, CONTRACT:86)
| Actor | Expected |
|---|---|
| A | 401 |
| N | 404 |
| O | 200 |
| S0, Sc, Sp, L, La (visible, not owner) | 403 (leads get refunds, ledger, webhooks only, rule 5) |
| Sd, Sn, Ls, Ld (invisible) | 404 (rule 8, before the role check) |
| Any actor, malformed body on an invisible event | 404 |
E0 (no team): O 200; every staff and lead 403.

### Group R2: lists and aggregates (test `lists are filtered`)
`GET /api/orgs/{o}/events`, `GET /api/orgs/{o}/orders`, attendees, CSV, ledger, `?q=`; public lists unfiltered. Restricted staff: 200 containing only covered/NULL-team items, cursors valid, empty list 200 not 404. Public `GET /api/events` and `GET /api/events/{id}` same for everyone (published only), team_id visible.

### Group R3: teams CRUD (test `teams routes x actors`)
| Route | A | N | O | S0 | member of any team | lead of any team | lead on parent's root path | other |
|---|---|---|---|---|---|---|---|---|
| POST root team | 401 | 404 | 201 | 403 | 403 | 403 | n/a | other-org team in body -> 404 |
| POST child team under P | 401 | 404 | 201 | 403 | 403 | 403 if not on P's root path (lead of sibling/descendant/unrelated) | 201 (lead of P or of any ancestor of P) | parent unknown / other org 404 |
| GET teams, GET members | 401 | 404 | 200 | 200 | 200 | 200 | 200 | restricted staff also 200 (all teams) |
| PATCH team | 401 | 404 | 200 | 403 | 403 | 403 | 403 (even lead of this team) | cycle 400, depth 400, other-org parent 404, team of other org 404 |
| DELETE team | 401 | 404 | 204 (empty) / 409 `team_not_empty` | 403 | 403 | 403 | 403 | team of other org 404 |
Check order for these: see "Check order for team and member routes" above.

### Group R4: team members (test `team members x actors`)
| Case | Expected |
|---|---|
| owner adds any org member (in no team) as lead or member | 201 |
| owner adds non-org-member user | 404 |
| lead (of T or ancestor) adds user already in a team of the subtree, role lead or member | 201 |
| lead of T, user only in TM, add to TS | 201 (D53) |
| lead adds user in no team | 403 |
| lead adds user whose teams are all outside the subtree (sibling subtree) | 403 |
| lead of a descendant team adds into the ancestor team | 403 |
| lead of sibling team adds into this team | 403 (404 only if team unknown) |
| member / S0 / A / N adds | 403 / 403 / 401 / 404 |
| caller who cannot manage the team adds a non-member user_id | 403 (manage right is checked before the body user_id 404) |
| adds a user already in that team, same or other role | 409 `already_member` (owner and lead alike) |
| role not lead/member, missing user_id | 400 |
| owner removes member from non-last team | 204 |
| owner removes user from last team | 204; user is now S0 and sees all events (rule 3) |
| lead removes user who has another team | 204 |
| lead removes user from their last team | 403 |
| lead removes self from last team | 403; from non-last team 204 |
| lead removes a lead or member in their subtree | 204 (same last-team rule) |
| remove user not in the team | 404 |
| lead outside the subtree removes | 403 |
| GET members: any org member 200, N 404, A 401 | as stated |
| org member removal | 204 and all team rows of that org deleted |

### Group R5: event team_id (test `event team_id create and move`)
| Actor | Create with team X | Move E from TM to TS | Move E to null | Move E from TM to TMJ |
|---|---|---|---|---|
| O | 201 any team of org or null | 200 | 200 | 200 |
| S0 | 201 any team of org; null 201 | 403 | 403 | 403 |
| Sc/Sp (restricted staff, see E) | 201 if X covered by them or null; else 403 | 403 | 403 | 403 |
| L (lead of TM) | 201 for covered X, 403 for uncovered X | 403 (not lead of TS) | 403 | 200 (leads TM and TMJ via TM) |
| La (lead of T) | 201 for X in T's subtree | 200 | 403 | 200 |
| Ls, Sd, Sn, Ld (cannot see E) | n/a | 404 | 404 | 404 |
| Lead of both TM and TS (separate rows) | 201 | 200 | 403 | 200 |
| Lead of TS moving E0 (null team) to TS | n/a | 403 (nobody leads a NULL-team event) | n/a | n/a |
Any actor with team_id of another org or unknown id: 404 (before 403). Same value: 200 (no-op, D55).

### Group R6: leads: refunds, ledger, webhooks (test `lead-only features x actors`)
| Route | A | N | O | S0 | member (not lead, sees E) | lead of E | lead of another visible event only | lead who cannot see E |
|---|---|---|---|---|---|---|---|---|
| POST refunds on order of E | 401 | 404 | 201 | 403 | 403 | 201 | 403 | 404 |
| GET ledger | 401 | 404 | 200 all | 403 | 403 | 200 filtered, summary same set | 200 filtered (may be empty) | 200 filtered |
| POST webhook | 401 | 404 | 201 org scope | 403 | 403 | 201 lead scope | 201 | 201 |
| GET webhooks | 401 | 404 | 200 all org webhooks | 403 | 403 | 200 own only | 200 own only | 200 own only |
| DELETE webhook | 401 | 404 | 204 any | 403 | 403 | 204 own; other's id 404 | same | same |
| GET deliveries | 401 | 404 | 200 any | 403 | 403 | 200 own; other's 404 | same | same |
"Lead" = lead of any team in this org. A member or staff who cannot see E gets 404 on the refund of E's order (not 403). Webhook delivery: org scope receives all; lead scope only events the creator leads when the job is written (emit and cancel cascade); removed lead keeps hooks, receives none; restored lead receives again for new events.

### Group R7: rule 3 and owner (test `rule 3 and owner unaffected`)
- Staff in no team: full access (as today) on every R1 route; after being added to a team: only covered events; after owner removes last team: full access again (immediate, same session); after org removal: 404 everywhere.
- Owner in teams: identical to an owner in no team on every route (200/201/204), and cannot be restricted; demoting an owner to staff makes team rules apply from the next request; promoting staff-in-team to owner removes the restrictions from the next request (B8).
- Buyer rows: buyer (non-member or restricted staff) POST orders, pay, cancel, /me/* succeed regardless of team coverage (R162).

## Jobs to redo or add
Branches `job/J<m>-twist1-<slug>`; migrations 110/120 (J16) and 130 (J19); routes auto-loaded; tests in tests/ and helpers in `tests/helpers/teams.ts` (J16 only, read-only for others). J13 is merged, so no dependency on it remains.

| Job | Why | Tier | Affected existing tests (grep) |
|---|---|---|---|
| J16-twist1-teams-core | Files: `api/migrations/110_teams.sql`, `api/migrations/120_events_team.sql`; `api/src/teams/{access,repo}.ts` (predicates as reusable SQL fragments `coveredEventSql(userId)`, `ledEventSql(userId)`); `api/src/routes/teams.ts` (7 endpoints); `api/src/constraints/teams.ts`; org member removal also deletes team rows (`api/src/routes/orgs.ts`, `api/src/orgs/repo.ts` removal path only); event serializer(s) output `team_id` (owner and public; path found by grep in the job file) and B6 shape-test updates; `tests/teams.test.ts`; `tests/teams-access.test.ts` groups R3, R4, R7; `tests/helpers/teams.ts` (the 15-row route table, actor fixtures); CONTRACT + DECISIONS rows (D51-D59). Tests for I28 SQL checks and `coveredEventSql`/`ledEventSql` against `events.team_id` | T1 | `grep -n "members" tests/members.test.ts tests/orgs.test.ts tests/tenancy.test.ts`; `grep -ln "toEqual" tests/events.test.ts tests/helpers/events.ts` |
| J17a-twist1-event-crud | Event create/patch/list/get with `team_id` input and the permission rules R163, R164 (move rights), `GET /api/orgs/:orgId/events` filter, public list/get, `lockOrgFor` on create-with-team and team change. Files: `api/src/routes/{events,public-events}.ts` (+ event repo if the filter lives there); `tests/events-teams.test.ts` groups R2 (events lists), R5, X78, X79. Depends on J16 | T1 | `grep -ln "orgs/.*events" tests/*.test.ts`: events, tenancy |
| J17b-twist1-event-scope | `coveredEventSql` + 404-first rule on ticket-types, publish, attendees, attendees.csv, import, cover PUT, check-in, `GET /api/orgs/:orgId/orders` (filter; cursor scope includes caller kind and user id for restricted callers), `GET /api/orders/:orderId` staff path (buyer -> buyer path else covers()), pay/cancel non-buyer path (R1b), event cancel route (R1c: owner-only kept, invisible 404). Files: `api/src/routes/{ticket-types,attendees,checkin,import,cover,orders,event-cancel}.ts`, `api/src/orders/read.ts`, `api/src/csv-write.ts` only if the filter lives there; `tests/event-scope.test.ts` groups R1, R1b, R1c, R2 (orders, attendees, CSV lists), X70-X72, X84. Depends on J16. Disjoint from J17a (J17a owns events/public-events routes; event serializer is already in J16); disjoint from J19 except one-line emit call sites in `routes/checkin.ts` (different hunks, J19 merges after J17b, rebase before merge) | T1 | `grep -ln "attendees\|check-in\|/cover\|import\|/cancel\|/pay" tests/*.test.ts`: tenancy, attendees, checkin, csv-export, import, cover, orders, payments, event-cancel |
| J19-twist1-webhook-owner | `api/migrations/130_webhook_owner.sql`; `api/src/routes/webhooks.ts` auth (owner or lead, own filter); `api/src/webhooks/{registry,outbox}.ts` (`emit(tx, orgId, type, data, eventId)` + shared `leadScopeHookFilterSql`); `api/src/outbox-stub.ts` signature; **`api/src/events-cancel.ts` (both `webhook_jobs` INSERTs use the shared filter)**; **all emit call sites pass `eventId` explicitly: `api/src/refunds.ts` (~:91), `api/src/waitlist.ts` (~:85-86), `api/src/orders/pay.ts` (~:58), `api/src/orders/create.ts` (~:87), `api/src/routes/checkin.ts` (~:40)** (re-grep `emit(` to confirm the list); tests: `tests/webhooks.test.ts` additions, `tests/lead-webhooks.test.ts` (R6 webhook rows, X81 incl. cancel cascade and NULL creator, per-type unit test for missing eventId). Depends on J16 only; runs in parallel with J17a and J17b; merges after both | T1 | `tests/webhooks.test.ts`, `tests/webhook-delivery.test.ts`, `tests/ssrf.test.ts`, `tests/event-cancel.test.ts`, `tests/refunds.test.ts`, `tests/waitlist.test.ts` |
| J18-twist1-lead-money | Refunds route and ledger filter + summary snapshot, lead predicate `leadsEvent`; files `api/src/routes/{refunds,ledger}.ts`, `api/src/refunds.ts` (auth part only; the `emit` line is J19's and already merged), `tests/{refunds,ledger}.test.ts` additions, `tests/lead-money.test.ts` group R6 (refunds, ledger), X80. Depends on J17a, J17b, J19 (event visibility, event team_id, merged emit signature) | T1 | `tests/refunds.test.ts`, `tests/ledger.test.ts`, `tests/tenancy.test.ts` |
| J20-twist1-concurrency | Guard proof tests: X74 last-team parallel, X76 concurrent moves, X77 delete vs create, X78 event move race, **X82** (needs event move); org lock D51, membership lock D52. May edit any file the race touches (J16, J17a, J17b, J19), with the change named in the job file. New `tests/teams-race.test.ts`. Depends on J18 | T1 | `tests/inventory-race.test.ts` (unaffected) |
| J21-twist1-breaker-profile | `breaker-tests/routes.ts` profile for 7 routes + role matrix breaker run X70-X86; docs (CONTRACT final, BEYOND-SPEC, TRACEABILITY R146-R172, TWIST-LOG); J15 unparks after J21. Depends on J20 | T1 (matrix), T3 (docs) | none |

Graph: J16 -> (J17a ∥ J17b ∥ J19) -> J18 -> J20 -> J21. Parallel set: J17a, J17b, J19 (all after J16; file-disjoint except the one-line emit call-site hunks in J17b/J19 handled by merge order J17a, J17b, J19). Serial after the set: J18, J20, J21. Critical path (hypothesis, unmeasured): J16 45' + J17a/J17b 35' (parallel; J19 25' sits inside this window) + J18 25' + J20 25' + J21 25' = **155'**. Start J16 right after the G2 judge; no fixed clock time promised (times come from `date`). If J17a and J17b are not run in parallel, add 35' (190'). Cut order if late: J21 docs, then X83-X86 edge cases, then X82; never cut J16, J17a, J17b, J18, J19.

## Risks if hidden tests think otherwise
| Situation the twist leaves open | Decision | Risk |
|---|---|---|
| "that subtree" in the lead add limit: subtree of the team being modified, or of the team the lead leads? | D53: subtree of the highest led team on T's root path: user must be in a team of it | If hidden tests mean only T's subtree, a user in an ancestor-only team is added by us (201) and 403 expected: medium |
| Lead of an ancestor: covers E too (flows down), so La sees E; lead of TMJ does not (never up) | As defined | low |
| Who sees all webhooks | D54: owner lists and deletes all org webhooks (including leads'); lead only own | If tests expect owner sees only owner-made ones: low-medium |
| Event cancel by a lead | Owner-only; lead gets 403 (visible) or 404 (invisible); rule 5 gives leads only refunds, ledger, webhooks | If tests expect leads to cancel led events: low |
| Staff who is lead of any team but of no led events on ledger | 200 empty with zero summary (not 403) | low |
| Non-lead restricted staff on refunds/ledger/webhooks | 403 when the event is visible (route-level for ledger/webhooks), 404 for refund on invisible order event | medium |
| Pay/cancel of another's order by owner or staff | 403 (existing D5), invisible 404 | low |
| Check order for lead adding a non-org-member user | caller manage right 403 first, then user 404, then first-team/subtree 403 | low |
| PATCH team_id to same value | D55: 200 no-op | low |
| Public event object includes team_id | D57: yes (every event object) | low |
| Removing org member vs last-team rule | org removal always allowed and cascades | low |
| Webhook filter timing | at the job-write time inside the business tx (emit and cancel cascade); no re-filter on retries (D59) | medium: tests that change the lead mid-retry are unlikely |
| Event moves while orders exist | allowed; ledger visibility follows the event's current team | low-medium |
| Teams list for restricted staff | all teams visible (any org member) | low |
| team_too_deep vs team_cycle both true | cycle first | low |
| Name uniqueness | none (duplicates allowed) | low |
| Concurrency of last-team removal with 403 vs success | serialised by org then membership row lock; the second remover sees 1 team left and gets 403 if they are a lead | low |
Open questions for the judge: Q-a lead add subtree scope (D53), Q-b owner sees all webhooks (D54), Q-c public team_id (D57).

## Missed owners (from G2 architect review, until the judge adds more)
| Item | Owner |
|---|---|
| staff -> owner role change removes restrictions | J16 test, group R7 |
| NULL `created_by` hook receives nothing | J19 test (X81) + D58 |
| queued jobs stay after a lead is removed | D59 in DECISIONS (accepted risk) |
| cancel cascade and lead filter | J19 test (X81) |
| not reviewed: migration files, `visibleOrder` query, CSV streaming filter location | J17b test X72 (CSV rows) and breaker run in J21 |
