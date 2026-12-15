#!/bin/bash
# T-023 negative controls on window 2: switch off / perturb ONE newly wired quantity at a time, expect the 600x21 compare to FAIL.
# Usage: bash html/qa/t023_neg_run.sh   (cwd anywhere)
U="C:/Program Files/Unity/Hub/Editor/2022.3.61f1/Editor/Unity.exe"
P=D:/Q18_verify/unity/Q18_Unity
Q=/d/Q18_verify/html/qa
OUT=$Q/t023_neg_summary.txt
: > "$OUT"
for N in scrub lock scrub1ulp lock1ulp axle wall; do
  rm -f "$Q/t023_v6_win2.txt"
  T023_NEG=$N T023_WINDOW=2 "$U" -projectPath $P -executeMethod MultiTickProbeV6.Run -quit -batchmode -logFile D:/Q18_verify/t023_neg_$N.log
  cp "$Q/t023_v6_win2.txt" "$Q/t023_v6_win2_neg_$N.txt"
  echo "=== NEG $N ===" >> "$OUT"
  grep -E "^tick |TOTAL:" "$Q/t023_v6_win2_neg_$N.txt" | head -3 >> "$OUT"
done
echo done >> "$OUT"
