#!/usr/bin/env python3
"""Claude usage report for one run. Read-only.

Reads the session logs Claude Code keeps in ~/.claude/projects/<dir>/
(main sessions *.jsonl, subagents in <session>/subagents/*.jsonl with a
.meta.json naming the agent type) and prints a markdown report:
tokens per session, per agent type and per model, session/subagent counts.

Usage:
  python3 tools/usage-report.py [PROJECT_DIR] [--since ISO_TIME]
  PROJECT_DIR defaults to the current directory.
  --since keeps only messages at or after that time (e.g. 2026-12-02T15:00:00Z).

It cannot read the 5-hour or weekly limit %. Record those by hand from /usage
(see docs/METRICS.md, "Claude usage").
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from collections import defaultdict
from pathlib import Path

KEYS = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens"]


def parse_time(s: str) -> datetime:
    d = datetime.fromisoformat(s.strip().replace(" ", "T").replace("Z", "+00:00"))
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)  # no zone = UTC


def project_log_dir(project: Path) -> Path:
    root = Path.home() / ".claude" / "projects"
    path = str(project.resolve())
    guess = root / "".join(c if c.isalnum() else "-" for c in path)
    if guess.is_dir():
        return guess
    # Long paths are shortened by Claude Code: find the folder whose logs have this cwd.
    for log in root.glob("*/*.jsonl"):
        with log.open(encoding="utf-8", errors="replace") as f:
            for line in f:
                if '"cwd"' in line:
                    try:
                        if json.loads(line).get("cwd") == path:
                            return log.parent
                    except json.JSONDecodeError:
                        pass
                    break
    return guess


def read_usage(path: Path, since: datetime | None):
    """Yield (timestamp, model, usage) once per assistant message id."""
    seen = set()
    with path.open(encoding="utf-8", errors="replace") as f:
        for line in f:
            try:
                d = json.loads(line)
            except json.JSONDecodeError:
                continue
            msg = d.get("message")
            if d.get("type") != "assistant" or not isinstance(msg, dict) or "usage" not in msg:
                continue
            ts = d.get("timestamp", "")
            if since and (not ts or parse_time(ts) < since):
                continue
            mid = msg.get("id") or d.get("uuid")
            if mid in seen:
                continue
            seen.add(mid)
            yield ts, msg.get("model", "?"), msg["usage"]


def add(acc, u):
    for k in KEYS:
        acc[k] += u.get(k) or 0
    acc["messages"] += 1


def total(acc):
    return sum(acc[k] for k in KEYS)


def fmt(n):
    return f"{n:,}"


def row(name, acc, runs=None):
    r = f" {fmt(runs)} |" if runs is not None else ""
    return (f"| {name} |{r} {fmt(acc['messages'])} | {fmt(acc['input_tokens'])} | "
            f"{fmt(acc['cache_creation_input_tokens'])} | {fmt(acc['cache_read_input_tokens'])} | "
            f"{fmt(acc['output_tokens'])} | {fmt(total(acc))} |")


HEAD = ("| {} | Msgs | Input | Cache write | Cache read | Output | Total |\n"
        "|---|---|---|---|---|---|---|")
HEAD_RUNS = ("| {} | Runs | Msgs | Input | Cache write | Cache read | Output | Total |\n"
             "|---|---|---|---|---|---|---|---|")


def main():
    args = sys.argv[1:]
    one_line = False
    if "--one-line" in args:
        one_line = True
        args.remove("--one-line")
    since = None
    if "--since" in args:
        i = args.index("--since")
        since = parse_time(args[i + 1])
        del args[i:i + 2]
    project = Path(args[0]) if args else Path.cwd()
    logdir = project_log_dir(project)
    if not logdir.is_dir():
        sys.exit(f"No logs at {logdir}")

    new = lambda: defaultdict(int)
    by_session, by_agent, by_model, grand = {}, defaultdict(new), defaultdict(new), new()
    first, last = None, None
    sessions = subagents = 0
    runs_by_agent = defaultdict(int)

    def take(path, agent, sess_acc):
        nonlocal first, last
        got = False
        for ts, model, u in read_usage(path, since):
            got = True
            for acc in (sess_acc, by_agent[agent], by_model[model], grand):
                add(acc, u)
            first = ts if first is None or ts < first else first
            last = ts if last is None or ts > last else last
        return got

    for main_log in sorted(logdir.glob("*.jsonl")):
        sid = main_log.stem
        acc = new()
        used = take(main_log, "main (orchestrator)", acc)
        subdir = logdir / sid / "subagents"
        for sub in sorted(subdir.glob("*.jsonl")) if subdir.is_dir() else []:
            meta = sub.with_name(sub.stem + ".meta.json")
            agent = "?"
            if meta.exists():
                try:
                    agent = json.loads(meta.read_text()).get("agentType", "?")
                except json.JSONDecodeError:
                    pass
            if take(sub, agent, acc):
                subagents += 1
                runs_by_agent[agent] += 1
                used = True
        if used:
            sessions += 1
            by_session[sid] = acc

    if one_line:
        print(
            f"USAGE total={total(grand)} out={grand['output_tokens']} "
            f"cache_read={grand['cache_read_input_tokens']} "
            f"sessions={sessions} subagents={subagents}"
        )
        return
    makers = by_agent.get("maker")
    print("## Claude usage (from session log files)\n")
    print(f"- Log folder: `{logdir}`")
    print(f"- Window: {first} → {last}" + (f" (since {since.isoformat()})" if since else ""))
    print(f"- Main sessions: {sessions} · Subagent runs: {subagents}")
    print(f"- Total tokens: {fmt(total(grand))} (output {fmt(grand['output_tokens'])})")
    if makers:
        n = runs_by_agent["maker"]
        print(f"- Maker runs: {n} · Average tokens per maker: {fmt(total(makers) // max(n, 1))}")
    print()
    for title, table in (("Agent", by_agent), ("Model", by_model), ("Session", by_session)):
        with_runs = title == "Agent"
        print((HEAD_RUNS if with_runs else HEAD).format(title))
        for name, acc in sorted(table.items(), key=lambda kv: -total(kv[1])):
            r = (sessions if name == "main (orchestrator)" else runs_by_agent[name]) if with_runs else None
            print(row(name, acc, r))
        print()
    print("Total = input + cache write + cache read + output. Cache read is billed at a "
          "much lower rate than input. Level: ran.")


if __name__ == "__main__":
    main()
