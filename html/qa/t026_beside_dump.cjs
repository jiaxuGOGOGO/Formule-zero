'use strict';
/* T-026: export the OTHER cars of the field as an environment input for q18_r12.js:79-83 / :97 (the `beside` branch).
 * Sampling instant = the moment playerCtl runs (S.hook is written, q18_r12.js:104), exactly as t025_tow_dump.cjs: c.s / c.lat and the other cars'
 * s / lat / latV are the values playerCtl itself reads (playerCtl sees the state AFTER this tick's integration, t025_ins_probe.cjs).
 * Only the real engine is read; no C# output is used. The C# side gets ONLY the rivals' (s, lat, latV) and does the selection itself:
 *     g = sgap(c.s, o.s);  beside <=> |g| < besideM && |o.lat - c.lat| < 3.2, nearest |g| wins  (c.s / c.lat are C#'s own state).
 * Rivals that are pit / crashed are not exported (q18_r12.js:80 skips them), so `n` counts only live candidates.
 * For verification ONLY (never an input to C#): `jsId` = id of the beside car the real engine chose, `jsG` = its g (hex), '' / 0 if none.
 * Output expect/<out>.json : [{tick, n, cars:[{id, s, lat, latV}], jsId, jsG}]  numbers are 16-digit hex of the IEEE-754 double.
 * Usage: node qa/t026_beside_dump.cjs <inputs.jsonl> <startS> <startV> <out.json> */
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
const D = M2.Q18R12;
const sgap = (T, a, b) => { let g = b - a; const L = T.TOTAL; g = ((g % L) + L) % L; return g > L / 2 ? g - L : g; };   // same helper as q18_r12.js
const S = r.r11; let hv = S.hook, cur = null;
Object.defineProperty(S, 'hook', { configurable: true, enumerable: true, get() { return hv; }, set(x) {
  if (cur === null) {
    const c = P, cars = []; let beside = null;
    for (const o of r.cars) { if (o === c || o.pit || o.crash) continue;
      cars.push({ id: String(o.id), s: hx(o.s), lat: hx(o.lat), latV: hx(o.latV || 0) });
      const g = sgap(r.T, c.s, o.s);   // q18_r12.js:80-81, verbatim
      if (Math.abs(g) < D.besideM && Math.abs(o.lat - c.lat) < 3.2 && (!beside || Math.abs(g) < Math.abs(beside.g))) beside = { o, g }; }
    cur = { n: cars.length, cars, jsId: beside ? String(beside.o.id) : '', jsG: hx(beside ? beside.g : 0) };
  }
  hv = x; } });
const rows = [];
for (let i = 0; i < NT && !r.end; i++) {
  cur = null;
  if (byTick[i]) for (const e of byTick[i]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
  r.advanceToTick(r.k + 1);
  rows.push(Object.assign({ tick: i }, cur || { n: 0, cars: [], jsId: '', jsG: hx(0), note: 'playerCtl did not run' }));
}
const out = path.join(__dirname, 'expect', outName);
fs.writeFileSync(out, JSON.stringify(rows) + '\n');
console.log('wrote ' + out + ' rows=' + rows.length + ' ticks with a beside car (JS)=' + rows.filter(x => x.jsId).length + ' ticks without playerCtl=' + rows.filter(x => x.note).length);
