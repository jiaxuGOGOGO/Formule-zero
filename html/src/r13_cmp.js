/* Q18 R13 — comparability layer (presentation only; spec.q18_cmp13 === 'on'). Reads the live snapshot / run log, never writes
 * the simulation. Not loaded by the tunnel worker, not in the rules tables (CMP13 is in EXT_SKIP-equivalent: lower-case object).
 *
 *  - segments: the track's existing pieces (S0 / T1 / X12 / T2 / ...) cut into <= 50 m sub-segments, ordered from the start/finish gate.
 *  - lap timing: from the player's s and sim time t (not wall time), crossing times interpolated between frames; a lap is only
 *    valid if it started at the SF gate while RUNNING and had no recovery / pit / crash. Lap 1 (standing start) is timed from the
 *    first SF crossing, so the first timed lap is the first flying lap.
 *  - personal bests: per segment and whole lap, stored under key = track + build + rules_hash13 + car config + physics switches.
 *    A different build / rules / config = a different key: old bests are kept but never compared or shown as "best".
 *  - live delta: cumulative time vs the best lap at each segment boundary (s, 2 decimals).
 *  - ghost: the best lap is stored as { spec, build, rules_hash13, inputs up to lap end, lap start/end tick }. A second Run is
 *    rebuilt from those inputs with the normal replay path (M2.Run + handle(replay)), advanced in small time slices per frame so the
 *    live frame never stalls; its player pose in [kStart, kEnd] is the ghost (reference only; it is not a car in the live run).
 *    Before the ghost is shown, the rebuilt pose at kEnd must match the stored one (replay check); otherwise no ghost. */
