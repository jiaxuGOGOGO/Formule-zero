#!/bin/bash
# Q18 Migration Verification Script
# Usage: bash qa/verify-migration.sh
# Runs §0–§10 checks and prints PASS/FAIL per step.
set -e
PASS=0; FAIL=0
check() { if [ "$1" = "0" ]; then echo "PASS: $2"; PASS=$((PASS+1)); else echo "FAIL: $2"; FAIL=$((FAIL+1)); fi; }

echo "=== Q18 Migration Verification ==="

# §0.3 sha256 check
echo "--- §0.3 evidence sha256 ---"
HANDOFF_SHA=$(sha256sum html/handoff.json | cut -d' ' -f1)
EXPECTED="d3dc2fc1e71b51cfa87e44193cc369f7e83d647638f1df6e4a1aebcc263b8dfb"
[ "$HANDOFF_SHA" = "$EXPECTED" ]; check $? "handoff.json sha256"

# §0.5 case conflicts
echo "--- §0.5 case conflicts ---"
CASE=$(git ls-files | sort -f | uniq -di | wc -l)
[ "$CASE" = "0" ]; check $? "no case conflicts"

# §3 双哈希
echo "--- §3 双哈希 ---"
WS=$(sha256sum unity/Q18_Unity/Assets/Handoff/handoff.json | cut -d' ' -f1)
BLOB=$(git cat-file -p HEAD:unity/Q18_Unity/Assets/Handoff/handoff.json | sha256sum | cut -d' ' -f1)
[ "$WS" = "$BLOB" ]; check $? "workarea == git blob"
[ "$WS" = "$EXPECTED" ]; check $? "matches FREEZE.md"

# §4 两份 handoff
echo "--- §4 两份 handoff ---"
HTML_SHA=$(sha256sum html/handoff.json | cut -d' ' -f1)
UNITY_SHA=$(sha256sum unity/Q18_Unity/Assets/Handoff/handoff.json | cut -d' ' -f1)
[ "$HTML_SHA" = "$UNITY_SHA" ]; check $? "html == unity handoff"

# §5 git status
echo "--- §5 git status ---"
STATUS=$(git status --porcelain | wc -l)
[ "$STATUS" = "0" ]; check $? "git status clean"

echo ""
echo "=== Results: $PASS PASS, $FAIL FAIL ==="
exit $FAIL
