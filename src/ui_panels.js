/* M2 界面面板（纯函数，只生成 HTML 字符串或在给定的 2D 画布上绘制；不读写模拟状态）。
 * 车库指标条、结果页的过程统计 / 分段对照 / “与上一次对照”、小地图。
 * 字段名按 impl-3 核心（sim.js 的 snapshot() / summary()）读取；字段不存在时对应行不显示。
 */
(function (root) {
  'use strict';
  const M2 = root.M2;
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const esc = v => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmtT = v => (v == null ? '—' : v.toFixed(2) + ' 秒');
  const ZONES = { straight: '直道', brake: '制动区', corner: '弯道' };
  const zoneName = z => (z == null ? '' : ZONES[z] || String(z));
  /* 超车地点的短名：制动区 →“制动区：1 号弯”；弯道 →“弯道：1 号弯”；直道 →“直道：主直道”。名字来自 track.zones。 */
  function zoneShort(type, name) {
    const parts = String(name || '').replace(/（[^）]*）/g, '').split('：').map(x => x.trim()).filter(Boolean);
    if (!parts.length) return zoneName(type);
    if (parts[0] === zoneName(type)) return parts.slice(0, 2).join('：');
    return zoneName(type) + '：' + parts[0];
  }
  const REASON = { finish: '完成', time_limit: '达到时间上限', retired: '放弃本场', practice_end: '结束练习', offroad: '离开道路，本次作废（M1 规则）',
                   timeout: '超过 120 秒，本次不计（M1 规则）', player_end: '主动结束', anomaly_numeric: '记录异常', anomaly_display: '车辆离开 M1 全景画面（显示异常，单独记录）',
                   anomaly_gate: '检查门顺序异常（M1 规则）', anomaly_order: '同步判定异常（M1 规则）' };

  /* 超车统计 summary.overtakes_made / overtakes_lost = { count, by_zone: { straight, brake, corner }, list, not_counted } */
  function otInfo(x) {
    if (!x || typeof x !== 'object' || !isNum(x.count)) return null;
    return { n: x.count, zones: x.by_zone && typeof x.by_zone === 'object' ? x.by_zone : null, skipped: Array.isArray(x.not_counted) ? x.not_counted.length : 0 };
  }
  const otText = o => (o == null ? '—' : o.n + ' 次' + (o.zones && o.n ? '（' + Object.keys(o.zones).filter(k => o.zones[k]).map(k => zoneName(k) + ' ' + o.zones[k]).join('，') + '）' : ''));
  const trapBest = s => (s.speed_trap && isNum(s.speed_trap.best) ? s.speed_trap.best : undefined);
  const wearPct = v => (isNum(v) ? v * 100 : undefined);
  /* 前/后车差距 { id, name, dist, dt }：dt 为 null（追赶方几乎停住）时显示距离 */
  const gapText = g => (!g ? null : UI_name(g) + ' ' + (isNum(g.dt) ? g.dt.toFixed(1) + ' 秒' : (isNum(g.dist) ? g.dist.toFixed(0) + ' 单位' : '')));
  function UI_name(g) { return esc(g.name || g.id || ''); }

  // ---------- 车库：指标条 ----------
  /* def / cur / pre：M2.derivedStats(params) 的结果（pre 可为 null）。三个标记：默认、当前、光标所在选项（装上之前的预览）。 */
  function statBars(def, cur, pre) {
    const L = M2.STAT_LABELS || {}, R = M2.statRanges || {}, keys = Object.keys(L).filter(k => isNum(cur[k]));
    let h = '<div class="legend">标记：<i class="def"></i>默认<i class="cur"></i>当前' + (pre ? '<i class="pre"></i>光标所在选项（尚未装上）' : '') + '</div>';
    for (const k of keys) {
      const lab = L[k], name = lab.label || k, unit = lab.unit || '', better = lab.better, d = isNum(def[k]) ? def[k] : cur[k], c = cur[k], p = pre && isNum(pre[k]) ? pre[k] : null;
      let lo = Math.min(d, c, p == null ? c : p, R[k] && isNum(R[k].min) ? R[k].min : Infinity), hi = Math.max(d, c, p == null ? c : p, R[k] && isNum(R[k].max) ? R[k].max : -Infinity);
      const pad = (hi - lo) * 0.12 || Math.abs(lo) * 0.25 || 1; lo -= pad; hi += pad;
      const pos = v => (Math.max(0, Math.min(1, (v - lo) / (hi - lo))) * 100).toFixed(1) + '%';
      const span = hi - lo, dec = span >= 40 ? 0 : (span >= 4 ? 1 : (span >= 0.4 ? 2 : 3)), f = v => v.toFixed(dec);
      const delta = (v, ref) => { const dv = v - ref; if (Math.abs(dv) < 0.5 * Math.pow(10, -dec)) return '<span class="same">±0</span>';
        const good = better === 'high' ? dv > 0 : (better === 'low' ? dv < 0 : null); return '<span class="' + (good == null ? '' : good ? 'better' : 'worse') + '">' + (dv > 0 ? '+' : '−') + f(Math.abs(dv)) + '</span>'; };
      const shown = p == null ? c : p;
      h += '<div class="stat" data-stat="' + esc(k) + '"><span class="nm">' + esc(name) + '</span><span class="trk"><i class="fill" style="width:' + pos(c) + '"></i><i class="m def" style="left:' + pos(d) + '"></i><i class="m cur" style="left:' + pos(c) + '"></i>' +
        (p == null ? '' : '<i class="m pre" style="left:' + pos(p) + '"></i>') + '</span><span class="vl">' + (p == null ? '' : '<span class="muted">' + f(c) + ' → </span>') + '<b>' + f(shown) + '</b> ' + esc(unit) + '　' + delta(shown, d) + '</span></div>';
    }
    return h + '<div class="muted">数值后的 ± 是相对默认配置的差；绿色 = 该项变好，橙色 = 变差。这些数字由同一个车辆模型在虚拟直道/定圆上算出，不是赛道上的圈速。</div>';
  }
  /* 参数表：只列 PARAM_LABELS 里有、且该参数集里是数字的项（诊断模式的固定车辆用） */
  function paramTable(params, keys) {
    const L = M2.PARAM_LABELS || {};
    return '<table class="t">' + keys.filter(k => L[k] && isNum(params[k])).map(k => '<tr><td>' + esc(L[k][0]) + '</td><td>' + (+params[k].toFixed(3)) + (L[k][1] ? ' ' + esc(L[k][1]) : '') + '</td></tr>').join('') + '</table>';
  }

  // ---------- 结果页 ----------
  function brief(x) {
    const xs = x.summary;
    if (x.mode === 'race') { const me = xs.standings && xs.standings.find(z => z.isPlayer); return x.reason === 'finish' && me ? '第 ' + me.pos + ' 名' : (REASON[x.reason] || x.reason); }
    if (x.mode === 'diag' || !M2.tracks[x.track].closed) return x.reason === 'finish' ? '到达终点' : (REASON[x.reason] || x.reason);
    return (xs.lap_times || []).length + ' 圈';
  }
  /* 各段最好成绩：summary.sectors = 每个完整圈一个数组（相邻检查门之间的用时）。取每一段在全部完整圈里的最小值；
   * 如果完整圈数与圈时条数一致，则排除用过“回到道路”的圈。没有完整圈时返回 null。 */
  function sectorBest(res) {
    const s = res.summary, sec = s && s.sectors;
    if (!Array.isArray(sec) || !sec.length) return null;
    const laps = s.lap_times || [], aligned = laps.length === sec.length;
    let use = sec.filter((a, i) => Array.isArray(a) && a.every(isNum) && !(aligned && laps[i].assisted));
    if (!use.length) use = sec.filter(a => Array.isArray(a) && a.every(isNum));
    if (!use.length) return null;
    const n = Math.min(...use.map(a => a.length)), out = [];
    for (let i = 0; i < n; i++) out.push(Math.min(...use.map(a => a[i])));
    return { best: out, laps: use.length };
  }
  const sectorName = (T, i) => { const g = T.gates, a = g[i % g.length], b = g[(i + 1) % g.length]; return esc((a.note || a.id) + ' → ' + (b.note || b.id)); };
  const diffCell = (d, dec, better) => { if (!isNum(d)) return ''; if (Math.abs(d) < 0.5 * Math.pow(10, -dec)) return '<span class="same">相同</span>';
    const good = better === 'high' ? d > 0 : (better === 'low' ? d < 0 : null); return '<span class="' + (good == null ? '' : good ? 'better' : 'worse') + '">' + (d > 0 ? '+' : '−') + Math.abs(d).toFixed(dec) + '</span>'; };

  /* 本次的过程统计（compact：已经显示对照表时，不重复对照表里已有的项） */
  function resultExtra(r, compact) {
    const s = r.summary, T = M2.tracks[r.track], rows = [], om = otInfo(s.overtakes_made), ol = otInfo(s.overtakes_lost);
    if (!compact) {
      if (om) rows.push(['超越', otText(om)]);
      if (ol) rows.push(['被超越', otText(ol)]);
      if (isNum(trapBest(s))) rows.push(['测速点速度（最好）', trapBest(s).toFixed(2) + ' 单位/秒']);
      if (isNum(s.top_speed)) rows.push(['最高速度', s.top_speed.toFixed(2) + ' 单位/秒']);
      if (isNum(s.contacts)) rows.push(['车辆接触', s.contacts + ' 次']);
      if (isNum(s.wear_end)) rows.push(['结束时轮胎磨损', wearPct(s.wear_end).toFixed(0) + '%']);
      if (isNum(s.draft_time_s)) rows.push(['处于尾流中的时间', s.draft_time_s.toFixed(1) + ' 秒']);
    }
    if (s.speed_trap && Array.isArray(s.speed_trap.laps) && s.speed_trap.laps.length > 1) rows.push(['各次过测速点', s.speed_trap.laps.map(x => x.v.toFixed(1)).join(' / ')]);
    const skipped = (om ? om.skipped : 0) + (ol ? ol.skipped : 0);
    let h = rows.length ? '<h2>过程统计</h2><table class="t">' + rows.map(x => '<tr><td>' + x[0] + '</td><td>' + x[1] + '</td></tr>').join('') + '</table>' : '';
    if (skipped) h += '<div class="muted">另有 ' + skipped + ' 次换位因恢复/对方离路不计。</div>';
    const sb = compact ? null : sectorBest(r);
    if (sb) h += '<h2>分段用时（各段最好）</h2><table class="t sec">' + sb.best.map((t, i) => '<tr><td>' + sectorName(T, i) + '</td><td>' + fmtT(t) + '</td></tr>').join('') + '</table>';
    return h;
  }
  /* 对照表：p = 上一次，r = 本次（结果记录）。逐项列出并标出变化方向；再逐段比较各段最好成绩。不只给“更快/更慢”。 */
  function compareBlock(p, r, title) {
    const T = M2.tracks[r.track];
    const best = x => { const un = (x.summary.lap_times || []).filter(l => !l.assisted).map(l => l.t); return un.length ? Math.min(...un) : undefined; };
    const pos = x => { const me = x.summary.standings && x.summary.standings.find(z => z.isPlayer); return x.mode === 'race' && x.reason === 'finish' && me ? me.pos : undefined; };
    const M = [
      ['结果', x => brief(x), null, null],
      ['名次', pos, 'low', v => '第 ' + v + ' 名', 0],
      ['用时', x => (x.reason === 'finish' && isNum(x.summary.finish_t) ? x.summary.finish_t : undefined), 'low', fmtT, 2],
      ['最快圈（无辅助）', best, 'low', fmtT, 2],
      ['测速点速度（最好）', x => trapBest(x.summary), 'high', v => v.toFixed(2), 2],
      ['最高速度', x => (isNum(x.summary.top_speed) ? x.summary.top_speed : undefined), 'high', v => v.toFixed(2), 2],
      ['超越', x => otInfo(x.summary.overtakes_made), 'high', otText, 0],
      ['被超越', x => otInfo(x.summary.overtakes_lost), 'low', otText, 0],
      ['车辆接触', x => x.summary.contacts, null, v => v + ' 次', 0],
      ['结束时轮胎磨损', x => wearPct(x.summary.wear_end), 'low', v => v.toFixed(0) + '%', 0],
      ['恢复（T）', x => x.summary.recoveries, 'low', v => v + ' 次', 0],
      ['四轮离路', x => (x.offroad ? x.offroad.n : undefined), 'low', v => v + ' 次', 0],
    ];
    let h = '<h2>' + title + '</h2><table class="t cmp"><tr><th></th><th>上次 ' + esc(p.config_id) + '</th><th>本次 ' + esc(r.config_id) + '</th><th>变化</th></tr>';
    for (const [name, get, better, fmt, dec] of M) {
      const a = get(p), b = get(r);
      if (a == null && b == null) continue;
      const va = a && typeof a === 'object' ? a.n : a, vb = b && typeof b === 'object' ? b.n : b;
      const ch = isNum(va) && isNum(vb) ? diffCell(vb - va, dec, better) : (!fmt && a !== b ? '<span>不同</span>' : '');
      const sh = v => (v == null ? '—' : (fmt ? fmt(v) : esc(v)));
      h += '<tr data-row="' + name + '"><td>' + name + '</td><td>' + sh(a) + '</td><td>' + sh(b) + '</td><td>' + ch + '</td></tr>';
    }
    h += '</table>';
    const sa = sectorBest(p), sb = sectorBest(r);
    if (sa && sb && sa.best.length === sb.best.length) {
      h += '<h2>分段对照（各段最好成绩）</h2><table class="t cmp sec"><tr><th>路段（两道检查门之间）</th><th>上次</th><th>本次</th><th>差</th></tr>' +
        sb.best.map((t, i) => '<tr data-sec="' + i + '"><td>' + sectorName(T, i) + '</td><td>' + sa.best[i].toFixed(2) + '</td><td>' + t.toFixed(2) + '</td><td>' + diffCell(t - sa.best[i], 2, 'low') + '</td></tr>').join('') + '</table>';
    } else if (Array.isArray(r.summary.sectors)) h += '<div class="muted">分段对照需要两次驾驶都至少跑完一个完整圈。</div>';
    return h + '<div class="muted">绿色 = 该项变好，橙色 = 变差。分段取每一段在完整圈里的最好成绩（用过“回到道路”的圈不计）。两次驾驶的过程不同，差别不全来自零件。</div>';
  }

  /* 逐弯对照表：rows = M2.insight.compare(上次, 本次)。每格 = 本次的值（括号里是与上次的差）。 */
  function cornerBlock(rows, title, note) {
    const f = (v, d) => (isNum(v) ? v.toFixed(d) : '—'), dv = (d, dec, better) => (isNum(d) ? '（' + diffCell(d, dec, better) + '）' : '');
    let h = '<h2>' + title + '</h2><table class="t cmp corner"><tr><th>弯</th><th>用时差</th><th>刹车点离弯口</th><th>入弯速度</th><th>弯中最低</th><th>出弯速度</th></tr>';
    for (const r of rows) { const b = r.b, d = r.diff;
      h += '<tr data-corner="' + r.id + '"><td>' + esc(r.name) + '</td><td>' + (d ? diffCell(d.dt, 2, 'low') : '—') + '</td><td>' + (b && b.brake_d != null ? b.brake_d + ' 单位' : (b ? '没踩制动' : '—')) + (d && d.later != null && Math.abs(d.later) >= 1 ? '（' + (d.later > 0 ? '晚 ' : '早 ') + Math.abs(d.later).toFixed(0) + '）' : '') + '</td><td>' +
        f(b && b.v_entry, 1) + dv(d && d.d_entry, 1, 'high') + '</td><td>' + f(b && b.v_min, 1) + dv(d && d.d_min, 1, 'high') + '</td><td>' + f(b && b.v_exit, 1) + dv(d && d.d_exit, 1, 'high') + '</td></tr>'; }
    return h + '</table><div class="muted">' + (note || '') + '每个弯取各自用时最短的一次（从弯前 ' + M2.INSIGHT.seg_before + ' 单位到出弯后 ' + M2.INSIGHT.seg_after + ' 单位）。数值是实际测到的，两次的开法不同，差别不全来自零件。</div>';
  }

  // ---------- 小地图：朝向与跟随镜头相同（yaw = 镜头水平朝向；画面上方 = 镜头前方），不随车旋转 ----------
  function drawMinimap(g, T, snap, w, h, yaw, vw, display) {   // L2 display 只读显示开关；缺省保持原路径
    const cy = Math.cos(yaw), sy = Math.sin(yaw), R = (x, y) => [x * sy - y * cy, x * cy + y * sy];   // 世界 → （右, 上）
    const pts = T.sampleCenterline(Math.max(1, T.TOTAL / 300)).map(r => R(r[1], r[2]));
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    const m = 16 + T.HW, sc = Math.min((w - 2 * m) / (x1 - x0), (h - 2 * m) / (y1 - y0)), ox = (w - (x1 - x0) * sc) / 2, oy = (h - (y1 - y0) * sc) / 2;
    const P = (x, y) => { const q = R(x, y); return [ox + (q[0] - x0) * sc, h - oy - (q[1] - y0) * sc]; };
    g.clearRect(0, 0, w, h); g.fillStyle = 'rgba(8,12,18,0.82)'; g.fillRect(0, 0, w, h);
    g.lineJoin = 'round'; g.lineCap = 'round';
    const path = () => { g.beginPath(); pts.forEach((q, i) => { const px = ox + (q[0] - x0) * sc, py = h - oy - (q[1] - y0) * sc; if (i) g.lineTo(px, py); else g.moveTo(px, py); }); if (T.closed) g.closePath(); };
    const lw = Math.max(5, T.HW * 2 * sc);
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = lw; path(); g.stroke();
    g.strokeStyle = 'rgba(40,44,54,0.95)'; g.lineWidth = lw - 2.5; path(); g.stroke();
    if (display && display.wind_hud && M2.windViz) M2.windViz.map(g, T, P, lw - 2.5);
    const tick = (s, col, len) => { const q = T.poseAt(s), a = P(q.x - Math.sin(q.th) * len, q.y + Math.cos(q.th) * len), c = P(q.x + Math.sin(q.th) * len, q.y - Math.cos(q.th) * len); g.strokeStyle = col; g.lineWidth = 3; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(c[0], c[1]); g.stroke(); };
    const tl = (lw / 2 + 5) / sc;
    if (T.gates[0]) tick(T.gates[0].s, '#fff', tl);
    if (T.speed_trap_s != null) { tick(T.speed_trap_s, '#7fd8ff', tl); const q = T.poseAt(T.speed_trap_s), p = P(q.x, q.y); g.fillStyle = '#7fd8ff'; g.font = '15px sans-serif'; g.fillText('测速', p[0] + 8 > w - 36 ? p[0] - 40 : p[0] + 8, Math.max(16, p[1] - 9)); }
    if (vw) { const a = P(vw.x, vw.y), e1 = P(vw.x + vw.len * Math.cos(vw.yaw + vw.half), vw.y + vw.len * Math.sin(vw.yaw + vw.half)), e2 = P(vw.x + vw.len * Math.cos(vw.yaw - vw.half), vw.y + vw.len * Math.sin(vw.yaw - vw.half));
      g.fillStyle = 'rgba(34,211,238,0.2)'; g.strokeStyle = '#22d3ee'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(e1[0], e1[1]); g.lineTo(e2[0], e2[1]); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#22d3ee'; g.beginPath(); g.arc(a[0], a[1], 3.5, 0, 7); g.fill(); }
    for (let i = snap.cars.length - 1; i >= 0; i--) { const c = snap.cars[i], p = P(c.x + 0.5 * Math.cos(c.th), c.y + 0.5 * Math.sin(c.th));
      if (c.isPlayer) {   // 玩家：三角形，尖端 = 车头方向
        const d = R(Math.cos(c.th), Math.sin(c.th)), ux = d[0], uy = -d[1];
        g.fillStyle = '#ff3b30'; g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.moveTo(p[0] + ux * 11, p[1] + uy * 11); g.lineTo(p[0] - ux * 7 - uy * 7, p[1] - uy * 7 + ux * 7); g.lineTo(p[0] - ux * 7 + uy * 7, p[1] - uy * 7 - ux * 7); g.closePath(); g.fill(); g.stroke();
      } else { g.fillStyle = c.color || '#aaa'; g.beginPath(); g.arc(p[0], p[1], 5.5, 0, 7); g.fill(); g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 1; g.stroke(); }
      if (c.crash) {   // impl-7 事故车：闪烁的红圈 + 红叉（事故多半发生在你看不到的地方，小地图上要一眼能找到）
        const on = Math.floor(performance.now() / 260) % 2 === 0, r = 11;
        g.strokeStyle = '#111'; g.lineWidth = 6; g.beginPath(); g.moveTo(p[0] - r, p[1] - r); g.lineTo(p[0] + r, p[1] + r); g.moveTo(p[0] + r, p[1] - r); g.lineTo(p[0] - r, p[1] + r); g.stroke();
        g.strokeStyle = on ? '#ff4a3d' : '#ffd21a'; g.lineWidth = 3.5; g.stroke();
        if (on) { g.beginPath(); g.arc(p[0], p[1], r + 5, 0, 7); g.lineWidth = 2.5; g.strokeStyle = '#ff4a3d'; g.stroke(); } } }
    if (snap.sc) {   // impl-7 安全车：黄色方块 + “SC”
      const p = P(snap.sc.x, snap.sc.y); g.fillStyle = '#ffd21a'; g.strokeStyle = '#111'; g.lineWidth = 1.5; g.fillRect(p[0] - 7, p[1] - 7, 14, 14); g.strokeRect(p[0] - 7, p[1] - 7, 14, 14);
      g.fillStyle = '#111'; g.font = 'bold 10px sans-serif'; g.textAlign = 'center'; g.fillText('SC', p[0], p[1] + 3.5); g.textAlign = 'start';
    }
  }

  M2.ui = { esc, fmtT, zoneName, zoneShort, otInfo, otText, trapBest, wearPct, gapText, statBars, paramTable, brief, sectorBest, sectorName, resultExtra, compareBlock, cornerBlock, diffCell, drawMinimap, REASON, isNum };
})(typeof globalThis !== 'undefined' ? globalThis : this);
