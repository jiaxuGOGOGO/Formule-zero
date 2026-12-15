'use strict';
/* T-026 probe (real engine, read-only): in a corner (kapAt != 0) hold A and D together -> dir=0 && ins!=0 (q18_r12.js:90, :93-99 relax branch with ins!=0).
 * Counts, per key sequence, ticks where playerCtl sees Ak&&Dk (so dir==0) and kapAt(c.s) != 0. Start = window 2 (s=norm(210), v=22) unless SS/SV env.
 * Usage: node qa/t026_adscan.cjs   (prints combinations tried + best) */
const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));
const kapAt = M2.q18R11._int.kapAt;
function setup(ss, sv) {
  const spec = M2.q11Duel.applyField(M2.q12Strategy.apply(Object.assign({}, Q, {
    parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42,
    wind_physics: false, fb13: false, q11_duel: true, q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
    track: 'loopGP', laps: 8, q18_flags: q18f }), null));
  const d = new Driver(spec), r = d.run, P = r.player();
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  const sn = r.T.norm(ss), p = r.T.poseAt(sn);
  Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: sv, latV: 0, passes: r.T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
  P.en.E = 0.50 * P.en.cap;
  return { r, P };
}
function run(ss, sv, ev, NT) {
  const { r, P } = setup(ss, sv); const by = {}; for (const e of ev) (by[e.tick] = by[e.tick] || []).push(e);
  let cornerAD = 0, straightAD = 0, vmin = 1e9, outN = 0;
  for (let i = 0; i < NT && !r.end; i++) {
    if (by[i]) for (const e of by[i]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
    const held = r.r11 ? r.r11.held : 0;   // after the advance the player's s differs by one tick; count below uses the post-advance s (what playerCtl sees)
    r.advanceToTick(r.k + 1);
    const S = r.r11, h = S.held, AD = (h & 4) && (h & 8), kap = kapAt(S.env, P.s);
    if (AD) { if (kap) cornerAD++; else straightAD++; }
    vmin = Math.min(vmin, P.v); if (P.out > 0) outN++;
  }
  return { cornerAD, straightAD, vmin: +vmin.toFixed(2), outN, endS: +P.s.toFixed(1) };
}
const hold = (t0, t1, code) => [{ tick: t0, type: 'keydown', code }, { tick: t1, type: 'keyup', code }];
const SS = +process.env.SS || 210, SV = +process.env.SV || 22, NT = +process.env.NT || 600;
const res = []; let n = 0;
for (const wEnd of [60, 100, 140]) for (const aT of [30, 60, 90]) for (const aL of [30, 80, 150]) for (const sOn of [-1, 80, 120]) {
  const ev = [...hold(0, wEnd, 'KeyW'), ...hold(aT, aT + aL, 'ArrowLeft'), ...hold(aT + 5, aT + aL - 5, 'ArrowRight')];
  if (sOn >= 0) ev.push(...hold(sOn, sOn + 60, 'KeyS'));
  ev.sort((a, b) => a.tick - b.tick);
  const o = run(SS, SV, ev, NT); n++; res.push(Object.assign({ wEnd, aT, aL, sOn }, o));
}
res.sort((a, b) => b.cornerAD - a.cornerAD);
console.log('combinations tried: ' + n + ' ; with cornerAD>=10: ' + res.filter(x => x.cornerAD >= 10).length + ' ; start s=' + SS + ' v=' + SV);
for (const x of res.slice(0, 6)) console.log(JSON.stringify(x));
