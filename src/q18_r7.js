/* Q18 R7 — simulation layer (deterministic, Node-loadable, no DOM / THREE / wall clock / Math.random).
 *
 * Gate: spec.q18_r7 = 'p0' | 'p1' | 'p2' | 'full', only on top of R5-B + R6 p2a (see r7Level in q11_duel.js).
 * With the key absent nothing in this file runs: init() is never called, so no car carries r7 fields,
 * run.q18R7Ctl does not exist and every hook in sim.js / ai.js / q13_tyres.js / raceline.js takes its original branch.
 *
 * What this layer may touch (and nothing else):
 *   - controller REQUESTS of a car (route target, follow distance, brake / grip usage, a pedal override);
 *   - four documented physical terms: far-tow drag reduction (c.r7Tow), leader harvest factor (c.r7HarvK),
 *     surface-heat grip / wear factors (c.r7s), an accounted energy credit;
 *   - its own state under run.q11.r7 and events 'q18r7_*'.
 * It never writes a pose, a velocity, a distance or a rank, never changes dt, and draws randomness only from
 * M2.fairU with kinds 1701-1709. AI decisions read car physical state only (never keys, never player-side enums).
 *
 * Constants live in this closure (not as an upper-case table on M2) so the rules snapshot of old logs is unchanged;
 * they are written into the q18r7_init event instead.
 */
