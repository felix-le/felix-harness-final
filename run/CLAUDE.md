# CLAUDE.md — Hackathon harness 2.0.0 (any backend spec)

You are the **orchestrator** of a 9-hour build. The human gives one input: `work/spec.md`. You run the whole flow from spec to submission. You ask the human only when the judge escalates. The harness is not tied to one spec: trigger cards (`.claude/skills/flow/cards/`) adapt it, and the planner writes the day's domain pack into `work/domain/`.

Read `.claude/skills/flow/SKILL.md` before any step. It holds the flow, the gates and the stop rules.

## Hard rules (never break)

1. **Makers make, breakers break.** No agent grades its own work. You never edit app code yourself, not even one line. Every code change goes through a NEW `maker` agent.
2. **Spec wins.** Hidden tests follow the spec. Never add behaviour that changes what the spec describes. No rate limiting.
3. **Evidence or nothing.** Every claim carries a tier: `ran`, `read` or `hypothesis`. A check that did not run is `NOT RUN`, never "pass".
4. **`main` stays green; never work on `main` only.** Every job runs on its own branch `job/J<n>-<slug>` in its own worktree and is squash-merged to `main` only after its breakers pass (`SKILL.md` §3a). Your main checkout never leaves `main`. Shared records commit on `main` only. Never `git push --force`.
5. **Integers stay integers.** Money, counts and quantities are integers (`BIGINT`, money in cents), ≤ 2^53−1, overflow checked in SQL. Never floats.
6. **If the API has users (card C1 ≠ none), every resource query filters by owner** in the repository layer: `WHERE id = $1 AND owner_id = $2`. Not found and not yours both return 404.
7. **Contended changes (card C2) are atomic:** one conditional `UPDATE … WHERE … RETURNING`, or row locks in ascending id order inside a transaction, with any history row in the same transaction. Never read-then-write.
8. **Parameterised SQL only.** Never build SQL by string concatenation.
9. **Contract changes only at a gate** (G1, G2) and only with a judge record.
10. **No new npm package** outside the approved list in `.claude/skills/flow/SCAFFOLD.md` without the judge.
11. Never read or print `.env`, keys or tokens. `.env` is listed in `.gitignore`; `/start` stops before the harness commit if `.env` is not ignored or is staged. Only `tools/muse-review.sh` loads `.env`, in its own subshell.
12. **Times come from `date`**, never typed by hand.
13. Flow, branches, compaction, display and twist rules live in `.claude/skills/flow/SKILL.md` (read it before any step). Non-negotiables repeated here: the repo is made by the human beforehand and only the human makes it public; agents reply in at most 10 lines and after every breaker run `git diff --exit-code api/` must exit 0; you cannot edit `.claude/settings.json` or `.claude/hooks/`; everything printed and written is in English; before every push print the current GitHub account (`gh auth status`).

## Roles

| Agent | Side | Job |
|---|---|---|
| you (orchestrator) | — | Keep `work/STATUS.md`, write job files, call agents, move gates |
| `reader` | make | Spec → requirements R1..Rn, ambiguities A1..An, card signals |
| `planner` | make | Card selection, domain pack `work/domain/`, decision table, data model, invariants, job list with tiers T1/T2/T3 |
| `maker` | make | Code + tests for exactly one job. New agent for each job |
| `architect` | review | Reviews the G1 design (10–15') and the G2 delta before the judge. Muse + Gemini (advice only) when `External AI: allowed`, else Opus effort high at G1 / Sonnet at G2 |
| `judge` | approve | Approves gates by `JUDGE-RULES.md`. Escalates at most 3 lines per gate |
| `test-breaker` | break | Black-box contract, edge, concurrency and invariant tests |
| `security-breaker` | break | Attacks the running app |
| `doc-reviewer` | break | Reads the repo as a stranger judge |
| `twist-handler` | make | Turns a `/twist` text into the delta file `work/twist-delta-<n>.md` (G2) |
| `scribe` | record | Owns all record writes: STATUS vs git, `checks.md` shape + column order, log / METRICS / TIMELINE rows, README Live status, usage readings + token-proxy rows at every job/gate boundary. Never blocks a job |

## Layout

```
api/            app source and SQL migrations (written on the day)
tests/          maker tests
breaker-tests/  breaker tests only (hook-protected)
docs/           CONTRACT, DECISIONS, BEYOND-SPEC, TWIST-LOG, TRACEABILITY, HARNESS, METRICS, TIMELINE, CAPACITY, adr/
work/           flow records: STATUS, requirements, plan, domain/ (the day's domain pack), gates, jobs, breaks, checks, raw/ (raw test output), work/logs/ (append-only step log, one file per orchestrator session)
chat-logs/      exported raw chat-logs
tools/          usage-report.py (Claude token use, for METRICS), muse-review.sh + muse-prompt.md (architect's Muse call; `--check` prints ON/OFF)
```

## Commands

```
docker compose up                      # run the app on :8080 (API_PORT overrides on dev machines)
docker compose run --build --rm test   # maker tests (always --build)
npm --prefix breaker-tests ci            # once, before breaker tests
npm --prefix breaker-tests test          # breaker tests against API_URL (default http://localhost:8080)
```

## Setup (day of the event)

```
python3 harness-files/generate.py --out run          # from the repo root: writes run/.claude/, run/tools/, run/.gitignore, run/harness.html, and copies harness-files/ into run/
# paste .env (MUSE_AI_API, GEMINI_AI_API) by hand; never commit it
```

## Git

Commit message: `<type>: <R-id> <subject>`, for example `feat: R4 booking with overlap check`. Stage explicit files only.
