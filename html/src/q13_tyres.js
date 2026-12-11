/* Q13 actual tread/thermal dynamics. Load after config.js, BEFORE sim.js (also Node/F10).
 * No DOM, clock, RNG or legal-age edits. One integration per physical G1 substep. */
(function (root) {
  'use strict';
  const M2 = root.M2, clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const C = Object.freeze({ model: 'q13-tread-thermal-v1', coldC: 62, lowC: 75, highC: 105,
    // Distance is real tread rolling exposure; force/slip/energy add real abrasion.
    perLap: Object.freeze({ T1: 0.232, T0: 0.164, T2: 0.137, I: 0.164, W: 0.164 }),
    paceWear: Object.freeze({ save: 0.76, std: 1, push: 1.32 }), warmS: 3.8, coolS: 9 });
  function eligible(run) { return run.spec.q13 === true && !!run.q12Route && run.age14 && run.laps === (run.spec.q18_r11 === true && M2.Q18R11 ? M2.Q18R11.laps : 12); }
  function pace(c) {
    const q = c.q13Tyre;
    if (c.q13Pit && ['save', 'std', 'push'].includes(c.q13Pit.pace)) return c.q13Pit.pace;
    if (q && c.isPlayer && q.pilot === 'driver' && q.duelPace) return q.duelPace;
    if (q && c.isPlayer && q.pilot === 'driver' && c.agent && ['save','std','push'].includes(c.agent.pace)) return c.agent.pace;
    return 'std';
  }
  function care(c) {
    // Replace, rather than multiply, native P.wear_rate/wearK driver-care terms.
    const q = c.q13Tyre, rt = c.isPlayer && q.pilot === 'driver' && c.agent && c.agent.rt;
    if (rt) return clamp(1 - (rt.tyr - 73) * 0.0025, 0.93, 1.07);
    const drv = c.ai && c.ai.drv;
    return drv ? clamp(1 + ((drv.tyre || 1) - 1) * 0.3, 0.93, 1.07) : 1;
  }
  function wearGrip(w) {
    w = clamp(w || 0, 0, 1);
    // Below 15% remaining the actual friction circle collapses progressively.
    if (w <= 0.65) return 1 - 0.09 * w;
    if (w <= 0.85) return 0.9415 - 0.0915 * (w - 0.65) / 0.2;
    return 0.85 - 0.31 * Math.pow((w - 0.85) / 0.15, 1.15);
  }
  /* Q18 R9 (cars with c.r9Taper, i.e. spec.q18_r9 only): a healthy racing plateau up to plateauW, then the cliff from cliffW */
  function wearGrip9(w) {
    const R9 = M2.Q18R9; w = clamp(w || 0, 0, 1);
    if (w <= R9.plateauW) return 1 - 0.06 * w;
    const a = 1 - 0.06 * R9.plateauW;
    if (w <= R9.cliffW) return a - 0.03 * (w - R9.plateauW) / (R9.cliffW - R9.plateauW);
    return (a - 0.03) - 0.36 * Math.pow((w - R9.cliffW) / (1 - R9.cliffW), 1.1);
  }
  function publish(c) {
    const q = c.q13Tyre, t = q.tempC;
    q.band = t < C.lowC ? 'cold' : t > C.highC ? 'hot' : 'optimal';
    q.thermalK = t < C.lowC ? clamp(1 - (C.lowC - t) * 0.005, 0.86, 1) : t > C.highC ? clamp(1 - (t - C.highC) * 0.007, 0.78, 1) : 1;
    q.wearGripK = c.r9Taper ? wearGrip9(c.wear) : wearGrip(c.wear); q.gripK = q.wearGripK * q.thermalK; if (c.r7s) q.gripK *= c.r7s.gripK;   // Q18 R7 表面热（缺省没有 c.r7s）
    q.remaining = 1 - c.wear;
    q.driveK = c.wear > 0.85 ? 1 - 0.24 * (c.wear - 0.85) / 0.15 : 1;
    q.pace = pace(c); q.careK = care(c);
    // Compatibility only: old HUD/radio may inspect heat. Never feed these back.
    c.heat = clamp((t - 80) / 30, 0, 1); c.hot = q.band === 'hot'; c.heatK = 1;
  }
  function init(run, c) {
    c.q13Tyre = { model: C.model, tempC: C.coldC, band: 'cold', lowC: C.lowC, highC: C.highC,
      totalM: run.T.TOTAL, wearMul: run.wearMul * (run.spec && run.spec.q18_r11 === true && M2.Q18R11 ? (run.spec.q18_r12 === true && M2.Q18R12 ? M2.Q18R12.wearLapK : M2.Q18R11.wearLapK) : 1), pilot: run.pilot, stint: 0, rollingM: 0,
      thermalAgeS: 0, wearDelta: 0, load: 0, slipLoad: 0, deployLoad: 0, trafficLoad: 0 };
    publish(c);
  }
  function service(c) {
    const q = c.q13Tyre; if (!q) return;
    q.tempC = C.coldC; q.stint++; q.rollingM = 0; q.thermalAgeS = 0; q.wearDelta = 0; publish(c);
  }
  function prepare(run, c) {
    const q = c.q13Tyre; q.pilot = run.pilot;
    q.duelPace = c.isPlayer && c.agent && run.pilot === 'driver' && run.q11?.active?.grade === 'Perfect' ? M2.q11Duel.pace(run, c) : null;
    const p = pace(c);
    if (c.isPlayer && c.agent && run.pilot === 'driver' && q.drivingPace !== p) {
      q.drivingPace = p; run._agentParams(c);
    }
    publish(c);
  }
  function integrate(c, P, ctrl, dt, v, force, slip, sb, deploying, dirty, lateral) {
    const q = c.q13Tyre; if (!q || !(dt > 0)) return;
    const p = pace(c), moving = clamp(v / 5, 0, 1);
    const load = clamp(force / Math.max(1, P.grip), 0, 1.7), sl = clamp(slip, 0, 1) + 0.4 * sb;
    const lat = clamp(Math.abs(lateral) / Math.max(1, P.grip), 0, 1.4);
    const dep = deploying && ctrl.pedal === 'throttle' ? clamp(Math.max(0, c.aLon || 0) / 4, 0.25, 1) : 0;
    const traffic = clamp(dirty || 0, 0, 1) * lat;
    const target = 88 + 7 * load + 13 * sl + 5 * dep + 10 * traffic + (p === 'push' ? 17 : p === 'save' ? -13 : 0) + 4 * c.wear;
    // A correct, paid racing line lowers thermal load only at standard pace; no direct temperature or tread reset.
    const efficient17=c.q17Tune&&c.q14Balance?.paid&&c.q14Balance.rhythmActive&&c.q14Balance.driveGain>0&&p==='std'&&!c.spin&&!c.crash&&!c.pit;
    const cleanLineCooling = c.isPlayer && c.q14Balance?.rhythmActive && p==='std' && M2.q14Balance ? (c.q17Tune?(efficient17?c.q17Tune.thermalEfficiencyC:0):M2.q14Balance.rules.thermalEfficiencyC) : 0;
    const cleanDuty17=c.q17Tune&&p==='std'?(c.q14Balance?.mapDuty17||0):0;
    const equilibrium = 30 + (target - cleanLineCooling - cleanDuty17*2.5 - 30) * moving;
    const tau = equilibrium > q.tempC ? C.warmS : C.coolS;
    q.tempC += (equilibrium - q.tempC) * (-Math.expm1(-dt / tau));
    q.tempC = clamp(q.tempC, 30, 145); q.thermalAgeS += dt;
    const ds = Math.max(0, v) * dt, heatWear = 1 + Math.max(0, q.tempC - C.highC) * 0.012;
    // Only the force/slip/deployment component is made more economical by a
    // paid clean-line rhythm; unavoidable rolling abrasion is unchanged.
    const abrasion = 0.72 + (0.28 * load + 0.2 * sl + 0.07 * dep + 0.09 * traffic) * (efficient17?1-c.q17Tune.treadEfficiency:1);
    const pw=c.r9Taper&&p==='save'?M2.Q18R9.saveWear:C.paceWear[p];   // Q18 R9: save wears 35 % less than standard
    const paceLoad17=cleanDuty17>0?pw*(1-cleanDuty17*.24):pw;
    const dw0 = ds / q.totalM * (C.perLap[c.tyre] || C.perLap.T0) * abrasion * paceLoad17 * care(c) * q.wearMul * heatWear;
    const dw = c.r7s ? M2.q18R7.wear(c, dw0) : dw0;   // Q18 R7 表面热的磨损份额（有 4% 硬上限）
    c.wear = Math.min(1, c.wear + dw); q.wearDelta = dw; q.rollingM += ds;
    q.load = load; q.slipLoad = sl; q.deployLoad = dep; q.trafficLoad = traffic; q.targetC = equilibrium;
    publish(c);
  }
  M2.q13Tyres = Object.freeze({ rules: C, eligible, init, service, prepare, integrate, pace, wearGrip,
    predictPerLap: (c, id, p) => (C.perLap[id || c.tyre] || C.perLap.T0) * 0.89 * C.paceWear[p || pace(c)] * care(c) * (c.q13Tyre ? c.q13Tyre.wearMul : 1) * (1 + Math.max(0, (c.q13Tyre ? c.q13Tyre.tempC : 90) - C.highC) * 0.012) });
  // Shared physics/AI friction multiplier; legacy output is bit-identical when off.
  M2.tyreGrip = c => c.q13Tyre ? c.q13Tyre.gripK : M2.tyreFactor(c.wear) * (c.heatK != null ? c.heatK : 1);
})(typeof globalThis !== 'undefined' ? globalThis : this);
