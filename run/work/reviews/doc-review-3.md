# Doc review 3 (G3, main f7adc46, 5-minute budget)

| # | Item | Result | Evidence |
|---|---|---|---|
| 1 | Run app and tests from README | PASS (read, via G3 evidence) | not re-run by me; break-G3-test.md: clean clone, no .env, /health 200, maker 537/0/0 (work/raw/g3-4-maker-clone.txt) |
| 2 | First 5 lines | PASS | README.md:1-9 (what, Run, Test; build and docs links at line 11) |
| 3 | Architecture | PASS (read) | README.md:78 text; diagram not re-checked |
| 4 | BEYOND-SPEC rows name passing tests | NOT RUN | 21 lines, tests not executed in budget |
| 5 | TRACEABILITY R to code+test | NOT RUN | not checked |
| 6 | HARNESS.md | NOT RUN | not read in budget |
| 7 | Broken links | PASS (ran) | script over README + docs/*.md: 0 broken relative links |
| 8 | No unsupported claims | PARTIAL | README.md:10 "Final G3 numbers are not yet produced (NOT RUN)" is stale, G3 runs exist |
| 9 | README test commands | PASS | README.md:28-29 |
| 10 | OpenAPI ops = CONTRACT endpoints | PASS (ran) | openapi.json operations 57; CONTRACT.md endpoint rows 57 |
| 11 | Numbers vs source | FAIL | see stale items below |
| 12 | Mermaid with real numbers | FAIL | README.md:91-102 stops at 535/535 and "G3 submit: NOT RUN yet"; G3 clean clone 537/0, 16 and 17 EST reruns and capacity at HEAD not shown; "rerun in progress" (README.md ~104) is stale |
| 13 | TIMELINE / defect table | NOT RUN | not compared to break files |
| 15 | Try-it curls | PARTIAL | not re-run by me; G3 evidence work/raw/g3-4-readme-curls.txt: 200/201/200/200/401. README.md:20 says curls are "tier read; the doc-reviewer runs them" |
| 16 | No stale state | FAIL | see below |

## Stale state found (the doc-review-2 failure class persists)
- docs/METRICS.md "Jobs": "30 merged of 30 planned", J30 "on job branch, not merged"; git log shows J30, J31, J32, J33 merged (87b4579, 42c612a, 8f37d7b, 289f2c9). Also "Breaker rounds 51 break files" vs ls work/breaks (57+ entries incl. G3 files, recount). "Time per step" ends at doc review 1.
- README.md:9 "step 8 docs (J31 and J32 merged; G3 in progress)": J33 also merged; STATUS.md:12 says G3 NO-SUBMIT pending C1-C5. Consistent in spirit, incomplete.
- STATUS.md:18 Last green commit 8f37d7b, evidence work/raw/g3-3-maker-main-up.txt (537/537 with app up). Later evidence: g3-4-maker-clone (clean clone 537/0 at 7b8090b) and 32c2c40/f7adc46 receiver files. Value valid by the suite-rule, but STATUS.md:40 still asks the orchestrator to confirm; README correctly defers to STATUS.
- STATUS.md:55 "Merged to main: J1-J6, J9, J11, J12 (9/15)" is an old line left in the file.
- break-G3-test.md has B4 "persists in MAKER suite" (maker flake X48/X52) and a clean-clone layout check exit 1 (12 unexpected files, g3-4). README never mentions the known maker flake in the judge section; a judge running the maker suite may see 1-3 failures (536/1, 534/3 in g3-2). Not stated honestly in README.

## Missed
Items 4, 5, 6, 13 not checked; curls not re-run; Mermaid numbers not matched line by line.

## Fixes (most important first)
1. Update README "How this was built" diagram and sources: add G3 reruns (537/0 clean clone, receiver files 4/4 green, capacity at HEAD), drop "NOT RUN yet" and "in progress".
2. Refresh docs/METRICS.md: jobs (J30-J33 merged), break-file count, time per step through G3.
3. State the maker-suite timing flake (B4/D1: 536/1, 534/3 in g3-2; 537/0 later) in the README judge section.
4. README.md:10 remove "Final G3 numbers not yet produced".
5. Remove STATUS.md:55 stale line; resolve the line-40 "orchestrator to confirm" note.
6. README.md:20 change "doc-reviewer runs them" to cite work/raw/g3-4-readme-curls.txt (ran).
7. Rerun doc review items 4, 5, 6, 13 with more time.
