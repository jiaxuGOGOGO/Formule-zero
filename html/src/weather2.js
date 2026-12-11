/* M2 impl-10 天气 v2：赌天气（spec.weather = 'gamble'）。纯数学，不依赖 DOM / three.js，Node 与浏览器同一份。
 *
 * 模型（规则与调参见 config.js M2.WEATHER2 与 docs/设计_impl-10.md）：
 *   - 潜变量 Z(t)：均值回归的光滑高斯过程（Matérn-3/2：状态 = 水平 Y 与变化率 V，均值 mu、相关半衰时间 theta、稳态方差 1），按种子确定地生成（按需向后延长，与查询顺序无关）。
 *     光滑很重要：雨云是慢慢压过来、慢慢散开的（OU 是布朗运动式的抖动，雨强会几秒钟里乱跳）。
 *     “雨云强度” R_tgt = clamp((Z − z0) / span, 0, 1)：Z 连续变化，所以雨只能从小雨慢慢加到中雨 / 大雨，也只能慢慢回落。
 *   - 路面上的雨强 R(t) = R_tgt(t − tau_r)：雨云要 tau_r 秒才飘到赛道上空（锋面不是瞬间过境）。预报方看得到雷达（现在的 Z），所以已经在路上的雨是确定的。
 *   - 积水 W（线外）与走线积水 Wl：下雨时按平衡积水 weq(R) 以 tau_fill 上涨；雨小了 / 停了以后，要先过 lag 秒的“积水排走前的延迟”才开始退，
 *     退得快慢乘 dry_k（种子抽签 0.6–1.5）、积水越少退得越慢（湿印子拖尾）；走线先干（line_k 倍）。
 *   - 预报：只给概率。预报方在 t0 看得到“现在的 Z 与它的变化趋势”（雷达：云在加强还是在散）和这一天的 mu、theta，所以未来 tm 的 Z 的条件分布是正态（Matérn-3/2 的闭式）：
 *     x = λ·lead，均值 mu + e^{−x}[(1 + x)(Z0 − mu) + lead·V0]，方差 1 − e^{−2x}[(1 + x)² + x²]。降雨 / 中雨以上 / 大雨的概率就是这个正态落在对应阈值之上的概率——
 *     按构造校准（说 40% 的窗口长期有 40% 真的下），越近越准（ρ → 1 时概率收敛到 0 或 1），很远时回到这一天的“气候概率”。 */
