#!/usr/bin/env python3
"""Generate static ending.html from run artifacts. Std-lib only, zero network."""
from __future__ import annotations

import html
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo


def link_src(path: str, line: int = 1, label: str | None = None) -> str:
    txt = html.escape(label or f"{path}:{line}")
    href = html.escape(f"{path}#L{line}")
    return f'<a href="{href}">{txt}</a>'


def read_table_rows(path: Path, rel: str) -> list[tuple[int, list[str]]]:
    if not path.exists():
        return []
    rows = []
    for i, ln in enumerate(path.read_text(encoding="utf-8", errors="replace").splitlines(), start=1):
        if ln.startswith("|") and not ln.startswith("|---"):
            cells = [c.strip() for c in ln.strip().strip("|").split("|")]
            rows.append((i, cells))
    return rows


def git_commits(root: Path) -> list[str]:
    r = subprocess.run(
        ["git", "-C", str(root), "log", "--oneline", "-n", "20"],
        capture_output=True, text=True, check=False,
    )
    return [ln for ln in r.stdout.splitlines() if ln.strip()] if r.returncode == 0 else []


def field(rows: list[tuple[int, list[str]]], name: str) -> str:
    """Value cell of the first row whose first cell equals name (STATUS/METRICS tables)."""
    for _ln, cells in rows:
        if cells and cells[0].strip().lower() == name.lower() and len(cells) > 1:
            return cells[1].strip()
    return ""


def git_one(root: Path, *args: str) -> str:
    r = subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, check=False)
    return r.stdout.strip() if r.returncode == 0 else ""


def g3_verdict(gate_text: str) -> str:
    """Read only the single machine line `Verdict: SUBMIT|NO-SUBMIT` (judge template). Body lines never count."""
    found = re.findall(r"(?m)^Verdict:\s*(SUBMIT|NO-SUBMIT)\s*$", gate_text)
    if len(found) == 1:
        return "G3 " + found[0]
    return "G3 verdict line missing" if not found else "G3 verdict ambiguous"


def et_time(iso: str) -> str:
    """git %cI → 'HH:MM ET' (America/Toronto). Unparseable → the raw value."""
    try:
        return datetime.fromisoformat(iso).astimezone(ZoneInfo("America/Toronto")).strftime("%H:%M ET")
    except (ValueError, TypeError):
        return iso


def banner(root: Path, status_rows, usage_rows) -> str:
    """ALL DONE completion banner (first block). Every value from its source file; missing = stated."""
    gate_file = root / "work" / "gates" / "gate-G3.md"
    if gate_file.exists():
        verdict = g3_verdict(gate_file.read_text(encoding="utf-8", errors="replace"))
    else:
        verdict = field(status_rows, "Gate") or "run ended (no G3 record)"
    iso = git_one(root, "log", "-1", "--format=%cI")
    when = et_time(iso) if iso else "unknown (no git log)"
    tag = "tag submission" if git_one(root, "tag", "-l", "submission") else "no submission tag"
    jobs = field(usage_rows, "Jobs (T1 / T2 / T3)") or field(usage_rows, "Jobs") or "see Metrics below"
    checks = read_table_rows(root / "work" / "checks.md", "work/checks.md")
    tests = "see Metrics below"
    for _ln, cells in reversed(checks):
        if cells and "full suite" in cells[0].lower() and len(cells) > 3:
            tests = cells[3]
            break
    return (
        f'<div class="card" style="border-color:{"#3fb950" if verdict == "G3 SUBMIT" else "#f85149"}">'
        '<h1 style="margin:0">ALL DONE</h1>'
        f'<p style="font-size:18px;margin:.5rem 0 0"><strong>{html.escape(verdict)}</strong> · '
        f'<span title="{html.escape(iso)}">{html.escape(when)}</span> · {html.escape(tag)} · jobs: {html.escape(jobs)} · '
        f'tests (last full suite, pass/fail/skipped): {html.escape(tests)}</p>'
        f'<p class="muted">Sources: {link_src("work/gates/gate-G3.md", 1, "work/gates/gate-G3.md")} · '
        f'{link_src("work/STATUS.md", 1, "work/STATUS.md")} · {link_src("docs/METRICS.md", 1, "docs/METRICS.md")} · '
        f'{link_src("work/checks.md", 1, "work/checks.md")} · git log</p></div>'
    )


