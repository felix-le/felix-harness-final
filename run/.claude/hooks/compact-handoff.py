#!/usr/bin/env python3
"""SessionStart hook (matcher "compact"): after an automatic compaction, print the
5-line handoff from work/STATUS.md and the last log line, so the orchestrator resumes
from disk instead of trusting the summary (SKILL.md §3c).

Stdout of a SessionStart hook is added to the context. Never fails the session:
any error prints a short note and exits 0. Reads no secrets.
"""
import os
import sys
from pathlib import Path


def field(status: str, name: str) -> str:
    for line in status.splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) >= 2 and cells[0] == name:
            return cells[1]
    return "?"


def main() -> int:
    root = Path(os.environ.get("CLAUDE_PROJECT_DIR", "."))
    status_p = root / "work" / "STATUS.md"
    if not status_p.exists():
        print("[compact-handoff] no work/STATUS.md yet: nothing to resume.")
        return 0
    s = status_p.read_text(encoding="utf-8", errors="replace")
    last_log = ""
    log_files = sorted((root / "work" / "logs").glob("*_s*.md")) if (root / "work" / "logs").exists() else []
    if log_files:
        lines = [l for l in log_files[-1].read_text(encoding="utf-8", errors="replace").splitlines() if l.strip()]
        last_log = lines[-1] if lines else ""
    print("CONTEXT WAS COMPACTED. Resume from disk, not from the summary (SKILL.md §3c):")
    print(f"1. Where we are: step {field(s, 'Step')} · job {field(s, 'Job')} · branch {field(s, 'Branch')}")
    print(f"2. Last gate: {field(s, 'Gate')} · last green commit {field(s, 'Last green commit')} (check with git log)")
    print(f"3. Next fixed time: {field(s, 'Next fixed time')} · timebox {field(s, 'Timebox')}")
    print(f"4. Waiting on: {field(s, 'Open escalations')}")
    print(f"5. Last log line: {last_log or '?'}")
    print("If a job was running: re-issue its job file path and continue from STATUS and git log.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:  # never block the session
        print(f"[compact-handoff] could not read STATUS ({type(e).__name__}); read work/STATUS.md and git log yourself.")
        sys.exit(0)
