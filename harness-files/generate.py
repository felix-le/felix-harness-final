#!/usr/bin/env python3
"""Generate the runnable harness (or the debate kit) from harness-files md. Stdlib only.

Usage:
  python3 harness-files/generate.py --out run                          # app harness into run/ inside this repo (never the repo root)
  python3 harness-files/generate.py --out run-dry                      # same, into run-dry/ for a dry-run
  python3 harness-files/generate.py --out <dir> --freeze               # same, then rewrite SHA256SUMS
  python3 harness-files/generate.py --kit debate --out run-debate      # Claude ⇄ Muse ⇄ Gemini debate kit (prep only)
  add --force to write into a non-empty folder / overwrite existing kit files.
  a folder without .git still generates: BUILD-REPORT records the no-git copy (--no-git accepted, not required).

Sources: generated-code.md + generated-templates.md (harness), kit/debate.md (kit).
Each section is a heading  ## `path`  followed by one fenced block (3 or 4 backticks, optional
info string); the block body is the file. A fence closes only on a line with exactly the same
number of backticks and nothing else, so nested 3-backtick fences inside 4-backtick bodies are kept.
`<harness-version>` is replaced by the text of harness-files/VERSION. A real .env is never written.
"""
from __future__ import annotations

import datetime
import hashlib
import re
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
HEADING = re.compile(r"^## `([^`]+)`\s*$")
OPEN = re.compile(r"^(`{3,4})[^`]*$")
EMPTY = ["chat-logs/.gitkeep", "work/logs/.gitkeep"]  # 0-byte files in BUILD §1 with no source block
PLACEHOLDER = "<harness-version>"
SUMS = HERE / "SHA256SUMS"


def fail(msg: str) -> None:
    print(f"FAIL {msg}", file=sys.stderr)
    sys.exit(1)


def parse(src: Path) -> dict[str, str]:
    """Return {path: content} from one source md. Fails on duplicates, missing or unclosed fences."""
    lines = src.read_text(encoding="utf-8").split("\n")
    files: dict[str, str] = {}
    i = 0
    while i < len(lines):
        m = HEADING.match(lines[i])
        if not m:
            i += 1
            continue
        path = m.group(1)
        if path in files:
            fail(f"{src.name}:{i + 1}: duplicate heading {path}")
        j = i + 1
        while j < len(lines) and not OPEN.match(lines[j]):
            if HEADING.match(lines[j]):
                fail(f"{src.name}:{i + 1}: heading {path} has no fenced block")
            j += 1
        if j >= len(lines):
            fail(f"{src.name}:{i + 1}: heading {path} has no fenced block")
        fence = OPEN.match(lines[j]).group(1)
        close = re.compile("^" + fence + r"\s*$")
        k = j + 1
        while k < len(lines) and not close.match(lines[k]):
            k += 1
        if k >= len(lines):
            fail(f"{src.name}:{j + 1}: unclosed fence for {path}")
        files[path] = "".join(line + "\n" for line in lines[j + 1:k])
        i = k + 1
    return files


def build_list() -> list[str]:
    """The fenced list under '## 1. Files to generate' in BUILD-HARNESS.md."""
    text = (HERE / "BUILD-HARNESS.md").read_text(encoding="utf-8")
    m = re.search(r"^## 1\. Files to generate\s*\n.*?^```\s*\n(.*?)^```\s*$", text, re.S | re.M)
    if not m:
        fail("BUILD-HARNESS.md: §1 file list not found")
    return [l.strip() for l in m.group(1).splitlines() if l.strip()]


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def write(out: Path, files: dict[str, str], force: bool) -> None:
    for rel, body in files.items():
        p = out / rel
        # .env.example is a generated template: a pre-existing copy is always overwritten.
        if p.exists() and not force and rel != ".env.example":
            fail(f"{p} exists (use --force to overwrite)")
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(body, encoding="utf-8")
        if body.startswith("#!"):
            p.chmod(0o755)


def source_commit(allow_no_git: bool = False) -> str:
    """harness-files HEAD at generation, recorded in BUILD-REPORT (P1-4).

    Generation must run on the day from whatever folder Felix has — including a
    copied/unzipped folder without .git, where /start creates the new GitHub repo
    from run/. With no git commit to record, generation proceeds and BUILD-REPORT
    records the no-git copy honestly instead of failing. (--no-git is still
    accepted; it is no longer required.)
    """
    try:
        r = subprocess.run(["git", "-C", str(HERE), "log", "-1", "--format=%h", "--", "."],
                           capture_output=True, text=True, timeout=10)
        dirty = subprocess.run(["git", "-C", str(HERE), "status", "--porcelain", "--", "."],
                               capture_output=True, text=True, timeout=10).stdout.strip()
        sha = r.stdout.strip()
    except Exception:
        sha, dirty = "", ""
    if not sha:
        version = (HERE / "VERSION").read_text(encoding="utf-8").strip()
        print(f"WARN no git commit found (folder is not a git checkout) — "
              f"BUILD-REPORT will record: no-git copy · version {version}", file=sys.stderr)
        return f"no-git copy · version {version} · commit not recorded"
    return sha + (" (+uncommitted changes)" if dirty else "")


