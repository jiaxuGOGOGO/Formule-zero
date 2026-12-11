#!/usr/bin/env node
'use strict';
/**
 * T-012 · 在 carStepG1 入口处精确捕获 c 的状态
 * 方式：给 P.P（carStepG1 第二个参数）的 grip 属性设 getter，
 * carStepG1 在 sim.js:305 读 P.grip 时触发捕获。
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

// Intercept: replace P.P with a Proxy that captures state when grip is read
const realPP = P.P;
const entries = [];
let captureActive = false;
let capturedThisTick = false;

function snapEntry() {
  // Read the ACTUAL P.P values that carStepG1 will use (may be modified by q14Balance)
  const pp = currentPP;
  const e = {
    // P.P params (may differ from original due to q14Balance)
    PP_accel_max: pp.accel_max,
    PP_power: pp.power,
    PP_grip: pp.grip,
    PP_v_rev: pp.v_rev,
    // en
    en_dW: P.en ? P.en.dW : 0,
    en_dA: P.en ? P.en.dA : 0,
    en_E: P.en ? P.en.E : 0,
    en_lapCap: P.en ? P.en.lapCap : 0,
    en_lock: P.en ? P.en.lock : false,
    en_q11Deploy: P.en ? P.en.q11Deploy : false,
    en_qs: P.en ? !!P.en.qs : false,
    en_q18Boost: P.en ? P.en.q18Boost : false,
    // q13Tyre
    q13_tempC: P.q13Tyre ? P.q13Tyre.tempC : null,
    q13_gripK: P.q13Tyre ? P.q13Tyre.gripK : null,
    q13_thermalK: P.q13Tyre ? P.q13Tyre.thermalK : null,
    q13_wearGripK: P.q13Tyre ? P.q13Tyre.wearGripK : null,
    q13_driveK: P.q13Tyre ? P.q13Tyre.driveK : null,
    // car state
    v: P.v, x: P.x, y: P.y, th: P.th, delta: P.delta,
    wear: P.wear, beta: P.beta, spin: P.spin,
    out: P.out, kerb: P.kerb, draft: P.draft,
    wearK: P.wearK, heatK: P.heatK,
    aLon: P.aLon, aLat: P.aLat, mu: P.mu,
    ers: P.ers, deploy: P.deploy,
    r11Launch: P.r11Launch || 0,
    // ctrl (the actual ctrl carStepG1 sees)
    ctrl_r: P.ctrl ? P.ctrl.r : 0,
    ctrl_pedal: P.ctrl ? P.ctrl.pedal : 'coast',
    ctrl_sa: P.ctrl && P.ctrl.sa ? { cap: P.ctrl.sa.cap, rin: P.ctrl.sa.rin, rout: P.ctrl.sa.rout } : null,
    ctrl_tc: P.ctrl ? !!P.ctrl.tc : false,
    ctrl_ers: P.ctrl ? P.ctrl.ers : null,
    ctrl_tv: P.ctrl ? P.ctrl.tv : null,
    ctrl_bv: P.ctrl ? P.ctrl.bv : null,
    ctrl_q16: P.ctrl ? !!P.ctrl.q16 : false,
  };
  return e;
}

const proxyPP = new Proxy(realPP, {
  get(target, prop, receiver) {
    if (captureActive && prop === 'grip' && !capturedThisTick) {
      // This is called at sim.js:305 inside carStepG1
      capturedThisTick = true;
      entries.push(snapEntry());
    }
    return Reflect.get(target, prop, receiver);
  }
});

// Replace P.P with the proxy (must keep setter so q14_balance.js:28 can assign c.P)
let currentPP = proxyPP;
Object.defineProperty(P, 'P', {
  get() { return currentPP; },
  set(v) {
    // q14_balance rebuilds P — wrap the new one too
    currentPP = new Proxy(v, {
      get(target, prop, receiver) {
        if (captureActive && prop === 'grip' && !capturedThisTick) {
          capturedThisTick = true;
          entries.push(snapEntry());
        }
        return Reflect.get(target, prop, receiver);
      }
    });
  },
  configurable: true,
  enumerable: true,
});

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
  capturedThisTick = false;
  if (inputByTick[i]) {
    for (const inp of inputByTick[i]) {
      r.handle({ kind: 'key', type: inp.type, code: inp.code, repeat: false, t_req: r.t });
    }
  }
  r.advanceToTick(r.k + 1);
  if (!capturedThisTick) {
    // Fallback: grip wasn't read (shouldn't happen for G1 cars)
    entries.push(null);
  }
}
captureActive = false;

// Restore
delete P.P;
// P.P is frozen, can't reassign via property

console.log('captured', entries.length, 'entries');
console.log('non-null:', entries.filter(e => e !== null).length);

// Save
const outDir = path.join(__dirname, 'expect');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 't012_entry.json');
fs.writeFileSync(outPath, JSON.stringify(entries) + '\n');

const sha = crypto.createHash('sha256').update(fs.readFileSync(outPath)).digest('hex');
console.log('t012_entry.json:', sha);

// Print tick 7 entry for debugging
if (entries[7]) {
  console.log('\ntick 7 entry:');
  console.log(JSON.stringify(entries[7], null, 2));
}

console.log('done');
