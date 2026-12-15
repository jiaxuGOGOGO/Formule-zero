'use strict';
/* T-023 diagnostic: what is P.en.E at the moment of the first advance of the window, and what does tick 0 harvest? (real engine) */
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
const sn = r.T.norm(210), p = r.T.poseAt(sn);
Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: 22, latV: 0, passes: r.T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
P.en.E = 0.50 * P.en.cap;
console.log('before advance: E=', P.en.E, ' cap=', P.en.cap, ' dW=', P.en.dW, ' lapH=', P.en.lapH, ' lapCap=', P.en.lapCap, ' hK=', P.en.hK);
r.handle({ kind: 'key', type: 'keydown', code: 'KeyW', repeat: false, t_req: r.t });
r.advanceToTick(r.k + 1);
console.log('after  advance 0: E=', P.en.E, ' delta=', P.en.E - 0.5 * P.en.cap, ' ctrl.pedal=', P.ctrl.pedal, ' r12HarvK=', P.r12HarvK, ' r7HarvK=', P.r7HarvK, ' r11Harvest=', P.r11Harvest, ' v=', P.v, ' aLon=', P.aLon);
