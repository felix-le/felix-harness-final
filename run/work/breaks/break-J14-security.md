# break-J14-security (2026-12-05 12:35 EST, tier ran)
Verdict: PASS, 0 findings. 293 checks, 0 fail (work/raw/J14-security.txt) on a 5,000-order / 10,400-ticket dataset.
Covered on 8 list routes (public events, org events, org orders, me/orders, me/tickets, attendees, orgs, members):
- limit 0, -1, abc, 1.5, empty, 1e2, 0x10, " 5", "5 ", repeated limit, repeated/empty cursor -> 400 validation_error; 101, 100000 -> capped at 100; huge 20-digit -> capped or 400; +5 / 00005 handled (<=5 items or 400); never 5xx.
- Forged cursors (garbage, unsigned base64 JSON, SQL text, NUL, 70,000 chars, negative, huge number), tampered tail and middle of a real cursor -> 400.
- Cursor from list X replayed on every other list, and orgA cursor on orgB -> 400/404.
- Cross-org at scale: full walks show orgA orders/events contain no orgB rows and vice versa; ownerB reading orgA lists -> 404; non-member buyer -> 404; no token -> 401; me/orders and me/tickets only own rows (buyers 1, 2); public events only published.
- Walk of 5,000 orders: 5,000 unique ids, no duplicates.
Not covered: ledger list (route absent on this branch, J7). git diff --exit-code run/api/ = 0. No expired-cursor case: the contract defines no cursor expiry.
