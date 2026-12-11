/* M2 走线辅助（impl-9）。只是显示：不读不写模拟状态，不进日志、不影响回放。
 * 参考：Forza Motorsport 的动态走线（Dynamic Racing Line：线的颜色按“你现在的车速”提示该加速 / 收油 / 刹车）。
 *
 * 1) 几何 geometry(T)：在赛道中心线每 ds 取一个点，求横向偏移 e_i（限制在 ±(HW − margin)），
 *    最小曲率：每点移到使二阶差分平方和最小的位置（高斯-赛德尔，投影到横向并截断）。长波收敛慢，所以由粗到细分级求解
 *    （间距 8 → 4 → 2 → 1，上一级的结果插值成下一级的初值）。得到外—内—外的走线。只与赛道有关，按赛道缓存。
 * 2) 速度 profile(G, P, o)：用与 sim.js carStepG1 / ai.js 相同的公式：
 *    抓地 μ(v) = grip·轮胎系数·天气 k + downforce_k·天气 d·v²（再乘后轴余量）；弯速 v² = use·g·R / (1 − use·dk·R)；
 *    加速 = min(accel_max·gear, power / v)·转速余量 − drag_k·v² − roll（不超过摩擦圆剩余）；制动 = brake_use·min(brake_max, 摩擦圆剩余) + 阻力。
 *    前向（加速）、后向（制动）两遍，闭环跑两圈收敛。每点记录 phase：0 = 加速段，1 = 在极限上（弯中），2 = 制动段。
 * 3) 着色 shade(L, s, v, i)：按玩家当前车速 v 与到该点的距离 d，算到该点需要的减速度 a = (v² − v_i²) / 2d，
 *    与该点可用制动比 r = a / aB_i：r ≥ hot → 红（现在该刹），warm..hot → 橙黄（准备 / 收油），否则按 phase（弯中黄、其他绿）。
 *    只显示车前 0..ahead 单位，近处与远处淡出；车后不显示。
 */
