/* Q18 R12 — track library checks (headless, exact browser quick-race spec + R11 + R12).
 *   node qa/r12_tracks.cjs geom                 closure / length / self-clearance / pit clearance of every GP track
 *   node qa/r12_tracks.cjs speed [track]        straight-line speed table (m/s and displayed km/h): hands-off, W (X-mode), W + E, W + tow + E; corner minimum speeds hands-off
 *   node qa/r12_tracks.cjs race <track> [laps]  full race, scripted player (W, lift + S when the car says brake, E taps, P once): finish, lap times, top speeds,
 *                                               recoveries / off-road of every car, pit stops, field spread
 * Diagnostic: a scripted player is not a human. */
'use strict';
const T0 = Date.now();
const fs = require('fs'), path = require('path');
const { Driver, M2 } = require('../tests/driver');
if (!M2.q12Strategy) require('../src/q12_strategy.js');
const H = M2.TIME.h_s, args = process.argv.slice(2), WHAT = args[0] || 'geom', D12 = M2.Q18R12, KMH = D12.kmhK;
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(src)[1]);
const f = (x, n = 2) => x == null || !Number.isFinite(x) ? null : +x.toFixed(n);
const ALL = D12.gpTracks.concat(['loopGP']);
function mkDriver(track, laps) {
  let spec = Object.assign({}, Q, { parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 8, wind_physics: true, fb13: false, q11_duel: true,
    q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard', q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true,
    q18_r11: true, q18_r12: true, track, laps: laps || M2.Q18R11.laps });
  spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
  return new Driver(spec);
}
const pieceOf = (T, s) => T.prims.find(p => s >= p.s0 && s < p.s0 + p.length) || T.prims[T.prims.length - 1];
const sg = (T, a, b) => { const g = T.fwd(a, b); return g > T.TOTAL / 2 ? g - T.TOTAL : g; };

if (WHAT === 'geom') {
  const out = {};
  for (const id of ALL) { const T = M2.tracks[id], pts = T.sampleCenterline(1.0); let minD = 1e9, at = null;
    for (let i = 0; i < pts.length; i += 1) for (let j = i + 1; j < pts.length; j += 1) { const ds = Math.min(pts[j][0] - pts[i][0], T.TOTAL - (pts[j][0] - pts[i][0])); if (ds < 45) continue; const d = Math.hypot(pts[i][1] - pts[j][1], pts[i][2] - pts[j][2]); if (d < minD) { minD = d; at = [pieceOf(T, pts[i][0]).id, pieceOf(T, pts[j][0]).id]; } }
    // pit lane strip (s_in - taper .. s_out + taper, lateral wall_lat .. lat + half + 1): distance to any other part of the lap
    let pitClr = 1e9; const PT = T.pit; if (PT) for (let s = PT.s_in - PT.taper; s <= PT.s_out + PT.taper; s += 2) { const q = T.poseAt(s), lx = PT.side * (PT.lat + PT.half), x = q.x - Math.sin(q.th) * lx, y = q.y + Math.cos(q.th) * lx;
      for (const p of pts) { const ds = Math.min(Math.abs(p[0] - T.norm(s)), T.TOTAL - Math.abs(p[0] - T.norm(s))); if (ds < 60) continue; pitClr = Math.min(pitClr, Math.hypot(p[1] - x, p[2] - y)); } }
    const arcs = T.prims.filter(p => p.kind === 'A'), str = T.prims.filter(p => p.kind === 'S');
    out[id] = { total: f(T.TOTAL, 3), halfWidth: T.HW, closure: { dx: T.closure.dx, dy: T.closure.dy, dth: T.closure.dth }, closedLt1e11: Math.abs(T.closure.dx) < 1e-11 && Math.abs(T.closure.dy) < 1e-11 && Math.abs(T.closure.dth) < 1e-11,
      turnDeg: f(arcs.reduce((a, p) => a + p.deg, 0), 6), corners: arcs.map(p => p.id + ':R' + p.R + (p.deg > 0 ? 'L' : 'R') + Math.abs(p.deg)).join(' '), longest: str.slice().sort((a, b) => b.length - a.length).slice(0, 3).map(p => p.id + ' ' + f(p.length, 1)).join(', '),
      straightShare: f(str.reduce((a, p) => a + p.length, 0) / T.TOTAL), minSelfClearM: f(minD, 1), minAt: at, needM: f(2 * T.HW + 2 * T.KERB_W + 2, 1), noCrossing: minD > 2 * T.HW + 2 * T.KERB_W + 2, pitClearM: f(pitClr, 1),
      gates: T.gates.map(g => g.id + '@' + f(g.s, 0)).join(' '), grid: !!M2.GRID[id], trapS: f(T.speed_trap_s, 0), hash: T.hash }; }
  console.log(JSON.stringify(out, null, 1));
}

