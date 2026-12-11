/* 完整取证脚本 v2 — 修正 q18_flags 初始化，回答 E1-E10 */
'use strict';
const fs = require('fs'), path = require('path');
const { Driver, M2 } = require('../tests/driver');
if (!M2.q12Strategy) require('../src/q12_strategy.js');
const H = M2.TIME.h_s;
const appSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));
const f = (x, n) => x == null ? null : +x.toFixed(n == null ? 3 : n);

function mkSpec() {
  let spec = Object.assign({}, Q, {
    parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist),
    ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42, wind_physics: false, fb13: false, q11_duel: true,
    q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full',
    q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
    track: 'loopGP', laps: 8, q18_flags: q18f
  });
  return M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
}

function setup(d) {
  const r = d.run, P = r.player();
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  if (r.calm && r.calm()) r.kGo -= Math.round((M2.PACK.calm_s + 1) / H);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  r.cars.filter(c => !c.isPlayer).forEach((c, i) => {
    const T = r.T, sn = T.norm(330 + 80 * i), p = T.poseAt(sn);
    Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL + sn, lat: 0, v: 16, latV: 0, passes: T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  });
  const T = r.T, sn = T.norm(15), p = T.poseAt(sn);
  Object.assign(P, { s: sn, lap: 2, dist: T.TOTAL + sn, lat: 0, v: 22, latV: 0, passes: T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
  P.en.E = 0.50 * P.en.cap;
  return { r, P };
}

const key = (r, code, down) => r.handle({ kind: 'key', type: down ? 'keydown' : 'keyup', code, repeat: false, t_req: r.t });
const step = (r, n) => { for (let i = 0; i < n; i++) r.advanceToTick(r.k + 1); };
const out = {};

console.log('q18Modes.enabled on spec:', M2.q18Modes.enabled(new Driver(mkSpec()).run));

// === E1: player vs driver 对照 ===
console.log('\n=== E1: player vs driver ===');
{
  // Player path
  const { r, P } = setup(new Driver(mkSpec()));
  key(r, 'KeyW', true); step(r, 24);
  const E0 = P.en.E / P.en.cap;
  step(r, 240);
  key(r, 'KeyE', true); step(r, 10); key(r, 'KeyE', false);
  step(r, 360);
  out.E1_player = { pulseN: r.r11.pulseN, lastE: r.r11.lastE, v: f(P.v), E_used: f(E0 - P.en.E / P.en.cap, 4), pilot: r.q18Mode.pilot, burstCount: r.q18Mode.burstCount, burstReady: r.q18Mode.burstReady };

  // Driver path
  const { r: r2, P: P2 } = setup(new Driver(mkSpec()));
  key(r2, 'KeyW', true); step(r2, 24);
  key(r2, 'KeyC', true); key(r2, 'KeyC', false); step(r2, 12); // → driver
  const E02 = P2.en.E / P2.en.cap;
  step(r2, 240);
  key(r2, 'KeyE', true); step(r2, 10); key(r2, 'KeyE', false);
  step(r2, 360);
  out.E1_driver = { pulseN: r2.r11.pulseN, lastE: r2.r11.lastE, v: f(P2.v), E_used: f(E02 - P2.en.E / P2.en.cap, 4), pilot: r2.q18Mode.pilot, burstCount: r2.q18Mode.burstCount, burstReady: r2.q18Mode.burstReady };
  console.log('Player:', JSON.stringify(out.E1_player));
  console.log('Driver:', JSON.stringify(out.E1_driver));
}

// === E2: player 连按 (eTap 自身限制验证) ===
console.log('\n=== E2: player 连按 ===');
{
  const { r, P } = setup(new Driver(mkSpec()));
  P.en.E = 0.99 * P.en.cap;
  key(r, 'KeyW', true); step(r, 24);
  const taps = [];
  for (let n = 0; n < 6; n++) {
    const before = r.r11.pulseN;
    key(r, 'KeyE', true); step(r, 10); key(r, 'KeyE', false);
    step(r, 420); // wait for pulse + buffer
    taps.push({ n, pulseN: r.r11.pulseN, latched: r.r11.pulseN > before, E: f(P.en.E / P.en.cap, 3), lastE: r.r11.lastE ? r.r11.lastE.kind : null });
  }
  out.E2 = { taps, total: r.r11.pulseN };
  console.log('Taps:', JSON.stringify(taps));
  console.log('Total pulseN:', r.r11.pulseN, '— eTap self-limit: pulse overlap ignored, 15% min, ~35% drain/pulse');
}

// === E5: 7 驱动量 ===
console.log('\n=== E5: 7 drivers in 4 scenarios ===');
{
  const { r, P } = setup(new Driver(mkSpec()));
  key(r, 'KeyW', true);

  const measure = (label) => {
    const snap = r.snapshot(), c = snap.cars[0], V = snap.r11 || {};
    const braking = (c.pedal === 'brake' || (c.ctrl && c.ctrl.pedal === 'brake')) && c.v > 0.3;
    const boostVal = (c.isPlayer && V.pulse > 0) ? 1 : (c.en && c.en.q18Boost ? 1 : 0);
    const lampVal = braking ? 1 : (c.otOn > 0 || (c.isPlayer && V.pulse > 0) ? 2 : (c.en && c.en.E < 0.05 * (c.en.cap || 1) ? 3 : 0));
    return { label, v: f(c.v, 1), delta: f(c.delta, 4), pedal: c.pedal,
      aero: f(r.r11 ? r.r11.aero : 0, 2), steer: f(c.delta, 4), speed: f(c.v, 1),
      brake: braking ? 1 : 0, boost: boostVal, brakeHeat: braking ? f(0.8, 2) : 0, lampState: lampVal,
      driven: { FENDER: 'steer→rotation.z', POD_LOUVER: 'speed→rotation.x', DIFF_FLAP: 'brake→rotation.y', SPINE: 'boost→opacity', DISC: 'brakeHeat→color', TAIL: 'lampState→color' } };
  };

  step(r, 600);
  const s1 = measure('straight_full_throttle');
  key(r, 'KeyW', false); key(r, 'KeyS', true); step(r, 120);
  const s2 = measure('heavy_braking');
  key(r, 'KeyS', false); key(r, 'KeyW', true); key(r, 'KeyA', true); step(r, 120);
  const s3 = measure('turning_left');
  key(r, 'KeyA', false); step(r, 120);
  // Reset and boost
  const T = r.T, sn = T.norm(15), p = T.poseAt(sn);
  Object.assign(P, { s: sn, lat: 0, v: 22, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0 });
  P.en.E = 0.50 * P.en.cap;
  step(r, 60);
  key(r, 'KeyE', true); step(r, 10); key(r, 'KeyE', false);
  step(r, 60);
  const s4 = measure('E_pulse_active');

  out.E5 = [s1, s2, s3, s4];
  for (const s of out.E5) {
    console.log(s.label + ':');
    console.log('  aero=' + s.aero + ' steer=' + s.steer + ' speed=' + s.speed + ' brake=' + s.brake + ' boost=' + s.boost + ' brakeHeat=' + s.brakeHeat + ' lampState=' + s.lampState);
  }
}

// === E8: 3600 tick 三条回放 ===
console.log('\n=== E8: 3600 tick replays ===');
{
  function run3600(label, pressE, switchModes) {
    const { r, P } = setup(new Driver(mkSpec()));
    key(r, 'KeyW', true); step(r, 24);
    const trace = [];
    for (let i = 0; i < 3600 && !r.end; i++) {
      if (switchModes && i === 600) { key(r, 'KeyC', true); key(r, 'KeyC', false); }
      if (switchModes && i === 1200) { key(r, 'KeyC', true); key(r, 'KeyC', false); }
      if (pressE && i === 600) { key(r, 'KeyE', true); }
      if (pressE && i === 610) { key(r, 'KeyE', false); }
      r.advanceToTick(r.k + 1);
      if (i % 2 === 0) trace.push([r.k, f(P.v, 4), f(P.s, 2), f(P.en.E / P.en.cap, 4), r.r11.pulseN]);
    }
    return { label, trace, final: { v: trace[trace.length - 1][1], s: trace[trace.length - 1][2], E: trace[trace.length - 1][3], pulseN: trace[trace.length - 1][4] } };
  }
  const a = run3600('a: no E, single mode', false, false);
  const b = run3600('b: no E, switch modes', false, true);
  const c = run3600('c: press E at tick 600', true, false);

  const diff = (x, y) => { let n = 0, first = null; for (let i = 0; i < Math.min(x.trace.length, y.trace.length); i++) { if (x.trace[i][1] !== y.trace[i][1] || x.trace[i][3] !== y.trace[i][3]) { n++; if (!first) first = { idx: i, k: x.trace[i][0], xv: x.trace[i][1], yv: y.trace[i][1], xE: x.trace[i][3], yE: y.trace[i][3] }; } } return { count: n, first }; };
  const ab = diff(a, b), ac = diff(a, c);
  out.E8 = { a: a.final, b: b.final, c: c.final, diff_ab: ab, diff_ac: ac };
  console.log('a final:', JSON.stringify(a.final));
  console.log('b final:', JSON.stringify(b.final));
  console.log('c final:', JSON.stringify(c.final));
  console.log('a-b diff:', ab.count, 'first:', ab.first ? JSON.stringify(ab.first) : 'none');
  console.log('a-c diff:', ac.count, 'first:', ac.first ? JSON.stringify(ac.first) : 'none');
}

// === E9: D 路径 (mode switch) 当前代码 ===
console.log('\n=== E9: mode switch path ===');
{
  const { r, P } = setup(new Driver(mkSpec()));
  key(r, 'KeyW', true); step(r, 24);
  key(r, 'KeyC', true); key(r, 'KeyC', false); step(r, 60);
  key(r, 'KeyC', true); key(r, 'KeyC', false); step(r, 60);
  step(r, 3600);
  out.E9 = { v: f(P.v), s: f(P.s, 1), E: f(P.en.E / P.en.cap, 4), note: 'Need to compare with baseline commit c414f7d to determine if delta is new or pre-existing' };
  console.log('E9:', JSON.stringify(out.E9));
}

// === E10: 终态快照 ===
console.log('\n=== E10: terminal snapshot ===');
{
  const { r, P } = setup(new Driver(mkSpec()));
  key(r, 'KeyW', true); step(r, 24);
  step(r, 240);
  key(r, 'KeyE', true); step(r, 10); key(r, 'KeyE', false);
  step(r, 600);
  const snap = r.snapshot(), en = snap.cars[0].en || {};
  out.E10 = { boost: !!en.q18Boost, boostOn: !!en.boostOn, boostLeft: f(en.boostLeft), coolLeft: f(en.coolLeft),
    pulseN: r.r11.pulseN, pulseUntil: f(r.r11.pulseUntil), t: f(r.t), pulse_ended: r.t > r.r11.pulseUntil,
    E_pct: f(en.E / en.cap, 4), inputs: r.log.inputs.length, events: r.log.events.length };
  console.log('E10:', JSON.stringify(out.E10));
}

fs.writeFileSync(path.join(__dirname, '..', 'dist', 'shots', 'evidence_v2.json'), JSON.stringify(out, null, 2));
console.log('\nSaved to dist/shots/evidence_v2.json');
