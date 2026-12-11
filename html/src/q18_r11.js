/* Q18 R11 — real-time tactical driving (spec.q18_r11 on top of R10). Everything here is deterministic simulation state
 * (S = run.r11) updated only from run.handle / run step; nothing reads wall time or the DOM. ?r11=off -> R10 unchanged.
 *
 *  - held-key mask: keydown / keyup edges (repeat ignored) -> S.held bits; recorded through the normal input log, so
 *    the F10 self-replay rebuilds the same mask (traceMaxAbs 0).
 *  - player controller (pilot 'driver', S.mode === 'drive'): u_lat in [-0.92, 0.92] slewed by A / D, pure-pursuit steering
 *    with Ld = clamp(4.5 + 0.42 v - 18 |kappa|, 5, 19), longitudinal reference v_safe(s, u) = lerp of three static
 *    no-lane-change envelopes v_in / v_opt / v_out(s) (lateral moves on a straight never create a phantom corner).
 *  - pedal law: no key = 88 % cruise + auto trail-brake to 0.97 v_safe; W = full power and the auto brake is suppressed
 *    (late-braking); S = full brake, 2x harvest, +18 % steer response. Past 1.10 v_safe the fronts lock (grip cut 1.5 s).
 *  - AI tactics (r11AiTactics): TTC < 2.4 s early pull-out instead of braking in the tow; lift-and-coast only when the road
 *    is sealed; per-driver apex bias; dirty-air offset in fast corners.
 *  - wheel-to-wheel rubbing damper (contact hook): parallel side contact at |dv| < 5 m/s -> yaw kick x0.15, v -0.3..0.5.
 *  - spine yaw psi_spine(s) for the broadcast camera (90 m circular Gaussian window) — computed here, read by camera.js. */
