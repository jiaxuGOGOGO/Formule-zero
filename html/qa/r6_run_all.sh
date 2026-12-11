#!/bin/sh
# Q18 R6: syntax check, R5 parity (q18_r6 unset), R6 invariants. Usage: sh qa/r6_run_all.sh <evidence_dir> <tag> [--quick]
# Run from the source root. Needs `node` on PATH.
E="$1"; TAG="$2"; QUICK="$3"
OUT="$E/run_${TAG}.log"
: > "$OUT"
for f in src/ai.js src/q11_duel.js src/app.js src/audio.js src/q14_ui.js src/replay.js qa/r6_verify.cjs qa/r6_r5_parity.cjs; do
  node --check "$f" >> "$OUT" 2>&1 && echo "SYNTAX_OK $f" >> "$OUT" || echo "SYNTAX_FAIL $f" >> "$OUT"
done
node qa/r6_r5_parity.cjs "$E/parity_R6_source_r6_off.json" > "$E/parity_${TAG}.stdout" 2>&1; echo "PARITY_RUN_EXIT=$?" >> "$OUT"
node qa/r6_report_tools.cjs parity "$E/parity_R5_source_baseline.json" "$E/parity_R6_source_r6_off.json" >> "$OUT" 2>&1
node qa/r6_verify.cjs "$E/r6_verify_${TAG}.json" $QUICK > "$E/r6_verify_${TAG}.stdout" 2>&1; echo "VERIFY_EXIT=$?" >> "$OUT"
node qa/r6_report_tools.cjs summary "$E/r6_verify_${TAG}.json" >> "$OUT" 2>&1
echo "ALL_DONE" >> "$OUT"
