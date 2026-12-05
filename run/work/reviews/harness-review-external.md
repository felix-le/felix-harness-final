# External harness review (reference only, pasted by the human 2026-12-05)

Handling rules from the human: reference only; "Fix:" lines and the fix order are suggestions, not decisions; decide via Muse + Gemini consult; apply only what is safe, local and appropriate; skip anything global, needing a re-run, or risking the build; do not stop the build; the 19:00 ET deadline wins.

Findings (summarised from the paste):
1. CRITICAL v2.0.0 unproven: 14-preflight-checks.md has 34 TODO items; RUNBOOK admits 1.1.0 unproven; no 1.1.0→2.0.0 changelog. Fix suggested: rehearsal run before bumping version.
2. CRITICAL hook only blocks Write/Edit/MultiEdit; Bash can bypass (echo > breaker-tests/x). Mitigation is words + git diff after breaker. Fix suggested: scripted post-breaker git diff --name-only allowlist check recorded in checks.md, or narrow breaker Bash.
3. HIGH "one rule one file" violated: model table and caps repeated across 02-agents, BUILD-HARNESS, 04-job-flow, 05-verify; drift: RUNBOOK 70% Sonnet switch vs 02-agents; 00-event weekday/timezone; INDEX mentions harness/ + kit/ dirs that do not exist; TARGET-TREE requires docs/FINAL-REPORT.md not defined in 11-docs-evidence. Fix suggested: single source + grep check.
4. HIGH generate.py never diffs 08-stack-scaffold §4b code against generated-code.md. Fix suggested: generate or diff-check.
5. HIGH 70% token proxy rests on hypothesis calibration (0.57M tokens/point). Fix suggested: measure, or treat as early warning only.
6. HIGH judge not independent: reads draft contract; same model family; external AI default OFF. Fix suggested: state in docs/HARNESS.md that the judge is an internal gate, not an independent scorer; drop "blind".
7. MEDIUM stack locked; escape hatch 30' unrealistic; scaffold copied from md code blocks. Fix suggested: automated generation test.
8. MEDIUM load/capacity numbers are hypotheses; G3 may drop unmeasured rows. Fix suggested: G3 gate file lists dropped rows + why; T1-invariant drop blocks clean SUBMIT.
9. MEDIUM G3 reuse parses @<sha> from a hand-edited checks.md cell. Fix suggested: work/last-green-sha.txt.
10. MEDIUM twist numbers are hypotheses. Fix suggested: rehearsal with a real twist.
11. LOW-MEDIUM no CI for harness-files. Fix suggested: minimal workflow for generate + selftests.

Run context: event in progress (build step 5, ~3.5 h to feature freeze 16:30, submit by 19:00). The orchestrator already runs `git diff --exit-code run/api/` after every breaker run and records breaker deviations in the run log. External AI is ON this run (Muse + Gemini).
