'use strict';
/* T-023 diagnostic (real engine, read-only wrapper): record carStepG1's ENTRY state and the car params it reads, for the player,
 * in the T-023 window, for ticks in [T0, T1] (default 575..585).  carStepG1 is a closure in sim.js, so we wrap Run.prototype._substep:
 * the entry state of the player is the state right before origSub is called.  Output: decimal 17 digits + hex for every field.
 * Usage: node qa/t023_step_probe.cjs [T0] [T1] */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const T0 = +(process.argv[2] || 575), T1 = +(process.argv[3] || 585);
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
const inputs = fs.readFileSync(path.join(__dirname, 't023_input.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const byTick = {}; for (const e of inputs) (byTick[e.tick] = byTick[e.tick] || []).push(e);
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
const hx = v => { if (typeof v !== 'number') return String(v); f64[0] = v; return u64[0].toString(16).padStart(16, '0'); };
const F = ['x', 'y', 'th', 'delta', 'v', 'beta', 'spin', 'out', 'kerb', 'draft', 'wear', 'r12DfCut', 'r12DfAdd', 'r12DragK', 'r11Runoff', 'r11Harvest', 'r12GripK', 'r11Lock', 'r12Scrub', 'r11Launch', 'r7Tow', 'r12HarvK', 'r7HarvK', 'dmgG', 'dmgA', 'errK', 'r12Aero', 'dgK', 'r12DraftK', 'r8Rev', 'sdr', 'dirty', 'boost', 'heatK', 'q11Physics'];
let TICK = 0;
const proto = Object.getPrototypeOf(r), origSub = proto._substep;
proto._substep = function (t0, t1, g) {
  if (TICK >= T0 && TICK <= T1) {
    const c = P, ct = c.ctrl || {};
    const o = { tick: TICK, ctrl: { pedal: ct.pedal, r: ct.r, tv: ct.tv, bv: ct.bv, sa: ct.sa ? [ct.sa.cap, ct.sa.rin, ct.sa.rout] : null, tc: !!ct.tc, q16: !!ct.q16 } };
    for (const k of F) o[k] = c[k];
    o.q13 = c.q13Tyre ? { tempC: c.q13Tyre.tempC, gripK: c.q13Tyre.gripK, driveK: c.q13Tyre.driveK } : null;
    o.en = c.en ? { E: c.en.E, dW: c.en.dW, lapH: c.en.lapH } : null;
    o.P = { downforce_k: c.P.downforce_k, power: c.P.power, accel_max: c.P.accel_max, grip: c.P.grip, drag_k: c.P.drag_k, rear_k: c.P.rear_k, v_rev: c.P.v_rev };
    console.log(JSON.stringify(o, (k, v) => (typeof v === 'number' ? hx(v) + '=' + v : (v === undefined ? 'undefined' : v))));
  }
  origSub.call(this, t0, t1, g);
};
let tick = 0;
for (; tick <= T1; tick++) {
  if (byTick[tick]) for (const e of byTick[tick]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
  TICK = tick;
  r.advanceToTick(r.k + 1);
}