(function (root) {
  'use strict';
  const M2 = root.M2 || (root.M2 = {});
  const A = () => M2.Q18R11;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const wrapPi = a => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
  const KEYS = { KeyW: 'W', ArrowUp: 'W', KeyS: 'S', ArrowDown: 'S', KeyA: 'A', ArrowLeft: 'A', KeyD: 'D', ArrowRight: 'D', KeyE: 'E', ShiftLeft: 'E', ShiftRight: 'E' };
  const BIT = { W: 1, S: 2, A: 4, D: 8, E: 16 };
  const H = () => M2.TIME.h_s;

  /* ---------- static envelopes: friction-limited speed along three lateral lanes, no lane change ---------- */
  function envelopes(T, P, opt) {
    const smoothM = opt && opt.smoothM, kf = opt && opt.cornerK;   // R12: curvature smoothing + per-radius corner-speed calibration
    const DS = 1.0, N = Math.ceil(T.TOTAL / DS), half = M2.CAR_BODY.width / 2, uE = A().uMax * (T.HW - half);
    // grip model as in carStepG1: a_max(v) = grip*tyre + downforce_k*v^2 (friction-circle radius). Corner speed solves v^2/R = fL*a_max(v):
    //   v^2 = fL*g0*R / (1 - fL*df*R)  (downforce makes fast corners much faster). Braking uses fB*a_max(v) at the local speed.
    const g0 = P.grip * 0.97, df = P.downforce_k || 0, fL = 0.90, fB = 0.92;
    const vMax = P.v_rev + 2.0;
    const cornerV = Re => { const den = 1 - fL * df * Re; return den <= 0.05 ? vMax : Math.min(vMax, Math.sqrt(fL * g0 * Re / den)); };
    const lanes = [-uE, 0, uE];   // lat for v_in(sg) is resolved per corner below
    const out = { ds: DS, n: N, vin: new Float32Array(N), vopt: new Float32Array(N), vout: new Float32Array(N), kap: new Float32Array(N), psi: new Float32Array(N) };
    // curvature + corner sign per sample
    for (let i = 0; i < N; i++) { const s = i * DS, p = T.primAt(T.norm(s)); out.kap[i] = p.kind === 'A' ? p.sg / p.R : 0; }
    if (smoothM > 0) { const w = Math.max(1, Math.round(smoothM / (2 * DS))), src = Float32Array.from(out.kap);   // R12: box-smoothed curvature (no envelope step at T3 -> T4)
      for (let i = 0; i < N; i++) { let a = 0; for (let k = -w; k <= w; k++) a += src[((i + k) % N + N) % N]; out.kap[i] = a / (2 * w + 1); } }
    // lane radius: inside lane R - uE (sign-aware), outside R + uE, optimal: out-in-out ≈ R + 0.6 uE effective
    const laneV = (i, which) => { const k = out.kap[i]; if (!k) return vMax; const R = 1 / Math.abs(k);
      const Re = which === 'in' ? Math.max(2.5, R - uE) : which === 'out' ? R + uE : R + 0.62 * uE; return kf ? Math.min(vMax, cornerV(Re) * kf(R)) : cornerV(Re); };
    for (const which of ['in', 'opt', 'out']) { const arr = which === 'in' ? out.vin : which === 'opt' ? out.vopt : out.vout;
      for (let i = 0; i < N; i++) arr[i] = laneV(i, which);
      // backward pass (braking): v[i] <= sqrt(v[i+1]^2 + 2 a ds); run twice around the loop for closure
      for (let pass = 0; pass < 2; pass++) for (let j = 2 * N - 1; j >= 0; j--) { const i = j % N, n = (i + 1) % N, vn = arr[n], aBr = fB * (g0 + df * vn * vn); arr[i] = Math.min(arr[i], Math.sqrt(vn * vn + 2 * aBr * DS)); } }
    // spine yaw: circular Gaussian (sigma = win/3) over the heading unit vectors
    const win = A().spineWinM, sg = win / 3, K = Math.ceil(win), W = []; let ws = 0; for (let k = -K; k <= K; k++) { const w = Math.exp(-0.5 * (k / sg) * (k / sg)); W.push(w); ws += w; }
    const th = new Float32Array(N); for (let i = 0; i < N; i++) th[i] = T.poseAt(i * DS).th;
    for (let i = 0; i < N; i++) { let cx = 0, cy = 0; for (let k = -K; k <= K; k++) { const w = W[k + K], j = ((i + k) % N + N) % N; cx += w * Math.cos(th[j]); cy += w * Math.sin(th[j]); } out.psi[i] = Math.atan2(cy, cx); }
    return out;
  }
  function vSafe(E, s, u) { const x = s / E.ds, i = Math.floor(x) % E.n, j = (i + 1) % E.n, f = x - Math.floor(x);
    const L = (a, b) => a + (b - a) * f; const vi = L(E.vin[i], E.vin[j]), vo = L(E.vopt[i], E.vopt[j]), vx = L(E.vout[i], E.vout[j]);
    // u signed toward the corner inside: resolve with the local corner sign; on a straight all three are vMax anyway
    const k = L(E.kap[i], E.kap[j]), ui = k ? clamp(u * Math.sign(k), -1, 1) : 0;   // +1 = inside lane, -1 = outside
    return ui >= 0 ? vo + (vi - vo) * ui : vo + (vx - vo) * (-ui); }
  function vSafeUi(E, s, ui) { const x = s / E.ds, i = ((Math.floor(x) % E.n) + E.n) % E.n, j = (i + 1) % E.n, f = x - Math.floor(x);   // ui: +1 inside lane .. -1 outside lane
    const L = (a, b) => a + (b - a) * f; const vi = L(E.vin[i], E.vin[j]), vo = L(E.vopt[i], E.vopt[j]), vx = L(E.vout[i], E.vout[j]);
    return ui >= 0 ? vo + (vi - vo) * ui : vo + (vx - vo) * (-ui); }
  function kapAt(E, s) { const x = s / E.ds, i = Math.floor(x) % E.n, j = (i + 1) % E.n, f = x - Math.floor(x); return E.kap[i] + (E.kap[j] - E.kap[i]) * f; }
  function psiAt(E, s) { const x = s / E.ds, i = Math.floor(x) % E.n, j = (i + 1) % E.n, f = x - Math.floor(x); const a = E.psi[i], b = a + wrapPi(E.psi[j] - a); return a + (b - a) * f; }

  /* ---------- lifecycle ---------- */
  function init(r) {
    if (r.spec.q18_r11 !== true || !A()) return;
    const P = r.player();
    const S = r.r11 = { held: 0, mode: r.pilot === 'driver' ? 'drive' : 'self', u: 0, du: 0, env: null, lock: 0, late: false, screech: 0, hard: 0, brakeT: 0,
      launch: null, pace: 2, boards: [], evt: {}, stampT: {}, feint: null, lastAutoV: null };
    S.env = envelopes(r.T, P.P);
    // launch window: lights out at kGo
    S.launch = { kGo: r.kGo, armed: true, bite: null, jump: false, boostUntil: 0 };
    r._ev('q18r11_init', { rules: A(), track: r.T.id, total: +r.T.TOTAL.toFixed(2), physicalOnly: true });
    if (r.spec.q18_r12 === true && M2.q18R12 && M2.Q18R12) M2.q18R12.init(r, S);
  }
  /* key edge (called from Run._key before any dispatch; returns true when the key is consumed by R11) */
  function key(r, code, down, inp) {
    const S = r.r11; if (!S) return false;
    const k = KEYS[code];
    if (k) { if (down) { if (inp && inp.repeat) return true; S.held |= BIT[k]; if (k === 'W' && S.launch && S.launch.armed && r.phase !== 'RUNNING') S.launch.pressK = r.k; if (k === 'E' && S.r12 && S.mode === 'drive') M2.q18R12.eTap(r, S); } else S.held &= ~BIT[k];
      if (S.mode === 'drive') return true;   // W/S/A/D/E are all mask bits in drive mode (E = held ERS deploy, see playerCtl)
      return false; }
    if (!down) return false;
    if (code === 'KeyC') { S.mode = S.mode === 'drive' ? 'self' : 'drive'; S.held = 0; S.u = clamp((r.player().lat || 0) / Math.max(0.5, r.T.HW - M2.CAR_BODY.width / 2), -A().uMax, A().uMax); r._ev('q18r11_mode', { mode: S.mode, physicalOnly: true }); return true; }
    if (code === 'KeyQ') { S.pace = (S.pace % 3) + 1; setPace(r, S.pace); return true; }
    return false;
  }
  function setPace(r, n) { const P = r.player(), p = n === 1 ? 'save' : n === 3 ? 'push' : 'std'; if (M2.q13Tyres && M2.q13Tyres.setPace) M2.q13Tyres.setPace(r, P, p); else if (P.agent) P.agent.pace = p; r._ev('q18r11_pace', { pace: p, physicalOnly: true }); }
  function clearHeld(r) { if (r.r11) r.r11.held = 0; }

  /* ---------- player controller (returns a ctrl for the player car, or null to fall through) ---------- */
  function playerCtl(r, c, a, env) {
    const S = r.r11; if (!S || !c.isPlayer) return null;
    if (c.pit || c.crash || (S.mode !== 'drive' && !S.r12)) { if (S.r12) M2.q18R12.idle(r, c); return null; }
    if (S.r12) { if (S.mode === 'drive') return M2.q18R12.playerCtl(r, c, a); const h0 = S.held; S.held = 0; const ctl = M2.q18R12.playerCtl(r, c, a); S.held = h0; return ctl; }   // R12: C = spectate (hands-off controller)
    const C = A(), P = c.P, T = r.T, h = H(), E = S.env, held = S.held, v = c.v;
    const W = !!(held & BIT.W), Sk = !!(held & BIT.S), Ak = !!(held & BIT.A), Dk = !!(held & BIT.D);
    // ---- lateral target u: slew with 0.08 s ease; relax 0.12 /s toward the corner-following line when released
    const want = Ak && !Dk ? -1 : Dk && !Ak ? 1 : 0;   // screen left = -lat? lat > 0 is LEFT of travel in this sim (poseAt: x - sin*lat). A = left = +lat.
    const dir = want === 0 ? 0 : -want;   // A -> +lat (left), D -> -lat (right)
    const duT = dir * C.duRate, k = 1 - Math.exp(-h / C.duEase); S.du += (duT - S.du) * k;
    if (dir === 0) { const kap = kapAt(E, c.s), ins = kap ? Math.sign(kap) : 0; S.du = 0; S.u += (ins * 0.55 - S.u) * Math.min(1, C.uRelax * h); }
    S.u = clamp(S.u + S.du * h, -C.uMax, C.uMax);
    // ---- steering: pure pursuit on the point s + Ld at lateral u * uE
    const half = M2.CAR_BODY.width / 2, uE = T.HW - half, kap = kapAt(E, c.s);
    const Ld = clamp(C.ldA + C.ldB * v - C.ldK * Math.abs(kap), C.ldMin, C.ldMax);
    const q = T.poseAt(c.s + Ld), tA = S.u * uE, tx = q.x - Math.sin(q.th) * tA, ty = q.y + Math.cos(q.th) * tA;
    const ax = tx - c.x, ay = ty - c.y, alpha = wrapPi(Math.atan2(ay, ax) - c.th), ld = Math.max(1e-6, Math.hypot(ax, ay));
    const dmax = P.delta_max_rad;
    let wantD = Math.atan(2 * P.wheelbase * Math.sin(alpha) / ld);
    const mu = c.mu > 0 ? c.mu : P.grip, lim = v > 1 ? Math.min(dmax, Math.atan(P.wheelbase * 0.98 * mu / (v * v))) : dmax;   // friction circle: never ask more than the tyre can deliver
    wantD = clamp(wantD, -lim, lim);
    if (c.beta) wantD = clamp(wantD - M2.SLIDE.steer_couple * c.beta, -dmax, dmax);
    if (S.lock > 0) wantD *= 0.35;   // locked fronts: the car ploughs on
    const rate = dmax / P.t_build_s * (Sk ? C.steerS : 1);
    // ---- longitudinal: v_safe at the current lane, brake point from the envelope
    const vs = vSafe(E, c.s, S.u), vNext = vSafe(E, c.s + Math.max(6, v * 0.55), S.u);
    const over = v / Math.max(1, vs);
    let pedal = 'coast', bv, tv;
    const aDec = 0.92 * (P.grip * 0.97 + (P.downforce_k || 0) * v * v), dStop = Math.max(0, (v * v - vNext * vNext) / (2 * aDec));   // metres needed to reach the lookahead speed
    const brakeDue = v > vNext * C.autoBrakeK && dStop >= Math.max(6, v * 0.55) * 0.92;
    S.late = false;
    if (Sk) { pedal = 'brake'; bv = 1; S.hard = C.harvestS; }
    else if (W) { pedal = 'throttle'; tv = 1; if (brakeDue && over > C.lateK) S.late = true; }
    else if (brakeDue || over > C.autoBrakeK) { pedal = 'brake'; bv = clamp((over - 0.97) * 4 + 0.35, 0.35, 1); }
    else { pedal = 'throttle'; tv = C.cruiseThr; }
    // ---- lock-up: past lockK * v_safe inside a corner the fronts lock for lockSpinS
    const nearArc = kap || kapAt(E, c.s + 8);
    if (W && nearArc && over > C.lockK && S.lock <= 0 && v > 8) { S.lock = C.lockSpinS; r._ev('q18r11_lockup', { s: +c.s.toFixed(1), v: +v.toFixed(2), vs: +vs.toFixed(2), physicalOnly: true }); }
    if (S.lock > 0) { S.lock -= h; c.r11Lock = 0.62; } else c.r11Lock = 0;
    // screech window: late braking zone 1.02..1.10
    S.screech = kap || brakeDue ? clamp((over - C.lateK) / (C.lockK - C.lateK), 0, 1) : 0;
    S.hard = Math.max(0, S.hard - h); c.r11Harvest = Sk ? 2.0 : 1;
    S.lastAutoV = vs;
    // launch bite: W within launchWinS after lights out -> 1.5 s traction bonus; W pressed before lights -> jump penalty
    const L = S.launch; if (L && L.armed && r.phase === 'RUNNING') { L.armed = false; const dt = (r.k - L.kGo) * h;
      if (L.pressK != null && L.pressK < L.kGo - 1) { L.jump = true; r._ev('q18r11_launch', { kind: 'jump', physicalOnly: true }); }
      else if (W && dt <= C.launchWinS) { L.boostUntil = r.t + C.launchBoostS; r._ev('q18r11_launch', { kind: 'bite', dt: +dt.toFixed(3), physicalOnly: true }); } }
    if (L && !L.armed && L.pressK == null && W && L.bite == null && r.t - (L.kGo * h) <= C.launchWinS) { L.bite = true; L.boostUntil = r.t + C.launchBoostS; r._ev('q18r11_launch', { kind: 'bite', dt: +(r.t - L.kGo * h).toFixed(3), physicalOnly: true }); }
    c.r11Runoff = C.runoffDecel;
    const Ek = !!(held & BIT.E);
    if (Ek && c.en && c.en.E > 0.05 * c.en.cap && !c.en.lock && pedal === 'throttle') { c.q18ManualBoostUntilT = r.t + 2 * h; c.q18BoostUntilT = c.q18ManualBoostUntilT; }
    else if (!Ek && c.q18ManualBoostUntilT && c.q18ManualBoostUntilT <= r.t + 2 * h + 1e-9 && S.eHeld) { c.q18ManualBoostUntilT = r.t; }
    S.eHeld = Ek;
    c.r11Launch = L && r.t < L.boostUntil ? C.launchBoostK : L && L.jump && r.t < L.kGo * h + C.jumpPenS + 0.6 ? 0.72 : 1;
    if (r.phase === 'RUNNING') scenes(r, c, S);
    const ctrl = { r: wantD > 0 ? 1 : wantD < 0 ? -1 : 0, sa: { cap: Math.abs(wantD), rin: rate, rout: rate }, tc: true, pedal, bv, tv, r11: true };
    if (r.q18f && r.q18f['q18.0.brakesrc'] === true) ctrl.src = Sk || W ? 'player' : 'auto';   // q18.0.brakesrc：R11 里制动只来自 S（player）或松手后的自动刹车（auto）
    return ctrl;
  }

  /* ---------- emergent arcade scenes (pure trajectory triggers; reuse the R7 stamp machinery via q18r7_outplay) ---------- */
  function scenes(r, c, S) {
    const C = A(), T = r.T, E = S.env, t = r.t, sc = S.sc || (S.sc = { feint: null, lastStamp: {}, dive: null, ole: null, door: null });
    const fire = (scene, o, extra) => { if (sc.lastStamp[scene] && t - sc.lastStamp[scene] < 6) return; sc.lastStamp[scene] = t;
      r._ev('q18r7_outplay', Object.assign({ windowId: 'r11', scene, victimId: o ? o.id : null, punish: 0, r11: true, physicalOnly: true }, extra || {})); };
    // next corner ahead and distance to its braking zone
    let K = null; for (const p of T.prims) { if (p.kind !== 'A') continue; const d = T.fwd(c.s, p.s0); if (d >= 0 && d < 160 && (!K || d < K.d)) K = { p, d }; }
    const nearest = (ahead) => { let best = null; for (const o of r.cars) { if (o === c || o.pit || o.crash) continue; const g = T.fwd(c.s, o.s); const gg = g > T.TOTAL / 2 ? g - T.TOTAL : g; if (ahead ? (gg > 0 && gg < 30) : (gg < 0 && gg > -30)) if (!best || Math.abs(gg) < Math.abs(best.g)) best = { o, g: gg }; } return best; };
    const F = nearest(true), B = nearest(false);
    // (1) ankle breaker: in the 120..50 m zone before a corner, dart > 0.8 m toward the inside of the car ahead, it brakes early, you pull back out within 0.8 s
    if (K && F && K.d < 120 && K.d > 50 && F.g < 14) { const ins = K.p.sg, lat = c.lat;
      if (!sc.feint && ins * (lat - F.o.lat) > 0.8 && ins * (lat - (sc.lat0 == null ? lat : sc.lat0)) > 0.8) sc.feint = { t0: t, o: F.o, lat0: lat, brake0: F.o.ctrl && F.o.ctrl.pedal === 'brake', v0: F.o.v };
      if (sc.feint && t - sc.feint.t0 <= 0.8 && F.o === sc.feint.o && ins * (sc.feint.lat0 - lat) > 0.6 && F.o.ctrl && F.o.ctrl.pedal === 'brake' && !sc.feint.brake0 && c.v >= F.o.v) {
        fire('ankle_breaker', F.o); if (c.en) c.en.E = Math.min(c.en.cap, c.en.E + 0.7 * Math.max(0, (sc.spentE || 0))); sc.spentE = 0; sc.feint = null; }
      if (sc.feint && t - sc.feint.t0 > 0.8) sc.feint = null; }
    else sc.feint = null;
    sc.lat0 = c.lat;
    // (2) cheeky dive: W held into the corner from > 2 m behind, inside, exits the arc ahead of that car, no lock-up, no contact
    if (K && K.d < 6 && F && F.g > 2 && (S.held & BIT.W)) sc.dive = { o: F.o, corner: K.p, t0: t, g0: F.g, lock0: S.lock };
    if (sc.dive) { const p = sc.dive.p = sc.dive.corner, u = T.fwd(p.s0, c.s); if (u > p.length + 4 || t - sc.dive.t0 > 6) { const o = sc.dive.o, g = T.fwd(c.s, o.s), gg = g > T.TOTAL / 2 ? g - T.TOTAL : g;
      if (u > p.length && gg < -1.0 && S.lock <= 0 && !(c.r11Rub && t - c.r11Rub < 4)) fire('cheeky_dive', o, { gapM: +sc.dive.g0.toFixed(2) }); sc.dive = null; } }
    // (3) ole matador: car ahead locks / runs wide in the corner (out > 0.6 or its q18 lock), you are behind within 8 m, brake (S) and exit ahead of it
    if (K && K.d < 2 && F && F.g < 8 && !sc.ole) sc.ole = { o: F.o, corner: K.p, t0: t, wide: false, braked: false };
    if (sc.ole) { const o = sc.ole.o, p = sc.ole.corner, u = T.fwd(p.s0, c.s); if ((o.out || 0) > 0.6 || o.r11Lock) sc.ole.wide = true; if (S.held & BIT.S) sc.ole.braked = true;
      if (u > p.length + 6 || t - sc.ole.t0 > 7) { const g = T.fwd(c.s, o.s), gg = g > T.TOTAL / 2 ? g - T.TOTAL : g; if (sc.ole.wide && sc.ole.braked && gg < -0.5) fire('ole_matador', o); sc.ole = null; } }
    // (4) door slam: a car behind pulls out (|dlat| > body) within 12 m, you move to its side before the braking zone, it is forced to brake hard
    if (K && K.d < 90 && B && B.g > -12) { const o = B.o, side = Math.sign(o.lat - c.lat);
      if (!sc.door && Math.abs(o.lat - c.lat) > M2.CAR_BODY.width && o.v > c.v - 0.5) sc.door = { o, t0: t, side, covered: false };
      if (sc.door && sc.door.o === o) { if (Math.abs(o.lat - c.lat) < 0.6 * M2.CAR_BODY.width && K.d > 8) sc.door.covered = true;
        if (sc.door.covered && o.ctrl && o.ctrl.pedal === 'brake' && (o.ctrl.bv == null || o.ctrl.bv > 0.6) && o.v > c.v + 0.3 && K.d > 10) { fire('door_slam', o); r._ev('q18r8_blocked', { car: o.id, r11: true, physicalOnly: true }); sc.door = null; }
        else if (t - sc.door.t0 > 3) sc.door = null; } }
    else sc.door = null;
  }
  /* ---------- AI tactics: TTC early pull-out / lift-and-coast / dirty-air offset. Returns { lane, lift } hints ---------- */
  function aiTactics(r, c, env, others) {
    const S = r.r11; if (!S) return null; if (S.r12) return M2.q18R12.aiTactics(r, c, env, others);
    const C = A(), T = r.T, mem = (c.ai || {}).mem; if (!mem) return null;
    const st = mem.r11 || (mem.r11 = { pull: 0, side: 0, lac: 0, bias: null });
    if (st.bias == null) { const rng = (c.ai.rng ? c.ai.rng() : Math.random()); st.bias = (rng - 0.5) * 1.2; }   // resident apex bias +-0.6 m
    const half = M2.CAR_BODY.width / 2, s = c.s, kap = kapAt(S.env, s), onStraight = !kap && !kapAt(S.env, s + 12);
    let ahead = null; for (const o of others) { if (o === c || o.pit) continue; const g = T.fwd(s, o.s); if (g > 0 && g < C.ttcGapM && (!ahead || g < ahead.g)) ahead = { o, g }; }
    const out = { bias: st.bias, lift: 0, lane: null };
    if (!ahead) { st.pull = Math.max(0, st.pull - H()); if (st.pull <= 0) st.side = 0; return out; }
    const o = ahead.o, dv = c.v - o.v, ttc = dv > C.ttcDv ? ahead.g / dv : Infinity;
    // corridors: free lateral room left / right of the car ahead
    const roomL = T.HW - half - o.lat, roomR = o.lat + T.HW - half, need = 2 * half + C.corridorM;
    let third = 0; for (const p of others) { if (p === c || p === o || p.pit) continue; const g = T.fwd(s, p.s); if (g > 0 && g < ahead.g + 6 && Math.abs(p.lat - o.lat) > 2 * half) third = p; }
    const sealed = third && Math.min(roomL, roomR) < C.lacClearM;
    if (onStraight && ttc < C.ttcS && !sealed) {
      if (st.pull <= 0) { const atk = c.ai.drv ? (c.ai.drv.style === 'aggressive' ? 1 : 0.6) : 0.7; st.side = roomL >= need && (roomL >= roomR || roomR < need) ? 1 : roomR >= need ? -1 : 0; st.pull = 3.0; st.hot = atk > 0.9 && (c.ai.rng ? c.ai.rng() : 0.5) < 0.35; }
      if (st.side) out.lane = clamp(o.lat + st.side * (2 * half + C.corridorM + 0.15), -(T.HW - half), T.HW - half);
      out.noBrake = true; out.hot = !!st.hot; return out; }
    if (sealed && ahead.g < C.lacGapM) { out.lift = C.lacDecel; return out; }
    if (st.pull > 0 && st.side) { st.pull -= H(); out.lane = clamp(o.lat + st.side * (2 * half + C.corridorM + 0.15), -(T.HW - half), T.HW - half); out.noBrake = ahead.g > 2 * M2.CAR_BODY.length; }
    // dirty air in fast corners (< 0.9 s behind): offset 0.5..0.8 m to clean air
    if (kap && Math.abs(kap) < 1 / 12 && ahead.g < 0.9 * c.v) out.dirtyOff = C.dirtyOffM * (st.side || (kap > 0 ? -1 : 1));
    return out;
  }

  /* ---------- rubbing damper (called from the side-contact branch; returns true when it handled the pair) ---------- */
  function rub(r, a, b, closing, pen) {
    const S = r.r11; if (!S) return false; const C = A();
    if (Math.abs(a.v - b.v) >= C.rubDv) return false;
    const par = Math.abs(wrapPi(a.th - b.th)); if (par > 0.35) return false;
    const loss = Math.min(C.rubLoss, 0.3 + 0.2 * Math.min(1, Math.abs(closing) / 2));
    a.v = Math.max(0, a.v - loss * 0.5); b.v = Math.max(0, b.v - loss * 0.5);
    a.r11Rub = b.r11Rub = r.t;
    return true;
  }

  /* ---------- snapshot view (read-only) ---------- */
  function view(r) { const S = r.r11; if (!S) return null; const P = r.player();
    return Object.assign(S.r12 ? M2.q18R12.view(r, S) : {}, { mode: S.mode, held: S.held, u: +S.u.toFixed(3), late: S.late, screech: +S.screech.toFixed(2), lock: +S.lock.toFixed(2), hard: S.hard > 0, vs: S.lastAutoV != null ? +S.lastAutoV.toFixed(2) : null,
      E: P.en ? +(P.en.E / P.en.cap).toFixed(2) : null, pace: S.pace, launch: S.launch ? { armed: S.launch.armed, bite: !!S.launch.bite || !!(S.launch.boostUntil && r.t < S.launch.boostUntil), jump: S.launch.jump } : null,
      psi: +psiAt(S.env, P.s).toFixed(4), spineK: 1 }); }
  function psiOf(r, s) { const S = r.r11; return S ? psiAt(S.env, s) : null; }
  M2.q18R11 = Object.freeze({ init, key, clearHeld, playerCtl, aiTactics, rub, view, psiOf, setPace, vSafe: (r, s, u) => r.r11 ? vSafe(r.r11.env, s, u) : null, KEYS, BIT,
    _int: Object.freeze({ envelopes, vSafeUi, kapAt, scenes, BIT }) });
})(typeof globalThis !== 'undefined' ? globalThis : this);
