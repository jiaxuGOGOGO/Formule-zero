'use strict';
/* T-026 probe (real engine, read-only): every input of the drag term (sim.js:410) at the entry of each substep, for the player, ticks [T0,T1].
 * Wraps Run.prototype._substep (carStepG1 is a closure). Usage: node qa/t026_drag_probe.cjs <inputs.jsonl> <S> <V> <T0> <T1> */
const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const [, , inputPath, SSs, SVs, T0s, T1s] = process.argv; const SS = +SSs, SV = +SVs, T0 = +T0s, T1 = +T1s;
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
const sn = r.T.norm(SS), pose = r.T.poseAt(sn);
Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: SV, latV: 0, passes: r.T.gates.length + 1, x: pose.x, y: pose.y, th: pose.th, spin: 0, out: 0, delta: 0, beta: 0 });
if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
P.en.E = 0.50 * P.en.cap;
const inputs = fs.readFileSync(path.resolve(inputPath), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const by = {}; for (const e of inputs) (by[e.tick] = by[e.tick] || []).push(e);
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer); const hx = v => { f64[0] = +v; return u64[0].toString(16).padStart(16, '0'); };
const proto = Object.getPrototypeOf(r), orig = proto._substep; let tick = -1;
proto._substep = function (t0, t1, ends) {
  if (tick >= T0 && tick <= T1) { const c = P;
    console.log('tick ' + tick + ' sub v=' + c.v + ' draft=' + c.draft + ' r7Tow=' + (c.r7Tow || 0) + ' r12DraftK=' + c.r12DraftK + ' r12DragK=' + c.r12DragK + ' dgK=' + c.dgK + ' windL3=' + !!c.windL3 + ' sdr=' + (c.sdr || 0) + ' q11Physics=' + !!c.q11Physics + ' r8Rev=' + (c.r8Rev || 0) + ' otOn=' + (c.otOn || 0) + ' roll/aero draft hex=' + hx(c.draft)); }
  return orig.apply(this, arguments); };
for (let i = 0; i < 600 && !r.end; i++) {
  tick = i;
  if (by[i]) for (const e of by[i]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
  r.advanceToTick(r.k + 1);
}
