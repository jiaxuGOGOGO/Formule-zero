#!/usr/bin/env node
'use strict';
/**
 * T-011 · 从真引擎导出 carStepG1 实际看到的 ctrl（含 sa/tc）
 * 方式：在 sim.js 加载后，给 carStepG1 包装一层 Proxy，拦截玩家车的调用。
 * sim.js:1441 用的是闭包内的 carStepG1，无法从外部 monkey-patch。
 * 所以我们 patch Run 原型的 advanceTo 方法，在内部捕获。
 *
 * 实际方案：修改 Run 原型的 _substep，在 carStepG1 调用前拦截 c.ctrl。
 * 因为 _substep 是原型方法，可以 monkey-patch。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));

const H = M2.TIME.h_s;
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));

function mkSpec() {
  let spec = Object.assign({}, Q, {
    parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist),
    ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42,
    wind_physics: false, fb13: false, q11_duel: true,
    q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full',
    q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
    track: 'loopGP', laps: 8, q18_flags: q18f
  });
  return M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
}

const FIELDS = ['x', 'y', 'th', 'delta', 'v', 'out', 'kerb', 'draft', 'wear', 'boost', 'ers', 'deploy', 'beta', 'spin', 'ur', 'aLat', 'aLon', 'slip', 'mu', 'gripUse'];

function snapCtrl(ctrl) {
  if (!ctrl) return { r: 0, pedal: 'coast' };
  const s = { r: ctrl.r, pedal: ctrl.pedal };
  if (ctrl.sa) s.sa = { cap: ctrl.sa.cap, rin: ctrl.sa.rin, rout: ctrl.sa.rout };
  if (ctrl.tc) s.tc = true;
  if (ctrl.ers != null) s.ers = ctrl.ers;
  if (ctrl.tv != null) s.tv = ctrl.tv;
  if (ctrl.bv != null) s.bv = ctrl.bv;
  if (ctrl.q16) s.q16 = true;
  return s;
}

// Setup
const spec = mkSpec();
const d = new Driver(spec), r = d.run, P = r.player();
while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
const sn = r.T.norm(15), p = r.T.poseAt(sn);
Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: 0, latV: 0,
  passes: r.T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
P.en.E = 0.50 * P.en.cap;

// Capture ctrl by using Object.defineProperty on P to intercept ctrl reads
// When carStepG1(c, c.P, c.ctrl, cdt) is called at line 1441,
// it reads c.ctrl ONCE at call time. We can intercept via a getter.
const capturedCtrls = [];
let captureActive = false;
let realCtrl = P.ctrl;

Object.defineProperty(P, 'ctrl', {
  get() { 
    if (captureActive) {
      // Capture the ctrl at the moment carStepG1 reads it
      // But ctrl is read multiple times per substep (line 1414, 1417, etc)
      // We need the one at line 1441 specifically.
      // Since we can't distinguish, just capture the last value before each advanceToTick returns.
    }
    return realCtrl;
  },
  set(v) { realCtrl = v; },
  configurable: true,
  enumerable: true,
});

// Alternative simpler approach: since _substep sets P0.ctrl at line 1412,
// then line 1441 reads c.ctrl, the ctrl at line 1441 IS P.ctrl at that point.
// So capture P.ctrl right after advanceToTick, before anything else changes it.
// But we proved this has timing issues.

// Best approach: just capture ctrl INSIDE the loop, using the fact that
// line 1441 reads c.ctrl and c.ctrl is a live reference.
// Use Proxy on the ctrl object to detect when carStepG1 reads .pedal

// Actually simplest: patch the Run's carStep call.
// line 1441: carStepG1(c, c.P, c.ctrl, cdt)
// We can't patch carStepG1 (closure). But we CAN patch the ENTIRE _substep method.

// Let me read the actual _substep method and wrap it.
const origSubstep = r.__proto__._substep;
const ticks = [];

r.__proto__._substep = function(t0, t1, endsOnGrid) {
  // Before calling original, snapshot P.ctrl will be set inside original.
  // After calling original, P.ctrl has been used by carStepG1.
  // The ctrl that carStepG1 saw is the one that was on P when line 1441 executed.
  // 
  // Strategy: after original _substep returns, capture P.ctrl (which was set
  // at line 1412 or by AI, then potentially modified by assists, then read by
  // carStepG1). It hasn't been changed after carStepG1 returns.
  origSubstep.call(this, t0, t1, endsOnGrid);
  if (captureActive) {
    ticks.push(snapCtrl(P.ctrl));
  }
};

// Generate input sequence
const inputByTick = {};
const inputs = [
  { tick: 0, type: 'keydown', code: 'KeyW' },
  { tick: 360, type: 'keyup', code: 'KeyW' },
  { tick: 360, type: 'keydown', code: 'ArrowRight' },
  { tick: 480, type: 'keyup', code: 'ArrowRight' },
  { tick: 480, type: 'keydown', code: 'KeyS' },
  { tick: 599, type: 'keyup', code: 'KeyS' },
];
for (const inp of inputs) {
  if (!inputByTick[inp.tick]) inputByTick[inp.tick] = [];
  inputByTick[inp.tick].push(inp);
}

// Run 600 ticks
captureActive = true;
for (let i = 0; i < 600 && !r.end; i++) {
  if (inputByTick[i]) {
    for (const inp of inputByTick[i]) {
      r.handle({ kind: 'key', type: inp.type, code: inp.code, repeat: false, t_req: r.t });
    }
  }
  r.advanceToTick(r.k + 1);
}
captureActive = false;

// Restore
r.__proto__._substep = origSubstep;
delete P.ctrl;
P.ctrl = realCtrl;

console.log('captured', ticks.length, 'ctrls');

// Save
const outDir = path.join(__dirname, 'expect');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 't011_ctrls.json');
fs.writeFileSync(outPath, JSON.stringify(ticks) + '\n');

const sha = crypto.createHash('sha256').update(fs.readFileSync(outPath)).digest('hex');
console.log('t011_ctrls.json:', sha);
console.log('done');
