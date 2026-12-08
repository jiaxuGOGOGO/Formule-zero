/* Q18 R11 probe — short slices (< 3.5 s wall each) on loopGP with the R11 player controller.
 *   node qa/r11_probe.cjs [lap|weave|late|tow|all] [--track=loopGP|loopB] [--off]
 *  lap   : one flying lap hands-off (cruise + auto brake) vs active (W on straights, S at the boards, A/D out-in-out, E on exits)
 *  weave : full throttle on S0 while tapping A / D (+-2.5 m) — brake output must stay 0.00, speed loss < 0.4 m/s
 *  late  : W held through T1 without lifting -> lock-up event, time loss >= 1.0 s vs the hands-off lap through the same piece
 *  tow   : an AI closing in the tow on S0 / S3 — count its brake applications on the straight (> 65 m from the corner) and its pull-out
 * Diagnostic: a scripted player is not a human. */
'use strict';
const T0 = Date.now();
const { Driver, M2 } = require('../tests/driver'), plan = require('./q17/plan.json');
const H = M2.TIME.h_s, args = process.argv.slice(2), opt = (k, d) => { const a = args.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : d; };
const WHAT = args.find(x => !x.startsWith('-')) || 'all', OFF = args.includes('--off'), TRACK = opt('track', 'loopGP');
const f = (x, n = 2) => x == null || !Number.isFinite(x) ? null : +x.toFixed(n);
function mk(ids) {
  const sp = Object.assign({}, plan.baseSpec, { driver: 'D2', seed: 8, q12_route: 'SH', q11_duel: true, parts: Object.assign({}, plan.baseSpec.parts, { tyre: 'T1' }),
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', ai_ids: ids || ['AI-1', 'AI-4'], q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true },
    OFF ? { track: 'loopB' } : { q18_r11: true, track: TRACK, laps: 8 });
  const r = new Driver(sp).run;
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  if (r.calm()) r.kGo -= Math.round((M2.PACK.calm_s + 1) / H);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  return r;
}
const key = (r, code, down) => r.handle({ kind: 'key', type: down ? 'keydown' : 'keyup', code, repeat: false, t_req: r.t });
const place = (r, c, s, v, lat) => { const T = r.T, sn = T.norm(s), p = T.poseAt(sn), N = T.gates.length;
  Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL + sn, lat: lat || 0, v, latV: 0, passes: N + Math.max(1, T.gates.filter(g => g.s <= sn).length), x: p.x - Math.sin(p.th) * (lat || 0), y: p.y + Math.cos(p.th) * (lat || 0), th: p.th, spin: 0, out: 0, delta: 0, beta: 0 }); };
const pieceOf = (T, s) => T.prims.find(p => s >= p.s0 && s < p.s0 + p.length) || T.prims[T.prims.length - 1];
const out = { track: TRACK, off: OFF };

