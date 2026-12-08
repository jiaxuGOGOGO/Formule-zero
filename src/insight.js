/* M2 驾驶对照（impl-4）。只读模拟快照，从不写模拟状态，不参与回放比较。
 * 目的（见 docs/调研与设计_impl-4.md 第二部分）：把“换零件 / 换开法之后哪里不一样”绑到具体的一个弯、一个时刻上，
 *   并让独自行驶（领先很多、落后很多、自由练习）时始终有一个可以比较的对象。
 * 内容：
 *   圈记录     按“离起终点线的距离”每 1 单位记一个点：用时、速度、位置、朝向、踏板。
 *   对照圈     由界面指定（上一套不同配置的最快圈，没有就用同配置最快圈）。它是玩家自己开出来的圈，不是算出来的路线。
 *   实时圈差   当前圈在同一距离上比对照圈快 / 慢多少秒。
 *   幽灵车位置 对照圈在“同一圈内用时”时所在的位置（只给画面用）。
 *   逐弯对照   每个弯（相连的弯合成一段）：刹车点离弯口多远、入弯速度、弯中最低速度、出弯速度、整段用时；与对照圈逐项相减。
 *   事件表     超越 / 被超越 / 推头 / 四轮离路 / 接触 / 恢复 / 完成一圈 / 过弯对照，带时间与位置（写进日志）。
 * 这些都是如实的测量值，不是驾驶辅助：不预测、不给路线、不改变车辆。
 */
