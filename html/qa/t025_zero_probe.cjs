'use strict';
/* T-025 probe (read-only): real-engine signed-zero behaviour of aLat in window 4 around the standstill (v==0).
 * Prints delta / v / aLat (hex + sign) for a tick range from the stored reference t025_state_run1.jsonl. No port output used. */
const fs = require('fs');
const path = require('path');
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
const hx = v => { f64[0] = v; return u64[0].toString(16).padStart(16, '0'); };
const file = process.argv[2] || 't025_state_run1.jsonl';
const lo = +(process.argv[3] || 505), hi = +(process.argv[4] || 516);
const rows = fs.readFileSync(path.join(__dirname, file), 'utf8').trim().split('\n').map(JSON.parse);
let negZero = 0, posZero = 0;
for (const r of rows) { if (r.aLat === 0) { if (Object.is(r.aLat, -0)) negZero++; else posZero++; } }
console.log('ref aLat==0 ticks: +0=' + posZero + ' -0=' + negZero);
for (let i = lo; i <= hi && i < rows.length; i++) {
  const r = rows[i];
  console.log('tick ' + i + ' v=' + hx(r.v) + ' delta=' + hx(r.delta) + ' aLat=' + hx(r.aLat) + ' aLon=' + hx(r.aLon) + ' beta=' + hx(r.beta) + ' pedal=' + r.pedal);
}
