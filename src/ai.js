/* M2 对手控制器（不是玩家驾驶辅助；只用于 AI 车，以及测试/工具里的“脚本玩家”——后者只能把结果变成按键事件）。
 * AI 车与玩家车走同一个车辆更新（G1）：只能输出离散转向请求 r ∈ {−1,0,+1} 与踏板（推进/制动/滑行），
 * 转角同样受速率限制，速度、抓地、尾流、磨损、接触规则与玩家完全相同。不直接设置位置，不改性能，不追赶补偿。
 *
 * AI 读取什么（与人类玩家只能看屏幕不同，必须说明）：
 *   - 完整道路几何（前方每一段的弯道半径与方向）；
 *   - 自身精确状态：位置、朝向、速度、转角、当前抓地 μ、推头量 slip、轮胎磨损、自身车辆参数；
 *   - 其他车辆（包括玩家车）的位置与速度（env.others：s / lat / v，impl-7 加横向速度 vlat、是否玩家 pl、是否事故中 crash）。
 *   - impl-7：安全车限速 env.vCap、是否安全车期间 env.sc、是否起步纪律期 env.calm、本圈的失误区间 env.mistake。
 * AI 不读取：玩家按键、玩家的转角或踏板、名次、圈数差、玩家的零件配置。
 * 决策只依赖 tick 开始时的这些状态与 AI 自身记忆，因此确定、可回放。
 *
 * 规则（全部是明文规则，数值在 config.js 的 AI_CTL / RACE.ai_levels / PACK / SC / DRIVER_ERR）：
 *  1. 转向：纯追踪。目标点 = 前方 look_base + look_gain·v 处、横向偏移为“当前车道”的点；想要的转角不超过当时抓地能兑现的转角；
 *     用 −1/0/+1 请求去逼近它，请求切换至少间隔 dwell_s。
 *  2. 弯速：对前方每一处弯道，允许的过弯速度由 v²/R = grip_use × (自身抓地 + 下压·v²) 解出（R 取车道所在半径）；
 *     再按 brake_use × min(制动器最大减速度, 自身抓地) 的减速度向回推，得到现在允许的速度。高于它就制动，低于它就推进。
 *  3. 交通：正前方同一车道内有车且正在接近 → 选一条旁边的车道；两侧都不行 → 不变道并提前减速。超过后、原车道空了再回去。
 *  4. 并排保护：旁边有车时，目标横向位置与它保持间隔（对玩家多留 PACK.player_lat，并按玩家的横向速度预判 PACK.predict_s 秒）。
 *  5. impl-7 起步纪律（calm）：起步后 PACK.calm_s 秒内不主动变线超车、跟车更远、不防守。安全车期间（sc）同样不变线、不防守，速度不超过 vCap。
 *  6. impl-7 脏空气：弯里跟在别人后面时跟车距离 × PACK.dirty_follow（跟太近下压掉、磨胎多）。
 *  7. impl-7 失误：env.mistake 给出的区间里的弯，按 DRIVER_ERR 的倍数“刹晚、冲快”。
 *  8. impl-8 让线：进弯前（或弯中）旁边有车占住了这个弯的内侧、车身不落后我半个车身以上 → 这个弯让出（弯速按 yield_use 规划），跟到它后面。
 *     占着内线的一方不让。玩家招募的车手（spec.pilot = 'driver'）用同一个控制器、同一套规则，只是参数来自车手能力值（config.js DRIVER_RATINGS）。
 *  9. impl-9 天气：弯速与制动按本车的天气修正（c.wx：机械抓地 × k、下压 × d）规划，速度高于滑水起始速度的弯再按滑水后的抓地重算一次。
 *     缠斗规则：脏空气用 c.dirty（按车身外形修正）；宿敌（env.nem，与玩家发生过两次中等以上接触的 AI）对玩家车（others[].me）
 *     更早发起超车（pass_gap × nem_pass）、防守距离 × nem_def、不让线；死守指令（env.hold，玩家车手）：防守距离 × q_def、冷却 × q_cool、不让线、弯速比例 − q_grip。
 */
