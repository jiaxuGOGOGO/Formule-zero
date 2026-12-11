/* Q18 R12 phenomenon probe — short slices on loopGP with the exact browser quick-race spec + R12.
 *   node qa/r12_probe.cjs [dead|energy|handling|duel|all]
 *  dead     : wear 0.99 + front axle broken, hands off for one lap -> offroad / recoveries must be 0
 *  energy   : hands-off background deployment must be 0; 0.08 s E taps latch a 2.5 s pulse (also after several pulses in the lap); ghost events silent
 *  handling : A/D release return, alongside corridor, W flat through T2, kerb hook vs hands-off, W held through the T1 apex
 *  duel     : peek before the pull-out, door on a brute, fox dummy on an early block, pressure crack + nemesis
 * Diagnostic: a scripted player is not a human. */
'use strict';
const T0 = Date.now();
const fs = require('fs'), path = require('path');
const { Driver, M2 } = require('../tests/driver');
if (!M2.q12Strategy) require('../src/q12_strategy.js');
const H = M2.TIME.h_s, args = process.argv.slice(2), WHAT = args.find(x => !x.startsWith('-')) || 'all', R12 = !args.includes('--r11');
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(src)[1]);
const f = (x, n = 2) => x == null || !Number.isFinite(x) ? null : +x.toFixed(n);
function mk() {
  let spec = Object.assign({}, Q, { parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 8, wind_physics: true, fb13: false, q11_duel: true,
    q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard', q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true,
    q18_r11: true, track: 'loopGP', laps: M2.Q18R11.laps }, R12 ? { q18_r12: true } : {});
  spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
  const r = new Driver(spec).run;
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  if (r.calm && r.calm()) r.kGo -= Math.round((M2.PACK.calm_s + 1) / H);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  return r;
}
const key = (r, code, down) => r.handle({ kind: 'key', type: down ? 'keydown' : 'keyup', code, repeat: false, t_req: r.t });
const step = (r, n) => { for (let i = 0; i < n; i++) r.advanceToTick(r.k + 1); };
const tap = (r, code, s) => { key(r, code, true); let on = 0; for (let i = 0; i < Math.max(1, Math.round(s / H)); i++) { const e = r.player().en, u0 = e ? e.used : 0; r.advanceToTick(r.k + 1); if (e && e.used > u0) on++; } key(r, code, false); return on; };   // returns the boosted ticks during the press
const place = (r, c, s, v, lat) => { const T = r.T, sn = T.norm(s), p = T.poseAt(sn), N = T.gates.length;
  Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL + sn, lat: lat || 0, v, latV: 0, passes: N + Math.max(1, T.gates.filter(g => g.s <= sn).length), x: p.x - Math.sin(p.th) * (lat || 0), y: p.y + Math.cos(p.th) * (lat || 0), th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  if (c.isPlayer && r.r11) { r.r11.u = (lat || 0) / Math.max(0.5, T.HW - M2.CAR_BODY.width / 2); r.r11.lock = 0; } };
