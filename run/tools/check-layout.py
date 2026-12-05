#!/usr/bin/env python3
"""Check the finished run's repo tree against harness-files/TARGET-TREE.md.

Reads the fenced `layout` block in TARGET-TREE.md (the single source of truth):
markers R/O/G/A/F/ROOT/C, phases step8/g3/submit, conditional `spec-public`.
Globs are anchored at the repo root and `**` crosses folders (no
PurePosixPath.match). Later-phase entries are allowed in earlier phases.

Usage:
  python3 tools/check-layout.py --phase step8            # after docs round 2
  python3 tools/check-layout.py --phase g3 --clean-clone # pre-G3 checklist
  python3 tools/check-layout.py --phase submit           # after make-ending + export, before the final push and tag
  python3 tools/check-layout.py --phase step8 --spec-public no
  python3 tools/check-layout.py --selftest
  --root <dir> and --tree <file> override the defaults (selftest only).
"""
from __future__ import annotations

import re
import subprocess
import sys
import tempfile
from pathlib import Path

PHASES = {"step8": 0, "g3": 1, "submit": 2}


def glob_to_regex(glob: str) -> re.Pattern:
    out = ""
    i = 0
    while i < len(glob):
        c = glob[i]
        if c == "*":
            if glob[i:i + 2] == "**":
                out += ".*"
                i += 2
                if i < len(glob) and glob[i] == "/":
                    i += 1
                continue
            out += "[^/]*"
        elif c == "?":
            out += "[^/]"
        elif c == "[":
            j = glob.find("]", i)
            out += glob[i:j + 1] if j > i else re.escape(c)
            i = j if j > i else i
        else:
            out += re.escape(c)
        i += 1
    return re.compile("^" + out + "$")


class Entry:
    def __init__(self, kind: str, pattern: str, phase: int = 0, key: str = ""):
        self.kind, self.pattern, self.phase, self.key = kind, pattern, phase, key
        self.regex = glob_to_regex(pattern)

    def matches(self, path: str) -> bool:
        return bool(self.regex.match(path))


def parse_tree(text: str) -> list[Entry]:
    m = re.search(r"^```layout\s*\n(.*?)^```\s*$", text, re.S | re.M)
    if not m:
        raise ValueError("TARGET-TREE.md: no fenced layout block")
    entries: list[Entry] = []
    for raw in m.group(1).splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        parts = line.split()
        kind = parts[0]
        phase = 0
        if parts and parts[-1] in ("@g3", "@submit"):
            phase = PHASES["g3"] if parts[-1] == "@g3" else PHASES["submit"]
            parts = parts[:-1]
        if kind == "ROOT":
            entries.append(Entry("ROOT", parts[1], phase))
        elif kind == "C":
            entries.append(Entry("C", parts[2], phase, parts[1]))
        elif kind in ("R", "O", "G", "A", "F"):
            entries.append(Entry(kind, parts[1], phase))
        else:
            raise ValueError(f"TARGET-TREE.md: unknown marker {kind!r} in {raw!r}")
    return entries


def tracked_files(root: Path) -> list[str]:
    r = subprocess.run(["git", "-C", str(root), "ls-files"], capture_output=True, text=True, timeout=30)
    if r.returncode != 0:
        raise RuntimeError(f"git ls-files failed in {root}: {r.stderr.strip()[:200]}")
    return sorted(l for l in r.stdout.splitlines() if l.strip())


