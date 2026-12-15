'use strict';
/* T-023: driver / scene constants that the axle-front accumulator needs (scene constants, same class as k0 / kGo).
 * Dumped from the REAL engine as bit patterns: c.wearK, c.axleCare15 {rating, k, oldCareK}, P.P.wear_rate, P.P.brake_max,
 * M2.AXLE_CARE15, AXLE7 rules, CAR_BODY.width, Q18R11.uMax, Q18R12 table subset used by the C# R12 port.
 * Output: qa/expect/t023_driver.json */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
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
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
const hx = v => { f64[0] = v; return u64[0].toString(16).padStart(16, '0'); };
const care = P.axleCare15, C = M2.AXLE_CARE15, A7 = M2.axle7Rules, D12 = M2.Q18R12, L12 = M2.Q18L12.old;
const out = {
  wearK: hx(P.wearK), care_rating: hx(care.rating), care_k: hx(care.k), care_oldCareK: hx(care.oldCareK), care_source: care.source,
  wear_rate: hx(P.P.wear_rate), brake_max: hx(P.P.brake_max),
  AXLE_CARE15: Object.fromEntries(Object.entries(C).map(([k, v]) => [k, hx(v)])),
  AXLE7: { frontBrake: hx(A7.frontBrake), frontCorner: hx(A7.frontCorner), warn: hx(A7.warn) },
  body_width: hx(M2.CAR_BODY.width), body_cx: hx(M2.CAR_BODY.body_center[0]),
  R11_uMax: hx(M2.Q18R11.uMax),
  R12: Object.fromEntries(['cornerK0', 'cornerK1', 'cornerR0', 'cornerR1', 'gripLo', 'gripHi', 'axleBrokenK', 'axleWearK', 'laneFrac', 'hookU', 'kerbGripK', 'heatShedS', 'fastR', 'wallM', 'wallDecel', 'wallVFloor', 'wallYawK'].map(k => [k, hx(D12[k])])),
  L12_old: Object.fromEntries(Object.entries(L12).map(([k, v]) => [k, hx(v)])),
  h: hx(M2.TIME.h_s), P_grip: hx(P.P.grip), P_downforce_k: hx(P.P.downforce_k), P_v_rev: hx(P.P.v_rev),
  fast_loopGP: D12.fast.loopGP, HW: hx(r.T.HW),
};
const p = path.join(__dirname, 'expect', 't023_driver.json');
fs.writeFileSync(p, JSON.stringify(out, null, 1) + '\n');
console.log('wrote', p, 'sha256=', crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));
console.log('wearK=', P.wearK, 'care.rating=', care.rating, 'care.k=', care.k, 'care.oldCareK=', care.oldCareK, 'source=', care.source);
console.log('L12 old =', JSON.stringify(L12));
