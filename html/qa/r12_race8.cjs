/* Q18 R12 — one natural 8-lap grand prix on loopGP (exact browser quick-race spec + R11 + R12), scripted player in DRIVE mode
 * using only keys a human has: launch bite, W on the straights (lift when the tyres start to screech, S into the heavy corners),
 * inside key on the apex kerb, short E taps on the long straights (OVERTAKE when within 1 s), covers the side a rival peeks at,
 * P once on lap 4 / 5 (smart tyre).   node qa/r12_race8.cjs [seed]
 * Diagnostic: a scripted player is not a human; nothing here says how the game feels. */
'use strict';
const T0 = Date.now();
const fs = require('fs'), path = require('path');
const { Driver, M2 } = require('../tests/driver');
if (!M2.q12Strategy) require('../src/q12_strategy.js');
const seed = +(process.argv.slice(2).find(x => /^\d+$/.test(x)) || 8);
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(src)[1]);
let spec = Object.assign({}, Q, { parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed, wind_physics: true, fb13: false, q11_duel: true,
  q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard', q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true,
  q18_r11: true, q18_r12: true, track: 'loopGP', laps: M2.Q18R11.laps });
spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
const D = new Driver(spec), r = D.run, P = r.player(), T = r.T, H = M2.TIME.h_s, C12 = M2.Q18R12;
let ms = 0; const send = (type, code) => { D.key(ms, type === 'keydown' ? 'down' : 'up', code); };
const held = {}; const set = (code, on) => { if (!!held[code] === on) return; held[code] = on; send(on ? 'keydown' : 'keyup', code); };
const f = (x, n = 2) => x == null || !Number.isFinite(x) ? null : +x.toFixed(n);
const posOf = c => { const x = r.standings().find(q => q.id === c.id); return x ? x.pos : 1 + r.cars.filter(o => o !== c && o.dist > c.dist).length; };
const pieceOf = s => T.prims.find(p => s >= p.s0 && s < p.s0 + p.length) || T.prims[T.prims.length - 1];
const sg = (a, b) => { const g = T.fwd(a, b); return g > T.TOTAL / 2 ? g - T.TOTAL : g; };
const tick = () => { r.advanceToTick(r.k + 1); ms = r.t * 1000; };
while (r.phase !== 'RUNNING') tick();
for (let i = 0; i < Math.round(0.12 / H); i++) tick();
set('KeyW', true);
const laps = []; let lastLap = 0, pits = 0, pitLap = null, pitTyre = null, lastPos = posOf(P), posChanges = 0, bestPos = lastPos, w2wTicks = 0, w2wRun = 0, w2wEp = [], offTicks = 0, outMax = 0, eUpAt = -1, eTaps = 0, brk = false, cover = null, evSeen = 0, lapT0 = null, sideTicks = 0;
const lapTimes = [];
while (r.phase !== 'FINISHED' && !r.end && r.t < 520) {
  tick();
  const S = r.r11; if (!S || r.phase !== 'RUNNING') continue;
  if (eUpAt >= 0 && r.k >= eUpAt) { send('keyup', 'KeyE'); eUpAt = -1; }
  if (P.offroad) offTicks++; outMax = Math.max(outMax, P.out || 0);
  const lap = r.lapOf(P) || 0;
  if (lap !== lastLap) { if (lapT0 != null) lapTimes.push(f(r.t - lapT0)); lapT0 = r.t; lastLap = lap; laps.push({ lap, t: f(r.t, 1), pos: posOf(P), wear: f(P.wear), tyre: P.tyre, E: P.en ? f(P.en.E / P.en.cap) : null }); }
  if (P.pit) { for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD']) set(k, false); brk = false; continue; }
  const s = P.s, p = pieceOf(s), arc = p.kind === 'A', into = arc ? T.fwd(p.s0, s) / p.length : 0;
  const nxt = T.prims.find(q => q.kind === 'A' && T.fwd(s, q.s0) > 0 && T.fwd(s, q.s0) < 90), fast = c => C12.fastCorners.indexOf(c.id) >= 0;
  let ahead = null, behind = null, beside = false;
  for (const o of r.cars) { if (o === P || o.pit) continue; const g = sg(s, o.s); if (g > 0 && (!ahead || g < ahead.g)) ahead = { o, g }; if (g < 0 && (!behind || g > behind.g)) behind = { o, g }; if (Math.abs(g) < 2.2 && Math.abs(o.lat - P.lat) > 0.6) beside = true; }
  // pedals: W everywhere a human would; lift when the car says the brake point is here (screech / late flag), S into heavy corners
  const heavyAhead = nxt && !fast(nxt), inHeavy = arc && !fast(p);
  if (!brk && S.late && heavyAhead) brk = true;
  if (brk && P.v <= (S.vAhead || 0) * 1.02) brk = false;   // hold S until the car is down to the corner speed shown on the HUD
  const blocked = ahead && ahead.g < 4.5 && Math.abs(ahead.o.lat - P.lat) < M2.CAR_BODY.width + 0.15 && ahead.o.v < P.v + 0.5;
  const wOn = !brk && !blocked && (!inHeavy || (into > 0.6 && P.v <= (S.lastAutoV || 0) * 1.04)) && !(arc && S.lock > 0);
  set('KeyS', brk); set('KeyW', wOn && !brk);
  // rudder
  for (let i = evSeen; i < r.log.events.length; i++) { const e = r.log.events[i]; if (e.type === 'q18r12_peek') cover = { side: e.side, until: r.t + 1.7, from: r.t + 0.45 }; } evSeen = r.log.events.length;
  let a = false, d = false;
  if (cover && r.t > cover.until) cover = null;
  if (arc) { if (into < 0.8) { if (p.sg > 0) a = true; else d = true; } }                                   // hook the apex kerb
  else if (cover && r.t >= cover.from) { if (cover.side > 0) a = true; else d = true; }                     // shut the door on the side it showed
  else if (nxt) { const dC = T.fwd(s, nxt.s0), close = ahead && ahead.g < 14;
    if (dC < 22 || (close && dC < 70 && !fast(nxt))) { if (nxt.sg > 0) a = true; else d = true; }            // turn in / dive inside a car ahead
    else if (dC < 70 && !close && !beside) { if (nxt.sg > 0) d = true; else a = true; } }                      // open the corner from the outside
  else if (ahead && ahead.g < 16 && ahead.g > 2 && Math.abs(ahead.o.lat - P.lat) < 1.0) { if (ahead.o.lat > P.lat || P.lat < -1.5) d = P.lat > -2.6; else a = P.lat < 2.6; if (ahead.o.lat <= P.lat && P.lat < 2.6) { a = true; d = false; } }   // pull out of the tow
  set('KeyA', a && !d); set('KeyD', d && !a);
  // E: short tap (0.1 s) on the long straights; OVERTAKE when within 1 s, or to defend, or when the battery is nearly full
  const en = P.en, long = !arc && p.length > 60 && T.fwd(s, p.s0 + p.length) > 70 && T.fwd(p.s0, s) > 4;
  if (en && eUpAt < 0 && !(r.t < S.pulseUntil) && long && wOn && en.E >= 0.22 * en.cap && (S.ot || (behind && behind.g > -12) || en.E > 0.8 * en.cap)) { send('keydown', 'KeyE'); eUpAt = r.k + Math.round(0.1 / H); eTaps++; }
  // P once: lap 4 (or 5) when the tyre is past 55 %
  if (!pits && !P.pitReq && (P.wear || 0) > 0.55 && lap >= 4 && lap <= 6 && T.fwd(s, 10) > 150) { send('keydown', 'KeyP'); send('keyup', 'KeyP'); pits = 1; pitLap = lap; pitTyre = P.pitReq; }
  // stats
  const pos = posOf(P); if (pos !== lastPos) { posChanges++; lastPos = pos; bestPos = Math.min(bestPos, pos); }
  let any = false; for (const o of r.cars) { if (o === P || o.pit) continue; const g = sg(s, o.s); if (Math.abs(g) < 2.2 && Math.abs(o.lat - P.lat) > M2.CAR_BODY.width * 0.8 && Math.abs(o.lat - P.lat) < 3.2) any = true; }
  if (any) { w2wTicks++; w2wRun++; } else { if (w2wRun * H > 0.4) w2wEp.push(f(w2wRun * H, 1)); w2wRun = 0; }
}
for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD']) set(k, false);
const ev = r.log.events, n = (t, fn) => ev.filter(e => e.type === t && (!fn || fn(e))).length, mine = e => e.a === P.id || e.b === P.id;
const stamps = {}; for (const e of ev) if (e.type === 'q18r7_outplay' && e.r11) stamps[e.scene] = (stamps[e.scene] || 0) + 1;
const lead = r.cars.slice().sort((a, b) => b.dist - a.dist)[0];
const final = r.cars.slice().sort((a, b) => b.dist - a.dist).map((c, i) => ({ pos: i + 1, id: c.id, who: c.ai && c.ai.drv ? c.ai.drv.who : 'PLAYER', tyre: c.tyre, pits: (c.pits || []).length, gapM: f(lead.dist - c.dist, 1), recoveries: c.recoveries || 0 }));
console.log(JSON.stringify({ seed, track: T.id, laps: r.laps, simS: f(r.t, 1), wallS: f((Date.now() - T0) / 1000, 1), finished: r.phase === 'FINISHED' || !!r.end, end: r.end || null,
  startPos: 6, finalPos: posOf(P), bestPos, posChanges, launch: ev.filter(e => e.type === 'q18r11_launch').map(e => e.kind),
  recoveries: r.recoveries, playerRecoveries: P.recoveries, offroadTicks: offTicks, outMax, wallTicks: r.r11.wallN, lockups: n('q18r11_lockup', e => e.r12),
  pit: { n: (P.pits || []).length, lap: pitLap, to: pitTyre }, lapTimes, lapsRows: laps,
  energy: { taps: eTaps, pulses: r.r11.pulseN, denied: r.r11.denyN, usedByPulse: f(P.en.used, 0), harvested: f(P.en.harvested, 0), E_end: f(P.en.E / P.en.cap), effT: Object.fromEntries(Object.entries(P.en.effT).map(([k, v]) => [k, f(v * H, 1)])) },
  w2w: { totalS: f(w2wTicks * H, 1), episodes04s: w2wEp.length, longest: w2wEp.length ? Math.max(...w2wEp) : 0, over2s: w2wEp.filter(x => x >= 2).length },
  contacts: { player: n('contact', mine), rubsPlayer: n('contact', e => mine(e) && e.kind === 'rub'), all: n('contact') },
  duel: { peeks: n('q18r12_peek'), doorSlams: n('q18r8_blocked', e => e.r12), dummies: n('q18r12_dummy'), switchbacks: n('q18r12_switchback'), cracks: n('q18r12_crack'), crackLocks: n('q18r7_punish', e => e.r12), nemesis: ev.filter(e => e.type === 'nemesis').map(e => e.car + ':' + (e.r12 || 'contact')), nemesisEnds: n('q18r12_nemesis_end'), clears: n('q18r12_clear') },
  stamps, ghosts: { q16_ready: n('q16_ready'), q17_latch: n('q17_latch'), apex_open: n('q18r10_apex_open'), r7_press: n('q18r7_press') }, final }));
