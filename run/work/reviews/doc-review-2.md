# Doc review 2 (step 8, main c2d3b5b)

| # | Item | Result | Evidence |
|---|---|---|---|
| 1 | Run app + tests | PARTIAL | App already up on :8080: GET /health 200 (ran). Did not run `docker compose up` / test suites in budget (NOT RUN) |
| 2 | First 5 lines | PASS | README.md:3-7 what/run/test; how built + docs on :12 |
| 3 | Architecture | PASS | README mermaid (~l.70-78) + paragraph l.78 |
| 4 | BEYOND-SPEC test passes | NOT RUN | rows name tests (read); not executed |
| 5 | TRACEABILITY | PARTIAL | 170 R rows (grep); 6 lines still contain `pending` |
| 6 | HARNESS honesty | PASS (read) | HARNESS.md sec 4/4b, limits stated; webhook line stale, see Consistency |
| 7 | Broken links | PASS | script over README + docs/*.md: 0 broken (ran) |
| 8 | No claim without evidence | PASS (read) | |
| 9 | README test commands | PASS | README l.27-28 |
| 10 | OpenAPI ops = CONTRACT endpoints | PASS | docs/openapi.json 57 ops (ran); CONTRACT 57 method rows; README.md:82 says 57 |
| 11 | Numbers vs source | PARTIAL | 535/535 b8e95d1 consistent across HARNESS.md:95, TIMELINE.md:83, FINAL-REPORT.md:28; METRICS "51 break files", 208,534,776 tokens not re-verified |
| 12 | How built Mermaid | PASS | README ~l.88-103 flowchart spec, G1 11:21, jobs, step 7 763/0/13, G2s, short 687/12, G3 NOT RUN. Round 1 FAIL closed. Numbers not all re-derived from logs |
| 13 | TIMELINE + defect table | PASS (read) | TIMELINE has rows to 16:08; HARNESS 4b present. Not diffed against all break-*.md |
| 15 | curl examples | PARTIAL | ran 1, 2, 5: health 200 `{"status":"ok"}`; register 201 `{user,token}` (fresh email); /api/me no token 401. Login/me (3,4) not run. Clean-clone/port override/down -v: no G3 evidence (NOT RUN) |
| 16 | Stale state | FAIL | see below |

## Round-1 must-fix status
1 TIMELINE filled: closed. 2 METRICS table filled: closed (some cells "—"; honest). 3 Mermaid: closed. 4 endpoint count: closed (57 everywhere). 5 live status head: closed (says "see git log"), but sha mismatch below. 6 TRACEABILITY pending: partly open (6 pending). 7 curl/G3: partly (3 of 5 curls ran; G3 not run, expected until G3). 8 drop Draft / 4b check: not verified. 9 BEYOND-SPEC run: open (NOT RUN by me too). 10 webhook NOT RUN in FINAL-REPORT: now wrong, see below.

## Consistency
- README.md:9 says last green commit `b7eccdb` "535/535 on b8e95d1"; work/STATUS.md:18 says `b8e95d1`. Mismatch (b7eccdb is J24a, STATUS.md:34 explains the choice of b8e95d1).
- Webhook files: commit c2d3b5b says run (delivery 6/6, transfer 5/5, real emits 4-5/5, X52 saw 9 attempts vs cap 5). Still stale as "not run / did not start": README.md:96-103 diagram ("2 files not run"), README.md:33/117 area ("2 breaker files need a receiver stack, NOT counted"), docs/FINAL-REPORT.md:54, docs/TIMELINE.md:84, METRICS (checked: no webhook-run row). The X52 drift (possible defect) is not recorded in README/HARNESS/FINAL-REPORT/DECISIONS (grep X52 only hits STATUS/TIMELINE old rows). work/raw/step7-short-webhooks.txt ends 4 passed / 1 failed, which is the only raw file; no raw file for delivery 6/6 or transfer 5/5 from this run.
- README.md:10 and FINAL-REPORT.md:53 say METRICS "still a template" but METRICS is filled (FINAL-REPORT.md:53 stale). METRICS Jobs row says J28 "not merged"; J28 is now merged (3cc6f8a). README live status still says "after doc review round 1".
- Commit count 73, 15 subjects mention J-numbers; METRICS "30 merged of 30" not checked against git log.

## Missed
Docker compose up, maker and breaker suites, BEYOND-SPEC tests, curls 3-4, G3 clean-clone, break-*.md vs HARNESS 4b diff, METRICS token/break-file counts.

## Fixes
1. README.md:9: set last green commit to `b8e95d1` (match STATUS.md:18).
2. Update webhook NOT RUN statements (README diagram + limits, FINAL-REPORT.md:54, TIMELINE.md:84 note) to the c2d3b5b result; save raw output to work/raw/ and link it.
3. Record the X52 attempt-count drift (9 vs cap 5) as an open finding with owner in HARNESS/FINAL-REPORT; do not call it a defect-free run.
4. FINAL-REPORT.md:53: METRICS is filled; fix TRACEABILITY pending cells (6).
5. METRICS Jobs row: J28 merged; README live status wording.
6. Run BEYOND-SPEC tests and curls 3-4, record outputs.
7. G3 clean-clone evidence for README judge steps (still NOT RUN).