const park = (r, keep) => r.cars.filter(c => !c.isPlayer && !(keep || []).includes(c.id)).forEach((c, i) => place(r, c, 330 + 80 * i, 16, 0));
const car = (r, id) => r.cars.find(c => c.id === id);
const pieceOf = (T, s) => T.prims.find(p => s >= p.s0 && s < p.s0 + p.length) || T.prims[T.prims.length - 1];
const evN = (r, t, fn) => r.log.events.filter(e => e.type === t && (!fn || fn(e))).length;
const sg = (T, a, b) => { const g = T.fwd(a, b); return g > T.TOTAL / 2 ? g - T.TOTAL : g; };
const out = { r12: R12 };
/* one lap from s = 30; ctl(r, P, i) may press keys */
function lap(prep, ctl, maxS) {
  const r = mk(), T = r.T, P = r.player(); park(r); place(r, P, 30, 20, 0); if (prep) prep(r, P);
  const st = { t0: null, lapT: null, offTicks: 0, outMax: 0, vTop: 0, latMax: 0, pieces: {} }; let prevS = P.s; const E0 = P.en ? P.en.used : 0, ev0 = r.log.events.length;
  for (let i = 0; i < (maxS || 75) / H; i++) { if (ctl) ctl(r, P, i); r.advanceToTick(r.k + 1); if (r.phase !== 'RUNNING') break;
    const s = P.s, crossed = T.fwd(prevS, 60) < T.fwd(prevS, s) && T.fwd(prevS, s) < 30; prevS = s;
    if (crossed) { if (st.t0 == null) st.t0 = r.t; else { st.lapT = r.t - st.t0; break; } }
    if (P.offroad) st.offTicks++; st.outMax = Math.max(st.outMax, P.out || 0); st.vTop = Math.max(st.vTop, P.v); st.latMax = Math.max(st.latMax, Math.abs(P.lat));
    const p = pieceOf(T, s), q = st.pieces[p.id] || (st.pieces[p.id] = { vmin: 99 }); q.vmin = Math.min(q.vmin, P.v); }
  const ev = r.log.events.slice(ev0), n = t => ev.filter(e => e.type === t).length;
  return { r, P, res: { lapT: f(st.lapT), offroadTicks: st.offTicks, outMax: st.outMax, recoveries: r.recoveries, carRecoveries: P.recoveries, vTop: f(st.vTop, 1), latMax: f(st.latMax), wallN: r.r11 ? r.r11.wallN || 0 : null, lockups: n('q18r11_lockup'),
    usedE: P.en ? f(P.en.used - E0, 3) : null, E: P.en ? f(P.en.E / P.en.cap, 3) : null, wear: f(P.wear, 3), vmin: Object.fromEntries(Object.entries(st.pieces).map(([k, q]) => [k, f(q.vmin, 1)])),
    ghosts: { q16_ready: n('q16_ready'), q17_latch: n('q17_latch'), q17_latch_clear: n('q17_latch_clear'), apex_open: n('q18r10_apex_open'), r7_press: n('q18r7_press') } } };
}

