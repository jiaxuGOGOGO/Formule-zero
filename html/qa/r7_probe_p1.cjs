/* Q18 R7 p1 probe: one natural race with a scripted attacker. Diagnostic only (no assertions; strict replay is reported).
 *   node qa/r7_probe_p1.cjs <mode> <driver> <secs> <seed> <pick: smart|left|mid|right|wrong> <timing: sweet|now|late> [surge 0|1] [nofluster 0|1]
 * pick   smart = a route the rival's SHOWN state counters (M2.q18R7.facts: visible state only); wrong = a route it does not.
 * timing sweet = fire inside the sweet spot when the rival is in a telegraph, otherwise at 55% of the window;
 *        now   = as soon as the window opens; late = after the sweet spot / in the last 20% of the window. */
'use strict';
const { Driver, M2 } = require('../tests/driver'), plan = require('./q17/plan.json');
const [mode = 'p1', driver = 'D2', secsA = '150', seedA = '8', pick = 'smart', timing = 'sweet', surgeA = '1', nofl = '0'] = process.argv.slice(2);
const spec = Object.assign({}, plan.baseSpec, { driver, seed: +seedA, q12_route: 'SH', parts: Object.assign({}, plan.baseSpec.parts, { tyre: 'T1' }),
  q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a' }, mode !== 'off' ? { q18_r7: mode } : {}, nofl === '1' ? { q18_r7_nofluster: true } : {});
const d = new Driver(spec), r = d.run, P = r.player(), f = (x, n = 2) => x == null || !Number.isFinite(x) ? null : +x.toFixed(n);
const send = (type, code) => r.handle({ kind: 'key', type, code, repeat: false, t_req: r.t });
const KEY = { left: 'KeyA', mid: 'KeyJ', right: 'KeyD' };
const fired = {}, trace = [], TR = process.env.R7_TRACE ? process.env.R7_TRACE.split(':') : null;
let toggles = 0, trId = null;
for (let k = 0; k < 120 * +secsA; k++) {
  r.advanceToTick(r.k + 1); if (r.phase !== 'RUNNING') continue;
  const S = M2.q18R7.state(r); if (!S) continue;
  if (surgeA === '1' && !r.calm() && r.k % 6 === 0) {
    const tau = S.cars[P.id].tau, want = tau != null && tau < 1.6 && !S.act;
    if (want !== S.surge) { send('keydown', 'KeyB'); send('keyup', 'KeyB'); toggles++; }
  }
  // optional tick trace of one engagement: R7_TRACE="T1:switchback" (first committed act at that corner / route)
  const A = r.q11.r7.act;
  if (TR && A && A.corner.id === TR[0] && (!TR[1] || A.route === TR[1]) && (trId == null || trId === A.windowId)) {
    if (trId == null) { trId = A.windowId; trace.push('window ' + A.windowId + ' ' + A.route + ' ' + A.corner.id + ' t0 ' + f(A.t0)); }
    if (r.k % 24 === 0 && trace.length < 70) {
      const o = r.cars.find(x => x.id === A.targetId), om = (o.ai || {}).mem || {}, oq = om.q16Control || {}, pq = P.agent.mem.q16Control || {}, tl = r.q11.r7.cars[o.id].tele, g = A.geo;
      trace.push(['t', f(r.t), 'u', f(g.uOf(P.s), 0), 'uE/uA/uX', f(g.uE, 0), f(g.uA, 0), f(g.uX, 0), '| P v', f(P.v, 1), 'lat', f(P.lat), 'want', f(g.at(P.s + 6)), P.ctrl.pedal, f(P.ctrl.bv), pq.reason, 'dep', !!P.deploy,
        '| O v', f(o.v, 1), 'lat', f(o.lat), o.ctrl.pedal, f(o.ctrl.bv), 'aLon', f(o.aLon, 1), 'slip', f(o.slip, 3), oq.reason, 'hold', om.hold ? om.hold.kind : null, 'out', o.out || 0, 'tele', tl ? tl.type + (tl.peakT != null ? '*' : '') : null,
        '| gap', f(M2.q11x.trackGap(r, P, o), 1)].join(' '));
    }
  }
  const W = S.win; if (!W || fired[W.id]) continue;
  const F = M2.q18R7.facts(r); if (!F) continue;
  const frac = (W.dist - W.closeDist) / Math.max(1e-6, F.dOpen - W.closeDist);
  const tele = S.cars[W.targetId].tele, inSweet = !!W.sweet && r.t >= W.sweet.lo && r.t <= W.sweet.hi;
  // close = fire once within 6 m of the rival (or in the last 15% of the window); sweet = in the sweet spot if the rival
  // is in a telegraph, otherwise like close.
  const gapM = r.q11.r7.cars[P.id].gapM, near = gapM < 6;   // no forced fire: a window that never gets close is left alone (logged as a miss)
  // hunter = if the rival is in a telegraph, wait for the sweet spot; if its composure is about to break (C < 0.50) hold
  // the window a little longer for the telegraph (until the last quarter of the window); otherwise fire when close.
  const C = S.cars[W.targetId].C, brewing = !tele && C != null && C < 0.50 && frac > 0.25;
  const go = timing === 'now' ? true : timing === 'close' ? near : timing === 'late' ? (W.sweet ? r.t > W.sweet.hi + 0.2 : frac < 0.2)
    : timing === 'hunter' ? (tele ? inSweet : brewing ? false : near) : (tele ? inSweet : near);
  if (!go) continue;
  const en = W.cards.filter(c => c.enabled);
  let card = pick === 'smart' ? en.find(c => F.counters[c.route]) || en[0] : pick === 'wrong' ? en.find(c => !F.counters[c.route]) || en[0] : W.cards.find(c => c.slot === pick);
  if (!card || !card.enabled) card = en[0];
  fired[W.id] = true; send('keydown', KEY[card.slot]); send('keyup', KEY[card.slot]);
}
const ev = t => r.log.events.filter(e => e.type === t), S = M2.q18R7.state(r);
const rec = M2.replay.runRecord(r), v = M2.replay.verify(M2.replay.sessionLog([rec], { session_id: 'r7_probe_p1', session_events: [], env: { node: process.version } }));
const contacts = ev('contact'), count = a => a.reduce((o, x) => (o[x] = (o[x] || 0) + 1, o), {});
const head = { mode, driver, seed: +seedA, pick, timing, surge: surgeA === '1', nofluster: nofl === '1', replayPass: v.pass, traceMaxAbs: v.runs[0].cmp.trace.max_abs,
  player: { pos: r.standings().find(x => x.id === P.id).pos, dist: f(P.dist, 1), laps: (P.lapTimes || []).map(x => f(typeof x === 'number' ? x : x && x.t)), wear: f(P.wear, 4), E: P.en ? f(P.en.E / P.en.cap, 3) : null },
  contacts: { total: contacts.length, withPlayer: contacts.filter(e => e.a === P.id || e.b === P.id).length, tiers: count(contacts.map(e => e.tier)) },
  passesByPlayer: (r.overtakes || []).filter(o => o.a === P.id).length, passesOnPlayer: (r.overtakes || []).filter(o => o.b === P.id).length,
  p1: S && S.p1, stats: S && S.stats, surgeToggles: toggles,
  legacy: count(r.log.events.filter(e => /^q1[1567]_(press|window|open|warning)|^q18r6_opponent_plan/.test(e.type)).map(e => e.type)),
  misses: count(ev('q18r7_miss').map(e => e.reason)), flusters: ev('q18r7_fluster').length,
  covers: ev('q18r7_cover').map(e => [e.car, e.cornerId, e.why, f(e.insideRoomM), f(e.dCorner, 1)]),
  pulses: count(ev('q18r7_pulse').map(e => e.why + (e.started ? '' : '_denied'))),
  lateEnds: ev('q18r7_tele_end').filter(e => e.tele === 'late').map(e => [e.car, e.cornerId, 'off', f(e.maxOffLine), 'slip', f(e.maxSlip, 3), 'decel', f(e.maxDecel, 1)]),
  punishes: ev('q18r7_punish').map(e => [e.victimId, e.cornerId, f(e.g, 3), f(e.durS), f(e.v, 1)]),
  tele: ev('q18r7_tele').map(e => [e.car, e.cornerId, e.tele]), peaks: ev('q18r7_peak').map(e => [e.car, e.cornerId, e.tele, f(e.leadS), f(e.dCorner, 1), f(e.aLon, 1), f(e.slip, 3)]) };
const rows = {
  windows: ev('q18r7_window').filter(e => e.kind === 'attack').map(e => [e.id, f(e.t), e.targetId, e.cornerId, 'dOpen', f(e.dOpen, 1), 'tau', f(e.tauS), 'v', f(e.v, 1), e.rivalPlan]),
  commits: ev('q18r7_commit').filter(e => !e.kind || e.kind === 'attack').map(e => [e.windowId, f(e.t), e.route, 'd', f(e.dCorner, 1), 'v', f(e.v, 1), 'gap', f(e.gapM, 1), e.tele, 'buf', e.buffered, 'coy', e.coyote, 'uE', f(e.geo.uE, 1), 'eE', f(e.geo.eE), 'pushed', f(e.geo.entryPushedM, 1)]),
  judges: ev('q18r7_judge').filter(e => !e.kind || e.kind === 'attack').map(e => [e.windowId, e.route, 'counter', e.counter, 'sweet', e.sweet, 'crit', e.critical, 'inRoom', f(e.shown.insideRoomM), 'offIn', f(e.shown.offInM), 'cover', e.shown.coverIn, 'early', e.shown.earlyBrake, 'lock', e.shown.lockWide]),
  outplays: ev('q18r7_outplay').map(e => [e.windowId, e.scene, e.victimId, 'punishG', e.punish && f(e.punish.g, 3), 'flusterS', f(e.flusterS)]),
  results: ev('q18r7_result').filter(e => e.kind === 'attack').map(e => [e.windowId, e.route, e.end, 'ok', e.success, 'gap', f(e.gapStartM, 1), '->', f(e.gapEndM, 1), 'pos', e.positions.from, e.positions.to, 'ov', f(e.overlapMax), 'ct', e.contacts.target, e.contacts.third, 'dur', f(e.durS, 1)]),
};
console.log(JSON.stringify(head));
for (const k of Object.keys(rows)) { console.log('-- ' + k + ' (' + rows[k].length + ')'); for (const row of rows[k]) console.log('   ' + JSON.stringify(row)); }
if (TR) { console.log('== trace ' + TR.join(':')); for (const x of trace) console.log(' ' + x); }
