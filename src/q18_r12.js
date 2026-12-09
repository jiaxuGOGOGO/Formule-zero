/* Q18 R12 — layered on the R11 real-time controller (spec.q18_r12 on top of spec.q18_r11; ?r12=off -> R11 unchanged).
 * Deterministic simulation state only (S = run.r11 with S.r12 === true); nothing reads wall time or the DOM.
 *
 *  - live envelope: v_safe_live = v_safe_static * sqrt(clamp(tyreGrip * axleFrontK * (1 - dmgG), gripLo, gripHi)); the brake
 *    point is a forward horizon scan with the live deceleration, so a worn / damaged car brakes earlier instead of flying off.
 *  - pedals: none = 0.84 cruise on the middle 50 % of the road, auto-brake to 0.92 v_safe_live, follows the car ahead;
 *    W = full power, X-mode wing (drag x0.65) on low lateral load, auto-closes for fast corners (guarded: no lock-up there),
 *    late braking + lock-up only in the heavy corners; S = full brake, 2.2x harvest, 2x heat shed, +20 % steer response.
 *  - A / D: |u| <= 0.82, inside key in a corner at the inside limit = kerb hook (grip x1.07); released = 0.90 /s return to the
 *    natural line, or hold a parallel corridor 0.38 m off a car alongside (|ds| < 3.2 m).
 *  - soft wall: the body centre never passes HW + wallM, so at least one wheel pair stays on the road (no reset).
 *  - E: a tap latches a 2.5 s pulse whenever the battery is >= 15 % (R12.2: a tap during the pulse is ignored - it never
 *    cuts the pulse; ?e12=cancel restores the R12.1 "second tap cancels"). No background deployment, no
 *    low-charge lock-out, no per-lap harvest cap for the player.
 *  - AI: 0.85 s peek before pulling out on the player (lane rate <= 1.9 m/s); brutes slam into a closed door, foxes
 *    dummy to the outside and switch back when the player covers the inside early; sustained pressure cracks the car ahead
 *    (late braking, locked fronts, 1.3 m wide); nemesis lasts 1.5 laps.
 *  - proximity arcs / clear cue / tow pocket: read-only view fields for render3d / audio. */
