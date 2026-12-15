'use strict';
/* T-024 第 4b 条：把 C# 自算的 R12 系数与真引擎逐 tick 按 hex 直接比（不经过窗口 21 列，所以 r12Scrub 的 1 ulp 也看得见）。
 * 用法：node qa/t024_r12cmp.cjs <真引擎 trace.jsonl> <C# dump.tsv>      （C# dump 由 T023_DUMP=1 产生）
 * 比较 tick 6.. 的 11 个量：u hook gk vAhead ol olT r11Lock r12Scrub r12GripK r12ShedK axFront。 */
const fs = require('fs'), path = require('path');
const [, , tracePath, dumpPath] = process.argv;
const L = fs.readFileSync(path.resolve(tracePath), 'utf8').trim().split('\n').map(JSON.parse);
const cs = fs.readFileSync(path.resolve(dumpPath), 'utf8').trim().split(/\r?\n/).slice(1).map(l => l.split('\t'));
const m = {}; for (const r of cs) m[+r[0]] = r;
const cols = [['u', 1, 'u'], ['hook', 2, 'hook'], ['gk', 3, 'gk'], ['vAhead', 4, 'vAhead'], ['ol', 6, 'ol'], ['olT', 7, 'olT'], ['r11Lock', 8, 'r11Lock'], ['r12Scrub', 9, 'r12Scrub'], ['r12GripK', 10, 'r12GripK'], ['r12ShedK', 11, 'r12ShedK'], ['axFront', 12, 'axF']];
let total = 0;
for (const [n, i, k] of cols) {
  let bad = 0, first = null, cnt = 0, nz = 0;
  for (const j of L) { const c = m[j.tick]; if (!c) continue; cnt++; if (!/^0+$/.test(j[k])) nz++; if (c[i] !== j[k]) { bad++; if (first === null) first = [j.tick, c[i], j[k]]; } }
  total += bad;
  console.log(n.padEnd(9), 'compared', cnt, 'nonzero', String(nz).padStart(3), 'mismatch', bad, first ? ('first tick ' + first[0] + ' CS=' + first[1] + ' JS=' + first[2]) : '');
}
console.log('TOTAL mismatches =', total);
