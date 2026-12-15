'use strict';
/* T-026 probe (real engine, read-only, writes nothing): can a key sequence put the player beside another car (q18_r12.js:81)?
 * Scene = T-004 window-1 scene (s=norm(15), v=0, all cars of the field, 12 warm-up ticks), same as t004_export.cjs / t025_tow_probe.cjs.
 * Per tick it recomputes exactly what playerCtl sees (q18_r12.js:80-81) from r.cars BEFORE the advance:
 *   beside <=> exists o != player, !pit, !crash : |sgap| < besideM(4.5)  &&  |o.lat - c.lat| < 3.2
 * Usage:
 *   node qa/t026_scan.cjs layout                       -> print the start layout (s, lat, v of every car)
 *   node qa/t026_scan.cjs run <inputs.jsonl> [T0 T1]   -> count beside ticks for one key file (print ticks T0..T1)
 *   node qa/t026_scan.cjs scan                         -> parametrised sweep, prints the number of combinations tried and the best ones */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));
const D = M2.Q18R12;
const sgap = (T, a, b) => { let g = b - a; const L = T.TOTAL; g = ((g % L) + L) % L; return g > L / 2 ? g - L : g; };

function setup(startS, startV) {
  const spec = M2.q11Duel.applyField(M2.q12Strategy.apply(Object.assign({}, Q, {
    parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42,
    wind_physics: false, fb13: false, q11_duel: true, q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
    track: 'loopGP', laps: 8, q18_flags: q18f }), null));
  const d = new Driver(spec), r = d.run, P = r.player();
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  const sn = r.T.norm(startS), p = r.T.poseAt(sn);
  Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: startV, latV: 0, passes: r.T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
  P.en.E = 0.50 * P.en.cap;
  return { r, P };
}

function besideOf(r, c) {
  let beside = null;
  for (const o of r.cars) { if (o === c || o.pit || o.crash) continue; const g = sgap(r.T, c.s, o.s);
    if (Math.abs(g) < D.besideM && Math.abs(o.lat - c.lat) < 3.2 && (!beside || Math.abs(g) < Math.abs(beside.g))) beside = { o, g }; }
  return beside;
}