function lapRun(active) {
  const r = mk(), T = r.T, P = r.player(); place(r, P, 30, 20); r.cars.filter(c => c !== P).forEach((c, i) => place(r, c, 30 + 250 * (i + 1), 18));
  const st = { t0: null, lapT: null, vTop: 0, brkStraight: 0, pieces: {}, lock: 0, held: {} };
  const set = (code, on) => { if (!!st.held[code] === on) return; st.held[code] = on; key(r, code, on); };
  let prevS = P.s, done = false;
  for (let i = 0; i < 90 / H && !done; i++) {
    r.advanceToTick(r.k + 1); if (r.phase !== 'RUNNING') break;
    const s = P.s, p = pieceOf(T, s), S11 = r.r11, vs = S11 ? M2.q18R11.vSafe(r, s, S11.u) : null;
    if (active && S11) {
      const kap = p.kind === 'A', nxt = T.prims.find(q => q.kind === 'A' && T.fwd(s, q.s0) > 0 && T.fwd(s, q.s0) < 80);
      const dBrake = nxt ? T.fwd(s, nxt.s0) : 999, vIn = nxt ? M2.q18R11.vSafe(r, nxt.s0 + 2, 0.6) : 0, need = (P.v * P.v - vIn * vIn) / (2 * Math.max(0.5, P.mu || 1.2) * 0.9);
      // W on straights until the real braking distance (late by 4 m), then S; A/D: outside before the corner, inside at the apex
      // scan the braking horizon: the first station ahead where the car could not slow to v_safe in time (a human reads the boards)
      const aMax = 0.92 * (P.P.grip * 0.97 + (P.P.downforce_k || 0) * P.v * P.v); let must = false, vN = 99;
      for (let dd = 4; dd <= 130; dd += 4) { const vv = M2.q18R11.vSafe(r, s + dd, S11.u); if (vv < vN) vN = vv; if (P.v > vv && (P.v * P.v - vv * vv) / (2 * aMax) >= dd - 2) { must = true; break; } }
      const dNeed = must ? 1e9 : 0;
      // brake when the envelope says so; hold S until the car is down to the lane speed (hysteresis: no W/S flicker)
      if (!st.brakingOn && must) st.brakingOn = true;
      if (st.brakingOn && (P.v <= vN * 1.02 || kap)) st.brakingOn = false;
      const braking = st.brakingOn;
      set('KeyW', !kap && !braking); set('KeyS', !!braking && !kap);
      const sg = nxt ? nxt.sg : (kap ? p.sg : 0);
      if (nxt && dBrake < 60 && !kap) { set(sg > 0 ? 'KeyD' : 'KeyA', true); set(sg > 0 ? 'KeyA' : 'KeyD', false); }        // outside on entry (left corner -> go right)
      else if (kap) { set(p.sg > 0 ? 'KeyA' : 'KeyD', T.fwd(p.s0, s) < p.length * 0.55); set(p.sg > 0 ? 'KeyD' : 'KeyA', false); }   // inside to the apex, then release (relax out)
      else { set('KeyA', false); set('KeyD', false); }
      const exit = p.kind === 'S' && p.length > 60 && !braking && P.en && P.en.E > 0.25 * P.en.cap; set('KeyE', !!exit);   // ERS on the long straights
    }
    const crossed = T.fwd(prevS, 60) < T.fwd(prevS, s) && T.fwd(prevS, s) < 30; prevS = s;
    if (crossed) { if (st.t0 == null) st.t0 = r.t; else { st.lapT = r.t - st.t0; done = true; break; } }
    if (st.t0 == null) continue;
    st.vTop = Math.max(st.vTop, P.v);
    const q = st.pieces[p.id] || (st.pieces[p.id] = { n: 0, brk: 0, vmin: 99, vmax: 0 }); q.n++; if (P.ctrl && P.ctrl.pedal === 'brake') q.brk++; q.vmin = Math.min(q.vmin, P.v); q.vmax = Math.max(q.vmax, P.v);
    if (p.kind === 'S' && P.ctrl && P.ctrl.pedal === 'brake' && T.fwd(s, p.s0 + p.length) > 65) st.brkStraight++;
  }
  for (const c of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyE']) if (st.held[c]) key(r, c, false);
  const ev = r.log.events; st.lock = ev.filter(e => e.type === 'q18r11_lockup').length;
  const pcs = {}; for (const [id, q] of Object.entries(st.pieces)) pcs[id] = { brk: Math.round(100 * q.brk / q.n) + '%', vmin: f(q.vmin, 1), vmax: f(q.vmax, 1) };
  return { lapT: f(st.lapT), vTop: f(st.vTop, 1), brakeTicksOnStraightMid: st.brkStraight, lockups: st.lock, pieces: pcs, E: P.en ? f(P.en.E / P.en.cap) : null, wear: f(P.wear, 3), mode: r.r11 ? r.r11.mode : null };
}
if (WHAT === 'lap' || WHAT === 'all') { out.lapHandsOff = lapRun(false); out.lapActive = lapRun(true);
  out.lapGain = out.lapHandsOff.lapT != null && out.lapActive.lapT != null ? f(out.lapHandsOff.lapT - out.lapActive.lapT) : null; }

if (WHAT === 'weave' || WHAT === 'all') {
  const r = mk(), T = r.T, P = r.player(); place(r, P, 20, 26); r.cars.filter(c => c !== P).forEach((c, i) => place(r, c, 300 + 150 * i, 18));
  key(r, 'KeyW', true); let brk = 0, n = 0, v0 = null, vMin = 99, latMin = 9, latMax = -9, side = 1, lastSw = r.t;
  for (let i = 0; i < 8 / H; i++) { r.advanceToTick(r.k + 1); if (P.s > 200) break;
    if (r.t - lastSw > 1.6) { lastSw = r.t; key(r, side > 0 ? 'KeyA' : 'KeyD', false); side = -side; key(r, side > 0 ? 'KeyA' : 'KeyD', true); }
    if (P.s > 60) { n++; if (P.ctrl && P.ctrl.pedal === 'brake') brk++; if (v0 == null) v0 = P.v; vMin = Math.min(vMin, P.v); latMin = Math.min(latMin, P.lat); latMax = Math.max(latMax, P.lat); } }
  out.weave = { brakeTicks: brk, ticks: n, brakeShare: f(brk / Math.max(1, n), 3), latRange: [f(latMin), f(latMax)], vStart: f(v0, 1), vEnd: f(P.v, 1), vDropMax: f((v0 || 0) - vMin, 2) };
}
if (WHAT === 'late' || WHAT === 'all') {
  const r = mk(), T = r.T, P = r.player(); place(r, P, 120, 28); r.cars.filter(c => c !== P).forEach((c, i) => place(r, c, 400 + 150 * i, 18));
  key(r, 'KeyW', true); let vApex = null, out1 = 0, t0 = r.t, tS1 = null;
  for (let i = 0; i < 12 / H; i++) { r.advanceToTick(r.k + 1); const p = pieceOf(T, P.s); if (p.id === 'T1' && (vApex == null || P.v < vApex)) vApex = P.v; if (P.out > out1) out1 = P.out; if (p.id === 'S1' && tS1 == null) tS1 = r.t - t0; if (p.id === 'T2') break; }
  const ev = r.log.events; out.late = { lockups: ev.filter(e => e.type === 'q18r11_lockup').length, vApexT1: f(vApex, 1), outMax: f(out1, 2), tToS1: f(tS1) };
  // reference: hands off from the same spot
  const r2 = mk(), P2 = r2.player(); place(r2, P2, 120, 28); r2.cars.filter(c => c !== P2).forEach((c, i) => place(r2, c, 400 + 150 * i, 18));
  let vA2 = null, t02 = r2.t, tS12 = null; for (let i = 0; i < 12 / H; i++) { r2.advanceToTick(r2.k + 1); const p = pieceOf(r2.T, P2.s); if (p.id === 'T1' && (vA2 == null || P2.v < vA2)) vA2 = P2.v; if (p.id === 'S1' && tS12 == null) tS12 = r2.t - t02; if (p.id === 'T2') break; }
  out.late.ref = { vApexT1: f(vA2, 1), tToS1: f(tS12) }; out.late.lossS = tS1 != null && tS12 != null ? f(tS1 - tS12) : null;
}
if (WHAT === 'tow' || WHAT === 'all') {
  const r = mk(['AI-1', 'AI-2']), T = r.T, P = r.player(), A1 = r.cars.find(c => c.id === 'AI-1'), A2 = r.cars.find(c => c.id === 'AI-2');
  // player cruising hands-off on S0 at 24, AI-1 closing from 22 m behind at 27
  place(r, P, 40, 24, 0); place(r, A1, 18, 27, 0); place(r, A2, 400, 20, 0);
  let brkStraight = 0, pulled = false, minGap = 99, passed = false, cushions0 = r.log.events.filter(e => e.type === 'cushion').length;
  for (let i = 0; i < 9 / H; i++) { r.advanceToTick(r.k + 1); const g = T.fwd(A1.s, P.s); if (g > T.TOTAL / 2) passed = true; if (!passed) minGap = Math.min(minGap, g);
    const p = pieceOf(T, A1.s); if (p.kind === 'S' && T.fwd(A1.s, p.s0 + p.length) > 65 && A1.ctrl && A1.ctrl.pedal === 'brake') brkStraight++;
    if (Math.abs(A1.lat - P.lat) > M2.CAR_BODY.width + 0.3 && g < 12 && g > -3) pulled = true; if (A1.s > 240) break; }
  out.tow = { aiBrakeTicksOnStraight: brkStraight, pulledOut: pulled, minGap: f(minGap), passed, cushions: r.log.events.filter(e => e.type === 'cushion').length - cushions0, reasons: Object.entries((A1.ai && A1.ai.mem && A1.ai.mem.q16Control) ? { last: A1.ai.mem.q16Control.reason } : {}) };
}
out.wallS = f((Date.now() - T0) / 1000, 1);
console.log(JSON.stringify(out));
