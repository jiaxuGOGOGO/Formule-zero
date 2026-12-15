'use strict';
/* T-026 第 2 条：R12 控制器分支矩阵（分支 x 窗口），每个格子都是从真引擎导出的数据里数出来的，不手填。
 * 数据源（全部是真引擎导出，不用 C# 输出做判据）：
 *   expect/t025_r12trace_win<N>.jsonl   每 tick 的 ol / olT / hook / u / du / guard / late / risk / wallN / rescueN / rescueOn / ...（hex）
 *   expect/t026_beside_win<N>.json      每 tick 旁车 s/lat/latV 与真引擎选出的 beside 车
 *   expect/t025_tow_win<N>.json         每 tick 的 ahead（tow 的环境量）
 *   expect/t025_js_ctl7_win<N>.tsv      七量：u du dir steerTier ins insKey hook
 * 用法：node qa/t026_matrix.cjs [--md]    --md 输出 markdown 表；不带则输出 JSON。 */
const fs = require('fs'), path = require('path');
const EX = path.join(__dirname, 'expect');
const W = [1, 2, 3, 4, 5, 6, 7];
const INPUT = { 1: 't004_input.jsonl', 2: 't023_input.jsonl', 3: 't024_input.jsonl', 4: 't025_input.jsonl', 5: 't025w5_input.jsonl', 6: 't026w6_input.jsonl', 7: 't026w7_input.jsonl' };
// held A/D per tick rebuilt from the key file (tick N event applies before the (N+1)-th advance, same as every probe here)
const heldAD = w => { const ev = fs.readFileSync(path.join(__dirname, INPUT[w]), 'utf8').split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l)); let A = 0, D = 0; const by = {}; for (const e of ev) (by[e.tick] = by[e.tick] || []).push(e); const out = []; for (let t = 0; t < 600; t++) { for (const e of by[t] || []) { const dn = e.type === 'keydown' ? 1 : 0; if (e.code === 'ArrowLeft') A = dn; if (e.code === 'ArrowRight') D = dn; } out.push([A, D]); } return out; };
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
const dbl = h => { u64[0] = BigInt('0x' + h); return f64[0]; };
const rd = f => fs.readFileSync(path.join(EX, f), 'utf8').trim().split(/\r?\n/);
const out = {};
for (const w of W) {
  const tr = rd('t025_r12trace_win' + w + '.jsonl').map(l => JSON.parse(l));
  const bs = JSON.parse(rd('t026_beside_win' + w + '.json').join(''));
  const tw = JSON.parse(rd('t025_tow_win' + w + '.json').join(''));
  const c7 = rd('t025_js_ctl7_win' + w + '.tsv').slice(1).map(l => l.split('\t'));
  const T = tr.filter(r => r.tick >= 6);               // playerCtl runs from tick 6
  const v = h => dbl(h);
  const R = {};
  R['ticks(playerCtl)'] = c7.length;
  // ---- beside（q18_r12.js:81, :97）
  const bsT = bs.filter(r => r.jsId);
  R['beside 选中旁车（|g|<besideM 且 |dlat|<3.2）'] = bsT.length;
  const clat = {}; for (const r of tr) clat[r.tick] = r.clat !== undefined ? v(r.clat) : null;
  let sdPos = 0, sdNeg = 0, clip = 0, multi = 0, sdNA = 0;
  for (const r of bsT) { const o = r.cars.find(x => x.id === r.jsId); const cl = clat[r.tick]; if (cl == null) { sdNA++; continue; }
    if (cl >= v(o.lat)) sdPos++; else sdNeg++; if (Math.abs(v(o.latV)) > 4) clip++;
    }
  R['  sd=+1（玩家在旁车左侧或同位，lim=oL+(2half+gap)，tgt=max）'] = sdPos;
  R['  sd=-1（玩家在旁车右侧，tgt=min）'] = sdNeg;
  R['  旁车 |latV|>4（clamp 生效）'] = clip;
  R['  beside 且 dir==0（:97 在松弛分支内才执行）'] = bsT.filter(r => { const row = c7.find(x => +x[0] === r.tick); return row && +row[3] === 0; }).length;
  // ---- tow（:96）
  R['tow 条件成立（ins==0 且 ahead 在 [towLoM,towHiM] 且 |dlat|<towLatM）'] = tw.filter((r, i) => { if (!r.has) return false; const g = dbl(r.g), cl = clat[r.tick], al = dbl(r.lat), ins = c7.find(x => +x[0] === r.tick); return ins && dbl(ins[5]) === 0 && g >= 10 && g <= 50 && cl != null && Math.abs(al - cl) < 1.6; }).length;
  // ---- hook / dir / tier（七量）
  const col = (i) => c7.map(r => r[i]);
  R['dir=0（A/D 都松或都按，松弛分支 :93-99）'] = c7.filter(r => +r[3] === 0).length;
  R['dir=+1（A, tiered :100）'] = c7.filter(r => +r[3] === 1).length;
  R['dir=-1（D, tiered :100）'] = c7.filter(r => +r[3] === -1).length;
  const tier = x => dbl(x[4]);
  R['steerTier=0.45'] = c7.filter(r => +r[3] !== 0 && tier(r) === 0.45).length;
  R['steerTier=0.72'] = c7.filter(r => +r[3] !== 0 && tier(r) === 0.72).length;
  R['steerTier=1'] = c7.filter(r => +r[3] !== 0 && tier(r) === 1).length;
  const AD = heldAD(w);
  R['A 与 D 同时按住（直道+弯内）'] = c7.filter(r => AD[+r[0]][0] && AD[+r[0]][1]).length;
  R['A 与 D 同时按住 且 ins≠0（弯内，规格第 1 条）'] = c7.filter(r => AD[+r[0]][0] && AD[+r[0]][1] && dbl(r[5]) !== 0).length;
  R['A 与 D 同时按住 且 ins==0（直道）'] = c7.filter(r => AD[+r[0]][0] && AD[+r[0]][1] && dbl(r[5]) === 0).length;
  R['ins≠0 且 dir=0（弯内松弛分支）'] = c7.filter(r => dbl(r[5]) !== 0 && +r[3] === 0).length;
  R['ins<0（右弯）'] = c7.filter(r => dbl(r[5]) < 0).length;
  R['ins>0（左弯）'] = c7.filter(r => dbl(r[5]) > 0).length;
  R['insKey（内侧键按住）'] = c7.filter(r => +r[6] === 1).length;
  R['hook=1（:104）'] = c7.filter(r => dbl(r[7]) !== 0).length;
  // ---- ol / risk / wall / rescue / guard / late（trace）
  R['ol>0'] = T.filter(r => v(r.ol) > 0).length;
  R['ol>=0.5（understeer 事件进入）'] = T.filter(r => v(r.ol) >= 0.5).length;
  let enter = 0, exit = 0; { let prev = 0; for (const r of T) { const o = v(r.ol); if (o >= 0.5 && prev < 0.5) enter++; if (o < 0.5 && prev >= 0.5) exit++; prev = o; } }
  R['ol 进入事件（越过 0.5 向上）'] = enter; R['ol 退出事件（越过 0.5 向下）'] = exit;
  R['r11Lock>0'] = T.filter(r => v(r.r11Lock) > 0).length;
  R['r12Scrub>0'] = T.filter(r => v(r.r12Scrub) > 0).length;
  R['risk>=1'] = T.filter(r => v(r.risk) >= 1).length;
  R['guard（快弯保护）'] = T.filter(r => v(r.guard) !== 0).length;
  R['late（S.late：晚刹提示）'] = T.filter(r => v(r.late) !== 0).length;
  R['wallN 增加（soft wall 触发）'] = (() => { let n = 0, p = 0; for (const r of T) { const x = v(r.wallN); if (x > p) n += x - p; p = x; } return n; })();
  R['rescueOn（R13 rescue 制动）'] = T.filter(r => v(r.rescueOn) !== 0).length;
  R['rescueN（rescue 进入次数）'] = T.length ? v(T[T.length - 1].rescueN) : 0;
  out[w] = R;
}
if (process.argv.includes('--md')) {
  const keys = Object.keys(out[1]);
  console.log('| 分支 | ' + W.map(w => '窗口' + w).join(' | ') + ' | 覆盖 |');
  console.log('|---|' + W.map(() => '---:').join('|') + '|---|');
  for (const k of keys) { const vals = W.map(w => out[w][k]); const tot = vals.slice(1).reduce((a, b) => a + b, 0) + (k === 'ticks(playerCtl)' ? 0 : 0);
    const cov = k === 'ticks(playerCtl)' ? '' : (Math.max(...vals) >= 1 ? '有' : '**无**'); console.log('| ' + k.replace(/\|/g, '/') + ' | ' + vals.join(' | ') + ' | ' + cov + ' |'); }
} else console.log(JSON.stringify(out, null, 1));
