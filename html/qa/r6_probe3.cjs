/* Diagnostic only (not shipped): how many options does a natural defense window offer, tick by tick? node qa/r6_probe3.cjs <mode> <driver> <seed> <seconds> */
'use strict';
const { Driver, M2 } = require('../tests/driver');
const plan = require('./q17/plan.json');
const H = M2.TIME.h_s, r2 = x => (Number.isFinite(x) ? +x.toFixed(2) : x);
const [mode, driver, seed, seconds] = [process.argv[2] || 'p2a', process.argv[3] || 'D2', +(process.argv[4] || 8), +(process.argv[5] || 90)];
const spec = Object.assign({}, plan.baseSpec, { driver, seed, q12_route: 'SH', parts: Object.assign({}, plan.baseSpec.parts, { tyre: 'T1' }), q18_r5: 'B', q18_r5_grade_neutral: true },
  mode === 'off' ? {} : { q18_r6: mode });
const d = new Driver(spec), r = d.run, wins = {};
for (let i = 0; i < Math.round(seconds / H); i++) {
  r.advanceToTick(r.k + 1);
  const w = r.q11.window;
  if (!w || w.kind !== 'defend') {
    // Attack the same way qa/r6_f10_branches.cjs does, so the player gets ahead of cars and is then attacked. Never presses in a defense window.
    if (r.phase === 'RUNNING' && !r.calm() && r.k % 6 === 0) {
      const sn = M2.Q18R5.snapshot(r);
      if (sn.situation.canActNow && sn.candidates.options.length) { const code = sn.candidates.options[0].trackSide === 'left' ? 'KeyA' : 'KeyD';
        r.handle({ kind: 'key', type: 'keydown', code, repeat: false, t_req: r.t }); r.handle({ kind: 'key', type: 'keyup', code, repeat: false, t_req: r.t }); }
    }
    continue;
  }
  const c = r.player(), o = r.cars.find(x => x.id === w.targetId), snap = M2.Q18R5.snapshot(r), opts = snap.candidates.options;
  const W = wins[w.id] || (wins[w.id] = { id: w.id, target: w.targetId, openT: r2(w.openT), closeT: r2(w.closeT), ticks: 0, n0: 0, n1: 0, n2: 0, first: null, sides: {}, s: r2(c.s) });
  W.ticks++; W['n' + Math.min(2, opts.length)]++;
  {
    // Per-tick reasons: why is a direction missing?
    const why = W.why || (W.why = {}), bump = k => { why[k] = (why[k] || 0) + 1; };
    bump('whyNot:' + (snap.situation.whyNot || 'ok'));
    const P2 = w.q15 || null, rts = (w.routes || (P2 && P2.routes)) || {};
    for (const k of ['inner', 'outer']) { const R = rts[k]; if (!R) { bump(k + ':absent'); continue; }
      const dl = R.lat - c.lat;
      bump(k + ':' + (R.present === false ? 'not_present(' + (R.failReason || '') + ')' : R.safe !== true ? 'unsafe(' + (R.failReason || '') + ')' : Math.abs(dl) < 0.28 ? 'too_close_to_me(<0.28m)' : 'offerable')); }
    W.last = { playerLat: r2(c.lat), rivalLat: r2(o.lat), rivalRel: r2(o.lat - c.lat), gapM: r2(o.dist - c.dist), rivalLatV: r2(o.latV || 0) };
    const st = M2.Q18R6 && M2.Q18R6.state(r), rc = st && st.rear && st.rear[o.id] && st.rear[o.id].commit;
    if (rc && !W.commit) W.commit = { kind: rc.kind, side: rc.trackSide, agoS: r2(r.t - rc.obsT), movedM: r2(rc.movedM), offsetM: r2(rc.offsetM), gapAtCommitM: r2(rc.gapM) };
  }
  for (const x of opts) W.sides[x.trackSide + ':' + x.underlyingSide] = (W.sides[x.trackSide + ':' + x.underlyingSide] || 0) + 1;
  if (!W.first) {
    const P = w.q15 || w.plan || null, routes = (w.routes || (P && P.routes)) || {};
    W.first = { playerLat: r2(c.lat), rivalLat: r2(o.lat), rivalRel: r2(o.lat - c.lat), gapM: r2(o.dist - c.dist), whyNot: snap.situation.whyNot,
      routes: Object.fromEntries(Object.keys(routes).map(k => [k, { lat: r2(routes[k].lat), dLat: r2(routes[k].lat - c.lat), present: routes[k].present, safe: routes[k].safe, fail: routes[k].failReason || null }])) };
  }
}
console.log(JSON.stringify({ mode, driver, seed, seconds, windows: Object.values(wins).length }));
for (const W of Object.values(wins)) console.log(JSON.stringify(W));
