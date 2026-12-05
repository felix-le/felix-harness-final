# Claude usage log

Calibration: tokens_per_point = tokens_U0_to_hit / (100 − U0_that_run). Seed (2026-12-03 practice, hypothesis): 44M / (100 − 23) ≈ 0.57M per point. Baseline (U_base%, base_utc) = (U0%, run_start_utc); reset at UX resume to (post-reset 5h%, 0 if not given; reset_utc). Replace the seed with measured values at the first real hit.

## Token proxy rows

| Time ET | Boundary | Tokens since baseline | Implied 5h % |
|---|---|---|---|
| 10:51 (15:51 UTC) | start (run_start, /start §4c) | 654680 | not given (U_base% not given; ≈ 1.15 points of seed calibration since base, not a %) · tier hypothesis |
| 14:42 (19:42 UTC) | job/gate boundary: s3 start, step 7 full break running | 153200157 | not given (U_base% not given; tokens since base ≈ 269 points of seed calibration at 0.57M/point, not a percent; this term alone exceeds 70 points) · tier hypothesis |
| 17:46 (22:46 UTC) | job/gate boundary: U3 after G3 SUBMIT (human not asked; token proxy) | 246015457 | not given (U_base% not given; tokens since base ≈ 432 points of seed calibration at 0.57M/point, not a percent; this term alone exceeds 70 points, flagged) · tokens tier ran, implied % tier hypothesis |

## U3 · 17:46 ET (22:46 UTC) · after G3 SUBMIT
- 5-hour: not given (human not asked at U3; token proxy row above)
- Weekly · all models: not given (human not asked at U3)
- Raw: > (none; human not asked, token proxy only)
