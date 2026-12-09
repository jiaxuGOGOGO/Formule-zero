/* M2 Integrated Prototype — 集中参数表。
 * 所有后续定向实验只需改动本文件。数值分三类，见 docs/决策记录.md 与 docs/车辆模型与改装_impl-3.md：
 *   [继承] 取自 M1-A-new impl-1.1 (build db73f0c681d9) 的 src/params.js，数值未改；
 *   [M2 暂定] impl-1/2 新增的初始值；
 *   [impl-3 暂定] 本轮新增（车辆模型 G1、六类改装、赛道 B、尾流、接触、磨损、超车统计）。初始值，只验证了方向，未调校，未经人类体验验证。
 */
(function (root) {
  'use strict';
  const M2 = root.M2 = root.M2 || {};
  M2.VERSION = 'Q17 · 弯道与攻防 / M2 Race Lab';
  M2.VERSION_ID = 'M2-Q17';
  M2.LOG_FORMAT = 'm2-session/14';   // R13：+ rules_hash13（摘要+扩展表哈希）、env13（录制环境）、每场 spec_eff13（生效的完整 spec）；字段名不复用。旧 /13 日志照常回放，只在 format 上判为版本不同   // impl-5：spec 可带 laps；轨迹每车多 3 列（增压、电量、进站阶段）；新增 pit_* 事件。impl-6：轨迹每车 16 列（+ 车尾滑移角 β）；spec 可带 wear0 / wear_mul / ai_ids / event；新驾驶键 ShiftLeft（电推）
  M2.LOG_FORMAT = 'm2-session/15';   // Q18 order 2: tick-stamped mode_change input records.
  // impl-7：spec 可带 seed / incidents / strategy / assist；轨迹每车 18 列（+ 事故阶段、损伤）；新增 crash / sc_* / cushion / assist_side / engineer / driver_error 事件
  // impl-8：spec 可带 pilot（'self' 自己开 / 'driver' 车手开）与 driver（车手 id）；新控制键 KeyC（接管 / 交给车手）、ArrowUp/ArrowDown（车手节奏）、Digit1/2/3/0（直接选进站配方 / 取消）；
  //         新增 pilot / pace / yield 事件
  // impl-9：spec 可带 assist.steer（速度感应转向）、battle（缠斗规则）、weather（天气）、setup.ride（离地高度）、start_tyre（起步换雨胎）；
  //         新控制键 KeyE（超车能量）、KeyQ（车手开：死守指令）、Digit4/Digit5（进站换半雨 / 全雨）；新增 ot_* / pressure_error / nemesis / order / weather 事件。
  //         轨迹列数不变（18 列）：天气由 spec 确定地重算（M2.weatherAt）。
  // impl-10：spec.weather 可取 'gamble'（赌天气：雨强连续渐变、积水延迟、只给概率的预报）；spec.assist 可带 escort（护航）/ save（稳车）；
  //         新增 rain_level / near_miss / save / catch 事件。轨迹列数不变；镜头、颤抖、风洞占位只在界面里，不进日志。
  // impl-11：spec 可带 energy（电能博弈层）；车手开时 ArrowLeft/ArrowRight = 部署图、KeyF = 战术（只在电能层开着时；方向键此时不转向）；
  //         新增 en_* 事件；轨迹列数不变（电能层开着时第 o+13 列“电量”记电池能量）。缺省 spec 下与 impl-10 逐位一致。
  //         P2：spec 可带 manager（经理层，要求 energy）与 radio（false = 关无线电）；经理层开着时车手开 KeyZ / KeyX = 回答无线电、KeyQ 不要求 battle；
  //         新增 radio_ask / radio_answer / radio_cancel / mgr_letby / mgr_sync / mgr_slip 事件，order 事件可带 by: 'radio'。
  // impl-12：spec 可带 lines（三条线）、duel（攻防猜拳）、wx_zones（雨分 3 区）、pit_style（进站性格）、pit_boxes（各队维修位）；
  //         界面动作 tune（滑块：value = { key, v }，记进日志、回放重现）；新增 line / tune / duel_* / wx_zone / pit_style 事件。缺省 spec 下与 impl-11 逐位一致。
  // impl-13：spec 可带 tyre13（轮胎按约 12 圈重调：温和掉速、配方差距收窄、雨胎差距压缩）与 pit_mand（正赛 ≥ 9 圈、有维修道时必须进站一次，
  //         不进站完赛罚 15 s；车手开且工程师非 auto 时有默认进站规则）；新增 pit_mand_pen / mand_warn 事件，standings 行与 summary 多 penS / mand。
  //         常量在叠加层 M2.TYRE13 / TYRE_CUR / PIT13 / RACE13（不进回放规则摘要，所以 impl-12 的日志仍能回放）。缺省 spec 下与 impl-12 逐位一致。
  //         P2：spec 可带 wx_ramp（雨先小后大：先下约一圈毛毛雨，积水 ≤ 0.12，干胎仍最快，之后雨才变大）与 wx_tell（雨前 3 圈屏幕中间大字预警、车旁雨钟、雨声）；
  //         新增 wx_warn 事件、快照 wxBig；界面动作 tune 可调 wx_warn_laps / wx_warn_p（M2.TUNE13）。常量在叠加层 M2.WX13 / TUNE13 / TUNE_ALL。

  const deepFreeze = o => { Object.values(o).forEach(v => { if (v && typeof v === 'object') deepFreeze(v); }); return Object.freeze(o); };
  M2.deepFreeze = deepFreeze;

  // ---------------- 车辆 M0（[继承] M1 params.js）：只用于 M1 诊断模式 diag ----------------
  // 运动学自行车模型：没有抓地极限，固定转角下转弯半径与速度无关。诊断模式不接受改装。
  M2.BASE_CAR = deepFreeze({
    wheelbase: 1.0,
    delta_max_rad: Math.atan(0.5),   // 后轴最小转弯半径 2.0
    t_build_s: 0.15,                 // 0 → δmax 时间；施加、回正、反打同一速率
    v_max: 8.0,
    accel_throttle: 4.0,
    decel_coast: 0.8,
    decel_brake: 8.0,
  });

  // ---------------- 车辆 G1（[impl-3 暂定]）：练习与短赛使用。抓地受限的点模型，公式见 sim.js carStepG1 ----------------
  // 单位：长度“单位”（车长 1.5），时间秒。加速度均为 单位/秒²。没有质量参数：所有力都直接写成加速度。
  M2.G1_CAR = deepFreeze({
    wheelbase: 1.0,
    delta_max_rad: Math.atan(0.5),   // [继承] 最大转角；低速最小转弯半径 2.0
    t_build_s: 0.15,                 // [继承] 0 → 最大转角的时间
    grip: 10.0,                      // 新胎、路面上、无下压力时轮胎能提供的最大合加速度（纵向与横向共用，摩擦圆半径）
    wear_rate: 1.0,                  // 轮胎磨损速率倍数
    downforce_k: 0.012,              // 下压力：可用抓地加速度增加 downforce_k·v²
    drag_k: 0.012,                   // 空气阻力减速度 = drag_k·v²
    accel_max: 6.0,                  // 低速推进加速度上限（再乘以 gear）
    power: 75.0,                     // 功率（按单位质量）：推进加速度不超过 power / v
    gear: 1.0,                       // 齿比倍数：低速推进加速度 = accel_max·gear
    v_rev: 21.0,                     // 转速上限对应的速度：从 v_rev − rev_fade 起推进线性减到 0（impl-5：19.6 → 21.0，低阻/尾流不再被“传动”卡住）
    rev_fade: 1.5,
    brake_max: 7.0,                  // 制动器能要求的最大减速度（实际不超过当时的抓地加速度）
    decel_coast: 0.8,                // [继承] 松开踏板时的发动机阻力减速度（经轮胎）
    roll: 0.3,                       // 滚动阻力减速度（常数）
    scrub_k: 1.5,                    // 推头时的附加减速度 = scrub_k·min(slip, 1)
    v_eps: 1.0,                      // power / max(v, v_eps) 的下限
    // ---- impl-5 改装机制（默认值 = 没有这个机制）。全部是挂在 G1 上的乘子/附加项，不改 G1 方程本身 ----
    turbo: 0,                        // 1 = 涡轮：实际功率 = power × (turbo_min + (1 − turbo_min)·增压)，增压 0..1 随持续推进建立
    turbo_spool_s: 1.6, turbo_min: 0.55, turbo_drop_s: 0.35, turbo_draft_k: 1.8, turbo_over: 0.15,   // 建压时间 / 零增压功率比例 / 松油泄压时间 / 尾流中建压加速倍数 / 满尾流时的超压
    ers_cap: 0,                      // 电池容量（能量单位 = 功率 × 秒）。0 = 没有电推
    ers_harvest: 0, ers_power: 0, ers_accel: 0, ers_v_min: 3.0,   // 制动回收比例 / 释放时附加功率 / 释放时附加低速推进加速度 / 释放的最低速度
    regen: 0,                        // 1 = 动能回收制动（与电推组合规则见 resolveParts）
    draft_gain: 1.0, draft_range: 1.0,   // 尾流收益倍数、尾流有效距离倍数
    kerb_pen: 0.5, grass_pen: 1.0,   // 一个车轮在路肩上 = kerb_pen 个车轮在草地上；草地惩罚倍数
    armor: 1.0,                      // 侧面接触时自己承担的减速份额权重（越小越“硬”）
    brake_wear: 1.0,                 // impl-5：制动时的磨损倍数（碳陶晚刹重刹容易锁死、磨出平点）
    // ---- impl-6 车尾滑移层（见 M2.SLIDE 与 sim.js carStepG1 第 (10) 步）----
    rear_k: 1.02,                    // 后轴抓地余量：后轮能承受的合加速度 = μ × rear_k（> 1 = 车尾比车头稳）
    diff_k: 1.3,                     // 差速负载：推进力压在后轮上的倍数（越大越容易“给油甩尾”）
    kerb_rear: 0.18,                 // 两个车轮压路肩时后轴余量减少多少（标准悬挂被路肩弹起）
    brake_rear: 0.35,                // 制动减速度压在后轴上的比例（边刹边转时车尾变轻；碳陶更稳，动能回收更活）
    turbo_amin: 1.0, turbo_kick: 0,  // 涡轮：零增压时低速推进比例；满增压时差速负载额外增加的比例（扭矩冲击）
  });
  M2.G1 = deepFreeze({ slip_cap: 1.0, grip_use_cap: 1.5 });
  // ---------------- 车尾滑移层（impl-6）----------------
  // impl-5 及以前车头方向始终等于运动方向，抓地不足只表现为“弯没转过来”，屏幕上看不出轮胎和差速的状态。
  // impl-6 加一个车身偏航角 β（车身相对运动方向，尾巴向弯外甩为正方向 = 转向方向）：
  //   后轴利用率 u_r = hypot(横向加速度, diff_k·推进加速度) / (μ·rb)，
  //   rb = rear_k × (1 − wear_rear·磨损超过 wear_from 的比例) − kerb_rear·(路肩车轮/2)，再 × (1 − slide_drop·滑移程度)（滑起来更难收回）。
  //   u_r > 1 → β 趋向 gain·(u_r − 1)（朝转向方向，建立时间常数 tau_up）；否则以 tau_down 回正；反打方向时以 tau_cs 回正。
  //   滑移程度 sb = min(1, |β|/beta_ref)：横向加速度 × (1 − lat_loss·sb)（车往弯外跑）、推进 × (1 − drive_loss·sb − ws_loss·(u_r−1))、
  //   附加减速 scrub·sb、附加磨损 k_wear·sb；前轮相对运动方向的有效转角 = δ + steer_couple·β（甩尾时车头已经朝弯内，反打才能走直）。
  //   |β| > spin_at → 打转：方向与踏板失效，β 以 spin_rate 继续转，附加减速 spin_decel；速度 < spin_end_v 或 |β| > spin_max 时停止，车头朝向 = 当时车身朝向。
  // 低速（< fade_v）时 β 的目标按速度线性减小。诊断模式（M0）没有这一层。
  M2.SLIDE = deepFreeze({ gain: 1.2, tau_up: 0.12, tau_down: 0.35, tau_cs: 0.14, beta_ref: 0.5, slide_drop: 0.08,
    wear_rear: 0.15, wear_from: 0.4, lat_loss: 0.15, drive_loss: 0.15, ws_loss: 0.3, drive_floor: 0.5, scrub: 0.8, k_wear: 1.5e-3,
    steer_couple: 0.5, cs_frac: 0.25, lat_share: 0.5, spin_at: 0.62, spin_rate: 3.2, spin_decel: 9.0, spin_end_v: 1.5, spin_max: 2.6, fade_v: 3.0 });

  // 车身几何 [继承]
  M2.CAR_BODY = deepFreeze({
    length: 1.5, width: 0.75, rear_overhang: 0.25, front_overhang: 0.25, roof_height: 0.35,
    wheels: [[0, 0.3], [0, -0.3], [1, 0.3], [1, -0.3]],
    body_center: [0.5, 0],
  });

  // ---------------- 时间与输入 ----------------
  M2.TIME = deepFreeze({
    h_s: 1 / 120,           // [继承] 固定物理步长
    long_frame_ms: 250,     // [继承] 长帧暂停阈值
    max_catchup_ticks: 60,  // [M2 暂定] 单帧最多补算 0.5 s；超过视同长帧（实际上长帧先触发）
  });
  M2.WINDOW = deepFreeze({ min_w: 1024, min_h: 576 });   // [M2 暂定]

  // ---------------- 路面（G1）[impl-3 暂定] ----------------
  // 每有一个车轮参考点在路外，抓地与阻力按 1/4 线性变化（n = 路外车轮数 0..4）：
  //   抓地系数 = 1 − (1 − grass_grip)·n/4；附加阻力减速度 = (grass_roll + grass_lin·v)·n/4。
  // 取代 impl-2 的“离路硬限速 3.0”。离路仍不会结束练习或短赛。诊断模式（M0）没有这些规则。
  M2.SURFACE = deepFreeze({
    offroad_wheels: 4,          // [继承定义] 四个车轮参考点全部在路面外 = “离路”
    grass_grip: 0.55,
    grass_roll: 3.0,
    grass_lin: 0.6,
    gate_margin: 0.75,          // [M2 暂定] 闭环赛道门线段 = 路面半宽 + 此余量
    grass_ramp_v: 1.5,          // [impl-5] 草地滚动阻力在此速度以下按速度渐入
  });

  // ---------------- 轮胎磨损（G1）[impl-5 重做] ----------------
  // wear ∈ [0,1] = 已用掉的轮胎寿命。每秒增加 wear_rate·(k_force·F + k_slip·min(slip,1))，F = 轮胎实际提供的合加速度。
  //   推头（slip）磨得最快：同样的圈速，开得“滑”比开得“顺”更费胎。
  // 抓地系数 M2.tyreFactor(wear)（impl-5，参照 F1 的“线性衰减 → 悬崖”）：
  //   稳定期 wear < cliff_at：1 − lin·wear（缓慢下降，到 cliff_at 时约 −3.6%）；
  //   衰退期（悬崖）wear ≥ cliff_at：再减 cliff·((wear − cliff_at)/(1 − cliff_at))^cliff_pow，磨到头总共 −36%。
  // 抓地下降同时影响转弯、制动和出弯牵引（三者共用摩擦圆）；到了悬崖期制动和牵引也会被轮胎限制。
  // 磨损只在重来或进站换胎时清零；按 T 回到道路不清零。
  M2.WEAR = deepFreeze({ k_force: 8.2e-4, k_slip: 1.2e-2 });
  M2.TYRE = deepFreeze({ lin: 0.06, cliff_at: 0.6, cliff: 0.3, cliff_pow: 1.6,
    phases: [{ id: 'fresh', name: '新胎', until: 0.12 }, { id: 'stable', name: '稳定', until: 0.6 }, { id: 'cliff', name: '衰退（悬崖）', until: 0.82 }, { id: 'dead', name: '磨穿', until: 1.01 }] });
  /* impl-13 轮胎按约 12 圈重调（spec.tyre13；引擎缺省关）。叠加层：不改 M2.TYRE / M2.PARTS / M2.WEATHER（它们在回放的规则摘要里，改了旧日志全判不一致）。
 *   曲线：稳定期 1 − 0.07·wear；磨损 0.6 起衰退，磨到底总共 −14%（impl-12 是 −36%），一圈最多慢约 7.5%（用户 10:59 的 3A“温和”）。
 *   配方（相对零件表的比例）：软胎抓地 11.6 → 10.7、磨损 1.85 → 1.7；硬胎 9.0 → 9.4、0.55 → 0.6。软 / 硬和中性胎每圈差距收窄到约 ±2%（决定 8 = A）。
 *   雨：wet_k 把各配方的湿地抓地倍数向 1 压缩（m' = 1 − k·(1 − m)，三种胎的交叉点不变）；hot 是雨胎在快干路面上的过热磨损（impl-12 最多 ×2.2 / ×3）；aq_k 滑水。
 *   M2.TYRE_CUR 是“当前生效的曲线”：Run 构造和每次 advanceTo 开头按 spec.tyre13 设置。 */
M2.TYRE13 = deepFreeze({ lin: 0.07, cliff_at: 0.6, cliff: 0.07, cliff_pow: 1.5, phases: M2.TYRE.phases,
cmp: { T1: { grip: 10.7 / 11.6, wear: 1.7 / 1.85 }, T2: { grip: 9.4 / 9.0, wear: 0.6 / 0.55 } },
wear_rear: 0.09, wet_k: 0.6, hot: { I: [0.2, 0.3], W: [0.4, 0.5] }, aq_k: 0.08 });   // 湿地标定（q13_wet）：雨战对的胎（全雨）比干地慢约 6–7%、半雨胎约 +12%、干胎约 +27%（新胎，磨损后更多）；雨胎在干路面上过热只 ×1.3 / ×1.5，约 5 圈才磨完
/* impl-13 P1 正赛“必须进站一次”（spec.pit_mand；引擎缺省关；只在圈数 ≥ mand_min_laps 的比赛生效；换过任何一次胎就算）：
 *   没进过站的车完赛时加罚时 mand_pen_s 秒（不改 finishT，名次按 finishT + 罚时排）。
 *   你的车：车手开且你没让工程师自动安排 → 默认规则（一个键都不按时车队的做法）：磨损 ≥ def_wear，或到了倒数第 def_last + 1 圈还没进过站 → 自动请求进站；
 *           自己开 → 不强制，磨损 ≥ warn_wear 或进入最后 warn_last 圈还没进站 → 车下轮胎标签闪 + 一声提示音（每圈一次）。
 *   对手和工程师：plan 里“一次都不进站”的方案加上这笔罚时，所以自然会进站。 */
M2.PIT13 = deepFreeze({ mand_min_laps: 9, mand_pen_s: 15, def_wear: 0.6, def_last: 1, warn_wear: 0.5, warn_last: 3 });
/* 基础2：实际侵略性 / 保胎倍数选一停或两停，不按车 id，不改物理速度。
 * 干赛手动穿雨胎按中胎上限，不能通过配方规避计龄。叠加表不改变旧规则摘要。 */
M2.RULES15 = deepFreeze({ edition: '1.5', pit_guard15: 'final-legal-entry', axle_cycle15: 'activation-not-resume', axle_care15: 'driver-tyre-axle-map' });
// 1.5 物理叠加表：只在会话显式开启 axle_care15 时导出；不进入原 rules_hash。
M2.AXLE_CARE15 = deepFreeze({ rating_min: 40, rating_max: 99, rating_span: 59,
  care_base: 1.15, care_slope: 0.35, care_min: 0.80, care_max: 1.15, neutral: 1,
  native_tyre_base: 1.15, native_tyre_slope: 0.30 });
// Q10-compatible opt-in: old logs retain soft4; new Q12 specs explicitly enable soft5.
M2.SOFT5_Q10 = deepFreeze({ caps: { T1: 5, T0: 6, T2: 7 }, spec_key: 'soft5_q10' });
M2.age14CapsQ10 = spec => spec && (spec.soft5_q10 === true || spec.q12_route != null) ? M2.SOFT5_Q10.caps : M2.AGE14.caps;
M2.Q12_STRATEGY = deepFreeze({ default_route: 'MM', post_finish_s: 35, routes: {
  SH: { name: '软5 → 硬7', start: 'T1', to: 'T2', first: 5, second: 7 },
  HS: { name: '硬7 → 软5', start: 'T2', to: 'T1', first: 7, second: 5 },
  MM: { name: '中6 → 中6', start: 'T0', to: 'T0', first: 6, second: 6 }
} });
M2.AGE14 = deepFreeze({ caps: { T1: 4, T0: 6, T2: 7 }, pen_s: 15, laps: 12,
  two_aggr: 0.65, two_wear: 1, waste_wear: 1.04, hard_wear: 0.92, hard_aggr: 0.4 });
/* impl-13 界面新增的赛制（叠加层；不能往 M2.RACE.formats 里加——它在回放规则摘要里） */
M2.RACE13 = deepFreeze({ default_format: 'main', formats: [{ id: 'main', name: '正赛', laps: 12, note: '12 圈。干地必须进站一次（没进站的完赛加罚时 ' + M2.PIT13.mand_pen_s + ' 秒）；轮胎已按 12 圈调过：磨到底一圈约慢 7.5%，软 / 硬胎和中性胎每圈差约 2%。' }] });
/* impl-13 P2 雨先小后大（spec.wx_ramp）与雨前预警（spec.wx_tell）；引擎缺省关；叠加层，不进回放规则摘要。
 *   毛毛雨阶段（只有 ramp 开才有）：每场雨先下 drizzle_laps 圈（按种子在区间里抽；按名义圈时 lap_nom_s 折算成秒）毛毛雨，这段时间积水从 0 慢慢涨到 w_end（< 干胎与半雨胎的交叉点 0.19，所以干胎仍然最快），
 *     之后才进入原来的雨（v1 阵雨：主雨段原样不动；v2 赌天气：积水涨速不再限）。rain_vis 是 v1 毛毛雨的雨强（只影响雨丝 / 天色 / 声音）。
 *   sw：换胎交叉点（干胎 → 半雨、半雨 → 全雨；P1 实测 0.195 / 0.625，雨钟用；测试里核对）。
 *   预警（wx_tell）：warn_laps 提前几圈（滑块 wx_warn_laps）；warn_p 赌天气里降雨概率达到多少算“预报有雨”（滑块 wx_warn_p）；cancel_p 提示过之后概率跌回多少以下算撤销；
 *     rearm_wl：路面走线积水低于它且没雨，才布防（开局、以及同一场里雨停后第二次来雨）。取干胎与半雨胎的交叉点：路面回到“干胎最快”的区间，
 *     下一场雨就又是要不要换胎的决定，所以要提示（P2 统计时发现原来的 0.08 太严：赌天气种子 23 积水 0.088、预报下一圈 81% 下雨却没提示）。 */
/* impl-13 P3 预约进站与雨天预案（spec.pit_cond；引擎缺省关；叠加层，不进回放规则摘要）。只在有天气、有维修道的闭环正赛里。
 *   预约：穿干胎时按一次半雨 / 全雨键 = “雨到就进”，条件满足后的第一个维修入口自动进站；连按两次 = 这圈就进；第三次取消。
 *     穿雨胎时按干胎键同理 = “路干就进”。按的时候条件已经满足 = 这圈就进（和原来一样）。
 *     条件（不偷看预报，只看天和路面）：“快” = 各区走线积水按最近 rate_s 秒的涨落外推 look 圈，每区用工程师同一张圈速表算两种胎的用时（都按新胎），按区长加权，换上去不慢。
 *       雨到 = 快，或任何一区已连续下雨 ≥ wet_after 圈；路干 = 快，且各区都没在下雨。
 *     wet_after 的来历：雨先小后大时毛毛雨约 1.05–1.3 圈后才变大，而且积水是跳着涨的，只看积水会慢半拍；出站那一圈里大雨占到约 1/3 以上就该换
 *       （半雨在毛毛雨里每圈慢约 0.7 秒，干胎在两区大雨里每圈慢约 1.4 秒），估算约半圈；再用 scripts/q13_pcond_oracle.js（真实天气时间线 + 圈速表理想车，确定性）
 *       在 40 个种子上扫 0.5–1.0：0.7 时阵雨 27 / 30 场正好落在最佳入口（最大差 0.75 秒），赌天气 17 / 21（90% 分位 0.5 秒），两种天气最均衡。
 *     P3 首版用“任何一区有雨就算”，试跑早了约一圈（事后看晚一圈进快 4–7 秒）；第二版只看积水 + 抓地，又晚了一个入口。
 *     【D2 复核（真实整场，20 种子阵雨，只比进站时机、同一种雨胎）】上面 oracle 的圈速表低估了“路面还没湿透就换半雨胎”的代价：0.7 时相对事后最佳中位亏 4.6 秒（90% 分位 12.7 秒），
 *       1.0 → 3.0 / 11.0 秒，1.3 → 0.0 / 5.0 秒（第一个入口进站 19 / 20），所以改成 1.3：毛毛雨阶段不进，等雨真的变大再进。
 *       （理想车 oracle 在 0.7–1.0 更好、1.3 时最大差 3.0 秒，与真实整场不一致——以真实整场为准。）
 *   雨天预案 spec.rain_plan：manual 手动（缺省 = 原来的行为）/ early 抢先 / safe 稳妥 / hold 硬撑。规则与 impl-12 对手的进站性格相同：抢先 = 雨按盖满 3 区算、提前 lead 圈；
 *     稳妥 = 照工程师方案；硬撑 = 换天气胎要下一圈快 ≥ hold_s 秒。只管为天气换胎（干 ↔ 雨），磨损换胎仍归你；你按过进站键或有预约时听你的。比赛中按 6 循环。 */
M2.PITC13 = deepFreeze({ look: 0.5, rate_s: 1, wet_after: 1.3, plans: ['manual', 'early', 'safe', 'hold'], names: { manual: '手动', early: '抢先', safe: '稳妥', hold: '硬撑' }, lead: 0.5, hold_s: 2 });
M2.WX13 = deepFreeze({ drizzle_laps: [1.05, 1.3], w_end: 0.12, rain_vis: 0.22, sw: [0.19, 0.625], warn_laps: 3, warn_p: 0.3, cancel_p: 0.2, rearm_wl: 0.19 });
/* impl-13 P3 D4 车手是你的眼睛（spec.strat13；只在车手开、有经理层无线电时；引擎缺省关；叠加层，不进回放规则摘要）。u(x) = (能力值 − 40) / 59，与 driverParams 同一个换算。
 *   报路面（弹在车上方 + 维修墙，不占请示名额；每区每阵雨一次）：穿干胎、你的车所在处走线积水第一次 ≥ feel_hi − (feel_hi − feel_lo) × u(意识) → “N 区开始滑了”；
 *     穿雨胎、这区没在下雨、穿这套胎时在这区见过积水 ≥ 门槛、之后第一次 < dry_lo + (dry_hi − dry_lo) × u(意识) → “N 区走线开始干了”（没湿过的区不报）。意识高的报得早（毛毛雨 0 → 0.12 约一圈，阿伦约在三成处报，小周约在一半处报）。
 *   报轮胎（干胎，每套胎一次，这套胎至少跑满 tyre_min 圈才估）：按这套胎实测的每圈磨损，估计再过 ≤ tyre_say 圈进入衰退期（磨损 TYRE_CUR.cliff_at），而且剩下的圈数撑不到终点 → “胎还能撑约 N 圈”；
 *     估算误差最多 (1 − u(保胎)) × tyre_err 圈，正负按种子 + 第几套胎哈希（保胎高的报得准）。
 *   请示（占无线电那一格，Z 同意 / X 不同意，timeout_s 秒不回 = 车手自己的判断；天气和轮胎请示每场最多 max 次，和经理的 4 次分开算；离维修入口不到 timeout_s + 1 秒不问，等过了入口再问）：
 *     wx_in 穿干胎、没有预约、雨天预案是手动、没在等进站换雨胎，车手报过“开始滑了”→“这圈进站换半雨？”。
 *       车手自己的判断 = 预约进站同一条“雨到”条件（换上去不慢，或任何一区连续下雨 ≥ wet_after 圈），意识低的晚 lag × (1 − u) 圈。你回“先不换”后他的判断变成“换” → 再问一次（每阵雨最多问两次）。
 *     wx_out 穿雨胎、报过“走线开始干了”、各区都停了雨 → “这圈换回干胎？”；他的判断 = “路干”条件。同样最多两次。
 *     tyre 干地、没在下雨、没有进站请求、胎进入衰退期、还剩 ≥ tyre_left 圈 → “胎开始掉了，还剩 N 圈：这圈进站换新胎？”；他的判断 = 工程师方案（plan.pitNow）。每套胎一次。
 *       必须进站规则开着、还没进过站时不问（那一次由默认规则在下一个决策点叫进站，先问再被叫进去会自相矛盾）。
 *   Z = 这圈进站（同按两下进站键：取消预约，请求记 by 'radio'）；X = 不进。 */
M2.STRAT13 = deepFreeze({ feel_lo: 0.03, feel_hi: 0.09, dry_lo: 0.15, dry_hi: 0.25, tyre_say: 2, tyre_err: 1, tyre_min: 1, tyre_left: 3, max: 3, timeout_s: 6, lag: 0.5,
  kinds: { wx_in: { q: '这圈进站换半雨？', z: '进站换雨胎', x: '先不换' }, wx_out: { q: '这圈换回干胎？', z: '换干胎', x: '再等等' }, tyre: { q: '这圈进站换新胎？', z: '进站换新胎', x: '撑到终点' } } });
M2.TYRE_CUR = M2.TYRE;
/* impl-13 P3 D2 极致游戏性（spec.punch13；引擎缺省关；叠加层，不进回放规则摘要；用户 11-29 22:51 决定 9）。要求 tyre13；其中车手差距压缩与过热只在车手开（strat13 的车手）时生效。
 *   TYRE13P：新胎红利曲线（折线表 pts = [磨损, 抓地倍数]，只在 punch13 时用）。f(0) = 1.05 是新胎红利，磨一半（0.5）降到 0.905，磨到底 0.86（总降幅与 TYRE13 同量级：磨到底仍约慢 7.5%）。
 *     实测（q13_punch.js fcurve）：车手开的车在抓地倍数 ≥ 0.91 时几乎不掉圈速（车手只用了约 0.91 的抓地，有余量），低于它才快速变慢——所以曲线前段陡、后段平，换新胎才有“肉眼可见”的 0.8–1.0 秒。磨损速度整体 × cmp.*.wear。
 *   pace：你的车手的三档节奏（只作用于你的车手，对手按标准档，不受影响）；grip_cap 放宽 driverParams 的抓地使用率上限（原 0.975 会把速度高的车手的进攻档封顶）。
 *   heat：过热。进攻时 c.heat 升（rise_s 秒到 1，× (1 + heat_tyr × (0.5 − u(保胎)))），标准降（cool_s 秒从 1 到 0）、保胎更快、贴着前车尾流（draft > dr_min）× cool_dr；
 *         ≥ 1 过热（抓地 × (1 − pen)、失误倾向 × err_k）直到降到 off 以下；warn 以上车手弹字。
 *   duel：新胎打旧胎：攻防猜拳里成功率 + tyre_k × clamp(tyreFactor(攻) / tyreFactor(守) − 1, −tyre_max / 2, tyre_max)；出手触发的“对方胎比我旧”门槛降到 wear_d。
 *   drv：车手差距压缩：spd / brk 向 ref 收缩 spd_k / brk_k，tyr 的磨损倍数差收缩 tyr_k；战术适配：push_atk（进攻档加成 × (1 − push_atk / 2 + push_atk × u(进攻))）。 */
M2.TYRE13P = deepFreeze(Object.assign({}, M2.TYRE13, { lin: 0.1, cliff_at: 0.45, cliff: 0.04, cliff_pow: 1.5,   // lin / cliff / cliff_at 只给界面文字与“衰退期”判断用；曲线本身读 pts
  pts: [[0, 1.05], [0.12, 1.02], [0.25, 0.965], [0.4, 0.925], [0.5, 0.905], [0.65, 0.89], [0.8, 0.875], [1, 0.86]],
  phases: [{ id: 'fresh', name: '新胎红利', until: 0.2 }, { id: 'stable', name: '稳定', until: 0.45 }, { id: 'cliff', name: '衰退', until: 0.8 }, { id: 'dead', name: '磨穿', until: 1.01 }],
  cmp: { T0: { grip: 1, wear: 1.15 }, T1: { grip: 10.7 / 11.6, wear: 1.7 / 1.85 * 1.15 }, T2: { grip: 9.4 / 9.0, wear: 0.6 / 0.55 * 1.15 } } }));
M2.PUNCH13 = deepFreeze({
  pace: { save: { name: '保胎', grip: -0.05, brake: -0.035, wear: 0.72, aggr: -0.25, err: 0.6, bm: 0.8, lift: 0.92 },   // 实测（q13_punch fcurve，D1 / D3 平均）：进攻比标准每圈快约 0.5 s，保胎慢约 0.1–0.15 s
          std: { name: '标准', grip: -0.04, brake: -0.03, wear: 1, aggr: 0, err: 1, bm: 0.35, lift: 0.95 },
          push: { name: '进攻', grip: 0.03, brake: 0.02, wear: 1.5, aggr: 0.3, err: 1.4, bm: -0.3, lift: 1.08 } },
  grip_cap: 0.99,
  heat: { rise_s: 56, cool_s: 62, cool_save_k: 1.6, cool_dr_k: 2.4, dr_min: 0.25, off: 0.45, warn: 0.72, pen: 0.10, err_k: 1.6, heat_tyr: 0.6, heat_w: 1, heat_w0: 0.35 },   // heat_w：升温速度 × (1 + heat_w × (磨损 − heat_w0))——新胎能多推一会儿，旧胎一推就烫
  fresh: { k: 0.25, w: 0.5, atk: 0.5 },   // 新胎爆发：进攻档 + 新胎（磨损 < w）：抓地 × (1 + k × (1 − 磨损 / w) × (1 − atk / 2 + atk × u(进攻)))，借 c.heatK 乘进抓地；旧胎推不出这一截
  duel: { tyre_k: 2.0, tyre_max: 0.15, wear_d: 0.12 },
  drv: { ref: { spd: 86, brk: 85.8, tyr: 72.7 }, spd_k: 0.55, brk_k: 0.55, tyr_k: 0.6, push_atk: 0.5 },   // ref = M2.DRIVERS 六人均值
  /* hl：经理“高光战机提示器”（要求 punch13 + 经理层 + 车手开）。只在胜负手窗口弹请示：后车新胎杀来 / 胎烫了跟车保胎 / 刚换新胎追旧胎 / 抢先进站翻前车；
   *   每场最多 max 次、两次之间隔 gap_laps 圈；loss_k × w^loss_p = 磨损 w 的一套胎比新胎每圈慢多少秒（q13_punch fcurve 拟合，仅用来写提示文字里的“每圈快约几秒”）。 */
  hl: { max: 5, gap_laps: 1, timeout_s: 6, loss_k: 2.4, loss_p: 1.1,
        incoming: { dt_max: 2.5, d_min: 0.5 }, tow: { heat_min: 0.55, dt_max: 1.0, laps: 1 }, burst: { dt_max: 3.0, fw_min: 0.35, d_min: 0.5, laps: 2, me_max: 0.15 },
        under: { dt_max: 2.5, fw_min: 0.4, me_min: 0.45, d_min: 0.45, left_min: 4, left_max: 6, gain_min: 2.0 },
        kinds: { incoming: { z: '死守', x: '让路保胎' }, tow: { z: '跟车保胎', x: '继续进攻' }, burst: { z: '进攻追他', x: '保持标准' }, under: { z: '进站换新胎', x: '再等等' } } } });
/* impl-13 P4 D3 明确反馈（spec.fb13；引擎缺省关；要求 strat13 + punch13，只在车手开时说话）。只记录和说话，不改物理量、不抽随机数。
 *   gain：节奏档相对标准档每圈圈速的估算（秒，正 = 更快）。进攻 = push_mid + (push_new − push_mid) × max(0, 1 − 磨损 / mid_w)；保胎 = −save_cost。
 *         数字取自 q13_punch fcurve 实测（D1 / D3 平均）：进攻新胎快约 1.5 s、磨半后约 0.5 s；保胎慢约 0.15 s。
 *   gain_near：前后 near_dt 秒内有车时用的估算（秒，正 = 更快）。来源 q13_fbacc.js（6 车手 × 种子 1–8 × 第 2–4 圈整圈临时进攻 / 保胎，同一场对比基线圈，各 144 次）：进攻 +0.28 ± 0.15、保胎 +0.15 ± 0.11（95% 区间；种子 1–4 与 5–8 分开看差别大：进攻 +0.47 / +0.08，说明单圈噪声（标准差 0.7–0.9 s）比效果还大）；保胎档失误倍数 0.6、进攻档 1.4，再加上被前车挡着，进攻的纯圈速兑现不了多少；
 *         没人时仍用上面 gain（单车账），比赛里几乎遇不到这种圈，没有在比赛里验证过。
 *   wear_lap：这套胎还没跑满 0.7 圈、没有实测磨损速度时，标准档每圈约磨多少；say_gap_s：车上方两条弹字至少隔多少秒（连按只说最后一条）；
 *   near_dt：前后多少秒内没人算“没人可打”；settle_dt：过线报账里“差不多”的秒数门槛。 */
M2.FB13 = deepFreeze({ gain: { push_new: 1.5, push_mid: 0.5, mid_w: 0.5, save_cost: 0.15 }, gain_near: { push: 0.3, save: 0.15 }, wear_lap: 0.085, say_gap_s: 2, near_dt: 3, settle_dt: 0.3, lag_s: 0.5 });
M2.useTyre13 = (on, punch) => { M2.TYRE_CUR = on ? (punch ? M2.TYRE13P : M2.TYRE13) : M2.TYRE; };
/* 把干地配方的抓地 / 磨损按 TYRE_CUR.cmp 的比例缩放（没有 cmp 或不是干地配方 → 原样返回同一个对象） */
M2.tyreScale = (p, id) => { const c = M2.TYRE_CUR.cmp && M2.TYRE_CUR.cmp[id]; if (!c) return p; return Object.freeze(Object.assign({}, p, { grip: p.grip * c.grip, wear_rate: p.wear_rate * c.wear })); };
M2.tyreFactor = w => { const T = M2.TYRE_CUR, x = Math.max(0, Math.min(1, w || 0)); if (T.pts) { const P = T.pts; if (x <= P[0][0]) return P[0][1]; for (let i = 1; i < P.length; i++) if (x <= P[i][0]) return P[i - 1][1] + (P[i][1] - P[i - 1][1]) * (x - P[i - 1][0]) / (P[i][0] - P[i - 1][0]); return P[P.length - 1][1]; } let f = 1 - T.lin * x; if (x > T.cliff_at) f -= T.cliff * Math.pow((x - T.cliff_at) / (1 - T.cliff_at), T.cliff_pow); return f; };   // pts：impl-13 punch13 的折线曲线（缺省曲线没有这个键 → 逐位不变），见上面 TYRE13P
  M2.tyrePhase = w => M2.TYRE_CUR.phases.find(p => (w || 0) < p.until) || M2.TYRE_CUR.phases[M2.TYRE_CUR.phases.length - 1];

  // ---------------- 进站（维修道）[impl-5] ----------------
  // 维修道在主直道外侧（与路面之间有维修墙）。请求进站（玩家按 P 选择要换的配方；AI 按明文规则）后，
  // 车身中心沿赛道越过 s_in 的那一刻开始由维修区规则接管（与 F1 游戏一样自动驾驶，玩家按键暂时不起作用）：
  //   s_in → s_in+taper：横向移到维修道、减速到限速 limit_v；限速行驶到 s_box 停下；静止 stop_s 秒换胎（磨损清零、换配方）；
  //   起步到限速，s_out−taper → s_out 横向并回路面右侧，在 s_out 以当时速度交还控制。
  // 维修道内的车：不参与接触与尾流，不算离路；照常过门（起终点线横跨维修道）。最后一圈不能进站。
  M2.PIT = deepFreeze({ limit_v: 10.0, stop_s: 2.2, decel: 8.0, box_decel: 6.0, accel: 5.0, exit_lat_in: 1.0, overtake_window_s: 3.0 });

  // ---------------- 尾流（G1）[impl-3 暂定]，玩家与 AI 同一条规则 ----------------
  // 以自己的车身中心为原点、车头方向为前：前车车身中心在前方 d ∈ [d_min, d_max]、横向偏移 < lat_max、
  // 两车朝向夹角余弦 ≥ heading_cos、前车速度 ≥ lead_v_min 时有尾流。
  // 强度 draft = 纵向系数 × 横向系数（各自 1 → 0 线性），取所有前车中的最大值；空气阻力乘以 (1 − max_reduction·draft_gain·draft)。
  // impl-5：后车的 d_full / d_max 乘以自己的 draft_range（破风尾翼更远就能吃到尾流），draft_gain 放大收益（上限 max_total）。
  M2.DRAFT = deepFreeze({ d_min: 1.0, d_full: 4.0, d_max: 10.0, lat_full: 0.5, lat_max: 1.1, heading_cos: 0.85, lead_v_min: 6.0, max_reduction: 0.30, count_threshold: 0.3 });
  // 脏空气（impl-5，参照 F1：跟在前车后面时翼片依赖的气流被打乱，下压力大幅损失）：同一个尾流强度 draft 下，
  // 下压带来的那部分抓地乘以 (1 − loss·draft)。直道上尾流是好处，弯里跟车是坏处；下压越大的车越吃亏。
  // impl-7：弯中跟车（脏空气）还会多磨胎：磨损 × (1 + wear·draft·弯中程度)，弯中程度 = min(1, |横向加速度| / (0.5·μ))。跟太近太久，轮胎先垮。
  M2.DIRTY = deepFreeze({ loss: 0.4, wear: 0.35 });

  // ---------------- 车与车接触（G1）[impl-3 暂定]。明文规则，不是刚体求解 ----------------
  // 每辆车 = 沿车身的 3 个圆（半径 = 半车宽）。每个 tick 末按车辆序号检查每一对；重叠时：
  //  1) 位置：两车沿接触法线各退开一半穿入深度（只改位置，不改朝向）；
  //  2) 速度（只在两车相互接近时）：
  //     追尾（某车的车头方向与法线夹角余弦 ≥ front_cos）：该车速度降到 rear_keep × 前车沿该车车头方向的速度；
  //         若两车大致同向，前车速度增加 bump × 后车损失的速度；
  //     侧碰（两车都不是用车头撞）：这一对车刚碰上的那个 tick（上一 tick 没有接触），两车一共损失 side_loss × 接近速度（沿法线），
  //         按各自车头朝向对方的程度（车头方向与法线夹角的余弦，负值按 0）分摊；
  //         之后只要还贴着并且还在互相挤，每辆车受到 side_scrub × 该余弦 的减速度。
  //  速度总和不会增加。日志 contact 事件对每一对车至少间隔 log_gap_ticks。
  M2.CONTACT = deepFreeze({ circle_x: [0.125, 0.5, 0.875], radius: 0.375, iterations: 2, front_cos: 0.766, rear_keep: 0.97, bump: 0.30, side_loss: 0.50, side_scrub: 6.0, log_gap_ticks: 30 });
  /* impl-7 接触分级（替换 impl-6 的“推开 + 减速”的速度部分；位置推开不变）。按“刚碰上那一刻的接近速度”vn 分三档：
   *   轻擦 vn < light_v：追尾 → 后车降到前车速度（不再把前车往前顶：bump 不用）；侧碰 → 两车只损失 side_loss_light × vn，
   *     车头朝对方的那辆车朝向往平行方向偏 glance × 夹角（最多 glance_max）——擦一下就分开，不会顶着对方一直挤（impl-6 的“碰碰车”）。
   *     持续挤靠：减速度 side_scrub_light（impl-6 为 6），车头以 glance_rate（弧度/秒）继续往平行方向回正。
   *   中等 light_v ≤ vn < heavy_v：追尾 → 后车降到 rear_keep_mid × 前车速度、前翼受损（下压 −aero_hit·…，见 DAMAGE）；被撞的车车尾被撞歪 kick_mid（弧度，β 冲量，能反打收回）；
   *     侧碰 → 两车损失 side_loss × vn，各自车尾被撞歪 kick_side，车头撞人的那辆前翼受损。
   *   重撞 vn ≥ heavy_v（侧面 T 字撞 ≥ tbone_v）——谁撞人谁出事（同类游戏玩家最反感“被 AI 撞了还要自己吃亏”）：
   *     车头撞上去的那辆车进入事故（CRASH，夸张的打转、腾空、翻滚），前翼报废、速度 × hitter_keep，出动安全车；
   *     被撞的车车尾被狠狠撞歪 kick_heavy（β 冲量，可能打转），追尾时速度 × victim_keep、侧碰时损失 side_loss × vn / 2，但不出局。
   * 起步保护期（车群保护开启、起步纪律期 PACK.calm_s 内）：涉及玩家的接触最多算轻擦——不受损、不打转、不翻车（仍然推开，不穿车）。
   * 近身缓冲（cushion）：两车还没碰上、后车在前车正后方（横向重叠）、车头到车尾的距离 < cushion_d 且正在接近时，后车得到附加减速度
   *   a = min(cushion_amax, 接近速度² / (2·max(距离, 0.05)))，刚好在碰上之前把接近速度消掉。接近速度太大（缓冲不够）时仍会撞上。玩家与 AI 同一规则。
   * 事故中、维修道里的车不参与接触（事故车相当于停在路边，其他车穿过不会再连环相撞）。 */
  M2.CONTACT2 = deepFreeze({ light_v: 2.6, heavy_v: 7.5, tbone_v: 6.5, flip_v: 9.0, side_loss_light: 0.12, side_scrub_light: 1.5, glance: 0.6, glance_max: 0.12, glance_rate: 0.8,
    rear_keep_mid: 0.9, kick_mid: 0.42, kick_side: 0.22, hitter_keep: 0.45, kick_heavy: 0.6, victim_keep: 0.85,
    cushion_d: 1.5, cushion_amax: 14.0, cushion_lat: 0.95, cushion_log_s: 1.0 });
  /* impl-7 事故（翻车）：夸张的简化版，不是刚体。车辆进入事故后：方向与踏板失效；先腾空（初速 vz，重力 g，绕车身纵轴翻滚 roll_rate，绕竖轴打转 yaw_rate），
   *   落地后滑行（减速度 slide_decel），翻滚角收回到最近的整圈（四轮着地）；停下后静止 hold_s 秒，然后用“回到道路”的同一规则放回赛道（计一次恢复），带着重损伤。
   *   腾空/翻滚只是显示（核心算出、日志可回放）；对其他车的影响只有“它停在那里”。 */
  M2.CRASH = deepFreeze({ vz: 3.6, vz_flip: 5.2, g: 13.0, roll_rate: 9.5, yaw_rate: 6.0, air_decel: 3.0, slide_decel: 10.0, rest_v: 0.25, hold_s: 2.6, settle_s: 0.35 });
  /* impl-7 损伤：aero = 前翼/尾翼损失（0..1，下压 × (1 − aero_loss·aero)），grip = 车身/悬挂损伤（抓地 × (1 − grip)）。进站时一并修好，停车时间多 repair_s。 */
  M2.DAMAGE = deepFreeze({ aero_loss: 0.6, aero_hit: 0.5, crash_aero: 1.0, crash_grip: 0.08, repair_s: 3.0 });
  /* impl-7 安全车（SC）。出动原因：重撞事故、赛道上的单车事故（INCIDENTS）。规则：
   *   安全车出现在领跑车前方 spawn_ahead 处的中心线上，以 v_sc（弯中按 sc_grip 的弯速）行驶；领跑车离它太远（> wait_gap）时它减速等车队。
   *   全部在赛道上的车（不含维修道、事故中的车）按比赛距离排成一队，每辆车被限速到 前车速度 + k_gap·(间距 − queue_gap)，不超过 v_catch：
   *   追上车队、保持 queue_gap 的间距、不能超车（玩家也一样：这是限速器，方向和刹车仍由你控制）。安全车期间的换位不算超车。
   *   出动满 min_s 秒且没有事故车后宣布“安全车本圈进站”；安全车开到维修道入口时离开，领跑车以 v_lead 带队，越过起终点线 → 绿旗，恢复比赛。
   *   维修道限速 10 与安全车速度相近，所以安全车期间进站只损失约 pit_loss_s 秒（平时约 6.5 秒）——这就是“安全车窗口”。
   *   最后一圈不出动（只记录事故）。 */
  M2.SC = deepFreeze({ v_sc: 12.0, v_lead: 12.5, sc_grip: 7.0, sc_brake: 6.0, spawn_ahead: 28, wait_gap: 45, queue_gap: 5.5, k_gap: 0.9, v_catch: 17.0, limit_decel: 9.0, min_s: 15.0, pit_loss_s: 3.8 });
  /* impl-7 赛道事故（单车失控）：spec.incidents = off | normal | more（界面默认 normal；引擎缺省 off）。赛前用 spec.seed 抽签决定本场会不会出事故、第几圈、哪辆 AI、哪个弯（确定、可回放）。
   *   每次抽签的概率 = min(p_max, p_lap × 圈数)，抽 n 次；圈数 < min_laps 的比赛不出；只在第 2 圈到倒数第 2 圈。事故车在那一圈进入那个弯时失控撞车 → 出动安全车。
   *   err_mul：AI 车手失误概率的倍数（off 时没有失误）。 */
  M2.INCIDENTS = deepFreeze({ levels: { off: null, normal: { p_lap: 0.09, p_max: 0.7, n: 1, err_mul: 1 }, more: { p_lap: 0.2, p_max: 0.9, n: 2, err_mul: 1.6 } }, min_laps: 3 });
  /* impl-7 车手失误（AI）：从第 2 圈起每圈开始时按车手的 err 抽签（概率 err × p_lap × err_mul），中签就在这一圈某个弯“刹晚”（制动能力按 late_brake 倍、弯速按 late_grip 倍规划）→ 冲大、压草或甩尾，给后车机会。 */
  M2.DRIVER_ERR = deepFreeze({ p_lap: 0.3, late_brake: 1.32, late_grip: 1.06 });
  /* impl-7 驾驶辅助（只给玩家；spec.assist = { side: true|false }，界面默认开，引擎缺省关）：
   *   side（并排保护）：旁边紧贴着有车（车身中心纵向相距 < side_len、两车横向净距 < side_gap）时，朝它那边的转向请求不生效，
   *   除非你已经在以 > side_vlat 的横向速度离开它（相当于不往人家车身上打方向；方向回到 0 仍按转角速率，不是瞬间）。 */
  M2.ASSIST = deepFreeze({ side_gap: 0.6, side_len: 1.75, side_vlat: 0.35 });
  /* impl-9 速度感应转向（只给玩家自己开；spec.assist.steer，界面默认开，引擎缺省关 → impl-8 及以前的日志回放不变）。
   * 日志对比（.work/notes_impl9.md）：自己开时方向键按住中位 0.18 秒，而 0.15 秒就打满 26.6°；速度 15 时抓地极限只有约 3.2°，
   *   满舵是极限的 8–9 倍 → 41% 的时间在推头（车手 6%）。车手（与 AI 同一控制器）每 1–2 帧切换一次 −1/0/+1，相当于脉宽调制。
   * 规则（在模拟里逐子步确定地算出，回放相同）：按住方向键时，转角目标不是满舵，而是“抓地能兑现的转角” δlim = atan(L·a_lat_cap / v²)，
   *   a_lat_cap = sqrt(μ² − a纵²)（μ 用上一步的实际抓地，a纵 按当前踏板估计：油门用实际加速度，刹车用 brake_k × 实际制动减速度）；再乘按住时长增益 g0 → g1（t_full 秒内线性）：
   *   点按 = 稳稳在极限内，一直按住 = 正好在极限上。转角以 cap / t_in 的速率建立；松开方向键时从松开那一刻的转角
   *   线性回正、用时 t_rel（连续点按能连成一段平顺的弧，而不是一下一下的折线）；反方向打以 δmax / t_out 的速率换向。
   *   反打（与车尾滑移方向相反）不限制。低速时 δlim 本来就大于满舵，不受影响。车手和 AI 不用它：同一台车、同一个物理。
   *   调校（.work/scripts/_bang9.js “看路按键”代理：需要的转角超过 3° 就按住、回到 1° 以内松开）：
   *   t_in 0.2 + 回正 δmax/0.1 时，短促点按只兑现约一半车头转动；改成 t_in 0.1 + t_rel 0.12。g1 1.10 → 1.0、刹车按 0.75 × 实际制动估计：
   *   理想反应（0.02 s）不开辅助 49 / 59 秒一圈（滑移 50%、满舵 17%），开辅助 32.2 / 31.2 秒（滑移 7%、满舵 0.1%，与车手同一水平）；
   *   反应 0.15 s + 最短按住 0.08 s：不开辅助一圈 88 秒，开辅助 35.5 秒。 */
  M2.STEER = deepFreeze({ g0: 0.92, g1: 1.0, t_full: 0.6, t_in: 0.1, t_out: 0.1, t_rel: 0.12, brake_k: 0.75, min_deg: 1.5 });
  /* impl-9 缠斗规则（spec.battle，界面默认开，引擎缺省关）。所有车同一条规则，确定、可回放。参考：F1 2026 超车模式、NASCAR 侧向尾流、GRID 宿敌系统（docs/设计_impl-9.md）。
   *   超车能量（ot）：每次越过起终点线时距前车 < ot_gap_s 秒 → 这一圈可以用一次：ot_s 秒内附加功率 ot_power、低速推进 ot_accel、转速上限 +ot_vrev。
   *     这一圈没用掉就作废（下一次过线重新判定）。你自己开按 E；车手和 AI 在直道上、距前车 < ot_ai_gap_s 秒时自动用；车手开时你按 E = “现在就用”。
   *   压迫值（press 0..1）：后车在你身后 pr_gap_s 秒内（横向 < pr_lat）或与你并排 → 你的压迫值以 pr_up ×（0.6 + 0.8 × 对方侵略性）上涨（并排 × pr_side，宿敌 × nem_pr），
   *     否则以 pr_down 回落；涨满时抽签一次（概率 = pr_p0 + pr_p_err × 失误倾向 + pr_stack × 同一攻方已经顶住的次数，上限 pr_p_max），
   *     中签就在下一个弯犯错：按“刹晚冲大”规划（制动估计 × pr_late_brake、弯速使用 × pr_late_grip），并且在进弯制动时锁死 / 失去抓地
   *     （转进那个弯的一刻：前 pr_lock_brake_s 秒车轮抱死、方向失效，直线冲宽；pr_lock_s 秒内抓地 × pr_lock_k；冒烟、丢时间），然后清零。
   *     持续贴住同一辆车，它迟早会崩。
   *     只作用于 AI 和你的车手；你自己开不会被强制失误（人自己会犯错），但你能看到前车的压迫条：贴住它、逼它犯错。
   *   侧向尾流（sdr）：攻方车头在守方后半车身旁（纵向 sd_lo，横向 sd_lat）→ 守方阻力 × (1 + sd_drag)、下压 × (1 − sd_df)。
   *   车身尾流特性：wake = 你给后车的脏空气倍数，dsens = 你跟车时丢下压的倍数（乘以离地高度的 dsens）。F1 2022 地效车跟车 10 米下压损失 18%（2021 年 47%）。
   *   宿敌：与你的车发生中等以上接触 → 那辆 AI 怨气 +1，≥ nem_at → 宿敌：对你不让线、更早发起超车（pass_gap × nem_pass）、防守距离 × nem_def、对你的压迫 × nem_pr。
   *   死守指令（车手开，Q）：q_s 秒内车手防守距离 × q_def、防守冷却 × q_cool、不让线；代价：弯速使用比例 − q_grip（护内线的线路更慢）。 */
  M2.BATTLE = deepFreeze({ ot_gap_s: 1.0, ot_s: 3.0, ot_power: 22, ot_accel: 0.8, ot_vrev: 1.0, ot_ai_gap_s: 0.7, ot_ai_v: 6.0,
    pr_gap_s: 0.6, pr_lat: 2.4, pr_up: 0.12, pr_side: 1.6, pr_down: 0.25, pr_p0: 0.05, pr_p_err: 0.4, pr_stack: 0.08, pr_p_max: 0.45, pr_late_brake: 1.32, pr_late_grip: 1.06, pr_lock_k: 0.6, pr_lock_s: 0.8, pr_lock_brake_s: 0.45,
    yield_ovl: 0.4,   // 缠斗规则下的让线：对方车身落后不超过 yield_overlap × yield_ovl 才让（原规则的 40%），更多硬碰硬的并排
    sd_lo: [-1.7, 0.3], sd_lat: [0.7, 1.9], sd_drag: 0.12, sd_df: 0.15,
    wake: { A0: 1.0, A1: 1.35, A2: 0.7 }, dsens: { A0: 1.0, A1: 1.15, A2: 0.8 },
    nem_at: 2, nem_pr: 1.5, nem_pass: 1.35, nem_def: 1.5,
    q_s: 12, q_def: 1.8, q_cool: 0.4, q_grip: 0.02 });
  /* impl-11 电能博弈层（spec.energy，引擎缺省关；界面在“电能博弈”比赛性格下开）。所有车同一条规则，确定、可回放（docs/设计_impl-11.md）。
   *   电池：每辆车一块，显示 0–100%。容量 = cap × 零件倍数（bat：P2 混动电驱 = 大电池、强电推；P1 大涡轮 = 小电池；B2 动能回收 = 回收更强；其余标准）。起步满电。
   *     开启时旧的电推（ers_*、Shift 手动电推、飞轮）不再生效，由电池统一代替；所有车发动机功率 × power_k（电推占比大：完全没电时每圈约慢 1 秒；均衡部署下圈速与 impl-10 接近）。
   *     能量单位 = 功率 × 秒（与 G1 的 power 同一单位）。P1 调参（单车 D1、scripts/p1_probe.js）：直道上每单位电约值 3.5 ms，基本线性。
   *   回收：刹车 = k_brake × 回收倍数 × 制动减速度 × 速度；收油滑行（不推进、速度 > coast_v）= k_coast × 回收倍数 × 发动机阻力 × 速度。标准零件每圈约回收 0.85 × 容量（参照 F1 2026：每圈回收可以多于电池容量）。
   *     每圈（过检测线清零）最多回收 lap_cap × 容量，防止一直跟车就无限充电；电池满了也不再回收。不做全油门强制回收。
   *   部署图 maps（W = 附加功率，再乘零件的电推倍数；只在推进时、速度 ≥ v_min 时部署）：
   *     save 蓄电 = 直道上少量部署（每圈约 +25%、慢约 0.3 s）；bal 均衡 = 直道（每圈约 0）；late 后段集中 = 只在一圈后段（离检测线前向距离 ≥ late_from × 圈长）的直道，同样的电集中用（每圈约 0，过线前最快）；
   *     full 全力 = 推进时到处部署（每圈约 −45%，两圈多见底）。zone long（最长直道后半段）保留给以后用。
  *   低电：电量 < low → 电推中断，回到 resume 以上才恢复（规则清楚、可以预防，不是随机故障）。
   *   检测线 = 起终点线：第 2 圈起每次过线时距前车 < det_gap_s 秒（不在安全车期间）→ 超车电。
   *     v2b 冲刺槽（ot.bank 存在时）：每次过线在窗口内就 + ot.s 秒，最多存 bank 秒，一直留到用完，不作废、不限次数；冲刺中再拿到的直接加长当前冲刺。
   *     （没有 bank：v1 规则，存到下一次过线，下一次仍在 1 秒内就续满，否则作废；ot.keep = 留到用完的中间版本，现已不用。）
   *     超车电 ot = 冲刺：附加功率 power、低速推进 accel、转速上限 + vrev（刹车或再按 E 暂停，剩余留着）；第一次启用时电池 + batt × 容量。
   *   战术 tac（车手开时按 F 循环）：free 自由（按车手性格）/ follow 跟住（v2b 简化：只在前车 2.5 秒内或最后一圈生效，超过去后按自由跑；
   *     跟车距离 follow_s 秒、不急着超、超车电攒着；尾流里电量 > follow_top 就全力，否则均衡；最后一圈全力，前车 attack_gap_s 内立即冲刺）/ attack 进攻（长直道上前车 1 秒内就用超车电）/
   *     break 甩开（后车在 break_gap_s 内全力推、拉开后改后段集中；直到过线时后车在 1 秒外或满 break_laps 圈，然后回到自由 + 均衡；低电锁定时立即结束）。
   *   性格 styles（AI 与车手“自由”战术时的脚本规则，不是学习）：map 平时的部署图、last 最后几圈全力、ot 超车电的用法（now 立即 / long 只在长直道 / last 留到最后一圈）、
   *     brk 超车后是否甩开、sync 是否“护电”（后车在 sync_gap_s 内开超车电时同步全力；v2b 用 no_sync: true 整体关掉，规则更简单）、save_at 电量低于它且前后没人时蓄电到 save_to。
   *   方案 v2 A9（taper 存在时生效）：电推只管加速——部署图的附加功率 W 与附加低速推进 A 在车速 v_lo 以下全额、到 v_hi 线性减到 0，只扣用上的电
   *     （推进被加速度上限卡住时多给的功率不扣）；超车电 = 冲刺，不受这条限制，是唯一能冲过极速的东西。没有 taper 字段 = v1 规则。 */
  M2.ENERGY = deepFreeze({
    cap: 300, power_k: 0.85, v_min: 3.0, coast_v: 4.0,
    bat: { P2: { cap: 1.4, dep: 1.3, harvest: 1.2 }, P1: { cap: 0.6, dep: 0.8 }, B2: { harvest: 1.3 } },
    k_brake: 0.95, k_coast: 0.22, lap_cap: 0.62,
    taper: { v_lo: 15, v_hi: 17.5 },
    maps: { save: { W: 12, A: 0.7, zone: 'straight' }, bal: { W: 25, A: 1.0, zone: 'straight' }, late: { W: 50, A: 1.5, zone: 'late' }, full: { W: 60, A: 2.0, zone: 'straight' } },
    map_order: ['save', 'bal', 'late', 'full'], map_names: { save: '蓄电', bal: '均衡', late: '后段集中', full: '全力' },
    late_from: 0.56, low: 0.05, resume: 0.2, full_lap: 0.45,
    det_gap_s: 1.5, long_len: 80,
    ot: { s: 3.0, uses: 2, batt: 0.15, power: 40, accel: 0.8, vrev: 1.0, ai_gap_s: 0.7, attack_gap_s: 1.0, bank: 6 },
    tac_order: ['free', 'follow', 'attack', 'break'], tac_names: { free: '自由', follow: '跟住', attack: '进攻', break: '甩开' },
    follow_s: 0.3, follow_save_s: 0, follow_push_s: 0.9, follow_top: 0.9, break_laps: 2, break_gap_s: 1.4, sync_gap_s: 0.6, sync_min: 0.1, no_sync: true,
    styles: {
      hunter: { name: '直道猎手', map: 'late', last: 1, ot: 'long', brk: true, sync: false, save_at: 0.2, save_to: 0.5, hot: false },
      hot: { name: '激进', map: 'full', last: 2, ot: 'now', brk: true, sync: false, save_at: 0.1, save_to: 0.35, hot: true },
      steady: { name: '稳健', map: 'bal', last: 1, ot: 'last', brk: false, sync: true, save_at: 0.25, save_to: 0.6, hot: false, fol: true },
      corner: { name: '弯道型', map: 'bal', last: 1, ot: 'now', brk: false, sync: false, save_at: 0.2, save_to: 0.5, hot: false },
      smart: { name: '全面', map: 'bal', last: 2, ot: 'long', brk: true, sync: true, save_at: 0.25, save_to: 0.55, hot: false },
    },
    ai_style: { 'AI-1': 'hunter', 'AI-2': 'hot', 'AI-3': 'steady', 'AI-4': 'corner', 'AI-5': 'steady', 'AI-6': 'hot', 'AI-7': 'smart' },
  });
  /* 车手（能力值）→ 电能性格：进攻 ≥ 85 激进；防守 ≥ 90 稳健；意识 ≥ 88 全面；速度 ≥ 88 直道猎手；其余稳健 */
  M2.enStyleOf = r => (r.atk >= 85 ? 'hot' : r.dfn >= 90 ? 'steady' : r.awr >= 88 ? 'smart' : r.spd >= 88 ? 'hunter' : 'steady');
  /* impl-11 P2 经理层（spec.manager；要求 spec.energy；引擎缺省关、界面缺省开。只管车手开时你的车，对手不受影响）：
   *   radio 车手无线电请示：每圈最多 per_lap 次、每场最多 max 次，timeout_s 秒不答按车手能力值给默认答案（按模拟 tick 计时，回放可复现）。
   *     attack：前车 gap_ahead_s 内、你有冲刺、离终点 ≥ min_left 圈 → Z 现在上（进攻 + 立即冲刺）/ X 等最后一圈（跟住）；默认：进攻值 ≥ atk_go 选 Z。
   *     defend：后车 gap_behind_s 内、你没有冲刺 → Z 死守（= Q）/ X 放他过再反超；默认：防守值 ≥ dfn_hold 选 Z。
   *     low：电量 < low、前后 clear_s 内都没车、离终点 ≥ min_left 圈 → Z 蓄电一圈 / X 不用；默认 Z。
   *     last：最后一圈开始 → Z 全力 / X 保持现在；默认 Z。
   *   放他过再反超：最长 letby_s 秒（期间不防守、部署蓄电、弯速 × letby_grip；他掉到 letby_gone_s 秒外就提前结束）；
   *     被他超过后切到“跟住”，下一次过线有冲刺 → “进攻”，没有 → “自由”。起步纪律期不请示；每场最后一个名额留给“最后一圈”。
   *   B5 能力值耦合（u = (值 − 40) / 59，夹到 0–1）：
   *     防守 dfn：Q 的防守距离再 × (q_def_lo + q_def_k × u)；Q 期间后车 q_sync_gap_s 内开冲刺、在直道上、电 > q_sync_min
   *       → 反应 q_react_hi − (q_react_hi − q_react_lo) × u 秒后同步全力（v2 里一般的“护电”已关，只有 Q 期间、按防守值反应）。
   *       P2 v2（13:15，③ 第一轮不过后的修正）：同步 = 与冲刺同样的附加功率 / 低速推进 / 转速上限（q_sync，不受 taper 衰减），但要扣电 cost × power；
   *       你自己在冲刺时不再叠加。第一轮的同步只是部署图 full，车速过了 taper.v_hi 就没有附加功率，挡不住冲刺（③ 只 +3 pp）。
   *     意识 awr：一圈最后 (1 − det_u) 这一段，前车差距在 det_gap_s 到 det_gap_s + det_w × u 之间、电 > det_min → 全力追进检测窗口。
   *     稳定 con：每圈开始以 con_slip × (1 − u) 的概率“电管失误”：这一圈前 slip_u 段全力（随机数另起，不影响驾驶的随机序列）。
   *     进攻 atk：冲刺中发起超车的距离 × (1 + atk_pass × u)。
   *   防守值 v2（def_v2，P2 关卡未过后经 A+ 诊断定下；null = 回退到 impl-10 的防守值）：
   *     dfn 不再放大防守的触发距离和保持时间（def_gap × gap_k、def_hold_s × hold_k，与缺省 AI 相同；原先是 × (0.7 + 0.6u)、× (0.8 + 0.5u)，
   *     诊断里 dfn 越高守得越差：触发距离 × 1.5 守住率 72.5% → 56.7%）；
   *     dfn 降低“被追到顶不住”的压迫失误概率：p × (1 − press_k × u)（诊断里 22% 的局面有压迫失误，丢位率 40.9% 对 19.7%）。
   *     对车手开的你和对决评估里的镜像车同样生效；普通 AI 对手没有 dfn 能力值，不受影响。 */
  M2.MANAGER = deepFreeze({
    radio: { per_lap: 1, max: 4, timeout_s: 6, gap_ahead_s: 1.0, gap_behind_s: 0.8, low: 0.2, clear_s: 2.0, min_left: 2, atk_go: 80, dfn_hold: 75 },
    letby_s: 8, letby_grip: 0.97, letby_gone_s: 2.0,
    q_def_lo: 0.75, q_def_k: 0.5, q_sync_gap_s: 0.8, q_sync_min: 0.08, q_react_lo: 0.1, q_react_hi: 0.9,
    q_sync: { power: 40, accel: 0.8, vrev: 1.0, cost: 1.0 },
    det_u: 0.8, det_w: 0.6, det_min: 0.25,
    con_slip: 0.15, slip_u: 0.5,
    atk_pass: 0.35,
    def_v2: { gap_k: 1.0, hold_k: 1.0, press_k: 0.85 },
    kinds: { attack: { q: '我能打他，现在上还是等最后一圈？', z: '现在上', x: '等最后一圈' }, defend: { q: '他快到了，守还是放他过、下圈打回来？', z: '死守', x: '放他过再反超' },
             low: { q: '电不多了，蓄一圈？', z: '蓄电一圈', x: '不用' }, last: { q: '最后一圈，全给吗？', z: '全力', x: '保持现在' } },
  });
  /* impl-11 P3 踏板渐变（spec.pedal，引擎缺省关；界面缺省开）：键盘仍是 W / S 两个键，但油门与刹车不再是“开关”，而是有升降过程的档位 tv / bv（0..1）。
   *   只作用于玩家自己开；AI 与车手开的车仍是三态踏板，不变。
   *   油门：按住 W 立即到 thr_jump，之后 thr_ramp_s 内线性升到 1；松 W 在 thr_out_s 内回 0（几乎是即时的，保留“点一下油”的操作）。
   *   刹车：按住 S 在 brk_in_s 内升到 1；松 S 在 brk_out_s 内线性回 0（循迹刹车：松刹车时拖一小段尾巴，入弯可以带着一点刹车转）。拖尾中按 W 立即取消拖尾。
   *   档位 < 1 时：油门 aReq = tv × 推进 − (1 − tv) × 滑行减速（与滑行连续，tv = 1 时与旧公式逐位相同）；刹车 aReq = −max(滑行减速, brake_max × bv)。
   *   参数依据：键盘玩家的油门从 0 到 100% 约 0.2 s、松油门约 0.04 s（Assetto Corsa 键盘遥测分析，见 drafts/dir_research_ext.md）。 */
  M2.PEDAL = deepFreeze({ thr_jump: 0.35, thr_ramp_s: 0.30, thr_out_s: 0.05, brk_in_s: 0.08, brk_out_s: 0.30 });
  /* impl-11 P3 出弯牵引辅助（spec.assist.traction，引擎缺省关；界面缺省开，设置里可关）：
   *   玩家自己开、按着油门时，把驱动力限制在“后轴利用率 u_r ≤ ur_cap”之内（闭式解，见 sim.js tractionCap），
   *   也就是满油门出弯时车尾不会明显滑出去（给油过猛会被自动收一点，不会甩）；只管出弯推尾，不管刹车、不管转向，也不替你选线。
   *   关掉它（或缺省）时，满油门出弯仍会像以前一样推尾。
   *   ur_cap = 1.03（P3 调参，scripts/eval11_p3.js 类人代理 10 种子 × 4 圈）：车尾滑移角 β = SLIDE.gain·(u_r − 1)，1.03 对应 β ≈ 0.036 rad（约 2°，看不出来的微滑），
   *   而统计滑移的阈值是 0.05 rad（u_r ≈ 1.042）；上限 ≥ 1.05 滑移回到约 30 次 / 分钟，≤ 1.04 约 1–1.6 次 / 分钟；
   *   上限 < 1 会在贴近抓地极限处把驱动力卡成 0（初值 0.97 曾使圈速慢 5.4 s，弃用）。 */
  M2.TRACTION = deepFreeze({ ur_cap: 1.03 });
  /* impl-11 P4 比赛性格（spec.rules_style，引擎缺省不存在 = impl-10 规则）与发车位（spec.start_pos，缺省 = 末位）：
   *   classic 经典 = 电能层关；energy 电能博弈 = 电能层 + 经理层开；pack 大集团 = 电能博弈 + 尾流加强 / 脏空气减半；
   *   random 随机 = 按种子在 pool 里抽一种（独立随机流，不动任何已有序列；赛前公布）。
   *   pack：所有车 draft_gain × 1.5（= DRAFT.max_reduction 0.30 → 0.45，仍封顶 0.6）、尾流最远距离 d_max × 1.4（10 → 14，d_full 不变）、
   *   脏空气强度 × 0.5（抓地损失与弯中多磨胎一起减半）。方案 2.4 节的“大集团”实验只改了 DIRTY.loss（0.4 → 0.2），没改多磨胎，
   *   这里略有出入，数据以 P4 重测的为准（drafts/p4_style_eval.txt），不借用 2.4 节的数字。
   *   发车位：last 末位（缺省 = 你在最后一格）；rank 按排位——不是排位赛，是“排位的替代”：各车的极速与慢弯速度综合分
   *   rank_top × 极速 + rank_corner × 半径 15 弯速 × sqrt(车手抓地使用比例) 从高到低排；random 按种子抽签（独立随机流）。 */
  M2.STYLES = deepFreeze({
    order: ['classic', 'energy', 'pack', 'random'], pool: ['classic', 'energy', 'pack'],
    names: { classic: '经典', energy: '电能博弈', pack: '大集团', random: '随机' },
    pack: { draft_gain: 1.5, d_max_k: 1.4, dirty_k: 0.5 },
    start: { order: ['last', 'rank', 'random'], names: { last: '末位', rank: '按排位', random: '随机' }, rank_top: 0.5, rank_corner: 0.5 },
  });
  /* impl-9 离地高度（调校，spec.setup.ride；不是零件，不进配置标识；赛中不可调）。df 下压倍数、kerb 路肩惩罚倍数、kerb_rear 路肩对车尾的削减倍数、
   *   dsens 跟车丢下压的倍数（低趴 = 地效，车底产生下压，对前车乱流不敏感）、aq 滑水起始速度的增减。
   *   调参（单车 D1 车手 3 圈 × 5 个种子，scripts/ride_tune.js）：晴 低 93.85 / 标 94.36 / 高 94.57；阵雨 110.2 / 109.1 / 108.8；雨战 112.0 / 107.3 / 107.9；
   *   雨后转干 100.6 / 99.9 / 100.3——晴天押低趴、拿不准下不下雨就抬高、确定下雨或转干选标准；低趴雨战慢 4.7 s。（初稿 aq ±2.5 时低趴晴雨通吃。） */
  M2.RIDE = deepFreeze({ order: ['low', 'mid', 'high'],
    low: { name: '低趴', df: 1.15, kerb: 1.6, kerb_rear: 1.5, dsens: 0.6, aq: -3, desc: '车底贴地产生地效下压：弯速更高，跟车时下压几乎不掉。代价：压路肩更颠（惩罚 ×1.6），积水路面上最早滑水（雨战里很慢）。' },
    mid: { name: '标准', df: 1, kerb: 1, kerb_rear: 1, dsens: 1, aq: 0, desc: '基准离地高度。' },
    high: { name: '高姿态', df: 0.78, kerb: 0.7, kerb_rear: 0.7, dsens: 1.15, aq: 3.5, desc: '车底离地更高：积水路面上最晚滑水（干胎碰上阵雨也撑得住）、路肩随便骑。代价：下压 ×0.78，干地弯速更低，跟车下压掉得更多。' } });
  /* impl-9 天气（spec.weather：dry 晴 / shower 阵雨 / rain 雨战 / drying 雨后转干 / random 按种子随机；引擎缺省 dry）。
   *   降雨时间表由 spec.seed 确定（M2.weatherPlan），赛前可见“预报”。全局积水 W（走线外）与走线积水 Wl（|lat| < line_w，大家走的那条线）：
   *   下雨时都以 rain / up_s 的速率上涨；不下雨时 W 以 1 / dry_s、Wl 以 line_k / dry_s 的速率下降（走线先干出一条“干线”）。
   *   轮胎抓地倍数（按积水 0, 0.25, 0.5, 0.75, 1 线性插值）：干地胎（软 / 中 / 硬）m.dry；半雨胎 m.I；全雨胎 m.W（雨胎的基础抓地 = 中性胎 10）。
   *   雨里下压的那部分抓地只按 0.5 + 0.5 × 倍数下降（雨天下压更重要）。半雨 / 全雨胎在快干的路面上过热：磨损最多 × hot。
   *   滑水：积水 > aq_from 时，速度超过 aq_v（轮胎决定，再加离地高度、电磁悬挂 +aq_c1）后整体抓地最多再降 aq_k（aq_span 内渐入）。 */
  M2.WEATHER = deepFreeze({ kinds: ['dry', 'shower', 'rain', 'drying'], names: { dry: '晴', shower: '阵雨', rain: '雨战', drying: '雨后转干', random: '随机', gamble: '赌天气' },
    lap_nom_s: 33, up_s: 26, dry_s: 150, line_k: 2.2, line_w: 1.1, line_blend: 0.8,
    m: { dry: [1, 0.80, 0.62, 0.48, 0.38], I: [0.86, 0.84, 0.80, 0.66, 0.52], W: [0.74, 0.74, 0.74, 0.72, 0.66] },
    df_keep: 0.5, hot: { I: [0.2, 1.2], W: [0.4, 2.0] },
    aq_from: 0.35, aq_k: 0.5, aq_span: 4.0, aq_v: { dry: 8, I: 11, W: 14 }, aq_c1: 1.5 });   // impl-9 调参：起始速度落在雨天实际车速（约 8–17）里，离地高度才有取舍
  /* impl-9 雨胎（不在零件表里：车库选干地配方，雨胎只能起步时换上（spec.start_tyre）或进站换）。set 直接设定，wmul 乘到本车干地配置的磨损上。 */
  M2.WET_TYRES = deepFreeze([
    { id: 'I', name: '半雨胎', short: '半雨', set: { grip: 10.0, rear_k: 1.03 }, wmul: 0.9, desc: '浅积水最快（积水 0.2–0.6）。滑水比干地胎晚 3 个速度单位。快干的路面上过热，磨损最多 ×2.2。' },
    { id: 'W', name: '全雨胎', short: '全雨', set: { grip: 10.0, rear_k: 1.05 }, wmul: 0.75, desc: '深积水最快（积水 > 0.6）、最晚滑水。干一点就慢，干线上过热磨损最多 ×3。' } ]);

  /* impl-10 天气 v2：赌天气（spec.weather = 'gamble'；v1 的四种天气一行不动）。模型见 weather2.js 文件头。
   *   潜变量 Z 是均值回归的高斯过程（均值 mu、时间常数 theta 由种子抽签，稳态方差 1）。雨云强度 R_tgt = clamp((Z − z0) / span, 0, 1)：
   *   连续变化，所以雨只能从小雨慢慢加大、慢慢回落。路面上的雨强 R(t) = R_tgt(t − tau_r)（云要飘过来）。
   *   雨强分档（lv）：R ≥ rain 小雨、≥ med 中雨、≥ heavy 大雨（档位有滞回 hyst，避免在阈值上来回跳）。小雨 / 中雨 → 半雨胎，大雨 → 全雨胎（见 M2.WEATHER.m：
   *   半雨与全雨抓地相等的积水约 0.65，对应平衡积水 weq：中雨最多 ≈ 0.7、大雨 ≥ 0.7）。
   *   积水 W：下雨时向平衡值 weq(R) 以 tau_fill 上涨；雨小了以后先等 lag 秒（路面排水延迟，期间只退 lag_floor 倍的速度）再按 dry_k 退，
   *   积水越少退得越慢（拖尾：tail / tail_w）；走线 line_k 倍快。tau_r / tau_fill / dry_k / lag 都是 [最小, 最大]，由种子抽签——同样的雨，每场干得快慢不一样。
   *   预报（只给概率）：站在“现在”，只知道现在的 Z（雷达）与当天的 mu / theta，未来某一刻的 Z 是正态分布；每圈一个窗口给 降雨概率 / 中雨以上概率 / 大雨概率。
   *   按构造校准：说 40% 的窗口长期有 40% 下雨；越近越准；很远时回到这一天的气候概率。AI 与工程师只看预报（期望积水），不看真值。
   *   AI 的冒险系数（wxGamble ∈ [−1, 1]，种子抽签）：决策积水 = 期望积水 + wxGamble × ai_risk × 4p(1 − p)（p = 降雨概率：越拿不准越有人敢赌）。 */
  M2.WEATHER2 = deepFreeze({ dt: 5, step: 0.5, pre_s: 90, mu: [-0.5, 0.9], theta: [55, 130], corr_k: 1.68,
    z0: 0.55, span: 1.5, lv: { rain: 0.08, med: 0.36, heavy: 0.68 }, rain_min: 0.03, hyst: 0.04,
    weq: [[0, 0], [0.08, 0.2], [0.36, 0.46], [0.68, 0.7], [0.85, 0.9], [1, 1]],
    tau_r: [8, 20], tau_fill: [22, 45], dry_k: [0.45, 1.1], lag: [30, 90], lag_floor: 0.25, tail: 0.3, tail_w: 0.25, line_k: 1.8,
    fc_fill_s: 30, fc_dry_s: 75, ai_risk: 0.35, review_laps: 3,
    names: ['无雨', '小雨', '中雨', '大雨'], tyre_hint: ['干地胎', '半雨胎', '半雨胎', '全雨胎'] });
  /* impl-10 驾驶辅助 2（只给玩家自己开；spec.assist.escort / spec.assist.save；界面默认开，引擎缺省关 → impl-9 及以前的日志回放不变）。
   *   护航（escort）：并排保护的预测版。按两车现在的速度与转弯预测 esc_tau 秒后的位置：纵向相距 < esc_len、净横距 < esc_gap，并且你在往那一侧打方向 → 这一侧的转向请求不生效
   *     （相当于“不会自己把车头拧进对手”）。不替你转向、不替你刹车；和并排保护同时开时取两者中更严的。
   *   险过 / 救回来了只在 assist.cue（记功）开着时记；护航、稳车各自独立。
   *   险过（near miss）：与另一辆车纵向重叠、净横距 < nm_gap、接近速度够快，而没有接触 → 记一次（事件 near_miss）；nm_combo_s 秒内连续险过叠加。
   *     奖励：对手（车手 / AI 才有）压迫值 + nm_press ×（1 + 0.5 × 连击）。你“贴着对手过去”，对手就更容易崩。
   *   稳车（save）：车尾滑移角 |β| ≥ save_beta、还在继续增大、你没有在反打 → 自动反打并收油 save_s 秒，β 立刻 × save_damp、速度 × save_keep。
   *     有 save_max 次稳车能量，每 save_regen_s 秒回 1 次。不开时你自己反打救回来（|β| 先到过 catch_beta、又回到 catch_back 以内、没打转）也记“救回来了”。 */
  M2.ASSIST2 = deepFreeze({ esc_tau: 0.35, esc_len: 1.9, esc_gap: 0.5, esc_vmin: 4,
    nm_gap: 0.85, nm_len: 1.9, nm_vclose: 1.2, nm_vmin: 8, nm_combo_s: 5, nm_press: 0.22, nm_gap_s: 1.2,
    save_beta: 0.38, save_s: 0.7, save_cap: 0.38, save_tin: 0.10, save_tout: 0.30, save_done: 0.16, save_max: 2, save_regen_s: 25, save_cool_s: 1.5,
    catch_beta: 0.28, catch_back: 0.10, catch_s: 1.6 });
  /* impl-10 风洞可视化：只留框架占位（用户以后补充“对着车子外形调整车身 / 底盘”的直观效果）。
   *   接口：M2.TUNNEL_VIZ = { version, ready: false, hooks: { ... } }；ready 变成 true 之前，风洞屏只显示占位面板。
   *   可调项的“数据来源”已经固定：外形 = 空气动力套件（零件 aero）与离地高度（setup.ride），底盘 = 零件 chassis；读数 = M2.windTunnel()。
   *   以后只需要：把 ready 改成 true，并在 hooks.render(el, { state, apply }) 里画图；改动通过 apply({ parts: { aero, chassis, tyre }, ride }) 写回车库（校验过；hooks.onChange 预留，目前不用）。 */
  M2.TUNNEL_VIZ = Object.freeze({ version: 0, ready: false, panel: '外形 / 底盘可视化（预留）',
    inputs: Object.freeze({ shape: ['parts.aero', 'setup.ride'], chassis: ['parts.chassis'], readout: 'M2.windTunnel(parts, ride)' }),
    hooks: { render: null, onChange: null } });
  M2.TYRE_ALL = Object.freeze(['T1', 'T0', 'T2', 'I', 'W']);
  M2.isWet = id => id === 'I' || id === 'W';
  M2.tyreFamily = id => (id === 'I' || id === 'W' ? id : 'dry');
  /* 按积水量插值轮胎抓地倍数 */
  M2.wetMul = (fam, w) => { const t = M2.WEATHER.m[fam] || M2.WEATHER.m.dry, x = Math.max(0, Math.min(1, w || 0)) * 4, i = Math.min(3, Math.floor(x)), m = t[i] + (t[i + 1] - t[i]) * (x - i), a = M2.TYRE_CUR.wet_k; return a != null && a !== 1 ? 1 - a * (1 - m) : m; };
  M2.wetHot = (fam, w) => { const h = (M2.TYRE_CUR.hot || M2.WEATHER.hot)[fam]; if (!h) return 1; return 1 + h[1] * Math.max(0, (h[0] - (w || 0)) / h[0]); };
  /* impl-7 车群秩序（AI）：起步后 calm_s 秒内（第一圈的前两个弯）AI 不主动变线超车（前车停着除外）、跟车距离 × calm_follow、不防守；
   *   起步反应时间按车手 react（秒）错开；对玩家留更大的横向余量（alongside_lat + player_lat），并预判玩家 predict_s 秒后的横向位置；
   *   弯中跟在别人后面（脏空气）时跟车距离 × dirty_follow。 */
  M2.PACK = deepFreeze({ calm_s: 14.0, calm_follow: 1.5, player_lat: 0.35, predict_s: 0.45, dirty_follow: 1.35 });
  /* impl-7 车队工程师（策略）：每圈在维修道入口前 look 处（玩家）/ AI_PIT.pit_look 处（AI）重新计算剩余比赛的最快方案（最多 max_stops 次进站，每次可换任意配方），
   *   单圈用时 = 车手节奏 × lap_table(有效抓地)（有效抓地 = 抓地 × tyreFactor(圈中磨损) × (1 − 车身损伤)，表由脚本驾驶实测，见 docs）+ 前翼损伤 aero_s × aero；
   *   每圈磨损 = 本套胎实测（跑满半圈后）或 base_wear × 配方磨损倍数；进站损失 = pit_loss_s（安全车期间 SC.pit_loss_s），修车再加 DAMAGE.repair_s。
   *   车手节奏 = 本车干净圈实测用时 − 表值的中位数（还没有干净圈时按 0）。方案按“预计用时 + 每次进站 stop_pen_s”比较（只用于选方案）：多停一次要快出一截才值得，
   *   避免“连续两圈进站”“为一两秒多停一次”。“本圈进站”= 最好的方案第一站就在本圈，且比最好的“本圈不进”方案好 > margin_s。
   *   玩家的三种模式（spec.strategy）：auto = 车手按工程师建议自动请求进站（你按 P 可以改或取消）；advise = 只提示，按 P 确认；manual = impl-6 的手动。AI 一律 auto。 */
  M2.ENGINEER = deepFreeze({ look: 70, max_stops: 2, margin_s: 0.4, window_s: 1.2, stop_pen_s: 2.5, base_wear: 0.165, aero_s: 1.6, pit_loss_s: 6.5,
    lap_table: [[5.7, 56.0], [6.4, 46.0], [6.8, 42.0], [7.2, 38.6], [7.6, 36.8], [8.0, 35.4], [8.6, 33.3], [9.0, 32.2], [9.7, 31.1], [10.2, 30.9], [11.3, 29.8], [12.5, 29.0]] });

  // ---------------- 超车统计 [impl-3 暂定] ----------------
  // 两车按“比赛距离”的先后顺序翻转且新的领先量 > margin 时记一次 overtake。
  // kind：recovery = 任一方在 recovery_window_s 内用过恢复（不算超车）；other_offroad = 任一方在 offroad_window_s 内四轮离路；否则 on_track。
  // zone_begin（第二轮新增）：这次超车“开始”的分区 = 后车第一次追到前车身后 attack_gap 以内时后车所在的分区；
  // 之后差距又拉开到 attack_reset 以上则作废重记。zone 仍是换位完成那一刻的分区。两个都写进事件与结果。
  M2.OVERTAKE = deepFreeze({ margin: 0.75, recovery_window_s: 3.0, offroad_window_s: 1.0, attack_gap: 2.5, attack_reset: 4.0 });

  // ---------------- 改装：六个槽位 × 三项（impl-5 重做，对齐策划案“四大硬件槽 + 拨杆”）----------------
  // set：直接设定 G1_CAR 的字段；mul：在全部 set 之后按倍数修正（策划案的“外部乘子修正器”）。未出现的字段保持基线。
  // 每个选项都要：在某个具体场景里有可测的收益，在另一个场景里有可测的代价（见 tools/mod_audit.js 与 docs/改装与轮胎策略_impl-5.md）。
  // impl-5 删除了“不伦不类”的旧件：快响应/大转角转向（本赛道几乎只有代价）、长齿比（单独装只有代价）、弱制动（全程更慢）、
  //   强起步/高功率与短齿比重复。改为机制不同、开起来能直接感觉到的件：大涡轮（迟滞后爆发）、混动电推（重刹充电、出弯释放）、
  //   动能回收、破风尾翼（尾流更强更远）、电磁悬挂（压路肩不受罚）、重型摆臂（碰撞吃亏少）、差速（牵引 ↔ 保胎）。
  // 没有实现的东西不写：impl-6 起有车尾滑移（甩尾，见 M2.SLIDE）；没有重量转移，没有胎温，没有发动机转速与换挡。
  // impl-6：每个替代件至少一个派生指标（M2.STAT_LABELS）比默认车好 ≥ 10%、至少一个差 ≥ 2%（node_tests MAG1 检查），并写明对车尾的影响（后轴余量 rear_k、差速负载 diff_k 等）。
  M2.PARTS = deepFreeze([
    { cat: 'tyre', name: '轮胎配方', options: [
      { id: 'T0', name: '中性胎', set: {}, desc: '抓地 10.0（转弯、制动、出弯牵引共用），后轴余量 1.02。磨损 1 倍：脚本约 3.5 圈进入衰退期（悬崖），之后每圈慢 1–4 秒。策略赛（6 圈）不进站会在最后两圈明显掉速。' },
      { id: 'T1', name: '软胎', set: { grip: 11.6, wear_rate: 1.85, rear_k: 1.06 }, desc: '抓地 11.6（+16%）：弯道明显更快，车尾也更稳（后轴余量 1.06）。代价：磨损 1.85 倍，不到 2 圈就进入衰退期，之后越跑越滑。冲刺赛最后一圈开始掉速；策略赛要进站。' },
      { id: 'T2', name: '硬胎', set: { grip: 9.0, wear_rate: 0.55, rear_k: 0.97 }, desc: '抓地 9.0（−10%）：弯道更容易推头，出弯给油车尾更容易甩（后轴余量 0.97）。磨损 0.55 倍，约 5–6 圈才进入衰退期：策略赛可以不进站硬撑。' },
    ] },
    { cat: 'aero', name: '空气动力', options: [
      { id: 'A0', name: '均衡', set: {}, desc: '下压系数 0.012（速度越高抓地越大），阻力系数 0.012，普通尾流。' },
      { id: 'A1', name: '高下压', set: { downforce_k: 0.025, drag_k: 0.0155 }, mul: { rear_k: 1.04 }, desc: '下压系数 0.025：中高速弯更快、高速制动更晚，车尾更稳（后轴余量 ×1.04）。代价：阻力系数 0.0155，极速和直道明显更慢。' },
      { id: 'A2', name: '破风尾翼', set: { downforce_k: 0.007, drag_k: 0.0095, draft_gain: 1.5, draft_range: 1.3 }, mul: { rear_k: 0.96 }, desc: '阻力系数 0.0095，尾流收益 ×1.5、尾流距离 ×1.3：直道快，跟车时被“吸”过去。代价：下压系数 0.007，弯道慢，高速制动要更早，高速弯车尾发飘（后轴余量 ×0.96）。' },
    ] },
    { cat: 'power', name: '动力总成', options: [
      { id: 'P0', name: '高转自吸', set: {}, desc: '低速推进加速度 6.0、功率 75，全速域线性，踩下就有，没有迟滞。' },
      { id: 'P1', name: '大涡轮', set: { accel_max: 6.6, power: 100, turbo: 1, turbo_min: 0.4, turbo_amin: 0.55, turbo_kick: 0.25 }, desc: '满增压功率 100、低速推进 6.6（直道末段推背感最强，极速最高），涡轮 1 套。代价：增压要持续推进约 1.6 秒才建满，松油 0.35 秒就泄掉；零增压时功率比例 0.4（功率 40）、低速推进比例 0.55（约 3.6），慢弯出口明显“肉”；增压一到，差速负载再加 25%（扭矩冲击 0.25），车尾容易一下子甩出去。尾流中建压快 1.8 倍、满尾流超压 15%。' },
      { id: 'P2', name: '混动电驱', set: { power: 70, ers_cap: 110, ers_harvest: 0.5, ers_power: 45, ers_accel: 1.5 }, desc: '制动时把 50%（回收比例 0.5）的减速能量充进电池（容量 110）。<b>推进时按住 Shift 释放电推</b>（对手自动释放）：附加功率 45、低速推进 +1.5，出弯和超车时明显更冲。代价：发动机功率只有 70，不按或电用完时直道更慢；能用多少电取决于你刹了多少、留到哪里用。' },
    ] },
    { cat: 'diff', name: '差速调校', options: [
      { id: 'D0', name: '均衡', set: {}, desc: '牵引与磨损都不修正：低速推进 6.0、磨损 1 倍，差速负载 1.3（推进力压在后轮上的倍数）。' },
      { id: 'D1', name: '丝滑保胎', set: { diff_k: 1.0 }, mul: { wear_rate: 0.72, accel_max: 0.9 }, desc: '磨损 ×0.72：同一套胎能多跑约 40% 的圈数；差速负载 1.0，出弯给油车尾几乎不甩。代价：低速推进 ×0.9，出弯慢一点。' },
      { id: 'D2', name: '锁止出弯', set: { diff_k: 1.5 }, mul: { wear_rate: 1.25, accel_max: 1.2 }, desc: '低速推进 ×1.2：慢弯出口更猛。代价：磨损 ×1.25，更早进入衰退期；差速负载 1.5，出弯给油太早车尾就甩（要会收油、反打）。' },
    ] },
    { cat: 'brake', name: '制动系统', options: [
      { id: 'B0', name: '标准', set: {}, desc: '制动器最大减速度 7.0（小于抓地 10，制动时还留有转弯余力）。制动减速度有 0.35 压在后轴上（边刹边转时车尾变轻）。' },
      { id: 'B1', name: '碳陶晚刹', set: { brake_max: 10.5, brake_wear: 2.2, brake_rear: 0.15 }, desc: '制动器最大减速度 10.5：可以更晚制动，1 号弯入弯更快。实际减速度不会超过当时的抓地（轮胎进入衰退期后优势变小）。代价：重刹容易锁死、磨出平点，制动时磨损 ×2.2，整套胎少跑约 0.4 圈；全力制动会用光抓地，必须先刹直再转。好处之一：边刹边转时车尾更稳（后轴负载比例 0.15）。' },
      { id: 'B2', name: '动能回收', set: { brake_max: 5.6, regen: 1, brake_rear: 0.6 }, desc: '制动时回收能量（动能回收 1）。配混动电驱：电池 ×1.6、回收比例 75%（大电池电推流）；不配混动：自带小飞轮（容量 60、回收 30%、释放附加功率 24）。代价：制动器 5.6（标准 7.0），刹车距离明显更长，要更早刹；回收时后轮拖拽，边刹边转车尾容易甩（后轴负载比例 0.6）。' },
    ] },
    { cat: 'chassis', name: '底盘悬挂', options: [
      { id: 'C0', name: '标准', set: {}, desc: '车轮压上路肩 = 半个车轮在草地上（抓地与阻力按比例变差）。' },
      { id: 'C1', name: '电磁悬挂', set: { kerb_pen: 0, grass_pen: 0.5, kerb_rear: 0 }, mul: { downforce_k: 0.85 }, desc: '压路肩完全不受罚（路肩惩罚 0，车尾也不会被路肩弹起）、草地惩罚减半（×0.5）：可以骑着弯内路肩走更直的线、出弯放宽。代价：下压系数 ×0.85，高速弯稍慢。' },
      { id: 'C2', name: '重型摆臂', set: { armor: 0.35 }, mul: { accel_max: 0.95, wear_rate: 1.05, rear_k: 1.03 }, desc: '侧面碰撞时自己只承担约 1/3 的减速（份额权重 0.35，其余转给对方），被挤时推开的位移也更小，适合贴身缠斗。车更沉，车尾稍稳（后轴余量 ×1.03）。代价：低速推进 ×0.95，磨损 ×1.05。' },
    ] },
  ]);
  /* 组合规则（写在 resolveParts 里、真实生效的只有 rule 类；emergent 类只是说明，由同一套物理自然产生）。界面据此提示“你的组合触发了什么”。 */
  M2.SYNERGIES = deepFreeze([
    { id: 'ers_big', kind: 'rule', name: '大电池电推', when: { power: 'P2', brake: 'B2' }, desc: '混动 + 动能回收：电池 110 → 176，回收比例 50% → 75%。每次重刹几乎都能把电池充满，出弯电推更久。' },
    { id: 'flywheel', kind: 'rule', name: '飞轮助推', when: { brake: 'B2' }, unless: { power: 'P2' }, desc: '没有混动时，动能回收自带小飞轮：容量 60、回收 30%、释放附加功率 24。' },
    { id: 'sling', kind: 'emergent', name: '弹弓', when: { power: 'P1', aero: 'A2' }, desc: '大涡轮在尾流中建压更快并超压，破风尾翼又让你在更远处就进入尾流：跟在前车后面时直道末段极快。' },
    { id: 'late_ers', kind: 'emergent', name: '晚刹电推', when: { power: 'P2', brake: 'B1' }, desc: '碳陶晚刹把制动区缩短、出弯电推把损失补回来：靠制动区超车。' },
    { id: 'kerb_aero', kind: 'emergent', name: '路肩下压', when: { chassis: 'C1', aero: 'A1' }, desc: '电磁悬挂损失的下压由高下压补回，弯中骑路肩、贴着内线走。' },
    { id: 'long_soft', kind: 'emergent', name: '长寿软胎', when: { tyre: 'T1', diff: 'D1' }, desc: '软胎 × 保胎差速：软胎寿命接近中性胎，又保留大部分抓地优势。' },
  ]);
  M2.PARAM_LABELS = deepFreeze({
    grip: ['轮胎抓地（最大合加速度）', 'u/s²'], wear_rate: ['磨损速率倍数', '×'], downforce_k: ['下压系数', ''], drag_k: ['阻力系数', ''],
    accel_max: ['低速推进加速度', 'u/s²'], power: ['功率', ''], gear: ['齿比倍数', '×'], v_rev: ['转速上限对应速度', 'u/s'], rev_fade: ['转速上限渐减区间', 'u/s'],
    brake_max: ['制动器最大减速度', 'u/s²'], decel_coast: ['松踏板减速度', 'u/s²'], roll: ['滚动阻力', 'u/s²'], scrub_k: ['推头附加减速度系数', 'u/s²'],
    t_build_s: ['转角建立/回正时间', 's'], delta_max_rad: ['最大转角', 'rad'], wheelbase: ['轴距', 'u'], v_eps: ['功率公式速度下限', 'u/s'],
    turbo: ['涡轮', ''], turbo_spool_s: ['涡轮建压时间', 's'], turbo_min: ['零增压功率比例', '×'], turbo_drop_s: ['涡轮泄压时间', 's'], turbo_draft_k: ['尾流中建压倍数', '×'], turbo_over: ['满尾流超压', '×'],
    ers_cap: ['电池容量', ''], ers_harvest: ['制动回收比例', '×'], ers_power: ['电推附加功率', ''], ers_accel: ['电推附加低速推进', 'u/s²'], ers_v_min: ['电推最低速度', 'u/s'], regen: ['动能回收', ''],
    draft_gain: ['尾流收益倍数', '×'], draft_range: ['尾流距离倍数', '×'], kerb_pen: ['路肩惩罚（相当于草地车轮数）', '×'], grass_pen: ['草地惩罚倍数', '×'], armor: ['侧碰减速份额权重', '×'], brake_wear: ['制动时磨损倍数', '×'],
    rear_k: ['后轴抓地余量', '×'], diff_k: ['差速负载（推进力压在后轮上的倍数）', '×'], kerb_rear: ['路肩对后轴余量的削减', ''], brake_rear: ['制动压在后轴上的比例', '×'], turbo_amin: ['零增压低速推进比例', '×'], turbo_kick: ['满增压扭矩冲击（差速负载增加）', '×'],
    v_max: ['最高速度（M0）', 'u/s'], accel_throttle: ['推进加速度（M0）', 'u/s²'], decel_brake: ['制动减速度（M0）', 'u/s²'],
  });
  M2.DEFAULT_PARTS = deepFreeze({ tyre: 'T0', aero: 'A0', power: 'P0', diff: 'D0', brake: 'B0', chassis: 'C0' });
  M2.PRESETS = deepFreeze([
    { id: 'std', name: '标准', parts: { tyre: 'T0', aero: 'A0', power: 'P0', diff: 'D0', brake: 'B0', chassis: 'C0' }, note: '全部默认件' },
    { id: 'sling', name: '低阻涡轮弹弓流', parts: { tyre: 'T0', aero: 'A2', power: 'P1', diff: 'D0', brake: 'B0', chassis: 'C0' }, note: '破风尾翼 + 大涡轮：直道与尾流里最快，慢弯出口发肉' },
    { id: 'ers', name: '碳陶晚刹电推流', parts: { tyre: 'T0', aero: 'A0', power: 'P2', diff: 'D0', brake: 'B1', chassis: 'C0' }, note: '混动电驱 + 碳陶晚刹：晚刹、出弯按住 Shift 电推，略费胎（impl-6 去掉了锁止出弯：电推的额外推力叠上锁止差速，出弯车尾一直超限）' },
    { id: 'kerb', name: '电磁悬挂路肩流', parts: { tyre: 'T1', aero: 'A1', power: 'P0', diff: 'D0', brake: 'B0', chassis: 'C1' }, note: '电磁悬挂 + 高下压 + 软胎：骑路肩走直线，弯道王，直道吃亏' },
    { id: 'saver', name: '保胎长跑流', parts: { tyre: 'T0', aero: 'A0', power: 'P2', diff: 'D1', brake: 'B2', chassis: 'C0' }, note: '中性胎 + 保胎差速 + 大电池电推：一套中性胎不进站跑完策略赛，单圈慢、长距离快' },
  ]);

  // 可比较的派生数据（由 M2.derivedStats(params) 用同一个车辆更新算出，见 sim.js）
  M2.STAT_LABELS = deepFreeze({
    top_speed: { label: '极速（无尾流）', unit: 'u/s', better: 'high' },
    draft_top_speed: { label: '极速（满尾流）', unit: 'u/s', better: 'high' },
    t_0_to_10: { label: '0→10 加速时间', unit: 's', better: 'low' },
    exit_6_to_14: { label: '出弯 6→14 加速时间（重刹之后）', unit: 's', better: 'low' },
    brake_dist_from_top: { label: '极速刹停距离', unit: 'u', better: 'low' },
    brake_dist_from_12: { label: '速度 12 刹停距离', unit: 'u', better: 'low' },
    corner_speed_R6: { label: '半径 6 弯的最高稳定速度', unit: 'u/s', better: 'high' },
    corner_speed_R15: { label: '半径 15 弯的最高稳定速度', unit: 'u/s', better: 'high' },
    kerb_decel: { label: '两轮压路肩的附加减速（速度 12）', unit: 'u/s²', better: 'low' },
    tyre_cliff_laps: { label: '进入轮胎衰退期约需圈数', unit: '圈', better: 'high' },
    exit_slide_deg: { label: '慢弯出口全油门车尾外甩角（越小越稳）', unit: '°', better: 'low' },
  });

  function hash32(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return ('0000000' + h.toString(16)).slice(-8); }
  M2.hash32 = hash32;

  /* 把零件选择解析为实际车辆参数（G1）。返回新的冻结对象，不修改任何共享对象。配置标识如 T1-A0-P2-D0-B1-C0。
   * 顺序：基线 → 各件 set → 各件 mul（乘子）→ 组合规则（M2.SYNERGIES 中 kind = rule 的项）。
   * 旧版本（impl-4 及以前）的类别 gear / steer 不再存在；读取旧日志时这两个键被忽略。 */
  function resolveParts(parts) {
    const p = Object.assign({}, M2.G1_CAR), ids = [];
    if (parts) for (const k of Object.keys(parts)) if (!M2.PARTS.some(c => c.cat === k) && k !== 'gear' && k !== 'steer') throw new Error('unknown part category ' + k);
    const picked = [];
    for (const c of M2.PARTS) {
      const id = parts && parts[c.cat] != null ? parts[c.cat] : M2.DEFAULT_PARTS[c.cat];
      const o = c.options.find(x => x.id === id);
      if (!o) throw new Error('unknown part ' + c.cat + '=' + id);
      Object.assign(p, o.set); ids.push(o.id); picked.push(o);
    }
    for (const o of picked) if (o.mul) for (const k of Object.keys(o.mul)) p[k] = p[k] * o.mul[k];
    if (p.regen) {
      if (p.ers_cap > 0) { p.ers_cap = p.ers_cap * 1.6; p.ers_harvest = 0.75; }
      else { p.ers_cap = 60; p.ers_harvest = 0.3; p.ers_power = 24; p.ers_accel = 0.8; }
    }
    const params = Object.freeze(p);
    const sel = Object.freeze(Object.fromEntries(M2.PARTS.map((c, i) => [c.cat, ids[i]])));
    return Object.freeze({ model: 'G1', parts: sel, config_id: ids.join('-'), params_hash: hash32(JSON.stringify(params)), params,
                           synergies: M2.SYNERGIES.filter(s => Object.keys(s.when).every(k => sel[k] === s.when[k]) && !(s.unless && Object.keys(s.unless).every(k => sel[k] === s.unless[k]))).map(s => s.id) });
  }
  M2.resolveParts = resolveParts;
  /* impl-9：某个配方（含雨胎 I / W）下的车辆参数。干地配方 = resolveParts；雨胎 = 本车其余零件 + 中性胎，再按 WET_TYRES 设定抓地、乘磨损。 */
  M2.tyreParams = (parts, id) => {
    const wet = M2.WET_TYRES.find(t => t.id === id), cfg = resolveParts(Object.assign({}, parts, { tyre: wet ? 'T0' : id }));
    if (!wet) return M2.tyreScale(cfg.params, id);
    const p = Object.assign({}, cfg.params, wet.set);
    p.wear_rate = cfg.params.wear_rate * wet.wmul; p.rear_k = cfg.params.rear_k * wet.set.rear_k / M2.G1_CAR.rear_k;
    return Object.freeze(p);
  };
  M2.tyreName = id => { const w = M2.WET_TYRES.find(t => t.id === id); if (w) return w.name; const o = M2.PARTS[0].options.find(x => x.id === id); return o ? o.name : String(id); };
  /* 诊断模式的固定配置：M0，M1 继承参数，不接受改装。 */
  M2.m0Config = () => Object.freeze({ model: 'M0', parts: Object.freeze({}), config_id: 'M0', params_hash: hash32(JSON.stringify(M2.BASE_CAR)), params: M2.BASE_CAR });
  M2.minRadius = p => p.wheelbase / Math.tan(p.delta_max_rad);

  // ---------------- 模式 ----------------
  // ai_levels：AI 使用自身抓地的比例（弯速目标）与制动能力的比例。赛前选定、写入日志，比赛中不变，不随玩家表现调整。
  // post_finish_s：玩家冲线后比赛继续，直到所有车冲线或再过这么多秒（让对手也能完赛）。期间可用界面动作 finish_now 立即结束。
  // impl-5：laps 是引擎默认（spec 没写 laps 时）；formats 是界面里可选的比赛形式。时间上限 = max(time_limit_s, time_per_lap_s × 圈数)。
  M2.RACE = deepFreeze({ laps: 3, time_limit_s: 300, time_per_lap_s: 80, post_finish_s: 20, track: 'loopB', ai_level: 1,
    formats: [{ id: 'sprint', name: '冲刺赛', laps: 3, note: '3 圈。一般不进站：软胎第 3 圈开始掉速，硬胎一路稳定。' },
              { id: 'strategy', name: '策略赛', laps: 6, note: '6 圈。软胎和中性胎跑不完，必须决定什么时候进站、换什么胎。' }],
    default_format: 'strategy',
    ai_levels: [
      { id: 0, name: '慢', grip_use: 0.72, brake_use: 0.72, defend: false },
      { id: 1, name: '中', grip_use: 0.90, brake_use: 0.88, defend: true },   // 与测试/矩阵用的脚本玩家相同（tests/driver.js SCRIPT_LEVEL）
      { id: 2, name: '快', grip_use: 0.96, brake_use: 0.94, defend: true },
    ],
    ai_ids: ['AI-1', 'AI-2', 'AI-3', 'AI-4', 'AI-5'] });   // impl-6：短赛默认 5 辆对手（共 6 车）；AI-6、AI-7 只在赛事挑战里出场
  M2.PRACTICE = deepFreeze({ default_track: 'loopB' });
  /* impl-6 赛事挑战：4 站，按顺序解锁（通过上一站才能开下一站）。每站是一场条件固定的短赛（引擎模式 race）：
   *   laps 圈数、ai_level 对手强度、ai_ids 对手阵容、wear_mul 所有车的磨损倍数（换胎后照样生效）。
   *   goal：{ pos: N } = 完赛且名次 ≤ N（允许使用 T 恢复，结果里如实记下）。
   *   calib：脚本驾驶（tests/driver.js，不是人类）在这一站的实测，用来说明“为什么要改装”。只是说明文字，不参与判定。 */
  M2.EVENTS = deepFreeze([
    { id: 'E1', name: '第 1 站 · 开幕战', track: 'loopB', laps: 3, ai_level: 0, ai_ids: ['AI-1', 'AI-2', 'AI-3', 'AI-4', 'AI-5'], wear_mul: 1, goal: { pos: 3 },
      brief: '熟悉赛道、对手和进站。对手是“慢”档。',
      need: '默认车就能完成。',
      calib: '脚本驾驶（impl-7，赛道事故关）：默认车第 1（领先约 9 秒）。' },
    { id: 'E2', name: '第 2 站 · 弹弓冲刺', track: 'loopB', laps: 3, ai_level: 2, ai_ids: ['AI-6', 'AI-1', 'AI-3', 'AI-7', 'AI-5'], wear_mul: 1, goal: { pos: 1 },
      brief: '3 圈冲刺，对手是“快”档，以涡轮、低阻尾翼为主，直道和尾流里很快。必须拿第 1。',
      need: '只有 3 圈，轮胎寿命不是问题：要的是弯速（软胎）。光在直道上和它们比快不够。',
      calib: '脚本驾驶（impl-8，赛道事故关）：默认车第 3（落后橙约 2.1 秒）；软胎第 1（领先约 1.1 秒）；保胎差速第 2。' },
    { id: 'E3', name: '第 3 站 · 高温耐久', track: 'loopB', laps: 4, ai_level: 2, ai_ids: ['AI-5', 'AI-1', 'AI-3', 'AI-7', 'AI-4'], wear_mul: 2.0, goal: { pos: 2 },
      brief: '路面高温：所有车磨损 ×2.0。4 圈，对手是“快”档，中性胎不到 2 圈就进入衰退期。前 2 名过关。',
      need: '要么一套胎撑到底（保胎差速、硬胎、高下压），要么算好进站。软胎一停也来不及。',
      calib: '脚本驾驶（impl-8，赛道事故关；对手会让线，阵容换成快档 + 白车）：默认车进站一次第 4；保胎差速不进站第 2（领先第 3 约 2 秒）；软胎进站一次第 4。' },
    { id: 'E4', name: '第 4 站 · 冠军赛', track: 'loopB', laps: 5, ai_level: 1, ai_ids: ['AI-3', 'AI-6', 'AI-5', 'AI-7', 'AI-1'], wear_mul: 1.3, goal: { pos: 1 },
      brief: '5 圈，磨损 ×1.3。最难缠的是青（保胎长跑：保胎差速 + 混动 + 动能回收），它不进站。必须拿第 1。',
      need: '光保胎不够快，光快又撑不住：要把保胎和速度组合起来。',
      calib: '脚本驾驶（impl-8，赛道事故关）：默认车进站一次第 3（落后青约 1 秒）；大涡轮 + 保胎差速不进站第 1（领先约 2.1 秒）；软胎进站一次第 2。' },
  ]);

  // ---------------- AI 对手（[impl-3 暂定]，未调校） ----------------
  // AI 使用与玩家相同的车辆更新与离散输入（转向请求 −1/0/+1、推进/制动/滑行），转向请求切换有最小保持时间。
  // AI 读取：完整道路几何、自身精确状态、其他车辆（含玩家车）的位置与速度。AI 不读取玩家按键，不读取名次，不改性能。
  const CTL = {
    look_base: 2.0, look_gain: 0.35,          // 前视距离 = look_base + look_gain·v
    dwell_s: 2 / 120,                         // 转向请求两次切换的最小间隔（2 个 tick；比人手点按快，见文档“已知限制”）
    steer_deadband: 0.03, steer_grip_frac: 1.0,   // 想要的转角不超过 steer_grip_frac × 当时抓地能兑现的转角
    hyst: 0.25,                               // 踏板切换的速度回差
    plan_step: 0.5, plan_max: 60,             // 向前查看弯道的步长与最大距离
    brake_margin: 1.0,                        // 制动提前量（单位）
    offline_tol: 0.6, offline_grip: 0.85,     // 横向位置离目标车道超过 offline_tol 时，弯速按 offline_grip × 等级抓地比例规划
    slip_lift: 0.05,                          // 推进中自身 slip 超过它就松开
    // impl-6 防守（只在 ai_levels.defend 的等级）：后方 def_gap 内有车以 > def_close 的速度追近、自己在直道上、前方 def_look 内有弯、车速 > def_min_v →
    //   一次换线护住下一个弯的内侧（目标横向位置 = 弯内侧 def_inside × 车道上限），保持 def_hold_s；之后 def_cool_s 内不再防守（不来回挡）。
    def_gap: 7.0, def_close: 0.4, def_look: 45, def_min_v: 8.0, def_inside: 0.75, def_hold_s: 2.2, def_cool_s: 7.0,
    ur_lift: 1.35, beta_lift: 0.12,             // impl-6：推进中后轴利用率超过 ur_lift 或车尾滑移角超过 beta_lift 就松开
    lane_rate: 2.0,                           // 车道目标横向平移速度（单位/秒）
    traffic_width: 1.0,                       // 横向间隔小于它算“同一车道”
    pass_gap_base: 3.0, pass_gap_t: 1.5,      // 前车距离 < base + t × 接近速度 时开始变道
    pass_offset: 1.5, pass_hold_s: 1.5,       // 变道后的车道 = 前车横向位置 ± pass_offset；至少保持 pass_hold_s
    slow_car_v: 2.0, slow_car_gap: 6.0,       // 前方 slow_car_gap 内有几乎不动的车（速度 < slow_car_v）：不管接近速度多少都当作要绕开的车
    side_clear_gap: 3.5,                      // 目标车道前后这么长范围内不能有别的车
    alongside_gap: 2.2, alongside_len: 1.5, alongside_min_lat: 0.7, alongside_lat: 1.3,   // 旁边（前后 alongside_gap 内、横向相隔 ≥ alongside_min_lat）有车时，目标横向位置与它至少保持 alongside_lat：不往并排的车身上打方向
    /* impl-8 让线（赛车里“谁先占住内线谁有权走线”的规矩，同类游戏里最容易读懂的近身攻防）：前方 yield_look 内有弯（或已经在弯里）、
     *   旁边有车在这个弯的内侧（横向比我更靠内 ≥ yield_lat）、它的车身中心不落后我 yield_overlap 以上 → 这个弯的弯速按 yield_use 规划（让出、跟到它后面），
     *   保持 yield_hold_s。车手越激进 yield_overlap 越小（越晚才让）。占着内线的一方不让。安全车期间不需要。 */
    yield_look: 22, yield_overlap: 0.9, yield_lat: 0.6, yield_use: 0.86, yield_hold_s: 1.2,
    edge_margin: 0.7,                         // 车道中心离路肩的最小距离
    follow_width: 0.7, follow_gap_base: 1.6, follow_gap_t: 0.12, follow_dv: 0.3, crawl_v: 2.0,   // 正前方近处有车：目标速度 ≤ max(crawl_v, 前车速度 − follow_dv)。crawl_v：不会在停着的车后面完全停死，而是慢慢蹭过去找空当
    recover_after_s: 1.5, stuck_after_s: 2.0, stuck_v: 0.5, // 四轮离路这么久 / 几乎停住这么久 → 用恢复（与玩家的 T 同一规则）
    finish_speed: 6.0,                        // 冲线后的目标速度
    m0_grip: 4.0,                             // 只给诊断场地（M0）上的脚本用：规划弯速时假设的横向加速度
  };
  M2.AI_CTL = deepFreeze(CTL);
  /* AI 进站规则（明文，玩家可以在赛前情报里看到；实现见 ai.js pitDecide）：每圈到达维修道入口前 pit_look 处时，
   *   每圈磨损 per = 这套胎的磨损 ÷ 已跑距离 × 圈长；剩余圈数 rem；
   *   wear + per·rem ≤ pit_wear → 能跑完，不进；wear + per ≤ next_lap_wear → 还能再跑一圈，下圈再看；否则进站（最后一圈不进）。
   *   impl-6：只剩一圈且 wear + per ≤ last_lap_wear（预计不会磨穿）→ 不进站，硬撑到终点。
   *   换上的配方：剩余圈数内预计磨损不超过 cliff_margin 的最软配方（软 → 中 → 硬；都不行就硬胎）。 */
  M2.AI_PIT = deepFreeze({ pit_look: 12, pit_wear: 0.8, next_lap_wear: 0.75, cliff_margin: 0.72, last_lap_wear: 1.0 });
  /* impl-12 三条线（spec.lines；引擎缺省关）。实现见 ai.js 的 M2.lines 与 policy 的“走线模式”。
   *   快线：横向位置 e(s) = w × 走线辅助的外—内—外偏移 e_rl(s)（raceline.js，离路缘 1.3）。贴合度 w 按车手的速度能力值：
   *         w = w0 + (spd − spd0) × w_per，限制在 [w_min, w_max]；对手按“等效速度” spd = 80 + (弯速抓地比例 − 0.885) / 0.0035（与 M2.aiRatings 同一个反算）。
   *         慢档对手不走线（保持固定车道，难度不变）。
   *   雨线：e(s) = rain_rf × w × e_rl(s)：弯心和刹车区都离橡胶走线约一个车宽。
   *   守线：被追近时（与 impl-6 防守同一个触发条件），从现在起平滑移到下一个弯的内侧（def_in × 车道上限），保持到弯心，再用 def_out 单位平滑回到快线。
   *   湿路上的橡胶走线变滑（物理规则，对所有车一样，包括你自己开）：离橡胶走线（w = 1）横向距离 d < band 时，
   *         机械抓地 × (1 − slick × (1 − d / band) × min(1, 本地积水 / slick_full))，下压那部分减一半；
   *         同时“干线”（走线积水，干得快）跟着橡胶走线：|lat − e_rl| ≤ dry_w 用走线积水，之外 dry_blend 内渐变到全局积水。
   *   换雨线：橡胶走线上的积水 ≥ 车手门槛 thr = rain_on + rain_spread × u（u：车手意识越低 / 对手失误倾向越高越大）；低于 thr − rain_hyst 换回快线。 */
  /* Q18 R9 (spec.q18_r9 === true only; every reader checks the spec first, so with R9 off nothing here is read).
   *   flow band: per-car multipliers in Run._mods (same for every car), deployment fade moved up with the faster car;
   *   line: full-width out-in-out base line (edge margin 0.8 m -> +/-2.40 m on loopB), braking preview curvature averaged over 6 m;
   *   pace: save does not cut corner grip, wears 35 % less and recharges ERS per clean corner; healthy plateau to 72 % wear;
   *   endgame: a pressed (< 3.2 m) high-tension / worn rival in the final laps is more likely to show the R7 late-lock tell. */
  M2.Q18R9 = deepFreeze({ dfK: 1.5, dragK: 0.80, powerK: 1.45, vRevAdd: 3.0, taper: { v_lo: 21.5, v_hi: 24.0 },
    aiPaceSpread: 0.5, lineW: 1.0, lineMargin: 1.0, kapSmoothM: 6,
    saveGrip: 0, saveWear: 0.65, saveHarvest: 0.20, plateauW: 0.72, cliffW: 0.75,
    crackGapM: 3.2, crackTensionK: 1.2, crackGrindK: 0.8, finalReachK: 0.35, streakV: 20,
    // ---- R9.5: living pack, committed late brake vs cruising margin, leader owns the corner exit, speed-scaled windows
    edgeMuK: 0.92,            // swept-edge guard: friction share used for the sideways stop (R9 base .65 braked mid-road)
    cruiseBrakeK: 0.86,       // a car NOT committing a move brakes with a tyre-saving margin (brake_use x this)
    breathE: 0.55,            // player autopilot (std/push, not manual): balanced deploy on straights above this SoC
    aiPressK: 1.8, aiPressGapK: 1.5, aiDirtyK: 0.6,   // AI-vs-AI: pressure-mistake chance x, pressure gap x, dirty-air loss x
    towGapK: 1.25,            // far tow band reaches 25 % further (sniff the pack ahead)
    leadAheadM: 0.5, leadMinSepM: 1.17,   // wheel to wheel: the car > 0.5 m ahead owns its line (keeps >= 1.05 m from the other)
    calmK0: 0.45, calmTensK: 1.1,         // final-lap Surge composure drain = calmK0 + calmTensK x max(tension, grind)
    winRefV: 17, sparkDecel: 11 });
  /* Q18 R10 (spec.q18_r10, on top of R9.5): the player owns the pace. The autopilot runs a safe base lap; the player adds the
   * apex-exit slingshot (E inside a short window past the apex of T1 / T5 / T6), answers louder windows, and wins / loses duels
   * on real braking + corner ownership. Brake-rate changes ramp; a worn tyre warns before the cliff. */
  M2.Q18R10 = deepFreeze({
    breathFullE: 0.92,                 // autopilot only deploys (bal) to avoid wasting harvest on a nearly full battery
    apexCorners: ['T1', 'T5', 'T6'], apexOpenFrac: 0.5, apexWinS: 0.45, apexBoostS: 1.8, apexMinE: 0.15, apexCostK: 0.65, apexPowK: 2.2,
    brakeRampS: 0.42,                  // cruise <-> committed brake-rate change takes this long (no one-tick brake check)
    brakeSmoothV: 1.0, brakeSmoothMin: 0.35, brakeDwellS: 0.16,   // continuous, proportional braking (no brake/coast flicker)
    edgeRouteM: 0.45,                  // swept-edge guard: ignore an S-bend crossing whose own route stays this far inside the edge
    hairpinK: 0.10, hairpinLam: 0.40, diveGripK: 1.03,            // hairpin wedge: near-centre apex, committed grip request on entry
    exitOwnM: 9,                       // a diver that owns the apex keeps the twin corridor until this far past its exit anchor
    limRateMs: 3.0,                    // twin-corridor limit slew rate (m/s): no lateral step when the corridor rule switches
    defSweetS: 1.45,                   // defence decision window (s)
    tyreWarnW: 0.68, botPitW: 0.70 });
/* Q18 R11 (spec.q18_r11 on top of R10): real-time tactical driving on the 762 m loopGP. Vehicle multipliers mirror
 * Run._mods / replay.js (same order, after the R9 band). taper = ERS high-speed fade for the 31 m/s straight. */
M2.Q18R11 = deepFreeze({
  track: 'loopGP', laps: 8, kLen: 762.34 / 422.3,
  powerK: 2.40, dragK: 0.45, vRevAdd: 12.0, dfK: 1.15, accelK: 1.45, runoffDecel: 5.5, taper: { v_lo: 29.5, v_hi: 33.0 },
  energyCapK: 1.85, lapCapK: 1.85, wearLapK: 1.5, pitStopS: 1.6,
  draft: { d_full: 8, d_max: 65, max_reduction: 0.34, min_reduction: 0.22 },
  // player controller
  uMax: 0.92, duRate: 1.65, duEase: 0.08, uRelax: 0.12, ldA: 4.5, ldB: 0.42, ldK: 18.0, ldMin: 5.0, ldMax: 19.0,
  cruiseThr: 0.88, autoBrakeK: 0.97, lateK: 1.02, lockK: 1.10, hardBrakeK: 1.06, lockSpinS: 1.5, harvestS: 2.0, steerS: 1.18,
  launchWinS: 0.35, launchBoostS: 1.5, launchBoostK: 1.25, jumpPenS: 0.25,
  // ai tactics
  ttcS: 2.4, ttcGapM: 24, ttcDv: 0.5, corridorM: 0.45, lacDecel: 2.2, lacGapM: 12, lacClearM: 1.1, dirtyOffM: 0.65, hotLateK: 1.07,
  rubDv: 5.0, rubYawK: 0.15, rubLoss: 0.4,
  // camera
  camPitchDeg: 42, camDistK: 0.70, camYawRate: 48, spineWinM: 90, fovPushDeg: 6, camYOff: 0.17,
  brakeBoards: { T1: [150, 100, 50], T3: [100, 50], T5: [150, 100, 50] }, railPitchM: 8,
  tyreWarnW: 0.68,
});
/* Q18 R12 (spec.q18_r12 on top of R11): live health envelope, linked active aero, kerb-hook rudder, latched E pulse,
 * personality AI. No vehicle multipliers here (nothing for replay.js to mirror); this table is logged through rules_ext. */
M2.Q18R12 = deepFreeze({
  gpTracks: ['gpSpielberg', 'gpMonza', 'gpSilverstone', 'gpInterlagos'], defaultTrack: 'gpSpielberg',
  veh: { powerK: 1.0, dragK: 0.85, vRevAdd: 0.0, dfComp: 0.75, dfRef: 0.034 },   // dfComp: pull every car's downforce toward dfRef (0..1), so one wing part does not decide the race   // R12 vehicle multipliers (after the R11 band; mirrored in replay.js r12P)
  kmhK: 10.2, gearKmh: [0, 75, 115, 155, 195, 235, 275, 312],
  aiX: true, aiConv: 0.7, aiPaceK: 1.13, aiUseCap: 1.0, aiRK: 1.15, aiOffS: 9.0, draftK: 1.4, aiPulse: true, aiReserve: { brute: 0.25, steady: 0.45, fox: 0.55 }, aiCoolS: 4.0, contactCap: 'mid',   // R12.1: AI symmetric X-mode / pull each driver's pace toward the field mean (0..1) / field pace factor on grip_use & brake_use
  wearLapK: 1.05, kapSmoothM: 6, cornerK0: 1.12, cornerK1: 0.18, cornerR0: 28, cornerR1: 9,   // envelope calibration: the static R11 envelope is ~12 % (R28) .. 30 % (R9) below the real out-in-out limit
  gripLo: 0.45, gripHi: 1.15, axleBrokenK: 0.80, axleWearK: 0.10,
  uMax: 0.82, laneFrac: 0.5, relaxRate: 0.90, besidePredS: 0.4, besideM: 4.5, besideGapM: 0.38, hookU: 0.74, kerbGripK: 1.07,
  cruiseThr: 0.86, autoBrakeK: 0.95, brakeUse: 0.85, guardK: 1.07, guardBrakeK: 1.13, screechK: 1.0, fast: { loopGP: ['T2', 'T6'] }, fastR: 16, heavyR: 15,
  harvestS: 2.2, heatShedS: 2.0, steerS: 1.20,
  xDragK: 0.78, xDfCut: 0.18, xLatOnK: 0.42, xLatOffK: 0.55, xKapMin: 1 / 45, xOpenS: 0.35, xCloseS: 0.12, xAheadS: 0.45, brakeDfK: 0.12,
  wallM: 0.05, wallDecel: 24.0, wallVFloor: 5.0, wallYawK: 0.08, runoffDecel: 12.0,
  eMinFrac: 0.15, eFloorFrac: 0.004, pulseS: 2.5, pulsePowK: 1.0, otPowK: 1.35, pulseCost: 0.40, otCost: 0.46, otGapS: 1.0,
  towLoM: 10, towHiM: 50, towLatM: 1.6, followM: 2.5, followTtcS: 1.4, followT: 0.36, followMin: 2.8, harvestK: 0.35,
  arcM: 4.0, clearS: 0.25, fovPulseDeg: 7,
  // ai
  peekS: 0.85, peekOffM: 0.75, aiLaneRate: 1.9, atkGapM: 12, atkFollowS: 0.6, atkMinCornerM: 60, atkCoolS: 2.5, bruteAggr: 0.7, foxAggr: 0.4, foxErr: 0.3, doorMoveM: 0.5, doorGapM: 14, slamGapM: 7, slamS: 0.9,
  earlyBlockM: 65, earlyInU: 0.45, dummyGapM: 16, dummyOutU: 0.7, dummyInU: 0.6, dummyCutFrac: 0.5, dummyExitM: 25,
  pressM: 15, pressBaseS: 5, pressErrS: 6, pressCoolS: 4, crackAtM: 40, crackS: 1.6, crackLateS: 0.7, crackPassS: 5, wideM: 1.3,
  nemLaps: 1.5,
});
/* Q18 L12（EXP-07A 推头 / 入弯预警参数）。原来是 q18_r12.js 里的局部常量，不进任何指纹；R13 起搬到这里 → 自动进 rules_ext 与 rules_hash13。数值与 5dc5 完全相同。
 *  old = 5dc5 的数值（spec.q18_ol13 === 'old'）；soft = R13 默认：刮擦上限 20 → 7 u/s²（不超过玩家自己满刹 7.0），转向削减建立后 0.15 s 线性到满额（上限 0.55 不变）。
 *  建立条件（按 W、超安全车速 1.05、慢弯、v > 8）与 tauUp / tauDn / gripLock 两档相同。 */
M2.Q18L12 = deepFreeze({
  old:  { olK0: 1.05, olSpan: 0.20, tauUp: 0.15, tauDn: 0.90, steerCut: 0.55, steerRampS: 0,    gripLock: 0.30, scrubMax: 20.0, scrubVLo: 6, riskT1: 1.2, riskT2: 0.5 },
  soft: { olK0: 1.05, olSpan: 0.20, tauUp: 0.15, tauDn: 0.90, steerCut: 0.55, steerRampS: 0.15, gripLock: 0.30, scrubMax: 7.0,  scrubVLo: 6, riskT1: 1.2, riskT2: 0.5 },
});
/* Q18 R13 开关与参数（全部写进日志 spec / spec_eff13；缺省键 = 旧行为，老日志回放不变；游戏页显式写入新值）。
 *  q18_ped13: 'auto'（5dc5：松 W = 0.86 巡航 / 自动刹车 / 跟车防追尾 / 快弯护航） | 'coast'（R13 默认：松 W 后 coastS 内油门线性收到 0，之后 0 油 0 刹，刹车只由 S 提供）
 *  q18_rescue13: 'off' | 'on'（R13 默认；只在 ped13=coast 下有意义）：预计 rescueS 内出界 / 撞墙，且车已越过自己的目标线仍在外移 → 满刹（不转向），HUD 显示“辅助介入”，写事件 q18r13_rescue
 *  q18_ol13: 'old' | 'soft'（R13 默认）→ M2.Q18L12[...]
 *  q18_cmp13: 'off' | 'on'（R13 默认；纯表现层：小段计时 / 最好圈 / 实时 delta / 幽灵车，不进仿真） */
M2.Q18R13 = deepFreeze({
  coastS: 0.20,                       // 松 W 后油门 1 → 0 的线性收敛时间（s）（manual=false 路径）
  releaseRampS: 0,                    // 松 W 后油门 1 → 0 的线性收敛时间（s）（manual=true 发布路径；0 = 即刻 coast）
  T2_W: { s0: 300.708, s1: 392.769, len: 92.061, R: 8.5, baseline: { d: 2, t: 2.314 } },   // S2: T2 窗口 — T2 入口前 45m → 出弯 +30m，固定 s 坐标，随规则哈希进 key
  rescueS: 0.50, rescueHoldS: 0.15, rescueVMin: 6.0, rescueOverM: 0.10, rescueBv: 1.0,   // 救急：预计 rescueS 内出界/撞墙；越过目标线 rescueOverM 以上；最短保持 rescueHoldS；刹车量 rescueBv
  rescueOlMin: 0.05, rescueOverK: 1.10,   // 且车确实超出抓地/车速包络（推头量 > rescueOlMin 或 车速 > rescueOverK × 实时安全车速）；安全车速下的主动 A/D 变线永远不触发
  defaults: { ped13: 'coast', rescue13: 'on', ol13: 'soft', cmp13: 'on' },   // 游戏页默认（app.js 显式写入 spec）
  legacy:   { ped13: 'auto',  rescue13: 'off', ol13: 'old',  cmp13: 'off' },  // spec 缺键时引擎取的值（= 5dc5 行为）
  values:   { ped13: ['auto', 'coast'], rescue13: ['off', 'on'], ol13: ['old', 'soft'], cmp13: ['off', 'on'] },
});
/* Q18 四订单统一开关表。键名 q18.单号.名字，默认开；地址栏 ?q18.0.frames=0 关单项，?q18=off 一键全关（= 基线 f821aa1 行为）。
 * 小写名：不进 rules_ext / rules_hash13（旧日志的规则核对口径不变）。sim: true 的开关由 app 显式写进 spec.q18_flags
 * （缺键 = 关，旧日志回放不变）；其余是页面级观测开关，取值写进会话日志 q18_flags。日志附加字段版本 telemetry_schema。 */
M2.TELEMETRY_SCHEMA = 'q18-tel/2';   // q18-tel/2: + compareRun covers q18_input; auto mode_change written to input stream; step 1–4 named switches
M2.q18Flags = (() => {
  const table = deepFreeze({
    'q18.3.steering': { def: true, sim: true },
    'q18.3.brake': { def: true, sim: true },
    'q18.3.rescueCap': { def: true, sim: true },
    'q18.3.damage': { def: true, sim: true },
    'q18.2.modes':    { def: true, sim: true },
    'q18.1.clamp':    { def: true, sim: false },
    'q18.1.interp':   { def: true, sim: false },
    'q18.1.static2d': { def: true, sim: false },
    'q18.1.single':   { def: true, sim: false },
    'q18.1.rafClock': { def: true, sim: false },
    'q18.1.ghostSlice': { def: true, sim: false },
    'q18.0.frames':   { def: true, sim: false },   // 0.1 帧时数：dtRing / stepsPerFrame / interpOn，每 120 tick 结算
    'q18.0.brakesrc': { def: true, sim: true },    // 0.2 刹车来源：ctrl.src + 每场四源计数与断言（只观测）
    'q18.0.log':      { def: true, sim: false, ctl: true },   // 0.3 对照：关 = Run 不录日志
    'q18.0.ghost':    { def: true, sim: false, ctl: true },   // 0.3 对照：关 = 不建 / 不画幽灵车
    // step 1–4 named switches (q18-tel/2): each step has its own flag; default = new behaviour; ?q18.s1.cmp=0 etc. to disable
    'q18.s1.cmp':     { def: true, sim: false },   // step 1 可比：分段 delta / 最好圈 / 幽灵车（纯表现层，不进模拟）
    'q18.s2.coast':   { def: true, sim: true },    // step 2 因果：松 W = 0.2 s 线性滑行 + 三处自动刹车取消
    'q18.s3.soft':    { def: true, sim: true },    // step 3 代价：推头刮擦 7 m/s² + 转向削减 0.15 s 线性
    'q18.s4.rescue':  { def: true, sim: true },    // step 4 救急辅助：出界/撞墙前 0.5 s 满刹
  });   // ctl: 对照开关——开着就是基线行为，所以 ?q18=off 不动它，只能单独关
  const OFF = /^(0|off|false)$/i, ON = /^(1|on|true)$/i;
  function resolve(get) {
    const all = get ? get('q18') : null, o = {};
    for (const k of Object.keys(table)) { const v = get ? get(k) : null; o[k] = v != null && OFF.test(v) ? false : v != null && ON.test(v) ? true : all != null && OFF.test(all) && !table[k].ctl ? false : table[k].def; }
    return o;
  }
  function simSpec(flags) { const o = {}; for (const k of Object.keys(table)) if (table[k].sim && flags[k]) o[k] = true; return o; }
  return { table, resolve, simSpec };
})();

  M2.LINES12 = deepFreeze({ w0: 0.75, spd0: 74, w_per: 0.25 / 22, w_min: 0.6, w_max: 1.0, q: 0.025, ds: 1.0, k_min: 1 / 200,   // 探针 B：速度 74 比 96 每圈慢 0.96 s
    rain_rf: 0.7, band: 0.9, slick: 0.2, slick_full: 0.3, dry_w: 0.6, dry_blend: 0.6,   // 探针 D（单车 D1）：干地雨线每圈慢约 0.8 s，全湿快约 1.7 s
    rain_on: 0.22, rain_spread: 0.15, rain_hyst: 0.08,
    def_in: 0.75, def_min_in: 8, def_rate: 2.0, def_out: 14 });
  /* impl-12 攻防猜拳（spec.duel，要求三条线 spec.lines；缺省关）。所有车同一套规则，不看名次、不改车；抽签用单独的随机数流（不动其他随机数）。
   *   憋：贴在正前方同一圈的车身后 < press_s 秒 = 施压；每跟着出一个弯 n + 1（透视显示“憋 n 弯”）。
   *   守方先选：有人憋着它、离下一个弯入口 < 车速 × tell_s 时，选守内线 in（移到弯内侧，同守线）或照走快线 fast。
   *     记仇：同一攻方最近两次用同一招 → 按那一招来防（晚刹 → 守内线；回切 / 外线绕 → 照走快线），概率 (grudge0 + grudge_k × 防守) × 记仇滑块；
   *     否则守内线的概率 in0。Q 死守：一定守内线。不走线的慢档对手：照走快线。你自己开：出手那一刻按你的横向位置算（弯内侧 ≥ in_lat = 守内线）。
   *   攻方后选：离下一个弯入口 < 车速 × dec_s、距前车 < strike_gap_s 秒、不在冷却、时机到了（见下）→ 出手，挑招：
   *     看守法：看对的概率 read0 + read_k × 意识；进攻型 atk_late 的概率直接晚刹，否则挑克制招（看到守内线 → 回切，看到照走快线 → 晚刹）；
   *     抓地优势（轮胎、积水、走线变滑都算）≥ wide_min、并且外线绕的把握更大 → 外线绕。
   *   结果按克制表抽签：p[招][守法] + 憋的弯数（最多 stack_max）× 施压滑块 + rate_k × (攻方进攻 − 守方防守) + 咬住窗口 bite_k，夹到 [p_min, p_max]；
   *     外线绕 = wide0 + wide_k × 抓地优势（不超过 wide_max）。
   *     成：守方输了这个弯——不再守线，往攻方的另一侧让出（攻方晚刹走内侧 → 让到外侧 yld_out；回切 = 守着内线到弯心、出弯被甩到外侧 yld_wide；
   *       外线绕走外侧 → 让到内侧 yld_in；保持到出弯后 yld_ext 单位，被超过 / 出手结束就收回），
   *       这个弯的弯速比例 × lose_use；从它进这个弯起，车速不高于“攻方的速度” − lose_dv（被塞住 / 出弯慢，只能让）；
   *       “攻方的速度”在弯里 = 攻方只按弯道规划的目标速度，直道上 = 攻方实际车速；攻方这一刻正被它挡住减速时沿用上一次的值
   *       （免得攻方被它挡住减速、它又跟着让，两车一起拖慢）；
   *       保险：不低于自己按弯道规划的速度 × lose_floor（直道上规划 = 全油 → 这一条不起作用）；
   *       守方自己正在打更前面的车 → 那次出手作废；输弯期间它不出手。
   *       直到被超过或出手结束。攻方走自己的招式线，被挡住时用平常的超车变线（不加速、不穿车）。你自己开时不强制你，只按物理。
   *     不成：攻方这个弯的弯速比例 × block_use（被堵住、收油，不硬塞），之后冷却（出手冷却滑块，秒）。
   *     一次出手从决定起最多 win_s 秒（没抽中的 win_miss_s 秒：这个弯见分晓，出弯后再靠速度超过去不算这次出手）；期间领先守方超过认定余量 = 成功。
   *   招式线（透视：晚刹红 / 回切橙 / 外线绕紫）：晚刹 = 移到弯内侧 late_in，这个弯的规划减速度 × late_brake；
   *     回切 = 进弯前在外侧 cut_out，过了弯的前 cut_apex 段换到内侧 cut_in（交叉线：晚切弯心、出弯从内侧切回来），保持到出弯后 yld_ext 单位；
   *     外线绕 = 整个弯都在外侧 wide_out。
   *   时机（style）：你的车手按节奏（进攻 / 标准 / 保胎），对手按侵略性（≥ atk_aggr 进攻，≤ save_aggr 保胎，其余标准）。
   *     进攻 = 憋满 1 弯或有下面任一时机；标准 = 憋满 2 弯，或前车失误 / 前车出弯慢（这个弯里差距缩小 ≥ slow_gain_s）/ 前车胎更旧（磨损多 ≥ wear_d）/ 最后 last_laps 圈；
   *     保胎 = 只在前车失误或最后 last_laps 圈。
   *   边界：起步纪律期、安全车、要进站的车（攻守任一方）、套圈车不出手。
   *   放他过（经理层）：让过以后 bite_s 秒内是咬住窗口：不看时机、不看冷却，成功率 + bite_k。
  *   关卡探针（scripts/q12_p2_par.js，16 种子 6 圈满场，drafts/p2par/v8.txt）：加 win_miss_s 3、block_use 0.9 → 0.82 后 选错成功率 中档 23% → 9%、快档 20% → 10%，
   *     选对 61% / 55%；B 打法（v8_B.txt）：标准 平均名次 4.38、进攻 4.75（逐场 8 好 7 差 1 平）。
   *   晚刹锁胎 late_lock：晚刹没抽中（硬塞没成）→ 攻方轮胎磨损 + late_lock（锁死磨出平点）。只罚失败，乱塞的人自己买单（契约“进攻更费胎”）。
   *     依据（64 种子，你的车手 进攻 对 标准，对手中档）：没有锁胎时 6 圈 进攻 4.13 / 标准 4.68（标准好 15 差 38）、3 圈 3.61 / 3.97（21 / 33）= 无脑进攻白赚；
   *     late_lock 0.05：6 圈 4.30 / 4.32（24 / 27）、3 圈 3.97 / 4.05（27 / 27）= 两种打法打平；满场 32 种子 选对 65% / 63%、选错 14% / 13%（drafts/p2par/v11.txt）。
   *     对照：每次晚刹都扣 0.03（成不成都扣）→ 6 圈标准占优（32 / 17）但满场选错 中档 28%（胎况差距变大、没抽中也被超），所以没用。 */
  /*   速度优势 pace_k / fail_k（11-28 决定 11 = A）：dpc = 攻方 − 守方这一刻有效的抓地使用率（车手速度能力 × 节奏 × 对手强度）。
   *     成功率 + pace_k × dpc（滑块 du_pace 是倍数）；没抽中时这个弯的弯速比例 = block_use + fail_k × dpc，夹到 [bu_min, bu_max]（滑块 du_fail 是倍数）。
   *     原因：没有这一项时，“进攻”只多出手、不更容易成，遇上失败代价就是亏——缺省参数下进攻在 4 圈以上、压缩圈数、两条测试赛道上大多显著更差，从没显著更好（鸡肋）。
   *     依据（11-28 修正 effG 重复乘 pace 之后重测；scripts/q12_p2_sit.js 48 种子配对 + scripts/q12_testtracks.js 两条测试赛道，drafts/p2sit/rbF_A_*.txt、finF_A*.txt、outputs/impl-12_方案/P2_稳健性_磨损里程图.png）：
   *     打法取舍随“总磨损里程 = 圈数 × 圈长 × 磨损倍数”变化：折合 loopB ≤ 约 6 圈，进攻更好或持平（loopB 2 圈 −0.50 名、3 圈 −1.06、6 圈 −0.90；街道型 6 圈 −0.40）；折合 ≥ 约 10 圈或软胎，标准更好或持平（loopB 10 圈 +0.58、软胎 3 圈 +1.10、街道型 / 高速型 4 圈 × 磨损 2 +1.23 / +1.42；二档对手 10 圈持平 +0.13）；8 圈上下打平。无速度项（E0）时进攻从未显著更好，16 个情境里 10 个显著更差。
   *     关卡（32 种子 × 两档对手）：loopB 选对 64% / 58%、选错 16% / 12%（E0 约 14% / 13%）；街道型 74% / 61%、20% / 21%；高速型 64% / 51%、23% / 22%；三条赛道合计 选对约 62%、选错约 19.6%。温和代价 + pace_k 4 的方案 B（旧公式下测）和 E0 一样进攻从未显著更好，没采用。
   *     已知：保胎在 6 圈以上比标准好 1–3 名，原因是少进一次站——impl-11 原样代码就是这样（feat=none：6 圈 −2.98 名），不是攻防层造成的，留给 P4（进站性格 / 进站门槛）处理。 */
  M2.DUEL12 = deepFreeze({ press_s: 0.8, strike_gap_s: 0.5, tell_s: 1.8, dec_s: 1.2, win_s: 5.0, win_miss_s: 3.0, bite_s: 3.0, bite_k: 0.1, lose_use: 0.9, lose_dv: 3.0, lose_floor: 0.5,
    yld_out: 0.35, yld_in: 0.6, yld_wide: 0.7, yld_ext: 20, cut_in: 0.6,
    p: { late: { in: 0.08, fast: 0.72 }, cut: { in: 0.72, fast: 0.12 } }, wide0: 0.1, wide_k: 6, wide_min: 0.04, wide_max: 0.8,
    stack_max: 3, rate_k: 0.1, p_min: 0.02, p_max: 0.9,
    read0: 0.55, read_k: 0.4, grudge0: 0.5, grudge_k: 0.45, in0: 0.5, atk_late: 0.8,
    atk_aggr: 0.8, save_aggr: 0.35, slow_gain_s: 0.08, wear_d: 0.06, last_laps: 2, in_lat: 0.8,
    block_use: 0.82, late_brake: 1.08, late_in: 0.8, cut_out: 0.55, cut_apex: 0.2, wide_out: 0.75, out: 14, min_in: 8, rate: 2.0, late_lock: 0.05,
    rep: 0, pace_k: 6, fail_k: 5, bu_min: 0.5, bu_max: 0.95 });   // rep（缺省 0 = 与上一版逐位一致）：1 = 记仇改成“全场共享名声”——这个攻方连续两次用同一招（对谁都算），之后所有守方都按那一招防它（概率仍是 grudge0 + grudge_k × 防守）。实验开关；契约原文是“同一辆车连续两次攻他”，改缺省要先问用户。pace_k / fail_k 见上面的注释（攻防猜拳本身缺省关，所以不影响缺省比赛）
  /* impl-12 P3 雨分 3 区（spec.wx_zones；缺省关，要求有天气的比赛）。
   *   分区：沿赛道把一圈切成 3 段，切点取“弯与弯之间的直道中点”里最靠近整圈 1/3、2/3 处的两个（loopB：171.4 / 309.7，即 1 区 = 主直道 + 1 号弯，
   *   2 区 = 2–4 号弯，3 区 = 5–6 号弯回主直道）。全程按“离哪个弯最近”算，不写死 loopB 的长度，换赛道照样切。
   *   雨云按种子顺序一区一区推（gap_s 秒一区，种子抽顺序与间隔）：第 k 个到达的区，它的天气 = 全场天气晚 d_k 秒（先湿的先干）。
   *   上涨速度 = 全场上涨时间 × rise_k（v1 阵雨 26 s → 约 5 s；赌天气的灌水时间常数同样乘 rise_k）；变干的速度不变。
   *   覆盖：开局就湿（W0 ≥ wet_start）的比赛三区都湿；干开局时，小阵雨只淋 1–2 区：v1 阵雨的分数 = cov_mix × 雨强位置（(雨强 − sh_r[0]) / sh_r[1]，
   *   与 sim.js weatherPlan 的 0.7 + 0.3u 一致）+ (1 − cov_mix) × 一个单独的随机数，× 阵雨扩散滑块；分数 < part_v1[0] 淋 1 区、< part_v1[1] 淋 2 区，否则 3 区。
   *   两个均匀数各半 → 分数是三角分布，0.316 / 0.447 正好是它的 20% / 40% 分位，所以约 20% + 20% 只淋 1–2 区；雨越大越容易扩开，但说不准（决策 12）。
   *   赌天气按赛程里的雨强峰值 < part_v2[0] / part_v2[1]（积水由雨强定，覆盖必须跟雨强走），大雨盖满。
   *   积水深度跟着覆盖走：探针 scripts/q12_p3_probe.js 的 A 部分量过“湿区积水 × 湿区个数”下干胎 / 半雨 / 全雨的单圈——积水 0.3–0.4 时 1 个湿区干胎最快、
   *   2 个湿区半雨最快；积水 ≥ 0.6 时 2 个湿区全雨就更快、1 个湿区半雨就更快。所以“小阵雨只淋 1–2 区”必须同时是“只把路面打潮”：v1 部分覆盖的阵雨，
   *   区内积水上限 cap_v1[覆盖区数 − 1]（1 区 0.30、2 区 0.45；全覆盖不限，涨满 1.0）；赌天气的积水本来就由雨强决定（weq），不另设上限。
   *   雨扩开 = 雨云在长大（决策 12）：v1 阵雨不管最后淋几个区，雨在第 1 个区时上限都是 0.30，第 2 个区湿了才放到 0.45，第 3 个区湿了才放开——
   *   所以扩开的那十几秒里规则也成立，看积水深度也猜不出雨会扩多远。
   *   预报不知道会扩到几个区（决策 12）：AI / 工程师 / HUD / 车库的预报按“覆盖 1 / 2 / 3 个区”加权（v1 按雨强闭式算，v2 用 fc_prior_v2），
   *   第 r 个区本该到雨的时刻过了 obs_s 秒，下没下就揭晓（见 weather2.js covP）。
   *   每辆车按自己所在区取本地积水（分界两侧 blend 个单位内渐变）；全场天气 = 各区按长度加权平均（AI、预报、HUD 用）。
   *   force（只给探针用，缺省 null）：[w1, w2, w3] 固定各区积水。 */
  M2.WXZ12 = deepFreeze({ n: 3, gap_s: [8, 15], rise_k: 0.2, blend: 6, wet_start: 0.15, wet_thr: 0.2, part_v1: [0.316, 0.447], sh_r: [0.7, 0.3], cov_mix: 0.5, cap_v1: [0.30, 0.45], part_v2: [0.18, 0.35], part_win: 1.3,
    fc_prior_v2: [0.13, 0.20, 0.67], obs_s: 0.5, force: null });   // fc_prior_v2：赌天气干开局、比赛里真下了雨的 1833 场（种子 1–6000）实测覆盖 12.5 / 19.9 / 67.6%（drafts/p3_v2prior_*.txt）
  /* impl-12 调试透视的滑块（界面动作 tune，value = { key, v }；记进日志、回放重现）。mod = 属于哪个模块，只在这个模块开着时有效。 */
  M2.TUNE12 = deepFreeze({
    line_k: { mod: 'lines', name: '贴线程度', min: 0.5, max: 1.1, def: 1, step: 0.05, fmt: '×' },
    slick: { mod: 'lines', name: '雨里走线变滑', min: 0, max: 0.5, def: 0.2, step: 0.01, fmt: '' },   // 缺省 = LINES12.slick
    def_in: { mod: 'lines', name: '守线贴内程度', min: 0.4, max: 1.0, def: 0.75, step: 0.05, fmt: '' },
    du_stack: { mod: 'duel', name: '施压失误涨幅（每憋一弯）', min: 0, max: 0.12, def: 0.04, step: 0.01, fmt: '' },
    du_cool: { mod: 'duel', name: '出手冷却（秒）', min: 2, max: 12, def: 6, step: 0.5, fmt: '' },
    du_grudge: { mod: 'duel', name: '记仇程度', min: 0, max: 1.5, def: 1, step: 0.05, fmt: '×' },
    du_pace: { mod: 'duel', name: '速度优势加成功率', min: 0, max: 2, def: 1, step: 0.05, fmt: '×' },   // × DUEL12.pace_k
    du_fail: { mod: 'duel', name: '速度优势减轻失败代价', min: 0, max: 2, def: 1, step: 0.05, fmt: '×' },   // × DUEL12.fail_k
    wz_gap: { mod: 'wxz', name: '雨云推进间隔', min: 0.3, max: 3, def: 1, step: 0.1, fmt: '×' },   // × WXZ12.gap_s（改了从头重算各区天气）
    wz_rise: { mod: 'wxz', name: '雨区变湿速度（越大越慢）', min: 0.5, max: 5, def: 1, step: 0.1, fmt: '×' },   // × WXZ12.rise_k
    wz_spread: { mod: 'wxz', name: '阵雨扩散（越大越容易盖满 3 区）', min: 0.7, max: 1.4, def: 1, step: 0.05, fmt: '×' },   // 判覆盖区数时雨强 × 这个倍数（WXZ12.part_v1 / part_v2 阈值不变）
    // impl-12 P4 进站性格（spec.pit_style）
    ps_lead: { mod: 'pit', name: '抢先派提前（圈）', min: 0, max: 1.5, def: 0.5, step: 0.1, fmt: '' },
    ps_hold: { mod: 'pit', name: '硬撑派要每圈快出几秒才换', min: 0, max: 5, def: 2, step: 0.25, fmt: '' },
    ps_follow: { mod: 'pit', name: '跟风派盯身后几秒', min: 0, max: 6, def: 3, step: 0.25, fmt: '' },
    ps_lead2: { mod: 'pit', name: '领跑盯第二名几秒', min: 0, max: 10, def: 5, step: 0.5, fmt: '' },
    ps_acc: { mod: 'pit', name: '看天误差上限（圈）', min: 0, max: 2, def: 1, step: 0.1, fmt: '' },
    ps_flip: { mod: 'pit', name: '防摇摆（圈）', min: 0, max: 4, def: 2, step: 1, fmt: '' },
    // impl-12 P4 车手档案（spec.profile）
    pf_in: { mod: 'prof', name: '爱守内线的守内线概率', min: 0.5, max: 1, def: 0.7, step: 0.05, fmt: '' },   // 爱走快线的 = 1 − 这个值；看情况的 = DUEL12.in0
    pf_g: { mod: 'prof', name: '记仇差异', min: 0, max: 2, def: 1, step: 0.1, fmt: '×' },   // 记仇 / 健忘偏离 1 的程度
    pf_pr: { mod: 'prof', name: '抗压差异', min: 0, max: 2, def: 1, step: 0.1, fmt: '×' },
  });
  /* impl-13 P2 滑块（叠加层；不放进 TUNE12——它不在回放规则摘要里，但滑块表由 M2.TUNE_ALL 合并后给 sim / app 查）。mod = wxt：只在 spec.wx_tell 开着时有效。 */
  M2.TUNE13 = deepFreeze({
    wx_warn_laps: { mod: 'wxt', name: '雨前大字提前圈数', min: 1, max: 5, def: 3, step: 1, fmt: '' },   // 缺省 = WX13.warn_laps
    wx_warn_p: { mod: 'wxt', name: '赌天气提示门槛（降雨概率）', min: 0.1, max: 0.6, def: 0.3, step: 0.05, fmt: '' },   // 缺省 = WX13.warn_p
    fb_gap: { mod: 'fb', name: '车上方弹字最短间隔（秒）', min: 1, max: 6, def: 2, step: 0.5, fmt: '' },   // impl-13 P4：mod = fb，只在 spec.fb13 开着时有；缺省 = FB13.say_gap_s；只改弹字节奏
  });
  M2.TUNE_ALL = Object.freeze(Object.assign({}, M2.TUNE12, M2.TUNE13));
  /* impl-12 P4 进站性格 / 维修位 / 底线规则（spec.pit_style、spec.pit_boxes；缺省关）。
   *   kinds 四种进站性格：early 抢先（按雨会盖满算 + 提前 ps_lead 圈；晴天窗口一开就进）、hold 硬撑（天气换胎要下一圈快 ≥ ps_hold 秒；晴天拖到窗口最后一圈）、
   *     follow 跟风（盯身后 ps_follow 秒内最近的车）、gamble 赌徒（只认已经下过雨的区）。pref = 车手本来的倾向（抽中概率 pref_w，其余三种平分）；每场至少 min_kinds 种。
   *   acc_p = 看天 准 / 偏早 / 偏晚 的概率；偏差 δ = (acc_dl[0] + (acc_dl[1] − acc_dl[0])·u) × ps_acc 圈（契约：最多差 1 圈）。risk = 赌天气（v2）里按性格给的雨胎倾向（± risk_j / 2 抖动）。
   *   follow_fresh：自己 2 圈内换过胎不跟；floor_*：底线规则（湿区 ≥ 2 还穿干胎 / 各区走线积水 < 0.1 还穿全雨，连续 floor_n 个决策点 → 必进）；flip_dn：防摇摆的例外（湿区数变了 ≥ 2）。
   *   维修位：boxes 个格子，间距 box_gap（u），格子比限速道再往外 box_dl；进出格子各用 shift_u 横移；限速道上跟前车 v ≤ 前车 + follow_k × (距离 − min_gap)；
   *     出格子前看限速道上（横移不到 box_frac 的车）后方 rel_back、前方 rel_fwd 以内有没有车，有就等。
   *   loss_s：开关开时工程师 / 对手算方案用的一次进站损失（null = ENGINEER.pit_loss_s 6.5）。待办 #12 实测（scripts/q12_p4_loss.js，晴天 10 种子 72 次进站，截面 s_in−30 → s_out+60）：
 *     全关中位 7.35 s，开维修位中位 7.30 s（出站让行过的 8.29 s）→ 取 7.3。只在 pit_style 打开时生效，全关 PAR 不变。
 *   acc_dl：看天偏早 / 偏晚的 δ 范围（圈，再乘滑块 ps_acc）。P4 实测 [0.5, 1] → [0.8, 1]：契约“最多差 1 圈”之内，同圈进站 60% → 45%，偏早“雨前就穿雨胎” 53% → 69%。 */
  M2.PIT4 = deepFreeze({ kinds: ['early', 'hold', 'follow', 'gamble'], pref: { 'AI-2': 'early', 'AI-5': 'hold', 'AI-6': 'gamble', 'AI-3': 'follow' }, pref_w: 0.55, min_kinds: 3, redraw: 4,
    acc_p: [0.4, 0.3, 0.3], acc_dl: [0.8, 1], risk: { early: 0.8, hold: 0, follow: 0, gamble: -0.8 }, risk_j: 0.3, follow_fresh: 2, floor_wet_n: 2, floor_dry_wl: 0.1, floor_n: 2, flip_dn: 2,
    boxes: 6, box_gap: 3, box_dl: 1.2, shift_u: 2.5, rel_back: 12, rel_fwd: 2, follow_k: 2, min_gap: 2.0, box_frac: 0.75, loss_s: 7.3,
    names: { early: '抢先', hold: '硬撑', follow: '跟风', gamble: '赌徒' }, acc_names: { ok: '看天准', early: '看天偏早', late: '看天偏晚' } });
  /* impl-12 P4 车手档案（spec.profile，要求攻防猜拳）：in 防守习惯（爱守内线 / 爱走快线 / 看情况，概率 in_p）、g 记仇度（记仇 1.4 / 一般 1 / 健忘 0.4，乘到记仇概率）、
   *   st 出手倾向（在侵略性给的打法上挪一档：−1 更稳 / 0 / +1 更敢，概率 st_p）、pr 抗压（怕被贴 1.5 / 一般 1 / 稳 0.6：乘整个缠斗压迫失误概率〔决定 25〕，也乘“憋”的涨幅）。你招募的车手没有档案。
   *   决定 29（11-28）：抗压和出手倾向看车手本来的性格（M2.AI 名单里的 drv，不看等级）：err ≥ nat.err_hi → 偏怕被贴、≤ nat.err_lo → 偏稳；aggr ≥ nat.aggr_hi → 偏出手早、≤ nat.aggr_lo → 偏等失误；
   *     有倾向的抽中 pref_w，其余两档平分；没有倾向的照 st_p / 三等分。防守习惯、记仇没有对应的本来参数，只按种子抽。 */
  M2.PROF12 = deepFreeze({ in_p: [0.4, 0.3, 0.3], g: { high: 1.4, mid: 1, low: 0.4 }, st_p: [0.25, 0.5, 0.25], pr: { weak: 1.5, mid: 1, strong: 0.6 },
    pref_w: 0.55, nat: { err_hi: 0.5, err_lo: 0.1, aggr_hi: 0.7, aggr_lo: 0.4 },
    names: { in: { in: '爱守内线', fast: '爱走快线', mix: '看情况守' }, g: { high: '记仇', mid: '记仇一般', low: '健忘' }, st: { '-1': '等失误', '0': '', '1': '出手早' }, pr: { weak: '怕被贴', mid: '', strong: '抗压稳' } } });
  /* impl-7 车手（drv）：pace 节奏（抓地/制动使用比例的倍数）、aggr 侵略性 0..1（≥ 0.4 才防守；越高越早发起超车、越敢挤小空当）、
   *   tyre 保胎（磨损倍数，越小越省胎）、err 失误倾向（见 DRIVER_ERR）、react 起步反应（秒）。只是规则参数，不读取玩家信息。 */
  M2.AI = deepFreeze([
    { id: 'AI-1', name: '蓝', color: '#2f6fd6', build: '涡轮弹弓', parts: { aero: 'A2', power: 'P1', tyre: 'T2' }, ctl: Object.assign({}, CTL, { lane: 0.9 }), drv: { who: '维克多', style: '直道猎手', pace: 1.0, aggr: 0.7, tyre: 1.0, err: 0.3, react: 0.16 } },
    { id: 'AI-2', name: '黄', color: '#e0a21b', build: '高下压软胎', parts: { aero: 'A1', tyre: 'T1', diff: 'D2' }, ctl: Object.assign({}, CTL, { lane: -0.9 }), drv: { who: '小林', style: '急躁、费胎', pace: 1.01, aggr: 0.85, tyre: 1.1, err: 0.55, react: 0.12 } },
    { id: 'AI-3', name: '绿', color: '#2fa35a', build: '晚刹电推', parts: { brake: 'B1', power: 'P2' }, ctl: Object.assign({}, CTL, { lane: 0.0 }), drv: { who: '马可', style: '稳健', pace: 1.0, aggr: 0.5, tyre: 0.95, err: 0.15, react: 0.22 } },
    { id: 'AI-4', name: '紫', color: '#9a4fd6', build: '电磁悬挂路肩', parts: { chassis: 'C1', aero: 'A1', tyre: 'T1' }, ctl: Object.assign({}, CTL, { lane: 0.5 }), drv: { who: '伊莎', style: '弯道型', pace: 0.99, aggr: 0.4, tyre: 1.0, err: 0.3, react: 0.28 } },
    { id: 'AI-5', name: '青', color: '#1fb5c9', build: '保胎长跑', parts: { diff: 'D1', power: 'P2', brake: 'B2' }, ctl: Object.assign({}, CTL, { lane: -0.5 }), drv: { who: '老陈', style: '省胎、很少犯错', pace: 0.985, aggr: 0.3, tyre: 0.88, err: 0.08, react: 0.34 } },
    { id: 'AI-6', name: '橙', color: '#f07a1a', build: '锁止涡轮', parts: { power: 'P1', diff: 'D2', aero: 'A2' }, ctl: Object.assign({}, CTL, { lane: 0.3 }), drv: { who: '雷', style: '激进、爱失误', pace: 0.995, aggr: 0.95, tyre: 1.05, err: 0.6, react: 0.1 } },
    { id: 'AI-7', name: '白', color: '#d8dde3', build: '全能软胎', parts: { tyre: 'T1', aero: 'A1', brake: 'B1', diff: 'D2' }, ctl: Object.assign({}, CTL, { lane: -0.3 }), drv: { who: '索菲', style: '全面', pace: 1.02, aggr: 0.6, tyre: 1.0, err: 0.25, react: 0.2 } },
  ]);
  /* impl-8 车手能力（像 FIFA 的球员卡：8 项 0–99，总评 OVR = 加权平均）。玩家可以招募一位车手替你开（spec.pilot = 'driver'），比赛中随时按 C 接管自己开、再按 C 交还。
   *   车手开的时候，超车、防守、并排让线、跟车、起步全部由车手完成（与 AI 对手同一套驾驶规则），区别只在能力值：
   *   原则（impl-8 定稿）：车手只决定“怎么开”，不改车。你接管自己开与车手开是同一台车、同一个功率与抓地；车的极限是上限，
   *   能力值决定车手能逼近这个上限多少（.work/scripts/_lift.js：放宽收油阈值几乎不再变快，收油过早 / 过弯保守 / 刹车提前则每圈慢 0.3–0.7 秒）。
   *   impl-8 初稿曾用“推进功率 × (1 + (spd − 80) × 0.01)”拉开差距——等于车手开时发动机更强、你一接管反而变慢，已删除。
   *   spd 速度 → 弯速使用的抓地比例 grip_use = 0.90 + (spd − 80) × 0.0035（对手中档、节奏 1.0 的车手 = 80），
   *              以及出弯给油的果断程度：收油阈值（推头 slip_lift、后轴利用率 ur_lift、车尾滑移角 beta_lift）× lift = 1 + (spd − 80) × lift_k
   *   brk 刹车 → 制动使用比例 brake_use = 0.88 + (brk − 80) × 0.0035，刹车提前量 brake_margin = 1.0 − (brk − 80) × bm_k（单位）
   *   atk 进攻 → 侵略性 aggr = (atk − 40) / 59：越高越早发起超车、要的空当越小、越晚才让线
   *   dfn 防守 → ≥ def_min 才会换线防守；越高防守触发距离越远、守得越久
   *   tyr 保胎 → 磨损倍数 1.15 − 0.3 × (tyr − 40) / 59
   *   con 稳定 → 失误倾向 err = 0.65 − 0.6 × (con − 40) / 59（赛道事故开着时才有失误）
   *   sta 起步 → 起步反应 react = 0.36 − 0.28 × (sta − 40) / 59 秒
   *   awr 意识 → 并排时给对方的横向余量 × (1 + (awr − 75) × 0.006)，让线更早
   * 车手节奏（只在车手开时，↑ / ↓ 切换）：save 保胎 / std 标准 / push 进攻，加到抓地/制动比例、磨损倍数、侵略性、失误倾向上；
   *   bm = 刹车提前量的增减（保胎：提前收油滑行进弯；进攻：晚刹），lift = 收油阈值倍数（保胎：出弯更早收油，少磨后胎）。都是驾驶方式，不改车。
   * 对手的能力值只是显示：按它的车手参数与对手强度反算（M2.aiRatings），对手的驾驶不受影响。 */
  // L3: deterministic loopB environmental model, not a wind-tunnel demonstration setting.
  M2.WIND_L3 = deepFreeze({ model: 'segmented-load-v1', track: 'loopB', head_start: 30, head_end: 128,
    cross_start: 370.6, cross_end: 422.3, head_speed: 3, cross_speed: 2,
    shelter_gain: 1.25, df_loss: 0.10, lateral_k: 0.003, mu_floor: 0.5,
    aero: { A0: 1, A1: 0.65, A2: 1.30 }, ride: { low: 1.35, mid: 1, high: 0.70 },
    err_min: 0.05, err_span: 0.60, stable_base: 0.75, stable_slope: 0.50,
    neutral_err: 0.35, rating_min: 40, rating_span: 59, err_base: 0.65 });
  M2.DRIVER_RATINGS = deepFreeze({
    keys: ['spd', 'brk', 'atk', 'dfn', 'tyr', 'con', 'sta', 'awr'],
    names: { spd: '速度', brk: '刹车', atk: '进攻', dfn: '防守', tyr: '保胎', con: '稳定', sta: '起步', awr: '意识' },
    // 总评权重按实测对比赛结果的影响定（.work/probe8.txt：6 圈策略赛，单项 55 → 95：速度 −5.0 秒、刹车 −1.9 秒，其余 < 1 秒；保胎的价值在于少停一次，见 docs）
    weights: { spd: 0.32, brk: 0.16, atk: 0.10, dfn: 0.06, tyr: 0.14, con: 0.10, sta: 0.04, awr: 0.08 },
    def_min: 55,
    lift_k: 0.012, lift_min: 0.6, lift_max: 1.2,
    bm_k: 0.04, bm_min: 0.3, bm_max: 2.6,
    // 标准 = 管着胎开（离车手自己的极限留一点余量）；进攻 = 开到车手的极限（更快、更费胎、更容易失误）；保胎 = 提前收油滑行进弯、出弯早收油
    pace: { save: { name: '保胎', grip: -0.045, brake: -0.04, wear: 0.75, aggr: -0.25, err: 0.6, bm: 1.4, lift: 0.82 },
            std: { name: '标准', grip: -0.015, brake: -0.012, wear: 1, aggr: 0, err: 1, bm: 0.35, lift: 0.95 },
            push: { name: '进攻', grip: 0.012, brake: 0.01, wear: 1.25, aggr: 0.15, err: 1.5, bm: -0.3, lift: 1.08 } },
    pace_order: ['save', 'std', 'push'],
  });
  // impl-8 定稿：速度 74–96。速度 85 以上已接近车的极限（再高只快 0.1–0.2 秒/圈），差距主要在低端：速度 74 比 96 每圈慢约 0.4–0.5 秒。
  //   用保胎 / 稳定来平衡——快的人费胎，策略赛要多停一次或你得让他保胎；省胎的人慢，但可以少停一次
  M2.DRIVERS = deepFreeze([
    { id: 'D1', who: '阿伦', style: '全能老将', note: '没有明显短板，很少出错，并排时懂得让', r: { spd: 87, brk: 86, atk: 74, dfn: 82, tyr: 80, con: 92, sta: 76, awr: 92 } },
    { id: 'D2', who: '卡洛斯', style: '快枪手', note: '单圈最快，但费胎、偶尔冒进：冲刺赛首选，策略赛得多停一次', r: { spd: 96, brk: 90, atk: 86, dfn: 64, tyr: 48, con: 62, sta: 84, awr: 68 } },
    { id: 'D3', who: '米娅', style: '轮胎管家', note: '一套胎能多跑一圈多，适合少停一次；单圈偏慢', r: { spd: 74, brk: 78, atk: 62, dfn: 76, tyr: 98, con: 92, sta: 72, awr: 86 } },
    { id: 'D4', who: '杰克', style: '超车狂人', note: '最晚刹车、敢塞内线；防守一般、容易失误', r: { spd: 88, brk: 97, atk: 97, dfn: 56, tyr: 64, con: 58, sta: 80, awr: 64 } },
    { id: 'D5', who: '林', style: '铁壁防守', note: '后面的车很难过他、几乎不犯错；单圈稍慢', r: { spd: 79, brk: 82, atk: 60, dfn: 97, tyr: 84, con: 90, sta: 74, awr: 90 } },
    { id: 'D6', who: '小周', style: '起步新秀', note: '起步极快、单圈也快；经验不足，费胎、易失误', r: { spd: 92, brk: 82, atk: 84, dfn: 66, tyr: 62, con: 60, sta: 97, awr: 62 } },
  ]);
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v));
  M2.driverOvr = r => { const W = M2.DRIVER_RATINGS.weights; let s = 0; for (const k of Object.keys(W)) s += W[k] * r[k]; return Math.round(s); };
  /* 能力值 → 驾驶参数（见上面的映射）。paceId：save / std / push */
  M2.driverParams = (r, paceId, ov) => {   // ov（impl-13 punch13，缺省不传 = 原样）：{ pace: 节奏表, cap: 抓地使用率上限, patk: 进攻档的加成随“进攻”能力缩放（× (1 − patk / 2 + patk × u(atk))） }
    const R = M2.DRIVER_RATINGS, PT = ov && ov.pace ? ov.pace : R.pace, P = PT[paceId] || PT.std, u = k => clampN((r[k] - 40) / 59, 0, 1);
    const pg = ov && ov.patk && paceId === 'push' ? P.grip * (1 - ov.patk / 2 + ov.patk * u('atk')) : P.grip;
    return { grip_use: clampN(0.90 + (r.spd - 80) * 0.0035 + pg, 0.8, ov && ov.cap ? ov.cap : 0.975), brake_use: clampN(0.88 + (r.brk - 80) * 0.0035 + P.brake, 0.78, 0.97),
             aggr: clampN(u('atk') + P.aggr, 0, 1), defend: r.dfn >= R.def_min, dfn: u('dfn'), tyre: (1.15 - 0.3 * u('tyr')) * P.wear,
             err: clampN((0.65 - 0.6 * u('con')) * P.err, 0, 1), react: 0.36 - 0.28 * u('sta'), awr: (r.awr - 75) * 0.006,
             lift: clampN(1 + (r.spd - 80) * R.lift_k, R.lift_min, R.lift_max) * (P.lift || 1),
             bm: clampN(1.0 - (r.brk - 80) * R.bm_k + (P.bm || 0), R.bm_min, R.bm_max) };
  };
  /* 对手的能力值（只用于显示）：按它的车手参数 drv 与对手强度 lv 反算，与上面的映射互逆 */
  M2.aiRatings = (drv, lv) => {
    const c = v => Math.round(clampN(v, 30, 99)), inv = x => 40 + 59 * x, S = M2.DRIVER_RATINGS.pace.std;   // 对手按“标准节奏”反算
    return { spd: c(80 + (Math.min(0.99, lv.grip_use * drv.pace) - 0.90 - S.grip) / 0.0035), brk: c(80 + (Math.min(0.99, lv.brake_use * drv.pace) - 0.88 - S.brake) / 0.0035),
             atk: c(inv(drv.aggr)), dfn: c(lv.defend && drv.aggr >= 0.4 ? inv(drv.aggr) : 45), tyr: c(inv((1.15 - drv.tyre) / 0.3)),
             con: c(inv((0.65 - drv.err) / 0.6)), sta: c(inv((0.36 - drv.react) / 0.28)), awr: 75 };
  };
  // 发车格（弧长 s、横向 lat）：2 列交错，玩家在最后一格。impl-7：每格间隔 2.5 → 3.4（同一列前后车相距 6.8，起步加速不同也不会马上顶上）。
  M2.GRID = deepFreeze({
    loopB: { player: [10.0, -1.1], ai: [[27.0, 1.1], [23.6, -1.1], [20.2, 1.1], [16.8, -1.1], [13.4, 1.1]] },
  loopGP: { player: [24.0, 1.6], ai: [[54.0, 1.6], [48.0, -1.6], [42.0, 1.6], [36.0, -1.6], [30.0, 1.6]] },   // Q18 R11: F1 2x3 staggered grid, 6 m pitch, player P6 row 3 inside   // impl-7：6 车，2 列交错，间隔 3.4
  gpSpielberg: { player: [24.0, 1.6], ai: [[54.0, 1.6], [48.0, -1.6], [42.0, 1.6], [36.0, -1.6], [30.0, 1.6]] },   // Q18 R12: same 2x3 staggered grid as loopGP
  gpMonza: { player: [24.0, 1.6], ai: [[54.0, 1.6], [48.0, -1.6], [42.0, 1.6], [36.0, -1.6], [30.0, 1.6]] },   // Q18 R12: same 2x3 staggered grid as loopGP
  gpSilverstone: { player: [24.0, 1.6], ai: [[54.0, 1.6], [48.0, -1.6], [42.0, 1.6], [36.0, -1.6], [30.0, 1.6]] },   // Q18 R12: same 2x3 staggered grid as loopGP
  gpInterlagos: { player: [24.0, 1.6], ai: [[54.0, 1.6], [48.0, -1.6], [42.0, 1.6], [36.0, -1.6], [30.0, 1.6]] },   // Q18 R12: same 2x3 staggered grid as loopGP
    loopA: { player: [2.0, -1.0], ai: [[12.0, 1.0], [10.0, -1.0], [8.0, 1.0], [6.0, -1.0], [4.0, 1.0]] },
    roadV1: { player: [2.0, 0] },
  });

  // ---------------- 恢复（T 回到道路） ----------------
  M2.RECOVER = deepFreeze({
    back_from_next_gate: 2.0,   // 不放到下一道未通过门前 2.0 以内（更不会越过它）
    after_prev_gate: 0.5,       // 不早于上一道已通过门后 0.5
    clear_radius: 2.5,          // 与其他车辆车身中心的最小距离
    step_back: 2.0, max_steps: 4,
  });

  // ---------------- 镜头 ----------------
  M2.CAMERA = deepFreeze({
    logical_w: 1920, logical_h: 1080, elevation_deg: 60, yaw_deg: 0,   // [继承] 正交斜俯视 60°，不旋转
    default_mode: 'follow',
    overview: { margin_units: 2.5, hud_top_px: 70 },                  // 全景：整条道路适配画面
    follow: {
      zoom_levels: [{ id: 'far', name: '远', ppu: 34 }, { id: 'mid', name: '中', ppu: 44 }, { id: 'near', name: '近', ppu: 56 }],
      default_zoom: 1,
      lookahead_max_units: 4.0,     // 有限前视偏移：沿车头方向，随速度线性增大，v ≥ 8 时达到上限
      lookahead_full_speed: 8.0,
      smooth_tau_s: 0.20,           // 平滑平移的时间常数（只影响画面）
    },
  });

  // ---------------- 声音 ----------------
  M2.AUDIO = deepFreeze({ enabled_default: true, master: 0.18, f_base: 55, f_per_speed: 14, gain_idle: 0.25, gain_per_speed: 0.09, tau_s: 0.04 });
})(typeof globalThis !== 'undefined' ? globalThis : this);
