/* Q13 AI-only strategy. Shared physical tyres/energy; no distance, speed or rank edits. */
(function (root) {
  'use strict';
  const M2 = root.M2, FLOOR = 0.12;
  const enabled = r => r.spec.q13 === true && !!r.q12Route && !!r.q13Tyres && r.age14 && r.laps === (r.spec.q18_r11 === true && M2.Q18R11 ? M2.Q18R11.laps : 12) && !!r.T.pit && !r.wet;
  const eligible = (r, c) => enabled(r) && !!c.ai && !c.isPlayer;
  const cap = (r, id) => r.age14Caps[id] || r.age14Caps.T0;
  const label = ids => ids.map(id => ({ T1: '软', T0: '中', T2: '硬' }[id] || id)).join('→');
  const progress = (r, c) => c.passes < 1 ? 0 : c.age14.lastLap + r.T.fwd(r.T.gates[0].s, c.s) / r.T.TOTAL;
  function event(r, c, type, extra, text) {
    const q = c.q13Pit;
    const data = Object.assign({ car: c.id, name: c.name, driver: c.ai.drv.who,
      strategy: q.strategy, route: q.route.join('-'), target: q.targetCompleted,
      stop: c.pits.length + 1, lap: r.lapOf(c), age: c.age14.age,
      remainingPct: +(100 * (1 - c.wear)).toFixed(2), reason: 'own_state' }, extra || {});
    r._ev(type, data);
    if (text) r._notice('radio', text, Object.assign({ q13: true, event: type }, data));
    return data;
  }
  function init(r) {
    if (!enabled(r)) return;
    for (const c of r.cars) {
      if (!eligible(r, c) || c.q13Pit) continue;
      const d = c.ai.drv, two = d.aggr >= 0.65 && d.tyre >= 1;
      const hard = !two && (d.tyre <= 0.92 || d.aggr < 0.4);
      const route = two ? ['T1', 'T1', 'T1'] : hard ? ['T2', 'T1'] : ['T0', 'T0'];
      const stints = two ? [4, 4, 4] : hard ? [7, 5] : [6, 6];
      r._setTyre(c, route[0]); c.tyre0 = route[0];
      c.age14.goalStops = route.length - 1; c.age14.startTyre = route[0];
      c.q13Pit = { strategy: two ? 'SSS' : hard ? 'HS' : 'MM', route, stints,
        plannedStops: route.length - 1, targetCompleted: stints[0], pace: 'std',
        mode: 'stint', pursuit: false, call: null, service: null, checks: [],
        lastCheckKey: null, ratePerLap: null, entry: null, control: null, energy: null,
        observation: null, baseRate: null, exposure: 0, normalizedWear: 0, rollingRatio: 1 };
      event(r, c, 'q13_pit_plan', { reason: 'driver_personality', stints: stints.slice(),
        aggression: d.aggr, tyreCare: d.tyre }, null);
    }
  }
  // Normalize actual abrasion by the pace/heat used during each physical interval.
  // rollingM is v*dt tread exposure, unlike gate-clamped race distance c.dist.
  function observe(r, c) {
    const q = c.q13Pit, t = c.q13Tyre, p = progress(r, c), o = q.observation;
    if (o && o.stint === t.stint) {
      const ds = t.rollingM - o.m, dw = c.wear - o.wear, dp = p - o.progress;
      if (ds > 0 && dw >= 0) {
        const rules = M2.q13Tyres.rules;
        const heat = 1 + Math.max(0, t.tempC - rules.highC) * 0.012;
        q.exposure += ds;
        q.normalizedWear += dw / (rules.paceWear[q.pace] * heat);
        if (q.exposure > r.T.TOTAL * 0.15) q.baseRate = q.normalizedWear / q.exposure * r.T.TOTAL;
        if (dp > 0 && dp < 0.05) q.rollingRatio = Math.max(0.98, Math.min(1.08,
          q.rollingRatio * 0.98 + ds / (dp * r.T.TOTAL) * 0.02));
      }
    }
    q.observation = { stint: t.stint, m: t.rollingM, wear: c.wear, progress: p };
  }
  function rate(r, c, id, pace, hot) {
    const q = c.q13Pit, rules = M2.q13Tyres.rules;
    const base = q.baseRate == null ? M2.q13Tyres.predictPerLap(c, c.tyre, 'std') /
      (1 + Math.max(0, c.q13Tyre.tempC - rules.highC) * 0.012) : q.baseRate;
    const heat = hot ? 1 + Math.max(0, c.q13Tyre.tempC - rules.highC) * 0.012 : 1;
    return base * rules.perLap[id] / rules.perLap[c.tyre] * rules.paceWear[pace] * heat * q.rollingRatio;
  }
  function window(r, c, atEntry) {
    const T = r.T, a = c.age14;
    const toEntry = atEntry ? 0 : T.fwd(c.s, T.pit.s_in);
    const toLine = T.fwd(c.s, T.gates[0].s);
    const crossBefore = !atEntry && c.passes >= 1 && toLine < toEntry ? 1 : 0;
    const oldCross = T.fwd(T.pit.s_in, T.gates[0].s) <= (r.pitBoxes ? r.box.us[c.box] : r._pitGeom().uBox) ? 1 : 0;
    const completedAtService = a.lastLap + crossBefore + oldCross;
    const exitCross = T.fwd(T.pit.s_in, T.gates[0].s) <= r._pitGeom().L ? 1 : 0;
    const exitPhase = T.fwd(T.gates[0].s, T.pit.s_out) / T.TOTAL;
    const freshLaps = Math.max(0, r.laps - completedAtService);
    const freshRolling = Math.max(0, r.laps - a.lastLap - crossBefore - exitCross - exitPhase);
    const per = rate(r, c, c.tyre, c.q13Pit.pace, true);
    const remainingAtEntry = 1 - c.wear - per * toEntry / T.TOTAL;
    return { nextEntryLap: r.lapOf(c) + crossBefore, oldCross, crossBefore,
      completedAtService, freshLaps, freshRolling, exitPhase, ageAtService: a.age + crossBefore + oldCross,
      cap: cap(r, c.tyre), toEntry, perLap: per, remainingAtEntry,
      remainingNextEntry: remainingAtEntry - rate(r, c, c.tyre, 'save', false) };
  }
  // Both legal age AND each compound's physical 12% reserve must cover the tail.
  // Keep the original cumulative target; an undercut must not silently lengthen soft5 at push pace.
  function continuation(r, c, w) {
    const q = c.q13Pit, leftStops = Math.max(0, q.plannedStops - c.pits.length - 1);
    const next = q.route[c.pits.length + 1] || c.tyre;
    const ids = [next, 'T2', 'T0', 'T1'].filter((x, i, a) => a.indexOf(x) === i);
    const fits = (id, age, rolling) => age <= cap(r, id) && 1 - rate(r, c, id, 'save', false) * rolling >= FLOOR + 0.02;
    for (const id of ids) {
      if (!leftStops && fits(id, w.freshLaps, w.freshRolling)) return { to: id, nextTarget: r.laps, cover: [w.freshLaps] };
      if (leftStops === 1) {
        const tail = q.route[q.route.length - 1];
        const target = q.stints[0] + q.stints[1];
        const k = target - w.completedAtService, rest = r.laps - target;
        if (k > 0 && fits(id, k, Math.max(0, k - w.exitPhase)) && fits(tail, rest, rest))
          return { to: id, nextTarget: target, cover: [k, rest] };
      }
    }
    return null;
  }
  function call(r, c, atEntry) {
    if (!eligible(r, c)) return false;
    init(r);
    const q = c.q13Pit;
    if (c.pit || c.crash || c.finished || c.passes < 1 || r.lapOf(c) >= r.laps) return false;
    observe(r, c);
    const w = window(r, c, atEntry), route = continuation(r, c, w);
    q.entry = w; q.ratePerLap = w.perLap;
    const finishRolling = Math.max(0, r.laps - progress(r, c));
    const legalFinish = c.age14.age + (r.laps - c.age14.lastLap) <= w.cap;
    const wearFinish = 1 - c.wear - rate(r, c, c.tyre, 'save', false) * finishRolling;
    if (c.pits.length >= q.plannedStops && legalFinish && wearFinish >= FLOOR) return false;
    let rival = null;
    for (const o of r.cars) {
      if (o === c || o.finished || o.crash || o.pit || Math.abs(o.dist - c.dist) >= r.T.TOTAL / 2) continue;
      const d = r.T.fwd(c.s, o.s), dt = d / Math.max(5, c.v);
      if (d > 0.3 && dt < 1.25 && 1 - o.wear < 0.32 && (!rival || d < rival.d)) rival = { o, d, dt };
    }
    let reason = null;
    if (!legalFinish && w.ageAtService + 1 > w.cap) reason = 'legal_last_entry';
    else if (w.remainingAtEntry <= FLOOR) reason = 'wear_boundary';
    else if (w.remainingNextEntry < FLOOR) reason = 'avoid_empty_extra_lap';
    else if (c.pits.length < q.plannedStops && w.completedAtService >= q.targetCompleted) reason = 'planned_stint';
    else if (rival && c.wear > 0.65 && c.ai.drv.aggr >= 0.5 && w.completedAtService === q.targetCompleted - 1 && route && route.to === q.route[c.pits.length + 1]) reason = 'near_rival_undercut';
    const check = Object.assign({ k: r.k, atEntry: !!atEntry, reason, legalCoverage: !!route,
      target: q.targetCompleted, stop: c.pits.length + 1, wearFinish }, w);
    const key = [c.pits.length, w.nextEntryLap, !!atEntry, reason].join(':');
    if (q.lastCheckKey !== key) { q.checks.push(check); if (q.checks.length > 48) q.checks.shift(); q.lastCheckKey = key; }
    if (!reason) return false;
    if (!route && !['wear_boundary', 'avoid_empty_extra_lap', 'legal_last_entry'].includes(reason)) return false;
    const choice = route || { to: 'T2', nextTarget: Math.min(r.laps, w.completedAtService + cap(r, 'T2')), cover: [Math.min(w.freshLaps, cap(r, 'T2'))] };
    // Emergency calls remain real: never suppress a physically necessary stop.
    if (!route) q.plannedStops = c.pits.length + 1 + Math.max(0, Math.ceil(w.freshLaps / cap(r, 'T2')) - 1);
    c.pitReq = choice.to; c.pitBy = 'q13'; q.mode = 'pit_called'; q.pace = 'save';
    if (!q.call || q.call.stop !== c.pits.length + 1) {
      q.call = event(r, c, 'q13_pit_call', { reason, to: choice.to, atEntry: !!atEntry,
        entryLap: w.nextEntryLap, completedAtService: w.completedAtService,
        remainingAtEntryPct: +(100 * w.remainingAtEntry).toFixed(2),
        remainingNextEntryPct: +(100 * w.remainingNextEntry).toFixed(2),
        legalCoverage: !!route, coverage: choice.cover, vs: reason === 'near_rival_undercut' ? rival.o.id : null },
        c.name + '请求进站：' + label([c.tyre, choice.to]) + '，' +
        ({ wear_boundary: '真实胎况接近边界', avoid_empty_extra_lap: '保胎仍不足以多跑一圈',
          legal_last_entry: '最后合法入口', planned_stint: '执行本车胎段计划', near_rival_undercut: '旧胎近身对手触发 undercut' }[reason]));
    }
    q.pendingTarget = choice.nextTarget;
    return true;
  }
  function service(r, c, rec) {
    if (!eligible(r, c) || !c.q13Pit) return null;
    const q = c.q13Pit;
    q.service = { k: r.k, t: r.t, stop: c.pits.length, from: rec.from, to: rec.to,
      ageBefore: rec.age14 && rec.age14.age_before, completed: c.age14.lastLap, remainingBefore: 1 - rec.wear_before };
    q.targetCompleted = q.pendingTarget == null ? r.laps : q.pendingTarget;
    q.route[c.pits.length] = rec.to; q.mode = 'serviced'; q.pace = 'std';
    q.call = null; q.observation = null; q.baseRate = null; q.exposure = 0; q.normalizedWear = 0;
    return { name: c.name, strategy: q.strategy, route: q.route.join('-'),
      target: q.targetCompleted, stop: c.pits.length, reason: 'actual_service', q13: true };
  }
  function exit(r, c) {
    if (!eligible(r, c) || !c.q13Pit) return;
    const q = c.q13Pit;
    q.pursuit = q.strategy === 'SSS' && c.tyre === 'T1' && c.pits.length === 2;
    q.mode = q.pursuit ? 'pursuit' : 'stint'; q.exitRolling = c.q13Tyre.rollingM; q.exitT = r.t;
    if (q.pursuit) event(r, c, 'q13_pursuit', { stop: c.pits.length,
      reason: 'fresh_soft_actual_exit', phase: 'start', target: 'attack_real_track',
      serviceK: q.service.k }, c.name + '第二次真实出站，新软胎预算内追击；尚不代表已经追上。');
  }
  function control(r, c, ctl, lv, env) {
    if (!eligible(r, c) || !c.q13Pit) return { ctl, lv };
    const q = c.q13Pit; observe(r, c);
    const safe = !c.pit && !c.crash && !c.finished && !c.spin && !r.sc && !env.calm && c.vCap == null &&
      !(c.out > (c.kerb || 0)) && Math.abs(c.beta || 0) < ctl.beta_lift && c.errK == null;
    const remaining = 1 - c.wear, w = window(r, c, false);
    const left = q.targetCompleted >= r.laps ? Math.max(0, r.laps - progress(r, c)) :
      w.toEntry / r.T.TOTAL + Math.max(0, q.targetCompleted - w.completedAtService);
    const budget = (remaining - FLOOR - 0.035) / Math.max(0.05, left);
    const std = rate(r, c, c.tyre, 'std', false), pushRate = rate(r, c, c.tyre, 'push', true);
    const travel = Math.max(0, c.q13Tyre.rollingM - (q.exitRolling || 0));
    const rhythm = travel / r.T.TOTAL % 1 < 0.38;
    // Attack only a real 38% rolling window; the rest is save, not an imaginary full-push stint.
    const attackRate = pushRate * 0.38 + rate(r, c, c.tyre, 'save', false) * 0.62;
    const push = q.pursuit && safe && !c.pitReq && remaining > 0.25 && travel > 8 && rhythm && budget > attackRate;
    q.pace = c.pitReq || remaining <= FLOOR + 0.035 || budget < std ? 'save' : push ? 'push' :
      q.pursuit && budget < pushRate ? 'save' : 'std';
    const bump = q.pace === 'push' ? 0.018 : q.pace === 'save' ? -0.022 : 0;
    const cap = r.r11 && r.r11.r12 && M2.Q18R12 && M2.Q18R12.aiUseCap ? Math.max(0.985, M2.Q18R12.aiUseCap) : 0.985;   // Q18 R12.1
    const outLv = Object.assign({}, lv, { grip_use: Math.min(cap, lv.grip_use + bump), brake_use: Math.min(cap, lv.brake_use + bump * 0.65) });
    if (push) { env.follow = 0; env.q11NoPass = false; env.passK = 1.12;
      if (c.vCap == null && !r.sc) env.vCap = null;
    }
    q.control = { k: r.k, pace: q.pace, safe, gripUse: outLv.grip_use, brakeUse: outLv.brake_use,
      pursuit: q.pursuit, realRemainingPct: 100 * remaining, rollingLeft: left, budget, stdRate: std, pushRate };
    return { ctl, lv: outLv };
  }
  function energy(r, c) {
    if (!eligible(r, c) || !c.q13Pit || !c.en) return false;
    const q = c.q13Pit, en = c.en;
    const safe = !c.pit && !c.crash && !c.finished && !c.spin && !r.sc && c.vCap == null;
    en.fol = 0;
    const reserve = q.strategy === 'SSS' && c.pits.length < 2 ? 0.55 : 0.18;
    en.eff = !safe || q.pace === 'save' ? 'save' : q.pace === 'push' && en.E > 0.15 * en.cap ? 'full' : en.E > reserve * en.cap ? 'bal' : 'save';
    const ah = r._ahead(c), straight = M2.ai.radiusAt(r.T, c.s + 3) === Infinity && M2.ai.radiusAt(r.T, c.s + 12) === Infinity;
    if (safe && q.pace === 'push' && straight && c.ctrl.pedal === 'throttle' &&
      c.v > M2.BATTLE.ot_ai_v && ah && ah.dt < M2.ENERGY.ot.attack_gap_s && en.credit &&
      !en.credit.on && !en.lock && en.E > 0.20 * en.cap) r._enOtUse(c, 'q13_pursuit');
    q.energy = { k: r.k, map: en.eff, E: en.E, cap: en.cap, dW: en.dW, pursuit: q.pursuit, reserve };
    return true;
  }
  function snapshot(c) { return c.q13Pit ? JSON.parse(JSON.stringify(c.q13Pit)) : null; }
  M2.q13Pit = Object.freeze({ enabled, eligible, init, window, call, service, exit, control, energy, snapshot });
})(typeof window !== 'undefined' ? window : globalThis);
