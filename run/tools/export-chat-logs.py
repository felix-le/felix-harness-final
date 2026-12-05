#!/usr/bin/env python3
"""Export Claude Code chat logs into chat-logs/ (run by the scribe).

Copies the session files Claude Code keeps in ~/.claude/projects/<dir>/
(main sessions <session>.jsonl, subagents in <session>/subagents/*.jsonl)
since run_start into chat-logs/ (mirrored), writes one .md per session,
and redacts keys, every .env value, emails and the home path.
Fails with file:line on any leftover secret.
Also writes the dialogue files, generated from the same main-session
jsonl in the same run, with the same redaction:
chat-logs/all-dialogue.md (all main sessions merged, in time order) and
chat-logs/session-index.md (index of sessions, then one section per
session). Every turn is `Felix: <verbatim>` then `Claude: <one-line
summary>`. Only main sessions inside the run window; subagent chats
and sessions outside the window are excluded. Both files are for the
judges in the submitted repo, never for a public page.

Usage:
  python3 tools/export-chat-logs.py [PROJECT_DIR] [--since ISO_TIME] [--out chat-logs]
  python3 tools/export-chat-logs.py --selftest
  PROJECT_DIR defaults to the current directory.
  --since keeps only messages at or after that time (e.g. run_start_utc).
  --claude-home overrides ~/.claude (selftest only).
"""
from __future__ import annotations

import json
import re
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
BEARER_RE = re.compile(r"Bearer\s+[A-Za-z0-9._\-~+/=]{8,}")
SK_RE = re.compile(r"sk-[A-Za-z0-9\-_]{8,}")


def parse_time(s: str) -> datetime:
    d = datetime.fromisoformat(s.strip().replace(" ", "T").replace("Z", "+00:00"))
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def project_log_dir(project: Path, claude_home: Path | None = None) -> Path:
    root = (claude_home or Path.home() / ".claude") / "projects"
    path = str(project.resolve())
    guess = root / "".join(c if c.isalnum() else "-" for c in path)
    if guess.is_dir():
        return guess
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


def env_values(project: Path) -> list[str]:
    vals: list[str] = []
    env = project / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8", errors="replace").splitlines():
            line = line.strip()
            if line.startswith("export "):
                line = line[7:]
            if "=" in line and not line.startswith("#"):
                v = line.split("=", 1)[1].strip().strip('"').strip("'")
                if len(v) >= 4:
                    vals.append(v)
    return sorted(set(vals), key=len, reverse=True)


def redact(text: str, secrets: list[str], home: str) -> str:
    for s in secrets:
        if s:
            text = text.replace(s, "***")
    if home:
        text = text.replace(home, "***HOME***")
    text = BEARER_RE.sub("Bearer ***", text)
    text = SK_RE.sub("***", text)
    text = EMAIL_RE.sub("***@***", text)
    return text


