'use strict';
/* T-023 diagnostic: C# self-computed R12 coefficients (t023_cs_r12dump_win*.tsv, hex) vs the real engine trace (expect/t0xx_r12trace.jsonl, hex).
 * Usage: node qa/t023_cmp_r12.cjs 2|1
 * The C# dump row N is written inside playerCtl(N) (after carStepG1 of the (N+1)-th advance); the JS trace row N is read after that advance. Same numbering. */
const fs = require('fs');
const path = require('path');
const win = process.argv[2] === '1' ? 1 : 2;
const dec = h => Buffer.from(h, 'hex').readDoubleBE(0);
const js = fs.readFileSync(path.join(__dirname, 'expect', win === 1 ? 't004_r12trace.jsonl' : 't023_r12trace.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
const cs = fs.readFileSync(path.join(__dirname, win === 1 ? 't023_cs_r12dump_win1.tsv' : 't023_cs_r12dump_win2.tsv'), 'utf8').trim().split(/\r?\n/);
const head = cs[0].split('\t'); const rows = cs.slice(1).map(l => l.split('\t'));
const map = { u: 'u', hook: 'hook', gk: 'gk', vAhead: 'vAhead', ol: 'ol', olT: 'olT', r11Lock: 'r11Lock', r12Scrub: 'r12Scrub', r12GripK: 'r12GripK', r12ShedK: 'r12ShedK', axFront: 'axF' };
const first = {}, count = {};
for (const row of rows) {
  const tick = +row[0], j = js[tick];
  for (const k of Object.keys(map)) {
    const a = row[head.indexOf(k)], b = j[map[k]];
    const bb = typeof b === 'string' ? b : null;
    if (a !== bb) { count[k] = (count[k] || 0) + 1; if (!first[k]) first[k] = 'tick ' + tick + ' ' + k + ': C#=' + dec(a) + ' [' + a + ']  JS=' + dec(bb) + ' [' + bb + ']  diff=' + (dec(a) - dec(bb)).toExponential(3); }
  }
  const wallJS = dec(j.wallN), wallCS = +row[head.indexOf('wallN')];
  if (wallJS !== wallCS) { count.wallN = (count.wallN || 0) + 1; if (!first.wallN) first.wallN = 'tick ' + tick + ' wallN: C#=' + wallCS + ' JS=' + wallJS; }
}
console.log('window', win, ' rows compared', rows.length);
for (const k of Object.keys(map).concat(['wallN'])) console.log(k.padStart(9) + ': mismatches ' + String(count[k] || 0).padStart(4) + (first[k] ? '   first: ' + first[k] : ''));
