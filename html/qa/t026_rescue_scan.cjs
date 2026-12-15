'use strict';
/* T-026 probe (real engine, read-only): can a key sequence fire the R13 rescue brake (q18_r12.js:137-152: rescueEnabled && !Sk && v>rescueVMin &&
 * away && unsafe && tte<=rescueS)?  Counts ticks with r11.rescueOn and the final rescueN, plus ol>0 / wallN / out for context.
 * Start points = windows 2,3,4 + a few corner entries; W held, then one long steering hold into the outside of a corner (keys AD), optional S.
 * Usage: node qa/t026_rescue_scan.cjs     prints the number of combinations tried and the best ones */
const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));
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
  let on = 0, olPos = 0, outN = 0, cushion = 0;
  { const proto = Object.getPrototypeOf(r), oc = proto._cushion; proto._cushion = function () { const v0 = P.v; const x = oc.apply(this, arguments); if (P.v !== v0) cushion++; return x; }; r.__rest = () => { proto._cushion = oc; }; }
  for (let i = 0; i < NT && !r.end; i++) {
    if (by[i]) for (const e of by[i]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
    r.advanceToTick(r.k + 1);
    const S = r.r11; if (S.rescueOn) on++; if (S.ol > 0) olPos++; if (P.out > 0) outN++;
  }
  r.__rest(); const S = r.r11;
  return { rescueOnTicks: on, rescueN: S.rescueN || 0, olPos, outN, wallN: S.wallN, cushion };
}
const hold = (t0, t1, code) => [{ tick: t0, type: 'keydown', code }, { tick: t1, type: 'keyup', code }];
const starts = [[210, 22], [210, 30], [200, 30], [405, 25], [405, 35], [447, 25], [150, 30], [330, 28], [600, 30]];
const res = []; let n = 0;
for (const [SS, SV] of starts) for (const wEnd of [200, 600]) for (const sd of ['ArrowLeft', 'ArrowRight']) for (const sa of [20, 60, 100]) for (const sl of [60, 150, 300]) for (const sOn of [-1, 150]) {
  const ev = [...hold(0, wEnd, 'KeyW'), ...hold(sa, sa + sl, sd)]; if (sOn >= 0) ev.push(...hold(sOn, sOn + 40, 'KeyS')); ev.sort((a, b) => a.tick - b.tick);
  const o = run(SS, SV, ev, 600); n++; res.push(Object.assign({ SS, SV, wEnd, sd, sa, sl, sOn }, o));
}
res.sort((a, b) => b.rescueOnTicks - a.rescueOnTicks || b.outN - a.outN);
console.log('combinations tried: ' + n + ' ; with rescueOn>0: ' + res.filter(x => x.rescueOnTicks > 0).length + ' ; with rescueN>0: ' + res.filter(x => x.rescueN > 0).length + ' ; with out>0: ' + res.filter(x => x.outN > 0).length + ' ; with wallN>0: ' + res.filter(x => x.wallN > 0).length);
for (const x of res.slice(0, 5)) console.log(JSON.stringify(x));
fs.writeFileSync(path.join(__dirname, 't026_rescue_scan_out.json'), JSON.stringify({ n, top: res.slice(0, 30) }) + '\n');
