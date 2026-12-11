/* Q18 R6: where and when do contacts happen in the natural scripted races? node qa/r6_contacts.cjs [seconds]
 * Same scripted player as qa/r6_verify.cjs natural(). Reports every contact with the corner, the duel in progress and its settlement. */
'use strict';
const { Driver, M2 } = require('../tests/driver');
const plan = require('./q17/plan.json');
const r3 = x => (Number.isFinite(x) ? +x.toFixed(3) : x);
const seconds = +(process.argv[2] || 150);
for (const m of ['off', 'p0', 'p1', 'p2a']) {
  const spec = Object.assign({}, plan.baseSpec, { driver: 'D2', seed: 8, q12_route: 'SH', parts: Object.assign({}, plan.baseSpec.parts, { tyre: 'T1' }), q18_r5: 'B', q18_r5_grade_neutral: true },
    m === 'off' ? {} : { q18_r6: m });
  const d = new Driver(spec), r = d.run, ctx = {};
  for (let tick = 0; tick < 120 * seconds; tick++) {
    r.advanceToTick(r.k + 1);
    for (const e of r.log.events) if (e.type === 'contact' && e.k === r.k && !ctx[e.k + e.a + e.b]) {
      const c = r.player(), a = r.q11.active, p = r.T.primAt(r.T.norm(c.s)), o = r.cars.find(x => x.id === (e.a === 'P' ? e.b : e.a));
      ctx[e.k + e.a + e.b] = { t: r3(e.t), a: e.a, b: e.b, tier: e.tier || null, playerS: r3(c.s), prim: p.id, primKind: p.kind, playerLat: r3(c.lat), otherLat: o ? r3(o.lat) : null,
        playerV: r3(c.v), otherV: o ? r3(o.v) : null, duel: a ? { window: a.id, kind: a.kind, target: a.targetId, side: a.q18r5TrackSide || null, choice: a.choice } : null };
    }
    if (r.phase !== 'RUNNING' || r.calm() || r.k % 6 !== 0) continue;
    const snap = M2.Q18R5.snapshot(r);
    if (!snap.situation.canActNow || !snap.candidates.options.length) continue;
    const code = snap.candidates.options[0].trackSide === 'left' ? 'KeyA' : 'KeyD';
    r.handle({ kind: 'key', type: 'keydown', code, repeat: false, t_req: r.t }); r.handle({ kind: 'key', type: 'keyup', code, repeat: false, t_req: r.t });
  }
  const rows = Object.values(ctx);
  console.log('MODE ' + m + ' ' + JSON.stringify({ seconds, contacts: rows.length, withPlayer: rows.filter(x => x.a === 'P' || x.b === 'P').length }));
  for (const x of rows) {
    const res = x.duel ? r.log.events.filter(e => (e.type === 'q18r6_result' || e.type === 'q14_result') && (e.windowId != null ? e.windowId : e.id) === x.duel.window).pop() : null;
    const pl = x.duel ? r.log.events.filter(e => e.type === 'q18r6_opponent_plan' && e.targetId === x.duel.target && e.t <= x.t).pop() : null;
    console.log('  ' + JSON.stringify(Object.assign({}, x, { rivalPlan: pl ? pl.opponentPlan + '/' + pl.reason : null, settled: res ? (res.title || res.r5Title) : null })));
  }
}