// run NT ticks with `events` (array of {tick,type,code}); returns stats. verbose range prints.
function run(startS, startV, events, NT, T0, T1) {
  const { r, P } = setup(startS, startV);
  let cushionN = 0; { const proto = Object.getPrototypeOf(r), oc = proto._cushion; proto._cushion = function () { const v0 = P.v; const rv = oc.apply(this, arguments); if (P.v !== v0) cushionN++; return rv; }; r.__restore = () => { proto._cushion = oc; }; }
  const byTick = {}; for (const e of events) (byTick[e.tick] = byTick[e.tick] || []).push(e);
  let sdPos = 0, sdNeg = 0, clipN = 0, besideN = 0, firstBeside = -1, maxRun = 0, curRun = 0, minAbsDlat = 1e9, minAbsDs = 1e9, kerbOrOut = 0;
  const per = [];
  for (let i = 0; i < NT && !r.end; i++) {
    if (byTick[i]) for (const e of byTick[i]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
    const b = besideOf(r, P);
    if (b) { besideN++; if (P.lat >= b.o.lat) sdPos++; else sdNeg++; if (Math.abs(b.o.latV || 0) > 4) clipN++; if (firstBeside < 0) firstBeside = i; curRun++; maxRun = Math.max(maxRun, curRun); } else curRun = 0;
    for (const o of r.cars) { if (o === P || o.pit || o.crash) continue; const g = sgap(r.T, P.s, o.s); if (Math.abs(g) < 4.5) { minAbsDlat = Math.min(minAbsDlat, Math.abs(o.lat - P.lat)); } minAbsDs = Math.min(minAbsDs, Math.abs(g)); }
    if (i >= T0 && i <= T1) {
      const row = r.cars.filter(o => o !== P && !o.pit && !o.crash).map(o => 'id' + o.id + ':ds=' + sgap(r.T, P.s, o.s).toFixed(2) + ',dl=' + (o.lat - P.lat).toFixed(2) + ',v=' + o.v.toFixed(1)).join(' | ');
      console.log('tick ' + i + ' P: s=' + P.s.toFixed(2) + ' lat=' + P.lat.toFixed(2) + ' v=' + P.v.toFixed(2) + ' beside=' + (b ? 'id' + b.o.id + ' g=' + b.g.toFixed(2) : '-') + '  ' + row);
    }
    r.advanceToTick(r.k + 1);
  }
  r.__restore(); return { cushionN, sdPos, sdNeg, clipN, besideN, firstBeside, maxRun, minAbsDlat, minAbsDs, endS: P.s, endV: P.v, cars: r.cars.length };
}

const mode = process.argv[2];
if (mode === 'layout') {
  const { r, P } = setup(15, 0);
  console.log('cars=' + r.cars.length + ' player id=' + P.id + ' T.TOTAL=' + r.T.TOTAL + ' T.HW=' + r.T.HW + ' half=' + M2.CAR_BODY.width / 2 + ' besideM=' + D.besideM + ' besideGapM=' + D.besideGapM + ' besidePredS=' + D.besidePredS);
  for (const o of r.cars) console.log((o === P ? 'PLAYER ' : '       ') + 'id=' + o.id + ' s=' + o.s.toFixed(3) + ' ds=' + sgap(r.T, P.s, o.s).toFixed(3) + ' lat=' + o.lat.toFixed(3) + ' latV=' + (o.latV || 0).toFixed(3) + ' v=' + o.v.toFixed(2) + ' pit=' + !!o.pit);
} else if (mode === 'run') {
  const ev = fs.readFileSync(path.resolve(process.argv[3]), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const res = run(+process.env.SS || 15, +process.env.SV || 0, ev, +process.env.NT || 600, +(process.argv[4] || -1), +(process.argv[5] || -1));
  console.log(JSON.stringify(res));
} else if (mode === 'scan') {
  // Parametrised sweep (the engine is the oracle). Each combo = one full 600-tick run on the T-004 scene.
  const results = []; let n = 0;
  const startSs = (process.env.SSS || '15').split(',').map(Number), startVs = (process.env.SVS || '0').split(',').map(Number);
  const NT = +process.env.NT || 600;
  const hold = (t0, t1, code) => [{ tick: t0, type: 'keydown', code }, { tick: t1, type: 'keyup', code }];
  const wGo = [10, 30, 60, 120, 200], wLen = [40, 100, 400], steerDir = ['ArrowLeft', 'ArrowRight'], steerAt = [0, 30, 60, 100, 150, 250], steerLen = [10, 30, 90], brakeAt = [-1, 150, 300];
  for (const SS of startSs) for (const SV of startVs) for (const g of wGo) for (const w of wLen) for (const sd of steerDir) for (const sa of steerAt) for (const sl of steerLen) for (const ba of brakeAt) {
    const ev = [...hold(0, g + w, 'KeyW'), ...hold(sa, sa + sl, sd)];
    if (ba >= 0) ev.push(...hold(ba, ba + 60, 'KeyS'));
    ev.sort((a, b) => a.tick - b.tick);
    const res = run(SS, SV, ev, NT, -1, -1); n++;
    results.push({ SS, SV, g, w, sd, sa, sl, ba, besideN: res.besideN, first: res.firstBeside, minDl: +res.minAbsDlat.toFixed(2), minDs: +res.minAbsDs.toFixed(2) });
  }
  results.sort((a, b) => b.besideN - a.besideN || a.minDl - b.minDl);
  console.log('combinations tried: ' + n + ' ; with beside>0: ' + results.filter(x => x.besideN > 0).length + ' ; beside>=10: ' + results.filter(x => x.besideN >= 10).length);
  for (const x of results.slice(0, 8)) console.log(JSON.stringify(x));
  fs.writeFileSync(path.join(__dirname, 't026_scan_out.json'), JSON.stringify({ n, top: results.slice(0, 40) }) + '\n');
} else if (mode === 'scan2') {
  // Second sweep: W held all the way, two steering taps (first then second), looking for BOTH sd signs inside one run.
  const hold = (t0, t1, code) => [{ tick: t0, type: 'keydown', code }, { tick: t1, type: 'keyup', code }];
  const out = []; let n = 0;
  for (const d1 of ['ArrowRight', 'ArrowLeft']) for (const a of [40, 60, 100]) for (const l1 of [10, 30]) for (const d2 of ['ArrowRight', 'ArrowLeft']) for (const b of [200, 280, 360, 440, 500, 520]) for (const l2 of [10, 30, 60]) {
    const ev = [{ tick: 0, type: 'keydown', code: 'KeyW' }, ...hold(a, a + l1, d1), ...hold(b, b + l2, d2)].sort((x, y) => x.tick - y.tick);
    const res = run(15, 0, ev, 600, -1, -1); n++;
    out.push({ d1, a, l1, d2, b, l2, cushion: res.cushionN, besideN: res.besideN, sdPos: res.sdPos, sdNeg: res.sdNeg, clip: res.clipN, first: res.firstBeside });
  }
  console.log('combinations tried: ' + n + ' ; beside>0: ' + out.filter(x => x.besideN > 0).length + ' ; with BOTH sd signs >=3 ticks: ' + out.filter(x => x.sdPos >= 3 && x.sdNeg >= 3).length + ' ; with sdNeg>0: ' + out.filter(x => x.sdNeg > 0).length + ' ; with clip>0: ' + out.filter(x => x.clip > 0).length + ' ; beside>=10 AND cushion==0: ' + out.filter(x => x.besideN >= 10 && x.cushion === 0).length + ' ; cushion>0: ' + out.filter(x => x.cushion > 0).length);
  out.sort((x, y) => (y.besideN >= 10 && y.cushion === 0) - (x.besideN >= 10 && x.cushion === 0) || Math.min(y.sdPos, y.sdNeg) - Math.min(x.sdPos, x.sdNeg) || y.besideN - x.besideN);
  for (const x of out.slice(0, 6)) console.log(JSON.stringify(x));
  fs.writeFileSync(path.join(__dirname, 't026_scan2_out.json'), JSON.stringify({ n, top: out.slice(0, 40) }) + '\n');
} else console.log('usage: layout | run <file> [T0 T1] | scan | scan2');
