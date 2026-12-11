#!/usr/bin/env node
'use strict';
/**
 * T-015 Step 1 detailed: 分解 _substep 内部的每个模块调用。
 * 在 Run 原型的 _substep 中，插入多次快照来分隔各模块。
 * 方式：替换 _substep 整体，手动调用各模块并在中间快照。
 * 
 * _substep 内部的调用顺序（sim.js:1405-1448, 仅玩家车）：
 *   1428: q14Balance.prepare(this, c)
 *   1429: q13Tyres.prepare(this, c)       → calls publish()
 *   1430: q15Safety (有条件, 仅 !drv)
 *   1441: carStepG1(c, c.P, c.ctrl, cdt)  → 内含 q13Tyres.integrate
 *   1441: q18R12.wall (有条件)
 *   1447: setSurface(T, c)                → updates c.out, c.kerb
 *
 * 本脚本的策略：不替换 _substep 内部，而是在 _substep 前后 + 利用 carStepG1 是闭包的特点，
 * 通过 M2.carStepG1 包装来分离 carStepG1 前后。
 * 
 * 但 carStepG1 是闭包（sim.js:1441 调用的不是 M2.carStepG1）。
 * 
 * 最终方案：在 _substep 前后各快照一次 = net 效果。
 * 然后用数学推导分离各模块：
 *   net = q14Bal_prepare + q13_prepare + carStepG1 + setSurface
 *   q14Bal 只改 c.P.{power, accel_max, grip, rear_k, downforce_k}
 *   q13_prepare 只改 c.q13Tyre.{gripK, thermalK, wearGripK, driveK, band, ...} + c.heatK/heat/hot
 *   carStepG1 改 c.{x,y,th,delta,v,wear,beta,spin,ur,aLat,aLon,slip,mu,gripUse,deploy,ers}
 *     + c.q13Tyre (via integrate+publish)
 *   setSurface 只改 c.{out, kerb}
 *
 * 更好的方案：捕获 carStepG1 的输入 P.P 和 ctrl。
 * 我们知道 _substep 前的状态 = "before"。
 * q14Bal 和 q13_prepare 只改 c.P 和 c.q13Tyre（不改位置/速度）。
 * carStepG1 改位置/速度/wear/beta/mu/etc + q13Tyre(integrate)。
 * setSurface 只改 out/kerb。
 * 
 * 所以：分解 = {
 *   q14+q13_prepare: 只看 c.P 和 c.q13Tyre 的变化（before→after, 不含 carStepG1 对 q13Tyre 的改动）
 *   carStepG1: 看位置/速度/etc 变化
 *   setSurface: 看 out/kerb 变化
 * }
 * 
 * 但 carStepG1 也改了 q13Tyre（integrate），所以 q13Tyre 变化 = prepare + integrate。
 * 我们可以分离：prepare 改的是 thermalK/wearGripK/gripK（从 tempC 和 wear 推导）。
 * integrate 改的是 tempC 和 wear（和重新 publish 的 gripK/thermalK/wearGripK）。
 * 
 * 实际上，最有价值的信息是：carStepG1 进入时 c.P 和 c.q13Tyre 的精确值（17位）。
 * 这正是 q14Bal.prepare + q13.prepare 的输出。
 * 
 * 我用一个巧妙的方法：让 q14Balance.prepare 和 q13Tyres.prepare 在 _substep 外面手动调用一次
 * （传入同样的 run 和 c），然后比较 c.P 和 c.q13Tyre。
 * 但这有副作用（prepare 会修改 c 的状态）。
 *
 * 最终方案：直接输出 net trace（已有）+ 从 net trace 推导各模块的贡献。
 * 以及：用不同的方式捕获 carStepG1 入口的 P.P —— 在 _substep 后 c.P 应该还保持 prepare 修改后的值。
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

function setup() {
  const spec = mkSpec();
  const d = new Driver(spec), r = d.run, P = r.player();
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  const sn = r.T.norm(15), p = r.T.poseAt(sn);
  Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: 0, latV: 0,
    passes: r.T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
  P.en.E = 0.50 * P.en.cap;
  return { r, P };
}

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

// Run and capture P.P values after _substep (which still has q14Balance modifications)
const { r, P } = setup();
const origSub = r.__proto__._substep;
let tickN = 0;
const details = {};

r.__proto__._substep = function(t0, t1, endsOnGrid) {
  origSub.call(this, t0, t1, endsOnGrid);
  if ([0, 7, 8, 9].includes(tickN)) {
    // After _substep: P.P still holds q14Balance-modified values.
    // P.q13Tyre has been updated by both prepare(publish) and integrate(publish).
    // P.ctrl has been set by _substep's input processing.
    const d = {
      PP: { accel_max: P.P.accel_max, power: P.P.power, grip: P.P.grip, rear_k: P.P.rear_k, downforce_k: P.P.downforce_k },
      q13: { tempC: P.q13Tyre.tempC, gripK: P.q13Tyre.gripK, thermalK: P.q13Tyre.thermalK, wearGripK: P.q13Tyre.wearGripK, driveK: P.q13Tyre.driveK },
      state: { x: P.x, y: P.y, th: P.th, delta: P.delta, v: P.v, wear: P.wear, beta: P.beta, spin: P.spin, ur: P.ur, aLat: P.aLat, aLon: P.aLon, slip: P.slip, mu: P.mu, gripUse: P.gripUse, deploy: P.deploy, ers: P.ers, out: P.out, kerb: P.kerb, draft: P.draft },
      ctrl: { r: P.ctrl?.r, pedal: P.ctrl?.pedal, sa: P.ctrl?.sa ? { cap: P.ctrl.sa.cap, rin: P.ctrl.sa.rin, rout: P.ctrl.sa.rout } : null, tc: P.ctrl?.tc || false, tv: P.ctrl?.tv, bv: P.ctrl?.bv, q16: P.ctrl?.q16 || false },
      r11Launch: P.r11Launch || 0,
      en: P.en ? { E: P.en.E, dW: P.en.dW, dA: P.en.dA, lapH: P.en.lapH } : null,
    };
    details[tickN] = d;
  }
};

for (let i = 0; i < 10; i++) {
  tickN = i;
  if (inputByTick[i]) for (const inp of inputByTick[i]) r.handle({ kind: 'key', type: inp.type, code: inp.code, repeat: false, t_req: r.t });
  r.advanceToTick(r.k + 1);
}
r.__proto__._substep = origSub;

// Print 17-digit precision for tick 7 and 8
for (const t of [7, 8]) {
  const d = details[t];
  console.log(`\n=== TICK ${t} (after _substep, 17 digits) ===`);
  console.log('PP.accel_max:', d.PP.accel_max.toPrecision(17));
  console.log('PP.power:    ', d.PP.power.toPrecision(17));
  console.log('PP.grip:     ', d.PP.grip.toPrecision(17));
  console.log('PP.rear_k:   ', d.PP.rear_k.toPrecision(17));
  console.log('PP.downforce_k:', d.PP.downforce_k.toPrecision(17));
  console.log('q13.tempC:   ', d.q13.tempC.toPrecision(17));
  console.log('q13.gripK:   ', d.q13.gripK.toPrecision(17));
  console.log('q13.thermalK:', d.q13.thermalK.toPrecision(17));
  console.log('q13.wearGripK:', d.q13.wearGripK.toPrecision(17));
  console.log('v:           ', d.state.v.toPrecision(17));
  console.log('mu:          ', d.state.mu.toPrecision(17));
  console.log('aLon:        ', d.state.aLon.toPrecision(17));
  console.log('wear:        ', d.state.wear.toPrecision(17));
  console.log('r11Launch:   ', d.r11Launch);
  console.log('en.dW:       ', d.en?.dW);
  console.log('ctrl.pedal:  ', d.ctrl.pedal);
}

// Now the key question: what is q13.gripK that carStepG1 READS?
// After _substep, gripK has been updated by BOTH prepare(publish) AND integrate(publish).
// carStepG1 reads gripK AFTER prepare but BEFORE integrate.
// So carStepG1's gripK = prepare's publish output.
// After _substep, gripK = integrate's publish output (different!).
//
// We need prepare's gripK. This = publish(tempC_before_integrate, wear_before_integrate).
// tempC_before_integrate = what prepare saw = what tick N-1's integrate left.
// But wait — prepare calls publish which RECOMPUTES gripK from current tempC.
// And the tempC at prepare time = tick N-1's integrate output.
//
// So for tick 8:
// tempC that prepare sees = tick 7's integrate output = details[7].q13.tempC (after _substep of tick 7)
// wear that prepare sees = tick 7's integrate output = details[7].state.wear
// From these we can compute the gripK that carStepG1 reads at tick 8.

for (const t of [8]) {
  const prev = details[t - 1];  // tick 7 after _substep = tick 8's prepare input
  const tempC = prev.q13.tempC;  // = tick 7's integrate output
  const wear = prev.state.wear;
  const lowC = 75, highC = 105;
  const thermalK = tempC < lowC ? Math.max(0.86, Math.min(1, 1 - (lowC - tempC) * 0.005))
    : tempC > highC ? Math.max(0.78, Math.min(1, 1 - (tempC - highC) * 0.007)) : 1;
  // wearGrip9: plateauW=0.72, cliffW=0.75
  let wearGripK;
  if (wear <= 0.72) wearGripK = 1 - 0.06 * wear;
  else if (wear <= 0.75) wearGripK = (1 - 0.06 * 0.72) - 0.03 * (wear - 0.72) / (0.75 - 0.72);
  else wearGripK = (1 - 0.06 * 0.72 - 0.03) - 0.36 * Math.pow((wear - 0.75) / (1 - 0.75), 1.1);
  const gripK = thermalK * wearGripK;
  
  console.log(`\n=== TICK ${t} carStepG1 INPUT (computed from tick ${t-1} output) ===`);
  console.log('tempC (from tick', t-1, 'integrate):', tempC.toPrecision(17));
  console.log('wear (from tick', t-1, 'integrate):', wear.toPrecision(17));
  console.log('thermalK (recomputed):', thermalK.toPrecision(17));
  console.log('wearGripK (recomputed):', wearGripK.toPrecision(17));
  console.log('gripK (recomputed):   ', gripK.toPrecision(17));
  console.log('grip × gripK:         ', (10 * gripK).toPrecision(17));
  console.log('v at tick', t, 'entry:  ', prev.state.v.toPrecision(17));
  console.log('df × v²:              ', (0.030675 * prev.state.v * prev.state.v).toPrecision(17));
  console.log('mu (recomputed):      ', (10 * gripK + 0.030675 * prev.state.v * prev.state.v).toPrecision(17));
  console.log('mu (actual output):   ', details[t].state.mu.toPrecision(17));
  console.log('mu diff:              ', (10 * gripK + 0.030675 * prev.state.v * prev.state.v - details[t].state.mu).toPrecision(5));
}

console.log('\ndone');
