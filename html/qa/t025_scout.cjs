'use strict';
/* T-025 scout: kap sign along loopGP (real engine envelopes). Prints segments where |kap|>1/45 with sign. No port output used. */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));
const spec = Object.assign({}, Q, {
  parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist),
  ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42,
  wind_physics: false, fb13: false, q11_duel: true,
  q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
  q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full',
  q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
  track: 'loopGP', laps: 8, q18_flags: q18f
});
const sp2 = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
const d = new Driver(sp2), r = d.run;
while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
const E = r.r11.env, kapAt = M2.q18R11._int.kapAt, T = r.T;
console.log('TOTAL=' + T.TOTAL);
let seg = null; const out = [];
for (let s = 0; s < T.TOTAL; s += 1) {
  const k = kapAt(E, s), sg = Math.abs(k) > 1 / 45 ? Math.sign(k) : 0;
  if (sg !== 0 && (!seg || seg.sg !== sg)) { if (seg) out.push(seg); seg = { sg, s0: s, s1: s, kmax: Math.abs(k) }; }
  else if (sg !== 0) { seg.s1 = s; seg.kmax = Math.max(seg.kmax, Math.abs(k)); }
  else if (seg && s - seg.s1 > 10) { out.push(seg); seg = null; }
}
if (seg) out.push(seg);
for (const g of out) console.log((g.sg > 0 ? 'LEFT ' : 'RIGHT') + ' s=' + g.s0 + '..' + g.s1 + ' kmax=' + g.kmax.toFixed(4) + ' R~' + (1 / g.kmax).toFixed(1));
for (const p of T.prims) if (p.kind === 'A') console.log('prim ' + p.id + ' s0=' + p.s0.toFixed(1) + ' len=' + p.length.toFixed(1) + ' R=' + p.R);
