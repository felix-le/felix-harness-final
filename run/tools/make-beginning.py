#!/usr/bin/env python3
"""Generate static beginning.html from harness files. Std-lib only, zero network."""
from __future__ import annotations

import html
import re
import sys
from pathlib import Path


def link_src(path: str, line: int = 1, label: str | None = None) -> str:
    txt = html.escape(label or f"{path}:{line}")
    href = html.escape(f"{path}#L{line}")
    return f'<a href="{href}">{txt}</a>'


def parse_agents(root: Path) -> list[dict[str, str]]:
    agents = []
    for p in sorted((root / ".claude" / "agents").glob("*.md")):
        lines = p.read_text(encoding="utf-8", errors="replace").splitlines()
        meta: dict[str, str] = {"file": p.relative_to(root).as_posix(), "line": "1"}
        if lines and lines[0].strip() == "---":
            for i, ln in enumerate(lines[1:], start=2):
                if ln.strip() == "---":
                    break
                if ":" in ln:
                    k, v = ln.split(":", 1)
                    meta[k.strip()] = v.strip()
                    if k.strip() == "model":
                        meta["line"] = str(i)
        agents.append(meta)
    return agents


def parse_steps(root: Path) -> list[tuple[int, list[str]]]:
    skill = root / ".claude" / "skills" / "flow" / "SKILL.md"
    if not skill.exists():
        return []
    rows = []
    in_steps = False
    for i, ln in enumerate(skill.read_text(encoding="utf-8", errors="replace").splitlines(), start=1):
        if ln.startswith("## 1. Steps"):
            in_steps = True
            continue
        if in_steps and ln.startswith("## "):
            break
        if in_steps and ln.startswith("|") and not ln.startswith("| Step") and not ln.startswith("|---"):
            cells = [c.strip() for c in ln.strip().strip("|").split("|")]
            if cells:
                rows.append((i, cells))
    return rows


def parse_stop_point(root: Path) -> tuple[str, int]:
    return "Event day (run to G3)", 0


def build_html(root: Path) -> tuple[str, int, int, str]:
    agents = parse_agents(root)
    steps = parse_steps(root)
    stop_txt, stop_line = parse_stop_point(root)
    stop_ref = html.escape(stop_txt)

    agent_cards = "\n".join(
        '<div class="card">'
        f"<strong>{link_src(a['file'], int(a['line']), a.get('name', a['file']))}</strong>"
        f"<div>Model: {html.escape(a.get('model', 'default'))} · Effort: {html.escape(a.get('effort', 'default'))}</div>"
        f'<div class="muted">Tools: {html.escape(a.get("tools", "-"))}</div>'
        "</div>"
        for a in agents
    )

    def step_card(ln: int, cells: list[str]) -> str:
        labels = ["Target", "Make", "Break / approve", "Output"]
        lines = "".join(
            f'<div><span class="label">{lab}:</span> {html.escape(val)}</div>'
            for lab, val in zip(labels, cells[1:])
        )
        return (
            '<div class="card">'
            f"<strong>{link_src('.claude/skills/flow/SKILL.md', ln, cells[0])}</strong>"
            f"{lines}</div>"
        )

    step_cards = "\n".join(step_card(ln, cells) for ln, cells in steps)

    doc = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Hackathon Run — Beginning</title>
<style>
body{{font-family:system-ui,sans-serif;background:#0b0f14;color:#e6edf3;max-width:920px;margin:2rem auto;padding:0 1rem;line-height:1.6;font-size:16px}}
a{{color:#58a6ff}}
.card{{background:#161b22;border:1px solid #30363d;border-radius:8px;padding:1rem 1.25rem;margin:1rem 0}}
.muted{{color:#9da7b1;font-size:14px}}
.label{{color:#9da7b1;font-size:13px;text-transform:uppercase;letter-spacing:.04em}}
table{{border-collapse:collapse;width:100%;margin:1rem 0}}
th,td{{border:1px solid #30363d;padding:6px 8px;text-align:left;font-size:14px}}
th{{background:#0d1117}}
pre,code{{background:#0d1117;color:#e6edf3}}
pre{{padding:10px;overflow:auto;border:1px solid #30363d;border-radius:6px}}
</style>
</head>
<body>
<div class="card">
<h1>Run Plan (Beginning)</h1>
<p><strong>Mode / Stop point:</strong> {stop_ref}</p>
<p class="muted">Sources: {link_src('.claude/skills/flow/SKILL.md', 1, 'SKILL.md steps')} · <a href="harness.html">harness.html</a> (full harness overview)</p>
</div>
<h2>Team ({len(agents)} agents)</h2>
{agent_cards}
<h2>Steps ({link_src('.claude/skills/flow/SKILL.md', 1, str(len(steps)) + ' steps')})</h2>
{step_cards}
</body>
</html>
"""
    return doc, len(agents), len(steps), stop_txt


def main() -> int:
    args = sys.argv[1:]
    check = "--check" in args
    root = Path(next((a for a in args if not a.startswith("-")), ".")).resolve()
    out_html, n_agents, n_steps, stop_txt = build_html(root)
    if check:
        if n_agents == 0:
            sys.exit("FAIL: 0 agents parsed from .claude/agents/*.md")
        if n_steps == 0:
            sys.exit("FAIL: 0 steps parsed from .claude/skills/flow/SKILL.md (## 1. Steps)")
        print(f"PASS make-beginning.py --check (agents={n_agents}, steps={n_steps}, stop='{stop_txt}', {len(out_html)} bytes, zero network)")
        return 0
    out = root / "beginning.html"
    out.write_text(out_html, encoding="utf-8")
    print(f"Wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
