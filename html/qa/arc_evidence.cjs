/* 综合取证脚本 — 回答 E1/E5/E8/E9/E10/E11 等需要实测数据的问题。
 * 不改代码，只跑模拟和采集数据。 */
'use strict';
const fs = require('fs'), path = require('path');
const { Driver, M2, scriptDrive } = require('../tests/driver');
if (!M2.q12Strategy) require('../src/q12_strategy.js');
const H = M2.TIME.h_s;
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(src)[1]);
const f = (x, n) => x == null ? null : +x.toFixed(n == null ? 3 : n);

function mk(overrides) {
  let spec = Object.assign({}, Q, {
    parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist),
    ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42, wind_physics: false, fb13: false, q11_duel: true,
    q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full',
    q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
    track: 'loopGP', laps: 8
  }, overrides || {});
  spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
  return new Driver(spec);
}

const key = (r, code, down) => r.handle({ kind: 'key', type: down ? 'keydown' : 'keyup', code, repeat: false, t_req: r.t });
const step = (r, n) => { for (let i = 0; i < n; i++) r.advanceToTick(r.k + 1); };

function place(r, c, s, v, lat) {
  const T = r.T, sn = T.norm(s), p = T.poseAt(sn), N = T.gates.length;
  Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL + sn, lat: lat || 0, v, latV: 0,
    passes: N + Math.max(1, T.gates.filter(g => g.s <= sn).length),
    x: p.x - Math.sin(p.th) * (lat || 0), y: p.y + Math.cos(p.th) * (lat || 0),
    th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  if (c.isPlayer && r.r11) { r.r11.u = (lat || 0) / Math.max(0.5, r.T.HW - M2.CAR_BODY.width / 2); r.r11.lock = 0; }
}

function runToRacing(d) {
  const r = d.run;
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  if (r.calm && r.calm()) r.kGo -= Math.round((M2.PACK.calm_s + 1) / H);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  return r;
}

const out = {};

// === E1: driver 路径对照（修复后，pilot=driver 仍然有效且有限制） ===
console.log('=== E1: driver 路径 ===');
{
  const d = mk(); const r = runToRacing(d); const P = r.player();
  r.cars.filter(c => !c.isPlayer).forEach((c, i) => place(r, c, 330 + 80 * i, 16, 0));
  place(r, P, 15, 22, 0); P.en.E = 0.50 * P.en.cap;
  key(r, 'KeyW', true); step(r, 24);
  // Switch to driver mode
  key(r, 'KeyC', true); key(r, 'KeyC', false); step(r, 12);
  const v0 = P.v, E0 = P.en.E / P.en.cap;
  // Tap E as driver
  step(r, 240);
  key(r, 'KeyE', true); step(r, 10); key(r, 'KeyE', false);
  step(r, 360); // let pulse run
  out.E1_driver = {
    pulseN: r.r11.pulseN, denyN: r.r11.denyN,
    lastE: r.r11.lastE, v_final: f(P.v), E_final: f(P.en.E / P.en.cap, 4),
    E_used: f(E0 - P.en.E / P.en.cap, 4),
    q18Mode_pilot: r.q18Mode ? r.q18Mode.pilot : null,
    burstCount: r.q18Mode ? r.q18Mode.burstCount : null,
    burstReady: r.q18Mode ? r.q18Mode.burstReady : null
  };
  console.log('E1 driver:', JSON.stringify(out.E1_driver));
}

// === E1 player 路径对照 ===
{
  const d = mk(); const r = runToRacing(d); const P = r.player();
  r.cars.filter(c => !c.isPlayer).forEach((c, i) => place(r, c, 330 + 80 * i, 16, 0));
  place(r, P, 15, 22, 0); P.en.E = 0.50 * P.en.cap;
  key(r, 'KeyW', true); step(r, 24);
  const E0 = P.en.E / P.en.cap;
  // Stay in player mode, tap E
  step(r, 240);
  key(r, 'KeyE', true); step(r, 10); key(r, 'KeyE', false);
  step(r, 360);
  out.E1_player = {
    pulseN: r.r11.pulseN, denyN: r.r11.denyN,
    lastE: r.r11.lastE, v_final: f(P.v), E_final: f(P.en.E / P.en.cap, 4),
    E_used: f(E0 - P.en.E / P.en.cap, 4),
    q18Mode_pilot: r.q18Mode ? r.q18Mode.pilot : null,
    burstCount: r.q18Mode ? r.q18Mode.burstCount : null,
    burstReady: r.q18Mode ? r.q18Mode.burstReady : null
  };
  console.log('E1 player:', JSON.stringify(out.E1_player));
}

