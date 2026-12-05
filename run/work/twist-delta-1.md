# Twist delta 1 (rev 3) — Addendum A: nested Teams and team-scoped access
Twist source: work/twist-1.md · received at G2-twist, elapsed 2:13 (13:03 ET, given by the orchestrator). Rev 2 applied arch-review-G2 (answers in its `## Planner reply`). Rev 3 applies G2 judge conditions C1-C3 and Missed M1-M8 (work/gates/gate-G2.md).

Catalogue §6 types: New endpoint (teams x7) + New field (events.team_id) + Changed business rule (access) + New role (team lead) + Changed data shape (webhook owner) + New concurrency rule (last-team, tree moves). Cards after twist: C1 (mode `roles` extended: org role x team role), C2, C3, C4. No new card. Everything is T1 (access control, tenancy, money visibility); only docs rows are T3. Prerequisite jobs of a T1 job are T1.

Facts read from code (`read`): refunds, ledger and webhooks routes are owner-only (`me.role !== 'owner'` -> 403); other org routes use `getOrgFor` / `lockOrgFor` (api/src/orgs/repo.ts:51-55, `orgs ... FOR UPDATE`). J13 (event cancel) is merged (0134ada): `api/src/routes/event-cancel.ts` is owner-only (CONTRACT:86); `api/src/events-cancel.ts` writes `webhook_jobs` by raw SQL (~:69, :92; re-grep in job). Publish, GET event and PATCH event live in `api/src/routes/events.ts` (:92, :98, :122). Staff order routes: `GET /api/orgs/:orgId/orders` and `GET /api/orders/:orderId`; there is no `/orgs/{o}/orders/{id}` route.

