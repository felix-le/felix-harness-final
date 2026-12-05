# 00 — The event, 5 Dec (weekday still to confirm, see §7)

**Official source (read 02/12):** the organizers' Luma page `https://luma.com/o8vtmi41`. Contact: the **"Contact the Host"** button on Luma (no email shown). Hosts: Medina (P2 Hosts) and Antler Canada. Registration needs approval; the user **was approved** (02/12).

Older source: https://allevents.in/toronto/antler-x-medina-harness-hackathon-and-recruiting-event/4700031123407645 (a third-party listing, read 30/11/2026). The content below is **restated in full** from that page, not copied word for word. The page does not link to any official source (Luma, Eventbrite or the organizers' site).

## 1. General information

| Item | Content |
|---|---|
| Name | Antler x Medina: Harness Hackathon & Recruiting Event |
| Organisers | Antler and Medina (only in the title, no further information) |
| Date | Saturday 5 Dec 2026 |
| Time | 10:00 – 19:00, Toronto time (ET) |
| Place | Antler office, 214 King Street West, Toronto, ON |
| Fee | Listed as 0 USD |
| Registration | On Luma, **needs organiser approval**. The user **was approved** (02/12) |
| Format | **Solo**, no teams |
| Food | Food and drinks provided |
| Audience | People who **already build with coding agents** and can ship real work with AI |

## 2. How it works

- Everyone builds **the same app** from **the same spec**. The spec is revealed only at kickoff.
- Then participants try to **break the app they built**.
- **Twist:** in the middle of the day the organisers add a new requirement to the spec.
- **The harness may be prepared in advance. The app's code must be written on the day.**
- Tools: **any coding agent and any tool** may be used. The page names no particular stack.
- **Luma (official):** the prepared harness consists of agent configuration, CLAUDE.md, skills, **test scaffolding**, prompts, and the page calls it the centre of the event. App code is written on the day.

## 3. Judging criteria (the page gives no weights)

| # | Criterion | The harness answers with |
|---|---|---|
| 1 | Hidden test suite | test-breaker, CONTRACT, `05-verify.md` |
| 2 | Security | security-breaker, `09-security.md` |
| 3 | Correctness under load | test-breaker (concurrency), `10-load.md` |
| 4 | Architecture and documentation, read by the judges. **The person with the best documentation gets extra credit** | doc-reviewer, `11-docs-evidence.md` |

- Speed counts, but **being fast alone is not enough**.
- The organisers clone the repos to judge them **after the event**.

## 4. Submission requirements (without these, nothing is judged)

1. A **public** repo. At the end of the day submit the repo link.
2. The app starts with `docker compose up`, **with no other setup step**. If it cannot start, it cannot be judged.
3. The repo contains the **harness files**: agent configuration, CLAUDE.md, skills, **test scaffolding**, prompts.
4. The repo contains the **chat logs** of the coding sessions.

**Bring:** laptop, GitHub account, Docker installed.

## 5. Prizes and recruiting

- Places 1, 2 and 3 receive medals. No cash prizes.
- Several companies in Antler's portfolio are hiring and send representatives.
- Each participant's score is treated as **a direct sample of work**. Strong results are introduced to the recruiting teams.

## 6. Schedule

| Time | Content |
|---|---|
| 5 Dec, 10:00 | Kickoff, spec revealed (the page gives no specific kickoff time) |
| Middle of the day | Twist |
| 5 Dec, 19:00 | End, submit the repo link |
| Next day (~6 Dec) | Winners announced |
| About one week later | The organisers publish a roundup of the harnesses and practices of the top submissions |

## 7. Unclear points on the page

- **Weekday: NOT CERTAIN.** A third-party page says both Saturday and Friday; **Luma says "Friday, December 5"**. 5 Dec 2026 is a **Saturday**; 5 Dec 2025 was a Friday (checked with `python3` datetime). An AI reviewer thinks the page has a typo (hypothesis). The user should check the date in the approval email or the Luma calendar.
- **Time zone:** the page writes `+00:00` (UTC), which conflicts with the Toronto venue. Almost certainly 10:00–19:00 ET.
- **AI accounts:** the page does not say whether the organisers provide Claude accounts, credits or neither. Since it says "use any agent you like", most likely **your own account** must be used.
- Organiser contact: the "Contact the Host" button on Luma. No weights for the criteria. No kickoff time and no deadline other than "end of the day".
- **Asked of the organisers (02/12, no answer yet):** (1) may the harness contain shared sample code (server setup, error handling)? (2) may a GitHub repo be created beforehand with only the harness? (3) may the harness call a third-party AI model through an API (Meta's Muse) for review? (4) do they provide personal AI accounts or credits? The answers affect `08-stack-scaffold.md` (sample code) and the `architect` agent (`02-agents.md`, organiser gate D1).

## 8. Consequences for the harness (compared with earlier notes)

| Earlier note | The page says | Consequence |
|---|---|---|
| "The harness is only md files" (our own assumption) | The harness includes agent configuration, **test scaffolding**, prompts, and may be prepared in advance (Luma confirmed, 02/12) | **Decided (30/11): prepare it in advance.** Hooks, settings, agent configuration and the generic test scaffolding (the breaker-test framework, `05-verify.md §5b`) are prepared beforehand. App code is written on the day; sample server code stays as code blocks in md until the organisers answer question (1) |
| TS, React, RN/Expo, Fastify, PostgreSQL, Docker stack | The page names no stack | The stack is **our own choice**, not an organiser requirement. Check where the stack information came from |
| Which AI account to use was unknown | Any agent you like | Almost certainly your own account. Still worth asking the organisers |

## 9. Research (ours, not on the page)

- No previous edition. The closest precedent is **Rinha de Backend** (a bank API, docker-compose, load tests, balance invariants).
- Lessons:
  - Judges require things the spec does not mention. When the spec is silent, follow the **common convention**.
  - Winning teams are the ones that **hold up when attacked**.
  - The most common hole in agent-written code is **IDOR** (access to other users' objects).

| Predicted spec | Probability | Core invariant |
|---|---|---|
| Ledger / balance | ~35% | Balance never negative, total money conserved |
| Booking with no overlapping slots | ~30% | No double-booked time slot |
| Multi-group tasks | ~20% | No cross-group access (IDOR) |
| Other | ~15% | — |

No sample spec is part of the core.
Common frame: auth → ownership check → validation → writes in a transaction with invariants → one JSON error shape. API first, minimal UI (Q28).

## 10. Analysis of the day's spec

*Empty. Fill in after the spec is received at 10:00 on 5 Dec: R1..Rn, A1..An, differences from the practice spec.*
