#!/bin/bash
# T-024 负对照：窗口 2、窗口 3 各做一遍；每项同时记「21 列比对的 fails」与「R12 系数按 hex 直比的不同 tick 数」（t024_r12cmp.cjs）。
# 每次只关 / 扰动一个量：scrub=r12Scrub 恒 0；lock=r11Lock 恒 0；scrub1ulp / lock1ulp = +1 ulp；axle=前轴累积恒 0；wall=软墙关。
# 用法：bash html/qa/t024_neg_run.sh        输出：html/qa/t024_neg_summary.txt
U="C:/Program Files/Unity/Hub/Editor/2022.3.61f1/Editor/Unity.exe"
P=D:/Q18_verify/unity/Q18_Unity
Q=/d/Q18_verify/html/qa
OUT=$Q/t024_neg_summary.txt
: > "$OUT"
for W in 2 3; do
  if [ "$W" = "3" ]; then TR=expect/t024_r12trace.jsonl; else TR=expect/t023_r12trace.jsonl; fi
  for N in none scrub lock scrub1ulp lock1ulp axle wall; do
    NEG=$N; [ "$N" = "none" ] && NEG=""
    rm -f "$Q/t023_v6_win$W.txt" "$Q/t023_cs_r12dump_win$W.tsv"
    T023_DUMP=1 T023_WINDOW=$W T023_NEG=$NEG "$U" -projectPath $P -executeMethod MultiTickProbeV6.Run -quit -batchmode -logFile D:/Q18_verify/t024_neg_w${W}_$N.log > /dev/null 2>&1
    cp "$Q/t023_v6_win$W.txt" "$Q/t024_v6_win${W}_neg_$N.txt"
    echo "=== 窗口 $W  NEG=$N ===" >> "$OUT"
    grep -E "^tick |TOTAL:" "$Q/t024_v6_win${W}_neg_$N.txt" | tr -d '\r' | head -2 >> "$OUT"
    ( cd "$Q" && node t024_r12cmp.cjs $TR t023_cs_r12dump_win$W.tsv | grep -E "^(r12Scrub|r11Lock|axFront|TOTAL)" ) >> "$OUT"
    grep -E "^T023R12 wallN|wallN" "$Q/t024_v6_win${W}_neg_$N.txt" > /dev/null 2>&1
  done
done
echo done >> "$OUT"