## Changes (new R lines)
| Id | Twist says | CONTRACT section | Tier |
|---|---|---|---|
| R146 | POST /api/orgs/{orgId}/teams: body name (1..200), parent_team_id optional; 201 `{team}` = {id, org_id, name, parent_team_id, created_at}. Root: owner only. Child: owner, or lead of the parent or any ancestor of it | Teams (new) | T1 |
| R147 | GET /api/orgs/{orgId}/teams: any org member (owner or staff, even restricted); paginated by seq; items {id, name, parent_team_id} (+org_id, created_at) | Teams | T1 |
| R148 | PATCH teams/{teamId}: owner only; name and/or parent_team_id (`null` = make root, PATCH only; non-string non-null 400); 200 `{team}`; empty body 400; cycle 400 `team_cycle`; depth 400 `team_too_deep` (whole moved subtree height) | Teams | T1 |
| R149 | DELETE teams/{teamId}: owner only; 204; 409 `team_not_empty` if child teams or events; memberships removed with it | Teams | T1 |
| R150 | GET teams/{teamId}/members: any org member; paginated by `team_members.seq`; items `{user:{id,email,name}, role}` | Teams | T1 |
| R151 | POST teams/{teamId}/members: body user_id, role in (lead, member); 201 `{team_id, user, role}`; rights R154-R156; user not an org member -> 404; already in this team (any role) -> 409 `already_member` | Teams | T1 |
| R152 | DELETE teams/{teamId}/members/{userId}: 204; not in the team -> 404; rights R154-R156 | Teams | T1 |
| R153 | Events gain `team_id` (nullable) on create and PATCH and on every event object (owner list/get, public list/get, publish, cancel responses). Omitted on create = null. Old rows = null. Public routes show it too | Events | T1 |
| R154 | Manage-team rights: owner anywhere. Lead of team T or of any ancestor of T may add/remove members and leads in T and create child teams under T. Nobody else -> 403 | Teams | T1 |
| R155 (C1) | A lead adds a user only if the user is already in some team inside the subtree of ANY team the lead leads (the union of all subtrees the lead leads), AND the target team T is inside that same union. Otherwise 403 (including a user in no team). Only an owner adds a user to their first team. Cases: lead of T, user in TM, add to TS -> 201; user in no team -> 403; user only in a sibling subtree -> 403; **lead of TM and of TS, user only in TS, add to TM -> 201** | Teams | T1 |
| R156 | Removing a user from their last team: owner only; a lead gets 403, including a lead removing themselves. A lead may remove from T when the user has another team. After an owner removes the last team the user is "staff in no team" (rule 3) | Teams | T1 |
| R157 | A user may be in many teams, one role per team. Adding someone already in that team: 409 `already_member` whatever the role | Teams | T1 |
| R158 | Org member removal (existing DELETE /api/orgs/{orgId}/members/{userId}) also deletes all their team_members rows of that org in the same tx; the last-team rule does not apply. Deleting a team deletes its team_members. Removed leads keep their webhooks (no delivery until they lead again) | Teams / Members | T1 |
| R159 | user_id not an org member -> 404 `not_found`. Owners may be in teams; it changes nothing for them (owner bypass in every predicate) | Teams | T1 |
| R160 | Definitions (SQL predicates in `api/src/teams/access.ts`): subtree(T) = T + descendants; covers(u, e) = e.team_id IS NULL OR e.team_id IN subtree of any team of u; leads(u, e) = e.team_id IN subtree of any team where u is lead (never for NULL); restricted(u) = org role staff AND >= 1 team in that org. Owner unrestricted | Access | T1 |
| R161 (C2) | Event-scoped staff routes: 15, the single route table in `tests/helpers/teams.ts` (J16), each row tagged with its owning job (table below). X71 asserts count = 15 and runs after the J17a, J17b and J19 merges (placed in J20). A restricted staff caller on an uncovered event gets 404, after org membership (404) and before role (403) and body (400). Lists filtered by the same predicate: `GET /api/orgs/{o}/events`, `GET /api/orgs/{o}/orders`, attendee lists, CSV, ledger | Access | T1 |
| R162 | Buyers and public: GET /api/events*, POST /api/events/{id}/orders, /me/*, waitlist, pay/cancel/read of the caller's own order unaffected by teams. A restricted staff buying for an uncovered event is a normal buyer. `visibleOrder`: caller is buyer -> buyer path; else covers(). Same 404 body both ways | Access | T1 |
| R163 | Event create with team_id: other-org or unknown team -> 404; unrestricted staff and owner any team of the org or null; restricted staff null or a team they cover, else 403. Order: org 404 -> team 404 -> 403 -> body 400 | Events | T1 |
| R164 | Event PATCH changing team_id (value differs): owner; or caller leads the event's current team AND the new team (leads via an ancestor lead role counts, M6); new team null -> 403 for non-owners; event with NULL team and non-owner -> 403. Other visible staff 403; invisible 404. Same value = no-op (D55). Other-org team -> 404 before 403 | Events | T1 |
| R165 | Refunds: owner, or a lead who leads the order's event. Lead of another event who cannot see it -> 404; can see but not lead -> 403. Non-lead staff 403 (visible) or 404 (invisible) | Leads | T1 |
| R166 | Ledger: owner all; lead sees only entries whose order's event they lead; `summary` over the same entries, same snapshot. Lead of no events: 200 empty, zeros. Non-lead staff 403 | Leads | T1 |
| R167 | Webhooks: POST/GET/DELETE and deliveries for owner and any lead. Webhook gets `created_by` and `scope` ('org' if owner, 'lead' if lead). Owner sees and deletes all org webhooks (D54); a lead lists/deletes only own; other ids 404; others' deliveries 404. Non-lead staff 403 | Leads | T1 |
| R168 | Delivery filtering at fire time on every path writing `webhook_jobs`: (a) `emit(tx, orgId, type, data, eventId)` and (b) the two raw INSERTs in `api/src/events-cancel.ts`. Both use `leadScopeHookFilterSql` in `api/src/webhooks/outbox.ts`: a 'lead' hook gets a job only if its creator is non-NULL, still an org member and leads the event now. 'org' unchanged. NULL creator receives nothing. No re-filter at retry (D59). Missing eventId = org-scope only | Webhooks | T1 |
| R169 | Root = level 1, max level 5; deeper -> 400 `team_too_deep`; parent is self or descendant -> 400 `team_cycle` (cycle first); parent other org or unknown -> 404 (only after the manage right is known, C3) | Teams | T1 |
| R170 | New codes: 400 team_too_deep, team_cycle; 409 team_not_empty, already_member (reused). Contended conflicts never 5xx | Errors | T1 |
| R171 | One lock rule (D51): team create/move/delete, event create with team_id, event team_id change, member add/remove take `lockOrgFor` first, then the target user's membership row `FOR UPDATE` (D52), then count teams. Order org -> membership -> team. No team-row `FOR SHARE` | Invariants | T1 |
| R172 | Role matrix (below) is the acceptance table; one test per row group, generated from a table so every cell is asserted | Access | T1 |

**Check order (C3, one rule), team and member routes (R146-R152):** 401 -> org 404 -> team 404 -> **manage-right 403** -> body 400 -> **body `user_id` / `parent_team_id` 404** -> **first-team and subtree 403** -> cycle 400 -> depth 400 -> 409. A caller with no manage right gets 403 even if the body user is unknown or a non-member; an unknown or other-org `parent_team_id` on POST gives 404 only once the caller has manage right somewhere, and 403 for callers with no manage right anywhere (M4). X75 and R4 both state this. Event routes: 401 -> org 404 -> event 404 (invisible included) -> 403 -> body 400 -> 409.

### The 15 event-scoped routes and their owning job (C2)
| # | Route | Owning job (file) |
|---|---|---|
| 1 | GET event | J17a (routes/events.ts) |
| 2 | PATCH event | J17a (routes/events.ts) |
| 3 | POST publish | J17a (routes/events.ts) |
| 4 | POST event cancel (owner-only, R1c) | J17b (routes/event-cancel.ts) |
| 5 | POST ticket-types | J17b |
| 6 | PATCH ticket-types | J17b |
| 7 | GET attendees | J17b |
| 8 | GET attendees.csv | J17b |
| 9 | POST attendees/import | J17b |
| 10 | PUT cover | J17b |
| 11 | POST check-in | J17b |
| 12 | POST refunds | J18 (routes/refunds.ts; J18 owns that file) |
| 13 | GET /api/orders/{id} as staff | J17b (orders/read.ts) |
| 14 | POST pay (non-buyer) | J17b |
| 15 | POST order cancel (non-buyer) | J17b |
J17a owns coverage of rows 1-3 in its own test; J17b owns 11 rows (4-11, 13-15); J18 owns row 12. No job needs another's code to pass its own cells. X71 (count = 15, all routes, 404 for invisible) runs in J20, after J17a, J17b, J19 and J18 merged. J17b rebases on J17a before its breakers (J17b touches no events.ts).

## Breaks (old behaviour that no longer holds)
| Id | Old rule / endpoint | New behaviour | Old test to change or delete |
|---|---|---|---|
| B1 | Refunds: owner only (api/src/routes/refunds.ts:14) | Owner or lead of the order's event; invisible 404 | tests/refunds.test.ts: "staff refund 403" stays for staff in no team and not lead (rename); add lead cases |
| B2 | Ledger: owner only (routes/ledger.ts:14); summary over all | Owner all; lead filtered rows + summary, same join | tests/ledger.test.ts: owner tests unchanged; add lead cases; staff 403 only for non-lead |
| B3 | Webhooks: owner only via `ownerOrg` | Owner or lead; ownership filter on list/delete/deliveries | tests/webhooks.test.ts, tests/ssrf.test.ts: staff 403 stays for non-lead; owner list unchanged |
| B4 | `emit(tx, orgId, type, data)` makes a job for every subscribed webhook | `emit(tx, orgId, type, data, eventId)`, explicit eventId; lead hooks filtered by `leads(creator, eventId)`. Call sites (J19): `refunds.ts` ~:91, `waitlist.ts` ~:85-86, `orders/pay.ts` ~:58, `orders/create.ts` ~:87, `routes/checkin.ts` ~:40; cancel INSERTs `events-cancel.ts` ~:69, :92 use the shared fragment | tests/webhook-delivery.test.ts: owner webhooks only; add helper fields; unit test per event type |
| B5 | All staff see all org events/orders/attendees/ledger/CSV | Restricted staff only covered; invisible 404 | tests/tenancy.test.ts: extend with team callers; other staff fixtures have no teams, unchanged |
| B6 | Event object has no team_id | team_id on every event object incl. public (D57) | tests/events.test.ts whole-object `toEqual` -> add `team_id: null`; tests/helpers/events.ts; public shape tests |
| B7 | Member removal deletes only memberships | Also team_members of that org, same tx | tests/members.test.ts: add team assertion |
| B8 | I8 owner role demotion/removal invariants | Unchanged; staff<->owner change does not touch team rows; restrictions apply/lift from the next request | none |
| B9 | pay/cancel by non-buyer: 403 for owner/staff else 404 (D5) | Same for owner, S0, covering staff (403); uncovered restricted staff 404 | tests/payments.test.ts, tests/tenancy.test.ts: add restricted case |
| B10 | J13 cancel: owner 200, staff 403 | Still owner-only; invisible -> 404 before role; its `webhook_jobs` inserts pass the lead filter (R168) | tests/event-cancel.test.ts: assertions stay; J17b adds cancel x actors; J19 adds "cancel emits nothing to a lead who does not lead E" |

No old test deleted; all breaks additive (fixtures with no teams keep old access, rule 3). CONTRACT order stays 401 -> 413 -> 404 -> 403 -> 400 -> 409; new 404s come before 403.

## Contract diff (docs/CONTRACT.md; edited only by J16 at G2; J21 may fix wording only, no behaviour)
- Add Teams section: 7 endpoints (R146-R152), objects `team`, `team_member`, statuses and codes.
- Event object: `team_id: string|null` (create/patch/get/list/public, publish, cancel).
- Access section: covers/leads definitions (R160) and the role matrix. Cancel stays owner-only.
- Refunds, ledger, webhooks "Auth": "org owner or lead (scoped)".
- Webhook object shape unchanged (no owner field exposed); delivery rules add the lead filter.
- Error list: team_too_deep, team_cycle, team_not_empty, already_member.
- Endpoints +7; total from the CONTRACT route table at J16.

## Data model diff (migrations 110, 120 in J16; 130 in J19)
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
-- 120_events_team.sql (J16)
ALTER TABLE events ADD COLUMN team_id text NULL, ADD CONSTRAINT events_team_fk FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE RESTRICT;  -- idx (team_id)
-- 130_webhook_owner.sql (J19)
ALTER TABLE webhooks ADD COLUMN created_by text NULL REFERENCES users(id) ON DELETE SET NULL, ADD COLUMN scope text NOT NULL DEFAULT 'org' CONSTRAINT webhooks_scope_chk CHECK (scope IN ('org','lead'));
```
Old webhook rows: scope 'org'. Lead-scoped hook with NULL `created_by` receives nothing (D58). I28 check queries (0 violating rows): `team.org_id = parent.org_id`, `team_members.org_id = teams.org_id`, `events.org_id = teams.org_id`, `depth` = parent-path length (recursive CTE). `depth` is stored; a move updates the whole subtree in the same tx; access checks use the recursive CTE (max 5 levels).

Constraint registry (api/src/constraints/teams.ts), keyed by (constraint, operation); pre-checks give 404 first, FK errors are only for races:
| Constraint | Operation | Code |
|---|---|---|
| `teams_parent_fk` | team delete with children (23503) | 409 `team_not_empty` |
| `teams_parent_fk` | create/move, parent deleted in a race | 404 `not_found` (net) |
| `events_team_fk` | team delete with events (23503) | 409 `team_not_empty` |
| `events_team_fk` | event create/patch, team deleted in a race | 404 `not_found` (net) |
| `team_members_pkey` | member add | 409 `already_member` |
| `team_members_role_chk` | member add | 400 `validation_error` |
| `teams_no_self_parent_chk` | move to self | 400 `team_cycle` |
| `teams_depth_chk` | create/move too deep | 400 `team_too_deep` |
| `webhooks_scope_chk` | webhook create | 400 `validation_error` (unreachable) |
No path returns 5xx.

Decisions: D51 one lock rule org -> membership -> team; D52 membership row lock for last-team counting; **D53 (C1) a lead adds only if the user is in a team of the union of subtrees of all teams the lead leads and T is inside that union; test: lead of T, user in TM, add TS 201; lead of TM and TS, user only in TS, add TM 201; user in no team 403; sibling-only 403**; D54 owner lists/deletes all webhooks; D55 same team_id on PATCH is a no-op; D56 filter at emit/cascade time only; D57 public event objects include team_id; D58 NULL-creator lead hook receives nothing; D59 queued `webhook_jobs` stay after a lead is removed (accepted risk); D60 (M2) webhook edge cases accepted: org-scope hook keeps receiving after its owner is demoted; lead-scope hook after its creator is promoted to owner receives nothing; hooks of a removed org member persist (one J19 test); M6 row: lead moving an event down via an ancestor lead role is the delta's reading of "leading the new team" (accepted risk in DECISIONS).

## Domain pack changes
| File | Add / change | Id |
|---|---|---|
| work/domain/invariants.md | I27 restricted staff never read or change an uncovered event (404 on every route; route x caller cells) | I27 |
| | I28 tree acyclic, depth <= 5 and = path length, same org for parent, team_members and events.team_id; check queries 0 rows | I28 |
| | I29 a lead never leaves a user with 0 teams; only an owner; N parallel removals never leave a lead-forbidden 0 | I29 |
| | I30 ledger rows, summary, refunds and lead webhook jobs only for events the actor leads; summary = sums of same rows | I30 |
| | I31 a webhook_jobs row for a lead hook exists only if its creator led the event at write time, whichever path wrote it | I31 |
| | I32 no team has events or children when deleted; no orphan team_members | I32 |
| contract-decisions.md | D51-D60 above | D51-D60 |
| attack-cases.md | X70 Toronto > Music member: event of Toronto > Music 200; event of a sub-team of Toronto > Music 200 (flows down); event of team Toronto (parent) 404 and of Toronto > Sports 404 (no flow up or sideways, addendum rule 7); event with NO team (team_id NULL) 200 (everyone covers it) | X70 |
| | X71 invisible event on all 15 routes (one table, count asserted after all merges, J20): 404, same body as unknown id | X71 |
| | X72 restricted list endpoints (events, orders, attendees, CSV, ledger) hold no invisible items; replayed owner cursor no leak (cursor scope includes caller kind and user id); `?q=` no leak | X72 |
| | X73 rule 3: owner removes last team -> immediate full access; lead 403; lead self-removal from last team 403; non-last 204 | X73 |
| | X74 parallel removals: user in 2 teams, two leads remove one each: never 0 teams by leads; 0 x 5xx (J16 guard test) | X74 |
| | X75 (C1, C3) lead adds user in no team 403; user in team of own subtree 201; lead of T, user in TM, add TS 201; **lead of TM and TS, user only in TS, add TM 201**; sibling-subtree user 403; existing member other role 409; **order: no manage right + non-member user_id -> 403 (manage first); manager + non-member user_id -> 404; manager + unknown user_id 404; manager + user in no team -> 403 (after 404)** | X75 |
| | X76 parent=self 400 `team_cycle`; parent=child 400; level 5 201, level 6 400 `team_too_deep`; subtree height 2 under level-4 400; PATCH null 200; concurrent moves forming cycle: one 200, one 400 (J16 guard test) | X76 |
| | X77 team delete: child 409, event 409 `team_not_empty`, memberships removed (team-delete half, J16); concurrent event create into team vs delete: either event exists and delete 409, or delete 204 and create 404, no orphan (event-create half, J17a) | X77 |
| | X78 move event: owner 200; lead both 200; lead current only 403; new only 403; to null as lead 403; owner 200; same value 200; other org 404; staff member 403; concurrent move race (J17a) | X78 |
| | X79 create with team_id: restricted covered 201; sibling 403; null 201; other org 404; S0 any 201 | X79 |
| | X80 lead refund/ledger: Toronto lead refunds Toronto > Music order 201; Music lead refunds Toronto order 404; member 403; ledger rows + summary match; owner bigger | X80 |
| | X81 webhook ownership and filter: A creates, B lists empty, B deletes A's 404, B reads A's deliveries 404; owner sees both, deletes A's 204; owner hook gets all; A's hook only led events; cancel cascade of a not-led event gives A no job, led gives them; NULL creator nothing; removed lead keeps hook, receives nothing; re-added receives new events only; D60 edge | X81 |
| | X82 event moved A to B between create and pay: order.paid goes to B's leads' hooks only (J20) | X82 |
| | X83 org member removal removes all team rows; re-add = no team | X83 |
| | X84 buyer unaffected (restricted staff buys, reads, pays, cancels own order for invisible event; attendees 404) | X84 |
| | X85 owner who is in teams unchanged; staff-in-team 403 on team PATCH/DELETE and root create; lead 403 on root create | X85 |
| | X86 bodies: name empty/long/NUL, role not lead/member 400, non-string non-null parent 400, null only on PATCH, long ids 404 | X86 |
| breaker-tests/routes.ts | 7 team routes with id params (J21) | - |

## Cards
| Card | After twist | Signal |
|---|---|---|
| C1 | on, mode `roles` extended (org role x team role x per-event scope) | rules 1-9, "Managing teams" |
| C2 | on; last-team removal, tree move, team delete vs event create, fire-time filter | "last team", "Deleting a team" |
| C3 | on, unchanged | "when the event fires" |
| C4 | on; teams, members lists plus filtered lists | "paginated list of teams" |

## ROLE MATRIX (T1, R172; every cell is a test assertion)
Event E owned by `Toronto > Music` (TM). Tree: Toronto (T) > Music (TM) > Jazz (TMJ); Toronto > Sports (TS); root Berlin (B).
- A anonymous. N authenticated non-member. B buyer (own order). O owner. S0 staff in no team. Sc member of TM (covers E, not lead). Sp member of T (covers E, access flows down). Sd member of TMJ (does NOT cover E, never up). Sn member of TS or B (no cover). L lead of TM (leads E). La lead of T (covers and leads E). Ls lead of TS (no). Ld lead of TMJ (no).
- Visible: O, S0, Sc, Sp, L, La. Invisible (404 before 403 and 400): Sd, Sn, Ls, Ld.

### Group R1 (tests/teams-access.test.ts `event-scoped routes x actors`; rows split by owning job: J17a routes 1-3 in tests/events-teams.test.ts, J17b routes 4-11, 13 in tests/event-scope.test.ts)
Routes: GET event; PATCH event (non-team fields); POST publish; POST/PATCH ticket-types; GET attendees; attendees.csv; POST attendees/import; PUT cover; POST check-in; GET `/api/orders/{id}` as staff.
| Actor | Expected |
|---|---|
| A | 401 |
| N | 404 |
| O, S0, Sc, Sp, L, La | success code of the route |
| Sd, Sn, Ls, Ld | 404 `not_found`, also with malformed body |
| B (buyer) on org routes | 404 if non-member; own order via /api/orders/{id}: success |
E0 (no team): O, S0, every restricted staff, all leads: success. Lists: restricted see E0 + covered only.

### Group R1b (J17b; `pay cancel non-buyer x actors`)
| Actor (not buyer) | Expected |
|---|---|
| A / N | 401 / 404 |
| O, S0, Sc, Sp, L, La | 403 |
| Sd, Sn, Ls, Ld | 404 |
| buyer | success regardless of team coverage |

### Group R1c (J17b; `event cancel x actors`; owner-only)
| Actor | Expected |
|---|---|
| A / N | 401 / 404 |
| O | 200 |
| S0, Sc, Sp, L, La | 403 |
| Sd, Sn, Ls, Ld | 404 (also malformed body) |
E0: O 200; all staff and leads 403.

### Group R2 (`lists are filtered`; events list J17a, orders/attendees/CSV J17b, ledger J18)
Restricted staff: 200 with covered/NULL items only, cursors valid, empty list 200. Public `GET /api/events*` same for everyone, team_id visible.

### Group R3 (J16; `teams routes x actors`)
| Route | A | N | O | S0 | member of any team | lead of any team | lead on parent's root path | other |
|---|---|---|---|---|---|---|---|---|
| POST root | 401 | 404 | 201 | 403 | 403 | 403 | n/a | other-org team in body 404 (after manage right) |
| POST child under P | 401 | 404 | 201 | 403 | 403 | 403 if not on P's root path | 201 | parent unknown/other org: 404 for callers with manage right, 403 for no manage right |
| GET teams, GET members | 401 | 404 | 200 | 200 | 200 | 200 | 200 | restricted also 200 |
| PATCH team | 401 | 404 | 200 | 403 | 403 | 403 | 403 | cycle 400, depth 400, other-org parent 404, other-org team 404 |
| DELETE team | 401 | 404 | 204 / 409 | 403 | 403 | 403 | 403 | other-org team 404 |

### Group R4 (J16; `team members x actors`; order manage 403 -> user 404 -> first-team/subtree 403)
| Case | Expected |
|---|---|
| owner adds any org member (in no team), lead or member | 201 |
| owner adds non-org-member | 404 |
| lead adds user in a team of the union of subtrees the lead leads, target inside the union | 201 |
| lead of T, user only in TM, add to TS | 201 (D53) |
| **lead of TM and TS, user only in TS, add to TM** | **201 (C1)** |
| lead adds user in no team | 403 |
| user only in sibling subtree | 403 |
| lead of descendant adds into ancestor team | 403 |
| lead of sibling adds into this team | 403 (404 only if team unknown) |
| member / S0 / A / N adds | 403 / 403 / 401 / 404 |
| caller with no manage right adds non-member user_id | 403 (manage first) |
| manager adds non-member user_id | 404 (before the first-team 403) |
| already in team, any role | 409 `already_member` |
| bad role, missing user_id | 400 |
| owner removes from non-last team | 204 |
| owner removes from last team | 204; user is S0 and sees all |
| lead removes user with another team | 204 |
| lead removes from last team | 403 |
| lead removes self: last team 403; non-last 204 | as stated |
| lead removes lead/member in subtree | 204 (same rule) |
| remove user not in team | 404 |
| lead outside subtree removes | 403 |
| GET members: org member 200, N 404, A 401 | as stated |
| org member removal | 204, team rows deleted |

### Group R5 (J17a; `event team_id create and move`)
| Actor | Create with X | Move TM -> TS | Move to null | Move TM -> TMJ |
|---|---|---|---|---|
| O | 201 any or null | 200 | 200 | 200 |
| S0 | 201 any; null 201 | 403 | 403 | 403 |
| Sc/Sp | 201 if covered or null, else 403 | 403 | 403 | 403 |
| L | covered 201, uncovered 403 | 403 | 403 | 200 |
| La | 201 in T's subtree | 200 | 403 | 200 |
| Ls, Sd, Sn, Ld | n/a | 404 | 404 | 404 |
| Lead of both TM and TS | 201 | 200 | 403 | 200 |
| Lead of TS moving E0 to TS | n/a | 403 | n/a | n/a |
Other-org or unknown team: 404 before 403. Same value: 200 (D55).

### Group R6 (webhook rows J19; refunds, ledger rows J18)
| Route | A | N | O | S0 | member (sees E) | lead of E | lead of other visible event | lead who cannot see E |
|---|---|---|---|---|---|---|---|---|
| POST refunds | 401 | 404 | 201 | 403 | 403 | 201 | 403 | 404 |
| GET ledger | 401 | 404 | 200 all | 403 | 403 | 200 filtered, summary same set | 200 filtered | 200 filtered |
| POST webhook | 401 | 404 | 201 org | 403 | 403 | 201 lead | 201 | 201 |
| GET webhooks | 401 | 404 | 200 all | 403 | 403 | own | own | own |
| DELETE webhook | 401 | 404 | 204 any | 403 | 403 | 204 own; other 404 | same | same |
| GET deliveries | 401 | 404 | 200 any | 403 | 403 | own; other 404 | same | same |
"Lead" = lead of any team in the org.

### Group R7 (J16; `rule 3 and owner unaffected`)
- Staff in no team: full access; after joining a team only covered; after owner removes last team full access again (same session); after org removal 404.
- Owner in teams = owner in none; demote owner to staff -> team rules from next request; promote staff-in-team to owner -> restrictions lifted next request (B8, M-owner row).
- Buyer rows: buyer (non-member or restricted staff) orders, pay, cancel, /me/* succeed regardless of coverage (R162).

## Jobs (C2, C3 applied)
Branches `job/J<m>-twist1-<slug>`; migrations 110/120 (J16), 130 (J19); helpers `tests/helpers/teams.ts` (J16 only, read-only for others).
| Job | Why / files | Tier | Affected existing tests |
|---|---|---|---|
| J16-twist1-teams-core | Migrations 110, 120; `api/src/teams/{access,repo}.ts` (`coveredEventSql`, `ledEventSql`); `api/src/routes/teams.ts`; `api/src/constraints/teams.ts`; member removal cascade (`routes/orgs.ts`, `orgs/repo.ts` removal path); event serializer `team_id` + B6 shape tests; `tests/teams.test.ts`, `tests/teams-access.test.ts` (R3, R4, R7, **X74, X76, team-delete half of X77, X75 order, X73**); `tests/helpers/teams.ts` (15-row table tagged by owner); CONTRACT + DECISIONS (D51-D60, M6 row). First guard tests ship here (hard rule 7) | T1 | members, orgs, tenancy, events (toEqual) |
| J17a-twist1-event-crud | `routes/events.ts` (GET/PATCH/publish, create), `routes/public-events.ts`; `tests/events-teams.test.ts`: routes 1-3 cells of R1, R2 events list, R5, X78, X79, **event-create half of X77 and its guard (lockOrgFor on create-with-team and team change)** | T1 | events, tenancy |
| J17b-twist1-event-scope | 404-first on routes 4-11, 13-15 + orders list filter + cursor scope + staff `visibleOrder`; files `routes/{ticket-types,attendees,checkin,import,cover,orders,event-cancel}.ts`, `orders/read.ts`, `csv-write.ts` if needed; `tests/event-scope.test.ts` R1 (its routes), R1b, R1c, R2, X70, X72, X84. Rebase on J17a before breakers. No events.ts | T1 | tenancy, attendees, checkin, csv-export, import, cover, orders, payments, event-cancel |
| J19-twist1-webhook-owner | Migration 130; `routes/webhooks.ts`; `webhooks/{registry,outbox}.ts`; `outbox-stub.ts`; `events-cancel.ts`; all emit call sites; `tests/webhooks.test.ts`, `tests/lead-webhooks.test.ts` (R6 webhook rows, X81, D60 test). Rebase on J17b (checkin.ts hunk) | T1 | webhooks, webhook-delivery, ssrf, event-cancel, refunds, waitlist |
| J18-twist1-lead-money | `routes/{refunds,ledger}.ts`, `refunds.ts` auth part; `tests/lead-money.test.ts` R6 refunds+ledger, R2 ledger, X80; owns refunds route (#12). Depends on J17a, J17b, J19 | T1 | refunds, ledger, tenancy |
| J20-twist1-concurrency | Guard **proofs** (remove the guard, test must fail) for X74, X76, X77, X78; **X71 (count 15, after all merges)**; X82; cross-feature races; M8: 503 path for new `lockOrgFor` sites; `tests/teams-race.test.ts`, `tests/teams-routes-count.test.ts`. May edit files the race touches, named in the job file | T1 | inventory-race |
| J21-twist1-breaker-profile | `breaker-tests/routes.ts`; matrix breaker run X70-X86; docs (CONTRACT wording only, BEYOND-SPEC, TRACEABILITY, TWIST-LOG); M3 breaker review | T1 matrix, T3 docs | none |

Merge order: J16, J17a, J17b (rebase on J17a), J19 (rebase on J17b), J18, J20, J21. Graph: J16 -> (J17a ∥ J17b ∥ J19) -> J18 -> J20 -> J21; J15 unparks after J21. Critical path 155' (hypothesis, unmeasured). Cut order: J21 docs first, then X83, then X82; never X84, X85, X86 or any role-matrix row (G2 override).

## Risks if hidden tests think otherwise
| Situation | Decision | Risk |
|---|---|---|
| "that subtree" in the lead add limit | D53 amended: union of subtrees of all teams the lead leads, target in the union | medium |
| Lead of ancestor covers E; lead of TMJ does not | as defined | low |
| Who sees all webhooks | D54 owner all | low-medium |
| Event cancel by lead | owner-only | low |
| Lead of no events on ledger | 200 empty | low |
| Non-lead restricted staff on refunds/ledger/webhooks | 403 visible, 404 invisible refund | medium |
| Pay/cancel of another's order by owner/staff | 403, invisible 404 | low |
| Check order lead adds non-member | manage 403 -> user 404 -> subtree 403 | low |
| Same team_id PATCH | no-op 200 | low |
| Public event has team_id | yes | low |
| Org removal vs last-team | always allowed, cascades | low |
| Webhook filter timing | at job-write, no retry re-filter | medium |
| Event moves with orders | allowed; ledger follows current team | low-medium |
| Teams list for restricted staff | all teams | low |
| depth and cycle both true | cycle first | low |
| Name uniqueness | none | low |
| Last-team removal race | org then membership lock | low |
| Lead moves event down via ancestor lead | M6 accepted risk | low |

## Missed owners (G2 gate M1-M8, plus architect items)
| Id | What | Owner / where |
|---|---|---|
| M1 | J16 size; split into J16a (migrations, predicates, serializer, helpers, member removal) and J16b (routes, R3, R4) if the maker passes 600k tokens | orchestrator at the J16 usage reading |
| M2 | Webhook edge cases: D59 and D60 rows | planner (D60 here) + scribe (DECISIONS rows) + one J19 test (D60 edge, in X81) |
| M3 | Cursor scope for restricted callers, `?q=` leak, migrations, `visibleOrder` query, CSV filter location | J17b test X72; test-breaker in J21 |
| M4 | Lead creating team under a nonexistent parent: 404 vs 403 | J16 test (R3 row "POST child", C3 order) |
| M5 | `last_usage_reading` is "—" | orchestrator: usage reading before J16; scribe: token-proxy row |
| M6 | Lead moves event down via ancestor lead role | accepted-risk row in DECISIONS (scribe); J17a test (L: TM to TMJ 200) |
| M7 | G1 Missed lines M3, M4, M5, M7-M12, M15 not re-verified | scribe, before G3 |
| M8 | 503 / lock-timeout path for new `lockOrgFor` sites | J20 test (pre-G3 #9) |
| arch | staff -> owner role change removes restrictions | J16 test R7 |
| arch | NULL `created_by` hook receives nothing | J19 test X81 + D58 |
| arch | queued jobs stay after a lead is removed | D59 in DECISIONS |
| arch | cancel cascade and lead filter | J19 test X81 |
