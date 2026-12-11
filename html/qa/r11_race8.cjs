/* Q18 R11 — one natural 8-lap grand prix on loopGP (exact browser quick-race spec + R11), scripted player in DRIVE mode:
 * launch bite at lights out, W on the straights, S from the boards (envelope horizon), out-in-out with A / D, E on the two long
 * straights, pit once when the tyre warns (> 68 %). Counts real side-by-side exchanges (|ds| < 1 body for > 0.4 s), lead changes,
 * contacts and the finishing order (undercut vs no-stop).  node qa/r11_race8.cjs [seed]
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
  q18_r11: true, track: 'loopGP', laps: M2.Q18R11.laps });
spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
const D = new Driver(spec), r = D.run, P = r.player(), T = r.T, H = M2.TIME.h_s;
let ms = 0; const send = (type, code) => { D.key(ms, type === 'keydown' ? 'down' : 'up', code); };
const held = {}; const set = (code, on) => { if (!!held[code] === on) return; held[code] = on; send(on ? 'keydown' : 'keyup', code); };
const tap = code => { send('keydown', code); send('keyup', code); };
const f = (x, n = 2) => x == null || !Number.isFinite(x) ? null : +x.toFixed(n);
const posOf = c => 1 + r.cars.filter(o => o !== c && o.dist > c.dist).length;
const pieceOf = s => T.prims.find(p => s >= p.s0 && s < p.s0 + p.length) || T.prims[T.prims.length - 1];
// launch: press W 0.12 s after lights out (inside the 0.35 s window)
while (r.phase !== 'RUNNING') { r.advanceToTick(r.k + 1); ms = r.t * 1000; }
for (let i = 0; i < Math.round(0.12 / H); i++) { r.advanceToTick(r.k + 1); ms = r.t * 1000; }
set('KeyW', true);
const laps = []; let lastLap = 0, pitCalled = false, pits = 0, lastPos = posOf(P), leadChanges = 0, w2wTicks = 0, w2wEpisodes = 0, w2wRun = 0, w2wPairs = new Set(), lockups = 0;
const stamps = {}; let lastPit = -9;
while (r.phase !== 'FINISHED' && !r.end && r.t < 480) {
  r.advanceToTick(r.k + 1); ms = r.t * 1000;
  const S11 = r.r11; if (!S11 || r.phase !== 'RUNNING' || P.pit) { if (P.pit) for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyE']) set(k, false); continue; }
  const s = P.s, p = pieceOf(s), kap = p.kind === 'A';
  // braking horizon from the envelope (hold S until down to the lane speed)
  const aMax = 0.92 * (P.P.grip * 0.97 + (P.P.downforce_k || 0) * P.v * P.v); let must = false, vN = 99;
  for (let dd = 4; dd <= 130; dd += 4) { const vv = M2.q18R11.vSafe(r, s + dd, S11.u); if (vv < vN) vN = vv; if (P.v > vv && (P.v * P.v - vv * vv) / (2 * aMax) >= dd - 2) { must = true; break; } }
  if (!held.__brk && must) held.__brk = true; if (held.__brk && (P.v <= vN * 1.02 || kap)) held.__brk = false;
  const braking = held.__brk;
  // traffic: a car right ahead on my lane within 6 m -> lift (no W), let the auto brake handle it
  let blocked = false; for (const o of r.cars) { if (o === P || o.pit) continue; const g = T.fwd(s, o.s); if (g > 0 && g < 6 && Math.abs(o.lat - P.lat) < M2.CAR_BODY.width + 0.2 && o.v < P.v + 0.5) blocked = true; }
  set('KeyW', !kap && !braking && !blocked); set('KeyS', !!braking && !kap);
  const nxt = T.prims.find(q => q.kind === 'A' && T.fwd(s, q.s0) > 0 && T.fwd(s, q.s0) < 70), sg = nxt ? nxt.sg : kap ? p.sg : 0;
  // out-in-out; when a car is ahead within 15 m before a corner, take the inside instead (overtaking line)
  let aheadNear = null; for (const o of r.cars) { if (o === P || o.pit) continue; const g = T.fwd(s, o.s); if (g > 0 && g < 15 && (!aheadNear || g < aheadNear.g)) aheadNear = { o, g }; }
  if (nxt && !kap) { const inside = aheadNear && Math.abs(aheadNear.o.lat - P.lat) < 1.5; set(sg > 0 ? (inside ? 'KeyA' : 'KeyD') : (inside ? 'KeyD' : 'KeyA'), true); set(sg > 0 ? (inside ? 'KeyD' : 'KeyA') : (inside ? 'KeyA' : 'KeyD'), false); }
  else if (kap) { const inn = T.fwd(p.s0, s) < p.length * 0.55; set(p.sg > 0 ? 'KeyA' : 'KeyD', inn); set(p.sg > 0 ? 'KeyD' : 'KeyA', false); }
  else { set('KeyA', false); set('KeyD', false); }
  const longS = p.kind === 'S' && p.length > 60 && !braking && P.en && P.en.E > 0.2 * P.en.cap; set('KeyE', !!longS);
  // pit when the tyre warns (once), never on the last lap
  const lap = r.lapOf(P) || 0;
  if (!pitCalled && pits < 1 && (P.wear || 0) > M2.Q18R11.tyreWarnW && !P.pit && lap < r.laps - 1 && lap >= 3) { pitCalled = true; pits++; lastPit = lap; tap('Digit1'); }
  if (pitCalled && P.pit) pitCalled = false;
  // stats
  const pos = posOf(P); if (pos !== lastPos) { leadChanges++; lastPos = pos; }
  let any = false; for (const o of r.cars) { if (o === P || o.pit) continue; const g = T.fwd(s, o.s), gg = g > T.TOTAL / 2 ? g - T.TOTAL : g; if (Math.abs(gg) < M2.CAR_BODY.length && Math.abs(o.lat - P.lat) > M2.CAR_BODY.width * 0.8) { any = true; w2wPairs.add(o.id + ':' + lap); } }
  if (any) { w2wTicks++; w2wRun++; if (w2wRun === Math.round(0.4 / H)) w2wEpisodes++; } else w2wRun = 0;
  if (lap !== lastLap) { lastLap = lap; laps.push({ lap, t: +r.t.toFixed(1), pos, wear: f(P.wear), tyre: P.tyre, E: P.en ? f(P.en.E / P.en.cap) : null, rivalPits: Object.fromEntries(r.cars.filter(o => !o.isPlayer).map(o => [o.id, (o.pits || []).length])) }); }
}
for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyE']) set(k, false);
const ev = r.log.events, n = (t, fn) => ev.filter(e => e.type === t && (!fn || fn(e))).length;
for (const e of ev) if (e.type === 'q18r7_outplay' && e.r11) stamps[e.scene] = (stamps[e.scene] || 0) + 1;
// AI-AI side-by-side from the event log is not available; count all pairs' lead swaps from standings snapshots at lap ends instead
const order = laps.map(L => L.lap);
const final = r.cars.slice().sort((a, b) => b.dist - a.dist).map((c, i) => ({ pos: i + 1, id: c.id, tyre: c.tyre, pits: (c.pits || []).length, gapS: i === 0 ? 0 : null }));
const lead = r.cars.slice().sort((a, b) => b.dist - a.dist)[0];
for (const row of final) { const c = r.cars.find(x => x.id === row.id); row.gapM = f(lead.dist - c.dist, 1); row.gapS = f((lead.dist - c.dist) / Math.max(10, c.v || 20), 1); }
console.log(JSON.stringify({ seed, track: T.id, laps: r.laps, simS: f(r.t, 1), wallS: f((Date.now() - T0) / 1000, 1), finished: r.phase === 'FINISHED' || !!r.end, finalPos: posOf(P),
  launch: ev.filter(e => e.type === 'q18r11_launch').map(e => e.kind), playerPits: pits, pitLap: lastPit, lapsRows: laps,
  w2w: { ticks: w2wTicks, episodes04s: w2wEpisodes, pairLaps: w2wPairs.size }, posChangesPlayer: leadChanges, contactsPlayer: n('contact', e => e.a === P.id || e.b === P.id), rubs: n('contact', e => e.kind === 'rub'),
  contactsAll: n('contact'), lockupsPlayer: n('q18r11_lockup'), stamps, modeSwitches: n('q18r11_mode'), final }));
