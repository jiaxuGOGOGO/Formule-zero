/* Q18 R7 p0 probe: one natural race, scripted Surge. Diagnostic only (no assertions except strict replay is reported).
 *   node qa/r7_probe_p0.cjs <mode: off|p0|p1|p2|full> <driver> <seconds> <surge 0|1> [weather] [seed] */
'use strict';
const { Driver, M2 } = require('../tests/driver');
const plan = require('./q17/plan.json');
const [mode = 'p0', driver = 'D2', secsA = '150', surgeA = '1', weather = '', seedA = '8'] = process.argv.slice(2);
const secs = +secsA, useSurge = surgeA === '1';
const spec = Object.assign({}, plan.baseSpec, { driver, seed: +seedA, q12_route: 'SH', parts: Object.assign({}, plan.baseSpec.parts, { tyre: 'T1' }),
  q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a' }, mode !== 'off' ? { q18_r7: mode } : {}, weather ? { weather } : {});
const d = new Driver(spec), r = d.run, P = r.player();
const f = (x, n = 3) => x == null || !Number.isFinite(x) ? null : +x.toFixed(n);
const key = code => { r.handle({ kind: 'key', type: 'keydown', code, repeat: false, t_req: r.t }); r.handle({ kind: 'key', type: 'keyup', code, repeat: false, t_req: r.t }); };
const drain = {};   // rival -> {t0 liveS start when C>=0.98, done}
const drains = [];
let surgeToggles = 0, wMax = 0;
for (let k = 0; k < 120 * secs; k++) {
  r.advanceToTick(r.k + 1);
  if (r.phase !== 'RUNNING') continue;
  if (r.wxNow) wMax = Math.max(wMax, r.wxNow.W || 0);
  const S = M2.q18R7.state(r); if (!S) continue;
  if (useSurge && !r.calm() && r.k % 6 === 0) {
    const tau = S.cars[P.id].tau, want = tau != null && tau < 1.6;
    if (want !== S.surge) { key('KeyB'); surgeToggles++; }
  }
  if (S.surgeLive && S.targetId) {
    const id = S.targetId, C = S.cars[id].C, tau = S.cars[P.id].tau, D = drain[id] || (drain[id] = { liveS: 0, tauSum: 0, n: 0, C0: C, open: C >= 0.9 });
    if (D.open) { D.liveS += 1 / 120; D.tauSum += tau; D.n++; if (C < 0.35) { drains.push({ rival: id, C0: f(D.C0), surgeLiveS: f(D.liveS, 2), meanTauS: f(D.tauSum / D.n, 2), atT: f(r.t, 2) }); D.open = false; } }
  }
  for (const id of Object.keys(drain)) if (!drain[id].open && S.cars[id].C >= 0.9) delete drain[id];
}
const ev = t => r.log.events.filter(e => e.type === t), S = M2.q18R7.state(r);
const rec = M2.replay.runRecord(r), v = M2.replay.verify(M2.replay.sessionLog([rec], { session_id: 'r7_probe', session_events: [], env: { node: process.version } }));
const contacts = ev('contact'), count = a => a.reduce((o, x) => (o[x] = (o[x] || 0) + 1, o), {});
const out = { mode, driver, secs, useSurge, weather: weather || 'dry', seed: +seedA, waterMax: f(wMax),
  replayPass: v.pass, traceMaxAbs: v.runs[0].cmp.trace.max_abs,
  player: { lap: r.lapOf(P), dist: f(P.dist, 1), wear: f(P.wear, 4), pos: r.standings().find(x => x.id === P.id).pos, lapTimes: (P.lapTimes || []).map(x => f(typeof x === 'number' ? x : x && x.t, 2)), pits: P.pits.length },
  field: r.cars.map(c => ({ id: c.id, dist: f(c.dist, 1), wear: f(c.wear, 3), pits: c.pits.length })),
  contacts: { total: contacts.length, withPlayer: contacts.filter(e => e.a === P.id || e.b === P.id).length, tiers: count(contacts.map(e => e.tier)) },
  overtakes: (r.overtakes || []).length, surgeToggles,
  r6Plans: count(ev('q18r6_opponent_plan').map(e => e.opponentPlan + '/' + e.reason)),
  r7: S && { stats: S.stats,
    zonesS: Object.fromEntries(Object.entries(S.cars).map(([id, c]) => [id, { clean: f(c.zt.clean / 120, 1), tow: f(c.zt.tow / 120, 1), turb: f(c.zt.turb / 120, 1), towMax: f(c.towMax), hMax: f(c.hMax), Cmin: f(c.Cmin) }])),
    playerExtraWearRatio: f(S.cars[P.id].wearExtra / Math.max(1e-12, S.cars[P.id].wearBase), 5), maxExtraWearRatioAnyCar: f(Math.max(...Object.values(S.cars).map(c => c.wearExtra / Math.max(1e-12, c.wearBase))), 5),
    drains,
    tele: ev('q18r7_tele').map(e => ({ t: f(e.t, 2), car: e.car, type: e.tele, corner: e.cornerId, C: f(e.C), heat: f(e.heat), dCorner: f(e.dCorner, 1), v: f(e.v, 2), leadEstS: f(e.leadEstS, 2), cover: e.coverLine ? e.coverLine.line : null })),
    peaks: ev('q18r7_peak').map(e => ({ t: f(e.t, 2), car: e.car, type: e.tele, corner: e.cornerId, leadS: f(e.leadS, 2), dCorner: f(e.dCorner, 1), aLon: f(e.aLon, 2), slip: f(e.slip), v: f(e.v, 2) })),
    teleEnd: ev('q18r7_tele_end').map(e => ({ car: e.car, type: e.tele, corner: e.cornerId, reason: e.reason, peak: e.peakT != null, maxDecel: f(e.maxDecel, 2), maxSlip: f(e.maxSlip), maxOffLine: f(e.maxOffLine, 2) })) } };
console.log(JSON.stringify(out, null, 1));
