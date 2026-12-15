'use strict';
/* T-025 第 3 条：控制器七量 hex 直比（真引擎 vs C#）。不进 21 列。
 * 用法：node qa/t025_ctl7_cmp.cjs <win> [--tickMin 0]
 *   JS 侧： html/qa/expect/t025_js_ctl7_win<N>.tsv   （t025_ctl7_dump.cjs 产生）
 *   C# 侧：html/qa/expect/t025_cs_ctl7_win<N>.tsv    （MultiTickProbeV6 每次必写）
 * 报告每个量：比较 tick 数 / 非零 tick 数 / 不同 tick 数 / 第一处不同（tick + 两侧 hex）。
 * 七量 = u du dir steerTier ins insKey hook。其中 dir 与 insKey 是整数列（十进制），其余是 16 位 hex。
 * 注意：从 tick 0 起全比（不跳过前 6 tick）；若某量前几 tick 因 playerCtl 尚未运行而不同，会如实报出来。 */
const fs = require('fs'), path = require('path');
const win = process.argv[2];
const ex = path.join(__dirname, 'expect');
const rd = f => fs.readFileSync(path.join(ex, f), 'utf8').trim().split(/\r?\n/).slice(1).map(l => l.split('\t'));
const jsRows = rd('t025_js_ctl7_win' + win + '.tsv'), csRows = rd('t025_cs_ctl7_win' + win + '.tsv');
// join on the tick number (C# only runs playerCtl from tick 6; ticks 0..5 have no C# row — reported, not silently skipped)
const csByTick = {}; for (const r of csRows) csByTick[+r[0]] = r;
const js = jsRows.filter(r => csByTick[+r[0]]), cs = js.map(r => csByTick[+r[0]]);
const jsOnly = jsRows.filter(r => !csByTick[+r[0]]).map(r => +r[0]);
const cols = ['u', 'du', 'dir', 'steerTier', 'ins', 'insKey', 'hook'];
const isHex = s => /^[0-9a-f]{16}$/.test(s);
let total = 0; const lines = [];
for (let c = 0; c < cols.length; c++) {
  let n = 0, nz = 0, bad = 0, first = null;
  for (let i = 0; i < js.length; i++) {
    const a = js[i][c + 1], b = cs[i][c + 1]; n++;
    const zero = isHex(a) ? /^0+$/.test(a) : (+a === 0); if (!zero) nz++;
    if (a !== b) { bad++; if (!first) first = 'tick ' + js[i][0] + ' JS=' + a + ' CS=' + b; }
  }
  total += bad;
  lines.push('win' + win + ' ' + cols[c].padEnd(10) + ' compared ' + String(n).padStart(3) + ' nonzero ' + String(nz).padStart(3) + ' differ ' + String(bad).padStart(3) + (first ? '  first ' + first : ''));
}
lines.push('win' + win + ' ticks only in JS (no C# row, not compared): ' + (jsOnly.length ? jsOnly[0] + '..' + jsOnly[jsOnly.length - 1] + ' (' + jsOnly.length + ')' : 'none') + '; ticks only in C#: ' + csRows.filter(r => !jsRows.some(j => j[0] === r[0])).length);
console.log(lines.join('\n')); console.log('win' + win + ' TOTAL differing cells = ' + total);
process.exitCode = total ? 1 : 0;