if (WHAT === 'speed') {
  const track = args[1] || 'gpMonza';
  const mk = () => { const d = mkDriver(track), r = d.run; while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1); if (r.calm && r.calm()) r.kGo -= Math.round((M2.PACK.calm_s + 1) / H); for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1); return r; };
  const key = (r, code, down) => r.handle({ kind: 'key', type: down ? 'keydown' : 'keyup', code, repeat: false, t_req: r.t });
  const place = (r, c, s, v, lat) => { const T = r.T, sn = T.norm(s), p = T.poseAt(sn), N = T.gates.length;
    Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL + sn, lat: lat || 0, v, latV: 0, passes: N + Math.max(1, T.gates.filter(g => g.s <= sn).length), x: p.x - Math.sin(p.th) * (lat || 0), y: p.y + Math.cos(p.th) * (lat || 0), th: p.th, spin: 0, out: 0, delta: 0, beta: 0 }); if (c.isPlayer) { r.r11.u = 0; r.r11.lock = 0; } };
  const T = M2.tracks[track], S0 = T.byId.S0, end = S0.length - 4;
  const run = (w, e, tow) => { const r = mk(), P = r.player(), others = r.cars.filter(c => !c.isPlayer); others.forEach((c, i) => place(r, c, S0.length + 120 + 60 * i, 14, 0)); place(r, P, 6, 24, 0);
    if (tow) place(r, others[0], 6 + 16, 25.5, 0); if (w) key(r, 'KeyW', true); let vmax = 0, vEnd = null, aero = 0, tapped = false, vTow = 0;
    for (let i = 0; i < 14 / H; i++) { if (e && !tapped && P.s > 60) { tapped = true; key(r, 'KeyE', true); for (let k = 0; k < 10; k++) r.advanceToTick(r.k + 1); key(r, 'KeyE', false); }
      r.advanceToTick(r.k + 1); if (P.s > end || pieceOf(T, P.s).id !== 'S0') break; if (P.ctrl && P.ctrl.pedal === 'brake') break; vmax = Math.max(vmax, P.v); vEnd = P.v; aero = Math.max(aero, r.r11.aero); if (tow) vTow = Math.max(vTow, P.draft || 0); }
    return { vMax: f(vmax), kmh: Math.round(vmax * KMH), xMode: f(aero), draft: tow ? f(vTow) : undefined, stoppedAtS: f(P.s, 0) }; };
  const out = { track, S0: f(S0.length, 1), kmhK: KMH, handsOff: run(false, false, false), W: run(true, false, false), W_E: run(true, true, false), W_tow_E: run(true, true, true) };
  // AI terminal speed on S0 (no X-mode for the field)
  { const r = mk(), a = r.cars.find(c => !c.isPlayer), P = r.player(); r.cars.filter(c => !c.isPlayer && c !== a).forEach((c, i) => place(r, c, S0.length + 150 + 60 * i, 14, 0)); place(r, P, S0.length + 90, 14, 0); place(r, a, 6, 24, 0); let vmax = 0;
    for (let i = 0; i < 14 / H; i++) { r.advanceToTick(r.k + 1); if (pieceOf(T, a.s).id !== 'S0') break; vmax = Math.max(vmax, a.v); } out.aiS0 = { vMax: f(vmax), kmh: Math.round(vmax * KMH), who: a.ai.drv.who }; }
  // hands-off flying lap: corner minimum speeds, lap time
  { const r = mk(), P = r.player(); r.cars.filter(c => !c.isPlayer).forEach((c, i) => place(r, c, 30 + 120 * (i + 1), 16, 0)); r.cars.filter(c => !c.isPlayer).forEach(c => { c.pit = null; });
    for (const c of r.cars) if (!c.isPlayer) place(r, c, T.TOTAL * 0.5 + 8 * r.cars.indexOf(c), 15, 0);
    place(r, P, 30, 22, 0); let prevS = P.s, t0 = null, lapT = null; const vmin = {}; let off = 0;
    for (let i = 0; i < 80 / H; i++) { r.advanceToTick(r.k + 1); const s = P.s, crossed = T.fwd(prevS, 60) < T.fwd(prevS, s) && T.fwd(prevS, s) < 30; prevS = s; if (crossed) { if (t0 == null) t0 = r.t; else { lapT = r.t - t0; break; } }
      if (t0 == null) continue; if (P.offroad) off++; const p = pieceOf(T, s); if (p.kind === 'A') vmin[p.id] = Math.min(vmin[p.id] == null ? 99 : vmin[p.id], P.v); }
    out.handsOffLap = { lapT: f(lapT), offroadTicks: off, recoveries: r.recoveries, cornerMinKmh: Object.fromEntries(Object.entries(vmin).map(([k, v]) => [k, Math.round(v * KMH)])), cornerMinMs: Object.fromEntries(Object.entries(vmin).map(([k, v]) => [k, f(v, 1)])) }; }
  out.wallS = f((Date.now() - T0) / 1000, 1);
  console.log(JSON.stringify(out, null, 1));
}

