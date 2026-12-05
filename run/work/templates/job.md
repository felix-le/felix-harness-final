# Job <n> — <R ids>

- **Tier:** T1 | T2 | T3 (timebox 25' | 10' | 10')
- **Branch / worktree / port:** `job/J<n>-<slug>` · `<worktree path>` · `API_PORT=<8081|8082>`, compose `-p j<n>`
- **R ids:** R?
- **Contract slice:** (copy the endpoint lines from docs/CONTRACT.md)
- **Files allowed:** (exact paths; the maker edits or creates nothing else. Checked with `git status --porcelain` before commit; whitelist `work/`, `work/logs/`, `docs/TRACEABILITY.md`, `docs/METRICS.md`, `docs/TIMELINE.md`)
- **Tests that must pass:** (test names or files)
- **Test command (exact):** (the explicit command for this job — maker suite with the explicit file list, or the kit command; never a directory prefix, never a bare form. See VERIFY.md §6.)
- **J1 (scaffold) only:** PROFILE filled in place (`grep -c '^export const PROFILE' breaker-tests/routes.ts` → 1); kit collects (BUILD-HARNESS §3 check 13). **DB exists:** after the scaffold creates the databases, assert `app` / `app_j<n>` exist (compose: `docker compose exec db psql -lqt | grep app`; native: `psql -lqt`); if a restart wiped them, re-provision per `12-ops.md` §4, then re-run `/preflight` before any job resumes.
- **Server start/stop (by port, never by wrapper PID):** before starting a server on port P, `curl -s http://localhost:P/health` must fail with connection refused (a leftover server holds the port — do not start another one). To stop: kill the listener **by port** — macOS `pids=$(lsof -ti tcp:<port> || true); [ -n "$pids" ] && kill $pids`; Linux `ss -ltnp` to find the listening PID, then `kill <pid>` — then re-check refused. Never `kill` a tsx wrapper PID and assume the server is down; never trust "the process exited" without the port check.
- **Affected existing tests:** (found by `grep` on the files this job touches; they must stay green: maker gate)
- **Breakers:** T1 two separate · T2 one combined run (two files) · T3 re-run existing tests
- **Fix of:** (link to work/breaks/break-*.md, only for a fix job)
