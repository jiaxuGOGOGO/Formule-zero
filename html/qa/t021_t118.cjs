// T-021: tick 118 的 v 为什么差 1 ulp —— JS 侧在 carStepG1 内部拆出 resist 各项（包装 Math.min / 读取输入），与 C# 同输入重算
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const hx = v => { const b = Buffer.alloc(8); b.writeDoubleBE(v); return b.toString('hex'); };
const ref = fs.readFileSync(path.join(__dirname, 't004_state_run1.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
const ent = JSON.parse(fs.readFileSync(path.join(__dirname, 'expect', 't021_entry.json'), 'utf8'));
const itg = JSON.parse(fs.readFileSync(path.join(__dirname, 'expect', 't021_integrate.json'), 'utf8'));
const ctrls = JSON.parse(fs.readFileSync(path.join(__dirname, 'expect', 't011_ctrls.json'), 'utf8'));
// 用与 sim.js:410 逐项同序的 JS 表达式，在 tick 118 的"入口"（= ref tick 117 输出）上重算 resist，对 Node 里的真值 v118 做核对
const v = ref[117].v, e = ent[118], tick = 118;
const P = { drag_k: 0.003672, roll: 0.3, scrub_k: 1.5, draft_gain: 1 };
const DRAFT = { max_reduction: 0.30 }, S = { grass_roll: 3.0, grass_lin: 0.6, grass_ramp_v: 1.5 }, SL = { scrub: 0.8, spin_decel: 9.0 };
const n4 = 0, slipC = 0, sb = 0, spin = 0, c = { q11Physics: true, r12DragK: e.r12DragK, r7Tow: e.r7Tow, r12DraftK: 1.4, out: e.out, r11Runoff: e.r11Runoff, r12Scrub: 0 };
const draft = e.draft, sdr = 0;
const resist = v > 0 ? (c.q11Physics ? 1.10 : 1) * ((c.r12DragK || 1) * (P.drag_k * v * v * (1 - (c.r7Tow ? Math.min(0.6, Math.min(0.6, DRAFT.max_reduction * (P.draft_gain || 1) * (c.dgK || 1) * draft) + c.r7Tow) : Math.min(0.6, DRAFT.max_reduction * (P.draft_gain || 1) * (c.dgK || 1) * (c.r12DraftK || 1) * draft))) * (sdr ? 1 : 1)) + P.roll) + (S.grass_roll * Math.min(1, v / S.grass_ramp_v) + S.grass_lin * v) * n4 + P.scrub_k * slipC + SL.scrub * sb + (spin ? SL.spin_decel : 0) + (c.r11Runoff && (c.out || 0) > 0.5 ? (c.out - 0.5) / 3.5 * c.r11Runoff : 0) + (c.r12Scrub || 0) : 0;
console.log('JS resist(tick118)=', resist.toPrecision(17), hx(resist));
// aTyre 来自 JS 引擎本身：用 aLon 反推不可靠，直接用 v 的两个相邻值: v1 = max(0, v + (aTyre-resist)*dt)
const dt = 1 / 120;
const aTyre_from_ref = (ref[118].v - v) / dt + resist;
console.log('aTyre(反推, 仅供参考)=', aTyre_from_ref.toPrecision(17));
console.log('v117=', v.toPrecision(17), hx(v), ' v118 ref=', ref[118].v.toPrecision(17), hx(ref[118].v));
console.log('inputs: draft=%s r7Tow=%s r12DragK=%s runoff=%s out=%s', draft, c.r7Tow, c.r12DragK, c.r11Runoff, c.out);
console.log('ctrl118=', JSON.stringify(ctrls[118]));
