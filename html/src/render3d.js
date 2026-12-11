/* M2 三维渲染（three.js r160，WebGL）。只读模拟快照与镜头姿态；从不写模拟状态。
 * 世界映射：模拟 x, y = 地面；z 向上。全部几何由道路数据程序生成（T.prims / HW / gates / bounds / zones / speed_trap_s / poseAt / nearest），不写死任何一条赛道。
 * 路边物由道路摘要哈希作种子的伪随机数确定性摆放：同一条赛道每次相同。
 *
 * 只是布景、不存在于模拟中的东西（模拟里地面是平面，路外只有草地，车只会碰到别的车）：
 *   地形起伏（路缘外 FLAT 单位以内保持平，之后才逐渐起伏；远处一圈更高的山）、树、石头、轮胎墙、护栏、围栏、广告牌、灯柱、看台、龙门、距离牌、
 *   制动区的胶痕（静态，铺满车道宽度的几条深色条纹——不画成一条线，不构成推荐路线）。
 *   遮挡规则：高度 h 的物体离路缘至少 0.8·h + 余量；起点横梁半透明；所以三种镜头下都不会完全挡住路面上的车。
 * 只是显示、不回写模拟的效果：车身侧倾/俯仰（由核心给的 aLat / aLon 换算并平滑）、车轮滚动、刹车灯与制动盘发亮、车底接触阴影，
 *   以及全部行驶特效（impl-4 起在 fx3d.js：排气火焰、转速上限回火、尾翼涡流、制动热流、尾灯光带、卡通烟、擦痕、尾流气流条、速度条、超越“翼”等）。
 * impl-4 增加的速度参照物（只是布景）：车道中线虚线、直道旁的灌木带、急弯外侧的黄黑导向牌、更密的广告牌。
 * 车身外观如实反映配置：由 config_id 解析出零件，再用解析后的实际参数相对 M2.G1_CAR 基线的大小决定外形（见 lookOf），
 *   所以零件数值或编号调整后外观跟着变；解析不了的配置（如诊断模式的 M0）用基线外形。
 * 不做固定步之间的插值：画面直接显示最近一个模拟网格点的状态。
 */
