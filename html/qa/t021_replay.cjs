#!/usr/bin/env node
'use strict';
/**
 * T-021 ① 快照重放判定（真·快照恢复）
 *
 * A = 整段真引擎（setup + 逐 tick advanceToTick），在 tick 7 输出处取快照。
 * B = 全新 setup() 出来的引擎（没有跑过 tick 0..7），只把"快照里有的东西"写进去，
 *     然后用 _substep 只跑一步，与 ref (t004_state_run1.jsonl) tick 8 那一行逐位比。
 *
 * 快照分级：
 *   L0 = ref 第 7 行里的 21 个输出字段（+ 时钟 k/t + 按键状态 Hs/held 的回放）
 *   L1 = L0 + 玩家车对象里 A/B 不同的全部字段（深比对）
 *   L2 = r11 状态 S 的差异字段
 *   最后做消融：从 L1+L2 里逐个删字段，看哪些是必需的。
 *
 * 对齐按值：对 ref 每一行，在 A 的逐 advance 输出里找 21 字段逐位全同的那次 advance。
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
function feed(r, tick) {
  if (inputByTick[tick]) for (const inp of inputByTick[tick])
    r.handle({ kind: 'key', type: inp.type, code: inp.code, repeat: false, t_req: r.t });
}

// ---- ref ----
const refLines = fs.readFileSync(path.join(__dirname, 't004_state_run1.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
// ref 的 21 个字段（tick 除外）。engine 取法与 t004_export.cjs captureState 完全一致。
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
// 额外三个 ref 里没有的字段（旧 FIELDS 里的 kerb/draft/boost），只能和同一会话里的真引擎比
function capExtra(r) { const c = r.player(); return { kerb: c.kerb, draft: c.draft, boost: c.boost }; }

function hex(v) {
  if (typeof v !== 'number') return String(v);
  const b = Buffer.alloc(8); b.writeDoubleBE(v); return b.toString('hex');
}
function same(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return hex(a) === hex(b);
  return a === b;
}
function fmt(v) { return typeof v === 'number' ? v.toPrecision(17) + ' [' + hex(v) + ']' : JSON.stringify(v); }

const out = [];
function log(s) { out.push(s); console.log(s); }

// ===== 0. A: 整段真引擎，逐 advance 记录 =====
const { r: rA, P: PA } = setup();
const A_after = [];   // A_after[j] = 第 j+1 次 advanceToTick 之后的输出
const A_extra = [];
for (let i = 0; i < 30; i++) {
  feed(rA, i);
  rA.advanceToTick(rA.k + 1);
  A_after.push(capture(rA)); A_extra.push(capExtra(rA));
}

log('=== 0. 按值对齐：ref 行 N <-> 第几次 advanceToTick 的输出 ===');
let alignAll = true;
for (const N of [0, 1, 2, 7, 8, 9, 15, 29]) {
  const hits = [];
  for (let j = 0; j < A_after.length; j++) {
    if (REF_FIELDS.every(f => same(A_after[j][f], refLines[N][f]))) hits.push(j + 1);
  }
  log(`ref tick ${N}: 21 字段逐位全同的 advance 次序 = [${hits.join(',')}]`);
}
// 对 tick 7、8 专门判断唯一性
function matchJ(N) {
  const hits = [];
  for (let j = 0; j < A_after.length; j++) if (REF_FIELDS.every(f => same(A_after[j][f], refLines[N][f]))) hits.push(j + 1);
  return hits;
}
const h7 = matchJ(7), h8 = matchJ(8);
log(`结论(按值): ref tick 7 = 第 ${h7.join('/')} 次 advanceToTick 输出; ref tick 8 = 第 ${h8.join('/')} 次 advanceToTick 输出`);
if (h7.length !== 1 || h8.length !== 1 || h7[0] !== 8 || h8[0] !== 9) { log('对齐异常，停'); process.exit(1); }

// ===== 1. 取 A 在 tick 7 输出处（第 8 次 advance 后）的快照 =====
const A7 = (() => {
  const { r, P } = setup();
  for (let i = 0; i < 8; i++) { feed(r, i); r.advanceToTick(r.k + 1); }
  return { r, P };
})();
const rA7 = A7.r, PA7 = A7.P;
const truthTick8 = A_after[8], truthTick8x = A_extra[8];   // 真引擎第 9 次 advance 输出 == ref tick 8

// ---- 深比对工具 ----
const SKIP = new Set(['T', 'track', 'cfg', 'run', 'r', 'parent', 'spec']);
function flatten(obj, prefix, o, seen, depth) {
  if (depth > 6) return;
  for (const k of Object.keys(obj)) {
    if (SKIP.has(k)) continue;
    const v = obj[k], p = prefix ? prefix + '.' + k : k;
    if (typeof v === 'function') continue;
    if (v && typeof v === 'object') {
      if (seen.has(v)) continue; seen.add(v);
      if (v.constructor !== Object && !Array.isArray(v)) continue;   // 只走普通对象/数组
      flatten(v, p, o, seen, depth + 1);
    } else o[p] = v;
  }
}
function flat(obj) { const o = {}; flatten(obj, '', o, new WeakSet([obj]), 0); return o; }
function getPath(root, p) { let x = root; for (const k of p.split('.')) { if (x == null) return undefined; x = x[k]; } return x; }
function setPath(root, p, val) {
  const ks = p.split('.'); let x = root;
  for (let i = 0; i < ks.length - 1; i++) { if (x[ks[i]] == null || typeof x[ks[i]] !== 'object') x[ks[i]] = /^\d+$/.test(ks[i + 1]) ? [] : {}; x = x[ks[i]]; }
  if (val === undefined) delete x[ks[ks.length - 1]]; else x[ks[ks.length - 1]] = val;
}

// 在 B(fresh) 上应用一个"恢复集"，然后只跑 _substep 一步
function runB(restore, withTail) {
  const { r: rB, P: PB } = setup();
  restore(rB, PB);
  const t0 = rB.t, t1 = t0 + 1 / 120;   // 与 advanceTo: tb = (k+1)*H 同值，见下方校验
  rB._substep(rB.t, (rB.k + 1) * M2.TIME.h_s, true);
  if (withTail) { rB.k += 1; rB._postGrid(); }
  return { rB, PB };
}
const H = M2.TIME.h_s;

// L0: ref 第 7 行输出 + 时钟 + 按键回放
const ref7 = refLines[7];
function applyL0(rB, PB) {
  rB.k = rA7.k; rB.t = rA7.t;
  // 按键状态属于"输入状态"，通过真实输入事件回放（tick 0 的 W keydown），不是模拟内部状态
  feed(rB, 0);
  const c = PB;
  c.x = ref7.x; c.y = ref7.y; c.th = ref7.th; c.delta = ref7.delta; c.v = ref7.v; c.s = ref7.s; c.lat = ref7.lat;
  c.out = ref7.out; c.wear = ref7.wear; c.beta = ref7.beta; c.slip = ref7.slip; c.mu = ref7.mu; c.aLat = ref7.aLat;
  c.aLon = ref7.aLon; c.gripUse = ref7.gripUse; c.ur = ref7.ur; c.deploy = !!ref7.deploy; c.spin = ref7.spin;
  c.en.E = ref7.enE;
}
// 用户口径的 20 字段（ers 对应 ref 的 enE；kerb/draft/boost 不在 ref 里，与同会话真引擎 A 的第9次advance输出比）
const F20_REF = ['x','y','th','delta','v','out','wear','beta','slip','mu','aLat','aLon','gripUse','ur','deploy','spin'];
const TAIL_REF = ['s','lat','pedal','ctrlR','enE'];   // enE=ers 属于 20 字段；s/lat 由 _postGrid 的 _updTrack 写；pedal/ctrlR 是 ctrl
function compare(label, PB, rB) {
  const got = capture(rB), gx = capExtra(rB);
  const diffs = [];
  for (const f of F20_REF.concat(['enE'])) if (!same(got[f], refLines[8][f])) diffs.push({ f: f === 'enE' ? 'ers(enE)' : f, snap: got[f], truth: refLines[8][f] });
  const dx = [];
  for (const f of ['kerb', 'draft', 'boost']) if (!same(gx[f], truthTick8x[f])) dx.push({ f, snap: gx[f], truth: truthTick8x[f] });
  const tail = [];
  for (const f of ['s', 'lat', 'pedal', 'ctrlR']) if (!same(got[f], refLines[8][f])) tail.push({ f, snap: got[f], truth: refLines[8][f] });
  return { label, diffs, dx, tail };
}
function report(res) {
  log(`  [${res.label}] 20 字段(16 个有 ref 的 + ers + kerb/draft/boost)中不同: ${res.diffs.length + res.dx.length}；ref 其余列(s/lat/pedal/ctrlR，_postGrid/ctrl 产物)不同: ${res.tail.length}`);
  for (const d of res.tail) log(`     [tail] ${d.f}: B=${fmt(d.snap)}  ref=${fmt(d.truth)}`);
  for (const d of res.diffs) log(`     ${d.f}: B=${fmt(d.snap)}  ref=${fmt(d.truth)}`);
  for (const d of res.dx) log(`     ${d.f}: B=${fmt(d.snap)}  A=${fmt(d.truth)}`);
}

log('\n=== 1. 快照重放: B 为全新引擎，只写入快照，_substep 一步 ===');
log(`A 取快照点: 第 8 次 advance 之后 (== ref tick 7)；A.k=${rA7.k} A.t=${rA7.t}`);
{
  const { rB, PB } = runB(applyL0);
  const res = compare('L0 = ref 第7行21字段+k/t+W键回放', PB, rB);
  report(res);
  log(`  L0 判定: ${res.diffs.length === 0 && res.dx.length === 0 ? '全同 → 快照完整' : '不同 → 快照不完整，缺字段见下'}`);
}

// ===== 2. 缺哪些字段：深比对 A(tick7 输出处) 与 B(L0 恢复后、跑步之前) =====
log('\n=== 2. 缺失字段: L0 恢复后 B 玩家车与 A(tick 7 输出处)的深比对 ===');
const { r: rBd, P: PBd } = setup(); applyL0(rBd, PBd);
const fa = flat(PA7), fb = flat(PBd);
const missing = [];
for (const k of new Set([...Object.keys(fa), ...Object.keys(fb)])) {
  if (!(k in fa) && !(k in fb)) continue;
  if (!same(fa[k], fb[k])) missing.push(k);
}
missing.sort();
log(`玩家车对象(普通对象/数组, 深度<=6)中 A≠B 的字段共 ${missing.length} 个:`);
for (const k of missing) log(`   car.${k}: 快照(B)=${fmt(fb[k])}  真值(A)=${fmt(fa[k])}`);
// r11 状态
const fra = flat(rA7.r11 || {}), frb = flat(rBd.r11 || {});
const missingR = [];
for (const k of new Set([...Object.keys(fra), ...Object.keys(frb)])) if (!same(fra[k], frb[k])) missingR.push(k);
missingR.sort();
log(`r.r11 中 A≠B 的字段共 ${missingR.length} 个:`);
for (const k of missingR) log(`   r11.${k}: 快照(B)=${fmt(frb[k])}  真值(A)=${fmt(fra[k])}`);
// 时钟/Hs
const rsa = {}, rsb = {};
for (const k of Object.keys(rA7)) if (rA7[k] === null || ['number', 'string', 'boolean'].includes(typeof rA7[k])) { rsa[k] = rA7[k]; rsb[k] = rBd[k]; }
const missingS = Object.keys(rsa).filter(k => !same(rsa[k], rsb[k])).sort();
log(`Run 标量(r.*)中 A≠B 的字段共 ${missingS.length} 个:`);
for (const k of missingS) log(`   run.${k}: B=${fmt(rsb[k])} A=${fmt(rsa[k])}`);

// ===== 3. L1/L2: 补上全部差异字段 =====
function applyFull(extraSkip) {
  return (rB, PB) => {
    applyL0(rB, PB);
    for (const k of missing) if (!(extraSkip && extraSkip.has('car.' + k))) setPath(PB, k, fa[k]);
    for (const k of missingR) if (!(extraSkip && extraSkip.has('r11.' + k))) setPath(rB.r11, k, fra[k]);
  };
}
log('\n=== 3. 补全差异字段后重放 ===');
{
  const { rB, PB } = runB(applyFull());
  const res = compare('L0+玩家车全部差异字段+r11全部差异字段, 仅 _substep', PB, rB);
  report(res);
  const r2 = runB(applyFull(), true); report(compare('同上, _substep + _postGrid', r2.PB, r2.rB));
  log(`  判定(20字段): ${res.diffs.length === 0 && res.dx.length === 0 ? '全同 → 补全后快照完整' : '仍不同 → 还有 car/r11 之外的状态(其他车/Run级)'}`);
}

// ===== 4. 消融：逐个删字段，找必需集 =====
log('\n=== 4. 消融: 从"全集"里逐个拿掉一个字段，tick 8 是否仍逐位全同 ===');
const allKeys = [...missing.map(k => 'car.' + k), ...missingR.map(k => 'r11.' + k)];
function isOk(skipSet) {
  const { rB, PB } = runB(applyFull(skipSet));
  const res = compare('x', PB, rB);
  return res.diffs.length === 0 && res.dx.length === 0;
}
const fullOk = isOk(new Set());
log(`全集 ${allKeys.length} 个字段: ${fullOk ? '全同' : '不全同'}`);
const needed = [];
if (fullOk) {
  for (const k of allKeys) if (!isOk(new Set([k]))) needed.push(k);
  log(`单项必需(拿掉它就不再逐位全同): ${needed.length} 个`);
  for (const k of needed) {
    const side = k.startsWith('car.') ? [fa, fb, k.slice(4)] : [fra, frb, k.slice(4)];
    log(`   ${k}: 快照缺省值=${fmt(side[1][side[2]])}  真值=${fmt(side[0][side[2]])}`);
  }
  // 反向：只给必需集是否足够
  const keepOnly = new Set(allKeys.filter(k => !needed.includes(k)));
  log(`只补必需集(其余全不补): ${isOk(keepOnly) ? '逐位全同' : '不够(存在联合必需)'}`);
}

fs.writeFileSync(path.join(__dirname, 't021_replay.txt'), out.join('\n') + '\n');
console.log('\nwritten qa/t021_replay.txt');
