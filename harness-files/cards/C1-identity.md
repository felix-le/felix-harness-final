# C1 — Identity & access (always on)

Who is calling, and what may they touch. Pick one mode at G1.

| Mode | When | Consequence |
|---|---|---|
| `none` | The spec has no users / tokens (public API) | **No 401 anywhere.** Error order: 400 → 404 → 409/410/422. Security-breaker focuses on dirty input, crashing the server, enumeration |
| `token` | Register / login, `Authorization` header, or a credential in a custom header (API key) | As below; the CONTRACT names the header and the kit profile uses `auth: "header"` |
| `roles` | Roles (admin, owner, member…) | As `token` + privilege-escalation cases |

| Row | Content |
|---|---|
| **Signals** | register, login, token, Bearer, "my …", owner, "only the creator can…", admin, role |
| **Invariants** | Nobody reads or changes another user's resource (unless the spec allows it). Filter by owner in the repository layer: `WHERE id = $1 AND owner_id = $2` |
| **T1 items** | Auth on every route that needs it; ownership on every route with an id; 401 before every other error (auth in `onRequest`, `08-stack-scaffold.md §4b`) |
| **Attack cases** | No / bad / expired token, `alg: none`, other secret → 401 · token of a deleted user → 401 · user B's token on user A's resource → 404 · duplicate registration (case variants, in parallel) → 409 · `roles`: plain user calls an admin route → 403 or 404 (pick one, write it in CONTRACT) |
| **Default codes** | 401 missing / bad token · 404 for "does not exist" **and** "not yours" (never reveal existence) · 403 only when the spec says so or mode `roles` |
| **Load** | Password hashing (argon2) is CPU-heavy: measure hashes/s in step 7 (`10-load.md §7`) |
| **Code hint** | The spec defines **behaviour**, not the token format. JWT HS256 (`@fastify/jwt`) is the scaffold default, not a contract. Wrong username and wrong password: same code, same message |
