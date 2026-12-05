# Contract

Approved at G1 (and G2 for twist changes). Source of truth for maker and breaker tests.

Error body for every error: `{ "error": "<CODE>", "message": "<text>" }` (flat — the spec's shape wins; if the spec states a nested shape, use that shape and record it here).
Check order: 401 → 400 → 404 → 409 / 422.

## Endpoints
| Method | Path | Auth | Request | Success | Errors (status → code) |
|---|---|---|---|---|---|

## Ambiguities resolved
| Id | Question | Decision | Gate |
|---|---|---|---|
