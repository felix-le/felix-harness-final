# Twist delta 1 — Addendum A: nested Teams and team-scoped access
Twist source: work/twist-1.md · received at step G2-twist, elapsed ****2:13**** (13:03 ET, given by the orchestrator)

Catalogue §6 types: New endpoint (teams x7) + New field (events.team_id) + Changed business rule (access) + New role (team lead) + Changed data shape (webhook owner) + New concurrency rule (last-team, tree moves). Cards after twist: C1 (mode `roles` extended: org role x team role), C2, C3, C4. No new card. Tiers: everything here is T1 (access control, tenancy, money visibility); only docs rows are T3. Prerequisite jobs of a T1 job are T1.

Reading used (paths only): work/plan.md, docs/CONTRACT.md (not re-read; diff stated as sections), route list under api/src/routes. Current facts read from code: refunds, ledger and webhooks routes are owner-only (`me.role !== 'owner'` -> 403); other org routes use `getOrgFor` / `lockOrgFor` (api/src/orgs/repo.ts).

## Changes (new R lines)
| Id | Twist says | CONTRACT section | Tier |
|---|---|---|---|
| R146 | POST /api/orgs/{orgId}/teams: body name (1..200), parent_team_id optional; 201 `{team}` = {id, org_id, name, parent_team_id, created_at}. Root: owner only. Child: owner, or lead of the parent or any ancestor of it | Teams (new) | T1 |
| R147 | GET /api/orgs/{orgId}/teams: any org member (owner or staff, even a restricted one); paginated by seq; items {id, name, parent_team_id} (+org_id, created_at) | Teams | T1 |
| R148 | PATCH teams/{teamId}: owner only; name and/or parent_team_id (null = make root); 200 `{team}`; empty body 400; cycle 400 `team_cycle`; depth 400 `team_too_deep` (checks the moved team's whole subtree height) | Teams | T1 |
| R149 | DELETE teams/{teamId}: owner only; 204; 409 `team_not_empty` if it has child teams or events; memberships are removed with it | Teams | T1 |
| R150 | GET teams/{teamId}/members: any org member; paginated; items `{user:{id,email,name}, role}` | Teams | T1 |
| R151 | POST teams/{teamId}/members: body user_id, role in (lead, member); 201 `{team_id, user, role}`; rights in R154-R156; user not an org member -> 404; already in this team (any role) -> 409 `already_member` | Teams | T1 |
| R152 | DELETE teams/{teamId}/members/{userId}: 204; not in the team -> 404; rights in R154-R156 | Teams | T1 |
| R153 | Events gain `team_id` (nullable) on create and PATCH and on every event object (owner list/get, public list/get, publish, cancel responses). Omitted on create = null. Old rows = null. Public routes show team_id too ("returned on every event object") | Events | T1 |
| R154 | Manage-team rights: owner anywhere. Lead of team T or of any ancestor of T ("lead in T's root path") may add/remove members and leads in T and create child teams under T. Nobody else (staff, members, leads of siblings/descendants) -> 403 | Teams | T1 |
| R155 | Lead adds only a user who is already in some team of the subtree of the team the lead's authority comes from (any team the lead leads that is T or an ancestor of T; take the union). Adding a user in no such team (including a user in no team at all) -> 403. Only an owner adds a user to their first team | Teams | T1 |
| R156 | Removing a user from their last team: owner only; a lead gets 403, including a lead removing themselves. A lead may remove from T when the user has another team. After an owner removes the last team, the user is "staff in no team" again (rule 3) | Teams | T1 |
| R157 | A user may be in many teams, one role per team. Adding someone in that team returns 409 `already_member` whatever the role (no role change through POST) | Teams | T1 |
| R158 | Org member removal (existing DELETE /api/orgs/{orgId}/members/{userId}) also deletes all their team_members rows of that org in the same transaction; the last-team rule does not apply. Deleting a team deletes its team_members. Removed leads keep their webhooks (no delivery until they lead again) | Teams / Members | T1 |
| R159 | Join needs org membership: user_id not an org member -> 404 `not_found`. Owners may be in teams; it changes nothing for them (owner bypass in every predicate) | Teams | T1 |
| R160 | Definitions (SQL predicates, one module `api/src/teams/access.ts`): subtree(T) = T + descendants; covers(u, e) = e.team_id IS NULL OR e.team_id IN subtree of any team of u; leads(u, e) = e.team_id IN subtree of any team where u is lead (never for team_id NULL); restricted(u) = org role staff AND u has >= 1 team in that org. Owner: unrestricted | Access | T1 |
| R161 | Event-scoped staff routes: a restricted staff caller on an event they do not cover gets 404 (not 403), after org membership (404) and before role (403) and body (400). Routes: GET/PATCH event, publish, cancel (J13), ticket-types POST/PATCH, attendees, attendees.csv, attendees/import, cover PUT, check-in, refunds, orders GET {orderId} when the caller is org staff (not the buyer), pay/cancel by a non-buyer staff. Lists filtered by the same predicate: GET /orgs/{o}/events, GET /orgs/{o}/orders, attendee lists, CSV, ledger | Access | T1 |
| R162 | Buyers and public: GET /api/events*, POST /api/events/{id}/orders, /me/*, waitlist routes, pay/cancel/read of the caller's own order are unaffected by teams, even if the buyer is also org staff in a team that does not cover the event. A restricted staff buying a ticket for an event they do not cover is a normal buyer | Access | T1 |
| R163 | Event create with team_id: team of another org or unknown -> 404; unrestricted staff and owner may set any team of the org or null; restricted staff may set null or a team whose events they cover (team in their subtrees), else 403. Order: org 404 -> team 404 -> 403 -> body 400 | Events | T1 |
| R164 | Event PATCH changing team_id (value differs from stored): owner; or caller leads the event's current team AND the new team (leads(u, current) and new team in a subtree of a team they lead); new team null -> 403 for non-owners; event with team_id NULL and non-owner -> 403. Any other staff who can see the event -> 403; who cannot see it -> 404. Same value as stored is a no-op (no right needed beyond ordinary event edit). Team of other org -> 404 (before 403) | Events | T1 |
| R165 | Refunds route: caller may be owner, or a lead who leads the order's event. Lead of another event but cannot see it -> 404; can see but not lead (member or covering lead-of-other-branch) -> 403. Non-lead staff -> 403 as before (visible) or 404 (invisible) | Leads | T1 |
| R166 | Ledger route: owner sees all; a lead (lead of any team) sees only entries whose order's event they lead; `summary` computed over the same entries, in the same snapshot. A lead leading no events gets 200 with empty items and zeros. Non-lead staff 403 as before | Leads | T1 |
| R167 | Webhooks: POST/GET/DELETE and deliveries open to owner and to any lead (lead of any team). Webhook gets owner columns (created_by user, `scope` = 'org' if created by an owner, 'lead' if by a lead). Owner sees and deletes every webhook of the org; a lead lists only their own, deletes only their own, other ids (own org) -> 404; deliveries of someone else's webhook -> 404. Non-lead staff 403 | Leads | T1 |
| R168 | Delivery filtering at fire time: when `emit` writes jobs (same transaction as the business change), a webhook with scope 'lead' gets a job only if its creator leads the payload's event at that moment (and still an org member). Scope 'org' unchanged. Filtering never re-evaluated at retry time (jobs already written stay). Event types without an event (none today) go only to scope 'org' | Webhooks | T1 |
| R169 | Constraints: root = level 1, max level 5; create/move that makes any team deeper -> 400 `team_too_deep`; parent is itself or a descendant -> 400 `team_cycle` (cycle checked before depth); parent in another org or unknown -> 404 | Teams | T1 |
| R170 | New error codes in the existing error shape: 400 team_too_deep, team_cycle; 409 team_not_empty, already_member (already registered for org members; reused). Contended conflicts never 5xx | Errors | T1 |
| R171 | Concurrency: team-structure writes (create/move/delete team) lock the org's `teams` structure with the org row `FOR UPDATE`... see D51; member add/remove lock the target user's membership row (org_id,user_id) `FOR UPDATE` then count their teams; event create/team move lock the team row `FOR SHARE` | Invariants | T1 |
| R172 | Role matrix (below) is the acceptance table for access; one test per row group, generated from a table so every cell is asserted | Access | T1 |

## Breaks (old behaviour that no longer holds)
| Id | Old rule / endpoint | New behaviour | Old test to change or delete |
|---|---|---|---|
| B1 | Refunds route: owner only, staff 403 (api/src/routes/refunds.ts line 14) | Owner or lead of the order's event; invisible event 404 | tests/refunds.test.ts: any test "staff refund -> 403" stays for a staff who is in no team and not a lead (keep, rename to "staff in no team"); add lead cases |
| B2 | Ledger: owner only (api/src/routes/ledger.ts line 14); summary over all org entries | Owner all; lead filtered rows + summary; summary query gets the same join | tests/ledger.test.ts: summary tests unchanged for owner; add lead cases; keep staff 403 only for non-lead staff |
| B3 | Webhooks routes: owner only via `ownerOrg` (api/src/routes/webhooks.ts) | Owner or lead; ownership filter on list/delete/deliveries | tests/webhooks.test.ts, tests/ssrf.test.ts (registration path): staff 403 assertions stay for non-lead staff; owner list tests unchanged |
| B4 | `emit(tx, orgId, type, data)` creates a job for every subscribed webhook of the org (api/src/webhooks/outbox.ts, outbox-stub.ts, webhooks/registry.ts) | Lead-scoped hooks filtered by `leads(creator, event)`; callers pass the event id (taken from `data`); signature keeps (tx, orgId, type, data) and derives eventId from `data.order.event_id` / `data.event.id` / `data.ticket.event_id` | tests/webhook-delivery.test.ts: fixtures create owner webhooks only; add helper fields; no assertion removed |
| B5 | All staff see all org events/orders/attendees/ledger/CSV (R41-R43, R87-R89, R112-R116, R93-R103) | Restricted staff (>= 1 team) only covered events; invisible -> 404 | tests/tenancy.test.ts (route x caller kind matrix): extend with team callers; tests/events.test.ts, orders.test.ts, attendees.test.ts, csv-export.test.ts, checkin.test.ts, import.test.ts, cover.test.ts: staff fixtures have no teams, so unchanged; add filter cases |
| B6 | Event object has no team_id (R41/R45 shape tests) | team_id present (null by default) on every event object incl. public | tests/events.test.ts shape asserts that use `toEqual` on the whole event object -> add `team_id: null`; same in tests/helpers/events.ts if it compares keys; any public-events shape test (tests/events.test.ts) |
| B7 | Member removal deletes only memberships | Also deletes the user's team_members of that org in the same tx | tests/members.test.ts removal test: add team assertion (no old assertion breaks) |
| B8 | Org-wide staff access: "owner role demotion/removal invariants" I8 | Unchanged for org role; add: staff role change to/from owner does not touch team rows | none |
| B9 | pay/cancel by a non-buyer: "403 for org owner/staff else 404" (D5) | Same, except a restricted staff on an event they do not cover gets 404 | tests/payments.test.ts / tests/tenancy.test.ts: add the restricted case; no old assertion deleted |
| B10 | J13 event cancel (in progress) is owner/staff of org on any event | Cancel is event-scoped: restricted staff on invisible event 404. Cancel cascade, refunds it creates and webhooks it emits are unchanged; emitted `order.refunded`/`event.cancelled` pass through the lead filter | tests/event-cancel.test.ts (J13, not merged): J13 maker is not told; the twist job J20 adds cases after J13 merges |

No old test needs deleting; all breaks are additive on fixtures with no teams (rule 3 keeps old access). Error check order in CONTRACT stays 401 -> 413 -> 404 -> 403 -> 400 -> 409; the new 404s (invisible event, other-org team, non-member user) come before 403.

## Contract diff (docs/CONTRACT.md, edited only by the twist job J16 at G2)
- Add section Teams: 7 endpoints (R146-R152), object `team`, `team_member`, statuses and codes.
- Event object: `team_id: string|null` (events create/patch/get/list/public, publish, cancel).
- Access section: replace "owner/staff" wording with the covers/leads definitions (R160) and the role matrix below.
- Refunds, ledger, webhooks: "Auth" lines change from "org owner" to "org owner or lead (scoped)".
- Webhook object: unchanged shape (no owner field exposed); delivery rules add the lead filter.
- Error list: team_too_deep, team_cycle, team_not_empty, already_member (409 already exists for org members, same code).
- Endpoints 44 -> 51.

## Data model diff (migrations: 110 teams, 120 events.team_id, 130 webhook owner)
```sql
-- 110_teams.sql (J16)
teams(id TEXT PK, seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE, org_id FK orgs, name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  parent_team_id text NULL, depth int NOT NULL CONSTRAINT teams_depth_chk CHECK (depth BETWEEN 1 AND 5), created_at,
  CONSTRAINT teams_parent_fk FOREIGN KEY (parent_team_id) REFERENCES teams(id) ON DELETE RESTRICT,
  CONSTRAINT teams_no_self_parent_chk CHECK (parent_team_id IS DISTINCT FROM id))   -- idx (org_id, seq), (parent_team_id)
team_members(team_id FK teams ON DELETE CASCADE, org_id FK orgs, user_id FK users, role text NOT NULL CONSTRAINT team_members_role_chk CHECK (role IN ('lead','member')), seq, created_at,
  CONSTRAINT team_members_pkey PRIMARY KEY (team_id, user_id),
  FOREIGN KEY (org_id, user_id) REFERENCES memberships(org_id, user_id) ON DELETE CASCADE)  -- idx (org_id, user_id), (user_id, role)
-- 120_events_team.sql (J17)
ALTER TABLE events ADD COLUMN team_id text NULL, ADD CONSTRAINT events_team_fk FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE RESTRICT;  -- idx (team_id)
-- 130_webhook_owner.sql (J19)
ALTER TABLE webhooks ADD COLUMN created_by text NULL REFERENCES users(id) ON DELETE SET NULL, ADD COLUMN scope text NOT NULL DEFAULT 'org' CONSTRAINT webhooks_scope_chk CHECK (scope IN ('org','lead'));
```
Old webhook rows: scope 'org' (owner-made). Same-org check for `events.team_id` and `team_members`: enforced in code (team.org_id = event.org_id) and by a composite check in tests (invariant I28). `depth` stored and maintained on move for subtree (UPDATE descendants depth in the same tx). Subtree queries use a recursive CTE on parent_team_id (max 5 levels), not depth.
Constraint registry (api/src/constraints/teams.ts): `teams_parent_fk` -> 409 `team_not_empty` (on delete), `events_team_fk` -> 409 `team_not_empty` (delete) / 404 (insert), `team_members_pkey` -> 409 `already_member`, `team_members_role_chk`, `teams_depth_chk`, `teams_no_self_parent_chk`, `webhooks_scope_chk` -> registered (400 / internal).

Decisions (D51+, proposed): D51 org row `FOR UPDATE` serialises all team structure changes of one org (create/move/delete team, event team_id change); D52 membership row lock for last-team counting; D53 lead adds from the union of subtrees they lead on T's root path; D54 owner lists/deletes all webhooks; D55 same team_id on PATCH is a no-op; D56 filter at emit time only; D57 public event objects include team_id.

## Domain pack changes
| File | Add / change | Id |
|---|---|---|
| work/domain/invariants.md | I27 restricted staff never read or change an event they do not cover (every event-scoped route returns 404; query test lists all route x caller cells) | I27 |
| work/domain/invariants.md | I28 team tree: acyclic, depth <= 5, same org for parent, team_members and events.team_id; check queries return 0 rows | I28 |
| work/domain/invariants.md | I29 a user in a team that is not the last one is never left with 0 teams by a lead (count after = count before - 1 >= 1); only an owner takes it to 0; N parallel removals never leave a user with a lead-forbidden 0 | I29 |
| work/domain/invariants.md | I30 ledger rows, summary, refunds and lead webhook jobs only for events the actor leads: `summary` = sums of the same filtered rows | I30 |
| work/domain/invariants.md | I31 a webhook_jobs row exists for a lead-scoped webhook only if its creator led the event at emit time | I31 |
| work/domain/invariants.md | I32 no team has events or children when deleted (FK RESTRICT + 409); no orphan team_members | I32 |
| work/domain/contract-decisions.md | D51-D57 above | D51-D57 |
| work/domain/attack-cases.md | X70 Toronto > Music member reads Toronto event, Toronto > Sports event, root event: 404 each; reads own team event 200; reads sub-team event (Toronto > Music > Jazz) 200 (flows down) | X70 |
| | X71 invisible event on every event-scoped route (14 routes) as restricted staff: 404, same body as unknown id (no 403, no leak via ids, no differing error message or timing path) | X71 |
| | X72 restricted staff list endpoints (events, orders, attendees, CSV, ledger) contain none of the invisible items; pagination cursor from an unfiltered owner list replayed by restricted staff yields no leak; `?q=` search does not leak | X72 |
| | X73 rule 3: staff in teams, owner removes last team, same staff immediately sees all events; lead cannot do that (403); lead removing self from last team 403; removal from a non-last team by lead 204 | X73 |
| | X74 parallel removals: a user in 2 teams, two leads remove one each concurrently: exactly one 204 and one 403 (or 204/204 only if the user ends with >= 1 team; never 0 by leads); 0 x 5xx | X74 |
| | X75 lead adds user in no team: 403; adds user in a team of their subtree: 201; adds user from a sibling subtree: 403; add existing member with other role: 409 `already_member`; non-org-member user_id: 404; unknown user_id: 404 | X75 |
| | X76 cycle and depth: parent = self 400 `team_cycle`; parent = child 400 `team_cycle`; level 5 creation 201, level 6 400 `team_too_deep`; move a subtree of height 2 under a level-4 team 400 `team_too_deep`; two concurrent moves that together create a cycle: one 200, one 400 `team_cycle`, never a cycle in DB | X76 |
| | X77 delete team with child 409, with event 409 `team_not_empty`; concurrent event create into a team vs team delete: either event exists and delete 409, or delete 204 and create 404; never an orphan; delete removes memberships | X77 |
| | X78 move event: owner 200; lead of both teams 200; lead of current only 403; lead of new only 403 (and event may be invisible -> 404 if they do not cover it); to null as lead 403; as owner 200; same value 200; team of other org 404; staff member 403 | X78 |
| | X79 create event with team_id: restricted staff, team they cover 201; sibling team 403; null 201; other org team 404; staff in no team any team 201 | X79 |
| | X80 lead refund/ledger/webhook: lead of Toronto refunds order of Toronto > Music event 201; lead of Toronto > Music refunds Toronto event order 404; member 403; ledger rows and summary match; owner ledger bigger | X80 |
| | X81 webhook ownership: lead A creates hook, lead B lists (empty), B deletes A's id 404, B reads A's deliveries 404; owner sees both and deletes A's 204; owner hook receives all events; A's hook receives only led-event events; after A is removed from the team A's hook is kept and receives nothing; A re-added as lead -> receives again (only for events after, jobs not back-filled) | X81 |
| | X82 emit filtering at fire time: event moved from team A to B between create and pay: order.paid goes to hooks of B's leads only | X82 |
| | X83 org member removal removes all team rows; re-adding to org gives a user in no team (full staff access again, intended) | X83 |
| | X84 buyer unaffected: restricted staff buys own ticket for invisible event, sees own order via /me/orders and GET /api/orders/{id}, pays and cancels it; cannot see attendees (404) | X84 |
| | X85 owner who is also in teams: unchanged; owner can create root team, PATCH, DELETE; staff-in-team gets 403 on PATCH/DELETE team and on root create; lead 403 on root create | X85 |
| | X86 bodies: name empty/too long/NUL, role other than lead/member 400, parent_team_id non-string 400, unknown extra fields ignored per existing rule; 15,000-char team ids 404 | X86 |
| breaker-tests/routes.ts | API profile: 7 team routes added with their id params (same job as the routes) | - |

## Cards
| Card | On/off after twist | Signal (twist line) |
|---|---|---|
| C1 Identity & access | on, mode `roles` extended (org role x team role x per-event scope); T1 role matrix | "permissions inherit down the tree", rules 1-9, "Managing teams" |
| C2 Contended resource | on; adds last-team removal, tree move vs cycle/depth, team delete vs event create, webhook fire-time filter | "Only an org owner can remove a user from their last team", "Deleting a team with child teams or events" |
| C3 State & time | on, unchanged (emit evaluated at fire time) | "when the event fires" |
| C4 Collections | on; new lists (teams, team members) plus filtered existing lists | "paginated list of teams", "lists ... filtered by the same rule" |
No "no card" row.

## ROLE MATRIX (T1, R172; every cell is a test assertion)
Actors, for event E owned by team `Toronto > Music` (TM), unless stated. Tree: Toronto (T) > Music (TM) > Jazz (TMJ); Toronto > Sports (TS); root Berlin (B).
- A anonymous (no token). N authenticated non-member of the org. B buyer (non-member or member buying; own order). O org owner. S0 staff in no team. Sc staff/member of TM (covers E, not lead). Sd member of TMJ (descendant team: does not cover E, access never flows up). Sn member of TS (sibling) or of B. Sp member of T (ancestor team: does not cover E, "access never flows up"? NO: covers = E.team in subtree of a team the user belongs to; T's subtree includes TM, so Sp COVERS E; flows down). L lead of TM (leads E). La lead of T (ancestor; leads E). Ls lead of TS (sibling, not covering E). Ld lead of TMJ (descendant, does not cover E).
Rows say status for the actor on E (a visible event for O, S0, Sc, Sp, L, La; invisible for Sd, Sn, Ls, Ld, i.e. 404).

### Group R1: event-scoped staff routes (test file tests/teams-access.test.ts, test `event-scoped routes x actors`)
Routes: GET event; PATCH event (non-team fields); POST publish; POST cancel; POST/PATCH ticket-types; GET attendees; GET attendees.csv; POST attendees/import; PUT cover; POST check-in; GET /orgs/{o}/orders/... filtered; GET /api/orders/{id} as staff (not buyer); pay/cancel of another's order as staff.
| Actor | Expected |
|---|---|
| A | 401 |
| N | 404 (org hidden) |
| O | success code of the route (200/201/204 as already in CONTRACT) |
| S0 | success |
| Sc, Sp, L, La (cover E) | success |
| Sd, Sn, Ls, Ld (do not cover E) | 404 `not_found` (never 403), including a malformed body (404 before 400) |
| B (buyer) on org routes | 404 if non-member; for own order via /api/orders: success |
Exception rows: pay/cancel of another buyer's order: covering staff 403 (D5, existing), non-covering staff 404, N 404.
Event with no team (E0): O, S0, every restricted staff, all leads: success (everyone covers NULL team events). Lists: restricted staff see E0 + covered; never others.

### Group R2: lists and aggregates (test `lists are filtered`)
GET events, GET orders, attendees, CSV, ledger, `?q=`, public lists unfiltered. Restricted staff: 200 containing only covered/NULL-team items, cursors valid, empty list 200 not 404. Public `GET /api/events` and `GET /api/events/{id}` same for everyone (published only), team_id visible.

### Group R3: teams CRUD (test `teams routes x actors`)
| Route | A | N | O | S0 | member of any team | lead of any team | lead on parent's root path | other |
|---|---|---|---|---|---|---|---|---|
| POST root team | 401 | 404 | 201 | 403 | 403 | 403 | n/a | other-org team in body -> 404 |
| POST child team under P | 401 | 404 | 201 | 403 | 403 | 403 if not on P's root path (lead of sibling/descendant/unrelated) | 201 (lead of P or of any ancestor of P) | parent unknown / other org 404 |
| GET teams, GET members | 401 | 404 | 200 | 200 | 200 | 200 | 200 | restricted staff also 200 (all teams) |
| PATCH team | 401 | 404 | 200 | 403 | 403 | 403 | 403 (even lead of this team) | cycle 400, depth 400, other-org parent 404, team of other org 404 |
| DELETE team | 401 | 404 | 204 (empty) / 409 `team_not_empty` | 403 | 403 | 403 | 403 | team of other org 404 |
Check order for these: 401 -> org 404 (non-member) -> team 404 -> 403 -> 400 -> 409.

### Group R4: team members (test `team members x actors`)
| Case | Expected |
|---|---|
| owner adds any org member (in no team) as lead or member | 201 |
| owner adds non-org-member user | 404 |
| lead (of T or ancestor) adds user already in a team of the subtree, role lead or member | 201 |
| lead adds user in no team | 403 |
| lead adds user whose teams are all outside the subtree (sibling subtree) | 403 |
| lead of a descendant team adds into the ancestor team | 403 |
| lead of sibling team adds into this team | 403 (404 only if team unknown) |
| member / S0 / A / N adds | 403 / 403 / 401 / 404 |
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
| Sc/Sp (restricted staff) | 201 if X covered by them or null; else 403 | 403 | 403 | 403 |
| L (lead of TM) | 201 for covered X | 403 (not lead of TS) | 403 | 200 (leads TM and TMJ via TM) |
| La (lead of T) | 201 | 200 | 403 | 200 |
| Ls (lead of TS) | n/a | 404 (cannot see E) | 404 | 404 |
| Lead of both TM and TS (separate rows) | 201 | 200 | 403 | 200 |
| Lead of TS moving E0 (null team) to TS | n/a | 403 (nobody leads a NULL-team event) | n/a | n/a |
Any actor with team_id of another org or unknown id: 404 (before 403). Same value: 200.

### Group R6: leads: refunds, ledger, webhooks (test `lead-only features x actors`)
| Route | A | N | O | S0 | member (not lead) | lead of E | lead of another visible event only | lead who cannot see E |
|---|---|---|---|---|---|---|---|---|
| POST refunds on order of E | 401 | 404 | 201 | 403 | 403 | 201 | 403 | 404 |
| GET ledger | 401 | 404 | 200 all | 403 | 403 | 200 filtered, summary same set | 200 filtered (may be empty) | 200 filtered |
| POST webhook | 401 | 404 | 201 org scope | 403 | 403 | 201 lead scope | 201 | 201 |
| GET webhooks | 401 | 404 | 200 all org webhooks | 403 | 403 | 200 own only | 200 own only | 200 own only |
| DELETE webhook | 401 | 404 | 204 any | 403 | 403 | 204 own; other's id 404 | same | same |
| GET deliveries | 401 | 404 | 200 any | 403 | 403 | 200 own; other's 404 | same | same |
"Lead" = lead of any team in this org. Webhook delivery: org scope receives all; lead scope only events the creator leads at emit time; removed lead keeps hooks, receives none; restored lead receives again for new events.

### Group R7: rule 3 and owner (test `rule 3 and owner unaffected`)
- Staff in no team: full access (as today) on every R1 route; after being added to a team: only covered events; after owner removes last team: full access again (immediate, same session); after org removal: 404 everywhere.
- Owner in teams: identical to an owner in no team on every route (200/201/204), and cannot be restricted; demoting an owner to staff makes team rules apply from the next request.
- Buyer rows: buyer (non-member or restricted staff) POST orders, pay, cancel, /me/* succeed regardless of team coverage (R162).

## Jobs to redo or add
Branches `job/J<m>-twist1-<slug>`; migrations 110/120/130; routes auto-loaded; tests in tests/ and helpers in `tests/helpers/teams.ts` (J16 only, read-only for others). Ordering: J16 first, then J17 and J18 and J19 in parallel (disjoint files), then J20, then J21 (breaker-facing profile) and docs.
| Job | Why | Tier | Affected existing tests (grep) |
|---|---|---|---|
| J16-twist1-teams-core | `api/src/teams/{access,repo}.ts` (covers/leads/restricted predicates as reusable SQL fragments `coveredEventSql(userId)`, `ledEventSql(userId)`), `api/src/routes/teams.ts` (7 endpoints), `api/migrations/110_teams.sql`, `api/src/constraints/teams.ts`, org member removal also deletes team rows (edit `api/src/routes/orgs.ts` and `api/src/orgs/repo.ts` removal path only), `tests/teams.test.ts`, `tests/teams-access.test.ts` groups R3, R4, R7 (rule 3 part), `tests/helpers/teams.ts`, CONTRACT + DECISIONS rows | T1 | `grep -n "members" tests/members.test.ts tests/orgs.test.ts tests/tenancy.test.ts` |
| J17-twist1-event-scope | `api/migrations/120_events_team.sql`; events routes (create/patch/get/list with team_id and permission), ticket-types, publish, attendees, attendees.csv, import, cover PUT, check-in, `GET /api/orgs/:orgId/orders`, `GET /api/orders/:orderId` staff path, pay/cancel non-buyer path, J13 cancel route: apply `coveredEventSql` + 404-first rule; add event `team_id` to every event serializer (public too); tests groups R1, R2, R5. Files: `api/src/routes/{events,ticket-types,public-events,attendees,checkin,import,cover,orders}.ts`, `api/src/orders/read.ts`, `api/src/csv-write.ts` only if the filter lives there, `tests/events-teams.test.ts`. Depends on J16, J13 merged | T1 | `grep -ln "orgs/.*events\|attendees\|check-in\|/cover\|import" tests/*.test.ts`: events, tenancy, attendees, checkin, csv-export, import, cover, orders, payments |
| J18-twist1-lead-money | Refunds route and ledger filter + summary snapshot, lead predicate `leadsEvent`; files `api/src/routes/{refunds,ledger}.ts`, `api/src/refunds.ts` (auth part only), `tests/{refunds,ledger}.test.ts` additions, `tests/lead-money.test.ts` group R6 (refunds, ledger). Depends on J16, J17 | T1 | `tests/refunds.test.ts`, `tests/ledger.test.ts`, `tests/tenancy.test.ts` |
| J19-twist1-webhook-owner | `api/migrations/130_webhook_owner.sql`; routes/webhooks.ts auth (owner or lead, own filter); `api/src/webhooks/{registry,outbox}.ts` scope filter at emit with eventId derivation; `api/src/outbox-stub.ts` only if signature kept; `tests/webhooks.test.ts` additions; `tests/lead-webhooks.test.ts` (R6 webhook rows, X81, X82). Parallel with J18 (disjoint files). Depends on J16 | T1 | `tests/webhooks.test.ts`, `tests/webhook-delivery.test.ts`, `tests/ssrf.test.ts` |
| J20-twist1-concurrency | Guard proof tests: X74 last-team parallel, X76 concurrent moves, X77 delete vs create, X78 event move race; org row lock D51, membership lock D52; fix in J16 files only | T1 | `tests/inventory-race.test.ts` (unaffected), new `tests/teams-race.test.ts` |
| J21-twist1-breaker-profile | `breaker-tests/routes.ts` profile for 7 routes + role matrix breaker run X70-X86; docs (CONTRACT final, BEYOND-SPEC, TRACEABILITY R146-R172, TWIST-LOG); J15 unparks after J21 | T1 (matrix), T3 (docs) | none |
Parallel pairs: **J18 ∥ J19** (after J17), **J17 ∥ J19** only if J19 does not need J17 (it needs J16 only: allowed). Serial: J13 -> J16 -> J17 -> J18 -> J20 -> J21. Time: J16 40', J17 45', J18 25', J19 25' (parallel with J17/J18), J20 20', J21 25' with breakers; sizing 3 h wall time if J17 ∥ J19 run in parallel after J16, ending before 17:30 if J16 starts by 14:15. Cut order if late: J21 docs, then X82-X86 edge cases; never cut J16, J17, J18, J19.

## Risks if hidden tests think otherwise
| Situation the twist leaves open | Decision | Risk |
|---|---|---|
| "that subtree" in the lead add limit: subtree of the team being modified, or of the team the lead leads? | Union of subtrees of teams the lead leads on T's root path (T itself or ancestor): user must be in a team of any of them | If hidden tests mean only T's subtree, a user in an ancestor-only team is added by us (201) and 403 expected: medium |
| Lead of an ancestor: covers E too (flows down), so La sees E; lead of TMJ does not (never up) | As defined | low |
| Who sees all webhooks | Owner lists and deletes all org webhooks (including leads'); lead only own | If tests expect owner sees only owner-made ones: low-medium |
| Staff who is lead of any team but of no led events on ledger | 200 empty with zero summary (not 403) | low |
| Non-lead restricted staff on refunds/ledger/webhooks | 403 when the event is visible (route-level for ledger/webhooks), 404 for refund on invisible order event | medium |
| Pay/cancel of another's order by staff covering event | 403 (existing D5), invisible 404 | low |
| Check order for lead adding a non-org-member user | 404 (rule 1) before 403 for the first-team limit | low |
| PATCH team_id to same value | 200 no-op | low |
| Public event object includes team_id | yes (every event object) | low |
| Removing org member vs last-team rule | org removal always allowed and cascades | low |
| Webhook filter timing | at emit time inside the business tx; no re-filter on retries | medium: tests that change the lead mid-retry are unlikely |
| Event moves while orders exist | allowed; ledger visibility follows the event's current team | low-medium |
| Teams list for restricted staff | all teams visible (any org member) | low |
| team_too_deep vs team_cycle both true | cycle first | low |
| Name uniqueness | none (duplicates allowed) | low |
| Concurrency of last-team removal with 403 vs success | serialised by membership row lock; the second remover sees 1 team left and gets 403 if they are a lead | low |
Open questions for the judge: Q-a lead add subtree scope (D53), Q-b owner sees all webhooks (D54), Q-c public team_id (D57).