(function (root) {
  'use strict';
  const tyreGrip = c => M2.tyreGrip ? M2.tyreGrip(c) : M2.tyreFactor(c.wear) * (c.heatK != null ? c.heatK : 1);
  const M2 = root.M2, H = M2.TIME.h_s, { wrapPi } = M2.geomUtil;

  // 道路在弧长 s 处的曲率半径（直线为 Infinity）
  function radiusAt(T, s) { const p = T.primAt(T.norm(s)); return p.kind === 'A' ? p.R : Infinity; }
  const newMem = ctl => ({ r: 0, lastChangeS: -1e9, lane: null, laneGoal: null, passUntilS: -1e9, passing: false, blockedTicks: 0, acc: 0, defLane: null, defUntilS: -1e9, defCoolUntilS: -1e9, defends: 0, yieldUntilS: -1e9, yields: 0, yieldVsIdx: -1 });

  /* 允许的过弯速度：v²/R = use·(g + dk·v²) → v² = use·g·R / (1 − use·dk·R)；分母 ≤ 0 表示下压力足够，不受限 */
  function cornerSpeed(R, g, dk, use) { const den = 1 - use * dk * R; return den <= 1e-6 ? Infinity : Math.sqrt(use * g * R / den); }

  /* policy：决策函数。
   *   c   自身状态 { x, y, th, v, delta, mu, slip, wear, finished }
   *   P   自身车辆参数；d 控制参数（AI_CTL + lane + 车手修正）；lv = { grip_use, brake_use, defend }
   *   mem 自身记忆（newMem）；nowS 当前时刻（秒）；dtS 距上次决策的时间（用于车道平移）
   *   env = { others: [{ s, lat, v, vlat?, pl?, crash? }], vCap?, sc?, calm?, mistake? } */
  function policy(c, T, P, d, mem, nowS, env, lv, dtS) {
    const dmax = P.delta_max_rad, g1 = P.grip != null, HW = T.HW, PK = M2.PACK;
    const bx = c.x + 0.5 * Math.cos(c.th), by = c.y + 0.5 * Math.sin(c.th);
    const pr = T.nearest(bx, by), s = pr.s, lat = pr.lat;
    // impl-12 走线模式（env.line，只在 spec.lines）：车道、交通、并排、超车都改成“相对当前这条线”的横向偏移（0 = 正在线上）；
    //   当前这条线 = 守线（mem.hold，临时的一段）或基线（快线 / 雨线，env.line.B）。没有 env.line 时下面每个量与 impl-11 完全相同。
    const LM = env && env.line ? env.line : null;
    if (LM && mem.hold) { const u = T.fwd(mem.hold.sA, s); if ((u >= mem.hold.uOut && u < T.TOTAL - 5) || env.sc) endHold(mem, nowS, T, s, LM); }
    // impl-12 攻防猜拳（env.du，只在 spec.duel；规则见 config.js M2.DUEL12）：出手 → 招式线；守内线 → 守线；这个弯输了 → 不再守线
    const duE = env && env.du ? env.du : null;
    if (LM && duE && mem.lane != null && !env.sc) duHolds(mem, duE, T, s, c.v, LM, HW - d.edge_margin, nowS);
    const lineE = LM ? (q => (mem.hold ? holdE(mem.hold, T, q) : lnE(LM.B, q))) : null;
    const lineK = LM ? (q => (mem.hold ? holdK(mem.hold, T, q) : lnK(LM.B, q))) : null;
    const latR = LM ? lat - lineE(s) : lat;   // 自己相对这条线的横向偏移
    if (mem.lane == null) {
      if (LM) { mem.lane = Math.max(-HW + d.edge_margin, Math.min(HW - d.edge_margin, lat)) - lineE(s); mem.laneGoal = 0; }
      else { mem.lane = Math.max(-HW + d.edge_margin, Math.min(HW - d.edge_margin, lat)); mem.laneGoal = d.lane; }
    }
    const home = LM ? 0 : d.lane;   // 没事时回到的车道：走线模式 = 线上
    env = env || {};
    const others = env.others || [], calm = !!env.calm, sc = !!env.sc;
    const fol = env.follow || 0;   // impl-11 跟住：前车不变线去超，保持 max(follow_gap_base, fol × v) 的距离
    const BT = M2.BATTLE, nem = !!env.nem, hold = !!env.hold, wx = g1 ? c.wx || null : null, wk = wx ? wx.k : 1;   // impl-9
    const half = T.closed ? T.TOTAL / 2 : Infinity;
    const gapTo = o => { const f = T.closed ? T.fwd(s, o.s) : o.s - s; return f > half ? f - T.TOTAL : f; };
    const latAbs = o => (o.pl && o.vlat ? o.lat + o.vlat * PK.predict_s : o.lat);   // impl-7：玩家的横向位置按横向速度预判
    const oLat = LM ? (o => o.lat - lineE(o.s)) : (o => o.lat);   // impl-12：走线模式下是“它相对我这条线”的偏移
    const latOf = LM ? (o => { const b = oLat(o); return o.pl && o.vlat ? b + o.vlat * PK.predict_s : b; }) : latAbs;
    const laneMax = HW - d.edge_margin;
    const inCorner = radiusAt(T, s) !== Infinity;
    const fMul0 = (calm ? PK.calm_follow : 1) * (inCorner && (c.draft || 0) > 0.3 ? PK.dirty_follow : 1);
    const r7e = env.r7 || null, fMul = r7e && r7e.followK != null ? fMul0 * r7e.followK : fMul0;   // Q18 R7 咬尾施压：跟车距离目标收紧（缺省没有 env.r7）

    // Q11 only: racing room is not emergency room. Never relax pit/SC/calm,
    // narrow/slow corners, actual overlap, unstable cars or heavy braking.
    const body = M2.CAR_BODY, raceGapL = body.width + (env.q11Corner === true && Number.isFinite(env.q11LaneLock) && Number.isFinite(env.q11Clearance) ? Math.max(0.1, env.q11Clearance) : 0.15), horizon = 0.6;
    const cp11 = T.primAt(T.norm(s));
    let raceCorner = env.q11Corner === true && g1 && !sc && !calm && !hold && !fol && !env.letBy &&
      !env.mistake && !c.pit && !c.crash && !c.finished && !c.spin && c.errK == null && !(c.out > 0) &&
      Math.abs(c.beta || 0) < d.beta_lift && c.slip <= d.slip_lift && c.v >= 8 && HW >= 2.2 &&
      cp11.kind === 'A' && cp11.R >= 10;
    if (raceCorner) {
      // Independent clean-line brake envelope: a nearby slower car must not
      // decide whether this is heavy braking. Weather/damage/dirty budget retained.
      const gg = P.grip * tyreGrip(c) * (1 - (c.dmgG || 0)) * wk;
      const dd = P.downforce_k * (1 - M2.DAMAGE.aero_loss * (c.dmgA || 0)) *
        (1 - M2.DIRTY.loss * (c.dirty != null ? c.dirty : (c.draft || 0))) * (wx ? wx.d : 1) * (1 - BT.sd_df * (c.sdr || 0));
      const aq = v => wx && wx.a > 0 && v > wx.v ? 1 - wx.a * Math.min(1, (v - wx.v) / M2.WEATHER.aq_span) : 1;
      const rb = Math.min(1, M2.rearBudget(P, c.wear)), ab = lv.brake_use * Math.min(P.brake_max, gg * aq(c.v));
      const reach11 = Math.min(d.plan_max, c.v * c.v / (2 * Math.max(1, ab)) + d.brake_margin + 6);
      for (let ds = 0; ds <= reach11; ds += d.plan_step) {
        const qs = s + ds, p = T.primAt(T.norm(qs));
        const k = LM ? lineK(qs) : (p.kind === 'A' ? p.sg / Math.max(1, p.R - p.sg * lat) : 0);
        if (!(Math.abs(k) >= (LM ? M2.LINES12.k_min : 1e-9))) continue;
        const R = LM ? Math.max(1, 1 / Math.abs(k) - Math.sign(k) * latR) : 1 / Math.abs(k);
        let vc = cornerSpeed(R, gg * rb, dd * rb, lv.grip_use);
        if (wx && wx.a > 0 && vc > wx.v) { const a = aq(Math.min(vc, wx.v + 2 * M2.WEATHER.aq_span)); vc = Math.max(wx.v, cornerSpeed(R, gg * rb * a, dd * rb * a, lv.grip_use)); }
        if (c.windL3) vc = M2.windPhysics.corner(R, c, P, lv.grip_use, rb, T.norm(qs));
        if (c.v > Math.sqrt(vc * vc + 2 * ab * Math.max(0, ds - d.brake_margin)) + 2) { raceCorner = false; break; }
      }
    }
    const rearThreat11 = o => {
      const g = gapTo(o), closing = c.v - (o.crash ? 0 : o.v);
      return g > 0 && (o.crash || o.v < d.slow_car_v || g < body.length + 0.25 ||
        (closing > 0.3 && g < body.length + d.follow_gap_base + closing * horizon));
    };
    const sideThreat11 = (o, target) => {
      const g = gapTo(o), dv = c.v - o.v;
      if (Math.abs(g) > body.length + 0.35 + Math.abs(dv) * horizon) return false;
      const rel = o.lat - lat, future = rel + ((o.vlat || 0) - (c.latV || 0)) * horizon;
      const targetRel = o.lat + (o.vlat || 0) * horizon - target;
      const crossing = rel * future <= 0 || rel * targetRel <= 0;
      return crossing || Math.min(Math.abs(rel), Math.abs(future), Math.abs(targetRel)) < raceGapL;
    };

    // ---- 交通 ----
    let vFollow = Infinity, blocker = null, duBk = false;   // duBk：impl-12 攻防猜拳，这一刻是不是因为抽中的守方挡路而减速
    const duV = duE && duE.atk && !duE.atk.blk && duE.atk.vi >= 0 ? others[duE.atk.vi] : null;   // impl-12 攻防猜拳：抽中的出手 → 这辆前车按“要超的车”处理（不等接近速度）
    // impl-7：停着的车 / 事故车的识别距离 = slow_car_gap + 自己从当前速度刹停的距离（原来固定 slow_car_gap，高速过来时来不及绕开也来不及刹）
    const aStop = lv.brake_use * (g1 ? Math.min(P.brake_max, P.grip * tyreGrip(c) * wk) : P.decel_brake), parkGap = d.slow_car_gap + c.v * c.v / (2 * Math.max(1, aStop));
    for (const o of others) {
      const g = gapTo(o), closing = c.v - o.v;
      if (g <= 0.3) continue;
      const closingIn = closing > 0.3 && g < d.pass_gap_base * (nem && o.me ? BT.nem_pass : 1) * (env.passK || 1) + d.pass_gap_t * closing, parked = (o.v < d.slow_car_v || o.crash) && g < parkGap;   // impl-11 P2 passK：冲刺中按进攻值更早出线
      if (Math.abs(latOf(o) - latR) < d.traffic_width && ((((closingIn || (o === duV && g < d.pass_gap_base * 2)) && !calm && !sc && (!fol || o === duV))) || parked) && (!blocker || g < blocker.g)) blocker = { o, g };
      if ((calm || sc) && Math.abs(oLat(o) - latR) < d.traffic_width && closingIn && !parked) {   // 起步/安全车期间：不变线，只跟车
        const aBk = lv.brake_use * (g1 ? Math.min(P.brake_max, P.grip * tyreGrip(c) * wk) : P.decel_brake), vb = Math.max(d.crawl_v, o.v);
        vFollow = Math.min(vFollow, Math.sqrt(vb * vb + 2 * aBk * Math.max(0, g - d.follow_gap_base * fMul)));
      }
      if (fol && !calm && !sc && !parked && Math.abs(oLat(o) - latR) < d.traffic_width && g < fol * c.v + 12) {   // impl-11 跟住
        const aBk = lv.brake_use * (g1 ? Math.min(P.brake_max, P.grip * tyreGrip(c) * wk) : P.decel_brake), vb = Math.max(d.crawl_v, o.v);
        vFollow = Math.min(vFollow, Math.sqrt(vb * vb + 2 * aBk * Math.max(0, g - Math.max(d.follow_gap_base * fMul, fol * c.v))));
      }
      if(env.q11NoPass && !parked && g<Math.max(12,c.v*.9)) {
        // Cruising is not permission to sweep past a neighbouring forward car.
        // Ordinary obstacle escape remains available; only our own target changes.
        vFollow=Math.min(vFollow,Math.max(d.crawl_v,o.v+(g-(r7e&&r7e.followK!=null?r7e.followK*Math.max(3,c.v*.25):Math.max(3,c.v*.25)))*.7));
      }
      // 跟车：自己当前所在横向位置的正前方很近处有车 → 目标速度不高于前车
      const clearPass18 = env.q17 === true && env.q15RouteLat && Math.abs(o.lat - c.lat) >= M2.CAR_BODY.width + 0.14;
      if (!clearPass18 && Math.abs(oLat(o) - latR) < d.follow_width && g < (d.follow_gap_base + d.follow_gap_t * c.v) * fMul && (!raceCorner || rearThreat11(o) || o === duV)) { vFollow = Math.min(vFollow, Math.max(d.crawl_v, o.v - d.follow_dv)); if (o === duV) duBk = true; }
    }
    const clearOf = (o, L, ex) => o === ex || !(Math.abs(gapTo(o)) < d.side_clear_gap * (o.pl ? 1.25 : 1) && Math.abs(latOf(o) - L) < d.traffic_width + (o.pl ? PK.player_lat : 0));
    const sideFree = L => others.every(o => clearOf(o, L, null));
    if (blocker) {
      // impl-12 攻防猜拳：挡路的是抽中的守方 → 只从招式那一侧超（晚刹 / 回切 = 这个弯的内侧，外线绕 = 外侧；守方会让到另一侧），
      //   那一侧暂时没空间就沿自己的招式线跟着等（不换到守方要让去的那一侧，免得两车一起漂）。攻防关着时 duV = null，同 impl-11
      const duSide = blocker.o === duV && duE.atk.p ? (duE.atk.mv === 'wide' ? -1 : 1) * duE.atk.p.sg : 0;
      const ol = oLat(blocker.o), cands = duSide ? [ol + duSide * d.pass_offset] : blocker.o.lat > 0 ? [ol - d.pass_offset, ol + d.pass_offset] : [ol + d.pass_offset, ol - d.pass_offset];   // 离路肩更远的一侧优先
      let pick = null;
      for (const L of cands) {
        if (Math.abs(LM ? lineE(blocker.o.s) + L : L) > laneMax) continue;   // impl-12：走线模式按前车那里的绝对横向判断路宽
        if (!others.every(o => clearOf(o, L, blocker.o))) continue;
        pick = L; break;
      }
      if (pick != null) { mem.laneGoal = pick; mem.passing = true; mem.passUntilS = nowS + d.pass_hold_s; }
      else {   // 两侧都不能变道：按自己的制动能力，保证能在前车身后 follow_gap_base 处降到前车速度（不会一头撞上慢车或停着的车）
        mem.blockedTicks += 1;
      }
      // impl-7：选好了旁边的车道也一样——车道平移要时间，横向还没让开前车（间隔 < traffic_width）时，仍保证能在它身后刹到它的速度。
      // 原来“正在变道”就不减速，绕停着的车或慢车时来不及让开就整车顶上去（碰碰车的主要来源之一）。
      const clearBlk18 = env.q17 === true && env.q15RouteLat && Math.abs(blocker.o.lat - c.lat) >= M2.CAR_BODY.width + 0.14;
      if (!clearBlk18 && (pick == null || Math.abs(latOf(blocker.o) - latR) < d.traffic_width)) {
        const aBk = lv.brake_use * (g1 ? Math.min(P.brake_max, P.grip * tyreGrip(c) * wk) : P.decel_brake);
        const vb = Math.max(d.crawl_v, blocker.o.v); vFollow = Math.min(vFollow, Math.sqrt(vb * vb + 2 * aBk * Math.max(0, blocker.g - d.follow_gap_base)));
        if (blocker.o === duV) duBk = true;
      }
    } else if (mem.passing && nowS >= mem.passUntilS && sideFree(home)) { mem.passing = false; mem.laneGoal = home; }
    // impl-6 防守（只有 ai_levels.defend 且车手侵略性够的才防守）：被追近时一次换线护住下一个弯的内侧。impl-7：起步纪律期与安全车期间不防守
    // impl-12 走线模式：换成“守线”——从现在起平滑移到下一个弯的内侧，保持到弯心，再回到快线（mem.hold）
    if ((lv.defend || hold) && !env.q11NoPass && !env.letBy && !duE && g1 && !calm && !sc && !blocker && !mem.passing && nowS >= mem.defCoolUntilS && c.v > d.def_min_v && radiusAt(T, s) === Infinity && !(LM && mem.hold)) {   // impl-11 P2：放他过时不防守；impl-12 攻防猜拳开着时改由猜拳决定守不守
      const chaser = others.find(o => { const g = gapTo(o); return g < -0.5 && g > -d.def_gap * (hold ? BT.q_def * (env.qK || 1) : 1) * (nem && o.me ? BT.nem_def : 1) && o.v - c.v > d.def_close; });   // qK：Q 的防守距离按防守值
      if (chaser) { let side = 0, cp = null; for (let ds = 2; ds <= d.def_look; ds += 2) { const p = T.primAt(T.norm(s + ds)); if (p.kind === 'A') { side = p.sg; cp = p; break; } }
        if (side) { const L = side * laneMax * (LM ? LM.defIn : d.def_inside); if (sideFree(LM ? L - lineE(s) : L) && (!env.axle7Defend || env.axle7Defend(others.indexOf(chaser), cp))) {
          if (LM) { const LN = M2.LINES12; mem.hold = mkDefHold(T, LM.B, s, c.v, cp, L, LN.def_rate, LN.def_min_in, LN.def_out); }
          mem.defLane = L; mem.defUntilS = LM ? nowS + 1e6 : nowS + d.def_hold_s; mem.defCoolUntilS = nowS + d.def_cool_s * (hold ? BT.q_cool : 1); mem.defends += 1; mem.defVsIdx = others.indexOf(chaser); } } }
    }
    if (!LM && mem.defLane != null) { if (nowS < mem.defUntilS && !blocker && !sc) mem.laneGoal = mem.defLane; else { mem.defLane = null; if (!mem.passing) mem.laneGoal = d.lane; } }
    if (sc && !blocker && mem.passing) { mem.passing = false; mem.laneGoal = home; }
    const step = d.lane_rate * (dtS || H), dl = mem.laneGoal - mem.lane;
    mem.lane = Math.abs(dl) <= step ? mem.laneGoal : mem.lane + (dl > 0 ? step : -step);

    // 并排保护：旁边有车时，目标横向位置不越过它（左边有车 → 目标 ≤ 它 − alongside_lat；右边同理）。两边都被夹住时保持当前横向位置。
    // impl-12 走线模式：同时按绝对横向再限一次（hiA / loA），线在前方横扫时也不会把车头拧进旁边的车
    let tgtLane = mem.lane, hiL = Infinity, loL = -Infinity, hiA = Infinity, loA = -Infinity;
    const laneLock11 = env.q11Corner === true && Number.isFinite(env.q11LaneLock) ? Math.max(-laneMax, Math.min(laneMax, env.q11LaneLock)) : null;
    if (laneLock11 != null) tgtLane = LM ? laneLock11 - lineE(s + d.look_base + d.look_gain * c.v) : laneLock11;
    for (const o of others) {
      const targetAbs = LM ? lineE(s + d.look_base + d.look_gain * c.v) + tgtLane : tgtLane;
      const racingRoom = (raceCorner || (laneLock11 != null && HW >= 2.2 && !sc && !calm)) && !sideThreat11(o, targetAbs);
      const g = Math.abs(gapTo(o)), ol = latOf(o), gapL = racingRoom ? raceGapL : d.alongside_lat + (o.pl ? PK.player_lat : 0);
      if (g >= d.alongside_gap * (o.pl ? 1.2 : 1) || (g >= d.alongside_len && Math.abs(oLat(o) - latR) < d.alongside_min_lat)) continue;   // 相隔一个车长以上、又在同一条线上的车是“正前/正后方”，不算“旁边”
      if (oLat(o) > latR) hiL = Math.min(hiL, ol - gapL); else loL = Math.max(loL, ol + gapL);
      if (LM) { const oa = latAbs(o); if (o.lat > lat) hiA = Math.min(hiA, oa - gapL); else loA = Math.max(loA, oa + gapL); }
    }
    if (loL > hiL) tgtLane = latR; else tgtLane = Math.max(loL, Math.min(hiL, tgtLane));
    if (LM) { const e0 = lineE(s); tgtLane = Math.max(-laneMax, Math.min(laneMax, e0 + tgtLane)) - e0; }
    else tgtLane = Math.max(-laneMax, Math.min(laneMax, tgtLane));

    // impl-8 让线：前方 yield_look 内（或脚下）的第一个弯，旁边的车在弯内侧、车身中心不落后我 yield_overlap 以上 → 这个弯让出，保持 yield_hold_s
    if (g1 && !sc && !hold && d.yield_use != null && d.yield_use < 1) {   // impl-9：死守时不让
      let corner = null;
      for (let ds = 0; ds <= d.yield_look; ds += 2) { const p = T.primAt(T.norm(s + ds)); if (p.kind === 'A') { corner = p; break; } }
      if (corner) for (let i = 0; i < others.length; i++) {
        const o = others[i]; if (o.crash || o.v < d.slow_car_v || (nem && o.me)) continue;   // impl-9：宿敌不给玩家让线
        const g = gapTo(o);
        if (g < -d.yield_overlap * (env.battle ? BT.yield_ovl : 1) || g > d.alongside_gap) continue;   // impl-9 缠斗规则：对方几乎完全并排才让（硬碰硬）
        if (corner.sg * (latAbs(o) - lat) < d.yield_lat || Math.abs(o.lat - lat) > d.alongside_lat + 1.2) continue;   // “谁占内线”按绝对横向
        if (raceCorner && !rearThreat11(o) && !sideThreat11(o, LM ? lineE(s + d.look_base + d.look_gain * c.v) + tgtLane : tgtLane)) continue;
        if (nowS >= mem.yieldUntilS) { mem.yields += 1; mem.yieldVsIdx = i; }
        mem.yieldUntilS = nowS + d.yield_hold_s; break;
      }
    }
    const safeRace11 = raceCorner && !others.some(o => rearThreat11(o) || sideThreat11(o, LM ? lineE(s + d.look_base + d.look_gain * c.v) + tgtLane : tgtLane));
    const yieldK = !safeRace11 && nowS < mem.yieldUntilS ? d.yield_use : 1;

    // Q12: recover edge-side Good/pressure through tyres, never by teleport.
    // Light kerb rubbing is retained. Do not sweep across an overlapping car.
    const pressure12 = env.q11Corner && (c.errK != null || (env.mistake && env.mistake.why === 'pressure'));
    const stable12 = g1 && env.q11Corner && (pressure12 || env.q12Good || (c.out - (c.kerb || 0) >= 2));
    const edge12 = HW - M2.CAR_BODY.width / 2 - 0.12;
    const futureLat12 = lat + (c.latV || 0) * 0.4;
    let recover12 = stable12 && (c.out - (c.kerb || 0) >= 2 || Math.abs(futureLat12) > edge12 + 0.12);
    if (recover12) {
      const inward = Math.max(-edge12 + 0.45, Math.min(edge12 - 0.45, lat));
      const clear = !others.some(o => Math.abs(gapTo(o)) < M2.CAR_BODY.length + 0.6 &&
        (o.lat - lat) * (o.lat - inward) <= 0);
      if (clear) {
        tgtLane = LM ? inward - lineE(s + d.look_base + d.look_gain * c.v) : inward;
        mem.acc = 0;
      } else recover12 = false;
    }

    // ---- 转向：纯追踪到目标横向位置上的前视点 ----
    const look = d.look_base + d.look_gain * c.v;
    const q = T.poseAt(s + look);
    let tA = tgtLane;   // 目标点的绝对横向
    if (LM) { tA = Math.max(-laneMax, Math.min(laneMax, lineE(s + look) + tgtLane)); tA = loA > hiA ? lat : Math.max(loA, Math.min(hiA, tA)); }
    const tx = q.x - Math.sin(q.th) * tA, ty = q.y + Math.cos(q.th) * tA;
    const ax = tx - c.x, ay = ty - c.y;
    const alpha = wrapPi(Math.atan2(ay, ax) - c.th), ld = Math.max(1e-6, Math.hypot(ax, ay));
    let want = Math.atan(2 * P.wheelbase * Math.sin(alpha) / ld), lim = dmax;
    if (g1 && c.mu > 0 && c.v > 1) lim = Math.min(dmax, Math.atan(P.wheelbase * d.steer_grip_frac * c.mu / (c.v * c.v)));   // 不要求超过抓地能兑现的转角
    want = Math.max(-lim, Math.min(lim, want));
    // impl-6：甩尾时前轮相对运动方向的有效转角 = δ + steer_couple·β，所以要的车身转角要减去这一部分（AI 会自然反打）
    if (g1 && c.beta) want = Math.max(-dmax, Math.min(dmax, want - M2.SLIDE.steer_couple * c.beta));
    const stepA = dmax / P.t_build_s * Math.max(d.dwell_s, dtS || H);
    let r = 0, bestErr = Infinity, bestNx = c.delta;
    for (const cand of [0, 1, -1]) {
      const tg = cand * dmax, dd = tg - c.delta, nx = Math.abs(dd) <= stepA ? tg : c.delta + (dd > 0 ? stepA : -stepA), err = Math.abs(nx - want);
      if (err < bestErr - 1e-12) { bestErr = err; r = cand; bestNx = nx; }
    }
    mem.acc = Math.max(-2 * stepA, Math.min(2 * stepA, mem.acc + (want - bestNx)));
    if (r === 0 && Math.abs(mem.acc) >= stepA) { r = mem.acc > 0 ? 1 : -1; mem.acc -= r * stepA; }
    if (r !== mem.r && nowS - mem.lastChangeS >= d.dwell_s - 1e-9) { mem.r = r; mem.lastChangeS = nowS; }

    // ---- 踏板：前方弯道的允许速度 ----
    const dmgG = c.dmgG || 0, dmgA = c.dmgA || 0;
    const surface12 = stable12 ? 1 - (1 - M2.SURFACE.grass_grip) *
      ((c.out - (c.kerb || 0)) * (P.grass_pen == null ? 1 : P.grass_pen) + (c.kerb || 0) * (P.kerb_pen == null ? 1 : P.kerb_pen)) / 4 : 1;
    const err12 = stable12 && c.errK != null ? c.errK : 1;
    const gEff = (g1 ? P.grip * tyreGrip(c) * (1 - dmgG) * wk : d.m0_grip) * surface12 * err12;   // impl-9：× 天气抓地倍数
    const dk = (g1 ? P.downforce_k * (1 - M2.DAMAGE.aero_loss * dmgA) * (1 - M2.DIRTY.loss * (c.dirty != null ? c.dirty : (c.draft || 0))) * (wx ? wx.d : 1) * (c.sdr ? 1 - BT.sd_df * c.sdr : 1) : 0) * err12;   // 跟车时下压力按当前脏空气减少；impl-7 前翼损伤；impl-9 雨、侧向尾流
    const AQ = M2.WEATHER, aqAt = v => (wx && wx.a > 0 && v > wx.v ? 1 - wx.a * Math.min(1, (v - wx.v) / AQ.aq_span) : 1);   // impl-9 滑水
    const aB = lv.brake_use * (g1 ? Math.min(P.brake_max, c.windL3 ? M2.windPhysics.mu(c, P) : gEff * aqAt(c.v)) : P.decel_brake);
    const useG = (hold ? lv.grip_use - BT.q_grip : lv.grip_use) * yieldK * (!env.q16 && Math.abs(latR - tgtLane) > d.offline_tol ? d.offline_grip : 1) * (env.letBy ? M2.MANAGER.letby_grip : 1);   // Q16 lane transition curvature is measured directly, not charged twice.
    const rbm = g1 ? Math.min(1, M2.rearBudget(P, c.wear)) : 1;
    const mk = env.mistake, DE = M2.DRIVER_ERR;
    const mkG = mk && mk.why === 'pressure' ? BT.pr_late_grip : DE.late_grip, mkB = mk && mk.why === 'pressure' ? BT.pr_late_brake : DE.late_brake;   // impl-9 压迫失误更重
    let vt = g1 ? Infinity : P.v_max;
    const reach = Math.min(d.plan_max, c.v * c.v / (2 * aB) + d.brake_margin + 6);
    const kMin = LM ? M2.LINES12.k_min : 0;
    for (let ds = 0; ds <= reach; ds += d.plan_step) {
      let R, pid;
      if (LM) {   // impl-12：按这条线的曲率规划（线上每一处 |曲率| ≥ k_min 的点），半径按自己相对线的偏移修正
        const qs = s + ds, k = lineK(qs);
        if (!(Math.abs(k) >= kMin)) continue;
        const e = lineE(qs), off = Math.max(-laneMax, Math.min(laneMax, e + tgtLane)) - e;
        R = Math.max(1, 1 / Math.abs(k) - (k > 0 ? off : -off)); pid = T.primAt(T.norm(qs)).id;
      } else {
        const p = T.primAt(T.norm(s + ds));
        if (p.kind !== 'A' || (!T.closed && s + ds > T.TOTAL)) continue;
        R = Math.max(1, p.R - p.sg * tgtLane); pid = p.id;
      }
      const late = mk && mk.prim === pid;   // impl-7 失误：这个弯按“刹晚、冲快”规划
      const dA = duE && duE.atk && duE.atk.prim === pid ? duE.atk : null, dL = !!duE && duE.lose === pid;   // impl-12 攻防猜拳：出手的这个弯（没抽中 = 被堵住、收油）/ 输掉的这个弯
      const use = Math.min(0.995, useG * (late ? mkG : 1) * (dL ? M2.DUEL12.lose_use : 1) * (dA && dA.blk ? (dA.bu != null ? dA.bu : M2.DUEL12.block_use) : 1));
      const rk12 = env.rk12 || 1;   // Q18 R12.1: the AI drives the same out-in-out line the player's envelope is calibrated to
      let vc = cornerSpeed(R, gEff * rbm, dk * rbm, use);
      if (wx && wx.a > 0 && vc > wx.v) { const q = aqAt(Math.min(vc, wx.v + 2 * AQ.aq_span)); vc = Math.max(wx.v, cornerSpeed(R, gEff * rbm * q, dk * rbm * q, use)); }   // impl-9：滑水后重算一次
      if (c.windL3) vc = M2.windPhysics.corner(R, c, P, use, rbm, T.norm(s + ds));
      if (vc === Infinity) continue;
      vt = Math.min(vt, Math.sqrt(vc * vc + 2 * aB * (late ? mkB : 1) * (dA && !dA.blk && dA.mv === 'late' ? M2.DUEL12.late_brake : 1) * Math.max(0, ds - d.brake_margin)));
    }
    const vtPlan = vt;   // 只按弯道规划的目标速度（还没算交通）
    if (duE) { mem.duVp = vtPlan; mem.duBk = duBk && vFollow < vtPlan; }   // impl-12 攻防猜拳：给 sim 当“攻方不受前车影响时的速度”参照（直道上 = Infinity）；duBk = 这一刻被守方挡住减速
    vt = Math.min(vt, vFollow);
    if (duE && duE.cap != null) vt = Math.min(vt, Math.max(d.crawl_v, duE.cap, M2.DUEL12.lose_floor * vtPlan));   // impl-12 攻防猜拳：这个弯输了 → 让出；不低于自己规划速度 × lose_floor（直道上规划 = 不限 → 不让速），免得被身后堵住的攻方一起拖慢
    if (env.vCap != null) vt = Math.min(vt, env.vCap);
    if (c.finished) vt = Math.min(vt, d.finish_speed);
    let pedal;
    if (c.v > vt + d.hyst) pedal = 'brake';
    else if (c.v < vt - d.hyst) pedal = 'throttle';
    else pedal = c.v < vt ? 'throttle' : 'coast';
    if (g1 && pedal === 'throttle' && c.slip > d.slip_lift) pedal = 'coast';
    if (g1 && pedal === 'throttle' && ((c.ur || 0) > d.ur_lift || Math.abs(c.beta || 0) > d.beta_lift)) pedal = 'coast';
    if (g1 && c.spin) return { r: 0, pedal: 'coast', vt, lane: tgtLane, blocked: !!blocker };
    if(env.q15===true&&g1&&M2.q15Safety){
      const route=q=>{
        const requested=env.q15RouteLat?env.q15RouteLat(q):null;
        if(Number.isFinite(requested))return requested;
        if(laneLock11!=null)return laneLock11;
        const own0=LM?lineE(q)+tgtLane:tgtLane;
        const own=r7e&&r7e.peek?Math.max(-laneMax,Math.min(laneMax,own0+r7e.peek)):own0;   // Q18 R7 咬尾施压：车鼻向一侧探出（只改自己的横向目标）
        // Q18 R6 安全兜底（缺省没有 env.r6Room）：交锋目标车不再锁线，但与玩家车身重叠时，它自己的线不得扫进玩家那一侧的最小间距。
        //   只夹自己的横向目标，仍由原生转向执行；不写位置、不写速度。
        if(env.r6Room){const R=env.r6Room;return Math.max(-laneMax,Math.min(laneMax,R.side>0?Math.max(own,R.lat+R.min):Math.min(own,R.lat-R.min)));}
        return own;
      };
      // Q16 replaces only the obsolete baseline curvature envelope. Keep every
      // traffic, race-control and finish cap; the actual requested route owns
      // both steering and the new grip/preview speed budget.
      const noFollow11 = env.r11 && env.r11.noBrake && radiusAt(T, c.s + 3) === Infinity && radiusAt(T, c.s + 12) === Infinity;   // R11: pulling out in the tow -> no follow cap on the straight
      let externalVt = Math.min(noFollow11 ? Infinity : vFollow, env.vCap == null ? Infinity : env.vCap, c.finished ? d.finish_speed : Infinity);
      if (duE && duE.cap != null) externalVt = Math.min(externalVt, Math.max(d.crawl_v, duE.cap, M2.DUEL12.lose_floor * vtPlan));
      const safetyLV = env.q16 ? Object.assign({}, lv, { grip_use: useG }) : lv;
      const o16 = env.q16 ? (() => { const o = (r7e&&(r7e.gripCap||r7e.brakeRoute||r7e.kapSmoothM) ? Object.assign({ q16:true, q17:env.q17===true, externalVt, legacyVt:vt, legacyPedal:pedal }, r7e.gripCap ? { r7Cap:r7e.gripCap } : {}, r7e.brakeRoute ? { brakeRoute:r7e.brakeRoute } : {}, r7e.kapSmoothM ? { kapSmoothM:r7e.kapSmoothM } : {}, r7e.edgeMuK ? { edgeMuK:r7e.edgeMuK } : {}, r7e.edgeRouteM ? { edgeRouteM:r7e.edgeRouteM } : {}) : { q16:true, q17:env.q17===true, externalVt, legacyVt:vt, legacyPedal:pedal }); return env.r12opt ? Object.assign({}, o, o.r7Cap ? {} : { r7Cap: env.r12opt.cap }, { kapK: env.r12opt.kapK }) : o; })() : null;   // Q18 R12.1: AI corner calibration in the route solver
      return Object.assign(M2.q15Safety.control(c,T,P,d,safetyLV,mem,route,vt,pedal,o16),{lane:tgtLane,blocked:!!blocker});
    }
    if (stable12) {
      // Existing speed-sensitive steering interface: discrete r plus a target
      // cap, native steering rates. Avoid full-lock pulse quantisation at speed.
      const rr = Math.sign(want), rate = dmax / P.t_build_s;
      if (recover12 && c.v > 7) pedal = 'brake';
      // Grass drag can exceed coast recovery at crawl speed; use native
      // traction-limited throttle, not a velocity floor or position adjustment.
      if (recover12 && c.v < 4 && !env.sc && env.vCap == null) pedal = 'throttle';
      mem.r = rr; mem.lastChangeS = nowS;
      mem.q12Control = { pressure: !!pressure12, recovery: !!recover12, lat, futureLat: futureLat12, want, vt };
      return { r: rr, pedal, vt, lane: tgtLane, blocked: !!blocker,
        sa: { cap: Math.abs(want), rin: rate, rout: rate }, tc: true, q12Recover: !!recover12 };
    }
    delete mem.q12Control;
    return { r: mem.r, pedal, vt, lane: tgtLane, blocked: !!blocker };
  }

  /* 其他车辆在赛道上的位置与速度——AI 能看到的全部“他车信息”。维修道里（已离开路面）的车看不到也撞不到，不算。
   * pl = 这辆车是人在开（玩家自己开）：给它多留横向余量、预判它的横向移动。impl-8：玩家的车交给车手开时，它和 AI 一样可预测，不再多留。 */
  function othersOf(c, run) { const o = []; for (const x of run.cars) if (x !== c && !(x.pit && x.pit.ph !== 'out')) o.push({ s: x.s, lat: x.lat, v: x.v, vlat: x.latV || 0, pl: !!x.isPlayer && run.pilot !== 'driver', crash: !!x.crash, me: !!x.isPlayer }); return o; }   // impl-9 me：玩家的车（宿敌只针对它）
  const othersIds = (c, run) => run.cars.filter(x => x !== c && !(x.pit && x.pit.ph !== 'out')).map(x => x.id);

  // ===================== impl-7 车队工程师（策略计算；规则见 config.js ENGINEER） =====================
  /* 单圈用时表（脚本驾驶实测）：有效抓地 → 秒。表外线性外推。 */
  function lapModel(g) {
    const tb = M2.ENGINEER.lap_table;
    if (g <= tb[0][0]) return tb[0][1] + (tb[0][0] - g) * 15;
    for (let i = 1; i < tb.length; i++) if (g <= tb[i][0]) { const a = tb[i - 1], b = tb[i]; return a[1] + (b[1] - a[1]) * (g - a[0]) / (b[0] - a[0]); }
    const l = tb[tb.length - 1]; return l[1] - (g - l[0]) * 0.6;
  }
  const TYRES = ['T1', 'T0', 'T2'];
  /* 这辆车每种配方的 { grip, wr }（wr = 磨损倍数，含赛事磨损倍数与车手保胎；按当前配方的实际倍数折算）。impl-9：含半雨 / 全雨胎（M2.tyreParams） */
  function tyreInfo(c) {
    const key = c.cfg.config_id + '|' + c.P.wear_rate;
    if (c._ti && c._ti.key === key) return c._ti.by;
    const cur = M2.tyreParams(c.cfg.parts, c.tyre || c.cfg.parts.tyre), k = c.P.wear_rate / cur.wear_rate, by = {};
    for (const id of M2.TYRE_ALL) { const p = M2.tyreParams(c.cfg.parts, id); by[id] = { grip: p.grip, wr: p.wear_rate * k }; }
    c._ti = { key, by }; return by;
  }
  /* 车手节奏（加性，秒）：干净圈实测用时 − 表值 的中位数；没有干净圈时用 prior。
   * 用加性而不是乘性：开得慢的车手慢在操作上，轮胎掉速带来的损失并不会跟着成倍放大（乘性会让慢车手每圈都被建议进站）。 */
  function paceOf(c, prior) {
    const L = (c.engLaps || []).map(l => l.t - lapModel(l.g)).filter(Number.isFinite).sort((a, b) => a - b);
    if (!L.length) return prior || 0;
    return L[Math.floor((L.length - 1) / 2)];
  }
  // 基础2：实际驾驶参数选择策略，不读取排名，不改车辆性能。
  const age14Goal = drv => { const X = M2.AGE14, d = drv || {}, w = d.tyre == null ? 1 : d.tyre, ag = d.aggr == null ? 0.5 : d.aggr;
    return w > X.waste_wear || (ag >= X.two_aggr && w >= X.two_wear) ? 2 : 1; };
  function age14StartTyre(drv) { const X = M2.AGE14, d = drv || {}; return age14Goal(d) === 2 ? 'T1' : ((d.tyre == null ? 1 : d.tyre) <= X.hard_wear || (d.aggr == null ? 0.5 : d.aggr) < X.hard_aggr ? 'T2' : 'T0'); }
  /* 基础2合法 stints：入口在线前、服务在线后，本圈结束仍计旧胎。
   * 一停/两停倾向只选计划，该停数内按真实配方抓地/磨损及工程师圈速表最小化时间。
   * 手动打乱计划后可补合规停数；是否执行自动计划由 Run 管理。 */
  function age14Plan(c, run, opt) {
    opt = opt || {};
    if (!run.age14 || c.finished || !c.age14 || !run.T.pit) return null;
    const E = M2.ENGINEER, a = c.age14, lap = Math.max(1, run.lapOf(c)), n = Math.max(0, run.laps - lap), ti = tyreInfo(c), cur = c.tyre || 'T0';
    const caps = run.age14Caps || M2.AGE14.caps, cap = id => caps[id] || caps.T0, pace = paceOf(c, opt.prior), loss = opt.sc ? M2.SC.pit_loss_s : (opt.loss == null ? E.pit_loss_s : opt.loss);
    const per = id => c.q13Tyre ? M2.q13Tyres.predictPerLap(c, id) : E.base_wear * ti[id].wr * (c.wearK == null ? 1 : c.wearK);
    const stint = (k, id, w0) => { let t = 0; for (let i = 0; i < k; i++) t += pace + lapModel(ti[id].grip * (c.q13Tyre ? M2.q13Tyres.wearGrip(Math.min(1, w0 + per(id) * (i + 0.5))) : M2.tyreFactor(Math.min(1, w0 + per(id) * (i + 0.5)))) * (1 - (c.dmgG || 0))) + E.aero_s * (c.dmgA || 0); return t; };
    const memo = {}, fresh = (k, id, stops) => {
      const key = k + '|' + id + '|' + stops; if (key in memo) return memo[key];
      if (stops === 0) return (memo[key] = k <= cap(id) ? { t: stint(k, id, 0), stops: [] } : null);
      let best = null;
      for (let j = 1; j < k && j <= cap(id); j++) for (const to of TYRES) {
        const r = fresh(k - j, to, stops - 1); if (!r) continue;
        const p = { t: stint(j, id, 0) + loss + r.t, stops: [{ j, to }].concat(r.stops.map(s => ({ j: j + s.j, to: s.to }))) };
        if (!best || p.t < best.t - 1e-9) best = p;
      }
      return (memo[key] = best);
    };
    const stayT = stint(n, cur, c.wear), legalStay = a.age + 1 + n <= cap(cur), preferred = Math.max(0, a.goalStops - c.pits.length);
    let best = null, now = null;
    for (const count of [preferred, 0, 1, 2].filter((v, i, ar) => ar.indexOf(v) === i)) {
      if (count === 0 && legalStay) best = { t: stayT, stops: [] };
      if (count > 0) for (let j = 0; j < n && a.age + 1 + j <= cap(cur); j++) for (const to of TYRES) {
        const r = fresh(n - j, to, count - 1); if (!r) continue;
        const p = { t: stint(j, cur, c.wear) + loss + r.t, stops: [{ j, to }].concat(r.stops.map(s => ({ j: j + s.j, to: s.to }))) };
        if (j === 0 && (!now || p.t < now.t)) now = p;
        if (!best || p.t < best.t - 1e-9) best = p;
      }
      if (best) break;
    }
    // 已经被手动拖过上限仍建议下一站，不偷偷减龄或取消罚时。
    if (!best && n > 0) { const to = n <= cap('T0') ? 'T0' : 'T2'; best = { t: loss + stint(n, to, 0), stops: [{ j: 0, to }] }; now = best; }
    if (!best) best = { t: stayT, stops: [] };
    const stops = best.stops.map(s => ({ lap: lap + s.j, to: s.to })), pitNow = lap < run.laps && !!stops.length && stops[0].lap === lap;
    a.plan = stops;
    const out = { lap, n, pitNow, to: stops.length ? stops[0].to : null, gain: now ? stayT - now.t : null,
      best: { t: best.t, stops }, stayT, window: stops.length ? [stops[0].lap, stops[0].lap] : null, sc: !!opt.sc, dmg: !!(c.dmgG || c.dmgA), pace, per: per(cur), loss, wet: false, age14: true };
    if (opt.d1) { out.toNow = now ? now.stops[0].to : out.to; out.d1 = out.toNow ? stint(1, cur, c.wear) - stint(1, out.toNow, 0) : null; }
    return out;
  }
  /* plan(c, run, opt)：剩余比赛的最快方案。opt: { sc, prior }。返回
   *   { lap, n, pitNow, to, gain, best: { t, stops: [{ lap, to }] }, stayT, window: [lapA, lapB] | null, sc, dmg, pace, per, loss } */
  function plan(c, run, opt) {
    if (run.age14) return age14Plan(c, run, opt);
    opt = opt || {};
    const E = M2.ENGINEER, T = run.T, laps = run.laps, lap = run.lapOf(c);
    if (laps == null || !T.pit || c.finished) return null;
    const n = laps - Math.max(1, lap);   // 本圈之后还剩几圈（本圈末是第一次可以进站的时机）
    const ti = tyreInfo(c), cur = c.tyre || 'T0', pace = paceOf(c, opt.prior), dmgG = c.dmgG || 0, dmgA = c.dmgA || 0, dmg = dmgG > 0 || dmgA > 0;
    // impl-9 天气：按预报给出之后每一圈走线上的积水 wl(f)（f = 0 是下一圈）；配方加上半雨 / 全雨；每圈用时 × 天气抓地倍数、磨损 × 过热倍数
    const wet = !!(run.wet && run.wxPlan), TY = wet ? M2.TYRE_ALL : TYRES;
    let fcW = null;
    if (wet) {
      const rt = run.raceTime() || 0, now = M2.weatherAt(run.wxPlan, rt), frac = ((c.dist % T.TOTAL) + T.TOTAL) % T.TOTAL / T.TOTAL;
      const t0 = rt + (1 - frac) * M2.WEATHER.lap_nom_s * (1 + 0.35 * now.Wl);   // impl-12 P4：opt.fcFn = 这辆车自己的预报读法（进站性格 / 看天准头；缺省不给）
      fcW = (opt.fcFn ? opt.fcFn(t0, lap + 1, Math.max(1, n)) : M2.weatherForecast(run.wxPlan, t0, lap + 1, Math.max(1, n))).map(x => (run.wxPlan.v2 ? Math.max(0, Math.min(1, x.Wl + (c.wxRisk || 0) * M2.WEATHER2.ai_risk * 4 * x.p_rain * (1 - x.p_rain))) : x.Wl));
    }
    const wl = f => fcW[Math.max(0, Math.min(fcW.length - 1, f))];
    const hotNow = wet ? M2.wetHot(M2.tyreFamily(cur), c.wloc != null ? c.wloc : 0) : 1;
    const driven = c.dist - c.stintDist0;
    const perMeas = driven > T.TOTAL * 0.5 ? c.wear / driven * T.TOTAL : null;
    const scale = perMeas != null && ti[cur].wr > 0 ? perMeas / (E.base_wear * ti[cur].wr * hotNow) : 1;
    const per = id => scale * E.base_wear * ti[id].wr;
    const lapT = (id, w, dG, dA) => pace + lapModel(ti[id].grip * M2.tyreFactor(Math.min(1, w)) * (1 - dG)) + E.aero_s * dA;
    const stintDry = (k, id, w0, dG, dA) => { let t = 0; const p = per(id); for (let i = 0; i < k; i++) t += lapT(id, w0 + p * (i + 0.5), dG, dA); return t; };
    const stintWet = (k, id, w0, dG, dA, f0) => {
      let t = 0, w = w0; const fam = M2.tyreFamily(id), p0 = per(id);
      for (let i = 0; i < k; i++) { const x = wl(f0 + i), pw = p0 * M2.wetHot(fam, x); t += pace + lapModel(ti[id].grip * M2.tyreFactor(Math.min(1, w + pw / 2)) * (1 - dG) * M2.wetMul(fam, x)) + E.aero_s * dA; w += pw; }
      return t;
    };
    const stint = wet ? stintWet : stintDry;
    const PL = opt.loss != null ? opt.loss : E.pit_loss_s;   // impl-12 P4：opt.loss = 一次进站损失（缺省 ENGINEER.pit_loss_s）
    const lossNow = (opt.sc ? M2.SC.pit_loss_s : PL) + (dmg ? M2.DAMAGE.repair_s : 0), lossLater = PL + (dmg ? M2.DAMAGE.repair_s : 0);
    // 方案按“预计用时 + 每次进站 stop_pen_s”比较（只用来选方案，不计入预计用时）：多停一次要真的快出一截才值得——
    //   同类游戏玩家最反感“连续两圈进站”“为一两秒多停一次”；进站本身还有出站被堵、维修区混乱的风险。
    const obj = p => p.t + E.stop_pen_s * p.stops.length;
    const mand = !!run.pitMand && !(c.pits && c.pits.length) && !c.pit;   // impl-13 P1：正赛必须进站一次——还没进过站时，“一次都不进站”的方案加罚时
    const objM = mand ? (p => obj(p) + (p.stops.length ? 0 : M2.PIT13.mand_pen_s)) : obj;
    const memo = {};
    const fresh = (k, id, stops) => {   // 新胎、无损伤、k 圈、最多 stops 次进站的最快方案
      const key = k + id + stops; if (memo[key]) return memo[key];
      let best = { t: stint(k, id, 0, 0, 0, n - k), stops: [] };
      if (stops > 0) for (let j = 1; j < k; j++) for (const x of TY) {
        const r = fresh(k - j, x, stops - 1), t = stint(j, id, 0, 0, 0, n - k) + PL + r.t;
        const cand = { t, stops: [{ j, to: x }].concat(r.stops.map(s => ({ j: s.j + j, to: s.to }))) };
        if (obj(cand) < obj(best)) best = cand;
      }
      return (memo[key] = best);
    };
    const stayT = stint(n, cur, c.wear, dmgG, dmgA, 0);
    let bestNow = null, bestLater = { t: stayT, stops: [] };
    const byJ = [];
    for (let j = 0; j < n; j++) for (const x of TY) {
      const r = fresh(n - j, x, E.max_stops - 1), t = stint(j, cur, c.wear, dmgG, dmgA, 0) + (j === 0 ? lossNow : lossLater) + r.t;
      const pl = { t, stops: [{ j, to: x }].concat(r.stops.map(s => ({ j: s.j + j, to: s.to }))) };
      if (!byJ[j] || obj(pl) < obj(byJ[j])) byJ[j] = pl;
      if (j === 0) { if (!bestNow || obj(pl) < obj(bestNow)) bestNow = pl; } else if (obj(pl) < objM(bestLater)) bestLater = pl;
    }
    const best = bestNow && obj(bestNow) < objM(bestLater) ? bestNow : bestLater;
    const pitNow = !!bestNow && n >= 1 && obj(bestNow) + E.margin_s < objM(bestLater);
    let window = null;
    for (let j = 0; j < byJ.length; j++) if (byJ[j] && obj(byJ[j]) <= objM(best) + E.window_s) window = window ? [window[0], lap + j] : [lap + j, lap + j];
    if (window && stayT + (mand ? M2.PIT13.mand_pen_s : 0) <= objM(best) + E.window_s) window = null;   // 不停也差不多快：没有“必须进站”的窗口
    const toLap = s => ({ lap: lap + s.j, to: s.to });
    const out = { lap, n, pitNow, to: pitNow ? bestNow.stops[0].to : (best.stops[0] ? best.stops[0].to : null), gain: bestNow ? bestLater.t - bestNow.t : null,
             best: { t: best.t, stops: best.stops.map(toLap) }, stayT, window, sc: !!opt.sc, dmg, pace, per: per(cur), loss: lossNow, wet };
    if (opt.d1) {   // impl-12 P4（缺省没有这两个键）：toNow = 这一圈进站时最好的胎；d1 = 下一圈 当前胎 − 换上 toNow 的新胎 的用时差（> 0 = 换了更快）
      out.toNow = bestNow ? bestNow.stops[0].to : null;
      out.d1 = out.toNow ? stint(1, cur, c.wear, dmgG, dmgA, 0) - stint(1, out.toNow, 0, 0, 0, 0) : null;
    }
    return out;
    }

    /* 进站规则（impl-7：AI 用与玩家工程师同一个 plan）。返回要换的配方 id，或 null（不进站）。 */
    function pitDecide(c, run) {
    if (M2.q13Pit && M2.q13Pit.eligible(run, c)) { M2.q13Pit.call(run, c, false); return c.pitReq; }
    if (run.laps == null || c.finished || run.lapOf(c) < 1) return null;
    const lv = c.ai && c.ai.lv, prior = lv ? 30 * (Math.sqrt(0.9 / Math.max(0.5, lv.grip_use)) - 1) : 0;
    const pl = plan(c, run, { sc: !!run.sc, prior });
    c.eng = pl;
    return pl && pl.pitNow ? pl.to : null;
  }

  /* agent：impl-8 玩家招募的车手（结构与 c.ai 相同：ctl / lv / mem / mistake）；不给时用这辆车自己的 AI。 */
  function decide(c, run, k0, agent) {
    const a = agent || c.ai, ctl = a.ctl || a.def.ctl;
    let lv = a.lv || run.aiLevel;
    if (c.q13Tyre && c.ai) {
      const pace = M2.q13Tyres.pace(c), g = pace === 'save' ? -0.035 : pace === 'push' ? 0.035 : 0;
      lv = Object.assign({}, lv, { grip_use: Math.min(0.99, lv.grip_use + g), brake_use: Math.min(0.99, lv.brake_use + g * 0.7) });
    }
    const env = { others: othersOf(c, run), vCap: c.vCap, sc: !!run.sc, calm: run.calm(), mistake: a.mistake && !a.mistake.done ? a.mistake : null,
                  nem: !!run.battle && !!c.nemesis, hold: (!!run.battle || !!run.manager) && !!c.isPlayer && run.holdUntilK != null && run.k < run.holdUntilK, battle: !!run.battle };   // impl-9；impl-11 P2 经理层下 Q 不要求缠斗规则
    if(run.spec.q15===true){
      env.q15=true;
      env.q16=run.spec.q16===true;
      env.q17=run.spec.q17===true&&!!M2.q17Tune;
      if(M2.q15Duel&&typeof M2.q15Duel.sampleControlLat==='function')env.q15RouteLat=s=>M2.q15Duel.sampleControlLat(run,c,s);
    }
    if (run.energy && c.en && c.en.fol > 0) env.follow = c.en.fol;   // impl-11 跟住战术
    if (run.manager && c.isPlayer && c.en && c.en.mg) { const mg = c.en.mg; if (env.hold) env.qK = mg.qK; if (mg.letBy != null) env.letBy = true; if (c.otOn > 0) env.passK = mg.passK; }   // impl-11 P2 能力值耦合
    if (run.lines) { const ln = lineEnv(c, run, a); if (ln) env.line = ln; }   // impl-12 三条线
    if (c.axle7 && c.axle7.frontBroken) env.axle7Defend = (idx, prim) => run._axleDefend(c, othersIds(c, run)[idx], prim);
    if (run.duel) env.du = run._duEnv(c);   // impl-12 攻防猜拳
    if (env.du && env.du.atk) env.du.atk.vi = othersIds(c, run).indexOf(env.du.atk.vs);
    if (run.spec.q11_duel === true) {
      env.q11Corner = true;
      // sim synchronizes these immediately before decide. Do not call the
      // window state machine a second time (its motion method can emit defense).
      env.q11LaneLock = a.mem.q11LaneLock; env.q11Clearance = a.mem.q11Clearance;
      env.q12Good = !!(run.q11 && run.q11.active && run.q11.active.grade === 'Good' &&
        (c.isPlayer || run.q11.active.targetId === c.id));
      const cruise=a.mem.q11Cruise;
      if(cruise) {
        env.follow=cruise.follow; env.q11NoPass=cruise.noPass;
        if(radiusAt(run.T,c.s+3)===Infinity && radiusAt(run.T,c.s+12)===Infinity) env.vCap=Math.min(env.vCap==null?Infinity:env.vCap,cruise.v);
      }
    }
    if (run.q18R6Room) { const room = run.q18R6Room(c); if (room) env.r6Room = room; }   // Q18 R6：只在 spec.q18_r6 开着时存在
    const q13Control = M2.q13Pit ? M2.q13Pit.control(run, c, ctl, lv, env) : { ctl, lv };
    const ctl14 = run.spec.q14 === true && M2.q14Balance ? M2.q14Balance.control(run,c,q13Control.ctl,q13Control.lv,env) : q13Control;
    // The attacking car yields to the one legal closing move via the same brake/steer policy.
    // Apply after both pace policies so neither can erase a traffic/safety limit.
    if (run.q14 && !c.isPlayer && a.mem.q14Force != null) {
      const f=a.mem.q14Force, cap=typeof f==='number' ? f : (f.targetSpeed??f.vCap??f.cap);
      if (Number.isFinite(cap)) env.vCap=Math.min(env.vCap??Infinity,Math.max(0,cap));
    }
    // Q18 R7（缺省没有 run.q18R7Ctl）：只改控制器的请求量（路线目标、跟车距离、抓地/制动使用比例、踏板），不写位置与速度。
    const r7c = run.q18R7Ctl ? run.q18R7Ctl(c) : null;
    if (r7c) { env.r7 = r7c; if (r7c.route) env.q15RouteLat = r7c.route; }
    // Q18 R11 AI tactics (spec.q18_r11): early pull-out in the tow instead of braking, lift-and-coast only when sealed, resident apex bias
    const t11 = run.r11 && !c.isPlayer ? M2.q18R11.aiTactics(run, c, env, env.others) : null;
    if (run.r11 && run.r11.r12 && M2.Q18R12 && !c.isPlayer && (M2.Q18R12.aiRK !== 1 || M2.Q18R12.aiUseCap > 0.98)) env.r12opt = { kapK: 1 / (M2.Q18R12.aiRK || 1), cap: Math.max(0.98, M2.Q18R12.aiUseCap || 0.98) };   // Q18 R12.1 AI corner calibration (read inside policy)
    if (t11) { env.r11 = t11;
      if (t11.lane != null) { const L0 = env.q15RouteLat, ln = t11.lane; env.q15RouteLat = q => { const b = L0 ? L0(q) : (c.lat || 0); const hard12 = run.r11.r12 && c.ai && c.ai.mem && c.ai.mem.r11 && c.ai.mem.r11.slewK === run.k; const w = hard12 ? 0 : Math.max(0, Math.min(1, (run.T.fwd(c.s, q.s) - 2) / 18)); return b + (ln - b) * (1 - w) + (ln - b) * w * 0; }; }
      else if (t11.dirtyOff) { const L0 = env.q15RouteLat; if (L0) env.q15RouteLat = q => L0(q) + t11.dirtyOff; }
      if (t11.bias && !t11.lane) { const L0 = env.q15RouteLat; if (L0) env.q15RouteLat = q => L0(q) + t11.bias * (M2.q18R11.vSafe && run.T.radiusAt(q.s) !== Infinity ? 1 : 0); } }
    const n0 = a.mem.defends, y0 = a.mem.yields, out = policy(c, run.T, c.P, r7c && r7c.ctl ? r7c.ctl(ctl14.ctl) : ctl14.ctl, a.mem, k0 * H, env, r7c && r7c.lv ? r7c.lv(ctl14.lv) : ctl14.lv, H);
    if (r7c && r7c.post) r7c.post(out);
    if (t11 && t11.lift && out.pedal === 'throttle') { out.pedal = 'coast'; out.tv = undefined; }   // R11 lift-and-coast behind a sealed road (<= 2.2 m/s^2, no brake light)
    if (t11 && t11.slam) { out.pedal = 'brake'; out.bv = 1; out.tv = undefined; }   // R12 brute: slams the brakes behind a closed door (fronts locked)
    if (t11 && t11.late && out.pedal === 'brake') { out.pedal = 'coast'; out.bv = undefined; }   // R12 cracked under pressure: brakes late into the corner
    if (t11 && run.r11.r12 && M2.q18R12.aiAero) M2.q18R12.aiAero(run, c, out);   // R12.1 symmetric X-mode (flag M2.Q18R12.aiX)
    if (t11 && t11.hot && out.pedal === 'brake' && out.bv != null) out.bv = Math.min(1, out.bv * 0.93);   // hot-head: brakes a touch late (1.07 v_safe) -> runs wide / locks occasionally
    // Q18 R6“放弃”：一段时间内不踩推进（可见：不加速）。只把推进改成滑行，制动与转向不动。缺省没有这个键。
    if (a.mem.r6LiftUntilS != null) { if (k0 * H < a.mem.r6LiftUntilS) { if (out.pedal === 'throttle') { out.pedal = 'coast'; out.tv = undefined; } } else delete a.mem.r6LiftUntilS; }
    if (env.line) a.lnView = { B: env.line.B, kind: a.mem.hold ? a.mem.hold.kind : env.line.kind, w: env.line.w };   // 只给快照 / 透视看
    if (a.mem.defends > n0) a.mem.defVs = othersIds(c, run)[a.mem.defVsIdx] || null;
    if (env.du && a.mem.defends > n0 && env.du.defVs) a.mem.defVs = env.du.defVs;   // impl-12：猜拳里的守内线，防的是憋着它的那辆
    if (a.mem.yields > y0) a.mem.yieldVs = othersIds(c, run)[a.mem.yieldVsIdx] || null;
    a.r = out.r; a.pedal = out.pedal;
    return Object.assign({ r: out.r, pedal: out.pedal }, out.sa ? { sa: out.sa, tc: out.tc, q12Recover: out.q12Recover } : {}, run.spec.q15===true&&out.bv!=null?{bv:out.bv}:{}, run.spec.q17===true&&out.tv!=null?{tv:out.tv}:{}, run.spec.q16===true?{q16:true}:{});
  }

  // ===================== impl-12 三条线（spec.lines；规则见 config.js M2.LINES12） =====================
  /* 基线：横向 e(s) = m × e_rl(s)（快线 m = 贴合度 w；雨线 m = rain_rf × w；e_rl = 走线辅助 raceline.js 的外—内—外）。
   * 沿中心线等距取 n 点（间距 TOTAL / n ≈ ds），点 = 中心线 + e × 左法向；曲率 = Menger 三点曲率再做 5 点平滑（与 raceline.js 同一公式）。
   * 只与赛道和 m（量化到 q）有关，按 (赛道, m) 缓存，确定。 */
  const lnCache = {};
  function rlE(G, q, TOTAL) {   // 走线辅助的 e_rl(q)（线性插值，闭环）
    q = ((q % TOTAL) + TOTAL) % TOTAL;
    const s = G.s, e = G.e, n = G.n;
    if (q <= s[0] || q >= s[n - 1]) { const a = s[n - 1], b = s[0] + TOTAL, qq = q <= s[0] ? q + TOTAL : q, k = (qq - a) / Math.max(1e-9, b - a); return e[n - 1] + (e[0] - e[n - 1]) * k; }   // q = s[0] 时按 q + TOTAL 算（k = 1）
    let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (s[m] <= q) lo = m; else hi = m; }
    return e[lo] + (e[hi] - e[lo]) * (q - s[lo]) / Math.max(1e-9, s[hi] - s[lo]);
  }
  function menger(x, y, n, closed) {
    const id = i => (closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))), k0 = new Float64Array(n), kap = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = id(i - 1), b = id(i + 1);
      if (a === i || b === i) { k0[i] = 0; continue; }
      const ax = x[i] - x[a], ay = y[i] - y[a], bx = x[b] - x[i], by = y[b] - y[i];
      const cr = ax * by - ay * bx, la = Math.hypot(ax, ay), lb = Math.hypot(bx, by), lc = Math.hypot(x[b] - x[a], y[b] - y[a]);
      k0[i] = la * lb * lc > 1e-9 ? 2 * cr / (la * lb * lc) : 0;
    }
    if (!closed && n > 2) { k0[0] = k0[1]; k0[n - 1] = k0[n - 2]; }
    for (let i = 0; i < n; i++) kap[i] = (k0[id(i - 2)] + 2 * k0[id(i - 1)] + 3 * k0[i] + 2 * k0[id(i + 1)] + k0[id(i + 2)]) / 9;
    return kap;
  }
  function lineBase(T, m, margin) {   // margin: Q18 R9 only (wide out-in-out line); absent = the original line and cache key
    const LN = M2.LINES12, mq = Math.max(0, Math.min(1, Math.round(m / LN.q) * LN.q)), key = T.id + '|' + T.hash + '|' + mq.toFixed(4) + (margin != null ? '|m' + margin : '');
    if (lnCache[key]) return lnCache[key];
    const G = M2.raceline.geometry(T, margin), n = Math.max(16, Math.round(T.TOTAL / LN.ds)), L = T.TOTAL / n;
    const e = new Float64Array(n), x = new Float64Array(n), y = new Float64Array(n);
    for (let i = 0; i < n; i++) { const s = i * L, q = T.poseAt(s); e[i] = mq * rlE(G, s, T.TOTAL); x[i] = q.x - Math.sin(q.th) * e[i]; y[i] = q.y + Math.cos(q.th) * e[i]; }
    return (lnCache[key] = { key, m: mq, n, L, TOTAL: T.TOTAL, e, x, y, kap: menger(x, y, n, true) });
  }
  const lnAt = (B, arr, s) => { const u = (((s % B.TOTAL) + B.TOTAL) % B.TOTAL) / B.L, i0 = Math.floor(u), f = u - i0, i = i0 % B.n, j = (i + 1) % B.n; return arr[i] + (arr[j] - arr[i]) * f; };
  const lnE = (B, s) => lnAt(B, B.e, s), lnK = (B, s) => lnAt(B, B.kap, s);
  /* 橡胶走线（w = 1 的快线）在 s 处的横向位置：湿路变滑、干线都按它算 */
  const eRubber = (T, s) => lnE(lineBase(T, 1), s);
  /* 临时线（守线；P2 起还有招式线）：从 sA 起 uIn 单位内平滑移到绝对横向 h，保持到 uB（弯心），再用 uOut − uB 单位平滑回到基线 B。
   * 曲率按每 1 单位预先算好（Menger + 平滑），规划弯速时查表。 */
  const smooth01 = x => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  function holdE(Hd, T, s) {
    const u = T.fwd(Hd.sA, s), b = lnE(Hd.B, s);
    if (u >= Hd.uOut) return b;
    if (u < Hd.uIn) { const e0 = Hd.e0 != null ? Hd.e0 : b; return e0 + (Hd.h - e0) * smooth01(u / Hd.uIn); }   // Hd.e0（只有 Q18 R6 的临时线带）：从车当前的横向位置起步，而不是从基线起步
    if (u <= Hd.uB) return Hd.h;
    return Hd.h + (b - Hd.h) * smooth01((u - Hd.uB) / Math.max(1e-6, Hd.uOut - Hd.uB));
  }
  function holdK(Hd, T, s) {
    const u = T.fwd(Hd.sA, s); if (u >= Hd.uOut) return lnK(Hd.B, s);
    const k = Hd.k, i0 = Math.min(k.length - 1, Math.floor(u)), f = u - i0; return k[i0] + (k[Math.min(k.length - 1, i0 + 1)] - k[i0]) * f;
  }
  function mkHold(T, B, kind, sA, uIn, uB, uOut, h, prim, e0) {
    const Hd = { kind, sA, uIn, uB, uOut, h, B, prim }; if (e0 != null) Hd.e0 = e0;
    const n = Math.ceil(uOut) + 3, x = new Float64Array(n), y = new Float64Array(n);
    for (let i = 0; i < n; i++) { const s = sA + i - 1, e = holdE(Hd, T, s), q = T.poseAt(s); x[i] = q.x - Math.sin(q.th) * e; y[i] = q.y + Math.cos(q.th) * e; }
    Hd.k = menger(x, y, n, false).subarray(1);   // Hd.k[j] = u = j 处的曲率
    return Hd;
  }
  /* 守线：下一个弯 p 的内侧 h（绝对横向），从现在（s，车速 v）开始移过去：移动距离按 rate（横向单位/秒）× 车速算，不短于 minIn，
   * 尽量在入弯前到位；保持到弯心（弧段中点），再用 out 单位回到快线 */
  function mkDefHold(T, B, s, v, p, h, rate, minIn, out) {
    const toIn = T.fwd(s, p.s0), uB = T.fwd(s, p.s0 + 0.5 * (p.s1 - p.s0)), b = lnE(B, s);
    let uIn = Math.max(minIn, v * Math.abs(h - b) / Math.max(0.1, rate));
    uIn = Math.min(uIn, Math.max(minIn, toIn), 0.9 * uB);
    return mkHold(T, B, 'def', s, Math.max(1, uIn), uB, uB + out, h, p.id);
  }
  function endHold(mem, nowS, T, s, LM) {
    if (LM && mem.lane != null) { const dd = holdE(mem.hold, T, s) - lnE(LM.B, s); mem.lane += dd; if (mem.passing) mem.laneGoal += dd; }   // 回到基线时横向位置连续（安全车提前结束时也连续）
    mem.hold = null; mem.defLane = null; mem.defUntilS = nowS;
  }
  /* impl-12 攻防猜拳的招式线（M2.DUEL12）：对下一个弯 p（sg = 弯的方向，内侧 = sg 一侧），从现在（s，车速 v）开始：
   *   晚刹 late：移到弯内侧 late_in × 车道上限，保持到弯心，再 out 单位回到基线；
   *   回切 cut：移到外侧 cut_out，保持到弯的前 cut_apex 段，然后在弯里回到基线（晚切弯心），弯尾 + 4 单位完全回到基线；
   *   外线绕 wide：移到外侧 wide_out，保持到出弯，再 out 单位回到基线。
   *   移过去的距离按 rate（横向单位/秒）× 车速，不短于 min_in，尽量在入弯前到位（同守线） */
  function mkAtkHold(T, B, s, v, p, mv, laneMax) {
    const DU = M2.DUEL12, toIn = T.fwd(s, p.s0), L = p.s1 - p.s0, b = lnE(B, s);
    let h, uB, uOut;
    if (mv === 'late') { h = p.sg * laneMax * DU.late_in; uB = T.fwd(s, p.s0 + 0.5 * L); uOut = uB + DU.out; }
    else if (mv === 'cut') { h = -p.sg * laneMax * DU.cut_out; uB = toIn + DU.cut_apex * L; uOut = toIn + L + 4; }
    else { h = -p.sg * laneMax * DU.wide_out; uB = toIn + L; uOut = uB + DU.out; }
    let uIn = Math.max(DU.min_in, v * Math.abs(h - b) / Math.max(0.1, DU.rate));
    uIn = Math.min(uIn, Math.max(DU.min_in, toIn), 0.9 * uB);
    return mkHold(T, B, mv, s, Math.max(1, uIn), uB, Math.max(uB + 1, uOut), h, p.id);
  }
  /* Q18 R6（只在 spec.q18_r6 开着时由交锋层调用；缺省不会走到）：按“可见状态规则”给这辆车建一条原生临时线，
   * 与守线 / 让出线同一套构造（mkDefHold / mkHold）。之后的转向、并排保护、让线、弯速、交通全部仍由 policy 原生决定——
   * 这里不写位置、不写速度、不锁横向目标。kind = 'def'（移到弯内侧 h，保持到弯心，再回快线）/ 'yld'（移到外侧 h，保持到出弯后）。
   * 没有走线的车（慢档对手）退回固定车道模式的防守车道 defLane。 */
  function r6Hold(mem, T, s, v, p, h, nowS, kind, ctl, lat) {
    const LN = M2.LINES12, B = mem.lnB || null;
    if (B) {
      if (mem.hold) endHold(mem, nowS, T, s, { B });
      // 线从车现在的横向位置 e0 起步（相对这条线的偏移归零），所以横移立刻开始、方向单一；
      // 从基线起步的话，线往内移、车相对线的偏移同时往回收，两者会互相抵消（实测 0.8 秒只动 0.02 m）。
      const laneMax = T.HW - ((ctl && ctl.edge_margin) || 0.7), e0 = Math.max(-laneMax, Math.min(laneMax, lat));
      // 守内 / 留外都保持到弯心，过了弯心再用 def_out 单位回快线（与 mkDefHold 同一个口径）
      const mid0 = T.fwd(s, p.s0 + 0.5 * (p.s1 - p.s0)), uB = Math.max(2, mid0 > T.TOTAL / 2 ? 0 : mid0), toIn0 = T.fwd(s, p.s0), toIn = toIn0 > T.TOTAL / 2 ? 0 : toIn0;
      let uIn = Math.max(LN.def_min_in, v * Math.abs(h - e0) / Math.max(0.1, LN.def_rate));
      uIn = Math.min(uIn, Math.max(LN.def_min_in, toIn), 0.9 * uB);
      mem.hold = mkHold(T, B, kind === 'yld' ? 'yld' : 'def', s, Math.max(1, uIn), uB, uB + LN.def_out, h, p.id, e0);
      mem.lane = 0; mem.laneGoal = 0; mem.passing = false;
      mem.defUntilS = nowS + 1e6;
    } else { mem.defLane = h; mem.defUntilS = nowS + ((ctl && ctl.def_hold_s) || 2.2) * 2; }
    mem.defCoolUntilS = nowS + ((ctl && ctl.def_cool_s) || 7);
    return mem.hold ? { line: true, kind: mem.hold.kind, uIn: mem.hold.uIn, uB: mem.hold.uB, uOut: mem.hold.uOut } : { line: false };
  }
  /* policy 开头调用：按 sim 给的 env.du 建临时线（每次出手 / 每次守内线只建一次，按 id 记在 mem 里） */
  function duHolds(mem, du, T, s, v, LM, laneMax, nowS) {
    if (mem.hold && mem.hold.kind === 'yld' && !du.lose) endHold(mem, nowS, T, s, LM);   // 被超过 / 出手结束：不再让
    const H0 = mem.hold;
    if (H0 && H0.kind === 'cut' && !H0.ph2 && du.atk && du.atk.mv === 'cut' && mem.duAtk === du.atk.id) {   // 回切第二段：过了弯的前 cut_apex 段，出弯贴内侧
      const u = T.fwd(H0.sA, s); if (u >= H0.uB && u < H0.uOut) { endHold(mem, nowS, T, s, LM); mem.hold = mkCut2(T, LM.B, s, v, du.atk.p, laneMax); }
    }
    const lp = du.loseP, inL = lp ? T.fwd(lp.s0, s) : 0, pastMid = !!lp && inL < T.TOTAL / 2 && inL >= 0.5 * (lp.s1 - lp.s0);
    if (du.lose && lp && mem.duYld !== du.loseId && !du.atk && (du.loseMv !== 'cut' || pastMid)) {   // 这个弯输了：不再守线，往攻方的另一侧让出；回切 = 守着内线到弯心、出弯被甩到外侧
      if (mem.hold) endHold(mem, nowS, T, s, LM);
      mem.hold = mkYldHold(T, LM.B, s, v, lp, du.loseMv, laneMax); mem.duYld = du.loseId;
      if (mem.passing) { mem.passing = false; mem.laneGoal = 0; }
    } else if (du.atk && mem.duAtk !== du.atk.id && T.fwd(s, du.atk.p.s0) < 80) {
      if (mem.hold) endHold(mem, nowS, T, s, LM);
      mem.hold = mkAtkHold(T, LM.B, s, v, du.atk.p, du.atk.mv, laneMax); mem.duAtk = du.atk.id;
      if (mem.passing) { mem.passing = false; mem.laneGoal = 0; }
    } else if (du.defIn && !du.lose && !du.atk && mem.duDef !== du.defK && T.fwd(s, du.defIn.s0) < 60 && (!mem.hold || mem.hold.kind === 'def')) {
      if (mem.hold) endHold(mem, nowS, T, s, LM);
      const L = du.defIn.sg * laneMax * LM.defIn, LN = M2.LINES12;
      mem.hold = mkDefHold(T, LM.B, s, v, du.defIn, L, LN.def_rate, LN.def_min_in, LN.def_out);
      mem.defLane = L; mem.defUntilS = nowS + 1e6; mem.defends += 1; mem.defVsIdx = -1; mem.duDef = du.defK;
    }
  }
  /* 让出线：攻方晚刹（内侧）→ 让到外侧 yld_out；攻方回切（出弯切内侧）→ 弯心起被甩到外侧 yld_wide；攻方外线绕（外侧）→ 让到内侧 yld_in；
   * 保持到出弯后 yld_ext 单位，再 out 单位回到基线；被超过 / 出手结束时提前收回（duHolds） */
  function mkYldHold(T, B, s, v, p, mv, laneMax) {
    const DU = M2.DUEL12, b = lnE(B, s), toEnd0 = T.fwd(s, p.s1), toEnd = toEnd0 > T.TOTAL / 2 ? 0 : toEnd0;
    const h = mv === 'late' ? -p.sg * laneMax * DU.yld_out : mv === 'cut' ? -p.sg * laneMax * DU.yld_wide : p.sg * laneMax * DU.yld_in;
    const uB = toEnd + DU.yld_ext;
    let uIn = Math.max(DU.min_in, v * Math.abs(h - b) / Math.max(0.1, DU.rate));
    uIn = Math.min(uIn, 0.9 * uB);
    return mkHold(T, B, 'yld', s, Math.max(1, uIn), uB, uB + DU.out, h, p.id);
  }
  /* 回切第二段：从现在起移到弯内侧 cut_in（移过去的距离按 rate × 车速，不长于到弯尾的距离），保持到出弯后 yld_ext 单位，再 out 单位回到基线 */
  function mkCut2(T, B, s, v, p, laneMax) {
    const DU = M2.DUEL12, b = lnE(B, s), toEnd0 = T.fwd(s, p.s1), toEnd = toEnd0 > T.TOTAL / 2 ? 0 : toEnd0, h = p.sg * laneMax * DU.cut_in;
    const uB = toEnd + DU.yld_ext;
    let uIn = Math.max(DU.min_in, v * Math.abs(h - b) / Math.max(0.1, DU.rate));
    uIn = Math.min(uIn, Math.max(DU.min_in, toEnd), 0.9 * uB);
    const Hd = mkHold(T, B, 'cut', s, Math.max(1, uIn), uB, uB + DU.out, h, p.id); Hd.ph2 = true; return Hd;
  }
  /* 车手的贴合度 w 与换雨线门槛：你的车手按能力值（速度 spd、意识 awr），对手按等效速度与失误倾向 */
  function lineSpd(a) { return a.rt ? a.rt.spd : 80 + (a.lv.grip_use - 0.885) / 0.0035; }
  function lineTraits(a) {
    const LN = M2.LINES12, w = Math.max(LN.w_min, Math.min(LN.w_max, LN.w0 + (lineSpd(a) - LN.spd0) * LN.w_per));
    const u = a.rt ? Math.max(0, Math.min(1, 1 - (a.rt.awr - 60) / 39)) : Math.max(0, Math.min(1, (a.drv && a.drv.err != null ? a.drv.err : 0.3) / 0.6));
    return { w, thr: LN.rain_on + LN.rain_spread * u };
  }
  /* decide 调用：这辆车这一刻走哪条基线（慢档对手返回 null = 固定车道）。换基线时把相对偏移换算过去，绝对横向位置连续。
   * 读：橡胶走线上的积水（与人看路面一样能看到）、调试滑块 run.tune。换线记事件 line。 */
  function lineEnv(c, run, a) {
    const LN = M2.LINES12, tu = run.tune || {};
    if (!a.lv || a.lv.id === 0) return null;
    if (a.lnT == null) a.lnT = lineTraits(a);
    const w = Math.max(0, Math.min(1, a.lnT.w * (tu.line_k != null ? tu.line_k : 1)));
    /* impl-12 P4 待办 #13：开分区天气（run.wzS）时看“脚下这个区”和“前方约 1 秒那个区”走线积水的较大者（开进湿区之前就换雨线）；没开分区 = 全场平均，与之前一致 */
    const wzS = run.wzS, Zn = wzS && run.wxPlan ? run.wxPlan.zn : null;
    const wl = !(run.wet && run.wxNow) ? 0 : Zn ? Math.max(wzS[M2.wxz.zoneOf(Zn, c.s)].Wl, wzS[M2.wxz.zoneOf(Zn, c.s + Math.max(10, c.v))].Wl) : run.wxNow.Wl;
    const mem = a.mem, was = !!mem.rain;
    if (!was && wl >= a.lnT.thr) mem.rain = true; else if (was && wl < a.lnT.thr - LN.rain_hyst) mem.rain = false;
    const R9 = run.spec.q18_r9 === true && M2.Q18R9 ? M2.Q18R9 : null;   // Q18 R9: everyone runs the full-width out-in-out line (wet: the rain line, moved out)
    const B = R9 ? lineBase(run.T, mem.rain ? LN.rain_rf : R9.lineW, R9.lineMargin) : lineBase(run.T, mem.rain ? LN.rain_rf * w : w);
    if (mem.lnB && mem.lnB !== B && mem.lane != null && !mem.hold) { const dd = lnE(mem.lnB, c.s) - lnE(B, c.s); mem.lane += dd; if (mem.passing) mem.laneGoal += dd; }
    if (was !== !!mem.rain) { run.lineSw = (run.lineSw || 0) + 1; run._ev('line', { car: c.id, to: mem.rain ? 'rain' : 'fast', wl: +wl.toFixed(3) }); }
    mem.lnB = B;
    return { B, kind: mem.rain ? 'rain' : 'fast', w, defIn: tu.def_in != null ? tu.def_in : LN.def_in };
  }
  /* 调试透视：这辆车前方 dist 单位内它要走的线（绝对坐标点），只读。没有走线（你自己开、慢档）→ null */
  function pathOf(run, c, dist, step) {
    const a = run._agentOf(c); if (!a || !a.lnView || !run.lines) return null;
    const T = run.T, mem = a.mem, B = a.lnView.B, ctl = a.ctl || a.def.ctl, laneMax = T.HW - ctl.edge_margin, pts = [];
    const v = Math.max(4, c.v), rate = ctl.lane_rate;
    for (let u = 0; u <= dist + 1e-9; u += step) {
      const s = c.s + u, e = mem.hold ? holdE(mem.hold, T, s) : lnE(B, s), l0 = mem.lane || 0, lg = mem.laneGoal || 0, dl = lg - l0, mv = rate * u / v;
      const off = Math.abs(dl) <= mv ? lg : l0 + (dl > 0 ? mv : -mv), la = Math.max(-laneMax, Math.min(laneMax, e + off)), q = T.poseAt(s);
      pts.push([q.x - Math.sin(q.th) * la, q.y + Math.cos(q.th) * la]);
    }
    return { kind: a.lnView.kind, pts };
  }
  M2.lines = { base: lineBase, E: lnE, K: lnK, eRubber, holdE, holdK, mkHold, mkDefHold, mkAtkHold, traits: lineTraits, env: lineEnv, pathOf, r6Hold };

  M2.ai = { decide, policy, radiusAt, newMem, cornerSpeed, othersOf, pitDecide, age14StartTyre, age14Goal };
  M2.strategy = { plan, lapModel, paceOf, tyreInfo, age14Plan };
})(typeof globalThis !== 'undefined' ? globalThis : this);