// === E2: player 连按 E 验证无限连按 ===
console.log('\n=== E2: player 连按 E 测试 ===');
{
  const d = mk(); const r = runToRacing(d); const P = r.player();
  r.cars.filter(c => !c.isPlayer).forEach((c, i) => place(r, c, 330 + 80 * i, 16, 0));
  place(r, P, 15, 22, 0); P.en.E = 0.99 * P.en.cap;
  key(r, 'KeyW', true); step(r, 24);
  const taps = [];
  for (let n = 0; n < 6; n++) {
    const before = r.r11.pulseN;
    key(r, 'KeyE', true); step(r, 10); key(r, 'KeyE', false);
    // Wait for pulse to end (2.5s = 300 ticks) + 1s buffer
    step(r, 420);
    taps.push({ n, pulseN: r.r11.pulseN, latched: r.r11.pulseN > before,
      E: f(P.en.E / P.en.cap, 3), lastE: r.r11.lastE ? r.r11.lastE.kind : null });
  }
  out.E2_player_multitap = { taps, total_pulseN: r.r11.pulseN, final_E: f(P.en.E / P.en.cap, 3) };
  console.log('E2 player multitap:', JSON.stringify(out.E2_player_multitap, null, 1));
}

// === E5: 7 驱动量实测值（Node 环境，从 snapshot 推算） ===
console.log('\n=== E5: 7 驱动量实测 ===');
{
  const d = mk(); const r = runToRacing(d); const P = r.player();
  r.cars.filter(c => !c.isPlayer).forEach((c, i) => place(r, c, 330 + 80 * i, 16, 0));
  place(r, P, 15, 22, 0); P.en.E = 0.50 * P.en.cap;
  key(r, 'KeyW', true);
  
  const scenarios = [];
  // Straight full speed
  step(r, 600);
  const snap1 = r.snapshot(); const P1 = snap1.cars[0];
  scenarios.push({ scenario: 'straight_full_speed', v: f(P1.v,1), delta: f(P1.delta,4), pedal: P1.pedal,
    aero_flapOpen: f(r.r11 ? r.r11.aero : 0, 2),
    boost_pulse: r.r11 ? r.r11.pulseN : 0,
    en_E_pct: f(P1.en ? P1.en.E / P1.en.cap : 0, 3),
    en_boostOn: P1.en ? !!P1.en.boostOn : false });

  // Braking
  key(r, 'KeyW', false); key(r, 'KeyS', true); step(r, 120);
  const snap2 = r.snapshot(); const P2 = snap2.cars[0];
  scenarios.push({ scenario: 'braking', v: f(P2.v,1), delta: f(P2.delta,4), pedal: P2.pedal,
    aero_flapOpen: f(r.r11 ? r.r11.aero : 0, 2) });
  key(r, 'KeyS', false);

  // Turning left
  key(r, 'KeyW', true); key(r, 'KeyA', true); step(r, 120);
  const snap3 = r.snapshot(); const P3 = snap3.cars[0];
  scenarios.push({ scenario: 'turning_left', v: f(P3.v,1), delta: f(P3.delta,4), pedal: P3.pedal });
  key(r, 'KeyA', false);

  // E pulse active
  step(r, 120);
  place(r, P, 15, 22, 0); P.en.E = 0.50 * P.en.cap;
  step(r, 60);
  key(r, 'KeyE', true); step(r, 10); key(r, 'KeyE', false);
  step(r, 60); // mid-pulse
  const snap4 = r.snapshot(); const P4 = snap4.cars[0];
  scenarios.push({ scenario: 'E_pulse_active', v: f(P4.v,1), delta: f(P4.delta,4), pedal: P4.pedal,
    pulse: r.r11 ? (r.t < r.r11.pulseUntil) : false,
    en_boostOn: P4.en ? !!P4.en.boostOn : false,
    en_E_pct: f(P4.en ? P4.en.E / P4.en.cap : 0, 3) });

  // Derive driver values as render3d would compute them
  for (const s of scenarios) {
    const snap = s === scenarios[0] ? snap1 : s === scenarios[1] ? snap2 : s === scenarios[2] ? snap3 : snap4;
    const c = snap.cars[0], V = snap.r11;
    const braking = (c.pedal === 'brake' || (c.ctrl && c.ctrl.pedal === 'brake')) && c.v > 0.3;
    const boostVal = (c.isPlayer && V && V.pulse > 0) ? 1 : (c.en && c.en.q18Boost ? 1 : 0);
    const brakeVal = braking ? 1 : 0;
    const lampVal = braking ? 1 : (c.otOn > 0 || (c.isPlayer && V && V.pulse > 0) ? 2 : (c.en && c.en.E != null && c.en.E < 0.05 * (c.en.cap || 1) ? 3 : 0));
    s.drivers = {
      aero: f(0, 2), // flapOpen starts at 0 in render3d
      steer: f(c.delta || 0, 4),
      speed: f(c.v || 0, 1),
      brake: brakeVal,
      boost: boostVal,
      brakeHeat: braking ? f(0.8, 2) : 0,
      lampState: lampVal
    };
  }
  out.E5 = scenarios;
  for (const s of scenarios) console.log('E5', s.scenario + ':', JSON.stringify(s.drivers));
}

