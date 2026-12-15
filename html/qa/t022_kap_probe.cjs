#!/usr/bin/env node
'use strict';
/**
 * T-022 ① kapAt 对齐基准（JS 侧）
 * 只读/只记录，不改 html/src。
 *  - 导出 loopGP 的 prims（C# 赛道模块的唯一输入）；
 *  - 导出 S.env.kap 的构造参数（ds, n, smoothM），C# 自己重建 kap 数组，不拿 JS 的数组当输入；
 *  - 记录 600 tick 里 playerCtl 实际调用的 kapAt 的 (s, 返回值)：
 *      kap   = kapAt(E, c.s)                         (q18_r12.js:76 与 :231 soon)
 *      kapLA = kapAt(E, c.s + xAheadS * v)           (q18_r12.js:231 soon)
 *  - 同时导出 aero 状态机每 tick 的中间量（latK, soon, open, aero），供 C# 状态机逐 tick 比对。
 * 包装方式：记录后原样转发；无害性 = 600 tick × 21 列 vs t004_state_run1.jsonl 逐位。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));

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
const inputByTick = {
  0: [{ type: 'keydown', code: 'KeyW' }],
  360: [{ type: 'keyup', code: 'KeyW' }, { type: 'keydown', code: 'ArrowRight' }],
  480: [{ type: 'keyup', code: 'ArrowRight' }, { type: 'keydown', code: 'KeyS' }],
  599: [{ type: 'keyup', code: 'KeyS' }]
};
const refLines = fs.readFileSync(path.join(__dirname, 't004_state_run1.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
const REF_FIELDS = Object.keys(refLines[0]).filter(k => k !== 'tick');
const capture = r => {
  const c = r.player();
  return { x: c.x, y: c.y, th: c.th, delta: c.delta, v: c.v, s: c.s, lat: c.lat, out: c.out, wear: c.wear, beta: c.beta, slip: c.slip, mu: c.mu,
    aLat: c.aLat, aLon: c.aLon, gripUse: c.gripUse, ur: c.ur, deploy: c.deploy ? 1 : 0, pedal: c.ctrl ? c.ctrl.pedal : (c.pedal || 'coast'),
    ctrlR: c.ctrl ? c.ctrl.r : 0, enE: c.en ? c.en.E : 0, spin: c.spin || 0 };
};
const hex = v => { if (typeof v !== 'number') return String(v); const b = Buffer.alloc(8); b.writeDoubleBE(v); return b.toString('hex'); };

const { r, P } = setup();
let TICK = -1;
const kapCalls = [];   // 每 tick 内按顺序的 kapAt 调用: {tick, s, ret}
const origInt = M2.q18R11._int;
const wrapKap = function (E, s) { const ret = origInt.kapAt(E, s); if (TICK >= 0) kapCalls.push({ tick: TICK, s, ret }); return ret; };
// playerCtl 里是 `I().kapAt`（每次现查 M2.q18R11._int.kapAt）与 `kapAt = I().kapAt`（进入 playerCtl 时取一次）。
// M2.q18R11 是冻结对象；整体替换 M2.q18R11 为带包装 _int 的新对象（其余成员原样转发）。
const origR11 = M2.q18R11;
const wrappedR11 = Object.assign({}, origR11, { _int: Object.freeze(Object.assign({}, origInt, { kapAt: wrapKap })) });
M2.q18R11 = Object.freeze(wrappedR11);

// aero 状态：在 playerCtl 返回后读 S.aero（= aero 状态机输出）；latK/soon/open 由下方复算（输入取自当 tick 入口状态）
const origR12 = M2.q18R12;
const aeroTrace = [];
const wrapR12 = Object.assign({}, origR12, {
  playerCtl(rr, c, a, manual) {
    const S = rr.r11, aero0 = S.aero;
    const E = S.env, v = c.v;
    const held = S.held;
    const ret = origR12.playerCtl.call(this, rr, c, a, manual);
    aeroTrace.push({ tick: TICK, s: c.s, v, aLat: c.aLat, mu: c.mu, grip: c.P.grip, held, aero0, aero1: S.aero,
      pedal: ret ? ret.pedal : null, bv: ret ? ret.bv : null, tv: ret ? ret.tv : null,
      dragK: c.r12DragK, dfCut: c.r12DfCut, dfAdd: c.r12DfAdd });
    return ret;
  }
});
M2.q18R12 = Object.freeze(wrapR12);

const states = [];
for (let i = 0; i < 600 && !r.end; i++) {
  TICK = i;
  if (inputByTick[i]) for (const inp of inputByTick[i]) r.handle({ kind: 'key', type: inp.type, code: inp.code, repeat: false, t_req: r.t });
  r.advanceToTick(r.k + 1);
  states.push(capture(r));
}
// 无害性
let ok = true, bad = null;
for (let i = 0; i < 600; i++) for (const f of REF_FIELDS) {
  const a = states[i][f], b = refLines[i][f];
  const same = (typeof a === 'number' && typeof b === 'number') ? hex(a) === hex(b) : a === b;
  if (!same) { ok = false; if (!bad) bad = { i, f, a, b }; }
}
console.log('无害性(600 tick x 21 列 vs ref 逐位):', ok ? 'PASS' : 'FAIL ' + JSON.stringify(bad));
if (!ok) process.exit(1);

const T = r.T;
const E = r.r11.env;
const prims = T.prims.map(p => ({ id: p.id, kind: p.kind, s0: p.s0, s1: p.s1, length: p.length, R: p.R === undefined ? null : p.R, sg: p.sg === undefined ? null : p.sg, ang: p.ang === undefined ? null : p.ang }));
const out = {
  track: T.id, TOTAL: T.TOTAL, ds: E.ds, n: E.n, smoothM: M2.Q18R12.kapSmoothM, xAheadS: M2.Q18R12.xAheadS, xKapMin: M2.Q18R12.xKapMin,
  prims,
  kapFloat32: Array.from(E.kap),            // JS 的 Float32Array 内容，仅用于 C# 重建后的数组对照，不作为 C# 输入
  kapCalls, aeroTrace
};
fs.mkdirSync(path.join(__dirname, 'expect'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'expect', 't022_kap.json'), JSON.stringify(out) + '\n');
console.log('prims', prims.length, 'TOTAL', T.TOTAL, 'n', E.n, 'ds', E.ds, 'smoothM', out.smoothM);
console.log('kapAt 调用总数', kapCalls.length, '；playerCtl 调用', aeroTrace.length);
const per = {}; for (const c of kapCalls) per[c.tick] = (per[c.tick] || 0) + 1;
const dist = {}; for (const k of Object.keys(per)) dist[per[k]] = (dist[per[k]] || 0) + 1;
console.log('每 tick 的 kapAt 调用次数分布', JSON.stringify(dist));
console.log('kap 非零 tick 数:', kapCalls.filter(c => c.ret !== 0).length);
console.log('aero 轨迹 tick 7/8/48/360/361:', [7, 8, 48, 360, 361].map(t => { const a = aeroTrace.find(x => x.tick === t); return t + ':' + (a ? a.aero0 + '->' + a.aero1 : 'none'); }).join(' '));