def check(root: Path, tree_path: Path, phase: str, spec_public: str, clean_clone: bool) -> list[str]:
    failures: list[str] = []
    entries = parse_tree(tree_path.read_text(encoding="utf-8"))
    phase_n = PHASES[phase]
    files = tracked_files(root)
    file_set = set(files)
    active = [e for e in entries if e.phase <= phase_n]
    later = [e for e in entries if e.phase > phase_n]

    def allowed(path: str) -> bool:
        return any(e.matches(path) for e in active + later if e.kind in ("R", "O", "G", "A")) or \
            any(e.kind == "C" and e.key == "spec-public" and spec_public == "yes" and e.matches(path) for e in active + later)

    # ROOT allow-list: every top-level tracked entry must be named
    roots = {e.pattern for e in entries if e.kind == "ROOT"}
    for f in files:
        top = f.split("/")[0]
        if top not in roots:
            failures.append(f"unexpected top-level entry: {top} (from {f})")
    # required / group / conditional / forbidden
    for e in active:
        if e.kind == "R" and e.pattern not in file_set:
            failures.append(f"missing required file: {e.pattern}")
        elif e.kind == "G" and not any(e.matches(f) for f in files):
            failures.append(f"missing required group: {e.pattern}")
        elif e.kind == "C" and e.key == "spec-public":
            if spec_public == "yes" and e.pattern not in file_set:
                failures.append(f"missing required file (spec-public=yes): {e.pattern}")
            if spec_public == "no" and e.pattern in file_set:
                failures.append(f"forbidden file (spec-public=no): {e.pattern}")
        elif e.kind == "F" and any(e.matches(f) for f in files):
            bad = sorted(f for f in files if e.matches(f))
            failures.append(f"forbidden files match {e.pattern}: {', '.join(bad[:5])}")
    # unexpected tracked files
    for f in files:
        if not allowed(f):
            failures.append(f"unexpected file: {f}")
    # clean-clone comparison
    if clean_clone:
        with tempfile.TemporaryDirectory() as td:
            clone = Path(td) / "cc"
            r = subprocess.run(["git", "clone", "-q", str(root), str(clone)], capture_output=True, text=True, timeout=120)
            if r.returncode != 0:
                failures.append(f"clean clone failed: {r.stderr.strip()[:200]}")
            else:
                cloned = tracked_files(clone)
                if cloned != files:
                    only_here = sorted(set(files) - set(cloned))
                    only_clone = sorted(set(cloned) - set(files))
                    failures.append(f"clean-clone ls-files differs: only here {only_here[:5]}, only clone {only_clone[:5]}")
    return failures


def _run_selftest_case(name: str, tree: str, files: dict[str, str], phase: str, spec_public: str, expect_pass: bool) -> bool:
    with tempfile.TemporaryDirectory() as td:
        root = Path(td) / "repo"
        (root / "harness-files").mkdir(parents=True)
        (root / "harness-files" / "TARGET-TREE.md").write_text(tree, encoding="utf-8")
        for rel, body in files.items():
            p = root / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(body, encoding="utf-8")
        subprocess.run(["git", "-C", str(root), "init", "-q"], check=True)
        subprocess.run(["git", "-C", str(root), "config", "user.email", "t@t"], check=True)
        subprocess.run(["git", "-C", str(root), "config", "user.name", "t"], check=True)
        subprocess.run(["git", "-C", str(root), "add", "-A"], check=True)
        subprocess.run(["git", "-C", str(root), "commit", "-qm", "t"], check=True)
        failures = check(root, root / "harness-files" / "TARGET-TREE.md", phase, spec_public, False)
        passed = not failures
        ok = passed == expect_pass
        print(f"  {'PASS' if ok else 'FAIL'} selftest {name}: expected {'pass' if expect_pass else 'fail'}, got {'pass' if passed else 'fail: ' + '; '.join(failures[:2])}")
        return ok


