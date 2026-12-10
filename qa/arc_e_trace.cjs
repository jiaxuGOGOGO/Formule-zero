/* ARC E-boost trace — 验证 E 键在 q18.2.modes 下是否正常触发 pulse。
 * 四条路径：
 *   A. 全程不按 E（基线）
 *   B. 在直道按 E 一次（player 模式，q18.2.modes on）
 *   C. 与 B 相同但 q18.2.modes off（对照）
 *   D. 全程不按 E 但切模式 A→B→A
 *
 * 输出：每条路径的 pulseN, 速度差, 电量消耗。
 * 退出码 0 = E 在 player 模式下有效（pulseN > 0）; 1 = 失败 */
'use strict';
const fs = require('fs'), path = require('path');
const { Driver, M2 } = require('../tests/driver');
if (!M2.q12Strategy) require('../src/q12_strategy.js');
const H = M2.TIME.h_s;
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(src)[1]);

function mk(modesOn) {
  let spec = Object.assign({}, Q, {
    parts: Object.assign({}, Q.parts),
    assist: Object.assign({}, Q.assist),
    ai_ids: Q.ai_ids.slice(),
    driver: 'D2', seed: 42, wind_physics: false, fb13: false, q11_duel: true,
    q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full',
    q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
    track: 'loopGP', laps: 8
  });
  // Override q18.2.modes flag if needed
  if (!modesOn) {
    if (!spec.q18_flags) spec.q18_flags = {};
    spec.q18_flags['q18.2.modes'] = false;
  }
  spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
  const d = new Driver(spec);
  const r = d.run;
  // Advance to RUNNING
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  // Skip calm period
  if (r.calm && r.calm()) r.kGo -= Math.round((M2.PACK.calm_s + 1) / H);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  return { d, r };
}

const key = (r, code, down) => r.handle({ kind: 'key', type: down ? 'keydown' : 'keyup', code, repeat: false, t_req: r.t });
const step = (r, n) => { for (let i = 0; i < n; i++) r.advanceToTick(r.k + 1); };
const f = (x, n) => x == null ? null : +x.toFixed(n || 2);

function place(r, c, s, v, lat) {
  const T = r.T, sn = T.norm(s), p = T.poseAt(sn), N = T.gates.length;
  Object.assign(c, {
    s: sn, lap: 2, dist: T.TOTAL + sn, lat: lat || 0, v, latV: 0,
    passes: N + Math.max(1, T.gates.filter(g => g.s <= sn).length),
    x: p.x - Math.sin(p.th) * (lat || 0),
    y: p.y + Math.cos(p.th) * (lat || 0),
    th: p.th, spin: 0, out: 0, delta: 0, beta: 0
  });
  if (c.isPlayer && r.r11) {
    r.r11.u = (lat || 0) / Math.max(0.5, r.T.HW - M2.CAR_BODY.width / 2);
    r.r11.lock = 0;
  }
}

