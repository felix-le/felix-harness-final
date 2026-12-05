#!/usr/bin/env bash
# Snapshot of the run at a step change, saved to <repo>/snapshot/.
# Tries a real screen capture (needs macOS Screen Recording permission for the
# terminal app); if that fails, writes a text snapshot instead.
# Usage: bash tools/snapshot.sh <stage-name> "<step bar line>" "<agents running>"
set -uo pipefail
cd "$(dirname "$0")/.."
stage="$1"; bar="${2:-}"; agents="${3:-}"
root=$(git rev-parse --show-toplevel)
mkdir -p "$root/snapshot"
base="$root/snapshot/$(TZ=America/Toronto date +%H%M)_${stage}"
if screencapture -x "$base.png" 2>/dev/null && [ -s "$base.png" ]; then
  echo "$base.png"; exit 0
fi
{
  echo "# Snapshot: ${stage}"
  echo
  echo "Time (ET): $(TZ=America/Toronto date '+%Y-%m-%d %H:%M') (text fallback: screen capture not permitted)"
  echo
  echo '```'; echo "$bar"; echo '```'
  echo
  echo "## Agents running"; echo "${agents:-none}"
  echo
  echo "## STATUS (key fields)"
  grep -E '^\| (Step|Gate|Job|Branch|Last green commit|External AI|Muse API|Gemini API|Next fixed time) \|' work/STATUS.md || true
  echo
  echo "## Last log lines"
  tail -n 8 "$(ls -t work/logs/*_s*.md | head -1)"
  echo
  echo "## Recent commits"
  echo '```'; git log --oneline -8; echo '```'
} > "$base.md"
echo "$base.md"
