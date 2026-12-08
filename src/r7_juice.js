/* Q18 R7 — presentation layer ("juice"). Reads snap.r7 only; never touches the simulation, the log or a car's pose.
 *
 *  - JuiceRig: exaggerated pitch / roll / yaw / bounce of the car's VISUAL child node (o.body). The car group o.g, which
 *    carries the simulated pose, and every collision quantity are never written.
 *  - Pools: lock-up smoke, kerb dust, speed lines and roof symbols are allocated once (first 3D frame) and recycled;
 *    nothing is created or disposed while driving, so renderer.info.memory stays flat.
 *  - Camera: a short FOV pinch (<= 0.35 s) and a small yaw kick on a Critical Outplay, both added in render3d as offsets.
 *  - Audio: master duck + layered synthesised one-shots with +-8 % pitch jitter (own LCG, not Math.random).
 *  - HUD: three choice cards mirrored to the screen side of the corner, composure ring with cracks, radio line (20 s
 *    cool-down), scene banner. With R7 on, the "gap on the right" spoiler text of the legacy label is not shown.
 * Without snap.r7 (R7 off) app.js never calls frame() and render3d never calls rig / step3d / cam.
 */
(function (root) {
  'use strict';
  const M2 = root.M2, RAD = Math.PI / 180;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const CFG = Object.freeze({
    pitchMaxDeg: 14, rollMaxDeg: 10, yawMaxDeg: 22, bounceMax: 0.06,
    smoke: 96, dust: 64, lines: 48, symbols: 12,
    fovPunchDeg: -4, fovS: 0.35, camYawDeg: 3, camYawS: 0.45,
    duckDb: -8, duckInS: 0.04, duckOutS: 0.30, pitchJitter: 0.08, radioCoolS: 20, bannerS: 1.4,
  });
  const SCENE_NAME = Object.freeze({ ankle_breaker: '晃断脚踝', cheeky_dive: '借过啦您', big_sweep: '外线硬吃', door_slam: '吃闭门羹', ole_matador: '斗牛抽椅', nice_try: '想多啦你', feint: '虚晃一枪' });
  const RADIO = Object.freeze({
    predator: ['"让开！我刹得比你晚！"', '"这弯是我的，别挡道。"', '"再贴近点，看我怎么过你。"'],
    fortress: ['"内线焊死了，想都别想。"', '"稳住，他过不来。"', '"门关好了，请回吧。"'],
    opportunist: ['"年轻人，别急，先请。"', '"你走内线？那我走出口。"', '"省着点胎，后面还长。"'],
    me_good: ['工程师："漂亮！这一下读得准。"', '工程师："就是这个时机，继续压他。"', '工程师："他慌了，看他车头在晃。"'],
    me_bad: ['工程师："他没露破绽，别硬上。"', '工程师："这次早了，等他动了再出手。"', '工程师："没事，回尾流里再蓄一次。"'],
    me_def: ['工程师："后车贴上来了，看他走哪边。"', '工程师："守住了，干得好。"'],
  });
  const J = { on: false, lastWall: 0, t: -1, clock: 0, rigs: {}, lastEvT: -1, lastEvN: 0, cam: { fov: 0, yaw: 0, t0: -9, side: 0, lock: false }, speedUntil: -9,
    g3: null, hud: null, sfx: null, radio: { until: -99, idx: {} }, banner: { until: -9 }, seed: 0x9e3779b9, emitted: { smoke: 0, dust: 0, lines: 0, symbols: 0 }, reduce: null,
    r8: { on: false, cls: false, z: 0, zv: 0, dx: 0, dy: 0, s: 1, ox: 0, oy: 0, lock: null, whooshT: -9, sw0: -9, swRoute: null, cRoute: null, st: { until: -9, car: null, text: '', dirty: false, n: 0 } }, g8: null };   // Q18 R8: idle (z = 0, s = 1, no mesh) unless snap.r7.r8 exists
  const rnd = () => { J.seed = (Math.imul(J.seed, 1664525) + 1013904223) | 0; return ((J.seed >>> 8) & 0xffff) / 65536; };

  // ---------------------------------------------------------------- JuiceRig (4 reusable gesture slots per car)
  function rigOf(id) {
    let g = J.rigs[id];
    if (!g) { g = J.rigs[id] = { slots: [], flashUntil: -9, sym: -1 }; for (let k = 0; k < 4; k++) g.slots.push({ t0: -9, dur: 0, pitch: 0, roll: 0, yaw: 0, bounce: 0, freq: 0 }); }
    return g;
  }
  function gesture(id, dur, pitchDeg, rollDeg, yawDeg, bounce, freq) {
    const g = rigOf(id), k = J.reduce ? 0.5 : 1; let s = g.slots[0];
    for (const x of g.slots) if (x.t0 + x.dur < s.t0 + s.dur) s = x;   // reuse the slot that ends first
    s.t0 = J.clock; s.dur = dur; s.freq = freq || 0;
    s.pitch = clamp(pitchDeg, -CFG.pitchMaxDeg, CFG.pitchMaxDeg) * RAD * k; s.roll = clamp(rollDeg, -CFG.rollMaxDeg, CFG.rollMaxDeg) * RAD * k;
    s.yaw = clamp(yawDeg, -CFG.yawMaxDeg, CFG.yawMaxDeg) * RAD * k; s.bounce = clamp(bounce, -CFG.bounceMax, CFG.bounceMax) * k;
  }
  /* Called by render3d.updateCars for every car, after the native roll / pitch. Writes only o.body (visual child). */
  function rig(o, c) {
    const g = J.rigs[c.id];
    let p = 0, r = 0, y = 0, b = 0;
    if (g) for (const s of g.slots) {
      const u = (J.clock - s.t0) / s.dur; if (!(u >= 0 && u < 1)) continue;
      const env = Math.sin(Math.PI * Math.min(1, u * 1.6)) * (1 - u) * 1.9, w = s.freq ? Math.cos(2 * Math.PI * s.freq * u * s.dur) : 1;   // fast attack, decaying tail
      p += s.pitch * env; r += s.roll * env * w; y += s.yaw * env * w; b += s.bounce * env * Math.abs(w);
    }
    o.body.rotation.x = o.roll + clamp(r, -CFG.rollMaxDeg * RAD, CFG.rollMaxDeg * RAD);
    o.body.rotation.y = o.pitch + clamp(p, -CFG.pitchMaxDeg * RAD, CFG.pitchMaxDeg * RAD);
    o.body.rotation.z = clamp(y, -CFG.yawMaxDeg * RAD, CFG.yawMaxDeg * RAD);
    o.body.position.z = clamp(b, 0, CFG.bounceMax);
    if (g && J.clock < g.flashUntil && o.lamps) { o.lightMat.color.setHex(0xff5a3c); for (const l of o.lamps) l.scale.set(1, 2.3, 2.2); }
  }
  function cam() { return J.cam; }

  // ---------------------------------------------------------------- events -> scenes
  function symbol(id, kind, dur) { const g = rigOf(id); g.symKind = kind; g.symUntil = J.clock + dur; }
  function onEvent(e, R, ctx) {
    const P = R.playerId, sg = R.sg || 1;
    switch (e.type) {
      case 'q18r7_peak':   // sweet-spot start: nod + tail-light flash on the same frame the sim reports the peak
        gesture(e.car, 0.45, e.tele === 'early' ? 11 : 6, 0, 0, 0.02, 0); rigOf(e.car).flashUntil = J.clock + 0.38; if (e.tele === 'late') puff(e.car, 6); break;
      case 'q18r7_commit': if (P) gesture(P, 0.5, -5, (e.route === 'divebomb' || e.route === 'block' ? 1 : -1) * sg * 7, 0, 0.02, 0); break;
      // R9.5 (R.r9): the exit burst also gets a controlled power-on slip pose (tail steps out a few degrees, oscillates once)
      case 'q18r7_pulse': if (e.started && P) { gesture(P, 0.6, -7, 0, 0, 0.03, 0); if (R.r8 && R.r8.r9) gesture(P, 0.9, -3, 0, -sg * 7, 0, 1.6); J.speedUntil = J.clock + 1.1; sfx('blowoff', ctx); } break;
      case 'q18r8_sling': if (R.r8 && R.r8.r9 && P) gesture(P, 0.7, -6, 0, 0, 0.02, 0); break;
      case 'q18r7_feint': if (P) gesture(P, 0.5, 8, 0, 0, 0.02, 0); sfx('blowoff', ctx); banner('feint'); break;
      case 'q18r7_ai_move': if (e.move === 'dive' || e.move === 'feint') { gesture(e.car, 0.5, -4, sg * 6, sg * 5, 0.02, 0); say(R, e.car, null); } break;
      case 'q18r7_punish': gesture(e.victimId, 1.1, 10, 0, -sg * CFG.yawMaxDeg, 0.03, 2.4); puff(e.victimId, 14); symbol(e.victimId, 0, 1.4); sfx('screech', ctx); break;
      case 'q18r7_fluster': symbol(e.victimId, 1, 1.2); gesture(e.victimId, 0.7, 0, 0, 9, 0, 3); break;
      case 'q18r7_outplay': {
        const v = e.victimId, sc = e.scene; banner(sc); critical(sg, R); sfx('whoosh', ctx); duck(ctx);
        if (sc === 'ankle_breaker') { gesture(v, 0.95, 8, 0, CFG.yawMaxDeg, 0.02, 2.6); symbol(v, 1, 1.5); if (P) gesture(P, 0.6, -4, -sg * 9, 0, 0.03, 0); }
        else if (sc === 'cheeky_dive') { gesture(v, 0.7, CFG.pitchMaxDeg, 0, -sg * 12, 0.03, 0); symbol(v, 0, 1.3); if (P) gesture(P, 0.6, -6, sg * 9, 0, 0.03, 0); }
        else if (sc === 'door_slam') { gesture(v, 0.6, CFG.pitchMaxDeg, 0, 0, 0.05, 0); puff(v, 8); symbol(v, 0, 1.3); if (P) gesture(P, 0.6, 0, 0, 6, 0, 2.5); }
        else if (sc === 'ole_matador') { gesture(v, 1.1, CFG.pitchMaxDeg, 0, -sg * CFG.yawMaxDeg, 0.03, 2.2); puff(v, 16); symbol(v, 0, 1.5); if (P) gesture(P, 0.7, 0, -sg * 10, 0, 0.02, 0); }
        else if (sc === 'nice_try') { gesture(v, 0.7, 0, 0, 8, 0, 3); symbol(v, 1, 1.2); }
        else if (sc === 'big_sweep') { if (P) gesture(P, 0.6, 0, -sg * 9, 0, 0.02, 0); }
        say(R, null, 'me_good'); break;
      }
      case 'q18r7_result':
        if (e.kind === 'attack') { if (e.success) { sfx('pop', ctx); J.speedUntil = J.clock + 0.6; } else if (!e.critical && e.end !== 'feint') say(R, null, 'me_bad'); }
        else if (e.outcome === 'held' && !e.noPress) say(R, null, 'me_def');
        break;
      case 'q18r7_window': if (e.kind !== 'attack') say(R, e.targetId, null); if (R.r8 && R.r8.r10) { sfx('lock', ctx); J.callT = J.clock; } break;   // R10: radar-lock call
      case 'q18r10_apex_open': if (R.r8 && R.r8.r10) sfx('tick', ctx); break;
      case 'q18r10_apex_hit': if (R.r8 && R.r8.r10 && P) { gesture(P, 0.7, -8, 0, -sg * 5, 0.03, 1.4); J.speedUntil = J.clock + 1.0; sfx('blowoff', ctx); } break;
    }
    if (R.r8) on8(e, R, ctx);   // R8 GATE: extra scene juice only with snap.r7.r8
  }
  // Q18 R8: named-scene micro stamps, sweet-commit sweep / clack / FOV pulse, front-wheel lock-up smoke + backfire sparks
  const STAMP8 = Object.freeze({ ankle_breaker: '⚡晃断脚踝', cheeky_dive: '💨借过啦您', door_slam: '🚪吃闭门羹', ole_matador: '🐂斗牛抽椅', nice_try: '🤷想多啦你', big_sweep: '🌀外线硬吃', feint: '🎭虚晃一枪' });
  function stamp8(car, text) { if (!car || !text) return; const S = J.r8.st; S.car = car; S.text = text; S.until = J.clock + 0.85; S.dirty = true; S.n++; }
  function lockup8(id, n, sparks) { if (!id) return; const g = rigOf(id); g.puff8 = (g.puff8 || 0) + n; g.spark8 = (g.spark8 || 0) + sparks; }
  function on8(e, R, ctx) {
    const Z = J.r8;
    switch (e.type) {
      case 'q18r7_commit': Z.cRoute = e.route || null; break;
      case 'q18r7_judge': if (e.sweet) { Z.sw0 = J.clock; Z.swRoute = e.route || Z.cRoute; sfx('clack', ctx); if (!J.reduce && J.cam.t0 !== J.clock) { J.cam.t0 = J.clock; J.cam.side = 0; } } break;   // FOV micro-pulse only (no yaw)
      case 'q18r7_outplay': stamp8(e.victimId, STAMP8[e.scene]); break;
      case 'q18r8_blocked': stamp8(e.car, STAMP8.door_slam); lockup8(e.car, 14, 6); gesture(e.car, 0.6, 3, 0, 9, 0, 4); sfx('pop', ctx); break;
      case 'q18r8_ole_exit': stamp8(e.car, STAMP8.ole_matador); break;
      case 'q18r7_punish': lockup8(e.victimId, 12, 6); gesture(e.victimId, 0.5, 0, 0, 7, 0, 5); break;
    }
  }
  /* Q18 R12 presentation (snap.r11.r12 only): edges of the read-only view counters -> native smoke / sparks / sfx. */
  function r12Frame(snap, R, ctx, dt) {
    const V = snap.r11, Z = J.r12 || (J.r12 = {}), id = R.playerId; if (!id) return;
    if (Z.t == null || snap.t < Z.t - 0.5) { Z.lockN = V.lockN; Z.clearN = V.clearN; Z.peekN = V.peekN; Z.pulseN = V.pulseN; Z.denyN = V.denyN; Z.holdN = V.holdN || 0; Z.cancelN = V.cancelN || 0; Z.naN = V.naN || 0; Z.aero = V.aero; Z.scr = -9; Z.marks = {}; }
    Z.t = snap.t;
    if (V.lockN > Z.lockN) { lockup8(id, 18, 3); sfx('screech', ctx); }
    const n12 = V.lock12 === 'new';   // EXP-07A: smoke / squeal proportional to the overload; soft rising ticks for the early risk cue
    if (n12) {
      if (V.ol > 0.05 && dt > 0) { const g = rigOf(id); g.puff = (g.puff || 0) + dt * (4 + 22 * V.ol); if (V.ol > 0.55) g.puff8 = (g.puff8 || 0) + dt * 18 * (V.ol - 0.55) / 0.45;
        if (J.clock - Z.scr > 1.1 - 0.6 * V.ol) { Z.scr = J.clock; sfx('screech', ctx); } }
      if ((V.risk || 0) > (Z.risk || 0) && V.risk <= 2) sfx(V.risk === 1 ? 'risk1' : 'risk2', ctx);
      Z.risk = V.risk || 0;
    }
    else if (V.lock > 0 && dt > 0) { const g = rigOf(id); g.puff8 = (g.puff8 || 0) + dt * 26; }
    else if (V.screech > 0.15 && dt > 0) { const g = rigOf(id); if (Math.sin(J.clock * 19) > 0) g.puff = (g.puff || 0) + dt * 14; if (J.clock - Z.scr > 0.75) { Z.scr = J.clock; sfx('screech', ctx); } }
    if (dt > 0) for (const a of V.aiLock || []) { const g = rigOf(a); g.puff8 = (g.puff8 || 0) + dt * 24; }   // a rival with locked fronts keeps smoking
    if (V.pulseN > Z.pulseN) { sfx('blowoff', ctx); gesture(id, 0.6, -0.8, 0, 0, 0, 0); }   // EXP-05：按 E 不再翘车头（原 -6° 俯仰 + 0.03 弹跳，峰值约 -7.9°）；只留约 -1° 的轻微后坐 + 吹气音 / 速度线 / 尾焰
    if (V.pulse > 0) J.speedUntil = Math.max(J.speedUntil, J.clock + 0.15);
    const eFx = (kind, s) => { J.eFxN = (J.eFxN || 0) + 1; J.eFx = { kind, until: J.clock + s, n: J.eFxN }; };   // n alternates the CSS class so every tap restarts the animation
    if (V.denyN > Z.denyN) { sfx('deny', ctx); eFx('deny', 0.45); }   // R12.2: low-charge reject = short buzz + capsule shake (presentation only)
    if ((V.holdN || 0) > (Z.holdN || 0)) { sfx('tick', ctx); eFx('hold', 0.35); }   // R12.2: tap during the pulse = ignored; soft tick + capsule flash, pulse untouched
    if ((V.cancelN || 0) > (Z.cancelN || 0)) { sfx('cut', ctx); eFx('cut', 0.5); }   // ?e12=cancel: the pulse was ended by the second tap
    if ((V.naN || 0) > (Z.naN || 0)) eFx('na', 0.4);
    if (V.clearN > Z.clearN) sfx('clear', ctx);
    if (V.peekN > Z.peekN) peekCue(ctx, V.peekPan);
    if (V.aero >= 0.5 && Z.aero < 0.5) sfx('tick', ctx);
    for (const m of V.marks || []) if (!Z.marks[m]) { Z.marks[m] = true; symbol(m, 0, 1.5); }
    for (const m of Object.keys(Z.marks)) if ((V.marks || []).indexOf(m) < 0) delete Z.marks[m];
    Z.lockN = V.lockN; Z.clearN = V.clearN; Z.peekN = V.peekN; Z.pulseN = V.pulseN; Z.denyN = V.denyN; Z.holdN = V.holdN || 0; Z.cancelN = V.cancelN || 0; Z.naN = V.naN || 0; Z.aero = V.aero;
  }
  /* EXP-09 rear-end cue (presentation only; reads the snapshot, writes J.px only; never the run, the log or a car).
   * Car ahead in the same lane: bumper gap ds > 0 along the track (an overlapping / alongside car never counts - no side cue),
   * closing speed vc = player's along-track speed - lead's > vMin, TTC = ds / vc. Projected lateral offset at arrival
   * dl_pred = dl + dl' * min(TTC, tau) with the true lateral rates (v * sin(heading - track heading)): a real escape leaves the
   * corridor (width + margin) -> quiet; a key press that has not turned the car yet, understeer, or steering towards the car
   * keeps dl_pred inside -> the cue stays. Level k from TTC (amber at <= ttcOn, red at <= ttcRed), smoothed with hysteresis. */
  const PX = Object.freeze({ maxGap: 45, vMin: 2.0, ttcOn: 1.6, ttcRed: 0.7, ttcOff: 1.9, tau: 1.2, latS: 0.5, crossS: 0.3, margin: 0.22, upS: 0.06, downS: 0.22, holdS: 0.15 });
  function proxFrame(snap, R, ctx, dt) {
    const P = J.px || (J.px = { k: 0, id: null, raw: 0, offT: 0, red: false, redT: -9, ttc: null, dlp: null, n: 0 });
    const T = M2.tracks && M2.tracks[snap.track], me = snap.cars.find(c => c.isPlayer);
    let best = null, gone = false;   // gone: the latched car is now alongside / pulling away -> drop at once (no hold, fast fade)
    if (T && me && me.s != null && !me.pit && snap.phase === 'RUNNING') {
      const L = M2.CAR_BODY.length, Wd = M2.CAR_BODY.width + PX.margin, pm = T.poseAt(me.s), rp = wrap(me.th - pm.th), vps = me.v * Math.cos(rp), lps = me.v * Math.sin(rp);
      // measured relative lateral acceleration per car (presentation state; sampled only when the sim time advanced, smoothed 0.1 s)
      const LH = P.lh || (P.lh = {}), tS = snap.t != null ? snap.t : (snap.r7 && snap.r7.t) || 0;
      for (const o of snap.cars) { if (o === me || o.s == null) continue;
        const po = T.poseAt(o.s), d1 = o.v * Math.sin(wrap(o.th - po.th)) - lps, hs = LH[o.id], sg = o.lat - me.lat >= 0 ? 1 : -1;
        if (!hs || tS < hs.t - 0.5) LH[o.id] = { t: tS, dld: d1, a: 0, sg, tSg: tS };
        else if (tS > hs.t) { const dtS = tS - hs.t, ar = (d1 - hs.dld) / dtS; hs.a += (ar - hs.a) * Math.min(1, dtS / 0.1); hs.t = tS; hs.dld = d1; if (sg !== hs.sg) { hs.sg = sg; hs.tSg = tS; } } }   // tSg: when the car last crossed the lead's centre line
      for (const o of snap.cars) { if (o === me || o.pit || o.s == null) continue;
        let g = o.s - me.s; if (g > T.TOTAL / 2) g -= T.TOTAL; else if (g < -T.TOTAL / 2) g += T.TOTAL;
        const ds = g - L, latched = o.id === P.id;
        if (!(ds > 0) || ds > PX.maxGap) { if (latched) gone = true; continue; }   // alongside / behind: not a rear-end case (no side cue)
        const po = T.poseAt(o.s), ro = wrap(o.th - po.th), vc = vps - o.v * Math.cos(ro); if (!(vc > PX.vMin)) { if (latched && !(vc > 0)) gone = true; continue; }
        const ttc = ds / vc, dl = o.lat - me.lat, dld = o.v * Math.sin(ro) - lps, t0 = Math.min(ttc, PX.tau), t1 = t0 + 2 * L / vc;
        const latAt = t => dl + dld * PX.latS * (1 - Math.exp(-t / PX.latS)), dlp = latAt(t0), dl1 = latAt(t1);   // a lane change settles: the lateral rate fades (no straight-line overshoot past the lead)
        // projected corridor test over the window in which the bumpers would overlap: the projected lateral offset (monotonic in time)
        // must pass inside the corridor somewhere in [t0, t1]. A real escape leaves it before; turning in / not turning yet keeps it inside.
        const minAbs = dlp * dl1 <= 0 ? 0 : Math.min(Math.abs(dlp), Math.abs(dl1));
        // inside the lead's corridor now and closing: the projection alone may not clear it; it clears only on a real escape judged
        // from the actual relative motion (no key state): the car is already moving away from the lead's line, and with the
        // measured relative lateral deceleration it would still come to rest outside the corridor (a car being pulled back /
        // settling inside the corridor / crossing over stays on).
        const hs = LH[o.id], aL = hs ? hs.a : 0, away = dl * dld > 0;
        const dStop = !away ? dl : aL * dld < 0 ? dl - dld * dld / (2 * aL) : Infinity * Math.sign(dl);
        const escape = Math.abs(dl) < Wd && away && Math.abs(dStop) >= Wd && !(hs && tS - hs.tSg < PX.crossS);   // just swept across the lead's centre line: not an escape yet
        if (minAbs >= Wd && (Math.abs(dl) >= Wd || escape)) continue;
        const raw = clamp((PX.ttcOff - ttc) / (PX.ttcOff - PX.ttcRed), 0, 1);
        if (raw > 0 && (!best || ttc < best.ttc)) best = { id: o.id, ttc, raw, ds, vc, dl, dlp };
      } }
    const tgt = best ? best.raw : 0;
    if (best) { P.ttc = +best.ttc.toFixed(2); P.dlp = +best.dlp.toFixed(2); P.ds = +best.ds.toFixed(2); P.vc = +best.vc.toFixed(2); } else { P.ttc = P.dlp = P.ds = P.vc = null; }
    if (best && best.ttc <= PX.ttcOn) { P.offT = 0; P.id = best.id; }
    else if (P.k > 0) P.offT += dt;
    const keep = best && (best.ttc <= PX.ttcOn || (P.k > 0 && best.id === P.id));
    const want = keep ? tgt : (!gone && P.offT < PX.holdS && P.k > 0 ? P.k : 0);   // hysteresis: on at ttcOn, hold to ttcOff, 0.15 s grace (none when the car is gone)
    P.raw = tgt; P.k = dt > 0 ? P.k + (want - P.k) * (1 - Math.exp(-dt / (want > P.k || (gone && !keep) ? PX.upS : PX.downS))) : want; if (P.k < 0.02 && want === 0) { P.k = 0; P.id = null; }
    const red = P.k > 0.75; if (red && !P.red) P.n++; P.red = red;   // visual only: no sound (EXP-09 approved as a pure visual cue)
  }
  function wrap(a) { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; }
  /* On the road between the two cars (never over a car body): a translucent closing band from the player's nose to the lead's
   * rear bumper, arrows that run towards the lead (faster when worse), and a bright stop line just behind the lead's bumper.
   * amber -> red with the level; the band shortens as the gap closes, so the gap itself is what the player reads. */
  function proxStep3d(THREE, G, snap) {
    const P = J.px, CB = M2.CAR_BODY;
    if (!G.px) { const grp = new THREE.Group(), M = op => new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: op, depthWrite: false, depthTest: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -16 });   // above the asphalt (-2.5/-5) and the road overlays (-6/-12); cars still occlude it
      const band = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), M(0)); band.renderOrder = 7; grp.add(band);
      const s = new THREE.Shape(); s.moveTo(-0.13, -0.5); s.lineTo(0.12, 0); s.lineTo(-0.13, 0.5); s.lineTo(-0.02, 0.5); s.lineTo(0.23, 0); s.lineTo(-0.02, -0.5); s.closePath();   // '>' pointing along +x
      const cg = new THREE.ShapeGeometry(s), cm = M(0), chev = []; for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(cg, cm); m.renderOrder = 8; grp.add(m); chev.push(m); }
      const stop = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 1.15), M(0)); stop.renderOrder = 8; grp.add(stop);
      grp.visible = false; G.grp.add(grp); G.px = { grp, band, chev, cm, stop }; }
    const X = G.px, on = !!(P && P.k > 0.15 && P.id && M2.PROX12 !== false);   // below 0.15 nothing is drawn (no faint flash)
    X.grp.visible = on; if (!on) return;
    const me = snap.cars.find(c => c.isPlayer), o = snap.cars.find(c => c.id === P.id); if (!me || !o) { X.grp.visible = false; return; }
    const k = P.k, col = new THREE.Color(0xffb020).lerp(new THREE.Color(0xff2a1a), clamp((k - 0.4) / 0.4, 0, 1)), pulse = 0.82 + 0.18 * Math.sin(J.clock * (5 + 7 * k));
    const pose = c => { const x = c.bx != null ? c.bx : c.x, y = c.by != null ? c.by : c.y, th = c.bth != null ? c.bth : c.th; return { x, y, co: Math.cos(th), sn: Math.sin(th), th }; };
    const a = pose(me), b = pose(o), fwd = CB.length - CB.rear_overhang;   // origin = rear axle: nose at +1.25, rear bumper at -0.25
    const nx = a.x + a.co * (fwd + 0.1), ny = a.y + a.sn * (fwd + 0.1), tx = b.x - b.co * (CB.rear_overhang + 0.12), ty = b.y - b.sn * (CB.rear_overhang + 0.12);
    let dx = tx - nx, dy = ty - ny, len = Math.hypot(dx, dy); const th = len > 0.05 ? Math.atan2(dy, dx) : b.th, co = Math.cos(th), sn = Math.sin(th);
    const W = CB.width + 0.15;
    X.band.material.color.copy(col); X.band.material.opacity = (0.16 + 0.3 * k) * pulse; X.band.visible = len > 0.3;
    X.band.position.set(nx + dx / 2, ny + dy / 2, 0.05); X.band.rotation.set(0, 0, th); X.band.scale.set(Math.max(0.01, len), W, 1);
    X.cm.color.copy(col); X.cm.opacity = clamp(0.45 + 0.5 * k, 0, 0.95) * pulse;
    const ph = (J.clock * (0.8 + 2.2 * k)) % 1;
    for (let i = 0; i < X.chev.length; i++) { const m = X.chev[i], u = (i + ph) / X.chev.length, d = u * len; m.visible = len > 0.8 && d > 0.25 && d < len - 0.15;
      m.position.set(nx + co * d, ny + sn * d, 0.06); m.rotation.set(0, 0, th); m.scale.set(1.4, W * 0.82, 1); }
    X.stop.material.color.copy(col); X.stop.material.opacity = clamp(0.55 + 0.45 * k, 0, 1) * pulse;
    X.stop.position.set(tx, ty, 0.065); X.stop.rotation.set(0, 0, b.th);
  }
  function peekCue(ctx, pan) { const A = audioOf(ctx); if (!A) return; const ac = A.ctx, t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain(), p = ac.createStereoPanner ? ac.createStereoPanner() : null;
    o.type = 'triangle'; o.frequency.setValueAtTime(520, t); o.frequency.exponentialRampToValueAtTime(820, t + 0.5); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.08); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    o.connect(g); if (p) { p.pan.value = clamp(pan || 0, -1, 1) * 0.9; g.connect(p); p.connect(A.out); } else g.connect(A.out); o.start(t); o.stop(t + 0.75); A.n++; }
  function critical(sg, R) { if (J.reduce) return; J.cam.t0 = J.clock; J.cam.side = R.win && R.win.kind === 'melee' ? 0 : -sg; }
  function banner(scene) { J.banner.text = SCENE_NAME[scene] || null; J.banner.until = J.clock + CFG.bannerS; J.banner.dirty = true; }
  function say(R, carId, key) {
    if (J.clock < J.radio.until) return;
    const k = key || (carId && R.cars[carId] && R.cars[carId].pers) || null, list = k && RADIO[k]; if (!list) return;
    const i = (J.radio.idx[k] = ((J.radio.idx[k] == null ? -1 : J.radio.idx[k]) + 1) % list.length);
    J.radio.text = (carId && !key ? carId + ' ' : '') + list[i]; J.radio.until = J.clock + CFG.radioCoolS; J.radio.showUntil = J.clock + 4.5; J.radio.dirty = true;
  }

  // ---------------------------------------------------------------- frame (app.js, once per rendered frame, R7 on only)
  function frame(snap, dtWall, now, ctx) {
    const R = snap.r7; if (!R) return;
    if (J.reduce === null) J.reduce = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    J.on = true; J.lastWall = now;
    if (R.t < J.t - 0.5) reset();
    J.t = R.t; R.playerId = null; for (const c of snap.cars) if (c.isPlayer) { R.playerId = c.id; break; }
    const live = !!(ctx && ctx.live);
    if (live) J.clock += clamp(dtWall || 0, 0, 0.1);
    let n = 0;
    for (const e of R.events) {   // oldest first; each event handled once
      if (e.t < J.lastEvT) continue;
      if (e.t === J.lastEvT) { n++; if (n <= J.lastEvN) continue; } else { J.lastEvT = e.t; J.lastEvN = 0; n = 1; }
      J.lastEvN = n; onEvent(e, R, ctx);
    }
    if (snap.r11 && snap.r11.r12) r12Frame(snap, R, ctx, live ? clamp(dtWall || 0, 0, 0.1) : 0);
    if (snap.r11 && snap.r11.r12 && M2.PROX12 !== false) proxFrame(snap, R, ctx, live ? clamp(dtWall || 0, 0, 0.1) : 0); else if (J.px) J.px.k = 0;   // EXP-09 rear-end cue (?prox12=off -> never computed / drawn)
    const u = (J.clock - J.cam.t0) / CFG.fovS, uy = (J.clock - J.cam.t0) / CFG.camYawS;
    J.cam.fov = u >= 0 && u < 1 ? CFG.fovPunchDeg * Math.sin(Math.PI * u) : 0;
    J.cam.yaw = uy >= 0 && uy < 1 && !(R.win && R.win.kind === 'melee') ? J.cam.side * CFG.camYawDeg * RAD * Math.sin(Math.PI * uy) * (1 - uy) : 0;
    if (R.r8 || J.r8.on) r8Frame(R.r8 || null, snap, R, live ? clamp(dtWall || 0, 0, 0.1) : 0, ctx, live);   // R8 GATE: never reached without snap.r7.r8
    if (root.document) hud(snap, R, ctx, live);
  }
  function reset() { J.r8.z = J.r8.zv = 0; J.r8.s = 1; J.r8.ox = J.r8.oy = 0; J.r8.lock = null; J.rigs = {}; J.lastEvT = -1; J.lastEvN = 0; J.cam.t0 = -9; J.r8.sw0 = -9; J.r8.st.until = -9; J.speedUntil = -9; J.banner.until = -9; J.radio.until = -99; J.radio.showUntil = -9; if (J.px) { J.px.k = 0; J.px.id = null; J.px.offT = 0; J.px.red = false; } if (J.g3) clear3d(); }
  const active = () => J.on && (typeof performance === 'undefined' || performance.now() - J.lastWall < 600);

  // ---------------------------------------------------------------- pooled 3D effects
  const VS = 'attribute float aA; attribute float aS; uniform float uScale; varying float vA; void main(){ vA=aA; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=aS*uScale/max(0.1,-mv.z); gl_Position=projectionMatrix*mv; }';
  const FS = 'uniform vec3 uCol; varying float vA; void main(){ vec2 d=gl_PointCoord-0.5; float r=dot(d,d); if(r>0.25) discard; gl_FragColor=vec4(uCol, vA*(1.0-r*4.0)); }';
  function pool(THREE, n, col) {
    const geo = new THREE.BufferGeometry(), pos = new Float32Array(n * 3), aA = new Float32Array(n), aS = new Float32Array(n);
    for (let i = 0; i < n; i++) pos[i * 3 + 2] = -999;
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('aA', new THREE.BufferAttribute(aA, 1)); geo.setAttribute('aS', new THREE.BufferAttribute(aS, 1));
    const mat = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, uniforms: { uScale: { value: 600 }, uCol: { value: new THREE.Color(col) } }, transparent: true, depthWrite: false });
    const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.renderOrder = 9;
    return { pts, geo, mat, n, pos, aA, aS, vel: new Float32Array(n * 3), life: new Float32Array(n), max: new Float32Array(n), next: 0 };
  }
  function symTexture(THREE, kind) {
    const cv = root.document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d');
    if (kind === 0) { g.fillStyle = '#ffd21f'; g.beginPath(); g.arc(32, 32, 28, 0, 7); g.fill(); g.fillStyle = '#c21807'; g.font = 'bold 46px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('!', 32, 35); }
    else { g.fillStyle = '#6fd3ff'; g.beginPath(); g.moveTo(32, 6); g.bezierCurveTo(54, 34, 50, 58, 32, 58); g.bezierCurveTo(14, 58, 10, 34, 32, 6); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(25, 40, 5, 0, 7); g.fill(); }
    return new THREE.CanvasTexture(cv);
  }
  function build3d(THREE, scene) {
    const grp = new THREE.Group(), smoke = pool(THREE, CFG.smoke, 0xf2f4f6), dust = pool(THREE, CFG.dust, 0xb89a6a);
    const lg = new THREE.BufferGeometry(), lp = new Float32Array(CFG.lines * 6); for (let i = 0; i < lp.length; i++) lp[i] = i % 3 === 2 ? -999 : 0;
    lg.setAttribute('position', new THREE.BufferAttribute(lp, 3));
    const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false })); lines.frustumCulled = false; lines.renderOrder = 9;
    const tex = [symTexture(THREE, 0), symTexture(THREE, 1)], syms = [];
    for (let i = 0; i < CFG.symbols; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex[i % 2], transparent: true, depthTest: false, depthWrite: false })); s.visible = false; s.renderOrder = 11; grp.add(s); syms.push(s); }
    grp.add(smoke.pts); grp.add(dust.pts); grp.add(lines); scene.add(grp);
    const off = new Float32Array(CFG.lines * 3); for (let i = 0; i < off.length; i++) off[i] = rnd();
    for (const s of syms) s.frustumCulled = false;
    J.g3 = { warm: 4, grp, smoke, dust, lines, lp, off, tex, syms, wheels: (M2.CAR_BODY && M2.CAR_BODY.wheels) || [[0, 0.3], [0, -0.3], [0.95, 0.3], [0.95, -0.3]] };
  }
  function clear3d() { const G = J.g3; for (const p of [G.smoke, G.dust, G.spark]) { if (!p) continue; p.life.fill(0); p.aA.fill(0); for (let i = 0; i < p.n; i++) p.pos[i * 3 + 2] = -999; p.geo.attributes.position.needsUpdate = p.geo.attributes.aA.needsUpdate = true; } for (const s of G.syms) s.visible = false; }
  function emit(p, x, y, z, vx, vy, vz, life, size) {
    const i = p.next; p.next = (i + 1) % p.n;
    p.pos[i * 3] = x; p.pos[i * 3 + 1] = y; p.pos[i * 3 + 2] = z; p.vel[i * 3] = vx; p.vel[i * 3 + 1] = vy; p.vel[i * 3 + 2] = vz; p.life[i] = p.max[i] = life; p.aS[i] = size; p.aA[i] = 0.75;
  }
  function stepPool(p, dt) {
    for (let i = 0; i < p.n; i++) { if (!(p.life[i] > 0)) continue; p.life[i] -= dt;
      if (p.life[i] <= 0) { p.aA[i] = 0; p.pos[i * 3 + 2] = -999; continue; }
      p.pos[i * 3] += p.vel[i * 3] * dt; p.pos[i * 3 + 1] += p.vel[i * 3 + 1] * dt; p.pos[i * 3 + 2] += p.vel[i * 3 + 2] * dt; p.aS[i] += 1.6 * dt; p.aA[i] = 0.75 * p.life[i] / p.max[i]; }
    p.geo.attributes.position.needsUpdate = p.geo.attributes.aA.needsUpdate = p.geo.attributes.aS.needsUpdate = true;
  }
  function puff(id, n) { rigOf(id).puff = (rigOf(id).puff || 0) + n; }
  /* Called by render3d.draw once per frame (R7 on only). cars = render3d's car objects, same order as snap.cars. */
  function step3d(THREE, scene, snap, cars, dt, pose, bufH) {
    if (!J.g3) build3d(THREE, scene);
    const G = J.g3, R = snap.r7, L8 = R.r8 && R.r8.lock ? R.r8.lock : null;   // R8 GATE: L8 = null without snap.r7.r8
    G.smoke.mat.uniforms.uScale.value = G.dust.mat.uniforms.uScale.value = bufH / (2 * Math.tan((pose.fov_v_deg || 38) * RAD / 2));
    if (R.r8 || J.g8) r8Step3d(THREE, scene, R.r8 || null, dt);   // R8 GATE: ground ribbons / rival shadow / incoming cone
    if (R.r8 && !G.spark) { G.spark = pool(THREE, 32, 0xff8a1c); G.grp.add(G.spark.pts); }   // R8 GATE: small orange backfire pool, allocated once
    if (G.spark) G.spark.mat.uniforms.uScale.value = G.smoke.mat.uniforms.uScale.value;
    let si = 0, li = 0;
    for (let i = 0; i < snap.cars.length; i++) {
      const c = snap.cars[i], rc = R.cars[c.id], g = J.rigs[c.id]; if (!rc) continue;
      const x = c.bx != null ? c.bx : c.x, y = c.by != null ? c.by : c.y, th = c.bth != null ? c.bth : c.th, co = Math.cos(th), sn = Math.sin(th);
      let n = g && g.puff ? Math.min(4, g.puff) : 0; if (g && g.puff) g.puff -= n;
      if (dt > 0 && (rc.punish || (rc.slip > 0.03 && rc.brake)) && rnd() < 0.6) n += 1;
      if (L8 && dt > 0 && (c.isPlayer || c.id === L8.withId) && Math.abs(c.aLat || 0) > 5 && c.v > 4 && rnd() < dt * 9) n += 1;   // R8 GATE (L8): wheel-to-wheel in a corner -> a little tyre smoke
      for (let k = 0; k < n; k++) { const w = G.wheels[2 + (k & 1)], wx = x + co * w[0] - sn * w[1], wy = y + sn * w[0] + co * w[1];
        emit(G.smoke, wx, wy, 0.15, -co * (1 + rnd() * 1.5) + (rnd() - 0.5), -sn * (1 + rnd() * 1.5) + (rnd() - 0.5), 0.7 + rnd() * 0.8, 0.7 + rnd() * 0.5, 0.5 + rnd() * 0.4); J.emitted.smoke++; }
      if (R.r8 && G.spark && dt > 0 && g && (g.puff8 > 0 || g.spark8 > 0)) {   // R8 GATE: heavy white lock-up smoke from the FRONT wheels (CAR_BODY.wheels[2,3], x = 0.95) + backfire sparks
        const m = Math.min(5, g.puff8 || 0), q = Math.min(3, g.spark8 || 0); g.puff8 = (g.puff8 || 0) - m; g.spark8 = (g.spark8 || 0) - q;
        for (let k = 0; k < m; k++) { const w = G.wheels[2 + (k & 1)], wx = x + co * w[0] - sn * w[1], wy = y + sn * w[0] + co * w[1];
          emit(G.smoke, wx, wy, 0.18, co * (0.3 + rnd()) + (rnd() - 0.5) * 1.4, sn * (0.3 + rnd()) + (rnd() - 0.5) * 1.4, 0.9 + rnd() * 0.9, 1.2 + rnd() * 0.7, 0.9 + rnd() * 0.6); J.emitted.smoke++; }
        for (let k = 0; k < q; k++) { const ex = x - co * 0.35, ey = y - sn * 0.35;
          emit(G.spark, ex, ey, 0.3, -co * (3 + rnd() * 3) + (rnd() - 0.5) * 2, -sn * (3 + rnd() * 3) + (rnd() - 0.5) * 2, 0.6 + rnd() * 1.2, 0.22 + rnd() * 0.18, 0.22 + rnd() * 0.12); }
      }
      if (c.isPlayer && snap.r11 && snap.r11.r12 && dt > 0) { const V = snap.r11;   // Q18 R12: golden kerb / wheel-to-wheel sparks
        if (!G.gold) { G.gold = pool(THREE, 120, 0xffd23a); G.grp.add(G.gold.pts); }
        if (V.hook && c.v > 5) { const sd = V.u >= 0 ? 1 : -1; for (let k = 0; k < 3; k++) { const w = G.wheels[k & 1 ? 2 : 0], ly = sd * (Math.abs(w[1]) + 0.08), wx = x + co * w[0] - sn * ly, wy = y + sn * w[0] + co * ly;
          emit(G.gold, wx, wy, 0.06, -co * (2 + rnd() * 5) - sn * sd * rnd() * 1.5, -sn * (2 + rnd() * 5) + co * sd * rnd() * 1.5, 0.4 + rnd() * 1.6, 0.16 + rnd() * 0.22, 0.2 + rnd() * 0.14); } }
        for (const a of V.arcs || []) { if (a.k !== 'r') continue; let o = null; for (const q of snap.cars) if (q.id === a.id) { o = q; break; } if (!o) continue;
          const dx = o.x - x, dy = o.y - y, l = -dx * sn + dy * co, fwd = dx * co + dy * sn; if (Math.abs(l) > 1.3 || rnd() > dt * 55) continue;
          const mx = x + co * (0.5 + fwd / 2) - sn * l / 2, my = y + sn * (0.5 + fwd / 2) + co * l / 2; for (let k = 0; k < 2; k++) emit(G.gold, mx + (rnd() - 0.5) * 0.5, my + (rnd() - 0.5) * 0.5, 0.2, -co * (2 + rnd() * 5) + (rnd() - 0.5) * 2, -sn * (2 + rnd() * 5) + (rnd() - 0.5) * 2, 0.6 + rnd() * 1.6, 0.18 + rnd() * 0.2, 0.2 + rnd() * 0.14); } }
      if (dt > 0 && ((c.out || 0) > 0 || (c.kerb || 0) > 0) && c.v > 3 && rnd() < 0.5) { emit(G.dust, x - co * 0.3 + (rnd() - 0.5) * 0.6, y - sn * 0.3 + (rnd() - 0.5) * 0.6, 0.1, -co * 2 + (rnd() - 0.5), -sn * 2 + (rnd() - 0.5), 0.5 + rnd() * 0.6, 0.6 + rnd() * 0.4, 0.45); J.emitted.dust++; }
      if (g && J.clock < (g.symUntil || -9) && si < G.syms.length) { const s = G.syms[si++], u = 1 - (g.symUntil - J.clock) / 1.5;
        if (s.material.map !== G.tex[g.symKind]) s.material.map = G.tex[g.symKind];
        s.visible = true; s.position.set(x, y, 1.25 + 0.25 * Math.sin(u * 9)); const k = 0.55 + 0.18 * Math.sin(u * 22); s.scale.set(k, k, 1); s.material.opacity = clamp(2.5 * (1 - u), 0, 1); J.emitted.symbols++; }
      if (c.isPlayer && J.clock < J.speedUntil) for (; li < CFG.lines; li++) { const o3 = li * 3, ph = (G.off[o3] + J.clock * 2.2) % 1, lx = 3.5 - ph * 9, ly = (G.off[o3 + 1] - 0.5) * 5.5, lz = 0.25 + G.off[o3 + 2] * 1.3, len = 0.8 + G.off[o3] * 1.4, a = li * 6;
        G.lp[a] = x + co * lx - sn * ly; G.lp[a + 1] = y + sn * lx + co * ly; G.lp[a + 2] = lz; G.lp[a + 3] = x + co * (lx - len) - sn * ly; G.lp[a + 4] = y + sn * (lx - len) + co * ly; G.lp[a + 5] = lz; J.emitted.lines++; }
    }
    for (; si < G.syms.length; si++) G.syms[si].visible = false;
    // Pre-warm: draw one invisible sprite per symbol texture during the first frames, so the two textures and the shared
    // sprite geometry are uploaded up front instead of the first time a symbol appears mid-race.
    if (G.warm > 0) { G.warm--; for (let k = 0; k < 2; k++) { const s = G.syms[G.syms.length - 1 - k]; s.material.map = G.tex[k]; s.material.opacity = 0; s.scale.set(0.01, 0.01, 1); s.position.set(pose.tx, pose.ty, 0.5); s.visible = true; } }
    for (; li < CFG.lines; li++) { G.lp[li * 6 + 2] = G.lp[li * 6 + 5] = -999; }
    G.lines.geometry.attributes.position.needsUpdate = true;
    if (snap.r11 && snap.r11.r12 && (J.px || G.px)) proxStep3d(THREE, G, snap);   // EXP-09
    stepPool(G.smoke, dt); stepPool(G.dust, dt); if (G.spark) stepPool(G.spark, dt); if (G.gold) { G.gold.mat.uniforms.uScale.value = G.smoke.mat.uniforms.uScale.value; stepPool(G.gold, dt); }
  }

  // ---------------------------------------------------------------- Q18 R8 (everything below runs only when snap.r7.r8 exists)
  const R8 = Object.freeze({ step: 0.25, maxPts: 360, maxCtl: 160, hw: 0.26, hwChosen: 0.35, stubM: 5, fadeIn: 1.5, fadeOut: 4, zoomK: 0.18, lookK: 0.6, wIn: 9.5, wOut: 5.3,
    col: { divebomb: 0x35e6ff, switchback: 0xffb02e, sweep: 0xc9b8ff, block: 0xff5a3c, yield: 0xffb02e, hold: 0xe8eef5 }, off: 0x8a1f1f, shadow: 0x0b0f18, cone: 0xff4b2b });
  const R9COL = Object.freeze({ divebomb: 0x22f0ff, switchback: 0xffa31a, sweep: 0x2f62ff });
  const R9W = Object.freeze({ sweep: 2.0, divebomb: 1.3, switchback: 0.95 });   // half-width multipliers: sweep widest (under), switchback narrowest (on top)
  const r8Active = () => J.r8.on && active();
  /* Per frame (app.js -> frame). Zoom state is a critically damped spring on the presentation clock; it is only READ by render3d. */
  function r8Frame(r8, snap, R, dt, ctx, live) {
    const Z = J.r8, on = !!r8; Z.on = on; J.drive11 = !!(snap && snap.r11 && snap.r11.mode === 'drive');
    if (root.document && Z.cls !== on) { Z.cls = on; const s = root.document.getElementById('stage'); if (s) s.classList.toggle('r8-clean', on); }
    if (!on) { Z.z = Z.zv = 0; Z.s = 1; Z.ox = Z.oy = 0; Z.lock = null; return; }
    const cam = ctx && ctx.cam, P = cam && cam.pose, pitch = P ? Math.atan2(P.pz - (P.tz || 0), Math.hypot(P.px - P.tx, P.py - P.ty)) : 0;
    const top = !!(ctx && ctx.use3d && P && P.mode !== 'overview' && !cam.lowOn && pitch > 0.6);   // top-down broadcast camera only (pose has no pitch field: derived from the eye / target)
    const call10 = r8.r10 && r8.r10.winAge != null && r8.r10.winAge < 1.2 ? 0.55 : 0;   // R10: pre-zoom on a window call
    const D = r8.duel || null, zt = D && top ? Math.max(clamp(+D.zoom || 0, 0, 1), call10) * (J.reduce ? 0.5 : 1) : 0;
    if (dt > 0) { const w = zt > Z.z ? R8.wIn : R8.wOut, x = Z.z - zt, n = (Z.zv + w * x) * dt, e = Math.exp(-w * dt); Z.z = clamp(zt + (x + n) * e, 0, 1); Z.zv = (Z.zv - w * n) * e; }   // exact critically damped step: no bounce
    let me = null; for (const c of snap.cars) if (c.isPlayer) { me = c; break; }
    if (D && me && Number.isFinite(D.cx) && Number.isFinite(D.cy)) { const vx = D.cx - me.x, vy = D.cy - me.y, k = Z.z < 0.002 ? 1 : 1 - Math.exp(-dt / 0.25); Z.dx += (vx - Z.dx) * k; Z.dy += (vy - Z.dy) * k; }
    if (Z.z < 1e-4 && zt === 0) { Z.z = Z.zv = 0; Z.s = 1; Z.ox = Z.oy = 0; } else { Z.s = 1 / (1 + R8.zoomK * Z.z); Z.ox = R8.lookK * Z.z * Z.dx; Z.oy = R8.lookK * Z.z * Z.dy; }
    const lk = r8.lock ? r8.lock.withId : null;
    if (live && lk && Z.lock !== lk && J.clock - Z.whooshT > 2.5) { Z.whooshT = J.clock; sfx('whoosh', ctx); }   // side-by-side starts
    Z.lock = lk;
    if (live && r8.sweet && !J.reduce) { const id = (r8.rivalShadow && r8.rivalShadow.id) || (D && D.withId) || (R.win && R.win.targetId) || R.targetId;   // rival brake lamps flash with the ribbons (~8 Hz)
      if (id && Math.sin(2 * Math.PI * 8 * J.clock) > 0) rigOf(id).flashUntil = J.clock + 0.04; }
  }
  /* Render-camera overlay (read by render3d.draw): move the camera along its own view axis by s and shift the look-at by (ox, oy). */
  function zoom() { const Z = J.r8; return Z.on && (Z.s !== 1 || Z.ox !== 0 || Z.oy !== 0) ? Z : null; }
  /* Same projection the render camera uses with the R8 overlay: the overlay is a pure translation of the camera, so shift the world point instead. */
  function project8(cam, x, y, z) {
    const Z = J.r8, P = cam.pose; if (!(Z.on && P) || (Z.s === 1 && Z.ox === 0 && Z.oy === 0)) return cam.project(x, y, z);
    const k = Z.s - 1; return cam.project(x - Z.ox - (P.px - P.tx) * k, y - Z.oy - (P.py - P.ty) * k, (z || 0) - (P.pz - (P.tz || 0)) * k);
  }
  const VS8 = 'attribute vec4 aC; attribute vec3 aP; varying vec4 vC; varying vec3 vP; void main(){ vC=aC; vP=aP; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }';
  const FS8 = 'uniform float uT; uniform float uB; uniform float uW; varying vec4 vC; varying vec3 vP; void main(){ float v=abs(vP.x), s=vP.y, m=vP.z; float a=vC.a*(1.0-smoothstep(0.30,1.0,v)); vec3 col=vC.rgb;' +
    'if(m<0.5){ float st=pow(0.5+0.5*sin((s-uT*9.0)*0.9),6.0), core=1.0-smoothstep(0.0,0.5,v); col=mix(col,vec3(1.0),clamp(0.22*core+0.6*st*core+0.5*uB,0.0,0.95)); a*=(0.6+0.4*st)*(1.0+0.9*uB);' +   // ribbon: soft edge + flowing streak; uB = sweet-zone flash
    ' if(m>0.2&&uW>=0.0){ float d=s-uW, w=exp(-d*d*0.5)*(1.0-0.6*v); col=mix(col,vec3(1.0,0.93,0.62),clamp(1.3*w,0.0,1.0)); a=max(a,clamp(1.2*w,0.0,1.0)*vC.a); } }' +   // sweet commit: gold-white band sweeping along the chosen ribbon (s = uW metres)
    'else if(m>3.5){ float st=0.5+0.5*sin((s-uT*9.0)*0.9), hz=step(0.5,fract(s*0.9+v*0.45)), pul=0.6+0.4*sin(uT*12.0), ed=smoothstep(0.30,0.62,v);' +   // R9 blocked ribbon: full length, red/black pulsing hazard edges
    ' col=mix(col,mix(vec3(0.06,0.0,0.0),vec3(1.0,0.10,0.06),hz),ed*pul); a=vC.a*(1.0-smoothstep(0.86,1.0,v))*(0.8+0.2*st); }' +
    'else if(m<1.5){ float f=fract(s*1.25+v*0.35); a*=smoothstep(0.40,0.50,f)*(1.0-smoothstep(0.90,1.0,f)); }' +   // disabled stub: slanted dashes
    'else if(m>2.5){ float st=0.5+0.5*sin((s-uT*14.0)*2.2); a*=0.7+0.3*st; col=mix(col,vec3(1.0,0.86,0.6),0.3*st*(1.0-v)); }' +   // incoming cone: streaks run from the attacker to the flank
    'gl_FragColor=vec4(col,clamp(a,0.0,1.0)); }';
  function strip8(THREE, mat, n, order) {
    const g = new THREE.BufferGeometry(), pos = new Float32Array(n * 6), aC = new Float32Array(n * 8), aP = new Float32Array(n * 6), idx = new Uint16Array((n - 1) * 6);
    for (let i = 0; i < n - 1; i++) { const a = i * 2, o = i * 6; idx[o] = a; idx[o + 1] = a + 1; idx[o + 2] = a + 2; idx[o + 3] = a + 1; idx[o + 4] = a + 3; idx[o + 5] = a + 2; }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aC', new THREE.BufferAttribute(aC, 4)); g.setAttribute('aP', new THREE.BufferAttribute(aP, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.setDrawRange(0, 0);
    const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = order; mesh.visible = false;
    return { mesh, g, pos, aC, aP, n, shown: 0 };
  }
  function build8(THREE, scene) {
    const mat = new THREE.ShaderMaterial({ vertexShader: VS8, fragmentShader: FS8, uniforms: { uT: { value: 0 }, uB: { value: 0 }, uW: { value: -1 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const grp = new THREE.Group(), G = { grp, mat, rib: [], shadow: strip8(THREE, mat, 240, 2), cone: strip8(THREE, mat, 16, 3),
      cx: new Float32Array(R8.maxCtl), cy: new Float32Array(R8.maxCtl), sx: new Float32Array(R8.maxPts), sy: new Float32Array(R8.maxPts), ss: new Float32Array(R8.maxPts), len: 0, shownRib: 0 };
    for (let k = 0; k < 3; k++) G.rib.push(strip8(THREE, mat, R8.maxPts, 3));
    for (const s of [G.shadow, G.cone].concat(G.rib)) grp.add(s.mesh);
    scene.add(grp); J.g8 = G;
  }
  /* pts ([[x,y],...], ~0.8 m apart) -> G.sx/G.sy/G.ss at R8.step spacing: light 1-2-1 smoothing of the control points (rounds any kink),
   * centripetal Catmull-Rom through them, then arc-length resampling. No allocation. Returns the sample count. */
  function resample8(G, pts, maxLen) {
    const cx = G.cx, cy = G.cy; let m = 0;
    for (let i = 0; i < pts.length && m < R8.maxCtl; i++) { const p = pts[i]; if (!p) continue; const x = +p[0], y = +p[1]; if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (m && Math.hypot(x - cx[m - 1], y - cy[m - 1]) < 0.05) continue; cx[m] = x; cy[m] = y; m++; }
    if (m < 2) return 0;
    for (let pass = 0; pass < 2; pass++) { let px = cx[0], py = cy[0]; for (let i = 1; i < m - 1; i++) { const x = cx[i], y = cy[i]; cx[i] = 0.25 * px + 0.5 * x + 0.25 * cx[i + 1]; cy[i] = 0.25 * py + 0.5 * y + 0.25 * cy[i + 1]; px = x; py = y; } }
    const sx = G.sx, sy = G.sy, ss = G.ss, N = R8.maxPts, h = R8.step; let n = 0, acc = 0, next = h, lx = cx[0], ly = cy[0];
    sx[0] = lx; sy[0] = ly; ss[0] = 0; n = 1;
    for (let i = 0; i < m - 1 && n < N && acc < maxLen; i++) {
      const x1 = cx[i], y1 = cy[i], x2 = cx[i + 1], y2 = cy[i + 1], x0 = i > 0 ? cx[i - 1] : 2 * x1 - x2, y0 = i > 0 ? cy[i - 1] : 2 * y1 - y2, x3 = i + 2 < m ? cx[i + 2] : 2 * x2 - x1, y3 = i + 2 < m ? cy[i + 2] : 2 * y2 - y1;
      const t1 = Math.sqrt(Math.max(1e-4, Math.hypot(x1 - x0, y1 - y0))), d12 = Math.hypot(x2 - x1, y2 - y1), t2 = t1 + Math.sqrt(Math.max(1e-4, d12)), t3 = t2 + Math.sqrt(Math.max(1e-4, Math.hypot(x3 - x2, y3 - y2)));
      const K = Math.max(2, Math.min(14, Math.ceil(d12 / 0.1)));
      for (let j = 1; j <= K && n < N; j++) {
        const t = t1 + (t2 - t1) * j / K, a1 = (t1 - t) / t1, b1 = t / t1, a2 = (t2 - t) / (t2 - t1), b2 = (t - t1) / (t2 - t1), a3 = (t3 - t) / (t3 - t2), b3 = (t - t2) / (t3 - t2);
        const A1x = a1 * x0 + b1 * x1, A1y = a1 * y0 + b1 * y1, A2x = a2 * x1 + b2 * x2, A2y = a2 * y1 + b2 * y2, A3x = a3 * x2 + b3 * x3, A3y = a3 * y2 + b3 * y3;
        const c1 = (t2 - t) / t2, e1 = t / t2, c2 = (t3 - t) / (t3 - t1), e2 = (t - t1) / (t3 - t1), B1x = c1 * A1x + e1 * A2x, B1y = c1 * A1y + e1 * A2y, B2x = c2 * A2x + e2 * A3x, B2y = c2 * A2y + e2 * A3y;
        const X = a2 * B1x + b2 * B2x, Y = a2 * B1y + b2 * B2y, d = Math.hypot(X - lx, Y - ly);
        while (d > 0 && acc + d >= next && n < N && next <= maxLen) { const u = (next - acc) / d; sx[n] = lx + (X - lx) * u; sy[n] = ly + (Y - ly) * u; ss[n] = next; n++; next += h; }
        acc += d; lx = X; ly = Y;
      }
    }
    if (n < N && acc <= maxLen && acc - ss[n - 1] > 0.06) { sx[n] = lx; sy[n] = ly; ss[n] = acc; n++; }
    G.len = ss[n - 1];
    return n;
  }
  /* Writes n samples (G.sx/sy/ss, or the cone's own) into a pre-allocated strip. hw0 -> hw1 = half width at start / end, mode = shader branch. */
  function write8(S, G, n, hw0, hw1, hex, alpha, mode, fin, fout, z) {
    n = Math.min(n, S.n);
    if (n < 2 || !(alpha > 0.004)) { if (S.shown) { S.shown = 0; S.g.setDrawRange(0, 0); S.mesh.visible = false; } return 0; }
    const sx = G.sx, sy = G.sy, ss = G.ss, L = ss[n - 1] || 1, r = (hex >> 16 & 255) / 255, g = (hex >> 8 & 255) / 255, b = (hex & 255) / 255, pos = S.pos, aC = S.aC, aP = S.aP;
    for (let i = 0; i < n; i++) {
      const i0 = i > 0 ? i - 1 : 0, i1 = i < n - 1 ? i + 1 : n - 1; let tx = sx[i1] - sx[i0], ty = sy[i1] - sy[i0]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      const s = ss[i], u = s / L, hw = hw0 + (hw1 - hw0) * u, fi = fin > 0 ? clamp(s / fin, 0, 1) : 1, fo = fout > 0 ? clamp((L - s) / fout, 0, 1) : 1, a = alpha * fi * fi * (3 - 2 * fi) * fo * fo * (3 - 2 * fo);
      const p = i * 6, c = i * 8;
      pos[p] = sx[i] - ty * hw; pos[p + 1] = sy[i] + tx * hw; pos[p + 2] = z; pos[p + 3] = sx[i] + ty * hw; pos[p + 4] = sy[i] - tx * hw; pos[p + 5] = z;
      aC[c] = aC[c + 4] = r; aC[c + 1] = aC[c + 5] = g; aC[c + 2] = aC[c + 6] = b; aC[c + 3] = aC[c + 7] = a;
      aP[p] = 1; aP[p + 3] = -1; aP[p + 1] = aP[p + 4] = s; aP[p + 2] = aP[p + 5] = mode;
    }
    S.g.attributes.position.needsUpdate = S.g.attributes.aC.needsUpdate = S.g.attributes.aP.needsUpdate = true;
    S.g.setDrawRange(0, (n - 1) * 6); S.mesh.visible = true; S.shown = n;
    return n;
  }
  /* Called from step3d (render3d.draw). r8 = snap.r7.r8 or null (-> everything hidden). Geometry is updated in place. */
  function r8Step3d(THREE, scene, r8, dt) {
    if (!J.g8) { if (!r8) return; build8(THREE, scene); }
    const G = J.g8, t = J.clock; G.mat.uniforms.uT.value = t;
    G.mat.uniforms.uB.value = r8 && r8.sweet ? (J.reduce ? 0.6 : (Math.sin(2 * Math.PI * 8 * t) > 0 ? 1.5 : 0.25)) : 0;
    const drive11 = !!J.drive11;   // R11 drive mode (set in r8Frame from the snapshot): no route ribbons on the ground
    const ribs = r8 && !drive11 && Array.isArray(r8.ribbons) ? r8.ribbons : null; let anyChosen = false, shown = 0;
    if (ribs) for (let k = 0; k < ribs.length; k++) if (ribs[k] && ribs[k].chosen) anyChosen = true;
    const su = r8 ? (t - J.r8.sw0) / 0.35 : -1, sweep = su >= 0 && su < 1; let swK = -1;   // 0.35 s sweet-commit sweep on the chosen ribbon
    if (sweep && ribs) { for (let k = 0; k < ribs.length && k < 3; k++) if (ribs[k] && ribs[k].chosen) { swK = k; break; }
      if (swK < 0) for (let k = 0; k < ribs.length && k < 3; k++) if (ribs[k] && ribs[k].route === J.r8.swRoute && ribs[k].enabled !== false) { swK = k; break; } }
    G.mat.uniforms.uW.value = -1;
    for (let k = 0; k < 3; k++) {
      const S = G.rib[k], rb = ribs && ribs[k], pts = rb && Array.isArray(rb.pts) ? rb.pts : null;
      if (!pts || pts.length < 2 || (anyChosen && !rb.chosen)) { write8(S, G, 0, 0, 0, 0, 0, 0, 0, 0, 0); continue; }
      const en = rb.enabled !== false, r9 = !!r8.r9, full = en || r9, n = resample8(G, pts, full ? R8.maxPts * R8.step : R8.stubM), hw = (rb.chosen ? R8.hwChosen : R8.hw) * (r9 ? R9W[rb.route] || 1.2 : 1);
      // R9: two routes that share the outside overlap -> the wider one lies underneath, the narrower one on top (all three stay visible)
      S.mesh.renderOrder = r9 ? 3 + (2 - Math.round((R9W[rb.route] || 1.2) * 2) / 2) : 3;
      if (k === swK && en) G.mat.uniforms.uW.value = su * (G.len + 2) - 1;   // band position in metres along this ribbon
      // R9: three full-length saturated ribbons always (cyan wedge / amber switchback / royal-blue sweep); a blocked one keeps its colour under a red/black hazard edge
      const col = r9 && R9COL[rb.route] != null ? R9COL[rb.route] : R8.col[rb.route] != null ? R8.col[rb.route] : R8.col.hold;
      if (write8(S, G, n, hw, hw, full ? col : R8.off, en ? (rb.chosen ? 1 : r9 ? 0.95 : 0.86) : r9 ? 0.8 : 0.5, en ? (k === swK ? 0.3 : 0) : r9 ? 4 : 1, Math.min(R8.fadeIn, G.len * 0.3), Math.min(full ? R8.fadeOut : 1.2, G.len * 0.45), 0.045)) shown++;
    }
    G.shownRib = shown;
    const sh = r8 && r8.rivalShadow, sp = sh && Array.isArray(sh.pts) ? sh.pts : null;
    if (sp && sp.length >= 2) { const n = resample8(G, sp, 240 * R8.step), hw = (Number.isFinite(sh.halfW) ? sh.halfW : 0.4) / 0.72; write8(G.shadow, G, n, hw, hw, R8.shadow, 0.32, 2, Math.min(1, G.len * 0.3), Math.min(3, G.len * 0.45), 0.03); }
    else write8(G.shadow, G, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    const c = r8 && r8.cone, ok = c && Number.isFinite(c.ax) && Number.isFinite(c.ay) && Number.isFinite(c.tx) && Number.isFinite(c.ty), L = ok ? Math.hypot(c.tx - c.ax, c.ty - c.ay) : 0;
    if (ok && L > 0.3) { const n = 16, sx = G.sx, sy = G.sy, ss = G.ss; for (let i = 0; i < n; i++) { const u = i / (n - 1); sx[i] = c.ax + (c.tx - c.ax) * u; sy[i] = c.ay + (c.ty - c.ay) * u; ss[i] = L * u; }
      const pulse = J.reduce ? 0.75 : 0.72 + 0.28 * Math.sin(2 * Math.PI * 3 * t);   // ~3 Hz
      write8(G.cone, G, n, 0.10, clamp(0.34 * L, 0.75, 1.7), R8.cone, clamp(+c.intensity || 0, 0, 1) * 0.78 * pulse, 3, L * 0.07, L * 0.22, 0.038); }
    else write8(G.cone, G, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  }

  // ---------------------------------------------------------------- audio (duck + layered one-shots)
  function audioOf(ctx) {
    const tone = ctx && ctx.tone; if (!tone || !tone.ctx || !tone.master || tone.state !== 'running') return null;
    if (!J.sfx || J.sfx.ctx !== tone.ctx) { const ac = tone.ctx, out = ac.createGain(); out.gain.value = 0.5; out.connect(ac.destination);
      const buf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
      J.sfx = { ctx: ac, out, buf, base: tone.master.gain.value, n: 0 }; }
    return J.sfx;
  }
  function duck(ctx) { const A = audioOf(ctx); if (!A) return; const g = ctx.tone.master.gain, t = A.ctx.currentTime, lo = A.base * Math.pow(10, CFG.duckDb / 20);
    g.cancelScheduledValues(t); g.setTargetAtTime(lo, t, CFG.duckInS / 3); g.setTargetAtTime(A.base, t + 0.45, CFG.duckOutS / 3); }
  function sfx(name, ctx) {
    const A = audioOf(ctx); if (!A) return; const ac = A.ctx, t = ac.currentTime, k = 1 + (rnd() * 2 - 1) * CFG.pitchJitter, g = ac.createGain(); g.connect(A.out); A.n++;
    const noise = (type, f0, f1, dur, q) => { const s = ac.createBufferSource(), f = ac.createBiquadFilter(); s.buffer = A.buf; s.loop = true; f.type = type; f.Q.value = q || 1;
      f.frequency.setValueAtTime(f0 * k, t); f.frequency.exponentialRampToValueAtTime(f1 * k, t + dur); s.connect(f); f.connect(g); s.start(t); s.stop(t + dur + 0.05); };
    const osc = (type, f0, f1, dur, vol) => { const o = ac.createOscillator(), og = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f0 * k, t); o.frequency.exponentialRampToValueAtTime(f1 * k, t + dur);
      og.gain.setValueAtTime(vol, t); og.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(og); og.connect(g); o.start(t); o.stop(t + dur + 0.05); };
    const env = (a, peak, dur) => { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); };
    if (name === 'clear') { env(0.004, 0.45, 0.34); osc('sine', 1180, 1180, 0.1, 0.3); const o2 = ac.createOscillator(), g2 = ac.createGain(); o2.type = 'sine'; o2.frequency.setValueAtTime(1570 * k, t + 0.11); g2.gain.setValueAtTime(0.0001, t); g2.gain.setValueAtTime(0.3, t + 0.11); g2.gain.exponentialRampToValueAtTime(0.001, t + 0.3); o2.connect(g2); g2.connect(g); o2.start(t + 0.11); o2.stop(t + 0.33); }   // R12 clear (two crisp tones)
    else if (name === 'whoosh') { env(0.12, 0.7, 0.55); noise('bandpass', 500, 2600, 0.5, 1.2); }                                         // pass-by rush
    else if (name === 'blowoff') { env(0.01, 0.55, 0.42); noise('highpass', 3200, 1400, 0.35, 0.7); osc('sine', 1500, 420, 0.3, 0.25); }   // turbo blow-off
    else if (name === 'screech') { env(0.03, 0.5, 0.7); noise('bandpass', 1900, 1300, 0.65, 9); osc('sawtooth', 1250, 880, 0.6, 0.12); }   // lock-up squeal
    else if (name === 'risk1') { env(0.01, 0.22, 0.16); osc('sine', 660, 700, 0.12, 0.2); }   // EXP-07A risk cue: amber (soft single tick)
    else if (name === 'risk2') { env(0.006, 0.32, 0.26); osc('triangle', 880, 940, 0.09, 0.26); const o2 = ac.createOscillator(), g2 = ac.createGain(); o2.type = 'triangle'; o2.frequency.setValueAtTime(1040 * k, t + 0.11); g2.gain.setValueAtTime(0.0001, t); g2.gain.setValueAtTime(0.22, t + 0.11); g2.gain.exponentialRampToValueAtTime(0.001, t + 0.22); o2.connect(g2); g2.connect(g); o2.start(t + 0.11); o2.stop(t + 0.24); }   // EXP-07A risk cue: orange (rising double tick)
    else if (name === 'pop') { env(0.004, 0.8, 0.16); noise('lowpass', 900, 180, 0.12, 1); osc('square', 140, 60, 0.1, 0.3); }             // backfire
    else if (name === 'deny') { env(0.003, 0.6, 0.24); osc('square', 220, 210, 0.09, 0.32); const o2 = ac.createOscillator(), g2 = ac.createGain(); o2.type = 'square'; o2.frequency.setValueAtTime(165 * k, t + 0.11); g2.gain.setValueAtTime(0.0001, t); g2.gain.setValueAtTime(0.3, t + 0.11); g2.gain.exponentialRampToValueAtTime(0.001, t + 0.22); o2.connect(g2); g2.connect(g); o2.start(t + 0.11); o2.stop(t + 0.24); }   // R12.2 E rejected: low double buzz
    else if (name === 'cut') { env(0.005, 0.5, 0.3); osc('sine', 900, 260, 0.26, 0.3); }   // ?e12=cancel: pulse ended (falling tone)
    else if (name === 'lock') { env(0.004, 0.55, 0.42); osc('square', 1320, 1320, 0.11, 0.3); const o2 = ac.createOscillator(), g2 = ac.createGain(); o2.type = 'square'; o2.frequency.setValueAtTime(1760 * k, t + 0.14); g2.gain.setValueAtTime(0.0001, t); g2.gain.setValueAtTime(0.3, t + 0.14); g2.gain.exponentialRampToValueAtTime(0.001, t + 0.3); o2.connect(g2); g2.connect(g); o2.start(t + 0.14); o2.stop(t + 0.34); }   // R10 radar lock (two tones)
    else if (name === 'tick') { env(0.002, 0.35, 0.12); osc('sine', 2400, 2900, 0.08, 0.25); }   // R10 apex window chime
    else if (name === 'clack') { env(0.002, 0.7, 0.07); osc('square', 1800, 900, 0.04, 0.35); noise('highpass', 4000, 2500, 0.05, 0.8); }   // R8 sweet commit: short mechanical click
  }

  // ---------------------------------------------------------------- HUD (DOM, built once)
  const CSS = '#r7Hud{position:fixed;inset:0;pointer-events:none;z-index:40;font-family:system-ui,"Microsoft YaHei",sans-serif;color:#fff}' +
    '#r7Hud .cards{position:absolute;left:50%;bottom:7%;transform:translateX(-50%);display:flex;gap:14px;transition:opacity .12s}' +
    '#r7Hud .card{width:190px;padding:10px 12px;border-radius:12px;background:rgba(16,20,28,.86);border:2px solid rgba(255,255,255,.22);text-align:center}' +
    '#r7Hud .card b{display:block;font-size:19px;letter-spacing:1px}#r7Hud .card small{display:block;font-size:12px;opacity:.78;margin-top:3px}' +
    '#r7Hud .card kbd{display:inline-block;margin-bottom:5px;padding:1px 9px;border-radius:6px;background:#ffe14d;color:#111;font-weight:700;font-size:13px}' +
    '#r7Hud .card.off{opacity:.32}#r7Hud .card.armed{border-color:#ffe14d;transform:translateY(-6px)}#r7Hud .cards.sweet .card{border-color:#44f0a0;box-shadow:0 0 18px rgba(68,240,160,.8)}' +
    '#r7Hud .bar{position:absolute;left:50%;bottom:calc(7% - 12px);transform:translateX(-50%);width:598px;height:5px;border-radius:3px;background:rgba(255,255,255,.18);overflow:hidden}#r7Hud .bar i{display:block;height:100%;background:#ffe14d}' +
    '#r7Hud .kind{position:absolute;left:50%;bottom:calc(7% + 96px);transform:translateX(-50%);font-size:14px;padding:2px 12px;border-radius:10px;background:rgba(16,20,28,.8)}' +
    '#r7Hud .ring{position:absolute;width:74px;height:74px;margin:-37px 0 0 -37px}#r7Hud .ring.shake{animation:r7s .09s linear infinite}@keyframes r7s{0%{transform:translate(-2px,1px)}50%{transform:translate(2px,-1px)}100%{transform:translate(-1px,-2px)}}' +
    '#r7Hud .banner{position:absolute;left:50%;top:17%;transform:translateX(-50%) rotate(-3deg);font-size:54px;font-weight:900;letter-spacing:6px;color:#ffe14d;text-shadow:0 4px 0 #c21807,0 0 22px rgba(0,0,0,.6);transition:opacity .15s}' +
    '#r7Hud .radio{position:absolute;right:1.5%;top:34%;max-width:250px;padding:9px 12px;border-radius:10px 2px 10px 10px;background:rgba(16,20,28,.86);border-left:4px solid #6fd3ff;font-size:14px;line-height:1.45;transition:opacity .25s}' +
    '#r7Hud.r8 .ring{width:34px;height:34px;margin:-17px 0 0 -17px;opacity:.9}' +
    // R8 zero-text HUD: hide the legacy floating labels, zone banners, route cards, side badges and the long key strip.
    // Lap / position / timing (q14Rank, q14Card meta) stay. Only active while snap.r7.r8 exists (#stage.r8-clean).
    '#stage.r8-clean #q18WorldLayer,#stage.r8-clean #q18ZoneBar,#stage.r8-clean #q18SideBadge,#stage.r8-clean #q16Warning,#stage.r8-clean #q17Routes,#stage.r8-clean #q18BeatBanner,' +
    '#stage.r8-clean #q16Duel,#stage.r8-clean #q17Outcome,#stage.r8-clean #q14Highlight,#stage.r8-clean #q18KeyBar,#stage.r8-clean #q18RearBar,#stage.r8-clean #q16Strategy,#stage.r8-clean #q16Ready,' +
    '#stage.r8-clean #q16Feedback,#stage.r8-clean #q14Controls,#stage.r8-clean #q12Feedback,#stage.r8-clean #q13Call,#stage.r8-clean .q14-zone-banner,#stage.r8-clean #q11-guide{display:none!important}' +
    // R8 only (the elements stay display:none unless snap.r7.r8 exists): scene stamp, status capsules, ribbon key glyphs
    '#r7Hud .st8{display:none;position:absolute;transform:translate(22px,-62px) rotate(-6deg);padding:3px 11px 4px;border-radius:999px;background:linear-gradient(#ffe14d,#ffb02e);color:#2a1300;font-size:18px;font-weight:900;letter-spacing:1px;white-space:nowrap;border:2px solid #fff;box-shadow:0 3px 0 #c21807,0 0 14px rgba(0,0,0,.45)}' +
    '#r7Hud .st8.a{animation:r8pa .85s ease-out both}#r7Hud .st8.b{animation:r8pb .85s ease-out both}' +
    '@keyframes r8pa{0%{opacity:0;scale:.3}14%{opacity:1;scale:1.25}26%{scale:.95}36%{scale:1}82%{opacity:1}100%{opacity:0;scale:1}}@keyframes r8pb{0%{opacity:0;scale:.3}14%{opacity:1;scale:1.25}26%{scale:.95}36%{scale:1}82%{opacity:1}100%{opacity:0;scale:1}}' +
    '#r7Hud .caps8{display:none;position:absolute;left:1.5%;top:96px;gap:5px;font-size:12px;font-weight:700}#r7Hud .caps8 span{padding:1px 8px;border-radius:999px;background:rgba(7,18,24,.82);border:1px solid rgba(255,255,255,.28);opacity:.45;transition:opacity .2s}' +
    '#r7Hud .caps8 span.warn{opacity:1!important;color:#ffd08a;border-color:#ffa31a;animation:r10w 1.2s ease-in-out infinite}@keyframes r10w{50%{box-shadow:0 0 10px rgba(255,163,26,.85)}}#r7Hud .caps8 span.lit{opacity:.75;border-color:#6fd3ff}#r7Hud .caps8 span.hot{opacity:.95;border-color:#44f0a0;color:#c9ffe6}#r7Hud .caps8 span.push{color:#ff9a3c;border-color:#ff9a3c}#r7Hud .caps8 span.rk12{opacity:1!important;color:#ffe08a;border-color:#ffc933}#r7Hud .caps8 span.ot12{opacity:1!important;color:#eaffff;border-color:#35e6ff;background:linear-gradient(90deg,rgba(10,60,80,.9),rgba(90,70,10,.9));animation:r12o .9s ease-in-out infinite}@keyframes r12o{50%{box-shadow:0 0 14px rgba(53,230,255,.95),0 0 4px rgba(255,215,90,.9);border-color:#ffd75a}}#r7Hud .caps8 span.fl{opacity:1!important;box-shadow:0 0 8px rgba(255,255,255,.55)}' +
    '#r7Hud .caps8 span.deny12a,#r7Hud .caps8 span.deny12b{opacity:1!important;color:#ffd0d0;border-color:#ff4d4f;background:rgba(70,12,14,.92)}#r7Hud .caps8 span.deny12a{animation:r12da .45s ease-out}#r7Hud .caps8 span.deny12b{animation:r12db .45s ease-out}' +
    '@keyframes r12da{0%,100%{translate:0}15%{translate:-6px}35%{translate:5px}55%{translate:-3px}75%{translate:2px}}@keyframes r12db{0%,100%{translate:0}15%{translate:-6px}35%{translate:5px}55%{translate:-3px}75%{translate:2px}}' +
    '#r7Hud .caps8 span.hold12a{animation:r12ha .35s ease-out}#r7Hud .caps8 span.hold12b{animation:r12hb .35s ease-out}' +
    '@keyframes r12ha{40%{box-shadow:0 0 16px rgba(255,255,255,.95);scale:1.08}100%{scale:1}}@keyframes r12hb{40%{box-shadow:0 0 16px rgba(255,255,255,.95);scale:1.08}100%{scale:1}}' +
    '#r7Hud .caps8 span.na12{opacity:.95!important;color:#c8d0d8;border-color:#8a96a3}' +
    '#r7Hud .key8{display:none;position:absolute;transform:translate(-50%,-50%);padding:0 5px;border-radius:5px;background:rgba(7,18,24,.72);border:1px solid rgba(255,255,255,.55);font-size:12px;font-weight:800;line-height:17px}' +
    '#r7Hud .chip{position:absolute;left:1.5%;bottom:7%;padding:7px 11px;border-radius:10px;background:rgba(16,20,28,.82);font-size:13px;line-height:1.5}#r7Hud .chip b{color:#ffe14d}#r7Hud .chip .heat{display:block;width:120px;height:5px;border-radius:3px;background:rgba(255,255,255,.18);margin-top:4px}#r7Hud .chip .heat i{display:block;height:100%;border-radius:3px;background:#ff7a3c}';
  const KEYS = { left: 'A / ←', mid: 'J / 空格', right: 'D / →' };
  function buildHud() {
    const d = root.document, st = d.createElement('style'); st.textContent = CSS; d.head.appendChild(st);
    const el = d.createElement('div'); el.id = 'r7Hud';
    el.innerHTML = '<div class="kind"></div><div class="cards">' + ['left', 'mid', 'right'].map(s => '<div class="card" data-slot="' + s + '"><kbd>' + KEYS[s] + '</kbd><b></b><small></small></div>').join('') + '</div><div class="bar"><i></i></div>' +
      '<svg class="ring" viewBox="0 0 74 74"><circle cx="37" cy="37" r="30" fill="rgba(16,20,28,.55)" stroke="rgba(255,255,255,.25)" stroke-width="6"/><circle class="arc" cx="37" cy="37" r="30" fill="none" stroke="#44f0a0" stroke-width="6" stroke-linecap="round" stroke-dasharray="188.5" transform="rotate(-90 37 37)"/>' +
      '<path class="cr" d="M37 12 L33 24 L40 31 L35 41" stroke="#fff" stroke-width="2" fill="none"/><path class="cr" d="M58 30 L48 34 L50 43 L41 46" stroke="#fff" stroke-width="2" fill="none"/><path class="cr" d="M18 50 L28 46 L30 37 L37 39" stroke="#fff" stroke-width="2" fill="none"/><text x="37" y="42" text-anchor="middle" font-size="13" fill="#fff" font-weight="700"></text></svg>' +
      '<div class="banner"></div><div class="radio"></div><div class="chip"></div>' +
      '<div class="st8"></div><div class="caps8"><span>↑↓ 标准</span><span>B 施压</span><span>E 电推</span></div><div class="key8">‹A</div><div class="key8">J</div><div class="key8">D›</div>';
    d.body.appendChild(el);
    const q = s => el.querySelector(s);
    J.hud = { el, kind: q('.kind'), cards: q('.cards'), card: Array.from(el.querySelectorAll('.card')), bar: q('.bar'), barI: q('.bar i'), ring: q('.ring'), arc: q('.arc'), cr: Array.from(el.querySelectorAll('.cr')), ringT: q('.ring text'),
      banner: q('.banner'), radio: q('.radio'), chip: q('.chip'), winId: null, last: {},
      st8: q('.st8'), caps8: q('.caps8'), cap8: Array.from(el.querySelectorAll('.caps8 span')), key8: Array.from(el.querySelectorAll('.key8')), capS: ['', '', ''], capF: [-9, -9, -9], capTopT: -9 };
  }
  const PACE8 = { save: '保胎', std: '标准', push: '进攻' }, KEY8 = { left: 0, mid: 1, right: 2 };
  /* R8 clean HUD extras (called only from the R8 branch of hud()). All DOM nodes are preallocated in buildHud; only text / class / position change. */
  function hud8(snap, R, ctx, H) {
    const r8 = R.r8, cam = ctx && ctx.use3d && ctx.cam && typeof ctx.cam.project === 'function' ? ctx.cam : null;
    // (b) named-scene micro stamp near the victim car, offset up / right, kept off the screen centre
    const S = J.r8.st; let sp = null;
    if (J.clock < S.until && cam) { let car = null; for (const c of snap.cars) if (c.id === S.car) { car = c; break; }
      const pr = car && project8(cam, car.x, car.y, 1.2); if (pr && Number.isFinite(pr.w) && pr.w > 0.05) { let x = clamp((pr.x + 1) * 50, 3, 84), y = clamp((1 - pr.y) * 50, 12, 92);
        if (Math.abs(x - 50) < 14 && Math.abs(y - 50) < 16) x = x < 50 ? 36 : 64; sp = [x, y]; } }
    set(H, 'st8v', H.st8, 'display', sp ? 'block' : 'none');
    if (sp) { H.st8.style.left = sp[0].toFixed(1) + '%'; H.st8.style.top = sp[1].toFixed(1) + '%'; if (S.dirty) { S.dirty = false; H.st8.textContent = S.text; H.st8.className = 'st8 ' + (S.n & 1 ? 'a' : 'b'); } }
    // (3a) status capsules directly under #q14Card (re-measured twice a second; no per-frame layout reads)
    set(H, 'c8v', H.caps8, 'display', 'flex');
    if (J.clock - H.capTopT > 0.5 || J.clock < H.capTopT) { H.capTopT = J.clock; const cd = root.document.getElementById('q14Card'), rc = cd && cd.offsetParent !== null ? cd.getBoundingClientRect() : null;
      set(H, 'c8t', H.caps8, 'top', (rc && rc.height > 0 ? Math.round(rc.bottom + 6) : 96) + 'px'); set(H, 'c8l', H.caps8, 'left', rc && rc.height > 0 ? Math.round(rc.left) + 'px' : '1.5%'); }
    let me = null; for (const c of snap.cars) if (c.isPlayer) { me = c; break; }
    const pace = (snap.agent && snap.agent.pace) || 'std', en = me && me.en, boost = !!(en && (en.boostOn || en.otNow || (en.cr && en.cr.on))) || !!(me && me.otOn > 0);
    const st0 = pace, st1 = R.surge ? (R.surgeLive ? 'hot' : 'lit') : '', st2 = boost ? 'hot' : '';
    const sts = H.capN || (H.capN = ['', '', '']); sts[0] = st0; sts[1] = st1; sts[2] = st2;
    for (let i = 0; i < 3; i++) if (H.capS[i] !== sts[i]) { if (H.capInit) H.capF[i] = J.clock + 0.6; H.capS[i] = sts[i]; }
    H.capInit = true;
    const tw10 = !!(r8 && r8.r10 && r8.r10.tyreWarn);   // R10: amber tyre-cliff breathing on the pace capsule (P = pit)
    set(H, 'c8p', H.cap8[0], 'text', tw10 ? '⚠ 胎况 · P 进站' : '↑↓ ' + (PACE8[pace] || '标准'));
    set(H, 'c8k0', H.cap8[0], 'cls', (tw10 ? 'warn' : pace === 'push' ? 'push' : '') + (J.clock < H.capF[0] ? ' fl' : ''));
    set(H, 'c8k1', H.cap8[1], 'cls', st1 + (J.clock < H.capF[1] ? ' fl' : ''));
    set(H, 'c8k2', H.cap8[2], 'cls', st2 + (J.clock < H.capF[2] ? ' fl' : ''));
    // (3b) key glyphs at the start (3rd point) of each enabled ribbon while a window is open
    const r11 = snap.r11, drive11 = !!(r11 && r11.mode === 'drive');
    if (drive11) {   // Q18 R11 drive mode: capsules = pedals / lane / ERS, no key glyphs
      const P = snap.cars.find(x => x.isPlayer), h = r11.held || 0, W = h & 1, Sk = h & 2, Ak = h & 4, Dk = h & 8, Ek = h & 16;
      const v12 = r11.r12 ? r11 : null;
      const coast13 = !!(v12 && v12.ped13 === 'coast');   // R13: releasing W = coast (no autopilot); the guard brake no longer exists -> never show 护航
      set(H, 'c8p', H.cap8[0], 'text', (Sk ? (v12 ? '■ S 重刹回电' : '■ S 重刹') : W ? (v12 && v12.aero > 0.5 ? '▲ W 平翼' : v12 && v12.guard && !coast13 ? '▲ W 护航' : '▲ W 全油') : coast13 ? '· 滑行（0 油 0 刹）' : '· 跟航') + (r11.vs != null && P ? '  ' + (v12 && M2.Q18R12 ? Math.round(P.v * M2.Q18R12.kmhK) + ((v12.va || r11.vs) < 30 ? '/' + Math.round((v12.va || r11.vs) * M2.Q18R12.kmhK) : '') + ' km/h' : P.v.toFixed(0) + '/' + r11.vs.toFixed(0)) : ''));
      if (v12 && v12.lock12 === 'new') {   // EXP-07A: early risk cue (amber -> orange -> red) and the overload; off on straights / once slow enough / on exit
        const rk = v12.risk || 0, ol = v12.ol || 0, tag = v12.rescue ? '⚠ 辅助介入 · 自动刹车' : ol > 0.3 ? '⚠ 推头 · 松W' : rk >= 3 ? '⚠ 过刹车点' : rk === 2 ? '⚠ 该收油/刹车' : rk === 1 ? '▲ 前方减速弯' : '';
        if (tag) set(H, 'c8p', H.cap8[0], 'text', tag + (P ? '  ' + Math.round(P.v * M2.Q18R12.kmhK) + '/' + Math.round((v12.va || r11.vs || 0) * M2.Q18R12.kmhK) + ' km/h' : ''));
        set(H, 'c8k0', H.cap8[0], 'cls', v12.rescue || ol > 0.3 || rk >= 3 ? 'warn' : rk === 2 || ol > 0.08 ? 'push' : rk === 1 ? 'rk12' : '');
      } else
      set(H, 'c8k0', H.cap8[0], 'cls', (r11.lock > 0 ? 'warn' : r11.screech > 0 ? 'push' : '') );
      set(H, 'c8s1', H.cap8[1], 'text', (Ak ? '◀A ' : 'A ') + (r11.u <= -0.3 ? '▌' : r11.u >= 0.3 ? '  ▐' : ' ▏ ') + (Dk ? ' D▶' : ' D'));
      const pct = r11.E != null ? Math.round(100 * r11.E) + '%' : '';
      if (v12) { const fx = J.eFx && J.clock < J.eFx.until ? J.eFx.kind : null, need = Math.round(100 * (v12.eMin || 0.15));   // R12.2: the capsule tells start / OT / already on / rejected apart
        const txt = v12.pulse > 0 ? (v12.pulseOT ? '⚡ OVERTAKE 超车电推 ' : '⚡ 电推 ') + v12.pulse.toFixed(1) + 's  ' + pct + (fx === 'hold' ? '  · 进行中' : '')
          : fx === 'deny' ? '✕ 电量不足 ' + pct + '（需≥' + need + '%）' : fx === 'cut' ? '■ 电推已关断 ' + pct : fx === 'na' ? 'E 当前不可用' : !v12.eOk ? '⚡ 电量不足 ' + pct + '（需≥' + need + '%）' : v12.ot ? '⚡ [E] OVERTAKE 超车过载 ' + pct : '[E] 电推 ' + pct;
        set(H, 'c8s2', H.cap8[2], 'text', txt);
        const ab = J.eFx && (J.eFx.n & 1) ? 'b' : 'a';
        set(H, 'c8k2', H.cap8[2], 'cls', fx === 'deny' ? 'deny12' + ab : fx === 'na' || fx === 'cut' ? 'na12' : v12.pulse > 0 ? (v12.pulseOT ? 'ot12' : 'hot fl') + (fx === 'hold' ? ' hold12' + ab : '') : v12.ot && v12.eOk ? 'ot12' : v12.eOk ? 'lit' : ''); }
      else { set(H, 'c8s2', H.cap8[2], 'text', (Ek ? '⚡E 电推 ' : 'E 电推 ') + pct);
      set(H, 'c8k2', H.cap8[2], 'cls', Ek ? 'push' : ''); }
      for (let i = 0; i < 3; i++) set(H, 'k8v' + i, H.key8[i], 'display', 'none'); return; }
    const ribs = R.win && r8 && Array.isArray(r8.ribbons) ? r8.ribbons : null;
    for (let i = 0; i < 3; i++) { let p = null, rb = null; if (ribs) for (let k = 0; k < ribs.length; k++) if (ribs[k] && KEY8[ribs[k].slot] === i) { rb = ribs[k]; break; }
      if (rb && rb.enabled !== false && cam && Array.isArray(rb.pts) && rb.pts.length > 2) { const q3 = rb.pts[2], pr = q3 && project8(cam, +q3[0], +q3[1], 0.05);
        if (pr && Number.isFinite(pr.w) && pr.w > 0.05 && Math.abs(pr.x) < 1 && Math.abs(pr.y) < 1) p = [(pr.x + 1) * 50, (1 - pr.y) * 50]; }
      set(H, 'k8v' + i, H.key8[i], 'display', p ? 'block' : 'none'); if (p) { H.key8[i].style.left = p[0].toFixed(1) + '%'; H.key8[i].style.top = p[1].toFixed(1) + '%'; } }
  }
  function hide8(H) { set(H, 'st8v', H.st8, 'display', 'none'); set(H, 'c8v', H.caps8, 'display', 'none'); for (let i = 0; i < 3; i++) set(H, 'k8v' + i, H.key8[i], 'display', 'none'); }
  const set = (H, k, node, prop, v) => { if (H.last[k] !== v) { H.last[k] = v; if (prop === 'text') node.textContent = v; else if (prop === 'html') node.innerHTML = v; else if (prop === 'cls') node.setAttribute('class', v); else node.style[prop] = v; } };
  function project(pose, x, y, z) {
    const fx = pose.tx - pose.px, fy = pose.ty - pose.py, fz = (pose.tz || 0) - pose.pz, fl = Math.hypot(fx, fy, fz) || 1, f0 = fx / fl, f1 = fy / fl, f2 = fz / fl;
    let r0 = f1, r1 = -f0; const rl = Math.hypot(r0, r1) || 1; r0 /= rl; r1 /= rl;   // right = f x up(0,0,1)
    const u0 = -r1 * f2, u1 = r0 * f2, u2 = r1 * f0 - r0 * f1, dx = x - pose.px, dy = y - pose.py, dz = z - pose.pz, zc = dx * f0 + dy * f1 + dz * f2; if (zc < 0.5) return null;
    const t = Math.tan((pose.fov_v_deg || 38) * RAD / 2), nx = (dx * r0 + dy * r1) / (zc * t * (pose.aspect || 16 / 9)), ny = (dx * u0 + dy * u1 + dz * u2) / (zc * t);
    return Math.abs(nx) > 1.05 || Math.abs(ny) > 1.05 ? null : [50 + 50 * nx, 50 - 50 * ny];
  }
  function hud(snap, R, ctx, live) {
    if (!J.hud) buildHud();
    const H = J.hud; set(H, 'vis', H.el, 'display', live ? 'block' : 'none'); if (!live) return;
    const W = R.win, clean = !!R.r8;   // R8: zero-text top-down HUD -> no cards / kind / bar / banner / radio / chip; keys map to the ground ribbons
    set(H, 'cln', H.el, 'cls', clean ? 'r8' : '');
    if (clean) { set(H, 'cv', H.cards, 'opacity', '0'); set(H, 'bv', H.bar, 'opacity', '0'); set(H, 'kv', H.kind, 'opacity', '0'); set(H, 'bo', H.banner, 'opacity', '0'); set(H, 'ro', H.radio, 'opacity', '0'); set(H, 'chv', H.chip, 'display', 'none');
      // only a tiny composure ring (no digits, no Chinese) on the car being pressured
      const id8 = R.targetId || (W && W.kind === 'attack' ? W.targetId : null), rc8 = id8 && R.cars[id8], car8 = id8 && snap.cars.find(c => c.id === id8);
      let p8 = null;
      if (rc8 && car8 && rc8.C != null && rc8.C < 0.98 && ctx.use3d && ctx.cam && typeof ctx.cam.project === 'function') { const pr = project8(ctx.cam, car8.x, car8.y, 1.4);
        if (pr && Number.isFinite(pr.w) && pr.w > 0.05) p8 = [clamp((pr.x + 1) * 50, 3, 97), clamp((1 - pr.y) * 50 - 5, 4, 92)]; }
      set(H, 'rv', H.ring, 'display', p8 ? 'block' : 'none');
      if (p8) { const C = rc8.C; H.ring.style.left = p8[0].toFixed(1) + '%'; H.ring.style.top = p8[1].toFixed(1) + '%';
        set(H, 'ra', H.arc, 'strokeDashoffset', (188.5 * (1 - C)).toFixed(0)); set(H, 'rs', H.arc, 'stroke', C > 0.6 ? '#44f0a0' : C > 0.35 ? '#ffe14d' : '#ff5a3c');
        for (let i = 0; i < 3; i++) set(H, 'cr' + i, H.cr[i], 'opacity', C < [0.7, 0.5, 0.35][i] ? '1' : '0');
        set(H, 'rt', H.ringT, 'text', ''); set(H, 'rk', H.ring, 'cls', 'ring' + (rc8.tele ? ' shake' : '')); }
      hud8(snap, R, ctx, H); H.was8 = true;   // R8 GATE: stamp / capsules / ribbon key glyphs
      return; }
    if (H.was8) { H.was8 = false; hide8(H); }   // only after an R8 frame; never touched in a pure R7 session
    set(H, 'chv', H.chip, 'display', 'block');
    set(H, 'cv', H.cards, 'opacity', W ? '1' : '0'); set(H, 'bv', H.bar, 'opacity', W ? '1' : '0'); set(H, 'kv', H.kind, 'opacity', W ? '1' : '0');
    if (W) {
      const sweet = !!(W.sweet && R.t >= W.sweet.lo && R.t <= W.sweet.hi);
      set(H, 'cc', H.cards, 'cls', 'cards' + (sweet ? ' sweet' : ''));
      set(H, 'kt', H.kind, 'text', (W.kind === 'attack' ? '进攻 · ' : W.kind === 'melee' ? '乱战 · ' : '防守 · ') + W.targetId + ' · ' + (W.sg > 0 ? '左弯 ' : '右弯 ') + W.cornerId + (sweet ? ' · 就是现在！' : ''));
      for (let i = 0; i < 3; i++) { const c = W.cards[i], n = H.card[i], armed = W.armed && W.armed.slot === c.slot;   // cards arrive already ordered by SCREEN side
        set(H, 'n' + i, n.children[1], 'text', c.name); set(H, 's' + i, n.children[2], 'text', c.sub); set(H, 'k' + i, n, 'cls', 'card' + (c.enabled ? '' : ' off') + (armed ? ' armed' : '')); }
      if (H.winId !== W.id) { H.winId = W.id; H.d0 = W.dist; }
      set(H, 'bw', H.barI, 'width', (100 * clamp((W.dist - W.closeDist) / Math.max(1, H.d0 - W.closeDist), 0, 1)).toFixed(0) + '%');
    }
    // composure ring on the car the player is pressuring (no "gap on the right" text: the ring and the car's own body language are the tell)
    const id = R.targetId || (W && W.kind === 'attack' ? W.targetId : null), rc = id && R.cars[id], car = id && snap.cars.find(c => c.id === id);
    let pt = null;
    if (rc && car && rc.C != null) {
      if (ctx.use3d && ctx.cam && typeof ctx.cam.project === 'function') { const pr = ctx.cam.project(car.x, car.y, 1.9);   // same projection the legacy labels use
        if (pr && Number.isFinite(pr.w) && pr.w > 0.05) pt = [clamp((pr.x + 1) * 50, 5, 95), clamp((1 - pr.y) * 50 - 12, 9, 80)]; else pt = [50, 13]; }
      else pt = [50, 13];
    }
    set(H, 'rv', H.ring, 'display', pt ? 'block' : 'none');
    if (pt) { const C = rc.C; H.ring.style.left = pt[0].toFixed(1) + '%'; H.ring.style.top = pt[1].toFixed(1) + '%';
      set(H, 'ra', H.arc, 'strokeDashoffset', (188.5 * (1 - C)).toFixed(0)); set(H, 'rs', H.arc, 'stroke', C > 0.6 ? '#44f0a0' : C > 0.35 ? '#ffe14d' : '#ff5a3c');
      for (let i = 0; i < 3; i++) set(H, 'cr' + i, H.cr[i], 'opacity', C < [0.7, 0.5, 0.35][i] ? '1' : '0');
      set(H, 'rt', H.ringT, 'text', rc.tele ? (rc.tele.phase === 'peak' ? '破！' : '晃…') : Math.round(C * 100) + ''); set(H, 'rk', H.ring, 'cls', 'ring' + (rc.tele ? ' shake' : '')); }
    set(H, 'bo', H.banner, 'opacity', J.clock < J.banner.until && J.banner.text ? '1' : '0'); if (J.banner.dirty) { J.banner.dirty = false; H.banner.textContent = J.banner.text ? '《' + J.banner.text + '》' : ''; }
    set(H, 'ro', H.radio, 'opacity', J.clock < (J.radio.showUntil || -9) ? '1' : '0'); if (J.radio.dirty) { J.radio.dirty = false; H.radio.textContent = J.radio.text; }
    const me = R.playerId && R.cars[R.playerId];
    if (me) set(H, 'ch', H.chip, 'html', '潮汐 <b>[B] ' + (R.surge ? (R.surgeLive ? '施压中' : '待机') : '关') + '</b> · ' + (me.zone === 'clean' ? '洁净空气' : me.zone === 'tow' ? '尾流蓄潮' : '湍流') + '<span class="heat"><i style="width:' + Math.round(me.h * 100) + '%"></i></span>');
  }
  function stats() { return { on: J.on, built3d: !!J.g3, hud: !!J.hud, pools: { smoke: CFG.smoke, dust: CFG.dust, lines: CFG.lines, symbols: CFG.symbols }, emitted: Object.assign({}, J.emitted), sfx: J.sfx ? J.sfx.n : 0, clock: J.clock, cam: { fov: J.cam.fov, yaw: J.cam.yaw } }; }

  function stats8() { const Z = J.r8, G = J.g8; return { on: Z.on, z: Z.z, s: Z.s, ox: Z.ox, oy: Z.oy, lock: Z.lock, built: !!G, ribbons: G ? G.shownRib || 0 : 0 }; }
  function statsPx() { const P = J.px, G = J.g3; return P ? { k: +P.k.toFixed(3), raw: +P.raw.toFixed(3), id: P.id, ttc: P.ttc, dlp: P.dlp, ds: P.ds, vc: P.vc, redN: P.n, shown: !!(G && G.px && G.px.grp.visible) } : null; }
  M2.r7Juice = { frame, rig, cam, step3d, active, stats, cfg: CFG, scenes: SCENE_NAME, zoom, project8, stats8, statsPx, PX };
})(typeof globalThis !== 'undefined' ? globalThis : this);
