#!/usr/bin/env node
'use strict';
/**
 * T-009 · 多 tick carStepG1 对拍序列
 * 用 T-004 的 600 tick 输入事件，从同一初始状态连续跑核心路径 carStepG1。
 * 输出：qa/expect/multitick.json（600 条 tick 后状态）
 *       qa/expect/multitick_input.json（每 tick 的 ctrl）
 * 两次运行 sha256 必须相同。
 *
 * 核心路径 = T-008 gen_step1tick.cjs 中的 carStepG1（无 turbo/ers/energy/axle7/q13Tyre/windL3/battle/r11/r12/q16）。
 * out/kerb/s/lat 不被赛道系统更新，保持 0。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ══════════════════════════════════════════════════════════
//  Constants — config.js 逐字复制
// ══════════════════════════════════════════════════════════
const SLIDE = { gain: 1.2, tau_up: 0.12, tau_down: 0.35, tau_cs: 0.14, beta_ref: 0.5, slide_drop: 0.08,
  wear_rear: 0.15, wear_from: 0.4, lat_loss: 0.15, drive_loss: 0.15, ws_loss: 0.3, drive_floor: 0.5, scrub: 0.8, k_wear: 1.5e-3,
  steer_couple: 0.5, cs_frac: 0.25, lat_share: 0.5, spin_at: 0.62, spin_rate: 3.2, spin_decel: 9.0, spin_end_v: 1.5, spin_max: 2.6, fade_v: 3.0 };
const SURFACE = { grass_grip: 0.55, grass_roll: 3.0, grass_lin: 0.6, grass_ramp_v: 1.5 };
const WEAR_K = { k_force: 8.2e-4, k_slip: 1.2e-2 };
const TYRE_CUR = { lin: 0.06, cliff_at: 0.6, cliff: 0.3, cliff_pow: 1.6 };
const G1 = { slip_cap: 1.0, grip_use_cap: 1.5 };
const DIRTY = { loss: 0.4, wear: 0.35 };
const DAMAGE = { aero_loss: 0.6 };
const DRAFT = { max_reduction: 0.30 };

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

// ══════════════════════════════════════════════════════════
//  Pure functions
// ══════════════════════════════════════════════════════════
function tyreFactor(w) {
  const T = TYRE_CUR, x = Math.max(0, Math.min(1, w || 0));
  let f = 1 - T.lin * x;
  if (x > T.cliff_at) f -= T.cliff * Math.pow((x - T.cliff_at) / (1 - T.cliff_at), T.cliff_pow);
  return f;
}
function tyreGrip(c) { return tyreFactor(c.wear) * (c.heatK != null ? c.heatK : 1); }
function rearBudget(P, wear) {
  const SL = SLIDE, wr = Math.max(0, ((wear || 0) - SL.wear_from) / (1 - SL.wear_from));
  return (P.rear_k || 1.02) * (1 - (TYRE_CUR.wear_rear != null ? TYRE_CUR.wear_rear : SL.wear_rear) * wr);
}

// ══════════════════════════════════════════════════════════
//  carStepG1 — 核心路径（同 T-008）
// ══════════════════════════════════════════════════════════
function carStepG1(c, P, ctrl, dt) {
  const S = SURFACE, W = WEAR_K, SL = SLIDE;
  const beta0 = c.beta || 0, spin = c.spin || 0, sb = Math.min(1, Math.abs(beta0) / SL.beta_ref);
  if (spin) ctrl = { r: 0, pedal: 'coast' };
  const dmax = P.delta_max_rad, rate = dmax / P.t_build_s;
  const sa = ctrl.sa, target = ctrl.r * (sa ? Math.min(dmax, sa.cap) : dmax), dd = target - c.delta;
  const lim = sa ? (Math.abs(target) > Math.abs(c.delta) && target * c.delta >= 0 ? sa.rin : sa.rout) * dt : rate * dt;
  c.delta = Math.abs(dd) <= lim ? target : c.delta + (dd > 0 ? lim : -lim);
  const v = c.v, kb = Math.min(c.kerb || 0, c.out || 0),
        n4 = (((c.out || 0) - kb) * (P.grass_pen != null ? P.grass_pen : 1) + kb * (P.kerb_pen != null ? P.kerb_pen : 1)) / 4;
  const thr = ctrl.pedal === 'throttle', draft = c.draft || 0;
  const tv = ctrl.tv, bv = ctrl.bv;
  const wx = c.wx, sdr = c.sdr || 0, dirty = c.dirty != null ? c.dirty : draft;
  let mu;
  if (!wx && !sdr && c.errK == null)
    mu = P.grip * (1 - (1 - S.grass_grip) * n4) * tyreGrip(c) * (1 - (c.dmgG || 0))
       + P.downforce_k * (1 - DAMAGE.aero_loss * (c.dmgA || 0)) * v * v * (1 - DIRTY.loss * dirty);
  else {
    const q = wx && wx.a > 0 && v > wx.v ? 1 - wx.a * Math.min(1, (v - wx.v) / 40) : 1;
    mu = (P.grip * (1 - (1 - S.grass_grip) * n4) * tyreGrip(c) * (1 - (c.dmgG || 0)) * (wx ? wx.k : 1)
       + P.downforce_k * (1 - DAMAGE.aero_loss * (c.dmgA || 0)) * v * v * (1 - DIRTY.loss * dirty) * (wx ? wx.d : 1) * (1 - 0 * sdr)) * q * (c.errK != null ? c.errK : 1);
  }
  let A = P.accel_max * P.gear, Wp = P.power;
  const dep = false, ot = false;
  const vRev = c.r8Rev ? P.v_rev + c.r8Rev : P.v_rev;
  const tanD = Math.tan(c.delta + SL.steer_couple * beta0), aD = v * v * tanD / P.wheelbase, absD = Math.abs(aD);
  let rb = rearBudget(P, c.wear) - (P.kerb_rear || 0) * Math.min(1, kb / 2);
  rb = Math.max(0.3, rb * (1 - SL.slide_drop * sb));
  const dk = (P.diff_k || 1.3);
  let aReq;
  if (thr) {
    aReq = Math.min(A, Wp / Math.max(v, P.v_eps)) * Math.max(0, Math.min(1, (vRev - v) / P.rev_fade));
    if (tv != null && tv < 1) aReq = tv * aReq - (1 - tv) * (v > 0 ? P.decel_coast : 0);
  }
  else if (ctrl.pedal === 'brake') aReq = v > 0 ? -(bv != null && bv < 1 ? Math.max(P.decel_coast, P.brake_max * bv) : P.brake_max) : 0;
  else aReq = v > 0 ? -P.decel_coast : 0;
  let aTyre = Math.max(-mu, Math.min(mu, aReq));
  const latCap = Math.sqrt(Math.max(0, mu * mu - aTyre * aTyre));
  const over = absD > latCap, f = over ? latCap / absD : 1;
  const slip = over ? (absD - latCap) / mu : 0, slipC = Math.min(slip, G1.slip_cap);
  const aLat0 = aD * f, drive = Math.max(0, aTyre), brk = ctrl.pedal === 'brake' ? Math.max(0, -aTyre) : 0;
  const ur = mu > 0 ? Math.hypot(aLat0, dk * drive + (P.brake_rear != null ? P.brake_rear : 0.35) * brk) / (mu * rb) : 0;
  const latShare = mu > 0 ? Math.min(1, Math.abs(aLat0) / (SL.lat_share * mu)) : 0;
  if (drive > 0) aTyre = drive * Math.max(SL.drive_floor, 1 - SL.drive_loss * sb - SL.ws_loss * Math.max(0, ur - 1));
  const aLat = aLat0 * (1 - SL.lat_loss * sb);
  const resist = v > 0 ? (P.drag_k * v * v * (1 - Math.min(0.6, DRAFT.max_reduction * (P.draft_gain || 1) * 1 * draft))) + P.roll
    + S.grass_roll * Math.min(1, v / S.grass_ramp_v) * n4 + S.grass_lin * v * n4
    + P.scrub_k * slipC + SL.scrub * sb + (spin ? SL.spin_decel : 0) : 0;
  const v1 = Math.max(0, v + (aTyre - resist) * dt);
  c.v = v1;
  c.th = c.th + v1 / P.wheelbase * tanD * f * (1 - SL.lat_loss * sb) * dt;
  c.x = c.x + v1 * Math.cos(c.th) * dt;
  c.y = c.y + v1 * Math.sin(c.th) * dt;
  const dirtyW = dirty > 0 && mu > 0 ? 1 + DIRTY.wear * dirty * Math.min(1, Math.abs(aLat) / (0.5 * mu)) : 1;
  c.wear = Math.min(1, c.wear + P.wear_rate * (c.wearK || 1) * dirtyW * (wx ? wx.w : 1) * ((ctrl.pedal === 'brake' && P.brake_wear ? P.brake_wear : 1) * (W.k_force * Math.hypot(aTyre, aLat) + W.k_slip * slipC) + SL.k_wear * sb) * dt);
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
  c.deploy = dep;
  c.aLat = aLat; c.aLon = dt > 0 ? (v1 - v) / dt : 0; c.slip = slip; c.mu = mu;
  c.gripUse = Math.min(G1.grip_use_cap, Math.hypot(aReq, aD) / mu);
}

// ══════════════════════════════════════════════════════════
//  Input sequence — same as T-004: t004_input.jsonl
//  tick 0-359: throttle, steer=0
//  tick 360-479: coast, steer=+1 (ArrowRight)
//  tick 480-599: brake, steer=0
// ══════════════════════════════════════════════════════════
function getCtrl(tick) {
  // Key state machine
  let pedal = 'coast', r = 0;
  if (tick < 360) { pedal = 'throttle'; r = 0; }
  else if (tick < 480) { pedal = 'coast'; r = 1; }  // ArrowRight = steer right
  else { pedal = 'brake'; r = 0; }
  return { pedal, r };
}

// ══════════════════════════════════════════════════════════
//  Run 600 ticks
// ══════════════════════════════════════════════════════════
const dt = 1 / 120;
const P = G1_CAR;
const FIELDS = ['x', 'y', 'th', 'delta', 'v', 'out', 'kerb', 'draft', 'wear', 'boost', 'ers', 'deploy', 'beta', 'spin', 'ur', 'aLat', 'aLon', 'slip', 'mu', 'gripUse'];

// Initial state — same as T-004: x=15, y=0, th=0, v=0, all else 0
const c = {
  x: 15, y: 0, th: 0, delta: 0, v: 0,
  out: 0, kerb: 0, draft: 0, wear: 0,
  boost: 0, ers: 0, deploy: false,
  beta: 0, spin: 0,
  ur: 0, aLat: 0, aLon: 0, slip: 0, mu: 0, gripUse: 0,
};

const ticks = [];
const ctrls = [];

for (let tick = 0; tick < 600; tick++) {
  const ctrl = getCtrl(tick);
  ctrls.push({ tick, pedal: ctrl.pedal, r: ctrl.r });

  carStepG1(c, P, ctrl, dt);

  const snap = { tick };
  for (const k of FIELDS) snap[k] = c[k];
  ticks.push(snap);
}

const outDir = path.join(__dirname, 'expect');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'multitick.json'), JSON.stringify(ticks, null, 2) + '\n');
fs.writeFileSync(path.join(outDir, 'multitick_input.json'), JSON.stringify(ctrls, null, 2) + '\n');

// sha256
for (const f of ['multitick.json', 'multitick_input.json']) {
  const fp = path.join(outDir, f);
  const sha = crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex');
  console.log(`${f}: ${sha}`);
}
console.log('done');
