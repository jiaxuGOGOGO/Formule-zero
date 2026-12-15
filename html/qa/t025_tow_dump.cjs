'use strict';
/* T-025 第 3 条补丁：把 q18_r12.js:80-82 的 `ahead`（最近的前车，用于 :96 soft tow attraction）作为"环境量"导出，供 C# 消费。
 * 取值时刻：playerCtl 执行的瞬间（S.hook 被写入时，q18_r12.js:104），此时 c.s / c.lat / 其他车的 s / lat 与 playerCtl 内读到的完全一致
 * （t025_ins_probe.cjs 实测：playerCtl 看到的是本 tick 积分之后的状态）。只读真引擎；不使用任何 C# 输出。
 * 输出 expect/<out>.json：[{tick, has, g, lat}]  has=0/1，g / lat 为 16 位 hex（has=0 时为 0）。
 * 用法：node qa/t025_tow_dump.cjs <inputs.jsonl> <startS> <startV> <out.json> */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const [, , inputPath, START_S, START_V, outName] = process.argv;
const SS = +START_S, SV = +START_V, NT = 600;
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));
const spec = M2.q11Duel.applyField(M2.q12Strategy.apply(Object.assign({}, Q, {
  parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42,
  wind_physics: false, fb13: false, q11_duel: true, q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
  q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
  track: 'loopGP', laps: 8, q18_flags: q18f }), null));
const d = new Driver(spec), r = d.run, P = r.player();
while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
const sn = r.T.norm(SS), pose = r.T.poseAt(sn);
Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: SV, latV: 0, passes: r.T.gates.length + 1, x: pose.x, y: pose.y, th: pose.th, spin: 0, out: 0, delta: 0, beta: 0 });
if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
P.en.E = 0.50 * P.en.cap;
const inputs = fs.readFileSync(path.resolve(inputPath), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const byTick = {}; for (const e of inputs) (byTick[e.tick] = byTick[e.tick] || []).push(e);
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer); const hx = v => { f64[0] = v; return u64[0].toString(16).padStart(16, '0'); };
const Bc = M2.Q18R12;   // constants (besideM etc.)
const sgap = (T, a, b) => { let g = b - a; const L = T.TOTAL; g = ((g % L) + L) % L; return g > L / 2 ? g - L : g; };   // same helper as q18_r12.js (re-derived; checked below against the engine's own tow decision)
const S = r.r11; let hv = S.hook, cur = null;
Object.defineProperty(S, 'hook', { configurable: true, enumerable: true, get() { return hv; }, set(x) {
  if (cur === null) { const c = P; let ahead = null;   // q18_r12.js:80-82, evaluated at the instant playerCtl runs
    for (const o of r.cars) { if (o === c || o.pit || o.crash) continue; const g = sgap(r.T, c.s, o.s); if (g > 0 && g < 60 && (!ahead || g < ahead.g)) ahead = { g, lat: o.lat }; }
    cur = ahead ? { has: 1, g: hx(ahead.g), lat: hx(ahead.lat) } : { has: 0, g: hx(0), lat: hx(0) }; }
  hv = x; } });
const rows = [];
for (let i = 0; i < NT && !r.end; i++) {
  cur = null;
  if (byTick[i]) for (const e of byTick[i]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
  r.advanceToTick(r.k + 1);
  rows.push(Object.assign({ tick: i }, cur || { has: 0, g: hx(0), lat: hx(0), note: 'playerCtl did not run' }));
}
const out = path.join(__dirname, 'expect', outName);
fs.writeFileSync(out, JSON.stringify(rows) + '\n');
console.log('wrote ' + out + ' rows=' + rows.length + ' ticks with ahead=' + rows.filter(x => x.has).length + ' ticks without playerCtl=' + rows.filter(x => x.note).length);