def leftovers(path: Path, secrets: list[str], home: str) -> list[str]:
    hits: list[str] = []
    for n, line in enumerate(path.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
        reasons = []
        for s in secrets:
            if s and s in line:
                reasons.append("env value")
        if home and home in line:
            reasons.append("home path")
        if BEARER_RE.search(line):
            reasons.append("Bearer token")
        if SK_RE.search(line):
            reasons.append("sk- key")
        if EMAIL_RE.search(line):
            reasons.append("email")
        if reasons:
            hits.append(f"{path}:{n}: leftover {', '.join(sorted(set(reasons)))}")
    return hits


SUMMARY_MAX = 200


def _blocks(content):
    if isinstance(content, str):
        return [{"type": "text", "text": content}]
    if isinstance(content, list):
        return [b for b in content if isinstance(b, dict)]
    return []


def _is_meta(entry: dict) -> bool:
    return bool(entry.get("isMeta")) or bool(entry.get("message", {}).get("isMeta"))


def summarize_assistant(text_parts: list[str], tool_count: int, last_tool_result: str) -> str:
    """One-line Claude summary for a turn. Rule (fixed, do not paraphrase):
    take the last non-empty line of the assistant's final text, truncated
    to SUMMARY_MAX chars. A turn with no assistant text is tool-only:
    "Ran N tool(s), result <first line of the last tool result, max 80
    chars>". A turn with neither text nor tools: "No reply."
    """
    text = "\n".join(p for p in text_parts if p.strip())
    if text.strip():
        last = [ln.strip() for ln in text.splitlines() if ln.strip()][-1]
        return last if len(last) <= SUMMARY_MAX else last[:SUMMARY_MAX - 1] + "…"
    if tool_count:
        y = [ln.strip() for ln in last_tool_result.splitlines() if ln.strip()]
        head = y[-1] if y else ""
        if len(head) > 80:
            head = head[:79] + "…"
        noun = "tool" if tool_count == 1 else "tools"
        return f"Ran {tool_count} {noun}, result {head}" if head else f"Ran {tool_count} {noun}."
    return "No reply."


def parse_dialogue_turns(records: list[dict], since: datetime | None) -> list[dict]:
    """Group one main session's jsonl records into turns.

    A turn starts at a user message that carries at least one text block
    (that is Felix chatting). User messages that only carry tool results
    belong to the open turn: their text is the tool result of that turn.
    Assistant messages add text, count tool uses, and keep the last tool
    result text for the tool-only summary rule. Messages before `since`
    are dropped; meta messages are dropped.
    """
    turns: list[dict] = []
    cur: dict | None = None
    last_ts = ""
    for rec in records:
        if _is_meta(rec):
            continue
        ts = rec.get("timestamp", "")
        if since and ts:
            try:
                if parse_time(ts) < since:
                    continue
            except ValueError:
                pass
        if ts:
            last_ts = ts
        kind = rec.get("type", "")
        msg = rec.get("message") or {}
        blocks = _blocks(msg.get("content"))
        if kind == "user":
            texts = [b.get("text", "") for b in blocks if b.get("type") == "text"]
            results = [b.get("text", "") or b.get("content", "") for b in blocks if b.get("type") == "tool_result"]
            if texts and any(t.strip() for t in texts):
                cur = {"ts": ts, "user": "\n".join(t for t in texts if t.strip()),
                       "text_parts": [], "tools": 0, "last_tool_result": ""}
                turns.append(cur)
            elif results and cur is not None:
                joined = "\n".join(str(r) for r in results if str(r).strip())
                if joined:
                    cur["last_tool_result"] = joined
        elif kind == "assistant" and cur is not None:
            for b in blocks:
                if b.get("type") == "text" and b.get("text", "").strip():
                    cur["text_parts"].append(b["text"])
                elif b.get("type") == "tool_use":
                    cur["tools"] += 1
    out_turns = []
    for t in turns:
        out_turns.append({"ts": t["ts"], "user": t["user"],
                          "summary": summarize_assistant(t["text_parts"], t["tools"], t["last_tool_result"])})
    return out_turns, last_ts


def collect_dialogue(src_dir: Path, since: datetime | None, secrets: list[str], home: str) -> list[dict]:
    """All main sessions (top-level jsonl files only, never subagents),
    grouped by session, ordered by first turn. Sessions with no turn
    inside the run window are skipped. Felix text and the Claude summary
    are redacted with the same secrets as the raw export.
    """
    sessions: list[dict] = []
    for src in sorted(src_dir.glob("*.jsonl")):
        records: list[dict] = []
        with src.open(encoding="utf-8", errors="replace") as f:
            for line in f:
                try:
                    records.append(json.loads(line))
                except json.JSONDecodeError:
                    continue
        turns, end_ts = parse_dialogue_turns(records, since)
        if not turns:
            continue
        for t in turns:
            t["user"] = redact(t["user"], secrets, home)
            t["summary"] = redact(t["summary"], secrets, home)
        sessions.append({"id": src.stem, "start": turns[0]["ts"],
                         "end": end_ts or turns[-1]["ts"], "turns": turns})
    sessions.sort(key=lambda s: (s["start"] or "", s["id"]))
    return sessions


def write_dialogue(out: Path, sessions: list[dict]) -> None:
    """Write chat-logs/all-dialogue.md (merged, time order, session
    separators) and chat-logs/session-index.md (index table, then one
    section per session, same turns, same order). Both files carry the
    same turns: never edit one without regenerating the other.
    """
    def turn_lines(t: dict) -> list[str]:
        return [f"### {t['ts']}" if t["ts"] else "### (no timestamp)", "",
                f"Felix: {t['user']}", "", f"Claude: {t['summary']}", ""]

    header = ["# Chat dialogue — all main sessions", "",
              "Every turn of Felix chatting with Claude Code in the terminal,",
              "all main sessions merged in time order. Felix lines are verbatim;",
              "Claude lines are a one-line summary of that turn's result.",
              "Generated by `tools/export-chat-logs.py` from the session jsonl",
              "files, with keys, .env values, emails and home paths redacted.",
              "For the judges in the submitted repo; never publish this file.", ""]
    lines = list(header)
    for n, s in enumerate(sessions, 1):
        if n > 1:
            lines.append("---")
            lines.append("")
        lines += [f"## Session {n} — {s['id']} — {s['start']} → {s['end']}", ""]
        for t in s["turns"]:
            lines += turn_lines(t)
    (out / "all-dialogue.md").write_text("\n".join(lines), encoding="utf-8")

    idx = ["# Chat dialogue — session index", "",
           "Index of the main Claude Code sessions in the run, then one",
           "section per session with the same turns as all-dialogue.md.",
           "Felix lines are verbatim; Claude lines are a one-line summary.",
           "Generated by `tools/export-chat-logs.py`; redacted like the raw export.",
           "For the judges in the submitted repo; never publish this file.", "",
           "| Session | Session id | Start | End | Turns |",
           "| --- | --- | --- | --- | ---: |"]
    for n, s in enumerate(sessions, 1):
        idx.append(f"| {n} | `{s['id']}` | {s['start']} | {s['end']} | {len(s['turns'])} |")
    idx.append("")
    for n, s in enumerate(sessions, 1):
        idx += [f"## Session {n} — {s['id']} — {s['start']} → {s['end']}", ""]
        for t in s["turns"]:
            idx += turn_lines(t)
    (out / "session-index.md").write_text("\n".join(idx), encoding="utf-8")


def export(project: Path, since: datetime | None, out: Path, claude_home: Path | None = None) -> int:
    src_dir = project_log_dir(project, claude_home)
    if not src_dir.is_dir():
        print(f"FAIL no chat logs found for {project} (looked in {src_dir})", file=sys.stderr)
        return 1
    secrets = env_values(project)
    home = str(Path.home())
    out.mkdir(parents=True, exist_ok=True)
    sessions: dict[str, list[Path]] = {}
    for src in sorted(src_dir.rglob("*.jsonl")):
        rel = src.relative_to(src_dir)
        dest = out / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        kept = 0
        with src.open(encoding="utf-8", errors="replace") as f, dest.open("w", encoding="utf-8") as g:
            for line in f:
                if since:
                    try:
                        ts = json.loads(line).get("timestamp", "")
                        if ts and parse_time(ts) < since:
                            continue
                    except (json.JSONDecodeError, ValueError):
                        pass
                g.write(redact(line, secrets, home))
                kept += 1
        if kept:
            session = rel.parts[0] if len(rel.parts) > 1 else rel.stem
            sessions.setdefault(session, []).append(dest)
        else:
            dest.unlink(missing_ok=True)
    # one .md per main session
    for session, files in sorted(sessions.items()):
        md = out / f"{session}.md"
        lines = [f"# Chat log — {session}", ""]
        for f in files:
            lines.append(f"- `{f.relative_to(out)}`")
        lines += ["", "Exported by `tools/export-chat-logs.py`; keys, .env values, emails and home paths redacted."]
        md.write_text("\n".join(lines) + "\n", encoding="utf-8")
    # dialogue files: main sessions only, merged + per-session index,
    # same source, same run, same redaction as the raw export above.
    write_dialogue(out, collect_dialogue(src_dir, since, secrets, home))
    bad: list[str] = []
    for f in sorted(out.rglob("*")):
        if f.is_file() and f.suffix in (".jsonl", ".md"):
            bad += leftovers(f, secrets, home)
    if bad:
        for b in bad:
            print(f"FAIL {b}", file=sys.stderr)
        return 1
    print(f"exported {sum(len(v) for v in sessions.values())} files, {len(sessions)} sessions into {out}")
    return 0


def selftest() -> int:
    with tempfile.TemporaryDirectory() as td:
        base = Path(td)
        proj = base / "proj"
        proj.mkdir()
        (proj / ".env").write_text("MUSE_AI_API=secret-muse-key-1234\nGEMINI_AI_API=secret-gemini-key-5678\n", encoding="utf-8")
        claude_home = base / ".claude"
        logdir = claude_home / "projects" / "proj"
        logdir.mkdir(parents=True)
        session = {
            "type": "assistant", "timestamp": "2026-12-05T10:00:00Z", "cwd": str(proj.resolve()),
            "message": {"id": "m1", "model": "sonnet", "content": "key secret-muse-key-1234, mail felix@example.com, home " + str(Path.home()) + ", Bearer abcdefgh12345678, sk-ant-abcdefgh12345678"},
        }
        (logdir / "sess1.jsonl").write_text(json.dumps(session) + "\n", encoding="utf-8")
        sub = logdir / "sess1" / "subagents"
        sub.mkdir(parents=True)
        (sub / "agent1.jsonl").write_text(json.dumps({**session, "message": {"id": "m2", "model": "haiku", "content": "subagent note"}}) + "\n", encoding="utf-8")
        out = base / "chat-logs"
        rc = export(proj, parse_time("2026-12-05T09:00:00Z"), out, claude_home)
        if rc != 0:
            print("FAIL selftest: export returned non-zero", file=sys.stderr)
            return 1
        got = (out / "sess1.jsonl").read_text(encoding="utf-8")
        for bad in ("secret-muse-key-1234", "secret-gemini-key-5678", "felix@example.com", str(Path.home()), "abcdefgh12345678", "sk-ant-"):
            if bad in got:
                print(f"FAIL selftest: {bad!r} leaked into output", file=sys.stderr)
                return 1
        if not (out / "sess1.md").exists() or not (out / "sess1" / "subagents" / "agent1.jsonl").exists():
            print("FAIL selftest: session .md or subagent file missing", file=sys.stderr)
            return 1
        # dialogue files: two main sessions, one session switch, one
        # tool-only turn, one pre-window message, one subagent chat.
        def _rec(kind, ts, content):
            return {"type": kind, "timestamp": ts, "cwd": str(proj.resolve()),
                    "message": {"role": "user" if kind == "user" else "assistant",
                                "content": content}}
        sess_a = [
            _rec("user", "2026-12-05T08:00:00Z", [{"type": "text", "text": "OLD MESSAGE BEFORE RUN"}]),
            _rec("user", "2026-12-05T10:00:00Z", [{"type": "text", "text": "Build the login endpoint, mail me at felix@example.com"}]),
            _rec("assistant", "2026-12-05T10:01:00Z", [{"type": "text", "text": "Done.\nLogin endpoint is live at /login and returns 200."}]),
            _rec("user", "2026-12-05T10:02:00Z", [{"type": "text", "text": "Now run the tests"}]),
            _rec("assistant", "2026-12-05T10:03:00Z", [{"type": "tool_use", "id": "t1", "name": "Bash", "input": {}}]),
            _rec("user", "2026-12-05T10:04:00Z", [{"type": "tool_result", "tool_use_id": "t1", "content": "12 passed, 0 failed"}]),
        ]
        (logdir / "sess-a.jsonl").write_text("\n".join(json.dumps(r) for r in sess_a) + "\n", encoding="utf-8")
        sess_b = [
            _rec("user", "2026-12-05T11:00:00Z", [{"type": "text", "text": "Second session hello"}]),
            _rec("assistant", "2026-12-05T11:01:00Z", [{"type": "text", "text": "Hello back, all green."}]),
        ]
        (logdir / "sess-b.jsonl").write_text("\n".join(json.dumps(r) for r in sess_b) + "\n", encoding="utf-8")
        sub2 = logdir / "sess-a" / "subagents"
        sub2.mkdir(parents=True, exist_ok=True)
        (sub2 / "agent2.jsonl").write_text(json.dumps(
            _rec("user", "2026-12-05T10:05:00Z", [{"type": "text", "text": "SUBAGENT SECRET TEXT"}])) + "\n", encoding="utf-8")
        rc2 = export(proj, parse_time("2026-12-05T09:00:00Z"), out, claude_home)
        if rc2 != 0:
            print("FAIL selftest: dialogue export returned non-zero", file=sys.stderr)
            return 1
        merged = (out / "all-dialogue.md").read_text(encoding="utf-8")
        indexed = (out / "session-index.md").read_text(encoding="utf-8")
        checks = [
            ("merged has Session 1 before Session 2", merged.index("## Session 1") < merged.index("## Session 2")),
            ("merged keeps Felix verbatim", "Felix: Build the login endpoint, mail me at ***@***" in merged),
            ("merged redacts the email", "felix@example.com" not in merged),
            ("merged Claude summary is the last line, one line", "Claude: Login endpoint is live at /login and returns 200." in merged),
            ("tool-only turn summarized", "Claude: Ran 1 tool, result 12 passed, 0 failed" in merged),
            ("pre-window message excluded", "OLD MESSAGE BEFORE RUN" not in merged),
            ("subagent chat excluded", "SUBAGENT SECRET TEXT" not in merged),
            ("merged has exactly 3 Felix turns", merged.count("Felix: ") == 3),
            ("index has the table + both sessions", "| Session | Session id |" in indexed and "## Session 1" in indexed and "## Session 2" in indexed),
            ("index agrees on the verbatim line", "Felix: Build the login endpoint, mail me at ***@***" in indexed),
            ("index has no subagent text", "SUBAGENT SECRET TEXT" not in indexed),
        ]
        for name, okk in checks:
            if not okk:
                print(f"FAIL selftest: dialogue {name}", file=sys.stderr)
                return 1
        for line in merged.splitlines():
            if line.startswith("Claude: ") and len(line) - len("Claude: ") > 200:
                print("FAIL selftest: dialogue Claude summary over 200 chars", file=sys.stderr)
                return 1
        # leftover detector must catch an unredacted secret
        probe = base / "probe.txt"
        probe.write_text("leaked Bearer abcdefgh12345678 here\n", encoding="utf-8")
        if not leftovers(probe, [], ""):
            print("FAIL selftest: leftover detector missed a Bearer token", file=sys.stderr)
            return 1
        print("PASS export-chat-logs.py --selftest (export + redact + leftover detector + dialogue)")
        return 0


def main() -> int:
    args = sys.argv[1:]
    if "--selftest" in args:
        return selftest()
    project = Path(args[0]) if args and not args[0].startswith("--") else Path(".")
    since = None
    out = Path("chat-logs")
    claude_home = None
    i = 0
    while i < len(args):
        if args[i] == "--since" and i + 1 < len(args):
            since = parse_time(args[i + 1]); i += 2
        elif args[i] == "--out" and i + 1 < len(args):
            out = Path(args[i + 1]); i += 2
        elif args[i] == "--claude-home" and i + 1 < len(args):
            claude_home = Path(args[i + 1]); i += 2
        else:
            i += 1
    return export(project, since, out, claude_home)


if __name__ == "__main__":
    sys.exit(main())
