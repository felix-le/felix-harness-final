# Doc review 1 (step 8, main fea4ad1)

| # | Item | Result | Evidence |
|---|---|---|---|
| 1 | Run app + tests from README | NOT RUN | Docker/app not started in 5-min budget; commands are present in README.md:12-30 (tier read) |
| 2 | First 5 lines | PASS | README.md:1-8 What/Run/Test; "how built" and docs links on line 12 (How built points to harness, not a section) |
| 3 | Architecture | PASS | README "Architecture" mermaid + paragraph |
| 4 | BEYOND-SPEC rows name a passing test | PARTIAL | Rows name test files (tests/teams.test.ts etc.); tests not run by me (NOT RUN) |
| 5 | TRACEABILITY maps every R | FAIL | docs/TRACEABILITY.md has 27 lines and covers R146+ (teams) in table; R1-R145 are not listed as individual ids by my grep (145 ids missing, possibly grouped); breaker column says "pending J21 breaker" for rows although J21 and step 7 are done |
| 6 | HARNESS.md honesty | PASS (read) | HARNESS.md section 4/4b, "Guard proofs for J1-J3 and J13 were not run" is stated; says "Draft" |
| 7 | Broken links | PASS | script over README + docs/*.md + docs/adr: 0 broken relative links (ran) |
| 8 | No claim without evidence | PASS (read) | numbers carry raw file links; NOT RUN marked |
| 9 | README test commands | PASS | README.md:27-28 has `npm --prefix breaker-tests ci` and `docker compose run --build --rm test` |
| 10 | OpenAPI ops == CONTRACT endpoints | FAIL | openapi.json = 53 ops (ran); CONTRACT.md section 2 grep shows 57 method rows; README says "about 52" (README "API"). Three different numbers |
| 11 | Numbers vs source | PARTIAL | 535/535, 687/12/2 from work/raw not re-verified; 52 vs 53 mismatch |
| 12 | "How this was built" Mermaid diagram with real numbers | FAIL | section is a table, no Mermaid process diagram (spec, G1, jobs, breakers, G3); no gate times; G3 NOT RUN |
| 13 | TIMELINE + defect table | FAIL | docs/TIMELINE.md is 6 lines, header only, zero rows. HARNESS 4b exists; not cross-checked against break-*.md |
| 15 | Curl examples / judge steps vs G3 clean-clone | NOT RUN | G3 not run, so no clean-clone evidence for "no .env, port override, down -v" |
| 16 | Stale state | FAIL | README live status says main head 9ed079f, actual fea4ad1; "Last updated 16:06"; METRICS top table is entirely empty (docs/METRICS.md:7-20); TRACEABILITY "pending J21 breaker" |

## Missed
Did not start Docker, run curls, run maker/breaker suites, re-verify raw numbers, or diff HARNESS 4b against all break-*.md. The two webhook files (webhook-delivery, step7-webhooks-real) are correctly marked failing/NOT counted in README.

## Fixes (priority)
1. Fill docs/TIMELINE.md from work/logs and git log.
2. Fill METRICS top table or delete empty rows.
3. Replace README "How this was built" table with a Mermaid flow (spec, G1, jobs, breakers, G3) with real numbers.
4. Reconcile endpoint count: README (52), openapi (53), CONTRACT (57 rows); state one number.
5. Update README live status head to current commit.
6. TRACEABILITY: replace "pending J21 breaker" with the real breaker test; ensure R1-R145 are mapped individually or by explicit range rows.
7. Run the 5 curl examples and G3 clean-clone, then record the outputs.
8. State HARNESS 4b table vs break-*.md check; drop "Draft".
9. Run BEYOND-SPEC tests and record pass counts.
10. Mark the 2 webhook files NOT RUN in FINAL-REPORT too.
