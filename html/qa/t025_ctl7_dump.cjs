'use strict';
/* T-025 第 3 条：控制器七量（u du dir steerTier ins insKey hook）的真引擎逐 tick 导出（hex），用于与 C# 的 expect/t025_cs_ctl7_win<N>.tsv 直比。
 * 不进 21 列。真引擎只读：包装 Run.prototype._substep 在 playerCtl 之后读状态；不改引擎、不用任何 C# 输出。
 *
 * 取值来源（诚实标注哪些是直读、哪些是复算）：
 *   u, du, hook      直读：r.r11.u / r.r11.du / r.r11.hook（S.u / S.du / S.hook，playerCtl 写入）
 *   steerTier        直读：r.q18Input.steerTier（q18_inputs.js:7-13 steering() 写入；dir==0 时 = 0）
 *   dir, ins, insKey 复算（它们是 playerCtl 的局部量，读不到）：
 *       dir    = want===0 ? 0 : -want, want = A&&!D ? -1 : D&&!A ? 1 : 0     (q18_r12.js:90)，A/D 来自 r.r11.held（引擎真实状态）
 *       ins    = kap ? sign(kap) : 0, kap = kapAt(r.r11.env, c.s_at_entry)   (q18_r12.js:76)，c.s 取进入本 tick playerCtl 时的值
 *       insKey = ins>0 ? A : ins<0 ? D : false                               (q18_r12.js:103)
 *   行号 tick=N = 第 N+1 次 advanceToTick 里 playerCtl 的输出（与 21 列同口径）。
 * 用法：node qa/t025_ctl7_dump.cjs <inputs.jsonl> <startS> <startV> <out.tsv>   （out 相对 html/qa/expect/）
 */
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
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
const hx = v => { f64[0] = v; return u64[0].toString(16).padStart(16, '0'); };
const BIT = { A: 4, D: 8 }, kapAt = M2.q18R11._int.kapAt;
const rows = [];
for (let i = 0; i < NT && !r.end; i++) {
  if (byTick[i]) for (const e of byTick[i]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
  r.advanceToTick(r.k + 1);
  const S = r.r11, held = S.held, A = !!(held & BIT.A), D = !!(held & BIT.D);
  // The player's c.s AFTER this advance is the s that playerCtl just used: in _substep the car is integrated first, then playerCtl reads c.s
  // (measured with qa/t025_ins_probe.cjs: engine playerCtl s at tick N == P.s after advance N, NOT before it; reading P.s before the advance
  // was one tick early and flipped ins at the corner entry/exit tick).
  const want = A && !D ? -1 : D && !A ? 1 : 0, dir = want === 0 ? 0 : -want;
  const kap = kapAt(S.env, P.s), ins = kap ? Math.sign(kap) : 0;
  const insKey = ins > 0 ? A : ins < 0 ? D : false;
  const tier = r.q18Input ? r.q18Input.steerTier : 0;
  rows.push([i, hx(S.u), hx(S.du), dir, hx(tier), hx(ins), insKey ? 1 : 0, hx(S.hook)].join('\t'));
}
const out = path.join(__dirname, 'expect', outName);
fs.writeFileSync(out, 'tick\tu\tdu\tdir\tsteerTier\tins\tinsKey\thook\n' + rows.join('\n') + '\n');
console.log('wrote ' + out + ' rows=' + rows.length);
