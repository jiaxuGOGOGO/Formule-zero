/* M2 行驶特效（impl-4）。只是显示：只读模拟快照，从不写模拟状态，不参与回放；随机数只用于显示。
 * 思路（见 docs/调研与设计_impl-4.md）：风格化、形状清楚、用色大胆；每个特效都由模拟里的真实数值驱动，强度随零件的实际参数变化；
 * 模型里没有的东西不画（没有氮气）；impl-6 起车尾滑移（β）与后轴超限有后轮胎印和烟。玩家车与对手车用同一套特效（对手略淡）。
 *
 * 零件 → 特效（驱动量都按与 sim.js carStepG1 相同的公式由快照与车辆参数算出）：
 *   动力 + 传动  排气火焰：长度 ∝ 当前车速下的推进加速度 min(accel_max·gear, power/v) × 转速余量；
 *               与默认车在同一车速下相比更强 → 蓝白色、更长；更弱 → 暗橙色、更短；相近 → 琥珀色。
 *   传动         转速上限：推进被削减（1 − 转速余量 > 0）时排气口回火爆闪。
 *   空力         尾翼两端的白色涡流拖带：强度 ∝ 下压力 downforce_k·v²（弯中更明显）。
 *   制动         实际减速度 → 车轮甩出橙红色热流、尾灯光带变红变宽、车轮处发亮。
 *   轮胎         推头（slip > 0）→ 前轮冒卡通烟团，颜色随配方；接近抓地极限但未推头 → 外侧前轮的白色擦痕。
 *   转向         车轮转角变化速度 → 前轮旁的横向短划。
 * 驾驶动作：尾灯光带（车速）、尾流气流条、超越时的“翼”形笔触与扩散环（只在玩家完成计入的超越时）、接触的星形标记与火花、
 *           过检查门时门柱闪光、草地尘团、轮胎印。
 * 档位：style（风格化，默认）/ simple（简洁：只有轮胎印、灰烟、尘土、火花）/ off。
 */
