/* 诊断脚本：三版本对照测试（只读，不改代码）
 * 在当前代码上跑固定输入序列，记录车体姿态与驱动量。
 * 用法: node qa/diag_3ver.cjs
 * 
 * 注意：此脚本只在当前加载的代码上运行。要对比三个版本，
 * 需要分别 checkout 到 A/B/C 后各跑一次，然后人工对比。
 * 输出 JSON 到 stdout。 */
'use strict';
const fs = require('fs'), path = require('path');
const { Driver, M2 } = require('../tests/driver');
if (!M2.q12Strategy) try { require('../src/q12_strategy.js'); } catch(e) {}
const H = M2.TIME.h_s;
const appSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const f = (x, n) => x == null ? null : +x.toFixed(n == null ? 6 : n);

// Try to set q18_flags if available
let q18f = {};
try { q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null)); } catch(e) {}

function mkSpec() {
  let spec = Object.assign({}, Q, {
    parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist),
    ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42, wind_physics: false, fb13: false, q11_duel: true,
    q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full',
    q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
    track: 'loopGP', laps: 8
  });
  if (Object.keys(q18f).length) spec.q18_flags = q18f;
  return M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
}

function setup() {
  const d = new Driver(mkSpec()), r = d.run, P = r.player();
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  if (r.calm && r.calm()) r.kGo -= Math.round((M2.PACK.calm_s + 1) / H);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  // Park AI far away
  r.cars.filter(c => !c.isPlayer).forEach((c, i) => {
    const T = r.T, sn = T.norm(330 + 80 * i), p = T.poseAt(sn);
    Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL + sn, lat: 0, v: 16, latV: 0,
      passes: T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  });
  // Place player at s=15, v=22
  const sn = r.T.norm(15), p = r.T.poseAt(sn);
  Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: 22, latV: 0,
    passes: r.T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
  P.en.E = 0.80 * P.en.cap;
  return { r, P };
}

const key = (r, code, down) => r.handle({ kind: 'key', type: down ? 'keydown' : 'keyup', code, repeat: false, t_req: r.t });
const step = (r, n) => { for (let i = 0; i < n; i++) r.advanceToTick(r.k + 1); };

const { r, P } = setup();
const trace = [];

function sample(label) {
  const c = r.player();
  const snap = r.snapshot ? r.snapshot() : null;
  const V = r.r11 || {};
  trace.push({
    label, k: r.k, t: f(r.t, 3),
    // Physics
    x: f(c.x), y: f(c.y), th: f(c.th), delta: f(c.delta, 5),
    v: f(c.v, 3), s: f(c.s, 2), lat: f(c.lat, 4),
    aLat: f(c.aLat, 3), aLon: f(c.aLon, 3),
    pedal: c.pedal || (c.ctrl ? c.ctrl.pedal : null),
    // Render-related (pitch/roll are set by render3d, not available in Node)
    // But we can record what render3d WOULD compute:
    pitch_input: f(c.aLon ? -(c.aLon) * 0.0065 : 0, 5), // tp formula from render3d:771
    roll_input: f(c.aLat ? (c.aLat) * 0.007 : 0, 5),     // tr formula from render3d:771
    // Aero
    aero: V.aero != null ? f(V.aero, 3) : null,
    pulse: V.pulse != null ? f(V.pulse, 3) : null,
    pulseN: V.pulseN || 0,
    // Energy
    E_pct: c.en ? f(c.en.E / c.en.cap, 4) : null,
    boostOn: c.en ? !!c.en.q18Boost : false
  });
}

// === Fixed input sequence ===
// Phase 1: accelerate on straight (600 ticks = 5s)
key(r, 'KeyW', true);
step(r, 24);
sample('accel_start');
step(r, 576);
sample('accel_end_v30');

// Phase 2: heavy brake (240 ticks = 2s)
key(r, 'KeyW', false);
key(r, 'KeyS', true);
step(r, 120);
sample('braking_mid');
step(r, 120);
sample('braking_end');
key(r, 'KeyS', false);

// Phase 3: press E on straight (re-accelerate first)
key(r, 'KeyW', true);
step(r, 240);
sample('pre_E');
key(r, 'KeyE', true);
step(r, 10);
key(r, 'KeyE', false);
step(r, 30);
sample('E_pulse_0.3s');
step(r, 90);
sample('E_pulse_1s');
step(r, 180);
sample('E_pulse_end');

// Phase 4: turn left through a bend
key(r, 'KeyA', true);
step(r, 120);
sample('turn_mid');
step(r, 240);
sample('turn_end');
key(r, 'KeyA', false);
step(r, 120);
sample('straight_after_turn');

// Final state
step(r, 120);
sample('final');

// Output
const result = {
  version: 'current',
  build_id: M2.BUILD ? M2.BUILD.id : null,
  q18Modes_enabled: M2.q18Modes ? M2.q18Modes.enabled(r) : false,
  r11_exists: !!r.r11,
  r11_r12: r.r11 ? !!r.r11.r12 : false,
  trace
};

console.log(JSON.stringify(result, null, 2));
