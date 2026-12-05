"""PreToolUse hook (Write|Edit|MultiEdit).

Rule 1: nobody may write `.claude/settings.json` or anything under `.claude/hooks/`
        (any writer, main session or subagent). `deny Write(...)` has no effect,
        so this hook is the only machine guard for Write.
Rule 2: only breaker agents may write files under breaker-tests/.

Claude Code passes `agent_type` in the hook input when a subagent calls the tool.
The main session has no `agent_type`. MultiEdit input has `tool_input.file_path`
like Edit. Exit code 2 blocks the tool call.
Known limit: this guards Write, Edit and MultiEdit only. A Bash redirect can still write there.
"""
import json
import sys

BREAKERS = {"test-breaker", "security-breaker"}

data = json.load(sys.stdin)
path = data.get("tool_input", {}).get("file_path", "") or ""
writer = data.get("agent_type") or "main"

norm = path.replace("\\", "/")
if (
    norm.endswith("/.claude/settings.json")
    or norm == ".claude/settings.json"
    or "/.claude/hooks/" in norm
    or norm.startswith(".claude/hooks/")
):
    print(
        f"BLOCKED: .claude/settings.json and .claude/hooks/ are locked for every writer (writer: {writer}). "
        "The human edits them in another terminal, then /resume-flow.",
        file=sys.stderr,
    )
    sys.exit(2)
if ("/breaker-tests/" in norm or norm.startswith("breaker-tests/")) and writer not in BREAKERS:
    print(
        f"BLOCKED: only breaker agents may write breaker-tests/ (writer: {writer})",
        file=sys.stderr,
    )
    sys.exit(2)
sys.exit(0)