// === E8: 3600 tick 回放 ===
console.log('\n=== E8: 3600 tick 回放 ===');
{
  // Path a: single mode, no E
  const d_a = mk(); const r_a = runToRacing(d_a); const P_a = r_a.player();
  r_a.cars.filter(c => !c.isPlayer).forEach((c, i) => place(r_a, c, 330 + 80 * i, 16, 0));
  place(r_a, P_a, 15, 22, 0); P_a.en.E = 0.50 * P_a.en.cap;
  key(r_a, 'KeyW', true); step(r_a, 24);
  const trace_a = [];
  for (let i = 0; i < 3600 && !r_a.end; i++) {
    r_a.advanceToTick(r_a.k + 1);
    if (i % 2 === 0) trace_a.push([r_a.k, f(P_a.v,4), f(P_a.s,2), f(P_a.en.E/P_a.en.cap,4), r_a.r11.pulseN]);
  }
  
  // Path b: switch modes (player→driver→player), no E
  const d_b = mk(); const r_b = runToRacing(d_b); const P_b = r_b.player();
  r_b.cars.filter(c => !c.isPlayer).forEach((c, i) => place(r_b, c, 330 + 80 * i, 16, 0));
  place(r_b, P_b, 15, 22, 0); P_b.en.E = 0.50 * P_b.en.cap;
  key(r_b, 'KeyW', true); step(r_b, 24);
  const trace_b = [];
  for (let i = 0; i < 3600 && !r_b.end; i++) {
    r_b.advanceToTick(r_b.k + 1);
    if (i === 600) { key(r_b, 'KeyC', true); key(r_b, 'KeyC', false); } // → driver
    if (i === 1200) { key(r_b, 'KeyC', true); key(r_b, 'KeyC', false); } // → player
    if (i % 2 === 0) trace_b.push([r_b.k, f(P_b.v,4), f(P_b.s,2), f(P_b.en.E/P_b.en.cap,4), r_b.r11.pulseN]);
  }

  // Path c: press E at tick 600
  const d_c = mk(); const r_c = runToRacing(d_c); const P_c = r_c.player();
  r_c.cars.filter(c => !c.isPlayer).forEach((c, i) => place(r_c, c, 330 + 80 * i, 16, 0));
  place(r_c, P_c, 15, 22, 0); P_c.en.E = 0.50 * P_c.en.cap;
  key(r_c, 'KeyW', true); step(r_c, 24);
  const trace_c = [];
  for (let i = 0; i < 3600 && !r_c.end; i++) {
    r_c.advanceToTick(r_c.k + 1);
    if (i === 600) { key(r_c, 'KeyE', true); step(r_c, 0); }
    if (i === 610) { key(r_c, 'KeyE', false); }
    if (i % 2 === 0) trace_c.push([r_c.k, f(P_c.v,4), f(P_c.s,2), f(P_c.en.E/P_c.en.cap,4), r_c.r11.pulseN]);
  }

  // Compare a vs b
  let diffAB = 0, firstDiffAB = null;
  for (let i = 0; i < Math.min(trace_a.length, trace_b.length); i++) {
    if (trace_a[i][1] !== trace_b[i][1] || trace_a[i][3] !== trace_b[i][3]) {
      diffAB++;
      if (!firstDiffAB) firstDiffAB = { idx: i, k: trace_a[i][0], a_v: trace_a[i][1], b_v: trace_b[i][1], a_E: trace_a[i][3], b_E: trace_b[i][3] };
    }
  }
  // Compare a vs c
  let diffAC = 0, firstDiffAC = null;
  for (let i = 0; i < Math.min(trace_a.length, trace_c.length); i++) {
    if (trace_a[i][1] !== trace_c[i][1] || trace_a[i][3] !== trace_c[i][3]) {
      diffAC++;
      if (!firstDiffAC) firstDiffAC = { idx: i, k: trace_a[i][0], a_v: trace_a[i][1], c_v: trace_c[i][1], a_E: trace_a[i][3], c_E: trace_c[i][3] };
    }
  }
  out.E8 = {
    a_samples: trace_a.length, b_samples: trace_b.length, c_samples: trace_c.length,
    a_final: { v: trace_a[trace_a.length-1][1], s: trace_a[trace_a.length-1][2], E: trace_a[trace_a.length-1][3], pulseN: trace_a[trace_a.length-1][4] },
    b_final: { v: trace_b[trace_b.length-1][1], s: trace_b[trace_b.length-1][2], E: trace_b[trace_b.length-1][3], pulseN: trace_b[trace_b.length-1][4] },
    c_final: { v: trace_c[trace_c.length-1][1], s: trace_c[trace_c.length-1][2], E: trace_c[trace_c.length-1][3], pulseN: trace_c[trace_c.length-1][4] },
    diffAB: { count: diffAB, firstDiff: firstDiffAB },
    diffAC: { count: diffAC, firstDiff: firstDiffAC }
  };
  console.log('E8 a-b diff:', diffAB, 'first:', firstDiffAB ? JSON.stringify(firstDiffAB) : 'none');
  console.log('E8 a-c diff:', diffAC, 'first:', firstDiffAC ? JSON.stringify(firstDiffAC) : 'none');
  console.log('E8 finals:', JSON.stringify({ a: out.E8.a_final, b: out.E8.b_final, c: out.E8.c_final }));
}

