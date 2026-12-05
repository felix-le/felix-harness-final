#!/usr/bin/env bash
# Prove the guard fires (breaker-tests/ and the locked .claude/settings.json, .claude/hooks/). Unit level: feeds fake hook inputs, no Claude call.
# Usage: bash .claude/hooks/selftest.sh   (exit 0 = all cases as expected)
set -u
HOOK="$(dirname "$0")/guard-breaker-tests.py"
fail=0
check() { # name, json, expected_exit
  printf '%s' "$2" | python3 "$HOOK" >/dev/null 2>&1; got=$?
  if [ "$got" = "$3" ]; then echo "PASS $1 (exit $got)"; else echo "FAIL $1 (exit $got, want $3)"; fail=1; fi
}
check "main writes breaker-tests"          '{"tool_input":{"file_path":"/r/breaker-tests/a.test.ts"}}' 2
check "main writes relative breaker-tests" '{"tool_input":{"file_path":"breaker-tests/a.test.ts"}}' 2
check "maker writes breaker-tests"         '{"agent_type":"maker","tool_input":{"file_path":"/r/breaker-tests/a.test.ts"}}' 2
check "test-breaker writes breaker-tests"  '{"agent_type":"test-breaker","tool_input":{"file_path":"/r/breaker-tests/a.test.ts"}}' 0
check "security-breaker writes"            '{"agent_type":"security-breaker","tool_input":{"file_path":"/r/breaker-tests/s.test.ts"}}' 0
check "main writes api/"                   '{"tool_input":{"file_path":"/r/api/src/app.ts"}}' 0
check "test-breaker writes api/ (allowed by hook; agent rules forbid)" '{"agent_type":"test-breaker","tool_input":{"file_path":"/r/api/src/app.ts"}}' 0
check "main MultiEdit api/x (still allowed)" '{"tool_name":"MultiEdit","tool_input":{"file_path":"/r/api/x.ts"}}' 0
check "main writes .claude/settings.json"   '{"tool_input":{"file_path":"/r/.claude/settings.json"}}' 2
check "test-breaker writes .claude/hooks/"  '{"agent_type":"test-breaker","tool_input":{"file_path":"/r/.claude/hooks/x.py"}}' 2
check "maker writes .claude/settings.json"  '{"agent_type":"maker","tool_input":{"file_path":"/r/.claude/settings.json"}}' 2
exit $fail
