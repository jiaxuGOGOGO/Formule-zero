// T-022 ④ care(c) 的取值来源 (JS 侧只读): 玩家车 q13Tyre.pilot / agent.rt.tyr / careK / wearMul
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));
let spec = Object.assign({}, Q, { parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42,
  wind_physics: false, fb13: false, q11_duel: true, q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
  q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true, track: 'loopGP', laps: 8, q18_flags: q18f });
spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
const d = new Driver(spec), r = d.run, P = r.player();
while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
const q = P.q13Tyre, rt = P.agent && P.agent.rt;
const hx = v => { const b = Buffer.alloc(8); b.writeDoubleBE(v); return b.toString('hex'); };
console.log('driver id (spec.driver) =', spec.driver, '  q13Tyre.pilot =', q.pilot, '  isPlayer =', P.isPlayer);
console.log('agent.rt.tyr =', rt && rt.tyr, '  agent.drv =', JSON.stringify(P.agent && P.agent.drv));
console.log('care formula (q13_tyres.js:21): clamp(1 - (rt.tyr - 73) * 0.0025, 0.93, 1.07)');
const care = rt ? Math.min(1.07, Math.max(0.93, 1 - (rt.tyr - 73) * 0.0025)) : null;
console.log('care recomputed =', care, hx(care), '   q.careK(published) =', q.careK, hx(q.careK));
console.log('wearMul =', q.wearMul, ' run.wearMul =', r.wearMul, ' Q18R12.wearLapK =', M2.Q18R12.wearLapK, ' perLap.T0 =', M2.Q13 ? M2.Q13.perLap : '(n/a)');
// DRIVERS 表里 D2
const D = M2.DRIVERS && (M2.DRIVERS.find ? M2.DRIVERS.find(x => x.id === spec.driver) : M2.DRIVERS[spec.driver]);
console.log('M2.DRIVERS[D2] =', JSON.stringify(D && (D.r || D)));