(function (root) {
  'use strict';
  const M2 = root.M2, H = M2.TIME.h_s, BODY = M2.CAR_BODY;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const smooth5 = t => { t = clamp(t, 0, 1); return t * t * t * (10 + t * (-15 + 6 * t)); };

  const R7 = Object.freeze({
    // air
    cleanGapS: 2.2, turbGapS: 0.9, towMax: 0.10, towFadeS: 0.2, leaderHarvestK: 0.97, trainMax: 3, trainK: 0.5,
    // surface heat
    kUp: 0.22, kDn: 0.30, cleanShedK: 1.30, liftShedK: 2.0, heatGripK: 0.05, heatWearK: 0.25, wearBudget: 0.04, aiTurbHeat: 0.6,
    // surge
    surgeGapS: 1.6, surgeFollowK: 0.70, surgePeekM: 0.40, surgePeekMinCornerM: 25, surgePeekFadeM: 10, surgeKey: 'KeyB',
    // composure
    kC: 0.28, kR: 0.05, pressBase: 0.20, pressShowM: 0.40, teleC: 0.35, teleHeat: 0.70, teleResetC: 0.60,
    // telegraph
    teleLeadS: 1.2, teleLeadShortS: 0.95, teleSlackS: 0.9, teleFromM: 80, telePrefireM: 10, teleLifeS: 9,
    dabS: 0.14, dabBv: 0.35, earlyLeadPadS: 0.15, earlyStabS: 0.45, earlyStabDecel: 5.0, earlyClearK: 1.15, earlyClearM: 4, coverRoomM: 0.60,
    stabConfirmS: 0.30, teleCoolS: 8, lateCornerMinR: 12, lateLockM: -7, lateLockLatK: 0.5, lateLockS: 0.45, lateHoldM: 30, latePowerM: 0, lateStabS: 0.18, lateStabM: 16, earlyStabGain: 2, earlyStabBv0: 0.12,
    latePeakK: 0.75, latePeakMinM: 4, lateBrakeUseK: 1.10, gCapTele: 1.04, peakDecel: 2.0, peakSlip: 0.03,
    sweetPreS: 0.14, sweetPostS: 0.24,
    // windows
    atkOpenM: 80, atkCloseM: 30, defOpenM: 85, defCloseM: 35,
    // p1: attack window, input tolerance, two-anchor routes, judgement
    defGapS: 1.3, meleeGapS: 1.3, aiMoveFrac: 0.45, perceiveBaseS: 0.10, aiAtkRangeM: 18, aiPulseS: 5.0, aiPulseReservePct: 0.25, predatorRangeM: 12, foxFeintS: 0.5, blockHoldK: 1.5, blockHoldM: 6, defExitM: 8, defGoneM: 22, defLostM: 8,
    atkGapS: 1.5, atkRangeM: 26, atkPulseS: 5.5, atkReservePct: 0.20, diveRangeFullM: 7.5, diveRangeShortM: 4.5, sweepRangeM: 10, teleCloseM: 2, bufferS: 0.15, coyoteS: 0.12,
    feintPhase: 0.65, feintWidenK: 1.20, feintLiftS: 0.45, feintMinCornerM: 4,
    overlapMin: 0.35, flusterMinS: 0.25, flusterMaxS: 0.40, etaMin: 0.65, etaMax: 0.80, creditCoolS: 6,
    apexMarginM: 0.35, slopeMax: 0.22, edgeMarginM: 0.30, roomExtraM: 0.30, kGu: 0.05, gCapPlayer: 0.98, actGripUse: 0.965, actBrakeUse: 0.96,
    seg0MinM: 16, seg0VK: 0.9, settleVK: 0.6, settleMinM: 6, settleMaxM: 12, settleEdgeM: 0.70, actLifeS: 12, successAheadK: 0.5,
    punishGMin: 1.28, punishGMax: 1.45, punishMinS: 0.36, punishMaxS: 0.44,
    coverInM: 0.5, insideOccM: 0.3, sweepMinR: 12, factMemoryS: 0.6, earlyBrakeK: 1.15, earlyBrakeM: 4, earlyFactS: 0.30,
    routes: Object.freeze({
      // kBm is recorded but has no carrier: the Q16 same-route controller does not read brake_margin (raceline.js safety15)
      divebomb: Object.freeze({ lam: 0.85, al: -0.20, be: 0.8, mu: 1.0, kBu: 0.18, kBm: 0.75, dxMin: 14, dxMax: 20, pull: true }),
      switchback: Object.freeze({ lam: -0.90, al: 0.35, be: -0.3, mu: 1.0, kBu: 0.08, kBm: 0.5, dxMin: 6, dxMax: 18 }),
      sweep: Object.freeze({ lam: -0.85, al: 0.10, be: 0, mu: 0.15, kBu: 0.08, kBm: 0.5, dxMin: 6, dxMax: 18 }),
      block: Object.freeze({ lam: 0.85, al: -0.10, be: -0.2, mu: 1.0, kBu: 0.08, kBm: 0.5, dxMin: 6, dxMax: 18, pull: true }),
      yield: Object.freeze({ lam: -0.70, al: 0.40, be: -0.5, mu: 1.0, kBu: 0.08, kBm: 0.5, dxMin: 6, dxMax: 18 }),
    }),
    // rain
    concedeRatio: 0.62,
    fairKinds: Object.freeze({ teleType: 1701, aiMove: 1702 }),
  });

  /* Q18 R8 (spec.q18_r8 === true, on top of level 4). Twin corridors, real windows, real lunges, chains, showdown.
   * Same rules as R7: requests + accounted physical terms only (the sling is a drag reduction, the showdown is paid ERS). */
  const R8 = Object.freeze({
    // twin corridors
    sepM: BODY.width + 0.42, lockAheadM: BODY.length + 0.65, lockBehindM: BODY.length + 0.50, lockLatMinM: 0.45, clearM: 0.70, releaseM: 20, preAlignM: 14,
    // real attack window
    atkMaxGapM: 7.5, projApexMaxM: 1.8, slingDv: 1.5, lateGainM: 0.8, projMaxS: 4.0,
    // slipstream slingshot (extra drag reduction after a commit, charged in the tow)
    slingMax: 0.16, slingS: 3.5, chargeS: 5, chargeDecayS: 12, chargeMin: 0.35, aiSlingK: 0.8,
    // real rear lunge
    softM: 0.5, rampMinM: 24, rampVK: 1.7, alignEdgeM: 0.40, slingRev: 2.2,
    atkFollowK: 0.25, flipMinGapM: 3.0, flipMinCornerM: 30, coverInM: 0.6,
    defDv: 2.2, defGapM: 4.0, defMaxGapM: 7.5, defMinDv: 0.8, sweetS: 1.0, blockRoomM: 0.15, blockRangeM: 4.5, blockedLiftS: 0.7,
    blockVK: 1.3, blockMinM: 16, blockMaxM: 24, pullOutS: 0.5, aiBoostS: 1.4, tuckExitM: 6, tuckLifeS: 9, olePunishK: 2.2,
    // long game
    showdownS: 150, finalLaps: 3, showdownPulseK: 0.8, showdownSlingK: 0.5, showdownMin: 0.2, grindS: 55, grindGripK: 0.012, grindFinalK: 0.07,
    duelZoomM: 3.5, lockLifeS: 30, ribbonStepM: 0.8, ribbonMaxM: 46, shadowM: 14,
    // ---- R8.5
    slopeMax8: 0.16, rollS: 1.8, rollN: 15, ribbonStep85: 0.6,
    t3ChainGapM: 2.2,                                   // T3 (36 m straight) opens only as the continuation of a T2 fight
    defSlowDv: 0.8,                                     // inside defGapM (1.5 was tried: it delays every real lunge window and both blocks fail)
    xUnlockLatM: 0.35, xBurstS: 1.6, oleExitS: 0.40,    // X-switchback: release once the deep car has slid out; exit burst; diver's late throttle
    w2wMaxS: 3.2, settleGrip: 0.985,                    // past this, the next corner settles: the inside car gets its full friction circle
    cushionLatV: 0.6,                                   // block cushion: only a car moving sideways into the sector (|vLat| > this)
    tensionS: 70, tensionFinalK: 0.6, leadCalmS: 4.0, calmDecayS: 30, chaseGapS: 1.8,
  });
  /* R8 yield: same anchors as R7's, but the exit eases back to the line over 14-24 m. With R7's 7.5 m the cut-back out of a
   * hairpin is an S-bend and the same-route controller slows the car to 5.5 m/s exactly where it should be accelerating. */
  /* R8.5 yield: late-apex FAST entry for the car that gives the inside. The diver owns the inside apex, so the yielder's
   * apex is a wide, late one (mu 0.35 = a third of the way in): low curvature, no artificial lift, exit carried wide and
   * long (18-28 m). The R8 version (mu 1.0) asked for an apex the diver already occupied; the corridor clamp folded it
   * into an S on exit and the same-route controller braked the yielder to 7.6 m/s exactly where it should accelerate. */
  const YIELD8 = Object.freeze({ lam: -0.70, al: 0.45, be: -0.3, mu: 0.35, kBu: 0.08, kBm: 0.5, dxMin: 18, dxMax: 28 });
  const DIVE8 = Object.freeze(Object.assign({}, R7.routes.divebomb, { hairpinK: 0.75 }));
  /* R8 attack route table: same as R7 except the hairpin-aware dive. Used for the real route AND its ribbon. */
  /* R9 dive wedge: against a rival on the full-width out-in-out line, a deep hairpin apex (R ~4 m) is 3 m/s slower than the
   * rival's arc. The wedge brakes late and takes a shallower apex (40 % depth): still inside the rival, on a usable radius. */
  /* R9.5 hairpin wedge (R < 8 m): the late-braking car wins by being ALONGSIDE / AHEAD at turn-in, not by a deeper apex.
   * It enters off-line on the inside (lam .55, still a full corridor inside a rival that turns in from the outside) and then
   * takes a near-native apex (25 % depth): a usable radius, so the time gained on the brakes is kept through the apex. */
  const DIVE9 = Object.freeze(Object.assign({}, DIVE8, { hairpinK: 0.25, kBu: 0.24, hairpinLam: 0.55 }));
  /* R10 hairpin wedge: the inside of a 6 m hairpin is a 5.5 m radius (~7 m/s on the limit) against ~9.5 m/s on the outside.
   * The wedge now wins on the brakes and on the exit: it enters just inside the rival (lam .40) and takes a near-centre apex
   * (10 % depth, ~R 5.8 -> 8.2-9 m/s with the committed grip request); the corridor clamp (exit ownership) keeps the rival
   * from turning back across it before the exit. */
  const DIVE10 = Object.freeze(Object.assign({}, DIVE9, { hairpinK: 0.10, hairpinLam: 0.50 }));
  const atkRt = (S, route) => S && S.r8 && route === 'divebomb' ? (S.r10 ? DIVE10 : S.r9 ? DIVE9 : DIVE8) : R7.routes[route];
  const BLOCK_OUT = Object.freeze({ lam: -0.78, al: 0, be: -0.2, mu: 1.0, kBu: 0.08, kBm: 0.5, dxMin: 6, dxMax: 18, pull: true });

  /* AI ratings on the player's 8-attribute scale (spec 5.4 as approved; AI-1 con 58 / dfn 58). */
  const AI8 = Object.freeze({
    'AI-1': Object.freeze({ pers: 'predator', spd: 90, brk: 92, atk: 88, dfn: 58, tyr: 70, con: 58, sta: 82, awr: 66 }),
    'AI-2': Object.freeze({ pers: 'predator', spd: 91, brk: 88, atk: 94, dfn: 58, tyr: 52, con: 50, sta: 90, awr: 60 }),
    'AI-3': Object.freeze({ pers: 'fortress', spd: 86, brk: 82, atk: 66, dfn: 92, tyr: 82, con: 88, sta: 76, awr: 80 }),
    'AI-4': Object.freeze({ pers: 'fortress', spd: 85, brk: 86, atk: 62, dfn: 88, tyr: 78, con: 76, sta: 68, awr: 84 }),
    'AI-5': Object.freeze({ pers: 'opportunist', spd: 82, brk: 80, atk: 58, dfn: 70, tyr: 94, con: 94, sta: 62, awr: 96 }),
  });
  const NEUTRAL8 = Object.freeze({ pers: null, spd: 85, brk: 85, atk: 70, dfn: 70, tyr: 75, con: 75, sta: 75, awr: 75 });
  const rateOf = c => AI8[c.id] || NEUTRAL8;

  // ---------------------------------------------------------------- geometry helpers
  function fwdGap(T, a, b) { const g = T.fwd(a.s, b.s); return g > T.TOTAL / 2 ? g - T.TOTAL : g; }
  /* Per-corner window table, from track geometry only. Lpre = length of the straight leading into the corner. */
  function corners(T) {
    const out = [], n = T.prims.length;
    T.prims.forEach((p, i) => {
      if (p.kind !== 'A') return;
      const prev = T.prims[(i - 1 + n) % n], Lpre = prev.kind === 'S' ? prev.length : 0;
      const cls = Lpre >= 80 ? 'full' : Lpre >= 30 ? 'short' : Lpre >= 15 ? 'sweep' : 'none';
      const fit = x => Math.min(x, Math.max(0, Lpre - 2));
      const atkOpen = cls === 'none' ? 0 : fit(R7.atkOpenM), defOpen = cls === 'none' ? 0 : fit(R7.defOpenM);
      out.push({ id: p.id, sg: p.sg, R: p.R, s0: p.s0, s1: p.s1, len: p.length, Lpre, cls,
        atkOpen, atkClose: atkOpen * R7.atkCloseM / R7.atkOpenM, defOpen, defClose: defOpen * R7.defCloseM / R7.defOpenM,
        tele: cls === 'full' || cls === 'short', teleLeadS: cls === 'full' ? R7.teleLeadS : R7.teleLeadShortS,
        teleMaxD: cls === 'full' ? R7.teleFromM : Lpre + R7.telePrefireM });
    });
    return out;
  }
  function cornerAhead(S, T, s) {
    let best = null;
    for (const c of S.corners) { const d = T.fwd(s, c.s0); if (d <= T.TOTAL / 2 && (!best || d < best.d)) best = { c, d }; }
    return best;
  }
  /* Distance this car needs to slow from its current speed to the corner speed, with its own parameters. Estimate only:
   * used to place a telegraph, never to drive the car. */
  function brakeDist(o, c) {
    const P = o.P, g = (P.grip || 10) * 0.9, vc = M2.ai.cornerSpeed(c.R, g, P.downforce_k || 0, 0.9), ab = 0.88 * Math.min(P.brake_max || 7, g);
    const v = Math.max(1, o.v);
    return clamp((v * v - vc * vc) / (2 * Math.max(1, ab)), 3, 45);
  }

  // ---------------------------------------------------------------- init
  function init(r, level) {
    const S = { version: 1, level, mode: r.spec.q18_r7, surge: false, surgeLive: false, surgeSide: 0, targetId: null, targetTau: Infinity,
      cars: {}, corners: corners(r.T), stats: { tele: 0, peaks: 0, surgeOn: 0, surgeLiveTicks: 0 } };
    if (level >= 2) Object.assign(S, { win: null, lastWin: null, act: null, inp: null, held: {}, winKeys: {}, serial: 0, creditT: {},
      fluster: r.spec.q18_r7_nofluster !== true,
      p1: { windows: 0, commits: 0, sweet: 0, counter: 0, critical: 0, misses: 0, feints: 0, flusters: 0, punishes: 0, success: 0 } });
    if (level >= 3) Object.assign(S, { enc: null, hist: [], defKeys: {},
      p2: { windows: 0, melee: 0, commits: 0, counter: 0, sweet: 0, critical: 0, held: 0, overtaken: 0, noPress: 0, punishes: 0, noWindow: {}, aiMoves: {} } });
    for (const c of r.cars) {
      c.r7s = { h: 0, gripK: 1, base: 0, extra: 0 };
      const a8 = rateOf(c);
      S.cars[c.id] = { zone: 'clean', tau: Infinity, tow: 0, aheadId: null, chain: 0, zt: { clean: 0, tow: 0, turb: 0 }, towMax: 0, hMax: 0,
        C: c.isPlayer ? null : 1, Cmin: c.isPlayer ? null : 1, con: a8.con, pers: level >= 4 ? a8.pers : null, tele: null, teleKey: null };
    }
    if (level >= 4 && r.spec.q18_r8 === true) S.r8 = { lock: null, charge: 0, sling: null, showdown: 0, grind: {}, tension: {}, pitSeen: {}, lockSerial: 0,
      stats: { locks: 0, lockS: 0, chains: 0, leadChanges: 0, slings: 0, showdowns: 0, lunges: 0, blocked: 0 } };
    // Q18 R9 (spec.q18_r9 on top of R8): flow band, standard pace by default, save = ERS recharge, endgame cracks
    if (S.r8 && r.spec.q18_r9 === true && M2.Q18R9) { const R9 = M2.Q18R9;
      S.r9 = { harv: {}, cornerIn: {}, cracks: 0, recharge: 0 };
      for (const c of r.cars) c.r9Taper = r.spec.q18_r11 === true && M2.Q18R11 ? M2.Q18R11.taper : R9.taper;   // R11: ERS fade moved up to the 31 m/s straight
      const P = r.player(); if (P && P.agent && P.agent.pace === 'save') { P.agent.pace = 'std'; r._agentParams(P); }
      r._ev('q18r9_init', { rules: R9, playerPace: P && P.agent ? P.agent.pace : null, physicalOnly: true }); }
    // Q18 R10 (spec.q18_r10 on top of R9.5): player-owned pace (apex-exit slingshot), ramped brake rates, louder windows
    if (S.r9 && r.spec.q18_r10 === true && M2.Q18R10) {
      S.r10 = { apex: null, apexKey: {}, apexN: 0, apexHit: 0, apexMiss: 0, sling: null, brk: {}, warn: false };
      r._ev('q18r10_init', { rules: M2.Q18R10, physicalOnly: true }); }
    r.q11.r7 = S;
    r.q18R7Ctl = car => ctl(r, car);
    if (r.q11.r6) r.q11.r6.r7Concede = grip => grip / gripBase(r) < R7.concedeRatio;
    r._ev('q18r7_init', { level, mode: S.mode, rules: R7, corners: S.corners, ai8: AI8,
      note: 'controller requests + accounted physical terms only; no pose/velocity writes; AI reads physical state only', physicalOnly: true });
    if (S.r8) r._ev('q18r8_init', { rules: R8, physicalOnly: true });
    // R8.5 block cushion (read by sim._cushion): the car behind a door being shut brakes with its own tyre, not 14 m/s^2
    if (S.r8) r.q18R8Cushion = { latV: R8.cushionLatV, mu: a => Math.max(4, (a.P.grip || 10) * (M2.tyreGrip ? M2.tyreGrip(a) : 1) * 0.98) };
  }

  // ---------------------------------------------------------------- air zones (called from Run._drafts every grid tick)
  function air(run) {
    const S = run.q11.r7, T = run.T, cars = run.cars;
    let leader = null;
    for (const c of cars) {
      const st = S.cars[c.id];
      st.aheadId = null; st.tau = Infinity; st.chain = -1;
      if (c.pit || c.crash || c.finished) continue;
      if (!leader || c.dist > leader.dist) leader = c;
      let best = Infinity, bo = null;
      for (const o of cars) {
        if (o === c || o.pit || o.crash || o.finished) continue;
        const g = fwdGap(T, c, o);
        if (g > 0.15 && g < best) { best = g; bo = o; }
      }
      if (bo) { st.aheadId = bo.id; st.tau = best / Math.max(5, c.v); st.gapM = best; }
    }
    const byId = {}; for (const c of cars) byId[c.id] = c;
    const chainOf = (id, depth) => {
      const st = S.cars[id]; if (st.chain >= 0) return st.chain;
      if (!st.aheadId || !(st.tau <= R7.cleanGapS) || depth > cars.length) return (st.chain = 0);
      return (st.chain = chainOf(st.aheadId, depth + 1) + 1);
    };
    const cg = S.r9 ? R7.cleanGapS * M2.Q18R9.towGapK : R7.cleanGapS;   // R9.5: the far tow band reaches further (R9 speeds shrink the time gap)
    for (const c of cars) {
      const st = S.cars[c.id], out = c.pit || c.crash || c.finished;
      const tau = out ? Infinity : st.tau, chain = out ? 0 : chainOf(c.id, 0);
      st.zone = tau > cg ? 'clean' : tau < R7.turbGapS ? 'turb' : 'tow';
      // Far tow: full inside the band, fading out over towFadeS at the far end; blended away where the native
      // (<= 10 m) slipstream already acts, so close following is not stronger than in R6.
      const fade = tau >= cg ? 0 : clamp((cg - tau) / R7.towFadeS, 0, 1);
      const tow = out || c.v < M2.DRAFT.lead_v_min ? 0 : R7.towMax * fade * (1 - clamp(c.draft || 0, 0, 1)) * (chain > R7.trainMax ? R7.trainK : 1);
      st.tow = tow; c.r7Tow = tow;
      if (S.r8) { const sl = c.isPlayer ? S.r8.sling : st.atk && st.atk.sling;   // R8 slingshot: an extra, decaying drag reduction after a commit
        if (sl && !out && run.t < sl.until && run.t >= (sl.from || 0)) { const fade = clamp((sl.until - run.t) / (0.4 * R8.slingS), 0, 1);
          c.r7Tow = Math.min(0.45, tow + sl.k * fade); c.r8Rev = R8.slingRev * (sl.k / R8.slingMax) * fade; }
        else if (c.r8Rev) delete c.r8Rev; }
      c.r7HarvK = c === leader ? R7.leaderHarvestK : null;
      // Q18 R9 save = "flow" mode: braking / coasting recharge is saveHarvest stronger (accounted harvest, same lap cap)
      if (S.r9 && c.isPlayer && M2.q13Tyres && M2.q13Tyres.pace(c) === 'save') c.r7HarvK = (c.r7HarvK || 1) * (1 + M2.Q18R9.saveHarvest);
      if (run.phase === 'RUNNING') { st.zt[st.zone] += 1; if (tow > st.towMax) st.towMax = tow; }
    }
  }

  // ---------------------------------------------------------------- tyre hooks
  /* Called from q13_tyres.integrate: dw0 = native wear increment of this step. Adds the surface-heat share under a hard
   * cumulative budget: sum(extra) <= wearBudget * sum(dw0) at every instant. */
  function wear(c, dw0) {
    const q = c.r7s; q.base += dw0;
    let extra = dw0 * R7.heatWearK * q.h;
    const room = R7.wearBudget * q.base - q.extra;
    if (extra > room) extra = room > 0 ? room : 0;
    q.extra += extra;
    return dw0 + extra;
  }
  /* Track grip baseline: the best tyre family on the current line water. Environment only. Dry => 1. */
  function gripBase(r) {
    const w = r.wet && r.wxNow ? (r.wxNow.Wl != null ? r.wxNow.Wl : r.wxNow.W || 0) : 0;
    if (!(w > 0)) return 1;
    return Math.max(M2.wetMul('dry', w), M2.wetMul('I', w), M2.wetMul('W', w));
  }

  // ---------------------------------------------------------------- per-tick step (from q16Step, RUNNING only)
  function step(r) {
    const S = r.q11.r7, X = M2.q11x, T = r.T, P = r.player(), live = r.pilot === 'driver' && !r.sc && !r.calm() && X.legal(P);
    // --- surge: a real, visible act (closer follow + nose out to one side), only inside surgeGapS of the car ahead
    const pst = S.cars[P.id], tgt = live && pst.aheadId ? r.cars.find(x => x.id === pst.aheadId) : null;
    const tgtOk = !!tgt && X.legal(tgt) && pst.tau < R7.surgeGapS;
    S.targetId = tgtOk ? tgt.id : null; S.targetTau = tgtOk ? pst.tau : Infinity;
    const wasLive = S.surgeLive;
    S.surgeLive = S.surge && tgtOk;
    if (S.surgeLive) {
      S.stats.surgeLiveTicks += 1;
      if (!wasLive || !S.surgeSide) {
        const d = P.lat - tgt.lat, K = cornerAhead(S, T, P.s);
        S.surgeSide = Math.abs(d) > 0.1 ? (d > 0 ? 1 : -1) : (K ? K.c.sg : 1);
      }
    } else S.surgeSide = 0;
    // --- surface heat (every car)
    for (const c of r.cars) {
      const q = c.r7s, st = S.cars[c.id];
      const u = c.isPlayer ? (S.surgeLive ? 1 : 0) : (st.zone === 'turb' ? R7.aiTurbHeat : 0);
      const dirty = clamp(c.dirty != null ? c.dirty : (c.draft || 0), 0, 1);
      const lift = (c.ctrl && c.ctrl.pedal !== 'throttle') || (c.isPlayer && !S.surgeLive);
      const up = c.pit || c.crash ? 0 : R7.kUp * u * (0.5 + 0.5 * dirty) * (1 - q.h);
      const dn = R7.kDn * (st.zone === 'clean' ? R7.cleanShedK : 1) * (lift ? R7.liftShedK : 1) * (c.r12ShedK || 1) * q.h;
      q.h = clamp(q.h + (up - dn) * H, 0, 1);
      q.gripK = 1 - R7.heatGripK * q.h * q.h;
      if (S.r8 && S.r8.grind[c.id]) q.gripK -= (finalLaps(r, c) ? R8.grindFinalK : R8.grindGripK) * S.r8.grind[c.id];   // R8: a rival worn down by sustained pressure falls off the cliff in the final laps
      if (q.h > st.hMax) st.hMax = q.h;
    }
    // --- composure of the car directly ahead of the player; everyone else recovers
    for (const o of r.cars) {
      if (o.isPlayer) continue;
      const st = S.cars[o.id];
      if (S.surgeLive && o === tgt && !(r.t < (st.coolUntil || 0))) {
        const Pt = clamp((R7.surgeGapS - pst.tau) / 1.0, 0, 1), show = clamp(Math.abs(P.lat - o.lat) / R7.pressShowM, 0, 1);
        const press = Pt * (R7.pressBase + (1 - R7.pressBase) * show), resil = 0.6 + 0.8 * st.con / 100;
        // R8.5 rivalry tension: in the final laps a long-harassed rival cracks faster (it then shows the R7 tells / lock-ups)
        // R9.5: in the final laps a calm, un-harassed rival holds its nerve (slow drain); a long-harassed / worn one cracks fast
        const tens = S.r8 && finalLaps(r, o) ? (S.r9 ? M2.Q18R9.calmK0 + M2.Q18R9.calmTensK * Math.max(S.r8.tension[o.id] || 0, S.r8.grind[o.id] || 0)
          : 1 + R8.tensionFinalK * (S.r8.tension[o.id] || 0)) : 1;
        st.C = clamp(st.C - R7.kC * press * tens * (1 + 0.5 * o.r7s.h) / resil * H, 0, 1);
        st.press = press;
      } else { st.C = clamp(st.C + R7.kR * (1 - st.C) * H, 0, 1); st.press = 0; }
      // Q18 R9 endgame crack: final laps, the player right on this rival's gearbox (< crackGapM): a long-harassed (tension) or
      // worn-down (grind) rival loses composure even without Surge and is pushed towards the late-lock tell (real lock-up, runs deep).
      let crack = 0;
      if (S.r9 && live && finalLaps(r, o) && X.legal(o)) { const gb = fwdGap(T, P, o);
        if (gb > 0 && gb < M2.Q18R9.crackGapM) crack = M2.Q18R9.crackTensionK * (S.r8.tension[o.id] || 0) + M2.Q18R9.crackGrindK * (S.r8.grind[o.id] || 0); }
      if (crack > 0 && !(S.surgeLive && o === tgt)) { st.C = clamp(st.C - R7.kC * crack / (0.6 + 0.8 * st.con / 100) * H, 0, 1); st.crack = true; } else st.crack = false;
      if (st.C < st.Cmin) st.Cmin = st.C;
      teleStep(r, S, o, st, (S.surgeLive && o === tgt) || crack > 0);
      if (st.punish) { const pu = st.punish;
        if (pu.until == null) { if (distTo(T, o, pu.corner) <= 0) { pu.until = r.t + pu.s; r._ev('q18r7_punish', { victimId: o.id, cornerId: pu.corner.id, g: pu.g, durS: pu.s, v: o.v, windowId: pu.windowId, physicalOnly: true }); }
          else if (r.t - pu.t0 > R7.teleLifeS) st.punish = null; }
        else if (r.t >= pu.until) { st.punish = null;
          // R8.5 X-switchback: the car that ran deep into the given inside is still sorting the car out after the apex:
          // it cannot get back on the power at once (real lost exit), which is where the yielder crosses back under it.
          if (pu.ole && S.r8) { st.flusterUntil = r.t + R8.oleExitS; r._ev('q18r8_ole_exit', { car: o.id, windowId: pu.windowId, holdS: R8.oleExitS, v: o.v, physicalOnly: true }); } } }
      if (st.flusterUntil != null && r.t >= st.flusterUntil) st.flusterUntil = null;
      if (st.atk && (st.atk.geo.uOf(o.s) >= st.atk.geo.uX + (S.r10 && st.atk.move === 'dive' ? M2.Q18R10.exitOwnM : 0) || r.t - st.atk.t0 > R7.actLifeS)) st.atk = null;
      if (st.atk && st.atk.feintUntil != null && r.t >= st.atk.feintUntil) { const A = st.atk; A.feintUntil = null; A.rt = R7.routes.switchback;
        A.geo = buildRoute(T, T.byId[A.corner.id], A.rt, { s: o.s, lat: o.lat, latV: o.latV, v: o.v }, nativeLine(T, o));
        r._ev('q18r7_ai_feint', { car: o.id, windowId: A.windowId, cornerId: A.corner.id, from: 'divebomb', to: 'switchback', physicalOnly: true }); }
      if (st.def && (st.def.geo.uOf(o.s) >= st.def.geo.uX || r.t - st.def.t0 > R7.actLifeS)) st.def = null;
      if (S.r8 && st.atk && st.atk.side8 && !S.r8.lock) {   // R8 block: the player shut this car's corridor before it got its nose alongside -> it has to lift
        const gb = fwdGap(T, o, P);
        if (gb > 0 && gb < R8.blockRangeM && eMaxOf(T) - st.atk.side8 * P.lat < R8.sepM - R8.blockRoomM) {
          const A = st.atk, other = -A.side8, dC = distTo(T, o, A.corner);
          // early block: the car still has room and road to go the other way, once. Late block: nowhere to go, it has to lift.
          if (!A.flipped && gb >= R8.flipMinGapM && dC >= R8.flipMinCornerM && roomOn(T, P.lat, other)) {
            A.flipped = true; A.side8 = other; A.move = other === A.corner.sg ? 'dive' : 'switch'; A.rt = R7.routes[A.move === 'dive' ? 'divebomb' : 'switchback'];
            A.geo = buildRoute(T, T.byId[A.corner.id], A.rt, { s: o.s, lat: o.lat, latV: o.latV, v: o.v }, nativeLine(T, o));
            if (S.enc && S.enc.ai && S.enc.targetId === o.id) { S.enc.ai.side = other; S.enc.ai.move = A.move; S.enc.lungeSide = other; }
            r._ev('q18r8_flip', { car: o.id, windowId: A.windowId, toSide: other, move: A.move, gapM: gb, dCorner: dC, playerLat: P.lat, physicalOnly: true });
          } else {
            r._ev('q18r8_blocked', { car: o.id, windowId: A.windowId, side: A.side8, gapM: gb, dCorner: dC, playerLat: P.lat, v: o.v, physicalOnly: true });
            S.r8.stats.blocked += 1; if (S.enc && S.enc.ai && S.enc.targetId === o.id) S.enc.ai.blocked = true;
            // door shut: it lifts, then tucks in behind the player's line for this corner (no second go round the other side)
            st.tuck = { corner: A.corner, t0: r.t, at: S.act && S.act.geo ? S.act.geo.at : nativeLine(T, P) };
            if (o.q18DuelBoostUntilT) o.q18DuelBoostUntilT = r.t;
            st.atk = null; st.flusterUntil = r.t + R8.blockedLiftS;
          }
        }
      }
      if (st.tuck && (distTo(T, o, st.tuck.corner) < -(st.tuck.corner.len + R8.tuckExitM) || r.t - st.tuck.t0 > R8.tuckLifeS || fwdGap(T, o, P) < 0)) st.tuck = null;
      if (S.r8 && st.atk && st.atk.boostAt != null && r.t >= st.atk.boostAt && !(S.r10 && st.atk.move === 'dive' && st.atk.geo.uOf(o.s) < st.atk.geo.uA)) { st.atk.boostAt = null; o.q18DuelBoostUntilT = r.t + R8.aiBoostS; }   // R10: a dive ignites at the apex (the burst goes into the exit)   // paid deployment (existing q18 boost path)
      const burst = !!(st.atk && st.atk.burstUntil != null && r.t < st.atk.burstUntil && o.en && o.en.E > R7.aiPulseReservePct * o.en.cap);
      if (burst) o.r7Burst = true; else if (o.r7Burst) delete o.r7Burst;
    }
    if (S.r8) r8Step(r, S, live, P, tgt, tgtOk);
    const r12 = !!(r.r11 && r.r11.r12);   // Q18 R12: the R7/R8/R10 attack / defend / apex windows never open (the R12 duel lives in q18_r12.js)
    if (S.r10 && !r12) r10Step(r, S, live, P);
    if (S.level >= 3 && !r12) defStep(r, S, live, P);
    if (S.level >= 2 && !r12) atkStep(r, S, live, P);
    if (r.k % 60 === 0) {   // composure samples for the replay desk (log only)
      const C = {}; let any = S.surgeLive;
      for (const o of r.cars) { if (o.isPlayer) continue; const c = S.cars[o.id].C; if (c < 0.999) { C[o.id] = +c.toFixed(3); any = true; } }
      if (any || S.sampOn) r._ev('q18r7_sample', { C, heat: +P.r7s.h.toFixed(3), surge: S.surgeLive, targetId: S.targetId, physicalOnly: true });
      S.sampOn = any;
    }
  }

  // ================================================================ R10: apex-exit slingshot + brake-rate ramps
  /* Every tick: (1) each car's brake-rate factor moves toward its target (cruise margin or full) at 1/brakeRampS per second,
   * so no change of rule can stamp on the brakes in one tick; (2) the apex-exit window of T1 / T5 / T6: it opens when the
   * player passes apexOpenFrac of the corner and lasts apexWinS. Pressing E inside it fires a 1.4 s exit slingshot (paid ERS,
   * apexCostK of the normal deploy price). No press = nothing happens (normal exit, no penalty). */
  function r10Step(r, S, live, P) {
    const Q = S.r10, A = M2.Q18R10, T = r.T;
    for (const c of r.cars) { const b = Q.brk[c.id] || (Q.brk[c.id] = { k: M2.Q18R9.cruiseBrakeK, want: M2.Q18R9.cruiseBrakeK });
      const d = b.want - b.k, step = (1 - M2.Q18R9.cruiseBrakeK) / A.brakeRampS * H; b.k = Math.abs(d) <= step ? b.want : b.k + Math.sign(d) * step; }
    if (Q.sling) { const en = P.en; if (en && Q.sling.E0 != null) { const spent = Q.sling.E0 - en.E; if (spent > 0) { en.E = Math.min(en.cap, en.E + spent * (1 - A.apexCostK)); Q.sling.refund = (Q.sling.refund || 0) + spent * (1 - A.apexCostK); } } if (en) Q.sling.E0 = en.E; }
    if (Q.sling && r.t >= Q.sling.until) Q.sling = null;
    if (Q.apex && r.t > Q.apex.until) { if (!Q.apex.hit) { Q.apexMiss += 1; r._ev('q18r10_apex_miss', { cornerId: Q.apex.corner, physicalOnly: true }); } Q.apex = null; }
    if (!live || Q.apex || S.win || S.act || (r.r11 && r.r11.r12 && r.r11.mode === 'drive')) return;   // Q18 R12: no apex ghost window in drive mode
    const K = S.corners.find(c => { const d = T.fwd(c.s0, P.s); return d >= 0 && d <= c.len; });
    if (!K || A.apexCorners.indexOf(K.id) < 0) return;
    const into = T.fwd(K.s0, P.s), key = (r.lapOf(P) || 0) + ':' + K.id;
    if (into >= A.apexOpenFrac * K.len && !Q.apexKey[key]) { Q.apexKey[key] = true; Q.apexN += 1;
      Q.apex = { corner: K.id, t0: r.t, until: r.t + A.apexWinS, hit: false };
      r._ev('q18r10_apex_open', { cornerId: K.id, v: P.v, untilT: Q.apex.until, physicalOnly: true }); }
  }
  /* E inside the apex window: the exit slingshot (paid deployment through the existing q18 duel-boost path, cheaper). */
  function apexKey(r, S, inp) {
    const Q = S.r10, A = M2.Q18R10, P = r.player(), en = P.en;
    if (!Q || !Q.apex || Q.apex.hit || inp.type !== 'keydown' || inp.repeat || r.pilot !== 'driver' || r.phase !== 'RUNNING') return null;
    if (!en || en.lock || en.E < A.apexMinE * en.cap) return ['discarded', 'r10_apex_low_energy'];
    Q.apex.hit = true; Q.apexHit += 1; Q.sling = { until: r.t + A.apexBoostS, corner: Q.apex.corner, E0: P.en ? P.en.E : null };
    P.q18DuelBoostUntilT = Math.max(P.q18DuelBoostUntilT || 0, r.t + A.apexBoostS); P.r10ApexUntilT = r.t + A.apexBoostS; r._agentParams(P);
    r._ev('q18r10_apex_hit', { cornerId: Q.apex.corner, tIn: r.t - Q.apex.t0, v: P.v, untilT: Q.sling.until, physicalOnly: true });
    return ['accepted', 'r10_apex_sling'];
  }

  // ================================================================ R8: twin corridors, charge, showdown
  const finalLaps = (r, c) => r.laps != null && r.laps - (r.lapOf(c) || 0) < R8.finalLaps;
  const eMaxOf = T => T.HW - BODY.width / 2 - R7.edgeMarginM;
  /* What a car would steer for without the corridor: its committed route, else its own (held) racing line. */
  function baseLine(r, S, c) {
    const T = r.T;
    if (c.isPlayer) { const a = S.act; return a && a.geo && !a.feint ? a.geo.at : nativeLine(T, c); }
    const st = S.cars[c.id]; if (st.atk) return st.atk.geo.at; if (st.def) return st.def.geo.at;
    const mem = (c.ai || c.agent || {}).mem;
    const nat = nativeLine(T, c);
    return mem && M2.lines.holdE ? q => (mem.hold ? M2.lines.holdE(mem.hold, T, T.norm(q)) : nat(q)) : nat;
  }
  /* Corridor clamp of a steering TARGET. While locked the road is split at the pair's mid line: each car keeps to its
   * side, lane centres at least sepM apart. Nobody cuts to the apex or sweeps back to the line across the other car.
   * Once one car is clear by clearM the car BEHIND is free (it may cross behind), the car AHEAD eases back over releaseM. */
  /* R8.5 settle: after w2wMaxS side by side, in a corner, the car on the INSIDE of that corner (shorter, geometrically
   * stronger line) may use its full friction circle (requests up to settleGrip); the outside car keeps its normal use.
   * Requests only: the friction circle decides; nobody gets power or grip it does not have. */
  function settleLv(r, S, c) {
    const Lk = S.r8 && S.r8.lock; if (!Lk || Lk.rel || Lk.w2wS < R8.w2wMaxS) return null;
    if (!(c.isPlayer || c.id === Lk.withId)) return null;
    const K = S.corners.find(k => { const d = r.T.fwd(k.s0, c.s); return d >= 0 && d <= k.len; }); if (!K) return null;
    const side = c.isPlayer ? Lk.side : -Lk.side; if (side !== K.sg) return null;
    return lv => Object.assign({}, lv, { grip_use: Math.max(lv.grip_use, R8.settleGrip), brake_use: Math.max(lv.brake_use, R8.settleGrip) });
  }
  /* R10: the twin-corridor limit is slew-limited (limRateMs). The R9.5 rule switches (claim at lockAheadM, lead at
   * leadAheadM, lock entry) each moved the limit up to 2 m in one tick: a car squeezed across the other (chop / contact).
   * State per car, updated only from the controller path (view = false), keyed by lock id + side. */
  function lane8(r, S, c, base, view) {
    const raw = lane8raw(r, S, c, base);
    if (!S.r10 || raw === base || !S.r8.lock) return raw;
    const Lk = S.r8.lock, side = c.isPlayer ? Lk.side : -Lk.side, A = M2.Q18R10, Q = S.r10, key = Lk.id + ':' + side;
    // the limit itself = where raw(q) sits relative to base(q) at the car: recover it from the car's own station
    const st = Q.lim || (Q.lim = {}), m = st[c.id], limNow = raw.lim;
    if (limNow == null) return raw;
    let lim = limNow;
    if (m && m.key === key && Number.isFinite(m.lim)) { const dt = Math.max(H, r.t - m.t), dmax = A.limRateMs * dt; lim = m.lim + clamp(limNow - m.lim, -dmax, dmax); }
    if (!view) st[c.id] = { key, lim, t: r.t };
    const eMax = eMaxOf(r.T);
    return q => clamp(softSide(base(q), lim, side), -eMax, eMax);
  }
  function lane8raw(r, S, c, base) {
    const Lk = S.r8.lock; if (!Lk) return base;
    const P = r.player(), mine = c.isPlayer, o = mine ? r.cars.find(x => x.id === Lk.withId) : c.id === Lk.withId ? P : null;
    if (!o) return base;
    // released: both cars ease out together with Lk.k (a car behind snapping straight back to its line is a kink -> the controller brakes)
    const side = mine ? Lk.side : -Lk.side, eMax = eMaxOf(r.T), half = 0.5 * (R8.sepM + 0.16) * Lk.k;   // +0.16 m: tracking lag of a car on the limit must not eat the clearance
    // R9.5 racing room: the car clearly ahead (> leadAheadM) owns its line and keeps only leadMinSepM from where the other car
    // IS; the car behind takes the full separation from where the leader is. (R8: both share the middle.)
    if (S.r9) { const g = fwdGap(r.T, c, o), A9 = M2.Q18R9, K = cornerAhead(S, r.T, c.s);
      // a committed late-braker that has its nose up the INSIDE of the next corner (within lockAheadM) claims the apex:
      // the outside car leaves it a full corridor (real racing room), the diver keeps only the minimum from the other car
      const dive = x => x.isPlayer ? !!(S.act && !S.act.feint && S.act.route === 'divebomb') : !!(S.cars[x.id] && S.cars[x.id].atk && S.cars[x.id].atk.move === 'dive');
      const inside = x => K && K.c.sg * (x.lat - (x === c ? o : c).lat) > 0;
      const claim = Math.abs(g) < R8.lockAheadM ? (dive(c) && inside(c) ? 1 : dive(o) && inside(o) ? -1 : 0) : 0;
      if (claim) { const lim9 = o.lat + side * (claim > 0 ? (S.r10 && !c.isPlayer ? R8.sepM : A9.leadMinSepM) : R8.sepM + 0.16) * Lk.k;   /* R10: an AI diver claiming the apex still leaves the player a full body separation */ { const f = q => clamp(softSide(base(q), lim9, side), -eMax, eMax); f.lim = lim9; return f; } }
      if (Math.abs(g) > A9.leadAheadM) { const own = g < 0, lim9 = o.lat + side * (own ? A9.leadMinSepM : R8.sepM + 0.16) * Lk.k;
        { const f = q => clamp(softSide(base(q), lim9, side), -eMax, eMax); f.lim = lim9; return f; } } }
    const mid = clamp(0.5 * (c.lat + o.lat), -eMax + half, eMax - half), lim = mid + side * half;
    { const f = q => clamp(softSide(base(q), lim, side), -eMax, eMax); f.lim = lim; return f; }
  }
  /* Smooth one-sided limit: e stays on `side` of lim. A hard max / min puts a kink in the route where the line crosses
   * the limit, and the same-route controller reads a kink as a tight corner and brakes (measured: 15.7 -> 11.3 m/s). */
  function softSide(e, lim, side) { const d = side * (e - lim), w = R8.softM; return lim + side * 0.5 * (d + Math.sqrt(d * d + w * w)); }
  /* Before the cars overlap: a committed attacker lines up in ITS corridor next to the rival (never behind it). The
   * offset is blended in over a ramp ahead of the car, so the request starts from where the car is. */
  function preAlign(r, c, o, side, base) {
    const T = r.T, eMax = eMaxOf(T), s0 = c.s;
    // never asks for a place closer than alignEdgeM to the limit: no room there = no corridor, the car stays where its route puts it
    const lim = clamp(o.lat + side * R8.sepM, -(eMax - R8.alignEdgeM), eMax - R8.alignEdgeM);
    // R8.5 slope limit: a quintic step peaks at 1.875 x its mean slope -> ramp >= 1.875 * |swing| / slopeMax8
    const swing = Math.abs(lim - base(c.s)), ramp = Math.max(R8.rampMinM, R8.rampVK * c.v, 1.875 * swing / R8.slopeMax8);
    return q => { const e = base(q); let u = T.fwd(s0, T.norm(q)); if (u > T.TOTAL / 2) u -= T.TOTAL;
      return clamp(e + smooth5(u / ramp) * (softSide(e, lim, side) - e), -eMax, eMax); };
  }
  /* Is there a full corridor beside lateral position `lat` on side sd (+1 left / -1 right)? */
  const roomOn = (T, lat, sd) => eMaxOf(T) - sd * lat >= R8.sepM - 0.05;
  function r8Step(r, S, live, P, tgt, tgtOk) {
    const X = M2.q11x, T = r.T, Q = S.r8, pst = S.cars[P.id];
    // slingshot charge: built in the tow of the car ahead (faster with Surge), bleeds away in clean air
    const inTow = tgtOk && pst.zone !== 'clean';
    Q.charge = clamp(Q.charge + (inTow ? (S.surgeLive ? 1.5 : 1) / R8.chargeS : -1 / R8.chargeDecayS) * H, 0, 1);
    if (Q.sling && r.t >= Q.sling.until) Q.sling = null;
    // showdown bank + rival grind: sustained pressure and wheel-to-wheel time, kept for the whole race
    const Lk0 = Q.lock, w2w = !!Lk0 && !Lk0.rel;
    // R8.5 anti-snowball: the showdown bank fills only while the player is chasing (P2..P6) or in a close fight (< chaseGapS
    // to the car ahead or behind). A leader cruising > leadCalmS clear lets it bleed away slowly (lead-car fatigue).
    const ahead = pst.tau, rearG = (() => { const R = rearOf(r, P); return R ? -R.g / Math.max(5, R.o.v) : Infinity; })();
    const chasing = r.cars.some(o => o !== P && X.legal(o) && o.dist > P.dist), close = ahead < R8.chaseGapS || rearG < R8.chaseGapS;
    if ((S.surgeLive || w2w) && (chasing || close)) Q.showdown = clamp(Q.showdown + H / R8.showdownS, 0, 1);
    else if (!chasing && rearG > R8.leadCalmS) Q.showdown = clamp(Q.showdown - H / R8.calmDecayS, 0, 1);
    const gId = S.surgeLive && tgt ? tgt.id : w2w ? Lk0.withId : null;
    // tyre grind belongs to the SET of tyres: a rival that pits for new tyres starts clean (honest physics). Rivalry tension
    // (driver pressure) is kept across stops and only shows as composure loss in the final laps (real mistakes, no power).
    for (const o of r.cars) { if (o.isPlayer) continue; const n = (o.pits || []).length;
      if (Q.pitSeen[o.id] == null) Q.pitSeen[o.id] = n;
      else if (n !== Q.pitSeen[o.id]) { Q.pitSeen[o.id] = n; if (Q.grind[o.id]) { r._ev('q18r8_grind_reset', { car: o.id, grind: Q.grind[o.id], tension: Q.tension[o.id] || 0, lap: r.lapOf(o), physicalOnly: true }); Q.grind[o.id] = 0; } } }
    if (gId) { Q.grind[gId] = clamp((Q.grind[gId] || 0) + H / R8.grindS, 0, 1); Q.tension[gId] = clamp((Q.tension[gId] || 0) + H / R8.tensionS, 0, 1); }
    // ---- twin-corridor lock
    let Lk = Q.lock;
    if (Lk) {
      const o = r.cars.find(x => x.id === Lk.withId);
      if (!live || !o || !X.legal(o) || r.t - Lk.t0 > R8.lockLifeS) return endLock(r, S, o, !live ? 'interrupted' : !o || !X.legal(o) ? 'car_state' : 'timeout');
      const g = fwdGap(T, P, o), inside = g > -(BODY.length + R8.clearM) && g < BODY.length + R8.clearM;
      const lead = g > 0.35 ? 1 : g < -0.35 ? -1 : Lk.lead;
      if (lead !== Lk.lead) { Lk.lead = lead; Lk.leadChanges += 1; Q.stats.leadChanges += 1; r._ev('q18r8_swap', { lockId: Lk.id, withId: o.id, playerAhead: lead < 0, s: P.s, physicalOnly: true }); }
      const K = S.corners.find(c => { const d = T.fwd(c.s0, P.s); return d >= 0 && d <= c.len; });
      if (K && !Lk.rel && Lk.corners.indexOf(K.id) < 0) { Lk.corners.push(K.id); if (Lk.corners.length === 2) Q.stats.chains += 1; }
      if (inside) { Lk.rel = null; Lk.k = Math.min(1, Lk.k + 6 * H); if (Math.abs(g) < BODY.length) Lk.w2wS += H; }
      else {
        if (!Lk.rel) Lk.rel = { dist: P.dist };
        Lk.k = 1 - smooth5((P.dist - Lk.rel.dist) / R8.releaseM);
        if (Lk.k <= 0) return endLock(r, S, o, 'cleared');
      }
      Q.stats.lockS += H;
      return;
    }
    if (!live) return;
    let best = null;
    for (const o of r.cars) { if (o === P || !X.legal(o)) continue; const g = fwdGap(T, P, o);
      if (g > -R8.lockBehindM && g < R8.lockAheadM && Math.abs(P.lat - o.lat) >= R8.lockLatMinM && (!best || Math.abs(g) < Math.abs(best.g))) best = { o, g }; }
    if (!best) return;
    Lk = Q.lock = { id: ++Q.lockSerial, withId: best.o.id, side: P.lat > best.o.lat ? 1 : -1, t0: r.t, k: 0.9, rel: null, lead: best.g > 0 ? 1 : -1, lead0: best.g > 0 ? 1 : -1, leadChanges: 0, corners: [], w2wS: 0, gap0: best.g };
    Q.stats.locks += 1;
    r._ev('q18r8_lock', { lockId: Lk.id, withId: Lk.withId, side: Lk.side, gapM: best.g, latSepM: Math.abs(P.lat - best.o.lat), s: P.s, physicalOnly: true });
  }
  function endLock(r, S, o, why) {
    const Q = S.r8, Lk = Q.lock, P = r.player(); Q.lock = null;
    r._ev('q18r8_unlock', { lockId: Lk.id, withId: Lk.withId, why, durS: r.t - Lk.t0, w2wS: Lk.w2wS, corners: Lk.corners, leadChanges: Lk.leadChanges,
      playerAheadAtStart: Lk.lead0 < 0, playerAheadAtEnd: o ? fwdGap(r.T, P, o) < 0 : null, physicalOnly: true });
  }
  /* Expected gap at the apex if the player commits now: closing speed + banked slingshot over the run to the braking
   * point, plus the late-braking gain. The attack window opens only when this lands inside real side-by-side range. */
  function projApex(S, P, o, K, gap) {
    const tB = Math.min(R8.projMaxS, Math.max(0, K.d - brakeDist(P, K.c)) / Math.max(5, P.v));
    // R9.5: the late-brake gain grows with the braking distance (~ v^2); R8 fixed 0.8 m was the 17 m/s figure
    const lg = S.r9 ? R8.lateGainM * clamp((P.v / M2.Q18R9.winRefV) ** 2, 1, 2) : R8.lateGainM;
    return gap - (P.v - o.v + R8.slingDv * (0.5 + 0.5 * S.r8.charge)) * tB - lg;
  }
  /* R9.5 window scale: metre gates set at 17 m/s keep their TIME meaning at the player's speed (never smaller). */
  const winK = (S, P) => S && S.r9 ? clamp(P.v / M2.Q18R9.winRefV, 1, 1.4) : 1;
  /* R8 block: ONE direct move from where the car is to the covering lane (quintic over 1.3 x speed metres), then hold it
   * to the corner. The plain two-anchor route first follows the car's current drift for a second, which is too slow to
   * shut a door on a car that is already pulling out. */
  function blockGeo8(geo, car) {
    const ec = car.lat, Lb = Math.min(clamp(R8.blockVK * Math.max(3, car.v), R8.blockMinM, R8.blockMaxM), 0.8 * geo.uE), at0 = geo.at;
    const at = q => { const u = geo.uOf(q); return u <= 0 ? ec : u < Lb ? ec + (geo.eE - ec) * smooth5(u / Lb) : u < geo.uE ? geo.eE : at0(q); };
    return Object.assign({}, geo, { at, uB: Lb });
  }
  /* Attack cards in R8: a lane with no full corridor beside the rival (where it is, or where its cover takes it) is shut. */
  function atkCards8(T, c, refLat) {
    return atkCards(c).map(cd => { const sd = cd.route === 'divebomb' ? c.sg : -c.sg; return Object.assign(cd, { side8: sd, enabled: cd.enabled && roomOn(T, refLat, sd) }); });
  }
  /* Defence cards in R8, by SCREEN side: the card on the side the rear car lunges from = block (shut that corridor),
   * mid = hold, the other side = yield and cut back (only when the lunge is up the inside). */
  function defCards8(c, side8) {
    const blk = Object.assign({ enabled: true }, DCARD.block), away = side8 === c.sg ? Object.assign({ enabled: true }, DCARD.yield) : Object.assign({ enabled: false }, DCARD.hold);
    const L = side8 > 0 ? blk : away, Rt = side8 > 0 ? away : blk;
    return [Object.assign({ slot: 'left', key: 'left' }, L), Object.assign({ slot: 'mid', key: 'mid', enabled: true }, DCARD.hold), Object.assign({ slot: 'right', key: 'right' }, Rt)];
  }

  // ================================================================ p1: two-anchor route (pure geometry, spec 3.x + 10.3)
  /* car = {s, lat, latV, v} at the commit instant; e0(q) = that car's native line. Returns at(q) -> requested lateral. */
  function buildRoute(T, prim, rt, car, e0) {
    const eMax = T.HW - BODY.width / 2 - R7.edgeMarginM, sg = prim.sg, Lc = prim.length;
    // R8.5: a hairpin dive (R < 8 m) takes a wider apex (75 %): the very inside of a 6 m hairpin is a 4 m radius and
    // slower than the car it is diving. Only routes flagged hairpinK (R8.5 copies) use it; R7 tables are unchanged.
    const muA = rt.hairpinK && prim.R < 8 ? rt.mu * rt.hairpinK : rt.mu;
    let eE = sg * (rt.hairpinLam && prim.R < 8 ? rt.hairpinLam : rt.lam) * eMax, eA = sg * muA * (eMax - R7.apexMarginM);
    const dE = clamp(0.9 * Math.sqrt(2 * prim.R * (eMax + Math.abs(eE))), 3, 14), dX = clamp(0.8 * Lc, rt.dxMin != null ? rt.dxMin : 6, rt.dxMax != null ? rt.dxMax : 18);
    let u0 = T.fwd(car.s, prim.s0); if (u0 > T.TOTAL / 2) u0 -= T.TOTAL;
    const v = Math.max(3, car.v), d0 = Math.max(u0 - dE, Math.max(R7.seg0MinM, R7.seg0VK * v));
    const uE = d0, uA = Math.max(u0 + (0.5 + rt.al) * Lc, uE + 2), uX = Math.max(u0 + Lc + dX, uA + 4);
    const ec = car.lat, mc = (car.latV || 0) / v, sc = car.s;
    const uOf = q => { const u = T.fwd(sc, T.norm(q)); return u > T.TOTAL / 2 ? u - T.TOTAL : u; };
    // Segment 0 is split in two. A single Hermite over the whole straight multiplies the car's current lateral slope by
    // the full segment length (70 m on T1/T5) and throws the target onto the outside kerb. Instead: a short settle piece
    // (Hermite, keeps the current lateral slope at u = 0, ends flat) and then a quintic step to the entry anchor.
    const uS = Math.min(clamp(R7.settleVK * v, R7.settleMinM, R7.settleMaxM), 0.5 * uE);
    // never further out than settleEdgeM from the limit (or than the car already is): a target 0.25 m from the kerb made
    // the swept-edge guard brake the car at the very start of a T5 divebomb (4.6 m -> 9.1 m lost in 1.6 s)
    const sLim = Math.max(eMax - R7.settleEdgeM, Math.abs(ec));
    const eS = clamp(ec + 0.5 * mc * uS, -sLim, sLim);
    // Lateral slope limit. A quintic step peaks at 1.875 x its mean slope; where the road is too short for the swing
    // the swing is reduced (the entry anchor is pulled toward the apex side, then toward where the car already is).
    // Without it a short corner (T3: 15 m from entry to apex) asks for a 4.7 m crossing and the car spears the kerb.
    const mean = R7.slopeMax / 1.875, lim = (x, ref, room) => ref + clamp(x - ref, -room, room);
    const eE0 = eE;
    eE = lim(eE, eA, (uA - uE) * mean);
    eE = lim(eE, eS, (uE - uS) * mean);
    eA = lim(eA, eE, (uA - uE) * mean);
    const uP = rt.pull ? Math.max(uS + 1, Math.min(uE, uS + Math.abs(eE - eS) / mean)) : uE;   // lateral move done here
    const at = q => {
      const u = uOf(q); let e;
      if (u <= 0) e = ec;
      else if (u < uS) { const t = u / uS, t2 = t * t, t3 = t2 * t; e = (2 * t3 - 3 * t2 + 1) * ec + (t3 - 2 * t2 + t) * uS * mc + (-2 * t3 + 3 * t2) * eS; }
      else if (u < uP) e = eS + (eE - eS) * smooth5((u - uS) / (uP - uS));
      else if (u < uE) e = eE;
      else if (u < uA) e = eE + (eA - eE) * smooth5((u - uE) / (uA - uE));
      else if (u < uX) { const k = smooth5((u - uA) / (uX - uA)); e = eA * (1 - k) + e0(q) * k; }
      else e = e0(q);
      return clamp(e, -eMax, eMax);
    };
    // R8.5 brake reference: the same route with the lane change BEFORE the entry anchor removed (held at eE). Its
    // curvature is the corner's own (entry -> apex -> exit) plus the centreline: what the braking point must respect.
    const atB = q => { const u = uOf(q); return u < uE ? clamp(eE, -eMax, eMax) : at(q); };
    return { at, atB, uOf, sc, u0, uS, uP, uE, uA, uX, eS, eE, eA, eMax, dE, dX, entryPushedM: Math.max(0, d0 - (u0 - dE)), entryReducedM: Math.abs(eE0 - eE) };
  }
  /* R8.5: brake reference of a (possibly corridor-clamped) route `at` built on geo. Before the entry anchor the line is
   * held flat at the value the steered route reaches AT the entry anchor (so a sideways move on the straight adds no
   * curvature to the braking preview); from the entry anchor on it is the steered route itself (real corner curvature). */
  function brakeRef8(T, geo, at) {
    if (!geo || !(geo.uE > 0)) return null;
    const qE = T.norm(geo.sc + geo.uE), eE = at(qE);
    return q => geo.uOf(q) < geo.uE ? eE : at(q);
  }
  const nativeLine = (T, c) => { const ag = c.agent || c.ai, mem = ag && ag.mem; return mem && mem.lnB ? q => M2.lines.E(mem.lnB, T.norm(q)) : () => 0; };

  // ================================================================ p1: attack window
  const SLOT = Object.freeze({ KeyA: 'left', ArrowLeft: 'left', KeyJ: 'mid', Space: 'mid', KeyD: 'right', ArrowRight: 'right' });
  const CARD = Object.freeze({
    divebomb: Object.freeze({ route: 'divebomb', name: '晚刹抢内', sub: '内侧入弯 · 晚刹 · 出弯偏紧' }),
    switchback: Object.freeze({ route: 'switchback', name: '交叉反杀', sub: '外侧入弯 · 晚弯心 · 出弯早给油' }),
    sweep: Object.freeze({ route: 'sweep', name: '外线硬挂', sub: '留在外侧 · 路程更长 · 保弯速' }),
  });
  const SCENE = Object.freeze({ divebomb: 'cheeky_dive', switchback: 'ankle_breaker', sweep: 'big_sweep' });
  /* Cards by SCREEN side: left turn -> left card = inside option; right turn -> swapped. Mid is always the switchback. */
  function atkCards(c) {
    const L = c.sg > 0 ? CARD.divebomb : CARD.sweep, Rt = c.sg > 0 ? CARD.sweep : CARD.divebomb;
    const en = x => c.cls !== 'sweep' || x.route === 'sweep';
    return [Object.assign({ slot: 'left', key: 'left', enabled: en(L) }, L), Object.assign({ slot: 'mid', key: 'mid', enabled: en(CARD.switchback) }, CARD.switchback),
      Object.assign({ slot: 'right', key: 'right', enabled: en(Rt) }, Rt)];
  }
  const distTo = (T, c, corner) => { const d = T.fwd(c.s, corner.s0); return d > T.TOTAL / 2 ? d - T.TOTAL : d; };
  const overlapOf = (T, a, b) => clamp(1 - Math.abs(fwdGap(T, a, b)) / BODY.length, 0, 1);
  const posOf = (r, c) => { const row = r.standings().find(x => x.id === c.id); return row ? row.pos : null; };

  /* What the rival has physically shown (never its intent, never a player key). */
  function rivalFacts(r, S, o, corner) {
    const st = S.cars[o.id], sg = corner.sg, mem = (o.ai || o.agent || {}).mem, base = mem && mem.lnB ? M2.lines.E(mem.lnB, o.s) : 0;
    const insideRoomM = r.T.HW - sg * o.lat - BODY.width / 2, outsideRoomM = r.T.HW + sg * o.lat - BODY.width / 2, offInM = sg * (o.lat - base);
    const gapM = fwdGap(r.T, r.player(), o);
    const coverIn = insideRoomM < BODY.width + R7.roomExtraM || offInM >= R7.coverInM;
    const earlyBrake = st.earlyT != null && r.t - st.earlyT <= R7.factMemoryS, lockWide = st.lockT != null && r.t - st.lockT <= R7.factMemoryS;
    return { insideRoomM, outsideRoomM, gapM, offInM, insideM: sg * o.lat, coverIn, earlyBrake, lockWide, occInside: sg * o.lat >= R7.insideOccM, v: o.v, lat: o.lat, pedal: o.ctrl ? o.ctrl.pedal : null };
  }
  function counterOf(route, F, corner) {
    // divebomb: the inside is open AND the car is close enough to reach it before the corner
    if (route === 'divebomb') return !F.coverIn && F.gapM <= (corner.cls === 'full' ? R7.diveRangeFullM : R7.diveRangeShortM);
    if (route === 'switchback') return F.coverIn || F.earlyBrake;
    // sweep-only corner (T2): the outside is not shut and the car is inside tow range; elsewhere: fast corner with the rival on the inside
    if (corner.cls === 'sweep') return F.outsideRoomM >= BODY.width + R7.roomExtraM && F.gapM <= R7.sweepRangeM;
    return corner.R >= R7.sweepMinR && F.occInside;
  }
  function trackFacts(r, S, o) {
    const st = S.cars[o.id], K = cornerAhead(S, r.T, o.s); if (!K || !o.ctrl) return;
    if (o.ctrl.pedal === 'brake' && -(o.aLon || 0) >= R7.peakDecel && K.d > brakeDist(o, K.c) * R7.earlyBrakeK + R7.earlyBrakeM) { st.earlyS = (st.earlyS || 0) + H; if (st.earlyS >= R7.earlyFactS) st.earlyT = r.t; }
    else st.earlyS = 0;
    if ((o.slip || 0) >= R7.peakSlip && K.d < 30) st.lockT = r.t;
  }

  /* Inside lateral that leaves less than a car width between the car and the inside edge. Target only; native steering executes it. */
  function coverLat(T, sg, ctlA) { const laneMax = T.HW - ((ctlA && ctlA.edge_margin) || 0.7); return clamp(sg * (T.HW - BODY.width / 2 - R7.coverRoomM), -laneMax, laneMax); }
  function shutDoor(r, o, corner, why) {
    const ag = o.ai || o.agent, mem = ag && ag.mem; if (!mem || !mem.lnB) return null;
    const ctlA = ag.ctl || (ag.def && ag.def.ctl) || M2.AI_CTL, dest = coverLat(r.T, corner.sg, ctlA);
    if (!insideFree(r, o, dest)) return null;
    const line = M2.lines.r6Hold(mem, r.T, o.s, o.v, r.T.byId[corner.id], dest, r.k * H, 'def', ctlA, o.lat);
    r._ev('q18r7_cover', { car: o.id, cornerId: corner.id, why, destLat: dest, insideRoomM: r.T.HW - corner.sg * dest - BODY.width / 2, fromLat: o.lat, dCorner: distTo(r.T, o, corner), line, physicalOnly: true });
    return { dest, line };
  }
  /* Opportunist under attack: it does not lift and does not cover. It gives the inside and sets up the late-apex cut-back. */
  function foxDefend(r, S, o, corner, W) {
    const T = r.T, st = S.cars[o.id], rt = R7.routes.yield;
    st.def = { rt, corner, t0: r.t, windowId: W.id, geo: buildRoute(T, T.byId[corner.id], rt, { s: o.s, lat: o.lat, latV: o.latV, v: o.v }, nativeLine(T, o)) };
    r._ev('q18r7_ai_move', { car: o.id, move: 'yield_counter', windowId: W.id, cornerId: corner.id, basis: 'opportunist_gives_inside_cuts_back', perceivedAtT: r.t, perceiveS: 0,
      perceived: { playerLat: null, insideRoomM: null, seenRoute: null }, gCap: null, gapM: -fwdGap(T, o, r.player()), burst: false, sweetLo: null, sweetHi: null, readsPlayerKey: false, random: false, physicalOnly: true });
    return 'yield_counter';
  }
  /* Block: the door is shut at speed. A brake request far before the car's normal braking point is not executed (traffic / edge guards still are). */
  function blockPost(r, c, a) {
    if (a.route !== 'block') return undefined;
    return o => { if (o.pedal !== 'brake') return; const why = ((c.agent && c.agent.mem && c.agent.mem.q16Control) || {}).reason;
      if (why === 'traffic_or_control_cap' || why === 'swept_edge') return;
      if (distTo(r.T, c, a.corner) > brakeDist(c, a.corner) * R7.blockHoldK + R7.blockHoldM) { o.pedal = 'throttle'; o.bv = undefined; o.tv = undefined; } };
  }
  function closeWin(r, S, why) { const W = S.win; W.closedT = r.t; W.why = why; S.lastWin = W; S.win = null; }
  function miss(r, S, W, reason, I) {
    S.p1.misses += 1;
    r._ev('q18r7_miss', { windowId: W ? W.id : null, targetId: W ? W.targetId : null, cornerId: W ? W.corner.id : null, reason, slot: I ? I.slot : null, physicalOnly: true });
  }
  function atkStep(r, S, live, P) {
    const X = M2.q11x, T = r.T, q = r.q11, pst = S.cars[P.id];
    const legacyBusy = !!(q.active || q.window || (q.q16 && q.q16.warning));
    if (S.act && S.act.kind === 'attack') actStep(r, S, live, P);
    const tgt = live && pst.aheadId ? r.cars.find(x => x.id === pst.aheadId) : null;
    if (tgt && !tgt.isPlayer) trackFacts(r, S, tgt);
    const W = S.win && S.win.kind === 'attack' ? S.win : null;
    if (W) {
      const o = r.cars.find(x => x.id === W.targetId), dist = distTo(T, P, W.corner), tl = o && S.cars[o.id].tele;
      const teleHold = !!tl && tl.corner === W.corner && (tl.peakT == null || r.t <= tl.sweetHi + R7.coyoteS);
      W.dist = dist; W.closeDist = teleHold ? Math.min(W.dClose, R7.teleCloseM) : W.dClose;
      W.sweet = tl && tl.corner === W.corner && tl.peakT != null ? { lo: tl.sweetLo, hi: tl.sweetHi } : null;
      const why = !live || legacyBusy ? 'interrupted' : !o || !X.legal(o) || pst.aheadId !== W.targetId ? 'target_changed' : dist < W.closeDist ? 'closed' : null;
      if (why) closeWin(r, S, why);
    } else if (!S.win && !S.enc && !S.act && live && !legacyBusy && tgt && X.legal(tgt) && (S.r8 ? !S.r8.lock && pst.gapM <= R8.atkMaxGapM * winK(S, P) : pst.tau < R7.atkGapS && pst.gapM < R7.atkRangeM)) {
      const K = cornerAhead(S, T, P.s);
      if (K && K.c.cls !== 'none' && K.d <= K.c.atkOpen && K.d > K.c.atkClose && T.fwd(tgt.s, K.c.s0) <= T.TOTAL / 2) {
        const key = (r.lapOf(P) || 0) + ':' + K.c.id + ':' + tgt.id;
        // R8: no window from a queue. It opens only when the projected apex gap is inside real side-by-side range.
        const proj = S.r8 ? projApex(S, P, tgt, K, pst.gapM) : null;
        // R8.5: a corner behind a short straight (T3: 36 m) is no stand-alone window; it opens only as the continuation
        // of the fight out of the previous corner (gap already under t3ChainGapM).
        const chainOk = !S.r8 || K.c.cls !== 'short' || K.c.Lpre >= 60 || pst.gapM < R8.t3ChainGapM;
        if (!S.winKeys[key] && chainOk && (proj == null || proj <= R8.projApexMaxM)) {
          S.winKeys[key] = true; S.p1.windows += 1;
          const W2 = S.win = { id: ++S.serial, kind: 'attack', targetId: tgt.id, corner: K.c, openT: r.t, dOpen: K.d, dClose: K.c.atkClose, closeDist: K.c.atkClose, dist: K.d,
            cards: atkCards(K.c), committed: false, sweet: null, closedT: null, why: null };
          // the rival commits its one visible choice now (visible-state rule, no randomness), unless it is already in a telegraph
          const S6 = q.r6, busy6 = S6 && Object.keys(S6.plans).some(k => { const p = S6.plans[k]; return p.targetId === tgt.id && !p.done && r.t < p.untilT; });
          const fox = S.cars[tgt.id].pers === 'opportunist' && !S.cars[tgt.id].tele && !busy6;
          // R8: a predator does not cover (it trusts its brakes and keeps its line); a fortress shuts the inside; the fox gives it.
          const keeps = !!S.r8 && S.cars[tgt.id].pers === 'predator';
          const plan = fox || keeps ? null : !S.cars[tgt.id].tele && !busy6 ? X.r6OpponentPlan(r, P, tgt, 'r7_attack_window', 'r7' + K.c.id) : null;
          W2.rivalPlan = fox ? foxDefend(r, S, tgt, K.c, W2) : plan ? plan.plan : keeps ? 'keep_line' : null;
          // a rival that defends the inside must actually shut the door (R6's cover leaves about a car width)
          if (plan && (plan.plan === 'cover_inside' || plan.plan === 'cut_inside' || plan.plan === 'hold_inside')) { const cv = shutDoor(r, tgt, K.c, plan.plan); if (cv) plan.destLat = cv.dest; }
          if (S.r8) { W2.projApexGapM = proj; W2.refLat = plan && Number.isFinite(plan.destLat) ? plan.destLat : fox ? S.cars[tgt.id].def.geo.eE : tgt.lat; W2.cards = atkCards8(T, K.c, W2.refLat); }
          r._ev('q18r7_window', { id: W2.id, kind: 'attack', targetId: tgt.id, cornerId: K.c.id, sg: K.c.sg, cls: K.c.cls, dOpen: K.d, dClose: K.c.atkClose,
            tauS: pst.tau, gapM: pst.gapM, v: P.v, dv: P.v - tgt.v, projApexGapM: proj, charge: S.r8 ? S.r8.charge : null, rivalPlan: W2.rivalPlan, options: W2.cards.map(c => ({ slot: c.slot, route: c.route, enabled: c.enabled })), physicalOnly: true });
        }
      }
    }
    const L = S.lastWin;
    if (L && !L.committed && !L.missed && r.t > L.closedT + R7.coyoteS) {
      L.missed = true; const I = S.inp;
      miss(r, S, L, L.why === 'closed' ? (I && I.tUp == null ? 'held_past_close' : 'no_input') : L.why, I);
      if (I && I.tUp == null) S.inp = null;
    }
    tryFire(r, S);
  }
  /* A released press fires at the first legal instant: now if a window is open; inside coyoteS after a distance close; a
   * release up to bufferS before the window opened is kept and fires when it opens. */
  function tryFire(r, S) {
    const I = S.inp; if (!I || I.tUp == null) return;
    if (S.act) { S.inp = null; return; }
    const W = S.win, L = S.lastWin;
    if (W) return (W.kind === 'attack' ? commit : commitDef)(r, S, W, I, { buffered: I.tUp < W.openT, coyote: false });
    if (L && !L.committed && L.why === 'closed' && r.t <= L.closedT + R7.coyoteS) return (L.kind === 'attack' ? commit : commitDef)(r, S, L, I, { buffered: false, coyote: true });
    if (r.t - I.tUp > R7.bufferS) { S.inp = null; miss(r, S, null, 'no_window', I); }
  }
  function commit(r, S, W, I, fl) {
    const card = W.cards.find(c => c.slot === I.slot), P = r.player(), o = r.cars.find(x => x.id === W.targetId), T = r.T;
    S.inp = null;
    if (!card || !card.enabled || !o) { miss(r, S, W, 'route_disabled', I); return; }
    W.committed = true; if (S.win === W) closeWin(r, S, 'committed');
    const rt = atkRt(S, card.route), geo = buildRoute(T, T.byId[W.corner.id], rt, { s: P.s, lat: P.lat, latV: P.latV, v: P.v }, nativeLine(T, P));
    const tl = S.cars[o.id].tele, tele = tl && tl.corner === W.corner ? tl : null, tF = r.t;
    const a = S.act = { id: W.id, windowId: W.id, kind: 'attack', route: card.route, name: card.name, rt, targetId: o.id, corner: W.corner, dOpen: W.dOpen, dClose: W.dClose,
      t0: tF, geo, sweet: null, sweetPending: false, counter: null, critical: false, scene: null, facts: null, overlapMax: 0, flusterDone: false, feint: null,
      contacts: { target: 0, third: 0, thirdIds: [] }, pos0: posOf(r, P), gap0: fwdGap(T, P, o), v0: P.v, dist0: distTo(T, P, W.corner), tele: tele ? tele.type : null,
      buffered: !!fl.buffered, coyote: !!fl.coyote, heldS: I.tUp - I.tDown };
    S.p1.commits += 1; a.evIdx = r.log.events.length;
    if (S.r8) {   // R8: cash in the tow. Slingshot = extra drag reduction for slingS; in the final laps the banked showdown boost adds to it.
      const Q = S.r8, fin = finalLaps(r, P) && Q.showdown >= R8.showdownMin, sd = fin ? Q.showdown : 0;
      a.side8 = card.side8 || (card.route === 'divebomb' ? W.corner.sg : -W.corner.sg); a.showdown = sd;
      const k = R8.slingMax * (R8.chargeMin + (1 - R8.chargeMin) * Q.charge) * (1 + R8.showdownSlingK * sd);
      // Q18 R9 decisive overload: in the final laps the paid deployment reaches further (longer, same battery accounting)
      Q.sling = { k, until: r.t + R8.slingS * (1 + R8.showdownPulseK * sd) * (S.r9 && fin ? 1 + M2.Q18R9.finalReachK : 1) }; Q.stats.slings += 1;
      r._ev('q18r8_sling', { windowId: W.id, k, untilT: Q.sling.until, charge: Q.charge, showdown: sd, finalLaps: finalLaps(r, P), side: a.side8, gapM: fwdGap(T, P, o), projApexGapM: W.projApexGapM != null ? W.projApexGapM : null, physicalOnly: true });
      Q.charge = 0; if (fin) { Q.stats.showdowns += 1; Q.showdown *= 0.5; }
      P.q18DuelBoostUntilT = Q.sling.until; r._agentParams(P);   // paid duel deployment (existing q18 boost path: real battery draw)
    }
    // Tactical ERS burst: real, paid deployment tied to the engagement. The switchback spends it on the exit (after the apex).
    a.E0 = P.en ? P.en.E : null;
    if (card.route === 'switchback') a.pulseWait = true; else startPulse(r, a, P, 'commit');
    if (tele && tele.peakT != null) a.sweet = tF >= tele.sweetLo - R7.bufferS && tF <= tele.sweetHi + R7.coyoteS;
    else if (tele) a.sweetPending = true;   // the peak has not happened yet: a press up to bufferS before the sweet spot still counts
    else a.sweet = false;
    r._ev('q18r7_commit', { windowId: W.id, route: card.route, slot: I.slot, key: I.code, targetId: o.id, cornerId: W.corner.id, tPress: I.tDown, tFire: tF, heldS: a.heldS,
      buffered: a.buffered, coyote: a.coyote, deploy: a.deployUntil != null, pulseAfterApex: !!a.pulseWait, energyPct: P.en ? P.en.E / P.en.cap : null, dCorner: a.dist0, v: P.v, gapM: a.gap0, tele: a.tele, sweetPending: a.sweetPending,
      geo: { uS: geo.uS, uE: geo.uE, uA: geo.uA, uX: geo.uX, eS: geo.eS, eE: geo.eE, eA: geo.eA, dE: geo.dE, dX: geo.dX, entryPushedM: geo.entryPushedM, entryReducedM: geo.entryReducedM }, physicalOnly: true });
    if (!a.sweetPending) judge(r, S, a, o, tele);
  }
  function startPulse(r, a, P, why) {
    const q11 = r.q11, en = P.en; a.pulseWait = false;
    if (!en || !(en.E > R7.atkReservePct * en.cap) || en.lock) { r._ev('q18r7_pulse', { windowId: a.windowId, route: a.route, why, started: false, energyPct: en ? en.E / en.cap : null, physicalOnly: true }); return; }
    q11.deployUntilT = Math.max(q11.deployUntilT || 0, r.t + (a.showdown ? R7.atkPulseS * (1 + R8.showdownPulseK * a.showdown) : R7.atkPulseS)); q11.deployReservePct = a.showdown ? R7.atkReservePct * (1 - a.showdown) : R7.atkReservePct;
    a.deployUntil = q11.deployUntilT; a.pulseT0 = r.t; r._agentParams(P);
    r._ev('q18r7_pulse', { windowId: a.windowId, route: a.route, why, started: true, untilT: a.deployUntil, energyPct: en.E / en.cap, u: a.geo.uOf(P.s), uA: a.geo.uA, physicalOnly: true });
  }
  const pulseLive = (r, a) => a.deployUntil != null && r.q11.deployUntilT === a.deployUntil && r.t < a.deployUntil;
  function judge(r, S, a, o, tele) {
    const F = a.facts = rivalFacts(r, S, o, a.corner), st = S.cars[o.id];
    F.gapM = a.gap0;   // range is judged at the commit instant
    a.counter = counterOf(a.route, F, a.corner); a.critical = !!(a.counter && a.sweet); a.scene = a.critical ? SCENE[a.route] : null;
    if (a.sweet) S.p1.sweet += 1; if (a.counter) S.p1.counter += 1;
    const sweetIn = tele && tele.peakT != null ? { lo: tele.sweetLo, hi: tele.sweetHi, peakT: tele.peakT, early: a.t0 < tele.sweetLo, late: a.t0 > tele.sweetHi } : null;
    r._ev('q18r7_judge', { windowId: a.windowId, route: a.route, targetId: o.id, counter: a.counter, sweet: a.sweet, critical: a.critical, scene: a.scene,
      tFire: a.t0, sweetWindow: sweetIn, shown: F, readsPlayerKey: false, physicalOnly: true });
    if (!a.critical) return;
    S.p1.critical += 1;
    const k = clamp((100 - st.con) / 50, 0, 1);
    a.flusterS = R7.flusterMinS + (R7.flusterMaxS - R7.flusterMinS) * (1 - st.con / 100);
    let punish = null;
    if (tele && tele.type === 'late') {   // lock-up understeer: the fooled late-braker over-commits its entry (requests only; the friction circle does the rest)
      punish = { g: R7.punishGMin + (R7.punishGMax - R7.punishGMin) * k, s: R7.punishMinS + (R7.punishMaxS - R7.punishMinS) * k };
      st.punish = { g: punish.g, s: punish.s, until: null, corner: a.corner, t0: r.t, windowId: a.windowId }; S.p1.punishes += 1;
    }
    r._ev('q18r7_outplay', { windowId: a.windowId, scene: a.scene, victimId: o.id, punish, flusterS: a.flusterS, flusterArmed: S.fluster, physicalOnly: true });
  }
  function actStep(r, S, live, P) {
    const X = M2.q11x, T = r.T, a = S.act, o = r.cars.find(x => x.id === a.targetId);
    if (!live || !o || !X.legal(o)) return finish(r, S, a, o, 'interrupted');
    const st = S.cars[o.id], tl = st.tele, tele = tl && tl.corner === a.corner ? tl : null;
    if (a.sweetPending) {
      if (tele && tele.peakT != null) { a.sweetPending = false; a.sweet = a.t0 >= tele.sweetLo - R7.bufferS && a.t0 <= tele.sweetHi + R7.coyoteS; judge(r, S, a, o, tele); }
      else if (!tele || r.t > a.t0 + R7.sweetPreS * (st.sweetK || 1) + R7.bufferS) { a.sweetPending = false; a.sweet = false; judge(r, S, a, o, tele); }
    }
    const ov = Math.abs(P.lat - o.lat) > 0.3 ? overlapOf(T, P, o) : 0; if (ov > a.overlapMax) a.overlapMax = ov;
    if (a.critical && S.fluster && !a.flusterDone && a.overlapMax > R7.overlapMin) {
      const into = T.fwd(a.corner.s0, o.s);
      if (into < T.TOTAL / 2 && into > a.corner.len * 0.5) { a.flusterDone = true; st.flusterUntil = r.t + a.flusterS; S.p1.flusters += 1;
        r._ev('q18r7_fluster', { windowId: a.windowId, victimId: o.id, durS: a.flusterS, overlapMax: a.overlapMax, physicalOnly: true }); }
    }
    if (a.feint) {
      const F = a.feint; F.lost += Math.max(0, F.aRef - (P.aLon || 0)) * P.v * H;
      if (r.t >= F.until) return finish(r, S, a, o, 'feint');
      return;
    }
    const u = a.geo.uOf(P.s);
    if (a.pulseWait && u >= a.geo.uA) startPulse(r, a, P, 'past_apex');
    // the switchback is settled on the exit: it runs until its exit burst is spent
    // R8: a fight that is still wheel to wheel is not over at the corner exit; it runs on into the next corner(s)
    const chain = !!(S.r8 && S.r8.lock && S.r8.lock.withId === a.targetId && !S.r8.lock.rel);
    if (u >= a.geo.uX && !chain && !(a.route === 'switchback' && pulseLive(r, a))) return finish(r, S, a, o, 'route_done');
    if (r.t - a.t0 > (chain ? R8.lockLifeS : R7.actLifeS)) return finish(r, S, a, o, 'timeout');
  }
  function finish(r, S, a, o, why) {
    countContacts(r, a);
    const T = r.T, P = r.player(), g = o ? fwdGap(T, P, o) : null, ahead = g != null && g < -R7.successAheadK * BODY.length, pos1 = posOf(r, P);
    const success = why !== 'feint' && why !== 'interrupted' && ahead;
    if (success) S.p1.success += 1;
    let credit = null;
    if (why === 'feint' && o) {
      const st = S.cars[o.id], en = P.en, rt8 = (P.agent && P.agent.rt) || {}, awr = rt8.awr != null ? rt8.awr : 75;
      st.keepC = true; st.sweetK = R7.feintWidenK;   // the rival keeps its lost composure; its next sweet spot is wider
      const eta = clamp(R7.etaMin + 0.15 * (awr - 60) / 40, R7.etaMin, R7.etaMax), cool = r.t < (S.creditT[o.id] || 0);
      let dE = 0;
      if (en && !cool) { dE = Math.max(0, Math.min(eta * a.feint.lost, en.cap - en.E)); en.E += dE; en.r7Credit = (en.r7Credit || 0) + dE; P.ers = en.E; S.creditT[o.id] = r.t + R7.creditCoolS; }
      credit = { lostWork: a.feint.lost, eta, creditE: dE, cooled: cool, awr };
      r._ev('q18r7_credit', Object.assign({ windowId: a.windowId, targetId: o.id, physicalOnly: true }, credit));
    }
    const scene = why === 'feint' ? 'feint' : a.scene;
    r._ev('q18r7_result', { windowId: a.windowId, kind: a.kind, route: a.route, targetId: a.targetId, cornerId: a.corner.id, end: why, success, ahead, gapEndM: g, gapStartM: a.gap0,
      positions: { from: a.pos0, to: pos1 }, overlapMax: a.overlapMax, contacts: a.contacts, sweet: a.sweet, counter: a.counter, critical: a.critical, scene, credit,
      durS: r.t - a.t0, flustered: a.flusterDone, energyUsed: a.E0 != null && P.en ? a.E0 - P.en.E : null,
      columns: { judge: { counter: a.counter, sweet: a.sweet, critical: a.critical, shown: a.facts }, exec: { route: a.route, dCorner: a.dist0, v0: a.v0, overlapMax: a.overlapMax, tele: a.tele },
        result: { success, positions: { from: a.pos0, to: pos1 }, gapEndM: g, contacts: a.contacts } }, physicalOnly: true });
    if (a.deployUntil != null && r.q11.deployUntilT === a.deployUntil && r.t < a.deployUntil) r.q11.deployUntilT = r.t;
    S.lastAct = { id: a.id, route: a.route, targetId: a.targetId, success, critical: a.critical, scene, endT: r.t, end: why };
    S.act = null;
  }
  function tryFeint(r, S, code) {
    const a = S.act, P = r.player(), o = r.cars.find(x => x.id === a.targetId), d = distTo(r.T, P, a.corner);
    const phase = (a.dOpen - d) / Math.max(1e-6, a.dOpen - a.dClose);
    if (a.kind !== 'attack' || a.feint || !o || !(phase >= R7.feintPhase) || !(d > R7.feintMinCornerM) || a.overlapMax > R7.overlapMin) return ['discarded', 'r7_busy'];
    if (a.deployUntil != null && r.q11.deployUntilT === a.deployUntil && r.t < a.deployUntil) r.q11.deployUntilT = r.t;
    a.feint = { t0: r.t, until: r.t + R7.feintLiftS, aRef: Math.max(0, P.aLon || 0), lost: 0, phase, dCorner: d }; S.p1.feints += 1;
    r._ev('q18r7_feint', { windowId: a.windowId, targetId: a.targetId, key: code, phase, dCorner: d, v: P.v, physicalOnly: true });
    return ['accepted', 'r7_feint'];
  }
  /* true while a committed engagement is live: the conservative cruise cap / no-pass request does not apply to it */
  // Q18 R9: no Q11 save-pace straight-line ceiling at all (save is a tyre/ERS mode, not a speed limiter)
  function noCruise(r, c) { const S = r.q11.r7; return !!(S && c.isPlayer && (S.r9 || (S.act && !S.act.feint) || (S.r8 && S.r8.lock))); }

  // ================================================================ p2: defence (three choices; the rear car moves on what it PERCEIVED)
  const DCARD = Object.freeze({
    block: Object.freeze({ route: 'block', name: '铁门焊死', sub: '提前占内 · 略早刹 · 出弯略亏' }),
    hold: Object.freeze({ route: 'hold', name: '守住主线', sub: '走自己的线 · 不改刹车点' }),
    yield: Object.freeze({ route: 'yield', name: '太极撤步', sub: '让出内线 · 晚弯心切回 · 出弯早给油' }),
    melee_attack: Object.freeze({ route: 'melee_attack', name: '攻前车', sub: '按前车已露出的破绽选线' }),
    melee_yield: Object.freeze({ route: 'yield', name: '让后车 · 借尾流', sub: '让出内线 · 跟进他的尾流' }),
  });
  /* player choice x rear car's move -> scene. Anything else is not a counter. */
  const DSCENE = Object.freeze({ block: Object.freeze({ dive: 'door_slam' }), yield: Object.freeze({ dive: 'ole_matador' }), hold: Object.freeze({ switch: 'nice_try', feint: 'nice_try' }) });
  const HOLD_RT = Object.freeze({ be: 0, kBu: 0 });
  /* Always three cards, by SCREEN side: left turn -> left = inside option (block / attack), right = outside option (yield). */
  function defCards(c, melee) {
    const In = melee ? DCARD.melee_attack : DCARD.block, Out = melee ? DCARD.melee_yield : DCARD.yield, L = c.sg > 0 ? In : Out, Rt = c.sg > 0 ? Out : In;
    return [Object.assign({ slot: 'left', key: 'left', enabled: true }, L), Object.assign({ slot: 'mid', key: 'mid', enabled: true }, DCARD.hold), Object.assign({ slot: 'right', key: 'right', enabled: true }, Rt)];
  }
  function rearOf(r, P) {
    const X = M2.q11x; let best = null;
    for (const o of r.cars) { if (o === P || !o.ai || !X.legal(o)) continue; const g = fwdGap(r.T, P, o); if (g < -0.15 && (!best || g > best.g)) best = { o, g }; }
    return best;
  }
  function contactsSince(r, idx, targetId) {
    const P = r.player().id, ev = r.log.events, C = { target: 0, third: 0, thirdIds: [] };
    for (let j = idx; j < ev.length; j++) { const e = ev[j]; if (e.type !== 'contact' || (e.a !== P && e.b !== P)) continue;
      const other = e.a === P ? e.b : e.a;
      if (other === targetId) C.target += 1; else { C.third += 1; if (C.thirdIds.indexOf(other) < 0) C.thirdIds.push(other); } }
    return C;
  }
  function noWindow(r, S, why, o, K, tau, extra) {
    S.p2.noWindow[why] = (S.p2.noWindow[why] || 0) + 1;
    r._ev('q18r7_no_window', Object.assign({ kind: 'defend', reason: why, targetId: o.id, cornerId: K.c.id, dCorner: K.d, tauS: tau, physicalOnly: true }, extra || {}));
  }
  function defStep(r, S, live, P) {
    const X = M2.q11x, T = r.T, q = r.q11;
    S.hist.push({ t: r.t, lat: P.lat }); if (S.hist.length > 96) S.hist.shift();
    if (S.enc) return encStep(r, S, live, P, S.enc);
    if (!live || q.active || q.window) return;
    if (S.r8) return defOpen8(r, S, P);
    const R = rearOf(r, P); if (!R) return;
    const tau = -R.g / Math.max(5, R.o.v); if (!(tau < R7.defGapS)) return;
    const K = cornerAhead(S, T, P.s); if (!K || K.c.cls === 'none' || !(K.d <= K.c.defOpen && K.d > K.c.defClose)) return;
    const key = (r.lapOf(P) || 0) + ':' + K.c.id + ':' + R.o.id; if (S.defKeys[key] === true) return;
    const ov = Math.abs(P.lat - R.o.lat) > 0.3 ? overlapOf(T, P, R.o) : 0;
    // An attack that has already put the player ahead of its target is settled now: the fight has turned into a defence.
    if (S.act && S.act.kind === 'attack' && !S.act.feint) { const tg = r.cars.find(x => x.id === S.act.targetId), ga = tg ? fwdGap(T, P, tg) : 0;
      if (tg && ga < -R7.successAheadK * BODY.length) finish(r, S, S.act, tg, 'turned_to_defence'); }
    // A threat that cannot get a window right now is logged once with its reason (collapse cannot hide as "no window"),
    // and the window still opens as soon as the block clears while the car is inside the defence zone.
    const blocked = S.act ? 'engaged_in_attack' : S.win ? 'attack_window_open' : ov > R7.overlapMin ? 'already_alongside' : null;
    if (blocked) { if (blocked === 'already_alongside') S.defKeys[key] = true; if (S.defKeys[key] !== blocked) { if (S.defKeys[key] !== true) S.defKeys[key] = blocked; noWindow(r, S, blocked, R.o, K, tau, { overlap: ov }); } return; }
    const late = typeof S.defKeys[key] === 'string' ? S.defKeys[key] : null; S.defKeys[key] = true;
    const pst = S.cars[P.id], front = pst.aheadId ? r.cars.find(x => x.id === pst.aheadId) : null;
    const melee = !!front && X.legal(front) && pst.tau < R7.meleeGapS && pst.gapM < R7.atkRangeM && K.d <= K.c.atkOpen && K.d > K.c.atkClose;
    const prim = T.byId[K.c.id], car = { s: P.s, lat: P.lat, latV: P.latV, v: P.v }, e0 = nativeLine(T, P);
    const gB = buildRoute(T, prim, R7.routes.block, car, e0), gY = buildRoute(T, prim, R7.routes.yield, car, e0), eH = e0(P.s + gB.uE);
    const W = S.enc = S.win = { id: ++S.serial, kind: melee ? 'melee' : 'defend', targetId: R.o.id, frontId: melee ? front.id : null, corner: K.c, openT: r.t, dOpen: K.d,
      dClose: K.c.defClose, closeDist: K.c.defClose, dist: K.d, dMove: K.c.defClose + R7.aiMoveFrac * (K.d - K.c.defClose), cards: defCards(K.c, melee), committed: false,
      sweet: null, ai: null, act: null, judged: false, closedT: null, why: null, overlapMax: 0, evIdx: r.log.events.length, pos0: posOf(r, P), gap0: R.g, meleeChoice: null, openedAfter: late };
    S.p2.windows += 1; if (melee) S.p2.melee += 1;
    r._ev('q18r7_window', { id: W.id, kind: W.kind, targetId: R.o.id, frontId: W.frontId, cornerId: K.c.id, sg: K.c.sg, cls: K.c.cls, dOpen: K.d, dClose: W.dClose, dMove: W.dMove,
      tauS: tau, gapM: -R.g, v: P.v, overlap: ov, openedAfter: late, options: W.cards.map(c => ({ slot: c.slot, route: c.route, enabled: c.enabled })),
      branchLatAtEntry: { block: gB.eE, hold: eH, yield: gY.eE }, minBranchSepM: Math.min(Math.abs(gB.eE - eH), Math.abs(eH - gY.eE)), physicalOnly: true });
  }
  /* R8 defence. No warning for a car that merely follows. The window opens at the instant the rear car really lunges:
   * it is closing hard (>= defDv) or already inside defGapM, and it pulls a full corridor out to one side. The side is
   * chosen from where the player IS (physical state, perception delay), never from a key. */
  function defOpen8(r, S, P) {
    const T = r.T, Q = S.r8; if (Q.lock || S.win) return;
    const R = rearOf(r, P); if (!R) return;
    const o = R.o, gap = -R.g, dv = o.v - P.v, st = S.cars[o.id];
    // No warning for a car beyond defGapM unless it closes at >= defDv. (A 1.2 s sustained-closing filter was tried in
    // R8.5 and removed: it suppressed the real T1 lunges, which open at +0.8 m/s inside 3 m.)
    if (!(gap <= R8.defMaxGapM * winK(S, P) && (dv >= R8.defDv || (gap < R8.defGapM && dv >= R8.defSlowDv)))) return;
    if (st.flusterUntil != null || st.atk || st.punish) return;
    const K = cornerAhead(S, T, P.s); if (!K || K.c.cls === 'none' || !(K.d <= K.c.defOpen && K.d > K.c.defClose)) return;
    const key = (r.lapOf(P) || 0) + ':' + K.c.id + ':' + o.id; if (S.defKeys[key]) return;
    if (S.act) {   // an attack that has already put the player ahead of its target is settled; otherwise the player is busy attacking
      const tg = S.act.kind === 'attack' && !S.act.feint ? r.cars.find(x => x.id === S.act.targetId) : null;
      if (tg && fwdGap(T, P, tg) < -R7.successAheadK * BODY.length) finish(r, S, S.act, tg, 'turned_to_defence'); else return;
    }
    const drv = (o.ai && o.ai.drv) || {}, perceive = R7.perceiveBaseS + (drv.react != null ? drv.react : 0.2), tSee = r.t - perceive;
    let h = S.hist[0]; for (const x of S.hist) { if (x.t <= tSee) h = x; else break; }
    const sg = K.c.sg, pers = st.pers;
    // side: up the inside, unless the player is already seen covering the inside half (then round the outside)
    let want = sg, basis = 'inside_first';
    if (sg * h.lat >= R8.coverInM) { want = -sg; basis = 'inside_covered_as_perceived'; }
    const side = roomOn(T, h.lat, want) ? want : roomOn(T, h.lat, -want) ? -want : 0;
    if (!side) return;
    if (side !== want) basis = 'only_free_side';
    S.defKeys[key] = true;
    // R9.5: the AI lunge takes the R9 wedge (late brake, usable apex) instead of the full-depth R7 apex that braked it to 6 m/s
    const move = side === sg ? 'dive' : 'switch', rt = S.r9 && move === 'dive' ? (S.r10 ? DIVE10 : DIVE9) : R7.routes[move === 'dive' ? 'divebomb' : 'switchback'];
    const E = S.enc = S.win = { id: ++S.serial, kind: 'defend', targetId: o.id, frontId: null, corner: K.c, openT: r.t, dOpen: K.d, dClose: K.c.defClose, closeDist: K.c.defClose, dist: K.d, dMove: K.d,
      cards: defCards8(K.c, side), committed: false, sweet: { lo: tSee, hi: r.t + R8.sweetS }, ai: null, act: null, judged: false, closedT: null, why: null, overlapMax: 0, evIdx: r.log.events.length,
      pos0: posOf(r, P), gap0: R.g, meleeChoice: null, openedAfter: null, lungeSide: side };
    E.ai = { move, side, t: r.t, perceivedAtT: tSee, perceiveS: perceive, basis, playerLat: h.lat, insideRoomM: T.HW - sg * h.lat - BODY.width / 2, seen: null, blocked: false };
    const g = 1 + (R7.gCapTele - 1) * clamp((100 - st.con) / 50, 0, 1), en = o.en, burst = !!(en && en.E > R7.aiPulseReservePct * en.cap && !en.lock);
    st.atk = { move, rt, corner: K.c, t0: r.t, g, windowId: E.id, side8: side, burstUntil: burst ? r.t + R7.aiPulseS : null,
      // two beats: it pulls out first (pullOutS, readable), then goes to full power (sling + a short paid boost)
      sling: { k: R8.slingMax * R8.aiSlingK, from: r.t + R8.pullOutS, until: r.t + R8.pullOutS + R8.slingS }, boostAt: burst ? r.t + R8.pullOutS : null,
      geo: buildRoute(T, T.byId[K.c.id], rt, { s: o.s, lat: o.lat, latV: o.latV, v: o.v }, nativeLine(T, o)) };
    S.p2.windows += 1; S.p2.aiMoves[move] = (S.p2.aiMoves[move] || 0) + 1; Q.stats.lunges += 1;
    r._ev('q18r7_window', { id: E.id, kind: 'defend', targetId: o.id, frontId: null, cornerId: K.c.id, sg, cls: K.c.cls, dOpen: K.d, dClose: E.dClose, dMove: E.dMove, tauS: gap / Math.max(5, o.v), gapM: gap, dv, v: P.v,
      lungeSide: side, options: E.cards.map(c => ({ slot: c.slot, route: c.route, enabled: c.enabled })), r8: true, physicalOnly: true });
    r._ev('q18r7_ai_move', { car: o.id, move, side, windowId: E.id, cornerId: K.c.id, perceivedAtT: tSee, perceiveS: perceive, basis, perceived: { playerLat: h.lat, insideRoomM: E.ai.insideRoomM, seenRoute: null },
      gCap: g, gapM: gap, dv, burst, sling: st.atk.sling.k, sweetLo: E.sweet.lo, sweetHi: E.sweet.hi, readsPlayerKey: false, random: pers === 'opportunist' ? 'fairU' : false, physicalOnly: true });
  }
  /* The rear car commits ONE move when the player reaches dMove. It only knows where the player was perceiveS ago, and
   * only a defence the player committed before that instant. It never reads a key. */
  function aiMove(r, S, E, P, o) {
    const T = r.T, st = S.cars[o.id], drv = (o.ai && o.ai.drv) || {}, perceive = R7.perceiveBaseS + (drv.react != null ? drv.react : 0.2), tSee = r.t - perceive;
    let h = S.hist[0]; for (const x of S.hist) { if (x.t <= tSee) h = x; else break; }
    const sg = E.corner.sg, seen = E.act && E.act.t0 <= tSee ? E.act.route : null;
    const inRoom = T.HW - sg * h.lat - BODY.width / 2, shut = seen === 'block' || inRoom < BODY.width + R7.roomExtraM, given = seen === 'yield', aggr = drv.aggr != null ? drv.aggr : 0.5, pers = st.pers;
    let move, basis;
    if (-fwdGap(T, P, o) > R7.aiAtkRangeM) { move = 'follow'; basis = 'out_of_range'; }
    else if (E.corner.cls === 'sweep') { move = 'follow'; basis = 'sweep_corner_no_inside_move'; }
    else if (given && pers !== 'fortress') { move = 'dive'; basis = 'inside_given_as_seen'; }
    else if (shut) { move = pers === 'fortress' ? 'follow' : 'switch'; basis = seen === 'block' ? 'block_seen' : 'inside_shut_as_perceived'; }
    else if (pers === 'predator') { move = 'dive'; basis = 'inside_open_predator'; }
    else if (pers === 'fortress') { move = sg * h.lat < -0.8 ? 'dive' : 'follow'; basis = 'inside_open_fortress'; }
    else if (pers === 'opportunist') { const u = M2.fairU(r.spec.seed || 1, R7.fairKinds.aiMove, r.cars.indexOf(o), S.corners.indexOf(E.corner), r.lapOf(o) || 0, 0);
      move = u < 0.34 ? 'dive' : u < 0.67 ? 'switch' : 'feint'; basis = 'inside_open_opportunist'; }
    else { move = aggr >= 0.4 ? 'dive' : 'switch'; basis = 'inside_open_by_aggression'; }
    E.ai = { move, t: r.t, perceivedAtT: tSee, perceiveS: perceive, basis, playerLat: h.lat, insideRoomM: inRoom, seen };
    E.sweet = move === 'follow' ? null : { lo: tSee, hi: r.t + R7.sweetPostS };
    S.p2.aiMoves[move] = (S.p2.aiMoves[move] || 0) + 1;
    let g = null;
    if (move !== 'follow') {
      const rt = R7.routes[move === 'switch' ? 'switchback' : 'divebomb'];
      g = 1 + (R7.gCapTele - 1) * clamp((100 - st.con) / 50, 0, 1);
      const en = o.en, burst = !!(en && en.E > R7.aiPulseReservePct * en.cap && !en.lock);
      st.atk = { move, rt, corner: E.corner, t0: r.t, g, windowId: E.id, burstUntil: burst ? r.t + R7.aiPulseS : null,
        geo: buildRoute(T, T.byId[E.corner.id], rt, { s: o.s, lat: o.lat, latV: o.latV, v: o.v }, nativeLine(T, o)) };
      if (move === 'feint') st.atk.feintUntil = r.t + R7.foxFeintS;
    }
    r._ev('q18r7_ai_move', { car: o.id, move, windowId: E.id, cornerId: E.corner.id, perceivedAtT: tSee, perceiveS: perceive, basis,
      perceived: { playerLat: h.lat, insideRoomM: inRoom, seenRoute: seen }, gCap: g, gapM: -fwdGap(T, P, o), burst: !!(st.atk && st.atk.burstUntil), sweetLo: E.sweet ? E.sweet.lo : null, sweetHi: E.sweet ? E.sweet.hi : null, readsPlayerKey: false, physicalOnly: true });
  }
  function judgeDef(r, S, E, o) {
    const a = E.act, mv = E.ai.move, st = S.cars[o.id]; E.judged = true;
    const match = mv !== 'follow' && DSCENE[a.route] ? DSCENE[a.route][mv] || null : null;
    a.counter = mv === 'follow' ? null : !!match;
    a.sweet = !!E.sweet && a.t0 >= E.sweet.lo - R7.bufferS && a.t0 <= E.sweet.hi + R7.coyoteS;
    a.critical = !!(a.counter && a.sweet); a.matchup = match; a.scene = a.critical ? match : null;
    if (a.counter) S.p2.counter += 1; if (a.sweet) S.p2.sweet += 1;
    r._ev('q18r7_judge', { windowId: E.id, kind: 'defend', route: a.route, aiMove: mv, targetId: o.id, counter: a.counter, sweet: a.sweet, critical: a.critical, scene: a.scene, matchup: match,
      tFire: a.t0, sweetWindow: E.sweet ? { lo: E.sweet.lo, hi: E.sweet.hi, aiMoveT: E.ai.t, early: a.t0 < E.sweet.lo, late: a.t0 > E.sweet.hi } : null, aiPerceived: E.ai, readsPlayerKey: false, physicalOnly: true });
    if (S.r8 && a.route === 'yield' && mv === 'dive') {   // R8 yield & switchback: the diver finds an empty inside and runs deep; the player gets its exit burst after the apex
      const k = clamp((100 - st.con) / 50, 0, 1), pu = { g: R7.punishGMin + (R7.punishGMax - R7.punishGMin) * k, s: (R7.punishMinS + (R7.punishMaxS - R7.punishMinS) * k) * R8.olePunishK };
      st.punish = { g: pu.g, s: pu.s, until: null, corner: E.corner, t0: r.t, windowId: E.id, ole: true }; S.p2.punishes += 1; a.pulseWait = true; a.windowId = E.id;
      if (o.q18DuelBoostUntilT) o.q18DuelBoostUntilT = r.t; if (st.atk) { st.atk.boostAt = null; if (st.atk.sling) st.atk.sling.until = Math.min(st.atk.sling.until, r.t); }   // lured: it lunges into an empty inside without the tow
      r._ev('q18r7_outplay', { windowId: E.id, kind: 'defend', scene: a.critical ? a.scene : null, victimId: o.id, punish: pu, r8: 'yield_switchback', physicalOnly: true });
      if (a.critical) S.p2.critical += 1;
      return;
    }
    if (!a.critical) return;
    S.p2.critical += 1;
    let punish = null;
    if (a.route === 'yield' && mv === 'dive') {   // ole: the diver finds nobody to lean on; it over-commits its entry (requests only)
      const k = clamp((100 - st.con) / 50, 0, 1);
      punish = { g: R7.punishGMin + (R7.punishGMax - R7.punishGMin) * k, s: R7.punishMinS + (R7.punishMaxS - R7.punishMinS) * k };
      st.punish = { g: punish.g, s: punish.s, until: null, corner: E.corner, t0: r.t, windowId: E.id }; S.p2.punishes += 1;
    }
    r._ev('q18r7_outplay', { windowId: E.id, kind: 'defend', scene: a.scene, victimId: o.id, punish, physicalOnly: true });
  }
  function encStep(r, S, live, P, E) {
    const X = M2.q11x, T = r.T, o = r.cars.find(x => x.id === E.targetId), dist = distTo(T, P, E.corner);
    E.dist = dist;
    if (!live || !o || !X.legal(o)) return endEnc(r, S, E, o, 'interrupted');
    const g = fwdGap(T, P, o), ov = Math.abs(P.lat - o.lat) > 0.3 ? overlapOf(T, P, o) : 0; if (ov > E.overlapMax) E.overlapMax = ov;
    if (!E.ai && (dist <= E.dMove || (S.cars[o.id].pers === 'predator' && -g < R7.predatorRangeM))) aiMove(r, S, E, P, o);
    if (S.win === E && dist < E.closeDist) closeWin(r, S, 'closed');
    if (E.act && E.ai && !E.judged) judgeDef(r, S, E, o);
    if (S.r8 && E.act && E.act.pulseWait && E.act.geo && E.act.geo.uOf(P.s) >= E.act.geo.uA) startPulse(r, E.act, P, 'past_apex');
    const chain8 = !!(S.r8 && S.r8.lock && S.r8.lock.withId === E.targetId && !S.r8.lock.rel);   // R8: still wheel to wheel -> the fight runs on
    if (dist < -(E.corner.len + R7.defExitM) && !chain8) return endEnc(r, S, E, o, 'corner_done');
    if (-g > R7.defGoneM) return endEnc(r, S, E, o, 'threat_gone');
    if (g > R7.defLostM) return endEnc(r, S, E, o, 'overtaken_clear');
    if (r.t - E.openT > (chain8 ? R8.lockLifeS : R7.actLifeS + 3)) return endEnc(r, S, E, o, 'timeout');
  }
  function endEnc(r, S, E, o, why) {
    const T = r.T, P = r.player(), g = o ? fwdGap(T, P, o) : null, held = g != null && g < 0, a = E.act, pos1 = posOf(r, P);
    const C = contactsSince(r, E.evIdx, E.targetId), settled = why !== 'interrupted';
    const outcome = !settled ? 'interrupted' : held ? (E.ai && E.ai.move !== 'follow' ? 'held' : 'not_attacked') : 'overtaken';
    if (a) { if (outcome === 'held' || outcome === 'not_attacked') S.p2.held += 1; else if (outcome === 'overtaken') S.p2.overtaken += 1; } else S.p2.noPress += 1;
    r._ev('q18r7_result', { windowId: E.id, kind: E.kind, route: a ? a.route : null, noPress: !a, meleeChoice: E.meleeChoice, targetId: E.targetId, cornerId: E.corner.id, end: why, outcome,
      success: a && settled ? held : null, held, gapEndM: g, gapStartM: E.gap0, positions: { from: E.pos0, to: pos1 }, overlapMax: E.overlapMax, contacts: C,
      sweet: a ? a.sweet : null, counter: a ? a.counter : null, critical: a ? a.critical : false, scene: a ? a.scene : null, matchup: a ? a.matchup || null : null,
      aiMove: E.ai ? E.ai.move : null, durS: r.t - E.openT,
      columns: { judge: { counter: a ? a.counter : null, sweet: a ? a.sweet : null, critical: a ? a.critical : false, aiMove: E.ai ? E.ai.move : null, aiBasis: E.ai ? E.ai.basis : null },
        exec: { route: a ? a.route : null, overlapMax: E.overlapMax }, result: { outcome, positions: { from: E.pos0, to: pos1 }, gapEndM: g, contacts: C } }, physicalOnly: true });
    if (S.win === E) { E.missed = true; closeWin(r, S, 'ended'); }
    if (a && S.act === a) { S.lastAct = { id: a.id, route: a.route, targetId: a.targetId, success: held, critical: a.critical, scene: a.scene, endT: r.t, end: why }; S.act = null; }
    S.enc = null;
  }
  function commitDef(r, S, W, I, fl) {
    const card = W.cards.find(c => c.slot === I.slot), P = r.player(), T = r.T;
    S.inp = null;
    if (!card) { miss(r, S, W, 'route_disabled', I); return; }
    W.committed = true; if (S.win === W) closeWin(r, S, 'committed');
    if (card.route === 'melee_attack') {   // attack the car ahead with the route its shown state counters
      const front = r.cars.find(x => x.id === W.frontId);
      W.meleeChoice = 'attack';
      if (!front) { miss(r, S, W, 'route_disabled', I); return; }
      const Wa = { id: W.id, kind: 'attack', targetId: front.id, corner: W.corner, dOpen: W.dOpen, dClose: W.corner.atkClose, cards: atkCards(W.corner), committed: false };
      const F = rivalFacts(r, S, front, W.corner), en = Wa.cards.filter(c => c.enabled), pick = en.find(c => counterOf(c.route, F, W.corner)) || en[0];
      return commit(r, S, Wa, { slot: pick.slot, code: I.code, tDown: I.tDown, tUp: I.tUp }, fl);
    }
    if (W.kind === 'melee') W.meleeChoice = card.route;
    if (S.r8 && !card.enabled) { W.committed = false; miss(r, S, W, 'route_disabled', I); return; }
    // R8 block = shut the corridor on the side the rear car is coming from (inside door, or the outside lane)
    const rt = card.route === 'hold' ? null : S.r8 && card.route === 'block' && W.lungeSide === -W.corner.sg ? BLOCK_OUT : S.r8 && card.route === 'yield' ? YIELD8 : R7.routes[card.route];
    const geo0 = rt ? buildRoute(T, T.byId[W.corner.id], rt, { s: P.s, lat: P.lat, latV: P.latV, v: P.v }, nativeLine(T, P)) : null;
    const geo = geo0 && S.r8 && card.route === 'block' ? blockGeo8(geo0, P) : geo0;
    const a = S.act = W.act = { id: W.id, windowId: W.id, kind: 'defend', route: card.route, name: card.name, rt: rt || HOLD_RT, targetId: W.targetId, corner: W.corner, t0: r.t, geo,
      counter: null, sweet: null, critical: false, scene: null, matchup: null, feint: null, buffered: !!fl.buffered, coyote: !!fl.coyote, heldS: I.tUp - I.tDown };
    S.p2.commits += 1;
    const o = r.cars.find(x => x.id === W.targetId);
    r._ev('q18r7_commit', { windowId: W.id, kind: 'defend', route: card.route, slot: I.slot, key: I.code, targetId: W.targetId, cornerId: W.corner.id, tPress: I.tDown, tFire: r.t, heldS: a.heldS,
      buffered: a.buffered, coyote: a.coyote, dCorner: W.dist, v: P.v, gapM: o ? -fwdGap(T, P, o) : null, aiMovedAlready: !!W.ai,
      geo: geo ? { uS: geo.uS, uE: geo.uE, uA: geo.uA, uX: geo.uX, eE: geo.eE, eA: geo.eA } : null, physicalOnly: true });
  }

  // ---------------------------------------------------------------- telegraphs
  function teleType(r, S, o, st, c, dB) {
    if (S.r9 && st.crack) return 'late';   // Q18 R9 endgame crack: the cracking rival brakes too late, locks up and runs deep (opens the inside)
    // a corner that is normally taken with a light brake (T5): pressure shows as a late, slightly locked entry that opens the inside
    if (c.cls === 'full' && c.R >= R7.lateCornerMinR) return 'late';
    if (S.level >= 4 && st.pers === 'predator') return 'late';
    if (S.level >= 4 && st.pers === 'fortress') return 'early';
    if (S.level >= 4 && st.pers === 'opportunist')
      return M2.fairU(r.spec.seed || 1, R7.fairKinds.teleType, r.cars.indexOf(o), S.corners.indexOf(c), r.lapOf(o) || 0, 0) < 0.5 ? 'early' : 'late';
    const aggr = o.ai && o.ai.drv ? o.ai.drv.aggr : 0.5;
    return dB >= 12 && aggr < 0.6 ? 'early' : 'late';
  }
  function insideFree(r, o, dest) {
    for (const x of r.cars) {
      if (x === o || x.pit || x.crash) continue;
      const g = fwdGap(r.T, o, x);
      if (Math.abs(g) < BODY.length + 1.2 && ((x.lat - o.lat) * (x.lat - dest) <= 0 || Math.abs(dest - x.lat) < BODY.width + 0.30)) return false;
    }
    return true;
  }
  /* Corner speed of this car on the covered (narrow inside) line. Estimate only: it sizes the early brake. */
  function insideSpeed(T, o, c) {
    const P = o.P, g = (P.grip || 10) * 0.9, Rin = Math.max(1.5, c.R - (T.HW - BODY.width / 2 - R7.coverRoomM));
    return M2.ai.cornerSpeed(Rin, g, P.downforce_k || 0, 0.9);
  }
  function teleStep(r, S, o, st, pressured) {
    const X = M2.q11x, T = r.T, tl = st.tele;
    if (tl) {
      const c = tl.corner, past = T.fwd(c.s1, o.s), gone = past < T.TOTAL / 2 && past > 4 && T.fwd(o.s, c.s0) > T.TOTAL / 2;
      if (gone || r.t - tl.t0 > R7.teleLifeS || !X.legal(o) || r.sc) {
        st.tele = null;
        if (st.keepC) { st.keepC = false; st.C = Math.min(st.C, tl.C0); } else { st.C = 1; st.coolUntil = r.t + R7.teleCoolS; }
        r._ev('q18r7_tele_end', { car: o.id, tele: tl.type, cornerId: c.id, peakT: tl.peakT, reason: gone ? 'corner_done' : !X.legal(o) ? 'car_state' : r.sc ? 'safety_car' : 'timeout',
          maxDecel: tl.maxDecel, maxSlip: tl.maxSlip, maxOffLine: tl.maxOff, physicalOnly: true });
        return;
      }
      const aLon = o.aLon || 0, slip = o.slip || 0;
      if (-aLon > tl.maxDecel) tl.maxDecel = -aLon;
      if (slip > tl.maxSlip) tl.maxSlip = slip;
      const mem = (o.ai || o.agent || {}).mem;
      if (mem && mem.lnB) { const off = Math.abs(o.lat - M2.lines.E(mem.lnB, o.s)); if (off > tl.maxOff) tl.maxOff = off; }
      const dS = distTo(T, o, c);   // signed distance to the corner entry (negative once inside)
      if (tl.type === 'late' && tl.stabDone && tl.lockT0 == null && (dS <= R7.lateLockM || (dS <= 0 && Math.abs(o.aLat || 0) >= R7.lateLockLatK * (o.mu || 99)))) tl.lockT0 = r.t;
      if (r.t >= tl.stabT && !tl.stabDone) {
        if (tl.type === 'early' ? (o.v <= tl.vIn + 0.2 || dS <= 0) : r.t >= tl.stabT + R7.lateStabS) tl.stabDone = true;
        else tl.bvS = clamp(tl.bvS + R7.earlyStabGain * (R7.earlyStabDecel - Math.max(0, -(o.aLon || 0))) * H, 0.05, 1);
      }
      if (tl.peakT == null && r.t >= tl.dabUntil + 0.05) {
        const dC = T.fwd(o.s, c.s0), near = dC < T.TOTAL / 2 ? dC : 0;
        const hit = r.t >= tl.stabT && r.t <= tl.stabT + R7.stabConfirmS && o.ctrl && o.ctrl.pedal === 'brake' && -aLon >= R7.peakDecel;
        if (hit) {
          const wk = st.sweetK || 1; st.sweetK = null;
          tl.peakT = r.t; tl.sweetLo = r.t - R7.sweetPreS * wk; tl.sweetHi = r.t + R7.sweetPostS * wk; tl.sweetK = wk; S.stats.peaks += 1;
          r._ev('q18r7_peak', { car: o.id, tele: tl.type, cornerId: c.id, peakT: r.t, sweetLo: tl.sweetLo, sweetHi: tl.sweetHi,
            leadS: r.t - tl.t0, dCorner: near, aLon, slip, v: o.v, sweetK: wk, physicalOnly: true });
        }
      }
      return;
    }
    if (!pressured || !(st.C < R7.teleC || o.r7s.h > R7.teleHeat)) return;
    const K = cornerAhead(S, T, o.s); if (!K || !K.c.tele) return;
    const key = (r.lapOf(o) || 0) + ':' + K.c.id; if (st.teleKey === key) return;
    const v = Math.max(6, o.v), dB = brakeDist(o, K.c), type = teleType(r, S, o, st, K.c, dB);
    // early: the stab must land clearly before this car's normal braking point and before the attack window closes;
    // late: the lock-up is expected near dPeak, the telegraph must start teleLeadS before that.
    const lead = type === 'early' ? K.c.teleLeadS + R7.earlyLeadPadS : K.c.teleLeadS;
    const vIn = insideSpeed(T, o, K.c);
    const dPeak = type === 'early' ? Math.max(3, (v * v - vIn * vIn) / (2 * R7.earlyStabDecel)) + R7.earlyClearM : R7.lateStabM;
    const dMin = dPeak + lead * v, dMax = Math.min(K.c.teleMaxD, dPeak + (lead + R7.teleSlackS) * v);
    if (!(K.d <= dMax && K.d >= dMin)) return;
    st.teleKey = key;
    const ag = o.ai || o.agent, mem = ag && ag.mem, ctlA = ag && (ag.ctl || ag.def && ag.def.ctl) || M2.AI_CTL;
    let line = null;
    if (type === 'early' && mem && mem.lnB) { const cv = shutDoor(r, o, K.c, 'early_telegraph'); line = cv ? cv.line : null; }
    st.tele = { type, corner: K.c, t0: r.t, dabUntil: r.t + R7.dabS, stabT: r.t + lead, peakT: null, sweetLo: null, sweetHi: null, maxDecel: 0, maxSlip: 0, maxOff: 0,
      C0: st.C, h0: o.r7s.h, v0: o.v, lat0: o.lat, vIn, stabDone: false, lockT0: null,
      bvS: R7.earlyStabBv0 };
    S.stats.tele += 1;
    r._ev('q18r7_tele', { car: o.id, tele: type, cornerId: K.c.id, sg: K.c.sg, t0: r.t, C: st.C, heat: o.r7s.h, dCorner: K.d, v: o.v,
      brakeDistEstM: dB, peakDistEstM: type === 'early' ? K.d - lead * v : dPeak, leadEstS: type === 'early' ? lead : (K.d - dPeak) / v, coverLine: line, physicalOnly: true });
  }

  // ---------------------------------------------------------------- controller overrides (run.q18R7Ctl, read by ai.decide)
  const noYield = d => Object.assign({}, d, { yield_use: 1 });   // committed engagement: the native "outside car yields" lift does not apply
  function ctl(r, c) {
    const S = r.q11.r7, o9 = ctl8(r, c);
    // Q18 R9: every car's braking preview reads a 6 m averaged curvature (no twitchy brake where a straight meets an arc)
    if (!S || !S.r9) return o9;
    // R9.5: a car that is NOT committing a move (no card played, no lunge, not wheel to wheel, no tell) brakes with a
    // tyre-saving margin; the committed car keeps its full friction-circle braking -> the late-brake contrast is physical.
    const A9 = M2.Q18R9, st = S.cars[c.id], Lk = S.r8 && S.r8.lock;
    const committed = c.isPlayer ? !!(S.act && !S.act.feint) : !!(st && (st.atk || st.punish || (st.tele && st.tele.type === 'late')));
    // wheel to wheel without a move of its own: only the car that owns the corner (nose clearly ahead, or on the inside of
    // the next corner) brakes on the limit; an outside car that is not ahead keeps its margin (it cannot brake into the other)
    let lkRace = false;
    if (Lk && !Lk.rel && (c.isPlayer || Lk.withId === c.id)) { const o = c.isPlayer ? r.cars.find(x => x.id === Lk.withId) : r.player();
      const K = cornerAhead(S, r.T, c.s), g = o ? fwdGap(r.T, c, o) : -1;
      const oSt = o && !o.isPlayer ? S.cars[o.id] : null, oDive = o && (o.isPlayer ? !!(S.act && !S.act.feint && S.act.route === 'divebomb') : !!(oSt && oSt.atk && oSt.atk.move === 'dive'));
      const inside = K && o && K.c.sg * (c.lat - o.lat) > 0;
      // a committed diver up the inside within a car length owns the corner: the outside car ahead of it no longer brakes on the limit
      lkRace = !o || !K || inside || (g < -0.3 && !(oDive && Math.abs(g) < R8.lockAheadM)); }
    const racing = committed || lkRace;
    if (S.r10) {   // R10: the brake-rate factor is ramped in r10Step (no one-tick 0.86 <-> 1.0 brake check); braking is continuous
      const A = M2.Q18R10, b = S.r10.brk[c.id] || (S.r10.brk[c.id] = { k: A9.cruiseBrakeK, want: A9.cruiseBrakeK });
      b.want = racing ? 1 : A9.cruiseBrakeK;
      const lv0 = o9 && o9.lv, bk = b.k, lv = bk >= 0.9999 ? lv0 : (l => { const x = lv0 ? lv0(l) : l; return Object.assign({}, x, { brake_use: x.brake_use * bk }); });
      const mem = (c.agent || c.ai || {}).mem, post0 = o9 && o9.post;
      // proportional braking: a request only slightly above the target speed brakes partially and holds the brake for a short
      // dwell instead of flicking brake / coast every 50 ms (that flicker is what a following car reads as a brake check)
      const own10 = !r.r11 && !c.isPlayer && S.act && !S.act.feint && S.act.route === 'divebomb' && S.r8.lock && S.r8.lock.withId === c.id && S.act.geo ? (() => {
        const P = r.player(), u = S.act.geo.uOf(P.s), g = fwdGap(r.T, c, P);   // g > 0: player ahead of this AI
        return u >= S.act.geo.uA && u < S.act.geo.uX + A.exitOwnM && g > -BODY.length * 0.5 ? P : null; })() : null;
      const post = o => { if (post0) post0(o); if (own10 && o.pedal === 'throttle') { o.pedal = 'coast'; o.tv = undefined; if (c.v > own10.v + 0.4) { o.pedal = 'brake'; o.bv = 0.35; } } if (!mem) return; const q = mem.q16Control || {}, vq = Math.min(q.routeVt != null ? q.routeVt : Infinity, q.externalVt != null ? q.externalVt : Infinity), over = Number.isFinite(vq) ? c.v - vq : null;
        if (o.pedal === 'brake' && over != null && over < A.brakeSmoothV && q.reason !== 'swept_edge' && q.reason !== 'traffic_or_control_cap' && o.bv != null) {
          o.bv = Math.max(A.brakeSmoothMin, o.bv * clamp(over / A.brakeSmoothV, 0, 1)); mem.r10Dwell = A.brakeDwellS; mem.r10Bv = o.bv; }
        else if (o.pedal === 'brake') { mem.r10Dwell = A.brakeDwellS; mem.r10Bv = o.bv; }
        else if (o.pedal === 'coast' && (mem.r10Dwell || 0) > 0 && over != null && over > -0.25) { o.pedal = 'brake'; o.bv = Math.max(A.brakeSmoothMin * 0.6, (mem.r10Bv || 0.4) * 0.6); o.tv = undefined; }
        mem.r10Dwell = Math.max(0, (mem.r10Dwell || 0) - H); };
      return Object.assign({}, o9 || {}, { kapSmoothM: A9.kapSmoothM, edgeMuK: A9.edgeMuK, edgeRouteM: A.edgeRouteM, post }, lv ? { lv } : {});
    }
    const lv0 = o9 && o9.lv, lv = racing ? lv0 : (l => { const x = lv0 ? lv0(l) : l; return Object.assign({}, x, { brake_use: x.brake_use * A9.cruiseBrakeK }); });
    return Object.assign({}, o9 || {}, { kapSmoothM: A9.kapSmoothM, edgeMuK: A9.edgeMuK }, lv ? { lv } : {});
  }
  function ctl8(r, c) {
    const out = ctl0(r, c), S = r.q11.r7;
    if (!S || !S.r8 || !c.isPlayer || !out || !out.lv || !S.act) return out;
    const sl = settleLv(r, S, c); if (!sl) return out;
    const lv0 = out.lv; return Object.assign({}, out, { lv: lv => sl(lv0(lv)) });   // R8.5 settle on top of a committed route's own use
  }
  function ctl0(r, c) {
    const S = r.q11.r7; if (!S) return null;
    if (c.isPlayer) {
      const a = S.act;
      if (a) {
        if (a.feint) return { post: o => { if (o.pedal === 'throttle') { o.pedal = 'coast'; o.tv = undefined; } } };   // lift and drop back into the tow
        if (a.kind === 'defend') {
          const o2 = r.cars.find(x => x.id === a.targetId), g2 = o2 ? fwdGap(r.T, c, o2) : Infinity, d2 = o2 ? c.lat - o2.lat : 0, need2 = BODY.width + R7.roomExtraM;
          const side2 = a.geo && Math.abs(g2) < BODY.length + 0.6 && Math.abs(d2) > 0.3 ? (d2 > 0 ? 1 : -1) : 0, geo2 = a.geo;   // one move: never sweep across a car already alongside
          if (S.r8) { const Lk = S.r8.lock;   // R8: once alongside, the corridor rules (no second move across the other car)
            const rt8 = Lk ? lane8(r, S, c, geo2 ? geo2.at : nativeLine(r.T, c)) : geo2 ? geo2.at : undefined;
            return { route: rt8, brakeRoute: rt8 && geo2 ? brakeRef8(r.T, geo2, rt8) : undefined, ctl: noYield, post: blockPost(r, c, a), followK: a.route === 'yield' ? R8.atkFollowK : undefined,
              lv: lv => Object.assign({}, lv, { brake_use: clamp(Math.max(lv.brake_use, R7.actBrakeUse) * (1 + a.rt.kBu * a.rt.be), 0.60, 0.99), grip_use: clamp(Math.max(lv.grip_use, R7.actGripUse), 0.40, R7.gCapPlayer) }) }; }
          const route2 = !geo2 ? undefined : side2 ? q => { const e = geo2.at(q); return clamp(side2 > 0 ? Math.max(e, o2.lat + need2) : Math.min(e, o2.lat - need2), -geo2.eMax, geo2.eMax); } : geo2.at;
          return { route: route2, ctl: noYield, post: blockPost(r, c, a), lv: lv => Object.assign({}, lv, { brake_use: clamp(Math.max(lv.brake_use, R7.actBrakeUse) * (1 + a.rt.kBu * a.rt.be), 0.60, 0.99), grip_use: clamp(Math.max(lv.grip_use, R7.actGripUse), 0.40, R7.gCapPlayer) }) };
        }
        const o = r.cars.find(x => x.id === a.targetId), geo = a.geo, be = a.rt.be, need = BODY.width + R7.roomExtraM;
        // minimum-room clamp of the TARGET only, while body-overlapped with the rival (same idea as r6Room)
        const g = o ? fwdGap(r.T, c, o) : Infinity, d = o ? c.lat - o.lat : 0, side = Math.abs(g) < BODY.length + 0.6 && Math.abs(d) > 0.3 ? (d > 0 ? 1 : -1) : 0;
        const route = side && (a.route !== 'divebomb' || side * a.corner.sg > 0) ? q => { const e = geo.at(q); return clamp(side > 0 ? Math.max(e, o.lat + need) : Math.min(e, o.lat - need), -geo.eMax, geo.eMax); } : geo.at;
        const entry = geo.uOf(c.s) < geo.uA;
        // R8: line up in the chosen corridor BESIDE the rival before the corner (never queue behind it); once alongside, twin corridors.
        const route8 = !S.r8 ? null : S.r8.lock ? lane8(r, S, c, geo.at) : o && g > 0 && g < R8.preAlignM && entry ? preAlign(r, c, o, a.side8, geo.at) : geo.at;
        if (route8) return { route: route8, brakeRoute: brakeRef8(r.T, geo, route8), ctl: noYield, followK: R8.atkFollowK, lv: lv => Object.assign({}, lv, { brake_use: clamp(Math.max(lv.brake_use, R7.actBrakeUse) * (1 + a.rt.kBu * be), 0.60, 0.99),
          grip_use: clamp(Math.max(lv.grip_use, R7.actGripUse) * (entry ? 1 + R7.kGu * Math.max(0, be) : 1), 0.40, R7.gCapPlayer) }) };
        return { route, ctl: noYield, lv: lv => Object.assign({}, lv, { brake_use: clamp(Math.max(lv.brake_use, R7.actBrakeUse) * (1 + a.rt.kBu * be), 0.60, 0.99),
          grip_use: clamp(Math.max(lv.grip_use, R7.actGripUse) * (entry ? 1 + R7.kGu * Math.max(0, be) : 1), 0.40, R7.gCapPlayer) }) };
      }
      if (S.r8 && S.r8.lock) { const sl = settleLv(r, S, c); return Object.assign({ route: lane8(r, S, c, nativeLine(r.T, c)), ctl: noYield }, sl ? { lv: sl } : {}); }   // R8: wheel to wheel without a card played -> still twin corridors
      if (!S.surgeLive) return null;
      const K = cornerAhead(S, r.T, c.s), straight = M2.ai.radiusAt(r.T, c.s) === Infinity;
      const k = straight ? (K ? clamp((K.d - R7.surgePeekMinCornerM) / R7.surgePeekFadeM, 0, 1) : 1) : 0;
      S.surgeShow = k;
      return k > 0 ? { followK: 1 - (1 - R7.surgeFollowK) * k, peek: S.surgeSide * R7.surgePeekM * k } : null;
    }
    const st = S.cars[c.id], tl = st.tele, out = {}, posts = [];
    if (tl) {
      const cn = tl.corner, into = r.T.fwd(cn.s0, c.s), pastApex = into < r.T.TOTAL / 2 && into > cn.len * 0.5;
      const dab = r.t < tl.dabUntil, stab = tl.stabT != null && r.t >= tl.stabT && !tl.stabDone;
      const dS = distTo(r.T, c, cn), traffic = ((c.ai && c.ai.mem && c.ai.mem.q16Control) || {}).reason === 'traffic_or_control_cap';
      if (dab) posts.push(o => { o.pedal = 'brake'; o.bv = R7.dabBv; o.tv = undefined; });
      else if (stab) { const bvS = tl.bvS; posts.push(o => { if (traffic && o.pedal === 'brake' && (o.bv == null || o.bv > bvS)) return; o.pedal = 'brake'; o.bv = bvS; o.tv = undefined; }); }
      else if (tl.type === 'late' && tl.lockT0 != null && r.t < tl.lockT0 + R7.lateLockS) posts.push(o => { o.pedal = 'brake'; o.bv = 1; o.tv = undefined; });
      // R8: a car that is wheel to wheel with the player brakes for its own corridor (no forced late-brake run-on while locked)
      else if (tl.type === 'late' && tl.stabDone && tl.lockT0 == null && dS <= R7.lateHoldM && !traffic && !(S.r8 && S.r8.lock && S.r8.lock.withId === c.id)) posts.push(dS > R7.latePowerM
        ? o => { if (o.pedal !== 'throttle') { o.pedal = 'throttle'; o.bv = undefined; o.tv = undefined; } }
        : o => { if (o.pedal === 'brake') { o.pedal = 'coast'; o.bv = undefined; } });
      if (!pastApex && !dab && tl.type === 'late') { out.gripCap = R7.gCapTele; out.lv = lv => Object.assign({}, lv, { grip_use: R7.gCapTele, brake_use: Math.min(0.99, lv.brake_use * R7.lateBrakeUseK) }); }
    }
    const at = st.atk;
    if (at) {   // committed attack move: its own two-anchor route, slightly over the limit on entry (requests only)
      const P = r.player(), g = fwdGap(r.T, c, P), d = c.lat - P.lat, need = BODY.width + R7.roomExtraM, side = Math.abs(g) < BODY.length + 0.6 && Math.abs(d) > 0.3 ? (d > 0 ? 1 : -1) : 0, geo = at.geo;
      out.route = side ? q => { const e = geo.at(q); return clamp(side > 0 ? Math.max(e, P.lat + need) : Math.min(e, P.lat - need), -geo.eMax, geo.eMax); } : geo.at;
      out.ctl = noYield;
      if (!out.lv && S.r10 && at.move === 'dive' && geo.uOf(c.s) < geo.uX) { const g10 = Math.max(at.g, M2.Q18R10.diveGripK); out.gripCap = g10; out.lv = lv => Object.assign({}, lv, { grip_use: g10, brake_use: clamp(lv.brake_use * (1 + at.rt.kBu * at.rt.be), 0.60, 0.99) }); }   // R10: the wedge keeps its committed grip through the exit
      if (!out.lv && geo.uOf(c.s) < geo.uA) { out.gripCap = Math.max(0.98, at.g); out.lv = lv => Object.assign({}, lv, { grip_use: at.g, brake_use: clamp(lv.brake_use * (1 + at.rt.kBu * at.rt.be), 0.60, 0.99) }); }
    }
    const df = st.def;
    if (df && !at) { const P = r.player(), g = fwdGap(r.T, c, P), d = c.lat - P.lat, need = BODY.width + R7.roomExtraM, side = Math.abs(g) < BODY.length + 0.6 && Math.abs(d) > 0.3 ? (d > 0 ? 1 : -1) : 0, geo = df.geo;
      out.route = side ? q => { const e = geo.at(q); return clamp(side > 0 ? Math.max(e, P.lat + need) : Math.min(e, P.lat - need), -geo.eMax, geo.eMax); } : geo.at; out.ctl = noYield; }
    if (S.r8) { const Lk = S.r8.lock;
      if (st.tuck && !(Lk && Lk.withId === c.id)) out.route = st.tuck.at;
      if (Lk && Lk.withId === c.id) { out.route = lane8(r, S, c, baseLine(r, S, c)); out.ctl = noYield; const sl = settleLv(r, S, c); if (sl && !out.lv) out.lv = sl; }
      else if (at && at.side8) { const P = r.player(), g = fwdGap(r.T, c, P); if (g > 0 && g < R8.preAlignM && at.geo.uOf(c.s) < at.geo.uA) out.route = preAlign(r, c, P, at.side8, at.geo.at); }
      // (the AI lunge keeps the native preview: with the brake reference it reached the player's flank before a timely block could shut the door)
      if (at && at.side8) out.followK = R8.atkFollowK; }   // a committed lunge does not queue behind its target
    if (st.punish && st.punish.until != null && r.t < st.punish.until) {   // lock-up understeer: requests more grip than there is; the friction circle turns the excess into real slip
      const g = st.punish.g; out.gripCap = g; out.lv = lv => Object.assign({}, lv, { grip_use: g, brake_use: Math.min(0.99, lv.brake_use * R7.lateBrakeUseK) });
    }
    if (st.flusterUntil != null && r.t < st.flusterUntil) posts.push(o => { if (o.pedal === 'throttle') { o.pedal = 'coast'; o.tv = undefined; } });
    if (posts.length) out.post = o => { for (const f of posts) f(o); };
    return out.post || out.lv || out.route || out.followK != null ? out : null;
  }

  // ---------------------------------------------------------------- input (from q16Input; returns a decision only for keys R7 owns)
  function input(r, inp) {
    const S = r.q11.r7;
    if (S.r10 && (inp.code === 'KeyE' || inp.code === 'ShiftLeft' || inp.code === 'ShiftRight')) { const d = apexKey(r, S, inp); if (d) return d; }
    if (inp.code === R7.surgeKey) {
      if (inp.type !== 'keydown') return ['noted', 'r7_surge_keyup'];
      if (inp.repeat) return ['discarded', 'repeat'];
      if (r.phase !== 'RUNNING' || r.pilot !== 'driver') return ['discarded', 'r7_not_running'];
      S.surge = !S.surge; if (S.surge) S.stats.surgeOn += 1;
      r._ev('q18r7_surge', { on: S.surge, targetId: S.targetId, tauS: Number.isFinite(S.targetTau) ? S.targetTau : null, physicalOnly: true });
      return ['accepted', S.surge ? 'r7_surge_on' : 'r7_surge_off'];
    }
    const slot = S.level >= 2 ? SLOT[inp.code] : null;
    if (!slot) return null;
    const code = inp.code, q = r.q11;
    if (inp.type !== 'keydown') {
      if (!S.held[code]) return null;
      delete S.held[code];
      const I = S.inp;
      if (I && I.code === code && I.tUp == null) { I.tUp = r.t; r._ev('q18r7_release', { key: code, slot, heldS: I.tUp - I.tDown, windowId: S.win ? S.win.id : null, physicalOnly: true }); tryFire(r, S); return ['accepted', 'r7_release']; }
      return ['accepted', 'r7_key_up'];
    }
    // legacy defence (R6 warning / window) and any legacy engagement keep their own keys
    if (r.phase !== 'RUNNING' || r.pilot !== 'driver' || q.window || q.active || (q.q16 && q.q16.warning)) return null;
    if (inp.repeat) return ['discarded', 'repeat'];
    if (S.held[code]) return ['discarded', 'already_held'];
    S.held[code] = true;
    if (S.act) return tryFeint(r, S, code);
    S.inp = { code, slot, tDown: r.t, tUp: null };
    r._ev('q18r7_press', { key: code, slot, windowId: S.win ? S.win.id : null, tPress: r.t, armed: true, physicalOnly: true });
    return ['accepted', 'r7_arm'];
  }
  function contact(r, a, b, tier) { /* the sim calls this every tick while two cars touch; engagements count the LOGGED contact events instead (countContacts) */ }
  function countContacts(r, a) {
    const P = r.player().id, ev = r.log.events, C = a.contacts = { target: 0, third: 0, thirdIds: [] };
    for (let j = a.evIdx; j < ev.length; j++) { const e = ev[j]; if (e.type !== 'contact' || (e.a !== P && e.b !== P)) continue;
      const other = e.a === P ? e.b : e.a;
      if (other === a.targetId) C.target += 1; else { C.third += 1; if (C.thirdIds.indexOf(other) < 0) C.thirdIds.push(other); } }
  }
  /* QA / replay read-out of what the window target has physically shown and which routes that would counter (read-only). */
  function facts(r) {
    const S = r.q11 && r.q11.r7, W = S && S.win && S.win.kind === 'attack' ? S.win : null; if (!W) return null;
    const o = r.cars.find(x => x.id === W.targetId); if (!o) return null;
    const F = rivalFacts(r, S, o, W.corner), counters = {};
    for (const k of ['divebomb', 'switchback', 'sweep']) counters[k] = counterOf(k, F, W.corner);
    return { windowId: W.id, targetId: o.id, cornerId: W.corner.id, dOpen: W.dOpen, shown: F, counters };
  }

  // ---------------------------------------------------------------- read-only views
  function snapshot(r) {
    const S = r.q11.r7, P = r.player(), K = cornerAhead(S, r.T, P.s), cars = {};
    for (const c of r.cars) {
      const st = S.cars[c.id], tl = st.tele;
      cars[c.id] = { zone: st.zone, tow: st.tow, tau: Number.isFinite(st.tau) ? st.tau : null, h: c.r7s.h, C: st.C,
        tele: tl ? { type: tl.type, cornerId: tl.corner.id, t0: tl.t0, peakT: tl.peakT, phase: tl.peakT == null ? 'windup' : r.t <= tl.sweetHi ? 'peak' : 'after' } : null,
        fluster: st.flusterUntil != null && r.t < st.flusterUntil, punish: !!(st.punish && r.t < st.punish.until), headFlash: !!(c.isPlayer && S.surgeLive && (S.surgeShow || 0) > 0), pers: st.pers, move: st.atk ? st.atk.move : st.def ? 'yield_counter' : null,
        press: st.press || 0, slip: c.slip || 0, brake: !!(c.ctrl && c.ctrl.pedal === 'brake') };
    }
    const events = [], src = r.log.events;
    for (let j = src.length - 1; j >= 0 && src[j].t >= r.t - 6; --j) if (src[j].type.charCodeAt(0) === 113 && src[j].type.indexOf('q18r7_') === 0) events.push(src[j]);
    const out = { level: S.level, t: r.t, surge: S.surge, surgeLive: S.surgeLive, targetId: S.targetId, sg: K ? K.c.sg : 0, cars, win: S.level >= 2 ? winView(S) : null, act: S.level >= 2 ? actView(S) : null, events: events.reverse() };
    if (S.r8) out.r8 = view8(r, S, P);
    return out;
  }
  /* R8 read-only view for the presentation layer: ground ribbons, rival shadow, incoming cone, duel focus. World x / y. */
  function view8(r, S, P) {
    const T = r.T, Q = S.r8, X = M2.q11x, W = S.win, a = S.act, E = S.enc, eMax = eMaxOf(T);
    const xy = (q, e) => { const p = T.poseAt(q); return [+(p.x - Math.sin(p.th) * e).toFixed(3), +(p.y + Math.cos(p.th) * e).toFixed(3)]; };
    const strip = (c, at, len) => { const pts = [], n = Math.max(2, Math.ceil(Math.min(len, R8.ribbonMaxM) / R8.ribbonStepM));
      for (let i = 0; i <= n; i++) { const q = c.s + 0.9 + i * R8.ribbonStepM; pts.push(xy(q, clamp(at(q), -eMax, eMax))); } return pts; };
    const car = { s: P.s, lat: P.lat, latV: P.latV, v: P.v }, e0 = nativeLine(T, P), ribbons = [];
    const tgt = W && W.kind === 'attack' ? r.cars.find(x => x.id === W.targetId) : a && a.kind === 'attack' ? r.cars.find(x => x.id === a.targetId) : null;
    if (W) {
      const prim = T.byId[W.corner.id];
      for (const cd of W.cards) {
        const rt = cd.route === 'hold' ? null : cd.route === 'block' && W.lungeSide === -W.corner.sg ? BLOCK_OUT : cd.route === 'yield' ? YIELD8 : W.kind === 'attack' ? atkRt(S, cd.route) : R7.routes[cd.route], geo0 = rt ? buildRoute(T, prim, rt, car, e0) : null, geo = geo0 && cd.route === 'block' ? blockGeo8(geo0, car) : geo0;
        let at = geo ? geo.at : e0;
        if (geo && W.kind === 'attack' && tgt && cd.side8) { const sd = cd.side8, ref = W.refLat != null ? W.refLat : tgt.lat, g0 = geo.at, uA = geo.uA, uOf = geo.uOf;
          at = q => { const e = g0(q); return uOf(q) < uA ? (sd > 0 ? Math.max(e, ref + sd * R8.sepM) : Math.min(e, ref - sd * -R8.sepM)) : e; }; }
        const full = geo ? geo.uX : Math.max(20, W.dist + W.corner.len + 8);
        // R9: a blocked route is still drawn full length (the presentation lays a red/black warning over it); R8: 5 m stub
        ribbons.push({ slot: cd.slot, kind: W.kind === 'attack' ? 'attack' : 'defend', route: cd.route, enabled: !!cd.enabled, chosen: false, pts: strip(P, at, cd.enabled || S.r9 ? full : 5) });
      }
    } else if (a && !a.feint) {
      const slot = a.kind === 'attack' ? (a.side8 > 0 ? 'left' : 'right') : 'mid', at = Q.lock ? lane8(r, S, P, a.geo ? a.geo.at : e0, true) : a.geo ? a.geo.at : e0;
      const left = a.geo ? Math.max(6, a.geo.uX - a.geo.uOf(P.s)) : 24;
      ribbons.push({ slot, kind: a.kind === 'attack' ? 'attack' : 'defend', route: a.route, enabled: true, chosen: true, pts: strip(P, at, left) });
    }
    let rivalShadow = null;
    if (tgt && X.legal(tgt)) { const b = baseLine(r, S, tgt), at = Q.lock && Q.lock.withId === tgt.id ? lane8(r, S, tgt, b, true) : b; rivalShadow = { id: tgt.id, halfW: BODY.width / 2 + 0.08, pts: strip(tgt, at, R8.shadowM) }; }
    let cone = null;
    if (E && E.ai && E.ai.move !== 'follow' && !E.ai.blocked) { const o = r.cars.find(x => x.id === E.targetId), g = o ? fwdGap(T, P, o) : 0;
      if (o && g < -0.2) { const sd = E.ai.side || (o.lat >= P.lat ? 1 : -1), A = xy(o.s + BODY.length * 0.5, o.lat), B = xy(P.s - BODY.length * 0.3, P.lat + sd * R8.sepM * 0.75);
        cone = { fromId: o.id, side: sd, ax: A[0], ay: A[1], tx: B[0], ty: B[1], intensity: +clamp(1.15 - (-g) / 9, 0.35, 1).toFixed(2) }; } }
    let duel = null, near = null;
    for (const o of r.cars) { if (o === P || !X.legal(o)) continue; const g = fwdGap(T, P, o); if (!near || Math.abs(g) < Math.abs(near.g)) near = { o, g }; }
    const Lk = Q.lock, dz = near ? (Lk && !Lk.rel && Lk.withId === near.o.id ? 1 : clamp((R8.duelZoomM + 1.5 - Math.abs(near.g)) / 1.5, 0, 1)) : 0;
    if (near && dz > 0) { const p = T.poseAt(near.o.s), ox = p.x - Math.sin(p.th) * near.o.lat, oy = p.y + Math.cos(p.th) * near.o.lat, pp = xy(P.s, P.lat);
      duel = { withId: near.o.id, cx: +((ox + pp[0]) / 2).toFixed(3), cy: +((oy + pp[1]) / 2).toFixed(3), gapM: +near.g.toFixed(2), lateralM: +(near.o.lat - P.lat).toFixed(2), zoom: +dz.toFixed(3) }; }
    const sweet = !!(W && W.sweet && r.t >= W.sweet.lo && r.t <= W.sweet.hi);
    const phase = Lk && !Lk.rel ? 'w2w' : W ? (W.kind === 'attack' ? 'attack_window' : 'defend_window') : a ? (a.kind === 'attack' ? 'attacking' : 'defending') : S.targetId ? 'stalk' : 'cruise';
    const Q10 = S.r10, A10 = M2.Q18R10;
    const r10 = Q10 ? { apex: Q10.apex ? { corner: Q10.apex.corner, k: +clamp((Q10.apex.until - r.t) / A10.apexWinS, 0, 1).toFixed(3), hit: !!Q10.apex.hit } : null,
      sling: !!(Q10.sling && r.t < Q10.sling.until), tyreWarn: (P.wear || 0) >= A10.tyreWarnW, winAge: W ? +(r.t - W.openT).toFixed(2) : null, hits: Q10.apexHit, opens: Q10.apexN } : null;
    return { phase, r9: !!S.r9, r10, final: finalLaps(r, P), showdown: +Q.showdown.toFixed(3), charge: +Q.charge.toFixed(3), sweet, ribbons, rivalShadow, cone,
      lock: Lk ? { withId: Lk.withId, side: Lk.side, sinceT: Lk.t0, releasing: !!Lk.rel } : null, duel };
  }
  function winView(S) {
    const W = S.win; if (!W) return null;
    const I = S.inp;
    return { id: W.id, kind: W.kind, targetId: W.targetId, cornerId: W.corner.id, sg: W.corner.sg, openT: W.openT, closeDist: W.closeDist, dist: W.dist,
      cards: W.cards.map(c => ({ slot: c.slot, key: c.key, route: c.route, name: c.name, sub: c.sub, enabled: c.enabled })),
      dMove: W.dMove != null ? W.dMove : null, ai: W.ai ? { move: W.ai.move, t: W.ai.t, side: W.ai.side || null } : null, lungeSide: W.lungeSide != null ? W.lungeSide : null, projApexGapM: W.projApexGapM != null ? W.projApexGapM : null, frontId: W.frontId || null,
      sweet: W.sweet ? { lo: W.sweet.lo, hi: W.sweet.hi } : null, armed: I && I.tUp == null ? { slot: I.slot, sinceT: I.tDown } : null };
  }
  function actView(S) {
    const a = S.act; if (!a) return null;
    return { id: a.id, kind: a.kind, route: a.route, name: a.name, targetId: a.targetId, critical: a.critical, scene: a.feint ? 'feint' : a.scene, sinceT: a.t0, sweet: a.sweet, counter: a.counter };
  }
  function state(r) {
    const S = r && r.q11 && r.q11.r7; if (!S) return null;
    const cars = {};
    for (const c of r.cars) { const st = S.cars[c.id]; cars[c.id] = { zone: st.zone, tau: Number.isFinite(st.tau) ? st.tau : null, tow: st.tow, towMax: st.towMax, zt: Object.assign({}, st.zt),
      h: c.r7s.h, hMax: st.hMax, wearBase: c.r7s.base, wearExtra: c.r7s.extra, C: st.C, Cmin: st.Cmin, press: st.press || 0, pers: st.pers,
      tele: st.tele ? { type: st.tele.type, cornerId: st.tele.corner.id, t0: st.tele.t0, peakT: st.tele.peakT } : null }; }
    return { level: S.level, mode: S.mode, surge: S.surge, surgeLive: S.surgeLive, targetId: S.targetId, stats: Object.assign({}, S.stats), cars,
      r8: S.r8 ? { charge: S.r8.charge, showdown: S.r8.showdown, grind: Object.assign({}, S.r8.grind), tension: Object.assign({}, S.r8.tension), lock: S.r8.lock ? { withId: S.r8.lock.withId, side: S.r8.lock.side, corners: S.r8.lock.corners.slice(), w2wS: S.r8.lock.w2wS } : null, stats: Object.assign({}, S.r8.stats) } : null,
      p1: S.p1 ? Object.assign({}, S.p1) : null, p2: S.p2 ? JSON.parse(JSON.stringify(S.p2)) : null, win: S.level >= 2 ? winView(S) : null, act: S.level >= 2 ? actView(S) : null };
  }

  M2.q18R7 = Object.freeze({ init, step, air, wear, gripBase, ctl, input, contact, snapshot, state, corners, noCruise, facts, route: buildRoute, cards: atkCards, defCards, rules: R7, rules8: R8, ai8: AI8 });
})(typeof globalThis !== 'undefined' ? globalThis : this);
