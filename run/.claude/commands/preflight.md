---
description: Check the machine is ready for the event. Run at 09:30. Read-only except its own log file; prints a fix for each failed item.
---

# /preflight

First `mkdir -p work/logs` and create `work/logs/<YYYYMMDD-HHMM>_preflight.md` (time from `TZ=America/Toronto date +%Y%m%d-%H%M`, never typed).
Run each check. Do not change anything except its own log file. Write each result (`PASS`/`FAIL`/`SKIP`) and the `External AI`, `Muse API: ON/OFF` and `Gemini API: ON/OFF` lines into that log. Show one table at the end.

| # | Check | Command | Pass when | Fix if it fails |
|---|---|---|---|---|
| 1a | Docker daemon answers | `docker info --format '{{.ServerVersion}}'` | prints a version | Start Docker Desktop |
| 1b | A container really starts | `docker run --rm hello-world` (or, if the event machine has no network to pull it, `docker run --rm node:22-alpine node -e "console.log('ok')"` — the image is warmed in prep, see check 2) | the container prints `Hello from Docker!` (or `ok`), exit 0 | **If 1b fails, preflight is FAIL, not READY** — even if 1a passes. Name the cause (daemon up, containers cannot start) and the fix (start Docker Desktop / fix the driver), never a bare FAIL |
| 2 | Images cached | `docker image inspect node:22-alpine postgres:16-alpine --format '{{.Id}}'` | two ids | `docker pull node:22-alpine && docker pull postgres:16-alpine` |
| 3 | Port 8080 free | `node -e "require('net').createServer().once('error',()=>process.exit(1)).listen(8080,()=>process.exit(0))"` | exit 0 | Print what holds the port: `docker ps --format '{{.Names}} {{.Ports}}' \| grep 8080` (a stack left from an earlier run). Kill the listener **by port**, never by wrapper PID: macOS `pids=$(lsof -ti tcp:8080 \|\| true); [ -n "$pids" ] && kill $pids`; Linux `ss -ltnp` to find the listening PID, then `kill <pid>`. Then re-check refused: `curl -s http://localhost:8080/health` must fail with connection refused |
| 4 | GitHub CLI logged in | `gh auth status` | "Logged in" | `gh auth login` |
| 4b | **GitHub account shown** | `gh api user --jq .login` and `gh auth status` | prints the current account (any account works — it does not have to be `felix-le`, so a judge can run the harness on their machine); `gh auth status` shows who is Active. If not logged in, print that. Never a failure on its own | `gh auth login` |
| 5 | Git identity | `git config user.name && git config user.email` | both set | `git config --global user.name …` |
| 6 | Node for breaker tests | `node --version` | v22.18 or newer (event machine runs v24.21.0) | Install Node 22.18+ |
| 7 | Python for the hook | `python3 --version` | prints a version | Install Python 3 |
| 8 | Hook fires | `bash .claude/hooks/selftest.sh` | exit 0, every line PASS (11 today) | Re-copy `.claude/hooks/` from the harness repo |
| 9 | Harness files present | `ls CLAUDE.md .gitignore .claude/agents .claude/skills/flow .claude/commands tools/muse-review.sh tools/gemini-review.sh breaker-tests/helpers.ts` | all exist | Re-generate: `python3 harness-files/generate.py --out . --force` (inside `run/`; or extract the backup `../run-<version>.tgz`) |
| 9b | Muse API key | `bash tools/muse-review.sh --check` | prints `Muse API: ON` (exit 0). `OFF` (exit 1) is not a failure: the architect uses Opus | Copy `.env` (with `MUSE_AI_API`) into this folder by hand. Never print the key |
| 9c | Gemini API key | `bash tools/gemini-review.sh --check` | prints `Gemini API: ON` (exit 0). `OFF` is not a failure: Opus / Muse review without it | Add `GEMINI_AI_API` to `.env` by hand. Never print the key |
| 10 | Spec present (**SKIP before `/start` intake**; shows `SKIP`, not a failure) | `test -s work/spec.md` | file not empty | Run `/start` and paste the spec text or path (intake saves `work/spec.md`) |
| 11 | Auto-compact is on (print only, `check`) | — | Print: `Context: keep auto-compact ON (/config). The flow never stops for /compact; after a compaction the SessionStart hook re-injects STATUS.` | — |

**Organizer gate (D1), one switch for all external AI:** a key `ON` only means a key is present. Ask the human once: `>>> NEED YOU: Did the organizers allow third-party AI (Muse, Gemini)? (default: not allowed; waits for your reply)`. Not allowed or no answer → record `External AI: not allowed (organizer gate)`; Muse and Gemini are then OFF even with keys, and Opus reviews alone. Allowed → `External AI: allowed`; each reviewer whose key is ON is used. `/start` copies the three lines into STATUS. An answer after 09:30 does not change it.

End with: `PREFLIGHT: READY` or `PREFLIGHT: NOT READY — fix items <n>`, plus the `External AI`, `Muse API` and `Gemini API` lines. Write the same summary line at the end of the preflight log. When READY: run `python3 tools/make-beginning.py` (writes `beginning.html` for this run), then print: `Pages: beginning.html (this run's plan) · harness.html (harness overview) · next: type /start` (never when NOT READY).
