'use strict';
/* T-023 diagnostic probe (real engine): which R12 'ol' constants / axle7 / gripK the player really uses in the T-004-style spec. */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));
const spec = M2.q11Duel.applyField(M2.q12Strategy.apply(Object.assign({}, Q, {
  parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42,
  wind_physics: false, fb13: false, q11_duel: true, q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
  q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
  track: 'loopGP', laps: 8, q18_flags: q18f }), null));
const d = new Driver(spec), r = d.run, P = r.player();
while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
const S = r.r11;
console.log('spec.q18_ol13=', spec.q18_ol13, ' spec.q18_lock12=', spec.q18_lock12, ' spec.q18_ped13=', spec.q18_ped13, ' spec.q18_rescue13=', spec.q18_rescue13);
console.log('L12 resolved (L12of) = ', JSON.stringify(M2.Q18L12[(!r.q18f || r.q18f['q18.s3.soft'] !== false) ? (M2.Q18R13.values.ol13.indexOf(spec.q18_ol13) >= 0 ? spec.q18_ol13 : M2.Q18R13.legacy.ol13) : 'old']));
console.log('q18f[q18.s3.soft]=', r.q18f && r.q18f['q18.s3.soft'], ' q18.s2.coast=', r.q18f && r.q18f['q18.s2.coast']);
console.log('P.axle7=', JSON.stringify(P.axle7), ' P.dmgG=', P.dmgG, ' P.q13Tyre.gripK=', P.q13Tyre && P.q13Tyre.gripK, ' P.heatK=', P.heatK);
console.log('S.mode=', S.mode, ' pilot=', r.pilot, ' S.surgeLive=', S.surgeLive, ' r7s.h=', P.r7s && P.r7s.h);
console.log('D12.fast=', JSON.stringify(M2.Q18R12.fast), ' fastR=', M2.Q18R12.fastR, ' laneFrac=', M2.Q18R12.laneFrac, ' olK0 etc via L12 above');
console.log('Math.exp(-h/0.15) bits:', (() => { const b = new DataView(new ArrayBuffer(8)); b.setFloat64(0, Math.exp(-M2.TIME.h_s / 0.15)); return b.getBigUint64(0).toString(16); })());
console.log('car size', JSON.stringify(M2.CAR_BODY), ' HW=', r.T.HW);
const pr = P.P;
console.log('P fields: grip=', pr.grip, ' downforce_k=', pr.downforce_k, ' v_rev=', pr.v_rev, ' wheelbase=', pr.wheelbase);
console.log('prims', r.T.prims.map(p => [p.id, p.kind, p.s0.toFixed(2), p.s1.toFixed(2), p.length, p.R, p.sg].join(':')).join(' | '));
console.log('kerbs', r.T.kerbs.length, 'KERB_W', r.T.KERB_W);