// === E9: D 路径基线对照 ===
console.log('\n=== E9: mode switch 基线 ===');
{
  // This IS on the current code (修复后). The question is whether the -1.787 also exists in baseline.
  // We can only test current code here. The baseline would need checkout. Report what we have.
  const d = mk(); const r = runToRacing(d); const P = r.player();
  r.cars.filter(c => !c.isPlayer).forEach((c, i) => place(r, c, 330 + 80 * i, 16, 0));
  place(r, P, 15, 22, 0); P.en.E = 0.50 * P.en.cap;
  key(r, 'KeyW', true); step(r, 24);
  // Switch player→driver→player
  key(r, 'KeyC', true); key(r, 'KeyC', false); step(r, 60);
  key(r, 'KeyC', true); key(r, 'KeyC', false); step(r, 60);
  step(r, 3600);
  out.E9_current = { v_final: f(P.v), s_final: f(P.s, 1), E_final: f(P.en.E / P.en.cap, 4) };
  console.log('E9 current D path:', JSON.stringify(out.E9_current));
}

// === E10: 终态快照 ===
console.log('\n=== E10: 终态快照 ===');
{
  // After E pulse
  const d = mk(); const r = runToRacing(d); const P = r.player();
  r.cars.filter(c => !c.isPlayer).forEach((c, i) => place(r, c, 330 + 80 * i, 16, 0));
  place(r, P, 15, 22, 0); P.en.E = 0.50 * P.en.cap;
  key(r, 'KeyW', true); step(r, 24);
  step(r, 240);
  key(r, 'KeyE', true); step(r, 10); key(r, 'KeyE', false);
  step(r, 600); // well past pulse end
  const snap = r.snapshot();
  const en = snap.cars[0].en || {};
  out.E10 = {
    boost_value: en.q18Boost || false,
    boostOn: !!en.boostOn,
    boostLeft: en.boostLeft || 0,
    coolLeft: en.coolLeft || 0,
    coolDur: en.coolDur || 0,
    pulseN: r.r11 ? r.r11.pulseN : 0,
    pulseUntil: r.r11 ? f(r.r11.pulseUntil, 3) : null,
    t_now: f(r.t, 3),
    pulse_ended: r.r11 ? r.t > r.r11.pulseUntil : null,
    E_pct: f(en.E / en.cap, 4),
    input_count: r.log.inputs.length,
    event_count: r.log.events.length
  };
  console.log('E10:', JSON.stringify(out.E10));
}

// Save full report
const outPath = path.join(__dirname, '..', 'dist', 'shots', 'evidence_report.json');
fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log('\nFull report saved to', outPath);
