#!/usr/bin/env bash
# Second architecture reviewer via Gemini (Google API). Used by the architect agent at G1 and G2,
# only when work/STATUS.md says "External AI: allowed" (organizer gate D1).
#
# Usage:
#   bash tools/gemini-review.sh --check            # prints "Gemini API: ON" or "Gemini API: OFF", exit 0/1
#   bash tools/gemini-review.sh <file> [more files] # prints only the reply text
#
# The key GEMINI_AI_API is loaded from the repo-root .env inside this script's own process.
# The key is never printed. Any failure exits non-zero with a short reason on stderr; the
# architect then skips Gemini (and uses Opus if no reviewer answered).
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODEL="${GEMINI_MODEL:-gemini-4-neon}"

if [ -z "${GEMINI_AI_API:-}" ] && [ -f "$ROOT/.env" ]; then
  GEMINI_AI_API="$(sed -n -E 's/^[[:space:]]*(export[[:space:]]+)?GEMINI_AI_API=//p' "$ROOT/.env" | tail -n 1 | tr -d '\r' | sed -E "s/^[\"']//; s/[\"'][[:space:]]*$//")"
fi
export GEMINI_AI_API="${GEMINI_AI_API:-}"

if [ "${1:-}" = "--check" ]; then
  if [ -n "$GEMINI_AI_API" ]; then echo "Gemini API: ON"; exit 0; else echo "Gemini API: OFF"; exit 1; fi
fi
if [ $# -eq 0 ]; then echo "usage: bash tools/gemini-review.sh <file> [more files] | --check" >&2; exit 2; fi
if [ -z "$GEMINI_AI_API" ]; then echo "Gemini error: no GEMINI_AI_API" >&2; exit 3; fi
for f in "$@"; do [ -f "$f" ] || { echo "Gemini error: file not found: $f" >&2; exit 2; }; done

MODEL="$MODEL" REVIEW_PROMPT="$ROOT/tools/muse-prompt.md" python3 - "$@" <<'PY'
import json, os, sys, time, urllib.error, urllib.request
key = os.environ["GEMINI_AI_API"]
_p = os.environ.get("REVIEW_PROMPT", "")
if not os.path.isfile(_p):
    print("Gemini error: tools/muse-prompt.md missing (fixed review instruction)", file=sys.stderr); sys.exit(7)
text = open(_p, encoding="utf-8").read().strip()
for f in sys.argv[1:]:
    body = open(f, encoding="utf-8", errors="replace").read()
    lines = "\n".join(f"{n:>4}| {l}" for n, l in enumerate(body.splitlines(), 1))
    text += f"\n\n===== FILE: {f} (line numbers added) =====\n{lines}\n===== END FILE: {f} ====="
url = f"https://generativelanguage.googleapis.com/v1beta/models/{os.environ['MODEL']}:generateContent"
req_body = json.dumps({"contents": [{"role": "user", "parts": [{"text": text}]}]}).encode()
def fail(msg, code):
    print(f"Gemini error: {msg.replace(key, '***')}"[:300], file=sys.stderr); sys.exit(code)
resp = None
for attempt in range(3):
    req = urllib.request.Request(url, data=req_body, method="POST",
        headers={"x-goog-api-key": key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            resp = json.loads(r.read()); break
    except urllib.error.HTTPError as e:
        if e.code in (429, 503) and attempt < 2:
            time.sleep(10 * (attempt + 1)); continue
        fail(f"HTTP {e.code}", 4)
    except Exception as e:
        fail(f"{type(e).__name__}: {e}", 5)
if resp is None:
    fail("HTTP 429 after 2 retries", 4)
out = "\n".join(p.get("text", "") for c in resp.get("candidates", []) for p in c.get("content", {}).get("parts", []))
if not out.strip():
    fail("empty reply", 6)
print(out.strip())
PY
