'use strict';
/* T-025 probe (real engine, read-only): is the "soft tow attraction" branch of q18_r12.js:96 (and the beside branch :97) live in a window?
 * Per tick, recompute exactly what playerCtl computes for `ahead` / `beside` (q18_r12.js:80-82) from r.cars BEFORE the advance
 * (= the state playerCtl sees), print them and the tow constants. Also counts ticks where the tow / beside branch condition holds.
 * Usage: node qa/t025_tow_probe.cjs <inputs.jsonl> <startS> <startV> [T0] [T1]   (T0..T1 = ticks to print; counts are over all 600) */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const [, , inputPath, START_S, START_V, T0s, T1s] = process.argv;
const SS = +START_S, SV = +START_V, T0 = +(T0s || -1), T1 = +(T1s || -1), NT = 600;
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
const Dn = M2.q18R12.rules ? M2.q18R12.rules() : null;   // may not exist; fall back to reading constants from the module
const D = (M2.q18R12 && (M2.q18R12.B ? M2.q18R12.B() : (M2.q18R12.rules || M2.q18R12.params))) || M2.Q18R12;
const sgap = (T, a, b) => { let g = b - a; const L = T.TOTAL; g = ((g % L) + L) % L; return g > L / 2 ? g - L : g; };
let towLive = 0, besideLive = 0, anyOther = 0;
console.log('cars on track: ' + r.cars.length + ' (player id ' + P.id + '); tow consts: towLoM=' + (D && D.towLoM) + ' towHiM=' + (D && D.towHiM) + ' towLatM=' + (D && D.towLatM) + ' besideM=' + (D && D.besideM));
for (let i = 0; i < NT && !r.end; i++) {
  if (byTick[i]) for (const e of byTick[i]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
  // exactly q18_r12.js:79-83 on the pre-advance state
  let ahead = null, beside = null; const c = P;
  for (const o of r.cars) { if (o === c || o.pit || o.crash) continue; const g = sgap(r.T, c.s, o.s);
    if (Math.abs(g) < (D && D.besideM) && Math.abs(o.lat - c.lat) < 3.2 && (!beside || Math.abs(g) < Math.abs(beside.g))) beside = { o, g };
    if (g > 0 && g < 60 && (!ahead || g < ahead.g)) ahead = { o, g }; }
  const tow = !!(ahead && ahead.g >= D.towLoM && ahead.g <= D.towHiM && Math.abs(ahead.o.lat - c.lat) < D.towLatM);
  if (tow) towLive++; if (beside) besideLive++;
  if (i >= T0 && i <= T1) console.log('tick ' + i + ' s=' + c.s.toFixed(2) + ' ahead=' + (ahead ? 'g=' + ahead.g.toFixed(2) + ' lat=' + ahead.o.lat.toFixed(3) + ' id=' + ahead.o.id : 'null') + ' beside=' + (beside ? 'g=' + beside.g.toFixed(2) : 'null') + ' towCond=' + tow);
  r.advanceToTick(r.k + 1);
}
console.log('ticks where tow condition (q18_r12.js:96) held: ' + towLive + ' / ' + NT + '; ticks with a beside car (:97): ' + besideLive + ' / ' + NT);