(function (root) {
  'use strict';
  const M2 = root.M2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, k) => a + (b - a) * k;
  // Seeded PRNG for deterministic FX (mulberry32)
  let _fxSeed = 0x12345678;
  const fxRandom = () => { _fxSeed |= 0; _fxSeed = _fxSeed + 0x6D2B79F5 | 0; let t = Math.imul(_fxSeed ^ _fxSeed >>> 15, 1 | _fxSeed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const rnd = (a, b) => a + fxRandom() * (b - a);
  const C = M2.FX3D = (M2.deepFreeze || (o => o))({
    levels: ['style', 'simple', 'off'], default_level: 'style',
    particles: 480, streaks: 380, trail_points: 26, trail_step: 0.36, max_cars: 6, skid_quads: 900,
    ai_alpha: 0.75,                       // 对手车的特效不透明度系数
    thrust_ref: 6.5,                      // 推进加速度达到它时火焰最长
    flame_len: [0.4, 1.9], flame_strong: 1.06, flame_weak: 0.94,   // 与默认车同速推进之比的分档
    rev_cut_min: 0.04, pop_rate: [5, 16], // 转速上限：推进被削减超过 4% 开始回火；每秒次数随削减比例
    downforce_ref: 7.0, vortex_min: 0.12, // 下压力达到 7 单位/秒² 时涡流最强
    brake_ref: 10.5,                      // 减速度达到它时热流最强
    scuff_use: 0.88, scuff_alat: 3,       // 抓地使用率 ≥ 88% 且未推头：擦痕
    steer_min: 0.45,                      // 转角变化速度 / 默认车的转角建立速度 ≥ 0.45：横向短划
    tail_from: 0.5,                       // 车速 / 自身极速 ≥ 0.5 开始有尾灯光带
    draft_min: 0.15, speed_from: 0.6,     // 尾流气流条；速度条（车速 / 自身极速 ≥ 0.6）
    wing_s: 0.55,                         // 超越“翼”持续时间
  });
  const KINDS = ['flame', 'flame_strong', 'flame_weak', 'pop', 'vortex', 'tail', 'brake', 'smoke', 'scuff', 'steer', 'dust', 'contact', 'overtake', 'gate', 'draft', 'speed', 'skid',
                 'spray', 'splash', 'press', 'lock', 'ot'];   // impl-9：雨天水雾 / 路面雨点 / 压迫红光 / 压迫失误抱死 / 超车能量

  function atlas(THREE) {   // 4 帧横排：0 柔光，1 卡通烟团（白底深色描边），2 星形撞击，3 环
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64; const g = cv.getContext('2d');
    let gr = g.createRadialGradient(32, 32, 1, 32, 32, 30); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.75)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    const blobs = [[96, 36, 17], [84, 28, 12], [108, 27, 13], [99, 20, 10], [82, 42, 10], [112, 42, 10]];
    g.fillStyle = '#20242c'; for (const b of blobs) { g.beginPath(); g.arc(b[0], b[1], b[2] + 3.2, 0, 7); g.fill(); }
    g.fillStyle = '#ffffff'; for (const b of blobs) { g.beginPath(); g.arc(b[0], b[1], b[2], 0, 7); g.fill(); }
    g.fillStyle = '#d8dce4'; for (const b of [[90, 42, 7], [104, 44, 6]]) { g.beginPath(); g.arc(b[0], b[1], b[2], 0, 7); g.fill(); }
    const star = (cx, cy, r0, r1, n) => { g.beginPath(); for (let i = 0; i < n * 2; i++) { const a = i * Math.PI / n - Math.PI / 2, r = i % 2 ? r1 : r0; g.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a)); } g.closePath(); };
    g.fillStyle = '#20242c'; star(160, 32, 31, 15, 9); g.fill(); g.fillStyle = '#ffffff'; star(160, 32, 26, 12.5, 9); g.fill();
    g.strokeStyle = '#ffffff'; g.lineWidth = 6; g.beginPath(); g.arc(224, 32, 26, 0, 7); g.stroke();
    const t = new THREE.CanvasTexture(cv); t.flipY = false; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter; return t;
  }
  const blend = (THREE, m) => { m.transparent = true; m.depthWrite = false; m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendSrcAlpha = THREE.OneFactor; m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor; return m; };

  /* 建立特效对象。budget（0–1）按比例减少粒子与条带数量（画质“中”用）。 */
  function create(THREE, budget) {
    budget = budget == null ? 1 : budget;
    const NP = Math.round(C.particles * budget), NS = Math.round(C.streaks * budget), NPT = C.trail_points, NSEG = NPT - 1, NT = C.max_cars * 4 + 4, NSK = C.skid_quads;
    const fx = { grp: new THREE.Group(), t: 0, level: 'style', count: {}, events: [], out: { pop: 0, contact: 0 }, wing: null };
    for (const k of KINDS) fx.count[k] = 0;
    // ---- 粒子（点精灵；每个粒子自带大小、图样、叠加比例） ----
    const pg = new THREE.BufferGeometry(), pPos = new Float32Array(NP * 3).fill(-999), pCol = new Float32Array(NP * 4), pInf = new Float32Array(NP * 3);
    pg.setAttribute('position', new THREE.BufferAttribute(pPos, 3)); pg.setAttribute('aCol', new THREE.BufferAttribute(pCol, 4)); pg.setAttribute('aInfo', new THREE.BufferAttribute(pInf, 3));
    const pMat = blend(THREE, new THREE.ShaderMaterial({ uniforms: { uMap: { value: atlas(THREE) }, uScale: { value: 900 }, uFade: { value: new THREE.Vector2(0, 0) } },
      vertexShader: 'attribute vec4 aCol; attribute vec3 aInfo; uniform float uScale; uniform vec2 uFade; varying vec4 vCol; varying vec2 vInf;\nvoid main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = aInfo.x * uScale / max(0.5, -mv.z); vCol = uFade.y > 0.0 ? vec4(aCol.rgb, aCol.a * smoothstep(uFade.x, uFade.y, -mv.z)) : aCol; vInf = aInfo.yz; }',   // impl-12 P4b：uFade 低机位时近处淡出（缺省 0 = 原样）
      fragmentShader: 'uniform sampler2D uMap; varying vec4 vCol; varying vec2 vInf;\nvoid main(){ vec4 t = texture2D(uMap, vec2((gl_PointCoord.x + vInf.x) * 0.25, gl_PointCoord.y)); float a = t.a * vCol.a; if (a < 0.004) discard; gl_FragColor = vec4(t.rgb * vCol.rgb * a, a * (1.0 - vInf.y)); }' }));
    const points = new THREE.Points(pg, pMat); points.frustumCulled = false; points.renderOrder = 9; fx.grp.add(points);
    const parts = []; for (let i = 0; i < NP; i++) parts.push({ life: 0, age: 1 }); let pi = 0;
    function emit(o) {
      if (!NP) return; const i = pi; pi = (pi + 1) % NP; const p = parts[i];
      p.life = o.life; p.age = 0; p.vx = o.vx || 0; p.vy = o.vy || 0; p.vz = o.vz || 0; p.r = o.r; p.g = o.g; p.b = o.b; p.a = o.a; p.s0 = o.s0; p.s1 = o.s1 == null ? o.s0 : o.s1; p.drag = o.drag == null ? 0.94 : o.drag; p.hold = o.hold || 0;
      pPos[i * 3] = o.x; pPos[i * 3 + 1] = o.y; pPos[i * 3 + 2] = o.z; pInf[i * 3 + 1] = o.frame || 0; pInf[i * 3 + 2] = o.add || 0;
    }
    // ---- 条带与短划共用的材质（横向软边 + 白色芯） ----
    const mMat = blend(THREE, new THREE.ShaderMaterial({ side: THREE.DoubleSide,
      vertexShader: 'attribute vec4 aCol; attribute vec3 aMisc; varying vec4 vCol; varying vec3 vMisc;\nvoid main(){ vCol = aCol; vMisc = aMisc; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec4 vCol; varying vec3 vMisc;\nvoid main(){ float u = abs(vMisc.x); float a = vCol.a * (1.0 - smoothstep(0.72, 1.0, u)); if (a < 0.003) discard; vec3 rgb = mix(vCol.rgb, vec3(1.0), vMisc.z * (1.0 - smoothstep(0.0, 0.6, u))); gl_FragColor = vec4(rgb * a, a * (1.0 - vMisc.y)); }' }));
    const quadMesh = (n, order) => { const g = new THREE.BufferGeometry(), pos = new Float32Array(n * 12), col = new Float32Array(n * 16), misc = new Float32Array(n * 12), idx = n * 4 > 65535 ? new Uint32Array(n * 6) : new Uint16Array(n * 6);
      for (let i = 0; i < n; i++) { idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6); misc[i * 12] = -1; misc[i * 12 + 3] = 1; misc[i * 12 + 6] = 1; misc[i * 12 + 9] = -1; }
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aCol', new THREE.BufferAttribute(col, 4)); g.setAttribute('aMisc', new THREE.BufferAttribute(misc, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
      const m = new THREE.Mesh(g, mMat); m.frustumCulled = false; m.renderOrder = order; fx.grp.add(m); return { g, pos, col, misc, mesh: m }; };
    // ---- 短划（固定在世界里的有向细长四边形：车从它们旁边开过去） ----
    const SQ = quadMesh(Math.max(1, NS), 8), sLife = new Float32Array(NS), sAge = new Float32Array(NS).fill(1), sA = new Float32Array(NS); let si = 0;
    // 仅给现有活跃槽记强化的原始标量（至多 NS 个条目），不是新池或几何批次。
    const wakeSlots = new Map();
    function restoreWake() {
      for (const [i, baseA] of wakeSlots) {
        const o = i * 12, a = i * 16, x = (SQ.pos[o] + SQ.pos[o + 3]) / 2, y = (SQ.pos[o + 1] + SQ.pos[o + 4]) / 2;
        const tx = (SQ.pos[o + 6] + SQ.pos[o + 9]) / 2, ty = (SQ.pos[o + 7] + SQ.pos[o + 10]) / 2;
        const ex = x + (tx - x) / 1.35, ey = y + (ty - y) / 1.35, ratio = sA[i] > 0 ? baseA / sA[i] : 1;
        for (let j = 0; j < 4; j++) {
          const head = j < 2, cx = head ? x : tx, cy = head ? y : ty, bx = head ? x : ex, by = head ? y : ey, p = o + j * 3;
          SQ.pos[p] = bx + (SQ.pos[p] - cx) * (0.06 / 0.14); SQ.pos[p + 1] = by + (SQ.pos[p + 1] - cy) * (0.06 / 0.14);
          SQ.col[a + j * 4 + 3] *= ratio; SQ.misc[p + 2] = 0.4;
        }
        sA[i] = baseA;
      }
      if (wakeSlots.size) SQ.g.attributes.position.needsUpdate = SQ.g.attributes.aCol.needsUpdate = SQ.g.attributes.aMisc.needsUpdate = true;
      wakeSlots.clear();
    }
    function streak(x, y, z, dx, dy, len, w, r, g, b, a, add, core, life, taper) {
      if (!NS) return; const i = si; si = (si + 1) % NS; const nx = -dy * w / 2, ny = dx * w / 2, tx = x - dx * len, ty = y - dy * len, k = taper == null ? 0.3 : taper;
      wakeSlots.delete(i);   // 旧槽被其它效果覆盖时，不再把它当尾流。
      SQ.pos.set([x - nx, y - ny, z, x + nx, y + ny, z, tx + nx * k, ty + ny * k, z, tx - nx * k, ty - ny * k, z], i * 12);
      for (let j = 0; j < 4; j++) { SQ.col.set([r, g, b, 0], i * 16 + j * 4); SQ.misc[i * 12 + j * 3 + 1] = add; SQ.misc[i * 12 + j * 3 + 2] = core; }
      sLife[i] = life; sAge[i] = 0; sA[i] = a;
    }
    // ---- 条带（跟在发射点后面的连续拖带） ----
    const TQ = quadMesh(NT * NSEG, 7), trails = []; for (let i = 0; i < NT; i++) trails.push({ pts: [], on: false, r: 1, g: 1, b: 1, add: 0, core: 0, life: 0.4 });
    function trail(tr, on, x, y, z, w, a, r, g, b, life, add, core) {
      const t = fx.t, P = tr.pts;
      if (on) {
        tr.r = r; tr.g = g; tr.b = b; tr.add = add; tr.core = core; tr.life = life;
        if (!tr.on || !P.length) { P.push({ x, y, z, w, a, t, cut: true }); P.push({ x, y, z, w, a, t, cut: false }); }
        else { const h = P[P.length - 1], q = P[P.length - 2]; h.x = x; h.y = y; h.z = z; h.w = w; h.a = a; h.t = t;
          if (Math.hypot(x - q.x, y - q.y) > C.trail_step) P.push({ x, y, z, w, a, t, cut: false }); }
        while (P.length > NPT) { P.shift(); P[0].cut = true; }
      }
      tr.on = on;
    }
    function writeTrails() {
      TQ.col.fill(0); const t = fx.t; let seg = 0, alive = 0;
      trails.forEach((tr, k) => {
        const P = tr.pts; while (P.length && t - P[0].t > tr.life) { P.shift(); if (P.length) P[0].cut = true; }
        if (P.length < 2) { if (P.length && !tr.on) P.length = 0; return; }
        const n = P.length, L = new Array(n);
        for (let i = 0; i < n; i++) {
          const a = P[i].cut || i === 0 ? P[i] : P[i - 1], b = i + 1 < n && !P[i + 1].cut ? P[i + 1] : P[i];
          let dx = b.x - a.x, dy = b.y - a.y; const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
          const f = clamp(1 - (t - P[i].t) / tr.life, 0, 1), hw = P[i].w * (0.3 + 0.7 * f) / 2;
          L[i] = [P[i].x + dy * hw, P[i].y - dx * hw, P[i].x - dy * hw, P[i].y + dx * hw, P[i].z, P[i].a * f];
        }
        let s = k * NSEG;
        for (let i = 1; i < n && s < (k + 1) * NSEG; i++) { if (P[i].cut) continue; const A = L[i - 1], B = L[i], o = s * 12, c = s * 16;
          TQ.pos.set([A[0], A[1], A[4], A[2], A[3], A[4], B[2], B[3], B[4], B[0], B[1], B[4]], o);
          TQ.col.set([tr.r, tr.g, tr.b, A[5], tr.r, tr.g, tr.b, A[5], tr.r, tr.g, tr.b, B[5], tr.r, tr.g, tr.b, B[5]], c);
          for (let j = 0; j < 4; j++) { TQ.misc[o + j * 3 + 1] = tr.add; TQ.misc[o + j * 3 + 2] = tr.core; }
          s++; seg++; }
        alive += n;
      });
      TQ.g.attributes.position.needsUpdate = TQ.g.attributes.aCol.needsUpdate = TQ.g.attributes.aMisc.needsUpdate = true;
      fx.liveTrail = seg;
    }
    // ---- 轮胎印 ----
    const sg = new THREE.BufferGeometry(), skPos = new Float32Array(NSK * 12); sg.setAttribute('position', new THREE.BufferAttribute(skPos, 3));
    { const idx = []; for (let i = 0; i < NSK; i++) idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3); sg.setIndex(idx); }
    const skid = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: 0x121216, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
    skid.frustumCulled = false; skid.renderOrder = 4; fx.grp.add(skid); let ski = 0;

    /* 给一辆车加排气火焰（两个排气口；挂在车身上，随车身俯仰）并建立它的特效状态。 */
    fx.attachCar = function (o, L, hex) {
      const geo = w => { const p = []; for (const y0 of [0.09, -0.09]) { p.push(0, y0 - w, 0, 0, y0 + w, 0, -1, y0, 0); p.push(0, y0, -w, 0, y0, w, -1, y0, 0); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); return g; };
      const mk = (w, col, op) => { const m = new THREE.Mesh(geo(w), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide })); m.frustumCulled = false; m.renderOrder = 10; return m; };
      const fl = new THREE.Group(); fl.position.set(-0.32, 0, 0.2); fl.visible = false;
      const outer = mk(0.13, 0xffb030, 0.92), core = mk(0.062, 0xffffff, 0.95); fl.add(outer, core); o.body.add(fl);
      const c = new THREE.Color(hex).lerp(new THREE.Color(0xffffff), 0.35);
      o.fxs = { fl, outer, core, len: 0, flash: 0, body: [c.r, c.g, c.b], acc: { brake: 0, smoke: 0, scuff: 0, dust: 0 }, tSteer: 0, pop: 0, lastDelta: null, lastWheel: null, contactK: undefined, lv: {} };
      o.look = L;
    };
    fx.clear = function (cars) {
      pPos.fill(-999); pCol.fill(0); for (const p of parts) { p.age = 1; p.life = 0; } SQ.col.fill(0); sAge.fill(1); sLife.fill(0); TQ.col.fill(0); skPos.fill(0);
      wakeSlots.clear();
      for (const tr of trails) { tr.pts.length = 0; tr.on = false; }
      for (const a of [pg.attributes.position, pg.attributes.aCol, SQ.g.attributes.aCol, TQ.g.attributes.aCol, sg.attributes.position]) a.needsUpdate = true;
      fx.wing = null; fx.events.length = 0; fx.draftAcc = 0; fx.speedAcc = 0;
      for (const o of cars || []) if (o.fxs) { o.fxs.lastWheel = null; o.fxs.contactK = undefined; o.fxs.lastDelta = null; o.fxs.len = 0; o.fxs.fl.visible = false; for (const k in o.fxs.acc) o.fxs.acc[k] = 0; }
    };
    fx.idle = function (cars) { for (const o of cars || []) if (o.fxs) o.fxs.fl.visible = false; };
    fx.setScale = s => { pMat.uniforms.uScale.value = s; };
    fx.setFade = f => { pMat.uniforms.uFade.value.set(f ? f[0] : 0, f ? f[1] : 0); };   // impl-12 P4b：[深度起, 深度止]；null = 不淡出
    fx.event = (name, data) => { if (fx.events.length < 16) fx.events.push([name, data || {}]); };
    fx.poll = () => { const o = fx.out; fx.out = { pop: 0, contact: 0 }; return o; };
    fx.stats = cars => ({ level: fx.level, count: Object.assign({}, fx.count), particles: parts.filter(p => p.age < p.life).length, streaks: Array.prototype.filter.call(sAge, (a, i) => a < sLife[i]).length, trail_segments: fx.liveTrail || 0,
      budget: { particles: NP, streaks: NS, trails: NT }, cars: (cars || []).map(o => (o.fxs ? Object.assign({ flame: o.fxs.fl.visible, flame_len: o.fxs.len }, o.fxs.lv) : null)) });

    const TINT = { 0xe5322b: [1.0, 0.55, 0.52], 0xe6c21f: [1.0, 0.9, 0.5], 0xf2f2f2: [0.97, 0.97, 1.0] };
    /* 每帧：snap = 快照，cars = 渲染器的车辆对象（与 snap.cars 同序），dt = 墙钟帧间隔，level = style / simple / off。 */
    fx.step = function (snap, cars, dt, level, wake_viz) {
      fx.level = level;
      if (wake_viz !== true && wakeSlots.size) restoreWake();
      const on = level !== 'off'; fx.grp.visible = on;
      if (!on) { fx.idle(cars); fx.events.length = 0; return; }
      const q15=!!(snap.q15||M2.q14Visual&&M2.q14Visual.snapshot().q15);
      const style = level === 'style', live = snap.phase === 'RUNNING' && dt > 0, shown = live || snap.phase === 'PAUSED';
      if (!shown) fx.idle(cars);
      if (live) {
        fx.t += dt; const t = fx.t, B = M2.G1_CAR;
        snap.cars.forEach((c, i) => {
          const o = cars[i]; if (!o || !o.fxs) return;
          // impl-6：特效按显示的车身姿态（bx, by, bth：甩尾时车身相对运动方向转过 β）定位
          const cth = c.bth != null ? c.bth : c.th, cx = c.bx != null ? c.bx : c.x, cy = c.by != null ? c.by : c.y;
          const S = o.fxs, L = o.look || {}, P = L.P || null, co = Math.cos(cth), sn = Math.sin(cth), v = c.v, ds = v * dt, A = c.isPlayer ? 1 : C.ai_alpha;
          const W = (lx, ly) => [cx + co * lx - sn * ly, cy + sn * lx + co * ly];
          const vTop = c.vTop > 0 ? c.vTop : 0, vf = vTop ? clamp(v / vTop, 0, 1.3) : 0, slip = c.slip || 0, aLat = c.aLat || 0, braking = c.pedal === 'brake' && v > 0.5;
          // ---- 驱动量（与 sim.js carStepG1 同一公式） ----
          let thrust = 0, ratio = 1, cut = 0, df = 0;
          if (P) {
            const rev = clamp((P.v_rev - v) / P.rev_fade, 0, 1), revB = clamp((B.v_rev - v) / B.rev_fade, 0, 1);
            // impl-5：涡轮按当前增压、电推按是否在释放（快照里的 boost / deploy），与 carStepG1 相同
            const Wp = P.power * (P.turbo ? P.turbo_min + (1 - P.turbo_min) * (c.boost || 0) : 1) + (c.deploy ? P.ers_power : 0), Ap = P.accel_max * P.gear + (c.deploy ? P.ers_accel : 0);
            const raw = Math.min(Ap, Wp / Math.max(v, P.v_eps)), base = Math.min(B.accel_max * B.gear, B.power / Math.max(v, B.v_eps)) * revB;
            if (c.pedal === 'throttle') { thrust = raw * rev; cut = v > 1 ? 1 - rev : 0; ratio = base > 0.3 ? thrust / base : (thrust > 0.3 ? 2 : 1); }
            df = P.downforce_k * v * v;
          } else if (c.pedal === 'throttle') thrust = 4;
          const heat = braking ? clamp(-(c.aLon == null ? -6 : c.aLon) / C.brake_ref, 0, 1.1) : 0;
          const vort = clamp(df / C.downforce_ref, 0, 1) * (0.55 + 0.45 * clamp(Math.abs(aLat) / 8, 0, 1));
          const dRate = S.lastDelta == null ? 0 : (c.delta - S.lastDelta) / dt, steerK = Math.abs(dRate) / (B.delta_max_rad / B.t_build_s); S.lastDelta = c.delta;
          S.lv = { thrust, ratio, cut, downforce: df, vortex: vort, heat, slip, steer: steerK, speed_frac: vf };
          const fw = [W(1, 0.3), W(1, -0.3)], rw = [W(0, 0.3), W(0, -0.3)];
          const lockOn = c.lock === 2 && v > 1;   // impl-9 压迫失误：前轮抱死（直线冲宽）→ 前轮胎印 + 浓烟
          if (lockOn) fx.count.lock++;
          // ---- 轮胎印（推头时是前轮在地上擦）与烟 ----
          if ((slip > 0.04 || lockOn) && v > 1 && S.lastWheel) {
            for (let k = 0; k < 2; k++) { const a = S.lastWheel[k], b = fw[k], dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy); if (d < 1e-4 || d > 2) continue;
              const nx = -dy / d * 0.08, ny = dx / d * 0.08, j = ski * 12; ski = (ski + 1) % NSK;
              skPos.set([a[0] - nx, a[1] - ny, 0.045, b[0] - nx, b[1] - ny, 0.045, b[0] + nx, b[1] + ny, 0.045, a[0] + nx, a[1] + ny, 0.045], j); }
            sg.attributes.position.needsUpdate = true; fx.count.skid++;
          }
          S.lastWheel = fw;
          // ---- impl-6 后轮：甩尾（|β| 大）或原地打滑（推进中后轴超限）→ 后轮胎印 + 后轮烟 ----
          const ab = Math.abs(c.beta || 0), spinW = c.pedal === 'throttle' && (c.ur || 0) > 1.06 && v > 0.8, rearOn = (ab > 0.045 || spinW || c.spin) && v > 0.8;
          if (rearOn && S.lastRear) {
            for (let k = 0; k < 2; k++) { const a = S.lastRear[k], b = rw[k], dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy); if (d < 1e-4 || d > 2) continue;
              const wd = 0.07 + 0.05 * clamp(ab / 0.3, 0, 1), nx = -dy / d * wd, ny = dx / d * wd, j = ski * 12; ski = (ski + 1) % NSK;
              skPos.set([a[0] - nx, a[1] - ny, 0.046, b[0] - nx, b[1] - ny, 0.046, b[0] + nx, b[1] + ny, 0.046, a[0] + nx, a[1] + ny, 0.046], j); }
            sg.attributes.position.needsUpdate = true; fx.count.skid++;
          }
          S.lastRear = rw;
          const rk = c.spin ? 1 : Math.max(clamp((ab - 0.07) / 0.3, 0, 1), spinW ? clamp(((c.ur || 0) - 1.06) / 0.4, 0.25, 0.8) : 0);
          if (rk > 0 && v > 0.8) { S.acc.rsmoke = (S.acc.rsmoke || 0) + Math.max(ds, 0.6 * dt * 8); let n = 0; const step = 0.9 - 0.5 * rk;
            while (S.acc.rsmoke > step && n++ < 3) { S.acc.rsmoke -= step; const w = rw[fxRandom() < 0.5 ? 0 : 1], tc = style ? (TINT[{ T1: 0xe5322b, T0: 0xe6c21f, T2: 0xf2f2f2 }[c.tyre] || L.tyreBand] || [1, 1, 1]) : [0.86, 0.86, 0.88];
              emit({ x: w[0], y: w[1], z: 0.25, vx: -Math.cos(c.th) * v * 0.18 + rnd(-0.8, 0.8), vy: -Math.sin(c.th) * v * 0.18 + rnd(-0.8, 0.8), vz: rnd(0.4, 1.0), life: rnd(0.6, 1.0), s0: 0.6 + 0.5 * rk, s1: 1.5 + 1.4 * rk, r: tc[0], g: tc[1], b: tc[2], a: (style ? 0.9 : 0.5) * A, frame: style ? 1 : 0, hold: 0.45 }); fx.count.smoke++; } }
          else S.acc.rsmoke = 0;
          if ((slip > 0.06 || lockOn) && v > 1) { S.acc.smoke += ds; let n = 0;
            while (S.acc.smoke > (lockOn ? 0.3 : 0.55) && n++ < 3) { S.acc.smoke -= lockOn ? 0.3 : 0.55; const w = fw[fxRandom() < 0.5 ? 0 : 1], k = lockOn ? 1 : clamp(slip, 0, 1), tc = style ? (TINT[{ T1: 0xe5322b, T0: 0xe6c21f, T2: 0xf2f2f2 }[c.tyre] || L.tyreBand] || [1, 1, 1]) : [0.86, 0.86, 0.88];
              emit({ x: w[0], y: w[1], z: 0.3, vx: -co * v * 0.12 + rnd(-0.6, 0.6), vy: -sn * v * 0.12 + rnd(-0.6, 0.6), vz: rnd(0.5, 1.1), life: rnd(0.5, 0.85), s0: 0.55 + 0.4 * k, s1: 1.3 + 1.0 * k, r: tc[0], g: tc[1], b: tc[2], a: (style ? 0.92 : 0.5) * A, frame: style ? 1 : 0, hold: 0.45 }); fx.count.smoke++; } }
          else S.acc.smoke = 0;
          // ---- 草地尘团 ----
          if (c.out > 0 && v > 1) { S.acc.dust += ds; let n = 0;
            while (S.acc.dust > 0.8 - 0.1 * c.out && n++ < 3) { S.acc.dust -= 0.8 - 0.1 * c.out; const w = rw[fxRandom() < 0.5 ? 0 : 1];
              emit({ x: w[0], y: w[1], z: 0.25, vx: -co * v * 0.15 + rnd(-0.7, 0.7), vy: -sn * v * 0.15 + rnd(-0.7, 0.7), vz: rnd(0.4, 0.9), life: rnd(0.6, 0.95), s0: 0.6, s1: style ? 1.9 : 1.3, r: 0.72, g: 0.58, b: 0.38, a: (style ? 0.9 : 0.55) * A, frame: style ? 1 : 0, hold: 0.4 }); fx.count.dust++; } }
          // ---- impl-9 雨天：后轮水雾（积水越深、车速越快越浓；跟在后面的车会被它挡住视线） ----
          const wl = snap.weather ? (c.wloc != null ? c.wloc : snap.weather.W) : 0;
          // 浏览器检查（impl9_09）：原密度（每 0.45 单位一团、不透明度 0.55）在 14 单位/秒时叠成一整块白，盖住自己的车和路面 → 改成稀一点、薄一点的雾（仍能挡住紧跟的后车视线）
          if (wl > 0.25 && v > 6 && !c.pit) { S.acc.spray = (S.acc.spray || 0) + ds * clamp((wl - 0.25) / 0.5, 0, 1) * clamp((v - 6) / 8, 0.2, 1); let n = 0;
            while (S.acc.spray > 0.9 && n++ < 2) { S.acc.spray -= 0.9; const w = rw[fxRandom() < 0.5 ? 0 : 1], k = clamp(v / 18, 0, 1);
              emit({ x: w[0], y: w[1], z: 0.2, vx: co * v * 0.55 + rnd(-0.8, 0.8), vy: sn * v * 0.55 + rnd(-0.8, 0.8), vz: rnd(0.3, 0.9), life: rnd(0.35, 0.6), s0: 0.45 + 0.3 * k, s1: (style ? 1.7 : 1.3) + 0.9 * k,
                     r: 0.86, g: 0.89, b: 0.93, a: (style ? 0.26 : 0.2) * A, frame: style ? 1 : 0, hold: 0.25, drag: 0.94 }); fx.count.spray++; } }
          else S.acc.spray = 0;
          // ---- 接触：星形撞击标记 + 火花 ----
          if (c.contactK != null) {
            if (S.contactK !== undefined && c.contactK !== S.contactK) { const p = W(0.6, 0);
              if (style) emit({ x: p[0], y: p[1], z: 0.7, life: 0.3, s0: 1.5, s1: 2.9, r: 1, g: 0.92, b: 0.35, a: 1, frame: 2, hold: 0.55 });
              for (let k = 0; k < 10; k++) emit({ x: p[0], y: p[1], z: 0.4, vx: rnd(-6, 6), vy: rnd(-6, 6), vz: rnd(1, 3), life: rnd(0.2, 0.4), s0: 0.32, s1: 0.1, r: 1, g: 0.8, b: 0.3, a: 1, frame: 0, add: 0.8 });
              fx.count.contact++; if (c.isPlayer) fx.out.contact++; }
            S.contactK = c.contactK;
          }
          // ---- impl-9 压迫：被压迫的车周围一圈脉动的红光（压迫越大越红、越快；失误待发作时急闪）。画在车上，开车时不用看别处 ----
          const pr = c.press || 0;
          if (pr > 0.3 && v > 1) { S.tPress = (S.tPress || 0) - dt;
            if (S.tPress <= 0) { S.tPress = c.errNow ? 0.12 : lerp(0.42, 0.2, clamp((pr - 0.3) / 0.7, 0, 1));
              emit({ x: cx, y: cy, z: 0.12, vx: co * v, vy: sn * v, life: 0.38, s0: 1.3, s1: 2.6, r: 1, g: c.errNow ? 0.15 : 0.6 - 0.45 * pr, b: 0.1, a: 0.35 + 0.45 * pr, frame: 3, add: 0.6, drag: 1 }); fx.count.press++; } }
          else S.tPress = 0;
          if (!style) { S.fl.visible = false; return; }
          // ---- 动力 + 传动：排气火焰 ----
          const tk = clamp(thrust / C.thrust_ref, 0, 1.25), strong = ratio >= C.flame_strong, weak = ratio <= C.flame_weak && thrust > 0;
          const want = q15 ? 0 : thrust > 0.2 ? lerp(C.flame_len[0], C.flame_len[1], clamp(tk, 0, 1)) * (strong ? 1.3 : (weak ? 0.65 : 1)) : 0;
          S.len += (want - S.len) * Math.min(1, dt / 0.07); S.flash = Math.max(0, S.flash - dt);
          if (S.len > 0.06) {
            const fl = S.len * (0.86 + 0.14 * Math.sin(t * 71 + i * 1.7)) * (S.flash > 0 ? 1.8 : 1);
            S.fl.visible = true; S.outer.scale.x = fl; S.core.scale.x = fl * 0.55;
            if (S.flash > 0) S.outer.material.color.setRGB(1, 1, 0.85); else if (strong) S.outer.material.color.setRGB(0.3, 0.78, 1); else if (weak) S.outer.material.color.setRGB(0.95, 0.3, 0.1); else S.outer.material.color.setRGB(1, 0.66, 0.16);
            S.outer.material.opacity = (weak ? 0.75 : 0.95) * A; S.core.material.opacity = (weak ? 0.5 : 0.95) * A;
            fx.count.flame++; if (strong) fx.count.flame_strong++; else if (weak) fx.count.flame_weak++;
          } else S.fl.visible = false;
          // ---- 传动：转速上限回火 ----
          if (cut > C.rev_cut_min) { S.pop += dt * lerp(C.pop_rate[0], C.pop_rate[1], clamp(cut, 0, 1));
            if (S.pop >= 1) { S.pop = 0; S.flash = 0.09; const e = W(-0.36, fxRandom() < 0.5 ? 0.09 : -0.09);
              emit({ x: e[0], y: e[1], z: 0.22, life: 0.17, s0: 2.3, s1: 0.8, r: 1, g: 0.85, b: 0.45, a: 0.95 * A, frame: 0, add: 0.7 });
              for (let k = 0; k < 6; k++) emit({ x: e[0], y: e[1], z: 0.22, vx: -co * rnd(2, 6) + rnd(-2, 2), vy: -sn * rnd(2, 6) + rnd(-2, 2), vz: rnd(0.3, 1.4), life: rnd(0.2, 0.38), s0: 0.36, s1: 0.1, r: 1, g: 0.7, b: 0.25, a: A, frame: 0, add: 0.8 });
              fx.count.pop++; if (c.isPlayer) fx.out.pop++; } }
          else S.pop = Math.min(S.pop, 0.9);
          // ---- 空力：尾翼两端涡流拖带；尾灯光带（制动时变红变宽） ----
          if (i < C.max_cars) {
            const hw = (L.wingW || 0.72) / 2, wz = L.wingZ || 0.54, vOn = vort > C.vortex_min && v > 3, tk2 = clamp((vf - C.tail_from) / (1 - C.tail_from), 0, 1), ot = !q15 && c.otOn > 0 && v > 1, tOn = braking ? v > 1.5 : (ot || tk2 > 0.02);
            for (let k = 0; k < 2; k++) {
              const sd = k ? -1 : 1, e = W(-0.2, sd * hw), q = W(-0.3, sd * 0.17);
              trail(trails[i * 4 + k], vOn, e[0], e[1], wz, 0.09 + 0.27 * vort, (0.3 + 0.6 * vort) * A, 0.93, 0.97, 1, 0.3 + 0.6 * vort, 0.15, 0.25);
              if (braking) trail(trails[i * 4 + 2 + k], tOn, q[0], q[1], 0.3, 0.2 + 0.16 * heat, 0.9 * A, 1, 0.14, 0.1, 0.36, 0.5, 0.5);
              else if (ot) trail(trails[i * 4 + 2 + k], true, q[0], q[1], 0.3, 0.17 + 0.05 * Math.sin(t * 30 + k * 2), 0.95 * A, 0.2, 0.92, 1, 0.5, 0.75, 0.6);   // impl-9 超车能量：青色宽尾光
              else trail(trails[i * 4 + 2 + k], tOn, q[0], q[1], 0.3, 0.09 + 0.09 * tk2, (0.18 + 0.5 * tk2) * A, S.body[0], S.body[1], S.body[2], 0.2 + 0.22 * tk2, 0.55, 0.55);
            }
            if (vOn) fx.count.vortex++; if (tOn) fx.count.tail++;
            if (ot) { S.acc.ot = (S.acc.ot || 0) + ds; let n = 0;
              while (S.acc.ot > 0.9 && n++ < 3) { S.acc.ot -= 0.9; const e = W(-0.4, rnd(-0.2, 0.2));
                emit({ x: e[0], y: e[1], z: 0.3, vx: -co * rnd(1, 3), vy: -sn * rnd(1, 3), vz: rnd(0.2, 0.8), life: rnd(0.2, 0.35), s0: 0.45, s1: 0.1, r: 0.3, g: 0.95, b: 1, a: A, frame: 2, add: 0.8 }); fx.count.ot++; } }
          }
          // ---- 制动：车轮热流 + 车轮处发亮 ----
          if (braking && heat > 0.15) { S.acc.brake += ds; let n = 0;
            while (S.acc.brake > 0.55 && n++ < 3) { S.acc.brake -= 0.55;
              for (const w of fw.concat(rw)) streak(w[0], w[1], 0.2, co, sn, 0.6 + 1.9 * heat, 0.15, 1, 0.42 - 0.2 * heat, 0.08, (0.55 + 0.4 * heat) * A, 0.6, 0.5, 0.2);
              fx.count.brake++; }
            for (const w of fw) emit({ x: w[0], y: w[1], z: 0.2, life: 0.07, s0: 0.5 + 0.55 * heat, r: 1, g: 0.35, b: 0.1, a: 0.5 * heat * A, frame: 0, add: 0.9 }); }
          else S.acc.brake = 0;
          // ---- 轮胎：接近抓地极限但未推头 → 外侧前轮擦痕 ----
          if ((c.gripUse || 0) >= C.scuff_use && slip < 0.02 && Math.abs(aLat) > C.scuff_alat && v > 4) { S.acc.scuff += ds;
            if (S.acc.scuff > 0.7) { S.acc.scuff = 0; const w = W(1.05, aLat > 0 ? -0.36 : 0.36); streak(w[0], w[1], 0.07, co, sn, 0.55, 0.06, 1, 1, 1, 0.6 * A, 0.2, 0, 0.28, 0.6); fx.count.scuff++; } }
          // ---- 转向：转角变化速度 → 前轮旁的横向短划 ----
          S.tSteer -= dt;
          if (steerK > C.steer_min && v > 3 && S.tSteer <= 0) { S.tSteer = 0.05; const sd = dRate > 0 ? 1 : -1;
            for (const ly of [0.3, -0.3]) { const w = W(1.0, ly + sd * 0.12); streak(w[0], w[1], 0.2, -sn * sd, co * sd, 0.18 + 0.32 * Math.min(2, steerK), 0.05, 0.75, 1, 0.8, 0.6 * A, 0.3, 0.3, 0.14, 0.4); }
            fx.count.steer++; }
        });
        // ---- 玩家：尾流气流条、速度条（都固定在世界里，车从它们旁边开过去） ----
        const p = snap.cars[0];
        if (style && p) {
          const co = Math.cos(p.th), sn = Math.sin(p.th), ds = p.v * dt, draft = p.draft || 0, vTop = p.vTop > 0 ? p.vTop : 0, sp = vTop ? clamp((p.v / vTop - C.speed_from) / (1 - C.speed_from), 0, 1) : 0;
          if (draft > C.draft_min) { fx.draftAcc = (fx.draftAcc || 0) + ds * draft; let n = 0;
            while (fx.draftAcc > 0.4 && n++ < 4) { fx.draftAcc -= 0.4; const u = rnd(2.5, 8), l = rnd(-1.25, 1.25);
              // L2：只强化同一短划；不增发射次数/随机数/寿命/池或 mesh，不把 dirty 当收益。
              const strong = wake_viz === true && Number.isFinite(draft) && draft > 0.25;
              streak(p.x + co * u - sn * l, p.y + sn * u + co * l, rnd(0.35, 0.95), co, sn, (1.2 + 1.8 * draft) * (strong ? 1.35 : 1), strong ? 0.14 : 0.06, 0.45, 0.92, 1, strong ? Math.min(0.95, 0.5 + 0.5 * draft) : 0.3 + 0.5 * draft, 0.6, strong ? 0.65 : 0.4, 0.28, 0.3);
              if (strong && NS) wakeSlots.set((si + NS - 1) % NS, 0.3 + 0.5 * draft); fx.count.draft++; } }
          if (sp > 0.02) { fx.speedAcc = (fx.speedAcc || 0) + ds * sp; let n = 0;
            while (fx.speedAcc > 0.8 && n++ < 3) { fx.speedAcc -= 0.8; const u = rnd(4, 11), l = (fxRandom() < 0.5 ? -1 : 1) * rnd(1.5, 4.6);
              streak(p.x + co * u - sn * l, p.y + sn * u + co * l, rnd(0.08, 0.5), co, sn, 1.0 + 2.6 * sp, 0.045, 1, 1, 1, 0.14 + 0.3 * sp, 0.5, 0, 0.3, 0.3); fx.count.speed++; } }
          // Q18 R9.5 (snap.r7.r8.r9 only, presentation): a committed late-braker (move 'dive' / player divebomb) braking hard
          // throws titanium sparks from the floor (short bright additive streaks + embers behind the car); a car leaving a corner
          // on full power after a duel move lays two short rear power marks (skid quads already drawn by the slip branch above).
          if (snap.r7 && snap.r7.r8 && snap.r7.r8.r9) { const r7c = snap.r7.cars && snap.r7.cars[c.id], act7 = snap.r7.act;
            const diving = !!(r7c && (r7c.move === 'dive' || (c.isPlayer && act7 && act7.route === 'divebomb')));
            const decel = -(c.aLon == null ? 0 : c.aLon);
            if (diving && braking && v > 6 && decel > M2.Q18R9.sparkDecel * 0.6) { S.acc.spark9 = (S.acc.spark9 || 0) + ds; let n = 0;
              while (S.acc.spark9 > 0.32 && n++ < 4) { S.acc.spark9 -= 0.32; const w = W(rnd(0.1, 0.7), rnd(-0.28, 0.28)), ang = rnd(-0.5, 0.5), dx = -co * Math.cos(ang) + sn * Math.sin(ang), dy = -sn * Math.cos(ang) - co * Math.sin(ang);
                streak(w[0], w[1], 0.04, dx, dy, rnd(0.5, 1.3), 0.035, 1, 0.86, 0.55, 0.95 * A, 1, 0.9, rnd(0.12, 0.22), 0.4);
                emit({ x: w[0], y: w[1], z: 0.05, vx: dx * rnd(3, 7), vy: dy * rnd(3, 7), vz: rnd(0.3, 1.2), life: rnd(0.15, 0.3), s0: 0.16, s1: 0.04, r: 1, g: 0.8, b: 0.45, a: A, frame: 2, add: 1 }); fx.count.spark9 = (fx.count.spark9 || 0) + 1; } } }
          // Q18 R9 (snap.r7.r8.r9 only): above streakV a light body airflow — two thin streaks peel off the car's flanks (same streak pool)
          if (snap.r7 && snap.r7.r8 && snap.r7.r8.r9 && p.v > M2.Q18R9.streakV) { const k9 = clamp((p.v - M2.Q18R9.streakV) / 3, 0, 1); fx.air9 = (fx.air9 || 0) + ds * (0.6 + k9);
            // R9.5: readable from the high top-down cam — longer, wider cyan-white wingtip streaks trailing from the rear wing tips
            let n = 0; while (fx.air9 > 0.8 && n++ < 3) { fx.air9 -= 0.8; for (const sd of [1, -1]) { const u = rnd(-0.6, 0.1), l = sd * rnd(0.36, 0.5);
              streak(p.x + co * u - sn * l, p.y + sn * u + co * l, rnd(0.45, 0.6), co, sn, 2.6 + 3.4 * k9, 0.06 + 0.03 * k9, 0.78, 0.96, 1, 0.42 + 0.4 * k9, 0.85, 0.6, 0.3, 0.25); fx.count.speed++; } } }
          // ---- 超越：“翼”形笔触（两侧各两条，向外展开）+ 扩散环 + 小星 ----
          if (fx.wing) { const w = fx.wing; w.t += dt; const e = 1 - Math.pow(1 - clamp(w.t / C.wing_s, 0, 1), 2), on = w.t < C.wing_s;
            [[2.3, 0.15, 0.36], [1.35, -0.35, 0.26]].forEach((f, j) => { for (let k = 0; k < 2; k++) { const sd = k ? -1 : 1, lx = f[1] - 0.5 * e, ly = sd * (0.5 + f[0] * e);
              trail(trails[C.max_cars * 4 + j * 2 + k], on, p.x + co * lx - sn * ly, p.y + sn * lx + co * ly, 0.5, f[2] * (1 - 0.75 * e), 0.95, 1, 0.84, 0.18, 0.6, 0.35, 0.55); } });
            if (!on) fx.wing = null; }
        }
        // ---- impl-9 雨点：玩家前方路面上溅起的小水圈 ----
        const wxs = snap.weather;
        if (wxs && wxs.rain > 0 && p) { fx.rainAcc = (fx.rainAcc || 0) + dt * 40 * wxs.rain * (style ? 1 : 0.5); let n = 0;
          while (fx.rainAcc > 1 && n++ < 6) { fx.rainAcc -= 1; const a = rnd(0, 6.28), r = rnd(1, 11);
            emit({ x: p.x + Math.cos(a) * r + Math.cos(p.th) * 4, y: p.y + Math.sin(a) * r + Math.sin(p.th) * 4, z: 0.06, life: rnd(0.25, 0.4), s0: 0.15, s1: 0.75, r: 0.85, g: 0.9, b: 0.96, a: 0.4, frame: 3, add: 0.3 }); fx.count.splash++; } }
        // ---- 来自界面的事件：overtake（玩家完成计入的超越）、gate（玩家过检查门；tone = better / worse / none） ----
        for (const [name, d] of fx.events) {
          if (!style || !p) continue;
          if (name === 'overtake' && !q15) { fx.wing = { t: 0 }; const c0 = Math.cos(p.th), s0 = Math.sin(p.th);
            emit({ x: p.x + c0 * 0.5, y: p.y + s0 * 0.5, z: 0.3, life: 0.5, s0: 1.4, s1: 6.5, r: 1, g: 0.86, b: 0.2, a: 0.95, frame: 3, add: 0.4, vx: c0 * p.v * 0.9, vy: s0 * p.v * 0.9, drag: 1 });
            for (let k = 0; k < 7; k++) { const a = rnd(0, 6.28); emit({ x: p.x + c0 * 0.5, y: p.y + s0 * 0.5, z: 0.6, vx: c0 * p.v * 0.8 + Math.cos(a) * 4, vy: s0 * p.v * 0.8 + Math.sin(a) * 4, vz: rnd(0.5, 2), life: rnd(0.35, 0.6), s0: 0.55, s1: 0.2, r: 1, g: 0.9, b: 0.3, a: 1, frame: 2, drag: 0.97 }); }
            fx.count.overtake++; }
          // Q18 R8.5 (only with snap.r7.r8): the gate flash is a small, dim tick instead of two big yellow halos on the top-down cam
          if (name === 'gate' && d.posts && snap.r7 && snap.r7.r8) { const col = d.tone === 'better' ? [0.35, 1, 0.5] : (d.tone === 'worse' ? [1, 0.55, 0.2] : [0.75, 0.7, 0.45]);
            for (const q of d.posts) emit({ x: q[0], y: q[1], z: 0.6, life: 0.25, s0: 0.4, s1: 1.1, r: col[0], g: col[1], b: col[2], a: 0.35, frame: 3, add: 0.3 });
            fx.count.gate++; continue; }
          if (name === 'gate' && d.posts) { const col = d.tone === 'better' ? [0.35, 1, 0.5] : (d.tone === 'worse' ? [1, 0.55, 0.2] : [1, 0.86, 0.25]);
            for (const q of d.posts) { emit({ x: q[0], y: q[1], z: 0.9, life: 0.38, s0: 1.6, s1: 4.2, r: col[0], g: col[1], b: col[2], a: 0.85, frame: 0, add: 0.75 }); emit({ x: q[0], y: q[1], z: 0.6, life: 0.32, s0: 0.8, s1: 3.2, r: col[0], g: col[1], b: col[2], a: 0.9, frame: 3, add: 0.5 }); }
            fx.count.gate++; }
        }
        fx.events.length = 0;
        // ---- 推进粒子与短划 ----
        for (let i = 0; i < NP; i++) { const q = parts[i]; if (q.age >= q.life) { if (pCol[i * 4 + 3] !== 0) { pCol[i * 4 + 3] = 0; pPos[i * 3 + 2] = -999; } continue; }
          q.age += dt; const f = clamp(q.age / q.life, 0, 1); pPos[i * 3] += q.vx * dt; pPos[i * 3 + 1] += q.vy * dt; pPos[i * 3 + 2] += q.vz * dt; q.vx *= q.drag; q.vy *= q.drag;
          pCol[i * 4] = q.r; pCol[i * 4 + 1] = q.g; pCol[i * 4 + 2] = q.b; pCol[i * 4 + 3] = q.a * (f < q.hold ? 1 : 1 - (f - q.hold) / (1 - q.hold)); pInf[i * 3] = lerp(q.s0, q.s1, 1 - (1 - f) * (1 - f)); }
        pg.attributes.position.needsUpdate = pg.attributes.aCol.needsUpdate = pg.attributes.aInfo.needsUpdate = true;
        for (let i = 0; i < NS; i++) { if (sAge[i] >= sLife[i]) { if (SQ.col[i * 16 + 3] !== 0) for (let j = 0; j < 4; j++) SQ.col[i * 16 + j * 4 + 3] = 0; continue; }
          sAge[i] += dt; const f = clamp(sAge[i] / sLife[i], 0, 1), a = sA[i] * (f < 0.15 ? f / 0.15 : 1 - (f - 0.15) / 0.85); for (let j = 0; j < 4; j++) SQ.col[i * 16 + j * 4 + 3] = a; }
        SQ.g.attributes.position.needsUpdate = SQ.g.attributes.aCol.needsUpdate = SQ.g.attributes.aMisc.needsUpdate = true;
        writeTrails();
      } else fx.events.length = 0;
    };
    return fx;
  }
  M2.fx3d = { create, KINDS, C };
})(typeof globalThis !== 'undefined' ? globalThis : this);
