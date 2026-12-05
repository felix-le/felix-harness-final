# 01 — Core principles

**In short:** whoever builds never grades their own work; no claim without evidence; the spec always wins.

1. **Every maker has a separate breaker.** A maker never grades its own work.
2. **Breakers do not read the design reasoning.** A breaker sees only the spec, the CONTRACT and the running app. It reports failures with a reproduction and never fixes them.
3. **The orchestrator only coordinates.** Every code change, even one line, is made by a maker (Q118).
4. **A new maker for every job, a new breaker for every check**, so each context starts clean (Q13).
5. **The spec wins.** Hidden tests follow the spec. [EXTRA] behaviour must never change what the spec describes. A default in this core (for example 404 for "not yours") applies only when the spec is silent: an explicit spec or twist code wins over the default, and the conflict is recorded in DECISIONS.
6. **No evidence, no claim.** Every conclusion carries a tier: `ran` / `read` / `hypothesis`. Anything not run is `NOT RUN` (05-verify.md).
7. **A defect counts as fixed only when a breaker re-runs it and it passes.**
8. **`main` stays green** after every job (Q8).
9. **The harness lives entirely in the repo**, never in `~/.claude`.
   - The harness is **prepared before the event** (allowed by the organizers' rules, decided 30/11): md files, agent configs, settings, hooks, generic test scaffolding.
   - **App code** (routes, schema, migrations, spec tests) is written only on the day.
10. **Be honest about limits.** Any rule that is enforced only by words is stated as such in `docs/HARNESS.md` (Q132).
11. **Each rule lives in exactly one file.**
12. **English everywhere.** Every document, log line, record, commit message and terminal message is in English, whatever language the human types. Write for meaning, not word for word (Felix, 02/12).

## Requirement labels

| Label | Meaning | Do it? |
|---|---|---|
| [SPEC] | The spec requires it | Must |
| [IMPLIED] | The spec is silent, but it is needed so the app does not crash or get hacked | Should |
| [EXTRA] | Behaviour beyond the spec | Only if it changes nothing the spec describes |

Every [IMPLIED] item must carry the full chain **risk → decision → where in the code → proving test** in `docs/BEYOND-SPEC.md`. **No test, no row.**
