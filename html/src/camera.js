/* M2 镜头（只影响画面，不读写模拟状态，不进入物理）。纯数学：不依赖 three.js / DOM，可在 Node 中加载。
 * impl-3：驾驶画面改为透视 3D。本文件输出镜头姿态（this.pose），渲染器只读取它。
 * 模式：
 *   follow   —— 默认。透视镜头，世界朝向固定且为斜向（不随车旋转；画面上方 = 世界 +y 向右偏 35°，沿坐标轴的直道在画面里走对角线），俯角固定；
 *               画面中心平滑跟随“车身中心 + 沿车头方向的有限前视偏移”；镜头距离随速度有限拉远。
 *   chase    —— 实验（非默认）：同一镜头，但朝向平滑跟随车头方向（有角速度上限，不翻滚），车头始终朝画面上方。
 *               它改变了原设计规则“镜头不随车旋转”，只为对照“别扭感”来源而存在；← / → 在两种模式下都相对车身。
 *   overview —— 固定全景：整条道路在画面内（透视，高俯角，画面上方 = 世界 +y，这样长条形赛道占满画面宽度），用于对照与诊断。
 * impl-4：默认镜头改为“赛道朝向”（track）；固定朝向（follow）保留为可选项。镜头片段（倒计时 / 冲线）只改画面。
 * 开发对照：new Camera(settings, { yaw_fixed_deg, pitch_deg }) 可覆盖朝向与俯角（只给截图对比用，界面里没有这个选项）。
 * 防止镜头飞行：新的一次驾驶（runKey 变化）、恢复（snap.camEpoch 变化）、切换模式/视距/前视、恢复默认时，
 *               下一帧直接对准目标（不做平滑过渡）。
 * 兼容：保留旧的 2D 正交斜俯视状态（cx, cy, ppu, toScreen, target, heightPx），供 2D 后备渲染器（render2d）使用。
 * 新镜头常数放在本文件的 M2.CAMERA3D（不改 config.js）。
 * impl-4：动感镜头（settings.dynamic，默认开）——视场角、俯角、距离随速度变化，注视点随纵向加速度前后移动；
 *         镜头震动（settings.shake，默认开）——只平移、有上限、只在 RUNNING 时。两项都可关；都关时与 impl-3 的镜头相同。
 *         镜头朝向仍然不随车旋转（follow），不翻滚。
 */