(function (root) {
  'use strict';
  const M2 = root.M2;
  const RL = M2.RACELINE = Object.freeze({
    ds: 1.0, margin: 1.3, levels: [[8, 3000], [4, 1500], [2, 900], [1, 700]],   // margin：线离路缘的距离（车轮在车身中线两侧 0.3，留出跟踪误差）；[间距, 迭代次数]
    use: 0.93, brake_use: 0.9,           // 走线速度用的抓地 / 制动使用比例（给人的操作留 7–10% 余量）
    ahead: 85, fade_near: 2.5, fade_far: 28, alpha: 0.78,
    warm: 0.45, hot: 0.85,               // 需要的减速度 / 可用制动：≥ warm 开始变黄，≥ hot 全红
    width: 0.34,
    col: { go: [0.22, 0.9, 0.45], lim: [1.0, 0.84, 0.2], brake: [1.0, 0.22, 0.18] },
  });
  const cache = {};

  /* 一级求解：间距 ds，初值 e0(s)，迭代 iters 遍 */
  function solveLevel(T, ds, e0, iters, margin) {
    const rows = T.sampleCenterline(ds);
    if (T.closed && rows.length > 1) { const a = rows[0], b = rows[rows.length - 1]; if (Math.hypot(a[1] - b[1], a[2] - b[2]) < 1e-6) rows.pop(); }
    const n = rows.length, cl = T.closed, lim = T.HW - (margin != null ? margin : RL.margin);
    const s = new Float64Array(n), cx = new Float64Array(n), cy = new Float64Array(n), nx = new Float64Array(n), ny = new Float64Array(n), e = new Float64Array(n);
    for (let i = 0; i < n; i++) { const r = rows[i]; s[i] = r[0]; cx[i] = r[1]; cy[i] = r[2]; nx[i] = -Math.sin(r[3]); ny[i] = Math.cos(r[3]); e[i] = e0 ? e0(r[0]) : 0; }
    const id = i => (cl ? (i + n) % n : Math.max(0, Math.min(n - 1, i)));
    const px = i => cx[i] + e[i] * nx[i], py = i => cy[i] + e[i] * ny[i];
    const fixed = i => !cl && (i < 2 || i > n - 3);
    const clampE = v => Math.max(-lim, Math.min(lim, v));
    for (let it = 0; it < iters; it++) for (let i = 0; i < n; i++) {
      if (fixed(i)) continue; const a2 = id(i - 2), a = id(i - 1), b = id(i + 1), b2 = id(i + 2);
      const mx = (-px(a2) + 4 * px(a) + 4 * px(b) - px(b2)) / 6, my = (-py(a2) + 4 * py(a) + 4 * py(b) - py(b2)) / 6;
      e[i] = clampE((mx - cx[i]) * nx[i] + (my - cy[i]) * ny[i]);
    }
    return { n, s, cx, cy, nx, ny, e, id, px, py };
  }
  /* 线性插值（闭环按周期） */
  function interpOf(T, s, e) {
    const n = s.length;
    return q => {
      if (T.closed) q = ((q % T.TOTAL) + T.TOTAL) % T.TOTAL;
      let lo = 0, hi = n - 1;
      if (q <= s[0] || q >= s[n - 1]) { if (!T.closed) return q <= s[0] ? e[0] : e[n - 1]; const a = s[n - 1], b = s[0] + T.TOTAL, qq = q < s[0] ? q + T.TOTAL : q, k = (qq - a) / Math.max(1e-9, b - a); return e[n - 1] + (e[0] - e[n - 1]) * k; }
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m] <= q) lo = m; else hi = m; }
      const k = (q - s[lo]) / Math.max(1e-9, s[hi] - s[lo]); return e[lo] + (e[hi] - e[lo]) * k;
    };
  }
  /* margin (optional, Q18 R9 only): distance of the line from the road edge; absent = RL.margin and the same cache entry as before */
  function geometry(T, margin) {
    const key = T.id + '|' + T.hash + (margin != null ? '|m' + margin : '');
    if (cache[key]) return cache[key];
    let lv = null;
    for (const [ds, it] of RL.levels) lv = solveLevel(T, ds * RL.ds, lv ? interpOf(T, lv.s, lv.e) : null, it, margin);
    const { n, s, e, id, px, py } = lv, cl = T.closed, lim = T.HW - (margin != null ? margin : RL.margin);
    const x = new Float64Array(n), y = new Float64Array(n), seg = new Float64Array(n), kap = new Float64Array(n);
    for (let i = 0; i < n; i++) { x[i] = px(i); y[i] = py(i); }
    for (let i = 0; i < n; i++) { const b = id(i + 1); seg[i] = (cl || i < n - 1) ? Math.hypot(x[b] - x[i], y[b] - y[i]) : 0; }
    // Menger 曲率，再做 5 点平滑
    const k0 = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      if (!cl && (i === 0 || i === n - 1)) { k0[i] = 0; continue; }
      const a = id(i - 1), b = id(i + 1), ax = x[i] - x[a], ay = y[i] - y[a], bx = x[b] - x[i], by = y[b] - y[i];
      const cr = ax * by - ay * bx, la = Math.hypot(ax, ay), lb = Math.hypot(bx, by), lc = Math.hypot(x[b] - x[a], y[b] - y[a]);
      k0[i] = la * lb * lc > 1e-9 ? 2 * cr / (la * lb * lc) : 0;
    }
    for (let i = 0; i < n; i++) kap[i] = (k0[id(i - 2)] + 2 * k0[id(i - 1)] + 3 * k0[i] + 2 * k0[id(i + 1)] + k0[id(i + 2)]) / 9;
    let len = 0; for (let i = 0; i < n; i++) len += seg[i];
    const G = { key, n, closed: cl, s, x, y, e, seg, kap, len, lim, HW: T.HW, TOTAL: T.TOTAL };
    cache[key] = G;
    return G;
  }

  /* 速度剖面。P = 车辆参数（G1）；o = { wear, k（天气抓地）, d（天气下压）, aqV, aqA（滑水起始速度 / 幅度）, use, brake_use } */
  function profile(G, P, o) {
    o = o || {};
    const n = G.n, use = o.use || RL.use, bu = o.brake_use || RL.brake_use, wk = o.k != null ? o.k : 1, wd = o.d != null ? o.d : 1;
    const tf = M2.tyreFactor ? M2.tyreFactor(o.wear || 0) : 1, rb0 = M2.rearBudget ? M2.rearBudget(P, o.wear || 0) : 1.02, rb = Math.min(1, rb0), dfk = P.diff_k || 1.3;
    const g = P.grip * tf * wk * rb, dk = P.downforce_k * wd * rb, aqV = o.aqV != null ? o.aqV : Infinity, aqA = o.aqA || 0, span = (M2.WEATHER && M2.WEATHER.aq_span) || 4;
    const aq = v => (aqA > 0 && v > aqV ? 1 - aqA * Math.min(1, (v - aqV) / span) : 1);
    const mu = v => (g + dk * v * v) * aq(v);
    const vmax = Math.max(5, (P.v_rev || 21) + 0.5);
    const vlim = new Float64Array(n), aBk = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.abs(G.kap[i]);
      let v = vmax;
      if (k > 1e-4) { const R = 1 / k, den = 1 - use * dk * R; v = den <= 1e-6 ? vmax : Math.min(vmax, Math.sqrt(use * g * R / den));
        if (aqA > 0 && v > aqV) { for (let j = 0; j < 4; j++) { const q = aq(v), d2 = 1 - use * dk * q * R; v = d2 <= 1e-6 ? vmax : Math.min(vmax, Math.max(aqV, Math.sqrt(use * g * q * R / d2))); } } }
      vlim[i] = v;
    }
    const prop = v => { const rev = Math.max(0, Math.min(1, ((P.v_rev || 21) - v) / (P.rev_fade || 1.5))); return Math.min((P.accel_max || 6) * (P.gear || 1), (P.power || 75) / Math.max(v, P.v_eps || 1)) * rev; };
    const left = (v, k) => { const m = mu(v), al = v * v * Math.abs(k); return Math.sqrt(Math.max(0, m * m - al * al)); };
    // 推进：后轴余量 ur = hypot(aLat, diff_k·drive) / (μ·rb) ≤ 1（与 carStepG1 的车尾滑移层一致，超了会甩尾）
    const driveCap = (v, k) => { const m = mu(v) * rb0, al = v * v * Math.abs(k); return Math.sqrt(Math.max(0, m * m - al * al)) / dfk; };
    const drag = v => (P.drag_k || 0) * v * v + (P.roll || 0);
    const vf = new Float64Array(n), vb = new Float64Array(n);
    let i0 = 0; for (let i = 1; i < n; i++) if (vlim[i] < vlim[i0]) i0 = i;
    const nxt = i => (i + 1) % n, prv = i => (i - 1 + n) % n;
    if (G.closed) {
      vf.fill(Infinity); vb.fill(Infinity);
      let v = vlim[i0];
      for (let c = 0, i = i0; c < 2 * n; c++, i = nxt(i)) { v = Math.min(v, vlim[i]); vf[i] = Math.min(vf[i], v); const a = Math.min(prop(v), left(v, G.kap[i]), driveCap(v, G.kap[i])) - drag(v); v = Math.sqrt(Math.max(0.01, v * v + 2 * a * G.seg[i])); }
      v = vlim[i0];
      for (let c = 0, i = i0; c < 2 * n; c++, i = prv(i)) { v = Math.min(v, vlim[i]); vb[i] = Math.min(vb[i], v); const j = prv(i), a = bu * Math.min(P.brake_max || 7, left(v, G.kap[j])) + drag(v); v = Math.sqrt(v * v + 2 * a * G.seg[j]); }
    } else {
      let v = 0.5;
      for (let i = 0; i < n; i++) { v = Math.min(v, vlim[i]); vf[i] = v; const a = Math.min(prop(v), left(v, G.kap[i]), driveCap(v, G.kap[i])) - drag(v); v = Math.sqrt(Math.max(0.01, v * v + 2 * a * G.seg[i])); }
      v = vlim[n - 1];
      for (let i = n - 1; i >= 0; i--) { v = Math.min(v, vlim[i]); vb[i] = v; if (i > 0) { const a = bu * Math.min(P.brake_max || 7, left(v, G.kap[i - 1])) + drag(v); v = Math.sqrt(v * v + 2 * a * G.seg[i - 1]); } }
    }
    const v = new Float64Array(n), ph = new Uint8Array(n);
    let lapT = 0;
    for (let i = 0; i < n; i++) {
      v[i] = Math.min(vf[i], vb[i], vlim[i]);
      ph[i] = vb[i] < Math.min(vf[i], vlim[i]) - 0.05 ? 2 : (vf[i] < Math.min(vb[i], vlim[i]) - 0.05 ? 0 : 1);
      aBk[i] = bu * Math.min(P.brake_max || 7, mu(v[i])) + drag(v[i]);
    }
    for (let i = 0; i < n; i++) { if (!G.closed && i === n - 1) break; const b = G.closed ? nxt(i) : i + 1; lapT += G.seg[i] / Math.max(0.5, (v[i] + v[b]) / 2); }
    return { G, v, ph, vlim, aBk, lapT, g, dk };
  }

  /* 第 i 点的显示颜色与不透明度：sNow / vNow = 玩家沿中心线的位置与车速。返回 [r, g, b, a]（写进 out）。 */
  function shade(L, sNow, vNow, i, out) {
    const G = L.G, C = RL.col;
    let d = G.closed ? ((G.s[i] - sNow) % G.TOTAL + G.TOTAL) % G.TOTAL : G.s[i] - sNow;
    out = out || [0, 0, 0, 0];
    if (d < 0 || d > RL.ahead) { out[0] = out[1] = out[2] = out[3] = 0; return out; }
    const fa = Math.min(1, d / RL.fade_near) * Math.min(1, (RL.ahead - d) / RL.fade_far);
    const vi = L.v[i], need = vNow > vi ? (vNow * vNow - vi * vi) / (2 * Math.max(0.6, d - 0.4)) : 0, r = need / Math.max(1, L.aBk[i]);
    let c = L.ph[i] === 1 ? C.lim : C.go;
    if (r >= RL.hot) c = C.brake;
    else if (r >= RL.warm) { const k = (r - RL.warm) / (RL.hot - RL.warm), a = L.ph[i] === 1 ? C.lim : C.lim; c = [a[0] + (C.brake[0] - a[0]) * k, a[1] + (C.brake[1] - a[1]) * k, a[2] + (C.brake[2] - a[2]) * k]; }
    out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; out[3] = RL.alpha * fa;
    return out;
  }

  /* 便捷入口：按车辆参数与天气修正算出整条走线（app 用）。wx = sim 的 c.wx（可空）。 */
  function forCar(T, P, wear, wx) {
    const G = geometry(T);
    return profile(G, P, { wear, k: wx ? wx.k : 1, d: wx ? wx.d : 1, aqV: wx ? wx.v : Infinity, aqA: wx ? wx.a : 0 });
  }

  // Q15 physical controller. Pure geometry/requests: never edits car position,
  // velocity, resources, surface counts or recovery logic. The caller gates Q15.
  function safety15(c, T, P, d, lv, mem, route, vt, pedal, opt) {
    const clamp = (x,a,b) => Math.max(a,Math.min(b,x));
    const wrap = x => Math.atan2(Math.sin(x),Math.cos(x));
    const bc = M2.CAR_BODY.body_center[0], pr = T.nearest(c.x+bc*Math.cos(c.th),c.y+bc*Math.sin(c.th));
    const s=pr.s, pose=T.poseAt(s), heading=wrap(c.th-pose.th), v=Math.max(0,c.v);
    const half=M2.CAR_BODY.width/2, edge=Math.max(.15,T.HW-half-.16);
    const wx=c.wx, surface=1-(1-M2.SURFACE.grass_grip)*(((c.out||0)-(c.kerb||0))*(P.grass_pen??1)+(c.kerb||0)*(P.kerb_pen??1))/4;
    const grip=(M2.tyreGrip?M2.tyreGrip(c):M2.tyreFactor(c.wear||0)*(c.heatK??1));
    const g=P.grip*grip*(1-(c.dmgG||0))*(wx?wx.k:1)*surface*(c.errK??1);
    const dk=P.downforce_k*(1-M2.DAMAGE.aero_loss*(c.dmgA||0))*(1-M2.DIRTY.loss*(c.dirty??c.draft??0))*(wx?wx.d:1)*(1-M2.BATTLE.sd_df*(c.sdr||0))*(c.errK??1);
    const aq=u=>wx&&wx.a>0&&u>wx.v?1-wx.a*Math.min(1,(u-wx.v)/M2.WEATHER.aq_span):1;
    const mu=Math.max(.1,c.windL3?M2.windPhysics.mu(c,P):(g+dk*v*v)*aq(v));
    const rear=M2.rearBudget(P,c.wear);
    const rb=opt&&opt.q16?Math.min(1,Math.max(.3,(rear-(P.kerb_rear||0)*Math.min(1,(c.kerb||0)/2))*(1-M2.SLIDE.slide_drop*Math.min(1,Math.abs(c.beta||0)/M2.SLIDE.beta_ref)))):Math.min(1,rear), lateral=v*Math.sin(heading);
    // Stop outward motion before the swept body reaches the edge. Including
    // steering build delay is essential; latV alone misses corner transitions.
    const outward=Math.sign(pr.lat||lateral)*lateral;
    // Q18 R9.5 (opt.edgeMuK, R9 only): the sideways stop uses the real friction share instead of 65 % (the 65 % read a
    // car crossing the middle of the road out of T1 / into T4 as heading off the edge and braked it 2 m/s). Absent -> .65.
    const emk=opt&&opt.edgeMuK?opt.edgeMuK:.65;
    const build=Math.min(.3,P.t_build_s*.35), stop=outward>0?outward*build+outward*outward/(2*Math.max(.5,mu*emk)):0;
    const swept=half*Math.abs(Math.cos(heading))+M2.CAR_BODY.length/2*Math.abs(Math.sin(heading));
    const room=T.HW-swept-.18-Math.abs(pr.lat);
    // Q18 R10 (opt.edgeRouteM): an S-bend crossing whose own requested route stays edgeRouteM inside the edge over the stop
    // distance is a planned transition, not a car leaving the road (R9.5 T4: 50 % of the corner on the swept-edge brake).
    let planned=false;
    if(opt&&opt.edgeRouteM&&outward>.2&&Math.abs(pr.lat)<=edge){const sg=Math.sign(pr.lat||lateral),ah=Math.max(2,v*.35);
      let mx=-Infinity;for(let q=1;q<=3;q++){const e=route(s+ah*q/3);if(Number.isFinite(e))mx=Math.max(mx,sg*e);}
      planned=Number.isFinite(mx)&&mx<=edge-opt.edgeRouteM&&Math.abs(pr.lat)+stop*.5<T.HW-swept-.05;}
    const danger=(outward>.2&&stop>room&&!planned) || Math.abs(pr.lat)>edge+.1;
    mem.q15EnvelopeS=danger?.25:Math.max(0,(mem.q15EnvelopeS||0)-M2.TIME.h_s);
    const risk=danger||mem.q15EnvelopeS>0;
    const at=q=>{const e=route(q);return clamp(Number.isFinite(e)?e:0,-edge,edge);};
    const pointCache=opt&&opt.q16?new Map():null;
    const point=q=>{
      if(pointCache&&pointCache.has(q))return pointCache.get(q);
      const p=T.poseAt(q),e=at(q),z={x:p.x-Math.sin(p.th)*e,y:p.y+Math.cos(p.th)*e};
      if(pointCache)pointCache.set(q,z);
      return z;
    };
    // Local short-lived envelope only while the actual direction/width budget
    // is unsafe. Route target is bounded, not physical coordinates.
    const look=risk?clamp(v*.18+1.2,1.8,4):d.look_base+d.look_gain*v;
    const target=Object.assign({},point(s+look));
    if(risk){const p=T.poseAt(s+look),e=clamp(at(s+look),-edge+.4,edge-.4);target.x=p.x-Math.sin(p.th)*e;target.y=p.y+Math.cos(p.th)*e;}
    const ax=target.x-c.x,ay=target.y-c.y,ld=Math.max(.5,Math.hypot(ax,ay));
    let k=2*Math.sin(wrap(Math.atan2(ay,ax)-c.th))/ld;
    let want=Math.atan(P.wheelbase*k)-M2.SLIDE.steer_couple*(c.beta||0);
    const limit=Math.min(P.delta_max_rad,Math.atan(P.wheelbase*mu*.98/Math.max(1,v*v)));
    want=clamp(want,-limit,limit);
    // Predict braking on the SAME projected route, including curvature caused
    // by a lane transition. No blanket reduction of nominal corner grip use.
    const ab=Math.max(.5,lv.brake_use*Math.min(P.brake_max,g*aq(v)));
    const reach=Math.min(80,Math.max(d.plan_max,v*v/(2*ab)+v*.25+4));
    const q16=!!(opt&&opt.q16), nodes=[], termsCache=new Map();
    // Q18 R8.5 (only when the R8 controller supplies opt.brakeRoute): the braking preview reads the curvature of the
    // corridor/corner line WITHOUT the lane-change ramp, so a sideways transition on a straight is not read as a corner.
    // Steering still follows the full requested route. Absent (R8 off / every other caller) -> identical to before.
    const bAt=opt&&opt.brakeRoute?(q=>{const e=opt.brakeRoute(q);return clamp(Number.isFinite(e)?e:0,-edge,edge);}):null;
    const pointB=bAt?(q=>{const p=T.poseAt(q),e=bAt(q);return {x:p.x-Math.sin(p.th)*e,y:p.y+Math.cos(p.th)*e};}):point;
    const cap16=opt&&opt.r7Cap?opt.r7Cap:.98;   // Q18 R7：中计/前摇的车允许请求超过抓地（真实滑移由摩擦圆给出）；缺省 = .98
    const tune17=q16&&opt.q17&&M2.q17Tune?M2.q17Tune.current():null;
    const dfRatio17=u=>tune17&&c.q14Balance?.baseDownforce17!=null?M2.q17Tune.groundDownforce(c.q14Balance.baseDownforce17,u)/Math.max(.00001,P.downforce_k):1;
    const muAt=(u,q)=>{
      if(!c.windL3)return Math.max(.1,(g+dk*dfRatio17(u)*u*u)*aq(u));
      // Geometry, surface, tyre, aero and wind susceptibility are constant
      // during this decision. Cache once per point, preserving exactly the
      // original 32-step speed-dependent solver and multiplication order.
      let t=termsCache.get(q);
      if(!t){t=M2.windPhysics.terms(c,P,T.norm(q));termsCache.set(q,t);}
      const dd=tune17?t.df*dfRatio17(u)*(1-(t.field?.dfLoss||0))-(t.field?.loadK||0):t.dk;
      return Math.max(.1,Math.max(M2.WIND_L3.mu_floor,(t.g+dd*u*u)*t.aq(u)*t.errK));
    };
    const solve16=(kap,use,q)=>{
      if(kap<.0001)return Infinity;
      // Solve the same speed-dependent tyre/downforce/aquaplaning equation
      // as G1. Include rear tread/kerb/slide budget, not nominal tyre labels.
      let lo=0,hi=Math.max(64,P.v_rev+10);
      if(hi*hi*kap<=use*rb*muAt(hi,q))return Infinity;
      if(tune17&&!(wx&&wx.a>0)){
        const t=c.windL3?termsCache.get(q):null,err=t?t.errK:1;
        const gg=(t?t.g:g)*err;
        const dd=(t?t.df*dfRatio17(15)*(1-(t.field?.dfLoss||0))-(t.field?.loadK||0):dk*dfRatio17(15))*err;
        const den=kap-use*rb*dd,u=den>0?Math.sqrt(use*rb*gg/den):Infinity;
        // In the flat 11..19 band the exact Q17 equation is again affine.
        // Verify against the actual force, otherwise use bounded bisection.
        if(u>=11&&u<=19){const candidate=Math.max(0,u-1e-9);if(candidate*candidate*kap<=use*rb*muAt(candidate,q))return candidate;}
      }
      if(!tune17&&!(wx&&wx.a>0)){
        const t=c.windL3?termsCache.get(q):null, err=t?t.errK:1;
        const gg=(t?t.g:g)*err, dd=(t?t.dk:dk)*err, floor=c.windL3?Math.max(.1,M2.WIND_L3.mu_floor):.1;
        const den=kap-use*rb*dd;
        if(gg>=floor&&den>0){
          // Dry mu(v)=g+dk*v² is affine in v², including cached crosswind.
          // Quantise DOWN to the original 32-bisection grid. Verify the two
          // neighbouring cells with the original force equation, so roundoff
          // never increases the accepted safety budget or changes F10 output.
          const cell=hi/4294967296;
          lo=Math.floor(Math.sqrt(use*rb*gg/den)/cell)*cell;
          while(lo>0&&lo*lo*kap>use*rb*muAt(lo,q))lo-=cell;
          while((lo+cell)*(lo+cell)*kap<=use*rb*muAt(lo+cell,q))lo+=cell;
          return lo;
        }
      }
      for(let j=0;j<(tune17?20:32);j++){const u=(lo+hi)/2;if(u*u*kap<=use*rb*muAt(u,q))lo=u;else hi=u;}
      return lo;
    };
    if(q16)vt=Infinity;
    // Q18 R9 (only when opt.kapSmoothM is supplied): the braking preview reads a curvature averaged over a kapSmoothM window,
    // so a one-metre curvature step where a straight meets an arc is not read as an instant corner (no twitchy heavy brake).
    const kS=q16&&opt.kapSmoothM?Math.max(1,Math.round(opt.kapSmoothM/2)):0;
    let kRaw=null;
    if(kS){   // one pass: each route point once, raw curvature per metre, then a (2kS+1)-point running mean
      const j0=-kS-1,m=Math.floor(reach)+2*kS+3,px=new Float64Array(m),py=new Float64Array(m);
      for(let i=0;i<m;i++){const p=pointB(s+j0+i);px[i]=p.x;py[i]=p.y;}
      kRaw=new Float64Array(m);
      for(let i=1;i<m-1;i++){const ux=px[i]-px[i-1],uy=py[i]-py[i-1],vx=px[i+1]-px[i],vy=py[i+1]-py[i];
        const den=Math.hypot(ux,uy)*Math.hypot(vx,vy)*Math.hypot(px[i+1]-px[i-1],py[i+1]-py[i-1]);kRaw[i]=den>1e-7?Math.abs(2*(ux*vy-uy*vx)/den):0;}
      kRaw.j0=j0;
    }
    for(let ds=0;ds<=reach;ds+=1){
      const a=pointB(s+ds-1),b=pointB(s+ds),z=pointB(s+ds+1);
      const ux=b.x-a.x,uy=b.y-a.y,vx=z.x-b.x,vy=z.y-b.y;
      const den=Math.hypot(ux,uy)*Math.hypot(vx,vy)*Math.hypot(z.x-a.x,z.y-a.y);
      let kap=den>1e-7?Math.abs(2*(ux*vy-uy*vx)/den):0;
      if(kS){let sum=0;const c0=ds-kRaw.j0;for(let i=c0-kS;i<=c0+kS;i++)sum+=kRaw[i];kap=sum/(2*kS+1);}
      if(q16){
        const kq=opt.kapK?kap*opt.kapK:kap, safe=solve16(kq,cap16,s+ds), requested=solve16(kq,clamp(lv.grip_use,.4,cap16),s+ds);   // Q18 R12.1 kapK (AI only, absent elsewhere)
        // A pace/old offline target may invite a lift, but may not manufacture
        // symbolic braking below 95% of the true same-route safe speed.
        nodes.push({ds,kap,safe,cap:Math.max(requested,.95*safe),step:Math.hypot(vx,vy)});
        continue;
      }
      if(kap<.0001)continue;
      const R=1/kap,use=lv.grip_use;
      let vc=M2.ai.cornerSpeed(R,g*rb,dk*rb,use);
      if(wx&&wx.a>0&&vc>wx.v){const f=aq(Math.min(vc,wx.v+2*M2.WEATHER.aq_span));vc=M2.ai.cornerSpeed(R,g*rb*f,dk*rb*f,use);}
      if(c.windL3)vc=M2.windPhysics.corner(R,c,P,use,rb,T.norm(s+ds));
      vt=Math.min(vt,Math.sqrt(vc*vc+2*ab*Math.max(0,ds-d.brake_margin-v*.12)));
    }
    let diag16=null,tv17;
    if(q16){
      let allowed=Infinity, limiter=null;
      for(let i=nodes.length-1;i>=0;i--){
        const n=nodes[i];
        if(n.cap<allowed){allowed=n.cap;limiter=n;}
        n.envelope=allowed;
        if(i>0&&Number.isFinite(allowed)){
          const prev=nodes[i-1], m=muAt(allowed,s+prev.ds), lateral=allowed*allowed*prev.kap;
          const residual=Math.sqrt(Math.max(0,m*m-lateral*lateral))*.94;
          const decel=lv.brake_use*Math.min(P.brake_max,residual);
          // Physical route distance, not centreline radius plus a blanket
          // repeated current-corner braking margin. Keep steering force free.
          allowed=Math.sqrt(allowed*allowed+2*decel*prev.step);
        }
      }
      const preview=Math.min(nodes.length-1,Math.max(0,Math.ceil(v*(tune17?tune17.brakePreviewS:.12))));
      const routeVt=nodes[preview].envelope, safe=nodes[0].safe;
      vt=Math.min(routeVt,opt.externalVt);
      const external=Number.isFinite(opt.externalVt)&&opt.externalVt<routeVt;
      const tighter=limiter&&limiter.ds>0&&limiter.safe<safe*.98;
      const below95=Number.isFinite(safe)&&v<safe*.95;
      if(v>vt+d.hyst&&(!below95||external||tighter||risk))pedal='brake';
      else pedal=v<vt-.12?'throttle':'coast';
      const unstable=c.slip>d.slip_lift||(c.ur||0)>d.ur_lift||Math.abs(c.beta||0)>d.beta_lift;
      if(pedal==='throttle'&&unstable)pedal='coast';
      if(tune17){
        // A short real braking-release dwell removes one-tick pedal chatter;
        // it never suppresses traffic/edge/SC braking or requests extra grip.
        if(pedal==='brake')mem.q17BrakeReleaseS=tune17.brakeReleaseS;
        else if((mem.q17BrakeReleaseS||0)>0&&v>vt-.08&&!below95)pedal='brake';
        mem.q17BrakeReleaseS=Math.max(0,(mem.q17BrakeReleaseS||0)-M2.TIME.h_s);
        // Hold medium-corner speed with native fractional propulsion rather
        // than alternating full throttle/coast. Electrical work stays paid
        // through G1's existing tv and Q16 useful-delivery accounting.
        if(pedal==='throttle'&&!unstable&&!risk&&!external&&nodes[0].kap>.004&&v>6&&Number.isFinite(vt)&&vt-v<.8){
          const rev=clamp((P.v_rev-v)/P.rev_fade,0,1);
          const power=P.power*(M2.ENERGY?M2.ENERGY.power_k:1)+(c.en?.dW||0);
          const drive=Math.min(P.accel_max*P.gear+(c.en?.dA||0),power/Math.max(v,P.v_eps))*rev;
          const drag=P.drag_k*v*v+P.roll;
          const requested=drag+Math.max(tune17.throttleHeadroom,(vt-v)*1.8);
          tv17=clamp((requested+P.decel_coast)/Math.max(.1,drive+P.decel_coast),.12,1);
        }
      }
      diag16={model:'q16-same-route-friction-v1',legacyVt:opt.legacyVt,legacyPedal:opt.legacyPedal,externalVt:opt.externalVt,
        routeVt,routeCurvature:nodes[0].kap,rearBudget:rb,safeGripUse:.98,safeSpeed:safe,safeRatio:Number.isFinite(safe)?v/safe:null,below95,previewM:preview,limiterM:limiter?limiter.ds:null,
        limiterSafeSpeed:limiter?limiter.safe:null,reason:pedal==='brake'?(risk?'swept_edge':external?'traffic_or_control_cap':tighter?'tighter_route_preview':'same_route_limit'):unstable?'tyre_stability_lift':pedal==='throttle'?'grip_headroom':'limit_lift'};
    }
    if(!q16&&v>vt+d.hyst)pedal='brake';
    if(risk&&v>4)pedal='brake';
    if(risk&&v<3&&!c.spin)pedal='throttle';
    const r=Math.sign(want), rate=P.delta_max_rad/P.t_build_s;
    // Native full braking may consume all mu, leaving ZERO steering. Reserve
    // the requested lateral load and spend only the remaining force on brake.
    const effective=Math.max(Math.abs(Math.tan(c.delta+M2.SLIDE.steer_couple*(c.beta||0))),Math.abs(Math.tan(want+M2.SLIDE.steer_couple*(c.beta||0))));
    const latNeed=Math.min(mu*.96,v*v*effective/P.wheelbase);
    const brakeForce=Math.sqrt(Math.max(0,mu*mu-latNeed*latNeed))*.94;
    const bv=pedal==='brake'?clamp(brakeForce/P.brake_max,0,1):undefined;
    mem.q15Safety={s,lat:pr.lat,heading,room,stop,risk,vt,want,mu,latNeed,brakeForce};
    if(q16){if(risk&&v>4)diag16.reason='swept_edge';mem.q16Control=Object.assign(diag16,{pedal,bv:bv??0,tv:pedal==='throttle'?(tv17??1):0,mu,latNeed,brakeForce});}
    mem.r=r;
    return Object.assign({r,pedal,vt,sa:{cap:Math.abs(want),rin:rate,rout:rate},tc:true,bv,q12Recover:risk},tv17!=null?{tv:tv17}:{},q16?{q16:true}:{});
  }

  M2.q15Safety=Object.freeze({control:safety15});
  M2.raceline = { geometry, profile, shade, forCar, RL };
})(typeof globalThis !== 'undefined' ? globalThis : this);
