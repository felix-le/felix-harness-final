# C4 — Collections

Endpoints that return many items. Common mistakes: random order, returning a million rows at once, filters that leak other users' data, bad filter values that crash the server.

| Row | Content |
|---|---|
| **Signals** | list, `GET /…s`, filter, `?status=`, `from` / `to`, sort, page, limit, offset, search |
| **Invariants** | **Stable** order (a tiebreaker such as id or `seq` when sort values are equal) · a list holds only what the caller may see (C1) · never unbounded |
| **T1 items** | Owner filter (if C1 ≠ `none`). The rest is usually T2 |
| **Attack cases** | Every filter combination · filter value of the wrong type / format → 400 · `limit` negative, 0, huge · empty list → `[]` · order unchanged when many items share a timestamp · no item of another user |
| **Default codes** | Spec shape; silent → **bare array** `[...]`. Bad filter → 400. If the spec says nothing about paging, still cap the size (e.g. 100) and record it in DECISIONS |
| **Load** | Largest response size (bytes) and time on a big table; index on filter + sort columns |
| **Code hint** | `ORDER BY <col>, id` · `LIMIT $n` with a cap · filters as SQL parameters, never string concatenation · text search: `ILIKE` with `%` `_` escaped |
