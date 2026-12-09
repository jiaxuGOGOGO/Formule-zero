/* M2 二维后备渲染（impl-2 的原渲染器，WebGL 不可用时使用）：只读模拟快照与镜头，在 1920×1080 逻辑像素上绘制。全部为几何图形，不依赖外部素材。
 * 路面由几何基元直接绘出（直线 + 椭圆弧 = 圆弧的正交斜俯视精确投影），与判定使用同一份道路数据。
 * 不绘制标准驾驶线；检查门只在路缘画短标记（下一道门高亮），用于进度提示。
 */
(function (root) {
  'use strict';
  const M2 = root.M2, CAR = M2.CAR_BODY, { bodyToWorld } = M2.geomUtil;
  const COL = { grass: '#5d7a4a', grassDot: 'rgba(255,255,255,0.10)', road: '#8f8f8f', edge: '#ffffff', sf: '#ffffff', gate: 'rgba(255,191,0,0.55)', gateNext: '#ffbf00',
                body: '#7f1d1d', top: '#e53935', wheel: '#111', wheelEdge: '#f0f0f0', arrow: 'rgba(255,255,255,0.28)' };

  function edgePt(x, y, th, side, HW) { return [x - Math.sin(th) * side * HW, y + Math.cos(th) * side * HW]; }

  function appendEdge(ctx, cam, T, side, forward, moveFirst) {
    const prims = forward ? T.prims : T.prims.slice().reverse(), HW = T.HW, SIN_E = M2.camConst.SIN_E;
    prims.forEach((p, i) => {
      const sp = forward ? [p.x0, p.y0, p.th0] : [p.x1, p.y1, p.th1], ep = forward ? [p.x1, p.y1, p.th1] : [p.x0, p.y0, p.th0];
      if (i === 0) { const a = edgePt(sp[0], sp[1], sp[2], side, HW), sa = cam.toScreen(a[0], a[1]); if (moveFirst) ctx.moveTo(sa[0], sa[1]); else ctx.lineTo(sa[0], sa[1]); }
      if (p.kind === 'S') { const b = edgePt(ep[0], ep[1], ep[2], side, HW), sb = cam.toScreen(b[0], b[1]); ctx.lineTo(sb[0], sb[1]); }
      else {
        const r = p.R - p.sg * side * HW, c = cam.toScreen(p.cx, p.cy);
        const a0 = p.alpha0, a1 = p.alpha0 + p.sg * p.ang;
        const t0 = forward ? -a0 : -a1, t1 = forward ? -a1 : -a0;
        ctx.ellipse(c[0], c[1], r * cam.ppu, r * cam.ppu * SIN_E, 0, t0, t1, forward ? p.sg > 0 : p.sg < 0);
      }
    });
  }
  function roadPath(ctx, cam, T) {
    ctx.beginPath();
    if (T.closed) { appendEdge(ctx, cam, T, +1, true, true); ctx.closePath(); appendEdge(ctx, cam, T, -1, true, true); ctx.closePath(); }
    else { appendEdge(ctx, cam, T, +1, true, true); appendEdge(ctx, cam, T, -1, false, false); ctx.closePath(); }
  }
  function poly(ctx, pts) { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); }
  function line(ctx, cam, a, b) { const A = cam.toScreen(a[0], a[1]), B = cam.toScreen(b[0], b[1]); ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke(); }

  // 地面点阵：世界坐标固定，跟随镜头下用于看出移动
  function groundDots(ctx, cam, W, Hh) {
    const step = 2, SIN_E = M2.camConst.SIN_E;
    const x0 = cam.cx - (W / 2) / cam.ppu - step, x1 = cam.cx + (W / 2) / cam.ppu + step;
    const yr = (Hh / 2 + Math.abs(cam.cyOffPx)) / (cam.ppu * SIN_E) + step;
    ctx.fillStyle = COL.grassDot;
    for (let x = Math.floor(x0 / step) * step; x <= x1; x += step)
      for (let y = Math.floor((cam.cy - yr) / step) * step; y <= cam.cy + yr; y += step) { const p = cam.toScreen(x, y); ctx.fillRect(p[0] - 1.5, p[1] - 1, 3, 2); }
  }

  // 行驶方向箭头：画在路面两侧靠路缘处，不在路中心，不构成驾驶线
  function directionMarks(ctx, cam, T) {
    ctx.fillStyle = COL.arrow;
    const step = 7, HW = T.HW;
    for (let s = 2; s < T.TOTAL - 1; s += step) {
      for (const side of [1, -1]) {
        const q = T.poseAt(s), off = side * (HW - 0.45);
        const bx = q.x - Math.sin(q.th) * off, by = q.y + Math.cos(q.th) * off;
        const pts = [[0.45, 0], [-0.3, 0.25], [-0.15, 0], [-0.3, -0.25]].map(([u, v]) => cam.toScreen(bx + u * Math.cos(q.th) - v * Math.sin(q.th), by + u * Math.sin(q.th) + v * Math.cos(q.th)));
        poly(ctx, pts); ctx.fill();
      }
    }
  }

  function drawGates(ctx, cam, T, snap, diag) {
    const nG = T.gates.length, nextIdx = snap.passes % nG;
    for (const g of T.gates) {
      const isSF = g.id === 'SF' || g.id === 'FINISH', isNext = snap.cars.length > 0 && g.idx === nextIdx && !snap.cars[0].finished;
      if (isSF) {   // 起终点线：路面上画棋盘格
        const n = 8, HW = T.HW;
        for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) {
          const l0 = -HW + 2 * HW * i / n, l1 = -HW + 2 * HW * (i + 1) / n, a0 = j * 0.3 - 0.3, a1 = a0 + 0.3;
          const P = (a, l) => cam.toScreen(g.cx + a * g.tx + l * g.nx, g.cy + a * g.ty + l * g.ny);
          ctx.fillStyle = (i + j) % 2 ? '#111' : '#f4f4f4'; poly(ctx, [P(a0, l0), P(a1, l0), P(a1, l1), P(a0, l1)]); ctx.fill();
        }
      }
      // 门柱：路缘外侧的小柱子（下一道门高亮）
      for (const side of [1, -1]) {
        const l = side * (T.HW + 0.35), px = g.cx + l * g.nx, py = g.cy + l * g.ny, p = cam.toScreen(px, py), hp = cam.heightPx(0.9);
        ctx.strokeStyle = isNext ? COL.gateNext : COL.gate; ctx.lineWidth = isNext ? Math.max(3, cam.ppu * 0.14) : Math.max(2, cam.ppu * 0.08);
        ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0], p[1] - hp); ctx.stroke();
      }
      if (diag) { ctx.setLineDash([8, 6]); ctx.strokeStyle = COL.gateNext; ctx.lineWidth = 1.5; line(ctx, cam, g.p1, g.p2); ctx.setLineDash([]);
        const a = cam.toScreen(g.p1[0], g.p1[1]); ctx.fillStyle = COL.gateNext; ctx.font = '16px sans-serif'; ctx.fillText(g.id, a[0] + 4, a[1] - 4); }
    }
  }

  function bodyPts(cam, c) {
    return [[-CAR.rear_overhang, CAR.width / 2], [1 + CAR.front_overhang, CAR.width / 2], [1 + CAR.front_overhang, -CAR.width / 2], [-CAR.rear_overhang, -CAR.width / 2]]
      .map(b => { const p = bodyToWorld(c.x, c.y, c.th, b[0], b[1]); return cam.toScreen(p[0], p[1]); });
  }
  function wheelRect(cam, c, cx, cy, ang) {
    const hl = 0.15, hw = 0.06, out = [];
    for (const [bx, by] of [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]]) {
      const co = Math.cos(ang), si = Math.sin(ang), p = bodyToWorld(c.x, c.y, c.th, cx + bx * co - by * si, cy + bx * si + by * co);
      out.push(cam.toScreen(p[0], p[1]));
    }
    return out;
  }
  function shade(hex, f) { const n = parseInt(hex.slice(1), 16); const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255; return 'rgb(' + [r, g, b].map(v => Math.round(v * f)).join(',') + ')'; }

  function drawCar(ctx, cam, c, opts) {
    const hp = cam.heightPx(CAR.roof_height), body = bodyPts(cam, c);
    const topC = c.isPlayer ? COL.top : c.color, sideC = c.isPlayer ? COL.body : shade(c.color, 0.55);
    ctx.globalAlpha = c.isPlayer ? 1 : 0.82;
    ctx.fillStyle = sideC; poly(ctx, body); ctx.fill();
    const top = body.map(p => [p[0], p[1] - hp]);
    ctx.fillStyle = topC; poly(ctx, top); ctx.fill();
    // 车头标记：车顶前部的白色三角（指示朝向）
    const f = (bx, by) => { const p = bodyToWorld(c.x, c.y, c.th, bx, by), s = cam.toScreen(p[0], p[1]); return [s[0], s[1] - hp]; };
    ctx.fillStyle = 'rgba(255,255,255,0.9)'; poly(ctx, [f(1.15, 0), f(0.7, 0.22), f(0.7, -0.22)]); ctx.fill();
    const vh=M2.q14Visual&&M2.q14Visual.snapshot(),hero=!!(vh&&vh.q15&&vh.highlight&&vh.highlight.kind==='defend'&&vh.highlight.targetId===c.id);
    if (c.pedal === 'brake'||c.ctrl&&c.ctrl.pedal==='brake') { ctx.fillStyle = hero?'#ff5946':'#ff3322'; for (const sd of [-1, 1]) { const a = f(-.25, sd * .18); ctx.fillRect(a[0] - (hero?4:3), a[1] - (hero?3:2), hero?8:6, hero?6:4); } }
    if (c.isPlayer) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(2, cam.ppu * 0.07); poly(ctx, top); ctx.stroke(); }
    CAR.wheels.forEach(([wx, wy], i) => {
      const r = wheelRect(cam, c, wx, wy, i >= 2 ? c.delta : 0);
      ctx.fillStyle = COL.wheel; poly(ctx, r); ctx.fill(); ctx.strokeStyle = COL.wheelEdge; ctx.lineWidth = 1; ctx.stroke();
    });
    ctx.globalAlpha = 1;
    // 名牌
    const lab = bodyToWorld(c.x, c.y, c.th, 0.5, 0), ls = cam.toScreen(lab[0], lab[1]);
    const fs = Math.max(16, Math.min(26, cam.ppu * 0.55));
    ctx.font = 'bold ' + fs + 'px sans-serif'; ctx.textAlign = 'center';
    const wake = opts.wake_viz && M2.windViz ? M2.windViz.wakeText(c) : '';
    const txt = (c.isPlayer ? '你' : c.name) + (wake ? ' · ' + wake : '');
    const ty = ls[1] - hp - cam.ppu * 0.75;
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; const w = ctx.measureText(txt).width + 12; ctx.fillRect(ls[0] - w / 2, ty - fs, w, fs + 6);
    ctx.fillStyle = c.isPlayer ? '#fff' : c.color; ctx.fillText(txt, ls[0], ty);
    if (c.isPlayer) { ctx.fillStyle = '#fff'; poly(ctx, [[ls[0] - 8, ty + 8], [ls[0] + 8, ty + 8], [ls[0], ty + 16]]); ctx.fill(); }
    ctx.textAlign = 'left';
  }

  function minimap(ctx, T, snap, x0, y0, w, h) {
    const b = T.bounds, sc = Math.min((w - 20) / (b.maxX - b.minX), (h - 20) / (b.maxY - b.minY));
    const P = (x, y) => [x0 + 10 + (x - b.minX) * sc, y0 + h - 10 - (y - b.minY) * sc];
    ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(x0, y0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 4; ctx.beginPath();
    T.sampleCenterline(1).forEach((r, i) => { const p = P(r[1], r[2]); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
    if (T.closed) ctx.closePath(); ctx.stroke();
    const g = T.gates[0], gp = P(g.cx, g.cy); ctx.fillStyle = '#fff'; ctx.fillRect(gp[0] - 2, gp[1] - 7, 4, 14);
    for (let i = snap.cars.length - 1; i >= 0; i--) { const c = snap.cars[i], p = P(c.x, c.y); ctx.fillStyle = c.isPlayer ? '#ff3b30' : c.color; ctx.beginPath(); ctx.arc(p[0], p[1], c.isPlayer ? 7 : 5.5, 0, 7); ctx.fill(); if (c.isPlayer) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); } }
  }

  function draw(ctx, cam, T, snap, opts) {
    opts = opts || {};
    const W = M2.CAMERA.logical_w, Hh = M2.CAMERA.logical_h;
    ctx.fillStyle = COL.grass; ctx.fillRect(0, 0, W, Hh);
    if (opts.staticLayer) staticTrack(ctx, cam, T, W, Hh);
    else staticDraw(ctx, cam, T, W, Hh);
    drawGates(ctx, cam, T, snap, opts.diag);
    if (!opts.plain && M2.q14Visual) M2.q14Visual.draw2d(ctx, cam, T, snap);
    if (opts.diag) {
      ctx.strokeStyle = 'rgba(0,229,255,0.6)'; ctx.lineWidth = 1; ctx.beginPath();
      T.sampleCenterline(0.5).forEach((r, i) => { const p = cam.toScreen(r[1], r[2]); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }); ctx.stroke();
    }
    for (let i = snap.cars.length - 1; i >= 0; i--) drawCar(ctx, cam, snap.cars[i], opts);
    if (opts.wake_viz && M2.windViz) M2.windViz.wake2d(ctx, cam, snap);
    if (snap.sc) {   // impl-7 安全车（只是显示）
      const c = { x: snap.sc.x, y: snap.sc.y, th: snap.sc.th }, hp = cam.heightPx(CAR.roof_height), body = bodyPts(cam, c);
      ctx.fillStyle = '#c9c9c9'; poly(ctx, body); ctx.fill(); ctx.fillStyle = '#f2f2f2'; poly(ctx, body.map(p => [p[0], p[1] - hp])); ctx.fill();
      const ls = cam.toScreen(c.x, c.y); ctx.fillStyle = Math.floor(performance.now() / 260) % 2 ? '#ffb000' : '#4a3000'; ctx.fillRect(ls[0] - 9, ls[1] - hp - 6, 18, 6);
      ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffd21a'; ctx.fillText('安全车', ls[0], ls[1] - hp - cam.ppu * 0.75); ctx.textAlign = 'left';
    }
    for (const c of snap.cars) if (c.crash) { const p = cam.toScreen(c.x, c.y); ctx.strokeStyle = '#ff4a3d'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(p[0], p[1], Math.max(24, cam.ppu * 1.1), 0, 7); ctx.stroke(); }
    if (opts.diag) {
      ctx.fillStyle = '#ff00ff';
      for (const c of snap.cars) for (const [wx, wy] of CAR.wheels) { const w = bodyToWorld(c.x, c.y, c.th, wx, wy), p = cam.toScreen(w[0], w[1]); ctx.beginPath(); ctx.arc(p[0], p[1], 2.5, 0, 7); ctx.fill(); }
    }
    if (opts.offroadMark) {
      const c = snap.cars[0], bc = bodyToWorld(c.x, c.y, c.th, 0.5, 0), p = cam.toScreen(bc[0], bc[1]);
      ctx.strokeStyle = '#ffeb3b'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(p[0], p[1], Math.max(30, cam.ppu * 1.3), 0, 7); ctx.stroke();
    }
    if (opts.minimap) minimap(ctx, T, snap, W - 330, 20, 310, 220);
    if (opts.flash) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 80, 80); }
  }

  // 车库预览：静态俯视示意
  function staticDraw(ctx, cam, T, w, h) {
    groundDots(ctx, cam, w, h);
    roadPath(ctx, cam, T);
    ctx.fillStyle = COL.road; ctx.fill('evenodd');
    ctx.strokeStyle = COL.edge; ctx.lineWidth = Math.max(2, cam.ppu * 0.06); ctx.stroke();
    directionMarks(ctx, cam, T);
  }
  // World-aligned tiles: each tile is baked once at the actual canvas pixel density.
  // Moving the camera only blits tiles; changing track/zoom/DPR invalidates this cache.
  let staticCache = { key: '', tiles: new Map(), bakes: 0 };
  function staticTrack(ctx, cam, T, w, h) {
    const o = cam.toScreen(0, 0), px = cam.ppu * (cam.q14Center ? cam.q14Center.scale : 1), py = -px * M2.camConst.SIN_E;
    const tr = ctx.getTransform(), dx = Math.hypot(tr.a, tr.b), dy = Math.hypot(tr.c, tr.d), size = 512, pad = 2;
    const key = [T.id, T.hash, cam.ppu, px, py, dx, dy].join('|');
    if (staticCache.key !== key) staticCache = { key, tiles: new Map(), bakes: 0 };
    for (let iy = Math.floor(-o[1] / size); iy <= Math.floor((h - o[1]) / size); iy++) {
      for (let ix = Math.floor(-o[0] / size); ix <= Math.floor((w - o[0]) / size); ix++) {
        const id = ix + ',' + iy; let tile = staticCache.tiles.get(id);
        if (!tile) {
          tile = root.document.createElement('canvas');
          tile.width = Math.ceil((size + pad * 2) * dx); tile.height = Math.ceil((size + pad * 2) * dy);
          const g = tile.getContext('2d'); g.setTransform(dx, 0, 0, dy, 0, 0);
          const tc = { ppu: cam.ppu, cx: (ix + .5) * size / px, cy: (iy + .5) * size / py, cyOffPx: 0,
            toScreen: (x, y) => [x * px - ix * size + pad, y * py - iy * size + pad] };
          g.fillStyle = COL.grass; g.fillRect(0, 0, size + pad * 2, size + pad * 2);
          staticDraw(g, tc, T, size + pad * 2, size + pad * 2);
          staticCache.tiles.set(id, tile); staticCache.bakes++;
        }
        ctx.drawImage(tile, pad * dx, pad * dy, size * dx, size * dy, o[0] + ix * size, o[1] + iy * size, size, size);
      }
    }
  }
  M2.render2d = { draw, minimap, COL, staticStats: () => ({ tiles: staticCache.tiles.size, bakes: staticCache.bakes }) };
})(typeof globalThis !== 'undefined' ? globalThis : this);
