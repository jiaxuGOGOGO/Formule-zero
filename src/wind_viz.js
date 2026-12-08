/* L2 纯显示。读取 L3 真快照但不写 Run、车辆、规则、随机数或轨迹。
 * 小写导出刻意不进入 replay.rulesExt 的大写规则表；计划不是比赛规则。
 */
(function (root) {
  'use strict';
  const cache = new WeakMap();
  const finite = Number.isFinite;
  const preview = '预览·无物理风';
  const pct = v => Math.round(Math.max(0, Math.min(1, v)) * 100) + '%';
  function plan(T) {
    if (!T || !T.closed) return [];
    if (cache.has(T)) return cache.get(T);
    const gen = T.id !== 'loopB' && Array.isArray(T.prims) ? (() => {   // any other circuit: headwind on the longest straight, crosswind from the last corner to the line
      const str = T.prims.filter(p => p.kind === 'S').sort((a, b) => b.length - a.length)[0], arcs = T.prims.filter(p => p.kind === 'A'), last = arcs[arcs.length - 1];
      if (!str || !last) return null;
      return [{ id: str.id, name: str.id + ' 逆风', start: str.s0 + 0.1 * str.length, end: str.s0 + 0.75 * str.length, color: '#ffd071', side: false },
              { id: 'END', name: '末段侧风', start: last.s0, end: Math.min(T.TOTAL, last.s0 + last.length + 30), color: '#c6a2ff', side: true }].filter(z => z.end <= T.TOTAL && z.end > z.start); })() : null;
    const zones = (gen || [
      { id: 'S0', name: 'S0 逆风', start: 30, end: Math.min(128, T.TOTAL), color: '#ffd071', side: false },
      { id: 'END', name: '末段侧风', start: 370.6, end: Math.min(422.3, T.TOTAL), color: '#c6a2ff', side: true }
    ]).filter(z => z.end > z.start).map(z => {
      const points = [];
      for (let s = z.start; s < z.end; s += 2) { const q = T.poseAt(s); points.push(Object.freeze({ x: q.x, y: q.y })); }
      // 不取模、不接到 s=0；末段路径在 TOTAL 前终止，不跨 SF。
      const q = T.poseAt(z.end - 1e-7); points.push(Object.freeze({ x: q.x, y: q.y }));
      return Object.freeze(Object.assign(z, { points: Object.freeze(points) }));
    });
    const result = Object.freeze(zones); cache.set(T, result); return result;
  }
  function zoneAt(T, s) {
    if (!finite(s)) return null;
    // 使用快照自己的道路 s，不改变 s、不用比赛 dist、不跨起终点扩展。
    return plan(T).find(z => s >= z.start && s < z.end) || null;
  }
  function wakeText(c) {
    return c && finite(c.draft) && c.draft > 0.25 ? '尾流' + pct(c.draft) : '';
  }
  function status(T, snap, options) {
    const p = snap && snap.cars && snap.cars[0], out = [];
    if (options.wind_hud) {
      const w = p && p.wind;
      out.push(w && w.active ? '正式 L3 环境风 · 物理已开启' : preview);
      if (plan(T).length) {
        const tail = !!(w && w.active && w.field && w.field.tail > 0);
        const z = tail ? { name:'返程顺风' } : zoneAt(T, p && p.s);
        if (tail) out.push('顺风沿行车方向，实际相对风速降低');
        out.push('当前：' + (!p || !finite(p.s) ? '位置未知' : z ? z.name + (w && w.active ? '物理区' : '规划区') : (w && w.active ? '无局部环境风' : '非规划风区')));
        for (const z of plan(T)) out.push((z.side ? '紫色 ' : '金色 ') + z.name + ' [' + (+z.start.toFixed(1)) + ',' + (+z.end.toFixed(1)) + ')');
        out.push('末段不跨 SF；区间单位 u');
        if (w && w.active) { out.push('气动阻力 ' + w.aerodynamic_drag.toFixed(3) + ' u/s²；尾流减阻 ' + pct(w.draft_reduction));
          out.push('下压折损 ' + w.downforce_loss.toFixed(3) + ' / 横向载荷 ' + w.lateral_load.toFixed(3) + ' u/s²');
          out.push('共同抓地裕度 μ ' + w.mu.toFixed(3) + ' u/s²'); }

      } else out.push('本赛道无风区规划');
    }
    if (options.wake_viz) {
      out.push('青色气流：真实尾流强度');
      const d = p && finite(p.draft) ? '尾流' + pct(p.draft) : '尾流未提供';
      const dirty = p && finite(p.dirty) ? '脏空气' + pct(p.dirty) : '脏空气未提供';
      out.push(d + ' / ' + dirty);
      out.push('强度≠减阻% / 总抓地损失%');
    }
    return out;
  }
  function map(g, T, project, width) {
    const zs = plan(T); if (!zs.length) return;
    g.save(); g.lineCap = 'butt'; g.lineJoin = 'round';
    for (const z of zs) {
      g.strokeStyle = z.color; g.lineWidth = Math.max(4, width); g.globalAlpha = 0.9;
      g.beginPath(); z.points.forEach((q, i) => { const p = project(q.x, q.y); if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); }); g.stroke();
      // 逆风箭头与道路切线相反；侧风双向箭头只说明侧向规划，不擅定物理正负。
      const q = T.poseAt((z.start + z.end) / 2), dx = z.side ? -Math.sin(q.th) : -Math.cos(q.th), dy = z.side ? Math.cos(q.th) : -Math.sin(q.th);
      const a = project(q.x, q.y), b = project(q.x + dx, q.y + dy);
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
      g.globalAlpha = 1; g.lineWidth = 2; g.beginPath(); g.moveTo(a[0] - ux * 8, a[1] - uy * 8); g.lineTo(a[0] + ux * 8, a[1] + uy * 8);
      const head = sign => { const x = a[0] + ux * 8 * sign, y = a[1] + uy * 8 * sign; g.moveTo(x - ux * 4 * sign - uy * 3, y - uy * 4 * sign + ux * 3); g.lineTo(x, y); g.lineTo(x - ux * 4 * sign + uy * 3, y - uy * 4 * sign - ux * 3); };
      head(1); if (z.side) head(-1); g.stroke();
    }
    g.restore();
  }
  function wake2d(g, cam, snap) {
    const p = snap.cars && snap.cars[0]; if (!wakeText(p) || !(p.v > 0)) return;
    const co = Math.cos(p.th), sn = Math.sin(p.th), length = 1.2 + 1.8 * p.draft;
    g.save(); g.strokeStyle = '#73eeff'; g.globalAlpha = 0.65; g.lineWidth = Math.max(2, cam.ppu * 0.09);
    // 两条短带跟随真实 draft；不声称前车尾流锥边界，也不读取 dirty 当收益。
    for (const lat of [-0.85, 0.85]) {
      const a = cam.toScreen(p.x + co * 3 - sn * lat, p.y + sn * 3 + co * lat), b = cam.toScreen(p.x + co * (3 + length) - sn * lat, p.y + sn * (3 + length) + co * lat);
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
    }
    g.restore();
  }
  root.M2.windViz = Object.freeze({ preview, plan, zoneAt, wakeText, status, map, wake2d });
})(typeof globalThis !== 'undefined' ? globalThis : this);
