#!/usr/bin/env node
'use strict';
/**
 * T-021 ② r12DfCut 定性 + ③ 磨损 integrate 入参 + 导出 C# 用的逐 tick R12 输入
 * 全部是"记录后原样转发"的包装；包装后 600 tick 与 t004_state_run1.jsonl 21 列逐位比，不同则作废。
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
function capture(r) {
  const c = r.player();
  return {
    x: c.x, y: c.y, th: c.th, delta: c.delta, v: c.v, s: c.s, lat: c.lat, out: c.out,
    wear: c.wear, beta: c.beta, slip: c.slip, mu: c.mu, aLat: c.aLat, aLon: c.aLon, gripUse: c.gripUse,
    ur: c.ur, deploy: c.deploy ? 1 : 0, pedal: c.ctrl ? c.ctrl.pedal : (c.pedal || 'coast'),
    ctrlR: c.ctrl ? c.ctrl.r : 0, enE: c.en ? c.en.E : 0, spin: c.spin || 0
  };
}
const hex = v => { if (typeof v !== 'number') return String(v); const b = Buffer.alloc(8); b.writeDoubleBE(v); return b.toString('hex'); };
const same = (a, b) => (typeof a === 'number' && typeof b === 'number') ? hex(a) === hex(b) : a === b;
const f17 = v => typeof v === 'number' ? v.toPrecision(17) : JSON.stringify(v);

const out = [];
const log = s => { out.push(s); console.log(s); };
const siteOf = () => {   // 第一个不在本文件里的调用栈帧
  const st = new Error().stack.split('\n').slice(2);
  for (const l of st) if (!l.includes('t021_probe.cjs')) return l.trim().replace(/^at\s+/, '').replace(/.*[\\/]src[\\/]/, 'src/').replace(/\)$/, '');
  return '?';
};

// ───────── 安装包装（只记录，原样转发） ─────────
const { r, P } = setup();
let TICK = -1;   // 正在执行的 advance 序号 = ref 的 tick 号
const calls = { wall: [], playerCtl: [], idle: [], aiAero: [], eTap: [] };   // 每项: {tick, site}
const assigns = { r12DfCut: [], r12Scrub: [], r12DfAdd: [] };               // 每次赋值: {tick, value, site}
const subLog = [];        // 每个 advance 内 _substep 次数与入口值
const entry = [];         // 每 tick carStepG1 入口读到的 R12/R11 物理输入
const integ = [];         // 每 tick q13Tyres.integrate 入参（全量）
const r7w = [];           // q18R7.wear 每次调用 {tick, dw0, h, extraBefore, base, ret}

// 1) M2.q18R12 整体替换为包装对象（sim.js / q18_r11.js / q18_modes.js 都是 M2.q18R12.xxx 现查）
const origR12 = M2.q18R12;
const wrapR12 = {};
for (const k of Object.keys(origR12)) {
  const f = origR12[k];
  if (typeof f !== 'function') { wrapR12[k] = f; continue; }
  wrapR12[k] = function (...a) {
    if (calls[k]) calls[k].push({ tick: TICK, site: siteOf() });
    return f.apply(this, a);
  };
}
M2.q18R12 = Object.freeze(wrapR12);

// 2) 玩家车三个字段改成访问器：读写语义不变，只多记录每次赋值
for (const key of ['r12DfCut', 'r12Scrub', 'r12DfAdd']) {
  let val = P[key], has = Object.prototype.hasOwnProperty.call(P, key);
  Object.defineProperty(P, key, {
    configurable: true, enumerable: true,
    get() { return val; },
    set(v) { val = v; assigns[key].push({ tick: TICK, value: v, site: siteOf() }); }
  });
}

// 3) M2.q13Tyres 整体替换，integrate 记录入参
const origQ13 = M2.q13Tyres;
const wrapQ13 = Object.assign({}, origQ13, {
  integrate(c, Pp, ctrl, dt, v, force, slip, sb, deploying, dirty, lateral) {
    if (c === P) {
      const q = c.q13Tyre, r7 = c.r7s;
      integ.push({
        tick: TICK,
        arg: { dt, v, force, slip, sb, deploying, dirty, lateral },
        P_grip: Pp.grip, P_wear_rate: Pp.wear_rate, P_wearK: c.wearK, P_downforce_k: Pp.downforce_k,
        ctrl_pedal: ctrl.pedal,
        car: { wear: c.wear, heat: c.heat, heatK: c.heatK, hot: c.hot, dmgG: c.dmgG, dmgA: c.dmgA, aLon: c.aLon, aLat: c.aLat, tyre: c.tyre, spin: c.spin, crash: c.crash ? 1 : 0, pit: c.pit ? 1 : 0 },
        q13: { tempC: q.tempC, totalM: q.totalM, wearMul: q.wearMul, careK: origQ13.rules ? null : null, pace: origQ13.pace(c), rollingM: q.rollingM, thermalAgeS: q.thermalAgeS },
        care: null,
        r9Taper: !!c.r9Taper, q17Tune: !!c.q17Tune, rhythmActive: c.q14Balance ? c.q14Balance.rhythmActive : null,
        r7s: r7 ? { h: r7.h, base: r7.base, extra: r7.extra, gripK: r7.gripK } : null,
        q13careK_field: q.careK
      });
    }
    return origQ13.integrate.apply(this, arguments);
  }
});
M2.q13Tyres = Object.freeze(wrapQ13);

// 4) q18R7.wear 包装（磨损增量链上的表面热份额）
const origR7 = M2.q18R7;
if (origR7 && typeof origR7.wear === 'function') {
  const w = Object.assign({}, origR7, {
    wear(c, dw0) {
      const q = c.r7s, pre = q ? { h: q.h, base: q.base, extra: q.extra } : null;
      const ret = origR7.wear.apply(this, arguments);
      if (c === P) r7w.push({ tick: TICK, dw0, pre, ret, extraAdded: ret - dw0 });
      return ret;
    }
  });
  M2.q18R7 = Object.freeze(w);
}

// 5) _substep 包装：记录 carStepG1 入口值（含全部 R11/R12 物理输入）
const proto = Object.getPrototypeOf(r);
const origSub = proto._substep;
const ENTRY_KEYS = ['r12DfCut', 'r12DfAdd', 'r12DragK', 'r12Scrub', 'r12GripK', 'r12PulseK', 'r12Drain', 'r12ShedK', 'r12Aero',
  'r11Lock', 'r11Launch', 'r11Runoff', 'r11Harvest', 'r7HarvK', 'r7Tow', 'r12DraftK', 'r12HarvK', 'r8Rev', 'dgK', 'errK', 'dmgG', 'dmgA', 'wearK', 'dirty', 'sdr', 'draft', 'kerb', 'out', 'q11Physics'];
let subCount = 0;
proto._substep = function (t0, t1, endsOnGrid) {
  subCount++;
  if (this === r) {
    if (!entry[TICK]) {
      const e = { tick: TICK };
      for (const k of ENTRY_KEYS) e[k] = P[k];
      e.S_aero = r.r11 ? r.r11.aero : undefined;
      e.ctrl = P.ctrl ? { pedal: P.ctrl.pedal, r: P.ctrl.r, tv: P.ctrl.tv, bv: P.ctrl.bv, hasSa: !!P.ctrl.sa, tc: !!P.ctrl.tc, r11: !!P.ctrl.r11 } : null;
      e.held = r.r11 ? r.r11.held : null;
      e.mode = r.r11 ? r.r11.mode : null;
      e.pit = !!P.pit; e.crash = !!P.crash;
      entry[TICK] = e;
    }
  }
  return origSub.call(this, t0, t1, endsOnGrid);
};

// ───────── 跑 600 tick ─────────
const states = [];
const extraOut = [];   // ref 没有的三列(kerb/draft/boost)的真引擎每 tick 输出值
const perTickSub = [];
for (let i = 0; i < 600 && !r.end; i++) {
  TICK = i; const sc0 = subCount;
  if (inputByTick[i]) for (const inp of inputByTick[i])
    r.handle({ kind: 'key', type: inp.type, code: inp.code, repeat: false, t_req: r.t });
  r.advanceToTick(r.k + 1);
  perTickSub.push(subCount - sc0);
  states.push(capture(r));
  extraOut.push({ tick: i, kerb: P.kerb, draft: P.draft, boost: P.boost });
}
proto._substep = origSub;

// ───────── 无害性：21 列 × 600 tick 逐位 ─────────
let harmless = true, firstBad = null;
for (let i = 0; i < 600; i++) for (const f of REF_FIELDS) if (!same(states[i][f], refLines[i][f])) { harmless = false; if (!firstBad) firstBad = { i, f, got: states[i][f], ref: refLines[i][f] }; }
log('=== 无害性: 包装后 600 tick × ref 21 列 vs t004_state_run1.jsonl ===');
log(harmless ? 'PASS: 12600 个值逐位全同' : `FAIL 首个不同 tick ${firstBad.i} ${firstBad.f} got=${f17(firstBad.got)} ref=${f17(firstBad.ref)}`);
if (!harmless) { fs.writeFileSync(path.join(__dirname, 't021_probe.txt'), out.join('\n') + '\n'); process.exit(1); }
log(`每个 advance 内 _substep 次数: min=${Math.min(...perTickSub)} max=${Math.max(...perTickSub)}（=1 表示每 tick 恰好一个子步）`);

// ───────── ② ─────────
log('\n=== ② 调用点与次数（600 个 advance，TICK = ref tick 号）===');
for (const k of ['wall', 'playerCtl', 'idle', 'aiAero', 'eTap']) {
  const per = new Array(600).fill(0); for (const c of calls[k]) per[c.tick]++;
  const sites = {}; for (const c of calls[k]) sites[c.site] = (sites[c.site] || 0) + 1;
  const ticksWith = per.filter(n => n > 0).length;
  const dist = {}; for (const n of per) dist[n] = (dist[n] || 0) + 1;
  const firstT = per.findIndex(n => n > 0);
  log(`q18R12.${k}: 总调用 ${calls[k].length}；有调用的 tick ${ticksWith}/600；每 tick 次数分布 ${JSON.stringify(dist)}；首次在 tick ${firstT}`);
  for (const s of Object.keys(sites)) log(`   调用点 ${s}  ×${sites[s]}`);
  if (k === 'wall') { const never = per.map((n, i) => n === 0 ? i : -1).filter(i => i >= 0); log(`   wall 缺调用的 tick: ${never.length ? never.slice(0, 20).join(',') + (never.length > 20 ? '…共' + never.length : '') : '无（每 tick 恰好无条件 1 次）'}`); }
  if (k === 'playerCtl') { const never = per.map((n, i) => n === 0 ? i : -1).filter(i => i >= 0); log(`   playerCtl 缺调用的 advance: ${never.length ? never.slice(0, 20).join(',') + (never.length > 20 ? '…共' + never.length : '') : '无'}`); }
}

log('\n=== ② 三个字段的全部赋值（记录每次 set；tick = 发生赋值时正在执行的 advance 序号）===');
for (const key of ['r12DfCut', 'r12Scrub', 'r12DfAdd']) {
  const a = assigns[key];
  const bySite = {}; for (const x of a) bySite[x.site] = (bySite[x.site] || 0) + 1;
  log(`${key}: 共赋值 ${a.length} 次；来源 ${JSON.stringify(bySite)}`);
  // 压缩：值不变的连续赋值合并
  const segs = []; for (const x of a) { const L = segs[segs.length - 1]; if (L && same(L.value, x.value) && L.site === x.site) { L.to = x.tick; L.n++; } else segs.push({ from: x.tick, to: x.tick, n: 1, value: x.value, site: x.site }); }
  log(`   压缩成 ${segs.length} 段(同值连续合并)；前 8 段 / 后 8 段:`);
  for (const s of segs.slice(0, 8)) log(`     tick ${s.from}..${s.to} ×${s.n} = ${f17(s.value)} @ ${s.site}`);
  if (segs.length > 16) log('     …');
  for (const s of segs.slice(-8)) if (segs.length > 8) log(`     tick ${s.from}..${s.to} ×${s.n} = ${f17(s.value)} @ ${s.site}`);
}

// 序列（BEFORE = carStepG1 入口读到的值）
log('\n=== ② r12DfCut 600 tick 序列（carStepG1 入口值；每 10 tick 一行 + 全部突变点）===');
let prev = '__none__';
const dfSeq = entry.map(e => e.r12DfCut);
const rows = [];
for (let i = 0; i < 600; i++) {
  const v = dfSeq[i], key = v === undefined ? 'undef' : hex(v);
  const chg = key !== prev;
  // 突变点：值变化；增量斜率变化也要标
  if (i % 10 === 0 || chg) rows.push(`  tick ${String(i).padStart(3)}  ${v === undefined ? 'undefined' : f17(v)}  ${v === undefined ? '' : '[' + hex(v) + ']'}${i > 0 && dfSeq[i - 1] !== undefined && v !== undefined ? '  Δ=' + (v - dfSeq[i - 1]).toExponential(6) : ''}${chg && i > 0 ? '  ←变' : ''}`);
  prev = key;
}
// 只保留"斜率变"的突变点而不是每个 tick（否则 42 行线性段全列太长，但用户要求突变点全列：列斜率拐点 + 值段起止）
const turn = [];
for (let i = 1; i < 599; i++) {
  const a = dfSeq[i - 1], b = dfSeq[i], c = dfSeq[i + 1];
  if (a === undefined || b === undefined || c === undefined) { if ((a === undefined) !== (b === undefined)) turn.push(i); continue; }
  const d1 = b - a, d2 = c - b;
  if (Math.abs(d1 - d2) > 1e-12) turn.push(i);
}
log(`斜率拐点/起点 tick: ${turn.join(', ')}`);
for (const l of rows) log(l);

// 数学定性：aero 累加器
const D = M2.Q18R12, h = M2.TIME.h_s;
log(`\n常数: h=${f17(h)} xDfCut=${D.xDfCut} xOpenS=${D.xOpenS} xCloseS=${D.xCloseS} xDragK=${D.xDragK} brakeDfK=${D.brakeDfK}`);
log(`理论每 tick 增量 = xDfCut*h/xOpenS = ${f17(D.xDfCut * h / D.xOpenS)} (=3/700=${f17(3 / 700)}) ; 衰减 = xDfCut*h/xCloseS = ${f17(D.xDfCut * h / D.xCloseS)}`);
// 用 S.aero 累加器逐位复算，验证"累加器+封顶+衰减+归零"模型是否逐位复现整条序列
{
  let aero = 0, okAll = true, firstMis = null;
  const openSeq = [];
  for (let i = 0; i < 600; i++) {
    const e = entry[i];
    // open 来自引擎自己的 S.aero 增减方向：S_aero(i) 与上一 tick 比较
  }
  // 以引擎 S.aero 序列为准重建 open：S.aero 在 tick i 入口值 = 上一次 playerCtl 的结果
  const aeroSeq = entry.map(e => e.S_aero);
  let aeroModel = 0, mism = 0, firstM = null;
  for (let i = 0; i < 600; i++) {
    if (aeroSeq[i] === undefined) continue;
    // 复算: 若 S.aero 比上个值大 → open；小 → close；不变(0 或 1) → 看 dfCut 平台/0
    if (i > 0 && aeroSeq[i - 1] !== undefined) {
      const prevA = aeroSeq[i - 1], cur = aeroSeq[i];
      const op = Math.min(1, prevA + h / D.xOpenS), cl = Math.max(0, prevA - h / D.xCloseS);
      const isOpen = cur === op && cur !== cl ? true : cur === cl && cur !== op ? false : null;   // null: 二者相同(=0 或 =1)
      if (cur !== op && cur !== cl) { mism++; if (!firstM) firstM = i; }
    }
    const dfm = D.xDfCut * aeroSeq[i];
    if (dfSeq[i] !== undefined && !same(dfm, dfSeq[i])) { okAll = false; if (!firstMis) firstMis = i; }
  }
  log(`\n模型复核 "dfCut = xDfCut × S.aero, S.aero 每步 +h/xOpenS 封顶 1 或 −h/xCloseS 归零 0":`);
  log(`  dfCut == xDfCut*S.aero 逐位: ${okAll ? '600 tick 全同' : '首个不同 tick ' + firstMis}`);
  log(`  S.aero 每步都是 {+h/xOpenS 封顶1, −h/xCloseS 夹零} 之一: ${mism === 0 ? '全部符合' : mism + ' 处不符，首个 tick ' + firstM}`);
}

// 复位/上限相关源码原文由 shell 另行引用（见 docs/port-map.md）。运行时再记录 idle 是否触发
log(`\nq18R12.idle 调用次数: ${calls.idle.length}（>0 才会走 c.r12DfCut=0 / S.aero=0 的强制复位分支）`);

// 触发条件相关快照
log('\n=== ② 触发条件（本次场景实际值）===');
log(`spec.q18_r12=${r.spec.q18_r12}  r.r11.r12=${r.r11 && r.r11.r12}  r.r11.mode=${r.r11 && r.r11.mode}  M2.Q18R12.aiX=${M2.Q18R12.aiX}`);
log(`玩家每 tick 控制来源: playerCtl 首调 tick=${calls.playerCtl.length ? calls.playerCtl[0].tick : 'none'}`);

// ───────── ③ ─────────
log('\n=== ③ q13Tyres.integrate 入参（tick 7/8/9，17 位）===');
for (const t of [7, 8, 9]) {
  const g = integ.find(x => x.tick === t);
  if (!g) { log(`tick ${t}: 无 integrate 调用`); continue; }
  log(`tick ${t}: integrate 被调用 ${integ.filter(x => x.tick === t).length} 次`);
  for (const k of Object.keys(g.arg)) log(`   arg.${k} = ${typeof g.arg[k] === 'number' ? g.arg[k].toPrecision(17) : g.arg[k]}`);
  log(`   P.grip=${f17(g.P_grip)}  P.wear_rate=${f17(g.P_wear_rate)}  c.wearK=${f17(g.P_wearK)}  P.downforce_k=${f17(g.P_downforce_k)}  ctrl.pedal=${g.ctrl_pedal}`);
  log(`   c.wear=${f17(g.car.wear)} c.heat=${f17(g.car.heat)} c.heatK=${f17(g.car.heatK)} c.hot=${g.car.hot} c.dmgG=${f17(g.car.dmgG)} c.dmgA=${f17(g.car.dmgA)} c.aLon=${f17(g.car.aLon)} c.aLat=${f17(g.car.aLat)} tyre=${g.car.tyre}`);
  log(`   q13: tempC=${f17(g.q13.tempC)} totalM=${f17(g.q13.totalM)} wearMul=${f17(g.q13.wearMul)} careK(q.careK)=${f17(g.q13careK_field)} pace=${g.q13.pace} rollingM=${f17(g.q13.rollingM)}`);
  log(`   r9Taper=${g.r9Taper} q17Tune=${g.q17Tune} rhythmActive=${g.rhythmActive} r7s=${JSON.stringify(g.r7s)}`);
}
log('\n=== ③ q18R7.wear 每 tick 的 dw0 / h / 额外份额（前 12 tick + h>0 的首个 tick）===');
for (const x of r7w.slice(0, 12)) log(`   tick ${x.tick}: dw0=${f17(x.dw0)} pre=${JSON.stringify(x.pre)} ret-dw0=${x.extraAdded.toExponential(6)}`);
const firstH = r7w.find(x => x.pre && x.pre.h > 0);
log(firstH ? `首个 h>0: tick ${firstH.tick} h=${f17(firstH.pre.h)} extraAdded=${firstH.extraAdded.toExponential(6)}` : '600 tick 内 r7s.h 恒为 0');
const totExtra = r7w.reduce((s, x) => s + x.extraAdded, 0), totDw0 = r7w.reduce((s, x) => s + x.dw0, 0);
log(`600 tick 累计: Σdw0=${f17(totDw0)}  Σextra=${f17(totExtra)}  extra/dw0=${(totExtra / totDw0 * 100).toFixed(4)}%  最终 wear=${f17(states[599].wear)}`);

// ───────── 导出给 C# ─────────
const exp = entry.map((e, i) => {
  const o = { tick: i };
  for (const k of ENTRY_KEYS) if (typeof e[k] === 'number') o[k] = e[k];
  o.active = e.r12DfCut !== undefined;
  o.sk = !!(e.held & 2);                 // BIT.S，见 q18_r11 KEYS/BIT
  o.pedal = e.ctrl ? e.ctrl.pedal : null;
  o.S_aero = e.S_aero;
  return o;
});
fs.mkdirSync(path.join(__dirname, 'expect'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'expect', 't021_entry.json'), JSON.stringify(exp) + '\n');
fs.writeFileSync(path.join(__dirname, 'expect', 't021_extra_out.json'), JSON.stringify(extraOut) + '\n');
fs.writeFileSync(path.join(__dirname, 'expect', 't021_integrate.json'), JSON.stringify(integ) + '\n');
// 逐 tick 哪些 R11/R12 物理量在 600 tick 里出现过非默认值
log('\n=== 600 tick 内出现过非默认值的 R11/R12 物理输入（C# 必须覆盖的清单）===');
const dflt = { r12DfCut: 0, r12DfAdd: 0, r12DragK: 1, r12Scrub: 0, r12GripK: 0, r12PulseK: 0, r12Drain: 0, r12ShedK: 1, r11Lock: 0, r11Launch: 1, r11Runoff: 0, r11Harvest: 1, r7HarvK: null, r7Tow: undefined, r12DraftK: undefined, errK: undefined, dmgG: 0, dmgA: 0 };
for (const k of Object.keys(dflt)) {
  const vals = new Map(); entry.forEach((e, i) => { const key = e[k] === undefined ? 'undef' : String(e[k]); if (!vals.has(key)) vals.set(key, { first: i, n: 0 }); vals.get(key).n++; });
  const nonDefault = [...vals.keys()].filter(x => !(x === String(dflt[k]) || (dflt[k] === undefined && x === 'undef') || (dflt[k] === null && x === 'null') || (x === 'undef' && (dflt[k] === 0 || dflt[k] === 1))));
  log(`  ${k}: ${vals.size} 个不同值; ${nonDefault.length ? '非默认(前3): ' + nonDefault.slice(0, 3).map(x => x + '@首次tick' + vals.get(x).first).join(' | ') : '全程默认/未设'}`);
}
fs.writeFileSync(path.join(__dirname, 't021_probe.txt'), out.join('\n') + '\n');
console.log('\nwritten qa/t021_probe.txt, qa/expect/t021_entry.json, qa/expect/t021_integrate.json');