(function (root) {
  'use strict';
  const M2 = root.M2;
  const C = M2.INSIGHT = (M2.deepFreeze || (o => o))({
    step: 1,                 // 圈记录的距离间隔（单位）
    seg_before: 12,          // 一段 = 制动区起点（没有制动区就用弯口）之前 12 单位 …
    seg_after: 8,            // … 到最后一个弯出口之后 8 单位
    start_tol: 3,            // 一圈的第一个采样点离起终点线不超过它，才算完整的圈
    understeer_slip: 0.35,   // 推头量超过它记一次“推头”事件（回落到一半以下才会再记）
    understeer_gap_s: 2,     // 两条“推头”事件至少相隔这么久（快速点按方向时推头量会反复越过门槛）
    event_cap: 400,          // “推头”事件写到这个条数为止；其他事件（圈、超越、逐弯等）到 3 倍为止
  });
  const lerp = (a, b, k) => a + (b - a) * k;
  const wrapPi = a => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
  const PED = { coast: 0, throttle: 1, brake: 2 };
  const shortName = n => String(n || '').split('：')[0];

  /* 闭环赛道的对照分段：相连的弯合成一段。距离都是“离起终点线的距离”（整数）。开放道路返回空表。 */
  function segments(T) {
    if (!T.closed || !T.gates.length) return [];
    const sSF = T.gates[0].s, d = s => T.norm(s - sSF), Z = T.zones, out = [];
    for (let i = 0; i < Z.length; i++) {
      if (Z[i].type !== 'corner') continue;
      let j = i; while (j + 1 < Z.length && Z[j + 1].type === 'corner') j++;
      const br = i > 0 && Z[i - 1].type === 'brake' ? Z[i - 1] : null;
      const c0 = Math.round(d(Z[i].s0)), c1 = Math.round(d(Z[j].s1)), a = Math.round(d(br ? br.s0 : Z[i].s0)) - C.seg_before, b = c1 + C.seg_after;
      if (a >= 0 && c0 > a && c1 > c0 && b < Math.floor(T.TOTAL)) {
        const n0 = shortName(Z[i].name), n1 = shortName(Z[j].name);
        out.push({ id: out.length, name: j > i ? n0.replace(/\s*号弯$/, '') + '–' + n1 : n0, full: Z[i].name, a, c0, c1, b, brake_zone: br ? Math.round(d(br.s0)) : null });
      }
      i = j;
    }
    return out;
  }
  const newLap = (no, configId) => ({ lap: no, config_id: configId, n: 0, t: [], v: [], x: [], y: [], th: [], ped: [], valid: true, standing: false, done: false, time: null, segs: [] });
  /* 一圈里某一段的数值；这一段还没开完（或圈记录不完整）时返回 null。brake_d = 刹车点离弯口的距离（越小 = 刹得越晚；没踩制动为 null）。 */
  function segMetrics(lap, sg) {
    if (!lap || lap.n <= sg.b || lap.t[sg.a] == null) return null;
    let bi = null; for (let i = sg.a; i <= sg.c1; i++) if (lap.ped[i] === 2) { bi = i; break; }
    let vmin = Infinity; for (let i = sg.c0; i <= sg.c1; i++) vmin = Math.min(vmin, lap.v[i]);
    return { seg: sg.id, time: lap.t[sg.b] - lap.t[sg.a], brake_d: bi == null ? null : sg.c0 - bi, v_entry: lap.v[sg.c0], v_min: vmin, v_exit: lap.v[sg.c1] };
  }
  /* 两次过同一段的差（cur − ref）。later = 刹车点晚了多少单位（正 = 更晚）。 */
  function segDiff(cur, ref) {
    if (!cur || !ref) return null;
    return { seg: cur.seg, dt: cur.time - ref.time, later: cur.brake_d != null && ref.brake_d != null ? ref.brake_d - cur.brake_d : null,
             d_entry: cur.v_entry - ref.v_entry, d_min: cur.v_min - ref.v_min, d_exit: cur.v_exit - ref.v_exit };
  }
  /* 对照圈在距离 d 处的用时（线性插值）；超出记录范围返回 null。 */
  function timeAt(lap, d) {
    if (!lap || d < 0 || d > lap.n - 1) return null;
    const i = Math.min(lap.n - 2, Math.floor(d)), k = d - i;
    return lap.n < 2 ? lap.t[0] : lerp(lap.t[i], lap.t[i + 1], k);
  }
  /* 对照圈在“圈内用时 = tLap”时的位置与朝向；还没出发或已经跑完返回 null。 */
  function poseAt(lap, tLap) {
    if (!lap || lap.n < 2 || tLap < lap.t[0] || tLap > lap.t[lap.n - 1]) return null;
    let lo = 0, hi = lap.n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (lap.t[m] <= tLap) lo = m; else hi = m; }
    const k = lap.t[hi] > lap.t[lo] ? (tLap - lap.t[lo]) / (lap.t[hi] - lap.t[lo]) : 0;
    return { x: lerp(lap.x[lo], lap.x[hi], k), y: lerp(lap.y[lo], lap.y[hi], k), th: lap.th[lo] + wrapPi(lap.th[hi] - lap.th[lo]) * k, v: lerp(lap.v[lo], lap.v[hi], k), d: lo + k, config_id: lap.config_id };
  }

  class Recorder {
    /* T：道路；configId：本次驾驶的配置标识。 */
    constructor(T, configId) {
      this.T = T; this.configId = configId; this.segs = segments(T); this.on = this.segs.length > 0;
      this.sSF = T.closed && T.gates.length ? T.gates[0].s : 0; this.N = Math.floor(T.TOTAL);
      this.laps = []; this.cur = null; this.lapsDone = null; this.epoch = null; this.prev = null; this.segNext = 0;
      this.ref = null; this.refLabel = ''; this.delta = null; this.events = []; this.best = null;
      this.flags = { slip: false, off: false, contactK: undefined, otKey: undefined, finalLap: false };
    }
    setRef(lap, label) { this.ref = lap || null; this.refLabel = label || ''; }
    ev(snap, type, data) { const e = Object.assign({ k: snap.k, t: +snap.t.toFixed(3), type, d: this.prev ? +this.prev.d.toFixed(1) : null }, data || {}); if (this.events.length < (type === 'understeer' ? C.event_cap : 3 * C.event_cap)) this.events.push(e); return e; }
    /* 每帧一次。返回这一帧新产生的事件（界面用来出提示）。 */
    feed(snap) {
      const out = [], p = snap.cars[0];
      if (!p || snap.phase !== 'RUNNING') return out;
      const F = this.flags, push = (type, data) => out.push(this.ev(snap, type, data));
      // ---- 事件（不依赖圈记录） ----
      const slip = p.slip || 0;
      if (!F.slip && slip > C.understeer_slip && (F.slipT == null || snap.t - F.slipT >= C.understeer_gap_s)) { F.slip = true; F.slipT = snap.t; push('understeer', { slip: +slip.toFixed(2), v: +p.v.toFixed(2) }); } else if (F.slip && slip < C.understeer_slip / 2) F.slip = false;
      if (!F.off && p.offroad) { F.off = true; push('offroad', {}); } else if (F.off && !p.offroad) F.off = false;
      if (p.contactK != null) { if (F.contactK !== undefined && p.contactK !== F.contactK) push('contact', {}); F.contactK = p.contactK; }
      const o = snap.lastOvertake;
      if (o && F.otKey !== undefined && o.k !== F.otKey) push(o.type === 'made' ? 'overtake_made' : 'overtake_lost', { other: o.other, zone: o.zone });
      F.otKey = o ? o.k : null;
      if (snap.mode === 'race' && !F.finalLap && snap.laps > 1 && snap.lap === snap.laps && !p.finished) { F.finalLap = true; push('final_lap', {}); }
      if (this.epoch !== null && snap.camEpoch !== this.epoch) { push('recover', {}); if (this.cur) this.cur.valid = false; this.prev = null; }
      this.epoch = snap.camEpoch;
      if (!this.on || snap.curLapT == null || p.s == null) { this.delta = null; return out; }
      // ---- 圈记录 ----
      const done = snap.lapTimes.length, d = this.T.norm(p.s - this.sSF), tLap = snap.curLapT;
      if (this.lapsDone === null) this.lapsDone = done;
      if (done !== this.lapsDone) {   // 刚完成一圈
        const lt = snap.lapTimes[done - 1], L = this.cur;
        if (L) { L.done = true; L.time = lt.t; if (lt.assisted || L.n < this.N - 1) L.valid = false;
          this.laps.push(L);
          const flying = L.valid && !L.standing, isBest = flying && (!this.best || L.time < this.best.time);
          if (isBest) this.best = L;
          const rt = this.ref && this.ref.time != null ? L.time - this.ref.time : null;
          push('lap', { lap: L.lap, time: +L.time.toFixed(3), valid: L.valid, standing: L.standing, best: isBest, vs_ref: rt == null ? null : +rt.toFixed(3) }); }
        this.lapsDone = done; this.cur = null; this.prev = null;
      }
      // 每次驾驶的第一圈是起步圈：车从发车位（起终点线前几个单位）由静止出发，过线时速度还很低，所以它不作对照圈、也不比整圈圈差（逐弯对照照常）
      if (!this.cur) { this.cur = newLap(done + 1, this.configId); this.segNext = 0; this.prev = null; this.pre = d > this.T.TOTAL / 2; this.cur.standing = !this.started; this.started = true; }
      const L = this.cur;
      if (this.pre) { if (d > this.T.TOTAL / 2) { this.delta = null; return out; } this.pre = false; }   // 保险：计圈已开始但车还在起终点线之前时不记
      const cs = { d, t: tLap, v: p.v, x: p.x, y: p.y, th: p.th, ped: PED[p.pedal] || 0 };
      if (L.n === 0 && !this.prev && d > C.start_tol) L.valid = false;
      if (this.prev && d < this.prev.d - 1) { L.valid = false; this.prev = cs; this.delta = null; return out; }   // 倒退（逆行或恢复）
      const a = this.prev || cs, top = Math.min(this.N - 1, Math.floor(d));
      for (let i = L.n; i <= top; i++) {
        const k = cs.d > a.d ? Math.max(0, Math.min(1, (i - a.d) / (cs.d - a.d))) : 1;
        L.t.push(lerp(a.t, cs.t, k)); L.v.push(lerp(a.v, cs.v, k)); L.x.push(lerp(a.x, cs.x, k)); L.y.push(lerp(a.y, cs.y, k)); L.th.push(a.th + wrapPi(cs.th - a.th) * k); L.ped.push(cs.ped); L.n++;
      }
      this.prev = cs;
      // ---- 实时圈差（起步圈不比：它从静止出发，和飞驰圈不可比） ----
      const rt = !L.standing && L.valid ? timeAt(this.ref, d) : null;
      this.delta = rt == null ? null : tLap - rt;
      // ---- 过完一段：逐弯对照 ----
      while (this.segNext < this.segs.length && L.n > this.segs[this.segNext].b) {
        const sg = this.segs[this.segNext++], m = L.valid || L.t[sg.a] != null ? segMetrics(L, sg) : null;
        if (!m) continue;
        m.lap = L.lap; L.segs.push(m);
        const ref = segMetrics(this.ref, sg), df = segDiff(m, ref), mine = this.bestSeg(sg.id, L);
        push('corner', { seg: sg.id, name: sg.name, cur: m, diff: df, vs_own: mine ? segDiff(m, mine) : null, ref_label: df ? this.refLabel : null });
      }
      return out;
    }
    /* 本次驾驶里（不含圈 skip）这一段用时最短的一次。 */
    bestSeg(id, skip) { let b = null; for (const L of this.laps.concat(this.cur && this.cur !== skip ? [this.cur] : [])) { if (L === skip) continue; for (const m of L.segs) if (m.seg === id && (!b || m.time < b.time)) b = m; } return b; }
    ghost(tLap) { return this.cur && !this.cur.standing && tLap != null ? poseAt(this.ref, tLap) : null; }
    /* 结果页与日志用的摘要（不含逐点数组）。seg_best：每一段在本次驾驶里用时最短的一次。 */
    summary() {
      const all = this.laps.concat(this.cur && this.cur.segs.length ? [this.cur] : []);
      const seg_best = this.segs.map(sg => { let b = null; for (const L of all) for (const m of L.segs) if (m.seg === sg.id && (!b || m.time < b.time)) b = m; return b; });
      const kinds = {}; for (const e of this.events) kinds[e.type] = (kinds[e.type] || 0) + 1;
      return { config_id: this.configId, ref_label: this.refLabel || null, ref_config: this.ref ? this.ref.config_id : null, ref_time: this.ref ? this.ref.time : null,
               segments: this.segs.map(s => ({ id: s.id, name: s.name, a: s.a, c0: s.c0, c1: s.c1, b: s.b })),
               laps: all.map(L => ({ lap: L.lap, time: L.time, valid: L.valid, standing: L.standing, done: L.done, segs: L.segs })),
               seg_best, best_lap: this.best ? { lap: this.best.lap, time: this.best.time } : null, events: this.events.slice(), event_counts: kinds };
    }
  }
  /* 两次驾驶（summary）的逐弯对照：每段取各自最好的一次。返回 [{ id, name, a, b, diff }]（缺数据的段 diff = null）。 */
  function compare(prev, cur) {
    if (!prev || !cur || !Array.isArray(prev.seg_best) || !Array.isArray(cur.seg_best)) return [];
    return cur.segments.map((sg, i) => ({ id: sg.id, name: sg.name, a: prev.seg_best[i] || null, b: cur.seg_best[i] || null, diff: segDiff(cur.seg_best[i], prev.seg_best[i]) }));
  }
  /* 一段差值里最能说明原因的一项（只描述测到的现象，不下因果结论）。 */
  function why(df) {
    if (!df) return '';
    const c = [];
    if (df.later != null && Math.abs(df.later) >= 1) c.push([Math.abs(df.later) / 3, '刹车点' + (df.later > 0 ? '晚 ' : '早 ') + Math.abs(df.later).toFixed(0) + ' 单位']);
    if (Math.abs(df.d_min) >= 0.15) c.push([Math.abs(df.d_min), '弯中最低速度 ' + (df.d_min > 0 ? '+' : '−') + Math.abs(df.d_min).toFixed(1)]);
    if (Math.abs(df.d_exit) >= 0.15) c.push([Math.abs(df.d_exit) * 0.9, '出弯速度 ' + (df.d_exit > 0 ? '+' : '−') + Math.abs(df.d_exit).toFixed(1)]);
    c.sort((x, y) => y[0] - x[0]);
    return c.slice(0, 2).map(x => x[1]).join('，');
  }
  /* 一句话：差得最多的两处。rows = compare() 的结果。 */
  function story(rows) {
    const ok = rows.filter(r => r.diff && Math.abs(r.diff.dt) >= 0.03);
    if (!ok.length) return rows.some(r => r.diff) ? '逐弯比较：每一段的差都不到 0.03 秒。' : '';
    const gain = ok.filter(r => r.diff.dt < 0).sort((x, y) => x.diff.dt - y.diff.dt)[0], loss = ok.filter(r => r.diff.dt > 0).sort((x, y) => y.diff.dt - x.diff.dt)[0];
    const one = (r, word) => r.name + ' ' + word + ' ' + Math.abs(r.diff.dt).toFixed(2) + ' 秒' + (why(r.diff) ? '（' + why(r.diff) + '）' : '');
    return [gain ? '快得最多：' + one(gain, '快') : '', loss ? '慢得最多：' + one(loss, '慢') : ''].filter(Boolean).join('；') + '。';
  }
  M2.insight = { C, segments, segMetrics, segDiff, timeAt, poseAt, Recorder, compare, why, story };
})(typeof globalThis !== 'undefined' ? globalThis : this);