(function (root) {
  'use strict';
  const M2 = root.M2, CAR = M2.CAR_BODY, RAD = Math.PI / 180;
  const QUALITY = { high: { shadow: 2048, fx: 1.0, props: 1.0, cell: 4, extras: true }, mid: { shadow: 1024, fx: 0.7, props: 0.6, cell: 5, extras: true }, low: { shadow: 0, fx: 0.4, props: 0.3, cell: 9, extras: false } };   // fx：特效数量预算（低画质也保留特效，只是数量减少）
  const COL = { sky: 0xa9c9da, grassA: '#5f8f45', grassB: '#557f3e', grassC: '#6a9a4c', runoff: 0x7d8457, road: 0x5a5d68, roadEdge: 0x4c4f59, rubber: 0x474a54, line: 0xe8e8e8,
                kerbR: 0xd23a34, kerbW: 0xf2f2f2, arrow: 0x6c707c, tyreR: 0xc8362f, tyreW: 0xe9e9e9, trunk: 0x6b4a2e, leafA: 0x2f6b3a, leafB: 0x3d7d42, rock: 0x8d8f94,
                player: 0xe53935, glass: 0x1b2530, wheel: 0x17181c, hub: 0x8a8f98, gate: 0x8a6a10, gateNext: 0xffd21a, rail: 0xc3c8d0, trap: 0x4fc3f7 };
  const RUN = 1.2, FLAT = 5;   // 路缘外缓冲带宽度；缓冲带外保持平坦的宽度
  let THREE = null, renderer = null, scene = null, camera = null, sun = null, hemi = null;
  const st = { ok: false, reason: 'not_initialised', quality: 'high', trackKey: null, world: null, cars: [], carKey: null, fx: null, runKey: null, epoch: null,
               lastDrawMs: 0, diagObj: null, gatePosts: null, gateIdx: -2, show: null, shadowTex: null,
               rl: null, rlShown: 0, wet: null, rain: null, wxKey: null, cloud: 0 };   // impl-9：走线色带、湿路覆盖层、雨丝、天色

  function mulberry(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const rainRng = mulberry(0x52A10042);   // deterministic rain streak PRNG
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = k => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
  const lerp = (a, b, k) => a + (b - a) * k;

  // ---------- 合并几何构造器（顶点色） ----------
  function GB() { this.p = []; this.c = []; this.i = []; }
  GB.prototype.quad = function (a, b, c, d, col, col2) {   // a→b→c→d 从正面看为逆时针；col2 给出时 c、d 用 col2
    const n = this.p.length / 3, k1 = new THREE.Color(col), k2 = col2 == null ? k1 : new THREE.Color(col2);
    this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2]);
    this.c.push(k1.r, k1.g, k1.b, k1.r, k1.g, k1.b, k2.r, k2.g, k2.b, k2.r, k2.g, k2.b);
    this.i.push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  GB.prototype.box = function (cx, cy, cz, sx, sy, sz, rz, col, colTop) {
    const co = Math.cos(rz || 0), si = Math.sin(rz || 0), hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const P = (a, b, c) => [cx + a * hx * co - b * hy * si, cy + a * hx * si + b * hy * co, cz + c * hz];
    this.quad(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), colTop == null ? col : colTop);
    this.quad(P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), P(1, -1, 1), col);
    this.quad(P(-1, 1, -1), P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), col);
    this.quad(P(1, 1, -1), P(-1, 1, -1), P(-1, 1, 1), P(1, 1, 1), col);
    this.quad(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), col);
  };
  GB.prototype.mesh = function (opt) {
    opt = opt || {};
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i); g.computeVertexNormals();
    const mo = { vertexColors: true, side: opt.double ? THREE.DoubleSide : THREE.FrontSide };
    if (opt.opacity != null) { mo.transparent = true; mo.opacity = opt.opacity; mo.depthWrite = false; }
    const m = opt.basic ? new THREE.MeshBasicMaterial(mo) : new THREE.MeshLambertMaterial(mo);
    if (opt.offset) { m.polygonOffset = true; m.polygonOffsetFactor = -opt.offset; m.polygonOffsetUnits = -opt.offset * 2; }
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = !!opt.cast; mesh.receiveShadow = !!opt.receive;
    return mesh;
  };

  // 道路坐标 → 世界
  function at(T, s, lat, z) { const q = T.poseAt(s); return [q.x - Math.sin(q.th) * lat, q.y + Math.cos(q.th) * lat, z || 0]; }
  function clipS(T, s) { return T.closed ? s : Math.max(0, Math.min(T.TOTAL, s)); }
  /* 沿道路的带：横向 la..lb（lb > la），弧长 s0..s1，colFn(k) 给第 k 段的颜色（可返回 [colA, colB] 做横向渐变；null = 跳过） */
  function ribbon(gb, T, s0, s1, la, lb, z, colFn, ds, zb) {
    s0 = clipS(T, s0); s1 = clipS(T, s1);
    const n = Math.max(1, Math.ceil((s1 - s0) / ds));
    for (let k = 0; k < n; k++) {
      const a = s0 + (s1 - s0) * k / n, b = s0 + (s1 - s0) * (k + 1) / n, c = colFn(k, a);
      if (c == null) continue;
      const zz = zb == null ? z : zb;
      if (Array.isArray(c)) gb.quad(at(T, a, la, z), at(T, b, la, z), at(T, b, lb, zz), at(T, a, lb, zz), c[0], c[1]);
      else gb.quad(at(T, a, la, z), at(T, b, la, z), at(T, b, lb, zz), at(T, a, lb, zz), c);
    }
  }

  function grassTexture(rnd) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 256;
    const g = cv.getContext('2d'); g.fillStyle = COL.grassA; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 90; i++) {
      const x = rnd() * 256, y = rnd() * 256, r = 10 + rnd() * 34; g.fillStyle = rnd() < 0.5 ? COL.grassB : COL.grassC; g.globalAlpha = 0.35;
      for (const ox of [-256, 0, 256]) for (const oy of [-256, 0, 256]) { g.beginPath(); g.ellipse(x + ox, y + oy, r, r * (0.5 + rnd() * 0.5), rnd() * 3, 0, 7); g.fill(); }
    }
    g.globalAlpha = 1;
    const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return t;
  }
  function digitTexture(txt) {
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 48; const g = cv.getContext('2d');
    g.fillStyle = '#f4f4f4'; g.fillRect(0, 0, 64, 48); g.fillStyle = '#c62828'; g.fillRect(0, 0, 64, 5); g.fillRect(0, 43, 64, 5);
    g.fillStyle = '#111'; g.font = 'bold 36px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 32, 25);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  /* Q18 R11 procedural asphalt: 256x256 tile = high-frequency grain + darker rubbered-in groove around the racing line + a transverse
   * seam every tile (tile = 10 m along s). Zero external assets, built once per world. */
  function asphaltTexture() {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 256; const g = cv.getContext('2d');
    g.fillStyle = '#5a5d68'; g.fillRect(0, 0, 256, 256);
    let seed = 1234567; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const img = g.getImageData(0, 0, 256, 256), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const n = (rnd() - 0.5) * 34, y = (i / 4 / 256) | 0, x = (i / 4) % 256;   // x across the road, y along s
      const groove = Math.exp(-Math.pow((x - 128) / 54, 2)) * 26, seam = y < 2 ? -18 : 0;
      d[i] = Math.max(0, Math.min(255, 90 + n - groove + seam)); d[i + 1] = Math.max(0, Math.min(255, 93 + n - groove + seam)); d[i + 2] = Math.max(0, Math.min(255, 104 + n - groove * 0.9 + seam)); d[i + 3] = 255; }
    g.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
  }
  /* ribbon with uv: u across (0..1 over la..lb), v along s in units of tileM */
  function ribbonUV(T, s0, s1, la, lb, z, ds, tileM) {
    const p = [], uv = [], ix = []; const n = Math.max(1, Math.ceil((s1 - s0) / ds));
    for (let k = 0; k <= n; k++) { const sk = s0 + (s1 - s0) * k / n, A = at(T, sk, la, z), B = at(T, sk, lb, z); p.push(A[0], A[1], A[2], B[0], B[1], B[2]); uv.push(0, sk / tileM, 1, sk / tileM); }
    for (let k = 0; k < n; k++) { const a = 2 * k; ix.push(a, a + 2, a + 3, a, a + 3, a + 1); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(ix); geo.computeVertexNormals(); return geo;
  }
  function blobTexture() {
    if (st.shadowTex) return st.shadowTex;
    const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d'), gr = g.createRadialGradient(32, 32, 4, 32, 32, 31);
    gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.75)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return (st.shadowTex = new THREE.CanvasTexture(cv));
  }

  /* 地形高度（只是布景）。离路缘 RUN + FLAT 以内恒为 0；之后按到道路的距离缓慢抬升（斜率有上限，所以不会挡住路面）；
   * 离整条赛道包围盒 45 单位以外逐渐升成一圈更高的山。 */
  function makeTerrain(T, rnd) {
    const b = T.bounds, flat = T.HW + RUN + FLAT, p = [rnd() * 6.28, rnd() * 6.28, rnd() * 6.28, rnd() * 6.28, rnd() * 6.28];
    const n1 = (x, y) => clamp(0.5 + 0.28 * Math.sin(x * 0.047 + p[0]) * Math.cos(y * 0.053 + p[1]) + 0.16 * Math.sin((x + y) * 0.023 + p[2]) + 0.1 * Math.cos((x - 1.3 * y) * 0.085 + p[3]), 0, 1);
    const n2 = (x, y) => clamp(0.5 + 0.3 * Math.sin(x * 0.012 + p[4]) + 0.25 * Math.cos(y * 0.015 + p[0]) + 0.12 * Math.sin((x - y) * 0.031 + p[1]), 0, 1);
    return (x, y, d) => {
      if (d == null) d = T.nearest(x, y).dist;
      if (d <= flat) return 0;
      const near = Math.min(smooth((d - flat) / 30) * 3.6 * n1(x, y), (d - flat) * 0.16);
      const out = Math.hypot(Math.max(b.minX - x, 0, x - b.maxX), Math.max(b.minY - y, 0, y - b.maxY));
      return near + smooth((out - 45) / 120) * (9 + 24 * n2(x, y));
    };
  }

  // ---------- 静态世界 ----------
  function buildWorld(T) {
    const Q = QUALITY[st.quality], grp = new THREE.Group(), HW = T.HW, b = T.bounds, rnd = mulberry(parseInt(T.hash || '1234', 16) || 1234);
    // impl-5 维修道：中心线横向位置 pitLat(u)（u = 从维修道入口算起的弧长，与 sim.js _pitPose 同一条平滑曲线）。
    // 布景用的“离路距离”把维修道也当作路面（维修道边缘 = 路缘），所以护栏、灌木、灯柱、树都会让开维修道。
    const PT = T.pit || null, PL = PT ? T.fwd(PT.s_in, PT.s_out) : 0;
    const pitLat = u => { const tp = PT.taper, sm = x => x * x * (3 - 2 * x), lane = PT.side * PT.lat, a = PT.side * (HW - 0.6), e = PT.side * (HW - M2.PIT.exit_lat_in);
      if (u < tp) return a + (lane - a) * sm(Math.max(0, u / tp)); if (u > PL - tp) return lane + (e - lane) * sm(Math.min(1, (u - (PL - tp)) / tp)); return lane; };
    const dPit = (x, y) => { if (!PT) return Infinity; const n = T.nearest(x, y), u = T.fwd(PT.s_in, n.s); if (u > PL) return Infinity; return Math.max(0, Math.abs(n.lat - pitLat(u)) - PT.half) + HW; };
    const dRoad = (x, y) => Math.min(T.nearest(x, y).dist, dPit(x, y)), hT = makeTerrain(T, rnd);
    const C3 = M2.CAMERA3D, camF = [Math.cos(C3.yaw_fixed_deg * RAD), Math.sin(C3.yaw_fixed_deg * RAD)];
    // ---- 地面：带起伏的网格（顶点色随高度变化），下面垫一张大平面防止露底 ----
    const M = 210, cell = Q.cell, x0 = b.minX - M, y0 = b.minY - M, nx = Math.ceil((b.maxX - b.minX + 2 * M) / cell), ny = Math.ceil((b.maxY - b.minY + 2 * M) / cell);
    const gp = new Float32Array((nx + 1) * (ny + 1) * 3), gc = new Float32Array((nx + 1) * (ny + 1) * 3), gu = new Float32Array((nx + 1) * (ny + 1) * 2), gi = [];
    const cLow = new THREE.Color(0xdfe8d8), cHigh = new THREE.Color(0xfff6d8), cRock = new THREE.Color(0x9aa39a), cc = new THREE.Color();
    for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) {
      const x = x0 + i * cell, y = y0 + j * cell, h = hT(x, y);
      gp[k * 3] = x; gp[k * 3 + 1] = y; gp[k * 3 + 2] = h; gu[k * 2] = x / 42; gu[k * 2 + 1] = y / 42;
      cc.copy(cLow).lerp(cHigh, clamp(h / 5, 0, 1)).lerp(cRock, smooth((h - 14) / 14)); gc[k * 3] = cc.r; gc[k * 3 + 1] = cc.g; gc[k * 3 + 2] = cc.b;
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, c = a + nx + 1; gi.push(a, a + 1, c + 1, a, c + 1, c); }
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.BufferAttribute(gp, 3)); gg.setAttribute('color', new THREE.BufferAttribute(gc, 3)); gg.setAttribute('uv', new THREE.BufferAttribute(gu, 2));
    gg.setIndex(gi); gg.computeVertexNormals();
    const tex = grassTexture(rnd), ground = new THREE.Mesh(gg, new THREE.MeshLambertMaterial({ map: tex, vertexColors: true }));
    ground.receiveShadow = true; grp.add(ground);
    const under = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshBasicMaterial({ color: 0x4d7a3c })); under.position.set((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, -3); grp.add(under);

    // ---- 路面层（由下到上：缓冲带、沥青、标线/路肩/箭头/胶痕），用多边形偏移避免闪烁 ----
    const g1 = new GB(), g2 = new GB(), g3 = new GB(), DS = 0.5;
    ribbon(g1, T, 0, T.TOTAL, -(HW + RUN), HW + RUN, 0.012, () => COL.runoff, DS);
    const lm = HW * 0.6;
    ribbon(g2, T, 0, T.TOTAL, -HW, -lm, 0.024, () => [COL.roadEdge, COL.road], DS);
    ribbon(g2, T, 0, T.TOTAL, -lm, lm, 0.024, () => COL.road, DS);
    ribbon(g2, T, 0, T.TOTAL, lm, HW, 0.024, () => [COL.road, COL.roadEdge], DS);
    // 制动区胶痕：铺满车道宽度的若干条深色条纹（不是一条线）
    if (Q.extras) for (const z of (T.zones || [])) if (z.type === 'brake') { const n = Math.max(4, Math.round(HW * 1.6));
      for (let i = 0; i < n; i++) { const l = -HW * 0.72 + 1.44 * HW * (i + 0.5) / n + (rnd() - 0.5) * 0.2, a = z.s0 + rnd() * (z.s1 - z.s0) * 0.35;
        ribbon(g3, T, a, z.s1 + 1.5, l - 0.16, l + 0.16, 0.034, () => COL.rubber, 1); } }
    for (const sd of [1, -1]) ribbon(g3, T, 0, T.TOTAL, sd > 0 ? HW - 0.22 : -HW + 0.08, sd > 0 ? HW - 0.08 : -HW + 0.22, 0.036, () => COL.line, DS);
    // impl-4 车道中线虚线：每 4 单位一段（长 1.6）。只是标线，不是推荐路线；它让路面有东西从车旁掠过
    for (let a = 0; a + 1.6 < T.TOTAL; a += 4) ribbon(g3, T, a, a + 1.6, -0.09, 0.09, 0.0365, () => 0xb9bec8, 0.8);
    // 路肩（红白）：每个弯的内侧全程；出口外侧（弯的后 45% + 出弯后 3 单位）
    const kerb = (s0, s1, sd) => ribbon(g3, T, s0, s1, sd > 0 ? HW : -(HW + 0.5), sd > 0 ? HW + 0.5 : -HW, sd > 0 ? 0.04 : 0.075, k => (k % 2 ? COL.kerbW : COL.kerbR), 0.6, sd > 0 ? 0.075 : 0.04);
    for (const p of T.prims) if (p.kind === 'A') { kerb(p.s0, p.s1, p.sg); kerb(p.s0 + p.length * 0.55, p.s1 + 3, -p.sg); }
    // 起终点棋盘格
    const sf = T.gates.find(g => g.id === 'SF' || g.id === 'FINISH') || T.gates[0];
    if (sf) { const n = Math.max(6, Math.round(HW * 2 / 0.55)), w = 2 * HW / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) {
        const l0 = -HW + w * i, a0 = (j - 1) * 0.42, P = (a, l) => [sf.cx + a * sf.tx + l * sf.nx, sf.cy + a * sf.ty + l * sf.ny, 0.038];
        g3.quad(P(a0, l0), P(a0 + 0.42, l0), P(a0 + 0.42, l0 + w), P(a0, l0 + w), (i + j) % 2 ? 0x16171a : 0xf4f4f4);
      } }
    // 测速点：路面上一条蓝色细线
    if (T.speed_trap_s != null) ribbon(g3, T, T.speed_trap_s - 0.09, T.speed_trap_s + 0.09, -HW, HW, 0.037, () => COL.trap, 1);
    // 方向箭头：靠路缘、很淡，不构成驾驶线
    for (let s = 3; s < T.TOTAL - 2; s += 9) for (const sd of [1, -1]) {
      const q = T.poseAt(s), o = sd * (HW - 0.7), bx = q.x - Math.sin(q.th) * o, by = q.y + Math.cos(q.th) * o, c = Math.cos(q.th), si = Math.sin(q.th);
      const P = (u, v) => [bx + u * c - v * si, by + u * si + v * c, 0.037];
      g3.quad(P(0.55, 0), P(-0.25, 0.3), P(-0.05, 0), P(-0.25, -0.3), COL.arrow);
    }
    // 发车格（M2.GRID 中该赛道的每个车位）
    const grid = M2.GRID && M2.GRID[T.id];
    if (grid) { const boxes = [grid.player].concat(grid.ai || []).filter(Boolean);
      for (const [gs0, gl] of boxes) { const f = gs0 + 1.45, w = 0.6;
        ribbon(g3, T, f, f + 0.12, gl - w, gl + w, 0.037, () => COL.line, 1);
        ribbon(g3, T, f - 0.8, f, gl - w, gl - w + 0.1, 0.037, () => COL.line, 1); ribbon(g3, T, f - 0.8, f, gl + w - 0.1, gl + w, 0.037, () => COL.line, 1); } }
    // impl-5 维修道：沥青、两侧白线、限速起止线、停车框（黄色）
    const gpm = new GB(), gpl = new GB();   // impl-12 P4：停车框 / 棒棒糖单独成网格（开维修位时隐藏）
    if (PT) {
      const N = Math.ceil(PL / 0.5), hf = PT.half, S = u => PT.s_in + u;
      for (let k = 0; k < N; k++) {
        const u0 = PL * k / N, u1 = PL * (k + 1) / N, c0 = pitLat(u0), c1 = pitLat(u1);
        g2.quad(at(T, S(u0), c0 - hf - 0.25, 0.023), at(T, S(u1), c1 - hf - 0.25, 0.023), at(T, S(u1), c1 + hf + 0.25, 0.023), at(T, S(u0), c0 + hf + 0.25, 0.023), COL.road);
        for (const e of [-1, 1]) { const l0 = c0 + e * hf, l1 = c1 + e * hf; g3.quad(at(T, S(u0), l0 - 0.06, 0.036), at(T, S(u1), l1 - 0.06, 0.036), at(T, S(u1), l1 + 0.06, 0.036), at(T, S(u0), l0 + 0.06, 0.036), COL.line); }
      }
      for (const u of [PT.taper, PL - PT.taper]) { const c = pitLat(u); for (let i = 0; i < 6; i++) { const l = c - hf + 2 * hf * (i + 0.25) / 6; g3.quad(at(T, S(u) - 0.1, l, 0.037), at(T, S(u) + 0.1, l, 0.037), at(T, S(u) + 0.1, l + 0.18, 0.037), at(T, S(u) - 0.1, l + 0.18, 0.037), COL.line); } }
      const ub = T.fwd(PT.s_in, PT.s_box), cb = pitLat(ub), yb = 0xf2c418;
      ribbon(gpm, T, S(ub) - 0.35, S(ub) + 1.25, cb - hf + 0.15, cb - hf + 0.27, 0.037, () => yb, 2); ribbon(gpm, T, S(ub) - 0.35, S(ub) + 1.25, cb + hf - 0.27, cb + hf - 0.15, 0.037, () => yb, 2);
      ribbon(gpm, T, S(ub) - 0.35, S(ub) - 0.23, cb - hf + 0.15, cb + hf - 0.15, 0.037, () => yb, 1); ribbon(gpm, T, S(ub) + 1.13, S(ub) + 1.25, cb - hf + 0.15, cb + hf - 0.15, 0.037, () => yb, 1);
    }
    const gp12 = !!(M2.Q18R12 && M2.Q18R12.gpTracks.indexOf(T.id) >= 0);   // Q18 R12 circuits get the same asphalt / boards as loopGP
    if ((T.id === 'loopGP' || gp12) && M2.Q18R11) {   // Q18 R11 asphalt layer (grain + groove + seams), under the markings
      const geo = ribbonUV(T, 0, T.TOTAL, -HW, HW, 0.0245, 1.0, 10), mat = new THREE.MeshLambertMaterial({ map: asphaltTexture(), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2.5, polygonOffsetUnits: -5 });
      const mr = new THREE.Mesh(geo, mat); mr.receiveShadow = true; mr.renderOrder = 2; grp.add(mr); st.r11Road = mr; }
    const m1 = g1.mesh({ receive: true, double: true, offset: 1 }), m2 = g2.mesh({ receive: true, double: true, offset: 2 }), m3 = g3.mesh({ receive: true, double: true, offset: 3 });
    m1.renderOrder = 1; m2.renderOrder = 2; m3.renderOrder = 3; grp.add(m1, m2, m3); st.criticalRoad=[m1,m2,m3];
    st.pitMark = [];
    if (gpm.p.length) { const mm = gpm.mesh({ receive: true, double: true, offset: 3 }); mm.renderOrder = 3; grp.add(mm); st.pitMark.push(mm); }
    // impl-9 湿路覆盖层（晴天不可见；自己的随机数，不影响布景的随机序列）
    st.wet = buildWet(T); grp.add(st.wet.mesh); st.wxKey = null;

    // ---- 立体物（合并为一个网格）----
    const gs = new GB(), gt = new GB();   // gt：半透明（起点横梁、围栏网）
    if (sf) {   // 起点：两侧立柱 + 半透明的高横幅（不挡住下面经过的车）
      for (const sd of [1, -1]) gs.box(sf.cx + sd * (HW + 0.7) * sf.nx, sf.cy + sd * (HW + 0.7) * sf.ny, 2.3, 0.32, 0.32, 4.6, sf.th, 0x3a3f4a);
      const n = 12, w = 2 * (HW + 0.7) / n;
      for (let i = 0; i < n; i++) { const l = -(HW + 0.7) + w * (i + 0.5); gt.box(sf.cx + l * sf.nx, sf.cy + l * sf.ny, 4.3, 0.12, w, 0.6, sf.th, i % 2 ? 0x16171a : 0xf4f4f4); }
      // 看台：优先放在离镜头较远的一侧（画面里在道路上方），并且要离任何路段足够远
      const depth = 4.5, len = Math.min(16, Math.max(8, T.TOTAL / 12)), hgt = 2.8, far = (sf.nx * camF[0] + sf.ny * camF[1]) >= 0 ? 1 : -1;
      for (const sd of [far, -far]) {
        const off = HW + RUN + hgt * 0.8 + 1.6 + depth / 2; let ok = true;
        for (let u = -len / 2; u <= len / 2 && ok; u += 2) for (const w2 of [-depth / 2, depth / 2]) {
          const x = sf.cx + u * sf.tx + sd * (off + w2) * sf.nx, y = sf.cy + u * sf.ty + sd * (off + w2) * sf.ny;
          if (dRoad(x, y) < off + w2 - 0.6) { ok = false; break; } }
        if (!ok) continue;
        for (let k = 0; k < 4; k++) {   // 4 级台阶，越远越高
          const o = off - depth / 2 + depth * (k + 0.5) / 4, h = hgt * (k + 1) / 4;
          gs.box(sf.cx + sd * o * sf.nx, sf.cy + sd * o * sf.ny, h / 2, len, depth / 4, h, sf.th, 0x7d838f, 0xa9aeb8);
          for (let u = -len / 2 + 0.5; u < len / 2 - 0.3; u += 0.62) { if (rnd() < 0.25) continue;
            gs.box(sf.cx + u * sf.tx + sd * o * sf.nx, sf.cy + u * sf.ty + sd * o * sf.ny, h + 0.2, 0.32, 0.32, 0.4, sf.th, [0xd9534f, 0x4f8fd9, 0xe6c34a, 0xf0f0f0, 0x6fbf73, 0xc07ad1][Math.floor(rnd() * 6)]); }
        }
        const ro = off + depth / 2 + 0.2; gs.box(sf.cx + sd * ro * sf.nx, sf.cy + sd * ro * sf.ny, (hgt + 1.2) / 2, len, 0.3, hgt + 1.2, sf.th, 0x596070);
        break;
      }
    }
    // impl-5 维修墙（路面与维修道之间的矮墙，顶面黄色）与停车框旁的“棒棒糖”指示牌；只是布景，不参与碰撞（模拟里维修道内的车不与赛道上的车接触）
    if (PT) {
      for (let u = PT.taper; u < PL - PT.taper - 0.01; u += 3) { const u1 = Math.min(PL - PT.taper, u + 3), a = at(T, PT.s_in + u, PT.side * PT.wall_lat, 0), c = at(T, PT.s_in + u1, PT.side * PT.wall_lat, 0), q = T.poseAt(PT.s_in + (u + u1) / 2);
        gs.box((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, 0.24, u1 - u, 0.22, 0.48, q.th, 0xc9ccd2, 0xe6c21f); }
      const ub = T.fwd(PT.s_in, PT.s_box), w = at(T, PT.s_box + 0.6, PT.side * (PT.lat + PT.half + 0.45), 0), q = T.poseAt(PT.s_box);
      gpl.box(w[0], w[1], 0.6, 0.06, 0.06, 1.2, q.th, 0x3a3f4a); gpl.box(w[0], w[1], 1.25, 0.08, 0.42, 0.42, q.th, 0xd23a34, 0xf4f4f4);
    }
    // 测速点立柱
    if (T.speed_trap_s != null) for (const sd of [1, -1]) { const w = at(T, T.speed_trap_s, sd * (HW + 0.3), 0), q = T.poseAt(T.speed_trap_s); gs.box(w[0], w[1], 0.8, 0.2, 0.2, 1.6, q.th, COL.trap); }
    // 直道两侧：护栏；广告牌与灯柱（高画质）
    const PAL = [0xd9534f, 0x3f7fd0, 0xe6b422, 0x2e9e6a, 0x8a5fc7, 0xe07a2f];
    T.prims.forEach((p, pi) => {
      if (p.kind !== 'S') return;
      for (const sd of [1, -1]) {
        const off = sd * (HW + RUN + 0.35);
        for (let u = 0; u < p.length - 0.01; u += 3) {
          const u1 = Math.min(p.length, u + 3), a = at(T, p.s0 + u, off, 0), c = at(T, p.s0 + u1, off, 0), mx = (a[0] + c[0]) / 2, my = (a[1] + c[1]) / 2;
          if (dRoad(mx, my) < HW + RUN + 0.2) continue;
          gs.box(mx, my, 0.42, u1 - u, 0.1, 0.26, p.th0, COL.rail, 0xe6e9ee); gs.box(a[0], a[1], 0.28, 0.1, 0.14, 0.56, p.th0, 0x6d737d);
        }
      }
      if (!Q.extras || p.length < 30) return;
      const nb = Math.floor(p.length / 30);
      for (let k = 0; k < nb; k++) {   // 广告牌：交替两侧，面向道路；只是色块与条纹，不写任何品牌
        const sd = (k + pi) % 2 ? 1 : -1, s = p.s0 + (k + 0.5) * p.length / nb, off = sd * (HW + RUN + 3.4), w = at(T, s, off, 0);
        if (dRoad(w[0], w[1]) < HW + RUN + 3.2) continue;
        const col = PAL[Math.floor(rnd() * PAL.length)];
        gs.box(w[0], w[1], 1.75, 5, 0.18, 1.3, p.th0, col, 0xeeeeee); gs.box(w[0] - sd * 0.1 * Math.sin(p.th0) * -1, w[1] - sd * 0.1 * Math.cos(p.th0), 1.75, 5.02, 0.06, 0.3, p.th0, 0xf4f4f4);
        for (const e of [-2, 2]) gs.box(w[0] + e * Math.cos(p.th0), w[1] + e * Math.sin(p.th0), 0.55, 0.14, 0.14, 1.1, p.th0, 0x3a3f4a);
      }
      const nl = Math.floor(p.length / 32);
      for (let k = 0; k < nl; k++) {   // 灯柱
        const sd = (k + pi) % 2 ? -1 : 1, s = p.s0 + (k + 0.25) * p.length / nl, w = at(T, s, sd * (HW + RUN + 1.9), 0), w2 = at(T, s, sd * (HW + RUN + 1.2), 0);
        if (dRoad(w[0], w[1]) < HW + RUN + 1.7) continue;
        gs.box(w[0], w[1], 2.2, 0.12, 0.12, 4.4, p.th0, 0x4a505a); gs.box((w[0] + w2[0]) / 2, (w[1] + w2[1]) / 2, 4.35, 0.1, 0.8, 0.1, p.th0, 0x4a505a); gs.box(w2[0], w2[1], 4.3, 0.34, 0.2, 0.1, p.th0, 0xfff3c4);
      }
    });
    // 距离牌 3-2-1：急弯（R ≤ 13、转角 ≥ 55°）前有足够直道时，摆在弯外侧缓冲带
    const digitMat = {}, boards = [];
    const BB11 = T.id === 'loopGP' && M2.Q18R11 ? M2.Q18R11.brakeBoards : gp12 ? (() => { const o = {}, n = T.prims.length;   // heavy corner after a long straight -> 150 / 100 / 50 boards
      T.prims.forEach((p, i) => { if (p.kind !== 'A' || p.R > 13) return; const q = T.prims[(i - 1 + n) % n]; if (q.kind !== 'S') return; if (q.length >= 165) o[p.id] = [150, 100, 50]; else if (q.length >= 110) o[p.id] = [100, 50]; else if (q.length >= 60) o[p.id] = [50]; }); return o; })() : null;
    if (BB11) for (const [cid, dists] of Object.entries(BB11)) { const p = T.byId[cid]; if (!p) continue;   // Q18 R11: real 150 / 100 / 50 m boards, outside of the corner
      for (const back of dists) { const s = (p.s0 - back + T.TOTAL) % T.TOTAL, q = T.poseAt(s), w = at(T, s, -p.sg * (HW + 0.62), 0), w2 = at(T, s, -p.sg * (HW + 2.1), 0);
        gs.box(w2[0], w2[1], 0.75, 0.14, 1.2, 1.5, q.th, 0xf6f6f6, 0x111111); boards.push({ n: back, x: w[0], y: w[1], bx: w2[0], by: w2[1], th: q.th, big: true }); } }
    T.prims.forEach((p, i) => {
      if (BB11) return;
      if (p.kind !== 'A' || p.R > 13 || p.ang < Math.PI * 55 / 180) return;
      const prev = T.prims[(i - 1 + T.prims.length) % T.prims.length];
      if ((i === 0 && !T.closed) || prev.kind !== 'S' || prev.length < 9) return;
      const step = Math.max(5, Math.min(12, prev.length / 6));
      for (let n = 1; n <= 3; n++) { const back = n * step; if (back > prev.length - 1.5) break;
        const s = (p.s0 - back + T.TOTAL) % T.TOTAL, q = T.poseAt(s), w = at(T, s, -p.sg * (HW + 0.62), 0), w2 = at(T, s, -p.sg * (HW + 1.9), 0);
        gs.box(w2[0], w2[1], 0.5, 0.14, 0.9, 1.0, q.th, 0xf2f2f2, 0xd23a34); boards.push({ n, x: w[0], y: w[1], bx: w2[0], by: w2[1], th: q.th }); }
    });
    st.lowSrc = { T, dRoad, boards };   // impl-12 P4b：低机位的路边元素第一次用到时才建（lowDraw）
    // 弯外侧：轮胎墙（实例化）+ 围栏（立柱 + 半透明网）
    const tyres = [], TR = 0.3, layers = st.quality === 'low' ? 1 : 2;
    for (const p of T.prims) if (p.kind === 'A') {
      const off = HW + RUN + 0.5, rOut = p.R + off, step = 2 * TR + 0.03, n = Math.floor((p.length * rOut / p.R + 4) / step);
      const sOf = sOut => p.s0 + (sOut < 0 ? sOut : Math.min(p.length, sOut * p.R / rOut) + Math.max(0, sOut - p.length * rOut / p.R));
      for (let k = 0; k < n; k++) {
        const s = sOf(-2 + k * step); if (!T.closed && (s < 0 || s > T.TOTAL)) continue;
        const w = at(T, T.closed ? (s + T.TOTAL) % T.TOTAL : s, -p.sg * off, 0);
        if (dRoad(w[0], w[1]) < off - 0.25) continue;   // 贴着另一段路时不放
        for (let l = 0; l < layers; l++) tyres.push([w[0], w[1], 0.14 + l * 0.28, (Math.floor(k / 4) + l) % 2]);
      }
      if (Q.extras) { const fo = HW + RUN + 1.7, fr = p.R + fo, fl = p.length * fr / p.R + 4, nf = Math.max(2, Math.round(fl / 2.6)); let prev = null;
        for (let k = 0; k <= nf; k++) {
          const s = sOf(-2 + fl * k / nf); if (!T.closed && (s < 0 || s > T.TOTAL)) { prev = null; continue; }
          const sn = T.closed ? (s + T.TOTAL) % T.TOTAL : s, w = at(T, sn, -p.sg * fo, 0), q = T.poseAt(sn);
          if (dRoad(w[0], w[1]) < fo - 0.3) { prev = null; continue; }
          gs.box(w[0], w[1], 0.95, 0.1, 0.1, 1.9, q.th, 0x5b616b);
          if (prev) { gt.quad([prev[0], prev[1], 0.25], [w[0], w[1], 0.25], [w[0], w[1], 1.85], [prev[0], prev[1], 1.85], 0xb9c2cc);
            const mx = (prev[0] + w[0]) / 2, my = (prev[1] + w[1]) / 2, L = Math.hypot(w[0] - prev[0], w[1] - prev[1]); gs.box(mx, my, 1.88, L, 0.06, 0.06, Math.atan2(w[1] - prev[1], w[0] - prev[0]), 0x5b616b); }
          prev = w;
        } }
    }
    // impl-4 直道旁的灌木带（低矮，护栏外侧；高度 0.5，离路缘 ≥ 0.8·h + 0.6）与急弯外侧的黄黑导向牌（轮胎墙与围栏之间）
    if (st.quality !== 'low') T.prims.forEach(p => {
      if (p.kind !== 'S' || p.length < 12) return;
      for (const sd of [1, -1]) for (let u = 1; u < p.length - 1; u += 2.3) {
        const w = at(T, p.s0 + u + rnd() * 0.6, sd * (HW + RUN + 1.15 + rnd() * 0.25), 0); rnd();
        if (dRoad(w[0], w[1]) < HW + RUN + 1.05) continue;
        const sz = 0.75 + rnd() * 0.5, hh = 0.36 + rnd() * 0.16;
        gs.box(w[0], w[1], hh / 2, sz, sz * 0.8, hh, p.th0 + rnd() * 0.6, rnd() < 0.5 ? 0x356f38 : 0x2c6233, 0x4a8a46);
      }
    });
    T.prims.forEach(p => {
      if (p.kind !== 'A' || p.R > 16 || p.ang < Math.PI * 50 / 180) return;
      const off = HW + RUN + 1.4, rOut = p.R + off, n = Math.max(2, Math.floor(p.length * rOut / p.R / 3.2));
      for (let k = 0; k < n; k++) {
        const sC = p.s0 + p.length * (k + 0.5) / n, q = T.poseAt(sC), w = at(T, sC, -p.sg * off, 0);
        if (dRoad(w[0], w[1]) < off - 0.25) continue;
        const c = Math.cos(q.th), si = Math.sin(q.th);
        for (let j = 0; j < 4; j++) { const u = -0.9 + 0.6 * j + 0.3; gs.box(w[0] + c * u, w[1] + si * u, 0.62, 0.6, 0.08, 0.62, q.th, j % 2 ? 0x1c1d21 : 0xf2c21a); }
        for (const u of [-1.1, 1.1]) gs.box(w[0] + c * u, w[1] + si * u, 0.3, 0.08, 0.08, 0.6, q.th, 0x5b616b);
      }
    });
    if (gs.p.length) grp.add(gs.mesh({ cast: true, receive: true }));
    if (gpl.p.length) { const lm = gpl.mesh({ cast: true, receive: true }); grp.add(lm); st.pitMark.push(lm); }
    if (gt.p.length) { const m = gt.mesh({ opacity: 0.36, double: true }); m.renderOrder = 6; grp.add(m); }
    for (const bd of boards) {   // 数字牌平放在缓冲带上，字朝跟随镜头的“上方”（默认镜头下正着读）
      const mat = digitMat[bd.n] || (digitMat[bd.n] = new THREE.MeshBasicMaterial({ map: digitTexture(String(bd.n)), polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.82), mat); pl.position.set(bd.x, bd.y, 0.04); pl.rotation.z = (C3.yaw_fixed_deg - 90) * RAD; pl.renderOrder = 4; grp.add(pl);
    }
    if (tyres.length) {
      const geo = new THREE.CylinderGeometry(TR, TR, 0.27, 8); geo.rotateX(Math.PI / 2);
      const im = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xffffff }), tyres.length), Mx = new THREE.Matrix4(), cR = new THREE.Color(COL.tyreR), cW = new THREE.Color(COL.tyreW);
      tyres.forEach((t, i) => { Mx.makeTranslation(t[0], t[1], t[2]); im.setMatrixAt(i, Mx); im.setColorAt(i, t[3] ? cW : cR); });
      im.castShadow = true; im.receiveShadow = true; grp.add(im);
    }
    // ---- 树与石头：确定性散布，立在地形上；离路缘 ≥ 缓冲带 + 0.8 ×（自身高度 + 所在地形高度）+ 0.6 ----
    const TM = 150, area = (b.maxX - b.minX + 2 * TM) * (b.maxY - b.minY + 2 * TM), nTree = Math.round(Math.min(2200, area / 60) * Q.props), trees = [], rocks = [];
    const place = (x, y, h, extra) => { const d = dRoad(x, y), z = hT(x, y, d); return d >= HW + RUN + 0.8 * (h + z) + 0.6 + (extra || 0) ? z : null; };
    let guard = 0;
    while (trees.length < nTree && guard++ < nTree * 6) {
      const cx = b.minX - TM + rnd() * (b.maxX - b.minX + 2 * TM), cy = b.minY - TM + rnd() * (b.maxY - b.minY + 2 * TM), k = 1 + Math.floor(rnd() * 6);
      for (let j = 0; j < k; j++) { const x = cx + (rnd() - 0.5) * 8, y = cy + (rnd() - 0.5) * 8, sc = 0.75 + rnd() * 0.8, z = place(x, y, 3.4 * sc);
        if (z != null) trees.push([x, y, sc, rnd() * 6.28, rnd(), z]); }
    }
    if (trees.length) {
      const tg = new THREE.CylinderGeometry(0.16, 0.24, 1.0, 5); tg.rotateX(Math.PI / 2); tg.translate(0, 0, 0.5);
      const fg = new THREE.ConeGeometry(1.05, 2.6, 6); fg.rotateX(Math.PI / 2); fg.translate(0, 0, 2.1);
      const tm = new THREE.InstancedMesh(tg, new THREE.MeshLambertMaterial({ color: COL.trunk }), trees.length);
      const fm = new THREE.InstancedMesh(fg, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), trees.length);
      const d = new THREE.Object3D(), ca = new THREE.Color(COL.leafA), cb = new THREE.Color(COL.leafB);
      trees.forEach((t, i) => { d.position.set(t[0], t[1], t[5] - 0.15); d.rotation.set(0, 0, t[3]); d.scale.setScalar(t[2]); d.updateMatrix(); tm.setMatrixAt(i, d.matrix); fm.setMatrixAt(i, d.matrix); fm.setColorAt(i, cc.copy(ca).lerp(cb, t[4])); });
      tm.castShadow = fm.castShadow = true; grp.add(tm, fm);
    }
    if (st.quality !== 'low') {
      const nRock = Math.round(nTree / 6);
      for (let i = 0; i < nRock * 4 && rocks.length < nRock; i++) { const x = b.minX - 60 + rnd() * (b.maxX - b.minX + 120), y = b.minY - 60 + rnd() * (b.maxY - b.minY + 120), sc = 0.5 + rnd() * 0.9, z = place(x, y, 0.8 * sc, 0.3);
        if (z != null) rocks.push([x, y, sc, rnd() * 6.28, 0.6 + rnd() * 0.6, z]); }
      if (rocks.length) {
        const rm = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.7, 0), new THREE.MeshLambertMaterial({ color: COL.rock, flatShading: true }), rocks.length), d = new THREE.Object3D();
        rocks.forEach((r, i) => { d.position.set(r[0], r[1], r[5] + 0.15 * r[2]); d.rotation.set(r[3], r[3] * 0.7, r[3]); d.scale.set(r[2], r[2] * r[4], r[2] * 0.7); d.updateMatrix(); rm.setMatrixAt(i, d.matrix); });
        rm.castShadow = true; rm.receiveShadow = true; grp.add(rm);
      }
    }
    // ---- 门柱（实例化；下一道门高亮）----
    if (T.gates.length) {
      const pg = new THREE.BoxGeometry(0.16, 0.16, 1.1); pg.translate(0, 0, 0.55);
      const gpo = new THREE.InstancedMesh(pg, new THREE.MeshBasicMaterial({ color: 0xffffff }), T.gates.length * 2), d = new THREE.Object3D(), c0 = new THREE.Color(COL.gate);
      T.gates.forEach((g, i) => [1, -1].forEach((sd, j) => { const l = sd * (HW + 0.3); d.position.set(g.cx + l * g.nx, g.cy + l * g.ny, 0); d.rotation.set(0, 0, g.th); d.updateMatrix(); gpo.setMatrixAt(i * 2 + j, d.matrix); gpo.setColorAt(i * 2 + j, c0); }));
      grp.add(gpo); st.gatePosts = gpo; st.gateIdx = -2;
    } else st.gatePosts = null;
    // ---- 诊断：中心线与门线（默认隐藏）----
    const dg = new THREE.Group(), cl = T.sampleCenterline(0.5).map(r => new THREE.Vector3(r[1], r[2], 0.08));
    if (T.closed) cl.push(cl[0].clone());
    dg.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(cl), new THREE.LineBasicMaterial({ color: 0x00e5ff })));
    const gl = []; for (const g of T.gates) gl.push(new THREE.Vector3(g.p1[0], g.p1[1], 0.1), new THREE.Vector3(g.p2[0], g.p2[1], 0.1));
    if (gl.length) dg.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(gl), new THREE.LineBasicMaterial({ color: 0xffbf00 })));
    const wp = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: 0xff00ff, size: 5, sizeAttenuation: false, depthTest: false }));
    wp.geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(16 * 4 * 3), 3)); wp.frustumCulled = false; dg.add(wp);
    dg.visible = false; grp.add(dg); st.diagObj = dg; st.diagWheels = wp;
    return grp;
  }

  // ---------- 车辆外观：由配置决定（如实反映零件；不是物理） ----------
  const lookCache = {};
  const TYRE_BAND = { T1: 0xe5322b, T0: 0xe6c21f, T2: 0xf2f2f2, I: 0x3fb04a, W: 0x2a7bd6 };   // 红软 / 黄中 / 白硬（与 fx3d 的烟色 TINT 同一组颜色）；impl-9 绿半雨 / 蓝全雨
  /* config_id → 外观参数。先按 M2.PARTS 把标识拆回零件，再用解析后的实际参数相对 G1 基线的比例决定外形，
   * 所以核心调整零件数值后外观自动跟着变。拆不出零件（未知标识、诊断模式的 M0）→ 基线外形。 */
  function lookOf(configId) {
    if (lookCache[configId]) return lookCache[configId];
    const L = { known: false, wingW: 0.72, wingChord: 0.2, wingZ: 0.54, fwW: 0.72, fwChord: 0.14, tyreBand: 0xe6c21f, tyreW: 0.15, intake: 0, exhaust: 0.035, pod: 0, disc: 0.095, glow: 0.8, gearDot: 0x7b8088, steerDot: 0x7b8088, text: {} };
    try {
      const ids = String(configId || '').split('-'), parts = {}; let n = 0;
      for (const c of M2.PARTS) { const o = c.options.find(x => ids.indexOf(x.id) >= 0); if (o) { parts[c.cat] = o.id; n++; } }
      if (n === M2.PARTS.length && ids.length === n) {
        const P = M2.resolveParts(parts).params, B = M2.G1_CAR, r = k => (B[k] ? P[k] / B[k] : 1);
        const df = r('downforce_k'), a = clamp(Math.log2(df) / 1.2, -1.3, 1.3);   // 下压系数：加倍 ≈ +0.83
        L.wingW = 0.72 + 0.24 * a; L.wingChord = clamp(0.2 + 0.15 * a, 0.07, 0.4); L.wingZ = 0.54 + 0.17 * a; L.fwW = 0.72 + 0.2 * a; L.fwChord = clamp(0.14 + 0.07 * a, 0.07, 0.24);
        const g = r('grip'); L.tyreBand = g > 1.03 ? 0xe5322b : (g < 0.97 ? 0xf2f2f2 : 0xe6c21f); L.tyreW = clamp(0.15 * (1 + (g - 1) * 1.6), 0.11, 0.2);
        const pw = r('power'), ac = r('accel_max');
        L.intake = clamp((pw - 1) * 5, 0, 1); L.exhaust = 0.035 + 0.035 * L.intake; L.pod = clamp((ac - 1) * 3.2, 0, 1);
        const br = r('brake_max'); L.disc = clamp(0.095 * (0.35 + 0.65 * br), 0.05, 0.15); L.glow = clamp(br * 0.8, 0.4, 1.3);
        // impl-5：车尾两个色点 = 差速（蓝 保胎 / 橙 锁止）与底盘（紫 电磁悬挂 / 绿 重型摆臂）；混动/飞轮 → 侧箱顶面青色（电池）
        L.gearDot = { D1: 0x3f8cff, D2: 0xff8a1e }[parts.diff] || 0x7b8088; L.steerDot = { C1: 0xb061e6, C2: 0x35c46a }[parts.chassis] || 0x7b8088;
        L.ers = P.ers_cap > 0 ? clamp(P.ers_cap / 110, 0.5, 1.6) : 0; if (L.ers) L.pod = Math.max(L.pod, 0.35 + 0.3 * (L.ers - 0.5));
        L.known = true; L.P = P;
      }
    } catch (e) { /* 保持基线外形 */ }
    return (lookCache[configId] = L);
  }

  /* Q18 R12 (M2.CAR3D_ON): FIA 2026 active-aero car from src/car3d.js. Same object shape as buildCar; rwFlap / fwFlap are driven by M2.car3d.setAero. */
  function buildCar12(hex, isPlayer, configId, plain) {
    const L = lookOf(configId), g = new THREE.Group();
    const m = M2.car3d.build(THREE, GB, { hex, isPlayer: !!isPlayer, L, wheels: CAR.wheels, colors: { glass: COL.glass, wheel: COL.wheel, hub: COL.hub }, arc: M2.ARC_MODE || undefined });
    g.add(m.body); for (const pv of m.wheelPivots) g.add(pv);
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(2.05, 1.25), new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 }));
    blob.position.set(0.5, 0, 0.046); blob.renderOrder = 4; g.add(blob);
    let pRing = null;
    if (isPlayer && !plain) { const ring = new THREE.Mesh(new THREE.RingGeometry(1.08, 1.24, 40), new THREE.MeshBasicMaterial({ color: 0xffe14d, transparent: true, opacity: 0.85, depthWrite: false })); ring.position.set(0.5, 0, 0.05); ring.renderOrder = 5; g.add(ring); pRing = ring; }
    const o = { g, body: m.body, wheels: m.wheels, pivots: m.pivots, lamps: m.lamps, lightMat: m.lightMat, discMat: m.discMat, bandM: m.bandM, glow: L.glow, roll: 0, pitch: 0, spin: 0, look: L, ring: pRing, ring8: false,
      flap: null, rwFlap: m.rwFlap, fwFlap: m.fwFlap, flapOpen: 0, car12: true, isPlayer: !!isPlayer && !plain, g12: null, parts: m.parts || null };
    if (st.fx) st.fx.attachCar(o, L, hex);
    return o;
  }
  function buildCar(hex, isPlayer, configId, plain) {
    if (M2.CAR3D_ON && M2.car3d) return buildCar12(hex, isPlayer, configId, plain);
    const L = lookOf(configId), g = new THREE.Group(), body = new THREE.Group(), gb = new GB(), dark = new THREE.Color(hex).multiplyScalar(0.55).getHex(), lite = new THREE.Color(hex).lerp(new THREE.Color(0xffffff), 0.75).getHex();
    gb.box(0.45, 0, 0.23, 1.25, 0.46, 0.2, 0, hex);                 // 主体
    gb.box(1.12, 0, 0.19, 0.3, 0.3, 0.12, 0, hex);                  // 鼻锥
    gb.box(0.82, 0, 0.335, 0.5, 0.14, 0.02, 0, 0xf6f6f6);           // 车头白色条纹（车头标记）
    gb.box(0.3, 0, 0.4, 0.5, 0.36, 0.16, 0, COL.glass, hex);        // 座舱
    // 空力：前翼（白色顶面）与尾翼（大小、高度随下压系数）
    gb.box(1.2, 0, 0.11, L.fwChord, L.fwW, 0.04, 0, dark, 0xf2f2f2);
    for (const sd of [1, -1]) gb.box(1.2, sd * L.fwW / 2, 0.14, L.fwChord, 0.03, 0.1, 0, dark);
    for (const sd of [1, -1]) gb.box(-0.17, sd * 0.2, (0.33 + L.wingZ) / 2, 0.05, 0.04, L.wingZ - 0.33, 0, 0x22252b);
    const gw = new GB(); gw.box(0, 0, 0, L.wingChord, L.wingW, 0.035, 0, dark, lite);   // Q18 R12: the main plane is its own mesh (X-mode flap); rotation 0 = the original flat plate
    for (const sd of [1, -1]) gb.box(-0.18, sd * L.wingW / 2, L.wingZ - 0.03, L.wingChord + 0.04, 0.03, 0.14, 0, dark);
    // 动力：侧箱（强起步 → 更宽、顶面浅色）；进气口（高功率 → 座舱后方高出的浅色进气口）；排气管粗细
    const podW = 0.12 + 0.07 * L.pod;
    for (const sd of [1, -1]) gb.box(0.4, sd * (0.23 + podW / 2), 0.2, 0.5 + 0.12 * L.pod, podW, 0.14 + 0.05 * L.pod, 0, dark, L.ers ? 0x35d7e6 : (L.pod > 0.3 ? lite : dark));
    if (L.intake > 0.2) gb.box(0.02, 0, 0.5 + 0.09 * L.intake, 0.26, 0.17, 0.12 + 0.18 * L.intake, 0, 0x2a2d33, 0xf2f2f2);
    for (const sd of [1, -1]) gb.box(-0.27, sd * 0.09, 0.2, 0.1, L.exhaust * 2, L.exhaust * 2, 0, 0x9aa0a8, 0xc9ced6);
    // 传动 / 转向：车尾两个小色点（左 = 传动，右 = 转向）；默认件为灰色
    gb.box(-0.02, 0.1, 0.345, 0.09, 0.09, 0.02, 0, L.gearDot); gb.box(-0.02, -0.1, 0.345, 0.09, 0.09, 0.02, 0, L.steerDot);
    const bm = gb.mesh({ cast: true }); body.add(bm);
    const flap = gw.mesh({ cast: true }); flap.position.set(-0.18, 0, L.wingZ); body.add(flap);
    const lamps = [], lightMat = new THREE.MeshBasicMaterial({ color: 0x5a1010 }), lg = new THREE.BoxGeometry(0.03, 0.12, 0.07);
    for (const sd of [1, -1]) { const l = new THREE.Mesh(lg, lightMat); l.position.set(-0.265, sd * 0.17, 0.3); body.add(l); lamps.push(l); }
    g.add(body);
    // 车轮：轮胎 + 胎侧色带（外侧）+ 制动盘（内侧，大小随制动器；制动时发亮）
    const WR = 0.18, wg = new THREE.CylinderGeometry(WR, WR, L.tyreW, 12), wm = new THREE.MeshLambertMaterial({ color: COL.wheel, flatShading: true });
    const bandG = new THREE.CylinderGeometry(WR + 0.006, WR + 0.006, 0.035, 12), bandM = new THREE.MeshBasicMaterial({ color: L.tyreBand });
    const capG = new THREE.CylinderGeometry(WR * 0.62, WR * 0.62, 0.012, 12), hubM = new THREE.MeshLambertMaterial({ color: COL.hub });
    const spokeG = new THREE.BoxGeometry(WR * 1.5, 0.014, 0.045), discG = new THREE.CylinderGeometry(L.disc, L.disc, 0.035, 14), discMat = new THREE.MeshBasicMaterial({ color: 0x8d939c });
    const wheels = [], pivots = [];
    CAR.wheels.forEach(([wx, wy], i) => {
      const pv = new THREE.Group(), sd = wy > 0 ? 1 : -1; pv.position.set(wx, wy, WR);
      const w = new THREE.Mesh(wg, wm); w.castShadow = true;
      const band = new THREE.Mesh(bandG, bandM); band.position.y = sd * (L.tyreW / 2 - 0.02); w.add(band);
      const cap = new THREE.Mesh(capG, bandM); cap.position.y = sd * (L.tyreW / 2 + 0.004); w.add(cap);
      const spoke = new THREE.Mesh(spokeG, hubM); spoke.position.y = sd * (L.tyreW / 2 + 0.012); w.add(spoke);
      const disc = new THREE.Mesh(discG, discMat); disc.position.y = -sd * (L.tyreW / 2 + 0.03); w.add(disc);
      pv.add(w); g.add(pv); wheels.push(w); if (i >= 2) pivots.push(pv);
    });
    // 车底接触阴影（不依赖阴影贴图，画质低也有）
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(2.05, 1.25), new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 }));
    blob.position.set(0.5, 0, 0.046); blob.renderOrder = 4; g.add(blob);
    let pRing = null;
    if (isPlayer && !plain) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(1.08, 1.24, 40), new THREE.MeshBasicMaterial({ color: 0xffe14d, transparent: true, opacity: 0.85, depthWrite: false })); ring.position.set(0.5, 0, 0.05); ring.renderOrder = 5; g.add(ring); pRing = ring;
    }
    const o = { g, body, wheels, pivots, lamps, lightMat, discMat, bandM, glow: L.glow, roll: 0, pitch: 0, spin: 0, look: L, ring: pRing, ring8: false, flap, isPlayer: !!isPlayer && !plain, g12: null };
    if (st.fx) st.fx.attachCar(o, L, hex);   // 排气火焰等（只是显示）
    return o;
  }

  /* 对照圈幽灵车（只是显示）：半透明的浅蓝色车形，位置来自 insight.js 的对照圈记录。不参与接触、尾流或任何规则。 */
  function buildGhost() {
    const m = new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.34, depthWrite: false });
    if (M2.CAR3D_ON && M2.car3d) { const g2 = M2.car3d.ghost(THREE, m), rg = new THREE.Mesh(new THREE.RingGeometry(0.98, 1.08, 32), new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.5, depthWrite: false })); rg.position.set(0.5, 0, 0.05); rg.renderOrder = 5; g2.add(rg); g2.visible = false; return g2; }
    const g = new THREE.Group();
    const box = (x, y, z, sx, sy, sz) => { const b = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m); b.position.set(x, y, z); b.renderOrder = 6; g.add(b); };
    box(0.45, 0, 0.23, 1.25, 0.46, 0.2); box(1.12, 0, 0.19, 0.3, 0.3, 0.12); box(0.3, 0, 0.4, 0.5, 0.36, 0.16); box(-0.18, 0, 0.54, 0.2, 0.72, 0.035); box(1.2, 0, 0.11, 0.14, 0.72, 0.04);
    for (const [wx, wy] of CAR.wheels) box(wx, wy, 0.18, 0.36, 0.15, 0.36);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.98, 1.08, 32), new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.5, depthWrite: false })); ring.position.set(0.5, 0, 0.05); ring.renderOrder = 5; g.add(ring);
    g.visible = false; return g;
  }

  /* impl-7 安全车（只是显示）：位置来自快照 snap.sc；不参与接触与尾流，车群的限速由核心规则给出。 */
  function buildSC() {
    const g = new THREE.Group(), body = new THREE.MeshLambertMaterial({ color: 0xf2f2f2 }), dark = new THREE.MeshLambertMaterial({ color: 0x23262c }), stripe = new THREE.MeshLambertMaterial({ color: 0x1f6fd6 });
    const box = (m, x, y, z, sx, sy, sz) => { const b = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m); b.position.set(x, y, z); b.castShadow = true; g.add(b); return b; };
    box(body, 0.55, 0, 0.26, 1.7, 0.78, 0.3); box(dark, 0.45, 0, 0.5, 0.85, 0.66, 0.2); box(stripe, 0.55, 0, 0.415, 1.72, 0.3, 0.02);
    for (const [wx, wy] of [[0, 0.38], [0, -0.38], [1.1, 0.38], [1.1, -0.38]]) box(dark, wx, wy, 0.16, 0.34, 0.12, 0.34);
    const lA = new THREE.MeshBasicMaterial({ color: 0xffa000 }), lB = new THREE.MeshBasicMaterial({ color: 0xffa000 });
    box(lA, 0.45, 0.16, 0.64, 0.16, 0.26, 0.07); box(lB, 0.45, -0.16, 0.64, 0.16, 0.26, 0.07);
    g.userData = { lA, lB }; g.visible = false; return g;
  }

  // ---------- 特效（仅显示；实现在 fx3d.js） ----------
  function clearFx() { if (st.fx) st.fx.clear(st.cars); }
  /* 特效档位：opts.fx = 'style' | 'simple' | 'off'；兼容旧的 opts.effects（false = off）。 */
  const fxLevel = opts => (opts.fx ? opts.fx : (opts.effects === false ? 'off' : 'style'));

  // ---------- impl-9 雨天（只是显示）：湿路覆盖层 / 天色与光照 / 雨丝 ----------
  const WET_DARK = 0x23272e, WET_SHEEN = 0x9cadbd, SKY_RAIN = 0x7a8590;
  /* 覆盖整个路面的半透明网格（沿路每 1 单位一行 × 横向 12 格）。off = 走线外程度（|lat| < line_w 为 0：大家走的那条线先干），pud = 水洼噪声。 */
  function buildWet(T) {
    const HW = T.HW, LW = (M2.WEATHER && M2.WEATHER.line_w) || 1.1, NL = 12, cols = NL + 1, n = Math.max(8, Math.ceil(T.TOTAL)), rows = T.closed ? n : n + 1;
    const rr = mulberry(((parseInt(T.hash || '1234', 16) || 1234) ^ 0x5eed) >>> 0), ph = [rr() * 6.28, rr() * 6.28, rr() * 6.28];
    const pos = new Float32Array(rows * cols * 3), col = new Float32Array(rows * cols * 4), off = new Float32Array(rows * cols), pud = new Float32Array(rows * cols), idx = [], rs = new Float32Array(rows);
    for (let j = 0; j < rows; j++) { const s = T.TOTAL * j / n; rs[j] = s;
      for (let i = 0; i < cols; i++) { const lat = -HW + 2 * HW * i / NL, k = j * cols + i; pos.set(at(T, s, lat, 0.039), k * 3);
        off[k] = smooth((Math.abs(lat) - LW + 0.3) / 0.6);
        pud[k] = clamp(0.5 + 0.3 * Math.sin(s * 0.23 + ph[0] + lat * 0.8) + 0.25 * Math.sin(s * 0.061 + ph[1] - lat * 0.45) + 0.2 * Math.sin(s * 0.53 + ph[2] + lat * 1.9), 0, 1); } }
    for (let j = 0; j < n; j++) { const j2 = (j + 1) % rows; for (let i = 0; i < NL; i++) { const a = j * cols + i, b = j2 * cols + i; idx.push(a, b, b + 1, a, b + 1, a + 1); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 4)); g.setIndex(idx);
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3.5, polygonOffsetUnits: -7 });
    const mesh = new THREE.Mesh(g, m); mesh.renderOrder = 3.5; mesh.visible = false; mesh.frustumCulled = false;
    return { mesh, g, col, off, pud, rs, cols, TOT: T.TOTAL };
  }
  /* zw = snap.weather（impl-12 P3 雨分 3 区时带 zones / zb）：每一行按它所在的区取积水（分界两侧渐变，与模拟同一个 M2.wxz.mixAt）；没有分区时全场一个值，与 impl-11 相同 */
  function wetUpdate(o, W, Wl, zw) {
    const cd = new THREE.Color(WET_DARK), cs = new THREE.Color(WET_SHEEN), c = o.col;
    let zr = null, zmax = 0;
    if (zw && zw.zones && zw.zb && M2.wxz) { const pl = { zn: { T: o.TOT, b: zw.zb } }, nr = o.rs.length, acc = [0, 0, 0], cnt = [0, 0, 0]; zr = new Float32Array(nr * 2);
      for (let j = 0; j < nr; j++) { const m = M2.wxz.mixAt(pl, zw.zones, o.rs[j]), z = M2.wxz.zoneOf(pl.zn, o.rs[j]); zr[j * 2] = m.W; zr[j * 2 + 1] = m.Wl; zmax = Math.max(zmax, m.W, m.Wl); acc[z] += m.W; cnt[z]++; }
      st.wetZ = acc.map((a, z) => (cnt[z] ? +(a / cnt[z]).toFixed(3) : 0)); } else st.wetZ = null;
    for (let k = 0; k < o.off.length; k++) { const j = zr ? (k / o.cols) | 0 : 0, Wk = zr ? zr[j * 2] : W, Wlk = zr ? zr[j * 2 + 1] : Wl;
      const f = o.off[k], w = Wlk + (Wk - Wlk) * f, p = o.pud[k] * (0.35 + 0.65 * f), sh = clamp(p * p * 1.5 * w, 0, 1);
      c[k * 4] = cd.r + (cs.r - cd.r) * sh; c[k * 4 + 1] = cd.g + (cs.g - cd.g) * sh; c[k * 4 + 2] = cd.b + (cs.b - cd.b) * sh; c[k * 4 + 3] = clamp(w * (0.5 + 0.2 * sh), 0, 0.66); }
    o.g.attributes.color.needsUpdate = true; o.mesh.visible = (zr ? zmax : Math.max(W, Wl)) > 0.01;
  }
  /* 天色、雾色、光照随雨量变灰变暗；湿路随积水。w = snap.weather（晴天 null：全部回到原值）。 */
  /* impl-12 P3 雨分 3 区：w.rain 是玩家所在区的雨（跨区会跳变），天色和雨丝用它的平滑值（约 0.8 秒）；没有分区时 st.rainZ = null，与 impl-11 相同 */
  function wxApply(w, dt) {
    const zw = w && w.zones ? w : null, r0 = w ? clamp(w.rain || 0, 0, 1) : 0;
    if (zw) st.rainZ = st.rainZ == null ? r0 : st.rainZ + (r0 - st.rainZ) * Math.min(1, (dt || 0) / 0.8); else st.rainZ = null;
    const W = w ? clamp(w.W || 0, 0, 1) : 0, Wl = w ? clamp(w.Wl || 0, 0, 1) : 0, rain = zw ? st.rainZ : r0;
    const cloud = w ? clamp(0.3 * W + 0.7 * rain, 0, 1) : 0, key = w ? Math.round(W * 100) + '|' + Math.round(Wl * 100) + '|' + Math.round(rain * 50) + (zw ? '|' + zw.zones.map(q => Math.round(q.W * 100) + ',' + Math.round(q.Wl * 100)).join(';') : '') : 'dry';
    st.cloud = cloud;
    if (key === st.wxKey) return; st.wxKey = key;
    const sky = new THREE.Color(COL.sky).lerp(new THREE.Color(SKY_RAIN), cloud);
    scene.background.copy(sky); scene.fog.color.copy(sky);
    hemi.intensity = 1.55 * (1 - 0.2 * cloud); sun.intensity = 3.1 * (1 - 0.6 * cloud);
    if (st.wet) wetUpdate(st.wet, W, Wl, zw);
  }
  /* 雨丝：一组线段，放在镜头注视点附近的一个随镜头移动的盒子里（出盒就从另一侧绕回），数量按雨量。 */
  function rainStep(P, rain, dt) {
    const N = Math.round(1400 * QUALITY[st.quality].fx);
    if (!(rain > 0) || !N) { if (st.rain) st.rain.visible = false; return; }
    if (!st.rain || st.rain.userData.N !== N) { if (st.rain) dispose(st.rain);
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 6), 3));
      st.rain = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xd4dee8, transparent: true, opacity: 0.4, depthWrite: false }));
      st.rain.frustumCulled = false; st.rain.renderOrder = 10; st.rain.userData = { N, d: new Float32Array(N * 3), init: false }; scene.add(st.rain); }
    const R = st.rain, u = R.userData, d = u.d, a = R.geometry.attributes.position.array;
    const h = Math.max(14, P.dist * 0.95), top = clamp(P.pz * 0.7, 6, 30), cx = P.tx, cy = P.ty, vz = 30, wx = 3, wy = -1.5, len = 0.045, W2 = 2 * h;
    const wrap = (q, c0) => c0 + (((q - c0 + h) % W2) + W2) % W2 - h;
    if (!u.init) { for (let i = 0; i < N; i++) { d[i * 3] = cx + (rainRng() * 2 - 1) * h; d[i * 3 + 1] = cy + (rainRng() * 2 - 1) * h; d[i * 3 + 2] = rainRng() * top; } u.init = true; }
    const n = Math.round(N * clamp(rain, 0, 1));
    for (let i = 0; i < n; i++) { let x = d[i * 3] + wx * dt, y = d[i * 3 + 1] + wy * dt, z = d[i * 3 + 2] - vz * dt;
      if (z < 0 || z > top + 1) { z = z < 0 ? z + top : rainRng() * top; x = cx + (rainRng() * 2 - 1) * h; y = cy + (rainRng() * 2 - 1) * h; }
      x = wrap(x, cx); y = wrap(y, cy); d[i * 3] = x; d[i * 3 + 1] = y; d[i * 3 + 2] = z;
      a[i * 6] = x; a[i * 6 + 1] = y; a[i * 6 + 2] = z; a[i * 6 + 3] = x - wx * len; a[i * 6 + 4] = y - wy * len; a[i * 6 + 5] = z + vz * len; }
    R.geometry.attributes.position.needsUpdate = true; R.geometry.setDrawRange(0, n * 2); R.material.opacity = 0.22 + 0.3 * rain; R.visible = true;
  }

  // ---------- impl-9 走线辅助色带（只是显示；线与颜色由 raceline.js 给出） ----------
  const s2l = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  /* 每个走线点横向 4 个顶点（两侧软边 alpha 0）。 */
  function buildRL(G) {
    const n = G.n, RL = M2.raceline.RL, w1 = RL.width * 0.35, w2 = RL.width * 0.5 + 0.08, z = 0.052;
    const pos = new Float32Array(n * 12), col = new Float32Array(n * 16), idx = [], id = i => (G.closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i)));
    for (let i = 0; i < n; i++) { const a = id(i - 1), b = id(i + 1), tx = G.x[b] - G.x[a], ty = G.y[b] - G.y[a], L = Math.hypot(tx, ty) || 1, nx = -ty / L, ny = tx / L;
      [-w2, -w1, w1, w2].forEach((o, j) => pos.set([G.x[i] + nx * o, G.y[i] + ny * o, z], (i * 4 + j) * 3)); }
    for (let i = 0, m = G.closed ? n : n - 1; i < m; i++) { const i2 = (i + 1) % n; for (let j = 0; j < 3; j++) { const a = i * 4 + j, b = i2 * 4 + j; idx.push(a, b, b + 1, a, b + 1, a + 1); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 4)); g.setIndex(idx);
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -10 }));
    mesh.renderOrder = 5; mesh.frustumCulled = false; mesh.visible = false;
    return { G, mesh, g, col, tmp: [0, 0, 0, 0] };
  }
  /* R = { L: raceline 剖面, sNow, vNow }（null = 不显示）。返回本帧可见的点数。 */
  function rlDraw(R) {
    const L = R && R.L;
    if (!L || !L.G || !M2.raceline) { if (st.rl) st.rl.mesh.visible = false; return 0; }
    if (!st.rl || st.rl.G !== L.G) { if (st.rl) dispose(st.rl.mesh); st.rl = buildRL(L.G); scene.add(st.rl.mesh); }
    const o = st.rl, c = o.col, out = o.tmp, n = L.G.n; let shown = 0;
    for (let i = 0; i < n; i++) { M2.raceline.shade(L, R.sNow, R.vNow, i, out); const a = out[3], on = a > 0; if (on) shown++;
      const r = on ? s2l(out[0]) : 0, g = on ? s2l(out[1]) : 0, b = on ? s2l(out[2]) : 0;
      for (let j = 0; j < 4; j++) { const k = (i * 4 + j) * 4; c[k] = r; c[k + 1] = g; c[k + 2] = b; c[k + 3] = j === 0 || j === 3 ? 0 : a; } }
    o.g.attributes.color.needsUpdate = true; o.mesh.visible = shown > 0;
    return shown;
  }

  // ---------- impl-12 调试透视彩线（只是显示；线由界面用 M2.lines.pathOf 取出） ----------
  /* 颜色按线型：快线白、守线蓝、雨线青；P2 起的招式线：晚刹红、回切橙、外线绕紫；守方输弯的让出线灰。 */
  const LENS_COL = { fast: 0xffffff, def: 0x3b82ff, rain: 0x22d3ee, late: 0xff3b30, cut: 0xff9f0a, wide: 0xb05cff, yld: 0x9aa3ad, zb: 0xffd21a };   // P3：雨区分界黄
  const LENS_MAX = 4096 * 6;   // 顶点容量（每段 2 个三角形）
  function buildLens() {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(LENS_MAX * 3), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(LENS_MAX * 4), 4));
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 }));
    mesh.renderOrder = 6; mesh.frustumCulled = false; mesh.visible = false;
    return { mesh, g, col: new THREE.Color() };
  }
  /* L = { paths: [{ kind, pts: [[x, y], ...] }] }（null = 不显示）。每条线是贴地的窄带，越远越淡。返回本帧画出的线数。 */
  function lensDraw(L) {
    const paths = L && L.paths;
    if (!paths || !paths.length) { if (st.lens) st.lens.mesh.visible = false; return 0; }
    if (!st.lens) { st.lens = buildLens(); scene.add(st.lens.mesh); }
    const o = st.lens, pos = o.g.attributes.position.array, col = o.g.attributes.color.array, hw = 0.09, z = 0.07;
    let v = 0, nP = 0;
    const put = (x, y, r, g, b, a) => { pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z; col[v * 4] = r; col[v * 4 + 1] = g; col[v * 4 + 2] = b; col[v * 4 + 3] = a; v++; };
    for (const p of paths) {
      const P = p && p.pts; if (!P || P.length < 2) continue;
      o.col.setHex(LENS_COL[p.kind] != null ? LENS_COL[p.kind] : 0x9aa3ad); const r = o.col.r, g = o.col.g, b = o.col.b, n = P.length;
      const nrm = i => { const a = P[Math.max(0, i - 1)], c = P[Math.min(n - 1, i + 1)], tx = c[0] - a[0], ty = c[1] - a[1], l = Math.hypot(tx, ty) || 1; return [-ty / l * hw, tx / l * hw]; };
      let n0 = nrm(0);
      for (let i = 0; i + 1 < n && v + 6 <= LENS_MAX; i++) {
        const n1 = nrm(i + 1), a0 = 0.95 * (1 - i / (n - 1)), a1 = 0.95 * (1 - (i + 1) / (n - 1)), A = P[i], B = P[i + 1];
        put(A[0] + n0[0], A[1] + n0[1], r, g, b, a0); put(A[0] - n0[0], A[1] - n0[1], r, g, b, a0); put(B[0] + n1[0], B[1] + n1[1], r, g, b, a1);
        put(A[0] - n0[0], A[1] - n0[1], r, g, b, a0); put(B[0] - n1[0], B[1] - n1[1], r, g, b, a1); put(B[0] + n1[0], B[1] + n1[1], r, g, b, a1);
        n0 = n1;
      }
      nP++;
    }
    o.g.setDrawRange(0, v); o.g.attributes.position.needsUpdate = true; o.g.attributes.color.needsUpdate = true; o.mesh.visible = v > 0;
    return nP;
  }

  // ---------- impl-12 P4 维修位：格子按占用的车涂队色（snap.boxes = { us, lat, cars }，只在 spec.pit_boxes 开时有；没有这个键 = 不画，与 impl-11 相同） ----------
  /* 每个格子：一块队色底（比队色暗一点）+ 队色边框 + 前沿白线；格子中心 = 停车时车身中心（sim.js _pitPose / _boxOff：u = us[i]，横向 = lat）。
   *   格子在维修道外侧（lat 比限速道再往外 PIT4.box_dl），下面补一条沥青。只在格子或车色变了时重建（不是每帧） */
  function boxDraw(T, snap, on) {
    const B = on && T.pit && snap ? snap.boxes : null;
    const mark = v => { for (const m of st.pitMark || []) m.visible = v; };   // impl-5 停车框 / 棒棒糖：有格子时隐藏
    if (!B || !Array.isArray(B.us) || !Array.isArray(B.cars)) { if (st.boxes) st.boxes.mesh.visible = false; mark(true); return 0; }
    const col = B.us.map((u, i) => { const j = B.cars.indexOf(i), c = j >= 0 ? snap.cars[j] : null; return c ? (c.isPlayer ? COL.player : new THREE.Color(c.color || '#888888').getHex()) : null; });
    const key = T.id + '|' + T.hash + '|' + B.us.map(u => u.toFixed(2)).join(',') + '|' + B.lat.toFixed(2) + '|' + col.join(',');
    if (!st.boxes || st.boxes.key !== key) {
      if (st.boxes) dispose(st.boxes.mesh);
      const PT = T.pit, g = new GB(), S0 = u => PT.s_in + u, sd = PT.side, hl = 0.62, hu = 1.0, e = 0.12, n = B.us.length;
      const a = sd * (PT.lat + PT.half), b = B.lat + sd * (hl + 0.2);
      ribbon(g, T, S0(B.us[0] - hu - 0.4), S0(B.us[n - 1] + hu + 0.4), Math.min(a, b), Math.max(a, b), 0.026, () => COL.road, 0.5);
      B.us.forEach((u, i) => {
        const c = col[i], fr = c == null ? 0x9aa3ad : c, fill = c == null ? null : new THREE.Color(c).multiplyScalar(0.72).getHex(), l0 = B.lat - hl, l1 = B.lat + hl, s0 = S0(u - hu), s1 = S0(u + hu);
        if (fill != null) ribbon(g, T, s0, s1, l0, l1, 0.039, () => fill, 0.5);
        ribbon(g, T, s0, s1, l0, l0 + e, 0.041, () => fr, 0.5); ribbon(g, T, s0, s1, l1 - e, l1, 0.041, () => fr, 0.5);
        ribbon(g, T, s0, s0 + e, l0, l1, 0.041, () => fr, 1); ribbon(g, T, s1 - e, s1, l0, l1, 0.041, () => 0xf4f4f4, 1);
      });
      const mesh = g.mesh({ receive: true, double: true, offset: 4 }); mesh.renderOrder = 4; scene.add(mesh);
      st.boxes = { key, mesh, n };
    }
    st.boxes.mesh.visible = true; mark(false); return st.boxes.n;
  }

  // ---------- 初始化 / 质量 ----------
  /* impl-12 P4b 低机位路边元素。o = { step }：标杆间距（单位）。返回可见标杆数；o 为空时隐藏（还没建过就什么都不做）。 */
  function lowDraw(o) {
    if (!o) { if (st.low) st.low.visible = false; return 0; }
    const src = st.lowSrc, step = clamp(+o.step || 8, 2, 40);
    if (!src || !st.world) return 0;
    if (!st.low || st.low.parent !== st.world || st.lowStep !== step) { if (st.low) dispose(st.low); st.low = buildLow(src, step); st.lowStep = step; st.world.add(st.low); }
    st.low.visible = true; return st.low.userData.n;
  }
  function buildLow(src, step) {
    const g = new THREE.Group(), T = src.T, HW = T.HW, off = HW + RUN + 0.9, pts = [], Mx = new THREE.Matrix4();
    for (const p of T.prims) { if (p.kind !== 'S' || p.length < step) continue;   // 直道两侧，每 step 一根；贴着另一段路 / 维修道时不放
      for (const sd of [1, -1]) for (let u = step / 2; u < p.length; u += step) { const w = at(T, p.s0 + u, sd * off, 0); if (src.dRoad(w[0], w[1]) < off - 0.3) continue; pts.push(w); } }
    if (pts.length) {
      const geo = new THREE.BoxGeometry(0.09, 0.09, 1.3); geo.translate(0, 0, 0.65);
      const im = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xf4f4f4 }), pts.length);
      const cap = new THREE.InstancedMesh(new THREE.BoxGeometry(0.11, 0.11, 0.22), new THREE.MeshLambertMaterial({ color: COL.kerbR }), pts.length);
      pts.forEach((w, i) => { Mx.makeTranslation(w[0], w[1], 0); im.setMatrixAt(i, Mx); Mx.makeTranslation(w[0], w[1], 1.41); cap.setMatrixAt(i, Mx); });
      g.add(im); g.add(cap);
    }
    const mats = {}; let nb = 0;
    for (const b of src.boards) { if (b.bx == null) continue;   // 立板（厚 0.14、宽 0.9、高 1.0）朝来车的一面贴数字，字的上方 = 世界 +z
      const m = mats[b.n] || (mats[b.n] = new THREE.MeshBasicMaterial({ map: digitTexture(String(b.n)) }));
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(b.big ? 1.1 : 0.8, b.big ? 0.9 : 0.6), m), c = Math.cos(b.th), s = Math.sin(b.th);
      pl.position.set(b.bx - c * 0.08, b.by - s * 0.08, b.big ? 0.85 : 0.55); pl.up.set(0, 0, 1); pl.lookAt(b.bx - c * 2, b.by - s * 2, b.big ? 0.85 : 0.55); g.add(pl); nb++; }
    g.userData.n = pts.length; g.userData.boards = nb;
    return g;
  }
  function dispose(obj) {
    if (!obj) return;
    obj.traverse(o => { if (o.geometry) o.geometry.dispose(); const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; for (const m of ms) { if (m.map && m.map !== st.shadowTex) m.map.dispose(); m.dispose(); } });
    if (obj.parent) obj.parent.remove(obj);
  }
  function init(canvas, opts) {
    opts = opts || {};
    THREE = root.THREE;
    if (opts.disable) { st.reason = 'disabled_by_flag'; return false; }
    if (!THREE) { st.reason = 'three_missing'; return false; }
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    } catch (e) { st.reason = 'webgl_unavailable: ' + (e && e.message ? e.message : e); renderer = null; return false; }
    if (!renderer.getContext()) { st.reason = 'webgl_unavailable'; return false; }
    scene = new THREE.Scene(); scene.background = new THREE.Color(COL.sky); scene.fog = new THREE.Fog(COL.sky, 80, 400);
    camera = new THREE.PerspectiveCamera(38, 16 / 9, 2, 2500); camera.up.set(0, 0, 1);
    hemi = new THREE.HemisphereLight(0xdfeeff, 0x5c6b40, 1.55); hemi.position.set(0, 0, 1); scene.add(hemi);
    sun = new THREE.DirectionalLight(0xffe9c4, 3.1); scene.add(sun); scene.add(sun.target);
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); st.ok = false; st.reason = 'context_lost'; });
    st.ok = true; st.reason = null; st.canvas = canvas;
    setQuality(opts.quality || 'high');
    return true;
  }
  function setQuality(q) {
    if (!QUALITY[q]) q = 'high';
    st.quality = q; if (!st.ok) return;
    if (st.w && st.h) resize(st.w, st.h, st.displayDpr || 1);
    const Q = QUALITY[q];
    renderer.shadowMap.enabled = Q.shadow > 0; sun.castShadow = Q.shadow > 0;
    if (Q.shadow) { if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } sun.shadow.mapSize.set(Q.shadow, Q.shadow); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.05; }
    dispose(st.world); st.world = null; st.trackKey = null;
    for (const c of st.cars) dispose(c.g); st.cars = []; st.carKey = null;
    if (st.fx) { dispose(st.fx.grp); st.fx = null; }
    if (st.ghost) { dispose(st.ghost); st.ghost = null; }
    if (st.sc) { dispose(st.sc); st.sc = null; }
    if (Q.fx > 0 && M2.fx3d) { st.fx = M2.fx3d.create(THREE, Q.fx); scene.add(st.fx.grp); }
  }
  function resize(w, h, dpr) { if (!st.ok) return; st.displayDpr=dpr||1; const density=st.critical?.45:st.quality==='low'?Math.min(1,st.displayDpr)*.68:Math.min(2,st.displayDpr); renderer.setPixelRatio(density); renderer.setSize(w,h,false); st.w=w; st.h=h; }

  function syncCars(snap, show, plain) {
    const key = show ? (plain ? 'plain|' : '') + snap.cars.map(c => (c.isPlayer ? 'P' : c.color || c.id) + ':' + c.config_id).join('|') : '';
    if (key === st.carKey) return;
    for (const c of st.cars) dispose(c.g);
    st.cars = show ? snap.cars.map(c => { const o = buildCar(c.isPlayer ? COL.player : new THREE.Color(c.color || '#888888').getHex(), c.isPlayer, c.config_id, plain); scene.add(o.g); return o; }) : [];
    st.carKey = key;
  }
  function updateCars(snap, dt) {
    const k = Math.min(1, dt / 0.12), live = snap.phase === 'RUNNING';
    snap.cars.forEach((c, i) => {
      const o = st.cars[i]; if (!o) return;
      o.g.position.set(c.bx != null ? c.bx : c.x, c.by != null ? c.by : c.y, 0); o.g.rotation.z = c.bth != null ? c.bth : c.th;   // impl-6：车身按显示姿态（甩尾角 β）
      for (const pv of o.pivots) pv.rotation.z = c.delta;
      if (c.crash) {   // impl-7 事故：按核心给的高度与翻滚角显示（夸张的简化动画）
        o.g.position.z = c.crash.z + (c.crash.flip ? 0.28 * Math.abs(Math.sin(c.crash.roll)) : 0);
        o.roll = c.crash.roll; o.pitch = c.crash.ph === 'air' ? -0.12 : 0; o.spin += c.v * dt / 0.18;
      } else if (live && dt > 0) {   // 侧倾 / 俯仰：由核心给的横向 / 纵向加速度换算并平滑（只是显示）
        const tr = clamp((c.aLat || 0) * 0.007, -0.1, 0.1), tp = clamp(-(c.aLon || 0) * 0.0065, -0.065, 0.065);
        o.roll += (tr - o.roll) * k; o.pitch += (tp - o.pitch) * k; o.spin += c.v * dt / 0.18;
      } else if (snap.phase !== 'PAUSED') { o.roll *= 0.8; o.pitch *= 0.8; }
      if (!c.crash && Math.abs(o.roll) > 0.3) o.roll = 0;   // 事故结束放回赛道：翻滚角清零
      o.body.rotation.x = o.roll; o.body.rotation.y = o.pitch;
      for (const w of o.wheels) w.rotation.y = o.spin;
      const vh=M2.q14Visual&&M2.q14Visual.snapshot(),hero=vh&&vh.q15&&vh.highlight&&vh.highlight.kind==='defend'&&vh.highlight.targetId===c.id;
      const braking = (c.pedal === 'brake'||c.ctrl&&c.ctrl.pedal==='brake') && c.v > 0.3 && (snap.phase === 'RUNNING' || snap.phase === 'PAUSED');
      o.lightMat.color.setHex(braking ? 0xff2a1a : (c.otOn > 0 || (c.isPlayer && snap.r11 && snap.r11.pulse > 0) ? 0x2ee8ff : 0x5a1010));
      if (o.lamps) for (const lamp of o.lamps) lamp.scale.set(1, (snap.q14||hero) && braking ? 1.85 : 1, (snap.q14||hero) && braking ? 1.8 : 1);   // impl-9 超车能量释放中：尾灯变青
      if (o.bandM && c.tyre && TYRE_BAND[c.tyre] != null && o.tyreNow !== c.tyre) { o.tyreNow = c.tyre; o.bandM.color.setHex(TYRE_BAND[c.tyre]); }   // impl-5：进站换胎后胎侧色带跟着当前配方变
      if (braking) o.discMat.color.setRGB(Math.min(1, 0.75 * o.glow + 0.2), 0.32 * o.glow, 0.05); else o.discMat.color.setHex(0x8d939c);
      if (snap.r7 && M2.r7Juice) M2.r7Juice.rig(o, c);   // Q18 R7 JuiceRig：只改视觉子节点 o.body（缺省没有 snap.r7）
      if (o.ring) ring8(o, snap);
      r12Car(o, c, snap, dt);   // Q18 R8：玩家圆环低调化（无 snap.r7.r8 时恢复原值）
      // ARC animateParts: drive the 7 contract drivers from snapshot data
      if (o.parts && M2.car3d && M2.car3d.animateParts) {
        const V = snap.r11, en = c.en || {};
        const boostVal = (c.isPlayer && V && V.pulse > 0) ? 1 : (en.q18Boost ? 1 : 0);
        const brakeVal = (c.pedal === 'brake' || (c.ctrl && c.ctrl.pedal === 'brake')) ? Math.max(0.6, 1) : 0;
        const lampBase = braking ? 1 : (c.otOn > 0 || (c.isPlayer && V && V.pulse > 0) ? 2 : (en.E != null && en.E < 0.05 * (en.cap || 1) ? 3 : 0));
        const lampVal = lampBase === 3 ? 3 + ((snap.k || 0) % 7) / 7 : lampBase;   // flash: fractional part encodes tick-based phase for deterministic flicker
        M2.car3d.animateParts(o, {
          aero: o.flapOpen || 0,
          steer: c.delta || 0,
          speed: c.v || 0,
          brake: brakeVal,
          boost: boostVal,
          brakeHeat: braking ? clamp(o.glow * 0.8, 0, 1) : 0,
          lampState: lampVal
        });
      }
    });
  }
  /* Q18 R8 player ring: thin and low-key (opacity 0.18); slow ~1 Hz breathing up to 0.55 only when charge / showdown is high or the
   * targeted rival's composure is low. Without snap.r7.r8 the exact original material values (0.85, scale 1) are restored. */
  /* Q18 R12 (snap.r11.r12 only): X-mode flap, twin plasma flames on the E pulse, proximity arcs hugging the body. */
  function r12Car(o, c, snap, dt) {
    const V = snap.r11 && snap.r11.r12 ? snap.r11 : null;
    if (o.car12) { const lv = V && (snap.phase === 'RUNNING' || snap.phase === 'PAUSED'); M2.car3d.setAero(o, !lv ? 0 : o.isPlayer ? V.aero : (V.aiAero && V.aiAero[c.id]) || 0, dt); }   // X-mode flat / Z-mode raised, player and AI (R12.1 symmetric aero)   // X-mode (flat) / Z-mode (raised) flaps; only the player car has active aero in the sim
    if (!V) { if (o.flap && o.flap.rotation.y) o.flap.rotation.y = 0; if (o.g12) o.g12.grp.visible = false; return; }
    if (o.flap) { const want = o.isPlayer ? -0.42 * (1 - V.aero) : -0.42; o.flap.rotation.y += (want - o.flap.rotation.y) * (dt > 0 ? Math.min(1, dt / 0.06) : 1); }
    if (!o.isPlayer) return;
    if (o.lightMat && (snap.phase === 'RUNNING') && !(c.pedal === 'brake' && !V.sk)) { const tt = performance.now() / 1000;   // R12.1 rear light matrix: the car tells the race what it is doing
      if (V.pulse > 0) o.lightMat.color.setHex(0x2ee8ff);
      else if (V.eLow) o.lightMat.color.setHex(Math.sin(tt * 26) > 0 ? 0xff1a10 : 0x2a0606);
      else if (V.sk) o.lightMat.color.setHex(Math.sin(tt * 14) > 0 ? 0xb04dff : 0xffa31a);
      if (o.lamps && (V.eLow || V.sk)) for (const l of o.lamps) l.scale.set(1, 1.7, 1.7); }
    if (!o.g12) { const grp = new THREE.Group(), fl = [], arcs = [];
      for (const sd of [1, -1]) for (const [rad, len, col, op] of [[0.085, 1, 0x2fd8ff, 0.85], [0.045, 0.7, 0xeaffff, 0.95]]) { const m = new THREE.Mesh(new THREE.ConeGeometry(rad, len, 10, 1, true), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
        m.rotation.z = Math.PI / 2; m.userData = { sd, len }; m.renderOrder = 8; m.visible = false; grp.add(m); fl.push(m); }
      for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(new THREE.RingGeometry(0.80, 0.98, 24, 1, -0.5, 1.0), new THREE.MeshBasicMaterial({ color: 0xffb02e, transparent: true, opacity: 0.9, depthWrite: false, depthTest: false, side: THREE.DoubleSide })); m.position.set(0.5, 0, 0.5); m.renderOrder = 12; m.visible = false; grp.add(m); arcs.push(m); }
      o.g.add(grp); o.g12 = { grp, fl, arcs }; }
    const G = o.g12, now = performance.now() / 1000, live = snap.phase === 'RUNNING' || snap.phase === 'PAUSED'; G.grp.visible = true;
    const on = live && V.pulse > 0 && c.v > 1, k = V.pulseOT ? 1.45 : 1;
    G.fl.forEach((m, i) => { m.visible = on; if (!on) return; const L = (1.25 + 0.3 * Math.sin(now * 47 + i * 1.7)) * k * (i & 1 ? 0.8 : 1); m.scale.set(1, L, 1); m.position.set(-0.3 - m.userData.len * L / 2, m.userData.sd * 0.17, 0.27); });
    const A = live ? V.arcs || [] : [], b = 0.5 - 0.5 * Math.cos(2 * Math.PI * 3 * now);
    G.arcs.forEach((m, i) => { const a = A[i]; m.visible = !!a; if (!a) return; m.rotation.z = a.a; const red = a.k === 'r'; m.material.color.setHex(red ? 0xff2a1a : 0xffb02e); m.material.opacity = red ? 0.75 + 0.25 * b : 0.6 + 0.3 * b; });
  }
  function ring8(o, snap) {
    const r8 = snap.r7 && snap.r7.r8, m = o.ring.material;
    if (!r8) { if (o.ring8) { o.ring8 = false; m.opacity = 0.85; o.ring.scale.set(1, 1, 1); } return; }
    o.ring8 = true;
    const tg = snap.r7.targetId, rc = tg && snap.r7.cars ? snap.r7.cars[tg] : null;
    const t10 = r8.r10;
    if (t10 && (t10.apex || t10.winAge != null || t10.sling || t10.tyreWarn)) {   // Q18 R10: the ring calls the player (window / apex / tyre)
      const now = performance.now() / 1000, col = t10.apex || t10.sling ? 0x5ff0ff : t10.winAge != null ? 0x7ff7ff : 0xffa31a, f = t10.apex ? 6 : t10.winAge != null ? 3 : 1.2;
      const b = 0.5 - 0.5 * Math.cos(2 * Math.PI * f * now); m.color.setHex(t10.apex && b > 0.5 ? 0xffd75a : col); m.opacity = 0.45 + 0.5 * b; const s = 1.0 + 0.12 * b; o.ring.scale.set(s, s, 1); o.ring10 = true; return; }
    if (o.ring10) { o.ring10 = false; m.color.setHex(0xffe14d); }
    const hot = (+r8.charge || 0) >= 0.95 || (+r8.showdown || 0) >= 0.6 || !!(rc && rc.C != null && rc.C < 0.35);
    if (hot) { const b = 0.5 - 0.5 * Math.cos(2 * Math.PI * performance.now() / 1000); m.opacity = 0.18 + 0.37 * b; const s = 0.94 + 0.04 * b; o.ring.scale.set(s, s, 1); }
    else { m.opacity = 0.18; o.ring.scale.set(0.94, 0.94, 1); }
  }

  /* 画一帧。cam 只需要有 .pose。opts: { cars: 是否显示车辆, plain: 不画玩家圆环（车库展示）, diag, effects, dtWall, runKey } */
  function draw(cam, T, snap, opts) {
    if (!st.ok) return false;
    opts = opts || {};
    const critical=opts.critical===true;
    if(st.critical!==critical){st.critical=critical;if(st.w&&st.h)resize(st.w,st.h,st.displayDpr||1);}
    renderer.shadowMap.enabled=!critical&&QUALITY[st.quality].shadow>0;
    const t0 = performance.now(), key = T.id + '|' + T.hash;
    if (key !== st.trackKey) { dispose(st.world); st.world = buildWorld(T); scene.add(st.world); st.trackKey = key; clearFx(); }
    const showCars = opts.cars !== false;
    syncCars(snap, showCars, !!opts.plain);
    if (opts.runKey !== st.runKey || snap.camEpoch !== st.epoch) { clearFx(); for (const c of st.cars) { c.roll = c.pitch = 0; } st.runKey = opts.runKey; st.epoch = snap.camEpoch; }
    const dt = Math.max(0, Math.min(opts.dtWall || 0, 0.1));
    if (showCars) updateCars(snap, dt);
    const gh = showCars && !opts.plain ? opts.ghost : null;
    if (gh) { if (!st.ghost) { st.ghost = buildGhost(); scene.add(st.ghost); } st.ghost.visible = true; st.ghost.position.set(gh.x, gh.y, 0); st.ghost.rotation.z = gh.th; }
    else if (st.ghost) st.ghost.visible = false;
    // impl-7 安全车
    const sc = showCars && !opts.plain ? snap.sc : null;
    if (sc) { if (!st.sc) { st.sc = buildSC(); scene.add(st.sc); } st.sc.visible = true; st.sc.position.set(sc.x, sc.y, 0); st.sc.rotation.z = sc.th;
      const on = Math.floor(performance.now() / 260) % 2 === 0, u = st.sc.userData; u.lA.color.setHex(on ? 0xffb000 : 0x4a3000); u.lB.color.setHex(on ? 0x4a3000 : 0xffb000); }
    else if (st.sc) st.sc.visible = false;
    if (st.fx&&!critical) st.fx.step(snap, st.cars, dt, showCars && !opts.plain ? fxLevel(opts) : 'off', opts.wake_viz === true);
    if (snap.r7 && M2.r7Juice && showCars && !opts.plain) M2.r7Juice.step3d(THREE, scene, snap, st.cars, snap.phase === 'PAUSED' ? 0 : dt, cam.pose, renderer.getContext().drawingBufferHeight);   // Q18 R7 对象池特效
    // impl-9 走线辅助（opts.raceline = { L, sNow, vNow }：界面只在玩家自己开时给出）；天色 / 湿路
    if (M2.q14Visual) {
      if (!st.q14) { st.q14 = M2.q14Visual.create3d(THREE); scene.add(st.q14.mesh); }
      st.q14Shown = st.q14.update(T, snap, showCars && !opts.plain);
    }
    const vf=M2.q14Visual&&M2.q14Visual.frameSelection?M2.q14Visual.frameSelection(null,snap):null;
    const authority=vf;
    const contest=!!(authority&&['window','active','warning'].includes(authority.mode));
    st.rlShown = rlDraw(showCars && !opts.plain && !contest ? opts.raceline : null);
    st.lensShown = lensDraw(showCars && !opts.plain && !contest ? opts.lens : null);   // Reference aids are not candidate choices; restore after the contest.
    st.boxShown = critical?0:boxDraw(T, snap, showCars && !opts.plain);   // impl-12 P4 维修位（snap.boxes 缺省没有：与 impl-11 相同）
    st.lowShown = lowDraw(showCars && !opts.plain ? (opts.low || (snap && snap.r11 && M2.Q18R11 ? { step: M2.Q18R11.railPitchM } : null)) : null);   // R11: rails every 8 m always   // impl-12 P4b 贴车镜头的标杆与立起的距离牌（opts.low 缺省没有：与 impl-11 相同）
    const wxs = snap.weather || null; if(!critical)wxApply(wxs, snap.phase === 'PAUSED' ? 0 : dt);
    // 门柱高亮
    if (st.gatePosts) { const nG = T.gates.length, p = snap.cars[0], idx = showCars && !opts.plain && p && !p.finished ? snap.passes % nG : -1;
      const g8 = !!(snap.r7 && snap.r7.r8);   // Q18 R8：下一门柱用低调的暗金色（无 R8 时与原来相同）
      if (idx !== st.gateIdx || g8 !== !!st.gate8) { const c0 = new THREE.Color(COL.gate), c1 = new THREE.Color(g8 ? 0x9c8a3a : COL.gateNext);
        for (let i = 0; i < nG; i++) for (let j = 0; j < 2; j++) st.gatePosts.setColorAt(i * 2 + j, i === idx ? c1 : c0);
        st.gatePosts.instanceColor.needsUpdate = true; st.gateIdx = idx; st.gate8 = g8; } }
    if (st.diagObj) { st.diagObj.visible = !!opts.diag;
      if (opts.diag && showCars) { const a = st.diagWheels.geometry.attributes.position.array; let n = 0;
        for (const c of snap.cars) for (const [wx, wy] of CAR.wheels) { if (n >= 64) break; const w = M2.geomUtil.bodyToWorld(c.x, c.y, c.th, wx, wy); a[n * 3] = w[0]; a[n * 3 + 1] = w[1]; a[n * 3 + 2] = 0.1; n++; }
        st.diagWheels.geometry.setDrawRange(0, n); st.diagWheels.geometry.attributes.position.needsUpdate = true; } }
    // 镜头
    const P = cam.pose;
    // Q12 effects are renderer-local: never edit cam.pose / snapshot / simulation clock.
    const q15=!!(snap.q15||M2.q14Visual&&M2.q14Visual.snapshot().q15);
    const q12 = !q15 && !opts.plain && M2.q12Feedback ? M2.q12Feedback.renderState() : null;
    const j7 = snap.r7 && M2.r7Juice ? M2.r7Juice.cam() : null;   // Q18 R7 镜头偏置（只在渲染器里叠加，不改 cam.pose）
    camera.fov = j7 ? P.fov_v_deg + (q12 ? q12.fov : 0) + j7.fov : P.fov_v_deg + (q12 ? q12.fov : 0); camera.aspect = P.aspect; camera.near = Math.min(P.near, Math.max(0.2, P.dist * 0.1)); camera.far = P.far;
    const q12Damp = q12 ? q12.contactDamp : 1;
    const z8 = j7 && M2.r7Juice.zoom ? M2.r7Juice.zoom() : null;   // Q18 R8 交锋推镜：沿视线推近 + 注视点移向两车中心（只在渲染器里叠加，不改 cam.pose）
    if (z8) { const tz = P.tz || 0; camera.position.set(P.tx + z8.ox + (P.px - P.tx) * z8.s, P.ty + z8.oy + (P.py - P.ty) * z8.s, tz + (P.pz - tz) * z8.s); camera.up.set(0, 0, 1); camera.lookAt(P.tx + z8.ox, P.ty + z8.oy, tz); }
    else { camera.position.set(P.px, P.py, P.pz); camera.up.set(0, 0, 1); camera.lookAt(P.tx, P.ty, P.tz || 0); } if (P.jit) camera.rotateX(P.jit * q12Damp); if (P.roll) camera.rotateZ(P.roll * q12Damp); camera.updateProjectionMatrix();   // impl-10 颤抖：只转不移（微俯仰 + roll）
    if (q12 && q12.roll) camera.rotateZ(q12.roll);
    if (j7 && j7.yaw) camera.rotateY(j7.yaw);
    if (st.fx) st.fx.setScale(renderer.getContext().drawingBufferHeight / (2 * Math.tan(P.fov_v_deg * RAD / 2)));
    if (st.fx && st.fx.setFade) { const f = opts.low && opts.low.fade ? opts.low.fade : null; st.fxFade = f; st.fx.setFade(f); }   // impl-12 P4b 低机位近处粒子淡出（缺省 null）
    scene.fog.near = Math.max(60, P.dist * 1.7) * (1 - 0.3 * st.cloud); scene.fog.far = Math.max(330, P.dist * 6.5) * (1 - 0.35 * st.cloud);   // impl-9：下雨时雾拉近（晴天 cloud = 0，与原来相同）
    if(!critical)rainStep(P, wxs && !opts.plain ? (st.rainZ != null ? st.rainZ : wxs.rain) : 0, snap.phase === 'PAUSED' ? 0 : dt);   // P3 分区：雨丝跟玩家所在区（平滑值）
    // 太阳：较低的角度（约 34°），从镜头左后方照来，影子朝画面右前方拉长；阴影范围跟随注视点（对齐到阴影贴图像素，避免抖动）
    const half = Math.max(16, P.dist * (P.mode === 'overview' ? 1.15 : 1.0)), Q = QUALITY[st.quality];
    let lx = P.tx + (P.mode === 'overview' ? 0 : P.f[0] * P.dist * 0.15), ly = P.ty + (P.mode === 'overview' ? 0 : P.f[1] * P.dist * 0.15);
    if (Q.shadow) { const tex = 2 * half / Q.shadow; lx = Math.round(lx / tex) * tex; ly = Math.round(ly / tex) * tex;
      const sc = sun.shadow.camera;
      if (sc.right !== half) { sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half; sc.near = 10; sc.far = 600; sc.updateProjectionMatrix(); } }
    sun.target.position.set(lx, ly, 0); sun.position.set(lx - 150, ly + 55, 108); sun.target.updateMatrixWorld();
    // 100ms micro hold is a retained presentation frame only; all draw-side updates above continue.
    const hidden=[];
    const hide=o=>{if(o&&o.visible){hidden.push(o);o.visible=false;}};
    if(critical){
      // Do not rebuild quality/world in the protected window. Keep actual ground
      // route geometry and six native car bodies live; only decorative work is omitted.
      for(const o of st.world.children)if(!st.criticalRoad.includes(o))hide(o);
      for(const o of scene.children)if(o!==st.world&&o!==hemi&&o!==sun&&o!==sun.target&&!(st.q14&&o===st.q14.mesh)&&!st.cars.some(c=>c.g===o))hide(o);
      for(const c of st.cars)for(const o of c.g.children)if(o!==c.body)hide(o);
    }
    try{if (!(q12 && q12.hold)) renderer.render(scene, camera);}
    finally{for(const o of hidden)o.visible=true;}
    st.criticalCalls=critical?renderer.info.render.calls:null;
    st.lastDrawMs = performance.now() - t0;
    return true;
  }
  /* 测试用：立即重画并读回一个像素（NDC 坐标，x 右 y 上）。 */
  function samplePixel(nx, ny) {
    if (!st.ok) return null;
    renderer.render(scene, camera);
    const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(4);
    gl.readPixels(Math.max(0, Math.min(w - 1, Math.round((nx + 1) / 2 * w))), Math.max(0, Math.min(h - 1, Math.round((ny + 1) / 2 * h))), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return [px[0], px[1], px[2], px[3]];
  }
  function info() {
    if (!st.ok) return { ok: false, reason: st.reason };
    let meshes = 0, instances = 0; scene.traverse(o => { if (o.isMesh || o.isPoints || o.isLine) meshes++; if (o.isInstancedMesh) instances += o.count; });
    const gl = renderer.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return { ok: true, three: THREE.REVISION, quality: st.quality, meshes, instances, draw_calls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
             memory: { geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures }, critical_presentation:!!st.critical, critical_draw_calls:st.criticalCalls, shadow_map: renderer.shadowMap.enabled?QUALITY[st.quality].shadow:0, pixel_ratio: renderer.getPixelRatio(), buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight], last_draw_ms: st.lastDrawMs,
             gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null, webgl2: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext, fx_budget: QUALITY[st.quality].fx,
             arc_mode: M2.ARC_MODE === 'parts' ? 'parts' : M2.ARC_MODE === 'off' ? 'off' : 'default' };
  }
  /* 特效接口（只是显示）：fxEvent 由界面在“玩家完成一次计入的超越 / 通过检查门”时调用；fxPoll 取回本帧发生的回火、接触次数（给声音用）；fxStats 给测试与诊断。 */
  const fxEvent = (name, data) => { if (st.fx) st.fx.event(name, data); };
  const fxPoll = () => (st.fx ? st.fx.poll() : { pop: 0, contact: 0 });
  const fxStats = () => (st.fx ? Object.assign(st.fx.stats(st.cars), { ghost: !!(st.ghost && st.ghost.visible) }) : null);
  /* impl-9 测试用：走线可见点数、天气显示状态 */
  const wxStats = () => ({ raceline: st.rlShown, lens: st.lensShown || 0, boxes: st.boxShown || 0, pitMark: (st.pitMark || []).filter(m => m.visible).length, wxKey: st.wxKey, cloud: st.cloud, wet: !!(st.wet && st.wet.mesh.visible), rain: st.rain && st.rain.visible ? st.rain.geometry.drawRange.count / 2 : 0, wetZ: st.wetZ || null, rainZ: st.rainZ != null ? st.rainZ : null,
                           sky: scene ? '#' + scene.background.getHexString() : null });
  const lowStats = () => ({ fade: st.fxFade || null, shown: st.lowShown || 0, built: !!st.low, visible: !!(st.low && st.low.visible), poles: st.low ? st.low.userData.n : 0, boards: st.low ? st.low.userData.boards : 0, step: st.lowStep || null,
                            near: camera ? camera.near : null, fog: scene && scene.fog ? [scene.fog.near, scene.fog.far] : null });   // impl-12 P4b 测试用
  M2.render3d = { init, draw, resize, setQuality, info, samplePixel, lookOf, fxEvent, fxPoll, fxStats, wxStats, lowStats, QUALITY, COL, get ok() { return st.ok; }, get reason() { return st.reason; }, get quality() { return st.quality; } };
})(typeof globalThis !== 'undefined' ? globalThis : this);
