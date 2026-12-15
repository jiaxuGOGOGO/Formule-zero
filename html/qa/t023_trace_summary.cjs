'use strict';
/* T-023 diagnostic: summarise expect/t023_r12trace.jsonl (hex-encoded doubles) and the real-engine state rows. */
const fs = require('fs');
const path = require('path');
const dec = h => { const b = Buffer.from(h, 'hex'); return b.readDoubleBE(0); };
const L = fs.readFileSync(path.join(__dirname, 'expect', 't023_r12trace.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
const num = (r, k) => (typeof r[k] === 'string' ? dec(r[k]) : r[k]);
const hookTicks = L.filter(r => num(r, 'hook') !== 0).map(r => r.tick);
console.log('hook != 0 ticks:', hookTicks.length, hookTicks.slice(0, 10).join(','));
let prevW = 0; const wallTicks = [];
for (const r of L) { const w = num(r, 'wallN'); if (w !== prevW) wallTicks.push(r.tick + ':' + w); prevW = w; }
console.log('wallN changes (tick:count):', wallTicks.join(' '));
const first = k => { const r = L.find(x => num(x, k) !== 0); return r ? r.tick : null; };
console.log('first tick nonzero: ol', first('ol'), 'r12Scrub', first('r12Scrub'), 'r11Lock', first('r11Lock'), 'r12GripK', first('r12GripK'), 'risk', first('risk'));
const ol = L.map(r => num(r, 'ol'));
console.log('ol max', Math.max(...ol).toFixed(4), ' guard ticks', L.filter(r => r.guard === 1).length, ' late ticks', L.filter(r => r.late === 1).length);
const ShedK = L.filter(r => num(r, 'r12ShedK') !== 1).map(r => r.tick);
console.log('r12ShedK != 1 ticks:', ShedK.length, 'range', ShedK[0], '..', ShedK[ShedK.length - 1]);
const S = fs.readFileSync(path.join(__dirname, 't023_state_run1.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
// ticks where the soft wall acted: |lat| > HW + wallM
let wallOut = 0; for (const s of S) if (Math.abs(s.lat) > 4.2 + 0.05) wallOut++;
console.log('state rows with |lat| > HW+wallM(4.25):', wallOut, ' max |lat|', Math.max(...S.map(s => Math.abs(s.lat))));
