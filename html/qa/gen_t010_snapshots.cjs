#!/usr/bin/env node
'use strict';
/**
 * T-010 · 从真引擎导出 600 tick 的 carStepG1 输入/输出快照
 * 在 carStepG1 调用前后，把 c 的完整状态 + ctrl + P.P 全部捕获。
 * 方式：临时 monkey-patch M2.carStepG1，在调用原函数前后记录。
 * 不改物理函数本体。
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

// The 20 output fields we compare
const FIELDS = ['x', 'y', 'th', 'delta', 'v', 'out', 'kerb', 'draft', 'wear', 'boost', 'ers', 'deploy', 'beta', 'spin', 'ur', 'aLat', 'aLon', 'slip', 'mu', 'gripUse'];

// Fields to capture from c (car state) before carStepG1 — everything carStepG1 reads
const C_FIELDS = ['x', 'y', 'th', 'delta', 'v', 'out', 'kerb', 'draft', 'wear',
  'boost', 'ers', 'deploy', 'beta', 'spin', 'ur', 'aLat', 'aLon', 'slip', 'mu', 'gripUse',
  'wearK', 'heatK', 'dmgG', 'dmgA', 'dirty', 'wx', 'sdr', 'errK',
  'otOn', 'r8Rev', 'r11Launch', 'r11Lock', 'r11Runoff',
  'r12GripK', 'r12DfCut', 'r12DfAdd', 'r12DragK', 'r12DraftK', 'r12Scrub', 'r12Drain', 'r12HarvK',
  'r7Tow', 'r7HarvK', 'dgK', 'spinN', 'spinEnd', 'q11Physics',
  'windL3', 'r9Taper', 'r11Harvest'];

function snapC(c) {
  const s = {};
  for (const k of C_FIELDS) {
    const v = c[k];
    if (v !== undefined) s[k] = v;
  }
  // q13Tyre sub-object (key fields)
  if (c.q13Tyre) {
    s.q13Tyre = {
      gripK: c.q13Tyre.gripK,
      thermalK: c.q13Tyre.thermalK,
      wearGripK: c.q13Tyre.wearGripK,
      driveK: c.q13Tyre.driveK,
      tempC: c.q13Tyre.tempC,
      wearMul: c.q13Tyre.wearMul,
      careK: c.q13Tyre.careK,
    };
  }
  // en sub-object (key fields)
  if (c.en) {
    s.en = {
      E: c.en.E, cap: c.en.cap, dW: c.en.dW, dA: c.en.dA,
      lock: c.en.lock, lapCap: c.en.lapCap, lapH: c.en.lapH,
      hK: c.en.hK, used: c.en.used, harvested: c.en.harvested,
      q11Deploy: c.en.q11Deploy, qs: c.en.qs, q16Exit: c.en.q16Exit,
      q18Boost: c.en.q18Boost,
    };
  }
  // axle7
  if (c.axle7) {
    s.axle7 = {
      front: c.axle7.front, rear: c.axle7.rear,
      frontBroken: c.axle7.frontBroken, rearBroken: c.axle7.rearBroken,
      skidLeft: c.axle7.skidLeft, exitLeft: c.axle7.exitLeft,
      pendingSkids: c.axle7.pendingSkids, skidN: c.axle7.skidN,
    };
  }
  return s;
}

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

// Capture strategy: snapshot c BEFORE and AFTER each advanceToTick,
// plus ctrl just before the tick advances.
// carStepG1 is called inside advanceToTick via the closure (line 1441),
// so we capture around the advance call.
const snapshots = [];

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

// Strategy: use a Proxy on P.ctrl to intercept the ctrl that carStepG1 actually sees.
// sim.js:1441: carStepG1(c, c.P, c.ctrl, cdt) — c.ctrl is read once at call time.
// Before advanceToTick: capture 'before' state.
// After advanceToTick: capture 'after' state AND the ctrl that was used (from P.ctrl,
// which is set by the input system inside advanceTo before carStepG1 runs).
//
// Alternative: wrap P with defineProperty to capture ctrl at the moment carStepG1 reads it.
// Simpler: capture P.ctrl AFTER advanceToTick. At that point ctrl still holds the value
// set by the input system, which is what carStepG1 saw. carStepG1 itself doesn't modify
// c.ctrl (it creates a local copy when spin).

// Run 600 ticks
for (let i = 0; i < 600 && !r.end; i++) {
  if (inputByTick[i]) {
    for (const inp of inputByTick[i]) {
      r.handle({ kind: 'key', type: inp.type, code: inp.code, repeat: false, t_req: r.t });
    }
  }
  // Snapshot BEFORE (car state before carStepG1)
  const before = snapC(P);
  
  r.advanceToTick(r.k + 1);
  
  // Snapshot ctrl AFTER advanceToTick (this is the ctrl that was set by the input
  // system inside advanceTo, right before carStepG1 was called)
  const ctrlSnap = snapCtrl(P.ctrl);
  
  // Snapshot AFTER (car state after carStepG1)
  const after = {};
  for (const k of FIELDS) after[k] = P[k];
  snapshots.push({ tick: i, before, ctrl: ctrlSnap, after });
}

console.log('captured', snapshots.length, 'ticks');

// Also dump P.P once (car params are constant)
const PP = JSON.parse(JSON.stringify(P.P));

// Save
const outDir = path.join(__dirname, 'expect');
fs.mkdirSync(outDir, { recursive: true });

const output = { params: PP, ticks: snapshots };
const outPath = path.join(outDir, 't010_snapshots.json');
fs.writeFileSync(outPath, JSON.stringify(output) + '\n');

const sha = crypto.createHash('sha256').update(fs.readFileSync(outPath)).digest('hex');
console.log('t010_snapshots.json:', sha);

// Verify: the 'after' of each tick should match T-004 state_run1
const refLines = fs.readFileSync(path.join(__dirname, 't004_state_run1.jsonl'), 'utf8').trim().split('\n');
let mismatches = 0;
for (let i = 0; i < Math.min(snapshots.length, refLines.length); i++) {
  const ref = JSON.parse(refLines[i]);
  const aft = snapshots[i].after;
  for (const k of ['x', 'y', 'th', 'delta', 'v', 'wear', 'beta', 'slip', 'mu', 'aLat', 'aLon', 'gripUse', 'ur', 'spin']) {
    const diff = Math.abs((aft[k] || 0) - (ref[k] || 0));
    if (diff > 1e-12) {
      if (mismatches < 5) console.log(`tick ${i} ${k}: snap=${aft[k]} ref=${ref[k]} diff=${diff}`);
      mismatches++;
    }
  }
}
console.log('snapshot vs T-004 ref mismatches:', mismatches);
console.log('done');