if (WHAT === 'dead' || WHAT === 'all') {
  const d = lap((r, P) => { P.wear = 0.99; if (P.axle7) { P.axle7.front = 1; P.axle7.frontBroken = true; } });
  out.dead = Object.assign({ axle7: !!d.P.axle7, frontBroken: !!(d.P.axle7 && d.P.axle7.frontBroken), gk: d.r.r11 ? f(d.r.r11.gk, 3) : null }, d.res);
  out.dead.pass = d.res.lapT != null && d.res.offroadTicks === 0 && d.res.recoveries === 0;
}
if (WHAT === 'energy' || WHAT === 'all') {
  const h = lap(null, (r, P, i) => { if (i === 600) { key(r, 'Space', true); key(r, 'Space', false); } });
  out.handsOff = h.res; out.handsOff.effT = h.P.en ? Object.fromEntries(Object.entries(h.P.en.effT).map(([k, v]) => [k, f(v * H, 1)])) : null;
  out.handsOff.pass = h.res.usedE === 0 && h.res.offroadTicks === 0 && Object.values(h.res.ghosts).every(x => x === 0);
  // single 0.08 s tap on S0 with the battery at 20 % vs no tap (W held in both)
  const run1 = (doTap, frac) => { const r = mk(), P = r.player(); park(r); place(r, P, 15, 22, 0); P.en.E = frac * P.en.cap; key(r, 'KeyW', true); step(r, 24);
    const t0 = r.t; let on = doTap ? tap(r, 'KeyE', 0.08) : 0, v200 = null, t200 = null, first = null, last = null;
    for (let i = 0; i < 7 / H; i++) { const u0 = P.en.used; r.advanceToTick(r.k + 1); if (P.en.used > u0) { on++; if (first == null) first = r.t; last = r.t; } if (v200 == null && P.s >= 200) { v200 = P.v; t200 = r.t - t0; break; } }
    return { pulseS: f(on * H), v200: f(v200, 2), t200: f(t200, 3), pulseN: r.r11.pulseN, denyN: r.r11.denyN, Eend: f(P.en.E / P.en.cap, 3) }; };
  const a = run1(true, 0.20), b = run1(false, 0.20), lowTap = run1(true, 0.10), edge = run1(true, 0.15);
  out.tap = { tap008_at20: a, noTap: b, dv200: f(a.v200 - b.v200), dt200: f(b.t200 - a.t200, 3), tap_at15: edge, tap_at10: lowTap };
  // several pulses in one lap, then a 0.08 s tap at 20 %
  { const r = mk(), P = r.player(); park(r); place(r, P, 15, 22, 0); key(r, 'KeyW', true); const rows = [];
    for (let n = 0; n < 4; n++) { if (n === 3) P.en.E = 0.20 * P.en.cap; const e0 = P.en.E / P.en.cap, n0 = r.r11.pulseN; let on = tap(r, 'KeyE', 0.08);
      for (let i = 0; i < 3.2 / H; i++) { const u0 = P.en.used; r.advanceToTick(r.k + 1); if (P.en.used > u0) on++; if (P.s > 215 && P.s < 400) { key(r, 'KeyW', false); place(r, P, 15, 22, 0); key(r, 'KeyW', true); } }
      rows.push({ E0: f(e0, 2), latched: r.r11.pulseN > n0, pulseS: f(on * H) }); }
    out.multiTap = { rows, lapCap: P.en.lapCap > 1e9 ? 'exempt' : f(P.en.lapCap, 0), lock: P.en.lock, pass: rows.every(x => x.latched && x.pulseS >= 2.49) }; }
  // second tap cancels
  { const r = mk(), P = r.player(); park(r); place(r, P, 15, 22, 0); key(r, 'KeyW', true); tap(r, 'KeyE', 0.08); step(r, Math.round(0.8 / H)); tap(r, 'KeyE', 0.08); let on = 0; for (let i = 0; i < 2 / H; i++) { const u0 = P.en.used; r.advanceToTick(r.k + 1); if (P.en.used > u0) on++; } out.cancel = { boostTicksAfterSecondTap: on }; }
  // S harvest 2.2x vs hands-off auto brake into T1
  { const hv = sKey => { const r = mk(), P = r.player(); park(r); place(r, P, 150, 29, 0); P.en.E = 0.05 * P.en.cap; const h0 = P.en.harvested; let pressed = false;
      for (let i = 0; i < 6 / H; i++) { if (sKey && !pressed && P.ctrl && P.ctrl.pedal === 'brake') { pressed = true; key(r, 'KeyS', true); } if (pressed && P.v < 12) { key(r, 'KeyS', false); pressed = false; sKey = false; } r.advanceToTick(r.k + 1); if (pieceOf(r.T, P.s).id === 'S1') break; }
      return f(P.en.harvested - h0, 1); }; const hs = hv(true), ha = hv(false); out.harvest = { withS: hs, auto: ha, ratio: f(hs / Math.max(1e-6, ha)) }; }
}
if (WHAT === 'handling' || WHAT === 'all') {
  const Hd = out.handling = {};
  { const r = mk(), P = r.player(); park(r); place(r, P, 20, 26, 0); key(r, 'KeyW', true); key(r, 'KeyA', true); step(r, Math.round(1.2 / H)); key(r, 'KeyA', false); const lat0 = P.lat, t0 = r.t; let tBack = null, over = 0, brk = 0;
    for (let i = 0; i < 5 / H; i++) { r.advanceToTick(r.k + 1); if (tBack == null && Math.abs(P.lat) < 0.3) tBack = r.t - t0; over = Math.min(over, P.lat); if (P.ctrl.pedal === 'brake') brk++; if (P.s > 215) break; }
    Hd.release = { latAtRelease: f(lat0), backS: f(tBack), overshoot: f(over), brakeTicks: brk }; }
  { const r = mk(), P = r.player(), o = car(r, 'AI-3'); park(r, ['AI-3']); place(r, P, 20, 25, 1.6); place(r, o, 20.4, 25, -0.4);   // the rival sits between the player and the natural line (centre): a naive return would hit it
    let minClr = 9, c0 = evN(r, 'contact', e => e.a === P.id || e.b === P.id), ticks = 0;
    for (let i = 0; i < 4 / H; i++) { r.advanceToTick(r.k + 1); const g = sg(r.T, P.s, o.s); if (Math.abs(g) < 3.2) { ticks++; minClr = Math.min(minClr, Math.abs(o.lat - P.lat) - M2.CAR_BODY.width); } if (P.s > 215) break; }
    Hd.beside = { rivalLat: f(o.lat), playerLatEnd: f(P.lat), minClearM: f(minClr), besideS: f(ticks * H), contacts: evN(r, 'contact', e => e.a === P.id || e.b === P.id) - c0 }; }
  { const r = mk(), T = r.T, P = r.player(), t2 = T.byId.T2; park(r); r.cars.filter(c => !c.isPlayer).forEach((c, i) => place(r, c, 600 + 25 * i, 16, 0)); place(r, P, t2.s0 - 70, 22, 0); key(r, 'KeyW', true);
    let off = 0, outMax = 0, vmin = 99, aeroIn = 1, aeroS1 = 0, brk = 0, cst = 0, n = 0, latMx = 0, vIn = null;
    for (let i = 0; i < 12 / H; i++) { r.advanceToTick(r.k + 1); const p = pieceOf(T, P.s); if (P.offroad) off++; outMax = Math.max(outMax, P.out || 0); if (p.id === 'S1') aeroS1 = Math.max(aeroS1, r.r11.aero);
      if (p.id === 'T2') { if (vIn == null) vIn = P.v; latMx = Math.max(latMx, Math.abs(P.lat)); n++; vmin = Math.min(vmin, P.v); if (T.fwd(t2.s0, P.s) > 8) aeroIn = Math.min(aeroIn, 1 - r.r11.aero); if (P.ctrl.pedal === 'brake') brk++; if (P.ctrl.pedal === 'coast') cst++; } if (p.id === 'S2') break; }
    Hd.t2W = { vEntry: f(vIn, 1), latMax: f(latMx), wallN: r.r11.wallN, offroadTicks: off, outMax, vminT2: f(vmin, 1), wingOpenOnS1: f(aeroS1), wingClosedInT2: f(aeroIn), brakeShareT2: f(brk / Math.max(1, n)), coastShareT2: f(cst / Math.max(1, n)), lockups: evN(r, 'q18r11_lockup'), recoveries: r.recoveries }; }
  { const through = hook => { const r = mk(), T = r.T, P = r.player(), c5 = T.byId.T5; park(r); r.cars.filter(c => !c.isPlayer).forEach((c, i) => place(r, c, 100 + 25 * i, 16, 0)); place(r, P, c5.s0 - 90, 26, 0); const t0 = r.t; let tEnd = null, vmin = 99, hookT = 0, off = 0, kd = false;
      for (let i = 0; i < 14 / H; i++) { const d = T.fwd(P.s, c5.s0), into = T.fwd(c5.s0, P.s), inArc = into < c5.length, want = hook && (d < 30 || (inArc && into < 0.8 * c5.length)); const code = c5.sg > 0 ? 'KeyA' : 'KeyD'; if (want !== kd) { kd = want; key(r, code, want); }
        r.advanceToTick(r.k + 1); if (r.r11.hook) hookT++; if (P.offroad) off++; if (pieceOf(T, P.s).id === 'T5') vmin = Math.min(vmin, P.v); if (T.fwd(c5.s0, P.s) > c5.length + 45 && T.fwd(c5.s0, P.s) < 300) { tEnd = r.t - t0; break; } }
      return { t: f(tEnd, 3), vApex: f(vmin, 2), hookS: f(hookT * H), offroadTicks: off }; };
    const a = through(false), b = through(true); Hd.kerbHook = { handsOff: a, insideKey: b, gainS: f(a.t - b.t, 3), dvApex: f(b.vApex - a.vApex) }; }
  { const t1 = w => { const r = mk(), T = r.T, P = r.player(), c1 = T.byId.T1; park(r); place(r, P, c1.s0 - 125, 28, 0); if (w) key(r, 'KeyW', true); const t0 = r.t; let tEnd = null, off = 0, outMax = 0, vmin = 99, latMax = 0, scr = 0;
      for (let i = 0; i < 16 / H; i++) { r.advanceToTick(r.k + 1); if (P.offroad) off++; outMax = Math.max(outMax, P.out || 0); latMax = Math.max(latMax, Math.abs(P.lat)); scr = Math.max(scr, r.r11.screech || 0); if (pieceOf(T, P.s).id === 'T1') vmin = Math.min(vmin, P.v); if (T.fwd(c1.s0, P.s) > c1.length + 50 && T.fwd(c1.s0, P.s) < 300) { tEnd = r.t - t0; break; } }
      return { t: f(tEnd, 3), vminT1: f(vmin, 1), offroadTicks: off, outMax, latMax: f(latMax), screech: f(scr), lockups: evN(r, 'q18r11_lockup'), wallN: r.r11.wallN || 0, recoveries: r.recoveries }; };
    const a = t1(false), b = t1(true); Hd.t1W = { handsOff: a, wHeld: b, lossS: f(b.t - a.t, 3) }; }
}
if (WHAT === 'duel' || WHAT === 'all') {
  const D = out.duel = {};
  // peek + door on a brute (AI-2): player cruising hands-off on S0, covers the side the rival shows
  { const r = mk(), T = r.T, P = r.player(), o = car(r, 'AI-2'); park(r, ['AI-2']); place(r, P, 30, 24, 0); place(r, o, 12, 27.5, 0);
    let tPeek = null, side = 0, tOut = null, covered = false, kd = null, minGap = 99;
    for (let i = 0; i < 8 / H; i++) { r.advanceToTick(r.k + 1); const g = sg(T, o.s, P.s); if (g > 0) minGap = Math.min(minGap, g);
      const e = r.log.events.find(x => x.type === 'q18r12_peek' && x.car === o.id); if (e && tPeek == null) { tPeek = e.t; side = e.side; }
      if (tPeek != null && tOut == null && Math.abs(o.lat - P.lat) > M2.CAR_BODY.width) tOut = r.t;
      if (tPeek != null && !covered && r.t - tPeek > 0.5) { covered = true; kd = side > 0 ? 'KeyA' : 'KeyD'; key(r, kd, true); }
      if (kd && r.t - tPeek > 1.6) { key(r, kd, false); kd = null; } if (P.s > 235) break; }
    D.brute = { driver: o.ai.drv.who, kind: o.ai.mem.r11 && o.ai.mem.r11.kind, peekT: f(tPeek), peekToClearS: tOut != null && tPeek != null ? f(tOut - tPeek) : null, laneRateMax: null, slam: evN(r, 'q18r8_blocked', e => e.car === o.id), doorStamp: evN(r, 'q18r7_outplay', e => e.scene === 'door_slam' && e.victimId === o.id), nemesis: !!o.nemesis, passed: sg(T, P.s, o.s) > 0, minGap: f(minGap), contacts: evN(r, 'contact', e => e.a === P.id || e.b === P.id) }; }
  // same approach, player does nothing: peek lead time and lane-change rate
  { const r = mk(), T = r.T, P = r.player(), o = car(r, 'AI-1'); park(r, ['AI-1']); place(r, P, 30, 24, 0); place(r, o, 12, 27.5, 0); let tPeek = null, tOut = null, rate = 0, latPrev = o.lat, offAtPeek = null; const tStart = r.t;
    for (let i = 0; i < 8 / H; i++) { r.advanceToTick(r.k + 1); rate = Math.max(rate, Math.abs(o.lat - latPrev) / H); latPrev = o.lat; const e = r.log.events.find(x => x.type === 'q18r12_peek' && x.car === o.id); if (e && tPeek == null) { tPeek = e.t; offAtPeek = Math.abs(o.lat - P.lat); }
      if (tPeek != null && tOut == null && Math.abs(o.lat - P.lat) > 1.2) tOut = r.t; if (sg(T, P.s, o.s) > 3 || P.s > 235) break; }
    D.peek = { driver: o.ai.drv.who, peekAfterS: tPeek != null ? f(tPeek - tStart) : null, latOffAtPeek: f(offAtPeek), peekT: f(tPeek), peekToClearS: tOut != null && tPeek != null ? f(tOut - tPeek) : null, latRateMax: f(rate), passed: sg(T, P.s, o.s) > 0, view: { peekN: r.r11.peekN } }; }
  // fox dummy (AI-5): player parks on the inside 130 m before T1
  { const r = mk(), T = r.T, P = r.player(), o = car(r, 'AI-5'), c1 = T.byId.T1; park(r, ['AI-5']); const ins = c1.sg * 2.6; place(r, P, c1.s0 - 135, 25, ins); place(r, o, c1.s0 - 145, 25.5, ins * 0.5); const kc = c1.sg > 0 ? 'KeyA' : 'KeyD'; key(r, kc, true);
    let latOut = 0, tD = null;
    for (let i = 0; i < 14 / H; i++) { r.advanceToTick(r.k + 1); const e = r.log.events.find(x => x.type === 'q18r12_dummy' && x.car === o.id); if (e && tD == null) tD = e.t; if (tD != null) latOut = Math.min(latOut, c1.sg * o.lat);
      if (T.fwd(c1.s0, P.s) < c1.length && T.fwd(c1.s0, P.s) > 0.6 * c1.length) key(r, kc, false); if (T.fwd(c1.s0, o.s) > c1.length + 70 && T.fwd(c1.s0, o.s) < 300) break; }
    const sw = r.log.events.find(x => x.type === 'q18r12_switchback' && x.car === o.id);
    D.fox = { driver: o.ai.drv.who, kind: o.ai.mem.r11 && o.ai.mem.r11.kind, dummy: tD != null, dummyAtM: tD != null ? r.log.events.find(x => x.type === 'q18r12_dummy').dCorner : null, wentOutsideM: f(-latOut), switchback: !!sw, passedOnExit: sw ? sw.passed : null, contacts: evN(r, 'contact', e => e.a === P.id || e.b === P.id) }; }
  // pressure: sit on AI-2's gearbox down S0 -> it cracks at T1
  { const r = mk(), T = r.T, P = r.player(), o = car(r, 'AI-2'), c1 = T.byId.T1; park(r, ['AI-2']); place(r, o, 22, 23, 0); place(r, P, 13, 23, 0.3); let w = false, outMax = 0, latWide = 0, lockT = 0;
    let ak = false; const kc1 = c1.sg > 0 ? 'KeyA' : 'KeyD';
    for (let i = 0; i < 16 / H; i++) { const g = sg(T, P.s, o.s), ii = T.fwd(c1.s0, P.s), want = (g > 7 && T.fwd(P.s, c1.s0) > 70 && T.fwd(P.s, c1.s0) < 400) || (ii > 0.6 * c1.length && ii < c1.length + 70); if (want !== w) { w = want; key(r, 'KeyW', w); }
      { const dC = T.fwd(P.s, c1.s0), into = T.fwd(c1.s0, P.s), wantA = dC < 25 || into < 0.85 * c1.length; if (wantA !== ak) { ak = wantA; key(r, kc1, ak); } }
      r.advanceToTick(r.k + 1); if (o.r11Lock) lockT++; outMax = Math.max(outMax, o.out || 0); if (pieceOf(T, o.s).id === 'T1' || pieceOf(T, o.s).id === 'S1') latWide = Math.max(latWide, -c1.sg * o.lat); if (T.fwd(c1.s0, P.s) > c1.length + 60 && T.fwd(c1.s0, P.s) < 300) break; }
    D.pressure = { driver: o.ai.drv.who, crack: evN(r, 'q18r12_crack', e => e.car === o.id), lockAtCorner: evN(r, 'q18r7_punish', e => e.victimId === o.id && e.r12), lockS: f(lockT * H), ranWideM: f(latWide), rivalOutMax: outMax, playerAhead: sg(T, P.s, o.s) < 0, stamp: r.log.events.filter(e => e.type === 'q18r7_outplay' && e.victimId === o.id).map(e => e.scene), nemesis: !!o.nemesis, nemLapsLeft: o.r12NemD != null ? f((o.r12NemD - o.dist) / T.TOTAL) : null, rivalRecoveries: o.recoveries, contacts: evN(r, 'contact', e => e.a === P.id || e.b === P.id) }; }
}
out.wallS = f((Date.now() - T0) / 1000, 1);
console.log(JSON.stringify(out, null, 1));
