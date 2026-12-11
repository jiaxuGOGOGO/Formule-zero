#!/usr/bin/env node
'use strict';
/**
 * T-008 · 单 tick carStepG1 对拍期望值
 * 200 组随机初始状态 + 固定输入，喂一次 carStepG1，输出 1 tick 后的 20 字段。
 * 只走核心物理路径（无 turbo/ers/energy/axle7/q13Tyre/windL3/battle/r11/r12/q16）。
 * 两次运行 sha256 必须相同。
 * 输出：qa/expect/step1tick.json
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ── mulberry32 PRNG ──
function mulberry32(seed) {
  let s = seed >>> 0;
  return () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ── 常量（从 config.js 逐字复制）──
const SLIDE = { gain: 1.2, tau_up: 0.12, tau_down: 0.35, tau_cs: 0.14, beta_ref: 0.5, slide_drop: 0.08,
  wear_rear: 0.15, wear_from: 0.4, lat_loss: 0.15, drive_loss: 0.15, ws_loss: 0.3, drive_floor: 0.5, scrub: 0.8, k_wear: 1.5e-3,
  steer_couple: 0.5, cs_frac: 0.25, lat_share: 0.5, spin_at: 0.62, spin_rate: 3.2, spin_decel: 9.0, spin_end_v: 1.5, spin_max: 2.6, fade_v: 3.0 };
const SURFACE = { grass_grip: 0.55, grass_roll: 3.0, grass_lin: 0.6, grass_ramp_v: 1.5 };
const WEAR = { k_force: 8.2e-4, k_slip: 1.2e-2 };
const TYRE_CUR = { lin: 0.06, cliff_at: 0.6, cliff: 0.3, cliff_pow: 1.6 };
const G1 = { slip_cap: 1.0, grip_use_cap: 1.5 };
const DIRTY = { loss: 0.4, wear: 0.35 };
const DAMAGE = { aero_loss: 0.6 };
const DRAFT = { max_reduction: 0.30 };

// 默认 G1_CAR 参数 — config.js:51-85
const G1_CAR = {
  wheelbase: 1.0, delta_max_rad: Math.atan(0.5), t_build_s: 0.15,
  grip: 10.0, wear_rate: 1.0, downforce_k: 0.012, drag_k: 0.012,
  accel_max: 6.0, power: 75.0, gear: 1.0, v_rev: 21.0, rev_fade: 1.5,
  brake_max: 7.0, decel_coast: 0.8, roll: 0.3, scrub_k: 1.5, v_eps: 1.0,
  turbo: 0, ers_cap: 0, draft_gain: 1.0, draft_range: 1.0,
  kerb_pen: 0.5, grass_pen: 1.0, armor: 1.0, brake_wear: 1.0,
  rear_k: 1.02, diff_k: 1.3, kerb_rear: 0.18, brake_rear: 0.35,
  turbo_amin: 1.0, turbo_kick: 0,
};

// ── 辅助函数（逐字复制）──

// tyreFactor — config.js:249
function tyreFactor(w) {
  const T = TYRE_CUR, x = Math.max(0, Math.min(1, w || 0));
  let f = 1 - T.lin * x;
  if (x > T.cliff_at) f -= T.cliff * Math.pow((x - T.cliff_at) / (1 - T.cliff_at), T.cliff_pow);
  return f;
}

// tyreGrip — sim.js:22（无 q13Tyre 时的简化路径）
function tyreGrip(c) { return tyreFactor(c.wear) * (c.heatK != null ? c.heatK : 1); }

// rearBudget — sim.js:168
function rearBudget(P, wear) {
  const SL = SLIDE, wr = Math.max(0, ((wear || 0) - SL.wear_from) / (1 - SL.wear_from));
  return (P.rear_k || 1.02) * (1 - (TYRE_CUR.wear_rear != null ? TYRE_CUR.wear_rear : SL.wear_rear) * wr);
}

// tractionCap — sim.js:173-180
function tractionCap(mu, absD, rb, dk, urCap) {
  const R = urCap * mu * rb, a0 = Math.min(absD, mu);
  if (!(R > a0)) return 0;
  const d2 = dk > 1.0001 ? Math.sqrt(Math.max(0, (R * R - mu * mu) / (dk * dk - 1))) : Infinity;
  if (absD >= mu) return d2;
  const dc = Math.sqrt(mu * mu - absD * absD), d1 = Math.sqrt(Math.max(0, R * R - absD * absD)) / dk;
  return d1 <= dc ? d1 : (R <= mu ? dc : d2);
}

// ── carStepG1（逐行对应 sim.js:290-473，只保留核心路径）──
// 跳过的可选系统（全部在初始状态里为 falsy/缺省，不影响核心路径）：
//   turbo (P.turbo=0), ers (P.ers_cap=0), energy (c.en=undefined), axle7 (c.axle7=undefined),
//   q13Tyre (c.q13Tyre=undefined), windL3 (c.windL3=undefined), r11/r12 hooks, q16, battle
function carStepG1(c, P, ctrl, dt) {
  const S = SURFACE, W = WEAR, SL = SLIDE;
  const beta0 = c.beta || 0, spin = c.spin || 0, sb = Math.min(1, Math.abs(beta0) / SL.beta_ref);
  if (spin) ctrl = { r: 0, pedal: 'coast' };   // sim.js:293
  const dmax = P.delta_max_rad, rate = dmax / P.t_build_s;
  // sim.js:296-298 转向（无 ctrl.sa）
  const sa = ctrl.sa, target = ctrl.r * (sa ? Math.min(dmax, sa.cap) : dmax), dd = target - c.delta;
  const lim = sa ? (Math.abs(target) > Math.abs(c.delta) && target * c.delta >= 0 ? sa.rin : sa.rout) * dt : rate * dt;
  c.delta = Math.abs(dd) <= lim ? target : c.delta + (dd > 0 ? lim : -lim);
  // sim.js:299
  const v = c.v, kb = Math.min(c.kerb || 0, c.out || 0),
        n4 = (((c.out || 0) - kb) * (P.grass_pen != null ? P.grass_pen : 1) + kb * (P.kerb_pen != null ? P.kerb_pen : 1)) / 4;
  const thr = ctrl.pedal === 'throttle', draft = c.draft || 0;
  const tv = ctrl.tv, bv = ctrl.bv;   // sim.js:300
  // sim.js:302
  const wx = c.wx, sdr = c.sdr || 0, dirty = c.dirty != null ? c.dirty : draft;
  // sim.js:304-310 mu 计算
  let mu;
  if (!wx && !sdr && c.errK == null)
    mu = P.grip * (1 - (1 - S.grass_grip) * n4) * tyreGrip(c) * (1 - (c.dmgG || 0))
       + P.downforce_k * (1 - DAMAGE.aero_loss * (c.dmgA || 0)) * v * v * (1 - DIRTY.loss * dirty);
  else {
    const q = wx && wx.a > 0 && v > wx.v ? 1 - wx.a * Math.min(1, (v - wx.v) / (40)) : 1;  // M2.WEATHER.aq_span=40 (not used in core path)
    mu = (P.grip * (1 - (1 - S.grass_grip) * n4) * tyreGrip(c) * (1 - (c.dmgG || 0)) * (wx ? wx.k : 1)
       + P.downforce_k * (1 - DAMAGE.aero_loss * (c.dmgA || 0)) * v * v * (1 - DIRTY.loss * dirty) * (wx ? wx.d : 1) * (1 - 0 * sdr)) * q * (c.errK != null ? c.errK : 1);
  }
  // sim.js:311-314 windL3/r12 hooks — 跳过（c.windL3 undefined, c.r12GripK undefined, c.r12DfCut undefined, c.r12DfAdd undefined）
  // sim.js:315-317 推进基础
  let A = P.accel_max * P.gear, Wp = P.power;
  // sim.js:316 r11Launch — 跳过
  // sim.js:317 turbo — P.turbo=0, 跳过
  // sim.js:319 axle7 — 跳过
  const en = c.en;   // undefined
  // sim.js:321-335 energy — en=undefined, 跳过
  let eDep = false, eW = 0;
  // sim.js:336-337 ers — P.ers_cap=0, 跳过
  const dep = false;
  // sim.js:338-339 ot — c.otOn=0, 跳过
  const ot = false;
  // sim.js:341-343 QS — 跳过
  const QS = null;
  // sim.js:344-345 vRev
  const vRev0 = P.v_rev;
  const vRev = c.r8Rev ? vRev0 + c.r8Rev : vRev0;
  // sim.js:346
  const tanD = Math.tan(c.delta + SL.steer_couple * beta0), aD = v * v * tanD / P.wheelbase, absD = Math.abs(aD);
  // sim.js:347-348 rearBudget
  let rb = rearBudget(P, c.wear) - (P.kerb_rear || 0) * Math.min(1, kb / 2);
  rb = Math.max(0.3, rb * (1 - SL.slide_drop * sb));
  // sim.js:349
  const dk = (P.diff_k || 1.3) * (P.turbo && P.turbo_kick ? 1 + P.turbo_kick * Math.max(0, Math.min(1, ((c.boost || 0) - 0.6) / 0.4)) : 1);
  // sim.js:350-356 aReq
  let aReq;
  if (thr) {
    aReq = Math.min(A, Wp / Math.max(v, P.v_eps)) * Math.max(0, Math.min(1, (vRev - v) / P.rev_fade));
    if (tv != null && tv < 1) aReq = tv * aReq - (1 - tv) * (v > 0 ? P.decel_coast : 0);
  }
  else if (ctrl.pedal === 'brake') aReq = v > 0 ? -(bv != null && bv < 1 ? Math.max(P.decel_coast, P.brake_max * bv) : P.brake_max) : 0;
  else aReq = v > 0 ? -P.decel_coast : 0;
  // sim.js:357-361 TC — ctrl.tc undefined, 跳过
  // sim.js:362 q13Tyre — 跳过
  // sim.js:363 r11Lock — 跳过
  // sim.js:364
  let aTyre = Math.max(-mu, Math.min(mu, aReq));
  // sim.js:365-376 q16 — 跳过
  // sim.js:377-400 axle7 deploying/skid — 跳过
  const deploying7 = false;
  // sim.js:401-403 摩擦圆
  const latCap = Math.sqrt(Math.max(0, mu * mu - aTyre * aTyre));
  const over = absD > latCap, f = over ? latCap / absD : 1;
  const slip = over ? (absD - latCap) / mu : 0, slipC = Math.min(slip, G1.slip_cap);
  // sim.js:405-409 滑移层
  const aLat0 = aD * f, drive = Math.max(0, aTyre), brk = ctrl.pedal === 'brake' ? Math.max(0, -aTyre) : 0;
  const ur = mu > 0 ? Math.hypot(aLat0, dk * drive + (P.brake_rear != null ? P.brake_rear : 0.35) * brk) / (mu * rb) : 0;
  const latShare = mu > 0 ? Math.min(1, Math.abs(aLat0) / (SL.lat_share * mu)) : 0;
  if (drive > 0) aTyre = drive * Math.max(SL.drive_floor, 1 - SL.drive_loss * sb - SL.ws_loss * Math.max(0, ur - 1));
  const aLat = aLat0 * (1 - SL.lat_loss * sb);
  // sim.js:410 resist
  const resist = v > 0 ? (P.drag_k * v * v * (1 - Math.min(0.6, DRAFT.max_reduction * (P.draft_gain || 1) * 1 * draft))) + P.roll + S.grass_roll * Math.min(1, v / S.grass_ramp_v) * n4 + S.grass_lin * v * n4 + P.scrub_k * slipC + SL.scrub * sb + (spin ? SL.spin_decel : 0) : 0;
  // sim.js:411-424 axle7 deploy gain — 跳过
  // sim.js:425-429 位置积分
  const v1 = Math.max(0, v + (aTyre - resist) * dt);
  c.v = v1;
  c.th = c.th + v1 / P.wheelbase * tanD * f * (1 - SL.lat_loss * sb) * dt;
  c.x = c.x + v1 * Math.cos(c.th) * dt;
  c.y = c.y + v1 * Math.sin(c.th) * dt;
  // sim.js:430-432 磨损
  const dirtyW = dirty > 0 && mu > 0 ? 1 + DIRTY.wear * dirty * Math.min(1, Math.abs(aLat) / (0.5 * mu)) : 1;
  // 无 q13Tyre → 用旧磨损公式 sim.js:432
  c.wear = Math.min(1, c.wear + P.wear_rate * (c.wearK || 1) * dirtyW * (wx ? wx.w : 1) * ((ctrl.pedal === 'brake' && P.brake_wear ? P.brake_wear : 1) * (W.k_force * Math.hypot(aTyre, aLat) + W.k_slip * slipC) + SL.k_wear * sb) * dt);
  // sim.js:433-448 beta 更新
  let beta1;
  if (spin) {
    beta1 = beta0 + spin * SL.spin_rate * dt;
    if (v1 < SL.spin_end_v || Math.abs(beta1) > SL.spin_max) { c.th = c.th + beta1; beta1 = 0; c.spin = 0; c.spinEnd = (c.spinEnd || 0) + 1; }
  } else {
    const dir = absD > 1e-6 ? Math.sign(aD) : (beta0 !== 0 ? Math.sign(beta0) : 0);
    let bt = dir * SL.gain * Math.max(0, ur - 1) * latShare * Math.min(1, v / SL.fade_v);
    const cs = beta0 !== 0 && c.delta * beta0 < 0 && Math.abs(c.delta) > SL.cs_frac * dmax;
    if (cs) bt = 0;
    const grow = Math.abs(bt) > Math.abs(beta0) && bt * beta0 >= 0;
    const tau = grow ? SL.tau_up : (cs ? SL.tau_cs : SL.tau_down);
    beta1 = beta0 + (bt - beta0) * Math.min(1, dt / tau);
    if (Math.abs(beta1) > SL.spin_at && v1 > SL.spin_end_v) { c.spin = Math.sign(beta1); c.spinN = (c.spinN || 0) + 1; }
  }
  c.beta = beta1; c.ur = ur;
  // sim.js:450-456 axle7 物理载荷 — 跳过
  // sim.js:457-460 turbo — P.turbo=0, 跳过
  // sim.js:461-464 ers — P.ers_cap=0, 跳过
  // sim.js:465-466 energy/deploy
  c.deploy = dep;
  // sim.js:467-468
  c.aLat = aLat; c.aLon = dt > 0 ? (v1 - v) / dt : 0; c.slip = slip; c.mu = mu;
  c.gripUse = Math.min(G1.grip_use_cap, Math.hypot(aReq, aD) / mu);
}

// ── 生成 200 组 ──
const SEED = 20261212;   // 不同于 T-007 的种子
const N = 200;
const rng = mulberry32(SEED);
const r = () => rng();
const rr = (lo, hi) => lo + r() * (hi - lo);
const pick = arr => arr[Math.floor(r() * arr.length)];

const dt = 1 / 120;
const P = G1_CAR;

const cases = [];
for (let i = 0; i < N; i++) {
  // 随机初始状态（20 字段）
  const c = {
    x: rr(-50, 50),
    y: rr(-5, 5),
    th: rr(-0.3, 0.3),
    delta: rr(-P.delta_max_rad, P.delta_max_rad),
    v: rr(0, 22),
    out: r() < 0.3 ? rr(0, 2) : 0,          // 30% 离路
    kerb: r() < 0.2 ? rr(0, 1) : 0,          // 20% 路肩
    draft: r() < 0.2 ? rr(0, 0.8) : 0,       // 20% 尾流
    wear: rr(0, 0.95),
    boost: 0,       // 无 turbo
    ers: 0,         // 无 ers
    deploy: false,
    beta: r() < 0.3 ? rr(-0.3, 0.3) : 0,     // 30% 有侧滑
    spin: 0,         // 不打转（简化）
    ur: 0, aLat: 0, aLon: 0, slip: 0, mu: 0, gripUse: 0,
  };
  // 确保 kerb ≤ out
  c.kerb = Math.min(c.kerb, c.out);
  // 随机输入
  const pedal = pick(['throttle', 'brake', 'coast']);
  const steerR = rr(-1, 1);
  const ctrl = { r: steerR, pedal };

  // 记录初始状态
  const before = {};
  for (const k of ['x', 'y', 'th', 'delta', 'v', 'out', 'kerb', 'draft', 'wear', 'boost', 'ers', 'deploy', 'beta', 'spin', 'ur', 'aLat', 'aLon', 'slip', 'mu', 'gripUse'])
    before[k] = c[k];

  // 跑 1 tick
  carStepG1(c, P, ctrl, dt);

  // 记录输出状态
  const after = {};
  for (const k of ['x', 'y', 'th', 'delta', 'v', 'out', 'kerb', 'draft', 'wear', 'boost', 'ers', 'deploy', 'beta', 'spin', 'ur', 'aLat', 'aLon', 'slip', 'mu', 'gripUse'])
    after[k] = c[k];

  cases.push({ i, ctrl: { r: steerR, pedal }, before, after });
}

const outDir = path.join(__dirname, 'expect');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'step1tick.json'), JSON.stringify(cases, null, 2) + '\n');

const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(outDir, 'step1tick.json'))).digest('hex');
console.log(`step1tick.json: ${sha}`);
console.log('done');