if (WHAT === 'race') {
  const track = args[1] || D12.defaultTrack, laps = +(args[2] || 0) || undefined;
  const D = mkDriver(track, laps), r = D.run, P = r.player(), T = r.T;
  let ms = 0; const send = (down, code) => D.key(ms, down ? 'down' : 'up', code), held = {}, set = (code, on) => { if (!!held[code] === on) return; held[code] = on; send(on, code); };
  const tick = () => { r.advanceToTick(r.k + 1); ms = r.t * 1000; };
  while (r.phase !== 'RUNNING') tick(); for (let i = 0; i < Math.round(0.12 / H); i++) tick(); set('KeyW', true);
  const st = {}; for (const c of r.cars) st[c.id] = { lap: 0, t0: null, laps: [], vmax: 0, off: 0, stuck: 0, stuckMax: 0, pitT: 0, wall: 0 };
  let brk = false, eUp = -1, eTaps = 0, pitDone = false, spreadMax = 0, spreadSum = 0, n = 0, pit0 = null; const pitLog = [];
  const simMax = (laps || r.laps) * 75 + 60, maxSteps = Math.round(simMax / H) + 1000; let steps = 0, lastOrd = null, swaps = 0, swapsP = 0, leadCh = 0, lastLead = null, sideT = 0, nT = 0, posTrace = [];
  while (r.phase !== 'FINISHED' && !r.end && r.t < simMax && steps++ < maxSteps) {
    tick();
    if (r.k % 12 === 0 && r.phase === 'RUNNING') { const cl = r.standings(), ord = cl.map(x => x.id).join(','); if (lastOrd && ord !== lastOrd) { swaps++; if (lastOrd.split(',').indexOf(P.id) !== cl.findIndex(x => x.id === P.id)) swapsP++; } lastOrd = ord;
      if (lastLead && cl[0].id !== lastLead) leadCh++; lastLead = cl[0].id; let sd = false; for (const x of r.cars) for (const y of r.cars) if (x !== y && !x.pit && !y.pit && !x.finished && !y.finished && Math.abs(sg(T, x.s, y.s)) < 2.2 && Math.abs(x.lat - y.lat) > 0.6 && Math.abs(x.lat - y.lat) < 3.2) sd = true; if (sd) sideT++; nT++;
      if (r.k % 1200 === 0) posTrace.push((cl.find(x => x.id === P.id) || {}).pos); } const S = r.r11; if (!S || r.phase !== 'RUNNING') continue;
    for (const c of r.cars) { const q = st[c.id], lap = r.lapOf(c) || 0; if (lap !== q.lap) { if (q.t0 != null && !c.finished) q.laps.push(f(r.t - q.t0)); q.t0 = r.t; q.lap = lap; }
      if (c.finished) continue; if (!c.pit) { q.vmax = Math.max(q.vmax, c.v); if (c.offroad) q.off++; if (c.v < 1.5) { q.stuck++; q.stuckMax = Math.max(q.stuckMax, q.stuck); } else q.stuck = 0; } else q.pitT++; }
    if (!P.finished) { const run = r.cars.filter(c => !c.finished && !c.pit).map(c => c.dist); if (run.length > 1) { const sp = Math.max(...run) - Math.min(...run); spreadMax = Math.max(spreadMax, sp); spreadSum += sp; n++; } }
    if (eUp >= 0 && r.k >= eUp) { send(false, 'KeyE'); eUp = -1; }
    if (P.pit) { if (pit0 == null) pit0 = { t: r.t, lap: r.lapOf(P), to: P.pit.to }; for (const k of ['KeyW', 'KeyS']) set(k, false); brk = false; continue; }
    if (pit0) { pitLog.push({ lap: pit0.lap, to: pit0.to, lossS: f(r.t - pit0.t, 1) }); pit0 = null; }
    const s = P.s, p = pieceOf(T, s), arc = p.kind === 'A', heavy = arc && p.R <= D12.heavyR, into = arc ? T.fwd(p.s0, s) / p.length : 0;
    if (!brk && S.late) brk = true; if (brk && P.v <= (S.vAhead || 0) * 1.02) brk = false;
    let blocked = false; for (const o of r.cars) { if (o === P || o.pit) continue; const g = sg(T, s, o.s); if (g > 0 && g < 4.5 && Math.abs(o.lat - P.lat) < M2.CAR_BODY.width + 0.15 && o.v < P.v + 0.5) blocked = true; }
    const wOn = !brk && !blocked && (!heavy || (into > 0.55 && P.v <= (S.lastAutoV || 0) * 1.04)) && !(S.lock > 0);
    set('KeyS', brk); set('KeyW', wOn && !brk);
    const en = P.en, long = !arc && p.length > 70 && T.fwd(s, p.s0 + p.length) > 75 && T.fwd(p.s0, s) > 4;
    if (en && eUp < 0 && !(r.t < S.pulseUntil) && long && wOn && en.E >= 0.3 * en.cap) { send(true, 'KeyE'); eUp = r.k + Math.round(0.1 / H); eTaps++; }
    const lap = r.lapOf(P) || 0; if (!pitDone && !P.pitReq && lap >= 4 && lap <= 5 && (P.wear || 0) > 0.45 && T.fwd(s, 10) > 150) { send(true, 'KeyP'); send(false, 'KeyP'); pitDone = true; }
  }
  for (const k of ['KeyW', 'KeyS']) set(k, false);
  const ev = r.log.events, cnt = (t, fn) => ev.filter(e => e.type === t && (!fn || fn(e))).length, lead = r.cars.slice().sort((a, b) => b.dist - a.dist)[0];
  const cls = r.standings(), posOf = c => (cls.find(x => x.id === c.id) || {}).pos || 99;
  const rows = r.cars.slice().sort((a, b) => posOf(a) - posOf(b)).map((c, i) => { const q = st[c.id], L = q.laps.slice(1); return { pos: posOf(c), finishT: f(c.finishT, 1), id: c.id, who: c.ai && c.ai.drv ? c.ai.drv.who : 'PLAYER', laps: q.laps.length, best: L.length ? Math.min(...L) : null, avg: L.length ? f(L.reduce((a, b) => a + b, 0) / L.length) : null,
    vmaxKmh: Math.round(q.vmax * KMH), pits: (c.pits || []).length, tyre: c.tyre, recoveries: c.recoveries || 0, offroadS: f(q.off * H, 1), stuckMaxS: f(q.stuckMax * H, 1), gapM: f(lead.dist - c.dist, 0), finished: !!c.finished }; });
  const pl = rows.find(x => x.id === P.id);
  console.log(JSON.stringify({ track, total: f(T.TOTAL, 1), laps: r.laps, simS: f(r.t, 1), wallS: f((Date.now() - T0) / 1000, 1), finished: r.phase === 'FINISHED' || !!r.end, end: r.end ? (r.end.reason || r.end) : null,
    player: { pos: pl.pos, lapTimes: st[P.id].laps, pit: pitLog, eTaps, pulses: r.r11.pulseN, lockups: cnt('q18r11_lockup'), wallTicks: r.r11.wallN, usedE: f(P.en.used, 0), E_end: f(P.en.E / P.en.cap) },
    recoveriesPlayer: r.recoveries, recoveriesAll: rows.reduce((a, x) => a + x.recoveries, 0), crashes: cnt('crash'), contacts: cnt('contact'), contactsPlayer: cnt('contact', e => e.a === P.id || e.b === P.id),
    spreadM: { max: f(spreadMax, 0), mean: f(spreadSum / Math.max(1, n), 0) }, swaps, swapsPlayer: swapsP, leadChanges: leadCh, sideBySideShare: f(sideT / Math.max(1, nT)), playerPosEvery10s: posTrace, hung: steps >= maxSteps, incidents: ev.filter(e => e.type === 'crash' || e.type === 'recover').map(e => [f(e.t, 1), e.type, e.car, e.why || '', e.hit || '', e.v != null ? f(e.v, 1) : '', e.s != null ? f(e.s, 0) : '', ev.filter(x => x.type === 'contact' && (x.a === e.car || x.b === e.car) && x.t > e.t - 6 && x.t <= e.t).map(x => f(x.t, 1) + ' ' + x.a + '>' + x.b + ' ' + x.kind + '/' + x.tier + ' ' + f(x.closing, 1)).join('; '), ev.filter(x => x.type === 'offroad_start' && x.car === e.car && x.t > e.t - 6).map(x => f(x.t, 1)).join(',')]), aiPulses: r.cars.filter(c => !c.isPlayer).map(c => c.id + ':' + ((c.ai && c.ai.mem && c.ai.mem.r11 && c.ai.mem.r11.pulseN) || 0) + '/E' + f(c.en.E / c.en.cap)).join(' '), stamps: ev.filter(e => e.type === 'q18r7_outplay').map(e => e.scene), ghosts: ['q16_ready', 'q17_latch', 'q17_latch_clear', 'q18r10_apex_open', 'q18r7_press', 'q18r7_window'].reduce((a, t) => a + cnt(t), 0), hoRear: 0, aiPitStops: ev.filter(e => e.type === 'pit_exit' && e.car !== P.id).length,
    duel: { peeks: cnt('q18r12_peek'), slams: cnt('q18r8_blocked', e => e.r12), dummies: cnt('q18r12_dummy'), cracks: cnt('q18r12_crack'), nemesis: cnt('nemesis') }, rows }));
}