(function (root) {
  'use strict';
  const M2 = root.M2 || (root.M2 = {});
  const A = () => M2.Q18R11, B = () => M2.Q18R12, I = () => M2.q18R11._int;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const wrapPi = a => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
  const H = () => M2.TIME.h_s;
  const sgap = (T, a, b) => { const g = T.fwd(a, b); return g > T.TOTAL / 2 ? g - T.TOTAL : g; };   // signed along-track gap a -> b
  /* EXP-07A (default; spec.q18_lock12 === 'old' / ?lock12=old -> the 6857 lock-up + screech unchanged). Kept here, not in config.js,
   * so the Q18R11 / Q18R12 rule tables (rules_ext / fingerprint) are untouched.
   *  - risk: time left before the brake point of the heavy corner ahead (live envelope, same deceleration model as the auto brake);
   *    W held: amber at <= riskT1 s, orange at <= riskT2 s, red once past it. Never brakes; off on straights / once slow enough / on exit.
   *  - overload ol (0..1): follows clamp((over - olK0) / olSpan) with tauUp / tauDn (no instant recovery); scales the front steer
   *    response (understeer, runs wide), cuts front grip a little and adds tyre scrub drag (speed bleeds off). No forced brake, no timer. */
  // R13: the L12 numbers now live in config.js (M2.Q18L12.old === the 5dc5 values bit for bit; .soft = R13 default) so they enter rules_ext / rules_hash13.
  const NEW12 = r => r.spec.q18_lock12 !== 'old';
  /* R13 switches: a key missing from the spec = the 5dc5 behaviour (old logs replay unchanged); app.js writes the new defaults explicitly. */
  const LEG = () => M2.Q18R13.legacy;
  const effOf = (sp, k) => { const v = sp && sp['q18_' + k], vals = M2.Q18R13.values[k]; return vals.indexOf(v) >= 0 ? v : LEG()[k]; };
  const PED13 = r => effOf(r.spec, 'ped13'), RES13 = r => effOf(r.spec, 'rescue13'), OL13 = r => effOf(r.spec, 'ol13');
  const L12of = r => M2.Q18L12[(!r.q18f || r.q18f['q18.s3.soft'] !== false) ? OL13(r) : 'old'];   // q18.s3.soft=false -> force old L12 (scrubMax 20, steerRampS 0)
  function eff(r) { const sp = r.spec || {}; return { q18_lock12: sp.q18_lock12 === 'old' ? 'old' : 'new', q18_e12: sp.q18_e12 === 'cancel' ? 'cancel' : 'ignore', q18_ped13: PED13(r), q18_rescue13: RES13(r), q18_ol13: OL13(r), q18_cmp13: effOf(sp, 'cmp13') }; }

  function init(r, S) {
    const D = B(), P = r.player();
    S.r12 = true; S.env = I().envelopes(r.T, P.P, { smoothM: D.kapSmoothM, cornerK: R => D.cornerK0 + D.cornerK1 * clamp((D.cornerR0 - R) / (D.cornerR0 - D.cornerR1), 0, 1) });
    Object.assign(S, { aero: 0, pulseUntil: -1, pulseOT: false, pulseN: 0, denyN: 0, holdTapN: 0, naN: 0, cancelN: 0, lastE: null, clearN: 0, peekN: 0, peekPan: 0, hook: 0, arcs: [], redT: -9, redId: null,
      wallN: 0, wallT: -9, gk: 1, guard: false, ot: false, tow: 0, follow: false, marks: {}, lockN: 0, beside: false });
    draftK(r); r._ev('q18r12_init', { rules: D, physicalOnly: true });
  }
  /* live grip factor of the player car (tyre wear / temperature, front axle load, body damage) */
  function gripK(c) {
    const D = B(), tg = M2.tyreGrip ? M2.tyreGrip(c) : 1, ax = c.axle7;
    const axK = ax ? (ax.frontBroken ? D.axleBrokenK : 1 - D.axleWearK * (ax.front || 0)) : 1;
    return clamp(tg * axK * (1 - (c.dmgG || 0)), D.gripLo, D.gripHi);
  }
  function cornerAhead(T, s, maxD) { let K = null; for (const p of T.prims) { if (p.kind !== 'A') continue; const u = T.fwd(p.s0, s); if (u >= 0 && u < p.length) return { p, d: 0, into: u };
    const d = T.fwd(s, p.s0); if (d < maxD && (!K || d < K.d)) K = { p, d, into: -1 }; } return K; }

  /* E tap (keydown edge in drive mode). S.lastE = { k, kind } is a read-only outcome tag for the HUD (never read by the physics).
   * R12.2: a tap while the pulse is latched is ignored (pulse, power and price unchanged; holdTapN / q18r12_pulse_hold only);
   * spec.q18_e12 === 'cancel' (?e12=cancel) keeps the R12.1 behaviour (second tap ends the pulse early). */
  function eTap(r, S) {
    const D = B(), c = r.player(), en = c.en;
    if (!en || r.phase !== 'RUNNING' || c.pit || c.crash) { S.naN = (S.naN || 0) + 1; S.lastE = { k: r.k, kind: 'na' }; return; }
    if (r.t < S.pulseUntil) {
      if (r.spec.q18_e12 === 'cancel') { S.pulseUntil = r.t; S.cancelN = (S.cancelN || 0) + 1; S.lastE = { k: r.k, kind: 'cancel' }; r._ev('q18r12_pulse', { on: false, E: +(en.E / en.cap).toFixed(3), physicalOnly: true }); return; }
      S.holdTapN = (S.holdTapN || 0) + 1; S.lastE = { k: r.k, kind: 'hold' }; r._ev('q18r12_pulse_hold', { left: +(S.pulseUntil - r.t).toFixed(3), E: +(en.E / en.cap).toFixed(3), physicalOnly: true }); return; }
    if (en.E >= D.eMinFrac * en.cap) { S.pulseUntil = r.t + D.pulseS; S.pulseOT = !!S.ot; S.pulseN += 1; S.pulseDrain = Math.min((S.pulseOT ? D.otCost : D.pulseCost) * en.cap, 0.97 * en.E) / D.pulseS;
      S.lastE = { k: r.k, kind: S.pulseOT ? 'ot' : 'on' }; r._ev('q18r12_pulse', { on: true, ot: S.pulseOT, E: +(en.E / en.cap).toFixed(3), untilT: S.pulseUntil, physicalOnly: true }); }
    else { S.denyN += 1; S.lastE = { k: r.k, kind: 'deny' }; r._ev('q18r12_pulse_denied', { E: +(en.E / en.cap).toFixed(3), physicalOnly: true }); }
  }

  /* ---------- player controller ---------- */
  function playerCtl(r, c, a, manual) {
    const S = r.r11, C = A(), D = B(), P = c.P, T = r.T, h = H(), E = S.env, held = S.held, v = c.v, BIT = I().BIT, vSafeUi = I().vSafeUi, kapAt = I().kapAt;
    const W = !!(held & BIT.W), Sk = !!(held & BIT.S), Ak = !!(held & BIT.A), Dk = !!(held & BIT.D);
    const half = M2.CAR_BODY.width / 2, uE = T.HW - half, kap = kapAt(E, c.s), ins = kap ? Math.sign(kap) : 0;
    if (c.en) { if (c.en.lapCap < 1e11) c.en.lapCap = 1e12; c.en.lock = false; c.r12HarvK = D.harvestK; }   // no hidden caps / lock-out for the player
    // ---- traffic around the player
    let ahead = null, beside = null;
    for (const o of r.cars) { if (o === c || o.pit || o.crash) continue; const g = sgap(T, c.s, o.s);
      if (Math.abs(g) < D.besideM && Math.abs(o.lat - c.lat) < 3.2 && (!beside || Math.abs(g) < Math.abs(beside.g))) beside = { o, g };
      if (g > 0 && g < 60 && (!ahead || g < ahead.g)) ahead = { o, g }; }
    S.beside = !!beside;
    let geo = null; { const co = Math.cos(c.th), sn = Math.sin(c.th);   // follow target in the car's own frame (fw = bumper-to-centre distance ahead, lt = lateral)
      for (const o of r.cars) { if (o === c || o.pit || o.crash) continue; const dx = o.x - c.x, dy = o.y - c.y, fw = dx * co + dy * sn, lt = -dx * sn + dy * co;
        if (fw > 0.2 && fw < 45 && Math.abs(lt) < (fw < 4 ? 1.15 : 2 * half + 0.3) && (!geo || fw < geo.g)) geo = { o, g: fw, lt }; } }
    S.ot = !!(ahead && ahead.g < D.otGapS * Math.max(8, v) && ahead.g > 0.5);
    S.tow = clamp(c.draft || 0, 0, 1);
    // ---- lateral target
    const want = Ak && !Dk ? -1 : Dk && !Ak ? 1 : 0, dir = want === 0 ? 0 : -want;   // A -> +lat (left)
    const channels=M2.q18Inputs, tiered=channels&&channels.on(r,'steering'), steerTier=tiered?channels.steering(r,dir):1;
    const k = 1 - Math.exp(-h / C.duEase); S.du += (dir * C.duRate - S.du) * k;
    if (dir === 0) {
      S.du = 0;
      let tgt = ins * D.laneFrac * uE;   // natural line: inside half in a corner, centre on a straight
      if (!ins && ahead && ahead.g >= D.towLoM && ahead.g <= D.towHiM && Math.abs(ahead.o.lat - c.lat) < D.towLatM) tgt = clamp(ahead.o.lat, -D.laneFrac * uE, D.laneFrac * uE);   // soft tow attraction
      if (beside) { const o = beside.o, oL = o.lat + clamp(o.latV || 0, -4, 4) * D.besidePredS, sd = c.lat >= o.lat ? 1 : -1, lim = oL + sd * (2 * half + D.besideGapM); tgt = sd > 0 ? Math.max(tgt, lim) : Math.min(tgt, lim); }   // predicted rival lateral (it may be turning in across our nose)
      const tu = clamp(tgt / uE, -D.uMax, D.uMax), step = D.relaxRate * h, du = tu - S.u;
      S.u = Math.abs(du) <= step ? tu : S.u + Math.sign(du) * step;
    } else if(tiered) S.u += (dir*D.uMax*steerTier-S.u)*k;
    else S.u = clamp(S.u + S.du * h, -D.uMax, D.uMax);
    // ---- kerb hook: inside key held at the inside limit of a corner
    const insKey = ins > 0 ? Ak : ins < 0 ? Dk : false;
    S.hook = insKey && S.u * ins >= D.hookU && v > 6 ? 1 : 0;
    c.r12GripK = S.hook ? D.kerbGripK : 0;
    // ---- steering: pure pursuit
    const Ld = clamp(C.ldA + C.ldB * v - C.ldK * Math.abs(kap), C.ldMin, C.ldMax);
    const q = T.poseAt(c.s + Ld), tA = S.u * uE, tx = q.x - Math.sin(q.th) * tA, ty = q.y + Math.cos(q.th) * tA;
    const ax = tx - c.x, ay = ty - c.y, alpha = wrapPi(Math.atan2(ay, ax) - c.th), ld = Math.max(1e-6, Math.hypot(ax, ay));
    const dmax = P.delta_max_rad;
    let wantD = Math.atan(2 * P.wheelbase * Math.sin(alpha) / ld);
    const mu = c.mu > 0 ? c.mu : P.grip, lim = v > 1 ? Math.min(dmax, Math.atan(P.wheelbase * 0.98 * mu / (v * v))) : dmax;
    wantD = clamp(wantD, -lim, lim);
    if (c.beta) wantD = clamp(wantD - M2.SLIDE.steer_couple * c.beta, -dmax, dmax);
    const N12 = NEW12(r), L12 = L12of(r), coast = PED13(r) === 'coast' && (!r.q18f || r.q18f['q18.s2.coast'] !== false) && S.mode === 'drive' && !c.finished;   // R13: coast only for the driving, unfinished player; q18.s2.coast=false -> legacy auto pedals
    if (N12) { if (S.ol > 0) wantD *= 1 - L12.steerCut * S.ol * (L12.steerRampS > 0 ? clamp((S.olT || 0) / L12.steerRampS, 0, 1) : 1); }   // EXP-07A understeer; R13 soft: the cut ramps in over steerRampS after onset
    else if (S.lock > 0) wantD *= 0.35;
    const rate = dmax / P.t_build_s * (Sk ? D.steerS : 1);
    // ---- live envelope
    const gk0 = gripK(c), gk = gk0 * (S.hook ? D.kerbGripK : 1), sq0 = Math.sqrt(gk0), sqH = Math.sqrt(gk0 * D.kerbGripK); S.gk = gk;
    const uT = dir !== 0 ? dir * D.uMax * steerTier : S.u;   // where the held key is taking the car
    const vsAt = s => { const kk = kapAt(E, s); if (!kk) return sq0 * vSafeUi(E, s, 0); if (dir === 0) return sq0 * vSafeUi(E, s, D.laneFrac);
      const ui = clamp(uT * Math.sign(kk), -1, 1); return ui >= D.hookU ? sqH * vSafeUi(E, s, D.laneFrac) : sq0 * vSafeUi(E, s, Math.min(ui, D.laneFrac)); };
    const vs = vsAt(c.s), over = v / Math.max(1, vs); { let va = vs; for (let dd = 6; dd <= 90; dd += 6) va = Math.min(va, vsAt(c.s + dd)); S.vAhead = va; }   // target speed of the corner ahead (HUD)
    const g0 = P.grip * 0.97 * gk, df = P.downforce_k || 0;
    const scan = kLim => { for (let dd = 3; dd <= 150; dd += 3) { const vv = kLim * vsAt(c.s + dd); if (v <= vv) continue;
      const need = (v * v - vv * vv) / (2 * D.brakeUse * (g0 + df * vv * vv)); if (need >= dd - (1.5 + 0.10 * v)) return true; } return false; };
    const K = cornerAhead(T, c.s, 160), fl = D.fast[T.id], guard = !!(K && (fl ? fl.indexOf(K.p.id) >= 0 : K.p.R >= D.fastR)); S.guard = guard;
    // ---- pedals
    let pedal = 'throttle', bv, tv; S.late = false; S.follow = false;
    const R13 = M2.Q18R13;
    // ---- R13 rescue (ped13=coast + rescue13=on only): brake, never steer, only when the car is predicted to leave the road / hit the
    // soft wall within rescueS AND is already outside its own lateral target (a normal lane change towards the edge never fires it).
    let rescue = false;
    const rescueLap = r.lapOf ? r.lapOf(c) : 0;
    const rescueEnabled = coast && RES13(r) === 'on' && (rescueLap <= 3 || (!r.q18f || r.q18f['q18.s4.rescue'] !== false));   // front 3 laps: forced on; lap 4+: follow switch
    if (rescueEnabled && !Sk && r.phase === 'RUNNING' && v > R13.rescueVMin) {
      const pm = T.poseAt(c.s), latV = v * Math.sin(wrapPi(c.th - pm.th)), sgn = latV > 0 ? 1 : latV < 0 ? -1 : 0, edge = T.HW - half, tgt = S.u * uE;
      let tte = Infinity; if (sgn) { const room = edge - sgn * c.lat; tte = room > 0 ? room / Math.abs(latV) : 0; }
      // "running wide": in a corner = moving towards the OUTSIDE (sign of the curvature, not of the lagging target line) while already beyond
      // the target on that side; on a straight = moving away from the target line. A sweep towards the inside of the corner never fires it.
      const insK = ins || (K ? Math.sign(K.p.sg || 0) : 0);   // inside of the corner we are in / approaching (p.sg = inside sign, as used by the AI line code; K = cornerAhead within 160 m); 0 = no corner near
      const away = sgn !== 0 && sgn * (c.lat - tgt) > R13.rescueOverM && (insK ? sgn === -insK : true);
      const unsafe = (S.ol || 0) > R13.rescueOlMin || over > R13.rescueOverK;   // and actually beyond its grip / speed envelope
      let want = away && unsafe && tte <= R13.rescueS;
      if(channels&&channels.on(r,'rescueCap'))want=channels.rescue(r,want,S.rescueOn);
      if (want) { if (!S.rescueK) r._ev('q18r13_rescue', { on: true, tte: +tte.toFixed(2), v: +v.toFixed(2), lat: +c.lat.toFixed(2), s: +c.s.toFixed(1), physicalOnly: true }); S.rescueK = r.k; S.rescueN = (S.rescueN || 0) + (S.rescueOn ? 0 : 1); }
      rescue = want || (S.rescueK != null && (r.k - S.rescueK) * h < R13.rescueHoldS);
      if(channels&&channels.on(r,'rescueCap')&&channels.state(r).rescueCapped)rescue=false;
      if (!rescue && S.rescueOn) r._ev('q18r13_rescue', { on: false, physicalOnly: true });
    } else if (S.rescueOn) r._ev('q18r13_rescue', { on: false, physicalOnly: true });
    S.rescueOn = rescue; if (!rescue) S.rescueK = null;
    let src = 'player';   // q18.0.brakesrc：是谁让踏板变成制动的
    if (manual) {
      // S3: releaseRampS ramp in the publish path (manual=true).
      // releaseRampS=0 (default) → instant coast, bit-identical to pre-patch behaviour.
      // releaseRampS=N ticks: on W release, tv ramps linearly from 1 to 0 over N ticks; S/rescue clears the ramp.
      const rampN = Math.round((R13.releaseRampS || 0) / h);
      if (Sk) { S.releaseK = -1; pedal = 'brake'; bv = 1; tv = 0; }
      else if (rescue) { S.releaseK = -1; pedal = 'brake'; bv = R13.rescueBv; tv = 0; src = 'rescue'; }
      else if (W) { S.releaseK = null; pedal = 'throttle'; tv = 1; if (scan(1.0)) S.late = true; }
      else if (rampN > 0 && S.releaseK == null) {
        S.releaseK = r.k;   // first tick after W release: start ramp
        const elapsed = 0;
        pedal = 'throttle'; tv = (rampN - elapsed) / rampN; bv = 0;
      }
      else if (rampN > 0 && S.releaseK > 0) {
        const elapsed = r.k - S.releaseK;
        if (elapsed < rampN) { pedal = 'throttle'; tv = (rampN - elapsed) / rampN; bv = 0; }
        else { pedal = 'coast'; tv = 0; bv = 0; }
      }
      else { pedal = 'coast'; tv = 0; bv = 0; }   // releaseRampS=0 or ramp done or cleared by S/rescue
    }
    else if (S.lock > 0) { pedal = 'brake'; bv = 1; src = Sk ? 'player' : 'auto'; }
    else if (rescue) { pedal = 'brake'; bv = R13.rescueBv; src = 'rescue'; }
    else if (Sk) { pedal = 'brake'; bv = 1; S.hard = C.harvestS; }
    else if (coast) {
      // R13 coast: W = full power (no guard brake / coast in fast corners); released = tv ramps linearly from the value at release to 0 over coastS, then 0 throttle / 0 brake
      if (W) { tv = 1; S.tvRel = null; if (scan(1.0)) S.late = true; }
      else { if (S.tvRel == null) { S.tvRel = { k: r.k, tv0: S.tvLast || 0 }; } const u = clamp((r.k - S.tvRel.k) * h / R13.coastS, 0, 1), tvR = S.tvRel.tv0 * (1 - u);
        if (tvR > 1e-3) tv = tvR; else { pedal = 'coast'; tv = undefined; } }
    }
    else if (W) {
      tv = 1;
      if (guard) { if (scan(D.guardK)) { pedal = 'brake'; bv = 0.8; tv = undefined; src = 'auto'; } else if (over > D.guardBrakeK) { pedal = 'brake'; bv = clamp((over - D.guardBrakeK) * 5 + 0.3, 0.3, 1); tv = undefined; src = 'auto'; } else if (over > D.guardK) { pedal = 'coast'; tv = undefined; } }   // fast corner: the car looks after itself
      else if (scan(1.0)) S.late = true;
    } else {
      src = 'auto';
      if (scan(D.autoBrakeK)) { pedal = 'brake'; bv = over > 1 ? 1 : 0.85; }
      else if (over > D.autoBrakeK) { pedal = 'brake'; bv = clamp((over - D.autoBrakeK) * 4 + 0.3, 0.3, 1); }
      else tv = D.cruiseThr;
      // follow: never run into the car ahead hands-off
      if (geo) { const ah = geo, dv = v - ah.o.v * Math.cos(wrapPi(ah.o.th - c.th)), gB = ah.g - M2.CAR_BODY.length, want = D.followMin + D.followT * v;
        if (gB < want || (dv > 0.2 && gB / dv < D.followTtcS)) { S.follow = true;
          const need = dv > 0 ? dv * dv / (2 * Math.max(0.3, gB - 0.8)) : 0, ab = 0.92 * (P.grip * 0.97 * gk + (P.downforce_k || 0) * v * v);   // deceleration that stops the closing before the bumpers meet
          const lead = Math.max(0, -(ah.o.aLon || 0)), dec = need + (gB < want ? lead : 0);   // the car ahead braking hard into a corner: brake at least as hard as it does
          if (dec > 0.12 * ab || gB < 0.55 * want) { pedal = 'brake'; bv = Math.max(bv || 0, clamp(dec / ab + (gB < 0.55 * want ? 0.25 : 0), 0.3, 1)); tv = undefined; } else if (pedal === 'throttle') { pedal = 'coast'; tv = undefined; } } }
    }
    S.tvLast = pedal === 'throttle' ? (tv == null ? 1 : tv) : 0;   // R13: throttle actually requested this tick (start value of the coast ramp)
    if(channels&&channels.on(r,'brake')){const amount=channels.brake(r,Sk);if(Sk&&src==='player'&&pedal==='brake')bv=amount;}
    // ---- lock-up: W held past lockK * v_safe_live into a heavy corner
    const nearArc = kap || kapAt(E, c.s + 8);
    if (N12) {
      // EXP-07A overload: continuous, smoothed; no forced brake, no lock timer
      const olT = W && !Sk && !guard && nearArc && v > 8 ? clamp((over - L12.olK0) / L12.olSpan, 0, 1) : 0, ol0 = S.ol || 0;
      S.ol = ol0 + (olT - ol0) * (1 - Math.exp(-h / (olT > ol0 ? L12.tauUp : L12.tauDn))); if (S.ol < 1e-4) S.ol = 0;
      S.olT = S.ol > 0 ? (S.olT || 0) + h : 0;   // R13: time since the overload started (steer-cut ramp)
      if (S.ol >= 0.5 && ol0 < 0.5) { S.olN = (S.olN || 0) + 1; r._ev('q18r12_understeer', { s: +c.s.toFixed(1), v: +v.toFixed(2), vs: +vs.toFixed(2), over: +over.toFixed(3), physicalOnly: true }); }
      c.r11Lock = S.ol > 0 ? L12.gripLock * S.ol : 0;
      c.r12Scrub = S.ol > 0 ? L12.scrubMax * S.ol * clamp((v - L12.scrubVLo) / 6, 0, 1) : 0;
      S.olMax = Math.max(S.olMax || 0, S.ol);
      // EXP-07A risk: seconds left before the brake point of the heavy corner ahead (read-only for the HUD; never touches the pedals)
      let tB = Infinity, HC = null;   // the next heavy corner (not guarded): ahead within 150 m, or the one we are in, before its apex
      for (const p of T.prims) { if (p.kind !== 'A' || (fl ? fl.indexOf(p.id) >= 0 : p.R >= D.fastR)) continue; const u = T.fwd(p.s0, c.s);
        if (u < p.length) { if (u < 0.5 * p.length) HC = { p, d: 0, end: p.length - u }; break; } const d = T.fwd(c.s, p.s0); if (d < 150 && (!HC || d < HC.d)) HC = { p, d, end: d + p.length }; }
      if (HC && v > 8) for (let dd = Math.max(3, Math.floor((HC.d - D.kapSmoothM - 3) / 3) * 3); dd <= Math.min(150, HC.end); dd += 3) {   // only that corner (also through a fast corner in front of it: T1 -> T2)
        const vv = vsAt(c.s + dd); if (v <= vv) continue;
        const need = (v * v - vv * vv) / (2 * D.brakeUse * (g0 + df * vv * vv)); tB = Math.min(tB, (dd - need) / v); }
      const lvl = tB === Infinity ? 0 : W && !Sk ? (tB <= 0 ? 3 : tB <= L12.riskT2 ? 2 : tB <= L12.riskT1 ? 1 : 0) : 0;   // released W / S held: the driver already reacted -> off
      if (lvl >= 1 && !(S.risk >= 1)) { S.riskN = (S.riskN || 0) + 1; S.riskOnS = c.s; S.riskOnT = r.t; S.riskOnTB = +tB.toFixed(3); }
      S.risk = lvl; S.riskTB = tB === Infinity ? null : +tB.toFixed(2);
      S.screech = S.ol;
    } else {
    if (!manual && W && !Sk && !guard && nearArc && over > C.lockK && S.lock <= 0 && v > 8) { S.lock = C.lockSpinS; S.lockN += 1; r._ev('q18r11_lockup', { s: +c.s.toFixed(1), v: +v.toFixed(2), vs: +vs.toFixed(2), r12: true, physicalOnly: true }); }
    if (S.lock > 0) { S.lock -= h; c.r11Lock = 0.62; } else c.r11Lock = 0;
    S.screech = W && !guard && (kap || S.late) ? clamp((over - D.screechK) / (C.lockK - D.screechK), 0, 1) : 0;
    }
    S.hard = Math.max(0, S.hard - h); c.r11Harvest = Sk ? D.harvestS : 1; c.r12ShedK = Sk ? D.heatShedS : 1;
    S.lastAutoV = vs;
    // ---- X-mode wing: opens on W with low lateral load, closes for corners / braking
    const latK = Math.abs(c.aLat || 0) / Math.max(1, c.mu > 0 ? c.mu : P.grip), soon = Math.abs(kapAt(E, c.s + D.xAheadS * v)) > D.xKapMin || Math.abs(kap) > D.xKapMin;   // |aLat| / latCap
    const open = W && !Sk && pedal === 'throttle' && !soon && (S.aero > 0.01 ? latK < D.xLatOffK : latK < D.xLatOnK);
    S.aero = open ? Math.min(1, S.aero + h / D.xOpenS) : Math.max(0, S.aero - h / D.xCloseS);
    c.r12DragK = 1 - (1 - D.xDragK) * S.aero; c.r12DfCut = D.xDfCut * S.aero; c.r12DfAdd = Sk ? D.brakeDfK : 0;
    // ---- launch (as R11)
    const L = S.launch; if (L && L.armed && r.phase === 'RUNNING') { L.armed = false; const dt = (r.k - L.kGo) * h;
      if (L.pressK != null && L.pressK < L.kGo - 1) { L.jump = true; r._ev('q18r11_launch', { kind: 'jump', physicalOnly: true }); }
      else if (W && dt <= C.launchWinS) { L.boostUntil = r.t + C.launchBoostS; r._ev('q18r11_launch', { kind: 'bite', dt: +dt.toFixed(3), physicalOnly: true }); } }
    if (L && !L.armed && L.pressK == null && W && L.bite == null && r.t - (L.kGo * h) <= C.launchWinS) { L.bite = true; L.boostUntil = r.t + C.launchBoostS; r._ev('q18r11_launch', { kind: 'bite', dt: +(r.t - L.kGo * h).toFixed(3), physicalOnly: true }); }
    c.r11Runoff = D.runoffDecel * clamp((v - 3) / 6, 0, 1);   // fades out below 9 m/s: a car that stopped at the edge can always drive away
    c.r11Launch = L && r.t < L.boostUntil ? C.launchBoostK : L && L.jump && r.t < L.kGo * h + C.jumpPenS + 0.6 ? 0.72 : 1;
    // ---- latched E pulse
    const en = c.en, pulse = !!(en && r.t < S.pulseUntil && en.E > D.eFloorFrac * en.cap);
    if (pulse) { c.q18ManualBoostUntilT = r.t + 2 * h; c.q18BoostUntilT = c.q18ManualBoostUntilT; c.r12PulseK = S.pulseOT ? D.otPowK : D.pulsePowK; c.r12Drain = S.pulseDrain || 0; }
    else { if (en && r.t < S.pulseUntil) S.pulseUntil = r.t; if (c.q18ManualBoostUntilT > r.t) c.q18ManualBoostUntilT = r.t; c.r12PulseK = 0; c.r12Drain = 0; }
    if (r.phase === 'RUNNING') { I().scenes(r, c, S); prox(r, c, S); }
    const ctl = { r: wantD > 0 ? 1 : wantD < 0 ? -1 : 0, sa: { cap: Math.abs(wantD), rin: rate, rout: rate }, tc: true, pedal, bv, tv, r11: true };
    if (manual || r.q18f && r.q18f['q18.0.brakesrc'] === true) ctl.src = src;
    return ctl;
  }
  function idle(r, c) { c.r12DragK = 1; c.r12DfCut = 0; c.r12DfAdd = 0; c.r12GripK = 0; c.r12PulseK = 0; c.r12Drain = 0; c.r12ShedK = 1; if (c.r12Scrub) c.r12Scrub = 0; const S = r.r11; if (S) { if (S.ol) S.ol = 0; if (S.risk) S.risk = 0; if (S.olT) S.olT = 0; if (S.rescueOn) S.rescueOn = false; S.rescueK = null; S.tvRel = null; S.tvLast = 0; S.aero = 0; S.hook = 0; S.arcs = []; if (r.t < S.pulseUntil) S.pulseUntil = r.t; } }

  /* ---------- soft wall (called from the step after the car moved, before the surface test) ---------- */
  function wall(r, c) {
    const S = r.r11; if (!S || !S.r12 || !c.isPlayer || S.mode !== 'drive' || c.pit || c.crash) return;
    const D = B(), T = r.T, CB = M2.CAR_BODY.body_center, bx = c.x + Math.cos(c.th) * CB[0], by = c.y + Math.sin(c.th) * CB[0], n = T.nearest(bx, by), lim = T.HW + D.wallM;
    if (!(Math.abs(n.lat) > lim)) return;
    const sg = n.lat > 0 ? 1 : -1, d = Math.abs(n.lat) - lim, q = T.poseAt(n.s);
    c.x += sg * d * Math.sin(q.th); c.y -= sg * d * Math.cos(q.th);
    const rel = wrapPi(c.th - q.th); if (rel * sg > 0) c.th = q.th + rel * (1 - D.wallYawK);
    if (c.v > D.wallVFloor) c.v = Math.max(D.wallVFloor, c.v - D.wallDecel * H());   // rumble strip outside the kerb: heavy speed loss, never a reset
    S.wallN += 1; S.wallT = r.t;
  }

  /* ---------- proximity arcs + clear cue ---------- */
  function prox(r, c, S) {
    const D = B(), co = Math.cos(c.th), sn = Math.sin(c.th), arcs = []; let red = null;
    for (const o of r.cars) { if (o === c || o.pit || o.crash) continue; const dx = o.x - c.x, dy = o.y - c.y, f = dx * co + dy * sn, l = -dx * sn + dy * co, d = Math.hypot(f, l);
      if (d > D.arcM) continue;
      const side = Math.abs(f) < M2.CAR_BODY.length && Math.abs(l) < D.arcM;
      if (side) { arcs.push({ a: +Math.atan2(l, f).toFixed(2), k: 'r', id: o.id }); red = o.id; }
      else if (f < 0) arcs.push({ a: +Math.atan2(l, f).toFixed(2), k: 'a', id: o.id }); }
    if (red) { S.redT = r.t; S.redId = red; }
    else if (S.redId && r.t - S.redT > D.clearS) { if (!arcs.length) { S.clearN += 1; r._ev('q18r12_clear', { car: S.redId, physicalOnly: true }); } S.redId = null; }
    S.arcs = arcs;
  }

  /* ---------- AI tactics ---------- */
  function ignite(r, c, why) {
    const D = B(); c.r12NemD = c.dist + D.nemLaps * r.T.TOTAL;
    if (c.nemesis) return; c.nemesis = true; if (r.nemeses) r.nemeses.push({ k: r.k, t: r.t, car: c.id, name: c.name, lap: r.lapOf(c) });
    r._ev('nemesis', { car: c.id, r12: why });
  }
  function stamp(r, scene, o, extra) {
    const S = r.r11, sc = S.sc || (S.sc = { feint: null, lastStamp: {}, dive: null, ole: null, door: null });
    if (sc.lastStamp[scene] && r.t - sc.lastStamp[scene] < 6) return false; sc.lastStamp[scene] = r.t;
    r._ev('q18r7_outplay', Object.assign({ windowId: 'r12', scene, victimId: o.id, punish: 0, r11: true, r12: true, physicalOnly: true }, extra || {}));
    return true;
  }
  /* R12.1 symmetric E pulses for the AI: same 2.5 s pulse, same price, same harvest; when to spend depends on the driver. */
  function aiPulse(r, c, st) {
    const D = B(), en = c.en, S = r.r11; if (!D.aiPulse || !en || c.pit || c.crash || r.phase !== 'RUNNING') { if (c.r12Drain) c.r12Drain = 0; return; }
    c.r12HarvK = D.harvestK;
    if (r.t < (st.pulseUntil || -1)) return; if (c.r12Drain) c.r12Drain = 0;
    if (r.t < (st.pulseCool || 0) || en.E < D.eMinFrac * en.cap) return;
    const T = r.T, p = T.primAt(T.norm(c.s)); if (p.kind !== 'S' || p.length < 70) return; const into = T.fwd(p.s0, c.s), left = p.length - into; if (into < 5 || left < 60) return;
    let gA = Infinity, gB = Infinity; for (const o of r.cars) { if (o === c || o.pit || o.crash) continue; const g = sgap(T, c.s, o.s); if (g > 0) gA = Math.min(gA, g); else gB = Math.min(gB, -g); }
    const res = (D.aiReserve[st.kind] || 0.4) + (st.kind === 'fox' && (r.lapOf(c) || 0) >= r.laps - 2 ? -0.3 : 0), Ef = en.E / en.cap;
    const chase = gA < D.otGapS * Math.max(8, c.v), defend = gB < 0.6 * Math.max(8, c.v);
    if (!((chase && Ef > res) || (defend && Ef > res + 0.1) || Ef > 0.9)) return;
    st.pulseUntil = r.t + D.pulseS; st.pulseCool = st.pulseUntil + D.aiCoolS; c.q18DuelBoostUntilT = st.pulseUntil;
    c.r12Drain = Math.min((chase ? D.otCost : D.pulseCost) * en.cap, 0.97 * en.E) / D.pulseS; st.pulseN = (st.pulseN || 0) + 1;
  }
  function aiTactics(r, c, env, others) {
    const S = r.r11, C = A(), D = B(), T = r.T, mem = (c.ai || {}).mem; if (!mem) return null;
    const st = mem.r11 || (mem.r11 = { pull: 0, side: 0, lac: 0, bias: null, peek: 0, lane: null, press: 0 });
    if (st.bias == null) { const rng = (c.ai.rng ? c.ai.rng() : Math.random()); st.bias = (rng - 0.5) * 1.2; }
    if (st.kind == null) { const d = c.ai.drv || {}; st.err = d.err == null ? 0.3 : d.err; st.kind = (d.aggr || 0) >= D.bruteAggr ? 'brute' : ((d.aggr || 0) <= D.foxAggr && st.err <= D.foxErr ? 'fox' : 'steady'); }
    aiPulse(r, c, st);
    const h = H(), half = M2.CAR_BODY.width / 2, uE = T.HW - half, s = c.s, kap = I().kapAt(S.env, s), onStraight = !kap && !I().kapAt(S.env, s + 12);
    const P = r.player(), pOk = !P.pit && !P.crash && S.mode === 'drive', gp = pOk ? sgap(T, s, P.s) : 999;   // > 0: player ahead
    const K = cornerAhead(T, s, 160), heavy = K && K.p.R <= D.heavyR;
    const out = { bias: st.bias, lift: 0, lane: null };
    const slew = tgt => { st.slewK = r.k; if (st.lane == null) st.lane = c.lat; const dl = clamp(tgt, -uE, uE) - st.lane, stp = D.aiLaneRate * h; st.lane = Math.abs(dl) <= stp ? st.lane + dl : st.lane + Math.sign(dl) * stp; return st.lane; };
    // ---- nemesis clock (1.5 laps)
    if (c.nemesis) { if (c.r12NemD == null) c.r12NemD = c.dist + D.nemLaps * T.TOTAL; else if (c.dist > c.r12NemD) { c.nemesis = false; c.r12NemD = null; c.grudge = 0; r._ev('q18r12_nemesis_end', { car: c.id, physicalOnly: true }); } }
    const nem = !!c.nemesis;
    c.r11Lock = 0;
    // ---- cracked under pressure: late braking, locked fronts, runs wide
    if (st.crackUntil != null) {
      if (r.t < st.crackUntil) { c.r11Lock = 0.62; out.dirtyOff = -st.crackSg * D.wideM; out.late = r.t < st.crackUntil - D.crackS + D.crackLateS; out.bias = 0; return out; }
      if (pOk && gp > 1.0 && r.t < st.crackUntil + D.crackPassS) { stamp(r, 'cheeky_dive', c, { cracked: true }); ignite(r, c, 'cracked'); st.crackUntil = null; }
      else if (r.t >= st.crackUntil + D.crackPassS) st.crackUntil = null;
    }
    // ---- slam: a brute that ran into a closed door
    if (st.slamUntil != null) { if (r.t < st.slamUntil) { c.r11Lock = 0.5; out.slam = true; return out; } st.slamUntil = null; }
    // ---- pressure from the player sitting on the gearbox
    if (pOk && gp < -0.5 && gp > -D.pressM && Math.abs(P.lat - c.lat) < 2.6 && st.crackUntil == null) {
      const Tb = (D.pressBaseS + D.pressErrS * (1 - Math.min(1, st.err / 0.6))) / (nem && st.kind === 'brute' ? 1.3 : 1); st.press = Math.min(1, st.press + h / Tb);
      if (st.press >= 1 && !st.cracked) { st.cracked = true; S.marks[c.id] = r.t + 2.5; r._ev('q18r12_crack', { car: c.id, kind: st.kind, physicalOnly: true }); }
    } else { st.press = Math.max(0, st.press - h / D.pressCoolS); if (st.cracked && st.press <= 0.5) st.cracked = false; }
    if (st.cracked && heavy && K.d > 0 && K.d < D.crackAtM) {
      st.cracked = false; st.press = 0; st.crackUntil = r.t + D.crackS; st.crackSg = K.p.sg;
      r._ev('q18r7_punish', { victimId: c.id, r12: true, cornerId: K.p.id, physicalOnly: true }); ignite(r, c, 'pressure');
    }
    // ---- fox dummy & switchback: the player covers the inside too early
    if (st.dummy) { const p = st.dummy.p, u = T.fwd(p.s0, s), before = T.fwd(s, p.s0) < 200 && u > p.length + 60;
      if (!before && u > p.length + D.dummyExitM && u < p.length + 60) { r._ev('q18r12_switchback', { car: c.id, passed: pOk && gp < 0, physicalOnly: true }); st.dummy = null; st.lane = null; }
      else if (r.t - st.dummy.t0 > 14) { st.dummy = null; st.lane = null; }
      else { const inArc = !before && u >= 0 && u <= p.length; out.lane = slew((before || (inArc && u < D.dummyCutFrac * p.length) ? -p.sg * D.dummyOutU : p.sg * D.dummyInU) * uE); out.bias = 0; return out; } }
    else if (st.kind === 'fox' && pOk && gp > 2 && gp < D.dummyGapM && K && K.d > D.earlyBlockM && K.d < 150 && heavy && K.p.sg * P.lat > D.earlyInU * uE && (c.v - P.v) > -0.5) {
      st.dummy = { p: K.p, t0: r.t }; st.pull = 0; st.peek = 0; r._ev('q18r12_dummy', { car: c.id, cornerId: K.p.id, dCorner: +K.d.toFixed(1), physicalOnly: true }); }
    // ---- defending nemesis (steady / fox): covers the inside early
    if (nem && st.kind !== 'brute' && pOk && gp < -1 && gp > -18 && K && K.d > 6 && K.d < 90) { out.lane = slew(K.p.sg * 0.6 * uE); return out; }
    // ---- car ahead
    let ahead = null; for (const o of others) { if (o === c || o.pit) continue; const g = T.fwd(s, o.s); if (g > 0 && g < C.ttcGapM && (!ahead || g < ahead.g)) ahead = { o, g }; }
    if (!ahead) { st.pull = Math.max(0, st.pull - h); if (st.pull <= 0) { st.side = 0; st.lane = null; st.peek = 0; } return out; }
    const o = ahead.o, me = !!o.me && pOk, dv = c.v - o.v, ttc = dv > C.ttcDv ? ahead.g / dv : Infinity;
    const roomL = T.HW - half - o.lat, roomR = o.lat + T.HW - half, need = 2 * half + C.corridorM;
    let third = 0; for (const p of others) { if (p === c || p === o || p.pit) continue; const g = T.fwd(s, p.s); if (g > 0 && g < ahead.g + 6 && Math.abs(p.lat - o.lat) > 2 * half) third = p; }
    const sealed = third && Math.min(roomL, roomR) < C.lacClearM;
    const full = sd => clamp(o.lat + sd * (2 * half + C.corridorM + 0.15), -uE, uE);
    // the player ahead on a straight: tuck into the tow, then peek before any side-step (no instant lane swap)
    let force = false;
    if (me && onStraight && st.pull <= 0) {
      st.folT = ahead.g < D.atkGapM && dv > -0.8 ? (st.folT || 0) + h : 0;
      force = !(r.t < (st.coolT || 0)) && !sealed && (ttc < C.ttcS * (nem && st.kind === 'brute' ? 1.6 : 1.3) || st.folT > D.atkFollowS) && (!K || K.d > D.atkMinCornerM);
      if (!force) { out.lane = slew(o.lat); out.bias = 0; return out; }
    } else if (me && onStraight) { st.pull -= h; if (st.pull <= 0 || !st.side) { st.pull = 0; st.side = 0; st.lane = null; st.folT = 0; st.swapped = false; st.coolT = r.t + D.atkCoolS; out.lane = slew(o.lat); return out; } }
    if (onStraight && !sealed && (ttc < C.ttcS * (nem && st.kind === 'brute' ? 1.3 : 1) || (me && (force || st.pull > 0)))) {
      if (st.pull <= 0) { const atk = c.ai.drv ? (c.ai.drv.style === 'aggressive' ? 1 : 0.6) : 0.7;
        st.side = roomL >= need && (roomL >= roomR || roomR < need) ? 1 : roomR >= need ? -1 : 0; st.pull = 3.0 + (me ? D.peekS : 0); st.hot = atk > 0.9 && (c.ai.rng ? c.ai.rng() : 0.5) < 0.35; st.lane = null; st.o0 = o.lat; st.swapped = false;
        if (me && st.side) { st.peek = D.peekS; S.peekN += 1; S.peekPan = -st.side; r._ev('q18r12_peek', { car: c.id, side: st.side, kind: st.kind, gap: +ahead.g.toFixed(1), physicalOnly: true }); } }
      if (st.side) {
        if (me) {
          if (st.peek > 0) { st.peek -= h; out.lane = slew(o.lat + st.side * D.peekOffM); out.noBrake = ahead.g > 2.2 * M2.CAR_BODY.length; out.hot = nem && st.kind === 'brute'; return out; }
          // door: the player moved across into the corridor
          const shut = st.side * (o.lat - (st.lane != null ? st.lane : c.lat)) > -(2 * half + 0.1) && st.side * (o.lat - st.o0) > D.doorMoveM;
          if (shut && ahead.g < D.doorGapM) {
            if (st.kind === 'brute') { if (ahead.g < D.slamGapM) { st.slamUntil = r.t + D.slamS; st.pull = 0; st.side = 0; st.lane = null;
                const sc = S.sc || (S.sc = { feint: null, lastStamp: {}, dive: null, ole: null, door: null });
                if (!(sc.lastStamp.door_slam && r.t - sc.lastStamp.door_slam < 6)) { sc.lastStamp.door_slam = r.t; r._ev('q18r7_outplay', { windowId: 'r12', scene: 'door_slam', victimId: c.id, punish: 0, r11: true, r12: true, physicalOnly: true }); r._ev('q18r8_blocked', { car: c.id, r11: true, r12: true, physicalOnly: true }); }
                ignite(r, c, 'door'); out.slam = true; return out; }
              out.lane = slew(full(st.side)); out.noBrake = true; out.hot = true; return out; }
            const other = -st.side, rm = other > 0 ? roomL : roomR;
            if (st.kind === 'fox' && rm >= need && !st.swapped) { st.side = other; st.swapped = true; st.peek = 0.3; st.o0 = o.lat; out.lane = slew(o.lat + st.side * D.peekOffM); return out; }
            st.pull = 0; st.side = 0; st.lane = null; st.swapped = false; out.lift = C.lacDecel; return out;
          }
          out.lane = slew(full(st.side)); out.noBrake = true; out.hot = !!st.hot || (nem && st.kind === 'brute'); return out;
        }
        out.lane = full(st.side);
      }
      out.noBrake = true; out.hot = !!st.hot; return out; }
    if (sealed && ahead.g < C.lacGapM) { out.lift = C.lacDecel; return out; }
    if (st.pull > 0 && st.side) { st.pull -= h; out.lane = me ? slew(full(st.side)) : full(st.side); out.noBrake = ahead.g > 2 * M2.CAR_BODY.length; if (st.pull <= 0) { st.lane = null; st.swapped = false; } }
    if (kap && Math.abs(kap) < 1 / 12 && ahead.g < 0.9 * c.v) out.dirtyOff = C.dirtyOffM * (st.side || (kap > 0 ? -1 : 1));
    if (nem && st.kind === 'brute') out.hot = true;
    return out;
  }

  /* R12.1 symmetric active aero for the AI: same rule as the player (throttle, low lateral-load ratio, no corner ahead), same multipliers. */
  function draftK(r) { const D = B(); if (!D || D.draftK === 1) return; for (const c of r.cars) c.r12DraftK = D.draftK; }
  function aiAero(r, c, out) {
    const D = B(), S = r.r11; if (!S || !D.aiX) return;
    const E = S.env, v = c.v, kap = I().kapAt(E, c.s), latK = Math.abs(c.aLat || 0) / Math.max(1, c.mu > 0 ? c.mu : c.P.grip);
    const soon = Math.abs(I().kapAt(E, c.s + D.xAheadS * v)) > D.xKapMin || Math.abs(kap) > D.xKapMin, a0 = c.r12Aero || 0;
    const open = out.pedal === 'throttle' && (out.tv == null || out.tv > 0.9) && !soon && (a0 > 0.01 ? latK < D.xLatOffK : latK < D.xLatOnK);
    const h = H(), a = open ? Math.min(1, a0 + h / D.xOpenS) : Math.max(0, a0 - h / D.xCloseS);
    c.r12Aero = a; c.r12DragK = 1 - (1 - D.xDragK) * a; c.r12DfCut = D.xDfCut * a; c.r12DfAdd = out.pedal === 'brake' && (out.bv == null || out.bv > 0.6) ? D.brakeDfK : 0;
  }
  function view(r, S) {
    const c = r.player(), en = c.en, D = B(), marks = []; for (const id of Object.keys(S.marks)) if (S.marks[id] > r.t) marks.push(id);
    return { r12: true, aero: +S.aero.toFixed(2), pulse: en && r.t < S.pulseUntil ? +(S.pulseUntil - r.t).toFixed(2) : 0, pulseOT: !!S.pulseOT, pulseN: S.pulseN, denyN: S.denyN, holdN: S.holdTapN || 0, naN: S.naN || 0, cancelN: S.cancelN || 0, lastE: S.lastE ? { k: S.lastE.k, kind: S.lastE.kind } : null, eCancel: r.spec.q18_e12 === 'cancel', eMin: D.eMinFrac, ot: !!S.ot, eOk: !!(en && en.E >= D.eMinFrac * en.cap),
      va: +(S.vAhead || 0).toFixed(1), sk: !!(S.held & 2), eLow: !!(en && en.E < 0.25 * en.cap), hook: S.hook, arcs: S.arcs, lockN: S.lockN, clearN: S.clearN, peekN: S.peekN, peekPan: S.peekPan, tow: +S.tow.toFixed(2), guard: !!S.guard, follow: !!S.follow, gk: +S.gk.toFixed(3), wall: r.t - S.wallT < 0.25, wallN: S.wallN, beside: !!S.beside, marks, aiLock: r.cars.filter(o => !o.isPlayer && o.r11Lock && !o.pit).map(o => o.id), aiAero: B().aiX ? Object.fromEntries(r.cars.filter(o => !o.isPlayer).map(o => [o.id, +(o.r12Aero || 0).toFixed(2)])) : null,
      lock12: NEW12(r) ? 'new' : 'old', ol: +(S.ol || 0).toFixed(3), olN: S.olN || 0, risk: S.risk || 0, riskTB: S.riskTB == null ? null : S.riskTB, riskN: S.riskN || 0,
      ped13: PED13(r), rescue13: RES13(r), ol13: OL13(r), rescue: !!S.rescueOn, rescueN: S.rescueN || 0, coasting: PED13(r) === 'coast' && S.mode === 'drive' && !(S.held & 1) && !(S.held & 2) && !c.finished };
  }
  M2.q18R12 = Object.freeze({ init, eTap, playerCtl, idle, wall, aiTactics, aiAero, view, gripK, eff });
})(typeof globalThis !== 'undefined' ? globalThis : this);
