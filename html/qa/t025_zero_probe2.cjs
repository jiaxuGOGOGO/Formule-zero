'use strict';
/* T-025 probe (real engine only, read-only wrappers): who writes c.aLat around the standstill of window 4?
 * Wraps Run.prototype._substep for the player and, for ticks [T0,T1], prints before/after c.v, c.delta, c.aLat, c.aLon, ctrl.pedal and
 * whether Object.is(c.aLat, -0). Also instruments the aLat property with a setter trap to print the stack of the writer of a +0/-0 value.
 * Usage: node qa/t025_zero_probe2.cjs <inputs.jsonl> <start> <v> [T0] [T1]  (same setup as t025_gen.cjs) */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const [, , inputPath, START_S, START_V, T0s, T1s] = process.argv;
const T0 = +(T0s || 508), T1 = +(T1s || 513), SS = +START_S, SV = +START_V;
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
const sn = r.T.norm(SS), p = r.T.poseAt(sn);
Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: SV, latV: 0, passes: r.T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
P.en.E = 0.50 * P.en.cap;
const inputs = fs.readFileSync(path.resolve(inputPath), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const byTick = {}; for (const e of inputs) (byTick[e.tick] = byTick[e.tick] || []).push(e);
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer); const hx = v => { f64[0] = v; return u64[0].toString(16).padStart(16, '0'); };
let tickNow = -1, trap = false;
let aLatVal = P.aLat;
Object.defineProperty(P, 'aLat', { configurable: true, enumerable: true, get() { return aLatVal; }, set(x) {
  if (trap) { const st = new Error().stack.split('\n').slice(2, 5).map(s => s.trim().replace(/\(.*[\\/]src[\\/]/, '(src/')).join(' <- '); console.log('  [set aLat] tick=' + tickNow + ' value=' + hx(x) + (Object.is(x, -0) ? ' (-0)' : x === 0 ? ' (+0)' : '') + '  by ' + st); }
  aLatVal = x; } });
const proto = Object.getPrototypeOf(r), origSub = proto._substep;
proto._substep = function (t0, t1, g) {
  const inRange = tickNow >= T0 && tickNow <= T1;
  if (inRange) console.log('tick ' + tickNow + ' substep entry: v=' + hx(P.v) + ' delta=' + hx(P.delta) + ' aLat=' + hx(P.aLat) + ' pedal=' + (P.ctrl && P.ctrl.pedal) + ' crash=' + !!P.crash + ' pit=' + !!P.pit + ' finished=' + !!P.finished);
  trap = inRange; origSub.call(this, t0, t1, g); trap = false;
  if (inRange) console.log('tick ' + tickNow + ' substep exit : v=' + hx(P.v) + ' aLat=' + hx(P.aLat) + ' aLon=' + hx(P.aLon));
};
try {
  for (let i = 0; i <= T1 && !r.end; i++) {
    tickNow = i;
    if (byTick[i]) for (const e of byTick[i]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
    r.advanceToTick(r.k + 1);
  }
} finally { proto._substep = origSub; }
