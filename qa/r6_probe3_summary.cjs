/* Diagnostic only: tally qa/r6_probe3.cjs logs. node qa/r6_probe3_summary.cjs <log> [<log>...] */
'use strict';
const fs = require('fs');
const races = [];
for (const f of process.argv.slice(2)) {
  let cur = null;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let o; try { o = JSON.parse(line); } catch (e) { console.log('UNPARSED_LINE ' + f + ' ' + line.slice(0, 80)); continue; }
    if (o.mode) { cur = { mode: o.mode, driver: o.driver, seed: o.seed, seconds: o.seconds, declared: o.windows, wins: [] }; races.push(cur); }
    else if (cur) cur.wins.push(o);
  }
}
const cls = w => (w.n2 > 0 ? 'two' : w.n0 === w.ticks ? 'none' : w.n0 === 0 ? 'one_always' : 'one_partly');
const sig = r => r.wins.map(w => [w.target, w.openT].join('@')).join(',');
console.log('RACES ' + races.length);
for (const r of races) console.log([r.mode, r.driver, 's' + r.seed, r.seconds + 's', 'windows=' + r.wins.length, sig(r)].join(' '));
// Are different seeds really different races?
const bySig = {};
for (const r of races) { const k = r.mode + '|' + r.driver + '|' + sig(r); (bySig[k] = bySig[k] || []).push('s' + r.seed + '/' + r.seconds + 's'); }
for (const k of Object.keys(bySig)) if (bySig[k].length > 1) console.log('SAME_WINDOWS_ACROSS ' + k.split('|').slice(0, 2).join(' ') + ' ' + bySig[k].join(' '));
// Tally over distinct windows only (mode + driver + target + openT).
const seen = new Set(), tally = {};
for (const r of races) for (const w of r.wins) {
  const k = [r.mode, r.driver, w.target, w.openT].join('|'); if (seen.has(k)) continue; seen.add(k);
  const T = tally[r.mode] || (tally[r.mode] = { windows: 0, two: 0, one_always: 0, one_partly: 0, none: 0, sides: {}, whyNone: {}, rows: [] });
  const c = cls(w); T.windows++; T[c]++;
  for (const s of Object.keys(w.sides || {})) T.sides[s] = (T.sides[s] || 0) + 1;
  if (c === 'none') T.whyNone[w.first.whyNot] = (T.whyNone[w.first.whyNot] || 0) + 1;
  T.rows.push([r.driver, w.target, w.openT, c, w.n1 + '/' + w.ticks, 'gap=' + w.first.gapM, w.first.whyNot || '', Object.keys(w.sides || {}).join('+')].join(' '));
}
for (const m of Object.keys(tally)) { const T = tally[m]; console.log('TALLY ' + m + ' ' + JSON.stringify({ windows: T.windows, two: T.two, one_always: T.one_always, one_partly: T.one_partly, none: T.none, sides: T.sides, whyNone: T.whyNone })); for (const x of T.rows) console.log('  ' + m + ' ' + x); }
