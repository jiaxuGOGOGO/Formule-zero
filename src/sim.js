/* M2 模拟核心（与 DOM 无关；浏览器、Node 测试、回放共用同一份代码）。
 *
 * 一个 Run = 一次驾驶（练习、短赛或 M1 诊断的一次尝试），有自己的日志。按 R 重来会结束当前 Run，由包装层开新 Run。
 * 时间 [继承 M1]：每次 Run 有自己的固定网格 k·h（h = 1/120 s）。物理只在网格点和输入生效时刻切分子步；
 *   帧循环只推进到不晚于当前时刻的最后一个网格点，因此帧率不改变结果。
 *   输入实际生效时刻：暂停中 = 当前 t；否则 = max(t_req, 当前 t)（迟到事件在已处理时刻生效）。
 *   AI 对手只在网格点做决策，网格内保持不变；诊断模式在 120 s 超时时刻额外切分（同 M1）。
 * 车辆 M0 [继承 M1]：运动学自行车模型，参考点后轴中点；更新顺序 δ → v → θ → x,y；转角受速率限制；v ∈ [0, v_max]。
 *   固定转角下转弯半径与速度无关。只用于 M1 诊断模式（diag），与 M1 原实现逐位一致；诊断模式不接受改装。
 * 车辆 G1 [impl-3]：练习与短赛使用。抓地受限的点模型（摩擦圆），公式见 carStepG1。
 *   impl-6 起加了车尾滑移层（车身相对运动方向的偏航角 β、打转，见 carStepG1 第 (10) 步与 M2.SLIDE）。
 *   G1 没有实现的东西：悬挂、重量转移、胎温、发动机转速与换挡、
 *   刚体碰撞（车与车接触是一条明文的“推开 + 分级减速”规则，见 _contacts 与 M2.CONTACT2；中等撞击会把车尾撞歪，重撞进入夸张的事故动画 M2.CRASH）。
 * 每个网格点（tick 末）的顺序：各车走完这一步（含过门）→ 近身缓冲 → 车与车接触 → 赛道位置与比赛距离 → 进站决策/工程师/事故/失误抽签 → 测速点
 *   → 安全车与限速 → 超车判定 → 尾流强度（供下一步使用）→ 事故结束检查 → AI 恢复检查 → 时间上限 → AI 决策。
 * 输入语义 [继承 M1，已核查]：重复按键丢弃；已按住的键再次 keydown 丢弃；孤立 keyup 丢弃；W/S 同按制动优先；
 *   ← → 同按请求为零；暂停/失焦/长帧/窗口变化清空按住集合；继续后仍按住的键不生效，需松开重按。
 */
(function (root) {
  'use strict';
  const M2 = root.M2, CAR = M2.CAR_BODY, H = M2.TIME.h_s, { bodyToWorld } = M2.geomUtil;
  const tyreGrip = c => M2.tyreGrip ? M2.tyreGrip(c) : M2.tyreFactor(c.wear) * (c.heatK != null ? c.heatK : 1);
  const DRIVE = ['ArrowLeft', 'ArrowRight', 'KeyW', 'KeyS', 'ShiftLeft'];   // impl-6：ShiftLeft = 按住释放电推（混动 / 飞轮）
  const CONTROL = ['KeyR', 'Escape', 'Space', 'KeyT', 'KeyP', 'KeyC', 'ArrowUp', 'ArrowDown', 'Digit1', 'Digit2', 'Digit3', 'Digit0', 'KeyE', 'KeyQ', 'Digit4', 'Digit5'];   // impl-8：C 接管 / 交给车手；↑↓ 车手节奏；1 2 3 直接选进站配方（软 中 硬），0 取消；impl-9：E 超车能量，Q 死守（车手开），4 5 半雨 / 全雨
  const DIGIT_TYRE = { Digit1: 'T1', Digit2: 'T0', Digit3: 'T2', Digit4: 'I', Digit5: 'W', Digit0: null };
  const RESEARCH = ['F2', 'F8', 'F9', 'F10'];
  const ACTIVE = { READY: true, COUNTDOWN: true, RUNNING: true };
  const GHOST12 = { q16_ready: 1, q17_latch: 1, q17_latch_clear: 1, q18r10_apex_open: 1, q18r10_apex_hit: 1, q18r10_apex_miss: 1, q18r7_press: 1, q18r7_window: 1 };   // Q18 R12: legacy window systems are silent in every mode
  const TRACE_EVERY = 2;   // 每 2 个 tick 记录一行轨迹（60 Hz）
  const TRACE_PER_CAR = 18;   // impl-5：+ 增压、电量、进站阶段；impl-6：+ 车身滑移角 β（最后一列）；impl-7：β 前插入事故阶段、前翼损伤
  const PEDAL_CODE = { coast: 0, throttle: 1, brake: 2 };
  const PIT_CODE = { in: 1, lane: 2, stop: 3, out: 4 };
  const CRASH_CODE = { air: 1, slide: 2, rest: 3 };
  const PIT_ORDER = [null, 'T1', 'T0', 'T2'];   // P 键循环：不进站 → 软 → 中 → 硬 → 不进站
  const PIT_ORDER_WET = [null, 'T1', 'T0', 'T2', 'I', 'W'];   // impl-9 有天气的比赛：再加半雨 → 全雨
  /* impl-7 确定的伪随机数（mulberry32）：只用于赛前/每圈开始时的抽签（事故、失误），种子来自 spec.seed，写入日志，回放相同 */
  function mulberry(seed) { let a = seed >>> 0; const f = () => { f.n += 1; a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; f.n = 0; f.st = () => a; return f; }   // q18 订单 0：f.n 调用计数、f.st() 内部状态（只读，给状态哈希用；产出的数不变）
  M2.mulberry = mulberry;
/* impl-13 P3 公平骰子（spec.fair_rng）：按“种子 + 种类 + 两辆车 + 圈与弯 + 槽位”直接哈希出 [0,1) 的数，不依赖抽取顺序——
 * 别处多抽一次、少抽一次（你换了打法、两辆别的车多缠斗了一个弯）不会让这里的签错位；规则与概率不变（murmur3 式混合） */
function fairU(seed, kind, a, b, n, slot) {
  const mx = (h, k) => { k = Math.imul(k | 0, 0xcc9e2d51); k = (k << 15) | (k >>> 17); k = Math.imul(k, 0x1b873593); h ^= k; h = (h << 13) | (h >>> 19); return (Math.imul(h, 5) + 0xe6546b64) | 0; };
  let h = mx(mx(mx(mx(mx(mx(0x2f13a9c5, seed), kind), a), b), n), slot);
  h ^= 24; h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
M2.fairU = fairU;
  /* impl-12 P4 抽签（纯函数，车库预览与比赛共用）：每队进站性格 kinds + 看天准头 acc（δ 系数 dl）+ 赌天气雨胎倾向抖动 j，以及车手档案 prof。
   *   三条单独的随机数流（性格 / 准头 / 档案），不影响别的抽签。性格：有倾向的车手 pref_w 抽中本来的倾向、其余三种平分；没倾向的四种平分；
   *   每场至少 min_kinds 种：不够就整组重抽（最多 redraw 次），还不够就从后往前把重复的换成缺的（确定）。 */
  function p4Draw(seed, ids) {
    const X = M2.PIT4, PF = M2.PROF12, K = X.kinds, s0 = seed != null ? seed : 1;
    const rT = mulberry(((s0 * 2246822519) + 59 * 3266489917 + 29) >>> 0), rA = mulberry(((s0 * 2654435761) + 61 * 97003 + 31) >>> 0), rP = mulberry(((s0 * 2246822519) + 67 * 3266489917 + 37) >>> 0);
    const pick = id => { const pf = X.pref[id], u = rT(); if (!pf) return K[Math.min(K.length - 1, Math.floor(u * K.length))]; if (u < X.pref_w) return pf; const o = K.filter(k => k !== pf); return o[Math.min(o.length - 1, Math.floor((u - X.pref_w) / (1 - X.pref_w) * o.length))]; };
    const need = Math.min(X.min_kinds, ids.length); let ty = null;
    for (let r = 0; r <= X.redraw && (!ty || new Set(ty).size < need); r++) ty = ids.map(pick);
    for (const k of K) { if (new Set(ty).size >= need) break; if (ty.indexOf(k) >= 0) continue; for (let i = ty.length - 1; i >= 0; i--) if (ty.filter(x => x === ty[i]).length > 1) { ty[i] = k; break; } }
    const ps = {}, prof = {};
    ids.forEach((id, i) => {
      const u = rA(), dl = X.acc_dl[0] + (X.acc_dl[1] - X.acc_dl[0]) * rA(), j = (rA() - 0.5) * X.risk_j;
      ps[id] = { ps: ty[i], acc: u < X.acc_p[0] ? 'ok' : u < X.acc_p[0] + X.acc_p[1] ? 'early' : 'late', dl: +dl.toFixed(4), j: +j.toFixed(4) };
      const a = rP(), b = rP(), c = rP(), d = rP(), nt = p4Nat(id);   // 决定 29：抗压 / 出手倾向有本来倾向的，抽中 pref_w，其余两档平分
      const natPick = (u, vals, pf) => { if (u < PF.pref_w) return pf; const o = vals.filter(v => v !== pf); return o[Math.min(o.length - 1, Math.floor((u - PF.pref_w) / (1 - PF.pref_w) * o.length))]; };
      prof[id] = { in: a < PF.in_p[0] ? 'in' : a < PF.in_p[0] + PF.in_p[1] ? 'fast' : 'mix', g: b < 1 / 3 ? 'high' : b < 2 / 3 ? 'mid' : 'low',
                   st: nt.st != null ? natPick(c, [-1, 0, 1], nt.st) : (c < PF.st_p[0] ? -1 : c < PF.st_p[0] + PF.st_p[1] ? 0 : 1),
                   pr: nt.pr != null ? natPick(d, ['weak', 'mid', 'strong'], nt.pr) : (d < 1 / 3 ? 'weak' : d < 2 / 3 ? 'mid' : 'strong') };
    });
    return { ps, prof, kinds: ty.slice() };
  }
  M2.p4Draw = p4Draw;
  /* 决定 29：档案里车手本来的倾向（读 M2.AI 名单里的本来性格 drv，不看等级、不看招募）：{ st: 1 出手早 / −1 等失误 / null, pr: 'weak' 怕被贴 / 'strong' 稳 / null } */
  function p4Nat(id) {
    const N = M2.PROF12 && M2.PROF12.nat, a = N && (M2.AI || []).find(x => x.id === id), d = a && a.drv;
    if (!d) return {};
    return { st: d.aggr >= N.aggr_hi ? 1 : d.aggr <= N.aggr_lo ? -1 : null, pr: d.err >= N.err_hi ? 'weak' : d.err <= N.err_lo ? 'strong' : null };
  }
  M2.p4Nat = p4Nat;

  /* impl-9 天气计划（确定：只由 kind、seed、圈数决定）。segs = [[t0, t1, 雨量]]（比赛时间，秒）；W0 = 起步积水。 */
  function weatherPlan(kind, seed, laps, ramp) {   // impl-13 P2：ramp = spec.wx_ramp（雨先小后大；缺省不传 = 与 impl-12 逐位一致）
    if (kind === 'gamble') return M2.wx2.plan(seed != null ? seed : 1, laps || 6, ramp);   // impl-10 赌天气（weather2.js）
    const WX = M2.WEATHER, L = WX.lap_nom_s, n = laps || 6, rng = mulberry(((seed || 1) * 1597334677 + 11) >>> 0);
    const u0 = rng(), u1 = rng(), u2 = rng(), u3 = rng(), u4 = rng();   // 不管哪种天气都抽满 5 个数
    let k = kind || 'dry';
    if (k === 'random') k = u0 < 0.35 ? 'dry' : (u0 < 0.62 ? 'shower' : (u0 < 0.84 ? 'rain' : 'drying'));
    const total = n * L, pl = { kind: k, req: kind || 'dry', W0: 0, segs: [], laps: n };
    if (k === 'shower') {
      const t0 = total * (0.22 + 0.25 * u1), d = total * (0.22 + 0.16 * u2); pl.segs.push([t0, t0 + d, 0.7 + 0.3 * u3]);
      if (ramp) {   // impl-13 P2：主雨段前面加一段毛毛雨 [起点, t0]：雨强 rain_vis，积水按绝对速率 wr 涨到 w_end（段的第 4 项；没有第 4 项 = 原公式 r·dt / up）；主雨段原样
        const R = M2.WX13, D = L * (R.drizzle_laps[0] + (R.drizzle_laps[1] - R.drizzle_laps[0]) * u4), a = Math.max(0, t0 - D);
        if (t0 - a > 1) { pl.segs.unshift([a, t0, R.rain_vis, R.w_end / (t0 - a)]); pl.mi = 1; pl.ramp = true; }
      }
    }
    else if (k === 'rain') { pl.W0 = 0.75 + 0.2 * u1; const stop = u4 < 0.5 ? total * (0.55 + 0.2 * u2) : Infinity; pl.segs.push([0, stop, 0.5 + 0.4 * u3]); }
    else if (k === 'drying') { pl.W0 = 0.7 + 0.2 * u1; }
    return pl;
  }
  /* 计划在比赛时间 t 的积水：{ W 走线外, Wl 走线, rain 当前雨量 }。分段线性积分，确定。晴天返回 null。 */
  function weatherAt(pl, t, upS, capW) {
    if (!pl || pl.kind === 'dry') return null;
    if (pl.zn && upS === undefined) return M2.wxz.mean(pl, t);   // impl-12 P3 雨分 3 区：有分区时 = 各区按长度的加权平均（AI / 预报 / HUD 用）
    if (pl.v2) return M2.wx2.at(pl, t);   // impl-10
    const WX = M2.WEATHER, up = upS || WX.up_s, cp = capW || 1; let W = pl.W0, Wl = pl.W0, tc = 0, rain = 0; t = Math.max(0, t || 0);
    const step = (dt, r, wr) => { if (dt <= 0) return; if (r > 0) { const dw = wr != null ? wr * dt : r * dt / up; W = Math.min(cp, W + dw); Wl = Math.min(W, Wl + dw); } else { W = Math.max(0, W - dt / WX.dry_s); Wl = Math.max(0, Wl - WX.line_k * dt / WX.dry_s); } };
    for (const s of pl.segs) {
      if (t <= tc) break;
      const a = Math.min(t, s[0]); step(a - tc, 0); tc = Math.max(tc, a);
      if (t > s[0]) { const b = Math.min(t, s[1]); step(b - tc, s[2], s[3]); tc = b; if (t < s[1]) rain = s[2]; }
    }
    if (t > tc) step(t - tc, 0);
    return { W, Wl, rain };
  }
  /* 每圈预报：从比赛时间 t0、第 lap0 圈开始，往后 n 圈每圈中点的积水（圈时按积水估计变长）。 */
  function weatherForecast(pl, t0, lap0, n, wOv) {   // impl-12 P4：wOv = 覆盖假设（进站性格用；缺省 covP）
    const out = []; if (!pl || pl.kind === 'dry') return out;
    if (pl.v2) return pl.zn ? M2.wxz.outlook(pl, t0, lap0, n, undefined, wOv) : M2.wx2.outlook(pl, t0, lap0, n);   // impl-10：只给概率（Wl / W = 期望积水，AI 与工程师用）
    const L = M2.WEATHER.lap_nom_s, wa = pl.zn ? (x => M2.wxz.fcMean(pl, x, wOv)) : (x => weatherAt(pl, x)); let t = t0 || 0;   // impl-12 P3：分区时预报不知道会扩到几个区（按覆盖假设加权）
    for (let i = 0; i < n; i++) { const w0 = wa(t), Li = L * (1 + 0.35 * w0.Wl), m = wa(t + Li / 2); out.push({ lap: lap0 + i, t: t + Li / 2, W: m.W, Wl: m.Wl, rain: m.rain }); t += Li; }
    return out;
  }
  M2.weatherPlan = weatherPlan; M2.weatherAt = weatherAt; M2.weatherForecast = weatherForecast;
  /* 这辆车（配方 tyre、参数 P）在积水 w 下的天气修正 wx（抓地 k、下压 d、滑水起始速度 v 与幅度 a、磨损 w） */
  function wxFor(tyre, P, w) {
    const WX = M2.WEATHER, fam = M2.tyreFamily(tyre), k = M2.wetMul(fam, w), R = M2.RIDE[P.ride || 'mid'] || M2.RIDE.mid;
    return { k, d: WX.df_keep + (1 - WX.df_keep) * k, v: WX.aq_v[fam] + R.aq + (P.kerb_pen === 0 ? WX.aq_c1 : 0), a: (M2.TYRE_CUR.aq_k != null ? M2.TYRE_CUR.aq_k : WX.aq_k) * Math.max(0, Math.min(1, (w - WX.aq_from) / (1 - WX.aq_from))), w: M2.wetHot(fam, w), wl: w };
  }
  M2.wxFor = wxFor;

  function steerReq(Hs) { const l = !!Hs.ArrowLeft, r = !!Hs.ArrowRight; return l && !r ? 1 : (r && !l ? -1 : 0); }
  function pedalOf(Hs) { return Hs.KeyS ? 'brake' : (Hs.KeyW ? 'throttle' : 'coast'); }
  const keysOf = o => Object.keys(o).sort();

  /* M0 车辆一步 [继承 M1，诊断模式专用]。ctrl = { r: −1|0|1, pedal }。 */
  function carStepM0(c, P, ctrl, dt) {
    const dmax = P.delta_max_rad, rate = dmax / P.t_build_s;
    const target = ctrl.r * dmax;
    const dd = target - c.delta, lim = rate * dt;
    c.delta = Math.abs(dd) <= lim ? target : c.delta + (dd > 0 ? lim : -lim);
    const acc = ctrl.pedal === 'throttle' ? P.accel_throttle : (ctrl.pedal === 'brake' ? -P.decel_brake : -P.decel_coast);
    c.v = Math.min(P.v_max, Math.max(0, c.v + acc * dt));
    c.th = c.th + c.v / P.wheelbase * Math.tan(c.delta) * dt;
    c.x = c.x + c.v * Math.cos(c.th) * dt;
    c.y = c.y + c.v * Math.sin(c.th) * dt;
  }

  /* G1 车辆一步（练习与短赛；玩家与 AI 同一个函数）。ctrl = { r: −1|0|1, pedal }。
   * 读取 c.out（上一步末在路外的车轮数 0..4）、c.kerb（其中压在路肩带上的车轮数）、c.draft（尾流强度 0..1，网格点上算好）、
   * c.wear（磨损 0..1）、c.boost（涡轮增压 0..1+）、c.ers（电池能量）。
   * 记号：v 为本步开始时的速度，L 轴距。
   *  (1) 转角 δ：以 δmax / t_build 的速率趋向 r·δmax（与 M0 相同）。
   *  (2) 可用抓地加速度 μ = grip·路面系数·tyreFactor(wear) + downforce_k·v²；路面系数 = 1 − (1 − grass_grip)·n/4，
   *      n = (草地车轮数)·grass_pen + (路肩车轮数)·kerb_pen（impl-5：路肩只算半个草地车轮，电磁悬挂为 0）。
   *  (3) 轮胎纵向请求 a_req：推进 = min(A, W / max(v, v_eps))·rev，rev = clamp((v_rev − v)/rev_fade, 0, 1)；
   *      A = accel_max·gear，W = power；涡轮：W ×= turbo_min + (1 − turbo_min)·boost；电推释放中：W += ers_power，A += ers_accel；
   *      制动 = −brake_max；松开 = −decel_coast（v = 0 时后两者为 0）。
   *  (4) 摩擦圆：a_tyre = clamp(a_req, −μ, μ)；留给转弯的横向余量 a_lat_cap = sqrt(μ² − a_tyre²)。
   *  (5) 转向要求的横向加速度 a_d = v²·tan δ / L；实际横向加速度 a_lat = sign(a_d)·min(|a_d|, a_lat_cap)。
   *      slip = max(0, |a_d| − a_lat_cap) / μ（推头量：前轮要求的比轮胎给得出的多了多少）。
   *  (6) 阻力 = drag_k·v²·(1 − min(0.6, max_reduction·draft_gain·draft)) + roll + (grass_roll·min(1, v/grass_ramp_v) + grass_lin·v)·n/4 + scrub_k·min(slip, 1)。
   *      （impl-5：草地滚动阻力在 grass_ramp_v 以下按速度渐入，磨穿的轮胎在草地上也能慢慢开回路面，不会陷死。）
   *  (7) v ← max(0, v + (a_tyre − 阻力)·dt)；θ ← θ + (v/L)·tan δ·(a_lat/a_d)·dt；x,y 沿 θ 前进 v·dt。
   *  (8) 磨损：wear ← min(1, wear + wear_rate·(制动时 × brake_wear)·(k_force·sqrt(a_tyre² + a_lat²) + k_slip·min(slip, 1))·dt)。
   *  (9) impl-5 涡轮：推进时 boost 以 (1/turbo_spool_s)·(1 + (turbo_draft_k − 1)·draft) 的速率升到上限 1 + turbo_over·draft；
   *      不推进时以 1/turbo_drop_s 的速率泄到 0。电推：释放中 ers −= ers_power·dt；制动时 ers += ers_harvest·|a_tyre|·v·dt（不超过容量）。
   * 极速不是硬上限：它是推进与阻力平衡（或转速上限）的结果。
   * (10) impl-6 车尾滑移：x, y, th 仍是运动方向上的点模型；β 只改变横向加速度、推进、阻力、磨损与有效转角（规则见 M2.SLIDE），显示时车身转过 β。 */
  /* impl-6：后轴抓地余量（不含路肩、滑移中的下降）：rear_k × (1 − wear_rear × 磨损超过 wear_from 的比例) */
  function rearBudget(P, wear) { const SL = M2.SLIDE, wr = Math.max(0, ((wear || 0) - SL.wear_from) / (1 - SL.wear_from)); return (P.rear_k || 1.02) * (1 - (M2.TYRE_CUR.wear_rear != null ? M2.TYRE_CUR.wear_rear : SL.wear_rear) * wr); }
  M2.rearBudget = rearBudget;
  /* impl-11 P3 牵引辅助的闭式解：给定 μ、转向要求的横向加速度 absD、后轴余量 rb、差速负载 dk，求使后轴利用率
   *   u_r = hypot(a_lat, dk·d) / (μ·rb) ≤ urCap 的最大驱动加速度 d。a_lat = min(absD, sqrt(μ² − d²))（摩擦圆），
   *   g(d) = a_lat² + dk²·d² 随 d 单调增，所以根唯一：先按“横向要求没被摩擦圆压住”解，不成立再按“被压住”解。 */
  function tractionCap(mu, absD, rb, dk, urCap) {
    const R = urCap * mu * rb, a0 = Math.min(absD, mu);
    if (!(R > a0)) return 0;
    const d2 = dk > 1.0001 ? Math.sqrt(Math.max(0, (R * R - mu * mu) / (dk * dk - 1))) : Infinity;
    if (absD >= mu) return d2;
    const dc = Math.sqrt(mu * mu - absD * absD), d1 = Math.sqrt(Math.max(0, R * R - absD * absD)) / dk;
    return d1 <= dc ? d1 : (R <= mu ? dc : d2);
  }
  M2.tractionCap = tractionCap;
  /* impl-11 P4：比赛性格按种子抽签（random → pool 里的一种；独立随机流，不动任何已有序列）。其余性格原样返回 */
  function resolveStyle(style, seed) {
    if (style !== 'random') return style;
    const r = mulberry((((seed >>> 0) * 2246822519) + 31 * 3266489917 + 7) >>> 0), P = M2.STYLES.pool;
    return P[Math.floor(r() * P.length)];
  }
  M2.resolveRulesStyle = resolveStyle;
  /* U7：只在 spec.axle_u7 === true 的 G1 Run 上挂状态。独立于旧 wear / age14；
   * 累计载荷来自实际轮胎力，不按圈数或时间强制磨穿。关态不抽签、不改原 wear 曲线。 */
  const AXLE7 = Object.freeze({ frontBrake: 0.038, frontCorner: 0.0021, rearExit: 0.014,
    attackFront: 0.018, defendFront: 0.012, forceFront: 0.028, forceRear: 0.055,
    warn: 0.72, defenseK: 0.4, deployK: 0.5, skidS: 0.55, skidDrive: 0.72, skidBeta: 0.045 });
  M2.axle7Rules = AXLE7;
  function axle7New() {
    return { front: 0, rear: 0, frontBroken: false, rearBroken: false, first: {}, causes: {},
      forceN: 0, skidN: 0, pendingSkids: 0, skidLeft: 0, exitLeft: 0, deployK: 1,
      lastDeployGain: 0, lastDeployLost: 0, events: [], seen: {}, stint: 0 };
  }
  M2.newAxle7State = axle7New;
  // 1.5：原始保胎评分（不是 punch13 压缩评分）→ 温和轴养护；自驾无控制车手用中性 1。
  M2.axleCare15 = rating => { const C = M2.AXLE_CARE15; return Number.isFinite(rating) ? Math.max(C.care_min, Math.min(C.care_max, C.care_base - C.care_slope * Math.max(0, Math.min(1, (rating - C.rating_min) / C.rating_span)))) : C.neutral; };
  function axle7Add(c, axis, amount, reason, trigger) {
    const q = c.axle7; if (!q || !(amount > 0)) return;
    const care = c.axleCare15, physical = reason.startsWith('actual_'), line = ['attack_line', 'defend_line', 'duel_attack', 'duel_defense'].includes(reason);
    if (care && (physical || line)) {
      // 物理原式已经含旧保胎（AI 在 P.wear_rate，玩家在 wearK）：替换，不再双乘；节奏倍率保留。
      const raw = amount, multiplier = physical ? care.k / care.oldCareK : care.k;
      amount *= multiplier;
      trigger = Object.assign({}, trigger, { care15: { rating: care.rating, rawRating: care.rawRating, source: care.source,
        k: care.k, oldCareK: care.oldCareK, multiplier, unadjusted: raw, applied: amount, replacesNativeCare: physical } });
    }
    const prev = q[axis], next = Math.min(1, prev + amount), key = axis + ':' + reason;
    q[axis] = next; q.causes[key] = (q.causes[key] || 0) + amount;
    if (!q.seen[key]) { q.seen[key] = true; q.events.push({ type: 'u7_load', axis, reason, trigger, effect: 'accumulate', before: prev, after: next }); }
    if (prev < AXLE7.warn && next >= AXLE7.warn) q.events.push({ type: 'u7_warn', axis, reason, trigger, effect: 'axis_near_limit', before: prev, after: next });
    if (next >= 1 && !q[axis + 'Broken']) {
      q[axis + 'Broken'] = true;
      q.events.push({ type: 'u7_break', axis, reason, trigger, effect: axis === 'front' ? 'attack_locked_defense_x0.4' : 'deploy_gain_x0.5_force_exit_skid', before: prev, after: next });
    }
  }
  /* L3: pure environmental sampling and grip budget, shared by G1 and AI planning.
   * No RNG, camera/wall clock, direct trajectory offset or lap-time adjustment.
   * Side wind spends grip budget and reduces downforce; it is not a yaw/CFD solver. */
  const windPhysics = {
    eligible: spec => spec.wind_physics === true && spec.mode === 'race' && spec.track === M2.WIND_L3.track && !spec.event && !spec.challenge,
    stability(c) {
      const C = M2.WIND_L3, rt = c.isPlayer && c.agent && c.agent.rt;
      if (rt && Number.isFinite(rt.con)) return { err: C.err_base - C.err_span * Math.max(0, Math.min(1, (rt.con - C.rating_min) / C.rating_span)), source: 'agent.rt.con', rating: rt.con };
      const d = !c.isPlayer && c.ai && c.ai.drv;
      return { err: d && Number.isFinite(d.err) ? d.err : C.neutral_err, source: d ? 'ai.drv.err' : 'self_neutral', rating: null };
    },
    at(T, s, c, P) {
      const C = M2.WIND_L3;
      if (!T || T.id !== C.track || !Number.isFinite(s)) return null;
      const head = s >= C.head_start && s < Math.min(C.head_end, T.TOTAL), side = s >= C.cross_start && s < Math.min(C.cross_end, T.TOTAL);
      if (c.windL3 && c.windL3.q11 && s >= 280 && s < 340) {
        const th = T.poseAt(s).th, tail = 2.4, st = this.stability(c);
        return { zone:'S3', s, wx:tail*Math.cos(th), wy:tail*Math.sin(th), tail, head:0,
          cross:0, dfLoss:0, loadK:0, susceptibility:0, ...st };
      }
      if (!head && !side) return null;
      const th = T.poseAt(s).th, st = this.stability(c), aero = c.cfg && c.cfg.parts && c.cfg.parts.aero || 'A0', ride = c.ride || P.ride || 'mid';
      const susceptibility = (C.aero[aero] || 1) * (C.ride[ride] || 1) * (C.stable_base + C.stable_slope * Math.max(0, Math.min(1, (st.err - C.err_min) / C.err_span)));
      return { zone: head ? 'S0' : 'END', s, wx: head ? -C.head_speed * Math.cos(th) : -C.cross_speed * Math.sin(th),
        wy: head ? -C.head_speed * Math.sin(th) : C.cross_speed * Math.cos(th), head: head ? C.head_speed : 0,
        cross: side ? C.cross_speed : 0, dfLoss: side ? C.df_loss * susceptibility : 0,
        loadK: side ? C.lateral_k * susceptibility : 0, susceptibility, ...st };
    },
    sample(c, P, s) {
      if (!c.windL3 || c.pit || c.crash) return null;
      const T = c.windL3.T;
      if (s == null) { const b = bodyCenter(c); s = T.nearest(b[0], b[1]).s; }
      return this.at(T, s, c, P);
    },
    terms(c, P, s) {
      const S = M2.SURFACE, kb = Math.min(c.kerb || 0, c.out || 0), n4 = (((c.out || 0) - kb) * (P.grass_pen != null ? P.grass_pen : 1) + kb * (P.kerb_pen != null ? P.kerb_pen : 1)) / 4;
      const wx = c.wx, dirty = c.dirty != null ? c.dirty : c.draft || 0, field = this.sample(c, P, s);
      const g = P.grip * (1 - (1 - S.grass_grip) * n4) * tyreGrip(c) * (1 - (c.dmgG || 0)) * (wx ? wx.k : 1);
      const df = P.downforce_k * (1 - M2.DAMAGE.aero_loss * (c.dmgA || 0)) * (1 - M2.DIRTY.loss * dirty) * (wx ? wx.d : 1) * (1 - M2.BATTLE.sd_df * (c.sdr || 0));
      return { g, dk: field ? df * (1 - field.dfLoss) - field.loadK : df, df, field, errK: c.errK != null ? c.errK : 1,
        aq: v => wx && wx.a > 0 && v > wx.v ? 1 - wx.a * Math.min(1, (v - wx.v) / M2.WEATHER.aq_span) : 1 };
    },
    mu(c, P, v, s) { const q = this.terms(c, P, s); v = v == null ? c.v : v; return Math.max(M2.WIND_L3.mu_floor, (q.g + q.dk * v * v) * q.aq(v) * q.errK); },
    corner(R, c, P, use, rbm, s) {
      const q = this.terms(c, P, s), solve = aq => { const k = rbm * q.errK * aq, den = 1 - use * q.dk * k * R; return den <= 1e-6 ? Infinity : Math.sqrt(Math.max(0, use * q.g * k * R / den)); };
      const v = solve(1);
      if (q.aq(v) >= 1) return v;
      // Aquaplaning is speed-dependent: solve the same mu(v) budget, not one stale estimate.
      let lo = 0, hi = Number.isFinite(v) ? v : 1024;
      for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2, mu = Math.max(M2.WIND_L3.mu_floor, (q.g + q.dk * m * m) * q.aq(m) * q.errK);
        if (m * m / R <= use * rbm * mu) lo = m; else hi = m; }
      return lo;
    },
    drag(c, P) {
      const field = this.sample(c, P), draft = c.draft || 0, C = M2.WIND_L3;
      const reduction0 = Math.min(0.6, M2.DRAFT.max_reduction * (P.draft_gain || 1) * (c.dgK || 1) * draft * (field && field.head ? C.shelter_gain : 1));
      const reduction = c.r7Tow ? Math.min(0.6, reduction0 + c.r7Tow) : reduction0;   // Q18 R7 远尾流（缺省没有 c.r7Tow）
      const vx = c.v * Math.cos(c.th) - (field ? field.wx : 0), vy = c.v * Math.sin(c.th) - (field ? field.wy : 0);
      if (!field) return { aero: P.drag_k * c.v * c.v * (1 - reduction) * (c.sdr ? 1 + M2.BATTLE.sd_drag * c.sdr : 1), reduction, airLong: c.v, field: null };
      const airLong = vx * Math.cos(c.th) + vy * Math.sin(c.th);
      const aero = P.drag_k * Math.hypot(vx, vy) * Math.max(0, airLong) * (1 - reduction) * (c.sdr ? 1 + M2.BATTLE.sd_drag * c.sdr : 1);
      return { aero, reduction, airLong, field };
    },
    snapshot(c) { const q = this.terms(c, c.P), d = this.drag(c, c.P), v2 = c.v * c.v; return { model: M2.WIND_L3.model, active: true, zone: q.field ? q.field.zone : null,
      field: q.field, mu: this.mu(c, c.P), downforce_loss: q.field ? q.df * q.field.dfLoss * v2 * q.aq(c.v) * q.errK : 0,
      lateral_load: q.field ? q.field.loadK * v2 * q.aq(c.v) * q.errK : 0, aerodynamic_drag: d.aero, draft_reduction: d.reduction }; }
  };
  M2.windPhysics = Object.freeze(windPhysics);
  function carStepG1(c, P, ctrl, dt) {
    const S = M2.SURFACE, W = M2.WEAR, SL = M2.SLIDE;
    const beta0 = c.beta || 0, spin = c.spin || 0, sb = Math.min(1, Math.abs(beta0) / SL.beta_ref);
    if (spin) ctrl = { r: 0, pedal: 'coast' };   // impl-6：打转中方向与踏板失效
    const dmax = P.delta_max_rad, rate = dmax / P.t_build_s;
    // impl-9 速度感应转向（ctrl.sa 只在玩家自己开、辅助开着时由 Run._steerCap 给出）：目标 = r × 抓地极限转角，建立 / 回正速率分开
    const sa = ctrl.sa, target = ctrl.r * (sa ? Math.min(dmax, sa.cap) : dmax), dd = target - c.delta;
    const lim = sa ? (Math.abs(target) > Math.abs(c.delta) && target * c.delta >= 0 ? sa.rin : sa.rout) * dt : rate * dt;
    c.delta = Math.abs(dd) <= lim ? target : c.delta + (dd > 0 ? lim : -lim);
    const v = c.v, kb = Math.min(c.kerb || 0, c.out || 0), n4 = (((c.out || 0) - kb) * (P.grass_pen != null ? P.grass_pen : 1) + kb * (P.kerb_pen != null ? P.kerb_pen : 1)) / 4;
    const thr = ctrl.pedal === 'throttle', draft = c.draft || 0, tv = ctrl.tv, bv = ctrl.bv;   // impl-11 P3：tv / bv = 踏板渐变档位（只在 spec.pedal 开着、玩家自己开时有；缺省 undefined → 原公式）
    // impl-9：wx = 天气（抓地 k、下压 d、滑水起始速度 v 与幅度 a、磨损 w，网格点上算好）；sdr = 被侧向尾流的强度；dirty = 脏空气强度（缠斗规则下按车身外形修正）
    const wx = c.wx, sdr = c.sdr || 0, dirty = c.dirty != null ? c.dirty : draft, BT = M2.BATTLE;
    // impl-7 损伤：车身损伤 dmgG 直接减抓地，前翼损伤 dmgA 减下压（M2.DAMAGE）
    let mu;
    if (!wx && !sdr && c.errK == null) mu = P.grip * (1 - (1 - S.grass_grip) * n4) * tyreGrip(c) * (1 - (c.dmgG || 0)) + P.downforce_k * (1 - M2.DAMAGE.aero_loss * (c.dmgA || 0)) * v * v * (1 - M2.DIRTY.loss * dirty);
    else {
      const q = wx && wx.a > 0 && v > wx.v ? 1 - wx.a * Math.min(1, (v - wx.v) / M2.WEATHER.aq_span) : 1;   // 滑水
      mu = (P.grip * (1 - (1 - S.grass_grip) * n4) * tyreGrip(c) * (1 - (c.dmgG || 0)) * (wx ? wx.k : 1)
         + P.downforce_k * (1 - M2.DAMAGE.aero_loss * (c.dmgA || 0)) * v * v * (1 - M2.DIRTY.loss * dirty) * (wx ? wx.d : 1) * (1 - BT.sd_df * sdr)) * q * (c.errK != null ? c.errK : 1);   // impl-9 压迫失误：锁死 / 失去抓地
    }
    if (c.windL3) mu = M2.windPhysics.mu(c, P);
    if (c.r12GripK) mu *= c.r12GripK;   // Q18 R12 kerb hook (inside wheels on the apex kerb)
    if (c.r12DfCut) mu = Math.max(0, mu - P.downforce_k * v * v * c.r12DfCut);
    if (c.r12DfAdd) mu += P.downforce_k * v * v * c.r12DfAdd;   // Q18 R12 S: air brake, full wing   // Q18 R12 X-mode: flat wing sheds downforce
    let A = P.accel_max * P.gear, Wp = P.power;
    if (c.r11Launch && c.r11Launch !== 1) { A *= c.r11Launch; Wp *= c.r11Launch; }   // Q18 R11 launch bite / jump
    if (P.turbo) { const b = c.boost || 0; Wp *= P.turbo_min + (1 - P.turbo_min) * b; A *= P.turbo_amin + (1 - P.turbo_amin) * Math.min(1, b); }
    // impl-8 定稿：车手（能力值、节奏）不改推进功率——你接管时与车手开时是同一台车（初稿的 powK 已删除）
    const ax7 = c.axle7;   // U7：仅开态存在
    const en = c.en;   // impl-11 电能层（spec.energy）：发动机 × power_k；部署图给出附加功率 dW（没电锁定时为 0）；旧的电推关闭
    let baseW7 = Wp, baseA7 = A;   // U7：部署前发动机推进，故障只削部署的真实增益
    let eDep = false, eW = 0;   // eW = 本步扣的电（功率）
    if (en) {
      const EN = M2.ENERGY; Wp *= EN.power_k; baseW7 = Wp; baseA7 = A; eDep = thr && en.dW > 0 && en.E > 1e-9 && !en.lock && v >= EN.v_min; eW = en.dW;
      const paid16=ctrl.q16&&dt>0&&en.dW>0?Math.min(1,en.E/(en.dW*dt)):1;
      const enW=en.dW*paid16,enA=en.dA*paid16;
      if(ctrl.q16)eW=enW;
      if (eDep && EN.taper && !en.q11Deploy && !en.q18Boost && !(ctrl.q16 && en.q16Exit)) {
        // 方案 v2 A9“电推只管加速”：附加功率与附加低速推进在车速 v_lo 以下全额，到 v_hi 线性减到 0（冲刺 ot 不受影响）。
        //   只扣用上的电：扣的功率 = 车速 ×（部署后的推进加速度 − 部署前的），推进受加速度上限卡住时多给的功率不扣
        const tp = c.r9Taper || EN.taper, f = v <= tp.v_lo ? 1 : v >= tp.v_hi ? 0 : (tp.v_hi - v) / (tp.v_hi - tp.v_lo), ve = Math.max(v, P.v_eps), dW = enW * f, dA = enA * f;   // Q18 R9 (c.r9Taper only with spec.q18_r9): the deployment fade moves up with the faster car
        eW = Math.max(0, Math.min(A + dA, (Wp + dW) / ve) - Math.min(A, Wp / ve)) * ve; eDep = eW > 1e-9;
        if (eDep) { Wp += dW; A += dA; }
      } else if (eDep) { Wp += eW; A += enA; }
    }
    const dep = !en && thr && (ctrl.ers == null || !!ctrl.ers) && P.ers_cap > 0 && (c.ers || 0) > 1e-9 && v >= P.ers_v_min;   // impl-6：玩家按住电推键才释放；ctrl.ers 缺省（AI、派生数据）= 推进时自动释放
    if (dep) { Wp += P.ers_power; A += P.ers_accel; }
    const ot = thr && (c.otOn || 0) > 0;   // impl-9 超车能量释放中
    if (ot) { Wp += en ? M2.ENERGY.ot.power : BT.ot_power; A += en ? M2.ENERGY.ot.accel : BT.ot_accel; }   // impl-11：电能层开着时用超车电的参数
    // impl-11 P2 v2：Q 期间的同步部署（只有经理层下你的车会设 en.qs）：与冲刺同样的附加功率 / 推进 / 转速上限，不受 taper 衰减，但按 cost × power 扣电
    const QS = en && en.qs && thr && !ot && en.E > 1e-9 && !en.lock ? M2.MANAGER.q_sync : null;
    if (QS) { Wp += QS.power; A += QS.accel; eW = (eDep ? eW : 0) + QS.cost * QS.power; eDep = true; }
    if (tv != null && tv < 1 && eW > 0) eW *= tv;   // impl-11 P3：半油门只用一半的电
    const vRev0 = ot ? P.v_rev + (en ? M2.ENERGY.ot.vrev : BT.ot_vrev) : (QS ? P.v_rev + QS.vrev : (en && en.q18Boost && thr && en.E > 1e-9 && !en.lock ? P.v_rev + M2.ENERGY.ot.vrev : P.v_rev));
    const vRev = c.r8Rev ? vRev0 + c.r8Rev : vRev0;   // Q18 R8 尾流弹射：出手后的短时超速余量（缺省没有 c.r8Rev）
    const tanD = Math.tan(c.delta + SL.steer_couple * beta0), aD = v * v * tanD / P.wheelbase, absD = Math.abs(aD);
    let rb = rearBudget(P, c.wear) - (P.kerb_rear || 0) * Math.min(1, kb / 2);
    rb = Math.max(0.3, rb * (1 - SL.slide_drop * sb));
    const dk = (P.diff_k || 1.3) * (P.turbo && P.turbo_kick ? 1 + P.turbo_kick * Math.max(0, Math.min(1, ((c.boost || 0) - 0.6) / 0.4)) : 1);
    let aReq;
    if (thr) {
      aReq = Math.min(A, Wp / Math.max(v, P.v_eps)) * Math.max(0, Math.min(1, (vRev - v) / P.rev_fade));
      if (tv != null && tv < 1) aReq = tv * aReq - (1 - tv) * (v > 0 ? P.decel_coast : 0);   // impl-11 P3：半油门与滑行连续
    }
    else if (ctrl.pedal === 'brake') aReq = v > 0 ? -(bv != null && bv < 1 ? Math.max(P.decel_coast, P.brake_max * bv) : P.brake_max) : 0;
    else aReq = v > 0 ? -P.decel_coast : 0;
    if (ctrl.tc) {   // impl-11 P3 出弯牵引辅助：把驱动力限在后轴不超限的范围内（只管推进，不碰刹车与转向）
      let on = false;
      if (aReq > 0 && mu > 0) { const dm = tractionCap(mu, absD, rb, dk, M2.TRACTION.ur_cap); if (aReq > dm) { aReq = dm; on = true; } }
      c.tcOn = on;
    }
    if (c.q13Tyre && aReq > 0) aReq *= c.q13Tyre.driveK; // tread failure reduces real drive, never to zero
    if (c.r11Lock) mu *= (1 - c.r11Lock * 0.45);   // Q18 R11: locked fronts (ploughing): 28 % less grip for the lock window
    let aTyre = Math.max(-mu, Math.min(mu, aReq));
    let usefulDeploy16=null;
    if(ctrl.q16&&en&&eDep&&!ot&&!QS){
      let base=Math.min(baseA7,baseW7/Math.max(v,P.v_eps))*Math.max(0,Math.min(1,(P.v_rev-v)/P.rev_fade));
      if(tv!=null&&tv<1)base=tv*base-(1-tv)*(v>0?P.decel_coast:0);
      if(ctrl.tc&&base>0)base=Math.min(base,tractionCap(mu,absD,rb,dk,M2.TRACTION.ur_cap));
      if(c.q13Tyre&&base>0)base*=c.q13Tyre.driveK;
      base=Math.max(-mu,Math.min(mu,base));
      usefulDeploy16=Math.max(0,aTyre-base);
      // TC-blocked power is not delivered to the axle, so it is not battery
      // work. Rear fault/skid losses below remain paid; no resource refund.
      eW=Math.min(eW,usefulDeploy16*Math.max(v,P.v_eps));eDep=eW>1e-9;
    }
    const deploying7 = eDep || dep || ot || !!QS;
    let baseTyre7 = null, skidK7 = 1;
    if (ax7) {
      ax7.deployK = ax7.rearBroken ? AXLE7.deployK : 1;
      ax7.lastDeployGain = 0; ax7.lastDeployLost = 0;
      if (thr && deploying7) {
        let b = Math.min(baseA7, baseW7 / Math.max(v, P.v_eps)) * Math.max(0, Math.min(1, (P.v_rev - v) / P.rev_fade));
        if (tv != null && tv < 1) b = tv * b - (1 - tv) * (v > 0 ? P.decel_coast : 0);
        if (ctrl.tc && b > 0 && mu > 0) b = Math.min(b, tractionCap(mu, absD, rb, dk, M2.TRACTION.ur_cap));
        if(ctrl.q16&&c.q13Tyre&&b>0)b*=c.q13Tyre.driveK;
        baseTyre7 = Math.max(-mu, Math.min(mu, b));
      }
    }
    let skidStart7 = false;
    if (ax7 && dt > 0) {
      const latUse = mu > 0 ? Math.min(1, absD / mu) : 0;
      if ((ctrl.pedal === 'brake' && -aTyre > 0.5 * P.brake_max && v > 4) || latUse > 0.25) ax7.exitLeft = 1.3;
      else ax7.exitLeft = Math.max(0, ax7.exitLeft - dt);
      if (ax7.rearBroken && ax7.pendingSkids > 0 && ax7.skidLeft <= 0 && thr && aTyre > 0 && v > 4 && ax7.exitLeft > 0) {
        ax7.pendingSkids--; ax7.skidN++; ax7.skidLeft = AXLE7.skidS; skidStart7 = true;
        ax7.events.push({ type: 'u7_effect', axis: 'rear', reason: 'force_attack_exit', trigger: { forceN: ax7.forceN, skidN: ax7.skidN }, effect: 'single_exit_skid', duration: AXLE7.skidS, driveK: AXLE7.skidDrive });
      }
      if (ax7.skidLeft > 0) { skidK7 = AXLE7.skidDrive; if (aTyre > 0) aTyre *= skidK7; ax7.skidLeft = Math.max(0, ax7.skidLeft - dt); }
    }
    const latCap = Math.sqrt(Math.max(0, mu * mu - aTyre * aTyre));
    const over = absD > latCap, f = over ? latCap / absD : 1;
    const slip = over ? (absD - latCap) / mu : 0, slipC = Math.min(slip, M2.G1.slip_cap);
    // (10) impl-6 车尾滑移层（规则见 config.js M2.SLIDE）
    const aLat0 = aD * f, drive = Math.max(0, aTyre), brk = ctrl.pedal === 'brake' ? Math.max(0, -aTyre) : 0;
    const ur = mu > 0 ? Math.hypot(aLat0, dk * drive + (P.brake_rear != null ? P.brake_rear : 0.35) * brk) / (mu * rb) : 0;
    const latShare = mu > 0 ? Math.min(1, Math.abs(aLat0) / (SL.lat_share * mu)) : 0;   // 直线上后轴超限 = 原地打滑（掉推进），转弯中超限才甩尾
    if (drive > 0) aTyre = drive * Math.max(SL.drive_floor, 1 - SL.drive_loss * sb - SL.ws_loss * Math.max(0, ur - 1));
    const aLat = aLat0 * (1 - SL.lat_loss * sb);
    const resist = v > 0 ? (c.q11Physics ? 1.10 : 1) * ((c.r12DragK || 1) * (c.windL3 ? M2.windPhysics.drag(c, P).aero : P.drag_k * v * v * (1 - (c.r7Tow ? Math.min(0.6, Math.min(0.6, M2.DRAFT.max_reduction * (P.draft_gain || 1) * (c.dgK || 1) * draft) + c.r7Tow) : Math.min(0.6, M2.DRAFT.max_reduction * (P.draft_gain || 1) * (c.dgK || 1) * (c.r12DraftK || 1) * draft))) * (sdr ? 1 + BT.sd_drag * sdr : 1)) + P.roll) + (S.grass_roll * Math.min(1, v / S.grass_ramp_v) + S.grass_lin * v) * n4 + P.scrub_k * slipC + SL.scrub * sb + (spin ? SL.spin_decel : 0) + (c.r11Runoff && (c.out || 0) > 0.5 ? (c.out - 0.5) / 3.5 * c.r11Runoff : 0) + (c.r12Scrub || 0) : 0;   // EXP-07A c.r12Scrub: front-tyre overload scrub (R12 player, default; never set with ?lock12=old)   // Q18 R11 run-off drag (wide = slow, whatever the pedal)
    if (ax7 && baseTyre7 != null && mu > 0) {
      // 同一初态下“不部署”的真实净推进：包括摩擦圆、旧车尾限流和推头阻力。
      // 最后削净增益，避免先削请求力反而被旧 ws_loss 抵消；电耗仍照扣（损失不是返电）。
      const bt = baseTyre7 > 0 ? baseTyre7 * skidK7 : baseTyre7;
      const blc = Math.sqrt(Math.max(0, mu * mu - bt * bt)), bl = Math.min(absD, blc);
      const bu = Math.hypot(bl, dk * Math.max(0, bt)) / (mu * rb);
      const bd = bt > 0 ? bt * Math.max(SL.drive_floor, 1 - SL.drive_loss * sb - SL.ws_loss * Math.max(0, bu - 1)) : bt;
      const bsp = Math.min(Math.max(0, absD - blc) / mu, M2.G1.slip_cap);
      const bnet = bd - resist - (v > 0 ? P.scrub_k * (bsp - slipC) : 0), gain = Math.max(0, aTyre - resist - bnet);
      ax7.lastDeployGain = gain * ax7.deployK; ax7.lastDeployLost = gain * (1 - ax7.deployK);
      if (ax7.rearBroken && gain > 0) { aTyre -= gain * (1 - AXLE7.deployK);
        if (!ax7.seen.deployLoss) { ax7.seen.deployLoss = true; ax7.events.push({ type: 'u7_effect', axis: 'rear', reason: 'deployment', trigger: { gain }, effect: 'actual_net_accel_gain_x0.5', gain: gain * AXLE7.deployK, lost: gain * (1 - AXLE7.deployK) }); }
      }
    }
    const v1 = Math.max(0, v + (aTyre - resist) * dt);
    c.v = v1;
    c.th = c.th + v1 / P.wheelbase * tanD * f * (1 - SL.lat_loss * sb) * dt;
    c.x = c.x + v1 * Math.cos(c.th) * dt;
    c.y = c.y + v1 * Math.sin(c.th) * dt;
    const dirtyW = dirty > 0 && mu > 0 ? 1 + M2.DIRTY.wear * dirty * Math.min(1, Math.abs(aLat) / (0.5 * mu)) : 1;   // impl-7：弯中跟车多磨胎
    if (c.q13Tyre) M2.q13Tyres.integrate(c, P, ctrl, dt, (v + v1) * 0.5, Math.hypot(aTyre, aLat), slipC, sb, deploying7, dirty, aLat);
    else c.wear = Math.min(1, c.wear + P.wear_rate * (c.wearK || 1) * dirtyW * (wx ? wx.w : 1) * ((ctrl.pedal === 'brake' && P.brake_wear ? P.brake_wear : 1) * (W.k_force * Math.hypot(aTyre, aLat) + W.k_slip * slipC) + SL.k_wear * sb) * dt);   // impl-8 wearK：玩家车由车手开时 = 车手保胎 × 节奏（自己开 = 1）；impl-9 wx.w：雨胎在干路面上过热
    // β 的更新（用本步开始时的量算目标，确定、与帧率无关的一阶趋近）
    let beta1;
    if (spin) {
      beta1 = beta0 + spin * SL.spin_rate * dt;
      if (v1 < SL.spin_end_v || Math.abs(beta1) > SL.spin_max) { c.th = c.th + beta1; beta1 = 0; c.spin = 0; c.spinEnd = (c.spinEnd || 0) + 1; }
    } else {
      const dir = absD > 1e-6 ? Math.sign(aD) : (beta0 !== 0 ? Math.sign(beta0) : 0);
      let bt = dir * SL.gain * Math.max(0, ur - 1) * latShare * Math.min(1, v / SL.fade_v);
      const cs = beta0 !== 0 && c.delta * beta0 < 0 && Math.abs(c.delta) > SL.cs_frac * dmax;   // 反打方向
      if (cs) bt = 0;
      const grow = Math.abs(bt) > Math.abs(beta0) && bt * beta0 >= 0;
      const tau = grow ? SL.tau_up : (cs ? SL.tau_cs : SL.tau_down);
      beta1 = beta0 + (bt - beta0) * Math.min(1, dt / tau);
      if (Math.abs(beta1) > SL.spin_at && v1 > SL.spin_end_v) { c.spin = Math.sign(beta1); c.spinN = (c.spinN || 0) + 1; }
    }
    if (skidStart7) beta1 += (Math.sign(aD) || Math.sign(beta0) || 1) * AXLE7.skidBeta;
    c.beta = beta1; c.ur = ur;
    if (ax7 && dt > 0 && v > 4 && !spin) {
      const scale = P.wear_rate * (c.wearK || 1) * (wx ? wx.w : 1), lat = mu > 0 ? Math.min(1, Math.abs(aLat) / mu) : 0;
      const hard = ctrl.pedal === 'brake' ? Math.max(0, Math.min(1, (brk / P.brake_max - 0.55) / 0.45)) : 0;
      axle7Add(c, 'front', scale * AXLE7.frontBrake * hard * Math.min(1.5, v / 14) * dt, 'actual_heavy_brake', { brk, v });
      axle7Add(c, 'front', scale * AXLE7.frontCorner * lat * lat * dt, 'actual_corner_load', { aLat, mu });
      if (thr && drive > 0 && deploying7 && ax7.exitLeft > 0) axle7Add(c, 'rear', scale * AXLE7.rearExit * Math.min(1, drive / Math.max(1, P.accel_max)) * (0.25 + 0.75 * lat) * dt, 'actual_exit_deployment', { drive, aLat, energy: !!en, ot });
    }
    if (P.turbo) {
      const b = c.boost || 0, cap = 1 + P.turbo_over * draft;
      c.boost = thr ? (b < cap ? Math.min(cap, b + dt / P.turbo_spool_s * (1 + (P.turbo_draft_k - 1) * draft)) : Math.max(cap, b - dt / P.turbo_drop_s)) : Math.max(0, b - dt / P.turbo_drop_s);
    }
    if (P.ers_cap > 0 && !en) {
      if (dep) c.ers = Math.max(0, c.ers - P.ers_power * dt);
      else if (ctrl.pedal === 'brake' && aTyre < 0) c.ers = Math.min(P.ers_cap, (c.ers || 0) + P.ers_harvest * (-aTyre) * v * dt);
    }
    if (en) enAcct(c, en, ctrl, eDep, thr, aTyre, v, dt, eW);
    c.deploy = en ? eDep : dep;
    c.aLat = aLat; c.aLon = dt > 0 ? (v1 - v) / dt : 0; c.slip = slip; c.mu = mu;
    c.gripUse = Math.min(M2.G1.grip_use_cap, Math.hypot(aReq, aD) / mu);
    if(ctrl.q16)c.q16Physics={model:'q16-paid-traction-v1',speedBefore:v,speedAfter:v1,
      throttle:thr?(tv??1):0,brake:ctrl.pedal==='brake'?(bv??1):0,brakeAccel:brk,
      driveRequest:aReq,actualTyreAccel:aTyre,lateralAccel:aLat,mu,rearBudget:rb,rearUse:ur,
      energyW:en&&eDep?eW:0,usefulDeployAccel:usefulDeploy16,exitBridge:!!(en&&en.q16Exit),tcOn:!!c.tcOn};
  }
  /* impl-11 电能层的电量记账（carStepG1 末尾调用；只在 c.en 存在 = spec.energy 开着时）：
   *   部署中：E −= dW·dt；否则刹车回收 k_brake × 回收倍数 × 制动减速度 × 速度，收油滑行（v > coast_v）回收 k_coast × 回收倍数 × 发动机阻力 × 速度；
   *   回收受本圈上限 lapCap（过检测线清零）与电池容量限制。c.ers = E（轨迹第 o+13 列与 HUD 用）。 */
  function enAcct(c, en, ctrl, eDep, thr, aTyre, v, dt, eW) {
    const EN = M2.ENERGY;
    if (eDep) { const d = Math.min(en.E, (c.r12Drain > 0 ? c.r12Drain : eW) * dt); en.E -= d; en.used += d; }   // Q18 R12: a latched pulse has a fixed, displayed price
    else if (aTyre < 0 && v > 0) {
      let h = 0;
      if (ctrl.pedal === 'brake') h = EN.k_brake * en.hK * (c.r11Harvest || 1) * (-aTyre) * v * dt;   // R11: S = 2x harvest
      else if (!thr && v > EN.coast_v) h = EN.k_coast * en.hK * (-aTyre) * v * dt;
      if (c.r7HarvK != null) h *= c.r7HarvK;
      if (c.r12HarvK != null) h *= c.r12HarvK;   // Q18 R12.1: the player's battery is a scarce resource (pulses are earned under braking and in the tow)   // Q18 R7 领跑破风位回收微降（缺省没有这个键）
      h = Math.min(h, Math.max(0, en.lapCap - en.lapH), Math.max(0, en.cap - en.E));
      if (h > 0) { en.E += h; en.lapH += h; en.harvested += h; }
    }
    c.ers = en.E;
  }
  M2.carStepM0 = carStepM0; M2.carStepG1 = carStepG1;
  /* 新的 G1 车辆状态（供派生数据与测试使用） */
  const newCarState = o => Object.assign({ x: 0, y: 0, th: 0, delta: 0, v: 0, out: 0, kerb: 0, draft: 0, wear: 0, boost: 0, ers: 0, deploy: false, beta: 0, spin: 0, ur: 0, aLat: 0, aLon: 0, slip: 0, mu: 0, gripUse: 0 }, o || {});
  M2.newCarState = newCarState;

  function wheelsOut(T, c) {
    let out = 0;
    for (const w of CAR.wheels) { const p = bodyToWorld(c.x, c.y, c.th, w[0], w[1]); if (!T.onRoad(p[0], p[1])) out += 1; }
    return out;
  }
  /* impl-5：路外车轮数与其中压在路肩带上的车轮数（写入 c.out / c.kerb） */
  function setSurface(T, c) {
    let out = 0, kerb = 0;
    for (const w of CAR.wheels) { const p = bodyToWorld(c.x, c.y, c.th, w[0], w[1]); if (!T.onRoad(p[0], p[1])) { out += 1; if (T.kerbAt && T.kerbAt(p[0], p[1])) kerb += 1; } }
    c.out = out; c.kerb = kerb;
  }
  const bodyCenter = c => bodyToWorld(c.x, c.y, c.th, CAR.body_center[0], CAR.body_center[1]);
  /* impl-6：显示用的车身姿态——绕车身中心转过 β（物理位置与朝向仍是 x, y, th；镜头跟 th，不跟车身甩动） */
  function bodyPose(c) { const b = c.beta || 0; if (!b) return { bx: c.x, by: c.y, bth: c.th }; const bc = CAR.body_center[0], th = c.th + b; return { bx: c.x + bc * Math.cos(c.th) - bc * Math.cos(th), by: c.y + bc * Math.sin(c.th) - bc * Math.sin(th), bth: th }; }
  M2.bodyPose = bodyPose;

  // M1 诊断模式的显示判定：使用 M1 的固定全景镜头常数（与当前所选渲染镜头无关）
  const M1CAM = { w: 1920, h: 1080, ppu: 32, cx: 26.25, cy: 13.5, sinE: Math.sin(Math.PI / 3), cosE: Math.cos(Math.PI / 3) };
  const M1BODY = [[-CAR.rear_overhang, CAR.width / 2], [1 + CAR.front_overhang, CAR.width / 2], [1 + CAR.front_overhang, -CAR.width / 2], [-CAR.rear_overhang, -CAR.width / 2]];
  function inM1Viewport(c) {
    const hp = M1CAM.ppu * M1CAM.cosE * CAR.roof_height;
    for (const b of M1BODY) {
      const p = bodyToWorld(c.x, c.y, c.th, b[0], b[1]);
      const sx = M1CAM.w / 2 + M1CAM.ppu * (p[0] - M1CAM.cx), sy = M1CAM.h / 2 - M1CAM.ppu * M1CAM.sinE * (p[1] - M1CAM.cy);
      if (sx < 0 || sx > M1CAM.w || sy - hp < 0 || sy > M1CAM.h) return false;
    }
    return true;
  }

  const MODES = {
    practice: { rules: 'm2_practice', model: 'G1', recover: true, countdown: 0, ai: false, timeout_s: null, strict: false },
    race: { rules: 'm2_race', model: 'G1', recover: true, countdown: 3, ai: true, timeout_s: null, strict: false },
    diag: { rules: 'm1_strict', model: 'M0', recover: false, countdown: 0, ai: false, timeout_s: 120, strict: true },
  };
  M2.MODES = MODES;
  /* 一次驾驶的车辆配置：诊断模式固定为 M0（M1 继承参数，不接受改装，spec.parts 被忽略）；其余模式按零件解析 G1 参数。 */
  M2.configFor = spec => (MODES[spec.mode] && MODES[spec.mode].model === 'M0') ? M2.m0Config() : M2.resolveParts(spec.parts);
  const aiLevelOf = id => M2.RACE.ai_levels.find(l => l.id === id);

  // ---------------- 派生数据：用同一个 carStepG1 在虚拟直道/定圆上算出可比较的数字（不涉及赛道） ----------------
  const statCache = new Map();
  function derivedStats(P) {
    const key = JSON.stringify(P);
    if (statCache.has(key)) return statCache.get(key);
    const TH = { r: 0, pedal: 'throttle' }, BR = { r: 0, pedal: 'brake' };
    const lock = R => Object.assign({}, P, { delta_max_rad: Math.atan(P.wheelbase / R) });   // 把“打满”设成恰好对应半径 R 的转角
    function top(draft) {   // 从静止全程推进（不计磨损），直到 1 s 内速度变化 < 1e-7（最多 180 s）
      const c = newCarState({ draft }); let vPrev = -1;
      for (let i = 0; i < 180; i++) { for (let k = 0; k < 120; k++) { carStepG1(c, P, TH, H); c.wear = 0; } if (Math.abs(c.v - vPrev) < 1e-7) break; vPrev = c.v; }
      return c.v;
    }
    function brakeDist(v0) { const c = newCarState({ v: v0 }); let n = 0; while (c.v > 0 && n++ < 1e5) { carStepG1(c, P, BR, H); c.wear = 0; } return c.x; }
    function cornerSpeed(R, vTop) {   // 转角恰好对应半径 R、松开踏板走一步，slip = 0 的最大速度（二分）；不超过极速
      const PR = lock(R), ok = v => { const c = newCarState({ v, delta: PR.delta_max_rad }); carStepG1(c, PR, { r: 1, pedal: 'coast' }, H); return c.slip === 0; };
      if (ok(vTop)) return vTop;
      let lo = 0, hi = vTop; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
      return lo;
    }
    const top_speed = top(0), tgt = Math.min(10, 0.9 * top_speed);
    let c = newCarState({ ers: P.ers_cap || 0 }), n = 0; while (c.v < tgt && n < 1e5) { carStepG1(c, P, TH, H); c.wear = 0; n++; }   // 起步：电池满（与比赛起步相同）
    const t_0_to_10 = n * H;
    // 出弯：从 18 重刹到 6（涡轮泄压、电推回收），立刻全力推进到 14 的时间（这正是一个重刹慢弯的出口）
    c = newCarState({ v: Math.min(18, 0.98 * top_speed), boost: P.turbo ? 1 : 0, ers: 0 }); n = 0;
    while (c.v > 6 && n++ < 1e5) { carStepG1(c, P, BR, H); c.wear = 0; }
    n = 0; const vEx = Math.min(14, 0.95 * top_speed); while (c.v < vEx && n < 1e5) { carStepG1(c, P, TH, H); c.wear = 0; n++; }
    const exit_6_to_14 = n * H;
    // 路肩：速度 12、两个车轮压在路肩上、松开踏板，一步内比四轮在路面上多出的减速度
    const dec = (out, kerb) => { const q = newCarState({ v: 12, out, kerb }); carStepG1(q, P, { r: 0, pedal: 'coast' }, H); return (12 - q.v) / H; };
    const kerb_decel = dec(2, 2) - dec(0, 0);
    const corner_speed_R6 = cornerSpeed(6, top_speed), corner_speed_R15 = cornerSpeed(15, top_speed);
    // impl-6 出弯甩尾：R8 定圆、0.9 × 弯速、新胎，全油门 1.0 s（不收油、不反打）期间车尾滑移角 |β| 的最大值（度）
    let exit_slide_deg = 0;
    { const P8 = lock(8), v8 = 0.9 * cornerSpeed(8, top_speed), q = newCarState({ v: v8, delta: P8.delta_max_rad, ers: P.ers_cap || 0 });
      for (let i = 0; i < 120; i++) { carStepG1(q, P8, { r: 1, pedal: 'throttle' }, H); q.wear = 0; exit_slide_deg = Math.max(exit_slide_deg, Math.abs(q.beta) * 180 / Math.PI); if (q.spin) break; } }
    // 每圈磨损估计：固定的合成循环（不是赛道 B 的真实一圈），重复 3 次：
    //   直线全力推进 7 s → 制动到 0.95×R6 弯速 → R6 定圆 1.5 s → 直线推进 2 s → 制动到 0.95×R15 弯速 → R15 定圆 2 s
    //   （定圆中速度低于 0.95×弯速时推进，否则松开）
    c = newCarState();
    const run = (PP, ctl, steps) => { for (let i = 0; i < steps; i++) carStepG1(c, PP, typeof ctl === 'function' ? ctl() : ctl, H); };
    const hold = vc => () => ({ r: 1, pedal: c.v < 0.95 * vc && (c.ur || 0) < 1 ? 'throttle' : 'coast' });   // impl-6：车尾到极限就收油（与 AI 相同），否则合成循环里一直甩尾磨胎
    const slow = vc => { let g = 0; while (c.v > 0.95 * vc && g++ < 1e4) carStepG1(c, P, BR, H); };
    for (let rep = 0; rep < 3; rep++) {
      run(P, TH, 840); slow(corner_speed_R6);
      c.delta = 0; run(lock(6), hold(corner_speed_R6), 180);
      c.delta = 0; run(P, TH, 240); slow(corner_speed_R15);
      c.delta = 0; run(lock(15), hold(corner_speed_R15), 240);
      c.delta = 0;
    }
    // 进入衰退期约需圈数：合成循环每次的磨损 × CYCLE_TO_LAP（按默认车在赛道 B 上的脚本圈标定）换算成每圈磨损
    const perLap = c.wear / 3 * CYCLE_TO_LAP;
    const out = Object.freeze({ top_speed, draft_top_speed: top(1), t_0_to_10, exit_6_to_14, brake_dist_from_top: brakeDist(top_speed), brake_dist_from_12: brakeDist(12),
      corner_speed_R6, corner_speed_R15, kerb_decel, tyre_cliff_laps: perLap > 0 ? M2.TYRE.cliff_at / perLap : Infinity, exit_slide_deg });
    statCache.set(key, out);
    return out;
  }
  const CYCLE_TO_LAP = 2.25;
  M2.derivedStats = derivedStats;
  /* 每项派生数据在“默认配置 + 每次只换一个零件”的全部 13 种配置中的最小/最大值（供界面画对比条）。 */
  M2.statRanges = (function () {
    const cfgs = [{}]; for (const cat of M2.PARTS) for (const o of cat.options) if (o.id !== M2.DEFAULT_PARTS[cat.cat]) cfgs.push({ [cat.cat]: o.id });
    const all = cfgs.map(p => derivedStats(M2.resolveParts(p).params)), r = {};
    for (const k of Object.keys(M2.STAT_LABELS)) r[k] = { min: Math.min(...all.map(s => s[k])), max: Math.max(...all.map(s => s[k])) };
    return M2.deepFreeze(r);
  })();

  /* impl-9 风洞（纯函数，车库用）：一台车（零件 + 离地高度）的空气动力读数，以及晴 / 潮湿 / 积水下、三种轮胎的 R15 弯速。
   * 全部用比赛里同一个 carStepG1 算（离地高度的修正与 Run._mods 相同），所以风洞里看到的差别就是赛道上的差别。 */
  function rideMod(p, ride) {
    const R = ride && ride !== 'mid' ? M2.RIDE[ride] : null; if (!R) return p;
    return Object.freeze(Object.assign({}, p, { downforce_k: p.downforce_k * R.df, kerb_pen: p.kerb_pen * R.kerb, kerb_rear: p.kerb_rear * R.kerb_rear, ride }));
  }
  const tunnelCache = new Map();
  M2.windTunnel = function (parts, ride) {
    const cfg = M2.resolveParts(parts), key = cfg.config_id + '|' + (ride || 'mid');
    if (tunnelCache.has(key)) return tunnelCache.get(key);
    const R = M2.RIDE[ride || 'mid'] || M2.RIDE.mid, BT = M2.BATTLE, WX = M2.WEATHER, D = M2.DRAFT;
    const P = rideMod(cfg.params, ride), st = derivedStats(P), aero = cfg.parts.aero, C1 = P.kerb_pen === 0;
    const wake = BT.wake[aero] || 1, dsens = (BT.dsens[aero] || 1) * R.dsens;
    const cs = (PP, Rr, wx, vTop) => {
      const PR = Object.assign({}, PP, { delta_max_rad: Math.atan(PP.wheelbase / Rr) });
      const ok = v => { const c = newCarState({ v, delta: PR.delta_max_rad, wx }); carStepG1(c, PR, { r: 1, pedal: 'coast' }, H); return c.slip === 0; };
      if (ok(vTop)) return vTop; let lo = 0, hi = vTop; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; } return lo;
    };
    const tyres = [cfg.parts.tyre, 'I', 'W'], ws = [0, 0.4, 0.85], grid = [];
    for (const ty of tyres) { const PT = rideMod(M2.tyreParams(cfg.parts, ty), ride); grid.push(ws.map(w => cs(PT, 15, (w > 0 || M2.isWet(ty)) ? wxFor(ty, PT, w) : null, st.top_speed))); }
    const loss = la => M2.DIRTY.loss * Math.min(1, (BT.wake[la] || 1) * dsens), v14 = 14, df14 = P.downforce_k * v14 * v14;
    const out = { parts: cfg.parts, config_id: cfg.config_id, ride: ride || 'mid', ride_name: R.name, df: P.downforce_k, drag: P.drag_k, ld: P.downforce_k / P.drag_k,
      top: st.top_speed, top_draft: st.draft_top_speed, r15_dry: st.corner_speed_R15, r6_dry: st.corner_speed_R6, wake, dsens,
      follow_loss: { A0: loss('A0'), A1: loss('A1'), A2: loss('A2') }, follow_mu_loss14: df14 * loss('A0') / (P.grip + df14),
      draft_red: Math.min(0.6, D.max_reduction * (P.draft_gain || 1)), draft_range: D.d_max * (P.draft_range || 1), kerb: P.kerb_pen,
      aq: { dry: WX.aq_v.dry + R.aq + (C1 ? WX.aq_c1 : 0), I: WX.aq_v.I + R.aq + (C1 ? WX.aq_c1 : 0), W: WX.aq_v.W + R.aq + (C1 ? WX.aq_c1 : 0) },
      grid: { tyres, w: ws, r15: grid }, df_curve: [0, 4, 8, 12, 16, 20].map(v => [v, P.grip, P.downforce_k * v * v]) };
    tunnelCache.set(key, Object.freeze(out));
    return out;
  };

  class Run {
    /* spec: { mode, track, parts, run_id, ai_ids?, ai_level?, laps? }（全部写入日志，回放用同一 spec 重建）。laps：短赛圈数（impl-5，默认 M2.RACE.laps） */
    constructor(spec, opts) {
      opts = opts || {};
      const mode = MODES[spec.mode];
      if (!mode) throw new Error('unknown mode ' + spec.mode);
      const T = M2.tracks[spec.track];
      if (!T) throw new Error('unknown track ' + spec.track);
      if (spec.mode === 'race' && !T.closed) throw new Error('race needs closed track');
      if (spec.mode === 'diag' && spec.track !== 'roadV1') throw new Error('diag mode uses roadV1');
      if (spec.wind_physics != null && typeof spec.wind_physics !== 'boolean') throw new Error('bad wind_physics');
      this.spec = JSON.parse(JSON.stringify(spec));
      this.windPhysics = M2.windPhysics.eligible(spec);
      this.mode = mode; this.T = T; this.recording = opts.recording !== false;
      for (const key of ['pit_guard15', 'axle_cycle15', 'axle_care15']) if (spec[key] != null && typeof spec[key] !== 'boolean') throw new Error('bad ' + key);
      if (spec.axle_u7 != null && typeof spec.axle_u7 !== 'boolean') throw new Error('bad axle_u7 ' + spec.axle_u7);
      this.axleU7 = spec.axle_u7 === true && mode.model === 'G1';
      // 不反向打开 U7；诊断/练习/赛事挑战不误启新层。两个 spec 完全独立。
      const axle15OK = this.axleU7 && spec.mode === 'race' && T.closed && !spec.event && !spec.challenge;
      this.axleCycle15 = spec.axle_cycle15 === true && axle15OK;
      this.axleCare15 = spec.axle_care15 === true && axle15OK;
      if (spec.wear_mul != null && !(typeof spec.wear_mul === 'number' && spec.wear_mul >= 0.5 && spec.wear_mul <= 3)) throw new Error('bad wear_mul ' + spec.wear_mul);
      this.wearMul = spec.wear_mul != null && MODES[spec.mode] && MODES[spec.mode].model === 'G1' ? spec.wear_mul : 1;
if (spec.tyre13 != null && typeof spec.tyre13 !== 'boolean') throw new Error('bad tyre13 ' + spec.tyre13);
if (spec.punch13 != null && typeof spec.punch13 !== 'boolean') throw new Error('bad punch13 ' + spec.punch13);
this.tyre13 = !!spec.tyre13 && MODES[spec.mode] && MODES[spec.mode].model === 'G1';
this.punch13 = !!spec.punch13 && this.tyre13 && spec.mode === 'race'; this.heatEvents = [];   // impl-13 P3 D2 极致游戏性（决定 9，要求 tyre13；缺省关；规则见 config.js M2.PUNCH13）
M2.useTyre13(this.tyre13, this.punch13);   // impl-13：轮胎按约 12 圈重调（叠加层，规则见 config.js M2.TYRE13 / TYRE13P）   // impl-6 赛事条件：所有车的磨损速率 × wear_mul（换胎后照样生效）
      // impl-9 离地高度（玩家车的调校；对手为标准）
      if (spec.setup != null && !(typeof spec.setup === 'object' && (spec.setup.ride == null || M2.RIDE.order.indexOf(spec.setup.ride) >= 0))) throw new Error('bad setup ' + JSON.stringify(spec.setup));
      this.ride = spec.setup && spec.setup.ride && mode.model === 'G1' ? spec.setup.ride : 'mid';
      this.cfg = this._modCfg(M2.configFor(spec), 1, this.ride);
      this.aiLevel = null;
      if (mode.ai) {
        this.aiLevel = aiLevelOf(spec.ai_level != null ? spec.ai_level : M2.RACE.ai_level);
        if (!this.aiLevel) throw new Error('unknown ai_level ' + spec.ai_level);
      }
      if (spec.laps != null && !(Number.isInteger(spec.laps) && spec.laps >= 1 && spec.laps <= 20)) throw new Error('bad laps ' + spec.laps);
      this.laps = spec.mode === 'race' ? (spec.laps || M2.RACE.laps) : null;
      if (spec.pit_mand != null && typeof spec.pit_mand !== 'boolean') throw new Error('bad pit_mand ' + spec.pit_mand);
      this.pitMand = !!spec.pit_mand && spec.mode === 'race' && this.laps != null && this.laps >= M2.PIT13.mand_min_laps && mode.model === 'G1' && !!T.closed && !!T.pit;   // impl-13 P1：正赛必须进站一次（缺省关）
      // impl-7：随机种子、赛道事故等级、玩家策略模式、驾驶辅助（缺省值保持 impl-6 行为：无事故、手动进站、无辅助）
      if (spec.q11_duel != null && typeof spec.q11_duel !== 'boolean') throw new Error('bad q11_duel');
      this.q11Enabled = spec.q11_duel === true && spec.mode === 'race' && this.laps === (spec.q18_r11 === true && M2.Q18R11 ? M2.Q18R11.laps : 12) && spec.pilot === 'driver' && !spec.event && !spec.challenge;
      if (spec.seed != null && !(Number.isInteger(spec.seed) && spec.seed >= 0 && spec.seed < 2147483648)) throw new Error('bad seed ' + spec.seed);
      if (spec.incidents != null && !Object.prototype.hasOwnProperty.call(M2.INCIDENTS.levels, spec.incidents)) throw new Error('bad incidents ' + spec.incidents);
      if (spec.strategy != null && ['auto', 'advise', 'manual'].indexOf(spec.strategy) < 0) throw new Error('bad strategy ' + spec.strategy);
      this.seed = spec.seed != null ? spec.seed : 1;
      if (spec.fair_rng != null && typeof spec.fair_rng !== 'boolean') throw new Error('bad fair_rng ' + spec.fair_rng);
      this.fairRng = !!spec.fair_rng && spec.mode === 'race';   // impl-13 P3 公平骰子：比赛中的签按键取数（缺省关 = 原来的随机数流，与 impl-12 逐位一致）
      if (spec.strat13 != null && typeof spec.strat13 !== 'boolean') throw new Error('bad strat13 ' + spec.strat13);
      this.s13 = !!spec.strat13 && spec.mode === 'race'; if (spec.fb13 != null && typeof spec.fb13 !== 'boolean') throw new Error('bad fb13 ' + spec.fb13); this.fb13 = !!spec.fb13 && this.s13 && this.punch13; this.fbst = null;   // impl-13 P4 D3 明确反馈（要求 strat13 + punch13；缺省关）
        // impl-13 P3 D4 车手报信息与请示（只在车手开、有经理层时生效；缺省关）
      this.strategy = spec.mode === 'race' ? (spec.strategy || 'manual') : 'manual';
      this.assist = { side: !!(spec.assist && spec.assist.side) && MODES[spec.mode].model === 'G1' };
      if (spec.assist && spec.assist.escort && MODES[spec.mode].model === 'G1') this.assist.escort = true;   // impl-10 护航（缺省没有这个键 → impl-9 日志的 summary 不变）
      if (spec.assist && spec.assist.save && MODES[spec.mode].model === 'G1') this.assist.save = true;   // impl-10 稳车
      if (spec.assist && spec.assist.cue && MODES[spec.mode].model === 'G1') this.assist.cue = true;   // impl-10 记功：险过 / 救回来了（弹字与事件；险过给对手加压迫值）
      if (spec.assist && spec.assist.traction && MODES[spec.mode].model === 'G1') this.assist.traction = true;   // impl-11 P3 出弯牵引辅助（缺省没有这个键 → summary 不变）
      if (spec.pedal != null && typeof spec.pedal !== 'boolean') throw new Error('bad pedal ' + spec.pedal);
      this.pedal = !!spec.pedal && MODES[spec.mode].model === 'G1';   // impl-11 P3 踏板渐变（只作用于玩家自己开）
      if (spec.assist && spec.assist.steer && MODES[spec.mode].model === 'G1') this.assist.steer = true;   // impl-9 速度感应转向（缺省没有这个键 → impl-8 日志的 summary 不变）
      // impl-9 缠斗规则（短赛 / 赛事）与天气
      if (spec.battle != null && typeof spec.battle !== 'boolean') throw new Error('bad battle ' + spec.battle);
      this.battle = !!spec.battle && !!mode.ai;
      // impl-11 电能博弈层（缺省关；只在有对手的 G1 比赛里）
      if (spec.energy != null && typeof spec.energy !== 'boolean') throw new Error('bad energy ' + spec.energy);
      // impl-11 P4 比赛性格（缺省不存在）：energy / pack 开电能层与经理层，classic 关；random 按种子抽一种
      if (spec.rules_style != null && M2.STYLES.order.indexOf(spec.rules_style) < 0) throw new Error('bad rules_style ' + spec.rules_style);
      this.rulesStyle = spec.rules_style != null && !!mode.ai && mode.model === 'G1' ? resolveStyle(spec.rules_style, this.seed) : null;
      const stE = this.rulesStyle != null && this.rulesStyle !== 'classic';
      if (this.rulesStyle != null && spec.energy != null && !!spec.energy !== stE) throw new Error('rules_style ' + spec.rules_style + ' conflicts with energy ' + spec.energy);
      this.energy = (stE || !!spec.energy) && !!mode.ai && mode.model === 'G1';
      // impl-11 P2 经理层（缺省关；要求电能层）：车手无线电、放他过再反超、能力值与电能的耦合、Q 不要求缠斗规则。spec.radio = false 只关无线电
      if (spec.manager != null && typeof spec.manager !== 'boolean') throw new Error('bad manager ' + spec.manager);
      if (spec.radio != null && typeof spec.radio !== 'boolean') throw new Error('bad radio ' + spec.radio);
      if (spec.mgr_advice != null && typeof spec.mgr_advice !== 'boolean') throw new Error('bad mgr_advice');
      if (spec.radio_profile_q8 != null && typeof spec.radio_profile_q8 !== 'boolean') throw new Error('bad radio_profile_q8');
      this.manager = this.energy && (spec.manager != null ? !!spec.manager : stE);
      // impl-12 三条线（缺省关；只在有对手的 G1 闭环比赛里）：对手与你的车手按快线 / 守线 / 雨线开；湿路上橡胶走线变滑、干线跟着橡胶走线；
      //   调试滑块 this.tune（界面动作 tune，记进日志、回放重现）
      if (spec.lines != null && typeof spec.lines !== 'boolean') throw new Error('bad lines ' + spec.lines);
      this.lines = !!spec.lines && !!mode.ai && mode.model === 'G1' && !!T.closed;
      if (this.lines) { this.tune = {}; for (const k of Object.keys(M2.TUNE12)) if (M2.TUNE12[k].mod === 'lines') this.tune[k] = M2.TUNE12[k].def; this.tunes = []; this.lineSw = 0; }
      // impl-12 攻防猜拳（缺省关；要求三条线）：憋 → 出手三选一 → 按克制表抽签（规则见 config.js M2.DUEL12）；抽签用单独的随机数流 duRng
      if (spec.duel != null && typeof spec.duel !== 'boolean') throw new Error('bad duel ' + spec.duel);
      this.duel = this.lines && !!spec.duel && !this.q11Enabled;
      if (this.duel) { for (const k of Object.keys(M2.TUNE12)) if (M2.TUNE12[k].mod === 'duel') this.tune[k] = M2.TUNE12[k].def; this.duels = []; this.duN = 0; this.duOvN = 0; this.duRng = mulberry(((this.seed * 2246822519) + 41 * 3266489917 + 17) >>> 0); }
      const wk = spec.weather != null ? spec.weather : 'dry';
      if (spec.wx_ramp != null && typeof spec.wx_ramp !== 'boolean') throw new Error('bad wx_ramp ' + spec.wx_ramp);   // impl-13 P2：雨先小后大（缺省关）
      this.wxRamp = !!spec.wx_ramp;
      if (['dry', 'shower', 'rain', 'drying', 'random', 'gamble'].indexOf(wk) < 0) throw new Error('bad weather ' + wk);
      this.wxPlan = mode.model === 'G1' && wk !== 'dry' ? weatherPlan(wk, spec.seed != null ? spec.seed : 1, this.laps || 6, this.wxRamp) : null;
      this.wet = !!(this.wxPlan && this.wxPlan.kind !== 'dry'); this.wxNow = null; this.wxFc = [];
      if (spec.tyre_age14 != null && typeof spec.tyre_age14 !== 'boolean') throw new Error('bad tyre_age14 ' + spec.tyre_age14);
      this.age14 = spec.tyre_age14 === true && spec.mode === 'race' && !spec.event && !spec.challenge && this.laps === (spec.q18_r11 === true && M2.Q18R11 ? M2.Q18R11.laps : M2.AGE14.laps) && mode.model === 'G1' && !!T.closed && !!T.pit && wk === 'dry';
      if (spec.soft5_q10 != null && typeof spec.soft5_q10 !== 'boolean') throw new Error('bad soft5_q10');
      this.age14Caps = M2.age14CapsQ10(spec);
      this.q12Route = spec.q12_route == null ? null : M2.Q12_STRATEGY.routes[spec.q12_route];
      if (spec.q12_route != null && (!this.q12Route || !this.age14 || (spec.parts && spec.parts.tyre || 'T0') !== this.q12Route.start)) throw new Error('q12_route requires matching start tyre and dry 12-lap tyre_age14 race');
      this.q13Tyres = spec.q13 === true && !!this.q12Route && this.age14 && this.laps === (spec.q18_r11 === true && M2.Q18R11 ? M2.Q18R11.laps : 12);
      if (this.q13Tyres && !M2.q13Tyres) throw new Error('Q13 requires src/q13_tyres.js before sim.js');
      // 1.5 P1：严格 true 且法定胎龄实际生效才启用；公共布尔校验由包装/集成层统一登记。
      this.pitGuard15 = spec.pit_guard15 === true && this.age14;
      // impl-12 P3 雨分 3 区（缺省关；只在有天气的闭环比赛里）：雨一块一块推过赛道（规则见 config.js M2.WXZ12，实现见 weather2.js M2.wxz）。
      //   没开三条线也能开；滑块 wz_*（改了从头重挂各区）借用 this.tune
      if (spec.wx_zones != null && typeof spec.wx_zones !== 'boolean') throw new Error('bad wx_zones ' + spec.wx_zones);
      this.wxz = !!spec.wx_zones && this.wet && !!T.closed;
      if (this.wxz) {
        if (!this.tune) { this.tune = {}; this.tunes = []; }
        for (const k of Object.keys(M2.TUNE12)) if (M2.TUNE12[k].mod === 'wxz') this.tune[k] = M2.TUNE12[k].def;
        this.wxSeed = spec.seed != null ? spec.seed : 1; this.wzLv = null; this.wzS = null; this.wzFirst = [null, null, null]; this.wzMax = 0;
        this._wzAttach();
      }
      // impl-13 P2 雨前预警（缺省关；要求有天气的闭环比赛）：玩家每次过线看一次预报，大字走快照 wxt.big；滑块 wx_warn_laps / wx_warn_p 借用 this.tune
      if (spec.pit_cond != null && typeof spec.pit_cond !== 'boolean') throw new Error('bad pit_cond ' + spec.pit_cond);
      if (spec.rain_plan != null && M2.PITC13.plans.indexOf(spec.rain_plan) < 0) throw new Error('bad rain_plan ' + spec.rain_plan);
      this.pitCond = !!spec.pit_cond && this.wet && spec.mode === 'race' && mode.model === 'G1' && !!T.closed && !!T.pit;   // impl-13 P3 预约进站 + 雨天预案（缺省关）
      if (spec.wx_tell != null && typeof spec.wx_tell !== 'boolean') throw new Error('bad wx_tell ' + spec.wx_tell);
      this.wxTell = !!spec.wx_tell && this.wet;
      if (this.wxTell) {
        if (!this.tune) { this.tune = {}; this.tunes = []; }
        for (const k of Object.keys(M2.TUNE13)) if (M2.TUNE13[k].mod === 'wxt') this.tune[k] = M2.TUNE13[k].def;
        this.wxBig = null; this.wxBigN = 0; this.wxWarned = false; this.wxLastK = null;
        const w0 = this.wxz ? M2.wxz.meanS(this.wxPlan, M2.wxz.states(this.wxPlan, 0), 0) : weatherAt(this.wxPlan, 0);
        this.wxArmed = !(w0.rain > 0) && w0.Wl < M2.WX13.rearm_wl;   // 开局是干路面且没在下雨才布防
      }
      // 起步胎：缺省 / 'auto' = 有天气时按开局两圈的预报积水选（与 AI 同一规则）；'dry' = 坚持车库里的干胎（赌雨停）；'I' / 'W' = 半雨 / 全雨
      if (spec.start_tyre != null && !((M2.isWet(spec.start_tyre) || spec.start_tyre === 'auto' || spec.start_tyre === 'dry') && mode.model === 'G1')) throw new Error('bad start_tyre ' + spec.start_tyre);
      this.holdUntilK = null; this.orders = []; this.pressErrs = []; this.pressDraws = []; this.lastPress = null; this.nemeses = []; this.otUses = []; this.steerStat = null;
      this.incLevel = spec.mode === 'race' && spec.incidents ? M2.INCIDENTS.levels[spec.incidents] : null;
      this.sc = null; this.scPeriods = []; this.crashes = []; this.incidents = []; this.mistakes = []; this.cushions = 0; this.cushionLogK = {};
      this.escortN = 0; this.escLogK = -1e9; this.escLastK = -1e9; this.saveN = 0; this.saveK = null; this.catchN = 0; this.catchK = null; this.catchW = null; this.lastCatch = null;
      this.nmN = 0; this.nmK = null; this.nmBest = 0; this.nmCombo = 0; this.nmLastT = -1e9; this.nmS = {}; this.wxLvl = null; this.wxLine = false; this.wxLog = []; this.wxLogLap = null;
      this.assistSide = 0; this.assistLogK = -1e9; this.engP = null; this.engCall = null; this.engCalls = []; this.notice = null; this.contactTierK = {};
      // impl-8 驾驶方式：pilot = 'self' 自己开 / 'driver' 招募的车手开；driver = 车手 id（短赛 / 赛事才有；比赛中按 C 切换，在下一个网格点生效）
      if (spec.pilot != null && ['self', 'driver'].indexOf(spec.pilot) < 0) throw new Error('bad pilot ' + spec.pilot);
      const drvDef = spec.driver != null ? (M2.DRIVERS || []).find(d => d.id === spec.driver) : null;
      if (spec.driver != null && !drvDef) throw new Error('unknown driver ' + spec.driver);
      if (spec.pilot === 'driver' && !drvDef) throw new Error('pilot driver needs spec.driver');
      this.pilot = mode.ai && spec.pilot === 'driver' && drvDef ? 'driver' : 'self'; this.pilotReq = null;
      this.pilotSwitches = []; this.selfTicks = 0; this.driverTicks = 0; this.paceChanges = 0;
      this.q18f = this.spec.q18_flags && typeof this.spec.q18_flags === 'object' ? this.spec.q18_flags : {};   // Q18 四订单开关（缺键 = 关 = 基线行为）
      this.q18Brake = { player: 0, rescue: 0, driver: 0, auto: 0, unknown: 0, total: 0 };   // q18.0.brakesrc：玩家车 pedal=2 的 tick 按来源累加（只观测）
      this.yieldsAll = []; this.lastYield = null;
      this.time_limit_s = spec.mode === 'race' ? Math.max(M2.RACE.time_limit_s, (M2.RACE.time_per_lap_s || 0) * this.laps) : null;
      const nG = T.gates.length;
      // Q18 DIAG-04 short scene: spec.q18_diag_laps (1..7, R12 only) moves the chequered flag earlier; every other rule still sees laps = 8. Absent = unchanged.
      const diagLaps = spec.q18_r12 === true && Number.isInteger(spec.q18_diag_laps) && spec.q18_diag_laps >= 1 && spec.q18_diag_laps < (this.laps || 0) ? spec.q18_diag_laps : null;
      this.passesToFinish = T.closed ? (spec.mode === 'race' ? 1 + (diagLaps || this.laps) * nG : Infinity) : nG;
      this.log = { inputs: [], events: [], trace: [] };
      this.t = 0; this.k = 0; this.phase = mode.countdown ? 'COUNTDOWN' : 'READY';
      this.Hs = {}; if (this.r11) this.r11.held = 0; this.Cs = {}; this.resumeTo = null; this.pauseReason = null; this.tooSmall = !!spec.too_small_at_start;
      this.kGo = mode.countdown ? Math.round(mode.countdown / H) : null;   // 短赛：倒计时结束 tick
      this.tW = null;   // 练习/诊断：首次 W 的时刻（计时起点）
      this.end = null; this.camEpoch = 0; this.recoveries = 0;
      this.playerFinishK = null;
      this.overtakes = []; this.lastOvertake = null; this.defends = []; this.lastDefend = null; this.contactLogK = {}; this.contactTouchK = {}; this.order = {}; this.attack = {};
      this.cars = [];
      const grid = M2.GRID[spec.track] || {};
      const pl = spec.mode === 'race' ? grid.player : [T.start_s, 0];
      this.cars.push(this._mkCar('P', '你', true, this.cfg, pl[0], pl[1], null));
      if (mode.ai) {
        const ids = spec.ai_ids || M2.RACE.ai_ids || M2.AI.map(a => a.id);
        if (ids.length > grid.ai.length) throw new Error('too many ai for grid ' + ids.length);
        ids.forEach((id, i) => {
          const a = M2.AI.find(z => z.id === id);
          if (!a) throw new Error('unknown ai ' + id);
          const drv = a.drv || { who: a.name, style: '', pace: 1, aggr: 0.5, tyre: 1, err: 0.2, react: 0.2 };
          const aiParts = this.age14 ? Object.assign({}, a.parts, { tyre: M2.ai.age14StartTyre(drv) }) : a.parts;
          const c = this._mkCar(a.id, a.name, false, this._modCfg(M2.resolveParts(aiParts), drv.tyre), grid.ai[i][0], grid.ai[i][1], a);
          // impl-7 车手：节奏乘到抓地/制动使用比例；侵略性决定防守、变道时机与要求的空当；保胎乘到磨损速率（换胎后照样生效）
          const lv = this.aiLevel;
          c.tyreMul = drv.tyre; c.ai.drv = drv;
          const dpk = this.spec.q18_r9 === true && M2.Q18R9 ? 1 + (drv.pace - 1) * M2.Q18R9.aiPaceSpread : drv.pace;   // Q18 R9: the field's pace spread is halved (a pack you can stay in touch with)
          const k12 = this.spec.q18_r12 === true && this.spec.q18_r11 === true && M2.Q18R12 ? M2.Q18R12 : null, dpk12 = k12 ? (1 + (dpk - 1) * (1 - k12.aiConv)) * k12.aiPaceK : dpk;   // R12.1: AI pace convergence / field pace (AI only; no vehicle params -> nothing to mirror)
          const cap12 = k12 && k12.aiUseCap ? k12.aiUseCap : 0.99;
          c.ai.lv = { id: lv.id, name: lv.name, grip_use: Math.min(cap12, lv.grip_use * dpk12), brake_use: Math.min(cap12, lv.brake_use * dpk12), defend: !!lv.defend && drv.aggr >= 0.4 };
          c.ai.ctl = Object.assign({}, a.ctl, { pass_gap_base: a.ctl.pass_gap_base * (0.8 + 0.4 * drv.aggr), side_clear_gap: a.ctl.side_clear_gap * (1.15 - 0.3 * drv.aggr),
                                                 yield_overlap: (a.ctl.yield_overlap || 0) * (1.25 - 0.5 * drv.aggr) });   // impl-8：越激进越晚让线
          c.ai.rng = mulberry((this.seed * 2654435761 + (i + 1) * 40503) >>> 0); c.ai.lapSeen = 0; c.ai.mistake = null;
          c.rating = M2.aiRatings ? M2.aiRatings(drv, lv) : null; c.ovr = c.rating ? M2.driverOvr(c.rating) : null;   // impl-8：只用于显示
          this.cars.push(c);
        });
      }
      if (mode.ai && drvDef) this._mkAgent(this.cars[0], drvDef);
      // impl-11 P4 大集团：尾流加强（draft_gain × 1.5、d_max × 1.4）、脏空气 × 0.5；发车位（缺省不存在 = 末位）
      this.packK = null;
      if (this.rulesStyle === 'pack') { this.packK = M2.STYLES.pack; for (const c of this.cars) c.dgK = this.packK.draft_gain; }
      if (spec.start_pos != null && M2.STYLES.start.order.indexOf(spec.start_pos) < 0) throw new Error('bad start_pos ' + spec.start_pos);
      this.startPos = spec.start_pos != null && spec.mode === 'race' && !!mode.ai && mode.model === 'G1' ? spec.start_pos : null;
      this.gridOrder = null;
      if (this.startPos) this._seatCars(this.startPos);
      // impl-9：每辆车自己的压迫抽签随机数（独立于失误抽签，不改变 impl-8 的抽签顺序）；玩家车的离地高度；起步雨胎
      this.cars.forEach((c, i) => { c.prng = mulberry((((spec.seed != null ? spec.seed : 1) * 2246822519) + (i + 1) * 3266489917) >>> 0); c.ride = c.isPlayer ? this.ride : 'mid'; });
      if (this.pitCond) { const P0 = this.player(); P0.rainPlan = this.spec.rain_plan || 'manual'; P0.pcRes = null; P0.pcWhy = null; this.pcLog = []; }   // impl-13 P3：你的车的雨天预案与预约
      if (this.fairRng) { this.fairIx = new Map(this.cars.map((c, i) => [c, i])); this.fairC = new Map(); this.fairLog = { n: 0, kinds: {}, last: [] }; }   // impl-13 P3：车的序号（发车排好之后）与同键计数；fairLog 只是 F4 透视用的抽签记录（不参与模拟）
      if (this.wxPlan && this.wxPlan.v2) this.cars.forEach((c, i) => { const r = mulberry((((spec.seed != null ? spec.seed : 1) * 2654435761) + (i + 1) * 97003 + 5) >>> 0), u = r(), ag = c.ai && c.ai.drv && c.ai.drv.aggr != null ? c.ai.drv.aggr : 0.5; c.wxRisk = c.isPlayer ? 0 : Math.max(-1, Math.min(1, (ag - 0.5) * 1.6 + (u - 0.5) * 0.8)); });   // impl-10：雨胎倾向 ∈ [−1, 1]：> 0 愿意提前换雨胎
      // impl-12 P4（缺省关）：进站性格 spec.pit_style / 6 个维修位 spec.pit_boxes 只在有对手、有维修道的 G1 闭环比赛里；车手档案 spec.profile 要求攻防猜拳。
      //   抽签 M2.p4Draw（单独的随机数流，车库与比赛共用）；滑块 ps_* / pf_* 借用 this.tune；赌天气（v2）里对手的雨胎倾向改由性格给
      for (const kk of ['pit_style', 'pit_boxes', 'profile']) if (spec[kk] != null && typeof spec[kk] !== 'boolean') throw new Error('bad ' + kk + ' ' + spec[kk]);
      const p4ok = !!mode.ai && mode.model === 'G1' && !!T.closed && !!T.pit;
      this.pitStyle = !!spec.pit_style && p4ok; this.pitBoxes = !!spec.pit_boxes && p4ok; this.profile = !!spec.profile && !!this.duel;
      if (this.pitStyle || this.profile) {
        if (!this.tune) { this.tune = {}; this.tunes = []; }
        for (const kk of Object.keys(M2.TUNE12)) { const md = M2.TUNE12[kk].mod; if ((md === 'pit' && this.pitStyle) || (md === 'prof' && this.profile)) this.tune[kk] = M2.TUNE12[kk].def; }
        const dr = M2.p4Draw(this.seed, this.cars.filter(c => c.ai).map(c => c.id));
        for (const c of this.cars) if (c.ai) { if (this.pitStyle) c.ps = Object.assign({}, dr.ps[c.id]); if (this.profile) c.prof = Object.assign({}, dr.prof[c.id]); }
        if (this.pitStyle) {
          this.p4 = { covers: [], floors: [], flips: [], warns: [], fam: [], snaps: [], wetByLap: {}, lead: null, firstRainK: null, firstRainLap: null, famLap: null };
          if (this.wxPlan && this.wxPlan.v2) for (const c of this.cars) if (c.ps) c.wxRisk = Math.max(-1, Math.min(1, M2.PIT4.risk[c.ps.ps] + c.ps.j));
        }
      }
      if (this.pitBoxes) this._boxInit();
      if (spec.start_tyre && M2.isWet(spec.start_tyre)) this._setTyre(this.cars[0], spec.start_tyre);
      if (this.wet) {
        const fc = weatherForecast(this.wxPlan, 0, 1, Math.min(2, this.laps || 2)), w = fc.reduce((s, x) => s + x.Wl, 0) / Math.max(1, fc.length);
        const autoP = spec.start_tyre == null || spec.start_tyre === 'auto';
        for (const c of this.cars) if (c.ai || (c.isPlayer && autoP)) { const fcC = this.pitStyle && c.ps ? this._psFc(c)(0, 1, Math.min(2, this.laps || 2)) : null, best = this._bestTyre(c, this.wxPlan.v2 ? this._riskW(c, fcC || fc) : (fcC ? fcC.reduce((s, x) => s + x.Wl, 0) / Math.max(1, fcC.length) : w)); if (best !== c.tyre) this._setTyre(c, best); }
      }
      for (const c of this.cars) {
        if (this.q13Tyres) M2.q13Tyres.init(this, c);
        if (this.axleU7) { c.axle7 = axle7New(); this._ev('u7_init', { car: c.id, axis: 'both', lap: 0, reason: 'new_run', trigger: { enabled: true }, effect: 'fresh_axles', front: 0, rear: 0, rules: AXLE7 }); }
        if (this.axleCycle15) c.axleCycle15 = { commandN: 0, cycleN: 0, autoFirstN: 0, resumeN: 0, last: null };
        if (this.axleCare15) this._axleCareRefresh(c);
        setSurface(T, c); c.offroad = c.out === 4; this._updTrack(c); c.stintDist0 = c.dist; c.tyre0 = c.tyre;
        c.vTop = c.cfg.model === 'G1' ? derivedStats(c.P).top_speed : c.P.v_max;
        if (this.age14) { const ag = c.ai || c.agent, drv = ag ? Object.assign({}, ag.drv, { tyre: ag.tyre == null ? c.tyreMul : ag.tyre }) : null;
          c.age14 = { age: 0, stint: 0, lastLap: 0, warned: false, violated: false, penS: 0, manual: false, goalStops: M2.ai.age14Goal(drv), startTyre: c.tyre, plan: [], history: [] };
          M2.strategy.age14Plan(c, this);
        }
        if (this.pitGuard15 && c.isPlayer) c.pitGuard15 = { exempt: false, deferLap: null, rejectedLap: null, missedLap: null };
      }
      if (this.windPhysics) { for (const c of this.cars) c.windL3 = this.q11Enabled ? { T, q11:true } : { T }; this._ev('wind_l3_init', { model: M2.WIND_L3.model, rules: M2.WIND_L3, ...(this.q11Enabled ? {q11Tail:{start:280,end:340,speed:2.4}} : {}) }); }
      if (this.energy) this._enInit();
      this._weatherStep();
      // impl-6：起步轮胎磨损（练习里直接体验旧胎 / 衰退期；也可用于赛事条件）。0 ≤ wear0 ≤ 0.95
      if (spec.wear0 != null) {
        if (!(typeof spec.wear0 === 'number' && spec.wear0 >= 0 && spec.wear0 <= 0.95) || this.cfg.model !== 'G1') throw new Error('bad wear0 ' + spec.wear0);
        this.cars[0].wear = spec.wear0; this.cars[0].lapWear0 = spec.wear0;
      }
      for (let i = 0; i < this.cars.length; i++) for (let j = i + 1; j < this.cars.length; j++) this.order[i + '_' + j] = this.cars[i].dist >= this.cars[j].dist ? 1 : -1;
      // impl-7 赛道事故抽签（赛前一次，确定）：每次抽 4 个数（是否发生、圈、车、弯），不管结果如何都抽满，保证同一种子同一顺序
      if (this.incLevel && this.laps >= M2.INCIDENTS.min_laps && this.cars.length > 1) {
        const rng = mulberry((this.seed * 7919 + 13) >>> 0), L = this.incLevel, p = Math.min(L.p_max, L.p_lap * this.laps);
        const arcs = T.prims.filter(q => q.kind === 'A');
        for (let n = 0; n < L.n; n++) {
          const u = rng(), lap = 2 + Math.floor(rng() * (this.laps - 2)), ci = 1 + Math.floor(rng() * (this.cars.length - 1)), prim = arcs[Math.floor(rng() * arcs.length)];
          if (u < p && !this.incidents.some(x => x.car === this.cars[ci].id)) this.incidents.push({ lap, car: this.cars[ci].id, prim: prim.id, prim_name: prim.name || prim.id, done: false });
        }
      }
      // The full F10 run.spec records explicit user choices. Historical simulation events
      // do not gain opt-out keys when the corresponding optional layer is disabled.
      if (this.q11Enabled) {
        if (!M2.q11Duel) throw new Error('q11_duel requires src/q11_duel.js');
        M2.q11Duel.init(this);
      }
      const startSpec = Object.assign({}, this.spec);
      for (const k of ['radio_profile_q8','wind_physics','tyre_age14','axle_u7','pit_guard15', 'axle_cycle15', 'axle_care15']) if(startSpec[k]===false)delete startSpec[k];
      this._ev('run_start', { spec: startSpec, config_id: this.cfg.config_id, model: this.cfg.model, ai_level: this.aiLevel ? this.aiLevel.id : null });
      if (this.incidents.length) this._ev('incident_plan', { n: this.incidents.length });   // 计划本身不写进事件（玩家看不到剧透）；回放按种子重算
      if (this.tooSmall) this._pause('window_too_small');
      if (M2.q13Pit) M2.q13Pit.init(this); // AI-only: selected player route is untouched.
    }

    /* impl-6 赛事条件：把 wear_mul 乘到车辆参数上（配置标识不变；params_hash 按修正后的参数重算）。impl-7：tyreMul = AI 车手的保胎倍数 */
    _modCfg(cfg, tyreMul, ride) {
      if (cfg.model !== 'G1') return cfg;
      const params = this._mods(cfg.params, tyreMul, ride, cfg.parts && cfg.parts.tyre);
      if (params === cfg.params) return cfg;
      return Object.freeze(Object.assign({}, cfg, { params, params_hash: M2.hash32(JSON.stringify(params)), wear_mul: this.wearMul }, ride && ride !== 'mid' ? { ride } : {}));
    }
    /* 赛事磨损倍数 × 车手保胎 → wear_rate；impl-9 离地高度 → 下压、路肩惩罚、路肩对车尾的削减（params.ride 供天气与尾流读取） */
    _mods(params, tyreMul, ride, tyreId) {
if (this.tyre13 && tyreId) params = M2.tyreScale(params, tyreId);   // impl-13：干地配方的抓地 / 磨损按 M2.TYRE13.cmp 缩放
      const A11 = this.spec && this.spec.q18_r11 === true && M2.Q18R11 ? M2.Q18R11 : null;
      const k = this.wearMul * (tyreMul || 1), R = ride && ride !== 'mid' ? M2.RIDE[ride] : null, A9 = this.spec && this.spec.q18_r9 === true && params.model !== 'M0' ? M2.Q18R9 : null;
      if (k === 1 && !R && !A9 && !A11) return params;
      const p = Object.assign({}, params, k !== 1 ? { wear_rate: params.wear_rate * k } : {});
      if (R) { p.downforce_k = params.downforce_k * R.df; p.kerb_pen = params.kerb_pen * R.kerb; p.kerb_rear = params.kerb_rear * R.kerb_rear; p.ride = ride; }
      // Q18 R9 ground-effect flow band (spec.q18_r9 only): more downforce, more power, less drag, rev limit moved up. Multipliers on
      // whatever the parts gave (aeroDfMul / aeroDragMul are the hooks for future aero parts). Same for every car.
      if (A9) { const df = (p.aeroDfMul || 1) * A9.dfK, dr = (p.aeroDragMul || 1) * A9.dragK;
        p.downforce_k = p.downforce_k * df; p.drag_k = p.drag_k * dr; p.power = p.power * A9.powerK; p.v_rev = p.v_rev + A9.vRevAdd; p.q18r9 = true; }
      // Q18 R11 grand-prix band (after R9, same order as replay.js): 31 m/s straights on the 762 m loop
      if (A11 && params.model !== 'M0') { p.downforce_k = p.downforce_k * A11.dfK; p.drag_k = p.drag_k * A11.dragK; p.power = p.power * A11.powerK; p.v_rev = p.v_rev + A11.vRevAdd; p.accel_max = p.accel_max * A11.accelK; p.q18r11 = true; }
      { const V12 = A11 && params.model !== 'M0' && this.spec.q18_r12 === true && M2.Q18R12 ? M2.Q18R12.veh : null;   // Q18 R12 band (after R11; mirrored in replay.js r12P)
        if (V12) { p.drag_k = p.drag_k * V12.dragK; p.power = p.power * V12.powerK; p.v_rev = p.v_rev + V12.vRevAdd; if (V12.dfComp) p.downforce_k = p.downforce_k + (V12.dfRef - p.downforce_k) * V12.dfComp; p.q18r12 = true; } }
      return Object.freeze(p);
    }
    /* impl-9：换上某个配方（含雨胎）：参数 = 本车零件 + 该配方，再乘赛事 / 车手 / 离地高度修正 */
    _setTyre(c, id) { c.tyre = id; c.P = this._mods(M2.tyreParams(c.cfg.parts, id), c.tyreMul, c.ride); c.vTop = derivedStats(c.P).top_speed; c._ti = null; }
    /* impl-10 赌天气里这辆车做决定用的积水：预报的期望积水 + 雨胎倾向 × ai_risk × 4p(1 − p)（p = 降雨概率：越拿不准、越有人敢赌） */
    _riskW(c, fc) {
      const X = M2.WEATHER2; let w = 0;
      for (const f of fc) { const p = f.p_rain; w += Math.max(0, Math.min(1, f.Wl + (c.wxRisk || 0) * X.ai_risk * 4 * p * (1 - p))); }
      return w / Math.max(1, fc.length);
    }
    /* 积水 w 下抓地最高的配方（干地胎只考虑本车选的那一种） */
    _bestTyre(c, w) {
      const dry = c.cfg.parts.tyre || 'T0', g = id => M2.tyreParams(c.cfg.parts, id).grip * M2.wetMul(M2.tyreFamily(id), w);
      let best = dry; for (const id of ['I', 'W']) if (g(id) > g(best) + 1e-9) best = id; return best;
    }
    /* impl-11 P4 发车位（spec.start_pos）。slots = 这条赛道的发车格从前到后（AI 名单顺序在前，你在最后）；order = 各车从前到后的车 id。
     * rank = 排位的替代（不是排位赛）：极速与慢弯速度的综合分 × 车手抓地使用比例的平方根，高的在前，同分按缺省顺序；random = 按种子抽签（独立随机流）。 */
    _seatCars(how) {
      const grid = M2.GRID[this.spec.track] || {}, cars = this.cars, n = cars.length, ST = M2.STYLES.start;
      const slots = grid.ai.slice(0, n - 1).concat([grid.player]);
      let order = cars.slice(1).map(c => c.id).concat([cars[0].id]);
      if (how === 'random') {
        const r = mulberry((((this.seed >>> 0) * 2246822519) + 23 * 3266489917 + 9) >>> 0);
        for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)), t = order[i]; order[i] = order[j]; order[j] = t; }
      } else if (how === 'rank') {
        const g0 = this.aiLevel.grip_use, sc = {};
        for (const c of cars) {
          const st = derivedStats(c.P), g = c.ai ? c.ai.lv.grip_use : (c.agent && this.spec.pilot === 'driver' ? c.agent.lv.grip_use : g0);
          sc[c.id] = ST.rank_top * st.top_speed + ST.rank_corner * st.corner_speed_R15 * Math.sqrt(g);
        }
        order = order.slice().sort((a, b) => sc[b] - sc[a]);
        this.gridScore = sc;
      }
      this.gridOrder = order;
      if (how !== 'last') for (const c of cars) { const sl = slots[order.indexOf(c.id)], q = this.T.poseAt(sl[0]); c.x = q.x - Math.sin(q.th) * sl[1]; c.y = q.y + Math.cos(q.th) * sl[1]; c.th = q.th; }
    }
    _mkCar(id, name, isPlayer, cfg, s, lat, ai) {
      const q = this.T.poseAt(s);
      const x = q.x - Math.sin(q.th) * lat, y = q.y + Math.cos(q.th) * lat;
      return { id, name, isPlayer, cfg, P: cfg.params,
               ai: ai ? { def: ai, r: 0, pedal: 'coast', offK: 0, slowK: 0, mem: M2.ai.newMem(ai.ctl) } : null,
               x, y, th: q.th, delta: 0, v: 0, out: 0, kerb: 0, offroad: false, partial: false,
               wear: 0, draft: 0, slip: 0, aLat: 0, aLon: 0, mu: null, gripUse: 0, contactK: -1, contacts: 0, tiers: { light: 0, mid: 0, heavy: 0 },
               crash: null, crashes: 0, lastCrashK: -1e9, dmgA: 0, dmgG: 0, vCap: null, latV: 0, tyreMul: 1, engLaps: [], curLapPit: false, curLapSC: false, pitBy: null, eng: null,
               tyre: cfg.parts && cfg.parts.tyre ? cfg.parts.tyre : null, boost: 0, ers: cfg.params.ers_cap || 0, deploy: false, beta: 0, spin: 0, ur: 0, spinN: 0, spinEnd: 0, spins: 0,
               pitReq: null, pit: null, pits: [], lastPitK: -1e9, stintDist0: 0, lapWear: [], lapWear0: 0,
               s: 0, lat: 0, dist: 0, lastRecoverK: -1e9, lastOffK: -1e9, traps: [], vMaxSeen: 0, draftTicks: 0,
               lastGateT: null, curSectors: [], sectors: [], vTop: null,
               passes: 0, lastPassK: null, lapStartT: null, lapTimes: [], lapAssisted: false, curLapAssisted: false,
               finished: false, finishT: null, recoveries: 0, ctrl: { r: 0, pedal: 'coast' } };
    }

    player() { return this.cars[0]; }

    // 基础2公开快照：只在 Run.age14 生效时输出，不给旧日志增加键。
    _age14Snap(c) { const a = c.age14, cap = this.age14Caps[c.tyre] || this.age14Caps.T0;
      return { age: a.age, cap, left: Math.max(0, cap - a.age), tyre: c.tyre, stint: a.stint, warned: a.warned, violated: a.violated,
        pen_s: a.penS, manual: a.manual, last_lap: a.lastLap, planned_stops: a.goalStops, start_tyre: a.startTyre, plan: a.plan.map(p => Object.assign({}, p)) }; }
    _age14Lap(c, lap, tc) {
      if (!this.age14 || !c.age14 || lap <= c.age14.lastLap) return;
      const a = c.age14; a.lastLap = lap; a.age += 1;
      const cap = this.age14Caps[c.tyre] || this.age14Caps.T0, row = { k: this.k, lap, age: a.age, cap, tyre: c.tyre, stint: a.stint, t_cross: tc };
      a.history.push(row); this._ev('age14_lap', Object.assign({ car: c.id }, row));
      if (!a.warned && a.age === cap - 1) { a.warned = true; this._ev('age14_warn', Object.assign({ car: c.id, left: 1 }, row));
        if (c.isPlayer) this._notice('age14', '胎龄 ' + a.age + '/' + cap + '：本套胎还可完成 1 圈，请安排进站', { car: c.id, age: a.age, cap }); }
      if (!a.violated && a.age > cap) { a.violated = true; a.firstViolation = Object.assign({},row);
        this._ev('age14_violation', Object.assign({ car:c.id, pending_pen_s:M2.AGE14.pen_s },row)); }
    }
    _age14Service(c, rec) {
      const a = c.age14, before = this._age14Snap(c);
      rec.age14 = { age_before: a.age, stint: a.stint, cap_before: this.age14Caps[rec.from] || this.age14Caps.T0 };
      a.age = 0; a.warned = false; a.stint += 1; a.plan = [];
      this._ev('age14_reset', { car: c.id, lap: rec.lap, from: rec.from, to: rec.to, age_before: before.age, age: 0, stint: a.stint });
      if (c.pitGuard15) { c.pitGuard15.deferLap = null; c.pitGuard15.rejectedLap = null; c.pitGuard15.missedLap = null; }
    }
    _age14Player(c, pl, call) {
      if (this.strategy === 'manual' || this.q11 || this.q12Route) return;   // Q18: manual strategy never auto-pits the player.
      if (c.age14.manual || c.pitReq || c.pit || c.finished || this.pilot !== 'driver' || this.lapOf(c) >= this.laps) return;
      if (this.pitGuard15 && (this._pitGuard15Deferred(c) || c.pcRes)) return;
      if (pl.pitNow && pl.to) { c.pitReq = pl.to; c.pitBy = 'age14'; call.acted = 'age14';
        this._ev('pit_request', { car: c.id, to: pl.to, wear: c.wear, by: 'age14' }); }
    }

    // 1.5 P1：普通战术/手动操作最多压住自动规划；最后合法入口的安全兜底只受独立 G 豁免影响。
    _pitGuard15Deferred(c) { const g = c.pitGuard15; return !!g && (g.exempt || g.deferLap === this.lapOf(c) || this.pilot !== 'driver' || this.pilotReq === 'self'); }
    _pitGuard15Window(c, atEntry) {
      const T = this.T, a = c.age14, cap = this.age14Caps[c.tyre] || this.age14Caps.T0, lap = Math.max(1, this.lapOf(c));
      const toLine = T.fwd(c.s, T.gates[0].s), toEntry = T.fwd(c.s, T.pit.s_in);
      const crossBefore = !atEntry && c.passes >= 1 && toLine < toEntry ? 1 : 0;
      const uStop = this.pitBoxes ? this.box.us[c.box] : this._pitGeom().uBox;
      // 实际入口→实际维修位之间是否先过 SF。旧胎在服务前仍须承受这一次计龄。
      const oldCross = T.fwd(T.pit.s_in, T.gates[0].s) <= uStop ? 1 : 0;
      const left = Math.max(0, this.laps - a.lastLap), need = a.age + left > cap;
      const deadline = Math.min(this.laps - 1, lap + crossBefore + cap - a.age - crossBefore - oldCross);
      return { lap, age: a.age, cap, left, need, deadline, next_entry_lap: lap + crossBefore, old_cross: oldCross,
        missed: need && lap + crossBefore > deadline, fresh_laps: Math.max(0, this.laps - a.lastLap - crossBefore - oldCross) };
    }
    _pitGuard15Snap(c) {
      const g = c.pitGuard15, w = this._pitGuard15Window(c, false), self = this.pilot !== 'driver' || this.pilotReq === 'self';
      const status = c.finished ? 'finished' : c.pit ? 'in_pit' : g.exempt ? 'forced_exempt' : self ? 'self_exempt' : this.lapOf(c) >= this.laps ? 'last_lap' : !w.need ? 'legal_finish' : w.missed ? 'missed_entry' : 'armed';
      return { enabled: true, exempt: g.exempt, active: !g.exempt && !self && !c.finished && !c.pit && this.lapOf(c) < this.laps,
        status, rejected_lap: g.rejectedLap, deferred_lap: g.deferLap, deadline_lap: w.need ? w.deadline : null,
        next_entry_lap: w.next_entry_lap, age: w.age, cap: w.cap, legal_finish: !w.need, missed: w.missed, key: 'KeyG' };
    }
    _pitGuard15Text(c) {
      const s = this._pitGuard15Snap(c), state = { forced_exempt: '强制豁免（G 恢复；违规仍罚时）', self_exempt: '自驾豁免', last_lap: '末圈不进站', finished: '已冲线', in_pit: '维修中', legal_finish: '保底开启·本胎可合法冲线', missed_entry: '保底开启·已错过入口（旧违规不撤销）', armed: '保底开启·最后入口安全优先' }[s.status];
      return (s.rejected_lap != null ? '已拒抢停·最晚第' + (s.deadline_lap == null ? '—' : s.deadline_lap) + '圈；' : '') + state;
    }
    _pitGuard15Order(c, to, by, reject) {
      const g = c.pitGuard15, lap = this.lapOf(c); g.deferLap = lap;
      if (reject) g.rejectedLap = lap;
      this._ev('pit_guard15_order', { car: c.id, lap, to: to || null, by, rejected: !!reject, exempt: g.exempt, deadline_lap: this._pitGuard15Window(c, false).deadline });
    }
    _pitGuard15Entry(c, sPrev) {
      if (!c.isPlayer || !c.pitGuard15 || c.pit || c.finished || c.passes < 1 || this.lapOf(c) >= this.laps) return;
      // Q18 P0: Manual strategy NEVER involuntarily pulls the player into the pit lane.
      // When 1 lap away from legal tyre-age limit with no manual pit request, warn via HUD/radio only.
      if (this.strategy === 'manual') {
        const wWarn = this._pitGuard15Window(c, false);
        if (wWarn.need && wWarn.lap >= wWarn.deadline && !c.pitReq && c.pitGuard15.warnedLap !== wWarn.lap) {
          c.pitGuard15.warnedLap = wWarn.lap;
          this._ev('pit_age_warning', { car: c.id, lap: wWarn.lap, age: wWarn.age, cap: wWarn.cap, deadline_lap: wWarn.deadline });
          this._notice('radio', '法定胎龄红线预警：本圈为最后合法进站机会，请按 1/2/3 手动换胎', { car: c.id, guard15: true, warnOnly: true });
        }
        return;
      }
      const T = this.T, f0 = T.fwd(sPrev, T.pit.s_in), f1 = T.fwd(sPrev, c.s);
      if (!(f0 > 0 && f0 <= f1 && f1 < 5)) return; // 不在工程师提前量处抢先一圈，也不在已错过的入口瞬移。
      const g = c.pitGuard15, w = this._pitGuard15Window(c, true);
      if (g.exempt || this.pilot !== 'driver' || this.pilotReq === 'self' || !w.need || w.lap < w.deadline) return;
      const bad = c.crash ? 'in_crash' : Math.cos(c.th - T.poseAt(c.s).th) < 0.5 || c.v < 1 ? 'not_aligned' : null;
      if (bad) {
        if (g.missedLap !== w.lap) { g.missedLap = w.lap; this._ev('pit_guard15_missed', { car: c.id, lap: w.lap, why: bad, age: w.age, cap: w.cap, deadline_lap: w.deadline }); }
        return;
      }
      if (c.pitReq && Object.prototype.hasOwnProperty.call(this.age14Caps, c.pitReq)) return; // 有效已有令含明确配方，不替经理选另一种。
      const proposed = this.q12Route && !c.pits.length && !c.age14.manual ? this.q12Route.to : this.engP && this.engP.to;
      const fits = id => Object.prototype.hasOwnProperty.call(this.age14Caps, id) && this.age14Caps[id] >= w.fresh_laps;
      const to = fits(proposed) ? proposed : ['T1', 'T0', 'T2'].find(fits) || 'T2', over = c.pitReq || null;
      c.pitReq = to; c.pitBy = 'pit_guard15';
      this._ev('pit_guard15_fire', { car: c.id, lap: w.lap, to, age: w.age, cap: w.cap, deadline_lap: w.deadline, old_cross: w.old_cross,
        fresh_laps: w.fresh_laps, rejected_lap: g.rejectedLap, safety_override: g.deferLap === w.lap, missed: w.lap > w.deadline, over, reservation: c.pcRes ? c.pcRes.to : null, sc: !!this.sc });
      this._ev('pit_request', { car: c.id, to, wear: c.wear, by: 'pit_guard15' });
      this._notice('radio', '法定胎龄最后入口：换胎 ' + to + '；' + this._pitGuard15Text(c), { car: c.id, guard15: true });
    }

    // ---------- impl-8 玩家招募的车手（与 AI 同一个控制器；参数来自能力值，见 config.js DRIVER_RATINGS） ----------
    _mkAgent(c, def) {
      // rt = 能力值（r 是控制器自己用的转向请求，不能重名）
      c.agent = { def: { id: def.id, ctl: M2.AI_CTL }, id: def.id, drv: { who: def.who, style: def.style, err: 0, react: 0 }, rt: Object.assign({}, def.r), ovr: M2.driverOvr(def.r),
                  pace: 'std', r: 0, pedal: 'coast', offK: 0, slowK: 0, mem: M2.ai.newMem(M2.AI_CTL), rng: mulberry((this.seed * 2654435761 + 97 * 40503) >>> 0), lapSeen: 0, mistake: null };
      this._agentParams(c);
    }
    _agentParams(c) {
      const a = c.agent, PU = this.punch13 && c.isPlayer ? M2.PUNCH13 : null;   // impl-13 P3 D2（缺省关）：节奏表换成 PUNCH13.pace、车手速度 / 刹车 / 保胎向六人均值压缩（显示的能力值不变）
      const effectivePace = this.q13Tyres ? (c.q13Pit && c.q13Pit.pace || (this.q11 && this.q11.active ? M2.q11Duel.pace(this,c) : a.pace)) : this.q11 ? M2.q11Duel.pace(this,c) : a.pace;
      const drivingPace=this.spec.q14===true&&M2.q14Balance?M2.q14Balance.drivingPace(this,c,effectivePace):!this.q13Tyres && this.q11 && effectivePace!=='push'?'save':effectivePace;
      const dp = PU ? M2.driverParams(this._punchRt(a.rt), drivingPace, { pace: PU.pace, cap: PU.grip_cap, patk: PU.drv.push_atk }) : M2.driverParams(a.rt, drivingPace), B = M2.AI_CTL, ag = dp.aggr;
      if (this.spec.q18_r9 === true && drivingPace === 'save') {   // Q18 R9: save does not cut corner grip (it is a tyre / ERS mode: smoother inputs, less wear)
        const st = PU ? M2.driverParams(this._punchRt(a.rt), 'std', { pace: PU.pace, cap: PU.grip_cap, patk: PU.drv.push_atk }) : M2.driverParams(a.rt, 'std');
        dp.grip_use = st.grip_use; dp.brake_use = st.brake_use; dp.bm = st.bm; }
      if(!this.q13Tyres && this.q11 && effectivePace !== 'push') {
        // Q11's short electrical deployment is not a sustained tyre-abusing push.
        // Preserve the driver's native care, with the same calm operating style
        // in save/standard; acceleration still comes solely from accounted power.
        const care=PU?M2.driverParams(this._punchRt(a.rt),'save',{pace:PU.pace,cap:PU.grip_cap,patk:PU.drv.push_atk}):M2.driverParams(a.rt,'save');
        dp.tyre=care.tyre*.72; dp.err=care.err; dp.lift=care.lift;
        dp.bm=Math.max(dp.bm,care.bm);
        // Deployment changes electrical thrust, not tyre aggression or corner speed.
      }
      const V2 = (this.manager && M2.MANAGER && M2.MANAGER.def_v2) || null;   // impl-11 防守值 v2：防守触发距离 / 保持时间不再随 dfn 放大
      a.lv = { id: 'driver', name: a.drv.who, grip_use: dp.grip_use, brake_use: dp.brake_use, defend: dp.defend };
      // impl-8 定稿：车手只改“怎么开”（收油阈值、刹车提前量、抓地/制动比例、超车/防守/让线参数），不改车——推进功率与你自己开时相同
      a.ctl = Object.assign({}, B, { lane: 0, pass_gap_base: B.pass_gap_base * (0.8 + 0.4 * ag), side_clear_gap: B.side_clear_gap * (1.15 - 0.3 * ag),
        slip_lift: B.slip_lift * dp.lift, ur_lift: B.ur_lift * dp.lift, beta_lift: B.beta_lift * dp.lift, brake_margin: dp.bm,
        def_gap: B.def_gap * (V2 ? V2.gap_k : 0.7 + 0.6 * dp.dfn), def_hold_s: B.def_hold_s * (V2 ? V2.hold_k : 0.8 + 0.5 * dp.dfn), alongside_lat: B.alongside_lat * (1 + dp.awr),
        yield_overlap: (B.yield_overlap || 0) * (1.25 - 0.5 * ag) * (1 + 2 * dp.awr) });
      a.drv.err = PU && c.hot ? dp.err * PU.heat.err_k : dp.err; a.drv.react = dp.react; a.tyre = dp.tyre; a.drv.aggr = ag;
      c.wearK = this.pilot === 'driver' ? dp.tyre : 1;
      if (this.axleCare15 && c.axle7) this._axleCareRefresh(c);
    }
    /* impl-13 P3 D2：车手差距压缩（决定 9 第 3 条）：速度 / 刹车 / 保胎向六个车手的均值收缩，差异留给“战术适配”（进攻档加成随进攻能力、过热随保胎能力） */
    _punchRt(rt) {
      const K = M2.PUNCH13.drv, R = K.ref, o = Object.assign({}, rt);
      o.spd = R.spd + (rt.spd - R.spd) * (1 - K.spd_k); o.brk = R.brk + (rt.brk - R.brk) * (1 - K.brk_k); o.tyr = R.tyr + (rt.tyr - R.tyr) * (1 - K.tyr_k);
      return o;
    }
    /* impl-13 P3 D2 过热（规则见 config.js M2.PUNCH13.heat；只管你的车手开的你的车，每个网格点一次）：进攻档升温，标准 / 保胎 / 贴着前车吃尾流降温；升到 1 = 过热（抓地 × (1 − pen)、失误倾向 × err_k），降到 off 才解除 */
    _heatStep() {
      if (this.q13Tyres) return; // Q13 owns ALL SIX thermal states; no old bonus/heat overwrite.
      const P0 = this.player(), a = P0.agent, HT = M2.PUNCH13.heat;
      if (!a || this.pilot !== 'driver' || P0.crash || P0.finished) {   // 你接管 / 撞车 / 完赛：清零
        if (P0.heat || P0.hot || P0.heatK != null) { const was = P0.hot; P0.heat = 0; P0.hot = false; P0.heatK = 1; if (was && a) this._agentParams(P0); }
        return;
      }
      const u = (a.rt.tyr - 40) / 59, dr = (P0.draft || 0) > HT.dr_min;
      let h = P0.heat || 0;
      const heatPace = this.q11 ? M2.q11Duel.pace(this,P0) : a.pace;
      if (P0.pit) h = Math.max(0, h - 4 * H / HT.cool_s);   // 进站：车停着，胎温掉得快
      else if (heatPace === 'push') h = Math.min(1, h + H / HT.rise_s / (1 + HT.heat_tyr * (u - 0.5)) * Math.max(0.4, 1 + HT.heat_w * ((P0.wear || 0) - HT.heat_w0)));   // 保胎能力高的升得慢
      else h = Math.max(0, h - H / HT.cool_s * (heatPace === 'save' ? HT.cool_save_k : 1) * (dr ? HT.cool_dr_k : 1));
      P0.heat = h;
      const lap = this.lapOf(P0), who = a.drv.who;
      if (!P0.hot && h >= 1) { P0.hot = true; P0.heatK = 1 - HT.pen; this._agentParams(P0); this.heatEvents.push({ k: this.k, lap, kind: 'hot' }); this._ev('heat', { kind: 'hot', lap }); this._notice('radio', who + '：胎过热了！抓地在掉——切回标准，或贴着前车吃尾流降温', { car: P0.id, heat: 'hot' }); }
      else if (P0.hot && h <= HT.off) { P0.hot = false; P0.heatK = 1; this._agentParams(P0); this.heatEvents.push({ k: this.k, lap, kind: 'cool' }); this._ev('heat', { kind: 'cool', lap }); this._notice('radio', who + '：胎温回来了，可以再推', { car: P0.id, heat: 'cool' }); P0.heatWarn = false; }
      else if (!P0.hot && !P0.heatWarn && h >= HT.warn) { P0.heatWarn = true; this.heatEvents.push({ k: this.k, lap, kind: 'warn' }); this._ev('heat', { kind: 'warn', lap }); this._notice('radio', who + '：胎温上来了，再推下去要过热！', { car: P0.id, heat: 'warn' }); }
      else if (P0.heatWarn && !P0.hot && h < HT.warn - 0.25) P0.heatWarn = false;
      const FR = M2.PUNCH13.fresh, wr = P0.wear || 0, fb = heatPace === 'push' && !P0.pit && wr < FR.w ? FR.k * (1 - wr / FR.w) * (1 - FR.atk / 2 + FR.atk * Math.max(0, Math.min(1, (a.rt.atk - 40) / 59))) : 0, hk = (P0.hot ? 1 - HT.pen : 1) + fb;   // 新胎爆发：见 PUNCH13.fresh
      if (P0.heatK !== hk) P0.heatK = hk;
    }
    /* impl-11 防守值 v2：防守值高的车手被追时更不容易出压迫失误。只在 spec.manager 且 M2.MANAGER.def_v2 非空时生效，否则原样返回。
     * u = 车手能力值 dfn 归一（车手开的车用 rt；对决评估的镜像车用 drv.dfn_u；普通 AI 没有 → 0 → 不变） */
    _pressDfn(p, ag) {
      const V2 = this.manager && M2.MANAGER ? M2.MANAGER.def_v2 : null;
      if (!V2 || !V2.press_k) return p;
      const u = ag.rt ? (ag.rt.dfn - 40) / 59 : (ag.drv && ag.drv.dfn_u) || 0;
      return p * (1 - V2.press_k * Math.max(0, Math.min(1, u)));
    }
    /* 这辆车现在由谁的控制器开：AI 车 → 它的 AI；玩家车由车手开 → 车手；玩家自己开 → null */
    _agentOf(c) { return c.ai || (c.isPlayer && this.pilot === 'driver' ? c.agent : null) || null; }
    _setPilot(to, why) {
      const P0 = this.player(); if (to === this.pilot || !P0.agent) return;
      this.pilot = to; this.pilotReq = null; this.pilotSwitches.push({ k: this.k, t: this.t, to, why, lap: this.lapOf(P0) });
      const a = P0.agent; a.mem = M2.ai.newMem(a.ctl); a.offK = 0; a.slowK = 0; a.mistake = null; a.lapSeen = this.lapOf(P0);
      P0.wearK = to === 'driver' ? a.tyre : 1;
      if (to === 'self') P0.ctrl = { r: steerReq(this.Hs), pedal: pedalOf(this.Hs), ers: !!this.Hs.ShiftLeft };
      if (this.axleCare15) this._axleCareRefresh(P0);
      if (this.pitGuard15 && to === 'self' && ['age14', 'engineer', 'pit_guard15'].includes(P0.pitBy) && !P0.pit) { P0.pitReq = null; P0.pitBy = null; }
      this._ev('pilot', { to, why, lap: this.lapOf(P0), v: P0.v });
      this._notice('pilot', to === 'self' ? '你接管了赛车' : a.drv.who + ' 接手驾驶', { car: P0.id });
    }

    // ---------- U7 因果与故障（不会调用已有的随机数流） ----------
    _axleCareRefresh(c) {
      if (!this.axleCare15 || !c.axle7) return;
      const a = this._agentOf(c), C = M2.AXLE_CARE15; let rawRating = null, source = 'self_neutral', oldCareK = 1, nativeTyre = null;
      if (a && a.rt) {
        rawRating = a.rt.tyr; source = 'driver_raw_tyr';
        const effective = this.punch13 && c.isPlayer ? this._punchRt(a.rt) : a.rt;
        oldCareK = M2.driverParams(effective, 'std').tyre;
      } else if (a && a.drv && Number.isFinite(a.drv.tyre)) {
        // config.js aiRatings 的原生反算，保留浮点精度，不用展示用的四舍五入评分/OVR/对手等级。
        nativeTyre = a.drv.tyre; rawRating = C.rating_min + C.rating_span * (C.native_tyre_base - nativeTyre) / C.native_tyre_slope;
        source = 'ai_native_tyre_inverse'; oldCareK = c.tyreMul > 0 ? c.tyreMul : 1;
      }
      const rating = Number.isFinite(rawRating) ? Math.max(C.rating_min, Math.min(C.rating_max, rawRating)) : null;
      const care = { rawRating, rating, source, nativeTyre, k: M2.axleCare15(rating), oldCareK,
        physicalMultiplier: M2.axleCare15(rating) / oldCareK, lineMultiplier: M2.axleCare15(rating), forceMultiplier: 1 };
      if (!c.axleCare15 || JSON.stringify(c.axleCare15) !== JSON.stringify(care)) {
        c.axleCare15 = care;
        this._ev('u7_care15', { car: c.id, axis: 'both', lap: this.lapOf(c), reason: 'rating_mapping', trigger: care,
          effect: 'replace_native_care_for_axle_load_only' });
      }
    }
    _axleCycleSnap(c) {
      const s = c.axleCycle15, cr = c.en && c.en.credit, pending = c.en && c.en.otCommand15;
      return { commandN: s.commandN, cycleN: s.cycleN, autoFirstN: s.autoFirstN, resumeN: s.resumeN,
        credit: cr && cr.cycle15 ? Object.assign({}, cr.cycle15) : null, pendingCommandId: pending ? pending.id : null,
        last: s.last ? Object.assign({}, s.last) : null };
    }
    _axleEdge15(c, source, kind, cycleId) {
      const s = c.axleCycle15; kind = kind || 'command';
      return { id: kind === 'command' ? c.id + ':cmd:' + (++s.commandN) : cycleId,
        kind, source, cycleId: cycleId || null, charged: false };
    }
    _axleCycleCredit(c, cr) {
      if (!cr.cycle15) {
        cr.cycle15 = { id: c.id + ':ot:' + (++c.axleCycle15.cycleN), activated: 0, charged: false };
        this._axleCycleAudit(c, 'new_credit', { cycleId: cr.cycle15.id, counted: false });
      }
      return cr.cycle15;
    }
    _axleCycleAudit(c, action, data) {
      const rec = Object.assign({ k: this.k, action }, data);
      c.axleCycle15.last = rec;
      this._ev('u7_cycle15', { car: c.id, axis: 'rear', lap: this.lapOf(c), reason: 'force_edge', trigger: rec, effect: action });
    }
    _axleOtForce15(c, by, command) {
      const cr = c.en.credit, cycle = this._axleCycleCredit(c, cr), firstUse = cycle.activated === 0;
      cycle.activated++;
      if (!firstUse) c.axleCycle15.resumeN++;
      command = command || c.en.otCommand15;
      delete c.en.otCommand15;
      if (!command && (by === 'self' || by === 'manager')) command = this._axleEdge15(c, 'ot:' + by, 'command', cycle.id);
      const before = c.axle7.forceN;
      if (command) this._axleForce(c, 'en_ot:' + by, command);
      else if (!cycle.charged) {
        c.axleCycle15.autoFirstN++;
        this._axleForce(c, 'en_ot:' + by, this._axleEdge15(c, by, 'auto_cycle', cycle.id));
      }
      cycle.charged = true;
      this._axleCycleAudit(c, 'activation', { cycleId: cycle.id, commandId: command ? command.id : null, source: command ? command.source : by,
        firstUse, resume: !firstUse, activationN: cycle.activated, counted: c.axle7.forceN > before,
        forceN: c.axle7.forceN, pendingSkids: c.axle7.pendingSkids });
    }
    _axleSnap(c) {
      const q = c.axle7;
      return { front: q.front, rear: q.rear, frontBroken: q.frontBroken, rearBroken: q.rearBroken,
        attackLocked: q.frontBroken, defenseK: q.frontBroken ? AXLE7.defenseK : 1, deployK: q.rearBroken ? AXLE7.deployK : 1,
        forceN: q.forceN, skidN: q.skidN, pendingSkids: q.pendingSkids, skidLeft: q.skidLeft,
        lastDeployGain: q.lastDeployGain, lastDeployLost: q.lastDeployLost, stint: q.stint,
        ...(c.axleCycle15 ? { cycle15: this._axleCycleSnap(c) } : {}),
        ...(c.axleCare15 ? { care15: Object.assign({}, c.axleCare15) } : {}),
        first: JSON.parse(JSON.stringify(q.first)), causes: Object.assign({}, q.causes) };
    }
    _axleFlush(c) {
      const q = c.axle7; if (!q) return;
      for (const e of q.events.splice(0)) {
        const rec = Object.assign({ car: c.id, lap: this.lapOf(c), dist: c.dist, s: c.s, stint: q.stint, wear: c.wear }, e);
        if (e.type === 'u7_warn' || e.type === 'u7_break') {
          const key = e.axis + (e.type === 'u7_break' ? 'Broken' : 'Warn');
          if (!q.first[key]) q.first[key] = Object.assign({ k: this.k, t: this.t, front: q.front, rear: q.rear }, rec);
          rec.first = q.first[key];
        }
        this._ev(e.type, rec);
      }
    }
    _axleForce(c, by, edge) {
      const q = c.axle7; if (!q || c.pit || c.crash || c.finished) return;
      if (this.axleCycle15) {
        edge = edge || this._axleEdge15(c, by);
        if (edge.charged) { this._axleCycleAudit(c, 'same_command', { commandId: edge.id, source: edge.source, counted: false }); return; }
        if (c.en && c.en.credit && !c.en.credit.on && /^(pace:|tactic:)/.test(by)) {
          edge.cycleId = this._axleCycleCredit(c, c.en.credit).id;
          c.en.otCommand15 = edge;
        }
        edge.charged = true;
      }
      const trigger = { by, forceN: q.forceN + 1, ...(this.axleCycle15 ? { edgeId: edge.id, edgeKind: edge.kind,
        source: edge.source, cycleId: edge.cycleId, fixedCost: true } : {}) };
      q.forceN++;
      axle7Add(c, 'front', AXLE7.forceFront, 'force_attack', trigger);
      axle7Add(c, 'rear', AXLE7.forceRear, 'force_attack', trigger);
      if (q.rearBroken) q.pendingSkids++;
      q.events.push({ type: 'u7_force', axis: 'rear', reason: 'force_attack', trigger, effect: q.rearBroken ? 'queue_one_exit_skid' : 'accumulate' });
      this._axleFlush(c);
    }
    _axlePrepare(c) {
      const q = c.axle7, a = this._agentOf(c); if (!q) return;
      if (this.axleCare15) this._axleCareRefresh(c);
      const passing = !!(a && a.mem.passing), defends = a ? a.mem.defends : 0;
      if (passing && !q.passing) axle7Add(c, 'front', AXLE7.attackFront, 'attack_line', { passing: true });
      if (defends > (q.defends || 0)) axle7Add(c, 'front', AXLE7.defendFront, 'defend_line', { defends });
      q.passing = passing; q.defends = defends;
      if (q.frontBroken && c.du && c.du.st) this._duEnd(c, 'axle7_front');
      this._axleFlush(c);
    }
    _axleDefend(c, vs, prim) {
      const q = c.axle7; if (!q || !q.frontBroken) return true;
      const other = this.cars.find(x => x.id === vs), lap = this.lapOf(c), pid = this._fP(prim);
      const u = fairU(this.seed, 7, this.cars.indexOf(c), this.cars.indexOf(other), lap * 256 + pid, 0), hit = u < AXLE7.defenseK;
      const key = 'def:' + vs + ':' + lap + ':' + pid;
      if (!q.seen[key]) { q.seen[key] = true; q.events.push({ type: 'u7_effect', axis: 'front', reason: 'legacy_defend', trigger: { vs, prim: prim.id, u }, effect: 'defense_success_x0.4', hit }); this._axleFlush(c); }
      return hit;
    }

    // ---------- 记录 ----------
    _ev(type, data) { if (this.r11 && this.r11.r12 && GHOST12[type]) return; if (this.recording) this.log.events.push(Object.assign({ k: this.k, t: this.t, type }, data || {})); }
    _trace() {
      if (!this.recording || this.k % (this.spec.q15===true?1:TRACE_EVERY)) return;
      const row = [this.k];
      for (const c of this.cars) row.push(c.x, c.y, c.th, c.delta, c.v, c.out, c.ctrl.r, PEDAL_CODE[c.ctrl.pedal], c.passes, c.wear, c.draft, c.slip, c.boost, c.ers, c.pit ? PIT_CODE[c.pit.ph] : 0, c.crash ? CRASH_CODE[c.crash.ph] : 0, c.dmgA || 0, c.beta);
      this.log.trace.push(row);
    }

    // ---------- 状态 ----------
    _pause(reason) {
      if (this.q18Mode) { this.q18Mode.held = {}; this.q18Mode.shift = false; }
      this.resumeTo = this.phase; this.phase = 'PAUSED'; this.pauseReason = reason; this.Hs = {}; if (this.r11) this.r11.held = 0;
      this._ev('pause', { reason });
    }
    _resume() { this.phase = this.resumeTo; this.resumeTo = null; this.pauseReason = null; this._ev('resume', {}); }
    _endRun(reason, extra) {
      if (this.end) return;
      const prev = this.phase;
      if (this.q11) {
        if (this.q11.window) M2.q11Duel.abandon(this,'run_end');
        if (this.q11.active) M2.q11Duel.resolve(this,'run_end');
      }
      this.end = Object.assign({ reason, k: this.k, t: this.t, phase_at_end: prev === 'PAUSED' ? 'PAUSED(' + this.resumeTo + ')' : prev }, extra || {});
      this.phase = 'ENDED'; this.Hs = {}; if (this.r11) this.r11.held = 0; this.resumeTo = null; this.pauseReason = null;
      this.end.summary = this.summary();
      this._ev('run_end', { reason, extra: extra || null });
    }

    // ---------- 推进 ----------
    /* 只推进到不晚于 t 的网格点。M1 的 gridFloor 只用 floor((t−t_a)/h)，浮点除法可能向上取整，使网格点略晚于 t（M2 接管检查发现，见决策记录 K-M1-3）；M2 回退一格保证 k·h ≤ t。 */
    gridFloor(t) { let k = Math.floor(t / H); while (k > 0 && k * H > t) k -= 1; return k * H <= this.t ? this.t : k * H; }
    advanceTo(Tt) {
M2.useTyre13(this.tyre13, this.punch13);
      let g = 0;
      while (ACTIVE[this.phase] && this.t < Tt) {
        let tb = (this.k + 1) * H;
        while (tb <= this.t) { this.k += 1; tb = (this.k + 1) * H; }
        let tn = Math.min(Tt, tb);
        const tto = this.mode.strict && this.tW !== null ? this.tW + this.mode.timeout_s : Infinity;
        tn = Math.min(tn, tto);
        this._substep(this.t, tn, tn === tb);
        if (tn === tb) { this.k += 1; if (ACTIVE[this.phase]) this._postGrid(); this._trace(); this._q18BrakeTick(); if (ACTIVE[this.phase]) this._onGrid(); if (this.q18PoseObserver) this.q18PoseObserver(); }
        if (ACTIVE[this.phase] && tn >= tto) this._endRun('timeout');
        if (++g > 1e8) throw new Error('advance guard');
      }
    }
    advanceToTick(K) { this.advanceTo(K * H); }
    /* q18.0.brakesrc：与轨迹“踏板”列同一时刻、同一口径（这个 tick 实际用的 ctrl.pedal）。pedal=2 → total + 对应来源；来源不在四类里 → unknown（断言会失败）。只写计数器。 */
    _q18BrakeTick() {
      if (this.q18f['q18.0.brakesrc'] !== true) return;
      const c = this.cars[0].ctrl; if (c.pedal !== 'brake') return;
      const B = this.q18Brake, s = c.src; B.total += 1; B[s === 'player' || s === 'rescue' || s === 'driver' || s === 'auto' ? s : 'unknown'] += 1;
    }
    q18BrakeSrc() { const B = this.q18Brake, sum = B.player + B.rescue + B.driver + B.auto; return { player: B.player, rescue: B.rescue, driver: B.driver, auto: B.auto, sum, pedal2_ticks: B.total, ok: sum === B.total }; }

    _onGrid() {
      if(M2.q18Inputs&&M2.q18Inputs.on(this,'damage'))for(const c of this.cars)M2.q18Inputs.enforce(this,c);
      if (this.phase === 'COUNTDOWN') {
        if (this.k >= this.kGo) { this.phase = 'RUNNING'; this._ev('go', {}); this._aiDecide(); }
        return;
      }
      if (this.phase !== 'RUNNING') return;
      if (this.pilotReq) this._setPilot(this.pilotReq, 'key');   // impl-8：比赛中按 C 的切换在网格点生效（玩家车的子步划分不会断开）
      for (const c of this.cars) if (c.crash && c.crash.ph === 'rest' && c.crash.tRest >= M2.CRASH.hold_s - 1e-9) this._crashEnd(c);
      for (const c of this.cars) if (c.ai && !c.pit && !c.crash) this.recoverCheckAI(c);
      { const P0 = this.player(); if (this.pilot === 'driver' && P0.agent && !P0.pit && !P0.crash && !this.end && !(this.r11 && this.r11.r12)) this.recoverCheckAI(P0, P0.agent); }
      const P0 = this.player();
      if (this.mode.ai && this.time_limit_s != null && this.raceTime() >= this.time_limit_s - 1e-9 && !P0.finished) { this._endRun('time_limit'); return; }
      this._aiDecide();
    }
    _aiDecide() {
      if (!this.mode.ai) return;
      const rt = this.raceTime();
      for (const c of this.cars) {
        const a = this._agentOf(c); if (!a || c.pit || c.crash) continue;
        if (a.drv && rt < a.drv.react) { c.ctrl = { r: 0, pedal: 'coast' }; continue; }   // impl-7：起步反应时间（各车手不同，发车不再同时起步顶在一起）
        if (this.q11) {
          const motion = this.q11MotionFor(c);
          if (motion && Number.isFinite(motion.lat)) a.mem.q11LaneLock = motion.lat;
          else delete a.mem.q11LaneLock;
          a.mem.q11Clearance = motion ? motion.clearance : null;
          if (this.q14) a.mem.q14Force = motion ? motion.q14Force : null;
          const manualE = c.isPlayer && c.en && (c.en.otNow || c.otOn > 0 || this.t < (this.q11.deployUntilT || 0));
          const cruise=manualE ? null : this.q11.r7 ? (M2.q18R7.noCruise(this,c) ? null : M2.q11Duel.cruise(this,c)) : M2.q11Duel.cruise(this,c);
          a.mem.q11Cruise=cruise;
        }
        const n0 = a.mem.defends, y0 = a.mem.yields;
        const dual = c.isPlayer && M2.q18Modes && M2.q18Modes.enabled(this);
        const c11 = dual ? M2.q18Modes.control(this,c,a) : this.r11 && c.isPlayer ? M2.q18R11.playerCtl(this, c, a) : null;   // Q18 R11: the player drives (no follow / cruise / lane lock)
        c.ctrl = c11 || M2.ai.decide(c, this, this.k, a);
        const bs = c.isPlayer && this.q18f['q18.0.brakesrc'] === true;   // q18.0.brakesrc：ctrl.src = 是谁让踏板变成制动的（player / rescue / driver / auto）
        if (bs && !c11) c.ctrl.src = 'driver';
        if (!dual && this.spec.q17 === true && M2.q17Duel) { const p0 = c.ctrl.pedal; c.ctrl = M2.q17Duel.control(this,c,c.ctrl); if (bs && c.ctrl.pedal === 'brake' && p0 !== 'brake') c.ctrl.src = 'auto'; }
        const p1 = c.ctrl.pedal;
        if (c.isPlayer) {   // impl-8 车手开：直道上推进时释放电推（有电池的车）
          c.ctrl.ers = c.ctrl.pedal === 'throttle' && (c.P.ers_cap || 0) > 0 && c.v > 6 && M2.ai.radiusAt(this.T, c.s + 4) === Infinity;
          if (c.vCap != null && c.ctrl.pedal === 'throttle' && c.v >= c.vCap) c.ctrl.pedal = 'coast';
        }
        if (!dual && c.errK != null) {   // impl-9 压迫失误发作：先抱死制动 pr_lock_brake_s 秒（方向失效，直线冲宽），再滑行到 pr_lock_s 结束
          const el = (this.k - c.errK0) * H;
          // Q12: retain the actual lock/grip penalty, but after the initial lock
          // permit tyre-limited steering recovery instead of coasting straight
          // for the entire penalty. No speed/position/event correction.
          if(this.spec.q15===true&&c.ctrl.sa){
            // The grip penalty errK still enters the actual native tyre force.
            // Keep the short brake penalty, but do not erase the safe steering
            // and blended brake request (full brake would leave zero lateral).
            if(el<M2.BATTLE.pr_lock_brake_s)c.ctrl.pedal='brake';
            else if(!c.ctrl.q12Recover)c.ctrl.pedal='coast';
            c.ctrl.ers=false;
          } else if (this.q11 && el >= M2.BATTLE.pr_lock_brake_s) {
            c.ctrl.pedal = c.ctrl.q12Recover ? c.ctrl.pedal : 'coast'; c.ctrl.ers = false;
          } else c.ctrl = { r: 0, pedal: el < M2.BATTLE.pr_lock_brake_s ? 'brake' : 'coast', ers: false };
          if (bs && c.ctrl.pedal === 'brake' && (p1 !== 'brake' || !c.ctrl.src)) c.ctrl.src = 'driver';   // 压迫失误的抱死制动
        }
        if (a.mem.defends > n0) { const e = { k: this.k, t: this.t, car: c.id, name: c.isPlayer ? a.drv.who : c.name, vs: a.mem.defVs || null, lat: +a.mem.defLane.toFixed(3), s: +c.s.toFixed(2) };   // impl-6：AI 换线防守（一次）
          this.defends.push(e); if (e.vs === 'P' || c.isPlayer) this.lastDefend = e; this._ev('defend', { car: e.car, vs: e.vs, lat: e.lat, s: e.s }); }
        if (a.mem.yields > y0) { const e = { k: this.k, t: this.t, car: c.id, name: c.isPlayer ? a.drv.who : c.name, vs: a.mem.yieldVs || null, s: +c.s.toFixed(2) };   // impl-8 让线
          this.yieldsAll.push(e); if (e.vs === 'P' || c.isPlayer) this.lastYield = e; this._ev('yield', { car: e.car, vs: e.vs, s: e.s }); }
        // impl-9 超车能量：车手和 AI 在直道上推进、距前车 < ot_ai_gap_s 秒时自动用掉
        if (this.battle && !this.energy && c.otReady && !(c.otOn > 0) && !this.sc && c.ctrl.pedal === 'throttle' && c.v > M2.BATTLE.ot_ai_v && M2.ai.radiusAt(this.T, c.s + 3) === Infinity && M2.ai.radiusAt(this.T, c.s + 12) === Infinity) {
          const ah = this._ahead(c); if (ah && ah.dt < M2.BATTLE.ot_ai_gap_s) this._otUse(c, c.isPlayer ? 'driver' : 'ai');
        }
      }
    }

    /* 一个子步 [t0, t1]：子步内输入不变。所有车用同一个车辆更新。
     * 玩家车在输入时刻切分子步（同 M1）；AI 车只在完整网格步上更新（dt = h），因此 AI 结果不受玩家按键时刻影响。 */
    _substep(t0, t1, endsOnGrid) {
      const T = this.T, dt = t1 - t0;
      this.t = t1;
      if (this.phase === 'COUNTDOWN') return;           // 倒计时：所有车静止
      const P0 = this.player();
      const drv = this.pilot === 'driver';   // impl-8：车手开时玩家车和 AI 一样只在完整网格步上更新，控制来自车手（_aiDecide）
      if (!drv) {
        P0.ctrl = { r: steerReq(this.Hs), pedal: pedalOf(this.Hs), ers: !!this.Hs.ShiftLeft };
        if (this.q18f['q18.0.brakesrc'] === true) P0.ctrl.src = 'player';
        if (this.assist.side && P0.ctrl.r !== 0 && this.phase === 'RUNNING' && !P0.pit && !P0.crash) P0.ctrl.r = this._sideGuard(P0, P0.ctrl.r);   // impl-7 并排保护
        if (P0.vCap != null && P0.ctrl.pedal === 'throttle' && P0.v >= P0.vCap) P0.ctrl.pedal = 'coast';   // impl-7 安全车限速器：到限速就不再推进
        if (this.assist.escort && P0.ctrl.r !== 0 && this.phase === 'RUNNING' && !P0.pit && !P0.crash) P0.ctrl.r = this._escort(P0, P0.ctrl.r);   // impl-10 护航
        if (this.assist.steer && P0.cfg.model === 'G1') P0.ctrl.sa = this._steerCap(P0, P0.ctrl.r, P0.ctrl.pedal, t0);   // impl-9 速度感应转向
        if (this.pedal && P0.cfg.model === 'G1') this._pedalStep(P0, dt);   // impl-11 P3 踏板渐变（在稳车之后：以各辅助改写后的踏板为准）
        if (this.assist.traction && P0.cfg.model === 'G1') P0.ctrl.tc = true;   // impl-11 P3 出弯牵引辅助
        if (this.assist.save && this.phase === 'RUNNING' && !P0.pit && !P0.crash && P0.cfg.model === 'G1') this._saveStep(P0, t0, dt);   // impl-10 稳车（触发时改写本子步的转向与踏板；在速度感应转向之后，限幅反打优先）
      }
      if (this.energy && !drv && P0.en) P0.en.dW = this._enDW(P0, this.Hs.ShiftLeft ? 'full' : P0.en.map);   // impl-11 自己开：按住 Shift = 全力部署
      for (const c of this.cars) {
        const gridOnly = !c.isPlayer || drv;
        if (gridOnly && (this.phase !== 'RUNNING' || !endsOnGrid)) continue;
        const cdt = gridOnly ? H : dt, ct0 = gridOnly ? t1 - H : t0;
        const bc0 = bodyCenter(c);
        if (this.spec.q14===true && M2.q14Balance) M2.q14Balance.prepare(this, c);
        if (c.q13Tyre) M2.q13Tyres.prepare(this, c);
        if(this.spec.q15===true&&c.isPlayer&&!drv&&!c.pit&&!c.crash&&!c.spin&&c.cfg.model==='G1'&&M2.q15Safety&&(this.assist.save||this.assist.steer)){
          // Manual driving stays manual outside a predicted swept-body edge
          // violation. Existing enabled stability assists get a local .25s
          // tyre-force envelope, never a position/speed clamp or autopilot.
          const mem=c.q15ManualSafety||(c.q15ManualSafety=M2.ai.newMem(M2.AI_CTL));
          const near=T.nearest(bc0[0],bc0[1]);
          const safe=M2.q15Safety.control(c,T,c.P,M2.AI_CTL,{grip_use:.93,brake_use:.9},mem,()=>near.lat,Infinity,c.ctrl.pedal);
          if(mem.q15Safety.risk){const p0=c.ctrl.pedal;c.ctrl=Object.assign({},c.ctrl,safe);if(c.ctrl.src&&c.ctrl.pedal==='brake'&&p0!=='brake')c.ctrl.src='auto';}
        }
        if (c.pit) { this._pitStep(c, cdt); if (this.end) return; }
        else if (c.crash) this._crashStep(c, cdt);
        else if (c.cfg.model === 'G1') { if(this.spec.q16===true)c.ctrl.q16=true; if (c.axle7) this._axlePrepare(c); const sn0 = c.spinN; carStepG1(c, c.P, c.ctrl, cdt); if (c.isPlayer && this.r11 && this.r11.r12) M2.q18R12.wall(this, c); if (c.spinN !== sn0) { c.spins += 1; this._ev('spin', { car: c.id, v: c.v, wear: c.wear, s: c.s }); } }
        else { const v0 = c.v; carStepM0(c, c.P, c.ctrl, cdt); c.aLon = cdt > 0 ? (c.v - v0) / cdt : 0; c.aLat = c.v * c.v * Math.tan(c.delta) / c.P.wheelbase; }
        if (c.otOn > 0) { c.otOn = Math.max(0, c.otOn - cdt); if (c.otOn === 0) this._ev('ot_end', { car: c.id }); }   // impl-9 超车能量计时
        if (c.vCap != null && !c.pit && !c.crash && c.v > c.vCap) c.v = Math.max(c.vCap, c.v - M2.SC.limit_decel * cdt);   // impl-7 安全车限速（所有车同一规则）
        if (![c.x, c.y, c.th, c.delta, c.v].every(Number.isFinite)) { this._endRun('anomaly_numeric', { car: c.id }); return; }
        const bc1 = bodyCenter(c);
        if (c.pit) { c.out = 0; c.kerb = 0; } else setSurface(T, c);   // 维修道内不算离路
        const wasOff = c.offroad;
        c.offroad = c.out === 4;
        if (this.mode.strict) { if (this._strictPost(c, bc0, bc1, ct0, cdt)) return; continue; }
        if (c.offroad !== wasOff) this._ev(c.offroad ? 'offroad_start' : 'offroad_end', { car: c.id });
        const partial = c.out >= 1 && c.out < 4;
        if (partial !== c.partial) { c.partial = partial; if (c.isPlayer) this._ev(partial ? 'partial_out_start' : 'partial_out_end', { car: c.id, out: c.out }); }
        this._gates(c, bc0, bc1, ct0, cdt);
        if (c.axle7) this._axleFlush(c);
      }
      this._finishCheck();
    }

    /* impl-11 P3 踏板渐变：按 P0.ctrl.pedal（W / S 经各辅助改写后的三态）积分玩家车的油门档位 tv 与刹车档位 bv，写回 ctrl.tv / bv / pedal。
     * 线性积分，与子步划分无关（确定、可回放）。S：tv = 0，bv 升；W：先 tv = max(tv, thr_jump) 再升，bv = 0（取消拖尾）；都不按：tv 快降，bv 慢降（拖尾）。 */
    _pedalStep(P0, dt) {
      const PD = M2.PEDAL, p = P0.pd || (P0.pd = { tv: 0, bv: 0 }), c = P0.ctrl, raw = c.pedal;
      if (raw === 'brake') { p.tv = 0; p.bv = Math.min(1, p.bv + dt / PD.brk_in_s); }
      else if (raw === 'throttle') { p.bv = 0; p.tv = Math.min(1, Math.max(p.tv, PD.thr_jump) + dt * (1 - PD.thr_jump) / PD.thr_ramp_s); }
      else { p.tv = Math.max(0, p.tv - dt / PD.thr_out_s); p.bv = Math.max(0, p.bv - dt / PD.brk_out_s); }
      c.tv = p.tv; c.bv = p.bv;
      c.pedal = p.tv > 0 ? 'throttle' : (p.bv > 0 ? 'brake' : 'coast');
    }

    // ---------- impl-12 P4 进站性格（spec.pit_style，规则见 config.js M2.PIT4） ----------
    /* 这辆对手车看到的预报：进站性格（抢先 = 按雨会盖满 3 区 + 提前 ps_lead 圈；赌徒 = 只认已经下过雨的区，没下过就不信会下）+ 看天准头（偏早看得更远 δ 圈，偏晚看得近 δ 圈、
     *   但每圈积水不低于眼下实际：雨落下来大家都看得见）。返回 (t0, lap0, n) → 与 weatherForecast 同格式的每圈预报 */
    _psFc(c) {
      const pl = this.wxPlan, ps = c.ps, L = M2.WEATHER.lap_nom_s, tn = this.tune, zn = !!pl.zn;
      return (t0, lap0, n) => {
        const cur = this.wxNow || weatherAt(pl, 0);
        let sh = ps.acc === 'early' ? ps.dl * tn.ps_acc * L : ps.acc === 'late' ? -ps.dl * tn.ps_acc * L : 0, wOv, none = false;
        if (ps.ps === 'early') { sh += tn.ps_lead * L; if (zn) wOv = [0, 0, 1]; }
        else if (ps.ps === 'gamble' && zn) { const m = this.wzFirst.filter(x => x != null).length; if (m) { wOv = [0, 0, 0]; wOv[m - 1] = 1; } else none = true; }
        let rows = weatherForecast(pl, Math.max(0, t0 + sh), lap0, n, wOv);
        if (ps.ps === 'gamble' && (!zn || none)) rows = rows.map(r => Object.assign({}, r, { W: Math.min(r.W, cur.W), Wl: Math.min(r.Wl, cur.Wl) }));
        if (ps.acc === 'late') rows = rows.map(r => (r.Wl < cur.Wl ? Object.assign({}, r, { Wl: cur.Wl, W: Math.max(r.W, cur.W) }) : r));
        return rows;
      };
    }
    /* 对手的进站决定（替代 M2.ai.pitDecide）：底线规则 → 修车 → 盯人（跟风 / 盯第二名）→ 按性格改工程师方案 → 防摇摆。返回要换的胎或 null；原因写进 c.psWhy */
    _psDecide(c) {
      if (this.laps == null || c.finished || this.lapOf(c) < 1) return null;
      const X = M2.PIT4, tn = this.tune, ps = c.ps, lap = this.lapOf(c), lv = c.ai.lv, fam = id => M2.tyreFamily(id || 'T0');
      const prior = lv ? 30 * (Math.sqrt(0.9 / Math.max(0.5, lv.grip_use)) - 1) : 0;
      const pl = M2.strategy.plan(c, this, { sc: !!this.sc, prior, d1: true, fcFn: this.wet ? this._psFc(c) : null, loss: X.loss_s });
      c.eng = pl; c.psWhy = null;
      const cv = c.cover; c.cover = null;
      if (!pl) return null;
      const f0 = fam(c.tyre), nW = this._p4nWet(), fl = this._floorCond(c);
      c.floorN = fl ? (c.floorN || 0) + 1 : 0;
      if (fl && c.floorN >= X.floor_n && pl.n >= 1) { const to = this._floorTyre(c, pl, fl); c.psWhy = 'floor_' + fl; this.p4.floors.push({ k: this.k, car: c.id, lap, cond: fl, to }); return to; }
      if (pl.dmg && pl.pitNow) { c.psWhy = 'repair'; return pl.to; }   // 车坏了先修车，不看性格
      const lastPit = c.pits.length ? c.pits[c.pits.length - 1].lap : -99;
      let to = null, why = null;
      if (cv && lap <= cv.lap + 1 && lap - lastPit > X.follow_fresh && pl.n >= 1) {   // 盯人：同一种胎；同类胎只在自己本来也有进站窗口时跟；跟了会落进底线条件的不跟
        const t = cv.to || pl.toNow;
        if (t && !this._floorCond(c, t) && (fam(t) !== f0 || pl.window)) { to = t; why = cv.why; if (cv.rec) cv.rec.used = true; }
      }
      if (!to) {
        if (pl.pitNow && fam(pl.to) !== f0) {   // 为天气换胎
          if (ps.ps === 'hold' && !(pl.d1 != null && pl.d1 >= tn.ps_hold)) why = 'hold_wait';
          else { to = pl.to; why = ps.ps === 'early' || ps.ps === 'gamble' ? ps.ps : (ps.acc !== 'ok' ? 'acc_' + ps.acc : 'plan'); }
        } else if (pl.pitNow) {   // 同类胎（磨损）：硬撑拖到窗口最后一圈
          if (ps.ps === 'hold' && pl.window && lap < pl.window[1]) why = 'hold_win'; else { to = pl.to; why = 'plan'; }
        } else if (ps.ps === 'early' && pl.window && pl.window[0] <= lap && pl.toNow && fam(pl.toNow) === f0) { to = pl.toNow; why = 'early_win'; }   // 抢先：窗口一开就进（undercut）
      }
      if (to && fam(to) !== f0 && c.wxPitLap != null && lap - c.wxPitLap <= tn.ps_flip && Math.abs(nW - c.wxPitN) < X.flip_dn) {   // 防摇摆：换过天气胎后 ps_flip 圈内不再为天气进站（湿区数变了 flip_dn 个以上除外；底线规则在前面已经返回）
        this.p4.flips.push({ k: this.k, car: c.id, lap, to, why }); to = null; why = 'flip_block';
      }
      if (to && this._floorCond(c, to)) {   // 不主动换上违反底线的胎：现在的胎合规 → 这圈不进；现在的胎也违规 → 换合规的胎
        // 例外（契约 4a“偏早的车队雨还没到就进站换半雨胎”）：穿干胎、想在全场还干时换全雨胎 → 改换半雨胎（半雨胎在干地不违反底线）
        if (fl) { to = this._floorTyre(c, pl, fl); why = (why || 'plan') + '_floor'; }
        else if (to === 'W' && f0 === 'dry' && !this._floorCond(c, 'I')) { to = 'I'; why = (why || 'plan') + '_inter'; }
        else { to = null; why = 'floor_guard'; }
      }
      c.psWhy = why; return to;
    }
    /* 湿区数：分区时 = 积水 W ≥ wet_thr 的区数；不分区时全场湿算 3、干算 0 */
    _p4nWet() { if (!this.wet || !this.wxNow) return 0; return this.wzS ? M2.wxz.count(this.wxPlan, this.wzS) : (this.wxNow.W >= M2.WXZ12.wet_thr ? 3 : 0); }
    /* 底线规则用的湿区数：看走线积水 Wl ≥ wet_thr（停雨后场外积水比走线干得慢，“湿区”还亮着时走线可能已经能上干胎；起雨时两者一样涨） */
    _p4nWetL() { if (!this.wet || !this.wxNow) return 0; const t = M2.WXZ12.wet_thr; return this.wzS ? this.wzS.filter(q => q.Wl >= t).length : (this.wxNow.Wl >= t ? 3 : 0); }
    /* 底线条件（ty 缺省 = 现在的胎）：'wet' = 走线湿的区 ≥ floor_wet_n 还穿干胎；'dry' = 各区走线积水都 < floor_dry_wl 还穿全雨；否则 null */
    _floorCond(c, ty) {
      if (!this.wet || !this.wxNow) return null;
      const f = M2.tyreFamily(ty || c.tyre || 'T0'), X = M2.PIT4;
      if (f === 'dry' && this._p4nWetL() >= X.floor_wet_n) return 'wet';
      if (f === 'W' && (this.wzS ? this.wzS.every(q => q.Wl < X.floor_dry_wl) : this.wxNow.Wl < X.floor_dry_wl)) return 'dry';
      return null;
    }
    /* 底线规则换的胎：工程师方案的胎合规就用它，否则在允许的胎里按眼下积水挑抓地最好的；都不合规（两种条件同时成立）→ 半雨 */
    _floorTyre(c, pl, fl) {
      const fam = M2.tyreFamily, ok = id => !!id && (fl === 'wet' ? fam(id) !== 'dry' : fam(id) !== 'W') && !this._floorCond(c, id);
      const w = this.wxNow ? this.wxNow.Wl : 0, g = id => M2.tyreParams(c.cfg.parts, id).grip * M2.wetMul(fam(id), w);
      const cand = [pl && pl.to, pl && pl.toNow, fl === 'wet' ? (g('W') > g('I') ? 'W' : 'I') : (c.cfg.parts.tyre || 'T0')];
      for (const id of cand) if (ok(id)) return id;
      return 'I';
    }
    /* 你的车：车手开或工程师自动 → 底线条件连续 floor_n 个决策点就请求进站；你自己开且不是自动 → 不强制，只发 floor_warn（车下轮胎标签闪 + 一声提示音） */
    _floorPlayer(c) {
      const X = M2.PIT4, fl = this._floorCond(c), lap = this.lapOf(c);
      c.floorN = fl ? (c.floorN || 0) + 1 : 0;
      if (!fl) { c.floorWarn = null; return; }
      if (!(this.pilot === 'driver' || this.strategy === 'auto')) {
        if (!c.floorWarn || c.floorWarn.cond !== fl) { c.floorWarn = { k: this.k, cond: fl }; this.p4.warns.push({ k: this.k, lap, cond: fl }); this._ev('floor_warn', { car: c.id, lap, cond: fl }); }
        return;
      }
      c.floorWarn = null;
      if (c.floorN >= X.floor_n && lap < this.laps && (!c.pitReq || this._floorCond(c, c.pitReq))) {   // 已经请求的胎仍不合规也改
        const to = this._floorTyre(c, this.engP, fl); c.pitReq = to; c.pitBy = 'floor';
        this.p4.floors.push({ k: this.k, car: c.id, lap, cond: fl, to }); this._ev('pit_request', { car: c.id, to, wear: c.wear, by: 'floor' });
      }
    }
    /* 你的工程师自动进站（strategy auto）在开进站性格时只守一条：不替你换上违反底线的胎（现在的胎合规时）。
     *   决定 26（11-28）：去掉防摇摆——契约“你的车队和 P3 一样”，比对手更早看懂天本来就是你的优势；防摇摆只管对手。
     *   返回 true = 照常请求；false = 这次不请求（call.acted 记原因）。你自己按 P 不受影响 */
    _psEngGate(c, pl, call) {
      const to = pl.to, fl = this._floorCond(c);
      if (to && !fl && this._floorCond(c, to)) { call.acted = 'floor_guard'; return false; }
      return true;
    }
    /* 换完胎：清底线计数；换了胎的种类（干 / 半雨 / 全雨）→ 记防摇摆用的圈数与湿区数、复盘窗口终点 */
    _psPitDone(c, from, to) {
      if (!this._floorCond(c)) { c.floorN = 0; c.floorWarn = null; }   // 换上的胎仍违规（例如你手动换错）→ 底线计数不清零
      if (to && M2.tyreFamily(to) !== M2.tyreFamily(from || 'T0')) {
        const nW = this._p4nWet(), lead = this.cars.reduce((m, o) => Math.max(m, this.lapOf(o)), 0);
        c.wxPitLap = this.lapOf(c); c.wxPitN = nW; this.p4.famLap = lead;
        this.p4.fam.push({ k: this.k, car: c.id, lap: c.wxPitLap, from, to, n_wet: nW, why: c.ai ? (c.psWhy || null) : 'team' });
      }
    }
    /* 盯人：x 刚进站（不是修车）。跟风派：身后最近的车是 x、≤ ps_follow 秒、同一圈 → 下一个决策点跟进；领跑的对手：x 是第二名、≤ ps_lead2 秒、同一圈 → 跟进 */
    _psCover(x) {
      const tn = this.tune, lapX = this.lapOf(x), on = this.cars.filter(o => !o.finished && !o.crash), gs = (a, b) => (a.dist - b.dist) / Math.max(5, a.v);
      for (const f of this.cars) {
        if (!f.ps || f.ps.ps !== 'follow' || f === x || f.pit || f.finished || f.crash || this.lapOf(f) !== lapX) continue;
        let nb = null; for (const o of on) if (o !== f && (o === x || !o.pit) && o.dist < f.dist && (!nb || o.dist > nb.dist)) nb = o;
        if (nb === x && gs(f, x) <= tn.ps_follow) this._psSetCover(f, x, 'follow');
      }
      const ord = on.slice().sort((a, b) => b.dist - a.dist), L = ord[0];
      if (ord.length >= 2 && ord[1] === x && L.ps && !L.pit && this.lapOf(L) === lapX && gs(L, x) <= tn.ps_lead2) this._psSetCover(L, x, 'lead2');
    }
    _psSetCover(f, x, why) { const rec = { k: this.k, car: f.id, by: x.id, why, lap: this.lapOf(f), to: x.pit.to || null, used: false }; this.p4.covers.push(rec); f.cover = { lap: rec.lap, to: rec.to, by: x.id, why, rec }; }
    /* 复盘记录（每个网格点）：第一滴雨、领跑圈的名次快照、每圈最大湿区数 */
    _p4Step() {
      const P = this.p4, lead = this.cars.reduce((m, c) => Math.max(m, this.lapOf(c)), 0);
      if (this.wet && P.firstRainK == null && this.wxNow && (this.wxNow.rain > 0 || this.wxNow.W >= M2.WXZ12.wet_thr)) { P.firstRainK = this.k; P.firstRainLap = lead; }
      if (lead !== P.lead) { P.lead = lead; P.snaps.push({ lap: lead, k: this.k, ord: this.cars.slice().sort((a, b) => b.dist - a.dist).map(c => c.id) }); }
      const n = this._p4nWet(); if (!(P.wetByLap[lead] >= n)) P.wetByLap[lead] = n;
    }
    /* 雨天进站复盘（summary.pit4）：窗口 = 第一滴雨那一圈（晴天 = 第 1 圈）开始 → 最后一次换胎种类后再过一圈结束（没人换种类 = 比赛结束）；
     *   名次差 = 窗口起点名次 − 终点名次（> 0 = 赚了）；超车按记录里的 kind 拆成 进站换位 pit / 赛道超车 track / 其他 other（近似） */
    _p4Sum() {
      const P = this.p4, st = this.standings().slice().sort((a, b) => a.pos - b.pos).map(x => x.id);
      const lapA = P.firstRainLap != null ? P.firstRainLap : 1, lapB = P.famLap != null ? Math.min(this.laps || Infinity, P.famLap + 1) : null;
      const sA = P.snaps.filter(x => x.lap <= lapA).pop() || P.snaps[0] || null, sB = lapB != null ? (P.snaps.find(x => x.lap > lapB) || null) : null;
      const ordA = sA ? sA.ord : null, ordB = sB ? sB.ord : st, kA = sA ? sA.k : 0, kB = sB ? sB.k : this.k;
      const ots = this.overtakes.filter(o => o.k >= kA && o.k <= kB);
      const cars = this.cars.map(c => {
        const ot = { pit: 0, track: 0, other: 0 };
        for (const o of ots) { const s = o.a === c.id ? 1 : o.b === c.id ? -1 : 0; if (s) ot[o.kind === 'pit' ? 'pit' : o.kind === 'on_track' ? 'track' : 'other'] += s; }
        const p0 = ordA ? ordA.indexOf(c.id) + 1 : null, p1 = ordB.indexOf(c.id) + 1;
        return { id: c.id, ps: c.ps ? c.ps.ps : null, acc: c.ps ? c.ps.acc : null, dl: c.ps ? c.ps.dl : null, tyre0: c.tyre0 || c.cfg.parts.tyre,
                 pits: c.pits.map(p => ({ lap: p.lap, from: p.from, to: p.to, repair: !!p.repair, sc: !!p.sc })), pos0: p0, pos1: p1, gain: p0 != null ? p0 - p1 : null, ot };
      });
      const wet = []; for (let l = 1; l <= (this.laps || 0); l++) wet.push(P.wetByLap[l] || 0);
      const tune = {}; for (const kk of Object.keys(this.tune)) if (M2.TUNE12[kk] && M2.TUNE12[kk].mod === 'pit') tune[kk] = this.tune[kk];
      const cp = a => a.map(x => { const o = Object.assign({}, x); delete o.rec; return o; });
      return { wet_by_lap: wet, window: { lap_a: lapA, lap_b: lapB, k_a: kA, k_b: kB, rain: P.firstRainK != null }, cars,
               covers: cp(P.covers), floors: cp(P.floors), flips: cp(P.flips), warns: cp(P.warns), fam: cp(P.fam), tune };
    }
    // ---------- impl-12 P4 车手档案（spec.profile，规则见 config.js M2.PROF12） ----------
    _pfIn(o) { const t = o.prof.in; return t === 'in' ? this.tune.pf_in : t === 'fast' ? 1 - this.tune.pf_in : M2.DUEL12.in0; }
    _pfG(o) { return 1 + (M2.PROF12.g[o.prof.g] - 1) * this.tune.pf_g; }
    _pfPr(o) { return 1 + (M2.PROF12.pr[o.prof.pr] - 1) * this.tune.pf_pr; }
    // ---------- impl-12 P4 维修位（spec.pit_boxes，规则见 config.js M2.PIT4） ----------
    /* 6 个格子沿维修道排开（间距 box_gap，放不下就缩小）：你在第 3 格（= 原来的停车点），对手按车号依次填其余格（超过 5 辆时轮着共用） */
    _boxInit() {
      const X = M2.PIT4, G = this._pitGeom(), PT = this.T.pit, lo = PT.taper + X.shift_u, hi = G.L - PT.taper - X.shift_u;
      const gap = Math.max(0.5, Math.min(X.box_gap, (G.uBox - lo) / 2, (hi - G.uBox) / (X.boxes - 3)));
      const us = []; for (let i = 0; i < X.boxes; i++) us.push(G.uBox + (i - 2) * gap);
      const fr = []; for (let i = 0; i < X.boxes; i++) if (i !== 2) fr.push(i);
      let j = 0; for (const c of this.cars) c.box = c.isPlayer ? 2 : fr[(j++) % fr.length];
      this.box = { us, gap, lat: G.laneLat + PT.side * X.box_dl, waits: 0, waitS: 0, minGap: Infinity, minGapIn: Infinity, snap: null };
    }
    /* 进 / 出自己格子的横移（smoothstep，各 shift_u）：返回 { o 横向偏移, d 偏移对 u 的导数 }；p.bx = 横移进度 0..1（< box_frac 算在限速道上） */
    _boxOff(c) {
      const X = M2.PIT4, p = c.pit, G = this._pitGeom(), uB = this.box.us[c.box], sh = X.shift_u, D = this.box.lat - G.laneLat;
      const sm = x => x * x * (3 - 2 * x), dsm = x => 6 * x * (1 - x), cl = x => Math.max(0, Math.min(1, x));
      let f = 0, d = 0;
      if (p.ph === 'stop') f = 1;
      else if (p.ph === 'in') { const x = cl((p.u - (uB - sh)) / sh); f = sm(x); d = x > 0 && x < 1 ? dsm(x) / sh : 0; }
      else { const x = cl((p.u - uB) / sh); f = 1 - sm(x); d = x > 0 && x < 1 ? -dsm(x) / sh : 0; }
      p.bx = f; return { o: D * f, d: D * d };
    }
    /* 限速道规则：出格子前看限速道上后方 rel_back、前方 rel_fwd 以内有没有车，有就原地等（返回 0）；在限速道上时跟前车 v ≤ 前车 + follow_k × (距离 − min_gap) */
    _boxLimit(c, vt, dt) {
      // lane：在限速道上的车 = 横移进度 < box_frac，或已经放行、正在横移出格（相邻两格同一刻都看到“没车”会一起放行，并排横移时车身擦到一点）
      const X = M2.PIT4, p = c.pit, B = this.box, lane = o => o !== c && !!o.pit && ((o.pit.bx || 0) < X.box_frac || (o.pit.ph === 'out' && !!o.pit.rel));
      if (p.ph === 'out' && !p.rel) {
        if (this.cars.some(o => lane(o) && o.pit.u > p.u - X.rel_back && o.pit.u < p.u + X.rel_fwd)) { if (!p.wt) B.waits += 1; p.wt = (p.wt || 0) + dt; B.waitS += dt; return 0; }
        p.rel = true; if (p.wt) this._ev('pit_release', { car: c.id, wait: +p.wt.toFixed(3) });
      }
      if ((p.bx || 0) < X.box_frac) {
        let du = null, ov = 0;
        for (const o of this.cars) if (lane(o)) { const d = o.pit.u - p.u; if (d > 0 && (du == null || d < du)) { du = d; ov = o.v; } }
        if (du != null) { vt = Math.min(vt, Math.max(0, ov + X.follow_k * (du - X.min_gap))); const kk = p.u < this.T.pit.taper ? 'minGapIn' : 'minGap'; if (du < B[kk]) B[kk] = du; }   // 入口汇入段（赛道上本来就贴着、一起拐进来的两车）单独记
      }
      return vt;
    }
    _boxSnap() { const B = this.box; return B.snap || (B.snap = { us: B.us.slice(), lat: B.lat, cars: this.cars.map(c => c.box) }); }
    _boxSum() { const B = this.box, by = {}; for (const c of this.cars) by[c.id] = c.box; return { gap: B.gap, us: B.us.slice(), lat: B.lat, by, waits: B.waits, wait_s: +B.waitS.toFixed(3), min_gap: Number.isFinite(B.minGap) ? +B.minGap.toFixed(3) : null, min_gap_entry: Number.isFinite(B.minGapIn) ? +B.minGapIn.toFixed(3) : null }; }

    // ---------- 进站（规则见 config.js PIT）----------
    /* 维修区接管时的运动：沿赛道前进 u（从维修道入口算起），横向位置按平滑曲线在路面与维修道之间移动；速度按限速/停车规则。
     * 车头方向 = 赛道方向 + 横移角。不经过 carStepG1，所以不磨胎、不耗电、不受尾流与接触影响。 */
    _pitGeom() {
      const T = this.T, PT = T.pit; if (!PT) return null;
      if (!this._pg) this._pg = { L: T.fwd(PT.s_in, PT.s_out), uBox: T.fwd(PT.s_in, PT.s_box), laneLat: PT.side * PT.lat, exitLat: PT.side * (T.HW - M2.PIT.exit_lat_in) };
      return this._pg;
    }
    _pitPose(c) {
      const T = this.T, PT = T.pit, G = this._pitGeom(), p = c.pit, tp = PT.taper;
      const sm = x => x * x * (3 - 2 * x), dsm = x => 6 * x * (1 - x);
      let lat, dl = 0;
      if (p.u < tp) { const x = Math.max(0, p.u / tp); lat = p.lat0 + (G.laneLat - p.lat0) * sm(x); dl = (G.laneLat - p.lat0) * dsm(x) / tp; }
      else if (p.u > G.L - tp) { const x = Math.min(1, (p.u - (G.L - tp)) / tp); lat = G.laneLat + (G.exitLat - G.laneLat) * sm(x); dl = (G.exitLat - G.laneLat) * dsm(x) / tp; }
      else lat = G.laneLat;
      if (this.pitBoxes) { const b = this._boxOff(c); lat += b.o; dl += b.d; }   // impl-12 P4 维修位：进出自己的格子
      const q = T.poseAt(PT.s_in + p.u), th = q.th + Math.atan(dl);
      const bx = q.x - Math.sin(q.th) * lat, by = q.y + Math.cos(q.th) * lat;
      c.th = th; c.x = bx - CAR.body_center[0] * Math.cos(th); c.y = by - CAR.body_center[0] * Math.sin(th);
    }
    _pitStep(c, dt) {
      const PC = M2.PIT, G = this._pitGeom(), p = c.pit, v0 = c.v;
      c.delta = 0; c.slip = 0; c.aLat = 0; c.gripUse = 0; c.deploy = false; c.beta = 0; c.spin = 0; c.ur = 0;
      if (p.ph === 'stop') {
        c.v = 0; p.tStop += dt;
        if (p.tStop >= (p.stopS || PC.stop_s) - 1e-9) this._pitService(c);
      } else {
        let vt = PC.limit_v;
        const uStop = this.pitBoxes ? this.box.us[c.box] : G.uBox;   // impl-12 P4：开维修位时停在自己的格子
        if (p.ph === 'in') vt = Math.min(vt, Math.sqrt(2 * PC.box_decel * Math.max(0, uStop - p.u)));
        if (this.pitBoxes) vt = this._boxLimit(c, vt, dt);
        c.v = c.v > vt ? Math.max(vt, c.v - PC.decel * dt) : Math.min(vt, c.v + PC.accel * dt);
        p.u += c.v * dt;
        if (p.ph === 'in' && (p.u >= uStop - 0.02 || (uStop - p.u < 0.3 && c.v < 0.3))) { p.u = uStop; c.v = 0; p.ph = 'stop'; p.tStop = 0; this._ev('pit_stop', { car: c.id, lap: this.lapOf(c), wear: c.wear }); }
      }
      c.aLon = dt > 0 ? (c.v - v0) / dt : 0;
      if (p.ph === 'out' && p.u >= G.L) { p.u = G.L; this._pitPose(c); this._pitExit(c); return; }
      this._pitPose(c);
    }
    _pitService(c) {
      const p = c.pit, from = c.tyre, to = p.to || c.tyre, rec = { lap: this.lapOf(c), from, to, wear_before: c.wear, k: this.k, t: this.t, repair: !!p.repair, sc: !!p.sc };
      c.lapWear0 -= c.wear; c.wear = 0;   // 本圈磨损 = 换胎前已磨掉的 + 新胎磨掉的
      if (c.axle7) { const before = this._axleSnap(c), stint = c.axle7.stint + 1; c.axle7 = axle7New(); c.axle7.stint = stint;
        this._ev('u7_service', { car: c.id, axis: 'both', lap: rec.lap, reason: 'tyre_service', trigger: { from, to }, effect: 'reset_axles_only', before, after: this._axleSnap(c) }); }
      if (p.repair) { if(M2.q18Inputs&&M2.q18Inputs.on(this,'damage'))M2.q18Inputs.repair(this,c);else c.dmgA = 0; c.dmgG = 0; }   // impl-7：进站一并修好前翼与车身
      if (to && to !== c.tyre) this._setTyre(c, to);   // impl-9：含雨胎（M2.tyreParams）、离地高度
      if (c.q13Tyre) M2.q13Tyres.service(c);
      c.pits.push(rec); p.ph = 'out';
      if (this.age14) this._age14Service(c, rec);   // 同配方也清龄，只在服务完成时，不在请求 / 入口清零
      if (this.pitStyle) this._psPitDone(c, from, to);   // impl-12 P4
      const q13Service = M2.q13Pit ? M2.q13Pit.service(this, c, rec) : null;
      this._ev('pit_service', Object.assign({ car: c.id, lap: rec.lap, from, to, wear_before: rec.wear_before, repair: rec.repair, sc: rec.sc }, q13Service || {}));
    }
    _pitExit(c) {
      c.pit = null; c.delta = 0; c.lastPitK = this.k; c.stintDist0 = c.dist; c.boost = 0;
      if (c.ai) { c.ai.offK = 0; c.ai.slowK = 0; c.ai.r = 0; c.ai.mem = M2.ai.newMem(c.ai.def.ctl); c.ctrl = { r: 0, pedal: 'throttle' }; }
      else if (c.agent) { c.agent.offK = 0; c.agent.slowK = 0; c.agent.r = 0; c.agent.mem = M2.ai.newMem(c.agent.ctl); if (this.pilot === 'driver') c.ctrl = { r: 0, pedal: 'throttle' }; }
      this._ev('pit_exit', { car: c.id, lap: this.lapOf(c), v: c.v });
      if (M2.q13Pit) M2.q13Pit.exit(this, c);
    }
    /* 进站入口：车身中心沿赛道向前越过 s_in 的那个 tick，若有进站请求、不在最后一圈、还没冲线、朝向沿赛道 → 维修区接管 */
    _pitEntry(c, sPrev) {
      const T = this.T, PT = T.pit;
      const f0 = T.fwd(sPrev, PT.s_in), f1 = T.fwd(sPrev, c.s);
      if (!(f0 > 0 && f0 <= f1 && f1 < 5)) return;
      if (c.finished || c.passes < 1) return;
      if (this.laps != null && this.lapOf(c) >= this.laps) { this._ev('pit_cancel', { car: c.id, why: 'last_lap' }); c.pitReq = null; return; }
      if (this.pitGuard15 && c.isPlayer && (this.pilot !== 'driver' || this.pilotReq === 'self') && ['age14', 'engineer', 'pit_guard15'].includes(c.pitBy)) { c.pitReq = null; c.pitBy = null; return; }
      if (this.pitGuard15 && c.isPlayer && c.crash) { this._ev('pit_cancel', { car: c.id, why: 'in_crash' }); return; }
      if (Math.cos(c.th - T.poseAt(c.s).th) < 0.5 || c.v < 1) { this._ev('pit_cancel', { car: c.id, why: 'not_aligned' }); return; }
      const repair = (c.dmgA || 0) > 0.02 || (c.dmgG || 0) > 0.005;
      c.pit = { ph: 'in', u: T.fwd(PT.s_in, c.s), lat0: c.lat, to: c.pitReq, tStop: 0, k0: this.k, repair, stopS: (this.spec.q18_r11 === true && M2.Q18R11 ? M2.Q18R11.pitStopS : M2.PIT.stop_s) + (repair ? M2.DAMAGE.repair_s : 0), sc: !!this.sc };
      c.pitReq = null; c.pitBy = null; c.draft = 0; c.vCap = null; c.curLapPit = true;
      this._ev('pit_enter', { car: c.id, lap: this.lapOf(c), to: c.pit.to, wear: c.wear, v: c.v, repair, sc: !!this.sc });
      if (this.pitStyle && !repair) this._psCover(c);   // impl-12 P4 盯人
    }

    /* 玩家冲线后的结束规则。练习/开放道路：立即结束。短赛：比赛继续（玩家车仍由按键控制，已不计圈、不计超车），
     * 直到所有车冲线，或玩家冲线后满 post_finish_s 秒；界面动作 finish_now 可立即结束。结束原因都是 finish。
     * 结果里每辆车有 finished（完赛/未完赛）；未完赛的车按当时的进度排在完赛车之后。 */
    _finishWaitLimit() {
      return this.q12Route || this.spec.soft5_q10 === true ? M2.Q12_STRATEGY.post_finish_s :
        M2.RACE.post_finish_s + (this.age14 ? M2.AGE14.pen_s : (this.pitMand ? M2.PIT13.mand_pen_s : 0));
    }
    _finishCheck(force) {
      const P0 = this.player();
      if (!P0.finished || this.end) return;
      if (this.mode.ai) {
        if (this.playerFinishK == null) { this.playerFinishK = this.k; this._ev('player_finish', { time: P0.finishT }); }
        const all = this.cars.every(c => c.finished), waited = (this.k - this.playerFinishK) * H;
        if (!force && !all && waited < this._finishWaitLimit() - 1e-9) return;
        if (this.q12Route || this.spec.soft5_q10 === true) this._ev('finish_classification', { waited_s: waited, limit_s: this._finishWaitLimit(),
          cars: this.standings().map(r => { const c = this.cars.find(c => c.id === r.id); return { id: r.id, pos: r.pos, finished: c.finished,
            status: c.finished ? 'FINISHED' : 'DNF', finish_t: c.finishT, laps_done: c.lapTimes.length, passes: c.passes, distance: c.dist, progress: r.progress }; }) });
        this._endRun('finish', { finish_t: P0.finishT, assisted: this.recoveries > 0, all_finished: all, waited_s: waited, ended_by: all ? 'all_finished' : (force ? 'finish_now' : 'post_finish_limit') });
      } else this._endRun('finish', { finish_t: P0.finishT, assisted: this.recoveries > 0 });
    }

    // ---------- 网格点上的规则（接触、赛道位置、测速、超车、尾流）。诊断模式（M0 严格规则）不执行 ----------
    _postGrid() {
      if (this.mode.strict || this.phase === 'COUNTDOWN') return;
      const running = this.phase === 'RUNNING', T = this.T, P0 = this.player();
      if (running && this.cars.length > 1) {
        this._cushion();
        if (this._contacts()) return;
        this._finishCheck(); if (this.end) return;
      }
      for (const c of this.cars) {
        const sPrev = c.s, latPrev = c.lat;
        this._updTrack(c);
        if (c.errK != null && (this.k >= c.errUntilK || c.pit || c.crash)) { c.errK = null; c.errUntilK = null; }   // impl-9 压迫失误的抓地下降结束
        c.latV = running && !c.pit ? (c.lat - latPrev) / H : 0;   // impl-7：横向速度（AI 预判玩家用）
        if (c.offroad) c.lastOffK = this.k;
        if (!running) continue;
        if (c.v > c.vMaxSeen) c.vMaxSeen = c.v;
        if (this.mode.ai && !c.crash && !c.pit && !c.finished) {
          // impl-7 赛道事故：计划中的车在计划的那一圈进入计划的弯 → 失控撞车
          const inc = this.incidents.find(x => !x.done && x.car === c.id);
          if (inc && this.lapOf(c) === inc.lap && T.primAt(T.norm(c.s)).id === inc.prim && c.v > 5) { inc.done = true; this._crash(c, { why: 'incident', flip: c.v > 11.5, side: c.lat >= 0 ? 1 : -1 }); }
          // impl-7 车手失误：从第 2 圈起每圈开始时抽签（impl-8：玩家招募的车手在开车时同样抽签，概率来自“稳定”能力与节奏）
          const ag = this._agentOf(c);
          if (ag && ag.mistake && ag.mistake.untilK != null && !ag.mistake.done && this.k > ag.mistake.untilK) ag.mistake.done = true;   // impl-9 压迫失误：过了那个弯就结束
          if (ag && ag.mistake && ag.mistake.why === 'pressure' && !ag.mistake.done && ag.mistake.lockK == null) {   // impl-9 压迫失误的发作：转进那个弯的一刻失去抓地 pr_lock_s 秒（推头滑宽）
            const mk = ag.mistake, here = T.primAt(T.norm(c.s + 1.5));
            if (here.id === mk.prim) {
              mk.lockK = this.k; c.errK = M2.BATTLE.pr_lock_k; c.errK0 = this.k; c.errUntilK = this.k + Math.round(M2.BATTLE.pr_lock_s / H);
              this._ev('pressure_lock', { car: c.id, by: mk.by, prim: mk.prim, v: c.v });
            }
          }
          if (ag && this.lapOf(c) !== ag.lapSeen) {
            ag.lapSeen = this.lapOf(c);
            if (!(ag.mistake && ag.mistake.why === 'pressure' && !ag.mistake.done)) ag.mistake = null;   // impl-9：跨过起终点线还没发生的压迫失误保留
            if (this.incLevel && ag.lapSeen >= 2 && ag.lapSeen <= this.laps) {
              const fr = this.fairRng, u = fr ? this._fU(5, this._fI(c), 0, ag.lapSeen, 0) : ag.rng(), arcs = T.prims.filter(q => q.kind === 'A'), pick = arcs[Math.floor((fr ? this._fU(5, this._fI(c), 0, ag.lapSeen, 1) : ag.rng()) * arcs.length)];   // impl-13 P3：公平骰子开时按（车, 圈）取数
              if (u < ag.drv.err * M2.DRIVER_ERR.p_lap * this.incLevel.err_mul) { ag.mistake = { lap: ag.lapSeen, prim: pick.id }; this.mistakes.push({ k: this.k, car: c.id, lap: ag.lapSeen, prim: pick.id }); this._ev('driver_error', { car: c.id, lap: ag.lapSeen, prim: pick.id }); }
            }
          }
        }
        if (T.pit && T.closed && c.cfg.model === 'G1') {
          if (c.ai && this.laps != null && !c.pit && !c.crash) {   // AI 进站决策点：维修道入口前 pit_look（impl-7：与玩家工程师同一套计算 M2.strategy.plan）
            const sd = T.norm(T.pit.s_in - M2.AI_PIT.pit_look), f0 = T.fwd(sPrev, sd), f1 = T.fwd(sPrev, c.s);
            if (f0 > 0 && f0 <= f1 && f1 < 5) {
              if (M2.q13Pit && M2.q13Pit.eligible(this, c)) M2.q13Pit.call(this, c, false);
              else { const to = this.pitStyle && !this.age14 ? this._psDecide(c) : M2.ai.pitDecide(c, this); if (to !== c.pitReq) { c.pitReq = to; if (to) this._ev('pit_request', { car: c.id, to, wear: c.wear, sc: !!this.sc, repair: (c.dmgA || 0) > 0.02, ...(this.age14 ? { by: 'age14' } : (this.pitStyle ? { why: c.psWhy } : {})) }); } }
            }
            const e0 = T.fwd(sPrev, T.pit.s_in), e1 = T.fwd(sPrev, c.s);
            if (M2.q13Pit && M2.q13Pit.eligible(this, c) && e0 > 0 && e0 <= e1 && e1 < 5) M2.q13Pit.call(this, c, true);
          }
          if (c.isPlayer && this.laps != null && !c.pit && !c.crash && !c.finished) {   // impl-7 玩家的车队工程师：维修道入口前 ENGINEER.look 处给本圈建议
            const sd = T.norm(T.pit.s_in - M2.ENGINEER.look), f0 = T.fwd(sPrev, sd), f1 = T.fwd(sPrev, c.s);
            if (f0 > 0 && f0 <= f1 && f1 < 5 && c.passes >= 1) { this._engineerCall(c); if (this.pitStyle) this._floorPlayer(c); if (this.pitCond) this._pcPlan(c); }
          }
          if (this.pitCond && c.pcRes && !c.pit) this._pcEntry(c, sPrev);   // impl-13 P3 预约进站：到入口时条件满足 → 这次就进（盖过必须进站 / 底线 / 预案发出的自动请求；你自己按键时预约已经清掉）
          if (this.pitGuard15) this._pitGuard15Entry(c, sPrev); // 条件预约先决；无有效令才在实际最后入口兜底。
          if (c.pitReq && !c.pit) this._pitEntry(c, sPrev);
        }
        if (T.speed_trap_s != null && !c.finished) {   // 测速点：车身中心沿赛道向前越过 speed_trap_s 的那个 tick 的速度
          const f0 = T.closed ? T.fwd(sPrev, T.speed_trap_s) : T.speed_trap_s - sPrev, f1 = T.closed ? T.fwd(sPrev, c.s) : c.s - sPrev;
          if (f0 > 0 && f0 <= f1 && f1 < 5) { const r = { lap: this.lapOf(c), v: c.v, k: this.k }; c.traps.push(r); this._ev('speed_trap', { car: c.id, lap: r.lap, v: c.v }); }
        }
      }
      if (running && this.mode.ai) this._scStep();
      if (running && this.pitStyle) this._p4Step();   // impl-12 P4 复盘记录（每圈湿区数、名次快照）
      if (running && this.mode.ai) { if (this.pilot === 'driver') this.driverTicks += 1; else this.selfTicks += 1; }
      if (running && this.cars.length > 1) this._overtakes();
      this._drafts();
      if (running && this.punch13) this._heatStep();   // impl-13 P3 D2 过热（缺省关）
      if (running && this.fbst) this._fbStep();   // impl-13 P4 D3 明确反馈（缺省关）
      if (running && this.assist.cue) this._h10Step();   // impl-10 记功：险过 / 救回来了（只在“记功”开着时记；护航 / 稳车自己不记，也不给对手加压迫值）
      if (running && this.energy) this._enStep();   // impl-11 电能博弈层（检测线、超车电、低电、各车部署）
      if (running && this.battle) this._battle();   // impl-9 缠斗规则：超车能量判定、压迫值与压迫失误
      if (running && this.duel) this._duelStep();   // impl-12 攻防猜拳
      this._weatherStep();   // impl-9 天气（积水、每车本地抓地修正）
      if (running && this.q11) M2.q11Duel.step(this);
      if (this.pitCond || this.s13) this._pcTick();   // impl-13 P3 预约进站 / D4 车手的判断：记积水涨落（缺省关不走这里）
      if (running && this.pilot !== 'driver' && !P0.pit && !P0.crash && P0.cfg.model === 'G1' && P0.v > 6) {   // impl-9 自己开的操作统计（推头、满舵占比）
        const st = this.steerStat || (this.steerStat = { n: 0, slip: 0, full: 0, capped: 0 });
        st.n += 1; if (P0.slip > 0.05) st.slip += 1; if (Math.abs(P0.delta) >= 0.98 * P0.P.delta_max_rad) st.full += 1; if (P0.ctrl.sa && P0.ctrl.sa.cap < P0.P.delta_max_rad - 1e-9) st.capped += 1;
      }
      if (running) for (const c of this.cars) if (c.draft > M2.DRAFT.count_threshold) c.draftTicks += 1;
      if (running && this.mode.ai && this.laps != null && T.pit && this.k % 60 === 0) { const p = M2.strategy.plan(P0, this, { sc: !!this.sc }); if (p) this.engP = p; }   // HUD 用：每 0.5 秒重算一次（确定）
    }

    // ---------- impl-7 车队工程师（玩家） ----------
    /* 维修道入口前 ENGINEER.look 处：算出剩余比赛的最快方案，记成一次“呼叫”；auto 模式下工程师替你请求进站（你仍可按 P 改或取消），
     * 如果之前是工程师请求的、现在方案不进站了，就撤销；advise / manual 只提示。 */
    _engineerCall(c) {
      const pl = M2.strategy.plan(c, this, { sc: !!this.sc }); if (!pl) return;
      this.engP = pl;
      const call = { k: this.k, lap: pl.lap, pitNow: pl.pitNow, to: pl.to, gain: pl.gain, window: pl.window, sc: pl.sc, dmg: pl.dmg, mode: this.strategy, acted: null };
      if (this.strategy === 'auto' && !this.q12Route && this.lapOf(c) < this.laps && !(this.age14 && c.age14.manual) && !(this.pitGuard15 && (this._pitGuard15Deferred(c) || c.pcRes))) {
        if (pl.pitNow && !c.pitReq && (!this.pitStyle || this._psEngGate(c, pl, call))) { c.pitReq = pl.to; c.pitBy = 'engineer'; call.acted = 'request'; this._ev('pit_request', { car: c.id, to: c.pitReq, wear: c.wear, by: 'engineer' }); }
        else if (!pl.pitNow && c.pitReq && c.pitBy === 'engineer') { c.pitReq = null; c.pitBy = null; call.acted = 'cancel'; this._ev('pit_request', { car: c.id, to: null, wear: c.wear, by: 'engineer' }); }
      }
      if (this.age14) this._age14Player(c, pl, call);
      else if (this.pitMand) this._mandPlayer(c, pl, call);
      this.engCall = call; this.engCalls.push(call);
      this._ev('engineer', { lap: call.lap, pit_now: call.pitNow, to: call.to, gain: call.gain, window: call.window, sc: call.sc, dmg: call.dmg, acted: call.acted });
    }
    // ---------- impl-13 P3 预约进站与雨天预案（spec.pit_cond；规则见 config.js M2.PITC13）。只管你的车，对手不受影响 ----------
    /* 换这种胎要等什么：穿干胎换雨胎 = 'wet'（雨到），穿雨胎换干胎 = 'dry'（路干），同一类（磨损 / 半雨 ↔ 全雨）= null（不预约） */
    _pcKind(c, to) { const f = M2.tyreFamily, a = f(c.tyre || 'T0'), b = f(to); return a === 'dry' && b !== 'dry' ? 'wet' : a !== 'dry' && b === 'dry' ? 'dry' : null; }
    /* 条件此刻满足没有（不偷看预报，只看天和路面）：
     *   快不快 = 各区走线积水按最近 rate_s 秒的涨落外推 look 圈（名义圈时），每区用工程师同一张“有效抓地 → 单圈秒数”表（M2.strategy.lapModel）
     *     算“要换的胎”和“现在这套胎”的用时（都按新胎；抓地 = 配方抓地 × 湿地系数），按区长加权：换上去不比现在慢 = 快。
     *   'wet'（穿干胎等雨）= 快，或者任何一区已经连续下雨 ≥ wet_after 圈（雨是跳着变大的，只看积水会慢半拍；毛毛雨约一圈后变大是公开规则，大字里就写着）；
     *   'dry'（穿雨胎等路干）= 快，并且各区都没在下雨。 */
    _pcMet(cond, c, to, wa) {   // wa：“连续下雨多少圈算雨到”，缺省 PITC13.wet_after（D4 车手的判断按意识晚一点）
      const X = M2.PITC13, now = this.wxNow; if (!now || !c || !to) return false;
      const zs = this.wzS, f = zs ? this.wxPlan.zn.f : [1], S = zs || [now], h = this.pcHist, o = h && h.length ? h[0] : null, dt = o ? this.t - o.t : 0, L = M2.WEATHER.lap_nom_s, look = X.look * L;
      const LM = M2.strategy.lapModel, lt = (id, w) => LM(M2.tyreParams(c.cfg.parts, id).grip * M2.wetMul(M2.tyreFamily(id), w));
      let t0 = 0, t1 = 0;
      for (let z = 0; z < S.length; z++) { const w0 = S[z].Wl || 0, r = o && dt > 0 ? (w0 - o.wl[z]) / dt : 0, w = Math.max(0, Math.min(1, w0 + r * look)); t0 += f[z] * lt(c.tyre || 'T0', w); t1 += f[z] * lt(to, w); }
      const fast = t1 <= t0, rs = this.pcRain || [];
      if (cond === 'wet') return fast || rs.some(x => x != null && this.t - x >= (wa != null ? wa : X.wet_after) * L);
      return fast && !S.some(z => (z.rain || 0) > 0);
    }
    /* 每 tick（天气更新之后）记一笔各区走线积水，只留最近 rate_s 秒（外推用的涨落速度）；并记每区这一阵雨从什么时候开始连续下（停了清掉） */
    _pcTick() {
      const S = this.wzS || (this.wxNow ? [this.wxNow] : null); if (!S) return;
      const h = this.pcHist || (this.pcHist = []); h.push({ t: this.t, wl: S.map(z => z.Wl || 0) });
      while (h.length > 1 && this.t - h[0].t > M2.PITC13.rate_s) h.shift();
      const rs = this.pcRain || (this.pcRain = S.map(() => null));
      for (let z = 0; z < S.length; z++) { if ((S[z].rain || 0) > 0) { if (rs[z] == null) rs[z] = this.t; } else rs[z] = null; }
    }
    /* 进站键（1–5、0）：第一下 = 预约（条件还没满足时），第二下 = 这圈就进，第三下 = 取消；返回 null = 照常发 pit_request */
    _pcKey(P0, to) {
      const r = P0.pcRes, lap = this.lapOf(P0);
      if (!to || P0.pitReq === to) { P0.pitReq = null; P0.pcRes = null; return null; }
      if (r && r.to === to) { P0.pcRes = null; P0.pitReq = to; this.pcLog.push({ k: this.k, lap, to, cond: r.cond, act: 'now' }); return null; }
      const cnd = this._pcKind(P0, to);
      if (cnd && !this._pcMet(cnd, P0, to)) {
        P0.pcRes = { to, cond: cnd, k: this.k, lap }; P0.pitReq = null; P0.pitBy = null; this.pcLog.push({ k: this.k, lap, to, cond: cnd, act: 'set' });
        this._ev('pit_cond', { car: P0.id, to, cond: cnd, act: 'set', lap }); return ['accepted', 'pit_cond'];
      }
      P0.pcRes = null; P0.pitReq = to; return null;
    }
    /* 越过维修道入口的那个 tick：条件满足 → 变成普通进站请求（同一个 tick 里 _pitEntry 接管；原来的自动请求被盖掉，记在 over）；换过同类胎了 → 预约作废；最后一圈 → 作废 */
    _pcEntry(c, sPrev) {
      const T = this.T, PT = T.pit, f0 = T.fwd(sPrev, PT.s_in), f1 = T.fwd(sPrev, c.s);
      if (!(f0 > 0 && f0 <= f1 && f1 < 5) || c.finished || c.passes < 1) return;
      const r = c.pcRes, lap = this.lapOf(c); r.seen = (r.seen || 0) + 1;
      if (!this._pcKind(c, r.to)) { c.pcRes = null; this.pcLog.push({ k: this.k, lap, to: r.to, cond: r.cond, act: 'void' }); this._ev('pit_cond', { car: c.id, to: r.to, cond: r.cond, act: 'void', lap }); return; }
      if (!this._pcMet(r.cond, c, r.to)) return;
      if (this.laps != null && lap >= this.laps) { c.pcRes = null; this.pcLog.push({ k: this.k, lap, to: r.to, cond: r.cond, act: 'last_lap' }); this._ev('pit_cond', { car: c.id, to: r.to, cond: r.cond, act: 'last_lap', lap }); return; }
      const over = c.pitReq ? c.pitBy || 'other' : null;
      c.pcRes = null; c.pitReq = r.to; c.pitBy = 'cond'; this.pcLog.push({ k: this.k, lap, to: r.to, cond: r.cond, act: 'fire', seen: r.seen, ...(over ? { over } : {}) });
      this._ev('pit_cond', { car: c.id, to: r.to, cond: r.cond, act: 'fire', lap, seen: r.seen, ...(over ? { over } : {}) }); this._ev('pit_request', { car: c.id, to: r.to, wear: c.wear, by: 'cond' });
    }
    /* 雨天预案（你的车，工程师决策点）：按性格读工程师方案，只为天气换胎；你按过键 / 有预约 / 工程师自动时不管 */
    _pcPlan(c) {
      const rp = c.rainPlan, X = M2.PITC13; if (!rp || rp === 'manual' || this.strategy === 'auto') return;
      const lap = this.lapOf(c); if (lap < 1 || lap >= this.laps) return;
      if ((c.pitReq && c.pitBy !== 'plan') || c.pcRes) return;
      const fam = id => M2.tyreFamily(id || 'T0'), f0 = fam(c.tyre), wp = this.wxPlan, L = M2.WEATHER.lap_nom_s, zn = !!wp.zn;
      const fcFn = rp === 'early' ? (t0, lap0, n) => weatherForecast(wp, Math.max(0, t0 + X.lead * L), lap0, n, zn ? [0, 0, 1] : undefined) : null;
      const pl = M2.strategy.plan(c, this, { sc: !!this.sc, d1: true, fcFn, loss: this.pitStyle ? M2.PIT4.loss_s : undefined });
      let to = null, why = null;
      if (pl && pl.pitNow && fam(pl.to) !== f0) { if (rp === 'hold' && !(pl.d1 != null && pl.d1 >= X.hold_s)) why = 'hold_wait'; else { to = pl.to; why = rp; } }
      const fl = this._floorCond(c);
      if (to && this._floorCond(c, to)) { if (fl) to = this._floorTyre(c, pl, fl); else if (to === 'W' && f0 === 'dry' && !this._floorCond(c, 'I')) to = 'I'; else { to = null; why = 'floor_guard'; } }
      c.pcWhy = why;
      if (to && to !== c.pitReq) { c.pitReq = to; c.pitBy = 'plan'; this.pcLog.push({ k: this.k, lap, to, plan: rp, act: 'plan' }); this._ev('pit_request', { car: c.id, to, wear: c.wear, by: 'plan', why }); }
      else if (!to && c.pitReq && c.pitBy === 'plan') { c.pitReq = null; c.pitBy = null; this.pcLog.push({ k: this.k, lap, to: null, plan: rp, act: 'plan_cancel' }); this._ev('pit_request', { car: c.id, to: null, wear: c.wear, by: 'plan' }); }
    }
    /* impl-13 P1 正赛必须进站一次（只管你的车；对手和工程师靠 plan 里的罚时）。
     *   车手开 + 你没让工程师自动安排（manual / advise）→ 默认规则：磨损 ≥ def_wear，或到了倒数第 def_last + 1 圈还没进过站 → 自动请求进站（你已经按了键就不改）；
     *   自己开 → 只提醒（mandWarn：车下轮胎标签闪 + 一声提示音，每圈一次）；工程师自动 → 它的 plan 已经把罚时算进去了。 */
    _mandPlayer(c, pl, call) {
      const X = M2.PIT13, lap = this.lapOf(c);
      if (c.pits.length || c.pit || this.strategy === 'auto') { c.mandWarn = null; return; }
      if (this.pilot === 'driver' && this.strategy !== 'manual') {
        c.mandWarn = null;
        // impl-13 P3：你有预约（“雨到就进 / 路干就进”，只在 pit_cond 开时才有）= 你已经按了键 → 只在最后一次机会（倒数第 def_last + 1 圈）兜底，不再因为磨损提前叫你进站
        if (!c.pitReq && lap < this.laps && (c.pcRes ? lap >= this.laps - X.def_last : (c.wear >= X.def_wear || lap >= this.laps - X.def_last))) {
          const to = this._mandTyre(c, pl); c.pitReq = to; c.pitBy = 'mand'; call.acted = 'mand';
          this._ev('pit_request', { car: c.id, to, wear: c.wear, by: 'mand' });
        }
        return;
      }
      if (!c.pitReq && lap < this.laps && (c.wear >= X.warn_wear || lap >= this.laps - X.warn_last)) {
        if (!c.mandWarn || c.mandWarn.lap !== lap) { c.mandWarn = { k: this.k, lap }; this._ev('mand_warn', { car: c.id, lap, wear: c.wear }); }
      } else c.mandWarn = null;
    }
    /* 默认规则换的胎：路况违反底线时按底线选；否则用工程师方案里的第一次进站的胎，没有就换同一种 */
    _mandTyre(c, pl) { const fl = this._floorCond(c); if (fl) return this._floorTyre(c, pl, fl); return (pl && pl.to) || c.tyre || 'T0'; }
    _notice(kind, text, extra) { this.notice = Object.assign({ k: this.k, t: this.t, kind, text }, extra || {}); }

    // ---------- impl-7 事故（翻车，夸张的简化版，规则见 config.js CRASH） ----------
    _crash(c, info) {
      if (c.crash || c.pit || c.finished || c.cfg.model !== 'G1') return;
      const K = M2.CRASH, D = M2.DAMAGE, side = info.side || (c.lat >= 0 ? 1 : -1), flip = !!info.flip;
      c.crash = { ph: 'air', t: 0, z: 0, vz: flip ? K.vz_flip : K.vz, roll: 0, rs: side, yaw: 0, ys: info.ys || side, dir: c.th + side * 0.5, flip, why: info.why, by: info.by || null, k0: this.k, tRest: 0 };
      if(M2.q18Inputs&&M2.q18Inputs.on(this,'damage'))M2.q18Inputs.damage(this,c,Math.max(c.dmgA||0,D.crash_aero));else c.dmgA = Math.max(c.dmgA || 0, D.crash_aero); c.dmgG = Math.max(c.dmgG || 0, D.crash_grip);
      c.crashes += 1; c.lastCrashK = this.k; c.curLapAssisted = true; c.draft = 0; c.boost = 0; c.vCap = null; c.beta = 0; c.spin = 0;
      if (c.isPlayer) this.Hs = {}; if (this.r11) this.r11.held = 0;
      const rec = { k: this.k, t: this.t, car: c.id, name: c.name, why: info.why, by: info.by || null, hit: info.hit || null, v: c.v, flip, lap: this.lapOf(c), s: c.s };
      this.crashes.push(rec);
      this._ev('crash', { car: c.id, why: info.why, by: rec.by, hit: rec.hit, v: c.v, flip, lap: rec.lap, s: c.s });
      const meName = this.pilot === 'driver' && this.player().agent ? this.player().agent.drv.who : '你';   // impl-8：车手开时用车手的名字
      const nm = id => (id === 'P' ? meName : (this.cars.find(x => x.id === id) || {}).name), who = c.isPlayer ? meName : c.name;
      const zn = this.T.zoneAt ? String(this.T.zoneAt(c.s).name || '').replace(/^制动区：/, '').split('：')[0] : '', at = zn ? '在' + zn : '';   // 例如“在5 号弯”
      // impl-7：重撞时“谁撞人谁出事”——hit = 被撞的那辆车（它只被撞歪，不出局）
      const text = info.hit ? who + ' ' + at + '撞上了 ' + nm(info.hit) + (flip ? '，' + who + '翻车了！' : '，' + who + '撞坏了！') : (info.by ? nm(info.by) + ' 撞上了 ' + who : who + ' ' + at + '失控') + (flip ? '，翻车了！' : '，撞车了！');
      this._notice('crash', text, { car: c.id });
      this._scDeploy(info.why, c.id);
    }
    _crashStep(c, dt) {
      const K = M2.CRASH, q = c.crash, v0 = c.v;
      q.t += dt;
      if (q.ph === 'air') {
        q.vz -= K.g * dt; q.z += q.vz * dt; if (q.flip) q.roll += q.rs * K.roll_rate * dt;
        c.v = Math.max(0, c.v - K.air_decel * dt);
        if (q.z <= 0) { q.z = 0; q.vz = 0; q.ph = 'slide'; }
      } else if (q.ph === 'slide') {
        c.v = Math.max(0, c.v - K.slide_decel * dt);
        if (c.v <= K.rest_v) { c.v = 0; q.ph = 'rest'; q.tRest = 0; }
      } else { c.v = 0; q.tRest += dt; }
      if (q.ph !== 'air' && q.roll !== 0) {   // 落地后翻滚角收回到整圈（四轮着地），沿原来的翻滚方向
        const turn = 2 * Math.PI, tgt = Math.sign(q.roll) * Math.ceil(Math.abs(q.roll) / turn - 0.05) * turn;
        q.roll += (tgt - q.roll) * Math.min(1, dt / K.settle_s);
      }
      q.yaw += q.ys * K.yaw_rate * Math.min(1, c.v / 8) * dt;
      c.x += c.v * Math.cos(q.dir) * dt; c.y += c.v * Math.sin(q.dir) * dt;
      c.delta = 0; c.slip = 0; c.aLat = 0; c.gripUse = 0; c.deploy = false; c.beta = 0; c.spin = 0; c.ur = 0;
      c.aLon = dt > 0 ? (c.v - v0) / dt : 0;
    }
    _crashEnd(c) {
      const q = c.crash; c.crash = null;
      this._recover(c, 'crash');
      this._ev('crash_end', { car: c.id, dur: (this.k - q.k0) * H });
    }

    // ---------- impl-7 安全车（规则见 config.js SC） ----------
    _leader() { let b = null; for (const c of this.cars) if (!c.crash && !c.finished && (!b || c.dist > b.dist)) b = c; return b; }
    _scDeploy(why, carId) {
      if (!this.mode.ai || this.phase !== 'RUNNING' || this.laps == null) return;
      const lead = this._leader(); if (!lead) return;
      if (this.sc) { if (this.sc.ph !== 'restart') { this.sc.kLast = this.k; if (this.sc.ph === 'in') { this.sc.ph = 'deploy'; this._ev('sc_extend', { car: carId }); } } return; }
      if (this.lapOf(lead) >= this.laps) { this._ev('sc_skip', { why: 'last_lap', car: carId }); return; }
      const S = M2.SC, s = this.T.norm(lead.s + S.spawn_ahead);
      this.sc = { ph: 'deploy', k0: this.k, kLast: this.k, s, v: S.v_sc, why, car: carId, n: this.scPeriods.length + 1, x: 0, y: 0, th: 0, leadLap: null };
      this._scPose();
      this.scPeriods.push({ k0: this.k, t0: this.t, lap: this.lapOf(lead), why, car: carId, k1: null, t1: null, pits: 0 });
      for (const c of this.cars) c.curLapSC = true;
      this._ev('sc_deploy', { why, car: carId, lap: this.lapOf(lead), s });
      const cause = this.notice && this.notice.k === this.k && this.notice.kind === 'crash' ? this.notice.text + '　' : '';   // 事故与安全车同一 tick：合成一条，别让安全车提示盖掉“谁在哪出事”
      this._notice('sc', cause ? cause + '安全车出动！' : '安全车出动！不能超车，排队跟上。进站损失只有平时的一半左右。', { car: carId });   // 规则另有提示条（warn）常驻说明
    }
    _scPose() { const q = this.T.poseAt(this.sc.s); this.sc.x = q.x; this.sc.y = q.y; this.sc.th = q.th; }
    _scStep() {
      const S = M2.SC, T = this.T, sc = this.sc;
      for (const c of this.cars) c.vCap = null;
      if (!sc) return;
      const q = this.cars.filter(c => !c.crash && !c.pit && !c.finished);
      const lead = this._leader();
      if (sc.ph === 'deploy' || sc.ph === 'in') {
        q.sort((a, b) => T.fwd(a.s, sc.s) - T.fwd(b.s, sc.s));
        const gapLead = q.length ? T.fwd(q[0].s, sc.s) : 0;
        let vt = S.v_sc * (gapLead > S.wait_gap ? 0.55 : 1);
        for (let ds = 0; ds <= 30; ds += 1) { const R = M2.ai.radiusAt(T, sc.s + ds); if (R !== Infinity) vt = Math.min(vt, Math.sqrt(S.sc_grip * R + 2 * S.sc_brake * ds)); }
        sc.v += Math.max(-6 * H, Math.min(4 * H, vt - sc.v));
        const sPrev = sc.s; sc.s = T.norm(sc.s + sc.v * H); this._scPose();
        if (sc.ph === 'deploy' && (((this.k - sc.kLast) * H >= S.min_s && !this.cars.some(c => c.crash)) || (lead && this.lapOf(lead) >= this.laps))) {
          sc.ph = 'in'; this._ev('sc_in_this_lap', {}); this._notice('sc_in', '安全车本圈进站，准备重新起跑。');
        }
        if (sc.ph === 'in' && T.pit) { const f0 = T.fwd(sPrev, T.pit.s_in), f1 = T.fwd(sPrev, sc.s); if (f0 > 0 && f0 <= f1 && f1 < 5) { sc.ph = 'restart'; sc.leadLap = lead ? this.lapOf(lead) : 0; sc.leadId = lead ? lead.id : null; this._ev('sc_restart', { lead: sc.leadId }); } }
        q.forEach((c, i) => {
          const ahead = i === 0 ? null : q[i - 1], gap = ahead ? T.fwd(c.s, ahead.s) - CAR.length : T.fwd(c.s, sc.s) - CAR.length, vA = ahead ? ahead.v : sc.v;
          c.vCap = Math.max(0, Math.min(S.v_catch, vA + S.k_gap * (gap - S.queue_gap)));
        });
      } else {   // restart：安全车已离开，领跑车以 v_lead 带队到起终点线，绿旗
        const L0 = this.cars.find(c => c.id === sc.leadId);   // 安全车离开时的领跑车越过起终点线（或冲线完赛）= 绿旗
        if (!L0 || L0.finished || L0.crash || this.lapOf(L0) > sc.leadLap) { this._scEnd(); return; }
        q.sort((a, b) => T.fwd(a.s, L0.s) - T.fwd(b.s, L0.s));
        q.forEach((c, i) => {
          if (i === 0) { c.vCap = S.v_lead; return; }
          const ahead = q[i - 1], gap = T.fwd(c.s, ahead.s) - CAR.length;
          c.vCap = Math.max(0, Math.min(S.v_catch, ahead.v + S.k_gap * (gap - S.queue_gap)));
        });
      }
    }
    _scEnd() {
      const per = this.scPeriods[this.scPeriods.length - 1];
      if (per) { per.k1 = this.k; per.t1 = this.t; per.pits = this.cars.reduce((n, c) => n + c.pits.filter(p => p.sc && p.k >= per.k0).length, 0); }
      this.sc = null; for (const c of this.cars) c.vCap = null;
      this._ev('sc_end', {});
      this._notice('green', '绿旗！比赛恢复。');
    }

    /* impl-7 并排保护（玩家，spec.assist.side）：旁边紧贴着有车时，朝它那边的转向请求不生效（除非已经在离开它）。返回实际生效的转向请求。 */
    _sideGuard(c, r) {
      const A = M2.ASSIST, hx = Math.cos(c.th), hy = Math.sin(c.th), b = bodyCenter(c);
      for (const o of this.cars) {
        if (o === c || o.pit || o.crash) continue;
        const q = bodyCenter(o), dx = q[0] - b[0], dy = q[1] - b[1], lo = dx * hx + dy * hy, la = -dx * hy + dy * hx;
        if (Math.abs(lo) > A.side_len || Math.abs(la) > CAR.width + A.side_gap || Math.sign(la) !== r) continue;
        const away = -r * c.v * Math.sin(M2.geomUtil.wrapPi(c.th - o.th));   // 相对对方行驶方向、离开对方的横向速度
        if (away > A.side_vlat) continue;
        if (this.k - this.assistLogK > 60) { this.assistSide += 1; this._ev('assist_side', { other: o.id, la, lo }); }
        this.assistLogK = this.k;
        return 0;
      }
      return r;
    }

    /* impl-9 速度感应转向（规则见 config.js M2.STEER）：返回 { cap, rin, rout } 交给 carStepG1。按住时长从按下这个方向的时刻算起（子步开始时刻，确定）。 */
    _steerCap(c, r, pedal, t0) {
      const S = M2.STEER, P = c.P, dmax = P.delta_max_rad;
      if (r !== c.saR) { c.saR = r; c.saT0 = t0; c.saD0 = Math.abs(c.delta || 0); }
      if (r === 0) return { cap: dmax, rin: dmax / S.t_in, rout: Math.max(c.saD0 || 0, S.min_deg * Math.PI / 180) / S.t_rel };   // 松键：从松开时的转角线性回正，用时 t_rel
      const b = c.beta || 0;
      if (r * b < 0 && Math.abs(b) > 0.02) return { cap: dmax, rin: dmax / P.t_build_s, rout: dmax / S.t_out };   // 反打（与车尾滑移方向相反）不限制
      const v = Math.max(0.1, c.v), mu = c.mu > 0 ? c.mu : P.grip;
      // 制动时按 brake_k × 实际制动减速度估计（< 1 = 留一点循迹刹车的余地：松刹车的那一刻转角已经接近极限）
      const aLon = pedal === 'throttle' ? Math.max(0, c.aLon || 0) : (pedal === 'brake' ? Math.max(P.decel_coast, (S.brake_k || 0) * Math.min(P.brake_max, mu)) : P.decel_coast);
      const latCap = Math.sqrt(Math.max(0, mu * mu - aLon * aLon));
      const hold = Math.max(0, t0 - c.saT0), g = S.g0 + (S.g1 - S.g0) * Math.min(1, hold / S.t_full);
      const raw = Math.atan(P.wheelbase * latCap / (v * v)) * g - (r * b > 0 ? M2.SLIDE.steer_couple * Math.abs(b) : 0);
      const cap = Math.max(S.min_deg * Math.PI / 180, Math.min(dmax, raw));
      return { cap, rin: cap / S.t_in, rout: dmax / S.t_out };
    }

    // ---------- impl-11 电能博弈层（spec.energy；规则见 config.js M2.ENERGY） ----------
    /* 部署区掩码（按 1 单位分辨率预先算好）与每辆车的电池 c.en */
    _enInit() {
      const EN = M2.ENERGY, T = this.T, n = Math.ceil(T.TOTAL), sf = T.gates[0].s;
      const lng = T.prims.filter(p => p.kind !== 'A').reduce((b, p) => (!b || p.length > b.length ? p : b), null);
      const zone = { all: new Uint8Array(n), straight: new Uint8Array(n), late: new Uint8Array(n), long: new Uint8Array(n) };
      for (let i = 0; i < n; i++) {
        const s = i + 0.5, st = T.radiusAt(s) === Infinity, u = T.fwd(sf, T.norm(s));
        zone.all[i] = 1; zone.straight[i] = st ? 1 : 0; zone.late[i] = st && u >= EN.late_from * T.TOTAL ? 1 : 0;
        zone.long[i] = lng && s >= lng.s0 + 0.5 * lng.length && s < lng.s1 ? 1 : 0;
      }
      this.enZone = zone; this.enOrders = []; this.enOvN = 0;
      for (const c of this.cars) {
        const pt = c.cfg.parts || {}, b1 = EN.bat[pt.power] || {}, b2 = EN.bat[pt.brake] || {}, cap = EN.cap * (b1.cap || 1) * (b2.cap || 1) * (this.spec.q18_r11 === true && M2.Q18R11 ? M2.Q18R11.energyCapK : 1);
        const style = c.isPlayer ? (c.agent ? M2.enStyleOf(c.agent.rt) : 'smart') : ((c.ai.def && c.ai.def.en_style) || EN.ai_style[c.id] || 'steady');
        c.en = { cap, E: cap, lapCap: EN.lap_cap * cap * (this.spec.q18_r11 === true && M2.Q18R11 ? M2.Q18R11.lapCapK : 1), depK: (b1.dep || 1) * (b2.dep || 1), hK: (b1.harvest || 1) * (b2.harvest || 1), style,
                 map: c.isPlayer ? 'bal' : (EN.styles[style] || EN.styles.steady).map, eff: null, tac: 'free', tacBy: null, fol: 0, lap: this.lapOf(c), lapH: 0, lock: false, dW: 0, dA: 0,
                 credit: null, otNow: false, lineGap: null, lineLap: null, brkLap: null, saving: false, passK: null, passVs: null,
                 gets: 0, uses: 0, expires: 0, empties: 0, used: 0, harvested: 0, lowT: 0, effT: { save: 0, bal: 0, late: 0, full: 0 } };
        c.ers = cap;
      }
      if (this.manager) this._mgrInit();
    }
    /* 某个部署图在车当前位置的附加功率（没电 / 进站 / 事故 / 安全车限速时为 0）。顺带写 en.dA = 部署图的附加低速推进 A（v2，出弯更有劲；没有 A 字段 = 0） */
    _enDW(c, map) {
      const en = c.en; en.dA = 0;
      if(this.spec.q16===true)en.q16Exit=false;
      if (!map || en.lock || en.E <= 1e-9 || c.pit || c.crash || this.sc || c.vCap != null) return 0;
      if(this.spec.q16===true&&!c.finished&&!c.spin&&c.v>5&&en.E>.22*en.cap&&
        (c.out||0)===(c.kerb||0)&&Math.abs(c.beta||0)<M2.AI_CTL.beta_lift&&c.slip<M2.AI_CTL.slip_lift){
        const T=this.T, k=q=>{const p=T.primAt(T.norm(q));return p.kind==='A'?1/p.R:0;};
        const here=k(c.s), behind=k(c.s-4), ahead=k(c.s+Math.max(4,c.v*.4)), farther=k(c.s+Math.max(8,c.v*.8));
        const opening=(here>0&&ahead<here*.8&&farther<=ahead)||(!here&&behind>0&&farther===0);
        const center=bodyCenter(c);
        const near=this.cars.some(o=>{
          if(o===c||o.finished||o.pit||o.crash)return false;
          const other=bodyCenter(o),gap=Math.min(T.fwd(c.s,o.s),T.fwd(o.s,c.s));
          return Math.hypot(other[0]-center[0],other[1]-center[1])<=6&&gap<=6&&gap/Math.max(5,c.v)<=.35;
        });
        // Every car/compound uses the same geometry and resource rule. Only
        // extend the selected paid map, never create an OT credit or energy.
        en.q16Exit=opening&&near;
      }
      const paidRhythm15=this.spec.q15===true&&c.q14Balance?.paid&&c.q14Balance.rhythmActive&&en.E>M2.q14Balance.rules.reserve*en.cap;
      const q18ManualBoost = !!(c.q18ManualBoostUntilT && this.t < c.q18ManualBoostUntilT && en.E > 0.05 * en.cap && !en.lock);
      const q18DuelBoost = !!(c.q18DuelBoostUntilT && this.t < c.q18DuelBoostUntilT && en.E > 0.05 * en.cap && !en.lock);
      const q18Boost = q18ManualBoost || q18DuelBoost;
      en.q18Boost = q18Boost;
      en.q18BoostSource = q18ManualBoost ? 'manual' : q18DuelBoost ? 'duel' : null;
      if ((c.isPlayer || (M2.Q18R12 && M2.Q18R12.aiPulse)) && (this.r11 && this.r11.r12)) { const m12 = c.isPlayer ? !!(c.q18ManualBoostUntilT && this.t < c.q18ManualBoostUntilT && en.E > 1e-6) : !!(c.q18DuelBoostUntilT && this.t < c.q18DuelBoostUntilT && en.E > 1e-6); en.q18Boost = m12; en.q18BoostSource = m12 ? 'manual' : null; if (!m12) return 0; const k12 = c.r12PulseK || 1; en.dA = 1.35 * en.depK * k12; return 48 * en.depK * k12; }   // Q18 R12: the battery only moves on the latched E pulse
      if(this.q11 && c.isPlayer && this.pilot==='driver' && !en.q11Deploy && !q18Boost && !this.q11.manualMap && c.agent.pace!=='push'&&!paidRhythm15&&!en.q16Exit&&!(this.spec.q18_r9===true&&map==='bal')) return 0;
      if(q18Boost) { const k10 = this.spec.q18_r10 === true && c.r10ApexUntilT && this.t < c.r10ApexUntilT && M2.Q18R10 ? M2.Q18R10.apexPowK : 1; en.dA=1.35*en.depK*k10;return 48*en.depK*k10;}   // Q18 R10: apex slingshot (timed press) = stronger paid deployment
      if(en.q11Deploy) {en.dA=1.15*en.depK;return 40*en.depK;}
      const m = M2.ENERGY.maps[map], z = this.enZone[m.zone];
      if (!en.q16Exit&&!z[Math.floor(this.T.norm(c.s)) % z.length]) return 0;
      en.dA = (m.A || 0) * en.depK; return m.W * en.depK;
    }
    /* 每个网格点（_postGrid 里，AI 决策之前）：过检测线、超车电计时与暂停、低电锁定、各车的电能决策与本步附加功率 */
    _enStep() {
      const EN = M2.ENERGY;
      for (let i = this.enOvN; i < this.overtakes.length; i++) { const o = this.overtakes[i]; if (o.kind !== 'on_track') continue; const c = this.cars.find(x => x.id === o.a); if (c && c.en) { c.en.passK = this.k; c.en.passVs = o.b; } }
      this.enOvN = this.overtakes.length;
      for (const c of this.cars) {
        const en = c.en, lap = this.lapOf(c);
        if (lap !== en.lap) { en.lap = lap; en.lapH = 0; this._enLine(c, lap); if (en.mg) this._mgrLap(c, lap); }
        const cr = en.credit;
        if (cr && cr.on) {
          if (!(c.otOn > 0)) this._enOtEnd(c, 'done');
          else if (c.ctrl.pedal === 'brake' || c.pit || c.crash || this.sc) { cr.left = c.otOn; c.otOn = 0; cr.on = false;
            if (this.axleCycle15) this._axleCycleAudit(c, 'pause', { cycleId: this._axleCycleCredit(c, cr).id, source: 'brake', counted: false });
            this._ev('en_ot_pause', { car: c.id, left: cr.left, by: 'brake' }); if ((!EN.ot.bank && cr.uses >= EN.ot.uses) || cr.last) this._enOtEnd(c, 'used'); }
        }
        if (!en.lock && en.E < EN.low * en.cap && !(c.isPlayer && this.r11 && this.r11.r12)) { en.lock = true; en.empties += 1; this._ev('en_low', { car: c.id, lap, E: en.E }); if (en.tac === 'break') { this._enSetTac(c, 'free', 'break_low'); if (c.isPlayer) en.map = 'bal'; } }
        else if (en.lock && en.E >= EN.resume * en.cap) { en.lock = false; this._ev('en_resume', { car: c.id, lap }); }
        if (en.lock) en.lowT += 1;
      }
      if (this.manager) this._mgrStep();   // impl-11 P2：放他过的结束判定、车手无线电（请示 / 超时）
      for (const c of this.cars) {
        const en = c.en, a = this._agentOf(c);
        if(this.q11) en.q11Deploy=false;
        if (en.mg) en.qs = false;   // P2 v2：同步部署只由 _mgrEff 打开（进站 / 接管 / 完赛时关）
        if (c.pit || c.crash || c.finished) { en.eff = c.finished ? 'bal' : null; en.fol = 0; }
        else if (a) this._enBrain(c, a);
        else { en.eff = this.Hs.ShiftLeft ? 'full' : en.map; en.fol = 0; }
        if (!c.isPlayer && this.r11 && this.r11.r12 && M2.Q18R12 && M2.Q18R12.aiPulse && !c.pit && !c.crash && !c.finished) en.eff = 'save';   // Q18 R12.1: the AI spends its battery the way the player does (pulses only)
        en.dW = this._enDW(c, en.eff);
        if (en.eff) en.effT[en.eff] += 1;
      }
    }
    /* 过检测线（= 起终点线）：第 2 圈起距前车 < det_gap_s 秒（非安全车）→ 新的超车电（已有未用的 = 续满）；否则未用的作废，使用中的跑完。甩开战术的结束判定也在这里 */
    _enLine(c, lap) {
      const EN = M2.ENERGY, en = c.en, ah = this._ahead(c), cr = en.credit;
      en.lineGap = ah ? ah.dt : null; en.lineLap = lap;
      const ok = lap >= 2 && !this.sc && !c.pit && !c.crash && !c.finished && !!ah && ah.dt < EN.det_gap_s;
      if (ok) { en.gets += 1; c.otGets = (c.otGets || 0) + 1; }
      if (EN.ot.bank) {   // v2 冲刺槽：过线时在 1 秒内 = 槽里 + ot.s 秒（最多 bank 秒，使用中的直接加长），一直留到用完；不限次数
        if (ok && cr && cr.on) c.otOn = Math.min(EN.ot.bank, c.otOn + EN.ot.s);
        else if (ok && cr) cr.left = Math.min(EN.ot.bank, cr.left + EN.ot.s);
        else if (ok) en.credit = { left: EN.ot.s, uses: 0, on: false, bonus: true, renew: false, last: false };
        if (ok) this._ev('en_ot_ready', { car: c.id, lap, gap: ah.dt, ahead: ah.o.id, renew: !!cr, left: cr ? (cr.on ? c.otOn : cr.left) : EN.ot.s });
      }
      else if (EN.ot.keep) {   // v2 简化：超车电一直留到用完，过线时在 1 秒内 = 续满（使用中的跑完再续）；不在 1 秒内也不作废
        if (cr && cr.on) { if (ok) cr.renew = true; }
        else if (ok) { en.credit = { left: EN.ot.s, uses: 0, on: false, bonus: cr ? cr.bonus : true, renew: false, last: false }; this._ev('en_ot_ready', { car: c.id, lap, gap: ah.dt, ahead: ah.o.id, renew: !!cr }); }
      }
      else if (cr && cr.on) { cr.renew = ok; cr.last = !ok; }
      else if (ok) { en.credit = { left: EN.ot.s, uses: 0, on: false, bonus: true, renew: false, last: false }; this._ev('en_ot_ready', { car: c.id, lap, gap: ah.dt, ahead: ah.o.id, renew: !!cr }); }
      else if (cr) { en.credit = null; en.expires += 1; this._ev('en_ot_expire', { car: c.id, lap }); }
      if (this.axleCycle15 && en.credit && en.credit !== cr) this._axleCycleCredit(c, en.credit);
      if (en.tac === 'break' && en.brkLap != null && lap > en.brkLap) {
        const bh = this._behind(c), clear = !bh || bh.dt > EN.det_gap_s;
        if (clear || lap >= en.brkLap + EN.break_laps || en.lock) { this._enSetTac(c, 'free', clear ? 'break_done' : 'break_end'); if (c.isPlayer) en.map = 'bal'; }
      }
    }
    _enOtEnd(c, why) {
      const EN = M2.ENERGY, en = c.en, cr = en.credit, renew = !!(cr && cr.renew);
      en.credit = renew ? { left: EN.ot.s, uses: 0, on: false, bonus: true, renew: false, last: false } : null;
      if (this.axleCycle15) {
        this._axleCycleAudit(c, 'end_credit', { cycleId: cr && cr.cycle15 ? cr.cycle15.id : null, source: why, counted: false });
        delete en.otCommand15;
        if (en.credit) this._axleCycleCredit(c, en.credit);
      }
      this._ev('en_ot_end', { car: c.id, why, renew });
    }
    /* 启用超车电：c.otOn = 剩余秒数；这份超车电第一次启用时电池 + batt × 容量 */
    _enOtUse(c, by) {
      const EN = M2.ENERGY, en = c.en, cr = en.credit;
      if (!cr || cr.on || (!EN.ot.bank && cr.uses >= EN.ot.uses) || !(cr.left > 0) || c.pit || c.crash || this.sc) return false;
      cr.on = true; cr.uses += 1; c.otOn = cr.left;
      if (cr.bonus) { cr.bonus = false; en.E = Math.min(en.cap, en.E + EN.ot.batt * en.cap); c.ers = en.E; c.otUsed = (c.otUsed || 0) + 1; }
      en.uses += 1;
      const rec = { k: this.k, t: this.t, car: c.id, by, lap: this.lapOf(c) }; this.otUses.push(rec);
      this._ev('en_ot_use', { car: c.id, by, lap: rec.lap, left: cr.left, n: cr.uses });
      if (c.axle7) { if (this.axleCycle15) this._axleOtForce15(c, by); else this._axleForce(c, 'en_ot:' + by); }
      return true;
    }
    _enSetTac(c, tac, by, edge) {
      const en = c.en; if (en.tac === tac) return;
      en.tac = tac; en.tacBy = by; if (c.axle7 && tac === 'attack') this._axleForce(c, 'tactic:' + by, edge); if (tac === 'break') en.brkLap = this.lapOf(c); if (tac !== 'follow') en.fol = 0;
      this._ev('en_tac', { car: c.id, tac, by, lap: this.lapOf(c) });
    }
    /* 车手 / AI 的电能决策（脚本规则，不是学习）：实际部署图 eff、跟车距离 fol（交给 ai.js）、何时启用超车电 */
    _enQ16Ready(c) {
      // Geometry alone is not a throttle licence: keep the native controller's
      // braking/recovery decision and actual tyre stability; TC limits OT drive.
      return this.spec.q16===true && c.ctrl.q16 && c.ctrl.tc &&
        c.ctrl.pedal==='throttle' && !c.ctrl.q12Recover && !c.finished &&
        !c.pit && !c.crash && !c.spin && !this.sc && c.vCap==null &&
        (c.out||0)===(c.kerb||0) && (c.slip||0)<M2.AI_CTL.slip_lift &&
        (c.ur||0)<M2.AI_CTL.ur_lift && Math.abs(c.beta||0)<M2.AI_CTL.beta_lift;
    }
    _enBrain(c, a) {
      const EN = M2.ENERGY, en = c.en, S = EN.styles[en.style] || EN.styles.steady, T = this.T, cap = en.cap;
      if (M2.q13Pit && M2.q13Pit.energy(this, c)) return;
      // Q11 owns its map decision, not the manager's pending E command.
      // A command remains queued in a corner/brake phase; only native use
      // consumes it. Never manufacture an earned credit.
      const pendingE = en.otNow;
      if (this.q11 && ((this.spec.q14 === true && M2.q14Balance && M2.q14Balance.energy(this,c)) || M2.q11Duel.energyBrain(this,c))) {
        en.otNow = pendingE;
        const cr = en.credit;
        if (pendingE && !cr) { en.otNow = false; this._ev('en_order_cancel', { car: c.id, order: 'ot_now', why: 'credit_expired' }); }
        else if (pendingE && !cr.on && !en.lock && en.E > 1e-9 && !c.finished && !c.spin && c.vCap == null &&
          c.ctrl.pedal === 'throttle' && c.v > M2.BATTLE.ot_ai_v &&
          (this.spec.q16===true ? this._enQ16Ready(c) :
          M2.ai.radiusAt(T,c.s+3) === Infinity && M2.ai.radiusAt(T,c.s+12) === Infinity) && this._enOtUse(c,'manager')) en.otNow = false;
        return;
      }
      const lap = this.lapOf(c), left = this.laps != null ? this.laps - lap : 99, ah = this._ahead(c), bh = this._behind(c);
      const straight = M2.ai.radiusAt(T, c.s + 3) === Infinity && M2.ai.radiusAt(T, c.s + 12) === Infinity;
      const pr = T.primAt(T.norm(c.s)), longS = pr.kind !== 'A' && pr.length >= EN.long_len && T.fwd(T.norm(c.s), pr.s1) > 25;
      // 性格触发的战术：超车后甩开（brk）、跟住到最后一圈（fol，只有 AI 自己会选）
      if (en.tac === 'free' && S.brk && en.passK === this.k && left >= 1 && en.E > 0.35 * cap && bh && bh.o.id === en.passVs && bh.dt < 1.2) this._enSetTac(c, 'break', 'auto');
      if (!c.isPlayer && S.fol && en.tac === 'free' && left >= 1 && ah && ah.dt < EN.det_gap_s && en.credit && en.E < 0.6 * cap) this._enSetTac(c, 'follow', 'auto');
      if (en.tac === 'follow' && en.tacBy === 'auto' && (!ah || ah.dt > 2.0)) this._enSetTac(c, 'free', 'auto');
      let eff = en.map, fol = 0, otMode = S.ot, otGap = EN.ot.ai_gap_s;
      // v2（taper）：跟住只在真的跟着前车（2.5 s 内）或最后一圈时生效；超过去了 / 前面没人时按“自由”跑（战术不改，前面又有车时自动接上）
      const folOn = en.tac === 'follow' && (!EN.taper || left < 1 || (!!ah && ah.dt < 2.5));
      if (en.tac === 'break') eff = bh && bh.dt < EN.break_gap_s ? 'full' : 'late';   // 甩开：后车还在 break_gap_s 内就全力，拉开了就后段集中守住过线差距
      else if (folOn) {
        // 跟住：守在前车身后攒电、留着超车电到最后一圈。v2（taper）：差距 < follow_save_s 蓄电（尾流里省电），其余均衡；电量 > follow_top 时全力（不浪费回收）；
        //   有 follow_e 时差距 > follow_push_s 且电量 > follow_e 才全力追近（实测跟车时多给的功率几乎用不上，缺省不追）
        if (left >= 1) {
          fol = EN.follow_s; otMode = 'hold';
          if (EN.taper) {
            eff = ah.dt < EN.follow_save_s ? 'save' : EN.follow_e != null && ah.dt > EN.follow_push_s && en.E > EN.follow_e * cap ? 'full' : 'bal';
            if (EN.follow_top != null && en.E > EN.follow_top * cap) eff = 'full';
          } else if (ah && ah.dt < 1.5) eff = 'save';
        }
        else { eff = 'full'; otMode = 'now'; otGap = EN.ot.attack_gap_s; }
      } else if (en.tac === 'attack') { otMode = 'attack'; if (ah && ah.dt < EN.ot.attack_gap_s) eff = 'full'; }
      else {
        if (S.hot && ah && ah.dt < 1.0) eff = 'full';
        const near = (ah && ah.dt < 1.5) || (bh && bh.dt < 1.5);
        if (!c.isPlayer || en.map === 'bal') { if (!en.saving && en.E < S.save_at * cap && !near && left >= 1) en.saving = true; else if (en.saving && (en.E >= S.save_to * cap || near || left < 1)) en.saving = false; }
        else en.saving = false;
        if (en.saving) eff = 'save';
      }
      if (left < S.last && (!folOn || EN.follow_last)) {   // 最后几圈：电够跑完就全力，不够就后段集中 / 均衡（激进性格不算账）；follow_last：跟住也照此加码（超车电仍留到最后一圈）
        const remL = left + 1 - T.fwd(T.gates[0].s, T.norm(c.s)) / T.TOTAL, need = EN.full_lap * cap * Math.max(0, remL);
        eff = S.hot || en.E >= need ? 'full' : (en.E >= 0.5 * need ? 'late' : (eff === 'save' ? 'bal' : eff));
      }
      if (S.sync && !EN.no_sync && bh && bh.o.otOn > 0 && bh.dt < EN.sync_gap_s && straight && en.E > EN.sync_min * cap) eff = 'full';   // 护电（no_sync：v2 里冲刺不受衰减、护电没用，可以关掉）
      if (en.mg) eff = this._mgrEff(c, eff, ah, bh, left, straight);   // impl-11 P2 经理层（只有你的车有 en.mg）
      en.eff = c.r7Burst ? 'full' : eff; en.fol = fol;   // Q18 R7：出手中的后车按全力图部署（真实扣电；缺省没有这个键）
      const cr = en.credit;
      if (!cr) en.otNow = false;
      else if (!cr.on && (EN.ot.bank || cr.uses < EN.ot.uses) && cr.left > 0 && !this.sc && (this.spec.q16!==true || (!en.lock && en.E>1e-9)) && c.ctrl.pedal === 'throttle' && c.v > M2.BATTLE.ot_ai_v && (this.spec.q16===true && en.otNow ? this._enQ16Ready(c) : straight)) {
        let use = en.otNow;
        if (!use && ah) {
          if (otMode === 'now') use = ah.dt < otGap;
          else if (otMode === 'long') use = longS && ah.dt < otGap;
          else if (otMode === 'attack') use = longS && ah.dt < EN.ot.attack_gap_s;
          else if (otMode === 'last') use = left < 1 && ah.dt < otGap;
        }
        if (use) { const by = c.isPlayer ? (en.otNow ? 'manager' : 'driver') : 'ai'; if(this.spec.q16===true){if(this._enOtUse(c, by))en.otNow=false;}else{en.otNow=false;this._enOtUse(c,by);} }
      }
    }
    /* 按键：车手开时 ←/→ = 部署图（不进按住集合：接管后要先松开再按才算转向） */
    _enMapKey(inp, code, down, st) {
      if (!down) { if (this.Cs[code]) { delete this.Cs[code]; return ['accepted', 'control_up']; } return ['discarded', 'orphan_up']; }
      if (inp.repeat) return ['discarded', 'repeat'];
      if (this.Cs[code]) return ['discarded', 'already_held'];
      this.Cs[code] = true;
      if (!ACTIVE[st]) return ['discarded', 'no_action_in_state'];
      const P0 = this.player(), en = P0.en, O = M2.ENERGY.map_order, i = O.indexOf(en.map), j = Math.max(0, Math.min(O.length - 1, i + (code === 'ArrowRight' ? 1 : -1)));
      if (j === i) return ['discarded', 'map_limit'];
      en.map = O[j]; en.saving = false;
      if (this.q11) this.q11.manualMap = true;
      this.enOrders.push({ k: this.k, t: this.t, type: 'map', v: en.map, lap: this.lapOf(P0) });
      this._ev('en_map', { car: P0.id, map: en.map, lap: this.lapOf(P0), by: 'manager' });
      return ['accepted', 'en_map_' + en.map];
    }
    /* F = 战术循环（车手开）：自由 → 跟住 → 进攻 → 甩开 → 自由 */
    _enTacKey(inp) {
      const code = inp.code, down = inp.type === 'keydown', st = this.phase;
      if (!down) { if (this.Cs[code]) { delete this.Cs[code]; return ['accepted', 'control_up']; } return ['discarded', 'orphan_up']; }
      if (inp.repeat) return ['discarded', 'repeat'];
      if (this.Cs[code]) return ['discarded', 'already_held'];
      this.Cs[code] = true;
      const P0 = this.player();
      if (!P0.agent || this.pilot !== 'driver') return ['discarded', 'not_driver'];
      if (st === 'PAUSED') return ['discarded', 'paused'];
      if (!ACTIVE[st]) return ['discarded', 'no_action_in_state'];
      const O = M2.ENERGY.tac_order, to = O[(O.indexOf(P0.en.tac) + 1) % O.length];
      this._enSetTac(P0, to, 'manager');
      this.enOrders.push({ k: this.k, t: this.t, type: 'tac', v: to, lap: this.lapOf(P0) });
      return ['accepted', 'en_tac_' + to];
    }
    // HUD and native E share this exact readiness predicate. Ready means a
    // valid earned sprint can be ordered now; braking/cornering queues it.
    q12SprintReady() {
      const c = this.player(), en = c && c.en, cr = en && en.credit, O = M2.ENERGY.ot;
      return !!(this.phase === 'RUNNING' && en && cr && !cr.on && cr.left > 0 &&
        (O.bank || cr.uses < O.uses) && !c.pit && !c.crash && !c.finished && !c.spin &&
        !this.sc && c.vCap == null && !en.lock && en.E > 1e-9);
    }
    /* E：车手开 = “现在就用”（到下一段直道推进时启用）；自己开 = 启用 / 暂停 */
    _enEKey(st) {
      if (st === 'PAUSED') return ['discarded', 'paused'];
      if (st !== 'RUNNING') return ['discarded', 'no_action_in_state'];
      const EN = M2.ENERGY, P0 = this.player(), en = P0.en, cr = en.credit;
      if (P0.pit || P0.crash || P0.finished || this.sc) return ['discarded', 'ot_not_ready'];
      if (this.pilot === 'driver' && P0.agent) {
        if ((cr && cr.on) || (P0.q18ManualBoostUntilT && this.t < P0.q18ManualBoostUntilT)) return ['discarded', 'ot_on'];
        if (this.spec.q17 === true) {
          if (P0.q18BoostCoolUntilT && this.t < P0.q18BoostCoolUntilT) return ['discarded', 'ot_cooldown'];
          if (en.lock || en.E < 0.20 * en.cap) return ['discarded', 'ot_low_energy'];
          if (this.q12SprintReady()) {
            if (this.axleCycle15) {
              if (!en.otNow || !en.otCommand15) {
                en.otCommand15 = this._axleEdge15(P0, 'manager:E', 'command', this._axleCycleCredit(P0, cr).id);
                this._axleForce(P0, 'en_order:manager', en.otCommand15);
              } else this._axleCycleAudit(P0, 'pending_command', { commandId: en.otCommand15.id, source: 'manager:E', counted: false });
            }
            en.otNow = true; this.enOrders.push({ k: this.k, t: this.t, type: 'ot', lap: this.lapOf(P0) });
            const dur = Math.max(2.5, Math.min(4.0, cr.left || 3.0));
            P0.q18ManualBoostUntilT = this.t + dur; P0.q18BoostUntilT = P0.q18ManualBoostUntilT; P0.q18BoostDur = dur; P0.q18BoostCoolUntilT = this.t + dur + 6.0;
            if (this.q11) { this.q11.deployUntilT = Math.max(this.q11.deployUntilT || 0, this.t + dur); this._agentParams(P0); }
            this._ev('en_order', { car: P0.id, order: 'ot_now', lap: this.lapOf(P0), queued: false, dur });
            return ['accepted', 'ot_now'];
          }
          // Q18: Direct battery sprint boost (3.0s duration, 6.0s cooldown), paid by real battery energy.
          const dur = 3.0;
          P0.q18ManualBoostUntilT = this.t + dur; P0.q18BoostUntilT = P0.q18ManualBoostUntilT; P0.q18BoostDur = dur; P0.q18BoostCoolUntilT = this.t + dur + 6.0;
          this.enOrders.push({ k: this.k, t: this.t, type: 'ot', lap: this.lapOf(P0) });
          if (this.q11) { this.q11.deployUntilT = Math.max(this.q11.deployUntilT || 0, this.t + dur); this._agentParams(P0); }
          this._ev('en_order', { car: P0.id, order: 'ot_boost', lap: this.lapOf(P0), dur });
          return ['accepted', 'ot_boost'];
        }
        if (!this.q12SprintReady()) return ['discarded', 'ot_not_ready'];
        if (this.axleCycle15) {
          if (!en.otNow || !en.otCommand15) {
            en.otCommand15 = this._axleEdge15(P0, 'manager:E', 'command', this._axleCycleCredit(P0, cr).id);
            this._axleForce(P0, 'en_order:manager', en.otCommand15);
          } else this._axleCycleAudit(P0, 'pending_command', { commandId: en.otCommand15.id, source: 'manager:E', counted: false });
        }
        en.otNow = true; this.enOrders.push({ k: this.k, t: this.t, type: 'ot', lap: this.lapOf(P0) });
        if (this.q11) {
          this.q11.deployUntilT = Math.max(this.q11.deployUntilT || 0, this.t + cr.left);
          this._agentParams(P0);
        }
        this._ev('en_order', { car: P0.id, order: 'ot_now', lap: this.lapOf(P0), queued: true });
        return ['accepted', 'ot_now'];
      }
      if (cr && cr.on) { cr.left = P0.otOn; P0.otOn = 0; cr.on = false;
        if (this.axleCycle15) this._axleCycleAudit(P0, 'pause', { cycleId: this._axleCycleCredit(P0, cr).id, source: 'self', counted: false });
        this._ev('en_ot_pause', { car: P0.id, left: cr.left, by: 'self' }); if ((!EN.ot.bank && cr.uses >= EN.ot.uses) || cr.last) this._enOtEnd(P0, 'used'); return ['accepted', 'ot_pause']; }
      return this.q12SprintReady() && this._enOtUse(P0, 'self') ? ['accepted', 'ot_use'] : ['discarded', 'ot_not_ready'];
    }
    _enCar(c) {
      const e = c.en;
      return { id: c.id, style: e.style, cap: e.cap, E_end: e.E, used: e.used, harvested: e.harvested, empties: e.empties, low_s: e.lowT * H, gets: e.gets, uses: e.uses, expires: e.expires,
               map_end: e.map, tac_end: e.tac, eff_s: { save: e.effT.save * H, bal: e.effT.bal * H, late: e.effT.late * H, full: e.effT.full * H } };
    }
    _enSummary() { return { orders: this.enOrders.map(o => Object.assign({}, o)), player: this._enCar(this.player()), cars: this.cars.map(c => this._enCar(c)) }; }
    _enSnap(c) {
      const e = c.en, cr = e.credit;
      const mLeft = c.q18ManualBoostUntilT ? Math.max(0, c.q18ManualBoostUntilT - this.t) : 0;
      const dLeft = c.q18DuelBoostUntilT ? Math.max(0, c.q18DuelBoostUntilT - this.t) : 0;
      const crLeft = cr && cr.on ? (c.otOn || 0) : 0;
      const p12 = c.isPlayer && this.r11 && this.r11.r12 && this.t < this.r11.pulseUntil ? this.r11.pulseUntil - this.t : 0;
      const boostLeft = Math.max(mLeft, dLeft, crLeft, p12);
      const boostOn = boostLeft > 1e-6;
      const boostSource = mLeft > 1e-6 || crLeft > 1e-6 ? 'manual' : dLeft > 1e-6 ? 'duel' : null;
      const coolLeft = !boostOn && c.q18BoostCoolUntilT ? Math.max(0, c.q18BoostCoolUntilT - this.t) : 0;
      return { E: e.E, cap: e.cap, pct: e.E / e.cap, map: e.map, eff: e.eff, tac: e.tac, lock: e.lock, style: e.style, dep: !!c.deploy, lineGap: e.lineGap, lineLap: e.lineLap, otNow: e.otNow,
               boostOn, boostSource, manualBoostLeft: mLeft, duelBoostLeft: dLeft, boostLeft, boostDur: p12 > 0 && M2.Q18R12 ? M2.Q18R12.pulseS : (c.q18BoostDur || 3.0), coolLeft, coolDur: 6.0,
               cr: cr ? { left: cr.on ? c.otOn : cr.left, on: cr.on, uses: cr.uses } : null };
    }

    // ---------- impl-11 P2 经理层（spec.manager；规则见 config.js M2.MANAGER）。只作用于你的车（P0.en.mg），对手不受影响 ----------
    /* 能力值 u = (值 − 40) / 59（与 M2.driverParams 同一个换算）；经理的随机数另起一条（不动驾驶 / 失误 / 压迫的随机序列） */
    _mgrInit() {
      const MG = M2.MANAGER, P0 = this.player(), rt = P0.agent ? P0.agent.rt : null, u = key => (rt ? Math.max(0, Math.min(1, (rt[key] - 40) / 59)) : 0.5);
      this.radio = { on: this.spec.radio !== false, cur: null, n: 0, lapAsk: null, lapCnt: 0, list: [] };
      this.mgrRng = mulberry(((this.seed * 1597334677) + 7 * 2246822519 + 3) >>> 0);
      P0.en.mg = { uA: u('atk'), uD: u('dfn'), uC: u('con'), uW: u('awr'), qK: MG.q_def_lo + MG.q_def_k * u('dfn'), passK: 1 + MG.atk_pass * u('atk'),
                   letBy: null, letVs: null, chase: false, ovN: 0, syncK: null, syncOn: false, allIn: false, saveTo: null, slipLap: null,
                   lets: 0, letPassed: 0, syncs: 0, syncT: 0, slips: 0, saves: 0, awrT: 0 };
      if (this.s13) this.s13st = { uW: u('awr'), uT: u('tyr'), n: 0, list: [], felt: null, feltDry: null, zWet: [false, false, false], zDry: [false, false, false], zSeen: [false, false, false],
                                   wxIn: { n: 0, last: null }, wxOut: { n: 0, last: null }, stint: -1, fam: null, w0: 0, d0: 0, tySaid: false, tyAsk: false };   // impl-13 P3 D4
      if (this.punch13) this.hlst = { n: 0, lastLap: -9, said: {}, revert: null, list: [] };   // impl-13 P3 D2 高光战机提示器（缺省没有）
      if (this.fb13) { this.fbst = { laps: [], ns: {}, nr: {}, cmds: [], pend: null, lastK: -1e9 }; if (!this.tune) { this.tune = {}; this.tunes = []; } for (const k of Object.keys(M2.TUNE13)) if (M2.TUNE13[k].mod === 'fb') this.tune[k] = M2.TUNE13[k].def; }   // impl-13 P4 D3 明确反馈：逐圈记录 / 节奏指令账（缺省没有）
    }
    /* 你的车过线（_enLine 之后）：稳定值抽签“这圈电管失误”；放他过之后的跟住，过线时有冲刺 → 进攻，没有 → 自由 */
    _mgrLap(c, lap) {
      const MG = M2.MANAGER, mg = c.en.mg, x = this.fairRng ? this._fU(3, 0, 0, lap, 0) : this.mgrRng(), left = this.laps != null ? this.laps - lap : 99, drv = this.pilot === 'driver' && !!c.agent;
      if (drv && lap >= 1 && left >= 1 && x < MG.con_slip * (1 - mg.uC)) {
        mg.slipLap = lap; mg.slips += 1; this._ev('mgr_slip', { car: c.id, lap });
        this._notice('radio', c.agent.drv.who + '：这圈电用猛了……', { car: c.id, slip: true });
      }
      if (mg.chase) { mg.chase = false; this._enSetTac(c, c.en.credit ? 'attack' : 'free', 'letby'); }
    }
    /* 每个网格点（各车电能决策之前）：放他过的结束判定；无线电请示的超时与触发（按 tick 计时，回放相同） */
    _mgrStep() {
      const MG = M2.MANAGER, R = MG.radio, P0 = this.player(), en = P0.en, mg = en.mg, rd = this.radio, drv = this.pilot === 'driver' && !!P0.agent;
      if (this.q11) return;   // No old highlight/let-by/timeout orders; explicit native keys still work.
      for (; mg.ovN < this.overtakes.length; mg.ovN++) {
        const o = this.overtakes[mg.ovN];
        if (mg.letBy != null && o.kind === 'on_track' && o.b === P0.id && o.a === mg.letVs) {
          mg.letBy = null; mg.letPassed += 1; mg.chase = true; this._enSetTac(P0, 'follow', 'letby');
          if (this.duel && P0.du) P0.du.bite = this.k + Math.round(M2.DUEL12.bite_s / H);   // impl-12 攻防猜拳：让过以后的咬住窗口
          this._ev('mgr_letby', { car: P0.id, vs: o.a, end: 'passed', lap: this.lapOf(P0) });
        }
      }
      if (mg.letBy != null) {   // 结束：超时 / 你接管 / 他已经不在 letby_gone_s 内（没在追你了）
        const o = this.cars.find(x => x.id === mg.letVs), f = o ? this.T.fwd(o.s, P0.s) : 0, gone = !o || o.pit || o.crash || (f < this.T.TOTAL / 2 && f / Math.max(5, o.v) > MG.letby_gone_s);
        if (this.k >= mg.letBy || !drv || gone) { this._ev('mgr_letby', { car: P0.id, vs: mg.letVs, end: !drv ? 'pilot' : gone ? 'gone' : 'timeout', lap: this.lapOf(P0) }); mg.letBy = null; }
      }
      if (this.hlst) { if (drv) this._hlTick(P0); else this.hlst.revert = null; }   // impl-13 P3 D2
      if (this.s13st && drv && this.phase === 'RUNNING' && !P0.pit && !P0.crash && !P0.finished) this._s13Feel(P0);   // impl-13 P3 D4 车手报路面 / 轮胎（不占请示名额）
      // Unspecified: preserve pre-base1 inputs, events and timeout policy. Explicit false gates questions only, after factual reports.
      if (this.spec.mgr_advice === false || !rd.on) return;
      if (rd.cur && !drv) { const q = rd.cur; rd.cur = null; rd.list.push({ kind: q.kind, lap: q.lap, k: q.k, ans_k: this.k, pick: null, by: 'cancel', def: q.def, vs: q.vs }); this._ev('radio_cancel', { kind: q.kind, lap: q.lap }); return; }
      if (rd.cur) { if (this.k >= rd.cur.untilK) this._mgrAnswer(rd.cur.def, 'timeout'); return; }
      if (this.s13st && drv && this.phase === 'RUNNING' && !P0.pit && !P0.crash && !P0.finished && !this.sc && !this.calm() && this._s13Ask(P0)) return;   // impl-13 P3 D4 天气 / 轮胎请示（另算名额，排在经理请示前面）
      if (this.hlst && drv && this.phase === 'RUNNING' && !P0.pit && !P0.crash && !P0.finished && !this.sc && !this.calm() && this._hlAsk(P0)) return;   // impl-13 P3 D2 高光战机（排在经理的普通请示前面）
      if (!drv || P0.pit || P0.crash || P0.finished || this.sc || this.calm() || rd.n >= R.max) return;   // 起步纪律期不问；每场最多 max 次，其中最后一个名额留给“最后一圈”（见下）
      const lap = this.lapOf(P0); if (lap < 1 || (rd.lapAsk === lap && rd.lapCnt >= R.per_lap)) return;
      const T = this.T, left = this.laps != null ? this.laps - lap : 99, ah = this._ahead(P0), bh = this._behind(P0), cr = en.credit, pct = en.E / en.cap;
      const u = T.fwd(T.gates[0].s, T.norm(P0.s)) / T.TOTAL, hold = this.holdUntilK != null && this.k < this.holdUntilK;
      let kind = null;
      if (left < 1) { if (u < 0.3) kind = 'last'; }
      else if (left >= R.min_left && ah && ah.dt < R.gap_ahead_s && cr && !cr.on && cr.left > 0 && en.tac !== 'attack') kind = 'attack';
      else if (bh && bh.dt < R.gap_behind_s && !cr && !hold && mg.letBy == null && !mg.chase) kind = 'defend';
      else if (left >= R.min_left && pct < R.low && !(ah && ah.dt < R.clear_s) && !(bh && bh.dt < R.clear_s) && mg.saveTo == null) kind = 'low';
      if (!kind || (kind !== 'last' && rd.n >= R.max - 1)) return;
      const rt = P0.agent.rt, def = kind === 'attack' ? (rt.atk >= R.atk_go ? 'z' : 'x') : kind === 'defend' ? (rt.dfn >= R.dfn_hold ? 'z' : 'x') : 'z';
      rd.cur = { kind, k: this.k, untilK: this.k + Math.round(R.timeout_s / H), lap, def, vs: kind === 'attack' ? ah.o.id : kind === 'defend' ? bh.o.id : null };
      if (this.hlst) { const K0 = MG.kinds[kind], me = P0.wear || 0; let pre = '';   // impl-13 P3 D2：请示补因果（胎差 / 电量 / 最后一圈）
        if (kind === 'attack') { const d = this._hlLoss(ah.o.wear || 0) - this._hlLoss(me); pre = d >= 0.25 ? (ah.o.name || ah.o.id) + '的胎比你旧，每圈慢约 ' + d.toFixed(1) + ' 秒——' : d <= -0.25 ? (ah.o.name || ah.o.id) + '的胎比你新，硬打不划算——' : '前车只差 ' + ah.dt.toFixed(1) + ' 秒——'; }
        else if (kind === 'defend') { const d = this._hlLoss(me) - this._hlLoss(bh.o.wear || 0); pre = d >= 0.25 ? (bh.o.name || bh.o.id) + '的胎比你新，每圈快约 ' + d.toFixed(1) + ' 秒——' : (bh.o.name || bh.o.id) + '贴上来了（' + bh.dt.toFixed(1) + ' 秒）——'; }
        else if (kind === 'low') pre = '电只剩 ' + Math.round(pct * 100) + '%——';
        else if (kind === 'last') pre = '最后一圈——';
        rd.cur.txt = { q: pre + K0.q, z: K0.z, x: K0.x }; }
      rd.n += 1; if (rd.lapAsk !== lap) { rd.lapAsk = lap; rd.lapCnt = 0; } rd.lapCnt += 1;
      this._radioProfileQ8(P0, rd.cur);
      this._ev('radio_ask', { kind, lap, def, vs: rd.cur.vs, until_k: rd.cur.untilK });
    }
    /* 回答无线电：pick = 'z' / 'x'，by = 'manager'（你按 Z / X）/ 'timeout'（按车手能力值的默认答案） */
    _mgrAnswer(pick, by) {
      const MG = M2.MANAGER, rd = this.radio, q = rd.cur, P0 = this.player(), en = P0.en, mg = en.mg, lap = this.lapOf(P0), who = P0.agent ? P0.agent.drv.who : '车手';
      rd.cur = null;
      // 一条回答是一个命令：战术/节奏/延后的 OT 共用令牌；timeout 与真人回答保留不同来源。
      const force15 = this.axleCycle15 && pick === 'z' && (q.kind === 'attack' || q.kind === 'last' || q.hl === 'burst' || q.hl === 'incoming');
      const edge15 = force15 ? this._axleEdge15(P0, 'radio:' + by + ':' + q.kind) : null;
      if (edge15) {
        if (q.kind === 'attack' && en.credit && !en.credit.on) {
          edge15.cycleId = this._axleCycleCredit(P0, en.credit).id; en.otCommand15 = edge15;
        }
        this._axleForce(P0, 'radio:' + by, edge15);
      }
      const guardAnswer = this.pitGuard15 && by === 'manager' && (q.s13 || q.hl === 'under');
      if (guardAnswer) {
        this._pitGuard15Order(P0, pick === 'z' ? q.to : null, 'radio', pick === 'x');
        if (pick === 'x' && ['age14', 'engineer', 'pit_guard15'].includes(P0.pitBy)) { P0.pitReq = null; P0.pitBy = null; }
      }
      if (this.age14 && !this.pitGuard15 && by === 'manager' && (q.s13 || q.hl === 'under')) {
        P0.age14.manual = true;
        if (pick === 'x' && (P0.pitBy === 'age14' || P0.pitBy === 'engineer')) { P0.pitReq = null; P0.pitBy = null; }
        this._ev('age14_manual', { car: P0.id, to: pick === 'z' ? q.to : null, lap, by: 'radio' });
      }
      if (q.kind === 'attack') { if (pick === 'z') { this._enSetTac(P0, 'attack', 'radio', edge15); if (en.credit && !en.credit.on) en.otNow = true; } else this._enSetTac(P0, 'follow', 'radio'); }
      else if (q.kind === 'defend') {
        if (pick === 'z') {
          this.holdUntilK = this.k + Math.round(M2.BATTLE.q_s / H);
          this.orders.push({ k: this.k, t: this.t, type: 'hold', lap, by: 'radio' });
          this._ev('order', { order: 'hold', lap, until_k: this.holdUntilK, by: 'radio' });
          if (q.hl === 'incoming') this._hlPace(P0, 'push', 1, 'radio', edge15);   // impl-13 P3 D2：死守这一圈放开跑
        } else { mg.letBy = this.k + Math.round(MG.letby_s / H); mg.letVs = q.vs; mg.lets += 1; mg.saveTo = null; this._ev('mgr_letby', { car: P0.id, vs: q.vs, end: null, lap }); if (q.hl === 'incoming') this._hlPace(P0, 'save', 1, 'radio'); }
      }
      else if (q.kind === 'low') { if (pick === 'z') { mg.saveTo = P0.dist + this.T.TOTAL; mg.saves += 1; } }
      else if (q.kind === 'last') { if (pick === 'z') mg.allIn = true; }
      else if (q.hl === 'under') {   // impl-13 P3 D2：抢先进站（Z = 现在进站换 q.to；回放里记下是为谁进的）
        if (pick === 'z' && !P0.pit && !P0.finished) { P0.pcRes = null; P0.pitReq = q.to; P0.pitBy = 'radio'; this.hlst.under = { k: this.k, lap, vs: q.vs, gap: q.gap }; this._ev('pit_request', { car: P0.id, to: q.to, wear: P0.wear, by: 'radio', hl: 'under', vs: q.vs }); }
      }
      else if (q.hl === 'burst') { if (pick === 'z') this._hlPace(P0, 'push', M2.PUNCH13.hl.burst.laps, 'radio', edge15); }
      else if (q.hl === 'tow') { if (pick === 'z') this._hlPace(P0, 'save', M2.PUNCH13.hl.tow.laps, 'radio'); }
      else if (q.s13) {   // impl-13 P3 D4：Z = 这圈进站（同按两下进站键：取消预约），X = 不进
        const s = this.s13st; if (q.kind === 'wx_in') s.wxIn.last = pick; else if (q.kind === 'wx_out') s.wxOut.last = pick;
        if (pick === 'z' && !P0.pit && !P0.finished) { P0.pcRes = null; P0.pitReq = q.to; P0.pitBy = 'radio'; this._ev('pit_request', { car: P0.id, to: q.to, wear: P0.wear, by: 'radio' }); }
      }
      rd.list.push({ kind: q.kind, lap: q.lap, k: q.k, ans_k: this.k, pick, by, def: q.def, vs: q.vs });
      if (by === 'manager') this.enOrders.push({ k: this.k, t: this.t, type: 'radio', v: q.kind + ':' + pick, lap });
      this._ev('radio_answer', { kind: q.kind, pick, by, lap, vs: q.vs });
      if (q.recommend) this._ev('radio_profile_q8_answer', { kind: q.kind, lap, recommend: q.recommend, pick, by, matched: pick === q.recommend });
      const txt = (q.txt || MG.kinds[q.kind])[pick];
      this._notice('radio', who + '：' + (by === 'timeout' ? '没收到回复，我选' + txt : '收到，' + txt + '！') + (guardAnswer ? ' ' + this._pitGuard15Text(P0) : ''), { car: P0.id, radio: q.kind, pick, by });
    }
    /* 你的车的部署图修正（_enBrain 末尾；车手开时）。优先级从上到下：放他过 → 蓄电；Q 期间后车开冲刺 → 按防守值反应后同步全力；
     * 最后一圈“全力”；稳定值失误（这圈前段全力）；“蓄电一圈”；意识值：一圈后段把前车差距追进检测窗口 */
    _mgrEff(c, eff, ah, bh, left, straight) {
      const MG = M2.MANAGER, EN = M2.ENERGY, en = c.en, mg = en.mg, T = this.T, cap = en.cap, k = this.k;
      en.qs = false;   // P2 v2：本步是否同步部署（carStepG1 读）
      if (mg.letBy != null) return 'save';
      const hold = this.holdUntilK != null && k < this.holdUntilK;
      if (hold && bh && bh.o.otOn > 0 && bh.dt < MG.q_sync_gap_s && straight && en.E > MG.q_sync_min * cap) {
        if (mg.syncK == null) mg.syncK = k;
        if ((k - mg.syncK) * H >= MG.q_react_hi - (MG.q_react_hi - MG.q_react_lo) * mg.uD) {
          if (!mg.syncOn) { mg.syncOn = true; mg.syncs += 1; this._ev('mgr_sync', { car: c.id, vs: bh.o.id, lap: this.lapOf(c), react_s: (k - mg.syncK) * H }); }
          mg.syncT += 1; if (MG.q_sync) en.qs = true; return 'full';
        }
      } else { mg.syncK = null; mg.syncOn = false; }
      if (mg.allIn) return 'full';
      const u = T.fwd(T.gates[0].s, T.norm(c.s)) / T.TOTAL;
      if (mg.slipLap === this.lapOf(c) && u < MG.slip_u) return 'full';
      if (mg.saveTo != null) { if (c.dist >= mg.saveTo || (bh && bh.dt < 0.6) || left < 1) mg.saveTo = null; else return 'save'; }
      if (eff !== 'full' && left >= 1 && u > MG.det_u && ah && ah.dt >= EN.det_gap_s && ah.dt < EN.det_gap_s + MG.det_w * mg.uW && en.E > MG.det_min * cap) { mg.awrT += 1; return 'full'; }
      return eff;
    }
    // Q8: advice only. No question suppression, RNG, physical tuning, timeout/default change, or new action.
    _radioProfileQ8(P0, q) {
      const def = P0.agent && M2.DRIVERS.find(d => d.id === P0.agent.id), raw = def && def.r;
      if (this.spec.radio_profile_q8 !== true || this.spec.mgr_advice !== true || this.pilot !== 'driver' || !raw || raw.tyr <= raw.spd) return;
      const ah = this._ahead(P0), bh = this._behind(P0), ax = P0.axle7, bad = !!(ax && (ax.frontBroken || ax.rearBroken));
      const HL = M2.PUNCH13.hl, R = M2.MANAGER.radio, me = P0.wear || 0, heat = P0.heat || 0, pct = P0.en.E / P0.en.cap;
      const advantage = ah ? this._hlLoss(ah.o.wear || 0) - this._hlLoss(me) : 0;
      const window = Math.min(HL.burst.laps, Math.max(0, this.laps - this.lapOf(P0)), this.age14 && P0.age14 ? this._age14Snap(P0).left : HL.burst.laps);
      let recommend = q.def, rationale = '保胎型车手：保留原性格选项；让路也会损失时间，不保证更快。';
      if (q.kind === 'attack' || q.hl === 'burst') {
        const go = !!(ah && advantage > 0 && advantage * window >= ah.dt && !P0.hot && !bad);
        recommend = go ? 'z' : 'x'; rationale = go ? '可见胎差在现有短攻窗口内有望追上；仍需承担强攻成本。' : '当前可见胎差/可用窗口不足，或已有过热/轴破绽：建议保持节奏。';
      } else if (q.hl === 'tow') {
        const tow = P0.draft > 0 && ah && (!bh || bh.dt >= R.gap_behind_s);
        recommend = tow ? 'z' : 'x'; rationale = tow ? '已在实际尾流，后方未迫近：可试保胎；不是无损保证。' : '邻近不等于已在尾流，或后车迫近：不建议额外保胎减速。';
      } else if (q.hl === 'under') {
        recommend = q.txt.q.includes('比晚进多赚') ? 'z' : 'x'; rationale = recommend === 'z' ? '原工程师估计非负收益，可考虑抢停；法定保底仍独立。' : '原工程师只算出负收益，不为位置保证抢停；法定保底仍独立。';
      } else if (q.kind === 'last') {
        const go = !!(ah && ah.dt < R.gap_ahead_s && pct >= R.low && !bad);
        recommend = go ? 'z' : 'x'; rationale = go ? '末圈前车在既有进攻窗口内，仍有电且无轴破绽：可以争取。' : '末圈缺少可见追击窗口/电量，或已有轴破绽：不建议盲目全力。';
      }
      q.recommend = recommend; q.rationale = rationale;
      this._ev('radio_profile_q8', { kind: q.kind, hl: q.hl || null, lap: q.lap, recommend, def: q.def, rationale,
        trigger: { rawTyre: raw.tyr, rawSpeed: raw.spd, wear: me, heat, draft: P0.draft || 0, frontBroken: !!(ax && ax.frontBroken), rearBroken: !!(ax && ax.rearBroken), energyPct: pct,
          ahead: ah ? { id: ah.o.id, gap_s: ah.dt, wear: ah.o.wear || 0 } : null, behind: bh ? { id: bh.o.id, gap_s: bh.dt } : null, advantage_s_per_lap: advantage, available_laps: window } });
    }

    /* Z / X = 回答车手的无线电（车手开、有请示时） */
    _mgrKey(inp) {
      const code = inp.code, down = inp.type === 'keydown', st = this.phase;
      if (!down) { if (this.Cs[code]) { delete this.Cs[code]; return ['accepted', 'control_up']; } return ['discarded', 'orphan_up']; }
      if (inp.repeat) return ['discarded', 'repeat'];
      if (this.Cs[code]) return ['discarded', 'already_held'];
      this.Cs[code] = true;
      const P0 = this.player();
      if (!P0.agent || this.pilot !== 'driver') return ['discarded', 'not_driver'];
      if (st === 'PAUSED') return ['discarded', 'paused'];
      if (st !== 'RUNNING') return ['discarded', 'no_action_in_state'];
      if (!this.radio.cur) return ['discarded', 'no_radio'];
      if (this.pitGuard15 && (this.radio.cur.s13 || this.radio.cur.hl === 'under')) {
        if (P0.finished) return ['discarded', 'finished'];
        if (P0.pit) return ['discarded', 'in_pit'];
        if (this.lapOf(P0) >= this.laps) return ['discarded', 'last_lap'];
      }
      const kind = this.radio.cur.kind, pick = code === 'KeyZ' ? 'z' : 'x';
      this._mgrAnswer(pick, 'manager');
      return ['accepted', 'radio_' + kind + '_' + pick];
    }
    /* 情报（v3：公开显示前后车的电量与冲刺槽）与无线电请示 */
    _mgrSnap() {
      const MG = M2.MANAGER, P0 = this.player(), rd = this.radio, q = rd.cur, mg = P0.en.mg;
      const intel = b => b ? { id: b.o.id, name: b.o.name, dt: b.dt, pct: b.o.en ? b.o.en.E / b.o.en.cap : null, lock: !!(b.o.en && b.o.en.lock),
                               ot: b.o.en && b.o.en.credit ? (b.o.en.credit.on ? b.o.otOn : b.o.en.credit.left) : 0, on: (b.o.otOn || 0) > 0 } : null;
      const K = q ? (q.txt || MG.kinds[q.kind]) : null;   // impl-13 P3 D4：车手的请示自带文字（经理请示仍查 MANAGER.kinds）
      return { radio: q ? { kind: q.kind, q: K.q, z: K.z, x: K.x, def: q.def, left_s: Math.max(0, (q.untilK - this.k) * H), ...(q.recommend ? { recommend: q.recommend, rationale: q.rationale } : {}) } : null,
               radioOn: rd.on, radioN: rd.n, radioMax: MG.radio.max, letBy: mg.letBy != null ? Math.max(0, (mg.letBy - this.k) * H) : 0, chase: mg.chase, allIn: mg.allIn,
               save: mg.saveTo != null, sync: mg.syncOn, slip: mg.slipLap != null && mg.slipLap === this.lapOf(P0), ahead: intel(this._ahead(P0)), behind: intel(this._behind(P0)),
               ...(this.s13st ? { s13: { n: this.s13st.n, max: M2.STRAT13.max, to: q && q.s13 ? q.to : null } } : {}) };   // impl-13 P3 D4（缺省没有这个键）
    }
    _mgrSummary() {
      const rd = this.radio, mg = this.player().en.mg;
      return { radio_on: rd.on, asks: rd.n, radio: rd.list.map(x => Object.assign({}, x)), pending: rd.cur ? rd.cur.kind : null,
               letby: { n: mg.lets, passed: mg.letPassed }, sync: { n: mg.syncs, s: mg.syncT * H }, slips: mg.slips, saves: mg.saves, awr_s: mg.awrT * H, qK: mg.qK, passK: mg.passK,
               ...(this.s13st ? { s13: { asks: this.s13st.n, said: this.s13st.list.map(x => Object.assign({}, x)) } } : {}) };   // impl-13 P3 D4（缺省没有这个键）
    }

    // ---------- impl-13 P3 D2 高光战机提示器（spec.punch13 + 经理层；规则见 config.js M2.PUNCH13.hl）：只在胜负手窗口弹请示，写清因果与预计秒数 ----------
    _hlLoss(w) { const H = M2.PUNCH13.hl; return H.loss_k * Math.pow(Math.max(0, Math.min(1, w || 0)), H.loss_p); }   // 磨损 w 的一套胎比新胎每圈慢多少秒（仅用于文字）
    /* 请示的回答要换节奏：换到 pace，laps 圈后自动换回标准（你自己按了节奏键就不再替你换） */
    _hlPace(P0, pace, laps, why, edge) {
      const s = this.hlst; if (!P0.agent) return;
      if (P0.agent.pace !== pace) { const prev = P0.agent.pace; P0.agent.pace = pace; this._agentParams(P0); if (P0.axle7 && pace === 'push') this._axleForce(P0, 'pace:' + (why || 'radio'), edge); this._ev('pace', { pace, lap: this.lapOf(P0), by: why || 'radio' }); if (this.fbst) this._fbPace(P0, prev, why || 'radio'); }
      s.revert = laps > 0 ? { dist: P0.dist + laps * this.T.TOTAL, from: pace, to: 'std' } : null;
    }
    _hlTick(P0) {
      const s = this.hlst, rv = s.revert; if (!rv) return;
      if (!P0.agent || P0.agent.pace !== rv.from) { s.revert = null; return; }
      if (P0.dist >= rv.dist) { s.revert = null; const prev = P0.agent.pace; P0.agent.pace = rv.to; this._agentParams(P0); if (this.fbst) this._fbPace(P0, prev, 'radio_end', true); this._ev('pace', { pace: rv.to, lap: this.lapOf(P0), by: 'radio_end' }); this._notice('radio', P0.agent.drv.who + '：切回标准节奏', { car: P0.id }); }
    }
    /* 发一条高光请示（返回 true = 这一步发了）。优先级：后车新胎杀来 > 胎烫了跟车保胎 > 新胎追旧胎 > 抢先进站；每种每套胎各最多一次 */
    _hlAsk(P0) {
      const HL = M2.PUNCH13.hl, s = this.hlst, rd = this.radio, T = this.T, mg = P0.en.mg, lap = this.lapOf(P0), nm = o => o.name || o.id, f1 = x => x.toFixed(1), pc = w => Math.round(w * 100);
      if (this.wet || s.n >= HL.max || !T.pit || this.laps == null || lap < 1 || lap >= this.laps || lap - s.lastLap < HL.gap_laps || P0.pitReq || P0.pcRes) return false;
      const left = this.laps - lap, ah = this._ahead(P0), bh = this._behind(P0), me = P0.wear || 0, stint = P0.pits.length, hold = this.holdUntilK != null && this.k < this.holdUntilK;
      const near = T.fwd(T.norm(P0.s), T.pit.s_in) / Math.max(5, P0.v) < HL.timeout_s + 1, said = x => s.said[x + '|' + stint];
      let kind = null, q = null, def = 'x', vs = null, to = null, key = null, gap = null;
      const I = HL.incoming, TW = HL.tow, B = HL.burst, U = HL.under;
      if (bh && bh.dt < I.dt_max && (bh.o.pits || []).length >= 1 && !hold && mg.letBy == null && !mg.chase && !said('in' + bh.o.id)) {   // ① 后车刚换新胎杀来：死守 / 让路保胎
        const d = this._hlLoss(me) - this._hlLoss(bh.o.wear || 0);
        if (d >= I.d_min) { kind = 'defend'; key = 'in' + bh.o.id; vs = bh.o.id; def = P0.agent.rt.dfn >= M2.MANAGER.radio.dfn_hold ? 'z' : 'x';
          q = nm(bh.o) + '刚换了新胎，差你 ' + f1(bh.dt) + ' 秒，每圈快约 ' + f1(d) + ' 秒——死守（这圈放开跑）还是让路保胎？'; }
      }
      if (!kind && (P0.heat || 0) >= TW.heat_min && !P0.hot && ah && ah.dt < TW.dt_max && P0.agent.pace !== 'save' && !said('tw')) {   // ② 胎烫了、正贴着前车：跟车保胎
        kind = 'tow'; key = 'tw'; vs = ah.o.id; q = '胎有点烫了（热度 ' + pc(P0.heat) + '%），前面' + nm(ah.o) + '正好领着你——贴他尾流保胎跟一圈，轮胎降温、几乎不掉速？';
      }
      if (!kind && stint >= 1 && P0.dist - P0.stintDist0 <= 1.8 * T.TOTAL && P0.agent.pace !== 'push' && !P0.hot && me <= B.me_max && ah && ah.dt < B.dt_max && !said('bu')) {   // ③ 刚换新胎，前面是旧胎：进攻追他
        const fw = ah.o.wear || 0, d = this._hlLoss(fw) - this._hlLoss(me);
        if (fw >= B.fw_min && d >= B.d_min) { kind = 'burst'; key = 'bu'; vs = ah.o.id; q = '你是新胎，' + nm(ah.o) + '的胎已磨 ' + pc(fw) + '%，你每圈快约 ' + f1(d) + ' 秒，他在前面 ' + f1(ah.dt) + ' 秒——进攻追他 ' + B.laps + ' 圈？（别超过 2 圈，会过热）'; }
      }
      if (!kind && !(this.pitGuard15 && this._pitGuard15Deferred(P0)) && !near && stint < 2 && me >= U.me_min && left >= U.left_min && left <= U.left_max && ah && ah.dt < U.dt_max && (ah.o.pits || []).length === 0 && !said('un')) {   // ④ 前车胎衰退又堵着你：抢先进站
        const fw = ah.o.wear || 0, d = this._hlLoss(fw) - this._hlLoss(0.03);
        if (fw >= U.fw_min && d >= U.d_min) {
          const pl = M2.strategy.plan(P0, this, { sc: !!this.sc, loss: this.pitStyle ? M2.PIT4.loss_s : undefined, d1: true });
          if (pl && pl.toNow && pl.gain != null && pl.gain > -U.gain_min) {
            kind = 'under'; key = 'un'; vs = ah.o.id; to = pl.toNow; gap = ah.dt; def = pl.pitNow ? 'z' : 'x';
            q = nm(ah.o) + '的胎已磨 ' + pc(fw) + '%、比新胎每圈慢约 ' + f1(d) + ' 秒，还堵在你前面 ' + f1(ah.dt) + ' 秒——现在抢先进站换新胎翻掉他？' + (pl.gain >= 0 ? '（工程师算：比晚进多赚约 ' + f1(pl.gain) + ' 秒）' : '（纯圈速只亏约 ' + f1(-pl.gain) + ' 秒，位置先拿到）');
          }
        }
      }
      if (!kind) return false;
      const hl = kind === 'defend' ? 'incoming' : kind, K = HL.kinds[hl];
      rd.cur = { kind, k: this.k, untilK: this.k + Math.round(HL.timeout_s / H), lap, def, vs, hl, to, gap, txt: { q, z: K.z, x: K.x } };
      s.said[key + '|' + stint] = true; s.n += 1; s.lastLap = lap; s.list.push({ k: this.k, lap, hl, vs });
      this._radioProfileQ8(P0, rd.cur);
      this._ev('radio_ask', { kind, lap, def, vs, until_k: rd.cur.untilK, to, hl });
      return true;
    }

    // ---------- impl-13 P4 D3 明确反馈（spec.fb13；规则见 config.js M2.FB13）。只记录和说话，不改任何物理量、不抽随机数 ----------
    /* 节奏档相对标准档每圈快多少秒（估算；正 = 更快）。同一个函数既写弹字也记进指令账，结果页拿它对账 */
    _fbGain(pace, w, near) {
      if (near && M2.FB13.gain_near) return pace === 'push' ? M2.FB13.gain_near.push : pace === 'save' ? M2.FB13.gain_near.save : 0;
      const F = M2.FB13.gain;
      if (pace === 'push') return F.push_mid + (F.push_new - F.push_mid) * Math.max(0, 1 - Math.max(0, w || 0) / F.mid_w);
      if (pace === 'save') return -F.save_cost;
      return 0;
    }
    /* 标准档每圈磨多少：这套胎跑够 0.7 圈用实测的平均，否则用默认 */
    _fbWearLap(P0) { const driven = (P0.dist - P0.stintDist0) / this.T.TOTAL; return driven >= 0.7 ? (P0.wear || 0) / driven : M2.FB13.wear_lap; }
    _fbPaceText(P0, pace, prev) {
      const F = M2.FB13, PU = M2.PUNCH13, R = PU.pace, HT = PU.heat, w = P0.wear || 0, heat = P0.heat || 0, wl = this._fbWearLap(P0);
      const f1 = x => x.toFixed(1), pc = x => Math.max(1, Math.round(Math.abs(x) * 100));
      const ah = this._ahead(P0), bh = this._behind(P0), near = !!((ah && ah.dt < F.near_dt) || (bh && bh.dt < F.near_dt));
      const dW = wl * ((R[pace].wear || 1) - 1), g = this._fbGain(pace, w, near);
      const lt = P0.lapTimes.length ? P0.lapTimes[P0.lapTimes.length - 1].t : M2.WEATHER.lap_nom_s;
      if (pace === 'push') {
        if (P0.hot) return '进攻：胎正过热，现在推不会更快，先凉一圈';
        const rise = Math.max(0.3, lt / HT.rise_s * (1 + HT.heat_w * (w - HT.heat_w0))), n = Math.max(0.5, Math.round((1 - heat) / rise * 2) / 2);
        return '进攻：每圈约快 ' + f1(g) + ' 秒，胎多磨约 ' + pc(dW) + '%，约 ' + n + ' 圈后会烫' + (near ? '（前后有车，赚得比没人时少）' : '（前后 ' + F.near_dt + ' 秒内没人，赚的是纯圈速）');
      }
      if (pace === 'save') return '保胎：' + (g < -0.05 ? '每圈约慢 ' + f1(-g) + ' 秒' : '前后有车时圈速不吃亏（失误少）') + '，胎少磨约 ' + pc(dW) + '%' + (ah && ah.dt < 1.0 ? '；贴着前车，降温更快' : '；贴前车尾流降温更快');
      const gs = this._fbGain('save', w, near), back = prev === 'push' ? '（比进攻每圈慢约 ' + f1(this._fbGain('push', w, near)) + ' 秒，胎省约 ' + pc(wl * (R.push.wear - 1)) + '%）' : prev === 'save' ? '（比保胎多磨约 ' + pc(wl * (1 - R.save.wear)) + '% 的胎' + (gs < -0.05 ? '，每圈快约 ' + f1(-gs) + ' 秒' : '') + '）' : '';
      return '标准节奏：不多磨胎，热度慢慢回落' + back;
    }
    /* 记一条节奏指令（按键 / 请示答案 / 请示到期自动切回）；quiet = 不弹字。连按只说最后一条：弹字挂在 pend 上，隔够 say_gap_s 才说 */
    _fbNear(P0) { const F = M2.FB13, ah = this._ahead(P0), bh = this._behind(P0); return !!((ah && ah.dt < F.near_dt) || (bh && bh.dt < F.near_dt)); }
    _fbPace(P0, prev, by, quiet) {
      const s = this.fbst, pace = P0.agent.pace, w = P0.wear || 0, nr0 = this._fbNear(P0);
      s.cmds.push({ k: this.k, lap: this.lapOf(P0), kind: 'pace', pace, prev, by: by || 'key', est: +this._fbGain(pace, w, nr0).toFixed(3), w: +w.toFixed(3), near: nr0 });
      if (quiet) return;
      s.pend = { pace, prev: s.pend ? s.pend.prev : prev, k: this.k };
      if (s.pend.prev === pace) s.pend = null;   // 连按又回到了原来的档
    }
    _fbStep() {
      const s = this.fbst, P0 = this.player(); if (this.pilot !== 'driver' || !P0.agent || P0.finished) return;
      const lap = this.lapOf(P0), F = M2.FB13;
      if (P0.agent.pace !== 'std' && !P0.pit) s.ns[lap] = (s.ns[lap] || 0) + H;   // 这一圈里非标准节奏跑了多少秒
      if (!P0.pit && this._fbNear(P0)) s.nr[lap] = (s.nr[lap] || 0) + H;   // 这一圈里前后 near_dt 秒内有车的秒数（核对弹字估算用）
      if (s.pend && !P0.pit && this.k - s.pend.k >= Math.round(F.lag_s / H) && this.k - s.lastK >= Math.round((this.tune && this.tune.fb_gap != null ? this.tune.fb_gap : F.say_gap_s) / H)) {
        const p = s.pend; s.pend = null;
        if (P0.agent.pace !== p.pace) return;   // 说之前又改了：下一条会说
        const t = this._fbPaceText(P0, p.pace, p.prev); s.lastK = this.k;
        this._ev('fb_cmd', { lap, pace: p.pace, text: t });
        this._notice('radio', P0.agent.drv.who + '：' + t, { car: P0.id, feel: 'fbcmd', title: M2.PUNCH13.pace[p.pace].name });
      }
    }
    /* 你过线（含最后一圈）：记过线时刻、名次、这一圈的胎和节奏 */
    _fbLap(c, tc) {
      const s = this.fbst, me = this.standings().find(r => r.id === c.id), n = c.lapTimes.length, lt = c.lapTimes[n - 1];
      s.laps.push({ lap: n, at: +tc.toFixed(3), t: +lt.t.toFixed(3), pos: me ? me.pos : null, pit: !!lt.pit, tyre: lt.tyre, wear: +(lt.wear || 0).toFixed(3), pace: c.agent ? c.agent.pace : null, ns: +((s.ns[n] || 0)).toFixed(2), nr: +((s.nr[n] || 0)).toFixed(2) });
    }
    // ---------- impl-13 P3 D4 车手是你的眼睛（spec.strat13；规则见 config.js M2.STRAT13）。只在车手开、有经理层时；只管你的车，对手不受影响 ----------
    /* 车手说一句（车上方弹字 + 维修墙；不占请示名额） */
    _s13Say(P0, kind, text, extra) {
      const s = this.s13st, lap = this.lapOf(P0);
      s.list.push(Object.assign({ k: this.k, lap, kind, text }, extra || {}));
      this._ev('s13_feel', Object.assign({ kind, lap, text }, extra || {}));
      this._notice('radio', P0.agent.drv.who + '：' + text, { car: P0.id, feel: kind });
    }
    /* 每个网格点：换了一套胎 → 轮胎报告重新算；报路面（干胎等雨 / 雨胎等路干，每区每阵雨一次）；报轮胎（每套干胎一次） */
    _s13Feel(P0) {
      const X = M2.STRAT13, s = this.s13st, fam = M2.tyreFamily(P0.tyre || 'T0');
      if (s.stint !== P0.pits.length) {
        if (s.fam != null && s.fam !== fam) { if (fam === 'dry') { s.wxIn = { n: 0, last: null }; s.felt = null; } else { s.wxOut = { n: 0, last: null }; s.feltDry = null; } }
        s.stint = P0.pits.length; s.fam = fam; s.w0 = P0.wear || 0; s.d0 = P0.dist; s.tySaid = false; s.tyAsk = false; s.zSeen = [false, false, false];
      }
      if (this.wet && this.wxNow) {
        const S = this.wzS, zn = this.wxPlan && this.wxPlan.zn, z = S && zn ? M2.wxz.zoneOf(zn, P0.s || 0) : 0, zr = S ? (S[z].rain || 0) > 0 : (this.wxNow.rain || 0) > 0;
        const wl = P0.wloc || 0, tag = S && zn ? (z + 1) + ' 区' : '路面', zz = S && zn ? z + 1 : null, thrD = X.dry_lo + (X.dry_hi - X.dry_lo) * s.uW;
        if (s.zWet[z] && !zr && wl < X.feel_lo * 0.5) s.zWet[z] = false;   // 这区干回去了：下一阵雨再报
        if (s.zDry[z] && zr) s.zDry[z] = false;
        if (fam === 'dry') {
          if (!s.zWet[z] && zr && wl >= X.feel_hi - (X.feel_hi - X.feel_lo) * s.uW) { s.zWet[z] = true; s.felt = this.k; this._s13Say(P0, 'wet', tag + '开始滑了', { z: zz, wl: +wl.toFixed(3) }); return; }
        } else {
          if (wl >= thrD) s.zSeen[z] = true;   // 穿这套雨胎时在这区见过湿的走线，之后变干才算“开始干了”（没湿过的区不报）
          if (s.zSeen[z] && !s.zDry[z] && !zr && wl < thrD) { s.zDry[z] = true; s.feltDry = this.k; this._s13Say(P0, 'dry', tag + '走线开始干了', { z: zz, wl: +wl.toFixed(3) }); return; }
        }
      }
      if (fam === 'dry' && !s.tySaid) {
        const TT = this.T.TOTAL, dr = P0.dist - s.d0, cl = M2.TYRE_CUR.cliff_at, w = P0.wear || 0;
        if (dr >= X.tyre_min * TT && w < cl && w > s.w0) {   // 这套胎至少跑满 tyre_min 圈才估（起步那半圈的磨损不代表平时）
          const n = (cl - w) / ((w - s.w0) / dr * TT);
          if (n <= X.tyre_say && this.laps != null && this.laps - this.lapOf(P0) >= Math.ceil(n)) {   // 撑得到终点就不报
            const e = (1 - s.uT) * X.tyre_err * (2 * fairU(this.seed, 21, s.stint, 0, 0, 0) - 1), say = Math.max(1, Math.round(n + e));
            s.tySaid = true; this._s13Say(P0, 'tyre', '胎还能撑约' + (say === 2 ? '两' : '一二三四五六七八九'[say - 1] || ' ' + say + ' ') + '圈', { laps: say, est: +n.toFixed(2) });
          }
        }
      }
    }
    /* 天气 / 轮胎请示（在经理请示之前看；占无线电那一格）。返回 true = 这一步发了请示 */
    _s13Ask(P0) {
      const X = M2.STRAT13, s = this.s13st, rd = this.radio, T = this.T, lap = this.lapOf(P0);
      if (s.n >= X.max || !T.pit || this.laps == null || lap < 1 || lap >= this.laps) return false;
      if (T.fwd(T.norm(P0.s), T.pit.s_in) / Math.max(5, P0.v) < X.timeout_s + 1) return false;   // 离维修入口太近：回答来不及用上，过了入口再问
      if (this.pitGuard15 && this._pitGuard15Deferred(P0)) return false;
      const fam = M2.tyreFamily(P0.tyre || 'T0'), manual = !P0.rainPlan || P0.rainPlan === 'manual', rf = P0.pitReq ? M2.tyreFamily(P0.pitReq) : null, K = X.kinds, wl = P0.wloc || 0;
      const rainNow = !!(this.wet && this.wxNow && (this.wzS ? this.wzS.some(z => (z.rain || 0) > 0) : (this.wxNow.rain || 0) > 0));
      let kind = null, def = 'x', to = null, q = null;
      if (this.wet && fam === 'dry' && s.felt != null && manual && !P0.pcRes && rf !== 'wet' && s.wxIn.n < 2) {
        to = wl >= M2.WX13.sw[1] ? 'W' : 'I';
        const met = this._pcMet('wet', P0, to, M2.PITC13.wet_after + X.lag * (1 - s.uW));
        if (s.wxIn.n === 0 || (s.wxIn.last === 'x' && met)) { kind = 'wx_in'; def = met ? 'z' : 'x'; q = (s.wxIn.n ? '雨下大了' : '开始滑了') + '——' + (to === 'W' ? '这圈进站换全雨？' : K.wx_in.q); s.wxIn.n += 1; }
      } else if (this.wet && fam !== 'dry' && s.feltDry != null && manual && !P0.pcRes && rf !== 'dry' && s.wxOut.n < 2) {
        to = 'T0';
        const met = this._pcMet('dry', P0, to);
        if ((s.wxOut.n === 0 && !rainNow) || (s.wxOut.last === 'x' && met)) { kind = 'wx_out'; def = met ? 'z' : 'x'; q = (s.wxOut.n ? '走线全干了' : '走线开始干了') + '——' + K.wx_out.q; s.wxOut.n += 1; }   // 第一次等各区都停了雨再问
      } else if (fam === 'dry' && !s.tyAsk && !P0.pitReq && !P0.pcRes && (P0.wear || 0) >= M2.TYRE_CUR.cliff_at && this.laps - lap >= X.tyre_left && (!this.pitMand || P0.pits.length >= 1)   // 必须进站那一次由默认规则管
                 && !rainNow) {
        const pl = M2.strategy.plan(P0, this, { sc: !!this.sc, loss: this.pitStyle ? M2.PIT4.loss_s : undefined });
        kind = 'tyre'; to = pl && pl.pitNow && pl.to ? pl.to : (P0.tyre || 'T0'); def = pl && pl.pitNow ? 'z' : 'x'; s.tyAsk = true;
        q = '胎开始掉了，还剩 ' + (this.laps - lap) + ' 圈——' + K.tyre.q;
      }
      if (!kind) return false;
      rd.cur = { kind, k: this.k, untilK: this.k + Math.round(X.timeout_s / H), lap, def, vs: null, s13: true, to, txt: { q, z: K[kind].z, x: K[kind].x } };
      s.n += 1;
      this._radioProfileQ8(P0, rd.cur);
      this._ev('radio_ask', { kind, lap, def, vs: null, until_k: rd.cur.untilK, to });
      return true;
    }

    // ---------- impl-9 缠斗规则（规则见 config.js M2.BATTLE） ----------
    /* 赛道上正前方最近的车（含被套圈的车）：{ o, d 中心距, dt = d ÷ 我的速度（≥ 5）} */
    _ahead(c) {
      const T = this.T; if (!T.closed) return null; let best = null;
      for (const o of this.cars) { if (o === c || o.pit || o.crash) continue; const f = T.fwd(c.s, o.s); if (f > 0.3 && f < T.TOTAL / 2 && (!best || f < best.d)) best = { o, d: f }; }
      if (best) best.dt = best.d / Math.max(5, c.v);
      return best;
    }
    _behind(c) {
      const T = this.T; if (!T.closed) return null; let best = null;
      for (const o of this.cars) { if (o === c || o.pit || o.crash) continue; const f = T.fwd(o.s, c.s); if (f > 0.3 && f < T.TOTAL / 2 && (!best || f < best.d)) best = { o, d: f }; }
      if (best) best.dt = best.d / Math.max(5, best.o.v);
      return best;
    }
    _aggrOf(c) { return c.ai ? (c.ai.drv.aggr != null ? c.ai.drv.aggr : 0.5) : (c.isPlayer ? (this.pilot === 'driver' && c.agent ? (c.agent.drv.aggr != null ? c.agent.drv.aggr : 0.5) : 0.7) : 0.5); }
    _otUse(c, by) {
      if (this.axleCycle15 && (!c.otReady || c.otOn > 0 || c.pit || c.crash || c.finished)) return false;
      const BT = M2.BATTLE; c.otReady = false; c.otOn = BT.ot_s; c.otUsed = (c.otUsed || 0) + 1;
      const rec = { k: this.k, t: this.t, car: c.id, by, lap: this.lapOf(c) }; this.otUses.push(rec);
      this._ev('ot_use', { car: c.id, by, lap: rec.lap });
      if (c.axle7) {
        if (this.axleCycle15) {
          const id = c.id + ':ot:' + (++c.axleCycle15.cycleN), manual = by === 'self' || by === 'manager';
          if (!manual) c.axleCycle15.autoFirstN++;
          this._axleForce(c, 'ot:' + by, this._axleEdge15(c, by, manual ? 'command' : 'auto_cycle', id));
        } else this._axleForce(c, 'ot:' + by);
      }
    }
    /* 前方下一个弯（不是脚下这个）：{ p, ds } */
    _nextArc(c) {
      const T = this.T, cur = T.primAt(T.norm(c.s));
      for (let ds = 4; ds <= 90; ds += 2) { const p = T.primAt(T.norm(c.s + ds)); if (p.kind === 'A' && p !== cur) return { p, ds }; }
      return null;
    }
    /* impl-13 P3 公平骰子：车 → 序号、弯 → 序号、同一个键第几次（防两次落在同一个数上）、取数。种类：1 守方选择 / 2 攻方出手 / 3 经理电管 / 4 压迫失误 / 5 对手每圈失误 */
    _fI(c) { const i = this.fairIx ? this.fairIx.get(c) : null; return i != null ? i : 31; }
    _fP(p) { const i = this.T.prims.indexOf(p); return i >= 0 ? i : 255; }
    _fN(key) { const n = this.fairC.get(key) || 0; this.fairC.set(key, n + 1); return n; }
    _fU(kind, a, b, n, slot) {
      const u = fairU(this.seed, kind, a, b, n, slot), L = this.fairLog;
      if (L) { L.n += 1; L.kinds[kind] = (L.kinds[kind] || 0) + 1; L.last.push({ k: kind, a, b, n, s: slot, u }); if (L.last.length > 40) L.last.shift(); }   // 只记，不影响抽到的数
      return u;
    }
    _battle() {
      const BT = M2.BATTLE, T = this.T, quiet = this.calm() || !!this.sc;
      // 超车能量：每次越过起终点线时判定（第 2 圈起、距前车 < ot_gap_s 秒、不在安全车期间）；没用掉的作废
      if (!this.energy) for (const c of this.cars) {   // impl-11：电能层开着时由 _enLine 判定
        const lap = this.lapOf(c);
        if (c.otLap == null) c.otLap = lap;
        if (lap === c.otLap) continue;
        c.otLap = lap;
        if (c.otReady) { c.otReady = false; this._ev('ot_expire', { car: c.id, lap }); }
        const ah = this._ahead(c);
        if (lap >= 2 && !this.sc && !c.pit && !c.crash && !c.finished && ah && ah.dt < BT.ot_gap_s) { c.otReady = true; c.otGets = (c.otGets || 0) + 1; this._ev('ot_ready', { car: c.id, lap, gap: +ah.dt.toFixed(3), ahead: ah.o.id }); }
      }
      // 压迫值：后车贴在身后 pr_gap_s 秒内、或与你并排 → 上涨；涨满时抽签（只对车手和 AI；你自己开不会被强制失误）
      for (const v of this.cars) {
        if (quiet || v.pit || v.crash || v.finished || v.cfg.model !== 'G1') { v.press = Math.max(0, (v.press || 0) - BT.pr_down * H); v.pressBy = null; continue; }
        let up = 0, by = null;
        for (const a of this.cars) {
          if (a === v || a.pit || a.crash || a.finished) continue;
          const f = T.fwd(a.s, v.s), g = f > T.TOTAL / 2 ? f - T.TOTAL : f, dl = Math.abs(a.lat - v.lat);   // g > 0：v 在 a 前面 g
          if (dl >= BT.pr_lat) continue;
          const r95 = this.spec.q18_r9 === true && M2.Q18R9 && !a.isPlayer && !v.isPlayer;   // Q18 R9.5: AI vs AI fights close up (R9 speeds shrink the time gap)
          const along = Math.abs(g) < CAR.length, behind = g >= CAR.length && g / Math.max(5, a.v) < BT.pr_gap_s * (r95 ? M2.Q18R9.aiPressGapK : 1);
          if (!along && !behind) continue;
          const k = BT.pr_up * (0.6 + 0.8 * this._aggrOf(a)) * (along ? BT.pr_side : 1) * (a.nemesis && v.isPlayer ? BT.nem_pr : 1);
          if (k > up) { up = k; by = a; }
        }
        const p0 = v.press || 0;
        v.press = up > 0 ? Math.min(1, p0 + up * H) : Math.max(0, p0 - BT.pr_down * H); v.pressBy = by ? by.id : null;
        if (v.press <= 0) v.pressN = 0;   // 压迫完全消退 → 连续施压计数清零
        const ag = this._agentOf(v);
        if (v.press < 1 || !ag || (ag.mistake && !ag.mistake.done)) continue;
        v.press = 0;
        if (v.pressN0 !== by.id) { v.pressN0 = by.id; v.pressN = 0; }   // 换了攻方 → 重新计数
        // impl-12 P4 决定 25：开车手档案时，抗压乘整个失误概率（怕被贴 ×1.5 / 稳 ×0.6，滑块 pf_pr 缩放偏离），再封顶 pr_p_max；没档案 ×1（与上一版逐位一致）
        const aiAi95 = this.spec.q18_r9 === true && M2.Q18R9 && !v.isPlayer && !by.isPlayer;   // Q18 R9.5: two AIs fighting crack more often (temperament: err)
        const n = v.pressN || 0, p = this._pressDfn(Math.min(BT.pr_p_max * (aiAi95 ? 1.4 : 1), (BT.pr_p0 + BT.pr_p_err * (ag.drv.err || 0) + BT.pr_stack * n) * (v.prof ? this._pfPr(v) : 1) * (aiAi95 ? M2.Q18R9.aiPressK : 1)), ag), lap = this.lapOf(v), nx = this._nextArc(v), u = this.fairRng ? this._fU(4, this._fI(v), this._fI(by), (lap || 0) * 256 + (nx ? this._fP(nx.p) : 255), this._fN('p' + v.id + ':' + lap)) : v.prng();   // impl-13 P3：lapOf / _nextArc 是纯函数，挪到抽签前不改原来的数
        this.pressDraws.push({ k: this.k, car: v.id, by: by.id, p, n, hit: u < p && !!nx });
        if (u < p && nx) {
          v.pressN = 0;
          ag.mistake = { lap, prim: nx.p.id, why: 'pressure', by: by.id, untilK: this.k + Math.round((nx.ds / Math.max(5, v.v) + 2.5) / H) };
          const rec = { k: this.k, t: this.t, car: v.id, by: by.id, lap, prim: nx.p.id }; this.pressErrs.push(rec); this.lastPress = rec;
          this._ev('pressure_error', { car: v.id, by: by.id, lap, prim: nx.p.id });
          if (v.isPlayer || by.isPlayer) {
            const me = this.pilot === 'driver' && this.player().agent ? this.player().agent.drv.who : '你', nm = x => (x.isPlayer ? me : x.name);
            this._notice('pressure', nm(v) + ' 顶不住 ' + nm(by) + ' 的压力，' + (nx.p.name || nx.p.id).split('（')[0] + '要刹晚了！', { car: v.id, by: by.id });
          }
        } else { v.pressN = n + 1; this._ev('pressure_hold', { car: v.id, by: by.id, n: v.pressN }); }
      }
    }
    _grudge(o, tier) {
      if (o.isPlayer || !o.ai) return;
      o.grudge = (o.grudge || 0) + 1;
      this._ev('grudge', { car: o.id, n: o.grudge, tier });
      if (o.nemesis || o.grudge < M2.BATTLE.nem_at) return;
      o.nemesis = true; this.nemeses.push({ k: this.k, t: this.t, car: o.id, name: o.name, lap: this.lapOf(o) });
      this._ev('nemesis', { car: o.id });
      const txt = o.name + ' 记仇了：成为你的宿敌，不再让线、会更早扑上来！';
      if (this.notice && this.notice.k === this.k) this.notice.text += '　' + txt; else this._notice('nemesis', txt, { car: o.id });
    }

    // ---------- impl-12 攻防猜拳（规则见 config.js M2.DUEL12） ----------
    /* 进攻 / 防守 / 意识（0..1）：你的车手按能力值；对手按 M2.aiRatings 反算（与车库里显示的一致）；你自己开 = 0.5 */
    _duRt(c) {
      const a = this._agentOf(c), u = x => Math.max(0, Math.min(1, (x - 40) / 59));
      const r = a ? (a.rt || (a.drv && a.lv ? (a.duRt || (a.duRt = M2.aiRatings(a.drv, a.lv))) : null)) : null;
      return r ? { atk: u(r.atk), dfn: u(r.dfn), awr: u(r.awr) } : { atk: 0.5, dfn: 0.5, awr: 0.5 };
    }
    /* 打法：你的车手按节奏（push 进攻 / std 标准 / save 保胎），对手按侵略性 */
    _duStyle(c) {
      const D = M2.DUEL12, a = this._agentOf(c); if (!a) return 'std';
      if (c.isPlayer) return a.pace === 'push' ? 'atk' : a.pace === 'save' ? 'save' : 'std';
      const g = a.drv && a.drv.aggr != null ? a.drv.aggr : 0.5, s0 = g >= D.atk_aggr ? 'atk' : g <= D.save_aggr ? 'save' : 'std';
      if (!c.prof || !c.prof.st) return s0;
      const o = ['save', 'std', 'atk']; return o[Math.max(0, Math.min(2, o.indexOf(s0) + c.prof.st))];   // impl-12 P4 档案：出手倾向挪一档
    }
    _duCanAtk(c) { if (c.axle7 && c.axle7.frontBroken) return false; const a = this._agentOf(c); return !!a && !!a.lnT && !(c.isPlayer && this.pilot !== 'driver'); }   // 走线的车（不含慢档对手、你自己开）
    _duelStep() {
      const D = M2.DUEL12, T = this.T, quiet = this.calm() || !!this.sc, K10 = Math.round(10 / H);
      for (let i = this.duOvN; i < this.overtakes.length; i++) { const o = this.overtakes[i]; if (o.kind !== 'on_track' && o.kind !== 'other_offroad') continue; const c = this.cars.find(x => x.id === o.a); if (c && c.du && c.du.st && c.du.st.vs === o.b) this._duEnd(c, 'pass'); }   // 出手期间超过去 = 成功（含对方冲出赛道时的换位）
      this.duOvN = this.overtakes.length;
      const tgt = new Map();
      for (const c of this.cars) {   // 1) 结束 / 冷却 / 憋
        const du = c.du || (c.du = { ph: 'cruise', press: false, vs: null, n: 0, inA: null, gA: null, slow: false, decP: null, decK: null, coolK: null, st: null, bite: null });
        if (du.st) { const o = this.cars.find(x => x.id === du.st.vs); if (!o || o.pit || o.crash || c.pit || c.crash || this.sc) this._duEnd(c, 'void'); else if (c.dist - o.dist > M2.OVERTAKE.margin) this._duEnd(c, 'pass'); else if (this.k > du.st.untilK) this._duEnd(c, 'fail'); }   // 领先超过认定余量 = 成功（名次表里本来就在前、只是被贴住时不会另记超车）
        if (du.ph === 'cool' && this.k >= du.coolK) du.ph = 'cruise';
        if (du.bite != null && this.k >= du.bite) du.bite = null;
        if (c.duLose && this.k > c.duLose.untilK) c.duLose = null;
        if (c.duLose && !c.duLose.on && T.fwd(c.duLose.s0, c.s) < c.duLose.len) c.duLose.on = true;   // 守方输了：进了这个弯起让出
        const ah = c.pit || c.crash || c.finished ? null : this._ahead(c), o = ah && !ah.o.finished && Math.abs(c.dist - ah.o.dist) < T.TOTAL / 2 ? ah.o : null;   // 套圈车不算
        const here = T.primAt(T.norm(c.s)), inA = here.kind === 'A' ? here.id : null;
        if (o && ah.dt < D.press_s) {
          if (du.vs !== o.id) { du.vs = o.id; du.n = 0; du.slow = false; du.gA = null; }
          du.press = true;
          if (inA != null && du.inA !== inA) du.gA = ah.dt;   // 进弯时的差距
          if (du.inA != null && inA !== du.inA) { du.n += 1; du.slow = du.gA != null && du.gA - ah.dt >= D.slow_gain_s; du.gA = null; }   // 跟着出了一个弯：憋 + 1；差距缩小够多 = 前车出弯慢
          tgt.set(c, ah);
        } else if (!o || ah.dt > D.press_s + 0.3) { du.press = false; if (!du.st) { du.vs = null; du.n = 0; du.slow = false; } }
        du.inA = inA;
      }
      if (quiet) return;
      for (const c of this.cars) {   // 2) 守方先选：有人憋着它、离下一个弯入口 < 车速 × tell_s
        if (c.pit || c.crash || c.finished) continue;
        const bh = this._behind(c), b = bh && bh.dt < D.press_s && Math.abs(c.dist - bh.o.dist) < T.TOTAL / 2 ? bh.o : null; if (!b) continue;
        const nx = this._nextArc(c);
        if (nx && (!c.duD || c.duD.prim !== nx.p.id || this.k - c.duD.k > K10) && T.fwd(c.s, nx.p.s0) < Math.max(5, c.v) * D.tell_s) this._duChoose(c, b, nx.p);
      }
      for (const c of this.cars) {   // 3) 攻方后选：离下一个弯入口 < 车速 × dec_s、距前车 < strike_gap_s
        const du = c.du, ah = tgt.get(c); if (!ah || du.st || c.pitReq || ah.o.pitReq || !this._duCanAtk(c) || (c.duLose && this.k <= c.duLose.untilK)) continue;   // 正在输弯（被后车打成）的车不出手
        const bite = du.bite != null, nx = this._nextArc(c);
        if ((du.ph === 'cool' && !bite) || !nx || (du.decP === nx.p.id && this.k - du.decK <= K10) || T.fwd(c.s, nx.p.s0) >= Math.max(5, c.v) * D.dec_s) continue;
        du.decP = nx.p.id; du.decK = this.k;
        if (ah.dt < D.strike_gap_s) this._duStrike(c, ah.o, nx.p, du, bite);
      }
    }
    /* 守方的选择（守内线 in / 照走快线 fast）；你自己开时 choice = null（出手那一刻按你的横向位置算） */
    _duChoose(o, att, p) {
      const D = M2.DUEL12, a = this._agentOf(o);
      let ch, why;
      if (o.isPlayer && this.pilot !== 'driver') { ch = null; why = 'self'; }
      else if (!a || !a.lnT) { ch = 'fast'; why = 'noline'; }
      else if (o.isPlayer && this.holdUntilK != null && this.k < this.holdUntilK) { ch = 'in'; why = 'q'; }
      else {
        const h = (D.rep ? this.duRep && this.duRep[att.id] : o.duHist && o.duHist[att.id]) || [], r = this._duRt(o), rn = (this.lapOf(o) || 0) * 256 + this._fP(p), rk = this.fairRng ? this._fN('c' + o.id + ':' + att.id + ':' + rn) : null, ru = s => this._fU(1, this._fI(o), this._fI(att), rn, rk * 4 + s), u = rk != null ? ru(0) : this.duRng();   // impl-13 P3：公平骰子开时按（守方, 攻方, 圈与弯）取数   // rep = 1：全场共享这个攻方的招式名声（谁攻谁都记得）；缺省 0 = 只记自己被它攻过的两次
        if (h.length >= 2 && h[h.length - 1] === h[h.length - 2] && u < (o.prof ? Math.min(1, (D.grudge0 + D.grudge_k * r.dfn) * this.tune.du_grudge * this._pfG(o)) : (D.grudge0 + D.grudge_k * r.dfn) * this.tune.du_grudge)) { ch = h[h.length - 1] === 'late' ? 'in' : 'fast'; why = 'grudge'; }
        else { ch = (rk != null ? ru(1) : this.duRng()) < (o.prof ? this._pfIn(o) : D.in0) ? 'in' : 'fast'; why = o.prof && o.prof.in !== 'mix' ? 'prof' : 'mix'; }   // impl-12 P4 档案：防守习惯
      }
      o.duD = { prim: p.id, choice: ch, vs: att.id, why, k: this.k };
      if (ch) this._ev('duel_def', { car: o.id, vs: att.id, prim: p.id, ch, why });
      return o.duD;
    }
    /* 攻方出手：看时机 → 看守法 → 挑招 → 抽签 */
    _duStrike(c, o, p, du, bite) {
      if (c.axle7 && c.axle7.frontBroken) { c.axle7.events.push({ type: 'u7_effect', axis: 'front', reason: 'duel_attempt', trigger: { vs: o.id, prim: p.id }, effect: 'attack_locked' }); this._axleFlush(c); return; }
      const D = M2.DUEL12, sty = this._duStyle(c), left = this.laps != null ? this.laps - this.lapOf(c) : 99;
      const oa = this._agentOf(o), err = o.errK != null || !!(oa && oa.mistake && !oa.mistake.done && oa.mistake.why === 'pressure');
      const PUd = this.punch13 ? M2.PUNCH13.duel : null;   // impl-13 P3 D2：新胎打旧胎（缺省关）
      const old = (o.wear || 0) - (c.wear || 0) >= (PUd ? Math.min(D.wear_d, PUd.wear_d) : D.wear_d), last = left < D.last_laps;
      const go = bite || (sty === 'save' ? (err || last) : (err || last || du.slow || old || du.n >= (sty === 'atk' ? 1 : 2)));
      if (!go) return;
      const why = bite ? 'bite' : err ? 'err' : last ? 'last' : du.slow ? 'slow' : old ? 'old' : 'press';
      const dd = o.duD && o.duD.prim === p.id && this.k - o.duD.k <= Math.round(10 / H) ? o.duD : this._duChoose(o, c, p);
      const act = dd.choice || (p.sg * o.lat >= D.in_lat ? 'in' : 'fast');
      const rA = this._duRt(c), rD = this._duRt(o), flip = x => (x === 'in' ? 'fast' : 'in');
      const rn = (this.lapOf(c) || 0) * 256 + this._fP(p), rk = this.fairRng ? this._fN('s' + c.id + ':' + o.id + ':' + rn) : null, ru = s => this._fU(2, this._fI(c), this._fI(o), rn, rk * 4 + s);   // impl-13 P3：公平骰子开时按（攻方, 守方, 圈与弯）取数
      const obs = (rk != null ? ru(0) : this.duRng()) < D.read0 + D.read_k * rA.awr ? act : flip(act);
      const gq = x => x.P.grip * M2.tyreFactor(x.wear) * (x.heatK != null ? x.heatK : 1) * (x.wx ? x.wx.k : 1) * (1 - (x.dmgG || 0)) * (1 - (x.slick || 0)), adv = gq(c) / Math.max(1e-6, gq(o)) - 1;   // 抓地优势
      const cnt = x => (x === 'in' ? 'cut' : 'late'), pOf = (m, d) => (m === 'wide' ? Math.min(D.wide_max, D.wide0 + D.wide_k * adv) : D.p[m][d]);
      let mv = sty === 'atk' && (rk != null ? ru(1) : this.duRng()) < D.atk_late ? 'late' : cnt(obs);
      if (sty !== 'atk' && adv >= D.wide_min && pOf('wide', obs) > pOf(mv, obs)) mv = 'wide';
      const effG = x => { const g = this._agentOf(x), l = g && g.lv; return l ? l.grip_use : null; }, eA = D.pace_k || D.fail_k ? effG(c) : null, eD = D.pace_k || D.fail_k ? effG(o) : null, dpc = eA != null && eD != null ? eA - eD : 0;   // pace_k（DUEL12 缺省 6，为 0 时关）：速度优势 = 双方这一刻有效的抓地使用率之差，直接加进成功率。lv.grip_use 已含车手能力、节奏与对手档（对手在 _mkCar 处已乘 drv.pace；你的车手在 _agentParams 里按节奏算），不要再乘 pace（11-28 修正：原先对手多乘了一次 drv.pace）
      const pk = D.pace_k * (this.tune.du_pace != null ? this.tune.du_pace : 1), fk = D.fail_k * (this.tune.du_fail != null ? this.tune.du_fail : 1), pb = pk ? pk * dpc : 0;   // 滑块 du_pace / du_fail 是倍数（缺省 ×1）
      const tb = PUd ? PUd.tyre_k * Math.max(-PUd.tyre_max / 2, Math.min(PUd.tyre_max, M2.tyreFactor(c.wear) / Math.max(1e-6, M2.tyreFactor(o.wear)) - 1)) : 0;   // 新胎打旧胎：抓地比（含新胎红利）→ 成功率加成
      const ns = Math.min(du.n, D.stack_max); let pS = Math.max(D.p_min, Math.min(D.p_max, pOf(mv, act) + (o.prof ? this.tune.du_stack * ns * this._pfPr(o) : this.tune.du_stack * ns) + D.rate_k * (rA.atk - rD.dfn) + (bite ? D.bite_k : 0) + pb + tb));
      if (o.axle7 && o.axle7.frontBroken) { const before = pS; pS = 1 - (1 - pS) * AXLE7.defenseK;
        o.axle7.events.push({ type: 'u7_effect', axis: 'front', reason: 'duel_defense', trigger: { vs: c.id, prim: p.id, attackPBefore: before }, effect: 'defense_success_x0.4_after_old_clamp', attackPAfter: pS }); this._axleFlush(o); }
      const hit = (rk != null ? ru(2) : this.duRng()) < pS, self = o.isPlayer && this.pilot !== 'driver';
      const lock = mv === 'late' && !hit && D.late_lock > 0;   // 晚刹硬塞没成：轮胎锁死磨出平点，多磨一截（契约“进攻更费胎”；只罚失败，乱塞的人自己买单）
      if (lock) c.wear = Math.min(1, (c.wear || 0) + D.late_lock);
      const st = { id: ++this.duN, k: this.k, t: this.t, car: c.id, vs: o.id, lap: this.lapOf(c), prim: p.id, mv, act, obs, def_why: dd.why, why, style: sty, n: du.n, adv: +adv.toFixed(4), ...(D.pace_k || D.fail_k ? { dpc: +dpc.toFixed(4) } : {}), ...(D.pace_k ? { pb: +pb.toFixed(4) } : {}), ...(PUd ? { tb: +tb.toFixed(4) } : {}), ...(D.fail_k ? { bu: +Math.max(D.bu_min, Math.min(D.bu_max, D.block_use + fk * dpc)).toFixed(4) } : {}), p: +pS.toFixed(4), hit, self, untilK: this.k + Math.round((hit || self ? D.win_s : D.win_miss_s) / H), res: null, k1: null };   // 没抽中：这个弯见分晓（win_miss_s）；pb = 速度加成（透视小字显示）
      du.st = st; du.ph = 'strike'; du.bite = null; this.duels.push(st);
      if (c.axle7) { axle7Add(c, 'front', AXLE7.attackFront * (mv === 'late' ? 2 : 1), 'duel_attack', { mv, vs: o.id, prim: p.id }); axle7Add(o, 'front', AXLE7.defendFront, 'duel_defense', { act, vs: c.id, prim: p.id }); this._axleFlush(c); this._axleFlush(o); }
      if (hit && !self && o.du && o.du.st) this._duEnd(o, 'void');   // 守方自己正在打更前面的车：被后车打成，这次出手作废（先顾自己）
      if (hit && !self) o.duLose = { id: st.id, mv, prim: p.id, by: c.id, untilK: st.untilK, s0: p.s0, len: p.s1 - p.s0, on: false };   // 成：守方输了这个弯——不再守线、往另一侧让出、进弯起让速；你自己开时不强制你
      const h = o.duHist || (o.duHist = {}); (h[c.id] || (h[c.id] = [])).push(mv); if (h[c.id].length > 3) h[c.id].shift();
      if (D.rep) { const g = this.duRep || (this.duRep = {}); (g[c.id] || (g[c.id] = [])).push(mv); if (g[c.id].length > 3) g[c.id].shift(); }
      this._ev('duel_strike', { car: c.id, vs: o.id, mv, act, obs, p: st.p, hit, prim: p.id, why });
    }
    _duEnd(c, res) {
      const du = c.du, st = du.st; if (!st) return;
      st.res = res; st.k1 = this.k; du.st = null; du.n = 0; du.slow = false;
      const o = this.cars.find(x => x.id === st.vs); if (o && o.duLose && o.duLose.by === c.id) o.duLose = null;
      if (res === 'fail') { du.ph = 'cool'; du.coolK = this.k + Math.round(this.tune.du_cool / H); } else du.ph = 'cruise';
      this._ev('duel_end', { car: c.id, vs: st.vs, mv: st.mv, res });
    }
    /* decide 用：这辆车此刻的出手 / 守内线 / 输掉的弯 */
    _duEnv(c) {
      const du = c.du, T = this.T, e = { atk: null, defIn: null, defK: null, defVs: null, lose: null }, pOf = id => T.prims.find(q => q.id === id);
      if (du && du.st && !(c.axle7 && c.axle7.frontBroken)) e.atk = { id: du.st.id, mv: du.st.mv, prim: du.st.prim, p: pOf(du.st.prim), blk: !du.st.hit, bu: du.st.bu, vs: du.st.vs };
      if (c.duLose && this.k <= c.duLose.untilK) {   // 让出：进了这个弯起，车速不高于“攻方的速度” − lose_dv
        // “攻方的速度”：弯里用攻方只按弯道规划的目标速度（不受守方影响），直道上（规划 = 全油）用攻方的实际车速；直道上攻方这一刻正被守方挡住减速时，沿用上一次的值（不会两车互相拖慢）
        const L = c.duLose, a = L.on ? this.cars.find(x => x.id === L.by) : null; e.lose = L.prim; e.loseP = pOf(L.prim); e.loseMv = L.mv; e.loseId = L.id;
        if (a) { const aa = this._agentOf(a), m = aa && aa.mem; if (m && m.duVp != null && isFinite(m.duVp)) L.ref = m.duVp; else if (L.ref == null || !(m && m.duBk)) L.ref = a.v; e.cap = L.ref - M2.DUEL12.lose_dv; }
      }
      if (c.duD && c.duD.choice === 'in' && this.k - c.duD.k <= Math.round(10 / H)) { e.defIn = pOf(c.duD.prim); e.defK = c.duD.k; e.defVs = c.duD.vs; }
      return e;
    }
    _duSnap(c) {
      const du = c.du, st = du && du.st, d = c.duD && this.k - c.duD.k <= Math.round(4 / H) ? c.duD : null;
      return { ph: du ? du.ph : 'cruise', press: !!(du && du.press), n: du ? du.n : 0, vs: du ? du.vs : null, sv: st ? st.vs : null, mv: st ? st.mv : null, act: st ? st.act : null, obs: st ? st.obs : null, p: st ? st.p : null, hit: st ? st.hit : null, pb: st && st.pb != null ? st.pb : null,
               cool: du && du.ph === 'cool' ? Math.max(0, (du.coolK - this.k) * H) : 0, bite: du && du.bite != null ? Math.max(0, (du.bite - this.k) * H) : 0,
               def: d ? d.choice : null, defVs: d ? d.vs : null, defWhy: d ? d.why : null, lose: !!(c.duLose && this.k <= c.duLose.untilK), style: this._duStyle(c) };
    }
    _duSum() {
      const L = this.duels, cnt = f => { const q = L.filter(f); return [q.length, q.filter(x => x.res === 'pass').length]; };
      const right = x => (x.mv === 'late' && x.act === 'fast') || (x.mv === 'cut' && x.act === 'in'), wrong = x => (x.mv === 'late' && x.act === 'in') || (x.mv === 'cut' && x.act === 'fast');
      const by = {}; for (const m of ['late', 'cut', 'wide']) for (const a of ['in', 'fast']) by[m + '|' + a] = cnt(x => x.mv === m && x.act === a);
      return { n: L.length, pass: cnt(() => true)[1], right: cnt(right), wrong: cnt(wrong), wide: cnt(x => x.mv === 'wide'), by, list: L.map(x => Object.assign({}, x)) };
    }

    /* impl-9 天气：按计划算出现在的积水，每辆车按自己的横向位置取本地积水（走线 |lat| < line_w 用走线积水，之外渐变到全局积水），得到 c.wx */
    /* impl-12 三条线（this.lines）：“走线积水”跟着橡胶走线 e_rl(s)（|lat − e_rl| ≤ dry_w，之外 dry_blend 内渐变）；
     *   并且湿路上橡胶走线本身变滑：抓地 × (1 − sl)，下压 × (1 − sl / 2)，sl = slick 滑块 × 贴近程度 max(0, 1 − |lat − e_rl| / band) × min(1, 本地积水 / slick_full) */
    _weatherStep() {
      if (!this.wet) return;
      const WX = M2.WEATHER, pl = this.wxPlan, t = this.kGo != null ? this.raceTime() : this.t, zw = this.wxz ? M2.wxz : null;
      const S = zw ? zw.states(pl, t) : null, w = zw ? zw.meanS(pl, S, t) : weatherAt(pl, t), prev = this.wxNow;   // impl-12 P3：分区时 S = 三个区各自的天气，w = 加权平均
      this.wxNow = w; if (pl.v2) pl.now = t; this.wzS = S;
      if (S) { pl.zn.now = t; pl.zn.t1 = this.wzFirst[pl.zn.ord[0]]; }   // 预报方此刻知道的：现在、第一个区第一次有雨的时刻（covP 用）
      const LN = this.lines ? M2.LINES12 : null;
      for (const c of this.cars) {
        if (c.cfg.model !== 'G1') continue;
        const wb = S ? zw.mixAt(pl, S, c.s || 0) : w;   // 分区时每辆车取自己所在区的积水（分界两侧 blend 个单位内渐变）
        if (LN) {
          const a = Math.abs((c.lat || 0) - M2.lines.eRubber(this.T, c.s || 0)), f = a <= LN.dry_w ? 0 : Math.min(1, (a - LN.dry_w) / LN.dry_blend), wl = wb.Wl + (wb.W - wb.Wl) * f;
          const sl = this.tune.slick * Math.max(0, 1 - a / LN.band) * Math.min(1, wl / LN.slick_full);
          c.wloc = wl; c.wx = wxFor(c.tyre, c.P, wl); c.slick = sl;
          if (sl > 0) { c.wx.k *= 1 - sl; c.wx.d *= 1 - 0.5 * sl; }
        } else {
          const a = Math.abs(c.lat || 0), f = a <= WX.line_w ? 0 : Math.min(1, (a - WX.line_w) / WX.line_blend), wl = wb.Wl + (wb.W - wb.Wl) * f;
          c.wloc = wl; c.wx = wxFor(c.tyre, c.P, wl);
        }
        c.wkSum = (c.wkSum || 0) + c.wx.k; c.wlSum = (c.wlSum || 0) + c.wloc; c.wkN = (c.wkN || 0) + 1;
      }
      if (!this.wxFc.length || this.k % 60 === 0) this.wxFc = weatherForecast(pl, t, Math.max(1, this.lapOf(this.player()) || 1), 5);
      if (S) { this._wzEvents(S, w, t); }
      else if (pl.v2) { this._weather2Events(w, t); }
      else if (prev && this.phase === 'RUNNING') {   // 天气变化：短提示（屏幕中央，一句话）
        if (!prev.rain && w.rain) { this._ev('rain_start', { rain: w.rain }); this._wxTellRain(); this._notice('weather', '开始下雨了！'); }
        else if (prev.rain && !w.rain) { this._ev('rain_stop', {}); this._notice('weather', '雨停了，走线会先干出来'); }
        if (prev.Wl >= 0.3 && w.Wl < 0.3) { this._ev('line_dry', {}); this._notice('weather', '走线变干了：干地胎的时机'); }
        if (prev.Wl < 0.35 && w.Wl >= 0.35) { this._ev('line_wet', {}); this._notice('weather', '积水上来了：干地胎开始滑水'); }
      }
    }

    /* impl-13 P2 雨前预警（spec.wx_tell；引擎缺省关）：玩家每次过线（含发车线）看一次预报；有雨在路上 → 快照 wxt.big（界面在屏幕中间偏上显示约 2 秒，按 n 去重）+ wx_warn 事件。
     *   布防：开局是干路面且没在下雨才布防；雨落到赛道（rain_start）→ 发一次“下雨了”并撤防；走线积水 < rearm_wl 且没雨 → 再布防。最后一圈不发。
     *   v1 阵雨（预报是确定的）：k = floor((第一滴雨的时刻 − 现在) / 你的圈时)；k ≤ 滑块 wx_warn_laps 就发；发过之后每次过线都发，直到雨落地（数字只减不增）。
     *   v2 赌天气：预报行里降雨概率 ≥ wx_warn_p 的第一圈 = k；提示过之后范围内最大概率 < cancel_p → 发一次“雨可能不来了”。 */
    _wxTellEmit(kind, text, extra) {
      this.wxBigN = (this.wxBigN || 0) + 1;
      this.wxBig = Object.assign({ n: this.wxBigN, k: this.k, kind, text }, extra || {});
      this._ev('wx_warn', Object.assign({ n: this.wxBigN, kind, text }, extra || {}));
    }
    _wxTellRain(z) {   // 雨落到赛道（任一区第一次有雨）
      if (!this.wxTell || !this.wxArmed) return;
      this.wxArmed = false; this.wxWarned = false; this.wxLastK = null;
      const lap = this.lapOf(this.player()) || 1; if (this.laps && lap >= this.laps) return;
      this._wxTellEmit('rain', '下雨了：' + (z != null ? (z + 1) + ' 区先湿，' : '') + (this.wxRamp ? '约一圈后该换半雨' : '随时可能该换半雨'), { lap, z: z != null ? z + 1 : null });
    }
    _wxTellStep(lap) {
      if (!this.wxTell || this.phase !== 'RUNNING' || !this.wxNow) return;
      const R = M2.WX13, pl = this.wxPlan, tn = this.tune, W = this.wxNow, S = this.wzS;
      const nW = Math.max(1, Math.round(tn.wx_warn_laps != null ? tn.wx_warn_laps : R.warn_laps)), pW = tn.wx_warn_p != null ? tn.wx_warn_p : R.warn_p;
      const raining = S ? S.some(z => z.rain > 0) : W.rain > 0;
      if (!this.wxArmed && !raining && W.Wl < R.rearm_wl) { this.wxArmed = true; this.wxWarned = false; this.wxLastK = null; }   // 路面干了 → 下一场雨再提示
      if (!this.wxArmed || raining || (this.laps && lap >= this.laps)) return;
      const t = this.raceTime(); let k = null, p = null, maxP = 0;
      if (pl.v2) {
        const rows = weatherForecast(pl, t, lap, nW + 1);
        for (let i = 0; i < rows.length; i++) { const q = rows[i].p_rain || 0; if (q > maxP) maxP = q; if (k == null && q >= pW) { k = i; p = q; } }
      } else {
        const lt = this.player().lapTimes, L0 = lt.length >= 2 ? (lt[lt.length - 1].t + lt[lt.length - 2].t) / 2 : (lt.length ? lt[lt.length - 1].t : M2.WEATHER.lap_nom_s);   // 你的圈时（前两圈的平均；发车线上用标称圈时）
        const wa = pl.zn ? (x => M2.wxz.fcMean(pl, x)) : (x => weatherAt(pl, x)), horizon = (nW + 1) * L0; let tr = null;
        for (let dt = 0; dt <= horizon; dt += 1) if (wa(t + dt).rain > 0) { tr = dt; break; }
        if (tr != null) { k = Math.floor(tr / L0); if (this.wxLastK != null) k = Math.min(k, Math.max(0, this.wxLastK - 1)); }
      }
      if (k != null && k <= nW) {
        this.wxWarned = true; this.wxLastK = k;
        const pct = p != null ? Math.min(99, Math.round(p * 20) * 5) : null, may = pl.v2 ? '可能下雨' + (pct != null ? ' ' + pct + '%' : '') : '下雨';
        this._wxTellEmit('warn', k === 0 ? '本圈' + (pl.v2 ? '' : '就要') + may : (k === 1 ? '下一圈' + may : k + ' 圈后' + may), { lap, k, p: p != null ? +p.toFixed(2) : null });
      } else if (pl.v2 && this.wxWarned && maxP < R.cancel_p) {
        this.wxWarned = false; this._wxTellEmit('cancel', '雨可能不来了', { lap, p: +maxP.toFixed(2) });
      }
    }
    _wxtSnap() { const tn = this.tune; return { big: this.wxBig ? Object.assign({}, this.wxBig) : null, armed: !!this.wxArmed, warned: !!this.wxWarned, ramp: this.wxRamp, tune: { wx_warn_laps: tn.wx_warn_laps, wx_warn_p: tn.wx_warn_p } }; }

    /* impl-12 P3 雨分 3 区：挂分区（赛前一次；滑块 wz_* 改了再挂一次，同一个种子从头重算）。重挂后事件状态重新记，不弹提示 */
    _wzAttach() { M2.wxz.attach(this.wxPlan, this.T, this.wxSeed, this.tune); this.wzLv = null; }
    /* 分区的天气事件：每个区的“有雨 / 没雨”（v2 带滞回）变化时 → 屏幕中央一句话（先下在 N 区 / 雨下到 N 区了 / N 区雨停了），走线干 / 湿提示按加权平均。
     *   开局就湿的比赛，开头那几秒各区雨依次到的提示不弹（路面本来就是湿的），事件照记。 */
    _wzEvents(S, w, t) {
      const X = M2.WEATHER2, Z = this.wxPlan.zn, v2 = !!this.wxPlan.v2, pv = this.wzLv;
      const lv = S.map((q, z) => (v2 ? M2.wx2.levelOf(q.R, pv ? pv[z] : 0, X.hyst) : (q.rain > 0 ? 1 : 0)));
      this.wzLv = lv;
      for (let z = 0; z < 3; z++) if (lv[z] > 0 && this.wzFirst[z] == null) this.wzFirst[z] = +t.toFixed(2);
      if (this.phase === 'RUNNING') { const n = M2.wxz.count(this.wxPlan, S); if (n > this.wzMax) this.wzMax = n; }
      if (!pv) { this.wxLine = w.Wl >= 0.35; return; }
      if (this.phase !== 'RUNNING') return;   // 倒计时里的变化不提示
      const quiet = Z.wetStart && t < Math.max(Z.d[0], Z.d[1], Z.d[2]) + 2;
      let on = pv.filter(x => x > 0).length;
      for (let z = 0; z < 3; z++) {
        if (pv[z] === 0 && lv[z] > 0) {
          this._ev('rain_zone', { z: z + 1, on: 1, n: on + 1, W: +w.W.toFixed(3), Wl: +w.Wl.toFixed(3) });
          if (on === 0) { this._ev('rain_start', { rain: S[z].rain }); this._wxTellRain(z); if (!quiet) this._notice('weather', '开始下雨了，先下在 ' + (z + 1) + ' 区'); }
          else if (!quiet) this._notice('weather', '雨下到 ' + (z + 1) + ' 区了');
          on++;
        } else if (pv[z] > 0 && lv[z] === 0) {
          on--; this._ev('rain_zone', { z: z + 1, on: 0, n: on, W: +w.W.toFixed(3), Wl: +w.Wl.toFixed(3) });
          if (on === 0) { this._ev('rain_stop', {}); this._notice('weather', '雨停了，路面还湿着，走线会先干'); }
          else this._notice('weather', (z + 1) + ' 区雨停了');
        }
      }
      if (this.wxLine && w.Wl < 0.28) { this.wxLine = false; this._ev('line_dry', {}); this._notice('weather', '走线变干了：干地胎的时机'); }
      else if (!this.wxLine && w.Wl >= 0.4) { this.wxLine = true; this._ev('line_wet', {}); this._notice('weather', '积水上来了：干地胎开始滑水'); }
      if (v2) {   // 每圈开始时记下预报（与 _weather2Events 同一套，预报换成各区加权平均）
        const lap = Math.max(1, this.lapOf(this.player()) || 1);
        if (lap !== this.wxLogLap) {
          this.wxLogLap = lap;
          this.wxLog.push({ lap, t, rows: M2.wxz.outlook(this.wxPlan, t, lap, X.review_laps, t).map(r => ({ lap: r.lap, t: r.t, t0: r.t0, t1: r.t1, p_rain: r.p_rain, p_med: r.p_med, p_heavy: r.p_heavy })) });
        }
      }
    }
    /* 快照里的分区字段（覆盖 weather.rain / R / lvl：玩家所在区的雨；W / Wl 仍是加权平均）：zones 三个区的积水与雨量，zb 两个切点，pz 玩家所在区，zn 这场会淋几个区 */
    _wxZSnap(P0) {
      const Z = this.wxPlan.zn, S = this.wzS, pz = P0 ? M2.wxz.zoneOf(Z, P0.s || 0) : 0;
      const o = { zones: S ? S.map(x => ({ W: x.W, Wl: x.Wl, rain: x.rain })) : null, zb: Z.b.slice(), pz, zn: Z.ncov, zc: M2.wxz.covP(this.wxPlan) };   // zc：预报里“会扩到 1 / 2 / 3 个区”的概率
      if (S) { o.rain = S[pz].rain; if (this.wxPlan.v2) { o.R = S[pz].R; o.lvl = this.wzLv ? this.wzLv[pz] : 0; } }
      return o;
    }
    _wzSum() {
      const Z = this.wxPlan.zn, r3 = x => +x.toFixed(3);
      return { b: Z.b.map(r3), order: Z.ord.map(z => z + 1), d: Z.d.map(r3), cov: Z.cov.slice(), ncov: Z.ncov, wet_start: Z.wetStart, peak: Z.peak == null ? null : r3(Z.peak),
        first: this.wzFirst.slice(), max_wet: this.wzMax, tune: { wz_gap: this.tune.wz_gap, wz_rise: this.tune.wz_rise, wz_spread: this.tune.wz_spread }, tunes: this.tunes.filter(x => x.key.indexOf('wz_') === 0).map(x => Object.assign({}, x)) };
    }

    /* impl-10 赌天气：雨强档变化（带滞回）、干线 / 湿线提示、每圈开始时记下预报（赛后与实际对照） */
    _weather2Events(w, t) {
      const X = M2.WEATHER2, W2 = M2.wx2;
      if (this.wxLvl == null) { this.wxLvl = W2.levelOf(w.R, 0, 0); this.wxLine = w.Wl >= 0.35; }
      if (this.phase !== 'RUNNING') { this.wxLvl = W2.levelOf(w.R, this.wxLvl, X.hyst); return; }   // 倒计时里的变化不提示
      const lv = W2.levelOf(w.R, this.wxLvl, X.hyst);
      if (lv !== this.wxLvl) {
        const from = this.wxLvl; this.wxLvl = lv;
        this._ev('rain_level', { from, to: lv, R: +w.R.toFixed(3), W: +w.W.toFixed(3), Wl: +w.Wl.toFixed(3) });
        if (from === 0 && lv > 0) this._wxTellRain();   // impl-13 P2
        this._notice('weather', lv === 0 ? '雨停了，路面还湿着，走线会先干' : (lv > from ? ['', '下起小雨了', '雨变大了：中雨', '大雨！水雾遮眼，抓地骤减'][lv] : ['', '雨变小了：小雨', '雨减弱：中雨', ''][lv]));
      }
      if (this.wxLine && w.Wl < 0.28) { this.wxLine = false; this._ev('line_dry', {}); this._notice('weather', '走线变干了：干地胎的时机'); }
      else if (!this.wxLine && w.Wl >= 0.4) { this.wxLine = true; this._ev('line_wet', {}); this._notice('weather', '积水上来了：干地胎开始滑水'); }
      const lap = Math.max(1, this.lapOf(this.player()) || 1);
      if (lap !== this.wxLogLap) {
        this.wxLogLap = lap;
        this.wxLog.push({ lap, t, rows: W2.outlook(this.wxPlan, t, lap, M2.WEATHER2.review_laps, t).map(r => ({ lap: r.lap, t: r.t, t0: r.t0, t1: r.t1, p_rain: r.p_rain, p_med: r.p_med, p_heavy: r.p_heavy })) });
      }
    }
    /* impl-10 赛后对照：每圈开始时对本圈 / 下一圈 / 下下圈的预报，与实际对照。实际值每次由天气计划重算（确定）。
     * 只收玩家真正跑到的圈（有这一圈的开始记录，且不超过比赛圈数）；这一圈的真实时间窗 = 玩家进这一圈 → 进下一圈（没跑完则到比赛结束，partial）。
     * 预报的概率针对“按名义圈长估的那一圈中间那一刻”（r.t），所以 at_level 取那一刻的实际雨强档；mean / peak 是玩家实际跑这一圈期间的平均与峰值。 */
    _forecastReview() {
      const W2 = M2.wx2, out = [], log = this.wxLog, tNow = this.kGo != null ? this.raceTime() : this.t;
      const Rat = t => (this.wxz ? M2.wxz.mean(this.wxPlan, t) : W2.at(this.wxPlan, t)).R;   // impl-12 P3：分区时实际 = 各区加权平均
      const P0 = this.player(), fin = (P0 && P0.finished && this.mode.ai && P0.finishT != null) ? P0.finishT : null;   // 玩家已冲线：比赛时间里的冲线时刻
      const win = lap => {
        if (this.laps != null && lap > this.laps) return null;
        const e = log.find(x => x.lap === lap); if (!e) return null;
        const nx = log.find(x => x.lap === lap + 1);
        // 玩家冲线的那一刻比赛可能就结束了（他是最后一个冲线），这时 wxLog 里还没有“下一圈”的记录：
        // 最后一圈跑完了，不能因此标“没跑完”；时间窗收在他的冲线时刻。
        if (!nx && fin != null && this.laps != null && lap === this.laps) return { a: e.t, b: fin, partial: false };
        const b = nx ? nx.t : tNow;
        if (!nx && b - e.t < 3) return null;   // 刚进这一圈就结束（不到 3 秒）：等于没跑这一圈，不列
        return { a: e.t, b, partial: !nx };
      };
      for (const e of log) e.rows.forEach((r, j) => {
        const w = win(r.lap); if (!w) return;
        let s = 0, pk = 0; for (let i = 0; i < 9; i++) { const x = Rat(w.a + (w.b - w.a) * i / 8); s += x; pk = Math.max(pk, x); }
        const mean = s / 9, atR = Rat(r.t);
        out.push({ made_lap: e.lap, lap: r.lap, lead_laps: j, p_rain: +r.p_rain.toFixed(3), p_med: +r.p_med.toFixed(3), p_heavy: +r.p_heavy.toFixed(3),
          t_mid: +r.t.toFixed(1), at_R: +atR.toFixed(3), at_level: W2.levelOf(atR, 0, 0), t0: +w.a.toFixed(1), t1: +w.b.toFixed(1), partial: w.partial,
          mean_R: +mean.toFixed(3), peak_R: +pk.toFixed(3), level: W2.levelOf(mean, 0, 0), peak_level: W2.levelOf(pk, 0, 0) });
      });
      return out;
    }
    /* impl-10 护航（规则见 config.js ASSIST2）：预测 esc_tau 秒后的两车位置，朝即将贴上的那一侧的转向请求不生效。不替你转向、不替你刹车。 */
    _escort(c, r) {
      const A = M2.ASSIST2; if (c.v < A.esc_vmin) return r;
      const hx = Math.cos(c.th), hy = Math.sin(c.th), b = bodyCenter(c), tau = A.esc_tau, pcx = b[0] + hx * c.v * tau, pcy = b[1] + hy * c.v * tau;
      for (const o of this.cars) {
        if (o === c || o.pit || o.crash) continue;
        const q = bodyCenter(o), dx = q[0] + Math.cos(o.th) * o.v * tau - pcx, dy = q[1] + Math.sin(o.th) * o.v * tau - pcy, lo = dx * hx + dy * hy, la = -dx * hy + dy * hx;
        if (Math.abs(lo) > A.esc_len || Math.abs(la) > CAR.width + A.esc_gap || Math.sign(la) !== r) continue;
        const away = -r * c.v * Math.sin(M2.geomUtil.wrapPi(c.th - o.th));
        if (away > M2.ASSIST.side_vlat) continue;
        if (this.k - this.escLogK > 30) { this.escortN += 1; this._ev('assist_escort', { other: o.id, la, lo }); }
        this.escLogK = this.k; this.escLastK = this.k;
        return 0;
      }
      return r;
    }
    /* impl-10 稳车（规则见 config.js ASSIST2）：车尾滑移角大到快打转、还在继续增大、你没有在反打 → save_s 秒内自动反打 + 收油（同一套物理的反打，不是直接改滑移角）。有次数与冷却。 */
    _saveStep(c, t0, dt) {
      const A = M2.ASSIST2, ctrl = c.ctrl;
      c.saveE = Math.min(A.save_max, (c.saveE == null ? A.save_max : c.saveE) + dt / A.save_regen_s);
      const b = c.beta || 0, ab = Math.abs(b), grow = ab > Math.abs(c.saveB0 || 0) + 1e-4; c.saveB0 = b;
      const apply = () => { const dm = c.P.delta_max_rad; ctrl.r = c.saveDir; ctrl.sa = { cap: dm * A.save_cap, rin: dm / A.save_tin, rout: dm / A.save_tout }; if (ctrl.pedal === 'throttle') ctrl.pedal = 'coast'; };   // 限幅反打：舵角只到极限的 save_cap 倍（不是满舵），所以救车不会甩到另一边
      if (c.saveT1 != null) { if (t0 < c.saveT1 && ab > A.save_done && !c.spin) { apply(); return; } c.saveT1 = null; }
      if (c.spin || ab < A.save_beta || !grow || c.v < 6 || c.saveE < 1 || t0 < (c.saveCoolT || 0) || ctrl.r * b < 0) return;
      c.saveE -= 1; c.saveT1 = t0 + A.save_s; c.saveDir = -Math.sign(b); c.saveCoolT = t0 + A.save_cool_s;
      this.saveN += 1; this.saveK = this.k; this._ev('save', { beta: +b.toFixed(3), v: +c.v.toFixed(2), left: +c.saveE.toFixed(2) });
      if (this.catchW) this.catchW.by = 'assist'; else this.catchW = { t: t0, by: 'assist', peak: ab };
      apply();
    }
    /* impl-10 网格点：救回来了（|β| 到过 catch_beta、catch_s 秒内回到 catch_back 以内、没打转）与险过（并排越过的那一刻，净横距 < nm_gap，没有接触） */
    _h10Step() {
      const A = M2.ASSIST2, P0 = this.player();
      if (!P0.pit && !P0.crash) {
        const ab = Math.abs(P0.beta || 0), w = this.catchW;
        if (!w) { if (ab >= A.catch_beta && !P0.spin) this.catchW = { t: this.t, by: this.pilot === 'driver' ? 'driver' : 'player', peak: ab }; }
        else {
          w.peak = Math.max(w.peak, ab);
          if (P0.spin) this.catchW = null;
          else if (ab < A.catch_back) {
            this.catchN += 1; this.catchK = this.k; this.lastCatch = { k: this.k, by: w.by, peak: w.peak };
            this._ev('catch', { by: w.by, peak: +w.peak.toFixed(3), s: +(this.t - w.t).toFixed(2) });
            this._notice('catch', (w.by === 'assist' ? '稳车！' : '') + '救回来了！'); this.catchW = null;
          } else if (this.t - w.t > A.catch_s) this.catchW = null;
        }
      }
      if (P0.pit || P0.crash || P0.finished || P0.v < A.nm_vmin) return;
      const hx = Math.cos(P0.th), hy = Math.sin(P0.th), b = bodyCenter(P0);
      if (P0.contactK >= this.k - 1) { this.nmCombo = 0; this.nmLastT = -1e9; }
      this.cars.forEach((o, j) => {
        if (o === P0 || o.pit || o.crash || o.finished) return;
        const q = bodyCenter(o), dx = q[0] - b[0], dy = q[1] - b[1], lo = dx * hx + dy * hy, la = -dx * hy + dy * hx, st = this.nmS[o.id] || (this.nmS[o.id] = { lo, t: -1e9 });
        const cross = st.lo * lo < 0 && Math.abs(lo) < A.nm_len && Math.abs(st.lo) < A.nm_len;
        st.lo = lo;
        if (!cross || o.v < 3 || Math.abs(P0.v - o.v) < A.nm_vclose) return;   // 真正的超车 / 被超（并排同速漂过不算）
        const net = Math.abs(la) - CAR.width, lastTouch = this.contactTouchK['0_' + j];
        if (net >= A.nm_gap || net < 0 || (lastTouch != null && (this.k - lastTouch) * H < 0.8) || this.t - st.t < A.nm_gap_s) return;
        st.t = this.t;
        this.nmCombo = this.t - this.nmLastT <= A.nm_combo_s ? this.nmCombo + 1 : 1; this.nmLastT = this.t; this.nmBest = Math.max(this.nmBest, this.nmCombo);
        this.nmN += 1; this.nmK = this.k;
        this._ev('near_miss', { other: o.id, gap: +net.toFixed(3), combo: this.nmCombo, v: +P0.v.toFixed(2) });
        this._notice('nearmiss', '险过！' + (this.nmCombo > 1 ? ' ×' + this.nmCombo : ''), { car: o.id });
        if (this.battle && o.cfg.model === 'G1') o.press = Math.min(1, (o.press || 0) + A.nm_press * (1 + 0.5 * (this.nmCombo - 1)));   // 贴着对手过去：对手压迫值上涨
      });
    }

    /* impl-7 近身缓冲（规则见 config.js CONTACT2 cushion_*）：后车车头离前车车尾 < cushion_d、横向重叠、正在接近 → 附加减速度，刚好在碰上前把接近速度消掉。 */
    _cushion() {
      const C2 = M2.CONTACT2, L = CAR.length;
      for (const a of this.cars) {
        if (a.pit || a.crash || a.v < 1 || a.cfg.model !== 'G1') continue;
        const hx = Math.cos(a.th), hy = Math.sin(a.th), ca = bodyCenter(a);
        let need = 0, vT = 0, who = null;
        for (const b of this.cars) {
          if (b === a || b.pit) continue;
          const cb = bodyCenter(b), dx = cb[0] - ca[0], dy = cb[1] - ca[1], along = dx * hx + dy * hy;
          const duel = this.q11 && this.q11.active;
          const activeGuard = duel && !(duel.q17 && duel.q17.phase === 'approach') && (a.isPlayer || b.isPlayer);
          const lateral = activeGuard ? Math.max(C2.cushion_lat,CAR.width+.08) : C2.cushion_lat;
          if (along <= 0 || Math.abs(-dx * hy + dy * hx) > lateral) continue;
          const gap = along - L; if (gap > (activeGuard ? Math.max(C2.cushion_d,1.8) : C2.cushion_d) || gap < -0.3) continue;
          const vb = b.crash ? 0 : b.v * (hx * Math.cos(b.th) + hy * Math.sin(b.th)), vc = a.v - vb;
          if (vc <= 0.2) continue;
          let amax = C2.cushion_amax;
          // Q18 R8.5 (only with spec.q18_r8): a car that is itself moving sideways into this car's path (a block, |latV|
          // > 0.6 m/s) is a door being shut, not a car stopped ahead. The car behind then brakes with its own tyre (mu*g of
          // its current grip), not the 14 m/s^2 safety wall; plain rear-end cushions are unchanged.
          if (this.q18R8Cushion) {
            const off = -dx * hy + dy * hx, lv = b.latV || 0;   // off > 0: b is to the left of a's axis; lv > 0: b moving left
            if (Math.abs(lv) > this.q18R8Cushion.latV && (Math.abs(off) < 0.1 || Math.sign(lv) === -Math.sign(off))) amax = Math.min(amax, this.q18R8Cushion.mu(a));
          }
          const dec = Math.min(amax, vc * vc / (2 * Math.max(0.05, gap)));
          if (dec > need) { need = dec; vT = Math.max(0, vb); who = b; }
        }
        if (need > 0) {
          a.v = Math.max(vT, a.v - need * H);
          const key = a.id + '>' + who.id, last = this.cushionLogK[key];
          if (last == null || (this.k - last) * H >= C2.cushion_log_s) { this.cushionLogK[key] = this.k; this.cushions += 1; a.cushions = (a.cushions || 0) + 1; this._ev('cushion', { car: a.id, ahead: who.id, dec: need }); }
        }
      }
    }

    /* 车身中心在中心线上的最近点（弧长 s、横向偏移 lat，左为正）与“比赛距离”dist。
     * dist = 已完成圈数×圈长 + 起终点线到上一道已过门的距离 + 上一道门之后前进的距离（不超过到下一道门的距离）。
     * 没按顺序过门的车，dist 不会越过下一道门，所以抄近道不会被算作领先。尚未过起终点线时为负数。 */
    _updTrack(c) {
      const T = this.T, bc = bodyCenter(c), n = T.nearest(bc[0], bc[1]);
      c.s = n.s; c.lat = n.lat;
      if (!T.closed) { c.dist = n.s; return; }
      const nG = T.gates.length, sf = T.gates[0].s;
      if (c.passes === 0) { const f = T.fwd(c.s, sf); c.dist = f > T.TOTAL / 2 ? 0 : -f; return; }
      const li = Math.floor((c.passes - 1) / nG), gi = (c.passes - 1) % nG;
      const prevS = T.gates[gi].s, nextS = T.gates[c.passes % nG].s, D = T.fwd(prevS, nextS) || T.TOTAL;
      let d = T.fwd(prevS, c.s);
      if (d > D) d = (d - D > T.TOTAL - d) ? 0 : D;
      c.dist = li * T.TOTAL + T.fwd(sf, prevS) + d;
    }

    /* 尾流强度（规则见 config.js DRAFT）。每个网格点为每辆车计算，下一步的阻力使用。玩家与 AI 相同。 */
    _drafts() {
      const D = M2.DRAFT, BT = M2.BATTLE, bat = this.battle;
      const aeroOf = x => (x.cfg.parts && x.cfg.parts.aero) || 'A0', edge = (x, lo, hi) => Math.max(0, Math.min(1, (x - lo) / 0.3, (hi - x) / 0.3));
      for (const c of this.cars) {
        let best = 0, bo = null, sd = 0;
        if (c.cfg.model === 'G1' && this.cars.length > 1 && !c.pit && !c.crash) {
          const b = bodyCenter(c), hx = Math.cos(c.th), hy = Math.sin(c.th), rg = c.P.draft_range || 1, dFull = D.d_full * rg, dMax = D.d_max * rg * (this.packK ? this.packK.d_max_k : 1);
          for (const o of this.cars) {
            if (o === c || o.v < D.lead_v_min || o.pit || o.crash) continue;
            const q = bodyCenter(o), dx = q[0] - b[0], dy = q[1] - b[1];
            const d = dx * hx + dy * hy, lat = Math.abs(-dx * hy + dy * hx);
            // impl-9 侧向尾流：o 的车身在我后半车身旁边（同向）→ 我被“抽走”一部分气流
            if (bat && c.v >= D.lead_v_min && d >= BT.sd_lo[0] && d <= BT.sd_lo[1] && lat >= BT.sd_lat[0] && lat <= BT.sd_lat[1] && hx * Math.cos(o.th) + hy * Math.sin(o.th) >= D.heading_cos) sd = Math.max(sd, edge(d, BT.sd_lo[0], BT.sd_lo[1]) * edge(lat, BT.sd_lat[0], BT.sd_lat[1]));
            if (d < D.d_min || d > dMax || lat >= D.lat_max) continue;
            if (hx * Math.cos(o.th) + hy * Math.sin(o.th) < D.heading_cos) continue;
            const fl = d <= dFull ? 1 : (dMax - d) / (dMax - dFull), fw = lat <= D.lat_full ? 1 : (D.lat_max - lat) / (D.lat_max - D.lat_full);
            if (fl * fw > best) { best = fl * fw; bo = o; }
          }
        }
        c.draft = best;
        if (bat) {   // impl-9：脏空气 = 尾流强度 × 前车的尾流特性 × 我的敏感度 × 离地高度的敏感度
          c.dirty = bo ? (this.packK ? this.packK.dirty_k : 1) * (this.spec.q18_r9 === true && M2.Q18R9 && !c.isPlayer && !bo.isPlayer ? M2.Q18R9.aiDirtyK : 1) * Math.min(1, best * (BT.wake[aeroOf(bo)] || 1) * (BT.dsens[aeroOf(c)] || 1) * (M2.RIDE[c.ride || 'mid'] || M2.RIDE.mid).dsens) : 0;
          c.sdr = sd;
        }
      }
      if (this.q11 && this.q11.r7) M2.q18R7.air(this);   // Q18 R7 三区气流（缺省不走）
    }

    /* 车与车接触（规则见 config.js CONTACT 与 CONTACT2）。按车辆序号 (i < j) 逐对处理，重复 iterations 遍。返回 true 表示本次驾驶因数值异常结束。
     * impl-7：位置推开不变；速度按刚碰上时的接近速度分级（轻擦 / 中等 / 重撞），每对车每个 tick 只分级一次。 */
    _contacts() {
      const C = M2.CONTACT, C2 = M2.CONTACT2, DM = M2.DAMAGE, cars = this.cars, n = cars.length, R2 = 2 * C.radius;
      let before = null, touched = null;
      for (let it = 0; it < C.iterations; it++) for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const a = cars[i], b = cars[j];
        if (a.pit || b.pit || a.crash || b.crash) continue;   // 维修道里的车与赛道上的车隔着维修墙；impl-7：事故中的车不参与接触（不会连环相撞）
        if (Math.abs(a.x - b.x) > CAR.length + R2 || Math.abs(a.y - b.y) > CAR.length + R2) continue;
        const ca = Math.cos(a.th), sa = Math.sin(a.th), cb = Math.cos(b.th), sb = Math.sin(b.th);
        let pen = 0, nx = 0, ny = 0, cu = 0.5, cw = 0.5;
        for (const u of C.circle_x) for (const w of C.circle_x) {
          const dx = (b.x + w * cb) - (a.x + u * ca), dy = (b.y + w * sb) - (a.y + u * sa), d = Math.hypot(dx, dy);
          if (R2 - d > pen) { pen = R2 - d; cu = u; cw = w; if (d > 1e-9) { nx = dx / d; ny = dy / d; } else { nx = ca; ny = sa; } }
        }
        if (pen <= 0) continue;
        if (!before) { before = cars.map(bodyCenter); touched = new Array(n).fill(false); }
        // 1) 位置：沿接触法线退开穿入深度（只改位置，不改朝向）。impl-5：按 armor（重型摆臂 < 1）分摊，越“硬”的车被推开得越少；默认各一半
        const wa = a.P.armor != null ? a.P.armor : 1, wb = b.P.armor != null ? b.P.armor : 1, sa_ = wa / (wa + wb), sb_ = wb / (wa + wb);
        a.x -= nx * pen * sa_; a.y -= ny * pen * sa_; b.x += nx * pen * sb_; b.y += ny * pen * sb_;
        touched[i] = touched[j] = true; a.contactK = b.contactK = this.k;
        // 2) 速度：只在两车相互接近时处理
        const va0 = a.v, vb0 = b.v;
        if (this.q11) M2.q11Duel.contact(this,a,b,null);
        const closing = (a.v * ca - b.v * cb) * nx + (a.v * sa - b.v * sb) * ny;
        const key = i + '_' + j, prevK = this.contactTouchK[key], fresh = prevK == null || prevK < this.k - 1, once = this.contactTierK[key] !== this.k;
        let type = 'touch', tier = null;
        const lateralOf = (x, y) => { const dx = y.x - x.x, dy = y.y - x.y; return -dx * Math.sin(x.th) + dy * Math.cos(x.th); };   // y 在 x 的左边为正
        // impl-7 起步保护期（车群保护开启时）：起步纪律期内涉及玩家的接触最多算轻擦——不受损、不打转、不翻车（参考 F1 排位赛开局“幽灵化”的好评，但不穿车）
        const protect = this.assist.side && (a.isPlayer || b.isPlayer) && this.calm();
        const cap12 = this.r11 && this.r11.r12 && M2.Q18R12 && M2.Q18R12.contactCap === 'mid';   // Q18 R12.1: wheel-to-wheel racing without wrecks (heavy -> mid for everyone)
        const capTier = t => (protect && (t === 'mid' || t === 'heavy') ? 'light' : (cap12 && t === 'heavy' ? 'mid' : t));
        if (closing > 0 && once) {
          this.contactTierK[key] = this.k;
          const fa = ca * nx + sa * ny, fb = -(cb * nx + sb * ny), same = ca * cb + sa * sb;
          if (fa >= C.front_cos || fb >= C.front_cos) {
            type = 'rear';
            tier = capTier(!fresh ? 'light' : (closing >= C2.heavy_v ? 'heavy' : (closing >= C2.light_v ? 'mid' : 'light')));
            const rear = (x, y) => {   // x 用车头撞 y（追尾）；along = y 的速度沿 x 车头方向的分量
              const along = Math.max(0, y.v * same);
              if (tier === 'heavy') {   // impl-7 重撞——谁撞人谁翻车：撞人的车腾空翻滚（事故、前翼报废）；被撞的车车尾被狠狠撞歪、掉一截速度，但不出局
                const lat = lateralOf(y, x), k = C2.kick_heavy * (lat >= 0 ? 1 : -1);
                if (y.cfg.model === 'G1' && !y.spin) y.beta = (y.beta || 0) + k;
                y.v = y.v * C2.victim_keep;
                x.v = Math.max(0, Math.min(along * C2.victim_keep, x.v * C2.hitter_keep)); if(!(M2.q18Inputs&&M2.q18Inputs.on(this,'damage')))x.dmgA = 1;
                this._crash(x, { why: 'contact', hit: y.id, flip: closing >= C2.flip_v, side: lat > 0 ? 1 : -1, ys: lat > 0 ? -1 : 1 });
              } else if (tier === 'mid') {   // 中等：后车降到前车速度以下、前翼受损；前车车尾被撞歪（能反打收回）
                x.v = Math.min(x.v, C2.rear_keep_mid * along);
                {const damage=Math.min(1,(x.dmgA||0)+DM.aero_hit*(closing-C2.light_v)/(C2.heavy_v-C2.light_v));if(M2.q18Inputs&&M2.q18Inputs.on(this,'damage'))M2.q18Inputs.damage(this,x,damage);else x.dmgA=damage;}
                const lat = lateralOf(y, x), k = C2.kick_mid * (lat >= 0 ? 1 : -1) * (0.4 + 0.6 * Math.min(1, Math.abs(lat) / 0.4));
                if (y.cfg.model === 'G1' && !y.spin) y.beta = (y.beta || 0) + k;
              } else x.v = Math.min(x.v, along);   // 轻擦：后车降到前车速度，不把前车往前顶
            };
            if (fa >= C.front_cos) rear(a, b);
            if (fb >= C.front_cos && !b.crash && !a.crash) rear(b, a);
          } else {
            type = 'side';
            // 刚碰上：两车一共损失 loss × 接近速度（轻擦 side_loss_light，中等 side_loss），按各自“车头朝向对方的程度 × armor”分摊；持续挤靠：按 side_scrub_light 减速
            // impl-5 armor（重型摆臂 < 1）：自己那一份只承担 armor 倍，其余 (1 − armor) 转给对方（再乘对方的 armor）。
            const pa0 = Math.max(0, fa), pb0 = Math.max(0, fb), ps = pa0 + pb0;
            tier = !fresh ? 'scrub' : capTier(closing >= C2.tbone_v ? 'heavy' : (closing >= C2.light_v ? 'mid' : 'light'));
            const hit = pa0 >= pb0 ? a : b, vic = hit === a ? b : a;
            // Q18 R11 wheel-to-wheel rubbing damper: parallel side contact at |dv| < 5 m/s keeps the cars pointing straight (yaw kick x0.15), costs 0.3..0.5 m/s
            const rub11 = tier !== 'heavy' && fresh && this.r11 && M2.q18R11.rub(this, a, b, closing, pen);
            if (rub11) { type = 'rub'; if (tier === 'mid' && vic.cfg.model === 'G1' && !vic.spin) { const lat = lateralOf(vic, hit), xr = (vic === b ? cw : cu) - CAR.body_center[0]; vic.beta = (vic.beta || 0) + C2.kick_side * M2.Q18R11.rubYawK * (lat >= 0 ? 1 : -1) * (xr < 0 ? 1 : -1); } }
            else if (tier === 'heavy') {   // impl-7 T 字重撞——谁撞人谁翻车：车头撞上去的车事故；被撞的车被撞歪、损失 side_loss × 接近速度
              hit.v = Math.max(0, hit.v * C2.hitter_keep); if(!(M2.q18Inputs&&M2.q18Inputs.on(this,'damage')))hit.dmgA = 1;
              const lat = lateralOf(vic, hit), xr = (vic === b ? cw : cu) - CAR.body_center[0];
              vic.v = Math.max(0, vic.v - C.side_loss * closing * 0.5);
              if (vic.cfg.model === 'G1' && !vic.spin) vic.beta = (vic.beta || 0) + C2.kick_heavy * (lat >= 0 ? 1 : -1) * (xr < 0 ? 1 : -1);
              this._crash(hit, { why: 'contact', hit: vic.id, flip: closing >= C2.flip_v, side: lat > 0 ? 1 : -1, ys: lat > 0 ? 1 : -1 });
            } else if (ps > 0) {
              const ra = pa0 / ps, rb = pb0 / ps, qa = ra * wa + rb * (1 - wb) * wa, qb = rb * wb + ra * (1 - wa) * wb;
              const loss = tier === 'mid' ? C.side_loss : C2.side_loss_light;
              a.v = Math.max(0, a.v - (fresh ? loss * closing * qa : C2.side_scrub_light * ps * qa * H));
              b.v = Math.max(0, b.v - (fresh ? loss * closing * qb : C2.side_scrub_light * ps * qb * H));
              // 擦开：车头朝向对方的车往平行方向偏一点（刚碰上一次性 glance，持续挤靠按 glance_rate），两车自然分开，不再顶着挤
              for (const [x, y, px] of [[a, b, pa0], [b, a, pb0]]) {
                if (px < 0.02) continue;
                const dth = M2.geomUtil.wrapPi(y.th - x.th); if (Math.abs(dth) > Math.PI / 2) continue;
                const turn = fresh ? Math.min(Math.abs(dth) * C2.glance, C2.glance_max) : Math.min(Math.abs(dth), C2.glance_rate * H);
                x.th += Math.sign(dth) * turn;
              }
              if (tier === 'mid') {   // 中等侧碰：被撞的车车尾/车头被撞歪，撞人的车前翼小伤
                const lat = lateralOf(vic, hit), xr = (vic === b ? cw : cu) - CAR.body_center[0];
                if (vic.cfg.model === 'G1' && !vic.spin) vic.beta = (vic.beta || 0) + C2.kick_side * (lat >= 0 ? 1 : -1) * (xr < 0 ? 1 : -1);
                {const damage=Math.min(1,(hit.dmgA||0)+DM.aero_hit*.5*(closing-C2.light_v)/(C2.tbone_v-C2.light_v));if(M2.q18Inputs&&M2.q18Inputs.on(this,'damage'))M2.q18Inputs.damage(this,hit,damage);else hit.dmgA=damage;}
              }
            }
          }
          if (tier === 'light' || tier === 'mid' || tier === 'heavy') { a.tiers[tier] += 1; b.tiers[tier] += 1; }
          if (this.battle && (tier === 'mid' || tier === 'heavy') && a.isPlayer !== b.isPlayer) this._grudge(a.isPlayer ? b : a, tier);   // impl-9 宿敌
        }
        if (this.q11 && tier) M2.q11Duel.contact(this,a,b,tier);
        const last = this.contactLogK[key];
        this.contactTouchK[key] = this.k;
        if (last == null || this.k - last >= C.log_gap_ticks || tier === 'mid' || tier === 'heavy') {
          this.contactLogK[key] = this.k; a.contacts += 1; b.contacts += 1;
          this._ev('contact', { a: a.id, b: b.id, kind: type, tier, closing, pen, v_a: [va0, a.v], v_b: [vb0, b.v] });
        }
      }
      if (!touched) return false;
      for (let i = 0; i < n; i++) {
        if (!touched[i]) continue;
        const c = cars[i];
        if (![c.x, c.y, c.v].every(Number.isFinite)) { this._endRun('anomaly_numeric', { car: c.id, where: 'contact' }); return true; }
        setSurface(this.T, c);
        const wasOff = c.offroad; c.offroad = c.out === 4;
        if (c.offroad !== wasOff) this._ev(c.offroad ? 'offroad_start' : 'offroad_end', { car: c.id });
        this._gates(c, before[i], bodyCenter(c), this.t, 0);   // 被推开的位移也要检查过门
      }
      return false;
    }

    /* 超车判定（规则见 config.js OVERTAKE）。order[i_j] = +1 表示 i 在 j 前。新的领先量超过 margin 才翻转（防止并排时来回计数）。 */
    _overtakes() {
      const O = M2.OVERTAKE, cars = this.cars;
      for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) {
        const a = cars[i], b = cars[j], key = i + '_' + j;
        if (a.finished || b.finished) continue;
        const d = a.dist - b.dist, st = this.order[key];
        // 进攻开始的分区：落后的车第一次追到 attack_gap 以内时记下它所在的分区；差距回到 attack_reset 以上作废
        const gapAbs = Math.abs(d), chaser = (st > 0) === (d >= 0) ? (st > 0 ? b : a) : null;
        if (gapAbs > O.attack_reset) this.attack[key] = null;
        else if (chaser && gapAbs <= O.attack_gap && !this.attack[key]) { const zc = this.T.zoneAt(chaser.s); this.attack[key] = { car: chaser.id, zone: zc.type, zone_name: zc.name, k: this.k }; }
        let np = null;
        if (st < 0 && d > O.margin) np = 1; else if (st > 0 && d < -O.margin) np = -1;
        if (np == null) continue;
        this.order[key] = np;
        const passer = np > 0 ? a : b, passed = np > 0 ? b : a;
        const recK = O.recovery_window_s / H, offK = O.offroad_window_s / H;
        const pitK = M2.PIT.overtake_window_s / H;
        const kind = this.sc ? 'sc'   // impl-7：安全车期间（含重新起跑前）的换位不算超车
          : (a.pit || b.pit || this.k - a.lastPitK <= pitK || this.k - b.lastPitK <= pitK) ? 'pit'
          : (a.crash || b.crash || this.k - a.lastRecoverK <= recK || this.k - b.lastRecoverK <= recK) ? 'recovery'
          : ((this.k - a.lastOffK <= offK || this.k - b.lastOffK <= offK) ? 'other_offroad' : 'on_track');
        const z = this.T.zoneAt(passer.s), at = this.attack[key] && this.attack[key].car === passer.id ? this.attack[key] : null;
        const zb = at ? at.zone : z.type, zbn = at ? at.zone_name : z.name;
        this.attack[key] = null;
        this.overtakes.push({ k: this.k, t: this.t, a: passer.id, b: passed.id, s: passer.s, zone: z.type, zone_name: z.name, zone_begin: zb, zone_begin_name: zbn, kind });
        this._ev('overtake', { a: passer.id, b: passed.id, s: passer.s, zone: z.type, zone_name: z.name, zone_begin: zb, zone_begin_name: zbn, kind });
        if (kind === 'on_track' && (passer.isPlayer || passed.isPlayer)) {
          const o = passer.isPlayer ? passed : passer;
          this.lastOvertake = { k: this.k, type: passer.isPlayer ? 'made' : 'lost', other: o.id, other_name: o.name, zone: z.type, zone_name: z.name, zone_begin: zb, zone_begin_name: zbn };
        }
      }
    }

    raceTime() { return this.kGo == null ? null : Math.max(0, this.t - this.kGo * H); }
    /* impl-7 起步纪律期：短赛起步后 PACK.calm_s 秒内（AI 不主动变线超车、跟车更远、不防守） */
    calm() { return !!this.mode.ai && this.kGo != null && this.raceTime() < M2.PACK.calm_s; }
    timerStart() { return this.mode.ai ? this.kGo * H : this.tW; }

    /* M2 门规则：按顺序通过下一道门 = pass；反向越过上一道已通过的门 = revoke（撤销，沿用 M1）；其他越线只记录，无效果。 */
    _gates(c, bc0, bc1, t0, dt) {
      const T = this.T, nG = T.gates.length;
      for (const g of T.gates) {
        const x = T.gateCrossing(g, bc0[0], bc0[1], bc1[0], bc1[1]);
        if (!x) continue;
        const tc = t0 + x.u * dt;
        const expect = c.passes % nG, last = (c.passes - 1 + nG) % nG;
        if (x.ambiguous) { this._ev('gate_ambiguous', { car: c.id, gate: g.id }); continue; }
        if (x.dir === 1 && g.idx === expect && !c.finished) {
          c.passes += 1; c.lastPassK = this.k;
          if (c.lastGateT != null) c.curSectors.push(tc - c.lastGateT);   // 分段用时：相邻两道门之间
          c.lastGateT = tc;
          if (T.closed && g.idx === 0) { if (c.passes > 1 && c.curSectors.length === nG) c.sectors.push(c.curSectors); c.curSectors = []; }
          if (c.isPlayer || this.recording) this._ev('gate', { car: c.id, gate: g.id, action: 'pass', t_cross: tc, passes: c.passes });
          if (T.closed && g.idx === 0) {
            const start = this.timerStart();
            if (c.passes > 1 && c.lapStartT != null) {
              const lt = tc - c.lapStartT;
              c.lapTimes.push(Object.assign({ t: lt, assisted: c.curLapAssisted, tyre: c.tyre, wear: c.wear, sc: c.curLapSC, pit: c.curLapPit }, this.wet && c.wkN ? { wk: c.wkSum / c.wkN, wl: c.wlSum / c.wkN } : {}));
              this._ev('lap', { car: c.id, lap: c.lapTimes.length, time: lt, assisted: c.curLapAssisted, tyre: c.tyre, wear: c.wear, sc: c.curLapSC, pit: c.curLapPit });
              if (this.age14) this._age14Lap(c, Math.floor((c.passes - 1) / nG), tc);
              if (this.fbst && c.isPlayer) this._fbLap(c, tc);   // impl-13 P4 D3：记你这一圈过线的时刻与名次（影子比赛用同一个函数记，口径一致）
              // impl-7：干净圈（第 2 圈起、没有恢复/事故、没有进站、没有安全车）记下“用时 + 圈中有效抓地”，工程师据此估算这位车手的节奏
              if (c.cfg.model === 'G1' && c.lapTimes.length >= 2 && !c.curLapAssisted && !c.curLapPit && !c.curLapSC) {
                const wm = (c.lapWear0 + c.wear) / 2;
                c.engLaps.push({ t: lt - M2.ENGINEER.aero_s * (c.dmgA || 0), g: c.P.grip * M2.tyreFactor(wm) * (1 - (c.dmgG || 0)) * (this.wet && c.wkN ? c.wkSum / c.wkN : 1) });   // impl-9：雨天 × 本圈平均天气抓地倍数
              }
            }
            if (c.passes > 1) { c.lapWear.push(Math.max(0, c.wear - c.lapWear0)); c.lapWear0 = c.wear; }
            c.lapStartT = start == null ? null : tc; c.curLapAssisted = !!c.crash; c.curLapPit = !!c.pit; c.curLapSC = !!this.sc; c.wkSum = 0; c.wlSum = 0; c.wkN = 0;
            if (this.wxTell && c.isPlayer && !c.finished) this._wxTellStep(c.lapTimes.length + 1);   // impl-13 P2：玩家每次过线（含发车线）看一次预报
          }
          if (c.passes >= this.passesToFinish) {
            const st = this.timerStart();
            c.finished = true; c.finishT = st == null ? null : tc - st;
            if (this.age14 && c.age14.violated && !c.age14.penS) { c.age14.penS=M2.AGE14.pen_s; c.penS=c.age14.penS; this._ev('age14_pen',{car:c.id,lap:c.lapTimes.length,pen_s:c.penS,time:c.finishT,first:c.age14.firstViolation}); }
            if (this.pitMand && !this.age14 && !c.pits.length) { c.penS = M2.PIT13.mand_pen_s; this._ev('pit_mand_pen', { car: c.id, pen_s: c.penS, time: c.finishT }); }
            this._ev('car_finish', { car: c.id, time: c.finishT, t_cross: tc });
            if (!this.mode.ai && c.isPlayer) this._ev('finish_reached', { time: c.finishT, assisted: this.recoveries > 0 });
          }
        } else if (x.dir === -1 && c.passes > 0 && g.idx === last && !c.finished) {
          c.passes -= 1; c.curSectors.pop(); c.lastGateT = null;
          this._ev('gate', { car: c.id, gate: g.id, action: 'revoke', t_cross: tc, passes: c.passes });
        } else this._ev('gate_ignored', { car: c.id, gate: g.id, dir: x.dir, expect: T.gates[expect].id });
      }
    }

    /* M1 严格规则（诊断模式，道路 v1），优先级沿用 M1：数值异常 > 显示异常 > 门异常 > 终点与离路同步 > 终点 > 正常过门/撤销 > 离路。返回 true 表示本次结束。 */
    _strictPost(c, bc0, bc1, t0, dt) {
      const T = this.T;
      if (!inM1Viewport(c)) { this._endRun('anomaly_display'); return true; }
      const xs = [];
      for (const g of T.gates) { const x = T.gateCrossing(g, bc0[0], bc0[1], bc1[0], bc1[1]); if (x) xs.push(x); }
      if (xs.length > 1) { this._endRun('anomaly_gate', { why: 'multiple_gates_in_substep' }); return true; }
      const x = xs[0] || null; let action = null;
      if (x) {
        if (x.ambiguous) { this._endRun('anomaly_gate', { why: x.ambiguous }); return true; }
        if (x.dir === 1 && x.idx === c.passes) action = 'pass';
        else if (x.dir === -1 && x.idx === c.passes - 1) action = 'revoke';
        else { this._endRun('anomaly_gate', { why: x.dir === 1 ? 'forward_out_of_order' : 'reverse_unpassed_or_old', gate: x.gate }); return true; }
      }
      const tc = x ? t0 + x.u * dt : null;
      if (x && action === 'pass' && x.gate === 'FINISH') {
        if (c.offroad) { this._endRun('anomaly_order', { why: 'finish_and_offroad_same_substep' }); return true; }
        if (this.tW === null) { this._endRun('anomaly_gate', { why: 'finish_without_timer' }); return true; }
        if (tc === this.tW + this.mode.timeout_s) { this._endRun('anomaly_order', { why: 'finish_at_timeout_instant' }); return true; }
        c.passes += 1; c.finished = true; c.finishT = tc - this.tW;
        this._ev('gate', { car: c.id, gate: x.gate, action: 'pass', t_cross: tc, passes: c.passes });
        this._endRun('finish', { finish_t: c.finishT });
        return true;
      }
      if (x) { c.passes += action === 'pass' ? 1 : -1; this._ev('gate', { car: c.id, gate: x.gate, action, t_cross: tc, passes: c.passes }); }
      if (c.offroad) { this._endRun('offroad', { s_body: T.project(bc1[0], bc1[1]).s }); return true; }
      const partial = c.out >= 1;
      if (partial !== c.partial) { c.partial = partial; this._ev(partial ? 'partial_out_start' : 'partial_out_end', { car: c.id, out: c.out }); }
      return false;
    }

    // ---------- 恢复（T：回到道路） ----------
    /* 规则（见决策记录 D-R2；impl-3 增加横向候选）：放到道路上、朝向沿道路、速度 0、转角 0。轮胎磨损不清零。
     * 位置取车身中心在中心线上的最近点，但限制在 [上一道已通过门 + 0.5, 下一道未通过门 − 2.0] 内，因此不会越过任何门；
     * 若与其他车辆车身中心距离 < 2.5：沿中心线后退 2.0 重试，最多 4 次；仍冲突则在这些位置依次尝试横向 ±1.5；
     * 都不行就放下并记录 overlap（之后由接触规则把两车推开）。 */
    recoverPlacement(c) {
      const T = this.T, R = M2.RECOVER, nG = T.gates.length;
      const bc = bodyCenter(c), near = T.nearest(bc[0], bc[1]);
      const prevS = c.passes > 0 ? T.gates[(c.passes - 1) % nG].s : 0;
      const nextS = c.passes < this.passesToFinish ? T.gates[c.passes % nG].s : (T.closed ? T.gates[0].s + T.TOTAL * 0.5 : T.TOTAL);
      const D = T.closed ? (T.fwd(prevS, nextS) || T.TOTAL) : nextS - prevS;
      let d = T.closed ? T.fwd(prevS, near.s) : near.s - prevS;
      if (d > D || d < 0) { const beyond = T.closed ? (d - D) < (T.TOTAL - d) : d > D; d = beyond ? D : 0; }
      const lo = Math.min(R.after_prev_gate, D / 2), hi = Math.max(lo, D - R.back_from_next_gate);
      d = Math.max(lo, Math.min(hi, d));
      const others = this.cars.filter(o => o !== c).map(bodyCenter);
      const tryAt = (dd, lat) => {
        const s = prevS + dd, q = T.poseAt(s - CAR.body_center[0]);
        const x = q.x - Math.sin(q.th) * lat, y = q.y + Math.cos(q.th) * lat;
        const cand = { x, y, th: q.th }, b = bodyCenter(cand);
        const clear = others.every(o => Math.hypot(o[0] - b[0], o[1] - b[1]) >= R.clear_radius);
        return { cand, clear, s: T.norm(s), lat };
      };
      let pick = null;
      for (let i = 0; i <= R.max_steps && !pick; i++) { const dd = d - i * R.step_back; if (dd < lo - 1e-9) break; const r = tryAt(dd, 0); if (r.clear) pick = r; }
      for (let i = 0; i <= R.max_steps && !pick; i++) { const dd = d - i * R.step_back; if (dd < lo - 1e-9) break; for (const lat of [1.5, -1.5]) { const r = tryAt(dd, lat); if (r.clear) { pick = r; break; } } }
      if (!pick) { pick = tryAt(d, 0); pick.overlap = true; }
      return { from: [c.x, c.y, c.th, c.v], to: [pick.cand.x, pick.cand.y, pick.cand.th], s: pick.s, lat: pick.lat, overlap: !!pick.overlap, near_s: near.s, window: [prevS + lo, prevS + hi] };
    }
    _recover(c, why) {
      const pl = this.recoverPlacement(c);
      c.x = pl.to[0]; c.y = pl.to[1]; c.th = pl.to[2]; c.v = 0; c.delta = 0;
      setSurface(this.T, c); c.offroad = c.out === 4; c.recoveries += 1; c.curLapAssisted = true; c.boost = 0;
      c.lastRecoverK = this.k; c.slip = 0; c.aLat = 0; c.aLon = 0; c.gripUse = 0; c.beta = 0; c.spin = 0; c.ur = 0;
      if (!this.mode.strict) { this._updTrack(c); this._drafts(); }
      if (c.isPlayer) { this.recoveries += 1; this.Hs = {}; if (this.r11) this.r11.held = 0; this.camEpoch += 1; }
      if (c.ai) { c.ai.offK = 0; c.ai.slowK = 0; c.ai.r = 0; c.ai.mem = M2.ai.newMem(c.ai.def.ctl); }
      else if (c.agent) { c.agent.offK = 0; c.agent.slowK = 0; c.agent.r = 0; c.agent.mem = M2.ai.newMem(c.agent.ctl); }
      this._ev('recover', Object.assign({ car: c.id, why }, pl));
    }
    recoverCheckAI(c, agent) {
      const a = agent || c.ai, d = a.ctl || a.def.ctl;
      a.offK = c.offroad ? a.offK + 1 : 0;
      a.slowK = (c.v < d.stuck_v && !c.finished) ? a.slowK + 1 : 0;
      const off12 = this.r11 && this.r11.r12 && M2.Q18R12 && M2.Q18R12.aiOffS ? Math.max(d.recover_after_s, M2.Q18R12.aiOffS) : d.recover_after_s;   // Q18 R12.1: a car pushed onto the grass drives back
      if (a.offK * H >= off12 || a.slowK * H >= d.stuck_after_s) this._recover(c, a.offK ? 'ai_offroad' : 'ai_stuck');
    }

    // ---------- 输入 ----------
    /* inp: { kind, type?, code?, repeat?, t_req?, pre_discard?, action?, ... }。
     * opts.replay：回放时使用日志记录的实际生效时刻（inp.t_eff_logged），因为迟到事件的生效时刻取决于当时帧循环推进到哪里。 */
    handle(inp, opts) {
      if (M2.q18Modes && M2.q18Modes.enabled(this) && inp.kind === 'key' && inp.code === 'KeyC' && inp.type === 'keydown' && !inp.repeat && ACTIVE[this.phase]) inp = Object.assign({}, inp, { kind: 'mode_change', pilot: M2.q18Modes.state(this).pilot === 'driver' ? 'player' : 'driver', tick: this.k });
      const frozen = this.phase === 'PAUSED' || !ACTIVE[this.phase] || inp.kind === 'ui';   // 界面动作只在暂停/菜单中发出，不推进物理
      let tEff;
      if (opts && opts.replay) {
        // 界面动作在驾驶进行中发出时（例如切换镜头、结束练习），实际生效时刻 = 当时帧循环已推进到的时刻；回放必须先推进到那里
        // （impl-3 修正：此前回放把它当作“不推进”，若它之前有一段没有任何按键的时间，回放就会早于日志）
        const live = inp.kind === 'ui' && this.phase !== 'PAUSED' && ACTIVE[this.phase];
        tEff = (frozen && !live) ? this.t : inp.t_eff_logged;
        if (!(tEff >= this.t)) throw new Error('replay: logged t_eff earlier than replay t at seq ' + inp.seq);
      } else tEff = frozen ? this.t : Math.max(Number.isFinite(inp.t_req) ? inp.t_req : this.t, this.t);
      // Strategy commands are discrete decisions, not a second sub-frame car integration.
      // Record their fixed-grid effective time for F10; all legacy/self driving is unchanged.
      if (this.q11 && this.pilot === 'driver' && !frozen && !(opts && opts.replay) && inp.kind === 'key' &&
          (/^(?:Key[JFEQZX]|Arrow(?:Up|Down|Left|Right)|Digit[0-9])$/.test(inp.code) ||
           inp.code === 'Space' && M2.q16Duel && M2.q16Duel.enabled(this) || this.q11.r7 && inp.code === 'KeyB')) {
        const k = Math.round(tEff / H), nearT = k * H;
        tEff = Math.max(this.t, Math.abs(tEff - nearT) < 1e-7 ? nearT : Math.ceil(tEff / H) * H);
      }
      if (this.q14 && this.pilot === 'driver' && !frozen && !(opts && opts.replay) && inp.kind === 'key' && /^(KeyA|KeyD)$/.test(inp.code)) tEff = Math.max(this.t, Math.ceil((tEff - 1e-9) / H) * H);
      const lagMs = !frozen && Number.isFinite(inp.t_req) ? Math.max(0, (tEff - inp.t_req) * 1000) : null;
      this.advanceTo(tEff);
      const before = this.phase;
      const [decision, reason] = this._decide(inp);
      const P0 = this.player();
      const rec = Object.assign({}, inp, { t_eff: this.t, lag_ms: lagMs, decision, reason, phase_before: before, phase_after: this.phase,
        H_after: keysOf(this.Hs), veh_after: [P0.x, P0.y, P0.th, P0.delta, P0.v] });
      if (M2.q18Modes && M2.q18Modes.enabled(this)) rec.tick = this.k;
      if (this.recording) this.log.inputs.push(rec);
      return rec;
    }

    _decide(inp) {
      if (this.end && inp.kind !== 'ui') return ['discarded', 'run_ended'];
      if (inp.pre_discard) return ['discarded', inp.pre_discard];
      switch (inp.kind) {
        case 'mode_change': return M2.q18Modes && M2.q18Modes.enabled(this) ? M2.q18Modes.request(this, inp.pilot) : ['discarded','mode_flag_off'];
        case 'key': return this._key(inp);
        case 'blur': case 'hidden':
          this.Hs = {}; if (this.r11) this.r11.held = 0; this.Cs = {};
          if (ACTIVE[this.phase]) { this._pause(inp.kind); return ['accepted', 'pause']; }
          return ['accepted', 'held_sets_cleared'];
        case 'focus': case 'visible': return ['noted', null];
        case 'long_frame':
          if (ACTIVE[this.phase]) { this._pause('long_frame'); return ['accepted', 'pause']; }
          return ['noted', 'not_active'];
        case 'resize':
          this.tooSmall = !!inp.too_small; this.Hs = {}; if (this.r11) this.r11.held = 0;
          if (ACTIVE[this.phase]) { this._pause(this.tooSmall ? 'window_too_small' : 'resize'); return ['accepted', 'pause']; }
          return ['accepted', 'held_set_cleared'];
        case 'ui': return this._ui(inp);
        default: return ['discarded', 'unknown_kind'];
      }
    }

    /* 界面动作（菜单或鼠标）：resume / restart / retire / end_practice / to_garage / pause / camera / audio / note */
    _ui(inp) {
      const a = inp.action;
      if (this.end) return ['discarded', 'run_ended'];
      if (a === 'pause') { if (ACTIVE[this.phase]) { this._pause('menu'); return ['accepted', 'pause']; } return ['discarded', 'not_active']; }
      if (a === 'resume') {
        if (this.phase !== 'PAUSED') return ['discarded', 'not_paused'];
        if (this.tooSmall) return ['discarded', 'window_too_small'];
        this._resume(); return ['accepted', 'resume'];
      }
      if (a === 'finish_now') {   // 短赛：玩家已冲线、正在等其他车时，立即结束并出结果
        if (!(this.mode.ai && this.player().finished)) return ['discarded', 'player_not_finished'];
        this._finishCheck(true); return ['accepted', 'finish_now'];
      }
      if (a === 'restart') { this._endRun('restart'); return ['accepted', 'restart']; }
      if (a === 'retire') { this._endRun(this.mode.ai ? 'retired' : (this.mode.strict ? 'player_end' : 'practice_end')); return ['accepted', a]; }
      if (a === 'end_practice') { this._endRun('practice_end'); return ['accepted', a]; }
      if (a === 'to_garage') { this._endRun('to_garage'); return ['accepted', a]; }
      if (a === 'session_end') { this._endRun('researcher_end'); return ['accepted', a]; }
      // 镜头、声音、标注：只记录，不改变模拟状态
      if (a === 'camera' || a === 'audio' || a === 'note' || a === 'diag') return ['noted', a];
      if (a === 'tune') {   // impl-12 调试滑块：value = { key, v }；只改已开模块的键，夹到 [min, max]；记进日志，回放重现
        if (!this.tune) return ['discarded', 'tune_off'];
        const vv = inp.value, d = vv && typeof vv === 'object' && Object.prototype.hasOwnProperty.call(this.tune, vv.key) ? M2.TUNE_ALL[vv.key] : null;
        if (!d || typeof vv.v !== 'number' || !Number.isFinite(vv.v)) return ['discarded', 'bad_tune'];
        const x = Math.max(d.min, Math.min(d.max, vv.v));
        this.tune[vv.key] = x; this.tunes.push({ k: this.k, t: this.t, key: vv.key, v: x }); this._ev('tune', { key: vv.key, v: x });
        if (this.wxz && d.mod === 'wxz') this._wzAttach();
        return ['accepted', 'tune'];
      }
      return ['discarded', 'unknown_action'];
    }

    _key(inp) {
      const code = inp.code, down = inp.type === 'keydown', st = this.phase;
      if (M2.q18Modes && ACTIVE[st]) { const out = M2.q18Modes.key(this, inp); if (out) return out; }
      if (this.r11 && ACTIVE[st] && M2.q18R11.key(this, code, down, inp)) return ['accepted', 'r11'];   // Q18 R11: edge -> held mask (replayed through the same log)
      if ((this.r11 && this.r11.r12 && this.r11.mode === 'drive') && ACTIVE[st] && code === 'Space') { if (!down) return ['discarded', 'orphan_up']; if (inp.repeat) return ['discarded', 'repeat']; this._pause('space'); return ['accepted', 'pause']; }   // Q18 R12: Space is the pause key
      if ((this.r11 && this.r11.r12 && this.r11.mode === 'drive') && st === 'RUNNING' && code === 'KeyJ') return ['discarded', 'r12_silent'];   // Q18 R12: no ghost window keys in drive mode
      if (M2.q16Duel && M2.q16Duel.enabled(this)) {
        const duelDecision = M2.q16Duel.input(this, inp);
        if (duelDecision) return duelDecision;
      }
      const q14Keys = this.q14 && /^(KeyA|KeyD|KeyJ|ArrowLeft|ArrowRight)$/.test(code);
      if (q14Keys && !down && this.q14Held && this.q14Held[code]) { delete this.q14Held[code]; delete this.Cs[code]; return ['accepted','control_up']; }
      if (q14Keys && st === 'RUNNING' && this.q11.window && this.q11.window.q14 && down) {
        if (inp.repeat) return ['discarded','repeat'];
        if (this.Cs[code] || this.Hs[code] || (this.q14Held && this.q14Held[code])) return ['discarded','already_held'];
        this.Cs[code] = true; (this.q14Held || (this.q14Held = {}))[code] = true;
        return M2.q11Duel.press(this, /^(KeyA|ArrowLeft)$/.test(code) ? 'inner' : /^(KeyD|ArrowRight)$/.test(code) ? 'outer' : null);
      }
      if (this.q11 && code === 'KeyJ' && !this.q14) {
        if (!down) { if (this.Cs[code]) { delete this.Cs[code]; return ['accepted','control_up']; } return ['discarded','orphan_up']; }
        if (inp.repeat) return ['discarded','repeat'];
        if (this.Cs[code]) return ['discarded','already_held'];
        this.Cs[code] = true;
        return M2.q11Duel.press(this);
      }
      if (RESEARCH.indexOf(code) >= 0) {
        if (!down) return ['noted', 'research_keyup'];
        if (inp.repeat) return ['discarded', 'repeat'];
        if (code === 'F8') { this._endRun('researcher_end'); return ['accepted', 'researcher_end']; }
        if (code === 'F9') { this._ev('sync_marker', { seq: inp.seq }); return ['accepted', 'sync_marker']; }
        return ['accepted', code === 'F2' ? 'diag_toggle' : 'export_request'];
      }
      if (DRIVE.indexOf(code) >= 0) {
        if (st === 'PAUSED') return ['discarded', 'paused'];
        if (this.energy && (code === 'ArrowLeft' || code === 'ArrowRight') && ((down && this.pilot === 'driver' && this.player().agent && !this.Hs[code]) || (!down && this.Cs[code]))) return this._enMapKey(inp, code, down, st);   // impl-11 车手开：部署图
        if (down) {
          if (inp.repeat) return ['discarded', 'repeat'];
          if (this.Hs[code]) return ['discarded', 'already_held'];
          this.Hs[code] = true;
          if (this.axleCycle15 && code === 'ShiftLeft' && this.pilot === 'self' && (st === 'RUNNING' || st === 'READY') && (this.energy || this.player().P.ers_cap > 0)) this._axleForce(this.player(), 'hold:ShiftLeft');
          if (code === 'KeyW' && st === 'READY' && this.tW === null) {
            this.tW = this.t; this.phase = 'RUNNING';
            for (const c of this.cars) c.lapStartT = null;
            this._ev('timer_start', {}); return ['accepted', 'timer_start'];
          }
          return ['accepted', null];
        }
        if (!this.Hs[code]) return ['discarded', 'orphan_up'];
        delete this.Hs[code];
        return ['accepted', null];
      }
      if (CONTROL.indexOf(code) >= 0 || (code === 'Digit6' && this.pitCond) || (code === 'KeyG' && this.pitGuard15)) {   // impl-13 P3：6 = 雨天预案（只在 pit_cond 开时是控制键；关时与上一版一样当未知键）
        if (!down) { if (this.Cs[code]) { delete this.Cs[code]; return ['accepted', 'control_up']; } return ['discarded', 'orphan_up']; }
        if (inp.repeat) return ['discarded', 'repeat'];
        if (this.Cs[code]) return ['discarded', 'already_held'];
        this.Cs[code] = true;
        if (code === 'Escape') {
          if (ACTIVE[st]) { this._pause('esc'); return ['accepted', 'pause']; }
          return ['noted', 'menu_back'];          // 暂停中 Esc：由界面处理（关闭子菜单 / 继续）
        }
        if (code === 'Space') {
          if (st === 'PAUSED') { if (this.tooSmall) return ['discarded', 'window_too_small']; this._resume(); return ['accepted', 'resume']; }
          return ['discarded', 'no_action_in_state'];
        }
        if (code === 'KeyT') {
          if (!this.mode.recover) return ['discarded', 'not_in_mode'];
          if (st === 'PAUSED') return ['discarded', 'paused'];
          if (st !== 'RUNNING' && st !== 'READY') return ['discarded', 'no_action_in_state'];
          if (this.player().pit) return ['discarded', 'in_pit'];
          if (this.player().crash) return ['discarded', 'in_crash'];
          this._recover(this.player(), 'player_T'); return ['accepted', 'recover'];
        }
        if (code === 'KeyC') {   // impl-8：接管 / 交给车手。倒计时中立即生效；比赛中在下一个网格点生效
          const P0 = this.player();
          if (!this.mode.ai || !P0.agent) return ['discarded', 'no_driver'];
          if (st === 'PAUSED') return ['discarded', 'paused'];
          if (st !== 'RUNNING' && st !== 'COUNTDOWN') return ['discarded', 'no_action_in_state'];
          const to = (this.pilotReq || this.pilot) === 'driver' ? 'self' : 'driver';
          if (st === 'COUNTDOWN') this._setPilot(to, 'key'); else this.pilotReq = to === this.pilot ? null : to;
          return ['accepted', 'pilot_' + to];
        }
        if (code === 'ArrowUp' || code === 'ArrowDown') {   // impl-8：车手节奏 保胎 ↔ 标准 ↔ 进攻（只在车手开时）
          const P0 = this.player();
          if (!P0.agent || this.pilot !== 'driver') return ['discarded', 'not_driver'];
          if (st === 'PAUSED') return ['discarded', 'paused'];
          const O = M2.DRIVER_RATINGS.pace_order, i = O.indexOf(P0.agent.pace), j = Math.max(0, Math.min(O.length - 1, i + (code === 'ArrowUp' ? 1 : -1)));
          if (j === i) return ['discarded', 'pace_limit'];
          P0.agent.pace = O[j]; this._agentParams(P0); if (P0.axle7 && O[j] === 'push') this._axleForce(P0, 'pace:key'); this.paceChanges += 1; if (this.fbst) this._fbPace(P0, O[i], 'key');
          this._ev('pace', { pace: P0.agent.pace, lap: this.lapOf(P0) });
          return ['accepted', 'pace_' + P0.agent.pace];
        }
        if (code === 'KeyE') {   // impl-9 超车能量：自己开 = 释放；车手开 = “现在就用”
          const P0 = this.player();
          if (this.energy) return this._enEKey(st);   // impl-11 超车电
          if (!this.battle) return ['discarded', 'no_battle'];
          if (st === 'PAUSED') return ['discarded', 'paused'];
          if (st !== 'RUNNING') return ['discarded', 'no_action_in_state'];
          if (!P0.otReady || P0.otOn > 0 || P0.pit || P0.crash) return ['discarded', 'ot_not_ready'];
          this._otUse(P0, this.pilot === 'driver' ? 'manager' : 'self'); return ['accepted', 'ot_use'];
        }
        if (code === 'KeyQ') {   // impl-9 死守指令（车手开）
          const P0 = this.player();
          if (!this.battle && !this.manager) return ['discarded', 'no_battle'];   // impl-11 P2：经理层下 Q 不要求缠斗规则
          if (!P0.agent || this.pilot !== 'driver') return ['discarded', 'not_driver'];
          if (st === 'PAUSED') return ['discarded', 'paused'];
          if (st !== 'RUNNING') return ['discarded', 'no_action_in_state'];
          if (this.manager && P0.en.mg.letBy != null) { P0.en.mg.letBy = null; this._ev('mgr_letby', { car: P0.id, vs: P0.en.mg.letVs, end: 'hold', lap: this.lapOf(P0) }); }   // 改主意死守：放他过取消
          this.holdUntilK = this.k + Math.round(M2.BATTLE.q_s / H);
          this.orders.push({ k: this.k, t: this.t, type: 'hold', lap: this.lapOf(P0) });
          this._ev('order', { order: 'hold', lap: this.lapOf(P0), until_k: this.holdUntilK });   // 字段叫 order：_ev 的 type 是事件类型，不能被覆盖
          this._notice('order', P0.agent.drv.who + '：收到，死守位置！', { car: P0.id });
          return ['accepted', 'order_hold'];
        }
        if (code === 'KeyG') { // 独立显式模式，不借数字0永久关闭；赛中同键可恢复。
          const P0 = this.player();
          if (st === 'PAUSED') return ['discarded', 'paused'];
          if (st !== 'RUNNING') return ['discarded', 'no_action_in_state'];
          if (P0.finished) return ['discarded', 'finished'];
          const g = P0.pitGuard15; g.exempt = !g.exempt;
          if (g.exempt && !P0.pit && ['age14', 'engineer', 'pit_guard15'].includes(P0.pitBy)) { P0.pitReq = null; P0.pitBy = null; }
          this._ev('pit_guard15_mode', { car: P0.id, lap: this.lapOf(P0), exempt: g.exempt, by: 'KeyG', pen_s: M2.AGE14.pen_s });
          this._notice('radio', '法定胎龄：' + this._pitGuard15Text(P0), { car: P0.id, guard15: true });
          return ['accepted', g.exempt ? 'pit_guard15_exempt' : 'pit_guard15_restore'];
        }
        if (code === 'Digit6') {   // impl-13 P3 雨天预案循环：手动 → 抢先 → 稳妥 → 硬撑；切回手动时撤销预案发出的进站请求
          if (st === 'PAUSED') return ['discarded', 'paused'];
          if (st !== 'RUNNING' && st !== 'READY' && st !== 'COUNTDOWN') return ['discarded', 'no_action_in_state'];
          const P0 = this.player(), o = M2.PITC13.plans; P0.rainPlan = o[(o.indexOf(P0.rainPlan || 'manual') + 1) % o.length];
          if (P0.pitBy === 'plan' && P0.rainPlan === 'manual' && !P0.pit) { P0.pitReq = null; P0.pitBy = null; this._ev('pit_request', { car: P0.id, to: null, wear: P0.wear, by: 'plan' }); }
          this.pcLog.push({ k: this.k, lap: this.lapOf(P0), plan: P0.rainPlan, act: 'set_plan' }); this._ev('rain_plan', { car: P0.id, plan: P0.rainPlan, lap: this.lapOf(P0) });
          return ['accepted', 'rain_plan'];
        }
        if (code === 'KeyP' || DIGIT_TYRE.hasOwnProperty(code)) {   // impl-5：进站请求，P 循环 不进站 → 软 → 中性 → 硬 → 不进站；impl-8：1 / 2 / 3 直接选软 / 中 / 硬（再按一次同一个 = 取消），0 取消
          const P0 = this.player();
          if (!this.T.pit || P0.cfg.model !== 'G1') return ['discarded', 'no_pit'];
          if ((code === 'Digit4' || code === 'Digit5') && !this.wet) return ['discarded', 'no_wet'];   // impl-9：雨胎只在有天气的比赛里
          if (st === 'PAUSED') return ['discarded', 'paused'];
          if (st !== 'RUNNING' && st !== 'READY' && st !== 'COUNTDOWN') return ['discarded', 'no_action_in_state'];
          if (P0.pit) return ['discarded', 'in_pit'];
          if (P0.finished) return ['discarded', 'finished'];
          if (this.laps != null && this.lapOf(P0) >= this.laps && P0.passes > 0) return ['discarded', 'last_lap'];
          const prevReq = P0.pitReq;
          if (code !== 'KeyP') {
            const to = DIGIT_TYRE[code];
            if (!to && !prevReq && !P0.pcRes) return ['discarded', 'pit_no_req'];
            if (this.pitCond) { const r = this._pcKey(P0, to); if (r) { if (this.pitGuard15) this._pitGuard15Order(P0, to, 'reservation', false); return r; } }
            else P0.pitReq = to && P0.pitReq === to ? null : to;
          }   // impl-13 P3：预约进站开时按键是 预约 → 这圈就进 → 取消
          else {
            if (this.pitCond) P0.pcRes = null;   // impl-13 P3：P 循环 = 这圈就进，取消预约
            const ec = this.engCall, adopt = this.strategy !== 'manual' && P0.pitReq == null && ec && ec.pitNow && ec.to && ec.lap === this.lapOf(P0);   // impl-7：工程师本圈建议进站时，按 P 第一下 = 采用建议
            const ORD = this.wet ? PIT_ORDER_WET : PIT_ORDER;
            if (this.r11 && this.r11.r12) P0.pitReq = P0.pitReq ? null : (this.laps - this.lapOf(P0) <= 4 ? 'T1' : 'T0');   // Q18 R12 smart tyre: <= 4 laps to go -> soft, else medium (digits still pick)
            else if (adopt) P0.pitReq = ec.to; else { const i = ORD.indexOf(P0.pitReq); P0.pitReq = ORD[(i + 1) % ORD.length]; }
          }
          P0.pitBy = P0.pitReq ? 'player' : null;
          if (this.age14) { P0.age14.manual = true; this._ev('age14_manual', { car: P0.id, to: P0.pitReq, lap: this.lapOf(P0) }); }
          if (this.pitGuard15) this._pitGuard15Order(P0, P0.pitReq, 'key', false);
          this._ev('pit_request', { car: P0.id, to: P0.pitReq, wear: P0.wear, by: 'player' });
          return ['accepted', P0.pitReq ? ('pit_req_' + P0.pitReq) : 'pit_cancel'];
        }
        // KeyR：任何未结束状态都可重来
        this._endRun('restart'); return ['accepted', 'restart'];
      }
      if (code === 'KeyF' && this.energy) return this._enTacKey(inp);   // impl-11 战术（只在电能层开着时；否则仍是未映射的键）
      if ((code === 'KeyZ' || code === 'KeyX') && this.manager) return this._mgrKey(inp);   // impl-11 P2 回答车手无线电
      return ['discarded', 'unmapped_key'];
    }

    // ---------- 进度与名次 ----------
    progressOf(c) {
      const T = this.T, nG = T.gates.length;
      if (c.finished) return c.passes + 1;
      const prevS = c.passes > 0 ? T.gates[(c.passes - 1) % nG].s : 0;
      const nextS = T.gates[c.passes % nG].s;
      const D = T.closed ? (T.fwd(prevS, nextS) || T.TOTAL) : nextS - prevS;
      const bc = bodyCenter(c), s = T.nearest(bc[0], bc[1]).s;
      let d = T.closed ? T.fwd(prevS, s) : s - prevS;
      if (d > D) d = (T.closed && d - D > T.TOTAL - d) ? 0 : D;
      return c.passes + Math.max(0, Math.min(0.999, d / D));
    }
    standings() {
      const rows = this.cars.map(c => ({ id: c.id, name: c.name, isPlayer: c.isPlayer, finished: c.finished, finishT: c.finishT, progress: this.progressOf(c),
                                         lap: this.lapOf(c), recoveries: c.recoveries, config_id: c.cfg.config_id, ...(this.pitMand || this.age14 ? { penS: c.penS || 0 } : {}) }));
      rows.sort((a, b) => (a.finished && b.finished) ? (a.finishT + (a.penS || 0)) - (b.finishT + (b.penS || 0)) : (a.finished ? -1 : (b.finished ? 1 : b.progress - a.progress)));
      rows.forEach((r, i) => { r.pos = i + 1; });
      return rows;
    }
    lapOf(c) { if (!this.T.closed) return null; const nG = this.T.gates.length; return c.passes === 0 ? 0 : Math.floor((c.passes - 1) / nG) + 1; }

    _impl10Summary() {
      const P0 = this.player(), pl = this.wxPlan, o = { assist: { escort: !!this.assist.escort, save: !!this.assist.save, cue: !!this.assist.cue }, escorts: this.escortN, saves: this.saveN, catches: this.catchN, near_miss: this.nmN, near_miss_best_combo: this.nmBest };
      if (pl && pl.v2) {
        o.weather2 = { mu: +pl.mu.toFixed(3), theta: +pl.theta.toFixed(1), tau_r: +pl.tauR.toFixed(1), tau_fill: +pl.tauF.toFixed(1), dry_k: +pl.dryK.toFixed(3), lag: +pl.lag.toFixed(1), W0: +pl.W0.toFixed(3) };
        o.forecast_review = this._forecastReview();
        o.cars_risk = this.cars.filter(c => !c.isPlayer).map(c => ({ id: c.id, risk: +(c.wxRisk || 0).toFixed(3) }));
      }
      return o;
    }
    summary() {
      const P0 = this.player();
      const s = { mode: this.spec.mode, track: this.spec.track, config_id: this.cfg.config_id, k: this.k, t: this.t,
                  timer_start: this.timerStart(), recoveries: this.recoveries, passes: P0.passes,
                  laps_done: P0.lapTimes.length, lap_times: P0.lapTimes.slice(), finished: P0.finished, finish_t: P0.finishT };
      s.model = this.cfg.model; s.top_speed = P0.vMaxSeen; s.wear_end = P0.wear; s.contacts = P0.contacts;
      s.pits = P0.pits.map(p => Object.assign({}, p)); s.tyre_end = P0.tyre; s.laps_target = this.laps;
      s.lap_tyres = P0.lapTimes.map(l => l.tyre); s.lap_wear = P0.lapWear.slice();
      s.draft_time_s = P0.draftTicks * H; s.spins = P0.spins || 0;
      // impl-7
      s.contact_tiers = Object.assign({}, P0.tiers); s.crashes = this.crashes.map(x => Object.assign({}, x)); s.player_crashes = P0.crashes; s.cushions = this.cushions; s.player_cushions = P0.cushions || 0;
      s.assist = Object.assign({}, this.assist); s.assist_side = this.assistSide; s.strategy = this.strategy; s.incidents = this.spec.incidents || 'off'; s.seed = this.seed;
      s.sc_periods = this.scPeriods.map(p => Object.assign({}, p)); s.driver_errors = this.mistakes.length;
      s.engineer_calls = this.engCalls.map(c => ({ lap: c.lap, pit_now: c.pitNow, to: c.to, gain: c.gain, window: c.window, sc: c.sc, acted: c.acted }));
      s.speed_trap = { best: P0.traps.length ? Math.max(...P0.traps.map(r => r.v)) : null, laps: P0.traps.map(r => ({ lap: r.lap, v: r.v })) };
      s.sectors = P0.sectors.map(a => a.slice());
      // impl-8 驾驶方式
      s.pilot = this.pilot; s.pilot_start = this.spec.pilot || 'self'; s.driver = P0.agent ? { id: P0.agent.id, who: P0.agent.drv.who, ovr: P0.agent.ovr, pace_end: P0.agent.pace } : null;
      s.pilot_switches = this.pilotSwitches.map(x => Object.assign({}, x)); s.self_s = this.selfTicks * H; s.driver_s = this.driverTicks * H; s.pace_changes = this.paceChanges;
      s.yields_all = this.yieldsAll.length; s.yields_by_player = this.yieldsAll.filter(e => e.car === P0.id).length; s.yields_to_player = this.yieldsAll.filter(e => e.vs === P0.id).length;
      // impl-9
      const stS = this.steerStat;
      s.impl9 = { ride: this.ride, battle: this.battle, start_tyre: this.spec.start_tyre || null,
        weather: this.wxPlan ? { kind: this.wxPlan.kind, req: this.wxPlan.req, W0: this.wxPlan.W0, segs: this.wxPlan.segs.map(x => [x[0], Number.isFinite(x[1]) ? x[1] : null, x[2]]) } : null,
        steer: stS && stS.n ? { ticks: stS.n, slip_share: stS.slip / stS.n, full_lock_share: stS.full / stS.n, capped_share: stS.capped / stS.n } : null,
        ot: { gets: P0.otGets || 0, uses: this.otUses.filter(u => u.car === P0.id).length, all_uses: this.otUses.length, by: this.otUses.filter(u => u.car === P0.id).map(u => u.by) },
        pressure: { forced_by_player: this.pressErrs.filter(e => e.by === P0.id).length, on_player: this.pressErrs.filter(e => e.car === P0.id).length, all: this.pressErrs.length, draws: this.pressDraws.length },
        nemeses: this.nemeses.map(n => ({ car: n.car, name: n.name, lap: n.lap })), orders: this.orders.map(o => ({ type: o.type, lap: o.lap, t: o.t })),
        wet_laps: P0.lapTimes.filter(l => l.wl != null).map(l => ({ t: l.t, tyre: l.tyre, wl: l.wl, wk: l.wk })) };
      s.impl10 = this._impl10Summary();
      if (this.pedal) s.pedal = true;   // impl-11 P3（缺省没有这个键）
      if (this.rulesStyle) s.rules_style = { req: this.spec.rules_style, style: this.rulesStyle };   // impl-11 P4（缺省没有这个键）
      if (this.startPos) { s.start_pos = this.startPos; s.grid = this.gridOrder.slice(); }
      if (this.energy) s.energy = this._enSummary();   // impl-11（缺省没有这个键）
      if (this.manager) s.manager = this._mgrSummary();   // impl-11 P2（缺省没有这个键）
      if (this.lines) s.lines = { tune: Object.assign({}, this.tune), tunes: this.tunes.map(x => Object.assign({}, x)), switches: this.lineSw };   // impl-12（缺省没有这个键）
      if (this.duel) s.duel = this._duSum();
      if (this.axleU7) s.axle7 = { cars: this.cars.map(c => ({ car: c.id, lap: this.lapOf(c), axle7: this._axleSnap(c) })) };
      if (this.axleCycle15) s.axle_cycle15 = true;
      if (this.axleCare15) s.axle_care15 = true;
      if (this.wxz) s.wxz = this._wzSum();   // impl-12 P3 雨分 3 区（缺省没有这个键）
      if (this.pitStyle) s.pit4 = this._p4Sum();   // impl-12 P4（缺省没有这三个键）
      if (this.profile) s.prof = this.cars.filter(c => c.prof).map(c => Object.assign({ id: c.id }, c.prof));
      if (this.pitBoxes) s.boxes = this._boxSum();
      if (this.pitCond) s.pc = { plan0: this.spec.rain_plan || 'manual', plan: P0.rainPlan, log: this.pcLog.slice() };   // impl-13 P3（缺省没有这个键）
      if (this.fairRng) s.fair_rng = true;   // impl-13 P3（缺省没有这个键）
      if (this.s13) s.strat13 = true;   // impl-13 P3 D4（缺省没有这个键）
      if (this.pitGuard15) s.pitGuard15 = this._pitGuard15Snap(P0);
      if (this.age14) s.age14 = { enabled: true, caps: Object.assign({}, this.age14Caps), pen_s: M2.AGE14.pen_s, cars: this.cars.map(c => Object.assign({ id: c.id }, this._age14Snap(c), { history: c.age14.history.map(x => Object.assign({}, x)) })) };
      if (this.fbst) s.fb = { laps: this.fbst.laps.slice(), cmds: this.fbst.cmds.slice() };   // impl-13 P4 D3（缺省没有这个键）
      if (this.pitMand) s.mand = { pen_s: M2.PIT13.mand_pen_s, player_stops: P0.pits.length, player_pen_s: P0.penS || 0, finish_total: P0.finishT != null ? P0.finishT + (P0.penS || 0) : null, cars: this.cars.map(c => ({ id: c.id, stops: c.pits.length, pen_s: c.penS || 0 })) };   // impl-13 P1（缺省没有这个键）
      if (this.mode.ai) {
        s.standings = this.standings();
        s.ai_level = this.aiLevel.id;
        s.all_finished = this.cars.every(c => c.finished); s.finishers = this.cars.filter(c => c.finished).length;
        const pack = type => {
          const all = this.overtakes.filter(o => (type === 'made' ? o.a : o.b) === P0.id)
            .map(o => ({ k: o.k, t: o.t, other: type === 'made' ? o.b : o.a, s: o.s, zone: o.zone, zone_name: o.zone_name, zone_begin: o.zone_begin, zone_begin_name: o.zone_begin_name, kind: o.kind }));
          const list = all.filter(o => o.kind === 'on_track'), by_zone = { straight: 0, brake: 0, corner: 0 }, by_zone_begin = { straight: 0, brake: 0, corner: 0 };
          for (const o of list) { by_zone[o.zone] += 1; by_zone_begin[o.zone_begin] += 1; }
          return { count: list.length, by_zone, by_zone_begin, list, not_counted: all.filter(o => o.kind !== 'on_track') };
        };
        s.overtakes_made = pack('made'); s.overtakes_lost = pack('lost');
        s.defends_vs_player = this.defends.filter(e => e.vs === P0.id).length; s.defends_all = this.defends.length;   // impl-6：AI 换线防守次数（针对玩家 / 全部）
        s.cars = this.cars.map(c => ({ id: c.id, name: c.name, driver: c.ai && c.ai.drv ? c.ai.drv.who : (c.agent ? c.agent.drv.who : null), ovr: c.ai ? c.ovr : (c.agent ? c.agent.ovr : null), config_id: c.cfg.config_id, top_speed: c.vMaxSeen, wear_end: c.wear, contacts: c.contacts, recoveries: c.recoveries,
                                       tiers: Object.assign({}, c.tiers), crashes: c.crashes, cushions: c.cushions || 0, spins: c.spins || 0,
                                       pits: c.pits.map(p => ({ lap: p.lap, from: p.from, to: p.to, wear_before: p.wear_before, repair: !!p.repair, sc: !!p.sc })), tyre_end: c.tyre,
                                       lap_times: c.lapTimes.map(l => l.t), finished: c.finished, finish_t: c.finishT, speed_trap_best: c.traps.length ? Math.max(...c.traps.map(r => r.v)) : null }));
        if (this.battle || this.wet) s.cars.forEach((r, i) => { const c = this.cars[i]; Object.assign(r, { ot_uses: c.otUsed || 0, press_errs: this.pressErrs.filter(e => e.car === c.id).length, nemesis: !!c.nemesis, tyres: [c.tyre0 || c.cfg.parts.tyre].concat(c.pits.map(p => p.to)).filter(Boolean) }); });
      }
      return s;
    }

    snapshot() {
      const r11 = this.r11 ? M2.q18R11.view(this) : null;
      const P0 = this.player();
      const ts = this.timerStart(), st = this.mode.ai ? this.standings() : null;
      let elapsed = null;
      if (ts != null && this.t >= ts) elapsed = (P0.finished && P0.finishT != null) ? P0.finishT : this.t - ts;
      const fw = this.mode.ai && P0.finished && !this.end && this.playerFinishK != null;
      // Presentation-only snapshot. Walk a small time tail, never the whole race log.
      // No Q14 keys are emitted for legacy replays. Motion and timing remain in Run.
      let q14 = null;
      if (this.spec.q14 === true && this.q11) {
        const events = [], src = this.log.events;
        for (let j=src.length-1; j>=0 && src[j].t>=this.t-6; --j) {
          if (/^(?:q18_|q17_|q14_|q13_counter$|q11_(?:open|press|resolve|defense)$|overtake$|pit_age_warning$|pit_req$|pit_service$)/.test(src[j].type)) events.push(src[j]);
        }
        q14 = { enabled:true, window:this.q11.window || null, active:this.q11.active || null, last:this.q11.last || null, q18Zone:this.q11.q18Zone || null, overtakeWins:this.q11.overtakeWins || 0, defendWins:this.q11.defendWins || 0, events:events.reverse() };
      }
      // 与玩家在比赛距离上相邻的前车/后车。dist = 沿赛道中心线的距离；
      // dt = dist ÷ 追赶方当前速度（前车差距用玩家速度，后车差距用后车速度），该速度 < 0.5 时为 null
      const gap = dir => {
        if (!this.mode.ai) return null;
        let best = null;
        for (const o of this.cars) { if (o === P0) continue; const d = (o.dist - P0.dist) * dir; if (d > 0 && (!best || d < best.dist)) best = { id: o.id, name: o.name, dist: d, v: dir > 0 ? P0.v : o.v }; }
        return best ? { id: best.id, name: best.name, dist: best.dist, dt: best.v > 0.5 ? best.dist / best.v : null } : null;
      };
      // Q18-R2 presentation-only rear situation (zero physics/RNG mutation).
      // Separates standings rival behind from physically nearest car, handles S/F wrap, pit and lapped cars.
      let rearSituation = null;
      if (this.mode.ai && st && P0) {
        const myRow = st.find(x => x.id === P0.id), myPos = myRow ? myRow.pos : null;
        const totalL = this.T && this.T.TOTAL > 0 ? this.T.TOTAL : 400;
        let rankBehind = null;
        if (myPos != null) {
          const nextRow = st.find(x => x.pos === myPos + 1);
          const rival = nextRow ? this.cars.find(x => x.id === nextRow.id) : null;
          if (rival && !rival.crash) {
            const distM = Number.isFinite(P0.dist) && Number.isFinite(rival.dist) ? (P0.dist - rival.dist) : null;
            const validDist = distM != null && distM >= -1.5;
            const inPit = !!rival.pit;
            const vRef = Math.max(rival.v || 0, P0.v || 0);
            const dt = validDist && !inPit && !rival.finished && rival.v > 0.5 ? Math.max(0, distM) / rival.v : null;
            const closingMps = !inPit && !rival.finished && Number.isFinite(rival.v) && Number.isFinite(P0.v) ? (rival.v - P0.v) : null;
            const trend = inPit ? 'in_pit' : (!validDist || closingMps == null || vRef < 2) ? 'unknown' : closingMps > 0.35 ? 'closing' : closingMps < -0.35 ? 'opening' : 'steady';
            rankBehind = {
              id: rival.id, name: rival.name, pos: nextRow.pos,
              dist: validDist ? Math.max(0, distM) : null, dt,
              closingMps, trend, inPit, finished: !!rival.finished,
              lapped: validDist && distM >= totalL * 0.85, pits: rival.pits ? rival.pits.length : 0
            };
          }
        }
        let nearestPhysical = null;
        if (!P0.pit && !P0.finished && !P0.crash && Number.isFinite(P0.x) && Number.isFinite(P0.y)) {
          const ch = Math.cos(P0.th), sh = Math.sin(P0.th);
          for (const o of this.cars) {
            if (o === P0 || o.pit || o.finished || o.crash) continue;
            const dx = o.x - P0.x, dy = o.y - P0.y;
            if (!Number.isFinite(dx) || !Number.isFinite(dy)) continue;
            const distM = Math.hypot(dx, dy);
            const lonM = dx * ch + dy * sh;
            const latM = -dx * sh + dy * ch; // +left, -right in player frame
            const fwdS = this.T.fwd(P0.s, o.s);
            const signedS = fwdS > totalL * 0.5 ? fwdS - totalL : fwdS;
            const sideBySide = Math.abs(lonM) <= M2.CAR_BODY.length * 1.15 && Math.abs(latM) <= M2.CAR_BODY.width * 3.4;
            const side = latM > 0.18 ? 'left' : latM < -0.18 ? 'right' : 'center';
            const oRow = st.find(x => x.id === o.id);
            const oPos = oRow ? oRow.pos : null;
            const dDiff = (P0.dist || 0) - (o.dist || 0);
            const relation = (rankBehind && o.id === rankBehind.id) ? 'rank_rival' : dDiff >= totalL * 0.75 ? 'lapped' : dDiff <= -totalL * 0.75 ? 'lapping' : 'other';
            if (!nearestPhysical || (sideBySide && !nearestPhysical.sideBySide) || (sideBySide === nearestPhysical.sideBySide && distM < nearestPhysical.distM)) {
              nearestPhysical = { id: o.id, name: o.name, pos: oPos, distM, lonM, latM, signedS, sideBySide, side, relation, closingMps: (o.v || 0) - (P0.v || 0) };
            }
          }
        }
        rearSituation = { pos: myPos, totalCars: st.length, rankBehind, nearestPhysical };
      }
      const pitEntryLapOf = c => {
        if (!this.T || !this.T.pit) return this.lapOf(c);
        const lap = Math.max(1, this.lapOf(c));
        const toLine = this.T.fwd(c.s, this.T.gates[0].s), toEntry = this.T.fwd(c.s, this.T.pit.s_in);
        return (c.passes >= 1 && toLine < toEntry) ? Math.min(this.laps || 99, lap + 1) : lap;
      };
      const pitLeftOf = c => {
        if (!c.pit) return 0;
        const PC = M2.PIT, stopS = c.pit.stopS || PC.stop_s;
        if (c.pit.ph === 'stop') return Math.max(0, stopS - (c.pit.tStop || 0));
        const G = this._pitGeom(), remDist = Math.max(0, G.L - (c.pit.u || 0));
        const extraStop = (c.pit.ph === 'in' || c.pit.ph === 'lane') ? Math.max(0, stopS - (c.pit.tStop || 0)) : 0;
        return Math.max(0, extraStop + remDist / Math.max(4, c.v || PC.v_lim || 7));
      };
      return { k: this.k, t: this.t, phase: this.phase, resumeTo: this.resumeTo, pauseReason: this.pauseReason, tooSmall: this.tooSmall, r11,
               ...(M2.q18Modes && M2.q18Modes.enabled(this) ? { q18_mode: M2.q18Modes.snapshot(this) } : {}),
               ...(this.q18Input ? { q18_input: JSON.parse(JSON.stringify(this.q18Input)) } : {}),
               mode: this.spec.mode, track: this.spec.track, config_id: this.cfg.config_id, end: this.end, camEpoch: this.camEpoch,
               ...(q14 ? {q14} : {}),
               ...(this.axleU7 ? { axle_u7: true, car: { id: P0.id, axle7: this._axleSnap(P0) } } : {}),
               ...(this.axleCycle15 ? { axle_cycle15: true } : {}), ...(this.axleCare15 ? { axle_care15: true } : {}),
               countdown: this.phase === 'COUNTDOWN' || (this.phase === 'PAUSED' && this.resumeTo === 'COUNTDOWN') ? Math.max(0, this.kGo * H - this.t) : null,
               elapsed, raceTime: this.raceTime(), recoveries: this.recoveries, H: keysOf(this.Hs), r: steerReq(this.Hs), pedal: pedalOf(this.Hs),
               lap: this.lapOf(P0), laps: this.laps, passes: P0.passes, nextGate: this.T.gates[P0.passes % this.T.gates.length].id,
               curLapT: P0.lapStartT != null ? this.t - P0.lapStartT : null, lapTimes: P0.lapTimes.slice(),
               model: this.cfg.model, ai_level: this.aiLevel ? this.aiLevel.id : null,
               gapAhead: gap(1), gapBehind: gap(-1), rearSituation, lastOvertake: this.lastOvertake, lastDefend: this.lastDefend,
               playerFinished: P0.finished, playerFinishT: P0.finishT,
               // impl-7
               sc: this.sc ? { ph: this.sc.ph, x: this.sc.x, y: this.sc.y, th: this.sc.th, v: this.sc.v, s: this.sc.s, n: this.sc.n } : null,
               scCount: this.scPeriods.length, notice: this.notice, strategy: this.strategy, assist: this.assist, calm: this.calm(),
               eng: this.engP ? { lap: this.engP.lap, n: this.engP.n, pitNow: this.engP.pitNow, to: this.engP.to, gain: this.engP.gain, window: this.engP.window, best: this.engP.best, stayT: this.engP.stayT, sc: this.engP.sc, dmg: this.engP.dmg, pace: this.engP.pace, per: this.engP.per } : null,
               engCall: this.engCall, pitBy: P0.pitBy,
               // impl-8
               pilot: this.pilot, pilotReq: this.pilotReq, agent: P0.agent ? { id: P0.agent.id, who: P0.agent.drv.who, style: P0.agent.drv.style, ovr: P0.agent.ovr, r: P0.agent.rt, pace: P0.agent.pace, mistake: !!P0.agent.mistake } : null,
               ...(this.pitGuard15 ? { pitGuard15: this._pitGuard15Snap(P0) } : {}),
               ...(this.punch13 ? { heat: +(P0.heat || 0).toFixed(3), hot: !!P0.hot } : {}),   // impl-13 P3 D2（缺省没有这两个键）
               lastYield: this.lastYield,
               // impl-9
               battle: this.battle, ...(this.energy ? { energy: true, enOrders: this.enOrders.length } : {}), ...(this.manager ? { manager: this._mgrSnap() } : {}), ...(this.rulesStyle ? { rs: this.rulesStyle } : {}), ...(this.startPos ? { grid: this.gridOrder } : {}), ride: this.ride, hold: this.holdUntilK != null && this.k < this.holdUntilK ? (this.holdUntilK - this.k) * H : 0,
               weather: this.wet ? { kind: this.wxPlan.kind, W: this.wxNow ? this.wxNow.W : this.wxPlan.W0, Wl: this.wxNow ? this.wxNow.Wl : this.wxPlan.W0, rain: this.wxNow ? this.wxNow.rain : 0, fc: this.wxFc, ...(this.wxPlan.v2 ? { v2: true, R: this.wxNow ? this.wxNow.R : 0, lvl: this.wxLvl || 0 } : {}), ...(this.wxz ? this._wxZSnap(P0) : {}) } : null,
               ...(this.pitStyle || this.pitMand ? { floorWarn: P0.floorWarn ? P0.floorWarn.cond : (P0.mandWarn ? 'mand' : null) } : {}), ...(this.pitMand ? { mand: { done: P0.pits.length > 0, pen_s: M2.PIT13.mand_pen_s, penS: P0.penS || 0 } } : {}), ...(this.pitBoxes ? { boxes: this._boxSnap() } : {}),   // impl-12 P4
               lastPress: this.lastPress, nemeses: this.nemeses.map(n => n.car), steerAssist: !!this.assist.steer,
               ...(this.pedal ? { pv: this.pilot === 'self' && P0.pd ? { t: P0.pd.tv, b: P0.pd.bv } : null } : {}), ...(this.assist.traction ? { tc: this.pilot === 'self' && P0.tcOn ? 1 : 0 } : {}),   // impl-11 P3 HUD
               ...(this.lines ? { lines: { tune: Object.assign({}, this.tune), sw: this.lineSw } } : {}), ...(this.duel ? { duel: { n: this.duels.length, pass: this.duels.reduce((m, x) => m + (x.res === 'pass' ? 1 : 0), 0) } } : {}),   // impl-12（缺省没有这个键）
               ...(this.pitCond ? { pc: { res: P0.pcRes ? { to: P0.pcRes.to, cond: P0.pcRes.cond } : null, plan: P0.rainPlan, why: P0.pcWhy || null } } : {}),   // impl-13 P3（缺省没有这个键）
               ...(this.wxTell ? { wxt: this._wxtSnap() } : {}),   // impl-13 P2（缺省没有这个键）
               // impl-10：护航 / 稳车 / 险过的最近一次（网格点序号，界面用来弹字与颤抖）
               h10: this.assist.escort || this.assist.save || this.assist.cue ? { escK: this.escortN, saveK: this.saveK, catchK: this.catchK, nmK: this.nmK, nmCombo: this.nmCombo, saveE: this.player().saveE == null ? M2.ASSIST2.save_max : this.player().saveE, catchBy: this.lastCatch ? this.lastCatch.by : null } : null,
               finishWait: fw ? { remaining_s: Math.max(0, this._finishWaitLimit() - (this.k - this.playerFinishK) * H), unfinished: this.cars.filter(c => !c.finished).map(c => c.id) } : null,
               cars: this.cars.map(c => ({ id: c.id, name: c.name, isPlayer: c.isPlayer, x: c.x, y: c.y, th: c.th, delta: c.delta, v: c.v, out: c.out, ...bodyPose(c), ...(c.crash ? { bth: c.crash.dir + c.crash.yaw } : {}), beta: c.beta || 0, spin: c.spin || 0, ur: c.ur || 0, spins: c.spins || 0,
                                          crash: c.crash ? { ph: c.crash.ph, z: c.crash.z, roll: c.crash.roll, flip: c.crash.flip } : null, dmgA: c.dmgA || 0, dmgG: c.dmgG || 0, vCap: c.vCap,
                                          driver: c.ai && c.ai.drv ? c.ai.drv.who : (c.agent ? c.agent.drv.who : null), style: c.ai && c.ai.drv ? c.ai.drv.style : (c.agent ? c.agent.drv.style : null), ovr: c.ai ? c.ovr : (c.agent ? c.agent.ovr : null),
                                          dist: c.dist, latV: c.latV || 0,
                                          ...((ag => ag && ag.mem ? { def: this.k * H < ag.mem.defUntilS && ag.mem.defLane != null, yld: this.k * H < ag.mem.yieldUntilS } : { def: false, yld: false })(this._agentOf(c))),
                                          offroad: c.offroad, capActive: false, passes: c.passes, finished: c.finished, color: c.ai ? c.ai.def.color : null, dmax: c.P.delta_max_rad,
                                          ...(c.axle7 ? { axle7: this._axleSnap(c) } : {}),
                                          aLat: c.aLat, aLon: c.aLon, slip: c.slip, gripUse: c.gripUse, mu: c.mu, draft: c.draft, wear: c.wear, contactK: c.contactK, contacts: c.contacts,
                                         surface: c.pit ? 'pit' : (c.out === 0 ? 'road' : (c.kerb >= c.out ? 'kerb' : 'grass')), kerb: c.kerb, pedal: c.ctrl.pedal, r: c.ctrl.r, vTop: c.vTop,
                                          tyre: c.tyre, tyreF: c.q13Tyre ? tyreGrip(c) : M2.tyreFactor(c.wear), ...(c.q13Tyre ? { q13Tyre: Object.assign({}, c.q13Tyre), q13Pit: c.q13Pit ? Object.assign({}, c.q13Pit) : null } : {}), boost: c.boost, ers: c.ers, ersCap: c.en ? c.en.cap : (c.P.ers_cap || 0), ...(c.en ? { en: this._enSnap(c) } : {}), deploy: c.deploy, turbo: !!c.P.turbo,
                                          ...(this.age14 ? { age14: this._age14Snap(c) } : {}),
               pitReq: c.pitReq, pitEntryLap: pitEntryLapOf(c), pit: c.pit ? { ph: c.pit.ph, to: c.pit.to, tStop: c.pit.tStop, stopS: c.pit.stopS, left: pitLeftOf(c), repair: !!c.pit.repair } : null, pits: c.pits.length,
                                          wearPerLap: c.dist - c.stintDist0 > this.T.TOTAL * 0.3 ? c.wear / (c.dist - c.stintDist0) * this.T.TOTAL : null, lapWear: c.lapWear.length ? c.lapWear[c.lapWear.length - 1] : null,
                                          pos: st ? st.find(x => x.id === c.id).pos : null, lap: this.lapOf(c), config_id: c.cfg.config_id, s: c.s, lat: c.lat,
                                          press: c.press || 0, pressBy: c.pressBy || null, otReady: !!c.otReady, otOn: c.otOn || 0, nem: !!c.nemesis, grudge: c.grudge || 0, sdr: c.sdr || 0, dirty: c.dirty != null ? c.dirty : c.draft,
                                          wloc: c.wloc != null ? c.wloc : null, wxk: c.wx ? c.wx.k : 1, aq: c.wx && c.wx.a > 0 && c.v > c.wx.v ? c.wx.a * Math.min(1, (c.v - c.wx.v) / M2.WEATHER.aq_span) : 0, ride: c.ride || 'mid', aero: c.cfg.parts ? c.cfg.parts.aero : null,
                                          lock: c.errK != null ? ((this.k - c.errK0) * H < M2.BATTLE.pr_lock_brake_s ? 2 : 1) : 0,   // impl-9 显示用：2 = 抱死中，1 = 抓地下降中
                                          ...(this.windPhysics ? { wind: M2.windPhysics.snapshot(c) } : {}),
                                          ...(this.lines ? { ln: (ag => ({ k: ag && ag.lnView ? (ag.mem.hold ? ag.mem.hold.kind : ag.lnView.kind) : null, w: ag && ag.lnView ? ag.lnView.w : null, sl: c.slick || 0 }))(this._agentOf(c)) } : {}),   // impl-12 走哪条线
                                          ...(this.duel ? { du: this._duSnap(c) } : {}),   // impl-12 攻防猜拳
                                          ...(this.pitStyle && c.ps ? { ps: c.ps.ps, acc: c.ps.acc, psWhy: c.psWhy || null, cover: c.cover ? c.cover.by : null } : {}), ...(c.prof ? { prof: c.prof } : {}), ...(this.pitBoxes && c.box != null ? { box: c.box } : {}),   // impl-12 P4
                                          ...((ag => ({ errNow: !!(ag && ag.mistake && !ag.mistake.done && ag.mistake.why === 'pressure') }))(this._agentOf(c))) })),
               standings: st };
    }
  }

  M2.Run = Run;
  M2.keysets = { DRIVE, CONTROL, RESEARCH };
  M2.steerReq = steerReq; M2.pedalOf = pedalOf; M2.wheelsOut = wheelsOut; M2.bodyCenter = bodyCenter; M2.TRACE_EVERY = TRACE_EVERY; M2.TRACE_PER_CAR = TRACE_PER_CAR;
})(typeof globalThis !== 'undefined' ? globalThis : this);