def build_html(root: Path) -> str:
    status_rows = read_table_rows(root / "work" / "STATUS.md", "work/STATUS.md")
    usage_rows = read_table_rows(root / "docs" / "METRICS.md", "docs/METRICS.md")
    timeline_rows = read_table_rows(root / "docs" / "TIMELINE.md", "docs/TIMELINE.md")
    twist_file = root / "docs" / "TWIST-LOG.md"
    twist_text = twist_file.read_text(encoding="utf-8", errors="replace") if twist_file.exists() else "(none)"
    log_files = sorted((root / "work" / "logs").glob("*.md")) if (root / "work" / "logs").exists() else []
    commits = git_commits(root)

    def render_rows(rel: str, rows: list[tuple[int, list[str]]]) -> str:
        if not rows:
            return "<p><em>No rows recorded.</em></p>"
        body = "\n".join(
            "<tr>" + f"<td>{link_src(rel, ln, str(ln))}</td>"
            + "".join(f"<td>{html.escape(c)}</td>" for c in cells) + "</tr>"
            for ln, cells in rows
        )
        return f"<table><tbody>{body}</tbody></table>"

    log_links = " ".join(
        link_src(p.relative_to(root).as_posix(), 1, p.name) for p in log_files
    ) or "<em>none</em>"
    commit_items = "".join(f"<li><code>{html.escape(c)}</code></li>" for c in commits) or "<li><em>no git log</em></li>"

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Hackathon Run — Ending</title>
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
{banner(root, status_rows, usage_rows)}
<div class="card">
<h1>Run Summary (Ending)</h1>
<p><strong>Logs:</strong> {log_links} · <strong>Usage log:</strong> {link_src('work/usage-log.md', 1, 'work/usage-log.md')}</p>
</div>
<div class="card">
<h2>Status ({link_src('work/STATUS.md', 1, 'work/STATUS.md')})</h2>
{render_rows('work/STATUS.md', status_rows)}
</div>
<div class="card">
<h2>Metrics &amp; Usage ({link_src('docs/METRICS.md', 1, 'docs/METRICS.md')})</h2>
{render_rows('docs/METRICS.md', usage_rows)}
</div>
<div class="card">
<h2>Timeline ({link_src('docs/TIMELINE.md', 1, 'docs/TIMELINE.md')})</h2>
{render_rows('docs/TIMELINE.md', timeline_rows)}
</div>
<div class="card">
<h2>Twist Log ({link_src('docs/TWIST-LOG.md', 1, 'docs/TWIST-LOG.md')})</h2>
<pre>{html.escape(twist_text[:4000] + ("\n... [truncated: showing first 4000 of " + str(len(twist_text)) + " chars; full text in docs/TWIST-LOG.md]" if len(twist_text) > 4000 else ""))}</pre>
</div>
<div class="card">
<h2>Recent Commits</h2>
<ul>{commit_items}</ul>
</div>
</body>
</html>
"""


def main() -> int:
    args = sys.argv[1:]
    check = "--check" in args
    root = Path(next((a for a in args if not a.startswith("-")), ".")).resolve()
    out_html = build_html(root)
    if check:
        cases = [  # banner verdict fixture (Claude ⇄ Muse E9)
            ("# Gate G3\n\nVerdict: SUBMIT\n\n- check 4: NO-SUBMIT for that check (fixed)\n", "G3 SUBMIT"),
            ("# Gate G3\nVerdict: NO-SUBMIT\n- blocking: check 6\n", "G3 NO-SUBMIT"),
            ("# Gate G3\nSUBMIT\n", "G3 verdict line missing"),
            ("Verdict: SUBMIT\nVerdict: NO-SUBMIT\n", "G3 verdict ambiguous"),
        ]
        for text, want in cases:
            got = g3_verdict(text)
            if got != want:
                print(f"FAIL make-ending.py --check: verdict {got!r} != {want!r}")
                return 1
        if et_time("2026-12-05T20:27:00+00:00") != "15:27 ET":
            print("FAIL make-ending.py --check: ET time")
            return 1
        print(f"PASS make-ending.py --check ({len(out_html)} bytes, zero network, verdict fixture 4/4, ET time)")
        return 0
    out = root / "ending.html"
    out.write_text(out_html, encoding="utf-8")
    print(f"Wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
