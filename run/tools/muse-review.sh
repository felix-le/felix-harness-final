#!/usr/bin/env bash
# Architect review via Muse (Meta Model API). Used by the architect agent at G1 and G2.
#
# Usage:
#   bash tools/muse-review.sh --check            # prints "Muse API: ON" or "Muse API: OFF", exit 0/1
#   bash tools/muse-review.sh <file> [more files] # prints only the reply text (output_text)
#
# The key MUSE_AI_API is loaded from the repo-root .env inside this script's own process
# (a subshell of the caller). The key is never printed.
# Any failure (no key, 401, 404, 429 after 2 retries, over 120 s, empty reply) exits non-zero
# with a short reason on stderr; the architect then reviews with Opus using the same prompt.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODEL="muse-spark-1.3"   # never a -contributor model

if [ -z "${MUSE_AI_API:-}" ] && [ -f "$ROOT/.env" ]; then
  MUSE_AI_API="$(sed -n -E 's/^[[:space:]]*(export[[:space:]]+)?MUSE_AI_API=//p' "$ROOT/.env" | tail -n 1 | tr -d '\r' | sed -E "s/^[\"']//; s/[\"'][[:space:]]*$//")"
fi
export MUSE_AI_API="${MUSE_AI_API:-}"

if [ "${1:-}" = "--check" ]; then
  if [ -n "$MUSE_AI_API" ]; then echo "Muse API: ON"; exit 0; else echo "Muse API: OFF"; exit 1; fi
fi
if [ $# -eq 0 ]; then echo "usage: bash tools/muse-review.sh <file> [more files] | --check" >&2; exit 2; fi
if [ -z "$MUSE_AI_API" ]; then echo "Muse error: no MUSE_AI_API" >&2; exit 3; fi
for f in "$@"; do [ -f "$f" ] || { echo "Muse error: file not found: $f" >&2; exit 2; }; done

MODEL="$MODEL" MUSE_PROMPT="$ROOT/tools/muse-prompt.md" python3 - "$@" <<'PY'
import json, os, sys, time, urllib.error, urllib.request
key = os.environ["MUSE_AI_API"]
# Fixed review instruction first (tools/muse-prompt.md), so Muse reviews instead of acting as an orchestrator.
_p = os.environ.get("MUSE_PROMPT", "")
if not os.path.isfile(_p):
    print("Muse error: tools/muse-prompt.md missing (fixed review instruction)", file=sys.stderr); sys.exit(7)
text = open(_p, encoding="utf-8").read().strip()
for f in sys.argv[1:]:
    body = open(f, encoding="utf-8", errors="replace").read()
    lines = "\n".join(f"{n:>4}| {l}" for n, l in enumerate(body.splitlines(), 1))
    text += f"\n\n===== FILE: {f} (line numbers added) =====\n{lines}\n===== END FILE: {f} ====="
req_body = json.dumps({"model": os.environ["MODEL"], "input": text.strip(),
                       "max_output_tokens": 16000, "reasoning": {"effort": "high"}}).encode()
def fail(msg, code):
    print(f"Muse error: {msg.replace(key, '***')}"[:300], file=sys.stderr); sys.exit(code)
resp = None
for attempt in range(3):
    req = urllib.request.Request("https://api.meta.ai/v1/responses", data=req_body, method="POST",
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            resp = json.loads(r.read()); break
    except urllib.error.HTTPError as e:
        if e.code == 429 and attempt < 2:
            time.sleep(float(e.headers.get("Retry-After") or 10 * (attempt + 1))); continue
        fail(f"HTTP {e.code}", 4)
    except Exception as e:
        fail(f"{type(e).__name__}: {e}", 5)
if resp is None:
    fail("HTTP 429 after 2 retries", 4)
out = resp.get("output_text") if isinstance(resp.get("output_text"), str) else ""
if not out:
    out = "\n".join(c.get("text", "") for i in resp.get("output", []) if i.get("type") == "message"
                    for c in i.get("content", []) if c.get("type") == "output_text")
if not out.strip():
    fail("empty reply", 6)
print(out.strip())
PY
