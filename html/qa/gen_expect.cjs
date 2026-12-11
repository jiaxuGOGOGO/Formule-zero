#!/usr/bin/env node
'use strict';
/**
 * T-007 · 四个纯函数的 200 组期望值生成器
 * 函数：rearBudget / tractionCap / frictionCircle / tyreFactor
 * 输入值由固定种子 PRNG 产生，两次运行 sha256 必须相同。
 * 输出：qa/expect/<函数名>.json
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ── mulberry32 PRNG（与 HTML 侧 sim.js 同款）──
function mulberry32(seed) {
  let s = seed >>> 0;
  return () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ── 从 HTML 侧复制的四个纯函数（逐字，不改）──

// 1. rearBudget — sim.js:168
//    依赖：M2.SLIDE.wear_rear=0.15, wear_from=0.4; M2.TYRE_CUR.wear_rear（缺省 undefined → 用 SLIDE 值）
const SLIDE = { wear_rear: 0.15, wear_from: 0.4 };
const TYRE_CUR = { lin: 0.06, cliff_at: 0.6, cliff: 0.3, cliff_pow: 1.6 };
// TYRE_CUR.wear_rear 不存在 → undefined → 用 SLIDE.wear_rear
function rearBudget(P, wear) {
  const SL = SLIDE;
  const wr = Math.max(0, ((wear || 0) - SL.wear_from) / (1 - SL.wear_from));
  return (P.rear_k || 1.02) * (1 - (TYRE_CUR.wear_rear != null ? TYRE_CUR.wear_rear : SL.wear_rear) * wr);
}

// 2. tractionCap — sim.js:173-180
function tractionCap(mu, absD, rb, dk, urCap) {
  const R = urCap * mu * rb, a0 = Math.min(absD, mu);
  if (!(R > a0)) return 0;
  const d2 = dk > 1.0001 ? Math.sqrt(Math.max(0, (R * R - mu * mu) / (dk * dk - 1))) : Infinity;
  if (absD >= mu) return d2;
  const dc = Math.sqrt(mu * mu - absD * absD), d1 = Math.sqrt(Math.max(0, R * R - absD * absD)) / dk;
  return d1 <= dc ? d1 : (R <= mu ? dc : d2);
}

// 3. frictionCircle — sim.js:401-403 (提取为纯函数)
//    输入：mu, aTyre, absD   输出：{ latCap, f, slip, over }
function frictionCircle(mu, aTyre, absD) {
  const latCap = Math.sqrt(Math.max(0, mu * mu - aTyre * aTyre));
  const over = absD > latCap;
  const f = over ? latCap / absD : 1;
  const slip = over ? (absD - latCap) / mu : 0;
  return { latCap, f, slip, over };
}

// 4. tyreFactor — config.js:249（使用默认 TYRE 曲线，无 pts）
function tyreFactor(w) {
  const T = TYRE_CUR;
  const x = Math.max(0, Math.min(1, w || 0));
  if (T.pts) {
    const P = T.pts;
    if (x <= P[0][0]) return P[0][1];
    for (let i = 1; i < P.length; i++)
      if (x <= P[i][0]) return P[i - 1][1] + (P[i][1] - P[i - 1][1]) * (x - P[i - 1][0]) / (P[i][0] - P[i - 1][0]);
    return P[P.length - 1][1];
  }
  let f = 1 - T.lin * x;
  if (x > T.cliff_at) f -= T.cliff * Math.pow((x - T.cliff_at) / (1 - T.cliff_at), T.cliff_pow);
  return f;
}

// ── 生成 200 组输入 & 输出 ──
const SEED = 20261211;
const N = 200;
const rng = mulberry32(SEED);
const r = () => rng();            // [0, 1)
const rr = (lo, hi) => lo + r() * (hi - lo);  // [lo, hi)

const outDir = path.join(__dirname, 'expect');
fs.mkdirSync(outDir, { recursive: true });

// --- rearBudget ---
{
  const cases = [];
  for (let i = 0; i < N; i++) {
    const rear_k = r() < 0.3 ? undefined : rr(0.8, 1.3);     // 30% 用缺省
    const kerb_rear = r() < 0.5 ? undefined : rr(0, 0.3);     // 不影响 rearBudget，但保留字段一致性
    const P = { rear_k };
    const wear = rr(-0.05, 1.05);   // 包含越界值
    const out = rearBudget(P, wear);
    cases.push({ i, input: { rear_k: rear_k != null ? rear_k : null, wear }, output: out });
  }
  fs.writeFileSync(path.join(outDir, 'rearBudget.json'), JSON.stringify(cases, null, 2) + '\n');
}

// --- tractionCap ---
{
  const cases = [];
  for (let i = 0; i < N; i++) {
    const mu = rr(0, 30);
    const absD = rr(0, 35);
    const rb = rr(0.3, 1.5);
    const dk = rr(0.8, 2.0);
    const urCap = rr(0.5, 1.5);
    const out = tractionCap(mu, absD, rb, dk, urCap);
    cases.push({ i, input: { mu, absD, rb, dk, urCap }, output: out });
  }
  fs.writeFileSync(path.join(outDir, 'tractionCap.json'), JSON.stringify(cases, null, 2) + '\n');
}

// --- frictionCircle ---
{
  const cases = [];
  for (let i = 0; i < N; i++) {
    const mu = rr(0.1, 30);
    const aTyre = rr(-mu, mu);       // 确保 |aTyre| ≤ mu
    const absD = rr(0, 35);          // 可以超过 latCap
    const out = frictionCircle(mu, aTyre, absD);
    cases.push({ i, input: { mu, aTyre, absD }, output: { latCap: out.latCap, f: out.f, slip: out.slip, over: out.over } });
  }
  fs.writeFileSync(path.join(outDir, 'frictionCircle.json'), JSON.stringify(cases, null, 2) + '\n');
}

// --- tyreFactor ---
{
  const cases = [];
  for (let i = 0; i < N; i++) {
    const w = rr(-0.1, 1.1);         // 包含越界
    const out = tyreFactor(w);
    cases.push({ i, input: { w }, output: out });
  }
  fs.writeFileSync(path.join(outDir, 'tyreFactor.json'), JSON.stringify(cases, null, 2) + '\n');
}

// ── 验证：打印每个文件的 sha256 ──
const files = ['rearBudget.json', 'tractionCap.json', 'frictionCircle.json', 'tyreFactor.json'];
for (const f of files) {
  const fp = path.join(outDir, f);
  const sha = crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex');
  console.log(`${f}: ${sha}`);
}
console.log('done');