(function (root) {
  'use strict';
  const M2 = root.M2 || (root.M2 = {});
  const SEG_M = 50, LS_KEY = 'q18_r13_best_v1', GHOST_MS = 4, TRACE_EVERY = 2;
  const f2 = x => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(2);
  const fmt = t => t == null ? '—' : (Math.floor(t / 60) ? Math.floor(t / 60) + ':' : '') + (t % 60).toFixed(2).padStart(Math.floor(t / 60) ? 5 : 1, '0');

  /* ---------- segments ---------- */
  function segments(T) {
    const sf = (T.gates || []).find(g => g.id === 'SF'), s0 = sf ? sf.s : 0, L = T.TOTAL, rel = s => ((s - s0) % L + L) % L;
    const cuts = new Set([0]);
    for (const p of T.prims) { cuts.add(rel(p.s0)); const n = Math.max(1, Math.round(p.length / SEG_M)); for (let i = 1; i < n; i++) cuts.add(rel(p.s0 + p.length * i / n)); }
    const xs = Array.from(cuts).map(x => +x.toFixed(3)).sort((a, b) => a - b).filter((x, i, a) => i === 0 || x - a[i - 1] > 1.0);
    const segs = xs.map((x, i) => { const x1 = i + 1 < xs.length ? xs[i + 1] : L, mid = (x + x1) / 2, sm = (s0 + mid) % L, p = T.primAt(T.norm(sm));
      return { i, d0: x, d1: x1, len: x1 - x, prim: p ? p.id : '?', name: p ? p.id + (p.length > SEG_M * 1.5 ? '·' + (Math.floor(((sm - p.s0 + L) % L) / p.length * Math.max(1, Math.round(p.length / SEG_M))) + 1) : '') : '?' }; });
    return { s0, L, rel, segs };
  }

  /* ---------- lap timer (pure; fed with (t, s, flags) samples) ---------- */
  function newTimer(SG) { return { SG, lap: null, laps: [], prev: null, lapN: 0 }; }
  function feed(TM, t, s, fl) {   // fl: { running, pit, crash, recoveries }
    const SG = TM.SG, d = SG.rel(s), p = TM.prev; TM.prev = { t, d, rec: fl.recoveries };
    if (!fl.running) { if (TM.lap) TM.lap.invalid = TM.lap.invalid || 'not_running'; return null; }
    if (!p) return null;
    const dd = d - p.d, wrapped = dd < -SG.L / 2, jump = Math.abs(dd) > 30 && !wrapped;
    if (jump) { if (TM.lap) TM.lap.invalid = 'teleport'; return null; }
    if (fl.recoveries !== p.rec || fl.pit || fl.crash) { if (TM.lap) TM.lap.invalid = TM.lap.invalid || (fl.pit ? 'pit' : fl.crash ? 'crash' : 'recovery'); }
    let done = null;
    if (wrapped) {   // SF crossing: interpolate t0
      const u = (SG.L - p.d) / ((SG.L - p.d) + d), tc = p.t + u * (t - p.t);
      if (TM.lap) { closeSeg(TM, SG.segs.length - 1, tc); TM.lap.t1 = tc; TM.lap.time = +(tc - TM.lap.t0).toFixed(4); done = TM.lap; TM.laps.push(done); }
      TM.lapN += 1; TM.lap = { n: TM.lapN, t0: tc, cum: new Array(SG.segs.length).fill(null), seg: new Array(SG.segs.length).fill(null), next: 1, invalid: null, kStart: null, kEnd: null };
    } else if (TM.lap) {   // segment boundaries crossed between p.d and d
      while (TM.lap.next < SG.segs.length && d >= SG.segs[TM.lap.next].d0) { const b = SG.segs[TM.lap.next].d0, u = (b - p.d) / Math.max(1e-6, d - p.d), tc = p.t + u * (t - p.t); closeSeg(TM, TM.lap.next - 1, tc); TM.lap.next += 1; }
    }
    return done;
  }
  function closeSeg(TM, i, tc) { const L = TM.lap, c = +(tc - L.t0).toFixed(4); L.cum[i] = c; L.seg[i] = +(c - (i > 0 ? (L.cum[i - 1] || 0) : 0)).toFixed(4); }

  /* ---------- bests (storage keyed by build + rules + config + switches) ---------- */
  const mem = {};
  function store() { try { return root.localStorage ? JSON.parse(root.localStorage.getItem(LS_KEY) || '{}') : mem; } catch (e) { return mem; } }
  function save(all) { try { if (root.localStorage) root.localStorage.setItem(LS_KEY, JSON.stringify(all)); else Object.assign(mem, all); } catch (e) { /* quota: keep in memory */ Object.assign(mem, all); } }
  function keyOf(r) {
    const sp = r.spec, e = M2.q18R12 && M2.q18R12.eff ? M2.q18R12.eff(r) : {}, phys = [e.q18_lock12, e.q18_e12, e.q18_ped13, e.q18_rescue13, e.q18_ol13].join(',');
    const parts = { track: r.T.id, build: M2.BUILD ? M2.BUILD.id : '?', rules13: M2.replay.rulesHash13For(r), cfg: r.cfg.config_id + '|' + r.cfg.params_hash, mode: sp.mode, ai: r.aiLevel ? r.aiLevel.id : null, phys };
    return { key: Object.values(parts).join('#'), parts };
  }

  /* ---------- per-run state ---------- */
  const ST = { runId: null, TM: null, SG: null, key: null, best: null, segBest: null, otherKeys: 0, ghost: null, hud: null, lastDelta: null, deltaAt: -1, flash: null, lapsDone: 0, pbSeg: null, lastLap: null };
  function ensure(r) {
    if (ST.runId === r.spec.run_id && ST.TM) return;
    const SG = segments(r.T), K = keyOf(r), all = store(), rec = all[K.key] || null;
    Object.assign(ST, { runId: r.spec.run_id, TM: newTimer(SG), SG, key: K, best: rec && rec.best ? rec.best : null, segBest: rec && rec.segBest ? rec.segBest : new Array(SG.segs.length).fill(null),
      otherKeys: Object.keys(all).filter(k => k !== K.key && all[k].parts && all[k].parts.track === r.T.id).length, ghost: null, lastDelta: null, deltaAt: -1, flash: null, lapsDone: 0, pbSeg: null, lastLap: null });
    if (rec && rec.ghost) ghostStart(r, rec.ghost);
  }
  function onLap(r, lap, cachedRules) {
    ST.lapsDone += 1; ST.lastLap = lap;
    if (lap.invalid) return;
    const all = store(), rec = all[ST.key.key] || { parts: ST.key.parts, best: null, segBest: new Array(ST.SG.segs.length).fill(null), laps: 0 };
    rec.laps = (rec.laps || 0) + 1; let pb = false, pbSegs = [];
    for (let i = 0; i < lap.seg.length; i++) if (lap.seg[i] != null && (rec.segBest[i] == null || lap.seg[i] < rec.segBest[i])) { rec.segBest[i] = lap.seg[i]; pbSegs.push(i); }
    if (!rec.best || lap.time < rec.best.time) { pb = true; rec.best = { time: lap.time, cum: lap.cum.slice(), seg: lap.seg.slice(), lap: lap.n, at: Date.now() };
      // ghost record: everything the replay path needs (spec + all inputs up to lap end + build + rules); pose at kEnd for the replay check
      const P = r.player(), inputs = r.log.inputs.filter(x => x.t_eff == null || x.t_eff <= lap.kEnd * M2.TIME.h_s + 1e-9).map(x => Object.assign({}, x));
      rec.ghost = { spec: JSON.parse(JSON.stringify(r.spec)), build: M2.BUILD ? M2.BUILD.id : null, rules_hash13: cachedRules == null ? M2.replay.rulesHash13For(r) : cachedRules, kStart: lap.kStart, kEnd: lap.kEnd, t0: lap.t0, time: lap.time, inputs, endPose: [P.x, P.y, P.th] };
      ghostStart(r, rec.ghost, cachedRules); }
    all[ST.key.key] = rec; save(all); ST.best = rec.best; ST.segBest = rec.segBest.slice(); ST.pbSeg = pbSegs; ST.flash = { t: r.t, pb, n: lap.n, time: lap.time };
  }

  /* ---------- ghost: rebuild the best lap's run from its inputs (sliced), then read the player pose per tick ---------- */
  function ghostStart(r, g, cachedRules) {
    if (!g || g.build !== (M2.BUILD ? M2.BUILD.id : null) || g.rules_hash13 !== (cachedRules == null ? M2.replay.rulesHash13For(r) : cachedRules)) { ST.ghost = { state: 'skipped', why: 'build/rules differ' }; return; }
    try { const cur0 = M2.TYRE_CUR, run = new M2.Run(g.spec); M2.TYRE_CUR = cur0; ST.ghost = { state: 'building', run, g, i: 0, poses: null }; }
    catch (e) { ST.ghost = { state: 'error', why: String(e && e.message || e) }; }
  }
  function ghostStep(deadlineMs, sliceTicks) {   // Check the existing budget after each bounded tick slice, not after 60 ticks.
    const G = ST.ghost; if (!G || G.state !== 'building') return;
    const run = G.run, ins = G.g.inputs, H = M2.TIME.h_s, t1 = typeof performance !== 'undefined' ? performance.now() + deadlineMs : null, cur0 = M2.TYRE_CUR;   // M2.TYRE_CUR is process-global: restore after stepping the ghost
    try { while (run.k < G.g.kEnd && !run.end) {
      // feed every input whose logged t_eff is due (same rule as M2.replay.replayRun: handle() then advanceTo(t_eff))
      while (G.i < ins.length && (ins[G.i].t_eff == null || ins[G.i].t_eff <= run.t)) {   // strict (<=): handle() throws if t_eff_logged < run.t
        const rec = ins[G.i++], o = {}; for (const f of M2.replay.INPUT_FIELDS) if (rec[f] !== undefined) o[f] = rec[f]; run.handle(Object.assign(o, { t_eff_logged: rec.t_eff }), { replay: true }); }
      const nextT = G.i < ins.length ? ins[G.i].t_eff : Infinity;
      // never step past a pending input: advance to its exact time (advanceTo, as the replay path does), else a bounded chunk
      const batch = sliceTicks || 60;
      if (nextT - run.t <= batch * H + 1e-9) run.advanceTo(Math.min(nextT, G.g.kEnd * H));
      else run.advanceToTick(Math.min(G.g.kEnd, run.k + batch));
      if (t1 != null && performance.now() > t1) return;
    } } catch (e) { ST.ghost = { state: 'error', why: String(e && e.message || e) }; return; } finally { M2.TYRE_CUR = cur0; }
    // done: collect player poses for ticks in [kStart, kEnd] from the trace (every TRACE_EVERY ticks) and check the end pose
    const tr = run.log.trace, P = run.player(), pose = [P.x, P.y, P.th], ok = pose.every((v, i) => Math.abs(v - G.g.endPose[i]) < 1e-6);
    if (!ok) { ST.ghost = { state: 'mismatch', why: 'replayed pose at kEnd differs from the stored one' }; return; }
    const poses = []; for (const row of tr) { if (row[0] < G.g.kStart) continue; if (row[0] > G.g.kEnd) break; poses.push([row[0], row[1], row[2], row[3]]); }
    ST.ghost = { state: 'ready', poses, kStart: G.g.kStart, kEnd: G.g.kEnd, t0: G.g.t0, time: G.g.time, verified: true };
  }
  function ghostPose(r, snap) {
    const G = ST.ghost; if (!G || G.state !== 'ready' || !ST.TM || !ST.TM.lap || snap.phase !== 'RUNNING') return null;
    const tl = snap.t - ST.TM.lap.t0; if (tl < 0 || tl > G.time + 0.5) return null;
    const k = G.kStart + tl / M2.TIME.h_s, P = G.poses; if (!P.length) return null;
    let lo = 0, hi = P.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (P[m][0] < k) lo = m + 1; else hi = m; }
    const b = P[lo], a = P[Math.max(0, lo - 1)], u = b[0] === a[0] ? 0 : (k - a[0]) / (b[0] - a[0]), dth = Math.atan2(Math.sin(b[3] - a[3]), Math.cos(b[3] - a[3]));
    return { x: a[1] + (b[1] - a[1]) * u, y: a[2] + (b[2] - a[2]) * u, th: a[3] + dth * u };
  }

  /* ---------- frame ---------- */
  function frame(r, snap, ctx) {
    if (!r || !snap || !snap.r11) return;
    ensure(r);
    const P = snap.cars.find(c => c.isPlayer); if (!P) return;
    const TM = ST.TM, lapBefore = TM.lap;
    const done = feed(TM, snap.t, P.s, { running: snap.phase === 'RUNNING' && snap.r11.mode === 'drive', pit: !!P.pit, crash: !!P.crash, recoveries: P.recoveries || 0 });
    if (TM.lap && TM.lap.kStart == null) TM.lap.kStart = snap.k;
    if (done) { done.kEnd = snap.k; onLap(r, done, ctx && ctx.ghostSlice ? ST.key.parts.rules13 : null); }
    // live delta at each completed boundary
    if (TM.lap && ST.best) { const i = TM.lap.next - 2; if (i >= 0 && i !== ST.deltaAt && TM.lap.cum[i] != null && ST.best.cum[i] != null) { ST.lastDelta = +(TM.lap.cum[i] - ST.best.cum[i]).toFixed(2); ST.deltaAt = i; } }
    if (!TM.lap || TM.lap.next <= 1) { if (lapBefore !== TM.lap) { ST.lastDelta = null; ST.deltaAt = -1; } }
    if (ctx && ctx.live && ctx.ghost !== false) ghostStep(GHOST_MS, ctx.ghostSlice ? 1 : 60);   // q18.0.ghost 关：不推进幽灵车的重建
    if (root.document) hud(snap, P);
  }

  /* ---------- HUD ---------- */
  const CSS = '#r13Cmp{position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:41;pointer-events:none;font-family:system-ui,"Microsoft YaHei",sans-serif;color:#fff;text-align:center}' +
    '#r13Cmp .d{font-size:34px;font-weight:900;letter-spacing:1px;text-shadow:0 2px 6px rgba(0,0,0,.8);min-height:40px}#r13Cmp .d.g{color:#5df28a}#r13Cmp .d.r{color:#ff6b57}#r13Cmp .d.n{color:#cfd6df;font-size:18px;font-weight:600}' +
    '#r13Cmp .l{font-size:13px;color:#dfe6ee;text-shadow:0 1px 3px rgba(0,0,0,.8)}#r13Cmp .l b{color:#fff}#r13Cmp .segs{display:flex;gap:2px;justify-content:center;margin-top:4px}#r13Cmp .segs i{display:block;width:9px;height:6px;background:rgba(255,255,255,.18);border-radius:1px}' +
    '#r13Cmp .segs i.pb{background:#c77dff}#r13Cmp .segs i.g{background:#5df28a}#r13Cmp .segs i.r{background:#ff6b57}#r13Cmp .segs i.cur{outline:1px solid #fff}#r13Cmp .flash{font-size:16px;font-weight:800;color:#ffe14d;text-shadow:0 2px 6px rgba(0,0,0,.8)}' +
    '#r13Resc{position:fixed;left:50%;top:26%;transform:translateX(-50%);z-index:42;pointer-events:none;padding:8px 18px;border:2px solid #ff9a3c;border-radius:8px;background:rgba(60,20,0,.78);color:#ffd08a;font:800 22px/1.2 system-ui,"Microsoft YaHei",sans-serif;letter-spacing:2px;display:none}';
  function hud(snap, P) {
    let H = ST.hud;
    if (!H) { const st = root.document.createElement('style'); st.textContent = CSS; root.document.head.appendChild(st);
      const box = root.document.createElement('div'); box.id = 'r13Cmp'; box.innerHTML = '<div class="d n"></div><div class="l"></div><div class="segs"></div><div class="flash"></div>'; root.document.body.appendChild(box);
      const rs = root.document.createElement('div'); rs.id = 'r13Resc'; rs.textContent = '⚠ 辅助介入 · 自动刹车'; root.document.body.appendChild(rs);
      H = ST.hud = { box, d: box.children[0], l: box.children[1], segs: box.children[2], flash: box.children[3], rs, last: {} }; }
    const set = (k, el, prop, v) => { if (H.last[k] === v) return; H.last[k] = v; if (prop === 'text') el.textContent = v; else if (prop === 'cls') el.className = v; else if (prop === 'html') el.innerHTML = v; else el.style[prop] = v; };
    const r11 = snap.r11, show = r11 && r11.mode === 'drive' && snap.phase !== 'ENDED';
    set('bd', H.box, 'display', show ? 'block' : 'none'); set('rs', H.rs, 'display', r11 && r11.rescue ? 'block' : 'none');
    if (!show) return;
    const TM = ST.TM, lap = TM.lap, cur = lap && snap.phase === 'RUNNING' ? snap.t - lap.t0 : null;
    if (ST.best && ST.lastDelta != null) { set('dt', H.d, 'text', f2(ST.lastDelta) + ' s'); set('dc', H.d, 'cls', 'd ' + (ST.lastDelta < -0.005 ? 'g' : ST.lastDelta > 0.005 ? 'r' : 'n')); }
    else if (ST.best) { set('dt', H.d, 'text', lap ? '对比最好圈 ' + fmt(ST.best.time) : ''); set('dc', H.d, 'cls', 'd n'); }
    else { set('dt', H.d, 'text', lap ? (ST.otherKeys ? '本构建还没有最好圈（其他构建/规则的记录不参与比较）' : '第一个有效圈建立最好圈') : ''); set('dc', H.d, 'cls', 'd n'); }
    const theo = ST.segBest && ST.segBest.every(x => x != null) ? ST.segBest.reduce((a, b) => a + b, 0) : null;
    set('lt', H.l, 'html', '圈 <b>' + (lap ? fmt(cur) : '—') + '</b> · 上圈 <b>' + fmt(ST.lastLap ? ST.lastLap.time : null) + (ST.lastLap && ST.lastLap.invalid ? '（无效）' : '') + '</b> · 最好 <b>' + fmt(ST.best ? ST.best.time : null) + '</b> · 理论 <b>' + fmt(theo) + '</b>' +
      (ST.ghost && ST.ghost.state === 'ready' ? ' · 幽灵' : ST.ghost && ST.ghost.state === 'building' ? ' · 幽灵生成中' : ''));
    const n = ST.SG.segs.length; let html = '';
    for (let i = 0; i < n; i++) { let c = ''; if (lap && lap.seg[i] != null) { const b = ST.segBest[i]; c = ST.pbSeg && lap.n === ST.lapsDone + 1 ? '' : ''; c = b != null && lap.seg[i] <= b + 1e-6 ? 'pb' : ST.best && ST.best.seg[i] != null ? (lap.seg[i] < ST.best.seg[i] ? 'g' : 'r') : ''; }
      if (lap && i === lap.next - 1) c += ' cur'; html += '<i class="' + c.trim() + '"></i>'; }
    set('sg', H.segs, 'html', html);
    const fl = ST.flash && snap.t - ST.flash.t < 3.5 ? (ST.flash.pb ? '新最好圈 ' + fmt(ST.flash.time) : '圈 ' + ST.flash.n + '：' + fmt(ST.flash.time) + (ST.best ? '（' + f2(ST.flash.time - ST.best.time) + '）' : '')) : '';
    set('fl', H.flash, 'text', fl);
  }

  function summary() { return ST.TM ? { key: ST.key ? ST.key.parts : null, laps: ST.TM.laps.map(l => ({ n: l.n, time: l.time, invalid: l.invalid, seg: l.seg })), best: ST.best, segBest: ST.segBest, otherKeys: ST.otherKeys, ghost: ST.ghost ? { state: ST.ghost.state, why: ST.ghost.why || null, verified: !!ST.ghost.verified } : null, segments: ST.SG.segs.map(s => ({ name: s.name, d0: +s.d0.toFixed(1), len: +s.len.toFixed(1) })) } : null; }
  function state() { return ST; }
  M2.r13Cmp = { segments, newTimer, feed, keyOf, frame, ghostPose, summary, state, LS_KEY };
})(typeof globalThis !== 'undefined' ? globalThis : this);
