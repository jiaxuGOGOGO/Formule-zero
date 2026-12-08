/* Q18 R9 flying-lap probe (sandbox, ~3 s). The player car (driver pilot, real pace) runs one flying lap of loopB with the
 * other cars parked far away on track. Prints lap time and, per track piece, entry / min / max speed, lateral range and
 * the share of the piece spent on the brake (an unexplained brake on a straight or in T2 shows up here).
 *   node qa/r9_lap.cjs [--mode=r9|r8|off] [--pace=std|save|push] [--tyre=T1] [--wear=0.5]
 */
'use strict';
const { Driver, M2 } = require('../tests/driver'), plan = require('./q17/plan.json');
const H = M2.TIME.h_s, args = process.argv.slice(2), opt = (k, d) => { const a = args.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : d; };
const MODE = opt('mode', 'r10'), APEX = args.includes('--apex'), f = (x, n = 1) => x == null || !Number.isFinite(x) ? null : +x.toFixed(n);
function mk() {
  const sp = Object.assign({}, plan.baseSpec, { driver: 'D2', seed: 8, q12_route: 'SH', q11_duel: true, parts: Object.assign({}, plan.baseSpec.parts, { tyre: opt('tyre', 'T1') }),
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', ai_ids: ['AI-1', 'AI-4'] },
    MODE === 'off' ? {} : MODE === 'r8' ? { q18_r7: 'full', q18_r8: true } : MODE === 'r10' ? { q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true } : MODE === 'r9' ? { q18_r7: 'full', q18_r8: true, q18_r9: true } : { q18_r7: MODE });
  const r = new Driver(sp).run;
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  if (r.calm()) r.kGo -= Math.round((M2.PACK.calm_s + 1) / H);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  return r;
}
const r = mk(), T = r.T, P = r.player();
const place = (c, s, v) => { const sn = T.norm(s), p = T.poseAt(sn), N = T.gates.length;
  Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL + sn, lat: 0, v, latV: 0, passes: N + Math.max(1, T.gates.filter(g => g.s <= sn).length), x: p.x, y: p.y, th: p.th, spin: 0, out: 0 }); };
place(P, 60, 17);
r.cars.filter(c => c !== P).forEach((c, i) => place(c, 60 + 140 * (i + 1), 15));
if (opt('wear')) P.wear = +opt('wear');
const pace = opt('pace'); if (pace && P.agent) { P.agent.pace = pace; r._agentParams(P); }
const pieces = T.prims.map(p => ({ id: p.id, s0: p.s0, s1: p.s0 + p.length, R: p.R || null, n: 0, vin: null, vmin: Infinity, vmax: 0, latMin: 9, latMax: -9, brk: 0, sMin: null }));
const pieceOf = s => pieces.find(p => s >= p.s0 && s < p.s1) || pieces[pieces.length - 1];
let lapT0 = null, lapT = null, prevS = P.s, laps = 0, vTop = 0, maxDecel = 0;
let lastApex=null, hits=0; const send=(type,code)=>r.handle({kind:'key',type,code,repeat:false,t_req:r.t});
for (let i = 0; i < 70 / H && laps < 2; i++) {
  r.advanceToTick(r.k + 1); if (r.phase !== 'RUNNING') break;
  const S7 = r.q11 && r.q11.r7; if (APEX && S7 && S7.r10 && S7.r10.apex && !S7.r10.apex.hit && lastApex !== S7.r10.apex.t0) { lastApex = S7.r10.apex.t0; send('keydown','KeyE'); send('keyup','KeyE'); hits++; }
  if (prevS > T.TOTAL - 20 && P.s < 20) {}
  const crossed = T.fwd(prevS, 60) < T.fwd(prevS, P.s) && T.fwd(prevS, P.s) < 30;   // passed s = 60 this tick
  if (crossed) { if (lapT0 == null) lapT0 = r.t; else { lapT = r.t - lapT0; laps = 2; break; } }
  prevS = P.s;
  if (lapT0 == null) continue;
  const p = pieceOf(P.s); p.n++;
  if (p.vin == null) p.vin = P.v;
  if (P.v < p.vmin) { p.vmin = P.v; p.sMin = P.s - p.s0; }
  p.vmax = Math.max(p.vmax, P.v); p.latMin = Math.min(p.latMin, P.lat); p.latMax = Math.max(p.latMax, P.lat);
  if (P.ctrl && P.ctrl.pedal === 'brake') p.brk++;
  vTop = Math.max(vTop, P.v); maxDecel = Math.max(maxDecel, -(P.aLon || 0));
}
console.log('r9_lap mode=' + MODE + ' pace=' + (P.q13Tyre ? P.q13Tyre.pace : P.agent && P.agent.pace) + ' tyre=' + P.tyre + ' wear0=' + (opt('wear') || 0) + ' build=' + (M2.BUILD && M2.BUILD.id));
console.log('LAP ' + f(lapT, 2) + ' s   apexE ' + (typeof hits==='number'?hits:0) + ' E ' + (P.en?(P.en.E/P.en.cap).toFixed(2):'-') + '  ' + ' s   vTop ' + f(vTop) + ' m/s   P.v_rev ' + f(P.P.v_rev) + '  df ' + P.P.downforce_k + '  wear ' + f(P.wear, 3) + '  off-track ' + (P.out || 0));
for (const p of pieces) console.log('  ' + (p.id + (p.R ? ' R' + p.R : '')).padEnd(8) + ' vin ' + String(f(p.vin)).padEnd(5) + ' vmin ' + String(f(p.vmin)).padEnd(5) + '@' + String(f(p.sMin, 0)).padEnd(4) + ' vmax ' + String(f(p.vmax)).padEnd(5) +
  ' lat ' + f(p.latMin, 2) + '..' + f(p.latMax, 2) + '  brake ' + Math.round(100 * p.brk / Math.max(1, p.n)) + '%');
