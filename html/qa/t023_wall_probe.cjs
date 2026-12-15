'use strict';
/* T-023 diagnostic (real engine, read-only): does R12 soft wall / ol / hook act in the T-004 window (s=norm(15), v=0)?
 * Uses the same recipe as t004_export.cjs + the T-004 key input, then reports ol / hook / wallN / r12Scrub / r11Lock per tick. */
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
const sn = r.T.norm(15), p = r.T.poseAt(sn);
Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: 0, latV: 0, passes: r.T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
P.en.E = 0.50 * P.en.cap;
const inputs = fs.readFileSync(path.join(__dirname, 't004_input.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const byTick = {}; for (const e of inputs) (byTick[e.tick] = byTick[e.tick] || []).push(e);
let olNZ = 0, hookNZ = 0, scrubNZ = 0, lockNZ = 0, gripKNZ = 0, shedNot1 = 0, wallN = 0, olMax = 0, riskMax = 0, kerbMax = 0, outMax = 0;
for (let i = 0; i < 600; i++) {
  if (byTick[i]) for (const e of byTick[i]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
  r.advanceToTick(r.k + 1);
  const S = r.r11;
  if ((S.ol || 0) !== 0) olNZ++; if ((S.hook || 0) !== 0) hookNZ++; if ((P.r12Scrub || 0) !== 0) scrubNZ++; if ((P.r11Lock || 0) !== 0) lockNZ++; if ((P.r12GripK || 0) !== 0) gripKNZ++;
  if (P.r12ShedK !== undefined && P.r12ShedK !== 1) shedNot1++;
  olMax = Math.max(olMax, S.ol || 0); riskMax = Math.max(riskMax, S.risk || 0); kerbMax = Math.max(kerbMax, P.kerb || 0); outMax = Math.max(outMax, P.out || 0);
  wallN = S.wallN || 0;
}
console.log('T-004 window (s=norm(15), v=0), real engine, 600 ticks:');
console.log(' ol!=0 ticks:', olNZ, ' olMax:', olMax, ' hook!=0 ticks:', hookNZ, ' r12Scrub!=0:', scrubNZ, ' r11Lock!=0:', lockNZ, ' r12GripK!=0:', gripKNZ);
console.log(' r12ShedK!=1 ticks:', shedNot1, ' wallN (soft wall actions):', wallN, ' riskMax:', riskMax, ' kerbMax:', kerbMax, ' outMax:', outMax);