(function (root) {
  'use strict';
  const M2 = root.M2, CC = M2.CAMERA, RAD = Math.PI / 180;
  const SIN_E = Math.sin(CC.elevation_deg * RAD), COS_E = Math.cos(CC.elevation_deg * RAD);
  const freeze = M2.deepFreeze || (o => o);

  const C3 = M2.CAMERA3D = freeze({
    aspect: 16 / 9,            // 舞台固定 16:9
    fov_v_deg: 38,             // 垂直视场角
    near: 2, far: 2500,
    default_mode: 'track',
    modes: ['track', 'follow', 'chase', 'overview'],
    /* impl-4 赛道朝向镜头（新默认）：镜头水平朝向缓慢对齐“车所在位置前方一小段赛道”的走向，不跟车身。
     * 车沿赛道行驶时车头大致朝画面上方（按 ← 车就往画面左边走）；车身相对赛道的转动（推头、打横、逆行）仍然看得出来。 */
    track: { lead_time_s: 0.9, lead_min: 4, lead_max: 14, samples: 4, yaw_tau_s: 0.55, yaw_rate_max_deg_s: 80, heading_window_deg: 45 },
    /* impl-4 镜头片段（属于“动感镜头”，只在不需要操作的时刻出现）：倒计时从近处低角度拉回到驾驶位置；冲线后推近。 */
    moments: { countdown: { full_s: 3, dist_k: 0.5, pitch_drop_deg: 16, yaw_swing_deg: 38 }, finish: { dist_k: 0.7, pitch_drop_deg: 8, tau_s: 1.2 } },
    yaw_fixed_deg: 55,         // follow：镜头水平朝向（世界角度）。55° = 从 +y 向 +x 偏 35°：斜向固定朝向
    minimap_yaw_deg: 55,       // 小地图与跟随镜头同一朝向
    pitch_deg: 50,             // 视线与水平面的夹角（俯角），follow / chase 共用
    // 三档视距：镜头到注视点的距离，v = 0 时 dist0，v ≥ speed_ref 时 dist1，中间线性
    zoom_levels: [{ id: 'far', name: '远', dist0: 38, dist1: 68 }, { id: 'mid', name: '中', dist0: 30, dist1: 58 }, { id: 'near', name: '近', dist0: 23, dist1: 46 }],
    default_zoom: 'mid',
    speed_ref: 20,             // 拉远与前视在此速度达到上限
    lookahead_time_s: 1.1,    // 前视偏移 = 速度 × 此时间 × 方向系数
    lookahead_max_units: 22,   // 前视偏移上限（方向系数之前）
    // 方向系数：车头朝画面上方时画面上半部本来就更深，前视取小值；朝画面下方（朝向镜头）时取满值
    lookahead_dir_scale: { up: 0.45, side: 0.55, down: 1.0 },
    smooth_tau_s: 0.30,        // 注视点平移的时间常数
    dist_tau_s: 0.80,          // 距离变化的时间常数
    chase_yaw_tau_s: 0.45,     // chase：朝向趋近车头方向的时间常数
    chase_yaw_rate_max_deg_s: 100,   // chase：朝向角速度上限
    overview: { yaw_deg: 90, pitch_deg: 68, margin_ndc: 0.05, hud_top_ndc: 0.27, hud_bottom_ndc: 0.27 },   // 全景：左右留边，上下让出 HUD 高度
    /* impl-4 动感镜头（设置项“动感镜头”，默认开；关闭时就是上面这组 impl-3 的固定参数）。
     * 速度越高：视场角加宽、俯角降低，镜头不再一味拉远（车在画面里更大，地面掠过得更快）。全部有上限。 */
    dynamic: { fov1_deg: 46, pitch1_deg: 42, zoom: { far: [30, 46], mid: [24, 36], near: [19, 29] },
               /* 车头朝上的镜头（赛道朝向 / 随车转向）：前方在画面较深的上半部，所以可以离得更近（车更大）、俯角降得更低（看得更远、纵深更强）。
                * 前视不再用“速度 × 时间”，而是直接规定车在画面里的位置：静止时在画面中心下方 car_ndc_y[0]，speed_ref 时在下方 car_ndc_y[1]（1 = 画面底边）。 */
               /* impl-5：impl-4 的这组参数（俯角降到 37°、高速拉远到 27、车压到画面下方 0.5、视场角 48°）让前方可见时间在各个速度都约 2.4–2.9 秒——
                * 速度越高看得越远，高速反而不紧张（反馈：高速时周围瞬间掠过的紧张感下降）。改为：高速时镜头几乎不拉远、俯角少降、车只下移到 0.4、视场角 46°。
                * 中视距下前方可见时间随速度缩短：v 6 → 3.2 s，14 → 2.1 s，21 → 1.7 s，24 → 1.5 s（impl-3 固定镜头在 24 时 1.9 s，impl-4 为 2.4 s）；
                * 车旁地面在画面上的流速在 v 24 时比 impl-4 高约 10%，车在画面里更大。M1 速度（8–9.5）下所有视距最差仍 ≥ 2.0 s。 */
               up: { pitch1_deg: 40, zoom: { far: [28, 30], mid: [22, 23.5], near: [18, 20] }, car_ndc_y: [0.24, 0.4] },
               lookahead_time_s: 1.625, lookahead_max_units: 26, lookahead_dir_scale: { up: 0.45, side: 0.6, down: 1.0 },
               shape_tau_s: 0.6,          // 视场角 / 俯角变化的时间常数
               draft_fov_deg: 2,          // 尾流中视场角再加宽（× 尾流强度）
               accel_gain: 0.22, accel_back_max: 1.2, accel_fwd_max: 2.4, accel_tau_s: 0.35 },   // 注视点沿车头方向的附加偏移 = −纵向加速度 × gain：制动向前探，加速略向后
    /* impl-4 镜头震动（设置项“镜头震动”，默认开，可单独关）。只平移、不旋转；单位是地面上的距离；只在 RUNNING 时有。 */
    shake: { speed_from: 0.7, speed_amp: 0.06, grass_amp: 0.14, slip_amp: 0.09, contact_amp: 0.4, contact_tau_s: 0.16, max_amp: 0.5, freqs: [23.1, 37.7, 31.3, 43.9] },
    /* impl-8 近身取景（属于“动感镜头”）：车身坐标系里后方 back、前方 front、两侧 lat 以内有对手时，注视点沿车头反方向挪
     * （后车距离 × shift_k，上限 shift_max），镜头略拉远（× (1 + dist_k)）——让后面、旁边那辆车进到画面里，而不是只靠小地图。平滑 tau_s。 */
    battle: { back: 13, front: 4, lat: 5, shift_k: 0.38, shift_max: 4.5, dist_k: 0.1, tau_s: 0.7 },
    /* impl-9 导播镜头（设置项“导播镜头”，默认开；只在车手开 snap.pilot === 'driver' 时生效——你不握方向盘，镜头可以像电视转播一样调度；
     * 你按 C 接管的那一帧直接回到驾驶镜头）。镜头按优先级：事故 crash > 并排 side > 后车威胁 threat > 追击 hunt > 常规 chase。
     * 每个镜头至少保持 min_hold_s 秒（更高优先级的镜头在 preempt_s 秒后可以插入），姿态差（朝向偏转、注视点偏移、距离、俯角）以 tau_s 平滑过渡。
     *   hunt：前车在 gap_s 秒内 → 注视点移向两车之间（mix）、拉远、俯角降低：两车同框，看得到差距在缩小。
     *   threat：后车在 gap_s 秒内 → 镜头转到车前方往回看（yaw_deg），后车压上来的样子。
     *   side：车身重叠（纵向 len、横向 lat 以内）→ 侧面低机位（朝向偏 yaw_deg、俯角降 pitch_drop_deg），两车并排。
     *   crash：前后 range 以内有车出事故 → 对准事故车 hold_s 秒。exit_k：离开条件 = 进入条件 × exit_k（迟滞，防止来回切）。
     *   每种镜头最长 max_s 秒，到时回到别的镜头并冷却 cool_s 秒（转播不会一直给同一个机位；往回看的镜头也不会长时间挡住前方）。
     *   朝向变化超过 cut_deg 的切换是硬切（像切机位），不转镜头。
     * 离线检查（.work/scripts/_dir9.js，车手 D3、中档、缠斗开、前 100 秒）：初版并排判定 len 4.5（3 个车身）→ 每分钟切 9.6 次、并排占 32%；收紧后见设计文档。 */
    director: { min_hold_s: 2.5, chase_hold_s: 1.0, preempt_s: 1.0, tau_s: 0.45, exit_k: 1.3, cut_deg: 100, pitch_min_deg: 16, cool_s: 5,
                hunt: { gap_s: 1.0, mix: 0.45, dist_k: 1.22, pitch_drop_deg: 5, max_s: 10 },
                threat: { gap_s: 0.6, yaw_deg: 180, mix: 0.4, dist_k: 1.05, pitch_drop_deg: 9, max_s: 4 },
                side: { len: 1.8, lat: 2.6, yaw_deg: 70, mix: 0.5, dist_k: 0.85, pitch_drop_deg: 15, max_s: 6 },
                crash: { range: 60, hold_s: 2.0, mix: 0.9, dist_k: 1.1, pitch_drop_deg: 4 },
                /* impl-10 电影镜头（settings.cine，默认开；只在车手开时由导播调度，和上面的镜头同一套优先级：crash > side > threat > mood > hunt > low > aerial > chase）：
                 *   aerial 空镜：附近 gap_s 秒内没有车，持续 lonely_s 秒 → 拉高拉远（F1 电影的“高空远景展示规模”），最长 max_s 秒，冷却 cool_s。
                 *   low 低机位：在直道上、速度 > v_frac × 极速 → 镜头压低、拉近、视场角加宽（“低空反向运动强调速度”）。
                 *   mood 特写：险过 / 救回来了 / 车手失误 / 超车的瞬间推近到自己车（F1 电影的“情绪镜头”），hold_s 秒。 */
                aerial: { gap_s: 3.2, lonely_s: 4, k: 1.55, pitch_raise_deg: 9, fov: -2, max_s: 4.5, cool_s: 16 },
                low: { v_frac: 0.88, k: 0.86, pitch_drop_deg: 11, fov: 3, straight_deg: 6, look_m: 40, enter_s: 1.8, stay_s: 0.5, max_s: 3.2, cool_s: 14 },
                mood: { hold_s: 1.3, k: 0.68, pitch_drop_deg: 8, fov: 2 },
                names: { chase: '常规', hunt: '追击', threat: '后车逼近', side: '并排', crash: '事故', aerial: '空镜', low: '低机位', mood: '特写' } },
    /* impl-10 颤抖（settings.tremor，要同时开着 settings.shake；Eiserloh GDC 2016 的 trauma 模型）：3D 里只用旋转抖动。
     *   trauma ∈ [0,1] = 持续项（路肩 / 草地 / 滑移角 / 后轴利用率 / 尾流 / 推头 / 雨天高速 / 速度）平滑后 + 冲击项（擦碰 / 险过 / 救车 / 接管）线性衰减；
     *   抖动强度 = trauma^exp（exp 1.5：比平方让小值更可感，仍然平稳时几乎不动、出事时明显）；roll = 强度 × roll_deg（自己开 × self_k），微俯仰 pitch_deg，视场角脉冲 fov_deg；噪声是只由时间决定的值噪声（暂停 / 回放稳定）。
     *   不改变左右映射、不改注视点；HUD 的投影（M2.cam3d.project）同步计入 roll / 微俯仰，所以标签仍贴在车上。 */
    tremor: { exp: 1.5, roll_deg: 3.0, self_k: 0.8, pitch_deg: 0.8, fov_deg: 1.2, f1: 9, f2: 21, decay: 1.5, tau_up: 0.08, tau_dn: 0.35,
              base: 0.32, kerb: 0.45, grass: 0.35, beta: 0.8, ur: 0.35, draft: 0.18, slip: 0.3, rain: 0.22,
              hit: 0.9, mid: 0.45, catch: 0.6, save: 0.5, nm: 0.45, esc: 0.18 },
    /* impl-10 电影镜头的紧张度（只在车手开时有意义）：tension ∈ [0,1] = 前车近（hunt_s）、后车逼近（threat_s）、并排、车手失误、车尾滑移、雨、最后一圈 的最大值（攻 / 守各 0.75），
     *   起 0.2 s、落 1.0 s 平滑。tension 越高：镜头越近越低、视场角越宽（tk_*）。
     *   接管（车手 → 自己）：take_s 秒的推镜（距离 × take_k、视场角 + take_fov）后回到驾驶镜头，只改距离 / 视场角，不转镜头；交还：back_s 秒的拉回。
     *   “手痒”标签：tension ≥ itch_t 持续 itch_hold_s 秒 → 显示 itch_show_s 秒（界面画“手痒？按 C 接管”），之后冷却 itch_cool_s 秒。 */
    cine: { hunt_s: 1.5, threat_s: 1.0, tk_k: 0.10, tk_pitch_deg: 3, tk_fov: 2.5, take_s: 0.35, take_k: 0.84, take_fov: 4, back_s: 0.6, back_k: 1.1,
            itch_t: 0.6, itch_hold_s: 1.0, itch_show_s: 3.0, itch_cool_s: 15 },
    // impl-12 P4b 贴车镜头（V 键循环 策略视角 → 低追 → 贴车；只改画面。缺省是策略视角 = 与 impl-11 相同）。长度单位 = 赛道单位
    views: { order: ['base', 'low', 'hug'], names: { base: '策略视角', low: '低追', hug: '贴车' },
             low: { back: 9, h: 3.5, look: 12, fov: 42 }, hug: { back: 4.5, h: 1.2, look: 9, fov: 46 },   // 镜头在车身中心后 back、离地 h，注视点在车前 look；fov = 基础垂直视场角
             widen_deg: 8, draft_deg: 2, back_k: 0.15, h_k: 0.12,            // 车越快视野越宽（最多 widen_deg × 平滑(车速 / speed_ref)），镜头略靠近、略压低；尾流再宽 draft_deg
             yaw_tau_s: 0.25, yaw_rate_max_deg_s: 140, yaw_guard_deg: 60,    // 朝向平滑跟车头；倒车 / 打转 / 车头偏离赛道走向超过 guard 时改跟赛道走向
             blend_s: 0.3, shake_k: 0.25, dir_yaw_max_deg: 25, dir_k: [0.8, 1.2], dir_off_k: 0.5, dir_drop: ['threat', 'crash', 'aerial', 'low'],   // 低机位下导播只用同朝向的机位
             pulse: { deg: 3, s: 0.4, cool_s: 1 }, rear_gap_s: 1.0, pole_step: 8, wind_k: 1.25,
             tune: { h: [0.6, 6, 0.1], back: [2.5, 14, 0.1], fov: [34, 60, 1], widen: [0, 14, 0.5], yaw_tau: [0.1, 1.5, 0.05], step: [4, 20, 1] } },   // F4 滑块范围 [min, max, step]
  });
  /* Q18 EXP-05 R12 默认镜头（只在 R12 赛道脊线镜头生效；?cam12=old 回到 dc37 的 42° 固定俯角）。纯显示常数，放在本文件，不进 config.js 的 Q18R12 表（那张表进 rules_ext / 规则指纹）。
   * 旧镜头症结（几何标定，直道稳态 v 30）：俯角 42° 固定、距离 16.45、车身占画面高约 7%、车头前可见约 0.8 s、speed_ref 20 在 R12 车速下全程饱和、电推视场角 +7°。
   * 新镜头：俯角随速度 33° → 30°（平滑），距离 18.5 → 20.5，视场角 40° → 46°（尾流再 +2°），车身在画面中心下方 0.50 → 0.65（含注视点平滑滞后的速度前馈）；速度参照 32（R12 极速区间）；电推视场角脉冲 +4°。
   * 标定：几何见 exp05/calib.cjs，实测见 exp05/cam_cdp.cjs（无头 Chrome，银石直道跟车 v≈32）。 */
  const CAM12 = M2.CAMERA12 = freeze({ pitch_deg: [33, 30], dist: [18.5, 20.5], fov_deg: [40, 46], car_ndc_y: [0.5, 0.65], speed_ref: 32, draft_fov_deg: 2, fov_pulse_deg: 4 });
  const DEFAULT_SETTINGS = Object.freeze({ mode: C3.default_mode, zoom: C3.default_zoom, lookahead: true, dynamic: true, shake: true, director: true, cine: true, tremor: true });
  /* 确定性值噪声：只由 t 与 seed 决定（C1 光滑），[-1, 1] */
  const hash1 = n => { n = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); n ^= n >>> 13; n = Math.imul(n, 0xc2b2ae35); n ^= n >>> 16; return ((n >>> 0) / 4294967295) * 2 - 1; };
  const vnoise = (t, seed) => { const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f); return hash1(i * 7919 + seed) * (1 - u) + hash1((i + 1) * 7919 + seed) * u; };
  const TAN_A = Math.tan(C3.fov_v_deg * RAD / 2);
  const wrapPi = a => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth01 = k => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };

  // ---------- 旧 2D 全景（供 render2d 后备与 M1 对照） ----------
  function overviewView(T) {
    if (T.id === 'roadV1') return { cx: 26.25, cy: 13.5, ppu: 32, cyOffPx: 0 };
    const m = CC.overview.margin_units, top = CC.overview.hud_top_px, b = T.bounds;
    const wU = b.maxX - b.minX + 2 * m, hU = (b.maxY - b.minY + 2 * m) * SIN_E;
    const ppu = Math.min(CC.logical_w / wU, (CC.logical_h - top) / hU);
    return { cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, ppu, cyOffPx: top / 2 };
  }

  // ---------- 透视姿态与投影 ----------
  function makePose(mode, tx, ty, yaw, pitch, dist, fovDeg) {
    const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw), fov = fovDeg == null ? C3.fov_v_deg : fovDeg;
    return { mode, tx, ty, tz: 0, yaw, pitch, dist, fov_v_deg: fov, tanA: Math.tan(fov * RAD / 2), aspect: C3.aspect, near: C3.near, far: C3.far, roll: 0,
             px: tx - dist * cp * cy, py: ty - dist * cp * sy, pz: dist * sp,
             f: [cp * cy, cp * sy, -sp], r: [sy, -cy, 0], u: [cy * sp, sy * sp, cp] };
  }
  /* 世界点 → 规范化设备坐标（x 右为正，y 上为正，范围 −1..1 在画面内）。w ≤ 0 表示在镜头后方。 */
  function project(pose, x, y, z) {
    const dx = x - pose.px, dy = y - pose.py, dz = (z || 0) - pose.pz;
    const w = dx * pose.f[0] + dy * pose.f[1] + dz * pose.f[2];
    if (w <= 1e-9) return { x: 0, y: 0, w, inside: false };
    const ta = pose.tanA || TAN_A, nx = (dx * pose.r[0] + dy * pose.r[1]) / (w * ta * pose.aspect), ny = (dx * pose.u[0] + dy * pose.u[1] + dz * pose.u[2]) / (w * ta);
    let ox = nx, oy = ny;
    if (pose.jit || pose.roll) {   // impl-10：渲染器在 lookAt 之后做了 rotateX(jit)、rotateZ(roll)，这里同样计入（HUD 标签仍贴在车上）
      let X = nx * pose.aspect, Y = ny - (pose.jit || 0) / ta;
      if (pose.roll) { const c = Math.cos(pose.roll), s = Math.sin(pose.roll), X2 = X * c + Y * s; Y = -X * s + Y * c; X = X2; }
      ox = X / pose.aspect; oy = Y;
    }
    return { x: ox, y: oy, w, inside: Math.abs(ox) <= 1 && Math.abs(oy) <= 1 };
  }
  /* 画面点（NDC）→ 地面（z = 0）交点；视线不与地面相交时返回 null。 */
  function groundAt(pose, nx, ny) {
    if (pose.jit || pose.roll) {   // impl-10：反过来先去掉 roll 再去掉微俯仰
      let X = nx * pose.aspect, Y = ny;
      if (pose.roll) { const c = Math.cos(pose.roll), s = Math.sin(pose.roll), X2 = X * c - Y * s; Y = X * s + Y * c; X = X2; }
      nx = X / pose.aspect; ny = Y + (pose.jit || 0) / (pose.tanA || TAN_A);
    }
    const ta = pose.tanA || TAN_A, kx = nx * ta * pose.aspect, ky = ny * ta;
    const d = [pose.f[0] + kx * pose.r[0] + ky * pose.u[0], pose.f[1] + kx * pose.r[1] + ky * pose.u[1], pose.f[2] + ky * pose.u[2]];
    if (d[2] >= -1e-9) return null;
    const t = -pose.pz / d[2];
    return [pose.px + t * d[0], pose.py + t * d[1]];
  }
  function trackPoints(T) {
    const pts = [], HW = T.HW;
    for (const r of T.sampleCenterline(1.0)) for (const sd of [1, -1]) pts.push([r[1] - Math.sin(r[3]) * sd * HW, r[2] + Math.cos(r[3]) * sd * HW]);
    return pts;
  }
  const ovCache = {};
  /* 全景姿态：固定朝向与俯角，求最小距离使整条道路（两侧路缘）落在 [−m, m] × [−m, 1 − hud] 内。 */
  function overviewPose(T) {
    const key = T.id + '|' + (T.hash || '');
    if (ovCache[key]) return ovCache[key];
    const O = C3.overview, pts = trackPoints(T), b = T.bounds, yaw = O.yaw_deg * RAD, pitch = O.pitch_deg * RAD;
    const m = 1 - O.margin_ndc, yTop = 1 - O.hud_top_ndc, yBot = -1 + O.hud_bottom_ndc, yMid = (yTop + yBot) / 2;
    const tx = (b.minX + b.maxX) / 2;
    const ext = pose => { let x = 0, y0 = Infinity, y1 = -Infinity; for (const p of pts) { const q = project(pose, p[0], p[1], 0); x = Math.max(x, Math.abs(q.x)); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); } return { x, y0, y1 }; };
    const centred = dist => {   // 沿世界 y 移动注视点，使道路在竖直方向居中于可用区域
      let lo = b.minY - dist, hi = b.maxY + dist, pose = null;
      for (let i = 0; i < 40; i++) { const ty = (lo + hi) / 2; pose = makePose('overview', tx, ty, yaw, pitch, dist); const e = ext(pose); if ((e.y0 + e.y1) / 2 > yMid) lo = ty; else hi = ty; }
      return pose;
    };
    let lo = 2, hi = 5000, best = null;
    for (let i = 0; i < 40; i++) {
      const d = (lo + hi) / 2, pose = centred(d), e = ext(pose);
      if (e.x <= m && e.y0 >= yBot && e.y1 <= yTop) { hi = d; best = pose; } else lo = d;
    }
    return (ovCache[key] = best || centred(hi));
  }

  class Camera {
    constructor(settings, dev) {
      this.settings = Object.assign({}, DEFAULT_SETTINGS, settings || {});
      this.yawFixed = (dev && dev.yaw_fixed_deg != null ? dev.yaw_fixed_deg : C3.yaw_fixed_deg) * RAD;
      this.pitch = (dev && dev.pitch_deg != null ? dev.pitch_deg : C3.pitch_deg) * RAD;
      this.cx = 0; this.cy = 0; this.ppu = 40; this.cyOffPx = 0;          // 旧 2D 状态
      this.tx = 0; this.ty = 0; this.yaw = this.yawFixed; this.dist = this.zoomLevel().dist0;   // 3D 平滑状态
      this.fov = C3.fov_v_deg; this.pitchNow = this.pitch; this.ashift = 0;                    // 动感镜头的平滑状态
      this.fin = 0; this.kick = 0; this.shT = 0; this.hit = 0; this.lastContactK = undefined; this.shakeNow = { x: 0, y: 0, amp: 0 };   // 震动
      this.tr = 0; this.trImp = 0; this.trLvl = 0; this.trT = 0; this.tens = 0; this.tkc = 0; this.takeK = 0; this.backK = 0; this.cineT = 0; this.itchA = 0; this.itchOn = false; this.itchEnd = 0; this.itchCool = 0; this.itchWhy = null; this.itchN = 0; this.whyNow = null; this.lastPilot = null; this.lastH10 = null; this.lastMistake = false; this.pendMood = false; this.dF = 0;   // impl-10
      this.cine = { tension: 0, itch: false, why: null, trauma: 0, take: 0, itchN: 0 };
      this.pose = makePose(this.settings.mode, 0, 0, this.yaw, this.pitch, this.dist);
      this.epoch = null; this.runKey = null; this.lastSnapped = false;
      this.view = 'base'; this.vtune = {}; this.vBlend = null; this.vYaw = null; this.vFov = null; this.vPrev = null; this.vPulseT = null; this.vPulseCool = 0; this.vClock = 0; this.boomN = 0; this.lowInfo = null; this.ersKey = null; this.vArm = false;   // impl-12 P4b（ersKey：界面每帧给的“电推键按住”）
    }
    static defaults() { return Object.assign({}, DEFAULT_SETTINGS); }
    zoomLevel() {
      const z = C3.zoom_levels.find(q => q.id === this.settings.zoom) || C3.zoom_levels.find(q => q.id === C3.default_zoom);
      const old = CC.follow.zoom_levels.find(q => q.id === z.id) || CC.follow.zoom_levels[CC.follow.default_zoom];
      const d = this.settings.dynamic ? (this.upMode ? C3.dynamic.up.zoom : C3.dynamic.zoom)[z.id] : null;
      return { id: z.id, name: z.name, dist0: d ? d[0] : z.dist0, dist1: d ? d[1] : z.dist1, ppu: old.ppu };
    }
    get upMode() { return this.settings.mode === 'track' || this.settings.mode === 'chase'; }
    get dyn() { return !!this.settings.dynamic && this.settings.mode !== 'overview'; }
    /* 动感镜头的形状量：k = 平滑(速度 / speed_ref)。关闭时恒为基准值（impl-3 的固定视场角与俯角）。 */
    shapeK(v) { return this.settings.dynamic ? smooth01(Math.abs(v) / C3.speed_ref) : 0; }
    fovFor(v, draft) { return C3.fov_v_deg + (this.settings.dynamic ? (C3.dynamic.fov1_deg - C3.fov_v_deg) * this.shapeK(v) + C3.dynamic.draft_fov_deg * clamp(draft || 0, 0, 1) : 0); }
    pitchFor(v) { return this.pitch - (C3.pitch_deg - (this.upMode ? C3.dynamic.up.pitch1_deg : C3.dynamic.pitch1_deg)) * RAD * this.shapeK(v); }
    /* 地面上、注视点后方多远的点落在画面中心下方 c（NDC，0..1）处：纯几何，有界。 */
    offsetForNdc(c, v) { const p = this.pitchFor(v), d = this.distFor(v), ta = Math.tan(this.fovFor(v, 0) * RAD / 2); return d * Math.cos(p) - d * Math.sin(p) / Math.tan(p + Math.atan(c * ta)); }
    set(patch) { Object.assign(this.settings, patch); this.epoch = null; }   // 下一帧直接对准
    reset() { this.settings = Object.assign({}, DEFAULT_SETTINGS); this.epoch = null; this.view = 'base'; this.vtune = {}; this.vBlend = null; this.vYaw = null; this.vFov = null; }   // impl-12 P4b：恢复默认镜头也回到策略视角
    /* 界面在“玩家完成一次计入的超越”时调用：视场角短促加宽 3°（0.35 秒衰减）。只是画面。 */
    pulse() { if(this.q15Enabled)return; this.kick = 1; this.pendMood = true; this.trImp = Math.min(1, (this.trImp || 0) + C3.tremor.mid * 0.5); }
    /* impl-12 P4b 贴车镜头（V 键）：当前档 view = base（策略视角）/ low（低追）/ hug（贴车）。不放进 settings：缺省设置、设置存档与日志里的设置字段都不变。全景模式下不生效。 */
    get lowOn() { return this.view !== 'base' && this.settings.mode !== 'overview'; }
    vq() { const V = C3.views, q = V[this.view] || V.low, u = (this.vtune && this.vtune[this.view]) || {}, g = (k, d) => (u[k] != null ? u[k] : d);
      return { back: g('back', q.back), h: g('h', q.h), look: q.look, fov: g('fov', q.fov), widen: g('widen', V.widen_deg), yaw_tau: g('yaw_tau', V.yaw_tau_s), step: g('step', V.pole_step) }; }
    /* 换档：记下当前画面的位姿参数，之后 blend_s 秒内从它滑到新档的位姿（不置 epoch，所以不“直接对准”）。返回是否真的换了。 */
    setView(v) {
      if (!C3.views.names[v] || v === this.view) return false;
      const P = this.pose;
      this.vBlend = P && P.mode !== 'overview' && this.epoch != null && this.settings.mode !== 'overview' ? { from: { tx: P.tx, ty: P.ty, yaw: P.yaw, pitch: P.pitch, dist: P.dist, fov: P.fov_v_deg }, t: 0 } : null;
      this.view = v; this.vYaw = null; this.vFov = null; return true;
    }
    nextView(dir) { const o = C3.views.order; return o[(o.indexOf(this.view) + (dir < 0 ? o.length - 1 : 1)) % o.length]; }
    /* F4 滑块：只调当前低机位档（每档各记一份）；范围见 C3.views.tune */
    setTune(k, v) { const R = C3.views.tune[k]; if (!R || this.view === 'base' || !Number.isFinite(+v)) return false; (this.vtune[this.view] = this.vtune[this.view] || {})[k] = clamp(+v, R[0], R[1]); return true; }
    /* 低机位位姿（契约 5）：返回 makePose 的 [tx, ty, yaw, pitch, dist, fov]。只读快照与赛道几何。
     * 镜头在车身中心后方 back、离地 h，注视点在车前 look（都沿镜头朝向）；车越快 back、h 略减，视场角加宽（动感镜头关时不加宽）。
     * 朝向平滑跟车头（时间常数 yaw_tau、角速度上限）；倒车、打转、车头偏离赛道走向 > yaw_guard_deg 时改跟赛道走向，不跟着甩。
     * 导播（车手开时）只取 朝向偏转（限 ±dir_yaw_max_deg）、远近倍数（限 dir_k）、注视点偏移 × dir_off_k、视场角；震动平移 × shake_k；倒计时 / 冲线的镜头片段不用。 */
    lowPose(snap, T, p, snapNow, held, dt, sx, sy, cn, ep) {
      const V = C3.views, q = this.vq(), k = this.shapeK(p.v), bc = M2.geomUtil.bodyToWorld(p.x, p.y, p.th, M2.CAR_BODY.body_center[0], 0);
      const s0 = p.s != null ? p.s : T.nearest(p.x, p.y).s, thT = T.poseAt(T.closed ? s0 : clamp(s0, 0, T.TOTAL)).th;
      const guard = (p.v || 0) < -0.3 || !!p.spin || Math.abs(wrapPi(p.th - thT)) > V.yaw_guard_deg * RAD, want = guard ? thT : p.th;
      if (snapNow || this.vYaw == null) this.vYaw = want;
      else if (!held) { const err = wrapPi(want - this.vYaw), rmax = V.yaw_rate_max_deg_s * RAD, step = clamp(err / Math.max(0.05, q.yaw_tau), -rmax, rmax) * dt; this.vYaw = wrapPi(this.vYaw + (Math.abs(step) > Math.abs(err) ? err : step)); }
      const dl = V.dir_yaw_max_deg * RAD, dy = clamp(wrapPi(this.dYaw || 0), -dl, dl), dk = clamp(this.dK || 1, V.dir_k[0], V.dir_k[1]) * cn.dist;
      const back = q.back * (1 - V.back_k * k) * dk, h = q.h * (1 - V.h_k * k) * dk, yaw = this.vYaw + dy, c = Math.cos(yaw), s = Math.sin(yaw), z = V.shake_k, ko = V.dir_off_k;
      const fWant = q.fov + (this.settings.dynamic ? q.widen * k + V.draft_deg * clamp(p.draft || 0, 0, 1) : 0);
      if (snapNow || this.vFov == null) this.vFov = fWant; else if (!held) this.vFov += (fWant - this.vFov) * (1 - Math.exp(-dt / C3.dynamic.shape_tau_s));
      const fov = this.vFov + (this.dyn ? 3 * this.kick : 0) + (this.dF || 0) + cn.fov + ep, L = back + q.look, dist = Math.hypot(L, h), v = Math.abs(p.v || 0), au = Math.max(330, dist * 6.5) - back;
      this.lowInfo = { view: this.view, name: V.names[this.view], h, back, look: q.look, fov, v, vph: h > 0 ? v / h : 0, step: q.step, poles_s: v / q.step, ahead_u: au, ahead_s: v > 0.5 ? au / v : null, guard, dir_yaw_deg: dy / RAD, yaw_deg: this.vYaw / RAD, pulse: ep };
      return [bc[0] + q.look * c + (this.dOx || 0) * ko + (s * sx + c * sy) * z, bc[1] + q.look * s + (this.dOy || 0) * ko + (-c * sx + s * sy) * z, yaw, Math.atan2(h, L), dist, fov];
    }
    /* 电推释放的“砰一下”（决定 22：所有视角都有；“镜头震动”关时不触发、已在进行的也立刻收掉）。返回这一帧的视场角加量（度），pulse.s 秒内收回。
     * 触发 = 你自己开（不是车手开）、比赛进行中，冲刺 / 超车能量 otOn 从 0 变成 > 0，或经典电推规则（快照里没有 en）下按下电推键（cam.ersKey，由界面每帧给）之后 deploy 第一次打开；
     * 一直按住电推键时之后每次重新踩油门不再响；冷却 cool_s 秒。ersKey 没给时经典规则不触发。
     * 电能规则下 deploy 跟着部署图每条直道自动开关，不拿它触发。车手开时不触发：脉冲是“你按下那一刻”的反馈；所以车手开时（PAR 的镜头场景）与 impl-11 逐位相同。
     * boomN 每触发一次加 1，界面据此响一声闷响。 */
    boostPulse(snap, p, snapNow, held, dt, running) {
      const U = C3.views.pulse, ot = (p.otOn || 0) > 0, dp = !p.en && !!p.deploy, key = this.ersKey === true;
      if (snapNow) { this.vPrev = { ot, key }; this.vArm = false; this.vPulseT = null; this.vPulseCool = 0; this.vClock = 0; return 0; }
      if (held) return this.vPulseT == null || !this.settings.shake ? 0 : U.deg * (1 - smooth01((this.vClock - this.vPulseT) / U.s));
      const pv = this.vPrev; this.vPrev = { ot, key };
      this.vClock += dt;
      if (!key) this.vArm = false; else if (pv && !pv.key) this.vArm = true;   // 经典电推：按下电推键 = 待发，松开作废
      const on = snap.pilot !== 'driver' && running && !!this.settings.shake && !p.pit && !p.finished && !p.crash;
      let fire = on && !!pv && ot && !pv.ot;
      if (dp && this.vArm) { this.vArm = false; if (on) fire = true; }   // 待发后 deploy 第一次打开：响一次（不在比赛进行中 / 震动关时只作废，不补响）
      if (fire && this.vClock >= this.vPulseCool) { this.vPulseT = this.vClock; this.vPulseCool = this.vClock + U.cool_s; this.boomN += 1; }
      if (this.vPulseT == null) return 0;
      const a = this.vClock - this.vPulseT; if (a >= U.s || !this.settings.shake) { this.vPulseT = null; return 0; }
      return U.deg * (1 - smooth01(a / U.s));
    }

    // ----- 旧 2D 目标点（render2d 后备用；常数来自 config.js 的 M2.CAMERA） -----
    target(snap) {
      const p = snap.cars[0], bc = M2.geomUtil.bodyToWorld(p.x, p.y, p.th, M2.CAR_BODY.body_center[0], 0);
      let la = 0;
      if (this.settings.lookahead) la = CC.follow.lookahead_max_units * Math.min(1, p.v / CC.follow.lookahead_full_speed);
      return [bc[0] + la * Math.cos(p.th), bc[1] + la * Math.sin(p.th)];
    }
    /* EXP-05 R12 新默认镜头的目标姿态：k = 平滑(速度 / 32) 管俯角与视场角，线性比例管距离与车在画面里的位置；前视由“车在画面中心下方 car_ndc_y”反算（纯几何，有界）。
     * 动感镜头关时按静止取值（与旧镜头“动感关 = 固定姿态”一致）。 */
    want12(v) {
      const C = CAM12, dy = !!this.settings.dynamic, k = dy ? smooth01(Math.abs(v) / C.speed_ref) : 0, l = dy ? clamp(Math.abs(v) / C.speed_ref, 0, 1) : 0;
      const pitch = (C.pitch_deg[0] + (C.pitch_deg[1] - C.pitch_deg[0]) * k) * RAD, dist = C.dist[0] + (C.dist[1] - C.dist[0]) * l, fov = C.fov_deg[0] + (C.fov_deg[1] - C.fov_deg[0]) * k;
      const c = C.car_ndc_y[0] + (C.car_ndc_y[1] - C.car_ndc_y[0]) * l, ta = Math.tan(fov * RAD / 2);
      const la = this.settings.lookahead ? dist * Math.cos(pitch) - dist * Math.sin(pitch) / Math.tan(pitch + Math.atan(c * ta)) : 0;
      return { pitch, dist, fov, la };
    }
    // ----- 3D 目标 -----
    distFor(v) { const z = this.zoomLevel(); return z.dist0 + (z.dist1 - z.dist0) * clamp(Math.abs(v) / C3.speed_ref, 0, 1); }
    /* 前视偏移长度：有上限；随车头相对画面的方向缩放（见 lookahead_dir_scale）。 */
    lookaheadFor(v, th, yaw) {
      if (!this.settings.lookahead) return 0;
      if (this.upMode && this.settings.dynamic) { const U = C3.dynamic.up.car_ndc_y; return this.offsetForNdc(U[0] + (U[1] - U[0]) * clamp(Math.abs(v) / C3.speed_ref, 0, 1), v); }
      const L = this.settings.dynamic ? C3.dynamic : C3, S = L.lookahead_dir_scale, u = Math.cos(th - yaw);   // u = 1 车头朝画面上方；−1 朝画面下方
      const sc = u >= 0 ? S.side + (S.up - S.side) * u : S.side + (S.down - S.side) * (-u);
      return Math.min(L.lookahead_max_units, L.lookahead_time_s * Math.max(0, v)) * sc;
    }
    /* 赛道朝向镜头的目标朝向：车所在位置起、前方 lead 距离内若干点的赛道方向的平均（单位向量求和）。只读赛道几何与车的位置/速度。 */
    trackYaw(T, car) {
      const K = C3.track, s0 = car.s != null ? car.s : T.nearest(car.x, car.y).s, lead = clamp(Math.abs(car.v) * K.lead_time_s, K.lead_min, K.lead_max);
      let cx = 0, cy = 0;
      for (let i = 0; i <= K.samples; i++) { let s = s0 + lead * i / K.samples; if (!T.closed) s = clamp(s, 0, T.TOTAL); const th = T.poseAt(s).th; cx += Math.cos(th); cy += Math.sin(th); }
      return Math.atan2(cy, cx);
    }
    target3(car, yaw) {
      const bc = M2.geomUtil.bodyToWorld(car.x, car.y, car.th, M2.CAR_BODY.body_center[0], 0), la = this.lookaheadFor(car.v, car.th, yaw) + (this.dyn ? this.ashift - (this.batBack || 0) : 0);
      return [bc[0] + la * Math.cos(car.th), bc[1] + la * Math.sin(car.th)];
    }
    /* impl-8 近身取景：返回 { w 0..1, back 注视点后移量 } */
    battleWant(snap, p) {
      const B = C3.battle; let w = 0, back = 0;
      if (!this.dyn || snap.phase !== 'RUNNING' || p.pit || p.finished || !snap.cars || snap.cars.length < 2) return { w, back };
      const ch = Math.cos(p.th), sh = Math.sin(p.th);
      for (let i = 1; i < snap.cars.length; i++) {
        const o = snap.cars[i]; if (o.finished || o.crash || o.pit) continue;
        const dx = o.x - p.x, dy = o.y - p.y, f = dx * ch + dy * sh, l = -dx * sh + dy * ch;
        if (f > B.front || f < -B.back || Math.abs(l) > B.lat) continue;
        const wi = f >= 0 ? 0.6 : 1 - 0.5 * (-f / B.back);
        if (wi > w) w = wi; if (f < 0) back = Math.max(back, Math.min(B.shift_max, -f * B.shift_k));
      }
      return { w, back };
    }
    /* impl-9 导播镜头：是否生效（设置开 + 车手开 + 不是全景）；选镜头（规则见 C3.director）。 */
    directorActive(snap) { return !this.q15Enabled && !!this.settings.director && this.settings.mode !== 'overview' && snap.pilot === 'driver' && !(snap.q14 && this.view !== 'base'); }
    directorPick(snap, T, p) {
      const D = C3.director, S = this.dirS, PRI = { chase: 0, aerial: 0.5, low: 0.6, hunt: 1, mood: 1.5, threat: 2, side: 3, crash: 4 };
      const L = T && T.closed && T.TOTAL > 0 ? T.TOTAL : null, ch = Math.cos(p.th), sh = Math.sin(p.th);
      const ex = k => (S.shot === k ? D.exit_k : 1), cand = {};
      for (let i = 1; i < snap.cars.length; i++) {
        const o = snap.cars[i]; if (o.finished || o.pit) continue;
        let dd = o.dist != null && p.dist != null ? o.dist - p.dist : null;   // 沿赛道的距离（前正后负；闭环按最近的一侧）
        if (dd != null && L) { dd = ((dd % L) + L) % L; if (dd > L / 2) dd -= L; }
        if (o.crash) {   // 新出现的事故车，前后 range 以内 → 事故镜头 hold_s 秒
          if (!S.crashSeen[o.id]) { S.crashSeen[o.id] = true; if (dd != null && Math.abs(dd) < D.crash.range) S.crash = { id: o.id, until: S.clock + D.crash.hold_s }; }
          continue;
        } else if (S.crashSeen[o.id]) delete S.crashSeen[o.id];
        if (dd == null) continue;
        const dx = o.x - p.x, dy = o.y - p.y, l = -dx * sh + dy * ch;
        if (Math.abs(dd) < D.side.len * ex('side') && Math.abs(l) < D.side.lat * ex('side') && (!cand.side || Math.abs(dd) < cand.side.d)) cand.side = { o, d: Math.abs(dd) };
        if (dd < 0) { const g = -dd / Math.max(5, o.v); if (g < D.threat.gap_s * ex('threat') && (!cand.threat || g < cand.threat.g)) cand.threat = { o, g }; }
        else { const g = dd / Math.max(5, p.v); if (g < D.hunt.gap_s * ex('hunt') && (!cand.hunt || g < cand.hunt.g)) cand.hunt = { o, g }; }
      }
      if (S.crash && S.clock < S.crash.until) { const o = snap.cars.find(c => c.id === S.crash.id); if (o && o.crash) cand.crash = { o }; }
      // impl-12 P2 攻防猜拳：你的车手正在出手（p.du.ph === 'strike'，最多 win_s 秒）→ 追击镜头对准它要超的那辆车：
      //   优先级排到并排之下、后车威胁之上（duHunt），不受“前车 1 秒内”和追击镜头冷却的限制；攻防关着时 p.du 不存在，与 impl-11 相同
      //   P5 修正：对准出手目标 p.du.sv（= du.st.vs）；p.du.vs 是“正前方最近、正在憋的车”，出手后段有车插进来或已和目标并排时会换人（旧快照没有 sv 时退回 vs）
      const duT = p.du && p.du.ph === 'strike' ? (p.du.sv != null ? p.du.sv : p.du.vs) : null, duO = duT != null ? snap.cars.find(c => c.id === duT) : null, duHunt = !!(duO && !duO.pit && !duO.finished && !duO.crash);
      if (duHunt) cand.hunt = { o: duO, g: 0, du: true };
      const pri = k => (duHunt && k === 'hunt' ? 2.5 : PRI[k]);
      if (this.settings.cine && this.dyn) {   // impl-10 电影镜头候选：空镜 / 低机位 / 特写
        const dtc = S.pc == null ? 0 : Math.max(0, S.clock - S.pc); S.pc = S.clock;
        let minG = Infinity;
        for (let i = 1; i < snap.cars.length; i++) { const o = snap.cars[i]; if (o.finished || o.pit || o.crash || o.dist == null || p.dist == null) continue; let dd = o.dist - p.dist; if (L) { dd = ((dd % L) + L) % L; if (dd > L / 2) dd -= L; } minG = Math.min(minG, Math.abs(dd) / Math.max(5, dd < 0 ? o.v : p.v)); }
        S.lonely = minG > D.aerial.gap_s ? (S.lonely || 0) + dtc : 0;
        if (S.lonely >= D.aerial.lonely_s) cand.aerial = { o: null };
        const inLow = S.shot === 'low';   // 迟滞：进入要“快 + 前方直道够 1.8 秒”，留在里面只要“还算快 + 前方 0.5 秒还直”，避免在边缘来回切
        if (p.vTop > 0 && p.v > D.low.v_frac * p.vTop * (inLow ? 0.9 : 1) && this.straightAhead(T, p, inLow)) cand.low = { o: null };
        if (S.moodUntil > S.clock) cand.mood = { o: null };
      }
      const drop = this.lowOn ? C3.views.dir_drop : null;   // impl-12 P4b：低机位下只切同朝向的机位（不回头、不拍事故、不切空镜 / 电影低机位）；策略视角时为 null，与 impl-11 相同
      if (drop) for (const k of drop) delete cand[k];
      let want = 'chase', wo = null;
      const t = S.clock - S.t0, Qc = D[S.shot];
      if (Qc && Qc.max_s && t >= Qc.max_s) S.block[S.shot] = S.clock + (Qc.cool_s || D.cool_s);   // 这个镜头给够了：冷却
      for (const k of duHunt ? ['crash', 'side', 'hunt', 'threat', 'mood', 'low', 'aerial'] : ['crash', 'side', 'threat', 'mood', 'hunt', 'low', 'aerial']) if (cand[k] && (!(S.block[k] > S.clock) || (duHunt && k === 'hunt'))) { want = k; wo = cand[k].o; break; }
      const cur = S.id != null ? snap.cars.find(c => c.id === S.id) : null;
      const free = S.shot === 'mood' || S.shot === 'aerial' || S.shot === 'low';   // impl-10：没有“对象车”的机位，只看候选还在不在
      const curValid = !(drop && drop.indexOf(S.shot) >= 0) && (S.shot === 'chase' || (!(S.block[S.shot] > S.clock) && (free ? !!cand[S.shot] : (cur && !cur.pit && !cur.finished && (S.shot === 'crash' ? !!cand.crash : !cur.crash)))));
      let sw = false;
      if (want !== S.shot) sw = !curValid || t >= (S.shot === 'chase' ? D.chase_hold_s : D.min_hold_s) || (pri(want) > pri(S.shot) && t >= D.preempt_s);
      else if (wo && wo.id !== S.id && t >= (duHunt && want === 'hunt' ? D.preempt_s : D.min_hold_s)) sw = true;   // 同一种镜头换了对象（比如新的前车；出手时 preempt_s 后就换）
      if (sw) { S.shot = want; S.id = wo ? wo.id : null; S.t0 = S.clock; S.n += 1; }
      return { shot: S.shot, o: S.id != null ? snap.cars.find(c => c.id === S.id) : null };
    }

    /* impl-10 前方 look_m 米内赛道走向变化 < straight_deg：算直道（低机位用） */
    straightAhead(T, p, staying) {
      const K = C3.director.low, s0 = p.s != null ? p.s : T.nearest(p.x, p.y).s, cl = s => (T.closed ? s : clamp(s, 0, T.TOTAL));
      const look = staying ? Math.max(15, p.v * K.stay_s) : Math.max(K.look_m, p.v * K.enter_s), th0 = T.poseAt(cl(s0)).th, lim = K.straight_deg * RAD * (staying ? 1.6 : 1);
      for (let i = 1; i <= 3; i++) if (Math.abs(wrapPi(T.poseAt(cl(s0 + look * i / 3)).th - th0)) >= lim) return false;
      return true;
    }
    /* impl-10 事件检测（只读快照）：护航 / 稳车 / 险过 / 救回来了（snapshot.h10 的网格点序号变化）、车手失误的上升沿 → 颤抖冲击；车手开时 → 特写 */
    cineEvents(snap, p, snapNow, held, running) {
      const Z = C3.tremor, DR = C3.director, S = this.dirS, cn = !!this.settings.cine && this.dyn && snap.pilot === 'driver';
      const H = snap.h10 || null, L = this.lastH10 || {};
      if (snapNow) { this.lastH10 = H ? { escK: H.escK, saveK: H.saveK, catchK: H.catchK, nmK: H.nmK } : null; this.lastMistake = !!(p.agent && p.agent.mistake); this.pendMood = false; return; }
      if (held || !running) return;
      const imp = (x, mood) => { this.trImp = Math.min(1, this.trImp + x); if (mood && cn) S.moodUntil = S.clock + DR.mood.hold_s; };
      if (H) {
        if (H.catchK != null && H.catchK !== L.catchK) imp(Z.catch, true);
        if (H.saveK != null && H.saveK !== L.saveK) imp(Z.save, true);
        if (H.nmK != null && H.nmK !== L.nmK) imp(Z.nm, true);
        if (H.escK != null && H.escK !== L.escK && (L.escK == null || H.escK - L.escK > 12)) imp(Z.esc, false);   // 护航连续生效只算一次
        this.lastH10 = { escK: H.escK, saveK: H.saveK, catchK: H.catchK, nmK: H.nmK };
      }
      const mk = !!(p.agent && p.agent.mistake);
      if (mk && !this.lastMistake) imp(Z.mid, true);
      this.lastMistake = mk;
      if (this.pendMood) { this.pendMood = false; if (cn) S.moodUntil = S.clock + DR.mood.hold_s; }
    }
    /* impl-10 颤抖与电影镜头的附加量：返回 { dist（倍数）, pitch（下降，弧度）, fov（加宽，度）, roll（弧度）, jit（微俯仰，弧度） }。关掉时全是中性值。 */
    cineFx(snap, p, snapNow, held, dt, running) {
      const Z = C3.tremor, N = C3.cine, out = { dist: 1, pitch: 0, fov: 0, roll: 0, jit: 0 };
      const cineOn = !!this.settings.cine && this.dyn, drv = snap.pilot === 'driver', tremOn = !!this.settings.shake && !!this.settings.tremor;
      if (snapNow) { this.tr = 0; this.trImp = 0; this.trLvl = 0; this.trT = 0; this.tens = 0; this.tkc = 0; this.takeK = 0; this.backK = 0; this.cineT = 0; this.itchA = 0; this.itchOn = false; this.itchEnd = 0; this.itchCool = 0; this.itchWhy = null; this.whyNow = null; this.lastPilot = snap.pilot; }
      const live = running && !held && !p.pit && !p.finished && !p.crash;
      if (!held) {
        if (running) this.cineT += dt;
        if (!snapNow && this.lastPilot !== snap.pilot && cineOn) { if (this.lastPilot === 'driver') { this.takeK = 1; this.trImp = Math.min(1, this.trImp + Z.mid); } else if (snap.pilot === 'driver') this.backK = 1; }
        this.takeK *= Math.exp(-dt / (N.take_s / 2.3)); this.backK *= Math.exp(-dt / (N.back_s / 2.3));
        this.trImp = Math.max(0, this.trImp - Z.decay * dt);
      }
      this.lastPilot = snap.pilot;
      // ---- 紧张度 ----
      let T = 0, why = null; const up = (v, w) => { if (v > T) { T = v; why = w; } };
      if (cineOn && live && snap.cars && snap.cars.length > 1) {
        const ga = snap.gapAhead, gb = snap.gapBehind;
        if (ga && ga.dt != null) up(clamp(1 - ga.dt / N.hunt_s, 0, 1) * 0.75, 'hunt');
        if (gb && gb.dt != null) up(clamp(1 - gb.dt / N.threat_s, 0, 1) * 0.75, 'threat');
        if (this.dirS && this.dirS.shot === 'side') up(0.8, 'side');
        if (p.agent && p.agent.mistake) up(0.95, 'mistake');
        up(p.spin ? 1 : clamp((Math.abs(p.beta || 0) - 0.12) / 0.35, 0, 1), 'slide');
        const w = snap.weather; if (w) up(0.3 * clamp(w.R != null ? w.R : (w.rain ? 0.5 : 0), 0, 1), 'rain');
        if (snap.laps != null && snap.lap >= snap.laps && T > 0) T = Math.min(1, T + 0.15);
      }
      if (!held) this.tens += (T - this.tens) * (1 - Math.exp(-dt / (T > this.tens ? 0.2 : 1.0)));
      if (T > 0.5 * this.tens) this.whyNow = why || this.whyNow;
      // ---- “手痒”标签 ----
      if (cineOn && drv && live) {
        if (!held) {
          if (this.tens >= N.itch_t) this.itchA += dt; else this.itchA = Math.max(0, this.itchA - 2 * dt);
          if (this.itchOn) { if (this.cineT >= this.itchEnd || this.tens < 0.6 * N.itch_t) { this.itchOn = false; this.itchCool = this.cineT + N.itch_cool_s; this.itchA = 0; } }
          else if (this.itchA >= N.itch_hold_s && this.cineT >= this.itchCool) { this.itchOn = true; this.itchEnd = this.cineT + N.itch_show_s; this.itchWhy = this.whyNow; this.itchN += 1; }
        }
      } else if (this.itchOn) { this.itchOn = false; this.itchCool = this.cineT + N.itch_cool_s; }
      const tk = cineOn && drv ? smooth01((this.tens - 0.25) / 0.6) : 0;
      if (!held) this.tkc += (tk - this.tkc) * (1 - Math.exp(-dt / 0.5));
      out.dist *= (1 - N.tk_k * this.tkc) * (1 - (1 - N.take_k) * this.takeK) * (1 + (N.back_k - 1) * this.backK);
      out.pitch += N.tk_pitch_deg * RAD * this.tkc; out.fov += N.tk_fov * this.tkc + N.take_fov * this.takeK;
      // ---- 颤抖（trauma）----
      let lvl = 0;
      if (tremOn && live) {
        const vt = p.vTop > 0 ? clamp(p.v / p.vTop, 0, 1) : 0, vf = clamp(p.v / 8, 0, 1), w = snap.weather;
        const rn = w ? clamp(w.R != null ? w.R : (w.rain ? 0.5 : 0), 0, 1) * clamp((w.W != null ? w.W : 0.5) / 0.6, 0, 1) * clamp(p.v / 18, 0, 1) : 0;
        lvl = Math.max(Z.base * vt * vt, Z.kerb * clamp((p.kerb || 0) / 2, 0, 1) * vf, Z.grass * clamp((p.out || 0) / 4, 0, 1) * clamp(p.v / 6, 0, 1),
          Z.beta * clamp((Math.abs(p.beta || 0) - 0.08) / 0.4, 0, 1), Z.ur * clamp(((p.ur || 0) - 0.95) / 0.5, 0, 1) * vf, Z.draft * clamp(((p.draft || 0) - 0.4) / 0.6, 0, 1) * vt, Z.slip * clamp(p.slip || 0, 0, 1), Z.rain * rn);
      }
      if (!held) { this.trLvl += (lvl - this.trLvl) * (1 - Math.exp(-dt / (lvl > this.trLvl ? Z.tau_up : Z.tau_dn))); if (tremOn && running) this.trT += dt; }
      const tr = tremOn && running && !held ? clamp(this.trLvl + this.trImp, 0, 1) : 0, k = Math.pow(tr, Z.exp);
      this.tr = tr;
      if (k > 0) {
        const t = this.trT, rm = Z.roll_deg * RAD * (drv ? 1 : Z.self_k);
        out.roll = k * rm * (vnoise(t * Z.f1, 11) * 0.7 + vnoise(t * Z.f2, 23) * 0.3);
        out.jit = k * Z.pitch_deg * RAD * vnoise(t * Z.f1 * 1.3, 37);
        out.fov += Z.fov_deg * k * (0.5 + 0.5 * vnoise(t * Z.f1 * 0.7, 51));
      }
      this.cine = { tension: this.tens, itch: this.itchOn, why: this.itchOn ? this.itchWhy : this.whyNow, trauma: tr, take: this.takeK, itchN: this.itchN };
      return out;
    }

    /* 每帧调用：dtWall 为墙钟帧间隔（秒），只影响平滑。runKey 变化或 camEpoch 变化时直接对准。 */
    update(snap, T, dtWall, runKey) {
      this.q15Enabled=!!(snap.q15 || M2.q14Visual&&M2.q14Visual.snapshot().q15);
      if(this.q15Enabled){this.kick=0;this.fin=0;this.cine=null;this.pendMood=false;}
      const mode = this.settings.mode, snapNow = this.epoch !== snap.camEpoch || this.runKey !== runKey;
      const dt = Math.max(0, Math.min(dtWall || 0, 0.1));
      // Q18 R4: Keep base/track follow smoothing tied to real elapsed frame wall time under low FPS (e.g. SwiftShader),
      // while leaving low/hug views, shake/trauma/director clocks, and steady-state 60 FPS behavior unchanged.
      const dtFollow = (!this.lowOn && mode !== 'overview') ? Math.max(0, Math.min(Number.isFinite(dtWall) ? dtWall : 0, 1.0)) : dt;
      this.lastSnapped = snapNow;
      // 旧 2D 状态
      if (mode === 'overview') Object.assign(this, overviewView(T));
      else {
        this.ppu = this.zoomLevel().ppu; this.cyOffPx = 0;
        const tg = this.target(snap);
        if (snapNow) { this.cx = tg[0]; this.cy = tg[1]; }
        else { const a = 1 - Math.exp(-dtFollow / CC.follow.smooth_tau_s); this.cx += (tg[0] - this.cx) * a; this.cy += (tg[1] - this.cy) * a; }
      }
      // 3D 姿态
      if (mode === 'overview') { this.pose = overviewPose(T); this.tx = this.pose.tx; this.ty = this.pose.ty; this.dist = this.pose.dist; this.yaw = this.pose.yaw; this.shakeNow = { x: 0, y: 0, amp: 0 }; this.hit = 0; }
      else {
        const p = snap.cars[0], fixed = this.yawFixed;
        if (mode === 'chase') {
          if (snapNow) this.yaw = p.th;
          else {
            const err = wrapPi(p.th - this.yaw), rmax = C3.chase_yaw_rate_max_deg_s * RAD;
            const rate = clamp(err / C3.chase_yaw_tau_s, -rmax, rmax);
            const step = rate * dtFollow;
            this.yaw = wrapPi(this.yaw + (Math.abs(step) > Math.abs(err) ? err : step));
          }
        } else if (snap.r11 && snap.r11.psi != null && this.r11Cam !== 'overview' && mode !== 'overview') {
          // Q18 R11 spine broadcast cam: azimuth follows the 90 m Gaussian-smoothed centre-line heading (psi_spine), |dyaw/dt| <= 48 deg/s.
          // Every straight points up the screen; A is screen-left, D is screen-right.
          const want = snap.r11.psi, rmax = (M2.Q18R11 ? M2.Q18R11.camYawRate : 48) * RAD;
          if (snapNow) this.yaw = want;
          else if (snap.phase !== 'PAUSED') { const err = wrapPi(want - this.yaw), step = clamp(err / 0.35, -rmax, rmax) * dtFollow; this.yaw = wrapPi(this.yaw + (Math.abs(step) > Math.abs(err) ? err : step)); }
          this.spine11 = true;
        } else if (mode === 'track') {
          this.spine11 = false;
          const want = this.trackYaw(T, p), K = C3.track;
          if (snapNow) this.yaw = want;
          else if (snap.phase !== 'PAUSED') {
            const err = wrapPi(want - this.yaw), rmax = K.yaw_rate_max_deg_s * RAD, step = clamp(err / K.yaw_tau_s, -rmax, rmax) * dtFollow;
            this.yaw = wrapPi(this.yaw + (Math.abs(step) > Math.abs(err) ? err : step));
          }
        } else this.yaw = fixed;
        const D = C3.dynamic, running = snap.phase === 'RUNNING', held = snap.phase === 'PAUSED';
        // 动感镜头：纵向加速度 → 注视点沿车头方向的附加偏移（制动向前探、加速略向后）；视场角 / 俯角随速度。暂停时保持不动。
        const aWant = this.dyn && running ? clamp(-(p.aLon || 0) * D.accel_gain, -D.accel_back_max, D.accel_fwd_max) : 0;
        if (snapNow) this.ashift = 0; else if (!held) this.ashift += (aWant - this.ashift) * (1 - Math.exp(-dtFollow / D.accel_tau_s));
        const bw = this.battleWant(snap, p);
        if (snapNow) { this.bat = 0; this.batBack = 0; } else if (!held) { const ab = 1 - Math.exp(-dtFollow / C3.battle.tau_s); this.bat = (this.bat || 0) + (bw.w - (this.bat || 0)) * ab; this.batBack = (this.batBack || 0) + (bw.back - (this.batBack || 0)) * ab; }
        const A11 = this.spine11 && M2.Q18R11 ? M2.Q18R11 : null, boost11 = A11 && snap.r11 && (snap.r11.r12 ? snap.r11.pulse > 0 : (snap.r11.held & 16)) && snap.phase === 'RUNNING';
        const new12 = !!(A11 && snap.r11 && snap.r11.r12 && this.cam12 !== 'old');   // EXP-05：R12 新默认镜头（?cam12=old → 下面 dc37 原式，逐位相同）
        this.cam12On = new12;
        let tg, dWant, fWant, pWant;
        if (new12) {
          // 速度前馈：注视点做一阶平滑（smooth_tau_s）时，匀速 v 下稳态会落后车 v × tau（v 32 时约 9.6 单位，车被推到画面中线以上、前方可见被吃掉）。
          // 新镜头把这段滞后预先加回去，车稳稳落在 car_ndc_y 规定的位置；旧镜头（?cam12=old）不加，保持 dc37 原样。
          const ff = Math.max(0, p.v || 0) * C3.smooth_tau_s;
          const w = this.want12(p.v), bc = M2.geomUtil.bodyToWorld(p.x, p.y, p.th, M2.CAR_BODY.body_center[0], 0), la = w.la + ff + (this.dyn ? this.ashift - (this.batBack || 0) : 0);
          tg = [bc[0] + la * Math.cos(p.th), bc[1] + la * Math.sin(p.th)];
          dWant = w.dist * (1 + C3.battle.dist_k * (this.bat || 0));
          fWant = w.fov + (this.settings.dynamic ? CAM12.draft_fov_deg * clamp(p.draft || 0, 0, 1) : 0) + (boost11 ? CAM12.fov_pulse_deg : 0);
          pWant = w.pitch;
        } else {
          tg = this.target3(p, this.yaw); dWant = this.distFor(p.v) * (1 + C3.battle.dist_k * (this.bat || 0)) * (A11 ? A11.camDistK : 1);
          fWant = this.fovFor(p.v, p.draft) + (boost11 ? (snap.r11.r12 && M2.Q18R12 ? M2.Q18R12.fovPulseDeg : A11.fovPushDeg) : 0); pWant = A11 ? A11.camPitchDeg * RAD : this.pitchFor(p.v);
        }
        if (snapNow) { this.tx = tg[0]; this.ty = tg[1]; this.dist = dWant; this.fov = fWant; this.pitchNow = pWant; }
        else {
          const a = 1 - Math.exp(-dtFollow / C3.smooth_tau_s), ad = 1 - Math.exp(-dtFollow / C3.dist_tau_s), as = 1 - Math.exp(-dtFollow / D.shape_tau_s);
          this.tx += (tg[0] - this.tx) * a; this.ty += (tg[1] - this.ty) * a; this.dist += (dWant - this.dist) * ad;
          this.fov += (fWant - this.fov) * as; this.pitchNow += (pWant - this.pitchNow) * as;
        }
        // impl-9 导播镜头：在上面的基础姿态上叠加 朝向偏转 / 注视点偏移 / 距离倍数 / 俯角下降。车手开以外（含按 C 接管的那一帧）偏移立即归零。
        const DR = C3.director, dirOn = this.directorActive(snap);
        if (snapNow || !this.dirS) { this.dirS = { shot: 'chase', id: null, t0: 0, clock: 0, n: 0, cutN: 0, cuts: 0, crashSeen: {}, crash: null, block: {}, moodUntil: 0, lonely: 0, pc: null }; this.dYaw = 0; this.dOx = 0; this.dOy = 0; this.dK = 1; this.dPd = 0; this.dF = 0; }
        if(!this.q15Enabled)this.cineEvents(snap, p, snapNow, held, running);   // impl-10
        const dw = { yaw: 0, ox: 0, oy: 0, k: 1, pd: 0, f: 0 }; let cut = false;
        if (dirOn && running && !p.pit && !p.finished && !p.crash && snap.cars.length > 1) {
          if (!held) this.dirS.clock += dt;
          const sel = this.directorPick(snap, T, p);
          if (sel.shot !== 'chase' && sel.o) {
            const Q = DR[sel.shot], bc = M2.geomUtil.bodyToWorld(p.x, p.y, p.th, M2.CAR_BODY.body_center[0], 0), oc = M2.geomUtil.bodyToWorld(sel.o.x, sel.o.y, sel.o.th, M2.CAR_BODY.body_center[0], 0);
            dw.ox = bc[0] + (oc[0] - bc[0]) * Q.mix - tg[0]; dw.oy = bc[1] + (oc[1] - bc[1]) * Q.mix - tg[1]; dw.k = Q.dist_k; dw.pd = Q.pitch_drop_deg * RAD;
            if (sel.shot === 'threat') dw.yaw = Q.yaw_deg * RAD;
            if (sel.shot === 'side') { const l = -(sel.o.x - p.x) * Math.sin(p.th) + (sel.o.y - p.y) * Math.cos(p.th); dw.yaw = (l >= 0 ? 1 : -1) * Q.yaw_deg * RAD; }   // 机位在自己这一侧，对手在画面里侧
          } else if (sel.shot === 'mood' || sel.shot === 'aerial' || sel.shot === 'low') {   // impl-10 电影镜头（没有对象车）
            const Q = DR[sel.shot]; dw.k = Q.k; dw.f = Q.fov || 0; dw.pd = (Q.pitch_drop_deg != null ? Q.pitch_drop_deg : -Q.pitch_raise_deg) * RAD;
            if (sel.shot === 'mood') { const bc = M2.geomUtil.bodyToWorld(p.x, p.y, p.th, M2.CAR_BODY.body_center[0], 0); dw.ox = bc[0] - tg[0]; dw.oy = bc[1] - tg[1]; }
            this.dirS.id = null;
          } else if (sel.shot === 'chase' && this.dirS.id != null) this.dirS.id = null;
          if (this.dirS.cutN !== this.dirS.n) { this.dirS.cutN = this.dirS.n; cut = Math.abs(wrapPi(dw.yaw - this.dYaw)) > DR.cut_deg * RAD; if (cut) this.dirS.cuts += 1; }   // 朝向变化太大：硬切（像转播切机位），不转镜头
        } else if (this.dirS.shot !== 'chase') { this.dirS.shot = 'chase'; this.dirS.id = null; this.dirS.t0 = this.dirS.clock; this.dirS.n += 1; this.dirS.cutN = this.dirS.n; cut = Math.abs(this.dYaw) > DR.cut_deg * RAD; }
        if (!dirOn || snapNow || cut) { this.dYaw = dw.yaw; this.dOx = dw.ox; this.dOy = dw.oy; this.dK = dw.k; this.dPd = dw.pd; this.dF = dw.f; }
        else if (!held) {
          const ar = 1 - Math.exp(-dt / DR.tau_s);
          this.dYaw = wrapPi(this.dYaw + wrapPi(dw.yaw - this.dYaw) * ar); this.dOx += (dw.ox - this.dOx) * ar; this.dOy += (dw.oy - this.dOy) * ar; this.dK += (dw.k - this.dK) * ar; this.dPd += (dw.pd - this.dPd) * ar; this.dF += (dw.f - this.dF) * ar;
        }
        this.directorInfo = { on: dirOn, shot: this.dirS.shot, name: DR.names[this.dirS.shot], id: this.dirS.id, since: this.dirS.clock - this.dirS.t0, switches: this.dirS.n, cuts: this.dirS.cuts };
        // 镜头震动：只平移（注视点与镜头位置一起移动），幅度有上限；暂停 / 倒计时 / 结束时为零
        const K = C3.shake; let sx = 0, sy = 0, amp = 0;
        if (p.contactK != null) { if (!snapNow && this.lastContactK !== undefined && p.contactK !== this.lastContactK) { this.hit = 1; this.trImp = Math.min(1, this.trImp + C3.tremor.hit); } this.lastContactK = p.contactK; }
        if (snapNow) this.hit = 0; else if (!held) this.hit *= Math.exp(-dt / K.contact_tau_s);
        if (this.settings.shake && running) {
          this.shT += dt;
          const vt = p.vTop > 0 ? clamp((p.v / p.vTop - K.speed_from) / (1 - K.speed_from), 0, 1) : 0;
          amp = Math.min(K.max_amp, K.speed_amp * vt + K.grass_amp * clamp((p.out || 0) / 4, 0, 1) * clamp(p.v / 6, 0, 1) + K.slip_amp * clamp(p.slip || 0, 0, 1) + K.contact_amp * this.hit);
          const t = this.shT, F = K.freqs;
          sx = amp * (Math.sin(t * F[0]) + 0.5 * Math.sin(t * F[1] + 1.3)) / 1.5; sy = amp * (Math.sin(t * F[2] + 0.7) + 0.5 * Math.sin(t * F[3] + 2.1)) / 1.5;
        }
        this.shakeNow = { x: sx, y: sy, amp };
        const cyw = Math.cos(this.yaw), syw = Math.sin(this.yaw);   // 画面右 = (sin, −cos)，画面上（地面方向）= (cos, sin)
        // 镜头片段：倒计时（车不动、不需要操作）从近处低角度拉回；冲线后推近。只改这一帧的姿态，不改平滑状态。
        let mDist = 1, mPitch = 0, mYaw = 0; const MM = C3.moments;
        if (snapNow) this.fin = 0; else if (!held) this.fin += ((this.dyn && p.finished ? 1 : 0) - this.fin) * (1 - Math.exp(-dt / MM.finish.tau_s));
        if (this.dyn && !this.q15Enabled) {
          if (snap.countdown != null && snap.countdown > 0) { const e = smooth01(snap.countdown / MM.countdown.full_s); mDist = 1 - (1 - MM.countdown.dist_k) * e; mPitch = MM.countdown.pitch_drop_deg * RAD * e; if (mode !== 'follow') mYaw = MM.countdown.yaw_swing_deg * RAD * e; }
          mDist *= 1 - (1 - MM.finish.dist_k) * this.fin; mPitch += MM.finish.pitch_drop_deg * RAD * this.fin;
        }
        if (snapNow) this.kick = 0; else if (!held) this.kick *= Math.exp(-dt / 0.35);
        this.moment = { dist_k: mDist, pitch_drop: mPitch, yaw: mYaw, kick: this.kick };
        const cn = this.q15Enabled ? {dist:1,pitch:0,fov:0,roll:0,jit:0} : this.cineFx(snap, p, snapNow, held, dt, running);   // impl-10：颤抖 + 电影镜头的附加量
        const pitchF = Math.max(DR.pitch_min_deg * RAD, this.pitchNow - mPitch - this.dPd - cn.pitch);
        const ep = this.q15Enabled ? 0 : this.boostPulse(snap, p, snapNow, held, dt, running);   // impl-12 P4b 电推释放的视野脉冲（只在你自己开时；车手开时恒为 0）
        if (!this.lowOn && !this.vBlend && ep === 0) {   // 策略视角、不在换档、没有脉冲：与 impl-11 逐位相同
          this.pose = makePose(mode, this.tx + this.dOx + syw * sx + cyw * sy, this.ty + this.dOy - cyw * sx + syw * sy, this.yaw + mYaw + this.dYaw, this.dPd !== 0 || cn.pitch !== 0 ? pitchF : this.pitchNow - mPitch, this.dist * mDist * this.dK * cn.dist, this.fov + (this.dyn ? 3 * this.kick : 0) + this.dF + cn.fov);
          this.lowInfo = null;
        } else {
          const A = this.lowOn ? this.lowPose(snap, T, p, snapNow, held, dt, sx, sy, cn, ep)
            : [this.tx + this.dOx + syw * sx + cyw * sy, this.ty + this.dOy - cyw * sx + syw * sy, this.yaw + mYaw + this.dYaw, this.dPd !== 0 || cn.pitch !== 0 ? pitchF : this.pitchNow - mPitch, this.dist * mDist * this.dK * cn.dist, this.fov + (this.dyn ? 3 * this.kick : 0) + this.dF + cn.fov + ep];
          if (!this.lowOn) this.lowInfo = null;
          const B = this.vBlend;   // impl-12 P4b 换档：blend_s 秒内在参数空间里滑过去（注视点、朝向、俯角、距离、视场角）
          if (B) { if (snapNow) this.vBlend = null; else { B.t += dt; if (B.t >= C3.views.blend_s) this.vBlend = null; else { const e = smooth01(B.t / C3.views.blend_s), f = B.from;   // 到点这一帧直接用目标位姿
            A[0] = f.tx + (A[0] - f.tx) * e; A[1] = f.ty + (A[1] - f.ty) * e; A[2] = f.yaw + wrapPi(A[2] - f.yaw) * e; A[3] = f.pitch + (A[3] - f.pitch) * e; A[4] = f.dist + (A[4] - f.dist) * e; A[5] = f.fov + (A[5] - f.fov) * e; } } }
          this.pose = makePose(mode, A[0], A[1], A[2], A[3], A[4], A[5]);
        }
        this.pose.shake = this.lowOn ? { x: this.shakeNow.x * C3.views.shake_k, y: this.shakeNow.y * C3.views.shake_k, amp: this.shakeNow.amp * C3.views.shake_k } : this.shakeNow; this.pose.roll = cn.roll; this.pose.jit = cn.jit;
      }
      this.epoch = snap.camEpoch; this.runKey = runKey;
      // Q14: a short actual two-car centred push, shared by HUD projection and renderers.
      // Never modify the camera smoothing state or either physical car.
      const qv = M2.q14Visual, qe = qv ? qv.cameraEffect(snap) : null;
      this.q14Camera = qe; this.q14Center = null;this.q15Camera=null;
      if (qe) {
        const P = this.pose, k = qe.k, tx = P.tx + (qe.tx - P.tx) * k, ty = P.ty + (qe.ty - P.ty) * k;
        let Q = qe.q15 ? makePose(P.mode,tx,ty,P.yaw+wrapPi(qe.yaw-P.yaw)*k,P.pitch+(qe.pitch-P.pitch)*k,P.dist+(qe.dist-P.dist)*k,P.fov_v_deg+(qe.fov-P.fov_v_deg)*k) : makePose(P.mode, tx, ty, P.yaw, P.pitch, P.dist * qe.push, P.fov_v_deg);
        if(qe.q15&&qv.constrainCamera)Q=qv.constrainCamera(Q,T,qe);
        if(qe.q15){this.q15Camera=Object.assign({},qe,{pose:{px:Q.px,py:Q.py,pz:Q.pz,tx:Q.tx,ty:Q.ty,dist:Q.dist,pitch:Q.pitch,yaw:Q.yaw}});this.directorInfo={on:!!qe.cinematic,shot:qe.cinematic?'q15_side':'chase',name:qe.cinematic?'高光 · 深入侧追':'防守双车',id:qe.subjectId,source:qe.source,cuts:0};}
        Q.roll = (P.roll || 0) + (this.settings.shake !== false ? qe.roll || 0 : 0); Q.jit = P.jit || 0; Q.shake = P.shake;
        this.pose = Q;
        this.q14Center = { x: this.cx + (qe.tx - this.cx) * k, y: this.cy + (qe.ty - this.cy) * k, scale: qe.q15 ? Math.min(1,22/Math.max(22,qe.dist)) : 1 / qe.push };
      }
      if(this.q15Enabled&&qv&&qv.recordCamera)qv.recordCamera(this.pose);
    }
    project(x, y, z) { return project(this.pose, x, y, z); }
    groundAt(nx, ny) { return groundAt(this.pose, nx, ny); }
    toScreen(x, y) { const q = this.q14Center, ppu = this.ppu * (q ? q.scale : 1); return [CC.logical_w / 2 + ppu * (x - (q ? q.x : this.cx)), CC.logical_h / 2 + this.cyOffPx - ppu * SIN_E * (y - (q ? q.y : this.cy))]; }
    heightPx(h) { return this.ppu * COS_E * h; }

    /* 稳态下（车以速度 v 匀速直行、镜头已跟上），车身中心沿车头方向到画面边缘的地面距离（单位）与秒数。
     * 四个方向 = 车头朝画面 上/下/左/右。chase 模式下车头总朝上，只有 up 有意义（四项相同）。
     * 只是几何换算（视锥投到地面），不考虑 HUD 遮挡，也不代表“看得清”。固定全景返回 null。 */
    visibleAhead(v) {
      const mode = this.settings.mode;
      if (mode === 'overview') return null;
      const yaw0 = this.yawFixed, out = { v, mode, zoom: this.settings.zoom, lookahead: this.settings.lookahead, dynamic: !!this.settings.dynamic, dist: this.distFor(v), fov_v_deg: this.fovFor(v, 0), pitch_deg: this.pitchFor(v) / RAD };
      const edge = rel => {   // rel：车头相对画面上方的角度（逆时针为正，即朝画面左）
        const th = mode === 'chase' ? yaw0 : yaw0 + rel;   // chase：镜头朝向 = 车头方向
        const la = this.lookaheadFor(v, th, yaw0), c = Math.cos(th), s = Math.sin(th);
        const pose = makePose(mode, la * c, la * s, yaw0, this.pitchFor(v), this.distFor(v), this.fovFor(v, 0));
        let lo = 0, hi = 0.5;
        while (hi < 4000 && project(pose, hi * c, hi * s, 0).inside) { lo = hi; hi *= 1.5; }
        for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (project(pose, mid * c, mid * s, 0).inside) lo = mid; else hi = mid; }
        return { units: lo, la };
      };
      const dirs = { up: 0, left: Math.PI / 2, down: Math.PI, right: -Math.PI / 2 };
      for (const k in dirs) { const e = edge(dirs[k]); out[k + '_units'] = e.units; out[k + '_s'] = v > 0 ? e.units / v : null; out[k + '_lookahead_units'] = e.la; }
      // 最差方向：每 15° 一个车头方向（斜向朝向下，沿坐标轴的直道在画面里是斜的，所以不能只看上下左右）
      let worst = Infinity, worstDeg = 0;
      const lim = mode === 'track' ? C3.track.heading_window_deg : 180;   // 赛道朝向：只统计车头偏离画面上方 ±window 以内（沿赛道行驶时的范围；实际分布见测试里的日志统计）
      for (let d = -lim; d < 180 && d <= (mode === 'track' ? lim : 179); d += 15) { const e = edge(d * RAD); if (e.units < worst) { worst = e.units; worstDeg = d; } }
      out.heading_window_deg = lim;
      out.worst_units = worst; out.worst_s = v > 0 ? worst / v : null; out.worst_rel_deg = mode === 'chase' ? 0 : worstDeg;
      out.worst_dir = mode === 'chase' ? 'up' : (Math.abs(worstDeg) <= 45 ? 'up' : (Math.abs(worstDeg) >= 135 ? 'down' : (worstDeg > 0 ? 'left' : 'right')));
      // 旧字段名（日志使用）
      out.horizontal_units = Math.min(out.left_units, out.right_units); out.vertical_units = Math.min(out.up_units, out.down_units);
      out.horizontal_s = v > 0 ? out.horizontal_units / v : null; out.vertical_s = v > 0 ? out.vertical_units / v : null;
      return out;
    }
    describe() {
      const z = this.zoomLevel(), m = this.settings.mode, ov = m === 'overview', L = this.settings.dynamic ? C3.dynamic : C3;
      const out = { mode: m, zoom: this.settings.zoom, lookahead: this.settings.lookahead, dynamic: !!this.settings.dynamic, shake: !!this.settings.shake, projection: 'perspective',
               fov_v_deg: ov ? C3.fov_v_deg : this.fov, pitch_deg: ov ? C3.overview.pitch_deg : this.pitchNow / RAD,
               fov_range_deg: ov ? null : [this.fovFor(0, 0), this.fovFor(C3.speed_ref, 1)], pitch_range_deg: ov ? null : [this.pitchFor(0) / RAD, this.pitchFor(C3.speed_ref) / RAD],
               accel_shift_range: this.dyn ? [-C3.dynamic.accel_back_max, C3.dynamic.accel_fwd_max] : [0, 0], shake_max_amp: this.settings.shake && !ov ? C3.shake.max_amp : 0, yaw_deg: this.yaw / RAD, yaw_fixed_deg: this.yawFixed / RAD, yaw_follows_car: m === 'chase', yaw_follows_track: m === 'track', track_yaw: m === 'track' ? C3.track : null, moments: this.dyn, roll_deg: this.pose && !ov ? (this.pose.roll || 0) / RAD : 0, roll_max_deg: this.settings.shake && this.settings.tremor && !ov ? C3.tremor.roll_deg : 0, cine: !!this.settings.cine && this.dyn, tremor: !!(this.settings.shake && this.settings.tremor) && !ov,
               dist: this.dist, dist_range: ov ? null : [z.dist0, z.dist1], speed_ref: C3.speed_ref,
               lookahead_time_s: L.lookahead_time_s, lookahead_max_units: L.lookahead_max_units, lookahead_dir_scale: L.lookahead_dir_scale,
               smooth_tau_s: C3.smooth_tau_s, dist_tau_s: C3.dist_tau_s, chase_yaw_tau_s: C3.chase_yaw_tau_s, chase_yaw_rate_max_deg_s: C3.chase_yaw_rate_max_deg_s,
               fallback2d: { ppu: this.ppu, elevation_deg: CC.elevation_deg, lookahead_max_units: CC.follow.lookahead_max_units, smooth_tau_s: CC.follow.smooth_tau_s } };
      if (this.cam12On != null) out.cam12 = this.cam12On ? { on: true, consts: CAM12 } : { on: false, why: this.cam12 === 'old' ? 'url_cam12_old' : 'not_r12_spine' };   // EXP-05（只在 R12 脊线镜头跑过之后出现）
      if (this.view !== 'base') out.view = { id: this.view, name: C3.views.names[this.view], on: this.lowOn, params: this.vq(), tuned: Object.assign({}, this.vtune[this.view] || {}) };   // impl-12 P4b（策略视角时不加这个字段：与 impl-11 相同）
      return out;
    }
  }

  M2.Camera = Camera;
  M2.camConst = { SIN_E, COS_E, overviewView, DEFAULT_SETTINGS };
  M2.cam3d = { makePose, project, groundAt, overviewPose, trackPoints, wrapPi };
})(typeof globalThis !== 'undefined' ? globalThis : this);
