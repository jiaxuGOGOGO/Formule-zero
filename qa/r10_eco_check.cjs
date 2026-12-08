/* Q18 R9 eco check (one 12-lap race, trend only; derived from qa/r85_endgame.cjs). Q18 R8.5 endgame probe: one natural 12-lap race, exact browser quick-race spec, scripted player (same in-page bot
 * logic as qa/r8_shots.cjs: Surge in the tow, divebomb when a window opens, alternate block / yield on lunges).
 * Prints per lap: player position, rival grind / tension, showdown bank, and the final-laps record.
 *   node qa/r85_endgame.cjs [seed] [--off]     (--off = R8 off, for comparison)
 * Diagnostic: a scripted player is not a human; nothing here says how the game feels. */
'use strict';
const T0 = Date.now();
const fs = require('fs'), path = require('path');
const { Driver, M2 } = require('../tests/driver');
if (!M2.q12Strategy) require('../src/q12_strategy.js');
const seed = +(process.argv.slice(2).find(x => /^\d+$/.test(x)) || 8), OFF = process.argv.includes('--off');
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(src)[1]);
let spec = Object.assign({}, Q, { parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: "D2", seed, wind_physics: true, fb13: false, q11_duel: true,
  q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard', q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true });
spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
if (OFF) { delete spec.q18_r7; delete spec.q18_r8; delete spec.q18_r9; delete spec.q18_r10; }
const D = new Driver(spec), r = D.run, P = r.player(), H = M2.TIME.h_s;
let ms = 0; const send = (type, code) => { D.key(ms, type === 'keydown' ? 'down' : 'up', code); };
const tap = code => { send('keydown', code); send('keyup', code); };
const KEY = { left: 'KeyA', mid: 'KeyJ', right: 'KeyD' }, fired = {};
let defN = 0, pitCalled = false, pits = 0, lastApex = null;
while (r.phase !== 'RUNNING') { r.advanceToTick(r.k + 1); ms = r.t * 1000; }
global.pace0 = P.q13Tyre ? M2.q13Tyres.pace(P) : P.agent.pace;
const laps = []; let lastLap = 0;
const posOf = c => 1 + r.cars.filter(o => o !== c && o.dist > c.dist).length;
while (r.phase !== 'FINISHED' && !r.end && r.t < 600) {
  r.advanceToTick(r.k + 1); ms = r.t * 1000;
  const S = r.q11 && r.q11.r7;
  if (S && !OFF && r.k % 6 === 0 && !r.calm()) {
    const st = S.cars[P.id], want = st.tau != null && st.tau < 1.8 && !S.act;
    if (want !== S.surge) tap('KeyB');
    const W = S.win;
    if (W && !fired[W.id] && r.t - W.openT > 0.35) {
      let card = null;
      if (W.kind === 'attack') { const en = W.cards.filter(c => c.enabled); card = en.find(c => c.route === 'divebomb') || en[0]; }
      else if (W.ai) card = (defN++ % 2) ? W.cards.find(c => c.route === 'block') : W.cards.find(c => c.route === 'yield');
      if (card) { fired[W.id] = true; tap(KEY[card.slot]); }
    }
  }
  // mandatory stop: call medium tyres once on lap 6 (the quick race requires one stop)
  // R10 bot: a real player pits when the tyre warns (> botPitW) — never runs a dead tyre; at most 2 stops; and taps E in the apex window
  if (!pitCalled && pits < 2 && (P.wear || 0) > (M2.Q18R10 ? M2.Q18R10.botPitW : 0.7) && !P.pit && (r.lapOf(P) || 0) < r.laps - 1) { pitCalled = true; pits++; tap('Digit2'); }
  if (pitCalled && P.pit) pitCalled = false;
  if (S && S.r10 && S.r10.apex && !S.r10.apex.hit && lastApex !== S.r10.apex.t0) { lastApex = S.r10.apex.t0; tap('KeyE'); }
  if (!OFF && !global.pushed && (r.lapOf(P) || 0) >= r.laps - 2) { global.pushed = true; tap('ArrowUp'); tap('ArrowUp'); }   // final laps: a real player goes to push pace
  const lap = r.lapOf(P) || 0;
  if (lap !== lastLap) { lastLap = lap;
    const Q8 = S && S.r8;
    laps.push({ lap, t: +r.t.toFixed(1), pos: posOf(P), wear: +(P.wear || 0).toFixed(2), tyre: P.tyre, showdown: Q8 ? +Q8.showdown.toFixed(2) : null,
      grind: Q8 ? Object.fromEntries(Object.entries(Q8.grind).filter(([, v]) => v > 0.005).map(([k, v]) => [k, +v.toFixed(2)])) : null,
      tension: Q8 ? Object.fromEntries(Object.entries(Q8.tension).filter(([, v]) => v > 0.005).map(([k, v]) => [k, +v.toFixed(2)])) : null,
      rivalPits: Object.fromEntries(r.cars.filter(o => !o.isPlayer).map(o => [o.id, (o.pits || []).length])) });
  }
}
const ev = r.log.events, n = (t, f) => ev.filter(e => e.type === t && (!f || f(e))).length;
const finalFrom = r.laps - 3, inFinal = e => { const lap = e.lap != null ? e.lap : null; return e.t >= (laps.find(l => l.lap === finalFrom + 1) || { t: Infinity }).t; };
const sum = {
  mode: OFF ? 'r10_off' : 'r10', playerPace0: global.pace0, seed, simS: +r.t.toFixed(1), wallS: +((Date.now() - T0) / 1000).toFixed(1), finished: r.phase === 'FINISHED' || !!r.end, finalPos: posOf(P),
  windows: n('q18r7_window'), commits: n('q18r7_commit'), attacksOk: n('q18r7_result', e => e.kind === 'attack' && e.success), locks: n('q18r8_lock'), swaps: n('q18r8_swap'),
  grindResets: ev.filter(e => e.type === 'q18r8_grind_reset').map(e => ({ car: e.car, lap: e.lap, grind: +e.grind.toFixed(2), tensionKept: +e.tension.toFixed(2) })),
  final3: { from: 'lap ' + (finalFrom + 1), windows: n('q18r7_window', inFinal), attacksOk: n('q18r7_result', e => e.kind === 'attack' && e.success && inFinal(e)), showdownUsed: n('q18r8_sling', e => e.showdown > 0 && inFinal(e)),
    rivalTells: n('q18r7_tele', inFinal), punishes: n('q18r7_punish', inFinal), swaps: n('q18r8_swap', inFinal) },
  apex: { opens: n('q18r10_apex_open'), hits: n('q18r10_apex_hit') }, pits: (P.pits || []).length, contacts: n('contact', e => e.a === P.id || e.b === P.id), cushionsPlayer: n('cushion', e => e.car === P.id),
};
for (const l of laps) console.log(JSON.stringify(l));
console.log('SUMMARY ' + JSON.stringify(sum));