function runPath(label, modesOn, doE, doModeSwitch) {
  const { d, r } = mk(modesOn);
  const P = r.player();
  // Park AI cars far away
  r.cars.filter(c => !c.isPlayer).forEach((c, i) => place(r, c, 330 + 80 * i, 16, 0));
  // Place player on straight
  place(r, P, 15, 22, 0);
  P.en.E = 0.50 * P.en.cap; // 50% battery

  // Hold W
  key(r, 'KeyW', true);
  step(r, 24);

  const t0 = r.t, v0 = P.v, E0 = P.en.E / P.en.cap;
  const trace = [];

  // Mode switch test (A→B→A)
  if (doModeSwitch) {
    // Press C (player→driver)
    key(r, 'KeyC', true); key(r, 'KeyC', false);
    step(r, 60);
    // Press C again (driver→player)
    key(r, 'KeyC', true); key(r, 'KeyC', false);
    step(r, 60);
  }

  // Tap E at tick 240 (2 seconds in)
  if (doE) {
    step(r, 240);
    key(r, 'KeyE', true);
    step(r, 10); // ~0.08s press
    key(r, 'KeyE', false);
  }

  // Run 3600 ticks total (30 seconds)
  const totalTicks = 3600;
  const startK = r.k;
  for (let i = 0; i < totalTicks && !r.end; i++) {
    r.advanceToTick(r.k + 1);
    if (i % 60 === 0) { // Sample every 0.5s
      trace.push({
        k: r.k,
        t: f(r.t, 3),
        v: f(P.v, 3),
        E: f(P.en ? P.en.E / P.en.cap : 0, 4),
        boost: P.en ? !!P.en.q18Boost : false,
        pulseN: r.r11 ? r.r11.pulseN : 0,
        mode: r.q18Mode ? r.q18Mode.pilot : (r.r11 ? r.r11.mode : 'n/a')
      });
    }
  }

  const result = {
    label,
    modesOn,
    doE,
    doModeSwitch: !!doModeSwitch,
    pulseN: r.r11 ? r.r11.pulseN : 0,
    denyN: r.r11 ? r.r11.denyN : 0,
    lastE: r.r11 && r.r11.lastE ? r.r11.lastE : null,
    v_final: f(P.v, 3),
    E_final: f(P.en ? P.en.E / P.en.cap : 0, 4),
    E_used: f(P.en ? (E0 - P.en.E / P.en.cap) : 0, 4),
    s_final: f(P.s, 1),
    trace_samples: trace.length,
    q18Mode_pilot: r.q18Mode ? r.q18Mode.pilot : null
  };

  return { result, trace };
}

console.log('=== ARC E-boost trace ===\n');

// Path A: no E press (baseline)
const A = runPath('A: no E (baseline)', true, false, false);
console.log('A:', JSON.stringify(A.result, null, 1));

// Path B: E press with q18.2.modes on (player mode)
const B = runPath('B: E with modes on (player)', true, true, false);
console.log('\nB:', JSON.stringify(B.result, null, 1));

// Path C: E press with q18.2.modes off (control)
const C = runPath('C: E with modes off', false, true, false);
console.log('\nC:', JSON.stringify(C.result, null, 1));

// Path D: no E, mode switch A→B→A
const D = runPath('D: no E, mode switch A→B→A', true, false, true);
console.log('\nD:', JSON.stringify(D.result, null, 1));

// Analysis
console.log('\n=== Analysis ===');
console.log('B.pulseN (modes on, player E):', B.result.pulseN, B.result.pulseN > 0 ? '(E works)' : '(E BROKEN)');
console.log('C.pulseN (modes off, E):', C.result.pulseN, C.result.pulseN > 0 ? '(E works)' : '(E BROKEN)');
console.log('B vs A speed delta:', f(B.result.v_final - A.result.v_final, 3));
console.log('B vs A distance delta:', f(B.result.s_final - A.result.s_final, 1));
console.log('B vs A energy used delta:', f(B.result.E_used - A.result.E_used, 4));
console.log('A vs D (no E, mode switch):', f(D.result.v_final - A.result.v_final, 3), '(should be ~0 or explainable)');

// Diff A vs B trace (E-related fields only)
let diffCount = 0;
for (let i = 0; i < Math.min(A.trace.length, B.trace.length); i++) {
  if (A.trace[i].v !== B.trace[i].v || A.trace[i].boost !== B.trace[i].boost) diffCount++;
}
console.log('A-B trace diff points:', diffCount, '/ ', Math.min(A.trace.length, B.trace.length));

// Save full report
const report = { A: A.result, B: B.result, C: C.result, D: D.result,
  pass: B.result.pulseN > 0 && C.result.pulseN > 0,
  analysis: {
    e_works_with_modes: B.result.pulseN > 0,
    e_works_without_modes: C.result.pulseN > 0,
    speed_delta_B_vs_A: f(B.result.v_final - A.result.v_final, 3),
    energy_delta_B_vs_A: f(B.result.E_used - A.result.E_used, 4),
    no_e_mode_switch_clean: Math.abs(D.result.v_final - A.result.v_final) < 0.5
  }
};

const outPath = path.join(__dirname, '..', 'dist', 'shots', 'e_trace_report.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log('\nReport saved to', outPath);
console.log(report.pass ? '\nPASS' : '\nFAIL');
process.exit(report.pass ? 0 : 1);
