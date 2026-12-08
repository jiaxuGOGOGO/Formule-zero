/* Q18 R7 p2 probe: one natural race; a scripted attacker gains places, a scripted defender answers the defence windows.
 *   node qa/r7_probe_p2.cjs <mode> <driver> <secs> <seed> <def: hunter|early|masher|block|hold|yield|none> [atk: close|none]
 * def hunter = wait until the rear car has made its move (a physical act, visible in the state), then answer with the
 *              choice that counters it;  early = commit the inside block as soon as the window opens (the rear car sees it);
 *        masher = press a fixed pseudo-random card as soon as the window opens;  block / hold / yield = always that card, at once.
 * Diagnostic only; strict replay is reported. */
'use strict';
const { Driver, M2 } = require('../tests/driver'), plan = require('./q17/plan.json');
const [mode = 'p2', driver = 'D2', secsA = '150', seedA = '8', def = 'hunter', atk = 'close'] = process.argv.slice(2);
// R7_WET=rain|shower: the "near-Q18 wet spec" (no q12_route / tyre_age14 / pit_guard15 / soft5_q10; not reachable from the page quick start)
const WET = process.env.R7_WET || '';
function wetSpec() { const sp = Object.assign({}, plan.baseSpec, { driver, seed: +seedA, weather: WET, q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a' }, mode !== 'off' ? { q18_r7: mode } : {});
  delete sp.tyre_age14; delete sp.pit_guard15; delete sp.soft5_q10; return sp; }
const spec0 = Object.assign({}, plan.baseSpec, { driver, seed: +seedA, q12_route: 'SH', parts: Object.assign({}, plan.baseSpec.parts, { tyre: 'T1' }),
  q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a' }, mode !== 'off' ? { q18_r7: mode } : {});
const spec = WET ? wetSpec() : spec0;
const d = new Driver(spec), r = d.run, P = r.player(), f = (x, n = 2) => x == null || !Number.isFinite(x) ? null : +x.toFixed(n);
const send = (type, code) => r.handle({ kind: 'key', type, code, repeat: false, t_req: r.t });
const KEY = { left: 'KeyA', mid: 'KeyJ', right: 'KeyD' }, fired = {};
const press = slot => { send('keydown', KEY[slot]); send('keyup', KEY[slot]); };
const wide = [], trace = [], TR = process.env.R7_TRACE || null;
let evSeen = 0, trId = null;
for (let k = 0; k < 120 * +secsA; k++) {
  r.advanceToTick(r.k + 1); if (r.phase !== 'RUNNING') continue;
  const S = M2.q18R7.state(r); if (!S) continue;
  if (!r.calm() && r.k % 6 === 0) { const tau = S.cars[P.id].tau, want = tau != null && tau < 1.6 && !S.act; if (want !== S.surge) { send('keydown', 'KeyB'); send('keyup', 'KeyB'); } }
  // measured run-wide of a punished rear car: max offset from its own line / wheels off / slip for 3 s after the punish
  for (const e of r.log.events.slice(evSeen)) if (e.type === 'q18r7_punish') wide.push({ id: e.victimId, corner: e.cornerId, g: e.g, until: r.t + 3, off: 0, out: 0, kerb: 0, slip: 0 });
  evSeen = r.log.events.length;
  // run-wide = outward deviation from the car's OWN intended attack route (not from its racing line)
  for (const w of wide) { if (r.t > w.until) continue; const o = r.cars.find(x => x.id === w.id), at = r.q11.r7.cars[w.id].atk;
    if (at) w.off = Math.max(w.off, -at.corner.sg * (o.lat - at.geo.at(o.s))); w.out = Math.max(w.out, o.out || 0); w.kerb = Math.max(w.kerb, o.kerb || 0); w.slip = Math.max(w.slip, o.slip || 0); }
  // optional tick trace of the first defence encounter with the given rear-car move: R7_TRACE=dive|switch
  const E = r.q11.r7.enc;
  if (TR && E && E.ai && E.ai.move === TR && (trId == null || trId === E.id) && trace.length < 60) {
    if (trId == null) { trId = E.id; trace.push('window ' + E.id + ' ' + E.kind + ' ' + E.corner.id + ' rear ' + E.targetId + ' move ' + E.ai.move + ' at ' + f(E.ai.t) + ' player ' + (E.act ? E.act.route + '@' + f(E.act.t0) : 'no press')); }
    if (r.k % 24 === 0) { const o = r.cars.find(x => x.id === E.targetId), st = r.q11.r7.cars[o.id], pq = P.agent.mem.q16Control || {}, oq = ((o.ai || {}).mem || {}).q16Control || {};
      trace.push(['t', f(r.t), 'd', f(E.dist, 0), '| P v', f(P.v, 1), 'lat', f(P.lat), P.ctrl.pedal, pq.reason, 'dep', !!P.deploy,
        '| O v', f(o.v, 1), 'lat', f(o.lat), o.ctrl.pedal, oq.reason, 'dep', !!o.deploy, 'slip', f(o.slip, 3), 'out', o.out || 0, 'atk', !!st.atk, 'pun', !!(st.punish && st.punish.until != null),
        '| rear gap', f(-M2.q11x.trackGap(r, P, o), 1)].join(' ')); }
  }
  const W = S.win; if (!W || fired[W.id]) continue;
  if (W.kind === 'attack') {
    if (atk === 'none') continue;
    const F = M2.q18R7.facts(r); if (!F || !(r.q11.r7.cars[P.id].gapM < 6)) continue;
    const en = W.cards.filter(c => c.enabled), card = en.find(c => F.counters[c.route]) || en[0];
    fired[W.id] = true; press(card.slot); continue;
  }
  if (def === 'none') continue;
  const by = route => W.cards.find(c => c.route === route) || W.cards.find(c => c.slot === 'mid');
  let card = null;
  // against a dive the hunter alternates the two counters (step aside / shut the door) so both scenes get samples
  if (def === 'hunter') { if (!W.ai) continue; card = W.ai.move === 'dive' ? by(W.id % 2 ? 'yield' : 'block') : by('hold'); }
  else if (def === 'early') card = by('block');
  else if (def === 'masher') card = W.cards[(W.id * 7 + 3) % 3];
  else card = by(def);
  fired[W.id] = true; press(card.slot);
}
const ev = t => r.log.events.filter(e => e.type === t), S = M2.q18R7.state(r);
const rec = M2.replay.runRecord(r), v = M2.replay.verify(M2.replay.sessionLog([rec], { session_id: 'r7_probe_p2', session_events: [], env: { node: process.version } }));
const contacts = ev('contact'), count = a => a.reduce((o, x) => (o[x] = (o[x] || 0) + 1, o), {});
const dres = ev('q18r7_result').filter(e => e.kind !== 'attack'), wins = ev('q18r7_window').filter(e => e.kind !== 'attack');
const head = { mode, driver, seed: +seedA, def, atk, replayPass: v.pass, traceMaxAbs: v.runs[0].cmp.trace.max_abs,
  player: { pos: r.standings().find(x => x.id === P.id).pos, laps: (P.lapTimes || []).map(x => f(typeof x === 'number' ? x : x && x.t)), E: P.en ? f(P.en.E / P.en.cap, 3) : null },
  contacts: { total: contacts.length, withPlayer: contacts.filter(e => e.a === P.id || e.b === P.id).length },
  passesByPlayer: (r.overtakes || []).filter(o => o.a === P.id).length, passesOnPlayer: (r.overtakes || []).filter(o => o.b === P.id).length,
  p1: S && S.p1, p2: S && S.p2, wet: WET || null, gripBase: f(M2.q18R7.gripBase(r), 3),
  rivalPlans: count(ev('q18r7_window').filter(e => e.kind === 'attack').map(e => String(e.rivalPlan))),
  r6Plans: count(ev('q18r6_opponent_plan').map(e => e.opponentPlan + '/' + e.reason)), foxFeints: ev('q18r7_ai_feint').length,
  defWindows: wins.length, threeCards: wins.filter(e => e.options.length === 3 && e.options.every(o => o.enabled)).length, minBranchSepM: wins.length ? f(Math.min(...wins.map(e => e.minBranchSepM))) : null,
  legacyDefence: count(r.log.events.filter(e => /^q16_(warning|open)$|^q11_open$/.test(e.type)).map(e => e.type)),
  outcomes: count(dres.map(e => (e.noPress ? 'nopress:' : (e.route + ':')) + e.outcome)),
  punishes: ev('q18r7_punish').map(e => [e.victimId, e.cornerId, f(e.g, 3), f(e.durS), f(e.v, 1)]),
  noWindow: ev('q18r7_no_window').map(e => [e.reason, e.targetId, e.cornerId, f(e.tauS)]) };
console.log(JSON.stringify(head));
const rows = {
  windows: wins.map(e => [e.id, f(e.t), e.kind, e.targetId, e.cornerId, 'dOpen', f(e.dOpen, 1), 'tau', f(e.tauS), 'gap', f(e.gapM, 1), 'sep', f(e.minBranchSepM)]),
  aiMoves: ev('q18r7_ai_move').map(e => [e.windowId, f(e.t), e.car, e.move, e.basis, 'saw', e.perceived.seenRoute, 'inRoom', f(e.perceived.insideRoomM), 'gap', f(e.gapM, 1), 'perc', f(e.perceiveS), 'g', f(e.gCap, 3)]),
  commits: ev('q18r7_commit').filter(e => e.kind === 'defend').map(e => [e.windowId, f(e.t), e.route, 'd', f(e.dCorner, 1), 'gap', f(e.gapM, 1), 'aiMoved', e.aiMovedAlready]),
  judges: ev('q18r7_judge').filter(e => e.kind === 'defend').map(e => [e.windowId, e.route, 'vs', e.aiMove, 'counter', e.counter, 'sweet', e.sweet, 'crit', e.critical, e.matchup]),
  results: dres.map(e => [e.windowId, e.kind, e.route, e.aiMove, e.outcome, e.end, 'gap', f(e.gapStartM, 1), '->', f(e.gapEndM, 1), 'pos', e.positions.from, e.positions.to, 'ov', f(e.overlapMax), 'ct', e.contacts.target, e.contacts.third, e.scene]),
  runWide: wide.map(w => [w.id, w.corner, 'g', f(w.g, 3), 'wideOfRouteM', f(w.off), 'wheelsOut', w.out, 'kerb', w.kerb, 'slipMax', f(w.slip, 3)]),
};
for (const k of Object.keys(rows)) { console.log('-- ' + k + ' (' + rows[k].length + ')'); for (const row of rows[k]) console.log('   ' + JSON.stringify(row)); }
if (TR) { console.log('== trace ' + TR); for (const x of trace) console.log(' ' + x); }