def selftest() -> int:
    base_tree = """```layout
ROOT README.md
ROOT docs
ROOT work
ROOT harness-files
ROOT chat-logs
R README.md
R harness-files/TARGET-TREE.md
A work/logs/**
F logs/**
C spec-public work/spec.md
R docs/CONTRACT.md
R docs/openapi.json @g3
G docs/adr/[0-9][0-9][0-9][0-9]-*.md @g3
R chat-logs/all-dialogue.md @submit
R chat-logs/session-index.md @submit
```"""
    ok = True
    # spec-public both values
    ok &= _run_selftest_case("spec-public=yes, spec present", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": ""}, "step8", "yes", True)
    ok &= _run_selftest_case("spec-public=no, spec present", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": ""}, "step8", "no", False)
    ok &= _run_selftest_case("spec-public=no, spec absent", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": ""}, "step8", "no", True)
    # F logs/** must not match work/logs/x
    ok &= _run_selftest_case("F logs/** vs work/logs/x", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "work/logs/x.md": ""}, "step8", "yes", True)
    ok &= _run_selftest_case("F logs/** vs logs/x", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "logs/x.md": ""}, "step8", "yes", False)
    # later-phase file allowed early
    ok &= _run_selftest_case("later-phase openapi at step8", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}"}, "step8", "yes", True)
    # ADR 0010 at g3
    ok &= _run_selftest_case("ADR 0010 at g3", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}", "docs/adr/0010-foo.md": ""}, "g3", "yes", True)
    # missing required / unexpected file
    ok &= _run_selftest_case("missing CONTRACT", base_tree,
                             {"README.md": "", "work/spec.md": ""}, "step8", "yes", False)
    ok &= _run_selftest_case("unexpected file", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "stray.txt": ""}, "step8", "yes", False)
    # dialogue files required at submit, missing fails
    ok &= _run_selftest_case("dialogue present at submit", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}", "docs/adr/0010-foo.md": "", "chat-logs/all-dialogue.md": "", "chat-logs/session-index.md": ""}, "submit", "yes", True)
    ok &= _run_selftest_case("dialogue missing at submit", base_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}", "docs/adr/0010-foo.md": ""}, "submit", "yes", False)
    # B13: reports/ is allowed (A) at submit, never required
    reports_tree = base_tree.replace(
        "ROOT chat-logs\n",
        "ROOT chat-logs\nROOT reports\nA reports/**\n")
    ok &= _run_selftest_case("reports present at submit", reports_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}", "docs/adr/0010-foo.md": "", "chat-logs/all-dialogue.md": "", "chat-logs/session-index.md": "", "reports/README.md": "", "reports/FINAL-REPORT.md": ""}, "submit", "yes", True)
    ok &= _run_selftest_case("reports absent at submit", reports_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}", "docs/adr/0010-foo.md": "", "chat-logs/all-dialogue.md": "", "chat-logs/session-index.md": ""}, "submit", "yes", True)
    # B14: docs/FINAL-REPORT.md required at g3
    g3_tree = base_tree.replace(
        "R docs/openapi.json @g3\n",
        "R docs/openapi.json @g3\nR docs/FINAL-REPORT.md @g3\n")
    ok &= _run_selftest_case("FINAL-REPORT present at g3", g3_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}", "docs/adr/0010-foo.md": "", "docs/FINAL-REPORT.md": ""}, "g3", "yes", True)
    ok &= _run_selftest_case("FINAL-REPORT absent at g3", g3_tree,
                             {"README.md": "", "docs/CONTRACT.md": "", "work/spec.md": "", "docs/openapi.json": "{}", "docs/adr/0010-foo.md": ""}, "g3", "yes", False)
    print("PASS check-layout.py --selftest" if ok else "FAIL check-layout.py --selftest")
    return 0 if ok else 1


def main() -> int:
    args = sys.argv[1:]
    if "--selftest" in args:
        return selftest()
    phase = "step8"
    spec_public = "yes"
    clean_clone = False
    root = Path(__file__).resolve().parent.parent
    tree = root / "harness-files" / "TARGET-TREE.md"
    i = 0
    while i < len(args):
        if args[i] == "--phase" and i + 1 < len(args):
            phase = args[i + 1]; i += 2
        elif args[i] == "--spec-public" and i + 1 < len(args):
            spec_public = args[i + 1]; i += 2
        elif args[i] == "--clean-clone":
            clean_clone = True; i += 1
        elif args[i] == "--root" and i + 1 < len(args):
            root = Path(args[i + 1]); i += 2
        elif args[i] == "--tree" and i + 1 < len(args):
            tree = Path(args[i + 1]); i += 2
        else:
            i += 1
    if phase not in PHASES:
        print(f"FAIL unknown phase {phase!r}", file=sys.stderr)
        return 2
    if spec_public not in ("yes", "no"):
        print(f"FAIL --spec-public must be yes|no, got {spec_public!r}", file=sys.stderr)
        return 2
    try:
        failures = check(root, tree, phase, spec_public, clean_clone)
    except (ValueError, RuntimeError) as e:
        print(f"FAIL {e}", file=sys.stderr)
        return 2
    if failures:
        print(f"FAIL check-layout.py --phase {phase} ({len(failures)} problem(s)):")
        for f in failures:
            print(f"  - {f}")
        return 1
    print(f"PASS check-layout.py --phase {phase} (spec-public={spec_public})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
