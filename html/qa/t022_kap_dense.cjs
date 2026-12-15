// T-022 ① kapAt 全圈对齐基准: 在 s∈[-5, TOTAL+5) 的 0.37 m 网格 + 全部 prim 边界 ±1e-9 上，记录 JS 的 kapAt(E, s)，
// 其中 E 是引擎真实构造出的 S.env（R12: smoothM=6, cornerK 校准）。C# 自己重建 E.kap，再逐位比。
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));
let spec = Object.assign({}, Q, { parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42,
  wind_physics: false, fb13: false, q11_duel: true, q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
  q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true, track: 'loopGP', laps: 8, q18_flags: q18f });
spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
const d = new Driver(spec), r = d.run;
const E = r.r11.env, kapAt = M2.q18R11._int.kapAt, T = r.T;
const pts = [];
for (let s = -5; s < T.TOTAL + 5; s += 0.37) pts.push(s);
for (const p of T.prims) for (const b of [p.s0, p.s1]) for (const e of [-1e-9, 0, 1e-9, -0.5, 0.5]) pts.push(b + e);
for (let i = 0; i < E.n; i++) pts.push(i, i + 0.5);
const res = pts.map(s => [s, kapAt(E, s)]);
// 同时导出 E.kap(Float32) 的原始值，供 C# 重建数组后逐元素比
fs.writeFileSync(path.join(__dirname, 'expect', 't022_kap_dense.json'), JSON.stringify({ n: E.n, ds: E.ds, kap: Array.from(E.kap), pts: res }) + '\n');
console.log('dense points', res.length, 'nonzero', res.filter(x => x[1] !== 0).length, 'E.n', E.n, 'T.TOTAL', T.TOTAL);
const nz = Array.from(E.kap).map((v, i) => [i, v]).filter(x => x[1] !== 0);
console.log('E.kap nonzero samples', nz.length, 'first', JSON.stringify(nz[0]), 'last', JSON.stringify(nz[nz.length - 1]));
