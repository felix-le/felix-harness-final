# Twist log

| Time ET | Twist (summary) | Requirements changed | Contract change | What it broke | Code / tests changed | Architect review / G2 |
|---|---|---|---|---|---|---|
| 13:03 | Addendum A Teams: nested teams, inherited event access, leads with refunds, ledger and webhooks | R146-R172 (27 new) | Teams section, `team_id` on events, 404-first rule on 15 event routes, lead rights on refunds / ledger / webhooks, codes team_too_deep, team_cycle, team_not_empty, already_member | Event object shape (B6), org member removal, refunds, ledger, webhook registry and delivery, event cancel auth (owner-only), J15 parked | J16 teams core `1ef7c32`; J17a event CRUD `750bf91`; J17b event-scoped routes `729e41e`; J19 lead webhooks `a0666b7`; J18 lead refunds and ledger `3a82b34`; J20 concurrency, integrated suite `3eaa99a`; J21 docs and breaker profile (this commit) | G2 path: delta `cc489ab` (rev `3858c58`), architect `1827ac1`, judge approve with conditions `818a9f3`, jobs `477e58b` |