(function (root) {
  'use strict';
  const M2 = root.M2, X = M2.WEATHER2, WX = M2.WEATHER;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (r, u) => r[0] + (r[1] - r[0]) * u;

  /* ---- 正态分布 ---- */
  function erfc(x) {   // Numerical Recipes erfcc，|误差| < 1.2e-7
    const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
    const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
    return x >= 0 ? r : 2 - r;
  }
  const Phi = x => 0.5 * erfc(-x / Math.SQRT2);
  const NQ = 15, QZ = [];   // 标准正态的 NQ 个等概率分位点（求期望用）
  for (let i = 0; i < NQ; i++) { const p = (i + 0.5) / NQ; let lo = -8, hi = 8; for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (Phi(m) < p) lo = m; else hi = m; } QZ.push((lo + hi) / 2); }
  function gauss(rng) { const u1 = Math.max(1e-12, rng()), u2 = rng(); return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); }

  /* ---- 雨强 / 积水 的换算 ---- */
  const rOf = z => clamp((z - X.z0) / X.span, 0, 1);                       // 雨云强度（0..1）
  const zOf = r => X.z0 + r * X.span;                                        // 反函数：某雨强对应的 Z 阈值
  function weq(r) {                                                          // 雨强 → 平衡积水（分段线性）
    const P = X.weq; if (r <= 0) return 0;
    for (let i = 1; i < P.length; i++) if (r <= P[i][0]) return P[i - 1][1] + (P[i][1] - P[i - 1][1]) * (r - P[i - 1][0]) / (P[i][0] - P[i - 1][0]);
    return P[P.length - 1][1];
  }
  /* 雨强档：0 无 / 1 小雨 / 2 中雨 / 3 大雨。hyst：已经在这一档时，掉出去要多掉 hyst 才算（防止在阈值上来回跳） */
  function levelOf(r, cur, hyst) {
    const L = X.lv, h = hyst || 0, c = cur || 0;
    const t = [0, L.rain, L.med, L.heavy];
    let lv = 0; for (let i = 1; i < 4; i++) if (r >= t[i] - (c >= i ? h : 0)) lv = i;
    return lv;
  }
  const LEVEL_NAME = ['无雨', '小雨', '中雨', '大雨'];
  /* 各档该穿什么：小雨偏干 / 半雨，中雨半雨，大雨全雨 */
  const LEVEL_TYRE = ['dry', 'I', 'I', 'W'];

  /* ---- 计划（确定：只由 seed 与 laps 决定；按需延长） ---- */
  function plan(seed, laps, ramp) {   // impl-13 P2：ramp = spec.wx_ramp
    const rng = M2.mulberry(((seed || 1) * 2246822519 + 7919) >>> 0);
    const u = []; for (let i = 0; i < 8; i++) u.push(rng());
    const pl = { kind: 'gamble', req: 'gamble', v2: true, laps: laps || 6, W0: 0, segs: [], now: 0,
      mu: lerp(X.mu, u[0]), theta: lerp(X.theta, u[1]), tauR: lerp(X.tau_r, u[2]), tauF: lerp(X.tau_fill, u[3]), dryK: lerp(X.dry_k, u[4]), lag: lerp(X.lag, u[5]),
      rng, Zg: [], n: 0, R: 0, W: 0, Wl: 0, age: 0, ageL: 0, tab: { Z: [], V: [], R: [], W: [], Wl: [] } };
    if (ramp) { const R = M2.WX13; pl.ramp = { rate: R.w_end / (WX.lap_nom_s * lerp(R.drizzle_laps, u[6])) }; }   // impl-13 P2 雨先小后大：积水低于 w_end 时涨速不超过 rate（u[6] 本来没用，不多抽随机数）
    pl.lam = X.corr_k / pl.theta; pl.Vg = [];   // Matérn-3/2：精确离散化（转移矩阵 Φ 与噪声的 Cholesky 因子，dt 固定所以只算一次）
    { const l = pl.lam, d = X.dt, e = Math.exp(-l * d); pl.Phi = [e * (1 + l * d), e * d, -e * l * l * d, e * (1 - l * d)];
      const P = pl.Phi, S = [1, l * l], q11 = 1 - (P[0] * P[0] * S[0] + P[1] * P[1] * S[1]), q12 = -(P[0] * P[2] * S[0] + P[1] * P[3] * S[1]), q22 = S[1] - (P[2] * P[2] * S[0] + P[3] * P[3] * S[1]);
      const c11 = Math.sqrt(Math.max(1e-12, q11)), c21 = q12 / c11; pl.Ch = [c11, c21, Math.sqrt(Math.max(1e-12, q22 - c21 * c21))]; }
    pl.Zg.push(pl.mu + gauss(rng)); pl.Vg.push(pl.lam * gauss(rng));
    pl.R = rOf(pl.Zg[0]); pl.W = pl.Wl = weq(pl.R) * 0.8;   // 历史开始时已经下了一会儿
    pushRow(pl, -X.pre_s);
    extend(pl, 2);
    const w0 = at(pl, 0); pl.W0 = w0.W; pl.Wl0 = w0.Wl;
    return pl;
  }
  /* 潜变量与它的变化率 [Z, V]（格点间三次 Hermite 插值，C1 光滑；需要时延长格点；格点按序生成，所以与查询顺序无关） */
  function zvAt(pl, t) {
    const x = (t + X.pre_s) / X.dt, j = Math.max(0, Math.floor(x));
    while (pl.Zg.length <= j + 1) {
      const P = pl.Phi, C = pl.Ch, n = pl.Zg.length - 1, y = pl.Zg[n] - pl.mu, v = pl.Vg[n], g1 = gauss(pl.rng), g2 = gauss(pl.rng);
      pl.Zg.push(pl.mu + P[0] * y + P[1] * v + C[0] * g1); pl.Vg.push(P[2] * y + P[3] * v + C[1] * g1 + C[2] * g2);
    }
    const f = Math.max(0, x - j), h = X.dt, z0 = pl.Zg[j], z1 = pl.Zg[j + 1], v0 = pl.Vg[j], v1 = pl.Vg[j + 1], f2 = f * f, f3 = f2 * f;
    const z = (2 * f3 - 3 * f2 + 1) * z0 + (f3 - 2 * f2 + f) * h * v0 + (-2 * f3 + 3 * f2) * z1 + (f3 - f2) * h * v1;
    const dz = ((6 * f2 - 6 * f) * z0 + (3 * f2 - 4 * f + 1) * h * v0 + (-6 * f2 + 6 * f) * z1 + (3 * f2 - 2 * f) * h * v1) / h;
    return [z, dz];
  }
  const zAt = (pl, t) => zvAt(pl, t)[0];
  function pushRow(pl, t) { const zv = zvAt(pl, t); pl.tab.Z.push(zv[0]); pl.tab.V.push(zv[1]); pl.tab.R.push(pl.R); pl.tab.W.push(pl.W); pl.tab.Wl.push(pl.Wl); }
  function extend(pl, tEnd) {
    const dt = X.step, RW = pl.ramp ? M2.WX13.w_end : 0;
    while (-X.pre_s + (pl.tab.R.length - 1) * dt < tEnd) {
      const t = -X.pre_s + pl.tab.R.length * dt;
      pl.R = rOf(zAt(pl, t - pl.tauR));
      const eq = pl.zg == null ? weq(pl.R) : weq(pl.R) * pl.zg, kf = 1 - Math.exp(-dt / pl.tauF);   // pl.zg：impl-12 雨区增益（全场计划没有这个字段 → 与 impl-11 逐位相同）
      if (eq > pl.W) { let dW = (eq - pl.W) * kf; if (pl.ramp && pl.W < RW) dW = Math.min(dW, pl.ramp.rate * dt); pl.W += dW; pl.age = 0; }
      else if (pl.W > eq) { pl.age += dt; pl.W = Math.max(eq, pl.W - drain(pl, pl.W, pl.age, 1) * dt); }
      if (eq > pl.Wl) { let dL = (eq - pl.Wl) * kf; if (pl.ramp && pl.Wl < RW) dL = Math.min(dL, pl.ramp.rate * dt); pl.Wl += dL; pl.ageL = 0; }
      else if (pl.Wl > eq) { pl.ageL += dt; pl.Wl = Math.max(eq, pl.Wl - drain(pl, pl.Wl, pl.ageL, X.line_k) * dt); }
      if (pl.Wl > pl.W) pl.Wl = pl.W;
      pushRow(pl, t);
    }
  }
  /* 退水速率（1/秒）：先有 lag 秒的延迟（积水排走前路面还是一片水），之后按种子的 dry_k 退；积水越少退得越慢（拖尾） */
  function drain(pl, w, age, kLine) {
    const g = clamp(age / pl.lag, 0, 1), s = g * g * (3 - 2 * g), tail = X.tail + (1 - X.tail) * Math.min(1, w / X.tail_w);
    return pl.dryK * kLine / WX.dry_s * (X.lag_floor + (1 - X.lag_floor) * s) * tail;
  }
  /* 比赛时间 t 的真实天气：{ W, Wl, rain（落到路面的雨强，< rain_min 记 0）, R, Z, lvl（无滞回的档）}。t < −pre_s 取起点。 */
  function at(pl, t) {
    t = Math.max(-X.pre_s, t || 0); extend(pl, t + 2 * X.step);
    const x = (t + X.pre_s) / X.step, i = Math.floor(x), f = x - i, T = pl.tab, L = (a, k) => a[i] + (a[i + 1] - a[i]) * f;
    const R = L(T.R, 0);
    return { W: L(T.W), Wl: L(T.Wl), rain: R < X.rain_min ? 0 : R, R, Z: L(T.Z), V: L(T.V), lvl: levelOf(R, 0, 0) };
  }

  /* ---- 预报（只给概率） ---- */
  /* 一个未来时刻的概率：lead 秒后，已知现在的 Z0 与变化率 V0。返回 { p_rain, p_med, p_heavy, m, sd, eq（平衡积水的期望） } */
  function pAt(pl, Z0, V0, lead) {
    const ld = Math.max(0, lead), x = pl.lam * ld, e = Math.exp(-x), m = pl.mu + e * ((1 + x) * (Z0 - pl.mu) + ld * (V0 || 0)), sd = Math.sqrt(Math.max(1e-10, 1 - e * e * ((1 + x) * (1 + x) + x * x)));
    const L = X.lv, up = r => 1 - Phi((zOf(r) - m) / sd);
    let eq = 0; for (let i = 0; i < NQ; i++) eq += weq(rOf(m + sd * QZ[i])); eq /= NQ;
    return { p_rain: up(L.rain), p_med: up(L.med), p_heavy: up(L.heavy), m, sd, eq };
  }
  /* 往后 n 圈、每圈一个窗口（中点）的预报，从比赛时间 t0 的这一圈开始数（lap0 = 第一个窗口的圈序号）。
   * 预报方站在“现在” now（缺省 pl.now，由比赛每个网格点更新；赛前 0）：只用现在的 Z 与这一天的 mu、theta——看不到未来。
   * 返回 [{ lap, t, t0, lead, p_rain, p_med, p_heavy, p_up（雨下起来的话是大雨的概率）, W, Wl（期望积水，AI / 工程师用）, rain（= p_rain，兼容旧显示）}] */
  function outlook(pl, t0, lap0, n, now) {
    const nowT = now != null ? now : (pl.now != null ? pl.now : (t0 || 0)), cur = at(pl, nowT), Z0 = cur.Z, V0 = cur.V, L = WX.lap_nom_s * (1 + 0.35 * cur.Wl), out = [];
    let t = t0 || 0;
    for (let i = 0; i < n; i++) {
      const tm = t + L / 2, lead = tm - nowT, lz = lead - pl.tauR;   // lz：雨云“出发”的那一刻离现在还有多久；≤ 0 说明云已经在路上，雨量是确定的
      const p = lz > 0 ? pAt(pl, Z0, V0, lz) : (() => { const z = zAt(pl, tm - pl.tauR), L2 = X.lv, h = r => (rOf(z) >= r - 1e-9 && rOf(z) > 0 ? 1 : 0); return { p_rain: h(L2.rain), p_med: h(L2.med), p_heavy: h(L2.heavy), eq: weq(rOf(z)) }; })();
      const ex = (w, tdry) => { const e = p.eq, r = e + (w - e) * Math.exp(-Math.max(0, lead) / (w > e ? tdry : X.fc_fill_s)); return pl.ramp && w < M2.WX13.w_end && e > w ? Math.min(r, w + pl.ramp.rate * Math.max(0, lead)) : r; };   // impl-13 P2：毛毛雨阶段积水涨得慢，期望积水同步限速   // 期望积水：从现在的积水向“这场雨的平衡积水”靠拢（涨快、退慢）
      out.push({ lap: lap0 + i, t: tm, t0: t, t1: t + L, lead, p_rain: p.p_rain, p_med: p.p_med, p_heavy: p.p_heavy, p_up: p.p_rain > 1e-6 ? Math.min(1, p.p_heavy / p.p_rain) : 0,
                 W: clamp(ex(cur.W, X.fc_dry_s), 0, 1), Wl: clamp(ex(cur.Wl, X.fc_dry_s / X.line_k), 0, 1), rain: p.p_rain });
      t += L;
    }
    return out;
  }
  /* 一句话：天气“日子”的性质（赛前车库用）：按 mu、theta 的位置说，不剧透 Z */
  function dayText(pl) {
    const wet = pl.mu > 0.55 ? '潮湿' : (pl.mu < -0.35 ? '干燥' : '阴沉'), ch = pl.theta < 70 ? '变化快' : (pl.theta > 100 ? '变化慢' : '变化中等');
    return wet + '、' + ch;
  }

  /* impl-12 P3 雨分 3 区：从全场计划派生出某一区的计划。潜变量（Zg / Vg / 随机数流）按引用共享——同一块云，与查询顺序无关；
   * 云晚到 d 秒（tauR + d）、灌水时间常数 × fillK（上涨更快）、平衡积水 × gain（0 = 这一区不下雨）；积水、退水计时、表各自独立。 */
  function zoneClone(pl, d, fillK, gain) {
    const z = Object.create(pl);
    z.tauR = pl.tauR + d; z.tauF = pl.tauF * fillK; z.zg = gain; z.now = 0;
    z.R = rOf(pl.Zg[0]); z.W = z.Wl = weq(z.R) * 0.8 * gain; z.age = 0; z.ageL = 0;
    z.tab = { Z: [], V: [], R: [], W: [], Wl: [] };
    pushRow(z, -X.pre_s); extend(z, 2);
    const w0 = at(z, 0); z.W0 = w0.W; z.Wl0 = w0.Wl;
    return z;
  }

  M2.wx2 = { plan, at, outlook, pAt, zvAt, extend, levelOf, rOf, zOf, weq, Phi, LEVEL_NAME, LEVEL_TYRE, dayText, gauss, zoneClone };

  /* ================= impl-12 P3 雨分 3 区（M2.wxz；纯数学，缺省不用；规则与常量见 config.js M2.WXZ12） =================
   * 做法：全场天气计划不动。分区时给计划挂一个 pl.zn：三个区各自的天气 = 全场天气“晚 d 秒到、变湿更快、可能根本不下”的版本。
   *   v1（阵雨 / 雨战 / 雨后转干）：区 z 的积水 = weatherAt(计划, t − d_z, 上涨时间 × rise_k)（闭式，与全场同一套分段线性公式）；
   *   v2（赌天气）：区 z 有自己的计划副本（zoneClone），云晚到 d_z、灌水更快；
   *   不下雨的区（小阵雨只淋 1–2 区）：积水恒为 0。
   * 全场天气（weatherAt / weatherForecast 在有 pl.zn 时返回的值）= 各区按长度加权平均——AI 选胎、预报、HUD 都用它，所以“湿 1 个区干胎更快、
   * 湿 2 个区半雨胎更快、全湿全雨胎最快”是从各区抓地按长度加权自然出来的，不是另写的规则。 */
  const norm = (T, s) => ((s % T) + T) % T, clamp01 = x => Math.max(0, Math.min(1, x));
  /* 切点：弯与弯之间的直道（基元）中点里，最靠近整圈 1/3 与 2/3 的两个。起终点线所在的那段直道和最后一段不当候选（1 区要包含主直道）。 */
  function bounds(T) {
    const TOT = T.TOTAL, mids = [];
    T.prims.forEach((p, i) => { if (p.kind === 'A' || p.length < 15 || p.s0 < 1e-6 || i === T.prims.length - 1) return; mids.push(p.s0 + p.length / 2); });
    if (mids.length < 2) return [TOT / 3, 2 * TOT / 3];
    const near = (x, from) => { let b = null; for (const m of mids) if (m > from && (b == null || Math.abs(m - x) < Math.abs(b - x))) b = m; return b; };
    const b1 = near(TOT / 3, 0), b2 = near(2 * TOT / 3, b1);
    return b2 == null ? [TOT / 3, 2 * TOT / 3] : [b1, b2];
  }
  const zoneOf = (Z, s) => { const x = norm(Z.T, s); return x < Z.b[0] ? 0 : (x < Z.b[1] ? 1 : 2); };
  /* 挂分区：seed 决定雨到各区的顺序与间隔、哪几个区会下；tune 里的 wz_gap（间隔倍数）wz_rise（变湿时间倍数）wz_spread（判覆盖时雨强的倍数）可改，改了重新挂（同一个种子，从头重算）。 */
  function attach(pl, T, seed, tune) {
    const C = M2.WXZ12, tn = tune || {}, TOT = T.TOTAL, b = bounds(T), rng = M2.mulberry(((seed || 1) * 2654435761 + 83) >>> 0);
    const u = [rng(), rng(), rng(), rng(), rng()], ord = [0, 1, 2];   // u[4]：v1 阵雨覆盖抽签（前 4 个数与原来相同，顺序 / 间隔不变）
    { const j = Math.floor(u[0] * 3), t = ord[2]; ord[2] = ord[j]; ord[j] = t; } { const j = Math.floor(u[1] * 2), t = ord[1]; ord[1] = ord[j]; ord[j] = t; }
    const gk = tn.wz_gap != null ? tn.wz_gap : 1, rk = C.rise_k * (tn.wz_rise != null ? tn.wz_rise : 1), sp = tn.wz_spread != null ? tn.wz_spread : 1;
    const g1 = (C.gap_s[0] + (C.gap_s[1] - C.gap_s[0]) * u[2]) * gk, g2 = (C.gap_s[0] + (C.gap_s[1] - C.gap_s[0]) * u[3]) * gk, dr = [0, g1, g1 + g2], d = [0, 0, 0];
    ord.forEach((z, r) => { d[z] = dr[r]; });
    const wetStart = (pl.W0 || 0) >= C.wet_start || (!!pl.v2 && at(pl, 0).rain > 0); let ncov = 3, peak = null, uP = null;   // 开局积水已湿，或赌天气开局雨已经在下（毛毛雨）：三区同时湿，没有“推过来”的过程
    if (!wetStart) {
      if (pl.v2) { peak = 0; const end = C.part_win * (pl.laps || 6) * WX.lap_nom_s; for (let t = 0; t <= end; t += 5) peak = Math.max(peak, at(pl, t).R); ncov = peak * sp < C.part_v2[0] ? 1 : (peak * sp < C.part_v2[1] ? 2 : 3); }
      else if (pl.kind === 'shower' && pl.segs.length) {   // v1：覆盖 = 雨强与一个单独的随机数各占一半的分数（雨越大越容易扩开，但说不准；预报只知道雨强）
        peak = pl.segs[pl.mi || 0][2]; uP = clamp01((peak - C.sh_r[0]) / C.sh_r[1]); const sc = (C.cov_mix * uP + (1 - C.cov_mix) * u[4]) * sp; ncov = sc < C.part_v1[0] ? 1 : (sc < C.part_v1[1] ? 2 : 3); }
    }
    const cov = [0, 0, 0]; for (let r = 0; r < ncov; r++) cov[ord[r]] = 1;
    const cap = !pl.v2 && !wetStart && ncov < 3 ? C.cap_v1[ncov - 1] : 1;   // v1 部分覆盖的阵雨：区内积水上限（见 config.js WXZ12）
    const Z = { n: 3, T: TOT, b, f: [b[0] / TOT, (b[1] - b[0]) / TOT, (TOT - b[1]) / TOT], ord, d, dr, cov, ncov, wetStart, peak, uP, rk, gk, sp, cap, force: C.force, zp: null, zpF: null, capAll: null, capT: null, now: null, t1: null };
    /* 雨扩开 = 雨云在长大（v1 干开局阵雨）：雨在第 1 个区时所有区积水上限 cap_v1[0]；第 2 个区积水涨到 wet_thr（算“湿”）的那一刻放到 cap_v1[1]；第 3 个区湿的那一刻放开。
     * capAll = 假设三个区都会下时的完整放开表（预报用）；本场实际 capT = 前 ncov 项（只淋 1 区 = 一直 0.30，与只设上限的做法逐位相同） */
    if (!pl.v2 && !wetStart && pl.kind === 'shower' && pl.segs.length) { Z.capAll = [0, 1, 2].map(r => [pl.segs[pl.mi || 0][0] + dr[r] + (r ? (C.wet_thr - (pl.ramp ? M2.WX13.w_end : 0)) * WX.up_s * rk / pl.segs[pl.mi || 0][2] : 0), r < 2 ? C.cap_v1[r] : 1]); Z.capT = Z.capAll.slice(0, ncov); }   // impl-13 P2：毛毛雨已经把积水带到 w_end，涨到 wet_thr 只差一小段
    pl.zn = null;   // 重新挂之前先拿掉（zoneClone / at 都读全场计划）
    if (pl.v2) { Z.zp = [0, 1, 2].map(z => zoneClone(pl, d[z], rk, cov[z] ? 1 : 0)); Z.zpF = [0, 1, 2].map(z => (cov[z] ? Z.zp[z] : zoneClone(pl, d[z], rk, 1))); }   // zpF：“这个区会下”的副本，只给预报用（潜变量共享，不影响实际天气）
    pl.zn = Z; return Z;
  }
  /* v1 区 z 的积水，上限随时间放开（cps = [[全场时刻, 上限], …]，升序；缺省 Z.capT）；与 weatherAt 同一套分段线性，只是多了上限的断点 */
  function capState(pl, Z, z, t, cpsIn) {
    const up = WX.up_s * Z.rk, dz = Z.d[z], tl = Math.max(0, t - dz), cps = cpsIn || Z.capT;
    const capAt = x => { let c = cps[0][1]; for (const q of cps) if (x + dz >= q[0] - 1e-9) c = q[1]; return c; };   // x = 本区时间（全场时刻 − dz）
    const rAt = x => { for (const s of pl.segs) if (x >= s[0] && x < s[1]) return s[2]; return 0; };
    const wAt = x => { for (const s of pl.segs) if (x >= s[0] && x < s[1]) return s[3]; return undefined; };   // impl-13 P2：毛毛雨段的绝对涨水速率（第 4 项；没有 = 原公式）
    const ev = [tl]; for (const s of pl.segs) ev.push(s[0], s[1]); for (const q of cps) ev.push(q[0] - dz);
    const xs = Array.from(new Set(ev.filter(x => x > 0 && x <= tl))).sort((a, b) => a - b);
    let W = pl.W0, Wl = pl.W0, a = 0, rain = 0;
    for (const b of xs) { const h = b - a; if (h > 0) { const r = rAt(a), cp = capAt(a); if (r > 0) { const wr = wAt(a), dw = wr != null ? wr * h : r * h / up; W = Math.min(cp, W + dw); Wl = Math.min(W, Wl + dw); } else { W = Math.max(0, W - h / WX.dry_s); Wl = Math.max(0, Wl - WX.line_k * h / WX.dry_s); } } a = b; }
    for (const s of pl.segs) if (tl > s[0] && tl < s[1]) rain = s[2];
    return { W, Wl, rain, R: rain };
  }
  /* 区 z 在比赛时间 t 的天气 { W, Wl, rain, R } */
  function state(pl, z, t) {
    const Z = pl.zn;
    if (Z.force) { const w = Z.force[z]; return { W: w, Wl: w, rain: 0, R: 0 }; }
    if (!Z.cov[z]) return { W: 0, Wl: 0, rain: 0, R: 0 };
    if (pl.v2) { const a = at(Z.zp[z], t); return { W: a.W, Wl: a.Wl, rain: a.rain, R: a.R }; }
    if (Z.capT) return capState(pl, Z, z, t);
    const a = M2.weatherAt(pl, Math.max(0, t - Z.d[z]), WX.up_s * Z.rk, Z.cap);
    return { W: a.W, Wl: a.Wl, rain: a.rain, R: a.rain };
  }
  const states = (pl, t) => [state(pl, 0, t), state(pl, 1, t), state(pl, 2, t)];
  /* 全场天气 = 各区按长度加权平均（v2 的 Z / V / lvl 取全场计划的） */
  const mean = (pl, t) => meanS(pl, states(pl, t), t);
  function meanS(pl, S, t) {   // S = states(pl, t) 的结果（_weatherStep 每步算一次，复用）
    const Z = pl.zn; let W = 0, Wl = 0, rain = 0, R = 0;
    for (let z = 0; z < 3; z++) { const f = Z.f[z]; W += f * S[z].W; Wl += f * S[z].Wl; rain += f * S[z].rain; R += f * S[z].R; }
    return pl.v2 ? Object.assign({}, at(pl, t), { W, Wl, rain, R }) : { W, Wl, rain };
  }
  /* 车在赛道位置 s 的本地天气（S = states 的结果）：分界两侧 blend 个单位内向邻区渐变，分界上各占一半 */
  function mixAt(pl, S, s) {
    const Z = pl.zn, bl = M2.WXZ12.blend, x = norm(Z.T, s), z = zoneOf(Z, s), z0 = z === 0 ? 0 : Z.b[z - 1], z1 = z === 2 ? Z.T : Z.b[z], dl = x - z0, dh = z1 - x, a = S[z];
    let W = a.W, Wl = a.Wl;
    if (dl < bl) { const o = S[(z + 2) % 3], k = 0.5 * (1 - dl / bl); W += (o.W - W) * k; Wl += (o.Wl - Wl) * k; }
    else if (dh < bl) { const o = S[(z + 1) % 3], k = 0.5 * (1 - dh / bl); W += (o.W - W) * k; Wl += (o.Wl - Wl) * k; }
    return { W, Wl };
  }
  /* 预报不知道会扩到几个区：P(这场雨覆盖 n 个区 | 预报方此刻知道的)，返回 [n=1, n=2, n=3]。
   *   先验：v1 阵雨只知道雨强 → 由覆盖抽签的公式闭式算（分数 = cov_mix × 雨强位置 + (1 − cov_mix) × 均匀随机数，× 阵雨扩散，和 part_v1 比）；
   *   v2 用平时的比例 fc_prior_v2；开局就湿 = 一定 3 个区。
   *   观察：比赛里每步写 Z.now（现在）与 Z.t1（第一个区第一次有雨）；第 r 个到达的区“本该到雨”的时刻 t1 + dr[r] 过了 obs_s 秒，它下没下就揭晓，与之矛盾的假设清零再归一。
   *   车库里（没有 Z.now）= 先验。AI、工程师、HUD、车库用的都是这一份。 */
  function covP(pl) {
    const Z = pl && pl.zn, C = M2.WXZ12; if (!Z) return null;
    if (Z.wetStart || Z.force) return [0, 0, 1];
    let w;
    if (pl.v2) w = C.fc_prior_v2.slice();
    else if (Z.uP != null) { const m = C.cov_mix, F = th => clamp01((th / Z.sp - m * Z.uP) / (1 - m)), a = F(C.part_v1[0]), b = Math.max(a, F(C.part_v1[1])); w = [a, b - a, 1 - b]; }
    else return [0, 0, 1];
    if (Z.now != null && Z.t1 != null) for (let r = 1; r < 3; r++) if (Z.now >= Z.t1 + Z.dr[r] + C.obs_s) { const c = Z.cov[Z.ord[r]] ? 1 : 0; for (let n = 1; n <= 3; n++) if ((r < n ? 1 : 0) !== c) w[n - 1] = 0; }
    const s = w[0] + w[1] + w[2]; if (!(s > 1e-12)) { const o = [0, 0, 0]; o[Z.ncov - 1] = 1; return o; }
    return w.map(x => x / s);
  }
  /* 假设“覆盖 n 个区”时区 z 的积水（只给预报用）：到达名次 ≥ n 的区不下；v1 阵雨的上限表取 capAll 的前 n 项 */
  function stateH(pl, z, t, n) {
    const Z = pl.zn, r = Z.ord.indexOf(z);
    if (r >= n) return { W: 0, Wl: 0, rain: 0 };
    if (Z.capAll && !Z.force) return capState(pl, Z, z, t, Z.capAll.slice(0, n));
    const a = state(pl, z, t); return { W: a.W, Wl: a.Wl, rain: a.rain };
  }
  /* v1 预报用的全场天气：三种覆盖假设按 covP 加权，各自按长度加权平均（开局就湿时 = 实际的加权平均） */
  function fcMean(pl, t, wOv) {   // impl-12 P4：wOv = 覆盖假设（进站性格用；缺省 covP）
    const Z = pl.zn, w = wOv || covP(pl); let W = 0, Wl = 0, rain = 0;
    for (let n = 1; n <= 3; n++) { const k = w[n - 1]; if (!(k > 0)) continue; for (let z = 0; z < 3; z++) { const a = stateH(pl, z, t, n), f = Z.f[z] * k; W += f * a.W; Wl += f * a.Wl; rain += f * a.rain; } }
    return { W, Wl, rain };
  }
  /* v2 预报：每个区按“这个区会下”的副本各自预报（雨到得晚 d_z 秒），乘上这个区会下的概率 q_z（= 覆盖区数大于它到达名次的概率），再按长度加权平均 */
  function zOutlook(pl, t0, lap0, n, now, wOv) {   // impl-12 P4：wOv 同 fcMean
    const Z = pl.zn, nw = now != null ? now : (pl.now != null ? pl.now : (t0 || 0)), w = wOv || covP(pl);
    const q = [0, 1, 2].map(z => { const r = Z.ord.indexOf(z); let s = 0; for (let k = r + 1; k <= 3; k++) s += w[k - 1]; return s; });
    const rows = [0, 1, 2].map(z => outlook(Z.zpF[z], t0, lap0, n, nw)), out = [];
    for (let i = 0; i < n; i++) {
      const r = Object.assign({}, rows[0][i]);
      for (const k of ['t', 't0', 't1', 'lead']) { let v = 0; for (let z = 0; z < 3; z++) v += Z.f[z] * rows[z][i][k]; r[k] = v; }
      for (const k of ['p_rain', 'p_med', 'p_heavy', 'W', 'Wl', 'rain']) { let v = 0; for (let z = 0; z < 3; z++) v += Z.f[z] * q[z] * rows[z][i][k]; r[k] = v; }
      r.p_up = r.p_rain > 1e-6 ? Math.min(1, r.p_heavy / r.p_rain) : 0;
      out.push(r);
    }
    return out;
  }
  const count = (pl, S) => S.filter(x => x.W >= M2.WXZ12.wet_thr).length;
  M2.wxz = { bounds, zoneOf, attach, state, states, mean, meanS, mixAt, outlook: zOutlook, count, covP, fcMean };
})(typeof globalThis !== 'undefined' ? globalThis : this);
