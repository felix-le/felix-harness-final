# Index — work/

One line per file group: what lives there, who writes it. The scribe keeps this current at step 8 (one line per file group with count + link).

| File / group | Written by | What lives there |
|---|---|---|
| `STATUS.md` | orchestrator | Current step, job, gate, timebox, last green commit, External AI, Muse / Gemini ON/OFF |
| `spec.md` | orchestrator (from the human's paste or path) | The spec text verbatim + source + SHA-256 |
| `requirements.md` | reader | R1..Rn requirements and A1..An ambiguities |
| `plan.md` | planner | Decision table, contract draft, data model, invariants, jobs |
| `checks.md` | everyone | Every check run, with tier `ran` / `read` / `hypothesis` |
| `usage-log.md` | scribe | Usage readings (U0, U3) + token-proxy rows |
| `domain/` | planner | Domain pack (3 files: contract decisions, invariants, attack cases) |
| `jobs/` | orchestrator | One job file per maker job |
| `gates/` | judge | Gate decisions with the rule applied |
| `reviews/` | architect / doc-reviewer | Architecture reviews + doc-review rounds |
| `breaks/` | breakers | Failures with curl repro, and guard proofs |
| `logs/` | scribe | Per-step log files + preflight logs |
| `raw/` | maker / breaker | Raw command output the judge relies on (e.g. Vitest runs) |
| `templates/` | harness | Blank templates for the files above |