def harness(out: Path, force: bool, freeze: bool, allow_no_git: bool = False) -> int:
    src_commit = source_commit(allow_no_git)  # fail before writing anything
    version = (HERE / "VERSION").read_text(encoding="utf-8").strip()
    files: dict[str, str] = {}
    for src in ("generated-code.md", "generated-templates.md"):
        for rel, body in parse(HERE / src).items():
            if rel in files:
                fail(f"{rel} defined in both sources")
            files[rel] = body
    for rel in EMPTY:
        files[rel] = ""
    expected = build_list()
    missing = sorted(set(expected) - set(files))
    extra = sorted(set(files) - set(expected))
    if missing or extra:
        fail(f"BUILD §1 mismatch: missing={missing} extra={extra}")
    if ".env" in files:
        fail("a source defines .env; a real .env is never generated")
    files = {k: v.replace(PLACEHOLDER, version) for k, v in files.items()}
    left = [k for k, v in files.items() if PLACEHOLDER in v]
    if left:
        fail(f"placeholder left in {left}")
    # A new app repo may already hold harness-files/ itself, .git, .env and what `gh repo create` adds.
    allowed = {HERE.name, ".git", ".env", ".env.example", ".DS_Store", "README.md", ".gitignore", "LICENSE"}
    if out.exists() and not force:
        other = sorted(p.name for p in out.iterdir() if p.name not in allowed)
        if other:
            fail(f"{out} already holds {other[:6]} (use --force to overwrite)")
    # Never generate into the felix-harness repo root: it would replace the project
    # README with the app template. Generate into run/ (or run-dry/) instead.
    # Re-generating inside an already generated run folder (BUILD-REPORT present) is fine.
    root_readme = out / "README.md"
    if (out == HERE.parent and not (out / "BUILD-REPORT.md").exists()
            and root_readme.exists()
            and "felix-harness" in root_readme.read_text(encoding="utf-8", errors="ignore")[:200]):
        fail("never generate into the repo root — use --out run (or run-dry) from the repo root")
    out.mkdir(parents=True, exist_ok=True)
    write(out, files, force=True)
    # The run folder must be self-contained: /start and the agents read
    # harness-files/QUESTIONS.md and commit harness-files/ with the harness.
    if not (out / HERE.name).exists():
        shutil.copytree(HERE, out / HERE.name,
                        ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))

    sums = {rel: sha(files[rel].encode("utf-8")) for rel in sorted(files)}
    manifest = "".join(f"{h}  {rel}\n" for rel, h in sums.items())
    (out / "MANIFEST.sha256").write_text(manifest, encoding="utf-8")
    if freeze:
        SUMS.write_text(manifest, encoding="utf-8")
        sha_result = f"FROZEN ({len(sums)} files written to harness-files/SHA256SUMS)"
    elif SUMS.exists():
        want = dict(reversed(l.split("  ", 1)) for l in SUMS.read_text(encoding="utf-8").splitlines() if l)
        bad = sorted(r for r in sums if want.get(r) != sums[r]) + sorted(set(want) - set(sums))
        sha_result = "PASS" if not bad else f"FAIL {len(bad)} files differ: {bad[:8]}"
    else:
        sha_result = "SKIP (no harness-files/SHA256SUMS yet)"

    report = (
        "# BUILD-REPORT\n\n"
        f"- Generated: {datetime.datetime.now().astimezone().isoformat(timespec='seconds')}\n"
        f"- From: harness-files commit {src_commit}\n"
        f"- Version: {version}\n"
        f"- Files: {len(files)} (BUILD §1: {len(expected)})\n"
        f"- SHA check vs harness-files/SHA256SUMS: {sha_result}\n"
        f"- Generated into: {out}\n"
        "- This report describes the generation output folder only. After copying files elsewhere, re-verify with: `sha256sum -c MANIFEST.sha256` (in the destination) — do not trust this report for any other directory.\n\n"
        "Next (BUILD-HARNESS §3, run inside this folder):\n"
        "`bash .claude/hooks/selftest.sh` · `node breaker-tests/helpers.selftest.ts` · "
        "`python3 tools/make-beginning.py --check` · `python3 tools/make-ending.py --check`\n"
    )
    (out / "BUILD-REPORT.md").write_text(report, encoding="utf-8")
    page = subprocess.run([sys.executable, str(out / "tools" / "make-harness-page.py")],
                          capture_output=True, text=True, timeout=60)
    if page.returncode != 0:
        fail(f"make-harness-page.py failed ({page.stderr.strip()[:200]})")
    print("harness.html + docs/HARNESS-OVERVIEW.md + docs/agents.html + docs/flow.html: written")
    print(f"generated {len(files)} files into {out} · version {version} · SHA {sha_result}")
    return 0 if not sha_result.startswith("FAIL") else 1


def kit(name: str, out: Path, force: bool) -> int:
    src = HERE.parent / "kit" / f"{name}.md"
    if not src.exists():
        fail(f"no kit {src}")
    files = parse(src)
    if ".env" in files:
        fail("a kit defines .env; a real .env is never generated")
    write(out, files, force)
    print(f"kit {name}: wrote {len(files)} files into {out}: {', '.join(sorted(files))}")
    return 0


def main() -> int:
    args = sys.argv[1:]

    def val(flag: str) -> str | None:
        if flag in args:
            i = args.index(flag)
            if i + 1 < len(args):
                return args[i + 1]
            fail(f"{flag} needs a value")
        return None

    out = val("--out")
    if not out:
        print(__doc__, file=sys.stderr)
        return 2
    outp = Path(out).expanduser().resolve()
    if outp == HERE or HERE in outp.parents:
        fail("--out must be outside harness-files/")
    force = "--force" in args
    k = val("--kit")
    if k:
        return kit(k, outp, force)
    return harness(outp, force, "--freeze" in args, "--no-git" in args)


if __name__ == "__main__":
    sys.exit(main())
