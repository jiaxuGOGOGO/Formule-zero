/* M2 浏览器包装层：页面流程（标题 → 模式 → 车库 → 驾驶 → 结果）、键盘/鼠标菜单、帧循环、HUD、日志导出。
 * 模拟/输入/渲染分离：
 *   输入：浏览器事件 → 换算 t_req → Run.handle（核心决定生效 tick 与是否接受）；
 *   模拟：帧循环只调用 run.advanceTo(gridFloor(t_req(now)))（只推进到网格点），固定步长；
 *   渲染：只读 run.snapshot()，镜头只影响画面。
 * 时间映射 [继承 M1]：t_req = (事件 timeStamp − off)/1000；off 在每次 Run 开始和每次离开暂停时重设，暂停期间墙钟不进入模拟时间。
 */
(function () {
  'use strict';
  const M2 = window.M2, CC = M2.CAMERA, H = M2.TIME.h_s;
  const $ = id => document.getElementById(id);
  const canvas = $('c'), canvas2d = $('c2d'), stage = $('stage');
  const qs = new URLSearchParams(location.search);
  const REGRESS_MODE = /[?&]regress=1/.test(location.search);
  const R5_VARIANT = (() => {
    const qv = (qs.get('r5') || '').toUpperCase();
    if (qv === 'A' || qv === 'B') return qv;
    if (qv === 'R4' || qv === 'OFF') return null;
    const gv = typeof window.M2_R5_VARIANT === 'string' ? window.M2_R5_VARIANT.toUpperCase() : '';
    return (gv === 'A' || gv === 'B') ? gv : null;
  })();
  const R5_GRADE_NEUTRAL = qs.get('r5_grade') !== 'legacy';
  // Q18 R6（只叠在方案 B 上）：?r6=p0 | p1 | p2a 逐档累加；?r6=off 回到 R5 基线。页面缺省档位由构建注入 window.M2_R6_MODE（R5 基线页不注入 = 关）。
  const R6_MODE = (() => {
    if (R5_VARIANT !== 'B') return null;
    const ok = v => (v === 'p0' || v === 'p1' || v === 'p2a') ? v : null;
    const qv = (qs.get('r6') || '').toLowerCase();
    if (qv === 'off' || qv === 'r5' || qv === '0') return null;
    return ok(qv) || ok(typeof window.M2_R6_MODE === 'string' ? window.M2_R6_MODE.toLowerCase() : '');
  })();
  // Q18 R7（只叠在 R6 p2a 上）：?r7=p0 | p1 | p2 | full 逐档累加；缺省或 ?r7=off = 关（不写 spec.q18_r7，行为与 R6 p2a 相同）。构建不注入缺省档。
  const R7_MODE = (() => {
    if (R6_MODE !== 'p2a') return null;
    const qv = (qs.get('r7') || '').toLowerCase();
    if (qv === 'off' || qv === 'r6' || qv === '0') return null;
    return (qv === 'p0' || qv === 'p1' || qv === 'p2') ? qv : 'full';   // Q18 R8：无参数 = 最新完整版；只有 ?r7=off 回到 R6
  })();
  // Q18 R8（叠在 R7 full 上）：缺省开。?r7=off = R6；?r7=p0|p1|p2 = R7 旧档；?r7=r7full = R7 full 旧逻辑（对照用）。
  const R8_ON = R7_MODE === 'full' && (qs.get('r7') || '').toLowerCase() !== 'r7full';
  // Q18 R9 (on top of R8): default on. ?r9=off = R8.5 (comparison); ?r7=off still = R6 baseline.
  const R9_ON = R8_ON && (qs.get('r9') || '').toLowerCase() !== 'off';
  const R10_ON = R9_ON && (qs.get('r10') || '').toLowerCase() !== 'off';   // Q18 R10: ?r10=off -> R9.5
  const R11_ON = R10_ON && (qs.get('r11') || '').toLowerCase() !== 'off';   // Q18 R11: ?r11=off -> R10 (loopB)
  const R12_ON = R11_ON && (qs.get('r12') || '').toLowerCase() !== 'off';   // Q18 R12: ?r12=off -> R11
  const E12_CANCEL = R12_ON && (qs.get('e12') || '').toLowerCase() === 'cancel';   // Q18 R12.2: ?e12=cancel -> R12.1 E (second tap ends the pulse); default: a tap during the pulse is ignored
  const LOCK12_OLD = R12_ON && (qs.get('lock12') || '').toLowerCase() === 'old';
  // R13 named switches (defaults = new behaviour; the old value of each is one URL param away; all four are written into spec -> log):
  //   ?ped13=auto   -> 5dc5 pedals (release W = 0.86 cruise / auto brake / follow / fast-corner guard)   default coast
  //   ?rescue13=off -> no rescue brake                                                                     default on (only with ped13=coast)
  //   ?ol13=old     -> 5dc5 understeer numbers (scrub 20, instant steer cut)                              default soft (scrub 7, 0.15 s ramp)
  //   ?cmp13=off    -> no micro-sector timing / best lap / delta / ghost (presentation only)              default on
  const R13Q = k => (qs.get(k) || '').toLowerCase();
  const PED13 = R12_ON ? (R13Q('ped13') === 'auto' ? 'auto' : 'coast') : null, RESCUE13 = R12_ON ? (R13Q('rescue13') === 'off' ? 'off' : 'on') : null,
    OL13 = R12_ON ? (R13Q('ol13') === 'old' ? 'old' : 'soft') : null, CMP13 = R12_ON ? (R13Q('cmp13') === 'off' ? 'off' : 'on') : null;   // EXP-07A: ?lock12=old -> 6857 lock-up (1.5 s forced brake) + old screech cue; default = progressive understeer + early risk cue
  M2.PROX12 = R12_ON && (qs.get('prox12') || '').toLowerCase() !== 'off';   // EXP-09: rear-end cue (presentation only, never in the spec / log; page-level flag, kept across restarts); ?prox12=off -> off
  M2.CAR3D_ON = R12_ON;   // Q18 R12: F1 2026 car model (presentation only; ?r12=off / ?r11=off / ?r7=off keep the original box car)
  M2.ARC_MODE = R12_ON ? (qs.get('arc') || '').toLowerCase() || null : null;   // ?arc=parts → 枢轴指示器; ?arc=off → 不建 ARC 件; null → 默认建件不显示指示器
  // Q18 R11 track: default loopGP under R11; ?track=loopB|loopGP explicit; ?r7=off / ?r11=off always loopB
  const TRACK_Q = (qs.get('track') || '').trim(), GP12 = R12_ON && M2.Q18R12 ? M2.Q18R12.gpTracks : [],
    TRACK11 = R11_ON ? (TRACK_Q === 'loopB' ? 'loopB' : TRACK_Q === 'loopGP' ? 'loopGP' : GP12.includes(TRACK_Q) ? TRACK_Q : (R12_ON && M2.Q18R12 ? M2.Q18R12.defaultTrack : 'loopGP')) : 'loopB';   // Q18 R12: ?track=gpSpielberg|gpMonza|gpSilverstone|gpInterlagos|loopGP|loopB
  let trackPick = TRACK11;   // Q18 R12: circuit chosen on the title screen (starts at the ?track= / default circuit)
  const PICK12 = R12_ON && M2.Q18R12 ? M2.Q18R12.gpTracks.concat(['loopGP']) : [];
  // Q18 DIAG-04（只在地址栏显式给出时生效；缺省 = 与 54485 完全相同）：
  //   ?laps=1..7  短场景：完整 R12 大奖赛规则不变（spec.laps 仍是 8，R11/R12 全部开着），只把冲线判定提前到第 N 圈（spec.q18_diag_laps，写进日志，回放一致）
  //   ?diag_fault=end|log|frame|sim  故障注入，只用于验证诊断浮层与救援导出；正式地址不带它就永远不会触发
  const Q18F = M2.q18Flags.resolve(k => qs.get(k));   // Q18 四订单开关（?q18.0.frames=0 关单项；?q18=off 全关 = 基线）
  const q18Motion = new WeakMap();
  let q18Paints = 0;
  function q18MotionOf(run) {
    let f = q18Motion.get(run);
    if (!f) {
      f = { frameK: run.k, alpha: 0, droppedMs: 0, drops: [], prev: null, cur: null, maxPaints: 0 };
      q18Motion.set(run, f);
      if (Q18F['q18.1.interp']) {
        f.cur = M2.q18Frame.poses(run);
        run.q18PoseObserver = () => { f.prev = f.cur; f.cur = M2.q18Frame.poses(run); };
      }
    }
    return f;
  }
  function q18Advance(run, target, now) {
    const f = q18MotionOf(run);
    if (Q18F['q18.1.clamp']) {
      const b = M2.q18Frame.budget(run.t, target, H, 4 - (run.k - f.frameK), lastFrame == null ? 0 : now - lastFrame);
      if (b.dropped > 0) {
        const p = run.player(), prim = run.T.primAt(run.T.norm(p.s));
        f.droppedMs += b.dropped * 1000;
        f.drops.push({ k: run.k, lap: run.lapOf(p), segment: prim && prim.id, s: p.s, ms: b.dropped * 1000 });
        if (run.spec.q14 && M2.q14Clock) M2.q14Clock.discard(run, b.dropped);
        else off += b.dropped * 1000;
      }
      target = b.target;
    }
    if (run.spec.q16 === true) advanceQ16(run, target, now);
    else run.advanceTo(run.gridFloor(target));
    f.alpha = Math.max(0, Math.min(1, (target - run.t) / H));
  }
  function q18MotionOut(run) {
    const f = run && q18Motion.get(run);
    return f ? { droppedMs: f.droppedMs, simulation_ticks: run.k, dropped_pct: run.k ? 100 * f.droppedMs / (run.k * H * 1000) : 0, drops: f.drops.slice(), max_renders_per_raf: f.maxPaints } : null;
  }
  const DIAG_LAPS = (() => { const v = qs.get('laps'); return R12_ON && v != null && /^[1-7]$/.test(v) ? +v : null; })();
  const DIAG_FAULT = (() => { const v = (qs.get('diag_fault') || '').toLowerCase(); return ['end', 'log', 'frame', 'sim'].includes(v) ? v : null; })();
  const q13Fields = ['standard','rivals','counter'], q13FieldNames = {standard:'标准阵容',rivals:'强敌对决',counter:'六车强敌约战 · 固定场景 31'};
  let q13Field = q13Fields.includes(qs.get('field')) ? qs.get('field') : 'standard';
  const toggleQ13Field = (d=1) => { q13Field = q13Fields[(q13Fields.indexOf(q13Field)+d+3)%3]; render(); };
  const C3 = M2.CAMERA3D, R3 = M2.render3d, UI = M2.ui;
  // 画面设置（只影响显示）。三维不可用时退回二维后备渲染器（render2d），游戏仍可玩。
  /* effects：行驶特效档位 style（风格化，默认）/ simple（简洁）/ off；hud：focus（精简，默认）/ full（完整）；ghost：自由练习里显示对照圈的幽灵车。 */
  const VIEW_DEFAULT = Object.freeze({ quality: 'high', effects: 'style', hud: 'focus', ghost: true });
  const FX_NAME = { style: '风格化（默认）', simple: '简洁', off: '关' }, HUD_NAME = { focus: '精简（默认）', full: '完整' };
  const view = Object.assign({}, VIEW_DEFAULT);
  // L2 独立显示状态：不放 S/spec，不调用 viewChange/Run.handle，不记录比赛输入。
  const l2View = { wake_viz: false, wind_hud: false };
  const q8Hud = M2.compactHudQ8; // independent presentation state; never copied into spec/view log
  let q8Run = null;
  const use3d = R3.init(canvas, { disable: qs.get('no3d') === '1', quality: view.quality });
  const ctx = use3d ? null : canvas2d.getContext('2d');
  const RENDERER = use3d ? 'webgl' : '2d_fallback';
  if (!use3d) {
    canvas.style.display = 'none'; canvas2d.style.display = 'block'; $('labels').style.display = 'none';
    $('notice').style.display = 'block';
    $('notice').textContent = '未能启用三维画面（' + (R3.reason === 'disabled_by_flag' ? '已用 ?no3d=1 关闭' : 'WebGL 不可用') + '）：正在使用二维后备画面，玩法与操控不变';
  }
  const PREVENT = { ArrowLeft: 1, ArrowRight: 1, ArrowUp: 1, ArrowDown: 1, Space: 1, Tab: 1, F2: 1, F8: 1, F9: 1, F10: 1 };
  const ACTIVE = { READY: 1, COUNTDOWN: 1, RUNNING: 1 };

  // ---------------- 会话状态 ----------------
  const wallStartIso = new Date().toISOString();
  const sessionId = wallStartIso.replace(/[-:.TZ]/g, '').slice(2, 14);
  const S = {
    screen: 'title', prevScreen: null, focus: {}, mode: 'practice', practiceTrack: (M2.PRACTICE && M2.tracks[M2.PRACTICE.default_track]) ? M2.PRACTICE.default_track : Object.keys(M2.tracks)[0],
    parts: Object.assign({}, M2.DEFAULT_PARTS), presetIdx: 0, run: null, runSeq: 0, runs: [], results: [], best: {},
    refLaps: {}, raceFormat: null, event: null, evRes: {}, wear0: 0, found: {}, resultTab: 'overview', pauseSub: null, capture: null, preview: null, raceTrack: null, aiLevel: null, binds: null, diag: qs.get('diag') === '1', ended: false, lastExport: null, sessionEvents: [],
    // impl-7：比赛设置（短赛与赛事挑战共用）——赛道事故、并排保护。impl-8：去掉“车队工程师”（开车时没空看提示），strategy 固定 manual；
    //   加入驾驶方式 pilot（self 自己开 / driver 招募的车手开，比赛中按 C 随时切换）与车手 driver
    incidents: 'normal', strategy: 'manual', assistSide: true, pilot: 'self', driver: (M2.DRIVERS && M2.DRIVERS[0] ? M2.DRIVERS[0].id : null),
    // impl-9：驾驶辅助（速度感应转向 steerAssist、走线辅助 rlOn）、缠斗规则 battle、天气 weather、发车用胎 startTyre、离地高度 ride；
    //   seedNext = 下一场的随机种子（先抽好：车库里看到的天气预报就是这一场真实的天气）
    steerAssist: true, rlOn: true, battle: true, weather: 'dry', startTyre: 'auto', ride: 'mid', wind_physics: false, seedNext: null,
    // impl-10：操控辅助（护航 escort / 稳车 save / 记功 cue）。界面默认开；引擎缺省关（所以 impl-9 及以前的日志回放不变）
    assistEscort: true, assistSave: true, assistCue: true,
    // impl-11 P3：踏板渐变 pedalOn、出弯牵引辅助 assistTraction。界面默认开；引擎缺省关（所以 impl-10 的日志回放不变）
    pedalOn: true, assistTraction: true,
    // impl-11 P4：比赛性格 rulesStyle（null = 按比赛形式的缺省：冲刺赛经典、策略赛电能博弈）与发车位 startPos（缺省 last = 末位，与引擎缺省相同）
    rulesStyle: null, startPos: 'last',
    // impl-12：三条线 lines（短赛；界面默认开，引擎缺省关，所以 impl-11 的日志回放不变）；调试透视 lens（只是显示，缺省关，F4 开关）
    // impl-12 P2：攻防猜拳 duel（短赛；要求三条线开；界面默认开，引擎缺省关）
    lines: true, lens: false, duel: true,
    // impl-12 P3：雨按区下 wxz（有天气的闭环赛道；界面默认开，引擎缺省关）
    wxz: true,
    // impl-12 P4：进站性格 pitStyle、维修位 pitBoxes（短赛、有维修道的闭环赛道）、车手档案 profile（要求攻防猜拳）。界面默认开；引擎缺省关（所以 P3 的日志回放不变）
    pitStyle: true, pitBoxes: true, profile: true,
    // impl-13 P1：轮胎按 12 圈重调 tyre13、正赛必须进站 pitMand（界面默认开；引擎缺省关，所以 impl-12 的日志回放不变）
    tyre13: true, pitMand: true,
    // impl-13 P2：雨先小后大 wxRamp、雨前大字预警 wxTell（有天气的比赛 / 练习；界面默认开；引擎缺省关，所以 impl-12 的日志回放不变）
    wxRamp: true, wxTell: true,
    // impl-13 P3：公平骰子 fairRng（比赛中的签按“哪两辆车、第几圈、哪个弯”取数，不因别处多抽一次而错位；规则与概率不变）。界面默认开；引擎缺省关
    fairRng: true,
    // impl-13 P3：预约进站 pitCond（干胎时按一次半雨键 = 雨到就进）、雨天预案 rainPlan（手动 / 抢先 / 稳妥 / 硬撑；缺省手动）。界面默认开预约；引擎缺省关
    pitCond: true, rainPlan: 'manual',
    // impl-13 P3 D4：车手报信息与请示 strat13（车手开时报路面 / 轮胎感觉，请示“这圈进站换半雨？”，Z / X 回答）。界面默认开；引擎缺省关
    strat13: true, mgrAdvice: true, radio_profile_q8: false,
    // impl-13 P3 D2 极致游戏性 punch13（进攻过热 / 保胎尾流冷却 / 新胎打旧胎 / 车手差距压缩 / 高光战机请示；要求轮胎新调）。界面默认开；引擎缺省关
    punch13: true,
  // impl-13 P4 D3 明确反馈 fb13（指令弹字写预计得失 / 每圈过线对照“同一场你一个键都不按”的影子比赛 / 结果页拆名次；只在车手开时出现；要求 strat13 + punch13）。界面默认开；引擎缺省关
  fb13: true,
  // impl-13 P4 影子车：赛道上画“你一个键都不按”的那场里你的车（淡青色半透明，只是显示）。缺省关；要先开明确反馈；下一场起生效
  fbGhost: false,
    // impl-14：两个独立 opt-in。UI 常规 12 圈干地默认开；不适用或关着不写键，旧 spec / 日志继续走旧路径。
    tyreAge14: true, axleU7: true,
    pit_guard15: true, axle_cycle15: true, axle_care15: true,
  };
  const cam = new M2.Camera();
  cam.cam12 = (qs.get('cam12') || '').toLowerCase() === 'old' ? 'old' : 'new';   // EXP-05：?cam12=old = dc37 旧 42° 镜头（同包对比）；只影响 R12 赛道镜头画面
  const tone = new M2.SpeedTone();
  let off = performance.now(), seq = 0, lastFrame = null, gapDetectWall = -Infinity, flashUntil = -Infinity, curViews = null;
  let fwSeen = null;   // impl-12 P4 底线提醒：上一次响提示音时的“run_id|条件”（变了才响一声）
  let rlCache = null;   // impl-9 走线辅助：{ L, at, key }（每秒按你的车、磨损和积水重算一次；只是显示）
  const frameStats = { n: 0, max_gap_ms: 0, gaps_over_50ms: 0, long_frames: 0 };
  const sev = (type, data) => S.sessionEvents.push(Object.assign({ wall_ms: Math.round(performance.now()), type }, data || {}));

  // ---------------- 按键绑定（只在包装层把物理键换成逻辑键；模拟核心始终只认逻辑键，输入语义不变） ----------------
  const BIND_ACTIONS = [['ArrowLeft', '左转（相对车身）'], ['ArrowRight', '右转（相对车身）'], ['KeyW', '推进'], ['KeyS', '制动'], ['KeyT', '回到道路'], ['KeyR', '重来'], ['KeyP', '进站请求（循环：软 → 中 → 硬 → 取消）'], ['ShiftLeft', '电推（按住释放；装了电池时）'],
                        ['KeyC', '接管 / 交给车手（短赛）'], ['Digit1', '进站换软胎（再按取消）'], ['Digit2', '进站换中性胎（再按取消）'], ['Digit3', '进站换硬胎（再按取消）'], ['Digit0', '取消进站'], ['ArrowUp', '车手节奏 进攻一档'], ['ArrowDown', '车手节奏 保守一档'],
                        ['KeyE', '超车能量 / 冲刺（车手开时 = 现在就用）'], ['KeyQ', '死守指令（车手开；缠斗规则或电能博弈）'], ['Digit4', '进站换半雨胎（有天气时）'], ['Digit5', '进站换全雨胎（有天气时）'], ['Digit6', '雨天预案（循环：手动 → 抢先 → 稳妥 → 硬撑；预约进站开时）'],
                        ['KeyF', '车手战术（电能博弈；车手开）'], ['KeyZ', '回答车手无线电：第一项'], ['KeyX', '回答车手无线电：第二项'], ['KeyG', '胎龄保底：强制豁免 / 恢复（仅进站保底1.5生效时）'], ['KeyJ', 'Q17 手动开启进攻（空格同效）；窗口内 A/D 选线']];   // impl-11 P2
  const BIND_DEFAULT = Object.freeze(Object.fromEntries(BIND_ACTIONS.map(a => [a[0], a[0]])));
  const BIND_FORBIDDEN = /^(Escape|Space|Enter|NumpadEnter|Tab|F\d+|Meta.*|ContextMenu|PrintScreen)$/;
  // 8 bindable actions for the settings UI (the rest keep their defaults, not shown in UI)
  const BIND_UI = ['KeyW', 'KeyS', 'ArrowLeft', 'ArrowRight', 'KeyC', 'KeyE', 'KeyF'];
  const BIND_UI_NAMES = { KeyW: '油门', KeyS: '刹车', ArrowLeft: '左', ArrowRight: '右', KeyC: '模式切换（A/B）', KeyE: '爆发', KeyF: '视角' };
  const BIND_LS_KEY = 'q18_keybinds_v1';
  // Load saved binds from localStorage
  S.binds = Object.assign({}, BIND_DEFAULT);
  try {
    const saved = localStorage.getItem(BIND_LS_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object' && parsed._v === 1) {
        for (const k of Object.keys(BIND_DEFAULT)) if (typeof parsed[k] === 'string') S.binds[k] = parsed[k];
      } else { localStorage.removeItem(BIND_LS_KEY); console.warn('Keybinds: corrupt data, reset to defaults'); }
    }
  } catch (e) { console.warn('Keybinds: load error, using defaults'); }
  function logicalOf(code) {
    for (const k in S.binds) if (S.binds[k] === code) return k;
    return (code in BIND_DEFAULT) ? 'Unbound:' + code : code;   // 默认键位被改走后，原物理键不再驾驶
  }
  const KEY_GLYPH = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
  // 修饰键（impl-6 电推默认左 Shift）：ShiftLeft → “左 Shift”，不显示内部代码名
  const codeName = c => KEY_GLYPH[c] || c.replace(/^(Shift|Control|Alt|Meta)(Left|Right)$/, (m, k, s) => (s === 'Left' ? '左 ' : '右 ') + ({ Control: 'Ctrl', Meta: 'Win' }[k] || k)).replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, '小键盘 ');
  const kn = logical => '<kbd>' + codeName(S.binds[logical]) + '</kbd>';
  const bindsChanged = () => BIND_ACTIONS.some(a => S.binds[a[0]] !== a[0]);
  function setBind(logical, code) {
    const other = Object.keys(S.binds).find(k => S.binds[k] === code);
    if (other && other !== logical) S.binds[other] = S.binds[logical];   // 冲突时交换，保证一键一用
    S.binds[logical] = code; sev('bind', { binds: Object.assign({}, S.binds) });
    try { localStorage.setItem(BIND_LS_KEY, JSON.stringify(Object.assign({ _v: 1 }, S.binds))); } catch (e) {}
  }

  const MODE_NAME = { practice: '自由练习', race: '短赛', event: '赛事挑战', diag: 'M1 诊断' };
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v)) ? v : d;
  const pc = v => Math.round(v * 100) + '%';
  // UI is remaining condition. The replay/log contract is still raw wear, increasing from 0 to 1.
  const remPct = w => Math.round(100 * (1 - Math.max(0, Math.min(1, w))));
  const tyreRead = w => '胎况剩余 ' + remPct(w) + '%';
  const radioText = t => String(t).replace(/(?:的胎已磨|的胎磨了|胎已磨|胎磨了)\s*(\d+)%/g, (_, n) => '胎况剩余 ' + (100 - Number(n)) + '%').replace(/胎(多|少)磨约 (\d+)%/g, '胎况$1消耗约 $2 个百分点');
  const partCat = cat => M2.PARTS.find(x => x.cat === cat);
  // 只读快照 / 摘要中的已提供字段；缺字段不推算，不把法定圈龄当成胎况百分比。
  const rule14Bits = (c, detail) => {
    if (!c) return []; const out = [], a = c.age14, x = c.axle7;
    if (a && Number.isFinite(a.left)) out.push('法定剩余 ' + Math.max(0, a.left).toFixed(1) + ' 圈' + (a.left <= 0 ? '（到限）' : '') +
      (detail && Number.isFinite(a.age) && Number.isFinite(a.cap) ? '（圈龄 ' + a.age.toFixed(1) + ' / 上限 ' + a.cap.toFixed(1) + '）' : ''));
    if (x) {
      const broken = [x.frontBroken ? '前轴破绽' : '', x.rearBroken ? '后轴破绽' : ''].filter(Boolean);
      if (broken.length) out.push(broken.join(' / '));
      else if (typeof x.frontBroken === 'boolean' && typeof x.rearBroken === 'boolean') out.push('前后无破绽');
      if (detail && Number.isFinite(x.front) && Number.isFinite(x.rear)) out.push('前轴 ' + x.front.toFixed(2) + ' / 后轴 ' + x.rear.toFixed(2));
    }
    return out;
  };
  const rule14Html = (c, detail, split) => { const bits = rule14Bits(c, detail); if (!bits.length) return '';
    const warn = !!((c.age14 && c.age14.left <= 0) || (c.axle7 && (c.axle7.frontBroken || c.axle7.rearBroken)));
    return '<span class="' + (warn ? 'warnc' : 'sub') + '" title="' + UI.esc(rule14Bits(c, true).join(' · ')) + '">' + bits.map(UI.esc).join(split ? '<br>' : ' · ') + '</span>'; };
  const rule14SummaryCar = (s, id) => {
    const c = Object.assign({}, (s.cars || []).find(x => x.id === id) || {});
    for (const k of ['age14', 'axle7']) { const m = s[k]; if (m && Array.isArray(m.cars)) { const q = m.cars.find(x => x.id === id); if (q) c[k] = q; } }
    return c;
  };
  const partName = (cat, id) => { const c = partCat(cat), o = c && c.options.find(x => x.id === id); return o ? o.name : id; };
  const partId = (parts, cat) => (parts && parts[cat] != null ? parts[cat] : M2.DEFAULT_PARTS[cat]);
  const cfgText = parts => M2.PARTS.map(c => c.name + ' ' + partName(c.cat, partId(parts, c.cat))).join(' · ');
  const M0_TEXT = '固定 M1 车辆（不接受改装）';
  const fmtT = UI.fmtT;
  const CAM_NAME = { track: '赛道朝向', follow: '固定朝向', chase: '随车转向', overview: '固定全景' };
  const camText = () => cam.settings.mode === 'overview' ? '固定全景' : (CAM_NAME[cam.settings.mode] + ' · 视距' + cam.zoomLevel().name + (cam.settings.lookahead ? ' · 前视开' : ' · 前视关'));
  const QUAL_NAME = { high: '高', mid: '中', low: '低' };
  /* 玩家车自身的极速（核心给的 vTop：G1 = 无尾流极速，M0 = v_max） */
  const playerTop = run => num(run.cars[0] && run.cars[0].vTop, null) || run.cfg.params.v_max || 1;
  // 赛道与对手强度（全部从数据读）
  const raceTracks = () => { if (PICK12.length) return PICK12.slice(); const r = M2.RACE || {}; const l = (Array.isArray(r.tracks) ? r.tracks : [r.track]).filter(t => M2.tracks[t] && M2.tracks[t].closed && M2.GRID[t]); return l.length ? l : Object.keys(M2.tracks).filter(t => M2.tracks[t].closed && M2.GRID[t]); };
  const raceTrack = () => { const l = raceTracks(); if (PICK12.length) return l.includes(trackPick) ? trackPick : l[0]; return S.raceTrack && l.includes(S.raceTrack) ? S.raceTrack : (l.includes(M2.RACE.track) ? M2.RACE.track : l[0]); };
  const raceFormats0 = () => (Array.isArray(M2.RACE.formats) && M2.RACE.formats.length ? M2.RACE.formats : [{ id: 'default', name: M2.RACE.laps + ' 圈', laps: M2.RACE.laps, note: '' }]);
  // impl-13：界面多一个“正赛 12 圈”（M2.RACE13 是叠加层，不在回放规则摘要里）；界面缺省赛制也改成它
  const raceFormats = () => PICK12.length ? [{ id: 'gp12', name: '2026 大奖赛', laps: M2.Q18R11.laps, note: M2.Q18R11.laps + ' 圈，一次进站（按 P 自动选胎）。' }] : raceFormats0().concat(M2.RACE13 && Array.isArray(M2.RACE13.formats) ? M2.RACE13.formats : []);
  const raceFormat = () => { const L = raceFormats(), d = S.raceFormat || (M2.RACE13 && M2.RACE13.default_format) || M2.RACE.default_format; return L.find(x => x.id === d) || L[0]; };
  const rules14Applies = () => S.mode === 'race' && raceFormat().laps === 12 && S.weather === 'dry' && p4Track();
  const rules15 = [
    { key:'pit_guard15', parent:'tyreAge14', need:'法定胎龄', name:'法定进站保底', note:'车手开：X 只拒绝本圈抢停。到法定极限前的最后入口，系统会叫车进站；已挂的换胎指令优先。自驾或显式解除保底时可超龄。' },
    { key:'axle_cycle15', parent:'axleU7', need:'前后轴破绽', name:'超车电按周期记账', note:'同一份自动超车电在刹车后恢复，不重复计入轴负荷。新一轮激活、玩家真正新发的强攻仍会记账。' },
    { key:'axle_care15', parent:'axleU7', need:'前后轴破绽', name:'保胎影响轴耐久', note:'重刹、攻防走线会累积轴负荷。高保胎车手累积更慢，但不会免疫破绽；这不改变法定胎龄。' }
  ];
  const rules15Active = x => rules14Applies() && S[x.parent];
  const rules14Boundary = () => '只适用于常规短赛 12 圈、干地、有维修道的闭环赛道；3 / 6 圈、雨天、练习与赛事挑战仍用旧路径。两个开关互不依赖，关闭时不写入 spec。';
  const rules14Note = it => '<h2>' + (it.age14 ? '法定胎龄' : '前后轴破绽') + '：' + ((it.age14 ? S.tyreAge14 : S.axleU7) ? '开' : '关') + '</h2><div class="note"><b>' + (rules14Applies() ? '这一场适用' : '这一场不生效') + '</b>。' + rules14Boundary() + '<br>' +
    (it.age14 ? '法定剩余圈数按这套胎的实际圈龄与配方上限显示；它不是胎况百分比，也不是预计还能快跑几圈。' + (M2.AGE14 ? '软 / 中 / 硬胎上限分别为 ' + ['T1', 'T0', 'T2'].map(k => M2.AGE14.caps[k]).join(' / ') + ' 圈；超过上限再完成一圈，完赛加罚 ' + M2.AGE14.pen_s + ' 秒。到上限仍合法，不能再完成下一圈；换胎服务完成才清龄，同配方换胎也清龄。' : '换胎后以引擎给出的新圈龄为准。') : '分别显示前轴 / 后轴是否出现破绽，不再把两轴当成一条胎况条；数值与触发条件由模拟决定。胎况旁、暂停与维修墙读同一份快照，对手也可查看。') +
    '<br>新设置写进 F10.spec；重赛与同场公平影子沿用本局已开启的规则。旧日志没有键或键为 false 时不会启用。</div>';
  /* impl-13：轮胎新调当前是否生效（赛事挑战 / 诊断的条件固定，不用）；必须进站是否适用于当前的比赛（要求有维修道的闭环赛道、圈数够） */
  const t13Active = () => !!(S.tyre13 && M2.TYRE13 && S.mode !== 'event' && S.mode !== 'diag');
  const mandApplies = () => !!(S.mode === 'race' && M2.PIT13 && p4Track() && raceFormat().laps >= M2.PIT13.mand_min_laps);
  const formatsText = () => raceFormats().map(f => f.name + ' ' + f.laps + ' 圈').join(' / ');
  // ---- 轮胎与组合（impl-5） ----
  // impl-9：加上半雨胎 I（绿）与全雨胎 W（蓝）
  const TYRE_S = { T1: '软', T0: '中', T2: '硬', I: '半雨', W: '全雨' }, TYRE_C = { T1: '#e5322b', T0: '#e6c21f', T2: '#f2f2f2', I: '#3fb04a', W: '#2a7bd6' };
  const tyreChip = id => '<span class="tc" style="background:' + (TYRE_C[id] || '#888') + (id === 'W' ? ';color:#fff' : '') + '">' + (TYRE_S[id] || UI.esc(id || '?')) + '</span>';
  const tyreName = id => (M2.tyreName ? M2.tyreName(id) : partName('tyre', id));
  const STRAT_TEXT12 = () => '衰减分三段：新胎 → 稳定期 → 胎况剩余降到 ' + remPct(M2.TYRE.cliff_at) + '% 后进入衰退期（悬崖），之后每圈慢 1–4 秒，磨穿时抓地 −' + pc(M2.TYRE.lin + M2.TYRE.cliff) + '。进站一次（减速、限速 ' + M2.PIT.limit_v + '、停 ' + M2.PIT.stop_s + ' 秒）约损失 6.5 秒。' +
    '<br>脚本实测（中等对手同款驾驶、其他零件默认）6 圈策略赛：软—软 第 3 圈进站 189.9 秒 ≈ 硬胎不停 190.4 < 中性胎不停 191.2 < 中—软 192.3 < 中—中 193.7 < 两停 196.1。冲刺赛 3 圈：软胎不停最快。保胎差速能让一套胎多用约 40%。';
  /* impl-13：12 圈新调时的轮胎说明。曲线数字读 M2.TYRE_CUR；“脚本实测”是 scripts/q13_stint12.js（单车 loopB 干地 12 圈、3 个种子平均）的结果，改轮胎参数后要重测 */
  const STRAT_TEXT = () => {
    if (rules14Applies() && (S.tyreAge14 || S.axleU7)) return '<b>本场新玩法</b>：' + (S.tyreAge14 ? '法定胎龄按配方的圈龄上限计数，胎况尚好也可能已到限；' : '') + (S.axleU7 ? '前 / 后轴破绽分别读取；' : '') + '实际剩余法定圈数与两轴状态在胎况旁显示。旧版 12 圈单车实测不是本场新玩法的成绩承诺。可在车库分别关闭父规则或 1.5 子项作对照。';
    if (!t13Active()) return STRAT_TEXT12();
    const T = M2.TYRE_CUR, X = M2.PIT13;
    return '衰减分三段：新胎 → 稳定期 → 胎况剩余降到 ' + remPct(T.cliff_at) + '% 后进入衰退期，磨到底抓地只掉 ' + pc(T.lin + T.cliff) + '，一圈最多慢约 7%（脚本实测：中性胎 6–7%、软胎约 4%、硬胎第 12 圈约 10%）。进站一次约损失 6–7 秒（看板写 ' + M2.ENGINEER.pit_loss_s + ' 秒）。' +
      '<br>旧单车基线（未启用法定胎龄，不适用于 Q12 正赛）：12 圈、干地，进站一次最快——软—软 第 6 圈进站 384.6 秒，中—软 385.8，硬—软 388.3，中—中 387.9；两停比一停慢约 3 秒；进站圈提前或推后 2–3 圈只差 1–2 秒。' +
      '一站不停：软 381.5、中 391.4、硬 398.6 秒，正赛要再加罚时 ' + X.mand_pen_s + ' 秒，所以都比进站慢。这里没有对手和脏空气，有车的比赛里取舍会不同。';
  };
  const T13_TEXT = it => {
    const T = M2.TYRE13, X = M2.PIT13, g = id => M2.resolveParts(Object.assign({}, S.parts, { tyre: id })).params, C = T.cmp;
    if (it.t13m && rules14Applies() && S.tyreAge14) return '<h2>本场由法定胎龄判罚</h2><div class="note">「必须进站」保留为旧路径设置；本场法定胎龄开着，罚时看是否超龄完成下一圈，不再只看有没有进过站。即使进过站，仍要看当前这套胎的法定剩余圈数。关闭法定胎龄后，才按下述旧规则设置。</div>' + rules14Note({ age14: true });
    if (it.t13m) return '<h2>必须进站：' + (S.pitMand ? '开' : '关') + '</h2><div class="note">' + (mandApplies() ? '' : '<b>这一场不生效</b>：只在 ' + X.mand_min_laps + ' 圈以上、有维修道的比赛里用（现在 ' + raceFormat().laps + ' 圈）。<br>') +
      '正赛里<b>没进过站的车，完赛加 ' + X.mand_pen_s + ' 秒罚时</b>，名次按“用时 + 罚时”排；换过任何一次胎（含雨胎）就算进过站。对手和工程师会自己把这笔账算进去，所以都会进站。' +
      '<br><b>车手开</b>（你没让工程师自动安排）：车队默认规则——胎况降到剩余 ' + remPct(X.def_wear) + '%' + '，或到了倒数第 ' + (X.def_last + 1) + ' 圈还没进站，就自己请求进站；你一个键都不按也不会被罚，你按了键就听你的。' +
      '<br><b>你自己开</b>：不强制。胎况降到剩余 ' + remPct(X.warn_wear) + '%' + '，或进入最后 ' + X.warn_last + ' 圈还没进站，车下的轮胎标签闪、响一声（每圈一次），看板上写“须进站”。' +
      '<br>' + STRAT_TEXT() + '</div>';
    return '<h2>轮胎调校：' + (S.tyre13 ? '12 圈新调' : '同 impl-12') + '</h2><div class="note"><b>12 圈新调</b>（缺省）：按一场约 12 圈重新调过。' +
      '<br>干地：胎况剩余降到 ' + remPct(T.cliff_at) + '% 之前抓地几乎不掉；磨到底总共只掉 ' + pc(T.lin + T.cliff) + '（impl-12 是 ' + pc(M2.TYRE.lin + M2.TYRE.cliff) + '）→ 一圈最多慢约 7%，磨穿以后不会再像在爬（impl-12 磨穿后一圈慢 30% 以上）。' +
      '软胎抓地 ' + g('T1').grip.toFixed(1) + ' → ' + (g('T1').grip * C.T1.grip).toFixed(1) + '、磨损 ×' + (g('T1').wear_rate).toFixed(2) + ' → ×' + (g('T1').wear_rate * C.T1.wear).toFixed(2) + '；硬胎抓地 ' + g('T2').grip.toFixed(1) + ' → ' + (g('T2').grip * C.T2.grip).toFixed(1) + '、磨损 ×' + (g('T2').wear_rate).toFixed(2) + ' → ×' + (g('T2').wear_rate * C.T2.wear).toFixed(2) + '：软 / 硬胎和中性胎每圈只差约 2%。' +
      '<br>雨天（脚本实测，积水满）：全雨胎比干地中性胎慢约 6–7%（impl-12 约 20%），半雨胎约 12%（95%），穿着干胎新胎约 25–30%（138%），磨损后更多；雨胎在快干的路面上磨得快一些，能撑约 5 圈。' +
      '<br><b>同 impl-12</b>：旧的曲线与雨胎差距，用来对照。</div>' + tyreTable();
  };
  /* 相对默认配置的强项与弱项（来自 M2.derivedStats，同一个车辆模型算出） */
  function traitsHtml(defS, curS) {
    const L = M2.STAT_LABELS, out = [];
    for (const k of Object.keys(L)) { const a = defS[k], b = curS[k]; if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) < 1e-9) continue; let r = (b - a) / Math.abs(a); if (L[k].better === 'low') r = -r; if (Math.abs(r) >= 0.03) out.push([L[k].label, r]); }
    out.sort((x, y) => y[1] - x[1]);
    const f = x => UI.esc(x[0]) + ' ' + (x[1] > 0 ? '+' : '−') + Math.round(Math.abs(x[1]) * 100) + '%', good = out.filter(x => x[1] > 0).slice(0, 3), bad = out.filter(x => x[1] < 0).reverse().slice(0, 3);
    if (!good.length && !bad.length) return '<div class="traits">与默认配置相同</div>';
    return '<div class="traits"><b class="better">强项</b> ' + (good.map(f).join('　') || '—') + '<br><b class="worse">弱项</b> ' + (bad.map(f).join('　') || '—') + '</div>';
  }
  const buildName = cfg => { const pr = M2.PRESETS.find(p => M2.resolveParts(p.parts).config_id === cfg.config_id); if (pr) return pr.name; const sy = (cfg.synergies || []).map(id => M2.SYNERGIES.find(s => s.id === id)).filter(Boolean); return sy.length ? '自定义 · ' + sy.map(s => s.name).join(' + ') : '自定义配方'; };
  /* 组合效果（当前 / 预览）与组合图鉴（本会话开过的配置触发过的组合） */
  function synHtml(cfg, pv) {
    const cur = cfg.synergies || [], ids = (pv || cfg).synergies || [], byId = id => M2.SYNERGIES.find(s => s.id === id);
    const row = (s, tag) => '<tr><td>' + tag + s.name + (s.kind === 'rule' ? '' : ' <span class="muted">（物理自然产生）</span>') + '</td><td>' + s.desc + '</td></tr>';
    let h = '<h2>组合效果</h2>';
    const on = ids.map(byId).filter(Boolean), lost = pv ? cur.filter(id => !ids.includes(id)).map(byId).filter(Boolean) : [];
    if (on.length || lost.length) h += '<table class="t">' + on.map(s => row(s, pv && !cur.includes(s.id) ? '<span class="chg">新触发</span> ' : '')).join('') + lost.map(s => row(s, '<span class="worse">将失去</span> ')).join('') + '</table>';
    else h += '<div class="muted">这套配置没有触发组合效果。</div>';
    const found = M2.SYNERGIES.filter(s => S.found[s.id]).length;
    h += '<div class="muted">组合图鉴 ' + found + ' / ' + M2.SYNERGIES.length + '（开过的配置才会记入）：' + M2.SYNERGIES.map(s => S.found[s.id] ? '<span class="chg">' + s.name + '</span>' : '？？（' + Object.keys(s.when).map(c => partCat(c).name).join(' + ') + '）').join('　') + '</div>';
    return h;
  }
  function tyreTable() {
    const rows = partCat('tyre').options.map(o => { const P = M2.tyreParams(S.parts, o.id), d = M2.derivedStats(P), cur = partId(S.parts, 'tyre') === o.id;
      return '<tr' + (cur ? ' style="color:#ffd54f"' : '') + '><td>' + tyreChip(o.id) + ' ' + o.name + (cur ? '（已装）' : '') + '</td><td>' + P.grip.toFixed(1) + '</td><td>×' + P.wear_rate.toFixed(2) + '</td><td>' + (Number.isFinite(d.tyre_cliff_laps) ? d.tyre_cliff_laps.toFixed(1) + ' 圈' : '—') + '</td><td>' + d.corner_speed_R6.toFixed(1) + '</td></tr>'; });
    return '<h2>轮胎策略（按你当前的其他零件计算' + (M2.TYRE13 ? (t13Active() ? '；12 圈新调' : '；同 impl-12') : '') + '）</h2><table class="t"><tr><th>配方</th><th>抓地</th><th>磨损</th><th>约几圈进入衰退期</th><th>半径 6 弯速</th></tr>' + rows.join('') + '</table><div class="note">' + STRAT_TEXT() + '</div>';
  }
  const aiLevels = () => (Array.isArray(M2.RACE.ai_levels) && M2.RACE.ai_levels.length ? M2.RACE.ai_levels : null);
  const aiLevel = () => { const L = aiLevels(); if (!L) return null; const d = S.aiLevel != null ? S.aiLevel : M2.RACE.ai_level; return L.find(x => x.id === d) || L[0]; };
  const aiLevelName = id => { const l = (aiLevels() || []).find(x => x.id === id); return l ? l.name : String(id); };
  const aiLevelDesc = l => '对手用自身抓地的 ' + pc(l.grip_use) + '、制动能力的 ' + pc(l.brake_use) + '；赛前选定，比赛中不变，不随你的表现调整。';
  const aiBuildText = a => a.name + '：' + (a.build || '') + '（' + (Object.keys(a.parts || {}).map(c => partName(c, a.parts[c])).join(' + ') || '全部默认件') + '）';
  /* impl-7 对手车手：节奏（抓地/制动使用比例的倍数）、侵略性、磨胎、失误倾向。如实来自 M2.AI[].drv */
  const lvl = (v, lo, hi, t) => v >= hi ? t[2] : (v <= lo ? t[0] : t[1]);
  const drvTable = ids => '<h2>对手车手</h2><table class="t small"><tr><th>车</th><th>车手</th><th>风格</th><th>节奏</th><th>攻防</th><th>磨胎</th><th>失误</th></tr>' +
    raceAI(ids).filter(a => a.drv).map(a => { const d = a.drv; return '<tr><td><span style="color:' + a.color + '">■</span> ' + a.name + '</td><td>' + UI.esc(d.who) + '</td><td>' + UI.esc(d.style) + '</td><td>' + (d.pace >= 1 ? '+' : '−') + Math.abs(Math.round((d.pace - 1) * 1000) / 10) + '%</td><td>' + lvl(d.aggr, 0.4, 0.75, ['保守', '一般', '激进']) + '</td><td>×' + d.tyre.toFixed(2) + '</td><td>' + lvl(d.err, 0.15, 0.45, ['很少', '偶尔', '常见']) + '</td></tr>'; }).join('') + '</table>';
  // impl-7：每场比赛一个随机种子（写进日志，回放相同）；重来 = 新种子。研究用：地址后加 ?seed=N 固定种子（同一种子 = 同一份事故抽签与车手失误）
  const FIX_SEED = (() => { try { const v = new URLSearchParams(location.search).get('seed'); return v != null && /^\d{1,10}$/.test(v) ? (+v) % 2147483647 : null; } catch (e) { return null; } })();
  const newSeed = () => FIX_SEED != null ? FIX_SEED : Math.floor(Math.random() * 2147483647);
  const respec = sp => { const o = { mode: sp.mode, track: sp.track, parts: Object.assign({}, sp.parts) }; if (sp.ai_level != null) o.ai_level = sp.ai_level; if (sp.laps != null) o.laps = sp.laps;
    for (const k of ['ai_ids', 'wear_mul', 'event', 'wear0', 'incidents', 'strategy', 'pilot', 'driver', 'battle', 'weather', 'start_tyre', 'pedal', 'rules_style', 'start_pos', 'lines', 'duel', 'wx_zones', 'pit_style', 'pit_boxes', 'profile', 'tyre13', 'pit_mand', 'wx_ramp', 'wx_tell', 'fair_rng', 'pit_cond', 'rain_plan', 'strat13', 'punch13', 'mgr_advice', 'fb13', 'tyre_age14', 'axle_u7', 'pit_guard15', 'axle_cycle15', 'axle_care15', 'wind_physics']) if (sp[k] != null) o[k] = Array.isArray(sp[k]) ? sp[k].slice() : sp[k];
    if (sp.radio_profile_q8 === true) o.radio_profile_q8 = true;
    if (sp.q11_duel === true) o.q11_duel = true;
    for (const k of ['q12_route', 'soft5_q10','q13','q13_field','q14','q15','q16','q17']) if (sp[k] != null) o[k] = sp[k];
    if (sp.q18_r7 != null) { for (const k of ['q18_r5', 'q18_r5_grade_neutral', 'q18_r6', 'q18_r7', 'q18_r8', 'q18_r9', 'q18_r10', 'q18_r11', 'q18_r12', 'q18_e12', 'q18_lock12', 'q18_ped13', 'q18_rescue13', 'q18_ol13', 'q18_cmp13', 'q18_diag_laps', 'q18_flags', 'track', 'laps']) if (sp[k] != null) o[k] = sp[k]; }   // Q18 R7：只在 R7 开着时才把 R5/R6/R7 档位带进重开（R7 关 = 与 R6 完全相同的白名单）
    if (sp.assist) o.assist = Object.assign({}, sp.assist); if (sp.setup) o.setup = Object.assign({}, sp.setup); if (sp.seed != null) o.seed = newSeed(); return o; };
  // impl-7 比赛设置
  const INC_NAME = { off: '关', normal: '偶尔', more: '较多' }, STRAT_NAME = { auto: '工程师安排', advise: '工程师提示', manual: '完全手动' };
  const seedNext = () => (S.seedNext == null ? (S.seedNext = newSeed()) : S.seedNext);
  /* impl-9：离地高度（所有 G1 模式）；天气与发车用胎（自由练习与短赛；赛事挑战的条件固定为晴天） */
  const wxExtras = (o, noWx) => { o.setup = { ride: S.ride }; if (!noWx && t13Active()) o.tyre13 = true;   // impl-13：比赛与练习；赛事挑战条件固定，不写键
     if (!noWx && S.weather !== 'dry') { o.weather = S.weather; o.start_tyre = S.startTyre; if (o.seed == null) o.seed = seedNext(); if (wxzNext()) o.wx_zones = true; if (wx13Next()) { if (S.wxRamp) o.wx_ramp = true; if (S.wxTell) o.wx_tell = true; } if (pcNext()) { o.pit_cond = true; if (S.rainPlan && S.rainPlan !== 'manual') o.rain_plan = S.rainPlan; } } return o; };   // impl-13 P3：预约进站只在有天气、有维修道的闭环正赛   // P3：雨按区下关着 / 开放道路时不写键
  /* impl-12 P3 雨按区下：只在有天气的闭环赛道（模拟里同样只认闭环） */
  const wxzTrackId = () => (S.mode === 'practice' ? S.practiceTrack : raceTrack());
  const wxzNext = () => { if (!S.wxz || !M2.wxz || !M2.WXZ12 || S.weather === 'dry' || S.mode === 'event' || S.mode === 'diag') return false; const T = M2.tracks[wxzTrackId()]; return !!(T && T.closed); };
  /* impl-13 P2：雨先小后大 wx_ramp / 雨前大字预警 wx_tell 这一场会不会写进 spec（有天气的比赛与练习；赛事挑战 / 诊断固定条件不用；关着时不写键） */
  /* impl-13 P3 预约进站 / 雨天预案（正赛、有天气、有维修道的闭环赛道；关着时不写键） */
  const pcNext = () => !!(S.pitCond && M2.PITC13 && S.mode === 'race' && S.weather !== 'dry' && p4Track());
  const RP_BRIEF = { manual: '换不换天气胎都由你', early: '按雨会盖满 3 区算、提前半圈换', safe: '照工程师算的最快方案换', hold: '换了下一圈要快 2 秒以上才换' };
  const wx13Next = () => !!(M2.WX13 && S.weather !== 'dry' && S.mode !== 'event' && S.mode !== 'diag');
  const wxRampNext = () => !!(S.wxRamp && wx13Next());
  const pedalAids = o => { if (S.pedalOn) o.pedal = true; if (S.assistTraction) o.assist.traction = true; return o; };   // impl-11 P3：只在开着时写键
  // ---- impl-11 P4 比赛性格与发车位（数字全部来自 M2.STYLES / M2.ENERGY / M2.MANAGER / M2.DRAFT）----
  const styleSel = () => S.rulesStyle || (raceFormat().id === 'sprint' ? 'classic' : 'energy');
  const STY_NAME = k => (M2.STYLES && M2.STYLES.names[k]) || k, GRID_NAME = k => (M2.STYLES && M2.STYLES.start.names[k]) || k;
  const STY_BRIEF = { classic: '同上一版（无电池）', energy: '电池 + 车手无线电', pack: '电能博弈 + 跟车更强', random: '开赛抽签，倒计时公布' };
  const GRID_BRIEF = { last: '你在最后一格', rank: '按极速与弯速排', random: '开赛抽签，倒计时公布' };
  /* 写进 spec：界面总写 rules_style（经典也写，日志里看得见）；非经典（随机抽中非经典也算）一并开缠斗规则（尾流 / 脏空气 / 侧向尾流都在它里面）；发车位只在不是末位时写 */
  const styleExtras = o => {
    const sel = styleSel(); o.rules_style = sel;
    if (M2.resolveRulesStyle(sel, o.seed) !== 'classic') o.battle = true;
    if (S.startPos && S.startPos !== 'last') o.start_pos = S.startPos;
    return o;
  };
  /* 倒计时里公布：比赛性格（随机抽中的那一种）与你的发车位 */
  const styleLine = run => {
    if (run.spec.mode !== 'race' || run.spec.event || (!run.rulesStyle && !run.startPos)) return '';
    let t = '';
    if (run.rulesStyle) t += '比赛性格 <b>' + STY_NAME(run.rulesStyle) + '</b>' + (run.spec.rules_style === 'random' ? '（随机抽中）' : '');
    if (run.gridOrder) t += (t ? '　' : '') + '发车位 <b>第 ' + (run.gridOrder.indexOf('P') + 1) + ' 格</b>（' + GRID_NAME(run.startPos) + '）';
    return '<div class="sub">' + t + '</div>';
  };
  const raceExtras = ev => { const o = { seed: seedNext(), incidents: S.incidents, strategy: 'manual', assist: { side: !!S.assistSide, steer: !!S.steerAssist, escort: !!S.assistEscort, save: !!S.assistSave, cue: !!S.assistCue }, battle: !!S.battle }; pedalAids(o); if (!ev && M2.STYLES) styleExtras(o); if (S.driver && M2.DRIVERS) { o.driver = S.driver; o.pilot = S.pilot; }
    if (!ev && S.lines && M2.LINES12) o.lines = true;   // impl-12：只在短赛（赛事挑战条件固定）；关着时不写键，与 impl-11 相同
    if (!ev && S.lines && S.duel && M2.DUEL12) o.duel = true;   // impl-12 P2 攻防猜拳：要求三条线；关着时不写键
    if (!ev && M2.PIT4 && p4Track()) { if (S.pitStyle) o.pit_style = true; if (S.pitBoxes) o.pit_boxes = true; }   // impl-12 P4：只在短赛、有维修道的闭环赛道；关着时不写键
    if (!ev && o.duel && S.profile && M2.PROF12) o.profile = true;   // impl-12 P4 车手档案：要求攻防猜拳
    if (!ev && S.fairRng) o.fair_rng = true;   // impl-13 P3 公平骰子：只在短赛（赛事挑战条件固定，不写键）
    if (!ev && S.strat13 && M2.STRAT13) o.strat13 = true;
    if (!ev && S.driver && M2.DRIVERS) o.mgr_advice = !!S.mgrAdvice; // explicit even when off; only acted on with a driver + manager
    const q8driver = M2.DRIVERS && M2.DRIVERS.find(d => d.id === S.driver);
    if (!ev && S.radio_profile_q8 && S.mgrAdvice && S.pilot === 'driver' && q8driver && q8driver.r.tyr > q8driver.r.spd && M2.resolveRulesStyle(styleSel(), o.seed) !== 'classic') o.radio_profile_q8 = true;
  if (!ev && S.punch13 && S.tyre13 && M2.PUNCH13) o.punch13 = true; if (!ev && S.fb13 && S.punch13 && S.tyre13 && S.strat13 && M2.FB13) o.fb13 = true;   // impl-13 P4 D3   // impl-13 P3 D2：要求 tyre13；只在短赛；关着时不写键   // impl-13 P3 D4：只在短赛；只在车手开、有经理层（无线电）时生效；关着时不写键
    if (!ev && S.pitMand && mandApplies()) o.pit_mand = true;   // impl-13 P1：只在有维修道、≥ 9 圈的比赛；关着 / 不适用时不写键
    if (!ev && rules14Applies()) { if (S.tyreAge14) o.tyre_age14 = true; if (S.axleU7) o.axle_u7 = true;
      for (const x of rules15) if (S[x.parent] && S[x.key]) o[x.key] = true;
    }
    // Q11: only a newly configured ordinary 12-lap driver race opts in. No replay/global defaults.
    if (!ev && S.mode === 'race' && raceFormat().laps === 12 && S.pilot === 'driver') { o.q11_duel = true; if(o.tyre_age14) o.soft5_q10 = true; }
    return wxExtras(o, ev); };
  const p4Track = () => { const T = M2.tracks[raceTrack()]; return !!(T && T.closed && T.pit); };
  // ---- impl-12 P4 进站性格 / 维修位 / 车手档案（名字来自 M2.PIT4.names / acc_names、M2.PROF12.names；数字来自 M2.PIT4 与 M2.TUNE12 的缺省值）----
  const P4N = k => (M2.PIT4 && M2.PIT4.names[k]) || k, P4A = k => (M2.PIT4 && M2.PIT4.acc_names[k]) || k, P4T = k => (M2.TUNE12 && M2.TUNE12[k] ? M2.TUNE12[k].def : null);
  /* 档案的几段名字：防守习惯 · 记仇 · 出手倾向 · 抗压（“一般”那一档的名字是空串，不写） */
  const pfBits = pf => { const N = M2.PROF12.names; return pf ? [N.in[pf.in], N.g[pf.g], N.st[String(pf.st)], N.pr[pf.pr]].filter(Boolean) : []; };
  /* F4 车头小字用的缩写：抢先 · 偏早 · 守内 · 记仇 · 早 · 怕贴 */
  const PF_AB = { in: { in: '守内', fast: '快线', mix: '看情况' }, g: { high: '记仇', mid: '', low: '健忘' }, st: { '-1': '等', '0': '', '1': '早' }, pr: { weak: '怕贴', mid: '', strong: '稳' } }, ACC_AB = { ok: '准', early: '偏早', late: '偏晚' };
  const p4Abbr = c => [c.ps ? P4N(c.ps) : '', c.ps && c.acc ? ACC_AB[c.acc] : ''].concat(c.prof ? [PF_AB.in[c.prof.in], PF_AB.g[c.prof.g], PF_AB.st[String(c.prof.st)], PF_AB.pr[c.prof.pr]] : []).filter(Boolean).join(' · ');
  /* 车库里每队一句大白话（按 sim.js _psDecide / _psFc / _duDef 的实际规则写） */
  const PS_SAY = k => ({ early: '雨一有苗头就先进站（按雨会下满来算，再提前 ' + P4T('ps_lead') + ' 圈）；晴天进站窗口一开就进',
    hold: '为天气换胎要新胎下一圈快 ' + P4T('ps_hold') + ' 秒以上才换；晴天拖到进站窗口最后一圈',
    follow: '身后最近那辆（' + P4T('ps_follow') + ' 秒内、同一圈）进站，它下一个决策点就跟进',
    gamble: '只信已经下过雨的区，没下过的不信会下' }[k] || '');
  const ACC_SAY = { ok: '', early: '；看天偏早：总以为雨来得比实际早', late: '；看天偏晚：总以为雨来得比实际晚（雨真落下来就看得见）' };
  const PF_SAY = { in: { in: '被追时爱守内线', fast: '被追时爱照走快线', mix: '' }, g: { high: '记仇：你同一招连用第三次，它更会照着防', mid: '', low: '健忘：同一招连着用它也不太防' },
    st: { '-1': '打法偏稳，等你失误', '0': '', '1': '打法偏敢，出手早' }, pr: { weak: '被贴着压迫时更容易犯错', mid: '', strong: '被贴着也不太乱' } };
  /* 车库右栏：这一场的对手阵容（M2.p4Draw 用这一场的随机种子与对手车号：开赛后一样） */
  function p4Lineup() {
    const ais = raceAI(), on1 = !!(S.pitStyle && p4Track()), on2 = !!(S.profile && S.lines && S.duel && M2.PROF12 && M2.DUEL12);
    if (!M2.p4Draw || !ais.length) return '';
    if (!on1 && !on2) return '<div class="muted">进站性格和车手档案都关着：这一场对手没有抽签。</div>';
    const dr = M2.p4Draw(seedNext(), ais.map(a => a.id));
    return '<h2>这一场的对手（开赛后就是这样）</h2><div class="small p4l">' + ais.map(a => { const q = dr.ps[a.id], pf = dr.prof[a.id];
      const tags = (on1 ? [P4N(q.ps) + '派', P4A(q.acc)] : []).concat(on2 ? pfBits(pf) : []);
      const say = (on1 ? [PS_SAY(q.ps) + ACC_SAY[q.acc]] : []).concat(on2 ? [PF_SAY.in[pf.in], PF_SAY.g[pf.g], PF_SAY.st[String(pf.st)], PF_SAY.pr[pf.pr]].filter(Boolean) : []);
      return '<div style="margin:0.25em 0"><span style="color:' + a.color + '">■</span> <b>' + a.name + ' ' + UI.esc(a.drv ? a.drv.who : '') + '</b>：' + tags.join(' · ') + '<br><span class="sub">' + say.join('；') + '</span></div>'; }).join('') + '</div>' +
      '<div class="muted">抽签只用这一场的随机种子（与事故、失误的抽签分开）。' + (on1 ? '每场至少 ' + M2.PIT4.min_kinds + ' 种进站性格；车手本来的倾向抽中 ' + pc(M2.PIT4.pref_w) + '。' : '') + (on2 ? '档案的抗压和出手倾向按车手本来的性格偏一档（本来的倾向抽中 ' + pc(M2.PROF12.pref_w || 0) + '）；防守习惯和记仇只看种子。你招募的车手没有档案。' : '') + '</div>';
  }
  function p4Html(it) {
    const X = M2.PIT4, PF = M2.PROF12; let h = '';
    if (it.p4ps) h += '<h2>进站性格：' + (S.pitStyle ? '开' : '关') + '</h2><div class="note">对手不再都照工程师方案进站，每队一种打法：<b>' + X.names.early + '</b>（雨一有苗头就先换；晴天窗口一开就进）、<b>' + X.names.hold + '</b>（新胎不快够多不换；晴天拖到窗口最后一圈）、<b>' + X.names.follow + '</b>（身后最近的车进站就跟）、<b>' + X.names.gamble + '</b>（只信已经下到的雨）。' +
      '看天也有准有偏：' + X.acc_names.ok + ' ' + pc(X.acc_p[0]) + ' / ' + X.acc_names.early + ' ' + pc(X.acc_p[1]) + ' / ' + X.acc_names.late + ' ' + pc(X.acc_p[2]) + '，偏的那一队看到的预报早或晚 ' + X.acc_dl[0] + '–' + X.acc_dl[1] + ' 圈。领跑的对手看到第二名进站（' + P4T('ps_lead2') + ' 秒内、同一圈）会跟进盯防。' +
      '<br><b>底线</b>：走线湿的区 ≥ ' + X.floor_wet_n + ' 个还穿干胎，或各区走线都干了还穿全雨，连续 ' + X.floor_n + ' 个决策点就必须进站（对手和你招募的车手都守）；你自己开不强制，只是车下胎标闪、响一声。' +
      '<b>防摇摆</b>（只管对手，你的工程师不受限）：换过天气胎 ' + P4T('ps_flip') + ' 圈内不再为天气进站（湿区数变了 ' + X.flip_dn + ' 个以上除外）。开着时一次进站的估算损失按 ' + X.loss_s + ' 秒算（关着按 6.5 秒）。' +
      '<br>赛后结果页有“雨天进站复盘”：谁哪一圈换了什么胎、名次赚了还是亏了。</div>';
    if (it.p4bx) h += '<h2>维修位：' + (S.pitBoxes ? '开' : '关') + '</h2><div class="note">维修道旁画 ' + X.boxes + ' 个格子，涂各队的颜色（不开透视也看得见）；你在第 3 格（原来的停车点），对手各停各的格子。进出格子各横移 ' + X.shift_u + ' 单位；' +
      '限速道上跟前车保持距离；出格子前看限速道上后方 ' + X.rel_back + '、前方 ' + X.rel_fwd + ' 单位以内有没有车，有就原地等（出站让行）。<br>关着：所有车停同一个点（同 impl-11）。</div>';
    if (it.p4pf) h += '<h2>车手档案：' + (S.profile && S.lines && S.duel ? '开' : '关') + '</h2><div class="note">要先开三条线和攻防猜拳。每位对手抽一份档案：<b>防守习惯</b>（' + PF.names.in.in + ' 守内线的概率 ' + pc(P4T('pf_in')) + ' / ' + PF.names.in.fast + ' ' + pc(1 - P4T('pf_in')) + ' / ' + PF.names.in.mix + ' ' + pc(M2.DUEL12 ? M2.DUEL12.in0 : 0.5) + '）、' +
      '<b>记仇</b>（你连着两次用同一招后，第三次它照着这招防的概率：' + PF.names.g.high + ' ×' + PF.g.high + ' / 一般 ×' + PF.g.mid + ' / ' + PF.names.g.low + ' ×' + PF.g.low + '）、<b>出手倾向</b>（打法在侵略性给的基础上更稳或更敢一档）、' +
      '<b>抗压</b>（被贴着压迫时失误的概率整个乘：' + PF.names.pr.weak + ' ×' + PF.pr.weak + ' / 一般 ×' + PF.pr.mid + ' / ' + PF.names.pr.strong + ' ×' + PF.pr.strong + '；“憋”的涨幅也乘）。' +
      (PF.nat ? '<br>抗压和出手倾向看车手本来的性格：失误倾向 ≥ ' + PF.nat.err_hi + ' 的偏' + PF.names.pr.weak + '、≤ ' + PF.nat.err_lo + ' 的偏' + PF.names.pr.strong + '；侵略性 ≥ ' + PF.nat.aggr_hi + ' 的偏' + PF.names.st['1'] + '、≤ ' + PF.nat.aggr_lo + ' 的偏' + PF.names.st['-1'] + '；本来的倾向抽中 ' + pc(PF.pref_w) + '，其余两档平分。' : '') +
      '<br>比赛中名牌不加字；按 F4 透视能看到每辆车的缩写。</div>';
    return h + p4Lineup();
  }
  // impl-8 车手（能力卡；全部来自 M2.DRIVERS / M2.DRIVER_RATINGS）
  const DRV = () => M2.DRIVERS || [];
  const drvOf = id => DRV().find(d => d.id === id) || DRV()[0];
  const PILOT_NAME = { self: '自己开', driver: '车手开' };
  const rtCls = v => v >= 90 ? 'r90' : (v >= 80 ? 'r80' : (v >= 70 ? 'r70' : 'r60'));
  const drvCard = (d, opt) => { opt = opt || {}; const R = M2.DRIVER_RATINGS, ovr = M2.driverOvr(d.r);
    return '<div class="dcard"><div class="dhead"><b class="ovr ' + rtCls(ovr) + '">' + ovr + '</b><span><b>' + UI.esc(d.who) + '</b>　<span class="sub">' + UI.esc(d.style) + '</span>' + (opt.pace ? '　<span class="pace ' + opt.pace + '">' + R.pace[opt.pace].name + '</span>' : '') + '</span></div>' +
      '<div class="drt">' + R.keys.map(k => '<span><i>' + R.names[k] + '</i><b class="' + rtCls(d.r[k]) + '">' + d.r[k] + '</b></span>').join('') + '</div>' + (opt.note === false ? '' : '<div class="sub">' + UI.esc(d.note || '') + '</div>') + '</div>'; };
  // ---- impl-6 对手阵容与赛事挑战（全部从 M2.RACE.ai_ids / M2.EVENTS 读）----
  const raceAI = ids => (ids || M2.RACE.ai_ids || M2.AI.map(a => a.id)).map(id => M2.AI.find(a => a.id === id)).filter(Boolean);
  const EVS = () => M2.EVENTS || [];
  const evUnlocked = i => i === 0 || !!(S.evRes[EVS()[i - 1].id] && S.evRes[EVS()[i - 1].id].passed);
  const curEvent = () => { const L = EVS(); const e = L.find(x => x.id === S.event); if (e && evUnlocked(L.indexOf(e))) return e; return L.filter((x, i) => evUnlocked(i)).find(x => !(S.evRes[x.id] && S.evRes[x.id].passed)) || L[0]; };
  const nextEvent = id => { const L = EVS(), i = L.findIndex(x => x.id === id); return i >= 0 && i + 1 < L.length ? L[i + 1] : null; };
  const evPassedN = () => EVS().filter(e => S.evRes[e.id] && S.evRes[e.id].passed).length;
  const evGoalText = e => '完赛且名次 ≤ ' + e.goal.pos + (e.goal.pos === 1 ? '（冠军）' : '');
  const evCond = e => M2.tracks[e.track].name + ' · ' + e.laps + ' 圈 · 对手' + aiLevelName(e.ai_level) + '档 ' + e.ai_ids.length + ' 辆' + (e.wear_mul !== 1 ? ' · <b>磨损 ×' + e.wear_mul + '</b>' : '');
  const evRecord = e => { const r = S.evRes[e.id]; return r ? '<div class="sub">本会话：' + (r.passed ? '<b class="better">已通过</b>' : '<b class="worse">未通过</b>') + '　最好名次 ' + (r.bestPos == null ? '—' : r.bestPos) + '　尝试 ' + r.tries + ' 次</div>' : '<div class="sub">本会话还没有跑过这一站。</div>'; };
  const evCard = e => '<h2>' + e.name + '</h2><div class="note">' + e.brief + '<br>条件：' + evCond(e) + '<br>过关：<b>' + evGoalText(e) + '</b>（可以用 T 恢复，结果里会记下）</div>' +
    '<div class="note"><b>改装思路</b>：' + e.need + '</div><div class="muted">对手：' + raceAI(e.ai_ids).map(aiBuildText).join('；') + '<br>' + e.calib + '（脚本不是人类，只用来说明不同配置的差别；人类玩家能否过关未验证。）</div>' + evRecord(e);
  const wear0Name = w => (w <= 0 ? '新胎' : w < 0.7 ? '半旧' : '旧胎') + '（' + tyreRead(w) + '）';
  // ---- 如实说明文字（数字全部来自 M2.*）----
  const G = M2.G1_CAR, SF = M2.SURFACE;
  const MODEL_TEXT = () => '轮胎有抓地上限，转弯、加速、制动共用同一份抓地；速度越高，能转的弯越缓。入弯太快车头会推出去（推头），减速才能收回。' +
    '草地抓地只有路面的 ' + pc(SF.grass_grip) + '，阻力更大。车与车有占位与分级接触（明文规则，不是刚体碰撞：轻擦分开、中等撞歪车尾、重撞出事故）。' +
    '压上路肩相当于半个车轮在草地上（电磁悬挂不受罚）。' +
    '<br><b>轮胎分阶段衰减</b>：新胎 → 稳定期（抓地几乎不掉）→ 胎况剩余低于 ' + remPct(M2.TYRE_CUR.cliff_at) + '%' + ' 进入衰退期（悬崖），抓地越掉越快，磨穿时 −' + pc(M2.TYRE_CUR.lin + M2.TYRE_CUR.cliff) + '。按 ' + kn('KeyP') + ' 请求进站换胎（维修道在主直道外侧）。' +
    '<br><b>跟车</b>：直道上空气阻力减小（尾流，最多减 ' + pc(M2.DRAFT.max_reduction) + '）；弯里前车的乱流让下压力最多损失 ' + pc(M2.DIRTY.loss) + '（脏空气，下压越大越吃亏）。' +
    '<br><b>车尾</b>：后轮也有抓地上限，推进力压在后轮上。出弯给油太早太猛、旧胎（胎况剩余低于 ' + remPct(M2.SLIDE.wear_from) + '%' + ' 后越来越明显）、硬胎、锁止差速、压路肩、边刹边转时，车尾会往弯外甩：车身相对行驶方向转过一个角度，车往弯外跑、掉速、多磨胎。收油、往反方向打就能收回；甩到约 ' + Math.round(M2.SLIDE.spin_at * 180 / Math.PI) + '° 会打转，停下后可以继续开。' +
    '<br><b>天气与离地高度</b>（impl-9）：积水降低抓地（干地胎掉得最多，雨胎在深水里最好），车速超过滑水起始速度后抓地再掉一截；走线上的水先干。离地高度改变下压、路肩惩罚、跟车丢下压和滑水速度（车库里有风洞读数）。' +
    '<br><b>没有</b>悬挂、重量转移、胎温、发动机转速与换挡。';
  const OFFROAD_TEXT = () => '离开道路不会结束：草地抓地只有路面的 ' + pc(SF.grass_grip) + '、阻力更大（没有硬限速），每多一个车轮在路外影响越大。护栏、轮胎墙、围栏只是布景，不会撞上。';
  const CONTACT_TEXT = () => { const C2 = M2.CONTACT2; return '<b>车与车接触分三级</b>（按碰上那一刻的接近速度）：<b>轻擦</b>（&lt; ' + C2.light_v + '）只掉一点速度，两车自然擦开；' +
    '<b>中等</b>（' + C2.light_v + '–' + C2.heavy_v + '）后车掉速、前翼受损（弯里慢一点，进站修好），被撞的车车尾被撞歪；' +
    '<b>重撞</b>（&gt; ' + C2.heavy_v + '，侧面 T 字 &gt; ' + C2.tbone_v + '）<b>谁撞人谁出事</b>：撞上去的车飞出去（&gt; ' + C2.flip_v + ' 会翻滚），停几秒后放回赛道，并出动安全车；被撞的车只是掉速、车尾被撞歪，可以继续比赛。' +
    '<br>跟得太近时有<b>近身缓冲</b>：快碰上前车车尾时自动松一点，不会追尾顶着走。开了“并排保护”时，发车后 ' + M2.PACK.calm_s + ' 秒内涉及你的接触最多算轻擦（起步车群不会把你撞出局）。'; };
  const INC_TEXT = id => id === 'off' ? '关：没有赛道事故，对手也不会失误（与上一版相同）。' :
    (id === 'more' ? '较多：' : '偶尔：') + '每场赛前抽签，可能有对手在某一圈某个弯失控撞车（' + (M2.INCIDENTS.min_laps) + ' 圈以上的比赛），出动安全车；对手车手偶尔会刹晚冲大，给你超车机会。' +
    '<br><b>安全车期间</b>：全场排队、不能超车、限速自动生效；这时进站只损失约 ' + M2.SC.pit_loss_s + ' 秒（平时约 6.5 秒）——这是换胎的好时机。';
  const STRAT_TEXT2 = id => {
    const guard = rules14Applies() && S.tyreAge14 && S.pit_guard15;
    const text = ({ auto: '工程师安排：车队工程师根据你实际开出来的圈速和磨胎速度、剩余圈数、安全车、车损，算出最快的进站方案，在维修道入口前替你请求进站（你随时可以按 ' + kn('KeyP') + ' 改配方或取消）。',
      advise: '工程师提示：工程师照样算，在仪表上提示“本圈进站 / 第几圈进站 / 不用进站”，按 ' + kn('KeyP') + ' 第一下就采用它建议的配方。',
      manual: guard ? '完全手动：你接管普通进站排程和配方，但不等于解除法定胎龄保底。' : '完全手动：工程师不说话，什么时候进站、换什么胎都由你决定（与上一版相同）。' })[id];
    return text + (guard ? '<br>车手开时最后合法入口仍有保底；无线电 X 只拒本圈，数字0只取消当前请求。按 ' + kn('KeyG') + ' 明确豁免，再按恢复；自驾不兜底，超龄仍罚时。已有明确换胎配方优先。' : '');
  };
  const cfgFor = () => M2.configFor(specFor(S.mode));
  /* impl-8 驾驶方式说明（数字来自 M2.DRIVER_RATINGS） */
  const PILOT_TEXT = () => { const R = M2.DRIVER_RATINGS, d = drvOf(S.driver);
    return '<h2>发车时：' + PILOT_NAME[S.pilot] + '　·　车手：' + UI.esc(d.who) + '</h2><div class="note">' +
      '<b>自己开</b>：你握方向盘，所有超车、防守、让线都靠你。仪表只留最必要的，名次、前后差距、轮胎状态、进站请求都画在你的车旁边——开车时不用去看角落。' +
      '<br><b>车手开</b>：你当车队老板 / 指挥。车手自己完成起步、跟车、超车、防守和并排让线（和对手同一套驾驶规则），区别只在他的能力值。你只下指令：' +
      kn('Digit1') + ' ' + kn('Digit2') + ' ' + kn('Digit3') + ' 本圈进站换软 / 中 / 硬（再按一次取消），' + kn('ArrowUp') + ' ' + kn('ArrowDown') + ' 节奏 ' + R.pace_order.map(k => R.pace[k].name).join(' / ') +
      '（标准：留一点余量、管着胎开；进攻：开到他的极限，刹得更晚、出弯更早全油门，磨胎 ×' + R.pace.push.wear + '、更容易失误；保胎：提前收油滑进弯，磨胎 ×' + R.pace.save.wear + '、每圈慢一些）。右侧的维修墙看板有全场名次、每辆车的轮胎和差距。' +
      '<br>比赛中随时按 ' + kn('KeyC') + ' 接管或交还——比如起步和最后两圈自己开，中段交给车手省力。</div>' +
      '<div class="muted">车手只决定“怎么开”，不改车：你接管时是同一台车、同样的动力和抓地。能力值怎么起作用：速度 → 弯速用到抓地的比例、出弯多早敢全油门（85 以上已接近车的极限）；刹车 → 制动用到的比例、刹车点多晚；进攻 → 多早发起超车、敢挤多小的空当、多晚才让线；防守 ≥ ' + R.def_min + ' 才会换线防守，越高守得越久；保胎 → 磨胎速度' + (rules14Applies() && S.axleU7 && S.axle_care15 ? '，并按原始保胎评分影响特定轴负荷（不改变法定胎龄，不减免固定强攻成本）' : '') + '；稳定 → 失误概率（开了赛道事故才有）；起步 → 起步反应；意识 → 并排时给对方留的空间、多早让线。总评按 速度 ' + Math.round(R.weights.spd * 100) + '%、刹车 ' + Math.round(R.weights.brk * 100) + '%、保胎 ' + Math.round(R.weights.tyr * 100) + '%、稳定 ' + Math.round(R.weights.con * 100) + '% … 加权。对手车手的能力值按它们的驾驶参数折算，只用于显示。</div>'; };
  /* ---------------- impl-9 说明、天气预报与风洞（数字全部来自 M2.* 与 M2.windTunnel：比赛用的同一个车辆模型） ---------------- */
  const WXN = k => (M2.WEATHER && M2.WEATHER.names[k]) || k;
  const STT_NAME = { auto: '自动（按预报选）', dry: '干地胎（赌雨停）', I: '半雨胎', W: '全雨胎' };
  const f1 = v => v.toFixed(1), f2 = v => v.toFixed(2), pc1 = v => (v * 100).toFixed(1) + '%', sig = v => (Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(3));
  const wxLaps = () => (S.mode === 'race' ? raceFormat().laps : 6);   // 与 sim.js 一致：练习按 6 圈的时间表
  // impl-10：概率写法（不说 0% / 100%，除非预报已经是确定的——写成 <1% / >99%）
  const pp = v => (v < 0.01 ? '<1%' : (v > 0.99 ? '>99%' : Math.round(v * 100) + '%'));
  let wxMemo = null;   // 车库里每次重绘都要读天气：同一个（天气、种子、圈数）只算一次（计划是确定的，按需延长不改变结果）
  const wxPlanNext = () => { if (S.weather === 'dry' || S.mode === 'event' || S.mode === 'diag') return null; const zt = wxzNext() ? wxzTrackId() : null, key = S.weather + '|' + seedNext() + '|' + wxLaps() + '|' + (zt || '-') + '|' + (wxRampNext() ? 'r' : '-');
    if (!wxMemo || wxMemo.key !== key) { const pl = M2.weatherPlan(S.weather, seedNext(), wxLaps(), wxRampNext()); if (zt && pl.kind !== 'dry') M2.wxz.attach(pl, M2.tracks[zt], seedNext(), null);   // P3：和比赛里同一个种子、同一条赛道挂分区（滑块缺省），预报与比赛一致
      wxMemo = { key, pl }; } return wxMemo.pl; };
  /* P3 雨按区下：车库天气说明里的一段（关着时为空） */
  const wxzNote = () => { if (!wxzNext()) return ''; const C = M2.WXZ12, pl = wxPlanNext(), Z = pl && pl.zn, T = M2.tracks[wxzTrackId()], b = M2.wxz.bounds(T), L = T.TOTAL;
    const f = Z ? Z.f : [b[0] / L, (b[1] - b[0]) / L, (L - b[1]) / L];   // 各区占一圈的比例（按“离哪个弯最近”切，不是三等分）
    return '<div class="note"><b>雨按区下</b>（开）：赛道分成 3 个区（分界在直道中间；这条赛道 1 / 2 / 3 区各占一圈的 ' + f.map(x => Math.round(x * 100) + '%').join(' / ') + '）。雨按本场种子定好的顺序一区一区推，每推一区相隔 ' + C.gap_s[0] + '–' + C.gap_s[1] + ' 秒；雨到一个区后约 ' + Math.round(M2.WEATHER.up_s * C.rise_k) + ' 秒由干变湿（雨越小越慢）；雨停也一区一区变干，先湿的先干。' +
      '<br><b>阵雨先下小，扩到新区才变大</b>：干开局的阵雨只在第 1 个区时，区内积水最多 ' + C.cap_v1[0] + '；扩到第 2 个区才放到 ' + C.cap_v1[1] + '；扩到第 3 个区才放开涨满。' +
      '<b>会扩到几个区说不准</b>：雨越大越容易扩开，但不一定（' + (pl && pl.v2 ? '赌天气' : '阵雨') + '平均：' + (av => '只淋 1 个区约 ' + Math.round(av[0] * 100) + '%，淋 2 个区约 ' + Math.round(av[1] * 100) + '%，盖满 3 个区约 ' + Math.round(av[2] * 100) + '%')(wxzAvg(pl)) + '）；预报只给概率，雨到了该扩的时候扩没扩，比赛里才揭晓。赌天气按雨强定，雨小只淋 1–2 个区。雨战、雨后转干盖满 3 个区。' +
      '<br>简化规则：只湿 1 个区干胎还是更快；湿 2 个区半雨更快；3 个区全湿全雨最快。雨每扩到一个新区，屏幕中间提示一句。' + (Z && Z.wetStart ? '<br>本场开局就湿：3 个区一开始都是湿的，只有变干按区推进。' : '') + '</div>'; };
  const wxFcNext = () => { const pl = wxPlanNext(); return pl ? M2.weatherForecast(pl, 0, 1, wxLaps()) : []; };
  /* P3（决策 12）：预报不知道雨会扩到几个区——车库里给出 1 / 2 / 3 个区的概率（与 AI、工程师用的是同一份） */
  /* 一场干开局的雨平均会扩到几个区（车库说明用）：v1 = 覆盖分数 m·u1 + (1 − m)·u2 的分布（两个均匀数之和，梯形）在 part_v1 处的累积；v2 = fc_prior_v2（实测） */
  const wxzAvg = pl => { const C = M2.WXZ12; if (pl && pl.v2) return C.fc_prior_v2.slice();
    const a = Math.min(C.cov_mix, 1 - C.cov_mix), b = Math.max(C.cov_mix, 1 - C.cov_mix), F = x => (x <= 0 ? 0 : x >= 1 ? 1 : (a < 1e-9 ? x : x <= a ? x * x / (2 * a * b) : x <= b ? (x - a / 2) / b : 1 - (1 - x) * (1 - x) / (2 * a * b)));
    const p1 = F(C.part_v1[0]), p2 = F(C.part_v1[1]); return [p1, p2 - p1, 1 - p2]; };
  const wxzOpen = pl => { const Z = pl && pl.zn; return !!(Z && !Z.wetStart && !Z.force && (pl.v2 || Z.uP != null)); };
  const ppz = v => (v <= 1e-9 ? '0%' : (v >= 1 - 1e-9 ? '100%' : pp(v)));
  const wxzCovLine = pl => { if (!wxzNext() || !pl || !pl.zn) return ''; if (!wxzOpen(pl)) return '<div class="muted">雨会扩到几个区：' + (pl.zn.wetStart ? '开局就湿，3 个区都是湿的' : '3 个区都会下') + '。</div>';
    const w = M2.wxz.covP(pl); return '<div class="muted">雨会扩到几个区：1 个区 ' + ppz(w[0]) + ' · 2 个区 ' + ppz(w[1]) + ' · 3 个区 ' + ppz(w[2]) + '。表里的数 = 这三种可能按概率加权的全场平均；雨到了该扩的时候扩没扩，比赛里才揭晓。</div>'; };
  /* impl-13 P2：雨先小后大 / 雨前大字预警的车库说明（两项都关着或没有天气时为空；数字读 M2.WX13 / M2.TUNE13 的缺省，实测数字来自 scripts/q13_window.js） */
  const wx13Note = () => { if (!wx13Next() || !(S.wxRamp || S.wxTell)) return ''; const X = M2.WX13, T = M2.TUNE13;
    return '<div class="note">' + (S.wxRamp ? '<b>雨先小后大</b>（开）：阵雨 / 赌天气落到你所在的区，先是毛毛雨——天色变暗、路面发亮、出现雨丝，雨点打车身的声音由小变大；走线积水慢慢涨，车旁的<b>雨钟</b>（小圆环）填满 = 你这一圈的走线该换半雨了（积水到 ' + pc(X.sw[0]) + '；再往后到 ' + pc(X.sw[1]) + ' 该换全雨）。' +
        '从开始下雨到该换半雨，脚本实测中位约 1.4 圈（至少经过一次维修入口）；填满以前干胎仍然最快。雨若只停在毛毛雨，雨钟停在半满以下。雨钟按默认车的交叉点算，改装过的车略有出入。' : '<b>雨先小后大</b>（关）：同 impl-12，雨一落地积水几秒内涨到该换胎。') +
      '<br>' + (S.wxTell ? '<b>雨前大字预警</b>（开）：预报认为雨会在第 N 圈来，从提前 ' + T.wx_warn_laps.def + ' 圈起每次过线，屏幕中间偏上出一行大字（约 2 秒淡出）并响一声。阵雨写“3 圈后下雨 / 下一圈下雨”；赌天气写“3 圈后可能下雨 60%”，概率每圈更新，降到 ' + pc(X.cancel_p) + ' 以下出一次“雨可能不来了”。雨落到赛道时再出一次“下雨了：几区先湿”，之后不再每圈提示；最后一圈不提示；自己开和车手开都一样。F4 透视里可以调提前圈数和门槛。' : '<b>雨前大字预警</b>（关）：同 impl-12，只有雨已经下了才有提示。') + '</div>'; };
  /* 一句话预报（车库菜单的值） */
  function wxBrief() {
    const pl = wxPlanNext(); if (!pl) return '';
    if (pl.v2) { const f2 = wxFcNext(); return M2.wx2.dayText(pl) + ' · 降雨 ' + f2.slice(0, 3).map(f => pp(f.p_rain)).join('/') + (pl.Wl0 > 0.05 ? ' · 开局湿 ' + pc(pl.Wl0) : ''); }
    const fc = wxFcNext(), rl = fc.filter(f => f.rain > 0).map(f => f.lap), k = pl.kind, pre = S.weather === 'random' ? '抽到' + WXN(k) + '：' : '';
    if (k === 'dry') return pre + '全场晴';
    if (k === 'shower') return pre + (rl.length ? '约第 ' + rl[0] + (rl.length > 1 ? '–' + rl[rl.length - 1] : '') + ' 圈有雨' : '中途有雨');
    if (k === 'rain') return pre + '开局积水' + (rl.length && rl.length < fc.length ? '，约第 ' + (rl[rl.length - 1] + 1) + ' 圈起雨停' : '，全场有雨');
    return pre + '开局积水，逐圈变干';
  }
  const tunnelOf = (parts, ride) => M2.windTunnel(Object.assign({}, M2.DEFAULT_PARTS, parts), ride || 'mid');
  /* 风洞网格（积水 0 / 0.4 / 0.85 三列）按积水线性插值的 R15 弯速：[干地胎, 半雨, 全雨] */
  const r15At = (W, w) => { const ws = W.grid.w; let j = 0; while (j < ws.length - 2 && w > ws[j + 1]) j++; const t = Math.max(0, Math.min(1, (w - ws[j]) / (ws[j + 1] - ws[j]))); return W.grid.r15.map(r => r[j] + (r[j + 1] - r[j]) * t); };
  const bestTyreAt = (W, w) => { const v = r15At(W, w); let b = 0; for (let i = 1; i < v.length; i++) if (v[i] > v[b] + 1e-9) b = i; return W.grid.tyres[b]; };
  function wxTable(fc, W) {
    if (!fc.length) return '';
    const cell = f => '<td style="background:rgba(42,123,214,' + (0.1 + 0.6 * f.Wl).toFixed(2) + ')">' + Math.round(f.Wl * 100) + '%' + (f.rain > 0 ? ' <b>雨</b>' : '') + '</td>';
    return '<table class="t small wxf"><tr><th>圈</th>' + fc.map(f => '<th>' + f.lap + '</th>').join('') + '</tr><tr><td>走线积水</td>' + fc.map(cell).join('') + '</tr>' +
      (W ? '<tr><td>弯速最快的胎</td>' + fc.map(f => '<td>' + tyreChip(bestTyreAt(W, f.Wl)) + '</td>').join('') + '</tr>' : '') + '</table>';
  }
  /* impl-10 赌天气：这台车的风洞交叉点（半径 15 弯速最快的胎随走线积水怎么换）与各雨强档对应的积水 */
  function wxCross(W) { const T = W.grid.tyres; let a = null, b = null; for (let i = 0; i <= 200; i++) { const w = i / 200, t = bestTyreAt(W, w); if (a == null && t !== T[0]) a = w; if (b == null && t === 'W') b = w; } return { a, b }; }
  function wx2Table(fc) {
    if (!fc.length) return '';
    const cell = p => '<td style="background:rgba(42,123,214,' + (0.08 + 0.62 * p).toFixed(2) + ')">' + pp(p) + '</td>';
    return '<table class="t small wxf"><tr><th>圈</th>' + fc.map(f => '<th>' + f.lap + '</th>').join('') + '</tr>' +
      '<tr><td>下雨</td>' + fc.map(f => cell(f.p_rain)).join('') + '</tr>' +
      '<tr><td>中雨以上</td>' + fc.map(f => cell(f.p_med)).join('') + '</tr>' +
      '<tr><td>大雨</td>' + fc.map(f => cell(f.p_heavy)).join('') + '</tr>' +
      '<tr><td>若下雨，是大雨</td>' + fc.map(f => f.p_rain > 0.02 ? cell(f.p_up) : '<td class="muted">—</td>').join('') + '</tr></table>';
  }
  function wx2Html() {
    const X = M2.WEATHER2, WX = M2.WEATHER, W2 = M2.wx2, pl = wxPlanNext(), Wt = tunnelOf(S.parts, S.ride), rg = r => r[0] + '–' + r[1], cx = wxCross(Wt), lv = X.lv;
    let h = '<h2>天气：赌天气' + (pl ? '（今天：' + W2.dayText(pl) + '）' : '') + '</h2><div class="note">' +
      '<b>雨强是连续变化的</b>：无雨 → 小雨 → 中雨 → 大雨，一档一档地来、一档一档地退，不会从晴天突然跳到大雨。参考 F1：小雨、中雨用<b>半雨胎</b>，大雨用<b>全雨胎</b>（具体的交叉点看下面这台车的风洞读数）。' +
      '<br><b>预报只给概率</b>：下雨的概率、中雨以上的概率、大雨的概率，以及“若下雨，是大雨”的概率。看不到定数。概率是按这个天气模型本身算出来的，不是随便编的数字；越近越准，越远越接近“这一天的气候”。<b>真实的天气在比赛里才揭晓</b>，换雨胎的时机要你自己赌：赌早了，干路面上雨胎过热掉速；赌晚了，湿路上吃滑水。每一场（重来 = 新种子）是不同的一天。' +
      '<br><b>积水不会随雨立刻变</b>：下雨时按 ' + rg(X.tau_fill) + ' 秒（每场抽签）的时间常数涨到这档雨对应的积水；雨小了或停了，先有 ' + rg(X.lag) + ' 秒的排水延迟才开始退，退的快慢每场抽签（×' + rg(X.dry_k) + '），积水越少退得越慢（湿印子）。走线（大家都走的那条）退得快 ×' + X.line_k + '，先干出一条干线，线外还是湿的。雨云要 ' + rg(X.tau_r) + ' 秒才飘到赛道上空，所以“已经压过来的雨”是确定的。' +
      '<br>积水超过 ' + pc(WX.aq_from) + ' 时还会<b>滑水</b>（车速、轮胎、离地高度、底盘都有影响，见风洞）。进站换雨胎：' + kn('Digit4') + ' 半雨　' + kn('Digit5') + ' 全雨。' +
      '<br><b>对手</b>：看的是同一份预报（不看真实天气），每个人有自己的冒险倾向——有人提前赌，有人等雨真的下来才换。</div>';
    if (pl) {
      h += '<h2>预报（概率，不是定数）</h2>' + wx2Table(wxFcNext()) + '<div class="muted">每格 = 那一圈的时间窗里“出现过这个雨强”的概率。“若下雨，是大雨”就是小雨转大雨这一类的概率。</div>' + wxzCovLine(pl);
      h += '<h2>开局路面</h2><div class="note">走线积水 <b>' + pc(pl.Wl0) + '</b>，线外 ' + pc(pl.W0) + '（发车前看得见路面，这一项是确定的）。</div>';
    }
    h += '<h2>这台车该穿什么（风洞：半径 15 弯速）</h2><table class="t small"><tr><th>雨强（起点）</th><th>一直下，积水涨到</th><th>F1 的对应</th><th>这台车最快</th></tr>' +
      [[1, lv.rain], [2, lv.med], [3, lv.heavy]].map(([i, r]) => { const w = W2.weq(r); return '<tr><td>' + X.names[i] + '</td><td>' + pc(w) + '</td><td>' + X.tyre_hint[i] + '</td><td>' + tyreChip(bestTyreAt(Wt, w)) + '</td></tr>'; }).join('') + '</table>' +
      '<div class="muted">按走线积水：' + (cx.a == null ? '干地胎全程最快' : '低于 ' + pc(cx.a) + ' 干地胎最快；') + (cx.a != null ? (cx.b == null ? '之后半雨最快' : (cx.b > cx.a + 0.01 ? pc(cx.a) + ' – ' + pc(cx.b) + ' 半雨最快；' : '') + '高于 ' + pc(cx.b) + ' 全雨最快') : '') + '。只比弯速，不含进站损失（约 ' + M2.ENGINEER.pit_loss_s + ' 秒）和磨胎。</div>';
    h += '<h2>发车用胎：' + STT_NAME[S.startTyre] + '</h2><div class="note">自动 = 按开局两圈预报的期望积水选（和不爱冒险的对手同一条规则）；干地胎 = 赌雨小或很快停；半雨 / 全雨 = 赌开局就是这个雨强。<br>' + M2.WET_TYRES.map(t => tyreChip(t.id) + ' <b>' + t.name + '</b>：' + t.desc).join('<br>') + '</div>';
    return h;
  }
  function wxHtml() {
    if (S.weather === 'gamble') return wx2Html() + wxzNote() + wx13Note();
    const WX = M2.WEATHER, pl = wxPlanNext(), W = tunnelOf(S.parts, S.ride);
    let h = '<h2>天气：' + WXN(S.weather) + (pl && S.weather === 'random' ? '（抽到 ' + WXN(pl.kind) + '）' : '') + '</h2><div class="note">' +
      '<b>晴</b>：与上一版相同。<b>阵雨</b>：比赛中段下一场雨。<b>雨战</b>：开局积水、下着雨，一半的场次中途雨停。<b>雨后转干</b>：开局积水、不再下雨，逐圈变干。<b>随机</b>：按本场种子从四种里抽。' +
      '<br>积水分两种：大家都走的<b>走线</b>（路中间 ±' + WX.line_w + '）和线外。下雨时一起涨；雨停后走线干得快 ' + WX.line_k + ' 倍，先干出一条“干线”——出了线就是湿的，走外线超车要付代价。' +
      '<br>轮胎抓地（积水 0 → 100%）：干地胎 ' + WX.m.dry.map(pc).join(' → ') + '；半雨 ' + WX.m.I.map(pc).join(' → ') + '；全雨 ' + WX.m.W.map(pc).join(' → ') + '（雨胎的基础抓地 = 中性胎）。雨胎在快干的路面上过热，磨损加快。' +
      '<br>积水超过 ' + pc(WX.aq_from) + ' 时还会<b>滑水</b>：车速超过滑水起始速度（看轮胎、离地高度、底盘，见风洞）后抓地再掉最多 ' + pc(WX.aq_k) + '。' +
      '<br>进站换雨胎：' + kn('Digit4') + ' 半雨　' + kn('Digit5') + ' 全雨（' + kn('KeyP') + ' 循环里也有）。对手按同一套积水规则换胎。</div>';
    h += wxzNote() + wx13Note();
    if (pl) h += '<h2>' + (wxzNext() && wxzOpen(pl) ? '预报（雨什么时候来是准的；会扩到几个区是概率）' : '预报（按本场的种子算，准确）') + '</h2>' + wxTable(wxFcNext(), W) + wxzCovLine(pl) + '<div class="muted">“弯速最快的胎”只比半径 15 弯的弯速（这台车的风洞网格按积水插值），不含进站损失（约 ' + M2.ENGINEER.pit_loss_s + ' 秒）和磨胎；什么时候换、换不换由你决定。</div>';
    h += '<h2>发车用胎：' + (S.weather === 'dry' ? '—' : STT_NAME[S.startTyre]) + '</h2>' + (S.weather === 'dry' ? '<div class="muted">晴天没有这一项。</div>' :
      '<div class="note">自动 = 按开局两圈的预报积水选（和对手同一条规则）；干地胎 = 用车库里的配方，赌雨很快停、走线很快干。<br>' + M2.WET_TYRES.map(t => tyreChip(t.id) + ' <b>' + t.name + '</b>：' + t.desc).join('<br>') + '</div>');
    return h;
  }
  const AIDS_TEXT = () => { const ST = M2.STEER, RL = M2.RACELINE || {};
    return '<h2>驾驶辅助：转向' + (S.steerAssist ? '辅助' : '直接') + ' · 走线' + (S.rlOn ? '开' : '关') + '</h2><div class="note">' +
      '<b>速度感应转向</b>（默认开，只作用于你自己开）：键盘只有“按 / 不按”。你上传的日志里一次按键中位 0.18 秒，而 0.15 秒就能打满 26.6°——高速弯里打满舵就是推头：你 41% 的行驶时间在推头 / 滑移、18% 的时间打满舵；车手开只有 6.3% 和 0%。' +
      '开了之后，按住方向键时车轮最多转到“这个车速下刚好用满抓地”的角度；转角 ' + ST.t_in + ' 秒建立、松开 ' + ST.t_rel + ' 秒平顺回正，几下短促点按能连成一段圆弧；往车尾滑出的反方向打（救车）不受限制；低速时照旧能打满。' +
      '车手和对手不用它：同一台车、同一个物理，只是你的按键换算成转角的方式不同。' +
      '<br><b>走线辅助</b>（默认开，只在你自己开时显示）：路面上画出外—内—外的走线（最小曲率，离路缘 ' + RL.margin + '），颜色按<b>你现在的车速</b>和前方每一点的极限弯速算：<b style="color:#3be673">绿</b> = 可以加速，<b style="color:#ffd633">黄</b> = 在极限上 / 准备收油，<b style="color:#ff3a2e">红</b> = 现在该刹车。每秒按你的车、轮胎磨损和积水重算一次。只是显示，不影响车辆、不进日志。' +
      '<br>离线检查：只看线的颜色开车的脚本（0.08 秒反应）一圈约 27 秒；不看线、按路况点按的脚本开转向辅助约 32 秒、不开约 49 秒。人会比脚本慢。</div>'; };
  /* impl-10 操控辅助说明：阈值全部来自 M2.ASSIST2；如实写明“没有真人试玩确认过手感” */
  const deg1 = r => (r * 180 / Math.PI).toFixed(0);
  const ASSIST2_TEXT = () => { const A = M2.ASSIST2, on = [S.assistEscort && '护航', S.assistSave && '稳车', S.assistCue && '记功'].filter(Boolean);
    return '<h2>操控辅助：' + (on.length ? on.join(' + ') : '全关') + '</h2><div class="note">' +
      '<b>要解决的问题</b>：键盘只有“按 / 不按”，不像真的第一视角那样能细腻地修正；贴身缠斗里一点点误差就是撞车，车尾甩出去就很难救回来。但完全替你兜底又会没有“差一点就撞上”的紧张。所以这里<b>不替你开车</b>，只在三个最容易毁掉一圈的瞬间帮一把，并把“刚好躲过”的瞬间放大给你看。只作用于你自己开的时候（车手开时不介入）。' +
      '<br><b>护航</b>：按两车现在的速度与转向，预测 ' + A.esc_tau + ' 秒后的位置。你正往一侧打方向、而那一侧 ' + A.esc_tau + ' 秒后会贴上别的车（前后 ' + A.esc_len + '、净横距 ' + A.esc_gap + ' 以内）时，这一侧的转向这一瞬间不生效。不替你转向、不替你刹车；比“并排保护”早一点（并排保护只看此刻有没有贴上），两个都开时取更严的；车速低于 ' + A.esc_vmin + ' 不介入。<b>代价</b>：转向被拦的那一瞬间车不会往里拐，弯里可能直接冲出去——脚本驾驶的 48 局对照里，你与别的车接触 2 次 → 1 次（样本太小，不能算“更安全”），冲出路面 3 次 → 6 次；真人会不会适应，没有测过。被拦时要自己松油 / 换线。' +
      '<br><b>稳车</b>：车尾滑移角 ≥ ' + deg1(A.save_beta) + '°、还在变大、而你没有在反打 → ' + A.save_s + ' 秒内自动往回反打（舵角限幅，不是满舵）并收油。有 ' + A.save_max + ' 次，每 ' + A.save_regen_s + ' 秒回 1 次，两次之间至少隔 ' + A.save_cool_s + ' 秒。你自己已经在反打时不插手。走的是同一套物理里的反打，不是直接把车拧正。<b>它的有效区间很窄</b>：只在滑移角 ' + deg1(A.save_beta) + '° ~ ' + deg1(M2.SLIDE.spin_at) + '° 之间有用；超过 ' + deg1(M2.SLIDE.spin_at) + '° 车已经进入打转，稳车救不了。不开稳车时车尾也会自己慢慢收回来（脚本测试里 3 秒内），稳车只是收得更快；你自己立刻反打比它还快一点，它的价值是“来不及反应”的那一下。' +
      '<br><b>记功</b>：<b>险过</b> = 与另一辆车擦着超过 / 被超过，净间隙 &lt; ' + A.nm_gap + '（车宽 ' + M2.CAR_BODY.width + '）而没有接触：弹字、提示音，' + A.nm_combo_s + ' 秒内连续险过叠加连击；缠斗规则开时还会给那辆对手加一点压迫值。<b>救回来了</b> = 车尾滑移角到过 ' + deg1(A.catch_beta) + '° 以上，又在 ' + A.catch_s + ' 秒内收回到 ' + deg1(A.catch_back) + '° 以内、没有打转（自己救的、稳车救的都算）。它们还会让镜头颤一下，车手开时切一个特写（见 设置 里的“电影镜头 / 镜头颤抖”）。' +
      '<br>全关 = 和 impl-9 一样。</div>' +
      '<div class="muted">这些阈值是脚本驾驶 + 数值检查定下来的（脚本很少滑到稳车阈值，只在撞路肩或过量油门时出现），<b>没有真人试玩确认过手感</b>。觉得介入太多或太少，可以只开一项或全关。</div>'; };
  /* impl-11 P3 踏板与牵引说明：参数来自 M2.PEDAL / M2.TRACTION；离线数字来自类人脚本（scripts/eval11_p3.js，10 种子 × 4 圈），不是真人 */
  const PEDAL_TEXT = () => { const PD = M2.PEDAL, TR = M2.TRACTION;
    return '<h2>踏板与牵引：踏板渐变' + (S.pedalOn ? '开' : '关') + ' · 牵引辅助' + (S.assistTraction ? '开' : '关') + '</h2><div class="note">' +
      '<b>要解决的问题</b>：键盘的 ' + kn('KeyW') + ' / ' + kn('KeyS') + ' 只有“按 / 不按”，满油门出弯车尾甩出去是最常见的失误。类人脚本（0.2 秒反应、至少按住 0.12 秒）自己开，车尾滑移约 38 次 / 分钟，几乎都起于满油门；AI 只有约 4 次，因为它每秒能切换踏板很多次。' +
      '<br><b>踏板渐变</b>（只作用于你自己开；AI 和车手开时不变）：按住 ' + kn('KeyW') + ' 立刻给 ' + pc(PD.thr_jump) + ' 的油门，' + PD.thr_ramp_s + ' 秒内升到 100%——<b>点一下 ≈ 半油门</b>，可以在出弯时“喂油”；松开 ' + PD.thr_out_s + ' 秒回 0。按住 ' + kn('KeyS') + ' ' + PD.brk_in_s + ' 秒到满刹；松开后刹车在 ' + PD.brk_out_s + ' 秒内逐渐退回（<b>循迹刹车</b>：可以带着一点刹车入弯）；退回中按 ' + kn('KeyW') + ' 立即取消。半油门时驱动力与滑行减速连续过渡，电部署只用一半的电。仪表踏板旁的两条细条：绿 = 你现在给的油门，红 = 刹车。' +
      '<br><b>牵引辅助</b>（只管出弯推尾，不管刹车、不管转向、不替你选线）：按着油门时，如果驱动力会让后轴超出抓地（后轴利用率 &gt; ' + TR.ur_cap + '），自动把驱动力收到刚好不甩（尾角不超过约 2°）。起作用时油门条变橙色。<b>只有一点点推进被收掉，不是限速。</b>' +
      '<br><b>离线数据（脚本驾驶，不是真人）</b>：车尾滑移 38.5 → 0.9 次 / 分钟，平均圈速 43.09 → 42.16 秒（不再因甩尾损失推进，反而快了 0.9 秒）。只开渐变、关牵引：滑移 30.4 次 / 分钟，圈速慢 0.6 秒——渐变给你更细的控制空间，但不替你不甩。关掉牵引辅助后，仍可以点按油门（半油门）自己控车尾。<b>牵引辅助会让你相对 AI 更快一点</b>，介意可以关。</div>' +
      '<div class="muted">这些数字是脚本驾驶 + 数值检查定下来的，<b>没有真人试玩确认过手感</b>。觉得油门“发飘”或辅助介入太多，可以关掉其中一项。</div>'; };
  /* impl-11 P4 比赛性格与发车位说明。如实写：电能博弈只有脚本评估，没有真人试玩确认；三个暂缓的隐患写在已知问题里 */
  const STY_DESC = {
    classic: () => '电能层关，规则与上一版（impl-10）相同：只有装了混动电驱时你自己的电推，以及缠斗规则里的超车能量。冲刺赛（3 圈）缺省用它。',
    energy: () => '每台车一块电池（车旁电量条；没电变红、电推中断，每圈能回收的电有上限）。过起终点线时离前车不到 ' + M2.ENERGY.det_gap_s + ' 秒 → 冲刺槽 +' + M2.ENERGY.ot.s + ' 秒（最多存 ' + M2.ENERGY.ot.bank + ' 秒，用完为止）。自己开：按住 ' + kn('ShiftLeft') + ' 全力部署，' + kn('KeyE') + ' 冲刺 / 暂停。车手开：' + kn('ArrowLeft') + ' ' + kn('ArrowRight') + ' 换部署图，' + kn('KeyF') + ' 换战术，' + kn('KeyE') + ' 现在就冲刺，' + kn('KeyQ') + ' 死守；车手会用无线电请示（每圈最多 1 次、每场最多 ' + M2.MANAGER.radio.max + ' 次，' + kn('KeyZ') + ' / ' + kn('KeyX') + ' 回答，' + M2.MANAGER.radio.timeout_s + ' 秒不答按车手性格选）。策略赛缺省用它。脚本评估里它比经典更“拉开”：领跑易手与赛道超车更少、前后车差距更大（不是更紧），好不好玩要真人说。',
    pack: () => { const PK = M2.STYLES.pack; return '电能博弈的全部规则，再加“大集团”的跟车：尾流减阻 ×' + PK.draft_gain + '（最多减 ' + pc(M2.DRAFT.max_reduction * PK.draft_gain) + '）、尾流最远 ' + M2.DRAFT.d_max + ' → ' + Math.round(M2.DRAFT.d_max * PK.d_max_k * 10) / 10 + '、弯里的脏空气（抓地损失与多磨胎）× ' + PK.dirty_k + '。想法：车群更紧、跟得住、超车更容易。<b>但脚本评估（车手代理开，不是真人）没有支持这个想法</b>：对手强度 1 时冠军与第 5 名的差距从 4.0 s 变成 7.8 s、超车更少、你的名次更差；对手强度 2 时差距也略大。它不是任何比赛形式的缺省，数据见《已知问题与测试结果》。'; },
    random: () => '开赛时按本场的随机种子，在 经典 / 电能博弈 / 大集团 里抽一种（单独的随机流，不影响其他抽签），倒计时里公布，结果页和日志里写明。按 ' + kn('KeyR') + ' 重来会换种子，所以会重新抽。',
  };
  const STYLE_TEXT = () => { const ST = M2.STYLES, sel = styleSel();
    return '<h2>比赛性格：' + STY_NAME(sel) + (S.rulesStyle == null ? '（' + raceFormat().name + '的缺省）' : '') + '</h2><div class="note">' + STY_DESC[sel]() + '</div>' +
      '<table class="t">' + ST.order.map(k => '<tr><td>' + (k === sel ? '<b>' + STY_NAME(k) + '</b>' : STY_NAME(k)) + '</td><td>' + STY_BRIEF[k] + '</td></tr>').join('') + '</table>' +
      '<div class="note">非“经典”时，缠斗规则（尾流 / 脏空气 / 侧向尾流 / 压迫）同时开，车库里的“缠斗规则”会注明。冲刺赛缺省经典，策略赛缺省电能博弈。</div>' +
      '<div class="muted"><b>电能博弈与经理层只有脚本评估</b>（车手代理开，不是真人），<b>没有真人试玩确认过手感与策略深度</b>。已知并暂缓处理的三个隐患：6 车赛里“听经理”和“全程进攻”的名次差拉不开；有一类车手（D2）全程进攻不是处处最优而经理没避开；“放他过”没测出收益。详见《已知问题与测试结果》第 0 节。想亲自检验：第一局听经理，第二局发车起锁死“进攻”，看后者是否“又爽又快、没电也没惩罚”（《真人试玩_流氓测试》）。</div>'; };
  const GRID_DESC = {
    last: () => '你在最后一格（缺省，与上一版相同）。',
    rank: () => { const SS = M2.STYLES.start; return '“排位的替代”（不是排位赛，没有排位圈）：每辆车按 ' + pc(SS.rank_top) + ' 极速 + ' + pc(SS.rank_corner) + ' 半径 15 的弯速（再乘车手抓地使用比例的平方根）打分，从高到低排发车格。你的车按你装的零件算（你自己开时，抓地比例取对手强度档；车手开时按车手能力）。排好的位置在倒计时里公布。'; },
    random: () => '按本场种子抽签排发车格（单独的随机流），倒计时里公布；有时你靠前，有时在末位。按 ' + kn('KeyR') + ' 重来会换种子，重新抽。',
  };
  const GRID_TEXT = () => '<h2>发车位：' + GRID_NAME(S.startPos) + '</h2><div class="note">' + GRID_DESC[S.startPos]() + '</div>' +
    '<table class="t">' + M2.STYLES.start.order.map(k => '<tr><td>' + (k === S.startPos ? '<b>' + GRID_NAME(k) + '</b>' : GRID_NAME(k)) + '</td><td>' + GRID_BRIEF[k] + '</td></tr>').join('') + '</table>' +
    '<div class="muted">发车位只在“短赛”里有；赛事挑战固定末位。引擎缺省是末位，界面缺省也是末位——是否改成别的缺省值等你试玩后决定（见交付说明）。脚本评估（车手代理开，不是真人）里，按排位发车比末位发车完赛名次好 0.4–0.75 名、赛道超车少约 5 次，差别在 16 个种子下只是勉强显著；数据见《已知问题与测试结果》。</div>';
  const BATTLE_TEXT = () => { const B = M2.BATTLE;
    return '<h2>缠斗规则：' + (S.battle ? '开' : '关') + '</h2><div class="note">所有车同一套规则（确定、可回放）。参考 F1 2026 的超车模式、NASCAR 的侧向尾流、GRID 的宿敌系统（见设计文档）。' +
      '<br><b>超车能量</b>：每次过起终点线时距前车不到 ' + B.ot_gap_s + ' 秒 → 这一圈能用一次（车旁出现青色标签）：' + B.ot_s + ' 秒附加功率 +' + B.ot_power + '、转速上限 +' + B.ot_vrev + '。这一圈不用就作废。自己开按 ' + kn('KeyE') + '；车手开时车手在直道上自动用，你按 ' + kn('KeyE') + ' = 现在就用。' +
      '<br><b>压迫</b>：后车贴在身后 ' + B.pr_gap_s + ' 秒内或与它并排，它的压力就往上涨（并排 ×' + B.pr_side + '，攻方越激进涨得越快）；涨满时抽签，中了就在下一个弯<b>刹晚冲大、车轮抱死冒烟</b>。顶住一次，下一次中签的概率更高——贴住同一辆车，它迟早会崩。车上的红色脉动光环和名牌下的红条就是压力。只作用于对手和你的车手；你自己开不会被强制失误（人自己会犯错）。' +
      '<br><b>侧向尾流</b>：攻方车头在守方后半车身旁时，守方阻力 +' + pc(B.sd_drag) + '、下压 −' + pc(B.sd_df) + '：并排时被压在后半段的那辆更吃亏。' +
      '<br><b>宿敌</b>：同一辆对手被你中等以上撞到 ' + B.nem_at + ' 次 → 成为宿敌：对你不让线、更早扑上来超车、守你守得更久、给你的压力 ×' + B.nem_pr + '。' +
      '<br><b>死守指令</b>（车手开，' + kn('KeyQ') + '）：' + B.q_s + ' 秒内车手更早封线、不让线，代价是弯速使用 −' + pc(B.q_grip) + '。' +
      '<br>并排时让线更晚（对方车身落后不超过原规则的 ' + pc(B.yield_ovl) + ' 才让），更多硬碰硬的并排。关：与上一版相同。' + (S.mode === 'race' && M2.STYLES && styleSel() !== 'classic' ? '<br><b>比赛性格不是“经典”时，本场一定开缠斗规则</b>（随机抽到非经典也一样）：尾流、脏空气、侧向尾流都在这一套里。' : '') + '</div>'; };
  /* 一组配置（零件 / 离地高度）的风洞读数对比 */
  function tunnelRows(list, curKey) {
    const B = tunnelOf({}, 'mid');
    return '<table class="t small"><tr><th></th><th>下压 / 阻力</th><th>极速</th><th>R15 干</th><th>R15 积水·全雨</th><th>跟车丢抓地</th><th>给后车乱流</th><th>滑水起始·全雨</th><th>路肩</th></tr>' +
      list.map(([key, label, W]) => '<tr' + (key === curKey ? ' style="color:#ffd54f"' : '') + '><td>' + label + (key === curKey ? '（当前）' : '') + '</td><td>' + sig(W.df) + ' / ' + sig(W.drag) + '</td><td>' + f1(W.top) + '</td><td>' + f2(W.grid.r15[0][0]) + '</td><td>' + f2(W.grid.r15[2][2]) + '</td><td>−' + pc1(W.follow_mu_loss14) + '</td><td>×' + f2(W.wake) + '</td><td>' + f1(W.aq.W) + '</td><td>' + (W.kerb === 0 ? '不罚' : '×' + f2(W.kerb / B.kerb)) + '</td></tr>').join('') + '</table>';
  }
  const tunnelCompare = cat => { const c = partCat(cat); return '<h2>风洞：' + c.name + '三种选择（离地 ' + M2.RIDE[S.ride].name + '）</h2>' + tunnelRows(c.options.map(o => [o.id, o.name, tunnelOf(Object.assign({}, S.parts, { [cat]: o.id }), S.ride)]), partId(S.parts, cat)); };
  const rideCompare = () => tunnelRows(M2.RIDE.order.map(r => [r, M2.RIDE[r].name, tunnelOf(S.parts, r)]), S.ride);
  /* 抓地上限随车速：机械抓地 + 下压 × v²（三档离地高度） */
  function gripSvg() {
    const L = M2.RIDE.order.map(r => [r, tunnelOf(S.parts, r)]), vmax = 20, cols = { low: '#ff6a5d', mid: '#ffd54f', high: '#6fb7ff' };
    const ymax = Math.max(...L.map(x => x[1].df_curve[0][1] + x[1].df * vmax * vmax)) * 1.05, X = v => (6 + v / vmax * 92).toFixed(1), Y = g => (48 - g / ymax * 44).toFixed(1);
    let s = '<svg viewBox="0 0 100 50" class="gsvg" preserveAspectRatio="none"><line x1="6" y1="48" x2="98" y2="48" stroke="#777" stroke-width="1" vector-effect="non-scaling-stroke"/>';
    for (const [r, W] of L) { const pts = []; for (let v = 0; v <= vmax; v += 1) pts.push(X(v) + ',' + Y(W.df_curve[0][1] + W.df * v * v)); s += '<polyline fill="none" stroke="' + cols[r] + '" stroke-width="' + (r === S.ride ? 3 : 1.5) + '" vector-effect="non-scaling-stroke" points="' + pts.join(' ') + '"/>'; }
    return '<div class="sub">抓地上限随车速（机械抓地 + 下压 × 速度²，横轴 0–' + vmax + '）：' + M2.RIDE.order.map(r => '<b style="color:' + cols[r] + '">' + M2.RIDE[r].name + '</b>').join(' ') + '</div>' + s + '</svg>';
  }
  const rideHtml = () => '<h2>离地高度：' + M2.RIDE[S.ride].name + '</h2><div class="note">' + M2.RIDE.order.map(r => '<b>' + M2.RIDE[r].name + '</b>：' + M2.RIDE[r].desc).join('<br>') +
    '<br>这是调校，不是零件：不进配置标识，赛中不能改；对手都是标准。</div>' + rideCompare() + gripSvg() + '<div class="muted">按 Enter 进风洞：同一张表里试空力、底盘和轮胎。</div>';
  /* L1/L2：新模块独立于旧 parts 预设及 replay rules；仅明确应用会原子更新车库。 */
  const vizState = () => ({ parts: Object.assign({}, M2.DEFAULT_PARTS, S.parts), ride: S.ride, readout: tunnelOf(S.parts, S.ride), inputs: M2.TUNNEL_VIZ.inputs });
  function vizApply(patchObj) {
    if (S.screen !== 'tunnel' || tunnelTrial) return { ok: false, rejected: ['screen'] };
    const done = M2.tunnelSetup.validate(patchObj, S);
    if (!done.ok) return done;
    S.parts = done.parts; S.ride = done.ride; S.preview = null;
    sev('tunnel_setup_apply', { parts: done.parts, ride: done.ride });
    render(); return done;
  }
  const vizReady = () => !!M2.tunnelUI;
  function tunnelVizHtml() {
    return M2.tunnelUI.html();
  }
  function tunnelVizMount() {
    if (!vizReady()) return; const el = $('pR').querySelector('#tunnelViz'); if (!el) return;
    try { M2.tunnelUI.mount(el, { state: vizState, wind: () => S.wind_physics === true, apply: vizApply, drive: startTunnelDrive }); } catch (e) { sev('tunnel_viz_error', { msg: String(e && e.message) }); el.textContent = '可视化出错：' + String(e && e.message); }
  }
  function tunnelHtml() {
    const parts = Object.assign({}, M2.DEFAULT_PARTS, S.parts), W = tunnelOf(parts, S.ride), WX = M2.WEATHER, it = items()[S.focus.tunnel || 0] || {}, B = tunnelOf({}, 'mid');
    let h = '<h2>读数：' + partName('aero', parts.aero) + ' · ' + partName('chassis', parts.chassis) + ' · 离地' + W.ride_name + '</h2><table class="t small">' +
      '<tr><td>下压系数 / 阻力系数</td><td><b>' + sig(W.df) + '</b> / ' + sig(W.drag) + '　升阻比 ' + f1(W.ld) + '</td></tr>' +
      '<tr><td>极速 / 尾流中极速</td><td>' + f1(W.top) + ' / ' + f1(W.top_draft) + '</td></tr>' +
      '<tr><td>干地弯速（半径 15 / 6）</td><td>' + f2(W.r15_dry) + ' / ' + f2(W.r6_dry) + '</td></tr>' +
      '<tr><td>跟车（速度 14，紧跟均衡尾翼的车）</td><td>总抓地 <b>−' + pc1(W.follow_mu_loss14) + '</b>　你给后车的乱流 ×' + f2(W.wake) + '　尾流减阻最多 ' + pc(W.draft_red) + '</td></tr>' +
      '<tr><td>路肩</td><td>' + (W.kerb === 0 ? '不受罚（电磁悬挂）' : '惩罚 ×' + f2(W.kerb / B.kerb)) + '</td></tr>' +
      '<tr><td>滑水起始速度（干地胎 / 半雨 / 全雨）</td><td>' + f1(W.aq.dry) + ' / ' + f1(W.aq.I) + ' / ' + f1(W.aq.W) + '<span class="sub">（积水 &gt; ' + pc(WX.aq_from) + ' 时，超过这个速度抓地再掉最多 ' + pc(WX.aq_k) + '）</span></td></tr></table>';
    const best = j => Math.max(...W.grid.r15.map(r => r[j]));
    h += '<h2>半径 15 弯速：轮胎 × 路面</h2><table class="t small"><tr><th></th><th>干</th><th>潮湿（积水 ' + pc(W.grid.w[1]) + '）</th><th>积水 ' + pc(W.grid.w[2]) + '</th></tr>' +
      W.grid.tyres.map((ty, i) => '<tr><td>' + tyreChip(ty) + ' ' + tyreName(ty) + '</td>' + W.grid.r15[i].map((v, j) => '<td>' + (v >= best(j) - 1e-9 ? '<b class="better">' + f2(v) + '</b>' : f2(v)) + '</td>').join('') + '</tr>').join('') + '</table>';
    h += it.tcat ? '<h2>' + partCat(it.tcat).name + '三种选择（离地' + W.ride_name + '）</h2>' + tunnelRows(partCat(it.tcat).options.map(o => [o.id, o.name, tunnelOf(Object.assign({}, parts, { [it.tcat]: o.id }), S.ride)]), parts[it.tcat]) : '<h2>三档离地高度</h2>' + rideCompare();
    h += gripSvg();
    h += '<div class="note"><b>怎么读</b>：低趴 = 地效下压，干地弯速最高、跟车几乎不丢下压（适合贴住前车施压），但最早滑水、压路肩更颠；高姿态 = 雨里最晚滑水、路肩随便骑，干地慢。高下压尾翼弯里快，但跟车丢得多，给后车的乱流也大（更难被跟住）；破风尾翼极速高、跟车丢得少、给后车的乱流也小。电磁悬挂不受路肩惩罚，滑水晚 ' + WX.aq_c1 + '。' +
      '<br>所有数字都由比赛里同一个车辆模型（carStepG1，离地高度的修正与比赛相同）算出：这里看到的差别就是赛道上的差别。</div>';
    h += tunnelVizHtml();
    return h;
  }
  /* 车库里光标所在选项（尚未装上）或光标所在预设对应的配置；没有预览时为 null */
  function previewCfg() {
    if (S.screen !== 'garage' || S.mode === 'diag') return null;
    const it = items()[S.focus.garage || 0] || {};
    if (it.cat && previewId(it.cat) !== partId(S.parts, it.cat)) return M2.resolveParts(Object.assign({}, S.parts, { [it.cat]: previewId(it.cat) }));
    if (it.preset) { const c = M2.resolveParts(Object.assign({}, M2.DEFAULT_PARTS, M2.PRESETS[S.presetIdx].parts)); return c.config_id === cfgFor().config_id ? null : c; }
    return null;
  }

  // ---------------- 布局 ----------------
  let layoutInfo = null;
  function layout() {
    const W = window.innerWidth, Hh = window.innerHeight;
    const sc = Math.min(W / CC.logical_w, Hh / CC.logical_h);
    const cw = Math.max(1, Math.floor(CC.logical_w * sc)), ch = Math.max(1, Math.floor(CC.logical_h * sc));
    Object.assign(stage.style, { width: cw + 'px', height: ch + 'px', left: Math.floor((W - cw) / 2) + 'px', top: Math.floor((Hh - ch) / 2) + 'px', fontSize: (sc * 30).toFixed(2) + 'px' });
    const dpr = window.devicePixelRatio || 1, cv = use3d ? canvas : canvas2d;
    if (use3d) R3.resize(cw, ch, dpr);   // 像素比上限 2
    else { canvas2d.width = Math.round(cw * dpr); canvas2d.height = Math.round(ch * dpr); }
    cv.style.width = cw + 'px'; cv.style.height = ch + 'px';
    layoutInfo = { window: [W, Hh], canvas_css: [cw, ch], canvas_px: [cv.width, cv.height], dpr, renderer: RENDERER, tooSmall: W < M2.WINDOW.min_w || Hh < M2.WINDOW.min_h };
    return layoutInfo;
  }
  layout();

  // ---------------- Run 管理 ----------------
  const mappedTime = wall => S.run && S.run.spec.q14 === true && M2.q14Clock ? M2.q14Clock.map(S.run, wall) : (wall - off) / 1000;
  function feed(inp, wallMs) {
    const run = S.run; if (!run) return null;
    inp.seq = seq++;
    const wasPaused = run.phase === 'PAUSED';
    const clock = run.spec.q14 === true && M2.q14Clock;
    const wasOpen = !!(run.q11 && run.q11.window && run.t >= run.q11.window.openT && run.t < run.q11.window.closeT);
    if (clock && run.spec.q16!==true && inp.raw_ts != null && inp.t_req !== null) inp.t_req = mappedTime(inp.raw_ts);
    const rec = run.handle(inp);
    if (clock) clock.inputDone(run, inp, rec, performance.now(), wasOpen);
    if (wasPaused && run.phase !== 'PAUSED' && !run.end) off = (inp.raw_ts != null ? inp.raw_ts : performance.now()) - run.t * 1000;
    if (inp.kind === 'key' && inp.type === 'keydown' && !inp.repeat && run.spec.q14 === true && M2.q14UI && M2.q14UI.onKeyFeedback) {
      M2.q14UI.onKeyFeedback({ code: inp.code, outcome: rec.decision, reason: rec.reason, wallMs: wallMs != null ? wallMs : performance.now() });
    }
    afterInput(rec);
    return rec;
  }
  let ins = null, insOwnRef = true;
  /* 对照圈：优先用“上一套不同配置”在这条赛道上的最快圈（看得出换零件的差别）；没有就用同一配置此前的最快圈。都是玩家自己开出来的圈。 */
  function pickRef() {
    const db = S.refLaps[S.run.spec.track], id = S.run.cfg.config_id; insOwnRef = true;
    if (!db) return;
    const other = db.order.filter(c => c !== id).slice(-1)[0];
    if (other) { ins.setRef(db.by[other], '上一套配置 ' + other + ' 的最快圈'); insOwnRef = false; }
    else if (db.by[id]) ins.setRef(db.by[id], '本配置此前最快圈');
  }
  function saveRef() {
    if (!ins || !ins.best || !S.run) return;
    const tr = S.run.spec.track, id = ins.configId, db = S.refLaps[tr] || (S.refLaps[tr] = { by: {}, order: [] });
    if (!db.by[id] || ins.best.time < db.by[id].time) db.by[id] = ins.best;
    db.order = db.order.filter(c => c !== id).concat([id]);
  }
  function viewRecord(why) {
    if (!curViews || !S.run) return;
    curViews.push(Object.assign({ k: S.run.k, why }, cam.describe(), { visible_ahead_at_vmax: cam.visibleAhead(playerTop(S.run)), v_ref: playerTop(S.run), quality: view.quality, effects: view.effects, renderer: RENDERER, window: layoutInfo.window, canvas_css: layoutInfo.canvas_css, canvas_px: layoutInfo.canvas_px, dpr: layoutInfo.dpr }));
  }
  // Trial borrows the normal driving UI but NEVER consumes seedNext / stores formal results or logs.
  let tunnelTrial = null;
  function startTunnelDrive(spec) {
    if (tunnelTrial || S.screen !== 'tunnel') return;
    M2.tunnelUI.dispose();
    tunnelTrial = { run: S.run, ins, curViews, off, seq, hudRun, rlCache, lastFrame, gapDetectWall,
      frames: Object.assign({}, frameStats), perf: { gap: PF.gap.slice(), draw: PF.draw.slice() } };
    if (M2.tunnelUI.state.tunnel_wind_link_q8 === true) tunnelTrial.tyreContext = M2.TYRE_CUR;
    S.run = new M2.Run(spec); ins = null; curViews = null; seq = 0; rlCache = null;
    hudRun = newHudRun(); off = performance.now(); lastFrame = null; gapDetectWall = -Infinity;
    S.screen = 'drive'; S.pauseSub = null; render();
  }
  function finishTunnelDrive() {
    const trial = S.run, saved = tunnelTrial;
    M2.tunnelUI.trialDone(M2.tunnelEngine.result(trial, M2.tunnelUI.state.setup));
    if (saved.tyreContext) M2.TYRE_CUR = saved.tyreContext;
    S.run = saved.run; ins = saved.ins; curViews = saved.curViews; off = saved.off; seq = saved.seq;
    hudRun = saved.hudRun; rlCache = saved.rlCache; lastFrame = saved.lastFrame; gapDetectWall = saved.gapDetectWall;
    Object.assign(frameStats, saved.frames); PF.gap = saved.perf.gap; PF.draw = saved.perf.draw;
    tunnelTrial = null; S.pauseSub = null; S.screen = 'tunnel'; tone.silence(); render();
  }
  function startRun(spec) {
    finalizeRun();
    S.runSeq += 1; seq = 0;
    const full = Object.assign({ run_id: sessionId + '-' + S.runSeq, too_small_at_start: layoutInfo.tooSmall }, spec);
    S.run = Q18F['q18.0.log'] ? new M2.Run(full) : new M2.Run(full, { recording: false });   // q18.0.log 关：Run 不录日志（观测对照用）
    q18FrameReset();
    q18MotionOf(S.run);
    if (DIAG_FAULT === 'sim') diagArmSimFault(S.run);   // 只在 ?diag_fault=sim 时
    S.seedNext = null;   // impl-9：这一场用掉了预先抽好的种子，下一场重新抽（车库里的预报随之更新）
    rlCache = null;
    // impl-10 收尾修正：走线几何（只与赛道有关、按赛道缓存、只是显示）首次计算在 Chrome 里约 185 ms；
    // 以前是在“第一次按 C 接管”那一帧同步算，加上当帧渲染会超过 250 ms 触发“画面卡顿”自动暂停。改为开赛时先算好（lastFrame 此时为 null，不计长帧）。
    try { if (S.rlOn && use3d && M2.raceline && full.mode !== 'diag') M2.raceline.geometry(S.run.T); } catch (e) { /* 只影响显示 */ }
    ins = M2.insight ? new M2.insight.Recorder(S.run.T, S.run.cfg.config_id) : null; if (ins && ins.on) pickRef();
    curViews = []; viewRecord('run_start');
    off = performance.now(); lastFrame = null; gapDetectWall = -Infinity;
    if (full.q14 === true && M2.q14Clock) M2.q14Clock.reset(S.run, off, 'run_start');
    S.pauseSub = null; S.screen = 'drive'; S.focus.pause = 0; S.preview = null;
    hudRun = newHudRun(); fbStart(full);   // impl-13 P4 D3：后台开影子比赛（同设置、一个键都不按）
    sev('run_start', { run_id: full.run_id, mode: full.mode, track: full.track, config_id: S.run.cfg.config_id, laps: full.laps, style: S.run.rulesStyle || undefined, grid_pos: S.run.gridOrder ? S.run.gridOrder.indexOf('P') + 1 : undefined });
    for (const id of (S.run.cfg.synergies || [])) S.found[id] = true;   // 组合图鉴：开过才记入
    render();
    if (full.q16 === true) { bcTrail = []; bcLastOk = null; bc('run_start'); }   // EXP-05 黑匣子（只 Q18 大奖赛路径）
  }
  function finalizeRun() {
    const run = S.run; if (!run || run._recorded || tunnelTrial) return;
    if (!run.end) run.handle({ kind: 'ui', action: 'to_garage', seq: seq++ });
    run._recorded = true; saveRef(); run._insight = ins && ins.on ? ins.summary() : null;
    S.runs.push(M2.replay.runRecord(run, { views: curViews, binds: Object.assign({}, S.binds), frames: Object.assign({}, frameStats), insight: run._insight, ...(Q18F['q18.0.frames'] ? { q18_frames: q18FramesOut() } : {}) }));
  }
  function specFor(mode) {
    if (mode === 'race') { const sp = Object.assign({ mode: 'race', track: raceTrack(), parts: Object.assign({}, S.parts), laps: raceFormat().laps }, raceExtras()), lv = aiLevel(); if (lv) sp.ai_level = lv.id; if (S.wind_physics && sp.track === 'loopB') sp.wind_physics = true; return sp; }
    if (mode === 'event') { const e = curEvent(); return Object.assign({ mode: 'race', track: e.track, parts: Object.assign({}, S.parts), laps: e.laps, ai_level: e.ai_level, ai_ids: e.ai_ids.slice(), wear_mul: e.wear_mul, event: e.id }, raceExtras(true)); }   // 赛事条件固定：晴天
    if (mode === 'diag') return { mode: 'diag', track: 'roadV1', parts: {} };   // 诊断：固定 M0 车辆，零件不适用（核心也会忽略）
    const sp = { mode: 'practice', track: S.practiceTrack, parts: Object.assign({}, S.parts), assist: { steer: !!S.steerAssist, escort: !!S.assistEscort, save: !!S.assistSave, cue: !!S.assistCue } }; pedalAids(sp); if (S.wear0 > 0) sp.wear0 = S.wear0; return wxExtras(sp);
  }
  // Frozen quick-start baseline from qa/matches/PLAN.json; ordinary garage specs stay unchanged; Q14 quick starts opt in explicitly.
  const Q11_QUICK_SPEC = {"mode":"race","track":"loopB","laps":12,"parts":{"tyre":"T0"},"incidents":"off","strategy":"manual","pilot":"driver","rules_style":"energy","battle":true,"lines":true,"duel":true,"tyre13":true,"pit_mand":true,"strat13":true,"punch13":true,"fb13":false,"fair_rng":true,"mgr_advice":true,"pit_style":true,"pit_boxes":true,"assist":{"side":true},"ai_level":1,"ai_ids":["AI-1","AI-2","AI-3","AI-4","AI-5"],"tyre_age14":true,"axle_u7":true,"pit_guard15":true,"axle_cycle15":true,"axle_care15":true,"wind_physics":true};
  function startQ11() {
    const wanted = qs.get('driver'), driver = (M2.DRIVERS || []).some(d => d.id === wanted) ? wanted : 'D2';
    const spec = Object.assign({}, Q11_QUICK_SPEC, { parts:Object.assign({}, Q11_QUICK_SPEC.parts), assist:Object.assign({}, Q11_QUICK_SPEC.assist), ai_ids:Q11_QUICK_SPEC.ai_ids.slice(), driver, seed:FIX_SEED != null ? FIX_SEED : 8, wind_physics:true, fb13:false, q11_duel:true });
    spec.q17=true; spec.q16=true; spec.q15=true; spec.q14=true; spec.q13=true; spec.q13_field=q13Field;
    if (R5_VARIANT === 'A' || R5_VARIANT === 'B') spec.q18_r5 = R5_VARIANT;
    if (R5_VARIANT === 'B') spec.q18_r5_grade_neutral = R5_GRADE_NEUTRAL;
    if (R6_MODE) spec.q18_r6 = R6_MODE;
    if (R7_MODE) spec.q18_r7 = R7_MODE;
    if (R8_ON) spec.q18_r8 = true;
    if (R9_ON) spec.q18_r9 = true;
    if (R10_ON) spec.q18_r10 = true;
    if (R11_ON) { spec.q18_r11 = true; spec.track = trackPick; if (trackPick !== 'loopB') spec.laps = M2.Q18R11.laps; if (R12_ON) spec.q18_r12 = true; if (E12_CANCEL) spec.q18_e12 = 'cancel'; if (LOCK12_OLD) spec.q18_lock12 = 'old';
      if (R12_ON) { spec.q18_ped13 = PED13; spec.q18_rescue13 = RESCUE13; spec.q18_ol13 = OL13; spec.q18_cmp13 = CMP13; } }   // R13: always explicit in the spec (a missing key = 5dc5 behaviour, for old logs)
    { const f = M2.q18Flags.simSpec(Q18F); if (Object.keys(f).length) spec.q18_flags = f; }   // Q18 四订单：影响模拟的开关显式写进 spec（全关 = 不写这个键 = 基线 spec）
    // 控制变量（P3）：?ai_level=0|1|2 固定对手强度；车手用已有的 ?driver=D1..D6，种子用已有的 ?seed=。全部写进日志。
    const lvQ = qs.get('ai_level'); if (lvQ != null && /^[012]$/.test(lvQ)) spec.ai_level = +lvQ;
    const sp11 = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, q13Field==='counter'?'SH':null));
    if (DIAG_LAPS && sp11.q18_r12 === true && sp11.laps === M2.Q18R11.laps) sp11.q18_diag_laps = DIAG_LAPS;   // DIAG-04 短场景（缺省没有这个键）
    startRun(sp11); document.body.focus();
  }
  /* Q18 R12: 2026 real-time tactical driving guide (title screen) */
  const guide12 = () => '<div class="q12-guide"><div class="q12-eyebrow">2026 F1 · 实时战术驾驶</div><h2>' + (PED13 === 'coast' ? '油门和刹车都在你手上：松 W 只是滑行，刹车只有 S' : '松手也能安全跑完，按键才是你的进攻') + '</h2>' +
    '<table class="keys"><tr><td><b>W</b></td><td>全油门；直道自动平翼减阻（X-MODE），进高速弯自动立翼' + (PED13 === 'coast' ? '。松开 = 0.2 秒内收油到 0，之后只滑行，不会替你刹车' : '') + '</td></tr>' +
    '<tr><td><b>S</b></td><td>重刹 + 强回电；对手冲深时一刀切内' + (PED13 === 'coast' && RESCUE13 === 'on' ? '。只有快要出界或撞墙（0.5 秒内）时才会有一次自动刹车，屏幕会显示「辅助介入」' : '') + '</td></tr>' +
    '<tr><td><b>A / D</b></td><td>换线；弯里按内侧键勾住路肩更快，松手自动回到走线</td></tr>' +
    '<tr><td><b>E</b></td><td>点一下 = 2.5 秒电推；离前车 1 秒内是 OVERTAKE 加强版。电要靠重刹和尾流挣回来，乱用会缺电（车尾灯红闪）</td></tr>' +
    '<tr><td><b>P</b></td><td>进站，自动选胎（剩 4 圈内换软胎）</td></tr>' +
    '<tr><td><b>C</b> / <b>空格</b></td><td>交给自动驾驶观战 / 暂停</td></tr></table>' +
    '<div class="note">读车体：尾翼亮绿 = 开翼加速；车尾紫闪 = 重刹回电；车底琥珀弧 = 后车逼近，红弧 = 有车并排。V 切换视角 · F10 本地复盘</div></div>';
  const q11Guide = () => {
    if (R5_VARIANT === 'B' && R6_MODE) {
      const drv = (M2.DRIVERS || []).find(d => d.id === (qs.get('driver') || 'D2')) || {}, lvId = /^[012]$/.test(qs.get('ai_level') || '') ? +qs.get('ai_level') : 1, lv = (M2.RACE.ai_levels.find(l => l.id === lvId) || {}).name || '';
      const tier = { p0: 'P0 · 对手解冻', p1: 'P0+P1 · 对手解冻 + 防守对已发生的进攻', p2a: 'P0+P1+P2(a) · 再加诚实走廊命名' }[R6_MODE];
      return '<div id="q11-guide" class="note"><div class="q15-kicker">Q18 R6 ｜ ' + tier + '</div><h2>先看对手做了什么，再决定按不按。</h2><div class="q15-choices"><b>A / ←</b> 沿赛道前方<b>向左</b>　<b>D / →</b> 沿赛道前方<b>向右</b><br><b>不按</b> 进攻时 = 继续跟车；防守时 = 让<br><b>E</b> 独立手动电推　<b>↑ / ↓</b> 调节节奏</div><p>进攻：你进入超车区并贴近后，前车会<b>做一次选择</b>——守内、切内一次、留在外侧，或放弃不加速。它只看两车的位置和速度，不看你的按键。<br>' + (R6_MODE === 'p0' ? '防守：本档沿用 R5 的预警与结算。' : '防守：只有后车<b>已经出线或错开车身</b>才会预警；封内（弯更紧、出弯慢）/ 守外（把内侧给他）/ 不按（让）。结算只写看得见的事实。') + '</p><div class="muted">本场条件：车手 ' + (drv.who || '—') + '（' + (drv.id || '—') + '）· 对手强度 ' + lv + ' · 换条件用地址栏 ?driver=D1..D6 &ai_level=0|1|2 &seed=数字 · 切档 ?r6=p0|p1|p2a|off</div><div class="muted">V 视角切换 · H 简化反馈 · Esc 暂停 · F10 本地复盘</div></div>';
    }
    if (R5_VARIANT === 'B') {
      return '<div id="q11-guide" class="note"><div class="q15-kicker">Q18 R5 · 方案 B（推荐候选）｜看路选线 · 单次提交</div><h2>先看车与路，再决定是否切线。</h2><div class="q15-choices"><b>A / ←</b> 沿赛道前方<b>向左</b>切线　<b>D / →</b> 沿赛道前方<b>向右</b>切线<br><b>不按</b> 保持当前原线 / 观望（无惩罚）<br><b>E</b> 独立手动电推　<b>↑ / ↓</b> 调节节奏（保胎 / 标准 / 进攻）</div><p>区外只显示对手占位与拉近事实，不给切线键。进入超车区或防守开放后，路面与提示统一按实际赛道左右呈现 1–2 条真可行走廊，单次按键即提交；同时按左右键或该侧无空道时直接拒单不执行。手动模式绝不自动进站，按 <b>1/2/3</b> 预约换胎、<b>0</b> 取消。</p><div class="muted">V 视角切换 · H 简化反馈 · Esc 暂停 · F10 本地复盘</div></div>';
    }
    if (R5_VARIANT === 'A') {
      return '<div id="q11-guide" class="note"><div class="q15-kicker">Q18 R5 · 方案 A（观察对照组）｜R4 原事务 + 车旁/边缘投影</div><h2>保留 R4 原交互，把关键对手与占位投回路面与车旁。</h2><div class="q15-choices"><b>J / 空格</b> 区内开启选线窗（窗内再按选中间/原线）<br><b>A / ←</b> 选内线　<b>D / →</b> 选外线<br><b>E</b> 独立手动电推　<b>↑ / ↓</b> 调节节奏</div><p>本版本完整保留 R4 授权、时机带、两步选线与物理结算，仅把最相关对手身份、占位/拉近方向与执行状态投射到车旁与屏边，供与方案 B 做同场景对照。</p><div class="muted">V 视角切换 · H 简化反馈 · Esc 暂停 · F10 本地复盘</div></div>';
    }
    return '<div id="q11-guide" class="note"><div class="q15-kicker">Q18 / 规定超车区间 · 仅呈现真可行路线</div><h2>先看近车事实，再在授权窗口提交。</h2><div class="q15-choices"><b>↑ / ↓</b> 调节节奏（保胎 / 标准 / 进攻）<br><b>E</b> 电推加速（独立手动）<br><b>J / 空格</b> 区间内开启选线 · 窗内选原线<br><b>A / ←</b> 内线　<b>D / →</b> 外线</div><p>每圈设有 3 个规定超车区间（主直道尾段 DRS / T3-T4 复合弯 / T5 重刹入弯）。仅绘制当前真可提交的安全路线，不显示不可行灰卡。手动模式绝不自动拉进维修区，按 <b>1/2/3</b> 预约换胎、<b>0</b> 随时取消。</p><div class="muted">V 视角切换 · Esc 暂停 · 1/2/3 换胎 · 0 取消 · F10 严格回放</div></div>';
  };

  function afterInput(rec) {
    if (!rec) return;
    if (rec.decision === 'accepted' || rec.decision === 'noted') {
      if (rec.reason === 'diag_toggle') S.diag = !S.diag;
      else if (rec.reason === 'export_request') exportLog();
      else if (rec.reason === 'sync_marker') flashUntil = performance.now() + 100;
    }
    if (rec.reason === 'menu_back') { if (S.pauseSub) { S.pauseSub = null; render(); } }
    checkRunEnd();
  }
  /* ---------------- Q18 DIAG-04 诊断层：不吞异常，出错就上屏 ----------------
   * 平时完全不出现、不改任何状态。一旦 checkRunEnd / frame / 按键 / exportLog / 全局报错抛出异常：
   *   1) console.error 原样输出（并在下一拍重新抛出同一个错误对象，控制台照样看到未捕获错误）；
   *   2) 屏幕最顶层弹出红框 #q18DiagOverlay：出错阶段、err.message、堆栈前几行、状态快照；
   *   3) 红框里有「进入简化结算」「导出诊断 JSON」按钮；F10 在出错后也走救援导出。
   * 能防：JS 抛错造成的 _handled=true 假死、帧循环中断（画面定格）、日志完全丢失。不能证明根因已消除；拦不住 GPU 进程 / 浏览器 / 系统级卡死。 */
  const diagErrs = [];
  const diagSafe = f => { try { return f(); } catch (e) { return 'ERR ' + (e && e.message); } };
  function diagState() {
    const run = S.run, P = run && diagSafe(() => run.player());
    return { build: M2.BUILD ? M2.BUILD.id : null, screen: S.screen, phase: run ? run.phase : null, _handled: run ? !!run._handled : null, _recorded: run ? !!run._recorded : null,
      end: run && run.end ? { reason: run.end.reason, ended_by: run.end.ended_by || null, waited_s: run.end.waited_s != null ? +(+run.end.waited_s).toFixed(2) : null } : null,
      t: run ? +(+run.t).toFixed(2) : null, k: run ? run.k : null, lap: P && P.lapTimes ? P.lapTimes.length : null, finished: P ? !!P.finished : null,
      pos: run ? diagSafe(() => { const st = run.standings(); const me = st.find(x => x.id === P.id); return me ? me.pos : null; }) : null,
      E: P && P.en ? +(P.en.E / P.en.cap).toFixed(3) : null, pulseUntil: run && run.r11 ? run.r11.pulseUntil : null, inPulse: run && run.r11 ? run.t < run.r11.pulseUntil : null,
      finishedN: run ? diagSafe(() => run.cars.filter(c => c.finished).length) : null, results: S.results.length, runs: S.runs.length, diag_laps: run && run.spec ? run.spec.q18_diag_laps || null : null,
      fault: DIAG_FAULT, url: location.search, focus: document.hasFocus(), hidden: document.hidden };
  }
  function diagEl() {
    let el = document.getElementById('q18DiagOverlay');
    if (el) return el;
    el = document.createElement('div'); el.id = 'q18DiagOverlay';
    // 按钮固定在标题下方（错误再多也不会被挤出可点区域）；错误正文单独滚动
    el.style.cssText = 'position:fixed;left:2%;top:2%;width:96%;z-index:2147483647;background:#b00000;color:#fff;border:4px solid #ffeb3b;box-sizing:border-box;' +
      'font:14px/1.45 Consolas,"Microsoft YaHei",monospace;padding:12px 16px;box-shadow:0 0 0 9999px rgba(0,0,0,.35);pointer-events:auto;text-align:left';
    el.innerHTML = '<div style="font-size:20px;font-weight:bold;margin-bottom:6px">游戏内部出错（已记录） · 请直接截这一屏，或点「导出诊断 JSON」</div>' +
      '<div style="margin-bottom:8px"><button type="button" id="q18DiagResult" style="font-size:16px;padding:6px 14px;margin-right:10px;cursor:pointer">进入简化结算</button>' +
      '<button type="button" id="q18DiagExport" style="font-size:16px;padding:6px 14px;margin-right:10px;cursor:pointer">导出诊断 JSON</button>' +
      '<button type="button" id="q18DiagHide" style="font-size:16px;padding:6px 14px;cursor:pointer">收起红框</button> <span id="q18DiagMsg" style="font-weight:bold;color:#ffeb3b"></span></div>' +
      '<div id="q18DiagBody" style="max-height:52vh;overflow:auto;white-space:pre-wrap"></div>';
    document.body.appendChild(el);
    // 点完立刻 blur：避免之后按 Enter 被浏览器当成再点一次按钮
    el.querySelector('#q18DiagResult').addEventListener('click', e => { e.stopPropagation(); e.currentTarget.blur(); diagRescueResult(); });
    el.querySelector('#q18DiagExport').addEventListener('click', e => { e.stopPropagation(); e.currentTarget.blur(); diagRescueExport(); });
    el.querySelector('#q18DiagHide').addEventListener('click', e => { e.stopPropagation(); e.currentTarget.blur(); el.style.display = 'none'; diagCorner(); });
    return el;
  }
  function diagCorner() {   // 红框收起后，角落保留一个鼠标可点的导出按钮
    let b = document.getElementById('q18DiagCorner');
    if (!b) { b = document.createElement('button'); b.id = 'q18DiagCorner'; b.type = 'button'; b.textContent = '出错 · 导出诊断 JSON（点此）';
      b.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483647;background:#b00000;color:#fff;border:3px solid #ffeb3b;font:15px "Microsoft YaHei",sans-serif;padding:8px 12px;cursor:pointer';
      b.addEventListener('click', e => { e.stopPropagation(); e.currentTarget.blur(); diagRescueExport(); }); b.addEventListener('contextmenu', e => { e.preventDefault(); const el = diagEl(); el.style.display = 'block'; });
      document.body.appendChild(b); }
    b.style.display = 'block';
  }
  function diagPaint() {
    const el = diagEl(), body = el.querySelector('#q18DiagBody');
    const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
    body.innerHTML = diagErrs.slice(-3).map(d => '<div style="border-top:1px solid #ff8;padding-top:4px;margin-top:4px"><b>出错阶段：' + esc(d.stage) + '</b>　次数 ' + d.count + '　（' + esc(d.wall) + '）\n' +
      '错误：' + esc(d.message) + '\n堆栈：\n' + esc(d.stack.slice(0, 6).join('\n')) + '\n状态：' + esc(JSON.stringify(d.state)) + '</div>').join('');
    el.style.display = 'block';
  }
  function diagReport(stage, err) {
    const e = err instanceof Error ? err : new Error(String(err && err.message || err));
    if (e.__q18diag) return; e.__q18diag = true;
    console.error('[Q18 DIAG] ' + stage + ':', err);
    const key = stage + '|' + e.message, last = diagErrs.find(d => d.key === key);
    let n = 1;
    if (last) { n = last.count += 1; last.state = diagSafe(diagState); if (last.count % 30 === 1 || last.count < 4) diagSafe(diagPaint); }
    else { diagErrs.push({ key, stage, message: String(e.message), stack: String(e.stack || '').split('\n').map(s => s.trim()).filter(Boolean), state: diagSafe(diagState), count: 1, wall: new Date().toISOString() }); diagSafe(diagPaint); bc('diag_error', { errMsg: stage + ': ' + e.message }); }
    if (n <= 3) setTimeout(() => { throw e; }, 0);   // 原样抛出（控制台仍是未捕获错误，同一错误前 3 次）；window.onerror 见到标记不会重复记录
  }
  window.addEventListener('error', ev => { const er = ev.error || new Error(String(ev.message || 'window error') + ' @' + (ev.filename || '') + ':' + (ev.lineno || '')); if (er && er.__q18diag) return; diagReport('window.onerror', er); });
  window.addEventListener('unhandledrejection', ev => { const er = ev.reason instanceof Error ? ev.reason : new Error('unhandledrejection: ' + String(ev.reason)); if (er.__q18diag) return; diagReport('unhandledrejection', er); });
  /* 分块安全序列化：完整日志失败时逐块单独序列化，坏块只写错误字符串，不让整份报废 */
  function diagJSON(v) { const seen = new WeakSet(); return JSON.stringify(v, (k, x) => { if (typeof x === 'bigint') return String(x); if (typeof x === 'function') return undefined; if (x && typeof x === 'object') { if (seen.has(x)) return '[circular]'; seen.add(x); } return x; }); }
  function diagRescueExport() {
    const msg = t => { const m = document.getElementById('q18DiagMsg'); if (m) m.textContent = t; };
    const parts = [], add = (name, f) => { let s; try { s = diagJSON(f()); if (s === undefined) s = 'null'; } catch (e) { s = JSON.stringify('[ERR ' + name + '] ' + (e && e.message)); } parts.push(JSON.stringify(name) + ':' + s); };
    add('diag', () => ({ kind: 'q18_diag_rescue', note: 'DIAG-04 救援导出：errors = 屏幕红框记录；full_log = 正常 F10 日志（若它本身出错则改为下面的分块）', errors: diagErrs, state: diagState(), exported_at: new Date().toISOString(), ua: navigator.userAgent }));
    let fullOk = false;
    try { const s = diagJSON(buildLog()); parts.push('"full_log":' + s); fullOk = true; } catch (e) { parts.push('"full_log":' + JSON.stringify('[ERR buildLog] ' + (e && e.message) + ' | ' + String(e && e.stack || '').split('\n').slice(0, 4).join(' / '))); }
    if (!fullOk) {
      const run = S.run;
      add('run_spec', () => run && run.spec); add('run_end', () => run && run.end ? Object.assign({}, run.end, { summary: undefined }) : null);
      add('run_end_summary', () => run && run.end ? run.end.summary : null); add('run_summary_now', () => run ? run.summary() : null);
      add('standings', () => run ? run.standings() : null); add('inputs', () => run ? run.log.inputs : null); add('events_tail', () => run ? run.log.events.slice(-3000) : null);
      add('trace_tail', () => run ? run.log.trace.slice(-1200) : null); add('runs_done', () => S.runs.map(rr => ({ spec: rr.spec, end: rr.end ? Object.assign({}, rr.end, { summary: undefined }) : null })));
      add('results', () => S.results.map(r => Object.assign({}, r, { prev: undefined, prevSame: undefined }))); add('session_events', () => S.sessionEvents); add('frames', () => frameStats);
    }
    try {
      const blob = new Blob(['{' + parts.join(',') + '}'], { type: 'application/json' }), a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'q18_diag_' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      msg('已导出 ' + a.download + (fullOk ? '（含完整日志）' : '（完整日志出错，已分块导出）'));
    } catch (e) { msg('导出失败：' + (e && e.message)); console.error('[Q18 DIAG] rescue export', e); }
  }
  function diagRescueResult() {
    const msg = t => { const m = document.getElementById('q18DiagMsg'); if (m) m.textContent = t; };
    const run = S.run; if (!run) { msg('没有进行中的比赛'); return; }
    try { if (!run.end) feed({ kind: 'ui', action: 'finish_now' }); } catch (e) { diagReport('rescue.finish_now', e); }
    // 模拟推进本身坏了（finish_now 也要先推进）：不再推进，直接在当前 tick 结束本场（_endRun 只记账、不推进），原因记为 diag_rescue
    try { if (!run.end) run._endRun('diag_rescue', { ended_by: 'diag_rescue', diag_errors: diagErrs.length }); } catch (e) { diagReport('rescue.endRun', e); }
    try { if (run.end && !run._handled) { checkRunEnd0(); if (S.screen === 'result') { msg('已进入结算'); return; } } } catch (e) { diagReport('rescue.checkRunEnd', e); }
    try {   // 最简结算：不再依赖完整结果面板里的计算
      try { finalizeRun(); } catch (e) { diagReport('rescue.finalizeRun', e); }
      const sum = (run.end && run.end.summary) || run.summary();
      const res = { run_id: run.spec.run_id, mode: run.spec.mode, track: run.spec.track, laps: run.spec.laps, parts: run.spec.parts, ai_level: run.spec.ai_level, config_id: run.cfg.config_id,
        reason: run.end ? run.end.reason : 'diag_rescue', summary: sum, ai_ids: run.spec.ai_ids, spec: respec(run.spec), diag_rescue: true, prev: null, prevSame: null, best: null,
        wear_mul: run.spec.wear_mul, wear0: run.spec.wear0, event: null, ui_mode: run.spec.mode, view: Object.assign({ renderer: RENDERER }, view), insight: null };
      res.camera = diagSafe(camText); res.offroad = (() => { try { return offroadStats(run); } catch (e) { return { n: 0, t: 0 }; } })();
      run._handled = true; S.results.push(res); S.lastResult = res; S.resultTab = 'overview'; S.screen = 'result'; S.focus.result = 0;
      try { render(); msg('已进入简化结算（救援）'); }
      catch (e) { diagReport('rescue.render', e); msg('结算页面板渲染出错（已记入红框）：仍可点「导出诊断 JSON」，或按 Esc / 回车返回菜单'); }
    } catch (e) { diagReport('rescue.result', e); msg('简化结算也失败了：请点「导出诊断 JSON」'); }
  }
  /* 故障注入用：玩家处在最后一圈、离终点线不到 30 m（只在 ?diag_fault= 时被调用） */
  function diagNearLine(run) { try { const P = run.player(), T = run.T; return !P.finished && P.passes === run.passesToFinish - 1 && T.fwd(P.s, T.gates[0].s) < 30; } catch (e) { return false; } }
  /* ?diag_fault=sim：把这一场 Run 实例的 advanceTo 换成“压线前 30 m 起每次都抛错”——帧循环和按键（含 F10 之前的推进）同时失败，最接近制作人看到的定格 */
  function diagArmSimFault(run) {
    if (DIAG_FAULT !== 'sim' || !run || run._diagSimArmed) return; run._diagSimArmed = true;
    const orig = run.advanceTo.bind(run);
    run.advanceTo = function (t) { if (!run.end && diagNearLine(run)) throw new Error('diag_fault=sim：模拟压线前模拟推进持续抛错（故障注入，仅地址栏 ?diag_fault=sim）'); return orig(t); };
  }
  /* ---------------- Q18 EXP-05 自动黑匣子（零打扰）----------------
   * 只在关键状态跃迁时同步覆写 localStorage['q18_last_breadcrumb']（< 1KB）；不进日志、不进 spec、不改模拟，回放格式不变。
   * 下次打开页面：若上一局停在「末圈 / 已冲线 / 已结束 / 进入结算判定」却没到结算页，或停在「导出开始」没「导出完成」，
   * 把它存进 localStorage['q18_prev_unclean_end']（最近 3 条），角落给一个不挡操作的提示，可一键导出这几百字节。 */
  const BC_KEY = 'q18_last_breadcrumb', BC_PREV = 'q18_prev_unclean_end';
  const BC_UNCLEAN = { last_lap: '未判定完赛（停在末圈）', player_finished: '已冲线、未进结算', run_ended: '比赛已结束、未进结算', check_enter: '已进入结算判定、未显示结算页', export_start: '开始导出、导出未完成' };
  let bcTrail = [], bcLastOk = null;
  function bc(stage, extra) {
    try {
      const run = S.run, P = run ? diagSafe(() => run.player()) : null, sp = run ? run.spec : null;
      const pos = run && P && typeof P === 'object' ? diagSafe(() => { const me = run.standings().find(x => x.id === P.id); return me ? me.pos : null; }) : null;
      const isErr = stage === 'diag_error' || stage === 'webgl_lost';
      if (!isErr) bcLastOk = stage;
      bcTrail.push(stage + '@' + (run ? (+run.t).toFixed(1) : '-')); if (bcTrail.length > 8) bcTrail = bcTrail.slice(-8);
      const o = { v: 1, build: M2.BUILD ? M2.BUILD.id : null, run_id: sp ? sp.run_id : null, track: sp ? sp.track : null,
        laps_target: sp ? (sp.q18_diag_laps || sp.laps || null) : null, lap_done: P && P.lapTimes ? P.lapTimes.length : null, pos: typeof pos === 'number' ? pos : null,
        phase: run ? run.phase : null, screen: S.screen, _handled: run ? !!run._handled : null, ended_by: run && run.end ? (run.end.ended_by || run.end.reason || null) : null,
        stage, last_ok: bcLastOk, t: run ? +(+run.t).toFixed(2) : null, ts: new Date().toISOString(), errMsg: null, trail: bcTrail.slice() };
      if (extra) Object.assign(o, extra);
      if (o.errMsg) o.errMsg = String(o.errMsg).slice(0, 160);
      let s = JSON.stringify(o); if (s.length > 1000) { o.trail = o.trail.slice(-3); s = JSON.stringify(o); }
      localStorage.setItem(BC_KEY, s);
    } catch (e) { /* 黑匣子只是留证：localStorage 不可用时静默跳过，绝不影响游戏 */ }
  }
  /* 每次 checkRunEnd 之前调用（帧循环推进之后、每次按键之后）：只在跃迁那一刻写一次 */
  function bcTick() {
    const run = S.run; if (!run || run.spec.q16 !== true) return;
    const m = run._bc || (run._bc = {}), P = run.player(), tgt = run.spec.q18_diag_laps || run.spec.laps || 0;
    if (!m.last && tgt && P.lapTimes && P.lapTimes.length >= tgt - 1 && !P.finished) { m.last = 1; bc('last_lap'); }
    if (!m.fin && P.finished) { m.fin = 1; bc('player_finished'); }
    if (!m.end && run.end) { m.end = 1; bc('run_ended'); }
  }
  function bcBoot() {
    try {
      const raw = localStorage.getItem(BC_KEY); if (!raw) return;
      const b = JSON.parse(raw), k = b && (b.stage === 'diag_error' || b.stage === 'webgl_lost' ? b.last_ok : b.stage);
      if (b && BC_UNCLEAN[k]) {
        b.verdict = BC_UNCLEAN[k]; b.found_at = new Date().toISOString();
        let list = []; try { list = JSON.parse(localStorage.getItem(BC_PREV) || '[]'); if (!Array.isArray(list)) list = []; } catch (e) { list = []; }
        list.push(b); localStorage.setItem(BC_PREV, JSON.stringify(list.slice(-3)));
        bcNotice(b);
      }
      localStorage.setItem(BC_KEY, JSON.stringify({ v: 1, stage: 'page_load', build: M2.BUILD ? M2.BUILD.id : null, ts: new Date().toISOString() }));
    } catch (e) { /* 同上 */ }
  }
  function bcExport() {
    try {
      const data = { kind: 'q18_blackbox', note: 'EXP-05 自动黑匣子：上一局（或最近 3 局）没有正常走到结算 / 导出完成时，最后停在哪一步', build_now: M2.BUILD ? M2.BUILD.id : null,
        exported_at: new Date().toISOString(), ua: navigator.userAgent, prev_unclean_end: JSON.parse(localStorage.getItem(BC_PREV) || '[]'), last_breadcrumb: JSON.parse(localStorage.getItem(BC_KEY) || 'null') };
      const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'q18_blackbox_' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      const m = document.getElementById('q18BbMsg'); if (m) m.textContent = '已导出 ' + a.download;
    } catch (e) { const m = document.getElementById('q18BbMsg'); if (m) m.textContent = '导出失败：' + (e && e.message); }
  }
  function bcNotice(b) {
    const el = document.createElement('div'); el.id = 'q18Blackbox';
    el.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483646;max-width:440px;background:rgba(20,20,24,.92);color:#ffd54f;border:2px solid #ffb300;border-radius:6px;font:13px/1.5 "Microsoft YaHei",sans-serif;padding:8px 10px;pointer-events:auto';
    const esc = s => String(s == null ? '—' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
    el.innerHTML = '<b>上一局没有正常结束</b>：' + esc(b.verdict) + '（' + esc(b.track) + ' 第 ' + esc(b.lap_done) + '/' + esc(b.laps_target) + ' 圈' + (b.errMsg ? '，有报错' : '') + '）<br>' +
      '<button type="button" id="q18BbExport" style="margin-top:4px;margin-right:8px;cursor:pointer">导出黑匣子（几百字节）</button><button type="button" id="q18BbClose" style="cursor:pointer">知道了</button> <span id="q18BbMsg"></span>';
    document.body.appendChild(el);
    el.querySelector('#q18BbExport').addEventListener('click', e => { e.stopPropagation(); e.currentTarget.blur(); bcExport(); });
    el.querySelector('#q18BbClose').addEventListener('click', e => { e.stopPropagation(); e.currentTarget.blur(); el.remove(); });
  }
  canvas.addEventListener('webglcontextlost', () => bc('webgl_lost', { errMsg: 'webglcontextlost' }));
  function checkRunEnd() { try { bcTick(); } catch (e) { /* 留证不影响结算 */ } try { checkRunEnd0(); } catch (e) { diagReport('checkRunEnd', e); } }
  function checkRunEnd0() {
    const run = S.run; if (!run || !run.end || run._handled) return;
    bc('check_enter');
    run._handled = true;
    if (tunnelTrial) { finishTunnelDrive(); return; }
    const r = run.end.reason, spec = run.spec;
    tone.silence();
    if (r === 'restart') { finalizeRun(); startRun(respec(spec)); return; }
    finalizeRun();
    if (r === 'to_garage') { S.screen = spec.q16===true?'title':'garage'; render(); return; }
    if (r === 'researcher_end') { endSession(); return; }
    // 结果
    const sum = run.end.summary;
    if (DIAG_FAULT === 'end') throw new Error('diag_fault=end：模拟结算面板计算中途抛错（故障注入，仅地址栏 ?diag_fault=end）');
    const res = { run_id: spec.run_id, mode: spec.mode, track: spec.track, laps: spec.laps, parts: spec.parts, ai_level: spec.ai_level, config_id: run.cfg.config_id, reason: r, summary: sum,
                  ai_ids: spec.ai_ids, wear_mul: spec.wear_mul, wear0: spec.wear0, event: spec.event || null, ui_mode: spec.event ? 'event' : spec.mode,
                  camera: camText(), view: Object.assign({ renderer: RENDERER }, view), offroad: offroadStats(run), insight: run._insight || null,
                  spec: respec(spec) };   // impl-9：“再来一次”沿用这一场的全部设置（事故、车手、辅助、缠斗、天气、离地高度；种子重抽）
    S.resultTab = 'overview';
    const key = spec.mode + '|' + spec.track + (spec.laps ? '|' + spec.laps : '') + (spec.event ? '|' + spec.event : '') + (spec.wear0 ? '|w' + spec.wear0 : '') + '|' + run.cfg.config_id;
    const same = S.results.filter(x => x.mode === spec.mode && x.track === spec.track && (x.laps || null) === (spec.laps || null) && (x.event || null) === (spec.event || null) && (x.wear0 || null) === (spec.wear0 || null));
    res.prev = same.filter(x => x.config_id !== res.config_id).slice(-1)[0] || null;   // 上一次“不同配置”的驾驶：用来看出换零件的效果
    res.prevSame = same.filter(x => x.config_id === res.config_id).slice(-1)[0] || null;
    const val = resultValue(res);
    if (val != null && (S.best[key] == null || val < S.best[key])) { S.best[key] = val; res.newBest = true; }
    res.best = S.best[key] == null ? null : S.best[key];
    if (spec.event) {   // impl-6 赛事：过关判定（完赛且名次 ≤ goal.pos），通过后解锁下一站
      const e = EVS().find(x => x.id === spec.event), me = sum.standings ? sum.standings.find(x => x.isPlayer) : null, o = S.evRes[e.id] || (S.evRes[e.id] = { passed: false, bestPos: null, tries: 0 });
      const passed = !!(sum.finished && me && me.pos <= e.goal.pos); o.tries += 1; res.evFirstPass = passed && !o.passed; if (passed) o.passed = true;
      if (sum.finished && me && (o.bestPos == null || me.pos < o.bestPos)) o.bestPos = me.pos;
      res.evPass = passed; sev('event_result', { id: e.id, passed, pos: me ? me.pos : null, finished: !!sum.finished, config_id: res.config_id });
    }
    S.results.push(res);
    if (fbSh && fbSh.run === S.run) fbByRes.set(res, fbSh.ctl);   // impl-13 P4 D3：结果页要拿影子的结果
    S.lastResult = res; S.screen = 'result'; S.focus.result = 0;
    render();
    bc('result');
  }
  function resultValue(res) {   // 只用于“同配置本会话最好”展示；辅助完成不计
    const s = res.summary;
    if (res.mode === 'race') return s.finished && s.recoveries === 0 ? s.finish_t : null;
    if (res.mode === 'diag') return res.reason === 'finish' ? s.finish_t : null;
    if (!M2.tracks[res.track].closed) return res.reason === 'finish' && s.recoveries === 0 ? s.finish_t : null;
    const un = s.lap_times.filter(l => !l.assisted).map(l => l.t);
    return un.length ? Math.min(...un) : null;
  }
  function offroadStats(run) {
    let n = 0, ks = null, tot = 0;
    for (const e of run.log.events) { if (e.car !== 'P') continue; if (e.type === 'offroad_start') { n++; ks = e.k; } if (e.type === 'offroad_end' && ks != null) { tot += (e.k - ks) * H; ks = null; } }
    if (ks != null) tot += (run.k - ks) * H;
    return { n, t: tot };
  }
  function endSession() { finalizeRun(); S.run = null; S.ended = true; S.screen = 'ended'; sev('session_end', {}); render(); }

  // ---------------- 日志 ----------------
  function buildLog() {
    const runs = S.runs.slice();
    if (S.run && !S.run._recorded && !tunnelTrial) runs.push(M2.replay.runRecord(S.run, { views: curViews, binds: Object.assign({}, S.binds), in_progress: true, insight: ins && ins.on ? ins.summary() : null, ...(Q18F['q18.0.frames'] ? { q18_frames: q18FramesOut() } : {}) }));
    return M2.replay.sessionLog(runs, {
      q18_flags: Object.assign({}, Q18F),
      session: { id: sessionId, wall_start_iso: wallStartIso, exported_at_perf_ms: performance.now() },
      env: { userAgent: navigator.userAgent, dpr: window.devicePixelRatio, inner: [window.innerWidth, window.innerHeight], screen: [screen.width, screen.height], url: location.href.split('?')[0] },
      layout: layoutInfo, frames: Object.assign({}, frameStats), session_events: S.sessionEvents, results: S.results.map(r => Object.assign({}, r, { prev: undefined, prevSame: undefined })), events: S.evRes,
      view: Object.assign({ renderer: RENDERER, fallback_reason: use3d ? null : R3.reason, info: use3d ? R3.info() : null }, view), camera: cam.describe(), camera_constants: C3,
      page13: { prox12: M2.PROX12 !== false, cam12: cam.cam12 || null, ped13: PED13, rescue13: RESCUE13, ol13: OL13, cmp13: CMP13 }, cmp13: M2.r13Cmp ? M2.r13Cmp.summary() : null,   // R13：页面级开关 + 可比层记录
    });
  }
  function exportLog() {
    if (diagErrs.length) { diagRescueExport(); return; }   // DIAG-04：已经出过错 → 走救援导出（含错误栈 + 能拿到的全部数据）
    try { exportLog0(); } catch (e) { diagReport('exportLog', e); diagRescueExport(); }
  }
  function exportLog0() {
    bc('export_start');
    if (DIAG_FAULT === 'log') throw new Error('diag_fault=log：模拟 buildLog 序列化失败（故障注入，仅地址栏 ?diag_fault=log）');
    const blob = new Blob([JSON.stringify(buildLog())], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'm2_log_' + wallStartIso.replace(/[:.]/g, '-') + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    S.lastExport = new Date().toLocaleTimeString(); sev('export', {});
    bc('export_ok'); render();
  }

  // ---------------- 菜单系统 ----------------
  function items() { const d = SCREENS[S.screen === 'drive' ? 'pause' : S.screen]; return d ? d.items().filter(Boolean) : []; }
  function curFocusKey() { return S.screen === 'drive' ? (S.pauseSub ? 'pauseSub' : 'pause') : S.screen; }
  function moveFocus(dir) { const it = items(), k = curFocusKey(); if (!it.length) return; let i = S.focus[k] || 0; for (let n = 0; n < it.length; n++) { i = (i + dir + it.length) % it.length; if (!it[i].disabled) break; } S.focus[k] = i; S.preview = null; render(); }
  function activate(i, how) {
    const it = items()[i]; if (!it || it.disabled) return;
    S.focus[curFocusKey()] = i;
    if (how === 'left' && it.left) it.left(); else if (how === 'right' && it.right) it.right(); else if (how === 'enter') { if (it.act) it.act(); else if (it.right) it.right(); }
    render();
  }
  function back() { const d = SCREENS[S.screen === 'drive' ? 'pause' : S.screen]; if (d && d.back) { d.back(); render(); } }
  function go(screen) { S.screen = screen; S.preview = null; render(); }
  const cycle = (arr, cur, dir) => arr[(arr.indexOf(cur) + dir + arr.length) % arr.length];
  /* 车库：← → 只移动“预览”光标（右栏显示装上后的变化），Enter 才装上。 */
  // Q10: confirmed installation only; previews never mutate this text or start spec.
  const tyreStartHintQ10 = () => (S.weather === 'dry' || S.startTyre === 'dry') ? '<div class="note q10-tyre-start"><div>当前已装：' + UI.esc(partName('tyre', partId(S.parts, 'tyre'))) + '</div><div>想换起步胎？到车库轮胎行用 ← → 预览，按 Enter 装上。</div></div>' : '';
  const previewId = cat => (S.preview && S.preview.cat === cat ? S.preview.id : partId(S.parts, cat));
  function movePreview(cat, dir) { const c = M2.PARTS.find(x => x.cat === cat); S.preview = { cat, id: cycle(c.options.map(o => o.id), previewId(cat), dir) }; }
  function applyPart(cat) { const id = previewId(cat); S.parts[cat] = id; S.preview = null; sev('part', { cat, id }); }
  function camChange(patch, why) { cam.set(patch); if (S.run && !S.run.end) { S.run.handle({ kind: 'ui', action: 'camera', value: cam.describe(), seq: seq++ }); viewRecord(why); } sev('camera', cam.describe()); }
  /* impl-12 P4b 贴车镜头：V 键 / 设置项循环 策略视角 → 低追 → 贴车（只改画面）。换档和镜头滑块记进日志：界面动作 camera（同设置里换镜头）；
   * 不调 cam.set（那会“直接对准”，没有 0.3 秒的滑动）。二维后备画面、固定全景下只弹一行提示。 */
  function viewLog(why) { if (S.run && !S.run.end) { S.run.handle({ kind: 'ui', action: 'camera', value: cam.describe(), seq: seq++ }); viewRecord(why); } sev('camera', Object.assign({ why }, cam.describe())); }
  function viewHint(t) { vHint = { t, at: performance.now() }; popMsg(t, 'info', '', 1600); }
  function viewCycle(dir, why) {
    if (!use3d) { viewHint('贴车镜头需要 3D 画面'); return false; }
    if (S.run && S.run.spec && S.run.spec.q18_r11 === true) { cam.r11Cam = cam.r11Cam === 'overview' ? 'spine' : 'overview'; cam.epoch = -1; viewHint(cam.r11Cam === 'overview' ? '固定高空俯视（再按 V 回到广播视角）' : '42° 脊线广播视角'); viewLog('view_r11_' + cam.r11Cam + (why ? '_' + why : '')); return true; }
    if (cam.settings.mode === 'overview') { viewHint('固定全景不参与 V 切换（先在设置里换成跟车的镜头模式）'); return false; }
    const v = cam.nextView(dir); cam.setView(v); viewLog('view_' + v + (why ? '_' + why : ''));
    viewHint(C3.views.names[v] + (v === 'base' ? '' : '　再按 V 换下一档'));
    return true;
  }
  /* 画质 / 特效：只影响显示。借用核心已有的“note”界面动作写进本次驾驶的输入记录（核心只记录，不改变状态）。 */
  function viewChange(patch, why) {
    Object.assign(view, patch); if (use3d && patch.quality) R3.setQuality(view.quality);
    if (S.run && !S.run.end) { S.run.handle({ kind: 'ui', action: 'note', value: { view: Object.assign({}, view) }, seq: seq++ }); viewRecord(why); }
    sev('view', Object.assign({}, view));
  }
  function audioToggle() { tone.setEnabled(!tone.enabled); if (S.run && !S.run.end) S.run.handle({ kind: 'ui', action: 'audio', value: tone.enabled, seq: seq++ }); sev('audio', { on: tone.enabled }); }
  const vAheadText = () => { const v = S.run ? playerTop(S.run) : C3.speed_ref, a = cam.visibleAhead(v); return a ? '以 ' + v.toFixed(0) + ' 单位/秒行驶时，车前方最少可见 ' + a.worst_units.toFixed(0) + ' 单位 ≈ ' + a.worst_s.toFixed(1) + ' 秒' : ''; };

  function l2Items() {
    return [['wake_viz', '尾流可视化', '真实强度；不保证减阻/冷却'], ['wind_hud', '风区 HUD / 规划', '只显示；物理开关另设']].map(([key, label, note]) => {
      const toggle = () => { l2View[key] = !l2View[key]; };
      return { label, l2: key, val: () => '◀ ' + (l2View[key] ? '开' : '关') + ' ▶ <span class="sub">' + note + '</span>', left: toggle, right: toggle, act: toggle };
    });
  }
  function l2Hud(T, snap, shown) {
    const on = shown && (l2View.wind_hud || l2View.wake_viz);
    show('windHud', on); stage.classList.toggle('l2Wind', !!on);
    if (!on) { setHtml('windHud', ''); return; }
    const lines = M2.windViz.status(T, snap, l2View);
    setHtml('windHud', lines.map(t => '<div class="' + (t.startsWith('金色') ? 'windGold' : t.startsWith('紫色') ? 'windPurple' : t.startsWith('青色') ? 'wakeCyan' : '') + '">' + (t === M2.windViz.preview ? '<b>' + t + '</b>' : UI.esc(t)) + '</div>').join(''));
  }

  const settingsItems = () => {
    const m = cam.settings.mode, ov = m === 'overview', zs = C3.zoom_levels.map(z => z.id), qs3 = Object.keys(R3.QUALITY);
    return [
      { label: '紧凑胎况 HUD（Q8）', val: () => q8Hud.on() ? '开（默认；仅视觉）' : '关（旧显示）', left: () => { q8Hud.state.compact_hud_q8 = !q8Hud.on(); }, right: () => { q8Hud.state.compact_hud_q8 = !q8Hud.on(); }, act: () => { q8Hud.state.compact_hud_q8 = !q8Hud.on(); } },
      ...l2Items(),
      { label: '镜头模式', val: () => ({ track: '赛道朝向（默认）', follow: '固定朝向', chase: '随车转向', overview: '固定全景（对照）' }[m]), left: () => camChange({ mode: cycle(C3.modes, m, -1) }, 'mode'), right: () => camChange({ mode: cycle(C3.modes, m, 1) }, 'mode') },
      { label: '贴车镜头（比赛中按 V）', val: () => !use3d ? '需要 3D 画面' : (ov ? '固定全景下不可用' : C3.views.names[cam.view] + (cam.view === 'base' ? '（默认）' : '（只改画面）')), disabled: !use3d || ov, left: () => viewCycle(-1, 'menu'), right: () => viewCycle(1, 'menu') },
      { label: '视距档位', val: () => cam.zoomLevel().name + '（镜头距离 ' + cam.zoomLevel().dist0 + '–' + cam.zoomLevel().dist1 + '）', disabled: ov,
        left: () => camChange({ zoom: cycle(zs, cam.settings.zoom, -1) }, 'zoom'), right: () => camChange({ zoom: cycle(zs, cam.settings.zoom, 1) }, 'zoom') },
      { label: '前视偏移', val: () => cam.settings.lookahead ? '开（最多 ' + C3.lookahead_max_units + ' 单位）' : '关（前方可见距离变短）', disabled: ov,
        left: () => camChange({ lookahead: !cam.settings.lookahead }, 'lookahead'), right: () => camChange({ lookahead: !cam.settings.lookahead }, 'lookahead') },
      { label: '动感镜头', val: () => cam.settings.dynamic ? '开（随速度变化）' : '关（固定视场角与俯角）', disabled: ov, left: () => camChange({ dynamic: !cam.settings.dynamic }, 'dynamic'), right: () => camChange({ dynamic: !cam.settings.dynamic }, 'dynamic') },
      { label: '镜头震动', val: () => cam.settings.shake ? '开' : '关', disabled: ov, left: () => camChange({ shake: !cam.settings.shake }, 'shake'), right: () => camChange({ shake: !cam.settings.shake }, 'shake') },
      { label: '导播镜头（车手开时）', val: () => cam.settings.director ? '开（追击 / 后车逼近 / 并排 / 事故自动切机位）' : '关（一直是驾驶镜头）', disabled: ov, left: () => camChange({ director: !cam.settings.director }, 'director'), right: () => camChange({ director: !cam.settings.director }, 'director') },
      { label: '电影镜头（车手开时）', val: () => cam.settings.cine ? '开（空镜 / 低机位 / 特写 / 接管推镜 / 手痒提示）' : '关', disabled: ov, left: () => camChange({ cine: !cam.settings.cine }, 'cine'), right: () => camChange({ cine: !cam.settings.cine }, 'cine') },
      { label: '镜头颤抖', val: () => !cam.settings.shake ? '关（“镜头震动”关着）' : (cam.settings.tremor ? '开（只转动，不平移）' : '关'), disabled: ov, left: () => camChange({ tremor: !cam.settings.tremor }, 'tremor'), right: () => camChange({ tremor: !cam.settings.tremor }, 'tremor') },
      { label: '恢复默认镜头', act: () => { cam.reset(); camChange({}, 'reset_default'); } },
      { label: '画质', val: () => use3d ? QUAL_NAME[view.quality] + { high: '（阴影 2048）', mid: '（阴影 1024）', low: '（无阴影、特效数量减少）' }[view.quality] : '二维后备画面', disabled: !use3d,
        left: () => viewChange({ quality: cycle(qs3, view.quality, -1) }, 'quality'), right: () => viewChange({ quality: cycle(qs3, view.quality, 1) }, 'quality') },
      { label: '行驶特效', val: () => !use3d ? '二维后备画面' : FX_NAME[view.effects], disabled: !use3d, left: () => viewChange({ effects: cycle(M2.FX3D.levels, view.effects, -1) }, 'effects'), right: () => viewChange({ effects: cycle(M2.FX3D.levels, view.effects, 1) }, 'effects') },
      { label: '仪表信息', val: () => HUD_NAME[view.hud], left: () => viewChange({ hud: view.hud === 'focus' ? 'full' : 'focus' }, 'hud'), right: () => viewChange({ hud: view.hud === 'focus' ? 'full' : 'focus' }, 'hud') },
      { label: '对照圈幽灵车', val: () => view.ghost ? '开（只在自由练习里显示）' : '关', disabled: !use3d, left: () => viewChange({ ghost: !view.ghost }, 'ghost'), right: () => viewChange({ ghost: !view.ghost }, 'ghost') },
      { label: '恢复默认画面', act: () => viewChange(Object.assign({}, VIEW_DEFAULT), 'view_default') },
      { label: '调试透视（F4）', val: () => S.lens ? '开（彩线 · 车头小字 · 滑块）' : '关', left: lensToggle, right: lensToggle },
      { label: '声音', val: () => tone.enabled ? '开' : '静音', left: audioToggle, right: audioToggle },
    ];
  };
  const settingsNote = () => '<h2>视角说明</h2><div class="note">切换镜头、画质、特效只改变画面，不改变车辆状态、道路或操控：←/→ 始终是车辆自身的左/右转向。镜头模式只能在暂停或设置中切换；比赛中按 <kbd>V</kbd> 可以在 策略视角 → 低追 → 贴车 之间循环（只改画面，缺省是策略视角，见下表最后一行）。</div>' +
    '<table class="t"><tr><td>赛道朝向（默认）</td><td>镜头的水平朝向缓慢对齐你前方一小段赛道的走向（每秒最多 ' + C3.track.yaw_rate_max_deg_s + '°，不翻滚），<b>不跟车身</b>：沿赛道行驶时车头大致朝画面上方，按 ← 车就往画面左边走；车身相对赛道的转动（推头、打横、逆行）仍然看得出来。这改变了原设计规则“默认镜头不旋转”，原因见设计文档。</td></tr>' +
    '<tr><td>固定朝向</td><td>impl-3 的默认镜头：斜向固定朝向，画面上方始终是同一个方向。车朝画面下方开时，按 ← 车往画面右边走（示例日志里约一半的行驶时间如此）。</td></tr>' +
    '<tr><td>随车转向</td><td>朝向平滑跟到车头方向（每秒最多 ' + C3.chase_yaw_rate_max_deg_s + '°），车头总朝画面上方；车身的转动会被镜头抵消一部分。</td></tr>' +
    '<tr><td>固定全景</td><td>整条道路一屏显示，镜头不动。用于对照与诊断。</td></tr>' +
    '<tr><td>贴车镜头（V）</td><td>低追：车后约 ' + C3.views.low.back + '、离地约 ' + C3.views.low.h + '；贴车：车后约 ' + C3.views.hug.back + '、离地约 ' + C3.views.hug.h + '（单位同赛道）。车越快视野越宽（最多 ' + C3.views.widen_deg + '°，“动感镜头”关时不加宽），直道两侧有标杆、弯前距离牌立起来，风声略大。' +
      '镜头朝向平滑跟车头；车打转、倒车或车头偏离赛道走向超过 ' + C3.views.yaw_guard_deg + '° 时改跟赛道走向，不跟着甩。你自己开时身后 ' + C3.views.rear_gap_s + ' 秒内有车，车尾出现指向那一侧的箭头；不切回头镜头。车手开时导播只切同朝向的机位（不回头、不拍事故）。' +
      '电推（冲刺）释放那一刻视野加宽约 ' + C3.views.pulse.deg + '°、' + C3.views.pulse.s + ' 秒收回并响一声闷响（所有视角，只在你自己开时；“镜头震动”关时没有）。俯视画面里的策略信息（身后、雨区、间距）在这两档里大多看不见，所以不是缺省镜头。</td></tr>' +
    '<tr><td>视距 / 前视</td><td>远 / 中 / 近三档，不能无限拉远。关闭前视偏移后，车前方可见距离变短。' + (cam.settings.mode === 'overview' ? '' : '<br>当前：' + vAheadText() + '（几何换算，不含 HUD 遮挡）。') + '</td></tr>' +
    '<tr><td>动感镜头</td><td>速度越高视场角越宽（' + C3.fov_v_deg + '°→' + C3.dynamic.fov1_deg + '°）、俯角越低，镜头不再一味拉远（车在画面里更大）；制动时注视点向前探；倒计时从近处拉回、冲线后推近。没有运动模糊，镜头不翻滚。可关。</td></tr>' +
    '<tr><td>镜头震动</td><td>接近极速、压草、推头、车辆接触时的小幅<b>平移</b>（最多 ' + C3.shake.max_amp + ' 单位）。可单独关。（旋转方向的抖动是下面的“镜头颤抖”，两者互相独立，颤抖要在震动开着时才有。）</td></tr>' +
    (() => { const N = C3.cine, D = C3.director; return '<tr><td>电影镜头</td><td>只在<b>车手开</b>时由导播调度，参考 F1 电影的镜头语言（依据见设计文档）：<b>空镜</b>（附近 ' + D.aerial.gap_s + ' 秒内没有车、持续 ' + D.aerial.lonely_s + ' 秒 → 拉高拉远，最长 ' + D.aerial.max_s + ' 秒）、<b>低机位</b>（直道上速度超过极速的 ' + Math.round(D.low.v_frac * 100) + '% → 压低拉近、视场角加宽，强调速度）、<b>特写</b>（险过 / 救回来了 / 车手失误的瞬间推近到自己车，' + D.mood.hold_s + ' 秒）。紧张度（前车近、后车逼近、并排、失误、车尾滑移、最后一圈）越高，镜头越近越低、视场角越宽。<b>你按 ' + kn('KeyC') + ' 接管</b>时有 ' + N.take_s + ' 秒的推镜（只改距离与视场角，不转镜头），交还时拉回。紧张度持续 ' + N.itch_hold_s + ' 秒以上会出现“手痒？按 ' + kn('KeyC') + ' 接管”的提示（最多每 ' + N.itch_cool_s + ' 秒一次，显示 ' + N.itch_show_s + ' 秒）。你自己开时不切机位，只有接管那一下推镜。</td></tr>'; })() +
    (() => { const Z = C3.tremor; return '<tr><td>镜头颤抖</td><td>参考 Eiserloh（GDC 2016）的 trauma 抖动：画面<b>只转动（滚转 + 微俯仰）、不平移</b>，所以车和名牌在画面里的位置不动。持续项（高速、路肩、压草、车尾滑移、后轴吃满抓地、尾流、轮胎打滑、大雨中高速）随状态涨落；瞬时项（碰撞、险过、救回来了、稳车、护航、车手失误）冲一下再衰减。满值滚转 ' + Z.roll_deg + '°（自己开 ×' + Z.self_k + '）。脚本驾驶的实测：平稳驾驶约 0.4°，撞击后约 1.8°——<b>手感是否合适没有真人确认过</b>。声音里另有一层低频“路面隆隆”，随同一个量变大变小。可单独关。</td></tr>'; })() +
    (() => { const D = C3.director; return '<tr><td>导播镜头</td><td>只在<b>车手开</b>时生效（你按 ' + kn('KeyC') + ' 接管的那一帧立刻回到驾驶镜头，自己开时永远不切）。像电视转播一样自动换机位：前车在 ' + D.hunt.gap_s + ' 秒内 → <b>追击</b>（两车同框、拉远、俯角放低，看得见差距在缩小）；后车在 ' + D.threat.gap_s + ' 秒内 → <b>后车逼近</b>（转到车前往回看，最长 ' + D.threat.max_s + ' 秒）；车身重叠 → <b>并排</b>（侧面低机位）；前后 ' + D.crash.range + ' 单位内有车出事 → <b>事故</b>（对准 ' + D.crash.hold_s + ' 秒）。每个机位至少保持 ' + D.min_hold_s + ' 秒、最长 ' + D.hunt.max_s + ' 秒，过渡 ' + D.tau_s + ' 秒，转角大于 ' + D.cut_deg + '° 时硬切。小地图左边的红点标签显示当前机位。</td></tr>'; })() +
    '<tr><td>画质</td><td>高 / 中 / 低。低 = 无阴影、特效数量减少、没有围栏/广告牌/灯柱/胶痕/灌木/导向牌、树更少、地形网格更粗。' + (use3d ? '' : '<b>当前三维画面不可用，正在使用二维后备画面。</b>') + '</td></tr>' +
    '<tr><td>行驶特效</td><td><b>风格化</b>：排气火焰与回火（动力、传动）、尾翼涡流（空力）、车轮热流与尾灯光带（制动）、带颜色的烟团与擦痕（轮胎）、前轮短划（转向）、尾流气流条、速度条、超越“翼”、接触星标。强度都由模拟里的实际数值和零件参数决定。<b>简洁</b>：只有轮胎印、灰烟、尘土、火花。<b>关</b>：全部不画。对所有车同时生效。</td></tr>' +
    '<tr><td>仪表信息</td><td>精简：行驶中只留名次/圈数、最近一辆车的差距、速度、抓地条、实时圈差。完整：impl-3 的全部读数。</td></tr>' +
    '<tr><td>对照圈</td><td>实时圈差与逐弯提示比较的是<b>你自己开出来的圈</b>（上一套不同配置的最快圈；没有就用本配置最快圈）。幽灵车是那一圈的回放，只在自由练习里显示。它们不预测、不给路线、不改变车辆。</td></tr></table>' +
    '<div class="muted">只是显示、不影响模拟：车身俯仰/侧倾、车轮滚动、刹车灯、全部行驶特效、幽灵车、暗角、阴影。声音是提示：速度反馈音只随车速变化，不是引擎转速；另有轮胎摩擦音（推头时）、风噪（尾流中减弱）、过门提示音、接触闷响、回火爆裂声、超越提示音、最后一圈节拍。</div>';

  const SCREENS = {
    title: {
      items: () => [{ id: 'q14-standard-start', label: '▶ Q18 标准赛 · 规定区间超车', val: () => '6 车 · ' + (R11_ON && trackPick !== 'loopB' ? M2.Q18R11.laps : 12) + ' 圈', act: () => { q13Field='standard'; startQ11(); } }, { id: 'q11-start', label: '▶ Q18 · 开跑当前阵容（' + (R11_ON && trackPick !== 'loopB' ? M2.Q18R11.laps : 12) + '圈）', val: () => '一键开跑 · 车手开', act: startQ11 },
                    ...(M2.q12Strategy ? [q13Field==='counter' ? {id:'q12-route',label:'约战固定配置',val:()=>'D1 · P2/B1 · 软 5 → 硬 7 · 分组排位'} : M2.q12Strategy.item()] : []),
                    ...(PICK12.length ? [(() => { const mv = d => { const i = PICK12.indexOf(trackPick); trackPick = PICK12[((i < 0 ? 0 : i) + d + PICK12.length) % PICK12.length]; };
                      const mv0 = mv; return { id: 'r12-track', label: '大奖赛赛道', val: () => '◀ ' + M2.tracks[trackPick].name.replace(/（.*$/, '') + ' ▶ <span class="sub">' + M2.tracks[trackPick].TOTAL.toFixed(0) + ' m · ' + M2.tracks[trackPick].prims.filter(q => q.kind === 'A').length + ' 弯</span>', left: () => mv(-1), right: () => mv(1), act: () => mv(1) }; })()] : []),
                    ...(PICK12.length ? [{ label: '车库（看 2026 赛车 · 选赛道 · 换零件）', act: () => { S.mode = 'race'; go('garage'); } }] : []),
                    { id:'q13-field', label:'发车阵容',val:()=>'◀ '+q13FieldNames[q13Field]+' ▶',left:()=>toggleQ13Field(-1),right:()=>toggleQ13Field(1),act:()=>toggleQ13Field(1) },
                    { label: '设置（镜头 / 画面 / 声音）', act: () => { S.prevScreen = 'title'; go('settings'); } }, { label: 'Q18 玩法说明', act: () => { S.prevScreen = 'title'; go('help'); } }],
      left: () => '<div class="q12-eyebrow">M2 RACE LAB　 /　Q18</div><h1>极速超车</h1><div class="sub">规定超车区间 / 动态三路线 / ' + (R11_ON && trackPick !== 'loopB' ? M2.Q18R11.laps : 12) + ' 圈离线版<br>构建 ' + (M2.BUILD ? M2.BUILD.id : '?') + '</div>',
      right: () => (PICK12.length && M2.trackDefs[trackPick] && M2.trackDefs[trackPick].info ? '<div class="note"><b>' + M2.tracks[trackPick].name + '</b>　一圈 ' + M2.tracks[trackPick].TOTAL.toFixed(0) + ' m，路宽 ' + (2 * M2.tracks[trackPick].HW).toFixed(1) + ' m。' + M2.trackDefs[trackPick].info + '</div>' : '') + (PICK12.length ? guide12() : q11Guide()) + (use3d ? '' : '<div class="note">当前使用二维后备画面。</div>'),
      hint: '↑↓ 选择　Enter 确认　（也可以用鼠标点击）',
    },
    mode: {
      items: () => [
        { label: '自由练习', val: () => '无对手 · 可随时重来', act: () => { S.mode = 'practice'; go('garage'); } },
        { label: '短赛', val: () => formatsText() + ' · ' + raceAI().length + ' 辆 AI', act: () => { S.mode = 'race'; go('garage'); } },
        EVS().length ? { label: '赛事挑战', val: () => EVS().length + ' 站 · 已通过 ' + evPassedN() + ' / ' + EVS().length, act: () => { S.mode = 'event'; go('garage'); } } : null,
        { label: 'M1 诊断（道路 v1 · 严格规则）', act: () => { S.mode = 'diag'; go('garage'); } },
        { label: '设置（镜头 / 画面 / 声音）', act: () => { S.prevScreen = 'mode'; go('settings'); } },
        { label: '操作说明', act: () => { S.prevScreen = 'mode'; go('help'); } },
        { label: '导出日志', val: () => S.lastExport ? '上次 ' + S.lastExport : '', act: exportLog },
        { label: '结束测试', act: endSession },
      ],
      left: () => '<h2>选择模式</h2>',
      right: () => {
        const i0 = S.focus.mode || 0, i = !EVS().length && i0 >= 2 ? i0 + 1 : i0, rt = M2.tracks[raceTrack()];
        const txt = [
          '<h2>自由练习</h2><p>没有对手。可在车库里选择道路：闭环赛道自由跑圈并记录每圈与每段用时，开放道路开到终点。车库里可以选<b>起步轮胎</b>（新胎 / 半旧 / 旧胎），直接体验旧胎时车尾怎么滑。</p><p>' + OFFROAD_TEXT() + '按 ' + kn('KeyT') + ' 回到道路，按 ' + kn('KeyR') + ' 从起点重来。使用过 T 的圈记为“辅助”。</p>',
          '<h2>短赛</h2><p>' + rt.name + '（一圈 ' + rt.TOTAL.toFixed(0) + ' 单位），你和 ' + raceAI().length + ' 辆 AI 车，倒计时后同时出发，缺省你在最后一格（车库里可选“按排位 / 随机”发车位，还可选比赛性格）。按冲线顺序或当时进度排名。中、快档对手被追近时会换线护住下一个弯的内侧（一次，不来回挡）。</p>' +
            '<p>比赛形式（在车库里选）：' + raceFormats().map(f => '<b>' + f.name + '</b> ' + f.laps + ' 圈：' + f.note).join('　') + '</p>' +
            (rt.pit ? '<p>按 ' + kn('KeyP') + ' 请求进站并选择要换的配方（软 → 中 → 硬 → 取消），经过主直道末端的维修道入口时自动驶入，限速 ' + M2.PIT.limit_v + '、停车 ' + M2.PIT.stop_s + ' 秒换胎，出站后交还控制。最后一圈不能进站。AI 按明文规则进站（预计跑不完就进，换剩余圈数内不会进入衰退期的最软配方）。</p>' : '') +
            '<div class="note">' + CONTACT_TEXT() + '</div>' +
            '<p>对手各有不同的改装：' + raceAI().map(aiBuildText).join('；') + '。对手强度在车库里选。</p>' +
            '<p>' + OFFROAD_TEXT() + '可按 ' + kn('KeyT') + ' 回到道路（计为恢复，该圈记为辅助）。必须按顺序通过检查门才算进度。</p>',
          '<h2>赛事挑战</h2><p>' + EVS().length + ' 站，按顺序解锁。每站条件固定（圈数、对手阵容与强度、路面磨损），<b>默认车在后面几站过不了关</b>：要看懂条件、换零件再来。</p><table class="t">' +
            EVS().map((e, k) => '<tr><td>' + (evUnlocked(k) ? '' : '（未解锁）') + e.name + '</td><td>' + evCond(e) + '　过关：' + evGoalText(e) + (S.evRes[e.id] && S.evRes[e.id].passed ? '　<b class="better">已通过</b>' : '') + '</td></tr>').join('') + '</table>',
          '<h2>M1 诊断</h2><p>保留 M1-A-new 的道路 v1、M1 的固定车辆（没有抓地极限的运动学模型，<b>不接受改装</b>）与严格规则：四轮全部离开路面即本次作废；门顺序异常记为异常；' + M2.MODES.diag.timeout_s + ' 秒超时。不能用 T 恢复。</p><p>用于与 M1 对照，不是新的玩法。</p>',
          settingsNote(), SCREENS.help.right(), '<p>导出本次会话的全部驾驶日志（JSON）。</p>', '<p>结束本次测试（之后仍可导出日志）。</p>'][i] || '';
        return txt;
      },
      back: () => go('title'),
      hint: '↑↓ 选择　Enter 确认　Esc 返回',
    },
    garage: {
      items: () => {
        const arr = t => '<span class="arr">◀ </span>' + t + '<span class="arr"> ▶</span>', it = [];
        if (S.mode !== 'diag') {
          for (const c of M2.PARTS) it.push({ label: c.name, cat: c.cat,
            val: () => { const cur = partId(S.parts, c.cat), pv = previewId(c.cat); return arr(partName(c.cat, pv)) + (pv !== cur ? '　<b>Enter 装上</b>' : ''); },
            left: () => movePreview(c.cat, -1), right: () => movePreview(c.cat, 1),
            act: () => { if (previewId(c.cat) === partId(S.parts, c.cat)) movePreview(c.cat, 1); else applyPart(c.cat); } });
          it.push({ label: '预设', val: () => arr(M2.PRESETS[S.presetIdx].name) + '　Enter 套用', preset: true,
                    left: () => { S.presetIdx = (S.presetIdx - 1 + M2.PRESETS.length) % M2.PRESETS.length; }, right: () => { S.presetIdx = (S.presetIdx + 1) % M2.PRESETS.length; },
                    act: () => { S.parts = Object.assign({}, M2.DEFAULT_PARTS, M2.PRESETS[S.presetIdx].parts); sev('preset', { id: M2.PRESETS[S.presetIdx].id }); } });
          it.push({ label: '一键恢复默认', act: () => { S.parts = Object.assign({}, M2.DEFAULT_PARTS); S.preview = null; sev('reset_default', {}); } });
          // impl-9 离地高度（调校）：← → 直接换，Enter 进风洞
          const setR = d => { S.ride = cycle(M2.RIDE.order, S.ride, d); sev('ride', { id: S.ride }); };
          it.push({ label: '离地高度', ride: true, val: () => arr(M2.RIDE[S.ride].name) + '<span class="sub">　Enter 进风洞</span>', left: () => setR(-1), right: () => setR(1), act: () => go('tunnel') });
        }
        if (S.mode === 'race') { const toggleWind = () => { S.wind_physics = !S.wind_physics; sev('wind_physics', { on: S.wind_physics }); };
          it.push({ label: '正式分段风场 L3', windL3: true, val: () => '◀ ' + (S.wind_physics ? '开' : '关') + ' ▶ <span class="sub">仅 loopB；下次新局生效</span>', left: toggleWind, right: toggleWind, act: toggleWind }); }
        it.push(...l2Items());
        const trackItem = (label, list, get, set) => ({ label, track: true, val: () => arr(M2.tracks[get()].name), left: () => set(cycle(list, get(), -1)), right: () => set(cycle(list, get(), 1)) });
        if (S.mode === 'practice') it.push(trackItem('练习道路', Object.keys(M2.tracks), () => S.practiceTrack, v => { S.practiceTrack = v; }));
        if (S.mode === 'practice') { const W0 = [0, 0.5, 0.85], setW = d => { S.wear0 = cycle(W0, S.wear0, d); sev('wear0', { wear0: S.wear0 }); };
          it.push({ label: '起步轮胎', wear0: true, val: () => arr(wear0Name(S.wear0)), left: () => setW(-1), right: () => setW(1) }); }
        if (S.mode === 'event') { const L = EVS(), ok = L.filter((x, k) => evUnlocked(k)).map(x => x.id), setE = d => { S.event = cycle(ok, curEvent().id, d); sev('event_pick', { id: S.event }); };
          it.unshift({ label: '赛事', ev: true, val: () => arr(curEvent().name) + (ok.length < L.length ? '<span class="sub">　还有 ' + (L.length - ok.length) + ' 站未解锁</span>' : ''), left: () => setE(-1), right: () => setE(1) }); }
        if (S.mode === 'race' && raceTracks().length > 1) it.push(trackItem('比赛赛道', raceTracks(), raceTrack, v => { S.raceTrack = v; if (PICK12.length) trackPick = v; }));
        if (S.mode === 'race' && raceFormats().length > 1) { const ids = raceFormats().map(f => f.id), setF = d => { S.raceFormat = cycle(ids, raceFormat().id, d); sev('race_format', { id: S.raceFormat }); };
          it.push({ label: '比赛形式', format: true, val: () => arr(raceFormat().name + ' ' + raceFormat().laps + ' 圈'), left: () => setF(-1), right: () => setF(1) }); }
        const lv = S.mode === 'race' ? aiLevels() : null;
        if (lv) { const ids = lv.map(x => x.id), set = d => { S.aiLevel = cycle(ids, aiLevel().id, d); sev('ai_level', { id: S.aiLevel }); };
          it.push({ label: '对手强度', level: true, val: () => arr(aiLevel().name), left: () => set(-1), right: () => set(1) }); }
        if (S.mode === 'race' && M2.STYLES) {   // impl-11 P4 比赛性格与发车位（只在短赛；赛事挑战固定条件）
          const ORD = M2.STYLES.order, setS = d => { S.rulesStyle = cycle(ORD, styleSel(), d); sev('rules_style', { id: S.rulesStyle }); };
          it.push({ label: '比赛性格', rstyle: true, val: () => arr(STY_NAME(styleSel())) + '<span class="sub">　' + STY_BRIEF[styleSel()] + '</span>', left: () => setS(-1), right: () => setS(1), act: () => setS(1) });
          const GO = M2.STYLES.start.order, setG = d => { S.startPos = cycle(GO, S.startPos, d); sev('start_pos', { id: S.startPos }); };
          it.push({ label: '发车位', gridpos: true, val: () => arr(GRID_NAME(S.startPos)) + '<span class="sub">　' + GRID_BRIEF[S.startPos] + '</span>', left: () => setG(-1), right: () => setG(1), act: () => setG(1) });
          if (S.pilot === 'driver') { const toggleAdvice = () => { S.mgrAdvice = !S.mgrAdvice; sev('mgr_advice', { on: S.mgrAdvice }); };
            it.push({ label: '车手战术建议', val: () => arr(S.mgrAdvice ? '开' : '关') + '<span class="sub">　关：不请示、不超时采纳。路况、胎感与赛后对照保留（需原相应功能开启）。</span>', left: toggleAdvice, right: toggleAdvice, act: toggleAdvice });
            const toggleQ8 = () => { S.radio_profile_q8 = !S.radio_profile_q8; sev('radio_profile_q8', { on: S.radio_profile_q8 }); };
            it.push({ label: '保胎型无线电建议 Q8', val: () => arr(S.radio_profile_q8 ? '开' : '关') + '<span class="sub">　实验，默认关；收益未证优于挂机。只适用原始保胎高于速度的车手，且战术建议开；只改可见推荐，不改超时、法定保底或物理。</span>', left: toggleQ8, right: toggleQ8, act: toggleQ8 }); }
          if (M2.STRAT13) { const set13 = () => { S.strat13 = !S.strat13; sev('strat13', { on: S.strat13 }); };   // impl-13 P3 D4
            it.push({ label: '车手报信息', s13: true, val: () => arr(S.strat13 ? '开' : '关') + '<span class="sub">　' + (S.strat13 ? '车手开时报路面 / 胎感；是否请示另看「车手战术建议」' : '不报路况/胎感；战术建议单独设置') + '</span>', left: set13, right: set13, act: set13 }); }
          if (M2.PUNCH13) { const setP13 = () => { if (!S.tyre13) return; S.punch13 = !S.punch13; sev('punch13', { on: S.punch13 }); };   // impl-13 P3 D2
            it.push({ label: '节奏博弈', p13: true, val: () => (S.tyre13 ? arr(S.punch13 ? '开' : '关') : '关') + '<span class="sub">　' + (!S.tyre13 ? '要先开轮胎新调' : S.punch13 ? '进攻当场快、连推会过热；保胎贴尾流降温；新胎打旧胎更好超；车手差距缩小；经理只在胜负手请示' : '同 12 圈新调：节奏档差距小，不会过热') + '</span>', left: setP13, right: setP13, act: setP13 }); }
          if (M2.FB13) { const setF13 = () => { if (!(S.tyre13 && S.punch13 && S.strat13)) return; S.fb13 = !S.fb13; sev('fb13', { on: S.fb13 }); };   // impl-13 P4 D3
            it.push({ label: '明确反馈', fb13: true, val: () => (S.tyre13 && S.punch13 && S.strat13 ? arr(S.fb13 ? '开' : '关') : '关') + '<span class="sub">　' + (!(S.tyre13 && S.punch13 && S.strat13) ? '要先开轮胎新调、节奏博弈、车手报信息' : S.fb13 ? '指令写预计得失；每圈过线对照“同一场你一个键都不按”；结果页拆名次（车手开时才出现）' : '没有对照和得失弹字') + '</span>', left: setF13, right: setF13, act: setF13 });
            const fbOk = () => S.tyre13 && S.punch13 && S.strat13 && S.fb13, setG = () => { if (!fbOk()) return; S.fbGhost = !S.fbGhost; sev('fb_ghost', { on: S.fbGhost }); };
            it.push({ label: '影子车', fbg: true, val: () => (fbOk() ? arr(S.fbGhost ? '开' : '关') : '关') + '<span class="sub">　' + (!fbOk() ? '要先开“明确反馈”' : S.fbGhost ? '赛道上画一辆淡青色半透明的车 = “你一个键都不按”的那场里你的车（车手开时才有；下一场起生效）' : '不画影子车') + '</span>', left: setG, right: setG, act: setG }); }
        }
        if (S.mode === 'race' && M2.LINES12) {   // impl-12 三条线（只在短赛）
          const setL = () => { S.lines = !S.lines; sev('lines', { on: S.lines }); };
          it.push({ label: '三条线', lines: true, val: () => arr(S.lines ? '开' : '关') + '<span class="sub">　' + (S.lines ? '快线 / 守线 / 雨线；湿路上橡胶走线变滑' : '同 impl-11：对手按固定车道') + '</span>', left: setL, right: setL, act: setL });
          if (M2.DUEL12) {   // impl-12 P2 攻防猜拳（要求三条线开）
            const setD = () => { if (!S.lines) return; S.duel = !S.duel; sev('duel', { on: S.duel }); };
            it.push({ label: '攻防猜拳', duel: true, val: () => (S.lines ? arr(S.duel ? '开' : '关') : '关') + '<span class="sub">　' + (!S.lines ? '要先开三条线' : S.duel ? '憋 → 放：晚刹 / 回切 / 外线绕，前车守内线或照走快线' : '同只开三条线：超车靠平常的变线') + '</span>', left: setD, right: setD, act: setD });
          }
        }
        if (S.mode === 'race' && M2.PIT4) {   // impl-12 P4 进站性格 / 维修位（有维修道的闭环赛道）、车手档案（要求攻防猜拳）
          if (p4Track()) {
            const setPS = () => { S.pitStyle = !S.pitStyle; sev('pit_style', { on: S.pitStyle }); }, setBX = () => { S.pitBoxes = !S.pitBoxes; sev('pit_boxes', { on: S.pitBoxes }); };
            it.push({ label: '进站性格', p4ps: true, val: () => arr(S.pitStyle ? '开' : '关') + '<span class="sub">　' + (S.pitStyle ? '对手各有打法：抢先 / 硬撑 / 跟风 / 赌徒' : '同 impl-11：对手都照工程师方案进站') + '</span>', left: setPS, right: setPS, act: setPS });
            it.push({ label: '维修位', p4bx: true, val: () => arr(S.pitBoxes ? '开' : '关') + '<span class="sub">　' + (S.pitBoxes ? '6 个格子各停各的，出格子让限速道上的车' : '同 impl-11：所有车停同一个点') + '</span>', left: setBX, right: setBX, act: setBX });
          }
          if (M2.PROF12 && M2.DUEL12 && M2.LINES12) { const ok = () => S.lines && S.duel, setPF = () => { if (!ok()) return; S.profile = !S.profile; sev('profile', { on: S.profile }); };
            it.push({ label: '车手档案', p4pf: true, val: () => (ok() ? arr(S.profile ? '开' : '关') : '关') + '<span class="sub">　' + (!ok() ? '要先开三条线和攻防猜拳' : S.profile ? '防守习惯 · 记仇 · 出手早晚 · 抗压' : '同只开攻防猜拳：对手守法的概率都一样') + '</span>', left: setPF, right: setPF, act: setPF }); }
        }
        if ((S.mode === 'race' || S.mode === 'practice') && M2.TYRE13) {   // impl-13 P1：轮胎按 12 圈重调；正赛必须进站（赛事挑战固定条件，不用）
          const setT13 = () => { S.tyre13 = !S.tyre13; sev('tyre13', { on: S.tyre13 }); };
          it.push({ label: '轮胎调校', t13: true, val: () => arr(S.tyre13 ? '12 圈新调' : '同 impl-12') + '<span class="sub">　' + (S.tyre13 ? '磨到底只慢约 7%，软 / 硬胎差距收窄' : '磨穿后一圈慢 30% 以上') + '</span>', left: setT13, right: setT13, act: setT13 });
          if (S.mode === 'race' && M2.PIT13 && p4Track()) {
            const setPM = () => { S.pitMand = !S.pitMand; sev('pit_mand', { on: S.pitMand }); };
            it.push({ label: '必须进站', t13m: true, val: () => arr(S.pitMand ? '开' : '关') + '<span class="sub">　' + (rules14Applies() && S.tyreAge14 ? '本场由法定胎龄判罚（此为旧路径设置）' : !mandApplies() ? '只在 ' + M2.PIT13.mand_min_laps + ' 圈以上的比赛生效（现在 ' + raceFormat().laps + ' 圈）' : S.pitMand ? '不进站完赛罚 ' + M2.PIT13.mand_pen_s + ' 秒' : '想一站不停也行') + '</span>', left: setPM, right: setPM, act: setPM });
          }
        }
        if (S.mode === 'race') {
          const setAge = () => { S.tyreAge14 = !S.tyreAge14; sev('tyre_age14', { on: S.tyreAge14 }); }, setAxle = () => { S.axleU7 = !S.axleU7; sev('axle_u7', { on: S.axleU7 }); };
          const brief = on => arr(on ? '开' : '关') + '<span class="sub">　' + (!rules14Applies() ? '本场不生效：仅常规 12 圈干地' : on ? '本场开启；可独立关闭' : '本场关闭；另一项不受影响') + '</span>';
          it.push({ label: '法定胎龄', age14: true, val: () => brief(S.tyreAge14), left: setAge, right: setAge, act: setAge });
          it.push({ label: '前后轴破绽', axle7: true, val: () => brief(S.axleU7), left: setAxle, right: setAxle, act: setAxle });
          for (const x of rules15) {
            const flip = () => { S[x.key] = !S[x.key]; sev(x.key, { on:S[x.key] }); };
            it.push({ label:x.name, fix15:x, val:() => arr(S[x.key] ? '开':'关') + '<span class="sub">　' + (rules15Active(x) ? '1.5 · 本场适用' : '本场不生效') + '</span>', left:flip, right:flip, act:flip });
          }
        }
        if (S.mode === 'race' || S.mode === 'event') {   // impl-7
          const setI = d => { S.incidents = cycle(['off', 'normal', 'more'], S.incidents, d); sev('incidents', { id: S.incidents }); };
          // impl-8：驾驶方式与车手（比赛中按 C 随时切换，所以这里只是“发车时谁开”）
          if (DRV().length) {
            const setP = () => { S.pilot = S.pilot === 'self' ? 'driver' : 'self'; sev('pilot', { id: S.pilot }); };
            const setD = d => { S.driver = cycle(DRV().map(x => x.id), drvOf(S.driver).id, d); sev('driver_pick', { id: S.driver }); };
            it.push({ label: '发车时', pilot: true, val: () => arr(PILOT_NAME[S.pilot]) + '<span class="sub">　比赛中按 ' + kn('KeyC') + ' 随时切换</span>', left: setP, right: setP, act: setP });
            it.push({ label: '你的车手', drv: true, val: () => { const d = drvOf(S.driver); return arr(UI.esc(d.who) + ' <b class="ovr ' + rtCls(M2.driverOvr(d.r)) + '">' + M2.driverOvr(d.r) + '</b>') + '<span class="sub">　' + UI.esc(d.style) + '</span>'; }, left: () => setD(-1), right: () => setD(1) });
          }
          it.push({ label: '赛道事故', inc: true, val: () => arr(INC_NAME[S.incidents]), left: () => setI(-1), right: () => setI(1) });
          it.push({ label: '并排保护', assist: true, val: () => arr(S.assistSide ? '开' : '关'), left: () => { S.assistSide = !S.assistSide; sev('assist', { side: S.assistSide }); }, right: () => { S.assistSide = !S.assistSide; sev('assist', { side: S.assistSide }); } });
          const setB = () => { S.battle = !S.battle; sev('battle', { on: S.battle }); };   // impl-9
          it.push({ label: '缠斗规则', battle: true, val: () => arr(S.battle ? '开' : '关') + (S.battle ? '<span class="sub">　' + kn('KeyE') + ' 超车能量 · ' + kn('KeyQ') + ' 死守</span>' : '') + (S.mode === 'race' && M2.STYLES && styleSel() !== 'classic' ? '<span class="sub">　' + (styleSel() === 'random' ? '抽到非经典时本场强制开' : '本场由比赛性格强制开') + '</span>' : ''), left: setB, right: setB, act: setB });
        }
        if (S.mode === 'practice' || S.mode === 'race') {   // impl-9 天气与发车用胎（赛事挑战固定晴天）
          const WK = ['dry', 'shower', 'rain', 'drying', 'random', 'gamble'], setWx = d => { S.weather = cycle(WK, S.weather, d); sev('weather', { id: S.weather }); };
          it.push({ label: '天气', wx: true, val: () => arr(WXN(S.weather)) + (S.weather === 'dry' ? '' : '<span class="sub">　' + wxBrief() + '</span>'), left: () => setWx(-1), right: () => setWx(1) });
          if (S.weather !== 'dry') { const TK = ['auto', 'dry', 'I', 'W'], setT = d => { S.startTyre = cycle(TK, S.startTyre, d); sev('start_tyre', { id: S.startTyre }); };
            it.push({ label: '发车用胎', stt: true, val: () => arr(STT_NAME[S.startTyre]), left: () => setT(-1), right: () => setT(1) });
            if (M2.wxz && M2.WXZ12 && (M2.tracks[wxzTrackId()] || {}).closed) {   // impl-12 P3 雨按区下（闭环赛道）
              const setZ = () => { S.wxz = !S.wxz; sev('wxz', { on: S.wxz }); };
              it.push({ label: '雨按区下', wxz: true, val: () => arr(S.wxz ? '开' : '关') + '<span class="sub">　' + (S.wxz ? '雨云一区一区推过 3 个区；小阵雨可能只淋 1–2 区' : '同 impl-11：全场同时下') + '</span>', left: setZ, right: setZ, act: setZ }); }
            if (M2.WX13) {   // impl-13 P2：雨先小后大、雨前大字预警（界面默认开，引擎缺省关）
              const setWR = () => { S.wxRamp = !S.wxRamp; sev('wx_ramp', { on: S.wxRamp }); }, setWT = () => { S.wxTell = !S.wxTell; sev('wx_tell', { on: S.wxTell }); };
              it.push({ label: '雨先小后大', wxr: true, val: () => arr(S.wxRamp ? '开' : '关') + '<span class="sub">　' + (S.wxRamp ? '先毛毛雨，约一圈后才该换半雨；车旁有雨钟' : '同 impl-12：雨一落地就涨满') + '</span>', left: setWR, right: setWR, act: setWR });
              if (S.mode === 'race' && M2.PITC13 && p4Track()) {   // impl-13 P3 预约进站 + 雨天预案（正赛、有维修道）
                const setPC = () => { S.pitCond = !S.pitCond; sev('pit_cond', { on: S.pitCond }); }, setRP = d => { S.rainPlan = cycle(M2.PITC13.plans, S.rainPlan || 'manual', d); sev('rain_plan', { id: S.rainPlan }); };
                it.push({ label: '预约进站', pcd: true, val: () => arr(S.pitCond ? '开' : '关') + '<span class="sub">　' + (S.pitCond ? '干胎时按一次半雨键 = 雨到就进；连按两次 = 这圈就进' : '同 impl-12：按了就这圈进') + '</span>', left: setPC, right: setPC, act: setPC });
                if (S.pitCond) it.push({ label: '雨天预案', rpl: true, val: () => arr(M2.PITC13.names[S.rainPlan || 'manual']) + '<span class="sub">　' + RP_BRIEF[S.rainPlan || 'manual'] + '；比赛中按 ' + codeName(S.binds.Digit6) + ' 切换</span>', left: () => setRP(-1), right: () => setRP(1) });
              }
              it.push({ label: '雨前大字预警', wxt: true, val: () => arr(S.wxTell ? '开' : '关') + '<span class="sub">　' + (S.wxTell ? '雨前 ' + M2.TUNE13.wx_warn_laps.def + ' 圈起每次过线一行大字 + 一声提示' : '同 impl-12：下了才知道') + '</span>', left: setWT, right: setWT, act: setWT });
            } }
        }
        if (S.mode !== 'diag') {   // impl-9 驾驶辅助：转向辅助 × 走线辅助（只作用于你自己开）
          const AS = [[true, true], [true, false], [false, true], [false, false]], cur = () => Math.max(0, AS.findIndex(a => a[0] === S.steerAssist && a[1] === S.rlOn)),
            setA = d => { const a = AS[(cur() + d + AS.length) % AS.length]; S.steerAssist = a[0]; S.rlOn = a[1]; sev('aids', { steer: S.steerAssist, raceline: S.rlOn }); };
          it.push({ label: '驾驶辅助', aids: true, val: () => arr('转向' + (S.steerAssist ? '辅助' : '直接') + ' · 走线' + (S.rlOn ? '开' : '关')), left: () => setA(-1), right: () => setA(1) });
          // impl-10 操控辅助：护航 / 稳车 / 记功，五档（全开、只护航、只稳车、只记功、全关）
          const A2 = [[1, 1, 1], [1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]],
            cur2 = () => { const i = A2.findIndex(a => !!a[0] === !!S.assistEscort && !!a[1] === !!S.assistSave && !!a[2] === !!S.assistCue); return i < 0 ? 0 : i; },
            setA2 = d => { const a = A2[(cur2() + d + A2.length) % A2.length]; S.assistEscort = !!a[0]; S.assistSave = !!a[1]; S.assistCue = !!a[2]; sev('assist2', { escort: S.assistEscort, save: S.assistSave, cue: S.assistCue }); },
            a2txt = () => { const L = [S.assistEscort && '护航', S.assistSave && '稳车', S.assistCue && '记功'].filter(Boolean); return L.length === 3 ? '护航 + 稳车 + 记功' : (L.length ? L.join(' + ') + '（其余关）' : '全关（同 impl-9）'); };
          it.push({ label: '操控辅助', assist2: true, val: () => arr(a2txt()), left: () => setA2(-1), right: () => setA2(1), act: () => setA2(1) });
          // impl-11 P3 踏板与牵引：踏板渐变 × 牵引辅助，四档（只作用于你自己开）
          const PA = [[1, 1], [1, 0], [0, 1], [0, 0]],
            curP = () => { const i = PA.findIndex(a => !!a[0] === !!S.pedalOn && !!a[1] === !!S.assistTraction); return i < 0 ? 0 : i; },
            setPA = d => { const a = PA[(curP() + d + PA.length) % PA.length]; S.pedalOn = !!a[0]; S.assistTraction = !!a[1]; sev('pedal_aids', { pedal: S.pedalOn, traction: S.assistTraction }); };
          it.push({ label: '踏板与牵引', pedalaids: true, val: () => arr('踏板渐变' + (S.pedalOn ? '开' : '关') + ' · 牵引辅助' + (S.assistTraction ? '开' : '关')), left: () => setPA(-1), right: () => setPA(1), act: () => setPA(1) });
        }
        it.push({ label: '▶ 开始' + MODE_NAME[S.mode] + (PICK12.length && S.mode === 'race' ? ' · 2026 大奖赛 ' + M2.Q18R11.laps + ' 圈' : ''), act: () => { if (PICK12.length && S.mode === 'race') { trackPick = raceTrack(); startQ11(); } else startRun(specFor(S.mode)); } });   // R12: a garage race is the full R12 grand prix on the chosen circuit
        it.push({ label: '返回模式选择', act: () => go('mode') });
        return it;
      },
      left: () => '<h2>车库 · ' + MODE_NAME[S.mode] + '</h2><div class="sub">配置标识 <b>' + cfgFor().config_id + '</b>' + (S.mode !== 'diag' ? '　离地' + M2.RIDE[S.ride].name : '') + '<br>' + M2.tracks[specFor(S.mode).track].name + (S.mode === 'event' ? '<br>' + curEvent().name + '　过关：' + evGoalText(curEvent()) : '') +
        ((S.mode === 'practice' || S.mode === 'race') && S.weather !== 'dry' ? '<br>天气 ' + WXN(S.weather) + '：' + wxBrief() : '') +
        (S.mode === 'race' && PICK12.length ? '<br>2026 大奖赛 · ' + M2.Q18R11.laps + ' 圈 · 一次进站（P 自动选胎）· 实时驾驶' : S.mode === 'race' ? '<br>法定胎龄 / 前后轴破绽：' + (rules14Applies() ? (S.tyreAge14 ? '开' : '关') + ' / ' + (S.axleU7 ? '开' : '关') : '本场不生效') + '（仅常规 12 圈干地）' : '') + '</div>',
      right: () => {
        const cfg = cfgFor(), it = items()[S.focus.garage || 0] || {};
        if (cfg.model !== 'G1') {   // 诊断模式：固定 M0 车辆
          return '<h2>固定 M1 车辆，不接受改装</h2><div class="note">诊断模式使用 M1 继承的车辆（配置标识 ' + cfg.config_id + '）：运动学模型，没有抓地极限，固定转角下转弯半径与速度无关。零件、预设和性能指标在这里都不适用。</div>' +
            UI.paramTable(cfg.params, Object.keys(cfg.params)) + '<div class="muted">规则：四轮全部离开路面即作废；不能用 T 恢复；' + M2.MODES.diag.timeout_s + ' 秒超时。</div>';
        }
        const pv = previewCfg(), defP = M2.resolveParts(M2.DEFAULT_PARTS).params;
        const shownCfg = pv || cfg;
        let h = '';
        if (S.mode === 'event' && !it.ev) { const e = curEvent(); h += '<div class="note"><b>' + e.name + '</b>　' + evCond(e) + '　过关：<b>' + evGoalText(e) + '</b><br>改装思路：' + e.need + '</div>'; }
        /* rCompact（render 里按放不放得下逐级设）：0 照原样；1 收起组合效果；2 焦点不在零件 / 离地高度 / 预设上时，这台车 / 性能指标也收成一行 */
        const carItem = !!(it.cat || it.ride || it.preset);
        if (rCompact >= 2 && !carItem) h += '<h2>这台车：' + UI.esc(buildName(shownCfg)) + '</h2><div class="muted">这一项的说明较长，性能指标和组合效果先收起；焦点移到零件项上就能看到。</div>';
        else {
          h += '<h2>' + (pv ? '预览：' : '这台车：') + UI.esc(buildName(shownCfg)) + '</h2>' + traitsHtml(M2.derivedStats(defP), M2.derivedStats(shownCfg.params));
          h += '<h2>性能指标' + (pv ? '（预览 ' + pv.config_id + '）' : '') + '</h2>' + UI.statBars(M2.derivedStats(defP), M2.derivedStats(cfg.params), pv ? M2.derivedStats(pv.params) : null);
          if (rCompact >= 1) h += '<div class="muted">组合效果先收起（这一项的说明较长）；焦点移到零件项上就能看到。</div>'; else h += synHtml(cfg, pv);
        }
        if (it.cat) { const c = partCat(it.cat), cur = partId(S.parts, c.cat), p = previewId(c.cat), o = c.options.find(x => x.id === p);
          h += '<h2>' + c.name + '：' + o.name + (p === cur ? '（已装）' : '（预览，尚未装上）') + '</h2><div class="note">' + o.desc + '</div>' +
            (c.cat === 'tyre' ? tyreStartHintQ10() + tyreTable() : '<table class="t">' + c.options.filter(x => x.id !== p).map(x => '<tr><td>' + x.name + (x.id === cur ? ' <span class="chg">已装</span>' : '') + '</td><td>' + x.desc + '</td></tr>').join('') + '</table>') +
            (c.cat === 'aero' || c.cat === 'chassis' ? tunnelCompare(c.cat) : ''); }
        else if (it.ride) h += rideHtml();
        else if (it.wx || it.stt || it.wxz || it.wxr || it.wxt) h += wxHtml();
        else if (it.t13 || it.t13m) h += T13_TEXT(it);
        else if (it.fix15) h += '<h2>' + it.fix15.name + '</h2><div class="note">' + it.fix15.note + '<br>仅常规 12 圈干地短赛，须开启「' + it.fix15.need + '」。关闭不写入开局设置，不改旧回放。</div>';
        else if (it.age14 || it.axle7) h += rules14Note(it);
        else if (it.windL3) h += '<h2>正式分段风场 L3</h2><div class="note">独立环境物理，默认关；只影响下次新开的 loopB 常规短赛，不改当前 Run。主逆风 [30,128) 沿道路切线反向增阻，跟驰减阻的相对价值放大；末段 [370.6,min(422.3,TOTAL)) 侧向载荷 / 下压折损，不跨 SF。低阻翼与贴地更敏感，高下压、稳健离地、高稳定车手损失较小。玩家稳定读取招募车手原始 rt.con，AI 读取 drv.err；未招募自驾用中性值。AI 与玩家共用抓地裕度。<br>开启写入 spec / F10，重赛与公平影子沿用。尾流与风区 HUD 两个显示开关独立，不会开启物理。风洞演示风档不进入正式赛；Q8 试跑联动另行选择无风基线或同源 L3，默认关闭，工程师席与亲自试车同步所选试验风场。</div>';
        else if (it.l2) h += '<h2>L2 只读画面：' + (l2View[it.l2] ? '开' : '关') + '</h2><div class="note"><b>显示与正式物理分离</b>：L3 只由车库「正式分段风场 L3」决定；本开关不改物理。物理关闭时显示预览·无物理风，开启时显示真实局部载荷和阻力。loopB 金色 S0 [30,128) 为逆风规划；紫色末段 [370.6,min(422.3,TOTAL)) 为侧风规划，不跨 SF。风区小地图在全景/低追/贴车/二维下也常驻。<br>尾流可视化读取真实 draft，青色气流不是脏空气。尾流百分比是强度，不等于减阻百分比；脏空气强度不等于总抓地损失。不承诺增压、冷却或圈速。<br>左右键、Enter 或鼠标直接切显示；不改变零件、比赛规则或轨迹。尾流 3D 强化需行驶特效为风格化；简洁/关闭不强制开启粒子。</div>';
        else if (it.p4ps || it.p4bx || it.p4pf) h += p4Html(it);
        else if (it.aids) h += AIDS_TEXT();
        else if (it.assist2) h += ASSIST2_TEXT();
        else if (it.pedalaids) h += PEDAL_TEXT();
        else if (it.rstyle) h += STYLE_TEXT();
        else if (it.gridpos) h += GRID_TEXT();
        else if (it.battle) h += BATTLE_TEXT();
        else if (it.format) { const f = raceFormat(); h += '<h2>比赛形式：' + f.name + '（' + f.laps + ' 圈）</h2><div class="note">' + f.note + '　时间上限 ' + Math.max(M2.RACE.time_limit_s, (M2.RACE.time_per_lap_s || 0) * f.laps) + ' 秒。</div>' + tyreTable(); }
        else if (it.preset) { const p = M2.PRESETS[S.presetIdx]; h += '<h2>预设：' + p.name + '</h2><div class="note">' + (p.note ? p.note + '<br>' : '') + cfgText(Object.assign({}, M2.DEFAULT_PARTS, p.parts)) + '<br>配置标识 ' + M2.resolveParts(p.parts).config_id + '</div>'; }
        else if (it.level) { const l = aiLevel(); h += '<h2>对手强度：' + l.name + '</h2><div class="note">' + aiLevelDesc(l) + (l.defend ? '这一档被追近时会换线防守（一次，不来回挡；保守型车手不防守）。' : '这一档不防守。') + '每位车手在这一档的基础上有自己的节奏、攻防和磨胎习惯。</div>' + drvTable() + '<div class="muted">' + raceAI().map(aiBuildText).join('；') + '。对手与你用同一个车辆模型和同样的规则。</div>'; }
        else if (it.pilot || it.drv) h += PILOT_TEXT() + '<h2>可招募的车手</h2>' + DRV().map(d => '<div class="' + (d.id === drvOf(S.driver).id ? 'dsel' : 'dnot') + '">' + drvCard(d) + '</div>').join('');
        else if (it.inc) h += '<h2>赛道事故：' + INC_NAME[S.incidents] + '</h2><div class="note">' + INC_TEXT(S.incidents) + '</div>' + drvTable(S.mode === 'event' ? curEvent().ai_ids : null);
        else if (it.assist) h += '<h2>并排保护：' + (S.assistSide ? '开' : '关') + '</h2><div class="note">开：旁边紧贴着有车时，朝它那边打方向暂时不生效（相当于不往人家车身上打方向），已经在离开它时不受影响。只影响你自己，对手本来就会让出并排空间。<br>关：完全由你控制。</div>';
        else if (it.ev) h += evCard(curEvent());
        else if (it.wear0) h += '<h2>起步轮胎：' + wear0Name(S.wear0) + '</h2><div class="note">只在自由练习里有：按上述胎况出发（抓地 ' + pc(M2.tyreFactor(S.wear0)) + '），用来体验旧胎时刹车变长、弯中推头、出弯车尾外甩。进站换胎后回到新胎。</div>';
        else if (it.track) { const T = M2.tracks[specFor(S.mode).track]; h += '<h2>' + T.name + '</h2><div class="note">' + (T.closed ? '一圈' : '全程') + ' ' + T.TOTAL.toFixed(0) + ' 单位，路宽 ' + (2 * T.HW).toFixed(1) + '（车宽 ' + M2.CAR_BODY.width + '），' + (T.closed ? '闭环' : '开放道路') + '，' + T.gates.length + ' 道检查门' + (T.speed_trap_s != null ? '，有测速点' : '') + '。背景就是这条道路的全景。' + (M2.trackDefs && M2.trackDefs[T.id] && M2.trackDefs[T.id].info ? '<br>' + T.prims.filter(q => q.kind === 'A').length + ' 个弯。' + M2.trackDefs[T.id].info : '') + '</div>'; }
        h += '<div class="muted">← → 先看变化（左下角的车和上面的指标条同时变），Enter 才装上。替代件不一定更强，每个都有得有失。驾驶中不能换零件。</div>';
        if ((S.mode === 'race' || S.mode === 'event') && !it.inc) h += '<div class="note">' + MODE_NAME[S.mode] + '：' + CONTACT_TEXT() + '</div>';
        return h;
      },
      back: () => go('mode'),
      hint: '↑↓ 选择　← → 预览选项　Enter 装上 / 确认　Esc 返回',
    },
    /* L2 preview handles live on the right. Actions are explicit; no left/right installs. */
    tunnel: {
      items: () => [{ label: '工程师跑 A/B · 各两圈', act: () => M2.tunnelUI.engineer() },
        { label: '取消后台试跑', act: () => M2.tunnelUI.stop() },
        { label: '明确应用预览 setup', act: () => M2.tunnelUI.apply() },
        { label: '亲自驾驶预览 setup · 两圈', act: () => M2.tunnelUI.drive() },
        { label: '返回车库 · 不自动应用', act: () => go('garage') }],
      left: () => '<h2>风洞 <span class="sub">L1 / L2</span></h2><div class="sub">先预览，再决定。<br>车库配置 <b>' + cfgFor().config_id + '</b><br>离地 ' + M2.RIDE[S.ride].name + '</div><div class="note">演示风与 setup/车手只改预览。<br>Q8 试跑风联动：关时旧无风路径；开时默认跟车库，可选无风基线 / 同源 L3。<br>工程师：真实引擎、单车干地两圈，成绩按所选试验物理风标注。<br>应用只提交六件 + ride，不更改车手、赛事风况或正赛种子。</div>',
      right: () => tunnelVizHtml(),
      back: () => go('garage'),
      hint: '右侧选择预览　左侧明确执行　Esc 返回',
    },
    settings: {
      items: () => settingsItems().concat([{ label: '按键设置', val: () => bindsChanged() ? '已修改' : '默认', act: () => go('keys') }, { label: '返回', act: () => go(S.prevScreen || 'mode') }]),
      left: () => '<h2>设置</h2>', right: settingsNote, back: () => go(S.prevScreen || 'mode'),
      hint: '↑↓ 选择　← → 更改　Enter 确认　Esc 返回',
    },
    keys: {
      items: () => BIND_UI.map(k => {
        const name = BIND_UI_NAMES[k] || BIND_ACTIONS.find(a => a[0] === k)?.[1] || k;
        return {
          label: name, val: () => S.capture === k ? '按下新的键…（Esc 取消）' : codeName(S.binds[k]) + (S.binds[k] !== BIND_DEFAULT[k] ? '　<span class="sub" style="cursor:pointer" data-reset="' + k + '">恢复默认</span>' : ''),
          act: () => { S.capture = k; }
        };
      }).concat([
        { label: '全部恢复默认', act: () => { S.binds = Object.assign({}, BIND_DEFAULT); sev('bind', { binds: Object.assign({}, S.binds), reset: true }); try { localStorage.removeItem(BIND_LS_KEY); } catch(e){} } },
        { label: '返回设置', act: () => go('settings') }
      ]),
      left: () => '<h2>按键设置</h2><div class="sub">点击一行按 Enter，再按下想用的键。冲突时两者互换。</div>',
      right: () => '<h2>说明</h2><div class="note">选中一项按 Enter，再按下想用的键。若该键已被别的操作占用，两者互换。按 Esc 取消。</div>' +
        '<table class="t"><tr><td>不可绑定</td><td>Esc、空格、Enter、Tab、F1–F12。</td></tr>' +
        '<tr><td>备用键</td><td>方向键 ← → 始终可用于左右，↑ 可用于油门；改主键不影响备用键。</td></tr>' +
        '<tr><td>保存</td><td>自动保存到浏览器，刷新后保持；换设备不跟随。</td></tr></table>',
      back: () => { if (S.capture) S.capture = null; else go('settings'); },
      hint: '↑↓ 选择　Enter 开始绑定　Esc 返回',
    },
    help: {
      items: () => [{ label: '返回', act: () => go(S.prevScreen || 'mode') }],
      left: () => '<h2>操作说明</h2>',
      right: () => '<table class="t"><tr><td>' + kn('ArrowLeft') + ' ' + kn('ArrowRight') + '</td><td>车辆自身的左转 / 右转（<b>相对车身，不是屏幕方向</b>；任何镜头下都一样）。按住时转角逐渐建立，松开逐渐回正；两个同时按住 = 不转。</td></tr>' +
        '<tr><td>' + kn('KeyW') + '</td><td>推进。不按踏板时车辆滑行减速。</td></tr><tr><td>' + kn('KeyS') + '</td><td>制动。与推进同按时制动优先。不会倒车。</td></tr>' +
        '<tr><td><kbd>Esc</kbd></td><td>暂停（暂停菜单里可换镜头与画质、重来、回车库）</td></tr><tr><td><kbd>空格</kbd></td><td>暂停中继续。继续后仍按着的键不生效，需松开再按。</td></tr>' +
        '<tr><td>' + kn('KeyR') + '</td><td>立即从起点重来（同一配置）</td></tr><tr><td>' + kn('KeyT') + '</td><td>回到道路（练习和短赛；计为一次恢复）</td></tr>' +
        '<tr><td>' + kn('ShiftLeft') + '</td><td>电推：装了混动电驱或动能回收（有电池）时，推进中<b>按住</b>释放电量（附加功率），松开就不放电，可以把电留到出弯或超车。制动时自动充电。对手自动释放。</td></tr>' +
        '<tr><td>' + kn('KeyP') + '</td><td>请求进站并选择配方：每按一次 软 → 中 → 硬 → 取消。经过维修道入口（主直道末端外侧）时自动驶入、换胎、出站；维修区内按键暂时不起作用。练习里也可以进站。最后一圈不能进站。</td></tr>' +
        '<tr><td>' + kn('Digit1') + ' ' + kn('Digit2') + ' ' + kn('Digit3') + ' ' + kn('Digit0') + '</td><td>直接请求本圈进站换 软 / 中 / 硬（再按同一个取消），' + kn('Digit0') + ' 取消。自己开和车手开都能用——一下就选好，不用数按了几次 P。</td></tr>' +
        '<tr><td>' + kn('KeyG') + '</td><td><b>胎龄保底：强制豁免 / 恢复</b>（仅 pit_guard15 与法定胎龄都生效时，赛中可用；默认 G 是独立未占用键）。豁免撤销自动进站令，不动明确手动令，违规仍完赛罚 15 秒；再按恢复。无线电 X 只拒本圈抢停，Z、预约、数字0或再按同配方取消都不关闭保底；最后合法入口安全优先，已有明确配方优先。自驾不兜底，末圈不进站，错过入口不会瞬移，也不撤销旧罚时。</td></tr>' +
        '<tr><td>' + kn('KeyC') + '</td><td>短赛与赛事里：自己开 ↔ 交给你的车手开（车库“发车时”选默认的一种）。比赛中随时切换，在下一个网格点（1/120 秒）生效。</td></tr>' +
        '<tr><td>' + kn('KeyE') + '</td><td>缠斗规则开时：<b>超车能量</b>。过起终点线时离前车不到 ' + M2.BATTLE.ot_gap_s + ' 秒，这一圈能用一次（车旁出现青色“超车能量”）：' + M2.BATTLE.ot_s + ' 秒附加功率。自己开按下就用；车手开时车手在直道上自己用，你按 = 现在就用。</td></tr>' +
        '<tr><td>' + kn('KeyQ') + '</td><td>车手开 + 缠斗规则：<b>死守</b>。' + M2.BATTLE.q_s + ' 秒内车手更早封线、不让线，弯里慢一点。</td></tr>' +
        (M2.ENERGY ? '<tr><td>电能博弈</td><td>（比赛性格选“电能博弈”或“大集团”时；冲刺赛缺省经典、策略赛缺省电能博弈）每台车一块电池（车旁电量条，没电变红、电推中断）。过起终点线时离前车不到 ' + M2.ENERGY.det_gap_s + ' 秒 → 冲刺槽 +' + M2.ENERGY.ot.s + ' 秒（最多存 ' + M2.ENERGY.ot.bank + ' 秒，用完为止）。' +
          '自己开：按住 ' + kn('ShiftLeft') + ' 全力部署，' + kn('KeyE') + ' 冲刺 / 暂停。车手开：' + kn('ArrowLeft') + ' ' + kn('ArrowRight') + ' 换部署图（蓄电 / 均衡 / 后段集中 / 全力），' + kn('KeyF') + ' 换战术（自由 / 跟住 / 进攻 / 甩开），' + kn('KeyE') + ' 现在就冲刺，' + kn('KeyQ') + ' 死守。' +
          '车手会用无线电请示（每圈最多 1 次、每场最多 ' + M2.MANAGER.radio.max + ' 次）：' + kn('KeyZ') + ' / ' + kn('KeyX') + ' 选，' + M2.MANAGER.radio.timeout_s + ' 秒不答按车手性格选。前后车的电量和冲刺槽写在它们的名牌上。</td></tr>' : '') +
        '<tr><td>' + kn('Digit4') + ' ' + kn('Digit5') + '</td><td>有天气时：本圈进站换 半雨 / 全雨胎（再按取消）。</td></tr>' +
        '<tr><td>' + kn('ArrowUp') + ' ' + kn('ArrowDown') + '</td><td>只在车手开时：车手节奏 保胎 / 标准 / 进攻（自己开时 ↑ ↓ 不起作用）。</td></tr>' +
        '<tr><td>菜单</td><td><kbd>↑</kbd><kbd>↓</kbd> 选择，<kbd>←</kbd><kbd>→</kbd> 更改，<kbd>Enter</kbd> 确认，<kbd>Esc</kbd> 返回；鼠标也可点击。</td></tr>' +
        '<tr><td><kbd>V</kbd></td><td>贴车镜头：比赛中在 策略视角 → 低追 → 贴车 之间循环（只改画面；固定全景和二维后备画面下不可用）。</td></tr>' + '<tr><td>研究者</td><td><kbd>F2</kbd> 诊断叠加　<kbd>F4</kbd> 调试透视（彩线 / 车头小字 / 滑块）　<kbd>F9</kbd> 同步标记　<kbd>F10</kbd> 导出日志　<kbd>F8</kbd> 结束测试</td></tr></table>' +
        '<h2>车怎么开（练习与短赛）</h2><div class="note">' + MODEL_TEXT() + '</div>' +
        '<h2>画面上有什么</h2><table class="t">' +
        '<tr><td>你的车</td><td>红色，地面有黄色圆环，头顶有“你”。车头是有前翼的一端。对手车头顶有名字。<b>车身外观如实反映零件</b>：尾翼和前翼大小 = 空力；胎侧色带 = 当前轮胎（红软 / 黄中 / 白硬，进站换胎后跟着变）；进气口 = 大涡轮，侧箱顶面青色 = 电池（混动 / 飞轮）；轮内制动盘大小 = 制动；车尾两个小色点 = 差速（左：蓝 保胎 / 橙 锁止）与底盘（右：紫 电磁悬挂 / 绿 重型摆臂）。</td></tr>' +
        '<tr><td>道路</td><td>弯道内侧（和出弯外侧）有红白路肩；弯外侧有轮胎墙和围栏（只是布景，撞不上）；急弯前有 3-2-1 距离牌；制动区路面上有深色胶痕；路面靠边的淡箭头是行驶方向，<b>不是推荐路线</b>。黄色门柱是检查门，下一道门更亮；蓝色立柱是测速点。</td></tr>' +
        '<tr><td>左下仪表</td><td>速度（条的满格 = 本车无尾流极速）、踏板、转向（黄块 = 车轮实际转角，白框 = 你的请求）、抓地使用（到白线 = 用满；变红 = 超出，车头在往外推）。<b>轮胎</b>：配方色块、阶段、剩余寿命条（白线 = 衰退期起点）、当前抓地百分比、约几圈后衰退；比赛中另有“到终点预计胎况剩余”。装了大涡轮 / 电池时显示增压条 / 电量条。请求进站后显示要换的配方。尾流、转速上限只在起作用时出现。设置里把“仪表信息”改成“完整”可以一直显示全部读数。</td></tr>' +
        '<tr><td>右上小地图</td><td>整条道路与所有车的位置，蓝色短线是测速点。小地图方向固定，不随镜头转动（红色三角的尖端是你的车头方向）。下方会短暂显示测速值和每一段的用时差。</td></tr>' +
        '<tr><td>镜头</td><td>赛道朝向（默认：镜头对齐前方赛道走向，不跟车身）／固定朝向／随车转向／固定全景。只能在暂停或设置里切换。</td></tr>' +
        '<tr><td>圈差与逐弯提示</td><td>画面正上方的数字 = 这一圈到目前为止比对照圈快（绿，负数）或慢（橙，正数）多少秒。每过一个弯，右侧提示这个弯比对照圈差多少、刹车点早晚、出弯速度差。对照圈是你自己开出来的圈。</td></tr>' +
        '<tr><td>零件在行驶中的样子</td><td>动力：排气火焰按当时的实际推进（大涡轮增压建满、电推释放时更长更亮），到转速上限时回火爆闪。空力：尾翼两端的白色涡流。制动：车轮甩出的橙红热流、变红变宽的尾灯光带。轮胎：推头时的烟团颜色（红软 / 黄中 / 白硬）。快速打方向时前轮旁有短划。</td></tr></table>' +
        '<table class="t"><tr><td>走线辅助</td><td>自己开时路面上的彩色带：外—内—外的走线，<b style="color:#3be673">绿</b> = 可以加速，<b style="color:#ffd633">黄</b> = 在极限上，<b style="color:#ff3a2e">红</b> = 该刹车了（按你现在的车速算，每秒更新）。车库“驾驶辅助”里可关。</td></tr>' +
        '<tr><td>缠斗</td><td>车下的红色脉动光环 = 压迫值（越红越接近崩溃）；对手名牌下的红条 = 你给它的压力；名牌上的“宿敌”= 被你撞过 ' + M2.BATTLE.nem_at + ' 次、专门找你麻烦的车；青色尾灯与“能量”= 超车能量释放中；车轮冒白烟 = 被压垮、刹车抱死冲大。</td></tr>' +
        '<tr><td>雨天</td><td>路面越暗越反光 = 积水越深；雨停后走线上先干出一条颜色更深的干线。车后的水雾、雨点水圈只是显示。积水深、车速高时会滑水：画面上方提示“滑水”。轮胎色：' + tyreChip('I') + ' 半雨　' + tyreChip('W') + ' 全雨。</td></tr>' +
        '<tr><td>赌天气</td><td>车库“天气”选“赌天气”：雨强连续变化（无雨 → 小雨 → 中雨 → 大雨，也是慢慢退下去），预报只给<b>概率</b>（下雨 / 中雨以上 / 大雨 / 若下雨是大雨），真实天气比赛里才揭晓。小雨、中雨 → 半雨胎，大雨 → 全雨胎。积水涨得快、退得慢，雨停后走线先干。每一场是不同的一天，赛后有“预报 vs 实际”的复盘。</td></tr>' +
        '<tr><td>操控辅助</td><td>车库“操控辅助”：<b>护航</b>（快贴上别的车时，朝那一侧的转向暂不生效，车上弹“护航”）、<b>稳车</b>（车尾快甩出去而你没反打时自动反打 + 收油，弹“稳车”）、<b>记功</b>（“险过！”“救回来了！”弹字与提示音）。只在你自己开时介入。</td></tr>' +
        '<tr><td>踏板与牵引</td><td>车库“踏板与牵引”（默认开）：<b>踏板渐变</b>——按住 ' + kn('KeyW') + ' 先给半油门再慢慢升满，点一下 = 半油门；松 ' + kn('KeyS') + ' 刹车逐渐退回（循迹刹车）。<b>牵引辅助</b>——满油门出弯时把驱动力收到后轴刚好不甩。仪表踏板旁的两条细条：绿 = 油门、红 = 刹车，油门条变橙 = 牵引辅助正在起作用。只在你自己开时。</td></tr>' +
        '<tr><td>电影镜头 / 颤抖</td><td>车手开时导播会切 空镜 / 低机位 / 特写；你按 ' + kn('KeyC') + ' 接管时有一下推镜；紧张时车下出现“手痒？按 ' + kn('KeyC') + ' 接管”。碰撞、险过、路肩、滑移时画面会轻微<b>转动</b>（不平移），声音里有低频路面隆隆声。设置里可单独关。</td></tr></table>' +
        '<div class="note"><b>只是显示、不影响模拟</b>：车身俯仰/侧倾只是显示，不影响模拟；车轮滚动、刹车灯、阴影、全部行驶特效（火焰、涡流、热流、烟、擦痕、气流条、速度条等）、幽灵车、地形起伏、护栏、围栏、广告牌、灌木、导向牌同样只是显示。声音是提示：速度反馈音只随车速变化，不是引擎转速。</div>' +
        '<div class="muted">失去焦点、切换标签页、改变窗口大小或出现长帧时会自动暂停。暂停期间按下的驾驶键会被丢弃。驾驶键可在 设置 → 按键设置 中更改。</div>',
      back: () => go(S.prevScreen || 'mode'), hint: 'Enter / Esc 返回',
    },
    pause: {
      items: () => {
        const run = S.run; if (!run || run.phase !== 'PAUSED') return [];
        if (S.pauseSub === 'settings') return settingsItems().concat([{ label: '返回暂停菜单', act: () => { S.pauseSub = null; } }]);
        const done = run.spec.mode === 'race' && run.cars[0].finished;
        const quitLabel = run.spec.mode === 'race' ? (done ? '不等其他车，直接看结果' : '放弃本场（显示结果）') : (run.spec.mode === 'diag' ? '结束本次（显示结果）' : '结束练习（显示结果）');
        return [
          { label: '继续', val: () => '空格', act: () => feed({ kind: 'ui', action: 'resume', raw_ts: performance.now() }) },
          { label: '重来', val: () => codeName(S.binds.KeyR), act: () => feed({ kind: 'ui', action: 'restart' }) },
          { label: '镜头 / 画面 / 声音设置', act: () => { S.pauseSub = 'settings'; S.focus.pauseSub = 0; } },
          { label: quitLabel, act: () => feed({ kind: 'ui', action: 'retire' }) },
          { label: run&&run.spec.q16===true?'返回 Q18 主菜单':'返回车库（换零件）', act: () => feed({ kind: 'ui', action: 'to_garage' }) },
        ];
      },
      back: () => { if (S.pauseSub) S.pauseSub = null; },
    },
    result: {
      items: () => [
        { label: '再来一次（同配置）', val: () => codeName(S.binds.KeyR), act: () => startRun(respec(S.lastResult.spec || S.lastResult)) },
        S.lastResult.evPass && nextEvent(S.lastResult.event) ? { label: '▶ 下一站：' + nextEvent(S.lastResult.event).name, act: () => { S.event = nextEvent(S.lastResult.event).id; S.mode = 'event'; S.parts = Object.assign({}, M2.DEFAULT_PARTS, S.lastResult.parts); go('garage'); } } : null,
        { label: '返回车库（换零件）', act: () => { S.mode = S.lastResult.ui_mode || S.lastResult.mode; if (S.lastResult.event) S.event = S.lastResult.event; S.parts = Object.assign({}, M2.DEFAULT_PARTS, S.lastResult.parts); go('garage'); } },
        cornerRows(S.lastResult) ? { label: '右栏显示', val: () => (S.resultTab === 'corner' ? '◀ 逐弯对照 ▶' : '◀ 总览 ▶'), left: () => { S.resultTab = S.resultTab === 'corner' ? 'overview' : 'corner'; }, right: () => { S.resultTab = S.resultTab === 'corner' ? 'overview' : 'corner'; } } : null,
        { label: '返回模式选择', act: () => go('mode') },
        { label: '导出日志', val: () => S.lastExport ? '上次 ' + S.lastExport : 'F10', act: exportLog },
        { label: '结束测试', act: endSession },
      ],
      left: () => resultLeft(), right: () => resultRight(), below: () => resultBelow(), back: () => { S.mode = S.lastResult.ui_mode || S.lastResult.mode; if (S.lastResult.event) S.event = S.lastResult.event; S.parts = Object.assign({}, M2.DEFAULT_PARTS, S.lastResult.parts); go('garage'); },
      hint: '↑↓ 选择　Enter 确认　Esc 返回车库（按重来键 = 再来一次）',
    },
    ended: {
      items: () => [{ label: '导出日志', val: () => S.lastExport ? '上次 ' + S.lastExport : 'F10', act: exportLog }, { label: '开始新会话（刷新页面）', act: () => location.reload() }],
      left: () => '<h2>测试已结束</h2><p>共驾驶 ' + S.runs.length + ' 次，显示结果 ' + S.results.length + ' 次。</p><p class="muted">刷新页面前请先导出日志；日志不会自动保存。</p>',
      right: () => '', hint: '↑↓ 选择　Enter 确认',
    },
  };

  const REASON = UI.REASON;
  /* 短赛“算完成”= 玩家已冲线（不看结束原因：核心可能在玩家冲线后继续比赛，再以别的原因结束） */
  const raceDone = r => r.mode === 'race' && !!r.summary.finished;
  /* ---- impl-13 P4 D3 明确反馈 / 影子对照（spec.fb13；规则见 config.js M2.FB13，影子见 shadow13.js）。弹字只在车手开时出现 ---- */
  function fbStop() { if (fbSh && fbSh.ctl) fbSh.ctl.stop(); fbSh = null; }
  function fbStart(full) {
    fbStop();
    if (!(full.fb13 && full.mode === 'race' && full.pilot === 'driver' && S.run && S.run.fbst && M2.shadow13)) return;
    const sd = { run: S.run, ctl: null, n: 0, pits: 0 }; fbSh = sd;
    sd.ctl = M2.shadow13.start(full, null, res => { sev('shadow_done', { ms: sd.ctl ? sd.ctl.ready_ms : null, mode: sd.ctl ? sd.ctl.mode : null, laps: res.laps.length }); }, { trace: !!S.fbGhost });
    sev('shadow_start', { mode: sd.ctl.mode, err: sd.ctl.err || undefined });
  }
  /* 每帧：① 每次过线，影子也算到这一圈了，就弹“比你一个键都不按：+1 名，快 3.2 秒”；② 多停一次时把代价指回源头 */
  function fbTick(snap, p, now) {
    const sd = fbSh; if (!sd || sd.run !== S.run || !S.run.fbst || snap.pilot !== 'driver' || S.run.selfTicks > 0) return;   // 中途自己开过：同一场“车手一路开”的对照不成立
    const ctl = sd.ctl, L = S.run.fbst.laps; let last = null;
    while (sd.n < L.length && ctl.laps[sd.n]) { last = { rec: L[sd.n], sh: ctl.laps[sd.n] }; sd.n += 1; }
    if (last && sd.n === L.length) { const st = M2.shadow13.settle(last.rec, last.sh); if (st) { popMsg(UI.esc(st.text), st.cls, '第 ' + last.rec.lap + ' 圈过线 · 对照 = 不按键、不采纳战术建议', 2800); if (hudRun && hudRun.pop) hudRun.pop.hold = hudRun.pop.t0 + 1600; sev('fb_settle', { lap: last.rec.lap, dpos: st.dPos, dt: +st.dT.toFixed(2) }); } }
    if (p.pits > sd.pits) {
      sd.pits = p.pits;
      if (ctl.res && p.pits > ctl.res.pits) {   // 比不按键多停了一次
        const lp = L.filter(x => x.pit).map(x => x.lap), from = lp.length ? lp[lp.length - 1] : 0, cur = S.run.lapOf(S.run.player());
        const ps = S.run.fbst.cmds.filter(c => c.pace === 'push' && c.lap > from), loss = (M2.PIT4 && M2.PIT4.loss_s) || 7.3;
        popMsg('多停一次 −' + loss.toFixed(1) + ' 秒', 'down', ps.length ? '← 第 ' + ps[0].lap + '–' + Math.max(ps[0].lap, cur - 1) + ' 圈的进攻把这套胎磨快了（不按键只停 ' + ctl.res.pits + ' 次）' : '← 不按键只停 ' + ctl.res.pits + ' 次，这次提前了', 3200);
        sev('fb_extra_stop', { lap: cur, pits: p.pits, shadow_pits: ctl.res.pits });
      }
    }
  }
  /* 影子车的位置（只在“影子车”开、车手一路开、影子的位置记录已到时有；否则 null） */
  function fbGhostPose(run, snap) {
    const sd = fbSh; if (!S.fbGhost || !sd || sd.run !== run || !sd.ctl || !sd.ctl.trace || snap.pilot !== 'driver' || run.selfTicks > 0 || snap.phase !== 'RUNNING' || snap.playerFinished || !M2.shadow13.ghostAt) return null;
    return M2.shadow13.ghostAt(sd.ctl.trace, snap.t);
  }
  /* 超越高光：刚换新胎（≤ 2.6 圈）超过了胎更旧的对手 → Undercut（他还没进站）/ 新胎打旧胎。返回 true = 已弹字 */
  function fbOvertake(snap, o) {
    const sd = fbSh; if (!sd || sd.run !== S.run || !S.run.fbst || snap.pilot !== 'driver' || o.type !== 'made') return false;
    const run = S.run, me = run.player(), oc = run.cars.find(c => c.name === o.other_name);
    if (!oc || !me.pits.length || (me.dist - me.stintDist0) > 2.6 * run.T.TOTAL) return false;
    const dw = (oc.wear || 0) - (me.wear || 0); if (dw < 0.15) return false;
    const under = !oc.pits.length;
    popMsg(under ? 'Undercut 成了' : '新胎打旧胎', 'up', '超过 ' + UI.esc(oc.name) + '：对手' + tyreRead(oc.wear || 0) + '，你' + tyreRead(me.wear || 0) + '　▲ 第 ' + snap.cars.find(c => c.isPlayer).pos + ' 名', 2400);
    sev('fb_overtake', { under, dw: +dw.toFixed(2) }); return true;
  }
  /* 结果页：你：第 3；同一场你一个键都不按：第 5 → 你的策略 +2 名；下面逐行加起来 = 总差 */
  function fbResultHtml(r) {
    const s = r.summary, ctl = fbByRes.get(r); if (!s.fb || !raceDone(r) || !ctl) return '';
    if ((s.self_s || 0) > 0.5) return '<div class="sub" style="margin:0.4em 0">你中途自己开了 ' + Math.round(s.self_s) + ' 秒，“同一场车手一路开、你一个键都不按”的对照不成立，这场没有拆名次。</div>';
    const sh = ctl && ctl.res;
    if (!sh) return '<div class="sub" style="margin:0.4em 0">影子对照没有算完' + (ctl && ctl.err ? '（出错：' + UI.esc(ctl.err) + '）' : '（比赛结束得比它快）') + '，这场没有“同一场你一个键都不按”的对照。</div>';
    const me = s.standings.find(x => x.isPlayer);
    const R = { laps: s.fb.laps, cmds: s.fb.cmds, fin: { tot: s.mand && s.mand.finish_total != null ? s.mand.finish_total : s.finish_t, pen: s.mand ? s.mand.player_pen_s || 0 : 0, pos: me.pos, n: s.standings.length } };
    const D = M2.shadow13.decompose(R, sh); if (!D) return '';
    const f = D.fmt, dp = (sh.fin.pos || me.pos) - me.pos, cls = x => (x > 0.05 ? 'better' : x < -0.05 ? 'worse' : '');
    let h = '<div class="evb ' + (dp > 0 || (dp === 0 && D.total > 0.3) ? 'better' : dp < 0 || D.total < -0.3 ? 'worse' : '') + '" style="margin:0.5em 0"><b>你的策略 ' + (dp > 0 ? '+' + dp + ' 名' : dp < 0 ? '−' + (-dp) + ' 名' : '名次没变') + '，' + (D.total >= 0 ? '快 ' : '慢 ') + f.f1(Math.abs(D.total)) + ' 秒</b>';
    h += '<div>你：第 ' + me.pos + '　同一场你一个键都不按：第 ' + (sh.fin.pos || '—') + '　（不按键的名次 = 车手 + 车子 + 这场的运气）</div>';
    for (const row of D.rows) h += '<div class="sub">　' + UI.esc(row.name) + (row.laps.length ? '（第 ' + row.laps.join('、') + ' 圈）' : '') + '　<b class="' + cls(row.s) + '">' + f.sgn(row.s) + ' 秒</b></div>';
    h += '<div class="sub">　合计　<b class="' + cls(D.total) + '">' + f.sgn(D.total) + ' 秒</b>' + (Math.abs(D.est_pace) > 0.05 ? '　（你下节奏指令时弹字估的账：' + f.sgn(D.est_pace) + ' 秒；实测在“调过节奏的圈”一行）' : '') + '</div>';
    h += '<div class="sub">影子是同一设置、同一套公平骰子再跑一场“一个键都不按”的比赛；名次之间的连锁反应（谁挡了谁）也在里面，所以这是对照，不是精确的“如果”。</div></div>';
    return h;
  }
  function resultLeft() {
    const r = S.lastResult, s = r.summary, T = M2.tracks[r.track];
    let h = '<h2>结果 · ' + MODE_NAME[r.ui_mode || r.mode] + '</h2><div class="sub">' + T.name + (s.ai_level != null ? '　对手强度 ' + aiLevelName(s.ai_level) : '') + (s.rules_style ? '　比赛性格 ' + STY_NAME(s.rules_style.style) + (s.rules_style.req === 'random' ? '（随机抽中）' : '') : '') + (s.start_pos && s.start_pos !== 'last' && s.grid ? '　发车 第 ' + (s.grid.indexOf('P') + 1) + ' 格（' + GRID_NAME(s.start_pos) + '）' : '') + (r.wear_mul && r.wear_mul !== 1 ? '　磨损 ×' + r.wear_mul : '') + (r.wear0 ? '　起步轮胎 ' + wear0Name(r.wear0) : '') + '</div>';
    if (r.event) { const e = EVS().find(x => x.id === r.event), nx = nextEvent(r.event);
      h += '<div class="evb ' + (r.evPass ? 'better' : 'worse') + '"><b>' + e.name + '：' + (r.evPass ? '通过' : '未通过') + '</b>' + (r.evPass ? (r.evFirstPass && nx ? '　解锁 ' + nx.name : (nx ? '' : '　全部 ' + EVS().length + ' 站完成')) : '　目标：' + evGoalText(e)) + '</div>'; }
    if (r.mode === 'race') {
      const me = s.standings.find(x => x.isPlayer);
      h += '<div style="font-size:1.6em;margin:0.25em 0"><b>' + (raceDone(r) ? '第 ' + me.pos + ' 名 / ' + s.standings.length : (REASON[r.reason] || r.reason)) + '</b></div>';
      if (raceDone(r)) h += '<div>用时 ' + fmtT(s.finish_t) + (s.recoveries ? '（含 ' + s.recoveries + ' 次恢复，辅助完成）' : '') + '</div>';
      if (raceDone(r) && s.mand) h += '<div>' + (s.mand.player_pen_s ? '<span class="worse">没进站，罚时 +' + s.mand.player_pen_s + ' 秒 → 总计 ' + fmtT(s.mand.finish_total) + '（名次按总计排）</span>' : '正赛须进站一次：你进站了 ' + s.mand.player_stops + ' 次，没有罚时') + '</div>';   // impl-13
      else h += '<div>你完成了 ' + s.laps_done + ' / ' + (s.laps_target || M2.RACE.laps) + ' 圈，当时排第 ' + me.pos + '</div>';
      h += fbResultHtml(r);   // impl-13 P4 D3 结果页拆名次（没有 fb 数据时是空串）
      // impl-7 本场赛事经过：事故、安全车、接触分级、工程师
      const ev7 = [];
      const nmOf = id => (id === 'P' ? '你' : ((s.standings || []).find(x => x.id === id) || { name: id }).name);   // impl-7：重撞是“谁撞人谁出事”，记录 hit = 被撞的车
      if (Array.isArray(s.crashes) && s.crashes.length) ev7.push('事故 ' + s.crashes.map(c => '第 ' + c.lap + ' 圈 ' + (c.car === 'P' ? '<b class="worse">你</b>' : UI.esc(c.name)) + (c.why === 'contact' ? (c.hit ? '（撞上' + UI.esc(nmOf(c.hit)) + '）' : '（被撞）') : '（失控）') + (c.flip ? ' 翻车' : '')).join('，'));
      if (Array.isArray(s.sc_periods) && s.sc_periods.length) ev7.push('安全车 ' + s.sc_periods.map(p => '第 ' + p.lap + ' 圈出动' + (p.t1 != null ? ' ' + Math.round(p.t1 - p.t0) + ' 秒' : '') + (p.pits ? '，' + p.pits + ' 辆车趁机进站' : '')).join('；'));
      if (s.contact_tiers) { const ct = s.contact_tiers; ev7.push('你的接触：轻擦 ' + ct.light + ' · 中等 ' + ct.mid + ' · 重撞 ' + ct.heavy + (s.player_cushions ? '<span class="sub">（近身缓冲 ' + s.player_cushions + ' 次' + (s.assist_side ? '，并排保护 ' + s.assist_side + ' 次' : '') + '）</span>' : '')); }
      if (s.driver_errors) ev7.push('对手失误 ' + s.driver_errors + ' 次');
      // impl-8 驾驶分工与近身攻防
      if (s.driver) { const sw = Array.isArray(s.pilot_switches) ? s.pilot_switches.length : 0;
        ev7.push('驾驶：你自己 ' + Math.round(s.self_s || 0) + ' 秒 · 车手 ' + UI.esc(s.driver.who) + '（总评 ' + s.driver.ovr + '）' + Math.round(s.driver_s || 0) + ' 秒' + (sw ? '　切换 ' + sw + ' 次' : '') + (s.pace_changes ? '　改节奏 ' + s.pace_changes + ' 次' : '')); }
      if (s.yields_to_player || s.yields_by_player || s.defends_vs_player) ev7.push('近身攻防：对手给你让出内线 ' + (s.yields_to_player || 0) + ' 次 · 对手换线防你 ' + (s.defends_vs_player || 0) + ' 次' + (s.yields_by_player ? ' · 你的车手让线 ' + s.yields_by_player + ' 次' : ''));
      ev7.push(...i9Lines(s), ...i10Lines(s));
      if (ev7.length) h += '<div class="small" style="line-height:1.5">' + ev7.join('<br>') + '</div>';
    } else if (r.mode === 'diag' || !T.closed) {
      h += '<div style="font-size:1.5em;margin:0.25em 0"><b>' + (r.reason === 'finish' ? '到达终点 ' + fmtT(s.finish_t) : REASON[r.reason] || r.reason) + '</b></div>';
      if (r.reason === 'finish' && s.recoveries) h += '<div>含 ' + s.recoveries + ' 次恢复：记为辅助完成，不是无辅助完成。</div>';
    } else {
      const un = s.lap_times.filter(l => !l.assisted);
      h += '<div style="font-size:1.4em;margin:0.25em 0"><b>练习结束 · 完成 ' + s.lap_times.length + ' 圈</b></div>';
      h += '<div>练习时长 ' + fmtT(s.timer_start == null ? 0 : s.t - s.timer_start) + '　无辅助最快圈 ' + (un.length ? fmtT(Math.min(...un.map(l => l.t))) : '—') + '</div>';
    }
    if (r.mode !== 'race') { const L9 = i9Lines(s).concat(i10Lines(s)); if (L9.length) h += '<div class="small" style="line-height:1.5">' + L9.join('<br>') + '</div>'; }
    return h;
  }
  /* impl-9 本场：天气与每圈积水、离地高度、缠斗（超车能量 / 压迫 / 宿敌 / 死守）、你自己开时段的操作统计（滑移 / 满舵 / 转向限角生效的占比） */
  function i9Lines(s) {
    const z = s.impl9; if (!z) return [];
    const L = [];
    if (z.weather) L.push('天气：' + WXN(z.weather.kind) + (z.weather.req === 'random' ? '（随机抽到）' : '') + (z.start_tyre ? '　发车胎 ' + UI.esc(STT_NAME[z.start_tyre] || z.start_tyre) : '') +
      (z.wet_laps && z.wet_laps.length ? '<br><span class="sub">每圈（胎 · 走线积水）</span> ' + z.wet_laps.map((l, i) => (i + 1) + ' ' + tyreChip(l.tyre) + ' ' + pc(num(l.wl, 0))).join('　') : ''));
    if (z.ride && z.ride !== 'mid' && M2.RIDE[z.ride]) L.push('离地高度：' + M2.RIDE[z.ride].name);
    if (z.battle) { const o = z.ot || {}, pr = z.pressure || {}, nm = z.nemeses || [], hold = (z.orders || []).filter(x => x.type === 'hold').length;
      L.push('缠斗：超车能量 拿到 ' + (o.gets || 0) + ' 次 · 用了 ' + (o.uses || 0) + ' 次　压垮对手 ' + (pr.forced_by_player || 0) + ' 次 · 被压垮 ' + (pr.on_player || 0) + ' 次' +
        '<span class="sub">（全场压迫失误 ' + (pr.all || 0) + ' 次、超车能量 ' + (o.all_uses || 0) + ' 次）</span>' +
        (nm.length ? '　<b class="worse">宿敌</b> ' + nm.map(n => UI.esc(n.name) + '（第 ' + n.lap + ' 圈）').join('、') : '') + (hold ? '　死守指令 ' + hold + ' 次' : '')); }
    if (z.steer) L.push('操作（你自己开的时段）：滑移 ' + pc(z.steer.slip_share) + ' · 满舵 ' + pc(z.steer.full_lock_share) + ' · 转向限角生效 ' + pc(z.steer.capped_share) +
      '<span class="sub">（对照 impl-8 日志：你 41% / 18%，车手 6.3% / 0%）</span>');
    return L;
  }
  /* impl-10 本场：操控辅助的统计（只写事实；一次都没触发就如实写没触发）与赌天气的一句话。预报复盘表在右栏（i10Review） */
  function i10Lines(s) {
    const z = s.impl10; if (!z) return [];
    const L = [], a = z.assist || {};
    if (a.escort || a.save || a.cue) {
      const P = [];
      if (a.escort) P.push('护航 ' + (z.escorts || 0) + ' 次');
      if (a.save) P.push('稳车 ' + (z.saves || 0) + ' 次');
      if (a.cue) P.push('救回来了 ' + (z.catches || 0) + ' 次', '险过 ' + (z.near_miss || 0) + ' 次' + (z.near_miss_best_combo > 1 ? '（最长连击 ×' + z.near_miss_best_combo + '）' : ''));
      const none = !(z.escorts || z.saves || z.catches || z.near_miss);
      L.push('操控辅助：' + P.join(' · ') + (none ? '<span class="sub">　（这一场一次都没有触发）</span>' : '') +
        '<span class="sub">　护航 = 转向请求被挡下的次数（连续算一次）；险过 = 擦着对手过去且没有接触</span>');
    }
    if (z.weather2) { const w2 = z.weather2, fr = z.forecast_review || [], pk = fr.reduce((m, r) => Math.max(m, r.peak_level), 0);
      L.push('赌天气：今天' + M2.wx2.dayText({ mu: w2.mu, theta: w2.theta }) + '；比赛中出现过的最大雨强 <b>' + M2.wx2.LEVEL_NAME[pk] + '</b>' + (fr.length ? '<span class="sub">　（预报与实际的对照在右栏）</span>' : '')); }
    return L;
  }
  /* 预报复盘：每圈开始时对本圈 / 下一圈 / 下下圈的概率预报，对照实际。只列你真正跑到的圈（没跑到的圈不列，也不进统计）。
   * 每个预报格后面的“→ 档”是这条预报所指的那一刻（那一圈估计的中间时刻）的实际雨强档；“实际”列是你跑这一圈期间的平均与峰值。
   * 只有一场的样本，只能看个例，不能据此判断预报“准不准” */
  function i10Review(s) {
    const z = s.impl10, fr = z && z.forecast_review; if (!fr || !fr.length) return '';
    const laps = Array.from(new Set(fr.map(r => r.lap))).sort((a, b) => a - b), W2 = M2.wx2;
    const fcell = (lap, j) => { const r = fr.find(x => x.lap === lap && x.lead_laps === j); return r ? '<td>' + pp(r.p_rain) + ' / ' + pp(r.p_med) + ' / ' + pp(r.p_heavy) + '<span class="sub"> → ' + W2.LEVEL_NAME[r.at_level] + '</span></td>' : '<td class="muted">—</td>'; };
    let h = '<h2>赌天气复盘：预报 vs 实际</h2><table class="t small wxf"><tr><th>圈</th><th>这一圈实际（平均 · 峰值）</th><th>提前 2 圈</th><th>提前 1 圈</th><th>本圈开始时</th></tr>' +
      laps.map(lap => { const r = fr.find(x => x.lap === lap); return '<tr><td>' + lap + (r.partial ? '<span class="sub">（没跑完）</span>' : '') + '</td><td>' + W2.LEVEL_NAME[r.level] + ' · ' + W2.LEVEL_NAME[r.peak_level] + '</td>' + fcell(lap, 2) + fcell(lap, 1) + fcell(lap, 0) + '</tr>'; }).join('') + '</table>' +
      '<div class="muted">只列你跑到的圈。预报格 = 下雨 / 中雨以上 / 大雨 的概率；“→ 档”是这条预报所指的那一刻（那一圈估计的中间时刻）实际的雨强档。“实际”列是你跑这一圈期间雨强的平均与峰值所在的档' + (fr.some(r => r.partial) ? '（没跑完的那一圈只算到比赛结束）' : '') + '。</div>';
    const hi = fr.filter(r => r.p_rain >= 0.5), lo = fr.filter(r => r.p_rain < 0.2), hit = a => a.filter(r => r.at_level >= 1).length;
    h += '<div class="note">本场的预报：说“下雨 ≥ 50%”的 ' + hi.length + ' 次里，实际下雨 ' + hit(hi) + ' 次；说“&lt; 20%”的 ' + lo.length + ' 次里，实际下雨 ' + hit(lo) + ' 次。' +
      '<br>这只是一场的 ' + fr.length + ' 个预报，样本太少，<b>只能看个例，不能据此说预报准或不准</b>；概率说“30%”的时候，本来就会有 3 成落空的下雨。</div>';
    return h;
  }
  /* impl-12 P4 雨天进站复盘（summary.pit4；下过雨或有人进过站才显示）：轮胎策略图（每车一行，格子颜色 = 那一圈的胎，黑点 = 进站；最上一行 = 每圈湿区数）+ 每队一句“赌对没有”。
   *   名次差与拆分直接来自 sim.js _p4Sum（窗口 = 第一滴雨那一圈开始 → 最后一次换胎种类后那一圈结束）；拆分按超车记录的类型，只是近似 */
  function p4Review(r) {
    const s = r.summary, P = s.pit4; if (!P || !Array.isArray(P.cars) || !P.window) return '';
    if (!P.window.rain && !P.cars.some(c => c.pits && c.pits.length)) return '';
    const st = s.standings || [], N = Math.max(1, P.wet_by_lap.length || s.laps_target || 1), W = P.window;
    const sx = id => st.find(q => q.id === id) || null, aiOf = id => M2.AI.find(a => a.id === id) || null;
    const colOf = id => { const x = sx(id), a = aiOf(id); return x && x.isPlayer ? '#e53935' : (a ? a.color : '#888'); };
    const who = id => { const x = sx(id), a = aiOf(id); return x && x.isPlayer ? '你' : (a ? a.name + ' ' + UI.esc(a.drv ? a.drv.who : '') : UI.esc(x ? x.name : id)); };
    const rows = P.cars.slice().sort((a, b) => ((sx(a.id) || {}).pos || 99) - ((sx(b.id) || {}).pos || 99));
    const tyAt = (c, l) => { let t = c.tyre0; for (const q of c.pits) if (q.lap <= l) t = q.to; return t; };
    const inW = l => l >= W.lap_a && (W.lap_b == null || l <= W.lap_b), laps = []; for (let l = 1; l <= N; l++) laps.push(l);
    let h = '<h2>' + (W.rain ? '雨天进站复盘' : '进站复盘（本场没下雨）') + '</h2><table class="p4g"><tr><th></th>' + laps.map(l => '<th' + (inW(l) ? ' class="win"' : '') + '>' + l + '</th>').join('') + '</tr>' +
      (W.rain ? '<tr><td class="nm sub">湿区数</td>' + laps.map(l => { const n = num(P.wet_by_lap[l - 1], 0); return '<td class="wz" style="background:rgba(42,123,214,' + (0.12 + 0.29 * n).toFixed(2) + ')">' + (n || '') + '</td>'; }).join('') + '</tr>' : '') +
      rows.map(c => '<tr><td class="nm"><span style="color:' + colOf(c.id) + '">■</span> ' + who(c.id) + '</td>' + laps.map(l => { const t = tyAt(c, l), q = c.pits.find(x => x.lap === l);
        return '<td style="background:' + (TYRE_C[t] || '#888') + '" title="' + (TYRE_S[t] || t) + '">' + (q ? '<i class="pd' + (q.repair ? ' rp' : '') + '"></i>' : '') + '</td>'; }).join('') + '</tr>').join('') + '</table>' +
      '<div class="sub">格子颜色 = 那一圈用的胎（' + ['T1', 'T0', 'T2', 'I', 'W'].map(tyreChip).join(' ') + '），黑点 = 那一圈开头进站' + (P.cars.some(c => c.pits.some(q => q.repair)) ? '（橙点 = 修车）' : '') + '；黄色圈号 = 下面名次差的统计窗口。</div>';
    const sg = v => (v > 0 ? '+' : '−') + Math.abs(v);
    h += '<h2>谁赌对了</h2><table class="t small">' + rows.map(c => {
      const ps = c.ps ? '（' + P4N(c.ps) + '派 · ' + P4A(c.acc) + '）' : '';
      const pits = c.pits.length ? c.pits.map(q => '第 ' + q.lap + ' 圈换 ' + tyreChip(q.to) + (q.repair ? '（修车）' : '') + (q.sc ? '（安全车）' : '')).join('、') : '没进站';
      const g = c.gain, gt = g == null ? '—' : g > 0 ? '<b class="better">+' + g + ' 名</b>' : g < 0 ? '<b class="worse">−' + (-g) + ' 名</b>' : '名次不变';
      const o = c.ot || {}, parts = [o.pit ? '进站换位 ' + sg(o.pit) : '', o.track ? '赛道超车 ' + sg(o.track) : '', o.other ? '其他 ' + sg(o.other) : ''].filter(Boolean);
      return '<tr><td><span style="color:' + colOf(c.id) + '">■</span> ' + who(c.id) + ps + ' ' + pits + '：' + gt + (parts.length ? '<span class="sub">（' + parts.join('，') + '）</span>' : '') + '</td></tr>'; }).join('') + '</table>';
    const nc = (P.covers || []).filter(x => x.used).length, nf = (P.floors || []).length, nb = (P.flips || []).length, nw = (P.warns || []).length, B = s.boxes;
    const tch = Object.keys(P.tune || {}).filter(k => M2.TUNE_ALL[k] && P.tune[k] !== M2.TUNE_ALL[k].def);
    h += '<div class="muted">名次差 = 第 ' + W.lap_a + ' 圈' + (W.rain ? '（第一滴雨）' : '') + '开始时的名次 − ' + (W.lap_b != null ? '第 ' + W.lap_b + ' 圈（最后一次换胎种类后一圈）结束时' : '终点') + '的名次。' +
      '括号里的拆分按超车记录的类型算（进站换位 = 有一方在维修区时的换位），<b>只是近似</b>：几项加起来不一定等于名次差。' +
      '<br>本场：跟进盯人 ' + nc + ' 次 · 底线强制进站 ' + nf + ' 次 · 防摇摆拦下 ' + nb + ' 次' + (nw ? ' · 你收到底线提醒 ' + nw + ' 次' : '') + (B ? ' · 维修位出站让行 ' + num(B.waits, 0) + ' 次（共 ' + num(B.wait_s, 0).toFixed(1) + ' 秒）' : '') +
      (tch.length ? '<br>本场改过滑块（结束时的值）：' + tch.map(k => UI.esc(M2.TUNE_ALL[k].name) + ' ' + P.tune[k]).join('，') : '') + '</div>';
    return h;
  }
  /* 左栏菜单下方：名次表与每圈用时（放在这里是为了把右栏留给对照） */
  function resultBelow() {
    const r = S.lastResult, s = r.summary; let h = '';
    if (s.standings) {
      const car = id => (s.cars || []).find(c => c.id === id) || {};
      h += '<table class="t small"><tr><th>#</th><th>车</th><th>配置</th><th>状态</th><th>最快圈</th></tr>' + s.standings.map(x => { const c = car(x.id), bl = c.lap_times && c.lap_times.length ? Math.min(...c.lap_times) : null;
        const pits = Array.isArray(c.pits) && c.pits.length ? '<br><span class="sub">进站 ' + c.pits.map(q => '第 ' + q.lap + ' 圈 ' + tyreChip(q.from) + '→' + tyreChip(q.to)).join('，') + '</span>' : '';
        return '<tr' + (x.isPlayer ? ' style="color:#ffd54f"' : '') + '><td>' + x.pos + '</td><td>' + (x.isPlayer ? '你' : x.name + (c.driver ? '<span class="sub"> ' + UI.esc(c.driver) + '</span>' : '')) + '</td><td>' + (x.config_id || '') + '</td><td>' + (x.finished ? '完赛 ' + fmtT(x.finishT) + (x.penS ? ' <span class="worse">+' + x.penS + ' 罚时 = ' + fmtT(x.finishT + x.penS) + '</span>' : '') : '未完赛（第 ' + Math.max(1, x.lap) + ' 圈）') + (c.crashes ? ' <span class="worse">事故</span>' : '') + pits + '</td><td>' + (bl == null ? '—' : bl.toFixed(2)) + '</td></tr>'; }).join('') + '</table>';
    }
    const me = s.standings && s.standings.find(c => c.isPlayer), extra = rule14Html(rule14SummaryCar(s, me ? me.id : 'P'), true);
    if (s.model === 'G1' && Number.isFinite(s.wear_end)) h += '<div class="small">完赛／结束时：' + tyreRead(s.wear_end) + (extra ? ' · ' + extra : '') + '</div>';
    if (s.lap_times && s.lap_times.length) h += '<div class="small">每圈用时（配方 · 本圈消耗，单位：百分点）：' + s.lap_times.map((l, i) => '第 ' + (i + 1) + ' 圈 ' + (s.lap_tyres && s.lap_tyres[i] ? tyreChip(s.lap_tyres[i]) + ' ' : '') + l.t.toFixed(2) + (s.lap_wear && s.lap_wear[i] != null ? '<span class="sub"> 本圈消耗 ' + Math.round(s.lap_wear[i] * 100) + ' 个百分点</span>' : '') + (l.assisted ? '（辅助）' : '')).join('　') + '</div>';
    if (Array.isArray(s.pits) && s.pits.length) h += '<div class="small">你的进站：' + s.pits.map(q => '第 ' + q.lap + ' 圈 ' + tyreChip(q.from) + '→' + tyreChip(q.to) + '（换前' + tyreRead(q.wear_before) + (q.sc ? '，安全车期间' : '') + (q.repair ? '，修车' : '') + '）').join('，') + '</div>';
    if (r.best != null) h += '<div class="muted small">同配置本会话最好（无辅助）：' + fmtT(r.best) + (r.newBest ? '（本次）' : '') + '</div>';
    return h;
  }
  /* 逐弯对照的数据：本次与“上一次不同配置”（没有就用上一次同配置）的每个弯各自最好的一次。没有可比的数据时返回 null。 */
  function cornerRows(r) {
    const pv = r && (r.prev || r.prevSame);
    if (!r || !r.insight || !pv || !pv.insight || !M2.insight) return null;
    const rows = M2.insight.compare(pv.insight, r.insight);
    return rows.some(x => x.diff) ? { rows, prev: pv, sameCfg: !r.prev } : null;
  }
  /* impl-6 赛后诊断：用本场摘要（每圈用时、进站、打转、接触、超越）把“和目标车差在哪”拆成几项，再用同一个车辆模型（M2.derivedStats）
   * 列出“只换一个零件”时对应指标改善最多的件。只是按规则给的提示，不是最优解，也不预测圈速。 */
  const coachCache = new Map(), dsMemo = new Map();
  const dsOf = parts => { const c = M2.resolveParts(parts); if (!dsMemo.has(c.params_hash)) dsMemo.set(c.params_hash, M2.derivedStats(c.params)); return dsMemo.get(c.params_hash); };
  function swapRank(parts, stat, n) {
    const L = M2.STAT_LABELS[stat], base = dsOf(parts), out = [];
    for (const c of M2.PARTS) for (const o of c.options) { if (o.id === partId(parts, c.cat)) continue;
      const d = dsOf(Object.assign({}, parts, { [c.cat]: o.id })), a = base[stat], b = d[stat];
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue; let g = (b - a) / Math.max(1e-6, Math.abs(a)); if (L.better === 'low') g = -g;
      if (g > 0.03) { let worst = null; for (const k of Object.keys(M2.STAT_LABELS)) { if (k === stat) continue; const x = base[k], y = d[k]; if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) < 1e-6) continue; let r = (y - x) / Math.abs(x); if (M2.STAT_LABELS[k].better === 'low') r = -r; if (r < -0.03 && (!worst || r < worst[1])) worst = [M2.STAT_LABELS[k].label, r]; }
        out.push({ cat: c.name, name: o.name, gain: g, worst }); } }
    out.sort((x, y) => y.gain - x.gain); return out.slice(0, n);
  }
  function coachHtml(r) {
    if (coachCache.has(r.run_id)) return coachCache.get(r.run_id);
    const s = r.summary, st = s.standings || [], me = st.find(x => x.isPlayer); if (!me || !s.cars) return '';
    const ev = r.event ? EVS().find(x => x.id === r.event) : null, goal = ev ? ev.goal.pos : null;
    // 目标车：赛事未过关 = 过关名次上的那辆；其他 = 前一名；已经第 1 = 第 2 名（看领先在哪）
    const tPos = goal && me.pos > goal ? goal : (me.pos > 1 ? me.pos - 1 : 2), tgt = st.find(x => x.pos === tPos), tc = tgt && s.cars.find(c => c.id === tgt.id);
    if (!tc || !tc.lap_times.length || !s.lap_times.length) return '';
    const PIT = 6.5, mine = s.lap_times.map(l => l.t), theirs = tc.lap_times, n = Math.min(mine.length, theirs.length);
    const myPitL = new Set((s.pits || []).map(q => q.lap)), thPitL = new Set((tc.pits || []).map(q => q.lap));
    const clean = (a, P) => a.filter((t, i) => i > 0 && !P.has(i + 1));
    const bestOf = (a, P) => { const c = clean(a, P); return c.length ? Math.min(...c) : Math.min(...a); };
    const myBest = bestOf(mine, myPitL), thBest = bestOf(theirs, thPitL);
    const degOf = (a, P, b) => clean(a, P).reduce((u, t) => u + Math.max(0, t - b), 0);
    const items = [];
    const dPace = (myBest - thBest) * Math.max(1, n - 1);   // 单圈速度差 × 飞驰圈数
    const dPit = (myPitL.size - thPitL.size) * PIT;
    const dDeg = degOf(mine, myPitL, myBest) - degOf(theirs, thPitL, thBest);
    const d1 = n ? (mine[0] - theirs[0]) : 0;
    items.push(['单圈速度（新胎最快圈 ' + myBest.toFixed(2) + ' 对 ' + thBest.toFixed(2) + '）', dPace, 'pace']);
    items.push(['轮胎衰减（越跑越慢的累计）', dDeg, 'tyre']);
    if (myPitL.size || thPitL.size) items.push(['进站（你 ' + myPitL.size + ' 次 / 它 ' + thPitL.size + ' 次，每次约 ' + PIT + ' 秒）', dPit, 'tyre']);
    if (me.penS || tgt.penS) items.push(['必须进站罚时（' + (me.penS ? '你没进站' : '你进站了') + ' / ' + (tgt.penS ? '它没进站' : '它进站了') + '）', (me.penS || 0) - (tgt.penS || 0), 'start']);   // impl-13：算进总差；kind 'start' = 不拿它推荐零件
    items.push(['第 1 圈（主要是发车位：' + (s.grid ? '你在第 ' + (s.grid.indexOf('P') + 1) + ' 格' : '你在最后一格') + '，换零件帮助有限）', d1, 'start']);
    if (s.spins) items.push(['打转 ' + s.spins + ' 次', null, 'slide']);
    if (s.recoveries) items.push(['恢复（T）' + s.recoveries + ' 次', null, 'line']);
    const tot = s.finished && tgt.finished ? (s.finish_t + (me.penS || 0)) - (tgt.finishT + (tgt.penS || 0)) : null;
    const ahead = me.pos < tPos;
    let h = '<h2>' + (ahead ? '你领先 ' : '你和 ') + UI.esc(tgt.name) + '（第 ' + tPos + ' 名）' + (ahead ? '在哪里' : '差在哪里') + (tot != null ? '：' + (tot > 0 ? '慢 ' : '快 ') + Math.abs(tot).toFixed(1) + ' 秒' : '') + '</h2>';
    h += '<table class="t small">' + items.map(x => '<tr><td>' + x[0] + '</td><td>' + (x[1] == null ? '—' : '<b class="' + (x[1] > 0.3 ? 'worse' : (x[1] < -0.3 ? 'better' : 'same')) + '">' + (x[1] > 0 ? '慢 ' : '快 ') + Math.abs(x[1]).toFixed(1) + ' 秒</b>') + '</td></tr>').join('') + '</table>';
    if (!ahead) {
      // “第 1 圈”的差距主要来自发车位（你在最后一格），不拿它推荐零件；只按单圈速度、轮胎、打转推荐
      const lose = items.filter(x => x[1] != null && x[1] > 0.5 && x[2] !== 'start').sort((a, b) => b[1] - a[1]); const kinds = [...new Set(lose.map(x => x[2]))];
      if (s.spins && !kinds.includes('slide')) kinds.unshift('slide');
      if (!kinds.length) kinds.push('pace');
      const rec = { tyre: ['轮胎寿命', 'tyre_cliff_laps'], slide: ['出弯车尾稳定', 'exit_slide_deg'] };
      const tips = [];
      for (const k of kinds.slice(0, 2)) {
        if (k === 'pace') { tips.push(['弯速', swapRank(r.parts, 'corner_speed_R6', 2).concat(swapRank(r.parts, 'corner_speed_R15', 1))]); tips.push(['直道与出弯', swapRank(r.parts, 'exit_6_to_14', 2).concat(swapRank(r.parts, 'top_speed', 1))]); }
        else if (rec[k]) tips.push([rec[k][0], swapRank(r.parts, rec[k][1], 3)]);
      }
      const fmt = o => '<b>' + o.cat + ' → ' + o.name + '</b> +' + Math.round(o.gain * 100) + '%' + (o.worst ? '<span class="sub">（代价：' + UI.esc(o.worst[0]) + ' −' + Math.round(-o.worst[1] * 100) + '%）</span>' : '');
      const seen = new Set(); const lines = tips.map(t => { const L = t[1].filter(o => { const k = o.cat + o.name; if (seen.has(k)) return false; seen.add(k); return true; }); return L.length ? '<tr><td>' + t[0] + '</td><td>' + L.map(fmt).join('<br>') + '</td></tr>' : ''; }).join('');
      if (lines) h += '<div class="sub">只换一个零件、对应指标改善最多的件（按你这次的配置算）：</div><table class="t small">' + lines + '</table>';
      h += '<div class="muted">按规则从本场数据拆出来的提示，不是最优解：各项是近似拆分（会互相重叠），零件指标来自同一个车辆模型，换件后的实际圈速要自己跑出来。</div>';
    }
    coachCache.set(r.run_id, h); return h;
  }
  function resultRight() {
    const r = S.lastResult, s = r.summary, g1 = s.model === 'G1', cr = cornerRows(r);
    let h = g1 && r.mode === 'race' ? coachHtml(r) : '';
    if (cr) { const st = M2.insight.story(cr.rows); if (st) h += '<div class="story"><b>和上一次' + (cr.sameCfg ? '（同一配置）' : '（' + UI.esc(cr.prev.config_id) + '）') + '比</b>　' + UI.esc(st) + '</div>'; }
    if (cr && S.resultTab === 'corner') return h + UI.cornerBlock(cr.rows, '逐弯对照：本次 ' + UI.esc(r.config_id) + ' 对 上次 ' + UI.esc(cr.prev.config_id), '') ;
    h += p4Review(r);   // impl-12 P4（没有 summary.pit4 时为空）
    // 对照放在最前面：换零件之后最先看到“哪里变了”
    if (r.prev) h += UI.compareBlock(r.prev, r, '与上一次对照（上一次不同配置的驾驶）');
    else if (r.prevSame) h += UI.compareBlock(r.prevSame, r, '与上一次对照（同一配置）');
    h += '<h2>本次</h2><table class="t"><tr><td>配置</td><td><b>' + r.config_id + '</b>　' + (g1 ? cfgText(r.parts) : M0_TEXT) + '</td></tr>' +
      '<tr><td>恢复（T）/ 四轮离路</td><td>' + s.recoveries + ' 次 / ' + r.offroad.n + ' 次，累计 ' + r.offroad.t.toFixed(1) + ' 秒</td></tr><tr><td>镜头</td><td>' + r.camera + '</td></tr></table>';
    return h + i10Review(s) + UI.resultExtra(r, !!(r.prev || r.prevSame));
  }

  // ---------------- 界面绘制（DOM） ----------------
  const shown = {};
  let rCompact = 0;   // 车库右栏放不下时的收起级别（只影响排版），见 render
  /* impl-12 收尾：左栏菜单放不下时改成可滚动的列表（只改排版，不进模拟 / 日志 / 回放）。放得下时什么都不做，与上一版排版一致。
     MS.key：哪个屏的哪份菜单（换了就从顶上开始）；MS.top：滚动位置（setHtml 重建菜单后恢复）；MS.mouse：这次重排是鼠标悬停引起的；MS.win：帧循环里窗口 / 屏 / 左下标签变了才重排。 */
  const MS = { key: '', top: 0, mouse: false, win: '' };
  function fitMenuL() {
    const pl = $('pL'), m = pl.querySelector('.menu'); if (!m) return;
    const key = S.screen + '|' + curFocusKey();
    if (MS.key !== key) { MS.key = key; MS.top = 0; }
    else if (m.classList.contains('mscroll')) MS.top = m.scrollTop;   // 同一份菜单没重建（setHtml 内容没变）：以眼下的滚动位置为准（滚轮刚滚完 scroll 事件可能还没到）
    m.style.maxHeight = ''; m.classList.remove('mscroll', 'mup', 'mdown');
    const cue0 = pl.querySelector('.mcue'); if (cue0) cue0.remove();
    const mi = [...m.querySelectorAll('.mi')]; if (!mi.length || !m.getBoundingClientRect().height) return;
    const ct = $('carTag');
    let floor = innerHeight - 6;   // 别的屏：不出窗口
    if (S.screen === 'garage' && ct && ct.textContent.trim()) { const cr = ct.getBoundingClientRect(), lh = parseFloat(getComputedStyle(ct).fontSize) * 1.35; floor = cr.bottom - lh - 6; }   // 车库：在“当前的车”收起后那一行之上
    const low0 = () => { let low = m.getBoundingClientRect().bottom; for (const e of pl.children) if (e !== m) low = Math.max(low, e.getBoundingClientRect().bottom); return low; };
    if (low0() - floor <= 1) return;
    const cue = document.createElement('div'); cue.className = 'mcue'; cue.textContent = '▼'; m.insertAdjacentElement('afterend', cue);   // 先占一行再量
    const mb = m.getBoundingClientRect(), cap = Math.floor(mb.height - (low0() - floor));
    if (cap < mi[0].offsetHeight * 6) { cue.remove(); return; }   // 窗口实在太小（另有“窗口过小”提示）：照旧
    m.style.maxHeight = cap + 'px'; m.classList.add('mscroll');
    m.scrollTop = MS.top;
    const f = m.querySelector('.mi.focus');
    if (f) { const pad = MS.mouse ? 0 : f.offsetHeight + 2, t = miTop(m, f), b = t + f.offsetHeight;
      if (t - pad < m.scrollTop) m.scrollTop = Math.max(0, t - pad); else if (b + pad > m.scrollTop + m.clientHeight) m.scrollTop = b + pad - m.clientHeight; }
    MS.top = m.scrollTop; menuCue(m);
  }
  function miTop(m, e) { return e.getBoundingClientRect().top - m.getBoundingClientRect().top - m.clientTop + m.scrollTop; }   // 菜单项在滚动内容里的位置（与滚动位置无关）
  function menuCue(m) {
    const cue = $('pL').querySelector('.mcue'); if (!cue) return;
    const mi = [...m.querySelectorAll('.mi')], top = m.scrollTop, bot = top + m.clientHeight;
    const up = mi.filter(e => miTop(m, e) < top - 2).length, dn = mi.filter(e => miTop(m, e) + e.offsetHeight > bot + 2);
    m.classList.toggle('mup', up > 0); m.classList.toggle('mdown', dn.length > 0);
    const st = dn.find(e => /^▶/.test(e.textContent.trim())), stName = st ? (st.querySelector('span') || st).textContent.trim() : '';
    cue.textContent = (up ? '▲ 上面还有 ' + up + ' 项' : '') + (up && dn.length ? '　' : '') + (dn.length ? '▼ 下面还有 ' + dn.length + ' 项' + (stName ? '（含 ' + stName + '）' : '') : '') + '　滚轮或 ↑↓ 翻看';
  }
  /* Q18 R8 compact key legend (countdown + pause). '' unless the run has R8, so R7 / legacy screens are unchanged.
   * Keys verified against sim.js DRIVE/CONTROL, q18_r7 SLOT / surgeKey and onKey here: view = V (KeyV handler), takeover = C. */
  function r8Legend(run, snap) {
    if (!(run && (run.spec && run.spec.q18_r8 === true || snap && snap.r7 && snap.r7.r8))) return '';
    return '<div class="sub" style="font-size:.78em;opacity:.8;line-height:1.5;margin-top:.5em">A/← 左线 · J/空格 中线 · D/→ 右线 · B 潮汐施压 · E 电推 · ↑/↓ 配速<br>1/2/3 进站换胎 · V 视角 · C 接管 · ' + codeName(S.binds.KeyR) + ' 重开 · Esc 暂停 · F10 回放自检</div>';
  }
  function setHtml(id, html) { if (shown[id] !== html) { $(id).innerHTML = html; shown[id] = html; } }
  function render() {
    const scr = S.screen, run = S.run;
    if (scr !== 'tunnel') M2.tunnelUI.dispose();
    M2.useTyre13(run && (scr === 'drive' || scr === 'result') ? !!run.tyre13 : t13Active(), run && (scr === 'drive' || scr === 'result') ? !!run.punch13 : !!(S.punch13 && S.mode === 'race' && t13Active()));   // impl-13：菜单里的轮胎数字按当前选项算；比赛 / 结果页按这场比赛
    const paused = scr === 'drive' && run && run.phase === 'PAUSED';
    const menuScreen = scr !== 'drive' || paused;
    $('screen').style.display = menuScreen ? 'block' : 'none';
    $('screen').className = paused || scr === 'result' ? 'light' : (scr === 'garage' || scr === 'tunnel' ? 'garage' + (scr === 'tunnel' ? ' tunnel' : '') : '');
    if (!menuScreen) return;
    const d = SCREENS[paused ? 'pause' : scr], it = items(), fk = curFocusKey();
    if ((S.focus[fk] || 0) >= it.length) S.focus[fk] = 0;
    let L;
    if (paused) {
      const mode = MODE_NAME[run.spec.mode];
      const why = { esc: '', menu: '', blur: '（页面失去焦点）', hidden: '（切换到后台）', long_frame: '（画面卡顿超过 250 ms）', resize: '（窗口大小改变）', window_too_small: '（窗口过小）' }[run.pauseReason] || '';
      L = '<h2>已暂停' + why + '</h2><div class="sub">' + mode + ' · ' + run.cfg.config_id + ' · ' + camText() + '</div>' +
        (run.tooSmall ? '<div class="note">窗口过小：至少需要 ' + M2.WINDOW.min_w + '×' + M2.WINDOW.min_h + '。请放大窗口或按 F11 全屏，然后继续。</div>' : '') +
        '<div class="sub" style="margin-top:0.4em">继续后，仍按着的键不生效，需要松开再按。</div>' + r8Legend(run, null);
    } else L = d.left ? d.left() : '';
    const menu = '<div class="menu' + (it.length > 17 ? ' dense xdense xxdense' : (it.length > 12 ? ' dense xdense' : (it.length > 9 ? ' dense' : ''))) + '">' + it.map((x, i) => '<button' + (x.id ? ' id="' + UI.esc(x.id) + '"' : '') + ' class="mi' + (i === (S.focus[fk] || 0) ? ' focus' : '') + (x.disabled ? ' disabled' : '') + '" data-i="' + i + '"><span>' + x.label + '</span><span class="val">' + (x.val ? x.val() : '') + '</span></button>').join('') + '</div>';
    const hint = paused ? (S.pauseSub ? '↑↓ 选择　← → 更改　Enter 确认　Esc 返回暂停菜单' : '↑↓ 选择　Enter 确认　空格 继续　' + codeName(S.binds.KeyR) + ' 重来') : (d.hint || '');
    setHtml('pL', L + menu + '<div class="keys">' + hint + '</div>' + (!paused && d.below ? '<div class="below">' + d.below() + '</div>' : ''));
    fitMenuL();
    rCompact = 0;
    setHtml('pR', paused ? (S.pauseSub ? settingsNote() : pauseRight(run)) : (d.right ? d.right() : ''));
    const pr = $('pR'); pr.style.fontSize = ''; if (scr === 'tunnel') tunnelVizMount();
    const fitR = () => { for (let f = 0.76; pr.scrollHeight > pr.clientHeight + 1 && f > 0.42; f -= 0.04) pr.style.fontSize = f.toFixed(2) + 'em'; };
    fitR();
    while (scr === 'garage' && !paused && d.right && rCompact < 2 && pr.scrollHeight > pr.clientHeight + 1) { rCompact += 1; setHtml('pR', d.right()); pr.style.fontSize = ''; fitR(); }
    setHtml('crumb', { title: '', mode: '标题 › 模式', garage: '标题 › 模式 › 车库', tunnel: '标题 › 模式 › 车库 › 风洞', settings: '设置', keys: '设置 › 按键设置', help: '操作说明', result: '模式 › 车库 › 驾驶 › 结果', ended: '' }[scr] || (paused ? '驾驶 › 暂停' : ''));
    // Mouse click support for menu items
    for (const btn of $('pL').querySelectorAll('button.mi[data-i]')) {
      btn.onclick = function() { const i = +this.getAttribute('data-i'); S.focus[curFocusKey()] = i; activate(i, 'enter'); };
    }
  }
  function pauseRight(run) {
    const p = run.snapshot().cars.find(c => c.isPlayer), extra = rule14Html(p, true);
    return '<h2>本次驾驶</h2><table class="t"><tr><td>模式</td><td>' + MODE_NAME[run.spec.mode] + ' · ' + run.T.name + '</td></tr><tr><td>配置</td><td>' + run.cfg.config_id + '　' + (run.cfg.model === 'G1' ? cfgText(run.spec.parts) : M0_TEXT) + '</td></tr>' +
      (run.rulesStyle ? '<tr><td>比赛性格</td><td>' + STY_NAME(run.rulesStyle) + (run.spec.rules_style === 'random' ? '（随机抽中）' : '') + (run.gridOrder ? '　发车 第 ' + (run.gridOrder.indexOf('P') + 1) + ' 格' : '') + '</td></tr>' : '') + '<tr><td>镜头</td><td>' + camText() + '</td></tr><tr><td>恢复</td><td>' + run.recoveries + ' 次</td></tr>' +
      (run.cfg.model === 'G1' ? '<tr><td>轮胎</td><td>' + tyreChip(run.cars[0].tyre) + ' ' + tyreName(run.cars[0].tyre) + '　' + tyreRead(run.cars[0].wear) + '（' + M2.tyrePhase(run.cars[0].wear).name + '，抓地 ' + Math.round(M2.tyreFactor(run.cars[0].wear) * 100) + '%）' + (run.cars[0].pits.length ? '　已进站 ' + run.cars[0].pits.length + ' 次' : '') + (extra ? '<br>' + extra : '') + '</td></tr>' : '') +
      '</table><div class="muted">驾驶中不能换零件；轮胎可以按 ' + kn('KeyP') + ' 进站更换。要换其他零件请返回车库。</div>';
  }
  $('screen').addEventListener('click', e => { const b = e.target.closest('.mi'); if (b) { tone.ensure(); activate(+b.dataset.i, 'enter'); } });
  const pitGuardClick = e => {
    if (!e.target.closest('[data-pit-guard15]') || !S.run || !S.run.pitGuard15 || S.run.phase !== 'RUNNING' || S.run.player().finished) return;
    const t_req = mappedTime(performance.now());
    feed({ kind: 'key', type: 'keydown', code: 'KeyG', repeat: false, t_req });
    feed({ kind: 'key', type: 'keyup', code: 'KeyG', repeat: false, t_req });
  };
  $('wall').addEventListener('click', pitGuardClick);
  $('q8Panel').addEventListener('click', pitGuardClick);
  stage.addEventListener('click', e => { if (e.target.closest('[data-q8-details]')) { q8Hud.state.expanded = !q8Hud.state.expanded; if (hudRun) hudRun.wallT = 0; } });
  $('screen').addEventListener('mousemove', e => { const b = e.target.closest('.mi'); if (b && +b.dataset.i !== (S.focus[curFocusKey()] || 0)) { S.focus[curFocusKey()] = +b.dataset.i; S.preview = null; MS.mouse = true; render(); MS.mouse = false; } });
  $('pL').addEventListener('scroll', e => { const m = e.target; if (m && m.classList && m.classList.contains('mscroll')) { MS.top = m.scrollTop; menuCue(m); } }, true);   // 滚轮：记下滚动位置、更新提示

  $('rdq').addEventListener('click', e => {
    const b = e.target.closest('button[data-q8-pick]');
    if (!b || !e.isTrusted || S.screen !== 'drive' || !S.run || S.run.end) return;
    const mq = S.run._mgrSnap().radio;
    if (!mq || mq.recommend !== b.dataset.q8Pick) return;
    const code = mq.recommend === 'z' ? 'KeyZ' : 'KeyX', t_req = mappedTime(performance.now());
    feed({ kind: 'key', type: 'keydown', code, repeat: false, t_req });
    feed({ kind: 'key', type: 'keyup', code, repeat: false, t_req });
    render();
  });

  // ---------------- 键盘 ----------------
  function checkLongFrame(now) {
    const run = S.run;
    if (S.screen === 'drive' && run && run.spec.q16!==true && lastFrame !== null && ACTIVE[run.phase] && now - lastFrame > M2.TIME.long_frame_ms) {
      feed({ kind: 'long_frame', raw_ts: now, t_req: null, gap_ms: now - lastFrame }); gapDetectWall = now; frameStats.long_frames += 1;
    }
  }
  function onKey(e) {
    if (S.screen === 'tunnel' && e.target && e.target.tagName === 'SELECT' && e.code !== 'Escape') return;
    if (PREVENT[e.code] || logicalOf(e.code) !== e.code) e.preventDefault();
    if (e.code === 'F4') { e.preventDefault(); if (e.type === 'keydown' && !e.repeat) { lensToggle(); render(); } return; }   // impl-12 调试透视：只是显示，不送进模拟
    if (e.code === 'KeyV' && !S.capture && logicalOf('KeyV') === 'KeyV' && S.screen === 'drive' && S.run && !S.run.end) { e.preventDefault(); if (e.type === 'keydown' && !e.repeat) { const tV = performance.now(); viewCycle(1, 'key'); if (M2.q14UI && M2.q14UI.onKeyFeedback) M2.q14UI.onKeyFeedback({ code: 'KeyV', outcome: 'accepted', viewName: C3.views.names[cam.view] || cam.view, wallMs: tV }); render(); } return; }   // impl-12 P4b 贴车镜头：只是画面，不送进模拟（换镜头不改轨迹）；V 被改键占用时不拦
    if (e.code === 'KeyH' && !S.capture && S.screen === 'drive' && S.run && !S.run.end) { e.preventDefault(); if (e.type === 'keydown' && !e.repeat) { const tH = performance.now(); const next = M2.q14Visual && M2.q14Visual.setEnhancedFeedback ? M2.q14Visual.setEnhancedFeedback(!M2.q14Visual.isEnhancedFeedback()) : true; if (M2.q14UI && M2.q14UI.onKeyFeedback) M2.q14UI.onKeyFeedback({ code: 'KeyH', outcome: 'accepted', enhanced: next, wallMs: tH }); render(); } return; }
    tone.ensure(); tone.resume();
    const now = performance.now(), down = e.type === 'keydown';
    const run = S.run;
    if (S.screen === 'drive' && run && !run.end) {
      if (!Q18F['q18.1.clamp']) checkLongFrame(now);
      if(run.spec.q16===true&&run.phase==='RUNNING'){
        // J/Space asks about the situation last presented to the driver. An input
        // callback must not first catch up seconds of unpainted cars and then reject
        // the lit button. This uses the actual current native tick (never a rewind or
        // grace-distance waiver). Once a timing window exists A/D follows wall time.
        const launchAtPresentedTick=!run.q11?.window&&!run.q11?.q16?.warning&&['KeyJ','Space'].includes(logicalOf(e.code));
        const r5DirectTick=run.spec.q18_r5==='B'&&!run.q11?.window&&!run.q11?.q16?.warning&&['KeyA','ArrowLeft','KeyD','ArrowRight'].includes(logicalOf(e.code));
        if(!launchAtPresentedTick&&!r5DirectTick){if(Q18F['q18.1.clamp']||Q18F['q18.1.interp'])q18Advance(run,M2.q14Clock.target(run,now),now);else advanceQ16(run,M2.q14Clock.target(run,now),now);}
        M2.q14Clock.observe(run,now);
      }
      if(run.spec.q16===true&&e.repeat&&['KeyJ','Space','KeyA','KeyD','ArrowLeft','ArrowRight','KeyE'].includes(logicalOf(e.code)))return;
      if(run.spec.q18_r11===true&&e.repeat)return;   // R11: held keys are edges in the mask; auto-repeat never reaches the log
      let pre = null;
      if (!e.isTrusted) pre = 'untrusted'; else if (e.timeStamp <= gapDetectWall) pre = 'long_frame_gap';
      const wasPaused = run.phase === 'PAUSED';
      feed({ kind: 'key', type: e.type, code: logicalOf(e.code), phys: e.code, repeat: e.repeat, raw_ts: e.timeStamp, t_req: run.spec.q16===true?run.t:mappedTime(e.timeStamp), pre_discard: pre }, now);
      if (!wasPaused && down && !e.repeat && (e.code === 'Enter' || e.code === 'NumpadEnter') && S.run === run && !run.end && run.cars[0].finished) skipWait();   // 已冲线、等待其他车时：直接看结果
      // 暂停菜单导航（驾驶键在模拟中已被丢弃为 paused）
      if (wasPaused && S.run === run && run.phase === 'PAUSED' && down) {
        if (e.code === 'ArrowUp') moveFocus(-1); else if (e.code === 'ArrowDown') moveFocus(1);
        else if (e.code === 'ArrowLeft') activate(S.focus[curFocusKey()] || 0, 'left'); else if (e.code === 'ArrowRight') activate(S.focus[curFocusKey()] || 0, 'right');
        else if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat) activate(S.focus[curFocusKey()] || 0, 'enter');
      }
      render();
      return;
    }
    if (!down) return;
    if (S.capture) {   // 按键设置：捕获下一个按键
      if (e.repeat) return;
      if (e.code === 'Escape') S.capture = null;
      else if (BIND_FORBIDDEN.test(e.code)) { sev('bind_rejected', { code: e.code }); popMsg(codeName(e.code) + ' 不可绑定（系统保留键）', 'warn', '', 2000); }
      else { setBind(S.capture, e.code); S.capture = null; }
      render(); return;
    }
    if (e.code === 'F10' && !e.repeat) { exportLog(); return; }
    if (e.code === 'F2' && !e.repeat) { S.diag = !S.diag; return; }
    if (e.code === 'F8' && !e.repeat) { if (!S.ended) endSession(); return; }
    if (e.code === 'ArrowUp') moveFocus(-1);
    else if (e.code === 'ArrowDown' || e.code === 'Tab') moveFocus(e.shiftKey ? -1 : 1);
    else if (e.code === 'ArrowLeft') activate(S.focus[curFocusKey()] || 0, 'left');
    else if (e.code === 'ArrowRight') activate(S.focus[curFocusKey()] || 0, 'right');
    else if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat) activate(S.focus[curFocusKey()] || 0, 'enter');
    else if (e.code === 'Escape' && !e.repeat) back();
    else if (logicalOf(e.code) === 'KeyR' && !e.repeat && S.screen === 'result') SCREENS.result.items()[0].act();
  }
  /* DIAG-04：按键处理抛错（例如模拟推进本身出错）时上红框；若这一下是 F10，直接走救援导出，保证日志拿得出来。正常路径与按键记录完全不变。 */
  function onKeySafe(e) {
    try { onKey(e); }
    catch (err) { diagReport('key ' + e.type + ' ' + e.code, err); if (e.type === 'keydown' && e.code === 'F10' && !e.repeat) diagRescueExport(); }
  }
  window.addEventListener('keydown', onKeySafe, true);
  window.addEventListener('keyup', onKeySafe, true);
  const simple = kind => e => { if (S.screen === 'drive' && S.run && !S.run.end) { const ts = e && e.timeStamp ? e.timeStamp : performance.now(); feed({ kind, raw_ts: ts, t_req: mappedTime(ts) }); render(); } };
  if (!REGRESS_MODE) {
    window.addEventListener('blur', simple('blur'));
    window.addEventListener('focus', simple('focus'));
    document.addEventListener('visibilitychange', e => simple(document.hidden ? 'hidden' : 'visible')(e));
  }
  window.addEventListener('resize', e => {
    const L = layout();
    if (!REGRESS_MODE && S.screen === 'drive' && S.run && !S.run.end) { feed({ kind: 'resize', raw_ts: e.timeStamp, t_req: mappedTime(e.timeStamp), w: L.window[0], h: L.window[1], too_small: L.tooSmall }); viewRecord('resize'); }
    render();
  });

  // ---------------- HUD（HTML 叠加层；只读） ----------------
  let hudRun = null; let fbSh = null; const fbByRes = new WeakMap();   // impl-13 P4 D3 影子对照
  const newHudRun = () => ({ passes: null, contactK: undefined, otKey: undefined, toast: '', toastUntil: 0, info: '', infoUntil: 0, traps: 0, secBest: [], secLaps: 0, wearStep: 0, corner: '', cornerUntil: 0, banner: '', bannerUntil: 0, finalLap: false, t0: performance.now() });
  const clamp01 = v => Math.max(0, Math.min(1, v));
  /* 对手的一句话身份（如实来自它装的零件；只是显示） */
  const aiLine = id => { const a = M2.AI.find(x => x.id === id); return a ? a.build + '（' + (Object.keys(a.parts || {}).map(c => partName(c, a.parts[c])).join(' + ') || '全部默认件') + '）' : ''; };
  const show = (id, on, disp) => { const e = $(id), v = on ? (disp || 'block') : 'none'; if (e.style.display !== v) e.style.display = v; };
  const setTxt = (id, t) => { if (shown[id] !== t) { $(id).textContent = t; shown[id] = t; } };
  const setSty = (id, prop, v) => { const k = id + '|' + prop; if (shown[k] !== v) { $(id).style[prop] = v; shown[k] = v; } };
  const setCls = (id, c) => { const k = id + '|class'; if (shown[k] !== c) { $(id).className = c; shown[k] = c; } };
  const PEDAL_NAME = { throttle: '推进', brake: '制动', coast: '滑行' };
  const lastSameTrack = run => S.results.filter(x => x.mode === run.spec.mode && x.track === run.spec.track).slice(-1)[0] || null;
  const signed = d => (d > 0 ? '+' : (d < 0 ? '−' : '±')) + Math.abs(d).toFixed(2);
  const dCls = (d, lowBetter) => (Math.abs(d) < 0.005 ? 'same' : ((d < 0) === lowBetter ? 'better' : 'worse'));
  /* 测速与分段提示：读取核心为玩家车累计的 traps / curSectors / sectors（与结果摘要同一份数据；只读）。字段不存在时不提示。 */
  function gateInfo(snap, now) {
    const run = S.run, P0 = run.cars[0], T = run.T, nG = T.gates.length, prev = lastSameTrack(run);
    const traps = Array.isArray(P0.traps) ? P0.traps : null;
    if (traps && traps.length > hudRun.traps) {
      const v = traps[traps.length - 1].v, last = traps.length > 1 ? traps[traps.length - 2].v : null, pb = prev ? UI.trapBest(prev.summary) : null;
      const ref = last != null ? ['上一圈', last] : (pb != null ? ['上次驾驶最好', pb] : null);
      hudRun.info = '测速 <b>' + v.toFixed(1) + '</b>' + (ref ? '　<span class="' + dCls(v - ref[1], false) + '">' + signed(v - ref[1]) + '</span><span class="sub">（' + ref[0] + ' ' + ref[1].toFixed(1) + '）</span>' : '');
      hudRun.infoUntil = now + 3200; hudRun.traps = traps.length;
    }
    if (hudRun.passes != null && snap.passes === hudRun.passes + 1 && Array.isArray(P0.curSectors) && Array.isArray(P0.sectors)) {
      const gi = (snap.passes - 1) % nG, si = (gi - 1 + nG) % nG; let t = null;
      if (gi === 0) { if (P0.sectors.length > hudRun.secLaps) t = P0.sectors[P0.sectors.length - 1][nG - 1]; }
      else if (P0.curSectors.length === gi) t = P0.curSectors[gi - 1];
      hudRun.secLaps = P0.sectors.length;
      if (t != null) {
        const mine = hudRun.secBest[si], pb = prev ? UI.sectorBest(prev) : null, ref = mine != null ? ['本场最好', mine] : (pb && pb.best[si] != null ? ['上次驾驶', pb.best[si]] : null);
        hudRun.info = '→ ' + UI.esc(T.gates[gi].note || T.gates[gi].id) + '　<b>' + t.toFixed(2) + '</b>' + (ref ? '　<span class="' + dCls(t - ref[1], true) + '">' + signed(t - ref[1]) + '</span><span class="sub">（比' + ref[0] + '）</span>' : '');
        hudRun.infoUntil = now + 3200;
        if (mine == null || t < mine) hudRun.secBest[si] = t;
      }
    }
  }
  /* 玩家已冲线但驾驶未结束（核心若让比赛继续到其他车完赛）：直接看结果。优先用核心的专用动作，没有就用“放弃本场”结束（结果页按“已完赛”显示）。 */
  function skipWait() {
    const run = S.run; if (!run || run.end || !run.cars[0].finished) return;
    const rec = feed({ kind: 'ui', action: 'finish_now' });   // 核心的专用动作：比赛当场结束，结束原因仍是 finish
    if (S.run === run && !run.end && rec && rec.decision === 'discarded') feed({ kind: 'ui', action: 'retire' });
    render();
  }
  /* 前后车差距的趋势：同一辆车、每 0.8 秒以上更新一次距离变化率；只显示方向（追近 / 拉开），不显示数字——
   * 差距本身按秒显示，距离变化率的单位不同，放在一起容易读成“每秒拉开几秒”。只是显示。 */
  function gapTrend(g, key, now) {
    if (!g) return ''; const H0 = hudRun.gt || (hudRun.gt = {}); let q = H0[key];
    if (!q || q.id !== g.id) q = H0[key] = { id: g.id, t: now, d: g.dist, rate: 0 };
    else if (now - q.t > 800) { q.rate = (g.dist - q.d) / ((now - q.t) / 1000); q.t = now; q.d = g.dist; }
    if (Math.abs(q.rate) < 0.2) return '';
    const closing = q.rate < 0, good = key === 'a' ? closing : !closing;
    return ' <b class="' + (good ? 'better' : 'worse') + '">' + (closing ? '▼' + (key === 'a' ? '追近' : '被追近') : '▲拉开') + '</b>';
  }
  // Q12 presentation: absolute native Run.t; never alters windows, inputs or outcomes.
  function q12SprintReady(run, snap) {
    const p = snap && snap.cars && snap.cars[0], raw = run && run.player(), en = raw && raw.en;
    if (!p || !en || snap.phase !== 'RUNNING' || run.phase !== 'RUNNING' || p.pit || p.crash || p.spin || p.finished || run.sc || en.lock || en.credit && en.credit.on || p.otOn > 0) return false;
    // The core's pure readiness predicate is authoritative when available.
    if (typeof run.q12SprintReady === 'function') return run.q12SprintReady() === true && !en.otNow;
    if (typeof run._q12SprintReady === 'function') { const r = run._q12SprintReady(raw); return typeof r === 'boolean' ? r : !!(r && r.ready); }
    const cr = en.credit;
    return !!(cr && cr.left > .05 && en.E > .12 * en.cap && !(cr.last && cr.uses > 0));
  }
  function q11Hud(run, snap) {
    if (run && run.spec.q14 === true && M2.q14UI) { show('q11Hud', false); show('q11Result', false); return; }
    if (run && run.spec.q13 === true && M2.q13Hud) {
      show('q11Hud', false); show('q11Result', false);
      M2.q13Hud.present(run, snap); return;
    }
    const q = run && (run.q12 || run.q11), active = !!(q && run.spec.q11_duel === true && snap.mode === 'race' && snap.laps === 12 && run.pilot === 'driver' && snap.phase === 'RUNNING' && !snap.cars[0].finished);
    const t = run ? run.t : 0, w = active && q.window, a = active && q.active;
    const open = !!(w && Number.isFinite(w.openT) && Number.isFinite(w.closeT) && t >= w.openT && t < w.closeT);
    show('q11Hud', open || !!a);
    let top = $('hud').offsetTop + $('hud').offsetHeight + 8;
    if ($('windHud').style.display !== 'none') top = Math.max(top, $('windHud').offsetTop + $('windHud').offsetHeight + 8);
    setSty('q11Hud', 'top', top + 'px');
    const me = snap.cars[0], lap = Math.max(1, snap.lap || me.lap || 1), lastFour = lap > snap.laps - 4;
    const segment = lastFour ? '<span class="q12-last-four">末四圈 · 决胜段</span>' : '前段 · 准备资源';
    const ready = active && q12SprintReady(run, snap), en = me.en, cr = en && en.cr;
    const energyText = cr && cr.on ? '<b class="otw">E 冲刺生效 · 余 ' + cr.left.toFixed(1) + ' s</b>' : en && en.otNow ? '<b class="otw">E 已收到 · 待推进释放</b>' : ready ? '<b class="otw">' + kn('KeyE') + ' 冲刺就绪 · 点按释放</b>' : en && en.lock ? 'E 暂不可用 · 电量锁定' : 'E 尚未就绪';
    if (open) {
      const duration = w.closeT - w.openT, elapsed = clamp01((t - w.openT) / duration), lo = clamp01((w.perfectLo - w.openT) / duration), hi = clamp01((w.perfectHi - w.openT) / duration);
      const target = snap.cars.find(c => c.id === w.targetId), name = target ? (target.name || target.id) : w.targetId;
      $('q11Hud').dataset.kind = w.kind; $('q11Hud').dataset.windowId = w.id; $('q11Hud').dataset.state = 'window';
      const res=w.resources||{}, diff=target && Number.isFinite(target.wear)&&Number.isFinite(me.wear) ? target.wear-me.wear : null;
      const chips=[Number.isFinite(res.energyPct)?'电量 '+Math.round(res.energyPct*100)+'%':null, Number.isFinite(res.tyreWear)?'胎余 '+Math.round((1-res.tyreWear)*100)+'%':null, diff!=null&&Math.abs(diff)>.08?(diff>0?'新胎优势 +':'比对手旧 ')+Math.round(Math.abs(diff)*100)+' 点':null, res.draft>.1?'尾流 '+Math.round(res.draft*100)+'%':null].filter(Boolean);
      // Preserve ALL native reasons, including performance tiers / soft tyres / band bonuses.
      const reasons=(w.reasons||[]).map(String), hints=reasons.map(UI.esc).join('<br>'), width=w.perfectHi-w.perfectLo;
      const bonus=w.perfectBonusText || w.bandBonusText || w.bonusText || (Number.isFinite(w.softDelta) ? '新软胎 +'+w.softDelta.toFixed(2)+' s'+(Number.isFinite(w.personalityDelta)?' · 对手特性 '+(w.personalityDelta>=0?'+':'')+w.personalityDelta.toFixed(2)+' s':'')+(w.upset?' · 性能劣势：最终限为资源逆袭窄窗':'') : '');
      const baseWidth=Number.isFinite(w.baseWidthS)?w.baseWidthS:w.basePerfectWidthS, bandBase=Number.isFinite(baseWidth)?'基础 '+baseWidth.toFixed(2)+' s · ':'';
      setHtml('q11Hud','<div class="q11-kicker">Q12 / 赛道指令 #'+UI.esc(String(w.id))+' · '+segment+'</div><strong>'+({attack:'超车窗口',defend:'防守窗口',counter:'反超窗口'}[w.kind]||'攻防窗口')+'</strong> <span id="q11Target">'+UI.esc(String(name||'—'))+'</span> <b id="q11Gap">'+(Number.isFinite(w.gapSec)?Math.abs(w.gapSec).toFixed(2)+' 秒':'—')+'</b><div id="q11Reasons" class="q11-reasons">'+chips.map(UI.esc).join('　')+'</div><div id="q12Reasons" class="q11-hint">'+hints+'</div><div id="q11Progress" role="progressbar" aria-label="三秒出手窗口，金色为 Perfect，其余为 Good" aria-valuemin="0" aria-valuemax="'+duration.toFixed(2)+'" aria-valuenow="'+(elapsed*duration).toFixed(2)+'"><i id="q11Elapsed" style="width:'+(elapsed*100).toFixed(2)+'%"></i><span id="q11Perfect" style="left:'+(lo*100).toFixed(2)+'%;width:'+((hi-lo)*100).toFixed(2)+'%">Perfect</span><i id="q11Cursor" style="left:calc('+(elapsed*100).toFixed(2)+'% - 2px)"></i></div><div id="q12BandInfo" class="q12-band-note"><b>余 '+(w.closeT-t).toFixed(1)+' s</b>　'+bandBase+'Perfect 金带 '+width.toFixed(2)+' s · 带外 Good'+(bonus?'<br>'+UI.esc(String(bonus)):'')+'</div><div class="q11-keys">'+kn('KeyJ')+' 轻点一次出手 / 不按放弃</div><div id="q12SprintStatus" data-ready="'+ready+'" class="q12-segment">'+energyText+'</div>');
    } else if (a) {
      $('q11Hud').dataset.kind = a.kind; $('q11Hud').dataset.windowId = a.id; $('q11Hud').dataset.state = 'executing';
      setHtml('q11Hud','<div class="q11-kicker">Q12 / 执行中 #'+UI.esc(String(a.id))+' · '+segment+'</div><strong>'+UI.esc(a.grade || '已出手')+' · '+({attack:'正在超车',defend:'正在守位',counter:'正在反超'}[a.kind]||'正在争位')+'</strong><div class="q11-hint">实际车距与守位结果待确认，评级不等于成功</div><div id="q12SprintStatus" data-ready="'+ready+'" class="q12-segment">'+energyText+'</div>');
    }
    const last = active && q.last, notify = !!(last && Number.isFinite(last.untilT) && t < last.untilT);
    show('q11Result', notify);
    setSty('q11Result', 'top', (top + (open || a ? $('q11Hud').offsetHeight + 6 : 0)) + 'px');
    if (notify) {
      $('q11Result').dataset.grade = last.grade; $('q11Result').dataset.success = String(!last.pending && last.success === true);
      const text = last.pending ? '已出手 · 正在争夺位置（评级不是成功）' : last.success === true ? (last.kind==='defend' || last.held ? '守成成功 · 守住真实位置' : last.kind==='counter' ? '反超成功 · 已夺回位置' : '超车成功 · 已超过目标车') : last.grade==='Pass' ? '本次未出手 / 放弃' : '争位失败 · '+(M2.q12Feedback ? M2.q12Feedback.cause(last) : last.causeText || '未满足真实超车 / 守位条件');
      setHtml('q11Result', '<b>Q12 · ' + UI.esc(String(last.grade || '')) + '</b><br><span id="q12Outcome">' + UI.esc(text) + '</span>' + (last.contact ? '<br>本次发生'+(last.contactTier==='light'?'轻擦':'接触') : '') + (last.sc ? '<br>安全车中断攻防' : ''));
    }
    // Compact HUD must expose E readiness even when no J window is open.
    if (active && !open && !a && (ready || en && (en.otNow || cr && cr.on))) {
      show('q11Hud', true); $('q11Hud').dataset.state = 'sprint-ready';
      setHtml('q11Hud','<div class="q11-kicker">Q12 · '+segment+'</div><div id="q12SprintStatus" data-ready="'+ready+'">'+energyText+'</div>');
      setSty('q11Result', 'top', (top + $('q11Hud').offsetHeight + 6) + 'px');
    }
  }
  function hud(snap, now) {
    const run = S.run, mode = snap.mode, p = snap.cars[0], g1 = snap.model === 'G1';
    const focus = view.hud !== 'full', evs = ins ? ins.feed(snap) : [];
    // impl-8 注意力：正赛 + 聚焦 HUD（默认）时，开车途中不放需要读的文字——圈差、逐弯对照、分段时间、轮胎预测都不显示
    //   （名次 / 差距在左上，轮胎在车下，事实在后直道看板；赛后看结果页）。完整 HUD 与练习模式照旧。
    //   二维后备画面没有车身周围的信息（轮胎条、雷达、弹字都要三维投影），那时照旧显示这些文字。
    const quiet = focus && mode === 'race' && use3d;
    let L = focus ? '' : '<span class="sub">' + MODE_NAME[mode] + ' · ' + run.T.name + '</span><br>';
    if (mode === 'race' && snap.standings) {
      L += '<span class="big">第 ' + p.pos + ' / ' + snap.standings.length + ' 名</span>　圈 ' + Math.min(snap.laps, Math.max(1, snap.lap)) + ' / ' + snap.laps;
      if (snap.sc) L += '　<span class="scb' + (snap.sc.ph === 'restart' ? ' rs' : '') + '">' + (snap.sc.ph === 'restart' ? '即将绿旗' : (snap.sc.ph === 'in' ? '安全车 · 本圈进站' : '安全车')) + '</span>';
      L += '<br>';
      const ga = UI.gapText(snap.gapAhead), gb = UI.gapText(snap.gapBehind), ta = gapTrend(snap.gapAhead, 'a', now), tb = gapTrend(snap.gapBehind, 'b', now);
      if (focus) { L += '<span class="gap">' + (ga ? '前 ' + ga + ta : '前方无车') + '　' + (gb ? '后 ' + gb + tb : '') + '</span>'; }
      else { L += '用时 ' + (snap.raceTime == null ? '—' : snap.raceTime.toFixed(2)) + '<span class="sub">　本圈 ' + (snap.curLapT == null ? '—' : snap.curLapT.toFixed(2)) + '</span>';
        L += '<br><span class="gap">' + (ga ? '前车 ' + ga + ta : '前方无车') + '　' + (gb ? '后车 ' + gb + tb : '后方无车') + '</span>'; }
    } else if (run.T.closed) {
      const lt = snap.lapTimes[snap.lapTimes.length - 1];
      if (focus) L += '<span class="big">' + (snap.curLapT == null ? '—' : snap.curLapT.toFixed(1)) + '</span> 秒<span class="sub">　第 ' + (snap.lapTimes.length + 1) + ' 圈' + (ins && ins.best ? '　最快 ' + ins.best.time.toFixed(2) : (lt ? '　上圈 ' + lt.t.toFixed(2) : '')) + '</span>';
      else { L += '<span class="big">' + (snap.elapsed == null ? '—' : snap.elapsed.toFixed(2)) + '</span> 秒<br>本圈 ' + (snap.curLapT == null ? '—' : snap.curLapT.toFixed(2)) + '　已完成 ' + snap.lapTimes.length + ' 圈';
        if (lt) L += '<span class="sub">　上圈 ' + lt.t.toFixed(2) + (lt.assisted ? '（辅助）' : '') + '</span>'; }
    } else {
      L += '用时 <span class="big">' + (snap.elapsed == null ? '—' : snap.elapsed.toFixed(2)) + '</span> 秒<br><span class="sub">检查门 ' + Math.min(snap.passes, run.T.gates.length) + ' / ' + run.T.gates.length + '</span>';
    }
    if (snap.recoveries) L += '<br><span class="sub">恢复 ' + snap.recoveries + ' 次（辅助）</span>';
    setHtml('hud', run.spec.q13 === true && M2.q13Hud ? '' : L);
    const drvMode = snap.pilot === 'driver' && !!snap.agent, hasDrv = !!(run.player().agent);
    // impl-9：有天气时多两个雨胎键；缠斗规则开时 E = 超车能量（车手开 = 现在就用）、Q = 死守（车手开）
    const pitKeys = snap.weather ? kn('Digit1') + kn('Digit2') + kn('Digit3') + kn('Digit4') + kn('Digit5') + ' 进站（软 中 硬 半雨 全雨）' : kn('Digit1') + kn('Digit2') + kn('Digit3') + ' 进站（软 中 硬）';
    // impl-11：电能博弈开时，车手开 = ←→ 部署图、F 战术、E 冲刺、Q 死守；自己开 = 按住 Shift 全力部署、E 冲刺
    const hints = drvMode ? '<kbd>Esc</kbd> 暂停　' + pitKeys + '　' + kn('Digit0') + ' 取消　' + kn('ArrowUp') + kn('ArrowDown') + ' 节奏' +
        (snap.energy ? '　' + kn('ArrowLeft') + kn('ArrowRight') + ' 部署　' + kn('KeyF') + ' 战术　' + kn('KeyE') + ' 冲刺' + (snap.battle || snap.manager ? '　' + kn('KeyQ') + ' 死守' : '') : (snap.battle ? '　' + kn('KeyE') + ' 超车能量　' + kn('KeyQ') + ' 死守' : '')) + '　' + kn('KeyC') + ' 接管'
      : '<kbd>Esc</kbd> 暂停　' + kn('KeyR') + ' 重来' + (run.mode.recover ? '　' + kn('KeyT') + ' 回到道路' : '') + (g1 && run.T.pit ? '　' + pitKeys : '') +
        (snap.energy ? '　按住 ' + kn('ShiftLeft') + ' 全力部署' + (mode === 'race' ? '　' + kn('KeyE') + ' 冲刺' : '') : (g1 && run.cfg.params.ers_cap > 0 ? '　按住 ' + kn('ShiftLeft') + ' 电推' : '') + (snap.battle && mode === 'race' ? '　' + kn('KeyE') + ' 超车能量' : '')) + (hasDrv ? '　' + kn('KeyC') + ' 交给车手' : '');
    setHtml('hudR', focus ? (snap.phase !== 'RUNNING' || now - hudRun.t0 < 9000 ? hints : '') : '配置 ' + run.cfg.config_id + '<br>镜头 ' + camText() + (tone.enabled ? '' : '　静音') + '<br>' + hints);
    setCls('dash', 'ov' + (focus ? ' focus' : ''));
    // ---- 实时圈差（比对照圈；对照圈是玩家自己开出来的） ----
    const dl = ins && snap.phase === 'RUNNING' && !p.finished && !quiet ? ins.delta : null;
    setHtml('delta', dl == null ? '' : '<span class="' + dCls(dl, true) + '">' + signed(dl) + '</span><small>比' + UI.esc(ins.refLabel) + '</small>');
    // ---- 对照事件：过完一个弯、完成一圈、最后一圈 ----
    for (const e of evs) {
      if (e.type === 'corner' && (e.diff || e.vs_own)) { const df = e.diff || e.vs_own, why = M2.insight.why(df);
        hudRun.corner = UI.esc(e.name) + '　<b class="' + dCls(df.dt, true) + '">' + signed(df.dt) + '</b> 秒<br><span class="sub">' + (why ? UI.esc(why) + '　' : '') + '比' + (e.diff ? UI.esc(e.ref_label) : '本次此前最好的一次') + '</span>'; hudRun.cornerUntil = now + 3400; }
        else if (e.type === 'lap') { hudRun.toast = '第 ' + e.lap + ' 圈 ' + e.time.toFixed(2) + (e.vs_ref != null && !e.standing ? '　比对照圈 ' + signed(e.vs_ref) : '') + (e.best ? '　本次最快' : '') + (e.valid ? '' : '（辅助或不完整）') + (g1 && p.lapWear != null ? '　' + tyreChip(p.tyre) + (num(p.wear, 0) >= 0.999 ? ' <b class="worse">轮胎已磨穿（抓地 ' + Math.round(num(p.tyreF, 0.64) * 100) + '%）</b>' : ' 本圈消耗 ' + Math.round(p.lapWear * 100) + ' 个百分点') : ''); hudRun.toastUntil = now + 3200;
        if (e.best && (insOwnRef || !ins.ref)) { ins.setRef(ins.best, '本配置最快圈'); insOwnRef = true; }
        else if (!ins.ref && e.valid && e.standing) { ins.setRef(ins.laps[ins.laps.length - 1], '本次起步圈（从静止出发，偏慢）'); insOwnRef = true; } }
      else if (e.type === 'final_lap') { hudRun.banner = '最后一圈'; hudRun.bannerUntil = now + 1800; hudRun.finalLap = true; }
    }
    setHtml('cinfo', now < hudRun.cornerUntil && !quiet ? hudRun.corner : '');
    tone.setPulse(hudRun.finalLap && snap.phase === 'RUNNING' && !p.finished);
    let C = '';
    if (snap.phase === 'COUNTDOWN') C = '<div class="huge">' + Math.ceil(snap.countdown) + '</div>' + styleLine(run) + (hasDrv ? '<div class="sub">' + (drvMode ? UI.esc(snap.agent.who) + ' 开车：你只下指令　' + pitKeys + '　' + kn('ArrowUp') + kn('ArrowDown') + ' 节奏　' + kn('KeyC') + ' 自己接管' : '你自己开　' + kn('KeyC') + ' 随时交给车手 ' + UI.esc(drvOf(run.spec.driver).who)) + '</div>' : '') + r8Legend(run, snap);
    else if (p.crash && snap.phase === 'RUNNING') C = '<div class="huge" style="font-size:2.2em;color:#ff6a5d">' + (p.crash.flip ? '翻车了！' : '事故！') + '</div><div class="sub">等车停下后自动放回赛道　前翼损坏，进站可以修好</div>';
    else if (mode === 'race' && p.finished && !run.end) C = '<div><b>已冲线 · 第 ' + p.pos + ' 名</b></div><div class="sub">等待其他车完赛' + (snap.finishWait ? '（还有 ' + snap.finishWait.unfinished.length + ' 辆，最多再等 ' + Math.ceil(snap.finishWait.remaining_s) + ' 秒）' : '') + '　按 <kbd>Enter</kbd> 直接看结果</div>';
    else if (mode === 'race' && snap.raceTime != null && snap.raceTime < 1 && snap.phase === 'RUNNING') C = '<div class="huge">开始</div>' + (snap.calm ? '<div class="sub">起步阶段：对手先排好队，前 ' + M2.PACK.calm_s + ' 秒不抢线</div>' : '');
    else if (now < hudRun.bannerUntil) C = '<div class="huge" style="font-size:2.2em">' + hudRun.banner + '</div>';
    else if (p.pit && snap.phase === 'RUNNING') C = '<div><b>' + (p.pit.ph === 'stop' ? (p.pit.repair ? '换胎 + 修前翼 ' : '换胎中 ') + Math.max(0, num(p.pit.stopS, M2.PIT.stop_s) - num(p.pit.tStop, 0)).toFixed(1) + ' 秒 → ' + tyreChip(p.pit.to) : (p.pit.ph === 'in' ? '进入维修区 · 限速 ' + M2.PIT.limit_v : '出站')) + '</b></div><div class="sub">维修区内自动驾驶，按键暂时不起作用</div>';
    else if (snap.phase === 'READY') C = '<div>按 ' + kn('KeyW') + ' 起步并开始计时</div><div class="sub">' + kn('ArrowLeft') + ' ' + kn('ArrowRight') + ' 转向（相对车身）　' + kn('KeyS') + ' 制动' + (run.mode.recover ? '　' + kn('KeyT') + ' 回到道路' : '') + '　Esc 暂停</div>';
    setHtml('center', C);
    { const bg = hudRun.wxBig, on = !!(bg && now < bg.until && snap.phase !== 'PAUSED'); show('wxBig', on);
      if (on) { setHtml('wxBig', UI.esc(bg.text)); setCls('wxBig', 'ov ' + bg.kind); setSty('wxBig', 'opacity', Math.min(1, (now - bg.t0) / 150, (bg.until - now) / 700).toFixed(2)); } }
    // ---- 仪表：速度 / 踏板 / 转向 / 抓地 / 尾流 / 磨损 ----
    show('dash', true);
    const top = playerTop(run);
    const v12 = snap.r11 && snap.r11.r12 && M2.Q18R12 ? snap.r11 : null;   // Q18 R12: km/h + 8-speed gear + aero badge (display only)
    if (v12) { const K = M2.Q18R12, kmh = Math.round(p.v * K.kmhK); let gr = 1; for (let i = 0; i < K.gearKmh.length; i++) if (kmh >= K.gearKmh[i]) gr = i + 1;
      setTxt('dSpd', String(kmh)); setTxt('dSpdU', 'km/h　'); setTxt('dTop', gr + ' 档 · ' + (v12.pulse > 0 ? 'OVERTAKE' : v12.aero > 0.5 ? 'X-MODE' : 'Z-MODE')); }
    else { setTxt('dSpd', p.v.toFixed(1)); setTxt('dSpdU', '单位/秒　'); setTxt('dTop', (g1 ? '本车极速 ' : '本车最高 ') + top.toFixed(1)); }
    setSty('dSpdBar', 'width', (Math.max(0, Math.min(1, p.v / top)) * 100).toFixed(1) + '%');
    const pedal = p.pedal || snap.pedal || 'coast';
    setTxt('dPedal', PEDAL_NAME[pedal] || pedal); setCls('dPedal', 'chip ' + pedal);
    { const pv = snap.pv; show('dPv', !!pv, 'inline-flex'); if (pv) { setSty('dPvT', 'width', (clamp01(num(pv.t, 0)) * 100).toFixed(0) + '%'); setSty('dPvB', 'width', (clamp01(num(pv.b, 0)) * 100).toFixed(0) + '%'); setCls('dPvTb', 'bar pt' + (snap.tc ? ' tc' : '')); } }   // impl-11 P3 踏板条（只在 spec.pedal 开着、自己开时有）；油门条变橙 = 牵引辅助在起作用
    setSty('dAng', 'left', (50 - 44 * Math.max(-1, Math.min(1, p.delta / (p.dmax || 1)))).toFixed(1) + '%');   // 左转 → 向左
    setSty('dReq', 'left', (50 - 44 * (snap.r || 0)).toFixed(1) + '%');
    const cap = (M2.G1 && M2.G1.grip_use_cap) || 1.5, use = g1 ? num(p.gripUse, null) : null, over = g1 && (p.slip || 0) > 0;
    show('dGripRow', use != null, 'flex');
    if (use != null) { setSty('dGrip', 'width', (Math.max(0, Math.min(1, use / cap)) * 100).toFixed(1) + '%'); setSty('dGripLim', 'left', (100 / cap).toFixed(1) + '%');
      setCls('dGripBar', 'bar g' + (over ? ' over' : '')); setTxt('dGripTxt', Math.round(use * 100) + '%'); }
    let X = '';
    if (g1) {
      const draft = num(p.draft, 0), P = run.cfg.params;
      const cut = pedal === 'throttle' && p.v > 1 && P.v_rev ? 1 - clamp01((P.v_rev - p.v) / P.rev_fade) : 0;   // 与 sim.js 同一公式：转速上限对推进的削减
      if (!focus || draft > M2.DRAFT.count_threshold) X += '<small class="' + (draft > M2.DRAFT.count_threshold ? 'on' : '') + '">尾流 ' + Math.round(draft * 100) + '%</small>';
      if (num(p.dmgA, 0) > 0.02 || num(p.dmgG, 0) > 0.005) X += '<small class="dmg">' + (num(p.dmgA, 0) > 0.02 ? '前翼损伤 ' + Math.round(p.dmgA * 100) + '%' : '') + (num(p.dmgG, 0) > 0.005 ? ' 车身损伤' : '') + '　进站修理 +' + M2.DAMAGE.repair_s + ' 秒</small>';
      if (cut > 0.04) X += '<small style="color:#ffb14a">转速上限：推进 −' + Math.round(cut * 100) + '%</small>';
      tyreHud(snap, p, now, run); enHud(p); pitHud(snap, p, now, run); show('dEngRow', false);   // impl-8：不再有工程师行
    } else { show('dTyreRow', false); show('dTyre2', false); show('dEnRow', false); show('dPitRow', false); show('dEngRow', false); }
    setHtml('dExtra', X);
    // ---- 提示条 ----
    let warn = '', red = false, scw = false;
    const bdeg = g1 ? Math.abs(num(p.beta, 0)) * 180 / Math.PI : 0;
    if (p.crash && snap.phase === 'RUNNING') { warn = ''; }
    else if (g1 && p.spin && snap.phase === 'RUNNING') { warn = '打转了：方向和踏板暂时不起作用，等车停下'; red = true; }
    else if (bdeg > 8 && snap.phase === 'RUNNING') { warn = '车尾外甩 ' + Math.round(bdeg) + '°：收油，往' + (p.beta > 0 ? '右' : '左') + '反打'; red = true; }
    else if (over && snap.phase === 'RUNNING') { warn = '超出抓地：车头推出去了，减速才能收回'; red = true; }
    else if (g1 && num(p.aq, 0) > 0.12 && snap.phase === 'RUNNING') { warn = '滑水：抓地 −' + Math.round(p.aq * 100) + '%　松一点油、走干线' + (p.tyre === 'W' ? '' : (p.tyre === 'I' ? '，或进站换全雨胎' : '，或进站换雨胎')); red = true; }   // impl-9（已经是全雨胎时不再建议换胎）
    else if (run.mode.recover && p.offroad) warn = '四轮都在草地上：抓地低、阻力大　按 ' + kn('KeyT') + ' 回到道路';
    else if (run.mode.recover && p.out > 0 && snap.phase === 'RUNNING') warn = p.out + ' 个车轮在草地上：抓地降低';
    else if (snap.sc && snap.phase === 'RUNNING' && !p.pit && !p.finished) { scw = true;
      warn = snap.sc.ph === 'restart' ? '安全车已离开：领跑车带队到起终点线，过线才能超车' : '安全车：排队跟上，不能超车（限速自动生效）　现在进站只损失约 ' + M2.SC.pit_loss_s + ' 秒'; }
    else if (snap.phase === 'RUNNING' && p.v > 0.5 && !p.finished) {
      const q = run.T.poseAt(num(p.s, run.T.nearest(p.x, p.y).s));
      if (Math.abs(M2.geomUtil.wrapPi(p.th - q.th)) > 2.2) warn = '行驶方向与道路方向相反';
    }
    if (drvMode) warn = '';   // impl-8：车手开时“收油反打”之类的操作提示没有意义；安全车等状态在维修墙上
    show('warn', !!warn); setHtml('warn', warn); setCls('warn', 'ov' + (red ? ' red' : (scw ? ' sc' : '')));
    // impl-8：车辆状态提示贴在车下方（开车时视线在车上，不去看画面顶端）
    const cs = carScreen(p), fs = parseFloat(stage.style.fontSize) || 16;
    if (cs) { setSty('warn', 'left', cs.cx.toFixed(0) + 'px'); setSty('warn', 'top', (cs.bot + fs * 1.15).toFixed(0) + 'px'); }
    else { setSty('warn', 'left', ''); setSty('warn', 'top', ''); }
    fbTick(snap, p, now);   // impl-13 P4 D3 过线报账 / 多停一次
    // impl-7 赛事通知（事故 / 安全车 / 绿旗）：每条只显示一次
    const nt = snap.notice;
    if (nt && hudRun.ntK !== undefined && nt.k !== hudRun.ntK) {
      const BN = { crash: nt.car === p.id ? '' : '事故', sc: '安全车', green: '绿旗', pilot: snap.pilot === 'driver' ? '车手开' : '你来开',
                   weather: String(nt.text || '').split(/[：，！]/)[0], nemesis: '宿敌' };   // impl-9
      if (BN[nt.kind]) { hudRun.banner = BN[nt.kind]; hudRun.bannerUntil = now + 1500; }
      if (nt.kind !== 'nearmiss' && nt.kind !== 'catch' && nt.kind !== 'radio') { hudRun.toast = UI.esc(nt.text); hudRun.toastUntil = now + (nt.kind === 'sc' ? 5200 : 3200); }   // impl-10：险过 / 救回来了只弹在车上方；impl-11 无线电回答弹在车上方、进维修墙
      if (nt.kind === 'crash' || nt.kind === 'sc') { cam.pulse(); tone.thump(1); } else if (nt.kind === 'green' || nt.kind === 'pilot') tone.chime();
      // impl-9 缠斗：压垮对手 / 被压垮、死守指令 → 车上方弹字
      if (nt.kind === 'pressure') { if (nt.car === p.id) popMsg('顶不住了', 'down', '刹晚冲大', 1500); else if (nt.by === p.id) { popMsg('压垮 ' + UI.esc(nameOf(snap, nt.car)), 'up', '它要刹晚了，准备超', 1600); tone.chime(); } }
      else if (nt.kind === 'order') popMsg('死守', 'def', M2.BATTLE.q_s + ' 秒内封线、不让', 1300);
      else if (nt.kind === 'radio') { if (nt.feel) { popMsg(nt.title || { wet: '路面变滑', dry: '路面在干', tyre: '轮胎' }[nt.feel] || '车手', 'info', radioText(nt.text || '').replace(/^[^：]{1,12}：/, ''), nt.feel === 'fbcmd' ? 2600 : 1800); tone.chime(); }   // impl-13 P3 D4 车手报信息
        else if (nt.slip) popMsg('电用猛了', 'down', '这圈前段全力，后面会缺电', 1600); else if (nt.by === 'timeout') popMsg('车手自己定了', 'info', radioText(nt.text || '').replace(/^[^：]{1,12}：/, ''), 1400); else popMsg('收到', 'info', radioText(nt.text || '').replace(/^[^：]{1,12}：/, ''), 1100); }   // impl-11 P2
      else if (nt.kind === 'nemesis') { cam.pulse(); tone.thump(1); }
      else if (nt.kind === 'nearmiss') { popMsg(UI.esc(nt.text), 'up', '擦着过去', 1100); tone.chime(); }   // impl-10 记功
      else if (nt.kind === 'catch') { popMsg(UI.esc(nt.text), 'up', '车尾收回来了', 1300); tone.chime(); }
      if (drvMode && nt.kind !== 'pilot') radio(nt.kind === 'order' || nt.kind === 'radio' ? radioText(nt.text || '').replace(/^[^：]{1,12}：/, '') : nt.text);   // 死守 / 无线电通知自带“车手名：”，维修墙会再加一次名字
    }
    hudRun.ntK = nt ? nt.k : null;
    // impl-13 P2 雨前大字：引擎在每次过线（雨前 N 圈起）给出一条 snap.wxt.big，按序号 n 去重；屏幕中间偏上一行大字、约 2 秒淡出，同时一声短提示音（车手开时也记进维修墙）
    { const wb = snap.wxt && snap.wxt.big;
      if (wb && wb.n !== (hudRun.wxN || 0)) { hudRun.wxBig = { text: String(wb.text || ''), kind: wb.kind, t0: now, until: now + WXBIG_MS }; if (snap.phase === 'RUNNING') tone.warn(wb.kind); if (drvMode) radio(String(wb.text || '')); }
      hudRun.wxN = wb ? wb.n : 0; }
    // impl-9 超车能量：就绪 / 释放（核心不发通知，这里按快照的状态变化提示一次）
    const otR = !!p.otReady, otO = num(p.otOn, 0) > 0;
    if (hudRun.otR !== undefined && !p.en) {   // impl-11：电能层开着时 otOn 是冲刺计时，提示在下面
      if (otR && !hudRun.otR) { popMsg('超车能量', 'ot', drvMode ? '车手会在直道上用　' + kn('KeyE') + ' 现在就用' : '按 ' + kn('KeyE') + ' 释放（这一圈有效）', 1800); tone.chime(); if (drvMode) radio('拿到超车能量了'); }
      if (otO && !hudRun.otO) { popMsg('能量释放', 'ot', M2.BATTLE.ot_s + ' 秒附加功率', 1200); if (drvMode) radio('用超车能量了！'); }
    }
    hudRun.otR = otR; hudRun.otO = otO;
    // impl-11 电能博弈：冲刺槽变多 / 开始冲刺 / 没电锁定；车手无线电请示出现（核心不发通知，这里按快照的状态变化提示一次）
    if (p.en && snap.phase !== 'PAUSED') {
      const e = p.en, cl = e.cr ? num(e.cr.left, 0) : 0, con = !!(e.cr && e.cr.on), lk = !!e.lock, H1 = hudRun.en;
      if (H1) {
        if (cl > H1.cl + 0.5) { const q12On=!!(run.q12 || run.q11), hint=q12On ? (q12SprintReady(run,snap) ? kn('KeyE')+' 冲刺已就绪 · 点按释放' : '冲刺槽已获得 · 当前不可释放') : drvMode ? '车手会在直道上用　' + kn('KeyE') + ' 现在就用' : '按 ' + kn('KeyE') + ' 冲刺（存着，不作废）'; popMsg('冲刺 +' + Math.round(cl - H1.cl) + ' 秒', 'ot', hint, 1700); tone.chime(); if (drvMode) radio('冲刺槽 ' + cl.toFixed(0) + ' 秒'); }
        else if (con && !H1.con) { popMsg('冲刺', 'ot', '还有 ' + cl.toFixed(1) + ' 秒' + (drvMode ? '' : '　刹车或 ' + kn('KeyE') + ' 暂停'), 1000); if (drvMode) radio('冲刺！'); }
        if (lk && !H1.lk) { popMsg('没电了', 'down', '电推中断，充回 ' + pc(M2.ENERGY.resume) + ' 才恢复', 1800); tone.thump(0.7); if (drvMode) radio('没电了！'); }
      }
      hudRun.en = { cl, con, lk };
      const mq = snap.manager && snap.manager.radio;
      if (mq && !hudRun.rq && drvMode) { tone.chime(); radio(radioText(mq.q) + (mq.recommend ? ' 推荐：' + mq[mq.recommend] + '；' + mq.rationale : '')); }
      hudRun.rq = !!mq;
    }
    // impl-10 护航 / 稳车生效提示：让你知道“这一下转向没起作用 / 自动反打了”是辅助做的，不是按键坏了（只在自己开时有这两个辅助）
    { const h10 = snap.h10;
      if (h10 && !drvMode && snap.phase === 'RUNNING') {
        const H0 = hudRun.h10 || (hudRun.h10 = { escOn: false, saveK: h10.saveK, popT: -1e9 }), escOn = snap.k - h10.escK <= 4;   // 护航“正在挡”= 最近 4 个网格点内生效过
        if (h10.saveK != null && h10.saveK !== H0.saveK) { popMsg('稳车', 'def', '自动反打 + 收油', 1100); H0.popT = now; }
        else if (escOn && !H0.escOn && now - H0.popT > 1200) { popMsg('护航', 'yld', '这一侧的转向被挡下', 900); H0.popT = now; }
        H0.escOn = escOn; H0.saveK = h10.saveK;
      } else hudRun.h10 = null; }
    // ---- 超越提示、测速/分段提示、过门/接触提示音（声音只是提示，不影响模拟） ----
    const o = snap.lastOvertake;
    if (o && hudRun.otKey !== undefined && o.k !== hudRun.otKey) {
      // impl-8：超越 / 被超 → 车上方弹字（名次变化一眼看到），不再放画面顶端
      if (o.type === 'made') { if (!fbOvertake(snap, o)) popMsg('超越 ' + UI.esc(o.other_name), 'up', '▲ 第 ' + p.pos + ' 名' + (quiet ? '' : '　' + UI.zoneShort(o.zone, o.zone_name)), 1700); }
      else popMsg('被 ' + UI.esc(o.other_name) + ' 超越', 'down', '▼ 第 ' + p.pos + ' 名', 1700);
      if (drvMode) radio(o.type === 'made' ? '超过了 ' + o.other_name + '（第 ' + p.pos + '）' : '被 ' + o.other_name + ' 超了（第 ' + p.pos + '）');
      if (o.type === 'made' && run.spec.q14 !== true) { if (use3d) R3.fxEvent('overtake', {}); cam.pulse(); tone.chime(); } }
    hudRun.otKey = o ? o.k : null;
    // impl-6：前车换线护内线（每次防守只提示一次；对手防守后 7 秒内不会再换线）。impl-8：车上方弹字；你的车手防守时进无线电
    const dfd = snap.lastDefend;
    if (dfd && hudRun.dfKey !== undefined && dfd.k !== hudRun.dfKey) {
      if (dfd.car === p.id) { popMsg('防守内线', 'def', dfd.vs ? '挡住 ' + UI.esc(nameOf(snap, dfd.vs)) : '', 1300); if (drvMode) radio('换线防守' + (dfd.vs ? ' ' + nameOf(snap, dfd.vs) : '')); }
      else if (!(hudRun.pop && hudRun.pop.until > now && hudRun.pop.cls !== 'def')) popMsg(UI.esc(dfd.name) + ' 守内线', 'def', '走外线，或出弯用尾流' + (p.ersCap > 0 ? ' / 电推' : ''), 1500); }
    hudRun.dfKey = dfd ? dfd.k : null;
    // impl-8：让线（并排进弯、对方抢到内线且车头已到车身一半 → 让出这个弯）
    const yl = snap.lastYield;
    if (yl && hudRun.ylKey !== undefined && yl.k !== hudRun.ylKey) {
      if (yl.car === p.id) { popMsg('让线', 'yld', yl.vs ? '让给 ' + UI.esc(nameOf(snap, yl.vs)) : '', 1200); if (drvMode) radio('并排进弯，让给 ' + nameOf(snap, yl.vs)); }
      else if (yl.vs === p.id && !(hudRun.pop && hudRun.pop.until > now && hudRun.pop.cls === 'up')) popMsg(UI.esc(yl.name) + ' 让线', 'yld', '内线是你的', 1300); }
    hudRun.ylKey = yl ? yl.k : null;
    // impl-8：车手失误（开了赛道事故才有）
    // impl-9：压迫失误已由 pressure 通知弹过“顶不住了”，这里不再重复
    if (snap.agent && drvMode) { const mk = snap.agent.mistake; if (mk && hudRun.mk === false && !p.errNow) { popMsg('失误', 'down', '刹晚冲大', 1400); radio('失误：刹晚冲大了'); } else if (mk && hudRun.mk === false) radio('被压得顶不住，刹晚冲大了'); hudRun.mk = mk; } else hudRun.mk = false;
    if (snap.phase === 'RUNNING') {
      gateInfo(snap, now);
      if (hudRun.passes != null && snap.passes > hudRun.passes) { const gi = (snap.passes - 1) % run.T.gates.length, g = run.T.gates[gi], l = run.T.HW + 0.3;
        tone.tick(gi === 0 && run.T.closed);
        if (use3d && g) R3.fxEvent('gate', { posts: [[g.cx + l * g.nx, g.cy + l * g.ny], [g.cx - l * g.nx, g.cy - l * g.ny]], tone: 'none' }); }
      if (use3d) { const q = R3.fxPoll(); if (q.pop) tone.pop(); }
      if (p.contactK != null && hudRun.contactK !== undefined && p.contactK !== hudRun.contactK) {
        const q12On=!!(M2.q12Feedback && (run.q12 || run.q11)), tiers=p.tiers||{}, serious=(tiers.mid||0)+(tiers.heavy||0);
        // Q12 light contact has its own one-shot low sound; continuous contactK must not hammer it.
        if (!q12On || hudRun.q12Serious != null && serious>hudRun.q12Serious) tone.thump(1);
      }
      hudRun.q12Serious = (p.tiers && p.tiers.mid || 0) + (p.tiers && p.tiers.heavy || 0);
    }
    hudRun.passes = snap.passes; if (p.contactK != null) hudRun.contactK = p.contactK;
    setHtml('toast', now < hudRun.toastUntil ? hudRun.toast : '');
    setHtml('info', now < hudRun.infoUntil && !quiet ? hudRun.info : '');
    // impl-8：车旁信息（轮胎条 / 进站标签）、雷达箭头、车上方弹字；后直道看板（自己开）；维修墙（车手开）
    carHudFn(snap, p, cs, now, run); radarHud(snap, p, cs, true); lastRear = rearHud(snap, p, cs, true); popHud(cs, now, fs);
    boardHud(snap, p, now, run); wallHud(snap, p, now, run);
    if (drvMode) { setHtml('cinfo', ''); setHtml('info', ''); }   // 维修墙占右侧：车手开时不显示逐弯对照与过门信息
  }
  /* impl-5 轮胎组件：配方 / 阶段 / 剩余寿命条（白线 = 衰退期起点）/ 当前抓地 / 约几圈后衰退 / 到终点预计胎况剩余。只在阶段变化、换胎时提示一次。 */
  function tyreHud(snap, p, now, run) {
    const T = M2.TYRE_CUR, wear = num(p.wear, 0), f = num(p.tyreF, M2.tyreFactor(wear)), ph = M2.tyrePhase(wear), wpl = num(p.wearPerLap, null);
    const cls = ph.id === 'cliff' ? ' cliff' : (ph.id === 'dead' ? ' dead' : ''), lastLap = snap.laps != null && snap.lap >= snap.laps;
    const canPit = !!run.T.pit && !p.pit && !p.pitReq && !p.finished && !lastLap;
    let txt = tyreRead(wear) + ' · 抓地 ' + Math.round(f * 100) + '%';
    const extra = rule14Html(p, false); if (extra) txt += ' · ' + extra;
    if (num(p.wxk, 1) < 0.995) txt += ' · 路面 ×' + num(p.wxk, 1).toFixed(2);   // impl-9：积水 × 轮胎的抓地乘子（来自快照）
    show('dTyreRow', true, 'flex');
    setHtml('dTyreRow', tyreChip(p.tyre) + '<small class="tph' + cls + '">' + ph.name + '</small><span class="bar ty' + cls + '"><i style="width:' + (Math.round((1 - wear) * 200) / 2) + '%"></i><b class="lim" style="left:' + ((1 - T.cliff_at) * 100).toFixed(0) + '%"></b></span><small>' + txt + '</small>');
    let t2 = wear < T.cliff_at && wpl > 0 ? '<small>约 ' + ((T.cliff_at - wear) / wpl).toFixed(1) + ' 圈后进入衰退期</small>' : '';
    if (snap.laps != null && wpl > 0 && !p.finished) { const nG = run.T.gates.length, rem = Math.max(0, snap.laps - Math.max(0, p.passes - 1) / nG), ew = Math.min(1, wear + wpl * rem);
      t2 += '<small class="' + (ew > 0.8 ? 'worse' : (ew > T.cliff_at ? 'warnc' : 'better')) + '">到终点预计' + tyreRead(ew) + (ew > T.cliff_at ? '（会进入衰退期）' : '') + '</small>'; }
    // impl-8：正赛聚焦 HUD 时左下不再写“约几圈后衰退 / 到终点预计胎况剩余”（开车时不看左下；这些事实在后直道看板上）
    const quietT = view.hud !== 'full' && snap.mode === 'race' && use3d;   // 二维后备画面没有车下轮胎条，照旧显示
    show('dTyre2', !!t2 && !quietT, 'flex'); setHtml('dTyre2', t2);
    // impl-8：阶段变化 → 车上方弹字（不再在画面顶端 / 左下角提示“按 P”）；车手开时同时进无线电
    const drvMode = snap.pilot === 'driver' && !!snap.agent;
    if (hudRun.pits !== undefined && (p.pits !== hudRun.pits || p.tyre !== hudRun.tyre)) { popMsg('换上 ' + tyreChip(p.tyre), 'info', '抓地回到 100%', 1500); if (drvMode) radio('换上 ' + tyreName(p.tyre)); }
    else if (hudRun.tyrePh !== undefined && ph.id !== hudRun.tyrePh) {
      if (ph.id === 'cliff') { popMsg('轮胎衰退', 'down', '刹车提前' + (canPit ? '　' + pitKeyText() + ' 进站' : ''), 2000); if (drvMode) radio(tyreName(p.tyre) + '进入衰退期，抓地开始掉'); }
      else if (ph.id === 'dead') { popMsg('轮胎磨穿', 'down', '抓地只剩 ' + Math.round(f * 100) + '%' + (canPit ? '　' + pitKeyText() + ' 进站' : ''), 2000); if (drvMode) radio('轮胎磨穿了，抓地 ' + Math.round(f * 100) + '%'); }
    }
    hudRun.tyre = p.tyre; hudRun.tyrePh = ph.id; hudRun.pits = p.pits;
  }
  /* 增压条（大涡轮）与电量条（混动 / 飞轮）：直接读快照里的 boost / ers / deploy */
  function enHud(p) {
    let h = '';
    if (p.turbo) { const b = num(p.boost, 0); h += '<small>增压</small><span class="bar en tb"><i style="width:' + Math.round(Math.min(1, b) * 100) + '%"></i></span><small' + (b > 1.005 ? ' class="on"' : '') + '>' + (b > 1.005 ? '超压 ' : '') + Math.round(b * 100) + '%</small>'; }
    if (p.en) { const e = clamp01(num(p.en.pct, 0)), EN = M2.ENERGY;   // impl-11 电能博弈：电量、部署图（实际生效的那个）、没电锁定
      h += '<small>电量</small><span class="bar en"><i style="width:' + Math.round(e * 100) + '%' + (p.en.lock ? ';background:#ff4a3d' : '') + '"></i></span><small' + (p.en.lock ? ' class="dmg"' : (p.deploy ? ' class="on"' : '')) + '>' + (p.en.lock ? '没电' : Math.round(e * 100) + '%　' + (EN.map_names[p.en.eff] || '')) + '</small>'; }
    else if (p.ersCap > 0) { const e = clamp01(num(p.ers, 0) / p.ersCap); h += '<small>电量</small><span class="bar en"><i style="width:' + Math.round(e * 100) + '%"></i></span><small' + (p.deploy ? ' class="on"' : '') + '>' + (p.deploy ? '释放中' : Math.round(e * 100) + '%' + (e > 0.05 && p.pedal === 'throttle' ? '　按住 ' + kn('ShiftLeft') + ' 释放' : '')) + '</small>'; }
    show('dEnRow', !!h, 'flex'); setHtml('dEnRow', h);
  }
  /* 进站请求 / 维修区状态；对手进站时提示一次（如实来自快照） */
  function pitHud(snap, p, now, run) {
    let h = '';
    if (p.pit) h = p.pit.ph === 'stop' ? '换胎中 → ' + tyreChip(p.pit.to) : (p.pit.ph === 'in' ? '维修区：驶向停车框，换 ' + tyreChip(p.pit.to) : '出站中');
    else if (p.pitReq) h = '本圈进站：换 ' + tyreChip(p.pitReq) + ' ' + tyreName(p.pitReq) + (p.dmgA > 0.02 ? ' + 修前翼' : '') + '<span class="sub">　' + kn('Digit0') + ' 取消</span>';
    show('dPitRow', !!h, 'flex'); setHtml('dPitRow', h ? '<small class="pit">' + h + '</small>' : '');
    if (hudRun.pitReq !== undefined && p.pitReq !== hudRun.pitReq && !p.pit) {
      if (p.pitReq) { popMsg('进站 → ' + tyreChip(p.pitReq), 'info', '经过维修道入口时进站', 1500); if (snap.pilot === 'driver') radio('收到，这圈进站换 ' + tyreName(p.pitReq)); }
      else { popMsg('取消进站', 'info', '', 1100); if (snap.pilot === 'driver') radio('收到，不进站'); } }
    hudRun.pitReq = p.pitReq; hudRun.pitBy = snap.pitBy;
    if (snap.pc) {   // impl-13 P3：预约 / 雨天预案变了 → 弹一行（你自己按的键的回执）
      const rk = snap.pc.res ? snap.pc.res.cond + '|' + snap.pc.res.to : '';
      if (hudRun.pcRes !== undefined && rk && rk !== hudRun.pcRes) popMsg((snap.pc.res.cond === 'wet' ? '雨到就进' : '路干就进') + ' → ' + tyreChip(snap.pc.res.to), 'info', '再按一次 = 这圈就进，第三次取消', 1600);
      if (hudRun.rplan !== undefined && snap.pc.plan !== hudRun.rplan) popMsg('雨天预案：' + M2.PITC13.names[snap.pc.plan], 'info', RP_BRIEF[snap.pc.plan], 1600);
      hudRun.pcRes = rk; hudRun.rplan = snap.pc.plan;
    }
    if (!hudRun.aiPit) hudRun.aiPit = {};
    for (const c of snap.cars) { if (c.isPlayer) continue; const inPit = !!c.pit;
      if (inPit && !hudRun.aiPit[c.id] && now > hudRun.toastUntil - 1500) { hudRun.toast = UI.esc(c.name) + ' 进站：' + tyreChip(c.tyre) + ' → ' + tyreChip(c.pit.to); hudRun.toastUntil = now + 2800; }
      hudRun.aiPit[c.id] = inPit; }
  }
  /* ---------------- impl-8 注意力分区 ----------------
   * 开车时视线 = 自己的车 + 前方 1–2 秒。所以：车况（轮胎条、进站标签、损伤）贴在车下方；超越 / 被超 / 防守 / 让线弹在车上方；
   * 身边的车用车旁的箭头和声音告诉你；前后车差距写在它们的名牌上。左下仪表、右侧面板开车时不需要看。
   * 有空的时刻（后直道约 3 秒、安全车）才出一块只写事实的看板。车手开时你不开车，右侧维修墙给全场信息。 */
  const nameOf = (snap, id) => { if (!id) return ''; const c = snap.cars.find(x => x.id === id); return c ? (c.isPlayer ? (snap.pilot === 'driver' && snap.agent ? snap.agent.who : '你') : c.name) : id; };
  const pitKeyText = () => codeName(S.binds.Digit1) + ' 软 ' + codeName(S.binds.Digit2) + ' 中 ' + codeName(S.binds.Digit3) + ' 硬' +
    (S.run && S.run.wet ? ' ' + codeName(S.binds.Digit4) + ' 半雨 ' + codeName(S.binds.Digit5) + ' 全雨' : '');   // impl-9：有天气时才有雨胎键
  function popMsg(html, cls, sub, ms) {
    if (!hudRun) return; const t = performance.now(), cur = hudRun.pop;
    if (cur && cur.hold && t < cur.hold && cur.until > t) { hudRun.popQ = { html, cls, sub: sub || '', ms: ms || 1500 }; return; }   // impl-13 P4：过线报账弹字保护 1.6 秒，期间来的别的弹字排在后面（只留最后一条）
    hudRun.popQ = null; hudRun.pop = { html, cls, sub: sub || '', t0: t, until: t + (ms || 1500) };
  }
  function radio(text) { if (!hudRun) return; const r = hudRun.radio || (hudRun.radio = []); r.unshift(text); if (r.length > 3) r.length = 3; hudRun.wallT = 0; }
  /* 玩家车在画面上的位置（三维画面才有）：x/top = 名牌所在点（车身上方）；cx/cy = 车身中心；bot = 车身四角在地面上最低的点；len = 车身在画面上的长度 */
  function carScreen(p) {
    if (!use3d || !cam.pose || !p) return null;
    const W = layoutInfo.canvas_css[0], Hh = layoutInfo.canvas_css[1], CB = M2.CAR_BODY || {}, bx = CB.body_center ? CB.body_center[0] : 0.5, hl = (CB.length || 2.8) / 2, hw = (CB.width || 1.4) / 2;
    const P = (lx, ly, z) => { const w = M2.geomUtil.bodyToWorld(p.x, p.y, p.th, lx, ly), q = cam.project(w[0], w[1], z); return q.w > 0 ? [(q.x + 1) / 2 * W, (1 - q.y) / 2 * Hh] : null; };
    const c = P(bx, 0, 1.15), m = P(bx, 0, 0), f = P(bx + hl, 0, 0), r = P(bx - hl, 0, 0), cr = [P(bx + hl, hw, 0), P(bx + hl, -hw, 0), P(bx - hl, hw, 0), P(bx - hl, -hw, 0)].filter(Boolean);
    if (!c || !m || !cr.length) return null;
    return { x: c[0], top: c[1], cx: m[0], cy: m[1], bot: Math.max(...cr.map(q => q[1])), len: f && r ? Math.hypot(f[0] - r[0], f[1] - r[1]) : 40, W, H: Hh };
  }
  /* impl-13 P2 雨钟（车旁小圆环，只读快照，不改任何车怎么开）：填充 = 你这一圈的走线积水 ÷ 该换胎的交叉点（干胎 → 半雨 M2.WX13.sw[0]；半雨 → 全雨 sw[1]；已经是全雨胎不画）。
   * 满了 = 该换了（圆环闪、旁边写“换半雨 / 换全雨”）；预警已发、雨还没落到赛道时画虚线空环（还没下，只是可能）。交叉点按默认车算，改装过的车略有不同。 */
  const WXBIG_MS = 2200;
  function wxClockHtml(run, snap, p) {
    const w = snap.weather, X = M2.WX13; if (!run.wxRamp || !w || !X || p.tyre === 'W') return '';
    const wet = p.tyre === 'I' ? 1 : 0, wl = num(p.wloc, 0), rain = num(w.rain, 0) > 0.001, pre = !rain && wl < 0.02 && !!(snap.wxt && snap.wxt.warned);
    if (!pre && !rain && wl < 0.02) return '';
    const f = pre ? 0 : clamp01(wl / X.sw[wet]), full = f >= 1;
    return '<span class="wc' + (pre ? ' pre' : '') + (full ? ' full' : (f >= 0.7 ? ' near' : '')) + '" style="--f:' + Math.round(f * 100) + '" title="雨钟：走线积水 ' + pc(wl) + '，到 ' + pc(X.sw[wet]) + ' 该换' + (wet ? '全雨' : '半雨') + '"></span>' +
      (full && !p.pit && !p.pitReq ? '<span class="wcT">换' + (wet ? '全雨' : '半雨') + '</span>' : '');
  }
  /* 车下方：轮胎条（颜色 = 阶段，白线 = 衰退期起点）、进站请求标签（快到维修道入口时闪）、前翼损伤；轮胎快进入衰退期时给出按键 */
  const ITCH_WHY = { hunt: '前车就在前面', threat: '后车贴上来了', side: '正在并排', mistake: '车手失误了', slide: '车尾在滑', rain: '路面湿了' };
  function carHudFn(snap, p, cs, now, run) {
    const compact = q8Hud.on();
    stage.classList.toggle('compactQ8', compact);
    if (q8Run !== run) { q8Run = run; q8Hud.reset(); }
    const qcs = compact ? q8Hud.project(p, cam, use3d, layoutInfo.canvas_css[0], layoutInfo.canvas_css[1]) : cs;
    let h = '';
    if (cs && snap.model === 'G1' && snap.phase !== 'PAUSED' && !p.finished && !p.crash && snap.mode !== 'diag') {
      const T = run.T, wear = num(p.wear, 0), ph = M2.tyrePhase(wear), cls = ph.id === 'cliff' ? ' cliff' : (ph.id === 'dead' ? ' dead' : '');
      const lastLap = snap.laps != null && snap.lap >= snap.laps, canPit = !!T.pit && !p.pit && !p.pitReq && !lastLap;
      const fw = (snap.floorWarn === 'mand' && (p.pitReq || p.pit)) ? null : (snap.floorWarn || null), fk = fw ? run.spec.run_id + '|' + fw + (fw === 'mand' ? '|' + snap.lap : '') : null;   // impl-13：须进站每圈响一次；已请求 / 在站内就不闪   // impl-12 P4 底线提醒（引擎只在你自己开时发；只提醒不强制）：胎标闪 + 响一声
      if (fk !== fwSeen) { if (fk && snap.phase === 'RUNNING') tone.thump(0.5); fwSeen = fk; }
      h += (fw ? '<span class="fw" title="' + (fw === 'wet' ? '路湿了，还穿着干胎' : fw === 'mand' ? '正赛须进站一次，不进站完赛罚 ' + M2.PIT13.mand_pen_s + ' 秒' : '路干了，还穿着全雨胎') + '">' + tyreChip(p.tyre) + '</span>' : tyreChip(p.tyre)) + '<span class="tw' + cls + '"><i style="width:' + Math.round((1 - wear) * 100) + '%"></i><b style="left:' + ((1 - M2.TYRE_CUR.cliff_at) * 100).toFixed(0) + '%"></b></span><small>' + tyreRead(wear) + '</small>';
      const extra = rule14Html(p, false); if (extra) h += '<small>' + extra + '</small>';
      if (snap.pitGuard15) h += '<small class="pq">' + pitGuard15Html(snap) + '</small>';
      h += wxClockHtml(run, snap, p);
      if (p.pit) h += '<span class="pq">' + (p.pit.ph === 'stop' ? '换胎 ' + Math.max(0, num(p.pit.stopS, M2.PIT.stop_s) - num(p.pit.tStop, 0)).toFixed(1) + ' 秒' : (p.pit.ph === 'in' ? '维修区' : '出站')) + ' → ' + tyreChip(p.pit.to) + '</span>';
      else if (p.pitReq) { const near = T.pit && T.closed && T.fwd(num(p.s, 0), T.pit.s_in) < 70; h += '<span class="pq' + (near ? ' go' : '') + '">进站 → ' + tyreChip(p.pitReq) + (snap.pc && snap.pitBy === 'plan' ? ' 预案' : '') + '</span>'; }
      else if (snap.pc && snap.pc.res) h += '<span class="pq cond">' + (snap.pc.res.cond === 'wet' ? '雨到' : '路干') + ' → ' + tyreChip(snap.pc.res.to) + '</span>';   // impl-13 P3 预约进站
      else if (canPit && (fw === 'mand' || wear >= M2.TYRE_CUR.cliff_at - 0.08) && snap.mode === 'race') h += '<span class="hint">' + (fw === 'mand' ? '须进站 · 不进站罚 ' + M2.PIT13.mand_pen_s + ' 秒　' : '') + pitKeyText() + ' 进站</span>';
      if (num(p.dmgA, 0) > 0.02) h += '<span class="dm">前翼 −' + Math.round(p.dmgA * 100) + '%</span>';
      // impl-9 缠斗：超车能量（就绪 / 释放中剩余秒数）、车手开时你的车手承受的压迫条、死守倒计时
      if (snap.battle) {
        const oo = num(p.otOn, 0), drv = snap.pilot === 'driver' && !!snap.agent;
        if (p.en) { /* impl-11：电能层开着时超车能量由冲刺槽代替（下面） */ }
        else if (oo > 0) h += '<span class="ot on">能量 ' + oo.toFixed(1) + '</span>';
        else if (p.otReady) h += '<span class="ot">' + kn('KeyE') + ' 能量</span>';
        if (drv && num(p.press, 0) > 0.05) h += '<span class="pr" title="压迫：满了会刹晚冲大"><i style="width:' + Math.round(clamp01(p.press) * 20) * 5 + '%"></i></span>';
        if (drv && num(snap.hold, 0) > 0) h += '<span class="hd">死守 ' + Math.ceil(snap.hold) + '</span>';   // 死守是给车手的指令：你接管后不显示
      }
      // impl-11 电能博弈：电量条（< 20% 橙、没电锁定红）、冲刺槽（青；冲刺中实心）；车手开时再加部署图 / 战术、经理指令的状态
      if (p.en) {
        const e = p.en, EN = M2.ENERGY, pct = clamp01(num(e.pct, 0)), drv = snap.pilot === 'driver' && !!snap.agent, cl = e.cr ? num(e.cr.left, 0) : 0, mg = snap.manager;
        h += '<span class="eb' + (e.lock ? ' low' : (pct < 0.2 ? ' warn' : '')) + '"><i style="width:' + Math.round(pct * 100) + '%"></i></span><small class="ep' + (e.lock ? ' low' : '') + '">' + (e.lock ? '没电' : Math.round(pct * 100) + '%') + '</small>';
        if (e.cr && e.cr.on) h += '<span class="ot on">冲刺 ' + cl.toFixed(1) + '</span>';
        else if (cl > 0.05) h += '<span class="ot">' + (drv ? '' : kn('KeyE') + ' ') + '冲刺 ' + cl.toFixed(1) + '</span>';
        if (drv) {
          h += '<span class="tc">' + (EN.map_names[e.map] || e.map) + (e.tac !== 'free' ? ' · ' + (EN.tac_names[e.tac] || e.tac) : '') + '</span>';
          if (mg && mg.sync) h += '<span class="ot on">同步全力</span>';
          else if (mg && mg.allIn) h += '<span class="tc hot">全力</span>';
          else if (mg && mg.save) h += '<span class="tc">蓄电一圈</span>';
          if (mg && num(mg.letBy, 0) > 0) h += '<span class="yl">放他过 ' + Math.ceil(mg.letBy) + '</span>';
          if (!snap.battle && num(snap.hold, 0) > 0) h += '<span class="hd">死守 ' + Math.ceil(snap.hold) + '</span>';   // 经理层下 Q 不要求缠斗规则
        }
      }
    }
    { const ci = cam.cine;   // impl-10 手痒提示：车手开 + 紧张度持续偏高（摄像机算的，只是显示；不影响驾驶）
      if (h && snap.pilot === 'driver' && ci && ci.itch) h += '<span class="itch">手痒？按 ' + kn('KeyC') + ' 接管<small>' + (ITCH_WHY[ci.why] || '') + '</small></span>'; }
    if (compact) {
      h = qcs && snap.model === 'G1' && snap.phase !== 'PAUSED' && !p.finished && !p.crash && snap.mode !== 'diag' ? q8Hud.facts(p, tyreChip) : '';
      if (h) q8Hud.alert(snap, p, run, now); else show('q8Alert', false);
      const panel = snap.mode === 'race' && snap.pilot !== 'driver' && !p.finished && snap.phase !== 'PAUSED';
      show('q8Panel', panel);
      if (panel) setHtml('q8Panel', '<button type="button" data-q8-details aria-expanded="' + q8Hud.state.expanded + '">胎况 / 保底详情 ' + (q8Hud.state.expanded ? '收起' : '展开') + '</button>' + (q8Hud.state.expanded ? '<div>' + tyreFacts(snap,p,run,true) + '</div>' + (snap.pitGuard15 ? '<button type="button" data-pit-guard15>' + (snap.pitGuard15.exempt ? '恢复胎龄保底' : '强制豁免胎龄保底（违规仍罚时）') + '</button>' : '') : ''));
    } else { show('q8Alert', false); show('q8Panel', false); }
    show('carHud', !!h, 'flex');
    if (h && compact) { setHtml('carHud', h); q8Hud.place(qcs, stage); }
    else if (h) { setHtml('carHud', h); setSty('carHud', 'left', cs.cx.toFixed(0) + 'px'); setSty('carHud', 'top', (cs.bot + 3).toFixed(0) + 'px'); }
    // impl-11 P2 车手无线电请示：贴在车下方（车手开时你不开车，视线仍在车上）；Z / X 两个选项，黄色 = 不答时车手的默认选择，细条 = 剩余时间
    const mq = snap.manager && snap.manager.radio, rq = !!(mq && cs && snap.pilot === 'driver' && snap.agent && snap.phase === 'RUNNING');
    show('rdq', rq);
    if (rq) {
      const fs = parseFloat(stage.style.fontSize) || 16, w = clamp01(num(mq.left_s, 0) / M2.MANAGER.radio.timeout_s);
      const advicePick = mq.recommend || mq.def;
      setHtml('rdq', '<div class="q">' + UI.esc(snap.agent.who) + '：' + UI.esc(radioText(mq.q)) + '</div><div class="a"><span' + (advicePick === 'z' ? ' class="df"' : '') + '>' + kn('KeyZ') + ' ' + UI.esc(mq.z) + '</span><span' + (advicePick === 'x' ? ' class="df"' : '') + '>' + kn('KeyX') + ' ' + UI.esc(mq.x) + '</span></div>' +
        '<i class="tm"><b style="width:' + Math.round(w * 100) + '%"></b></i><small>' + Math.ceil(num(mq.left_s, 0)) + ' 秒不答 = ' + UI.esc(mq.def === 'z' ? mq.z : mq.x) + '（车手性格）</small>' + (mq.recommend ? '<div class="q8-reason">' + UI.esc(mq.rationale) + '</div><button type="button" data-q8-pick="' + mq.recommend + '">高光建议：' + UI.esc(mq[mq.recommend]) + '</button>' : ''));
      setSty('rdq', 'left', cs.cx.toFixed(0) + 'px'); setSty('rdq', 'top', (cs.bot + 3 + (h ? (compact ? $('carHud').offsetHeight + 9 : fs * 0.95) : 0)).toFixed(0) + 'px');
    }
  }
  /* 车旁雷达箭头：后方 14、两侧 6 单位以内的车，箭头指向它（红 = 并排，橙 = 正快速接近，黄 = 跟在后面），越近越大；同时给声音（最近的一辆，左右声道） */
  /* impl-12 P4b 贴车镜头的车尾箭头：你自己开、在低机位时，身后 rear_gap_s 秒以内有车（沿赛道的距离 ÷ 它的车速）→ 车尾出现指向那一侧的箭头和秒数。
   * 不切回头镜头；声音沿用雷达的左右声道。策略视角下不显示。 */
  let rearEl = null, lastRear = null, boomSeen = 0, vHint = null;   // impl-12 P4b
  function rearHud(snap, p, cs, on) {
    let best = null;
    if (on && cs && cam.lowOn && snap.phase === 'RUNNING' && !(snap.pilot === 'driver' && snap.agent) && !p.pit && !p.finished && !p.crash && p.dist != null) {
      const T = S.run && S.run.T, L = T && T.closed && T.TOTAL > 0 ? T.TOTAL : null, ch = Math.cos(p.th), sh = Math.sin(p.th);
      for (let i = 1; i < snap.cars.length; i++) { const o = snap.cars[i]; if (o.finished || o.pit || o.crash || o.dist == null) continue;
        let dd = o.dist - p.dist; if (L) { dd = ((dd % L) + L) % L; if (dd > L / 2) dd -= L; }
        if (dd >= 0) continue; const g = -dd / Math.max(5, num(o.v, 0)); if (g >= C3.views.rear_gap_s || (best && g >= best.g)) continue;
        best = { id: o.id, g, l: -(o.x - p.x) * sh + (o.y - p.y) * ch }; }
    }
    let q = null;
    if (best) { const CB = M2.CAR_BODY || {}, bx = CB.body_center ? CB.body_center[0] : 0.5, hl = (CB.length || 2.8) / 2, w = M2.geomUtil.bodyToWorld(p.x, p.y, p.th, bx - hl - 0.2, 0); q = cam.project(w[0], w[1], 0.15); if (q.w <= 0) best = null; }
    if (!best) { if (rearEl && rearEl.style.display !== 'none') rearEl.style.display = 'none'; return null; }
    if (!rearEl) { rearEl = document.createElement('div'); rearEl.className = 'radar'; rearEl.id = 'rearV'; $('radarL').appendChild(rearEl); }
    best.side = best.l > 0.9 ? 'L' : (best.l < -0.9 ? 'R' : 'C');
    const col = best.g < 0.4 ? '#ff4a3d' : '#ff9a1f', txt = best.g.toFixed(1) + ' 秒', html = '<span style="color:' + col + ';font-weight:bold">' + (best.side === 'L' ? '◀ ' + txt : (best.side === 'R' ? txt + ' ▶' : '▼ ' + txt)) + '</span>';
    if (rearEl._h !== html) { rearEl.innerHTML = html; rearEl._h = html; }
    best.x = (q.x + 1) / 2 * cs.W; best.y = (1 - q.y) / 2 * cs.H;
    rearEl.style.left = best.x.toFixed(0) + 'px'; rearEl.style.top = best.y.toFixed(0) + 'px'; rearEl.style.transform = 'translate(' + (best.side === 'L' ? '-100%' : (best.side === 'R' ? '0' : '-50%')) + ', 30%)'; rearEl.style.display = 'block';
    return best;
  }
  const radarEls = [];
  const RADAR = { back: 14, front: 2.6, lat: 6 };
  function radarHud(snap, p, cs, on) {
    let n = 0, near = null;
    if (on && cs && snap.mode === 'race' && snap.phase === 'RUNNING' && !p.pit && !p.finished && !p.crash) {
      const ch = Math.cos(p.th), sh = Math.sin(p.th), fs = parseFloat(stage.style.fontSize) || 16, R = Math.max(fs * 1.25, cs.len * 0.72);
      for (let i = 1; i < snap.cars.length; i++) {
        const o = snap.cars[i]; if (o.finished || o.pit || o.crash) continue;
        const dx = o.x - p.x, dy = o.y - p.y, f = dx * ch + dy * sh, l = -dx * sh + dy * ch, d = Math.hypot(dx, dy);
        if (f > RADAR.front || f < -RADAR.back || Math.abs(l) > RADAR.lat || d < 1e-6) continue;
        const k = 1 - Math.min(1, d / RADAR.back);
        if (!near || k > near.k) near = { k, pan: -Math.max(-1, Math.min(1, l / 4)), v: o.v };
        const q = cam.project(p.x + 2.5 * dx / d, p.y + 2.5 * dy / d, 0); if (q.w <= 0) continue;
        const sx = (q.x + 1) / 2 * cs.W - cs.cx, sy = (1 - q.y) / 2 * cs.H - cs.cy, sl = Math.hypot(sx, sy) || 1;
        while (radarEls.length <= n) { const e = document.createElement('div'); e.className = 'radar'; $('radarL').appendChild(e); radarEls.push({ el: e, vis: false, html: null }); }
        const E = radarEls[n++], side = f > -2.8, closing = num(o.v, 0) - num(p.v, 0);
        const col = side ? '#ff4a3d' : (closing > 1.2 ? '#ff8a3d' : '#ffd21a'), html = '<span style="color:' + col + ';font-size:' + (0.75 + 0.75 * k).toFixed(2) + 'em">▲</span>';
        if (E.html !== html) { E.el.innerHTML = html; E.html = html; }
        E.el.style.left = (cs.cx + sx / sl * R).toFixed(0) + 'px'; E.el.style.top = (cs.cy + sy / sl * R).toFixed(0) + 'px';
        E.el.style.transform = 'translate(-50%,-50%) rotate(' + (Math.atan2(sy, sx) * 180 / Math.PI + 90).toFixed(0) + 'deg)';
        if (!E.vis) { E.el.style.display = 'block'; E.vis = true; }
      }
    }
    for (let i = n; i < radarEls.length; i++) if (radarEls[i].vis) { radarEls[i].el.style.display = 'none'; radarEls[i].vis = false; }
    if (hudRun) hudRun.near = near;
  }
  /* 车上方弹字（名牌上方）：短、大、带颜色；淡入淡出 */
  function popHud(cs, now, fs) {
    if (hudRun && hudRun.popQ && hudRun.pop && hudRun.pop.hold && now >= hudRun.pop.hold) { const q = hudRun.popQ; hudRun.popQ = null; popMsg(q.html, q.cls, q.sub, q.ms); }   // 报账弹字的保护期过了：弹排队的那一条
    const pp = hudRun && hudRun.pop, on = !!(pp && now < pp.until && cs);
    show('pop', on); if (!on) return;
    setHtml('pop', pp.html + (pp.sub ? '<small>' + pp.sub + '</small>' : '')); setCls('pop', pp.cls || 'info');
    const a = Math.min(1, (now - pp.t0) / 120, (pp.until - now) / 300), rise = (1 - Math.min(1, (now - pp.t0) / 200)) * fs * 0.6;
    // 底边留出车顶“你”字名牌的高度（0.72em × 行高 1.2 + 内边距 ≈ 0.95 个字号），不盖住它
    setSty('pop', 'left', cs.x.toFixed(0) + 'px'); setSty('pop', 'top', (cs.top - fs * 1.25 + rise).toFixed(0) + 'px'); setSty('pop', 'opacity', a.toFixed(2));
  }
  /* 看板显示区：最长的、不含维修道的直道（loopB = 后直道），进入后 6 单位到出口前 16 单位；没有就用最长直道 */
  const boardZones = {};
  function boardZone(T, id) {
    if (boardZones[id] !== undefined) return boardZones[id];
    const S0 = T.prims.filter(q => q.kind === 'S').sort((a, b) => (b.s1 - b.s0) - (a.s1 - a.s0));
    const free = S0.filter(q => !T.pit || !(q.s0 <= T.pit.s_out && q.s1 >= T.pit.s_in)), q = free[0] || S0[0];
    return (boardZones[id] = q && q.s1 - q.s0 > 40 ? [q.s0 + 6, q.s1 - 16] : null);
  }
  const gapS = g => (g.dt != null ? g.dt.toFixed(1) + ' 秒' : g.dist.toFixed(0) + ' 单位');
  /* 出站后大约排第几：进站损失 loss 秒内能追上来的车都会排到你前面（按你上一圈的平均速度换算距离）——是估算，不是建议 */
  function rejoinPos(snap, p, run, loss) {
    const lt = snap.lapTimes && snap.lapTimes.length ? snap.lapTimes[snap.lapTimes.length - 1].t : 33, vA = run.T.TOTAL / Math.max(20, lt);
    let pos = 1; for (const o of snap.cars) { if (o === p || o.finished) continue; const d = num(p.dist, 0) - num(o.dist, 0); if (d < 0 || d / vA < loss) pos += 1; }
    return pos;
  }
  /* 轮胎与进站的事实（看板与维修墙共用）：配方、磨损、每圈磨损、几圈后衰退、到终点磨损、进站损失与出站名次估算 */
  function pitGuard15Html(snap) {
    const g = snap.pitGuard15; if (!g) return '';
    const state = { forced_exempt: '强制豁免（违规仍罚时）', self_exempt: '自驾豁免', last_lap: '末圈不进站', finished: '已冲线', in_pit: '保底开启·维修中', legal_finish: '保底开启·本胎可合法冲线', missed_entry: '保底开启·已错过入口', armed: '保底开启·最后入口安全优先' }[g.status] || '保底开启';
    return (g.rejected_lap != null ? '已拒抢停 · ' : '') + (g.deadline_lap != null ? '最晚第' + g.deadline_lap + '圈 · ' : '') + state + '　' + kn('KeyG') + (g.exempt ? ' 恢复保底' : ' 强制豁免');
  }
  function tyreFacts(snap, p, run, wall) {
    const T = M2.TYRE_CUR, wear = num(p.wear, 0), wpl = num(p.wearPerLap, null), L = snap.laps, lap = Math.min(L, Math.max(1, snap.lap)), rem = L - lap;
    let h = tyreChip(p.tyre) + ' 胎况剩余 <b>' + remPct(wear) + '%</b>' + (wpl > 0 ? '<span class="sub"> · 每圈约消耗 ' + Math.round(wpl * 100) + ' 个百分点</span>' : '');
    const extra = rule14Html(p, false); if (extra) h += ' · ' + extra;
    if (wpl > 0) { if (wear < T.cliff_at) h += '<span class="sub"> · 约 ' + ((T.cliff_at - wear) / wpl).toFixed(1) + ' 圈后衰退</span>'; const nG = run.T.gates.length, ew = Math.min(1, wear + wpl * Math.max(0, L - Math.max(0, p.passes - 1) / nG));
      h += '<span class="sub"> · 到终点预计胎况剩余 </span><b class="' + (ew > 0.8 ? 'worse' : (ew > T.cliff_at ? 'warnc' : 'better')) + '">' + remPct(ew) + '%</b>'; }
    if (run.T.pit && !p.pit) {
      const loss = (snap.sc ? M2.SC.pit_loss_s : M2.ENGINEER.pit_loss_s) + (num(p.dmgA, 0) > 0.02 ? M2.DAMAGE.repair_s : 0);
      if (p.pitReq) h += (wall ? '<br>' : '　') + '已请求进站 → ' + tyreChip(p.pitReq);
      else if (rem > 0) h += (wall ? '<br>' : '　') + '<span class="sub">进站约损失 ' + loss.toFixed(1) + ' 秒' + (snap.sc ? '（安全车）' : '') + '，出站约第 ' + rejoinPos(snap, p, run, loss) + ' 名　' + pitKeyText() + '</span>';
    }
    if (snap.mand && !snap.mand.done && !p.finished && rem > 0) h += (wall ? '<br>' : '　') + '<span class="warnc">正赛须进站一次，不进站完赛罚 ' + snap.mand.pen_s + ' 秒</span>';   // impl-13
    if (snap.pitGuard15) h += (wall ? '<br>' : '　') + pitGuard15Html(snap);
    return h;
  }
  /* impl-9 天气事实（看板与维修墙共用）：天气、是否在下雨、走线 / 线外积水、接下来几圈的预报、按现在走线积水弯速最快的胎（这台车的风洞网格） */
  function wxFacts(snap, p, run, wall) {
    const w = snap.weather; if (!w) return '';
    if (!hudRun.wt) hudRun.wt = tunnelOf(run.spec.parts || {}, run.spec.setup && run.spec.setup.ride);
    const fc = (w.fc || []).filter(f => f.lap >= snap.lap).slice(0, wall ? 4 : 3), best = bestTyreAt(hudRun.wt, num(w.Wl, 0));
    if (w.v2) {   // impl-10 赌天气：现在的雨强档与路面是事实；往后只给概率（下雨 / 大雨），没有定数
      const lv = num(w.lvl, 0);
      let h2 = '<span class="wxb' + (lv > 0 ? ' rain' : '') + '">' + M2.wx2.LEVEL_NAME[lv] + '</span> 走线积水 <b>' + pc(num(w.Wl, 0)) + '</b><span class="sub"> · 线外 ' + pc(num(w.W, 0)) + '</span>';
      h2 += '　现在弯速最快 ' + tyreChip(best) + (best !== p.tyre && !p.pit && !p.pitReq ? '<span class="sub">（你是 ' + tyreChip(p.tyre) + '）</span>' : '');
      if (fc.length) h2 += (wall ? '<br>' : '　') + '<span class="sub">预报 雨 / 大雨</span> ' + fc.map(f => '<span class="sub">' + f.lap + ' 圈</span> <b class="rn">' + pp(f.p_rain) + '</b>/' + pp(f.p_heavy)).join('　');
      return h2;
    }
    let h = '<span class="wxb' + (w.rain > 0.02 ? ' rain' : '') + '">' + WXN(w.kind) + (w.rain > 0.02 ? ' · 下雨' : '') + '</span> 走线积水 <b>' + pc(num(w.Wl, 0)) + '</b><span class="sub"> · 线外 ' + pc(num(w.W, 0)) + '</span>';
    h += '　现在弯速最快 ' + tyreChip(best) + (best !== p.tyre && !p.pit && !p.pitReq ? '<span class="sub">（你是 ' + tyreChip(p.tyre) + '）</span>' : '');
    if (fc.length) h += (wall ? '<br>' : '　') + '<span class="sub">预报</span> ' + fc.map(f => '<span class="sub">' + f.lap + ' 圈</span> ' + pc(f.Wl) + (f.rain > 0 ? '<b class="rn">雨</b>' : '')).join('　');
    return h;
  }
  /* 自己开：后直道（约 3 秒有空）与安全车期间出一块只写事实的看板：名次 / 圈、前后差距、轮胎与进站 */
  function boardHud(snap, p, now, run) {
    let on = false;
    if (snap.pilot !== 'driver' && snap.mode === 'race' && snap.standings && snap.phase === 'RUNNING' && !p.pit && !p.finished && !p.crash && snap.model === 'G1') {
      const z = boardZone(run.T, run.spec.track), s = num(p.s, 0); on = !!(snap.sc || (z && s >= z[0] && s <= z[1]));
    }
    show('board', on); if (!on) return;
    if (now - (hudRun.boardT || 0) < 250) return; hudRun.boardT = now;
    const L = snap.laps, lap = Math.min(L, Math.max(1, snap.lap)), rem = L - lap, ga = snap.gapAhead, gb = snap.gapBehind;
    setHtml('board', '<b>第 ' + p.pos + '</b> / ' + snap.standings.length + ' 名　圈 ' + lap + ' / ' + L + '<span class="sub">' + (rem > 0 ? '　这圈之后还有 ' + rem + ' 圈' : '　最后一圈') + '</span>' +
      '<br>' + (ga ? '前 ' + UI.esc(ga.name) + ' <b class="better">' + gapS(ga) + '</b>' : '前方无车') + '　' + (gb ? '后 ' + UI.esc(gb.name) + ' <b class="worse">' + gapS(gb) + '</b>' : '') +
      '<br>' + tyreFacts(snap, p, run, false) + (snap.weather ? '<br>' + wxFacts(snap, p, run, false) : ''));
  }
  /* 车手开：右侧维修墙。你不开车，有空看：车手与节奏、你的指令、轮胎事实、全场计时塔（差距 / 胎 / 进站次数）、车手无线电 */
  function wallHud(snap, p, now, run) {
    const on = snap.pilot === 'driver' && !!snap.agent && snap.mode === 'race' && !!snap.standings;
    show('wall', on); if (!on) return;
    if (now - (hudRun.wallT || 0) < 250) return; hudRun.wallT = now;
    const a = snap.agent, R = M2.DRIVER_RATINGS, L = snap.laps, lap = Math.min(L, Math.max(1, snap.lap));
    const lt = snap.lapTimes && snap.lapTimes.length ? snap.lapTimes[snap.lapTimes.length - 1].t : 33, vA = run.T.TOTAL / Math.max(20, lt);
    let h = '<h3>维修墙　圈 ' + lap + ' / ' + L + (snap.sc ? '　<span class="scb">安全车</span>' : '') + '</h3>';
    h += '<div><b class="ovr ' + rtCls(a.ovr) + '">' + a.ovr + '</b> <b>' + UI.esc(a.who) + '</b> <span class="sub">' + UI.esc(a.style) + '</span>　节奏 <span class="pace ' + a.pace + '">' + R.pace[a.pace].name + '</span>' + (p.q13Tyre ? '　胎温 <b>' + p.q13Tyre.tempC.toFixed(0) + '°C</b>' : snap.heat != null ? '　胎温 <span style="color:' + (snap.hot ? '#ff5a4a' : snap.heat >= M2.PUNCH13.heat.warn ? '#ffb347' : 'inherit') + '">' + Math.round(snap.heat * 100) + '%' + (snap.hot ? ' 过热' : '') + '</span>' : '') + '</div>';   // impl-13 P3 D2：胎温（punch13 才有）
    const wet = !!run.wet;
    h += '<div class="ord">' + (p.pit ? '维修区：换 ' + tyreChip(p.pit.to) : (p.pitReq ? '<b>指令：本圈进站 → ' + tyreChip(p.pitReq) + '</b>　' + kn('Digit0') + ' 取消' : '指令：' + kn('Digit1') + kn('Digit2') + kn('Digit3') + (wet ? kn('Digit4') + kn('Digit5') : '') + ' 本圈进站（软 中 硬' + (wet ? ' 半雨 全雨' : '') + '）')) +
      '<br>' + kn('ArrowUp') + kn('ArrowDown') + ' 节奏（' + R.pace_order.map(k => R.pace[k].name).join(' / ') + '）　' + kn('KeyC') + ' 自己接管</div>';
    // impl-9 缠斗：超车能量（E 现在就用）、死守（Q）、你的车手承受的压迫
    if (snap.battle && !p.en) { const oo = num(p.otOn, 0), BT = M2.BATTLE;
      h += '<div class="ord">' + (oo > 0 ? '<b class="otw">超车能量释放中 ' + oo.toFixed(1) + ' 秒</b>' : (p.otReady ? '<b class="otw">超车能量就绪</b>　' + kn('KeyE') + ' 现在就用（不按就由车手在直道上用）' : '<span class="sub">超车能量：过检测线时距前车 &lt; ' + BT.ot_gap_s + ' 秒，下一圈可用一次</span>')) +
        '<br>' + (num(snap.hold, 0) > 0 ? '<b>死守中 ' + Math.ceil(snap.hold) + ' 秒</b>' : kn('KeyQ') + ' 死守（' + BT.q_s + ' 秒内封内线、不让线）') + (num(p.press, 0) > 0.05 ? '　承受压迫 <b class="worse">' + pc(p.press) + '</b>' : '') + '</div>'; }
    // impl-11 电能博弈：你的电量 / 部署图 / 战术 / 冲刺槽 / 上次过线差距；经理层：前后车情报（电量、冲刺槽，公开）、无线电请示
    if (p.en) { const e = p.en, EN = M2.ENERGY, mg = snap.manager, cl = e.cr ? num(e.cr.left, 0) : 0, BT = M2.BATTLE;
      h += '<div class="ord">电量 <b' + (e.lock ? ' class="worse">没电（电推中断）' : '>' + pc(clamp01(num(e.pct, 0)))) + '</b>　部署 <b>' + (EN.map_names[e.map] || e.map) + '</b>' + (e.eff && e.eff !== e.map ? '<span class="sub">（现在 ' + (EN.map_names[e.eff] || e.eff) + '）</span>' : '') + '　战术 <b>' + (EN.tac_names[e.tac] || e.tac) + '</b>' +
        '<br>' + (e.cr && e.cr.on ? '<b class="otw">冲刺中 ' + cl.toFixed(1) + ' 秒</b>' : (cl > 0.05 ? '<b class="otw">冲刺槽 ' + cl.toFixed(1) + ' 秒</b>　' + ((run.q12 || run.q11) ? (q12SprintReady(run,snap) ? kn('KeyE')+' 就绪 · 点按释放' : '当前不可释放') : kn('KeyE')+' 现在就用') : '<span class="sub">冲刺槽空：过线时离前车 &lt; ' + EN.det_gap_s + ' 秒 → +' + EN.ot.s + ' 秒</span>')) +
        (e.lineGap != null && e.lineLap != null ? '<span class="sub">　第 ' + e.lineLap + ' 圈过线差 ' + num(e.lineGap, 0).toFixed(2) + ' 秒</span>' : '') +
        '<br>' + kn('ArrowLeft') + kn('ArrowRight') + ' 部署　' + kn('KeyF') + ' 战术　' + (num(snap.hold, 0) > 0 ? '<b>死守中 ' + Math.ceil(snap.hold) + ' 秒</b>' : (snap.battle || mg ? kn('KeyQ') + ' 死守（' + BT.q_s + ' 秒）' : '')) +
        (mg && num(mg.letBy, 0) > 0 ? '　<b>放他过 ' + Math.ceil(mg.letBy) + ' 秒</b>' : '') + (mg && mg.chase ? '　<b>跟住，准备反超</b>' : '') + (snap.battle && num(p.press, 0) > 0.05 ? '　承受压迫 <b class="worse">' + pc(p.press) + '</b>' : '') + '</div>';
      if (mg) {
        const it = (g, lab) => g ? lab + ' ' + UI.esc(g.name) + ' <b>' + num(g.dt, 0).toFixed(1) + ' 秒</b>　电 ' + (g.lock ? '<b class="worse">没电</b>' : (g.pct == null ? '—' : pc(clamp01(g.pct)))) + (num(g.ot, 0) > 0.05 ? '　<b class="otw">' + (g.on ? '冲刺中 ' : '冲刺槽 ') + num(g.ot, 0).toFixed(1) + '</b>' : '') : '';
        const iv = [it(mg.ahead, '前'), it(mg.behind, '后')].filter(Boolean);
        if (iv.length) h += '<div>' + iv.join('<br>') + '</div>';
        if (mg.radio) h += '<div class="ord rq"><b>' + UI.esc(a.who) + '：' + UI.esc(radioText(mg.radio.q)) + '</b><br>' + kn('KeyZ') + ' ' + UI.esc(mg.radio.z) + '　' + kn('KeyX') + ' ' + UI.esc(mg.radio.x) + '<span class="sub">　' + Math.ceil(num(mg.radio.left_s, 0)) + ' 秒不答 = ' + UI.esc(mg.radio.def === 'z' ? mg.radio.z : mg.radio.x) + '</span></div>';
        else h += '<div class="sub">无线电请示 ' + mg.radioN + ' / ' + mg.radioMax + (mg.radioOn ? '' : '（已关）') + '</div>';
      }
    }
    if (q8Hud.on()) h += '<div>' + q8Hud.facts(p, tyreChip) + '</div><button type="button" data-q8-details aria-expanded="' + q8Hud.state.expanded + '">胎况 / 保底详情 ' + (q8Hud.state.expanded ? '收起' : '展开') + '</button>';
    if (!q8Hud.on() || q8Hud.state.expanded) h += '<div>' + tyreFacts(snap, p, run, true) + '</div>';
    if ((!q8Hud.on() || q8Hud.state.expanded) && snap.pitGuard15 && snap.phase === 'RUNNING' && !p.finished) h += '<div class="ord"><button type="button" style="pointer-events:auto;cursor:pointer" data-pit-guard15>' + (snap.pitGuard15.exempt ? '恢复胎龄保底' : '强制豁免胎龄保底（违规仍罚时）') + '</button></div>';
    if (snap.weather) h += '<div>' + wxFacts(snap, p, run, true) + '</div>';
    h += '<table>' + snap.standings.map(r => { const c = snap.cars.find(x => x.id === r.id), me = c.isPlayer, d = (num(c.dist, 0) - num(p.dist, 0)) / vA;
      const st = c.finished ? '完赛' : (c.crash ? '<b class="worse">事故</b>' : (c.pit ? '进站' : ''));
      const extra = rule14Html(c, false, true);
      return '<tr' + (me ? ' class="me"' : '') + '><td>' + r.pos + '</td><td><span style="color:' + (me ? '#ffe14d' : c.color) + '">■</span> ' + UI.esc(me ? a.who : c.name) + (!me && c.nem ? ' <b class="nmw">宿敌</b>' : '') + (num(c.otOn, 0) > 0 ? ' <b class="otw">' + (c.en ? '冲刺' : '能量') + '</b>' : '') + '</td><td class="r">' + (me ? '—' : (d >= 0 ? '▲' : '▼') + Math.abs(d).toFixed(1)) + '</td><td>' + tyreChip(c.tyre) + ' ' + tyreRead(num(c.wear, 0)) + (extra ? '<br>' + extra : '') + '</td><td class="r">' + (c.pits ? '停 ' + c.pits : '') + '</td><td>' + st + '</td></tr>'; }).join('') + '</table>';
    const rd = hudRun.radio || [];
    if (rd.length) h += '<div class="radio">' + rd.map(t => '<div>' + UI.esc(a.who) + '：' + UI.esc(t) + '</div>').join('') + '</div>';
    setHtml('wall', h);
  }
  function hudOff() { show('wxBig', false); setHtml('hud', ''); setHtml('hudR', ''); setHtml('center', ''); setHtml('toast', ''); setHtml('info', ''); setHtml('delta', ''); setHtml('cinfo', ''); tone.setPulse(false); show('warn', false); show('dash', false);
    show('q8Alert', false); show('q8Panel', false); show('carHud', false); show('pop', false); show('board', false); show('wall', false); show('rdq', false); radarHud(null, null, null, false); lastRear = rearHud(null, null, null, false);
    if (hudRun) { hudRun.tyre = hudRun.tyrePh = hudRun.pits = hudRun.pitReq = hudRun.ntK = hudRun.ecK = hudRun.pcRes = hudRun.rplan = undefined; hudRun.aiPit = null; hudRun.near = null; hudRun.wallT = 0; hudRun.boardT = 0; hudRun.en = null; } }
  // 名牌：把车身上方的点投到画面（只用镜头姿态做换算）；互相重叠时把后面的往上挪
  const tagEls = [];
  function labels(snap, on) {
    const n = on && use3d ? snap.cars.length : 0, W = layoutInfo.canvas_css[0], Hh = layoutInfo.canvas_css[1], placed = [];
    while (tagEls.length < n) { const d = document.createElement('div'); d.className = 'tag'; $('labels').appendChild(d); tagEls.push({ el: d, txt: null, vis: null }); }
    const fs = parseFloat(stage.style.fontSize) || 16, bw = fs * 1.5, bh = fs * 0.95;
    // 名牌不画到 HUD 块上（小地图、左上信息、左下仪表、右下提示）：车在这些块后面时只隐藏名牌
    const sr = stage.getBoundingClientRect(), boxes = n ? ['mini', 'info', 'hud', 'dash', 'hudR', 'delta', 'cinfo', 'wall', 'board', 'dirTag', 'lensP', 'windHud'].map(id => { const e = $(id); if (!e || e.style.display === 'none' || !e.offsetWidth) return null; const b = e.getBoundingClientRect(); return [b.left - sr.left, b.top - sr.top, b.right - sr.left, b.bottom - sr.top]; }).filter(Boolean) : [];
    const lensP4 = !!(S.lens && snap.cars.some(c => c.ps || c.prof)), lensOn = S.lens && (snap.lines || lensP4), selfDrive = !(snap.pilot === 'driver' && snap.agent);
    // impl-8：前车 / 后车在 1.5 秒以内时，差距直接写在它的名牌上（绿 = 你在追它，红 = 它在追你）；正在守内线 / 让线的车标出来
    const ga = snap.gapAhead, gb = snap.gapBehind, near = g => g && g.dt != null && g.dt < 1.5, meName = snap.pilot === 'driver' && snap.agent ? snap.agent.who : '你';
    tagEls.forEach((t, i) => {
      const c = i < n ? snap.cars[i] : null; let vis = false;
      if (c) {
        const bc = M2.geomUtil.bodyToWorld(c.x, c.y, c.th, 0.5, 0), q = cam.project(bc[0], bc[1], c.isPlayer && cam.lowOn && cam.lowInfo ? Math.min(1.15, 0.6 * cam.lowInfo.h) : 1.15);   // impl-12 P4b：贴车时你的名牌别飘到地平线上
        vis = q.w > 0 && Math.abs(q.x) < 1.05 && Math.abs(q.y) < 1.05;
        if (vis) {
          let x = (q.x + 1) / 2 * W, y = (1 - q.y) / 2 * Hh;
          // impl-12：透视打开时名牌变长（线型 + 贴合度 + 湿滑），按上一帧的实际宽度判断左右重叠；透视关时半宽 = bw / 2，与旧规则（|dx| < bw）相同
          const hw = lensOn || l2View.wake_viz ? Math.max(bw / 2, (t.el.offsetWidth || 0) / 2) : bw / 2;
          for (let it = 0; it < 4; it++) { const hit = placed.find(pq => Math.abs(pq[0] - x) < pq[2] + hw && Math.abs(pq[1] - y) < bh); if (!hit) break; y = hit[1] - bh; }
          if (boxes.some(b => x > b[0] - bw / 2 && x < b[2] + bw / 2 && y > b[1] && y - bh < b[3])) vis = false;
          if (vis) placed.push([x, y, hw]);
          t.el.style.left = x.toFixed(1) + 'px'; t.el.style.top = y.toFixed(1) + 'px';
          let txt = UI.esc(c.isPlayer ? meName : c.name);
          if (!c.isPlayer) { if (near(ga) && ga.id === c.id) txt += '<span class="gp a">+' + ga.dt.toFixed(1) + '</span>'; else if (near(gb) && gb.id === c.id) txt += '<span class="gp b">−' + gb.dt.toFixed(1) + '</span>';
            if (c.def) txt += '<span class="fl">守</span>'; else if (c.yld) txt += '<span class="fl">让</span>'; if (!l2View.wake_viz && num(c.draft, 0) > 0.3 && c.id === (gb && gb.id)) txt += '<span class="fl">尾流</span>'; }
          else if (!l2View.wake_viz && num(c.draft, 0) > M2.DRAFT.count_threshold) txt += '<span class="fl">尾流</span>';
          if (l2View.wake_viz) { const wt = M2.windViz.wakeText(c); if (wt) txt += '<span class="fl wake" title="真实 draft 强度，不等于减阻百分比">' + wt + '</span>'; }
          // impl-9 缠斗：宿敌（红）、正在用超车能量（青）、被压垮刹晚冲大（橙）、你施加给它的压迫条（满了它会失误）
          if (snap.battle) {
            if (!c.isPlayer && c.nem) txt = '<span class="nm">宿敌</span>' + txt;
            if (num(c.otOn, 0) > 0 && !c.en) txt += '<span class="fl ot">能量</span>';
            if (c.errNow) txt += '<span class="fl er">冲大</span>';
            if (!c.isPlayer && c.pressBy === snap.cars[0].id && num(c.press, 0) > 0.05) txt += '<i class="pb"><b style="width:' + Math.round(clamp01(c.press) * 20) * 5 + '%"></b></i>';
          }
          // impl-11 电能博弈（v3：对手的电量与冲刺槽公开）：前后车 3 秒内时名牌上写电量（没电 = 红）和冲刺槽秒数；正在冲刺的车都标出来
          if (c.en) { const e = c.en, cl = e.cr ? num(e.cr.left, 0) : 0;
            if (e.cr && e.cr.on) txt += '<span class="fl ot">冲刺</span>';
            if (!c.isPlayer && ((ga && ga.id === c.id && ga.dt != null && ga.dt < 3) || (gb && gb.id === c.id && gb.dt != null && gb.dt < 3)))
              txt += '<span class="fl en' + (e.lock ? ' lo' : '') + '">' + (e.lock ? '没电' : '电' + Math.round(clamp01(num(e.pct, 0)) * 100) + '%') + '</span>' + (cl > 0.05 && !(e.cr && e.cr.on) ? '<span class="fl ot">冲' + cl.toFixed(0) + '</span>' : ''); }
          // impl-12 调试透视：车头小字 = 这一刻走哪条线、贴合度 w、脚下橡胶走线的湿滑（你自己开时没有线，只有湿滑）
          if (S.lens && snap.lines && c.ln) { const k = c.ln.k, sl = num(c.ln.sl, 0);
            txt += '<span class="ln ' + (k || 'lane') + '">' + (k ? (LN_NAME[k] || k) + ' ' + num(c.ln.w, 0).toFixed(2) : (c.isPlayer && selfDrive ? '你开' : '固定车道')) + (sl > 0.005 ? ' · 滑 ' + Math.round(sl * 100) + '%' : '') + '</span>'; }
          // impl-12 P2 攻防猜拳（透视里）：憋几弯 / 出手哪招、成功率、抽中没有、看错没有 / 前车的守法 / 失败冷却 / 放他过的咬住 / 输弯让出 · 打法
          if (S.lens && snap.lines && c.du) { const d = c.du, bits = [], me = c.isPlayer && selfDrive;
            const lk = num(M2.DUEL12 && M2.DUEL12.late_lock, 0);   // 晚刹没成 = 锁胎（sim.js _duStrike）
            const pbt = d.pb != null && Math.abs(d.pb) >= 0.005 ? '（速度 ' + (d.pb > 0 ? '+' : '−') + Math.round(Math.abs(d.pb) * 100) + '）' : '';   // 速度优势加成（百分点，sim.js _duStrike 的 pb）
            if (d.ph === 'strike') bits.push('出手：' + (LN_NAME[d.mv] || d.mv) + ' 成 ' + Math.round(num(d.p, 0) * 100) + '%' + pbt + (d.hit ? ' 中' : ' 未中') + (d.obs && d.act && d.obs !== d.act ? ' 看错' : '') + (d.mv === 'late' && d.hit === false && lk > 0 ? ' · 锁胎 +' + Math.round(lk * 100) + '%' : ''));
            else if (d.ph === 'cool') bits.push('冷却 ' + num(d.cool, 0).toFixed(1) + ' 秒');
            else if (d.press) bits.push('憋 ' + num(d.n, 0) + ' 弯');
            if (num(d.bite, 0) > 0) bits.push('咬住 ' + num(d.bite, 0).toFixed(1) + ' 秒');
            const o = d.vs != null ? snap.cars.find(x => x.id === d.vs) : null, od = o && o.du, mine = od && od.def && od.defVs === c.id;
            const oc = d.ph === 'strike' ? d.act : mine ? od.def : null;
            if (oc) bits.push('前车：' + (DU_DEF[oc] || oc) + (mine && od.defWhy === 'grudge' ? '（记仇）' : mine && od.defWhy === 'q' ? '（死守）' : ''));
            if (d.lose) bits.push('输弯 · 让出');
            if (bits.length) txt += '<span class="ln du' + (d.ph === 'strike' ? ' st' : d.lose ? ' lo' : d.ph === 'cool' ? ' cl' : '') + '">' + bits.join(' / ') + (me ? '' : ' · ' + (DU_STY[d.style] || d.style)) + '</span>'; }
          // impl-12 P4（透视里）：进站性格 · 看天 · 档案的缩写；请求进站时（或硬撑 / 防摇摆 / 底线拦着不进时）写原因
          if (lensP4 && !c.isPlayer && (c.ps || c.prof)) { const why = c.ps && c.psWhy && (c.pitReq || /^(hold_|flip_block|floor_guard)/.test(c.psWhy)) ? psWhyText(c, snap) : '';
            txt += '<span class="ln ps' + (c.pitReq ? ' rq' : '') + '">' + p4Abbr(c) + (why ? ' · ' + (c.pitReq ? '进站 ' : '') + why : '') + '</span>'; }
          if (t.txt !== txt) { t.el.innerHTML = txt; t.el.className = 'tag' + (c.isPlayer ? ' me' : ''); t.el.style.borderBottom = c.isPlayer ? '' : '0.18em solid ' + c.color; t.txt = txt; }
        }
      }
      if (t.vis !== vis) { t.el.style.display = vis ? 'block' : 'none'; t.vis = vis; }
    });
    zoneTags(snap, on);
  }
  /* impl-12 P4 进站原因（c.psWhy，见 sim.js _psDecide）→ 大白话。跟风 / 盯第二名的对象从这一场的 p4.covers 里取（只读，只是显示） */
  const PSW = { repair: '修车', early: '抢先：赌雨会扩开', early_win: '抢先：窗口一开就进', gamble: '赌徒：雨已经下到了', acc_early: '偏早：以为下圈有雨', acc_late: '偏晚：雨落下来才认', plan: '照工程师方案',
    hold_wait: '硬撑：新胎还不够快，不换', hold_win: '硬撑：拖到窗口最后一圈', flip_block: '防摇摆：刚换过，不换', floor_guard: '不换：想换的胎违反底线' };
  function psWhyText(c, snap) {
    let w = c.psWhy || ''; if (!w) return '';
    if (w === 'floor_wet') { const z = snap.weather && snap.weather.zones, thr = M2.WXZ12 ? M2.WXZ12.wet_thr : 0; return '底线：' + (z ? z.filter(q => num(q.Wl, 0) >= thr).length + ' 区' : '路') + '湿还穿干胎'; }
    if (w === 'floor_dry') return '底线：走线干了还穿全雨';
    let suf = ''; const m = /^(.+)_(floor|inter)$/.exec(w); if (m) { w = m[1]; suf = m[2] === 'inter' ? '（全场还干，先换半雨）' : '（改换合规的胎）'; }
    if (w === 'follow' || w === 'lead2') { const P = S.run && S.run.p4, cv = P ? P.covers.filter(x => x.car === c.id).pop() : null, nm = cv ? UI.esc(nameOf(snap, cv.by)) : '';
      return (w === 'follow' ? '跟风：盯身后的' + nm : '盯第二：' + nm + '进站了') + suf; }
    return (PSW[w] || UI.esc(w)) + suf;
  }
  /* impl-12 P3 雨分 3 区（透视里）：每个区的起点分界处路边一块小牌“N 区 湿 0.6 / 潮 0.1 / 干”，下着雨加“· 下雨”，走线比线外干得多时加走线积水；玩家所在区标出来 */
  const zEls = [];
  function zoneTags(snap, on) {
    const wz = snap && snap.weather && snap.weather.zones && snap.weather.zb ? snap.weather : null, T = S.run && S.run.T, go = !!(on && use3d && S.lens && wz && T && T.poseAt && M2.WXZ12);
    while (go && zEls.length < 3) { const d = document.createElement('div'); d.className = 'tag ztag'; $('labels').appendChild(d); zEls.push({ el: d, txt: null, vis: null }); }
    const W = layoutInfo.canvas_css[0], Hh = layoutInfo.canvas_css[1];
    zEls.forEach((t, z) => { let vis = false;
      if (go) { const s0 = z === 0 ? 0 : wz.zb[z - 1], q0 = T.poseAt(s0), lat = T.HW + 0.8, q = cam.project(q0.x - Math.sin(q0.th) * lat, q0.y + Math.cos(q0.th) * lat, 1.7);
        vis = q.w > 0 && Math.abs(q.x) < 1.05 && Math.abs(q.y) < 1.05;
        if (vis) { t.el.style.left = ((q.x + 1) / 2 * W).toFixed(1) + 'px'; t.el.style.top = ((1 - q.y) / 2 * Hh).toFixed(1) + 'px';
          const a = wz.zones[z], w = num(a.W, 0), wl = num(a.Wl, 0), wet = w >= M2.WXZ12.wet_thr;
          const txt = (z + 1) + ' 区 ' + (wet ? '湿 ' + w.toFixed(1) : w > 0.02 ? '潮 ' + w.toFixed(1) : '干') + (w - wl > 0.1 ? '（走线 ' + wl.toFixed(1) + '）' : '') + (num(a.rain, 0) > 0.02 ? ' · 下雨' : '') + (wz.pz === z ? ' · 你在这区' : '');
          if (t.txt !== txt) { t.el.textContent = txt; t.el.className = 'tag ztag' + (wet ? ' wet' : ''); t.txt = txt; } } }
      if (t.vis !== vis) { t.el.style.display = vis ? 'block' : 'none'; t.vis = vis; }
    });
  }
  function diagText(snap) {
    const p = snap.cars[0], info = use3d ? R3.info() : null, pf = perf();
    return [M2.VERSION, 'build ' + (M2.BUILD ? M2.BUILD.id : '?') + '  rules ' + M2.replay.rulesHash(), 'run ' + S.run.spec.run_id + '  ' + snap.mode + '/' + snap.track + '  ' + snap.config_id + '  model ' + snap.model + (snap.ai_level != null ? '  ai_level ' + snap.ai_level : ''),
      'phase ' + snap.phase + (snap.pauseReason ? '(' + snap.pauseReason + ')' : '') + '  k ' + snap.k + '  t ' + snap.t.toFixed(3),
      'H [' + snap.H.join(' ') + ']  r ' + snap.r + '  ' + snap.pedal, 'x ' + p.x.toFixed(3) + ' y ' + p.y.toFixed(3) + ' th ' + p.th.toFixed(3) + '  s ' + num(p.s, 0).toFixed(2) + ' lat ' + num(p.lat, 0).toFixed(2),
      'δ/δmax ' + (p.delta / p.dmax).toFixed(3) + '  v ' + p.v.toFixed(3) + '  out ' + p.out + '  ' + p.surface,
      'aLat ' + num(p.aLat, 0).toFixed(2) + ' aLon ' + num(p.aLon, 0).toFixed(2) + '  mu ' + num(p.mu, 0).toFixed(2) + '  gripUse ' + num(p.gripUse, 0).toFixed(2) + '  slip ' + num(p.slip, 0).toFixed(3) + '  draft ' + num(p.draft, 0).toFixed(2) + '  wear ' + num(p.wear, 0).toFixed(4) + '  contacts ' + p.contacts,
      'passes ' + snap.passes + '  next ' + snap.nextGate,
      'cam ' + cam.settings.mode + '/' + cam.settings.zoom + ' la ' + cam.settings.lookahead + '  dist ' + cam.dist.toFixed(1) + '  yaw ' + (cam.yaw * 180 / Math.PI).toFixed(1) + '°  pitch ' + cam.describe().pitch_deg.toFixed(0) + '°  fov ' + cam.fov.toFixed(1) + '°  dyn ' + cam.settings.dynamic + ' shake ' + cam.settings.shake + (ins && ins.on ? '  Δ ' + (ins.delta == null ? '—' : ins.delta.toFixed(2)) + ' ref ' + (ins.ref ? ins.ref.config_id : '—') : ''),
      'render ' + RENDERER + (info ? '  画质 ' + info.quality + '  calls ' + info.draw_calls + '  tris ' + info.triangles + '  shadow ' + info.shadow_map : '') + '  特效 ' + view.effects + '  hud ' + view.hud,
      'canvas ' + layoutInfo.canvas_px.join('×') + '  window ' + layoutInfo.window.join('×') + '  dpr ' + layoutInfo.dpr,
      'frames ' + frameStats.n + '  max gap ' + frameStats.max_gap_ms.toFixed(1) + ' ms  long ' + frameStats.long_frames + (pf ? '  gap med/p95 ' + pf.gap_median_ms.toFixed(1) + '/' + pf.gap_p95_ms.toFixed(1) + '  draw med/p95 ' + pf.draw_median_ms.toFixed(2) + '/' + pf.draw_p95_ms.toFixed(2) : '')].join('\n');
  }

  // ---------------- 帧时间统计（最近 600 帧；只在驾驶画面采样） ----------------
  const PF = { gap: [], draw: [] };
  const pfPush = (a, v) => { a.push(v); if (a.length > 600) a.shift(); };
  const pct = (a, q) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null; };
  function perf() { return PF.gap.length ? { n: PF.gap.length, gap_median_ms: pct(PF.gap, 0.5), gap_p95_ms: pct(PF.gap, 0.95), gap_max_ms: Math.max(...PF.gap), draw_median_ms: pct(PF.draw, 0.5), draw_p95_ms: pct(PF.draw, 0.95), draw_max_ms: Math.max(...PF.draw) } : null; }
  function perfReset() { PF.gap.length = 0; PF.draw.length = 0; }
  /* q18.0.frames（订单 0.1）：dtRing = 最近 600 帧的帧间隔（ms）；stepsPerFrame = 这一帧模拟推进了几个 tick；interpOn = 这一帧渲染是否插值。
   * 按 tick 归一：每满 120 个模拟 tick（= 1 秒模拟时间）结算一次，不按墙钟。只读 run.k / 玩家车圈数与 s，不写模拟。 */
  const q18fs = { dtRing: new Float64Array(600), head: 0, len: 0, w: null, windows: [], hist: {}, stepsPerFrame: 0, interpOn: false };
  function q18FrameReset() { q18fs.head = 0; q18fs.len = 0; q18fs.w = null; q18fs.windows = []; q18fs.hist = {}; q18fs.stepsPerFrame = 0; }
  function q18Frame(run, gap, steps) {
    const F = q18fs; F.dtRing[F.head] = gap; F.head = (F.head + 1) % 600; if (F.len < 600) F.len++; F.stepsPerFrame = steps;
    const w = F.w || (F.w = { k0: run.k - steps, n: 0, hist: {} });
    w.n++; w.hist[steps] = (w.hist[steps] || 0) + 1; F.hist[steps] = (F.hist[steps] || 0) + 1;
    if (run.k - w.k0 < 120) return;
    const n = Math.min(w.n, F.len), a = new Array(n); for (let i = 0; i < n; i++) a[i] = F.dtRing[(F.head - 1 - i + 1200) % 600];
    a.sort((x, y) => x - y); const q = p => +a[Math.min(n - 1, Math.floor(p * n))].toFixed(3), P0 = run.player();
    F.windows.push({ k: run.k, ticks: run.k - w.k0, frames: w.n, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: +a[n - 1].toFixed(3), steps_hist: w.hist, interp_on: F.interpOn, lap: run.lapOf(P0) || 0, s: +P0.s.toFixed(1) });
    if (F.windows.length > 1800) F.windows.shift();
    F.w = null;
  }
  function q18FramesOut() { return { every_ticks: 120, ring: 600, interp_on: q18fs.interpOn, steps_hist: Object.assign({}, q18fs.hist), windows: q18fs.windows.slice(), motion: q18MotionOut(S.run) }; }

  // ---------------- 帧循环 ----------------
  let lastWall = performance.now(), lastGapT = null;
  const bgCam = new M2.Camera({ mode: 'overview' });
  const BG = { cars: [], camEpoch: 0, passes: 0, phase: 'MENU', k: 0, t: 0 };
  const mini = $('mini'), miniCtx = mini.getContext('2d');
  // 开发对照用：?cam_yaw=…&cam_pitch=… 覆盖跟随镜头的朝向与俯角（只给截图对比；界面里没有这个选项，日志里的 describe() 会如实记录）
  if (qs.get('cam_yaw') != null) cam.yawFixed = +qs.get('cam_yaw') * Math.PI / 180;
  if (qs.get('cam_pitch') != null) cam.pitch = +qs.get('cam_pitch') * Math.PI / 180;
  /* impl-11：车库菜单多了三项（比赛性格 / 发车位 / 踏板与牵引）；天气不是晴天时，左栏标题还多一行天气说明、菜单多一项“发车用胎”，菜单底部与按键提示行会压到左下“当前的车”的三行外观说明上
     （impl10_browser_check 的 GAR10：1600×900 / 1280×720 / 1920×1080 下叠 34 / 37 / 30 px）。放不下时把外观说明收起、只留“当前的车 配置”一行；放得下就照旧显示。只改显示，不进模拟、不进日志。 */
  function fitCarTag() {
    const ct = $('carTag'), sub = ct.querySelector('.sub');
    if (!sub) { if (ct.classList.contains('compact')) ct.classList.remove('compact'); return; }
    const win = innerWidth + 'x' + innerHeight;
    if (ct._win !== win) { ct._win = win; ct._fullH = 0; ct.classList.remove('compact'); }   // 窗口大小变了字号也变：重新量一次展开时的高度
    const pl = $('pL'), mi = pl.querySelectorAll('.mi'), keys = pl.querySelector('.keys'), below = pl.querySelector('.below');
    let low = mi.length ? mi[mi.length - 1].getBoundingClientRect().bottom : 0;
    if (keys) low = Math.max(low, keys.getBoundingClientRect().bottom);
    if (below) low = Math.max(low, below.getBoundingClientRect().bottom);
    const compact = ct.classList.contains('compact'), r = ct.getBoundingClientRect();
    if (!compact || !ct._fullH) ct._fullH = r.height;
    const want = low > r.bottom - ct._fullH - 2;   // 展开时的上沿 = 底边（贴着窗口底部，不随展开变）− 展开高度
    if (want !== compact) ct.classList.toggle('compact', want);
  }
  const isGarage = () => S.screen === 'garage' || S.screen === 'tunnel';   // impl-9：风洞屏背后也是车库展示
  const menuTrack = () => M2.tracks[PICK12.length && S.screen === 'title' ? trackPick : isGarage() ? specFor(S.mode).track : raceTrack()] || M2.tracks[Object.keys(M2.tracks)[0]];
  /* 车库展示：当前（或预览中的）车停在这条道路的发车位上，镜头绕着它慢慢转。只是显示。 */
  const SHOW = { ndc: [-0.47, -0.56], dist: 11, pitch_deg: 26, turn_deg_s: 12 };
  function showroom(T, now) {
    const spec = specFor(S.mode), grid = M2.GRID[T.id] || {}, slot = spec.mode === 'race' && grid.player ? grid.player : [T.start_s, 0];
    const pv = previewCfg(), cfg = pv || cfgFor(), q = T.poseAt(slot[0]);
    const mk = (id, isPlayer, sl, color, config_id) => { const a = T.poseAt(sl[0]); return { id, isPlayer, color, config_id, x: a.x - Math.sin(a.th) * sl[1], y: a.y + Math.cos(a.th) * sl[1], th: a.th, delta: 0, v: 0, out: 0, pedal: 'coast' }; };
    const cars = [mk('P', true, slot, null, cfg.config_id)];
    if (spec.mode === 'race' && grid.ai) raceAI(spec.ai_ids).forEach((a, i) => { if (grid.ai[i]) cars.push(mk(a.id, false, grid.ai[i], a.color, M2.resolveParts(a.parts).config_id)); });
    const c = cars[0], bc = M2.geomUtil.bodyToWorld(c.x, c.y, c.th, 0.5, 0), yaw = q.th + (-35 + now / 1000 * SHOW.turn_deg_s) * Math.PI / 180, pitch = SHOW.pitch_deg * Math.PI / 180;
    const p0 = M2.cam3d.makePose('showroom', bc[0], bc[1], yaw, pitch, SHOW.dist), g = M2.cam3d.groundAt(p0, SHOW.ndc[0], SHOW.ndc[1]) || bc;
    const pose = M2.cam3d.makePose('showroom', 2 * bc[0] - g[0], 2 * bc[1] - g[1], yaw, pitch, SHOW.dist); pose.near = 0.3;
    return { pose, snap: { cars, camEpoch: 0, passes: 0, phase: 'MENU', k: 0, t: 0 }, preview: !!pv, config_id: cfg.config_id, model: cfg.model };
  }
  function paint(c, T, snap, o) {
    if (Q18F['q18.1.single'] && q18Paints > 0) throw new Error('q18.1.single: multiple scene renders in one rAF');
    q18Paints++;
    if (use3d) { R3.draw(c, T, snap, o); return; }
    ctx.setTransform(canvas2d.width / CC.logical_w, 0, 0, canvas2d.height / CC.logical_h, 0, 0);
    M2.render2d.draw(ctx, c, T, snap, { diag: o.diag, wake_viz: o.wake_viz === true, staticLayer: Q18F['q18.1.static2d'] });
  }
  /* impl-9 走线辅助（只是显示）：只在你自己开、三维画面、G1 车、不在维修区 / 事故 / 冲线后时画。
   * 每秒按你的车的参数、当前磨损和积水重算一次速度剖面（几何按赛道缓存），颜色按你此刻的车速：绿 = 还能加速，黄 = 到线速了，红 = 该刹车了。 */
  function rlFor(run, snap, now) {
    const p = snap.cars[0];
    if (!S.rlOn || !use3d || !M2.raceline || snap.model !== 'G1' || (snap.pilot === 'driver' && snap.agent) || S.diag || snap.mode === 'diag' || p.pit || p.crash || p.finished) return null;
    const key = run.spec.run_id;
    if (!rlCache || rlCache.key !== key || now - rlCache.at > 1000) {
      const P0 = run.cars && run.cars[0], t0 = performance.now();
      let L = rlCache && rlCache.key === key ? rlCache.L : null;
      try { if (P0 && P0.P) L = M2.raceline.forCar(run.T, P0.P, num(P0.wear, 0), P0.wx || null); } catch (e) { L = null; }
      rlCache = { key, at: now, L, ms: performance.now() - t0, n: (rlCache && rlCache.key === key ? rlCache.n : 0) + 1 };
    }
    return rlCache.L ? { L: rlCache.L, sNow: num(p.s, 0), vNow: num(p.v, 0) } : null;
  }
  // ---------------- impl-12 调试透视（F4；只是显示，不改变任何车怎么开；滑块例外：它发界面动作 tune，记进日志、回放重现） ----------------
  const LN_NAME = { fast: '快线', def: '守线', rain: '雨线', late: '晚刹', cut: '回切', wide: '外线绕', yld: '让出', zb: '雨区分界' };
  const LN_CSS = { fast: '#ffffff', def: '#3b82ff', rain: '#22d3ee', late: '#ff3b30', cut: '#ff9f0a', wide: '#b05cff', yld: '#9aa3ad', zb: '#ffd21a' };
  const DU_DEF = { in: '守内线', fast: '照走快线' }, DU_STY = { atk: '进攻', std: '标准', save: '保胎' };   // impl-12 P2
  function lensToggle() { S.lens = !S.lens; sev('lens', { on: S.lens }); }
  /* 彩线：每辆走线的车前方约 2 秒（至少 12 单位）它要走的线（M2.lines.pathOf：基线 / 守线 + 它此刻的横向偏移）；进站、事故、冲线后不画 */
  function lensFor(run) {
    if (!S.lens || !use3d || !((run.lines && M2.lines) || (run.wxz && run.wxPlan && run.wxPlan.zn))) return null;
    const paths = [];
    if (run.lines && M2.lines) for (const c of run.cars) { if (c.pit || c.crash || c.finished) continue; const p = M2.lines.pathOf(run, c, Math.max(12, 2 * c.v), 1); if (p) paths.push(p); }
    // P3 雨分 3 区：3 条分界横穿路面（黄，从路中间往两边变淡）
    if (run.wxz && run.wxPlan && run.wxPlan.zn) for (const s0 of [0].concat(run.wxPlan.zn.b)) { const q = run.T.poseAt(s0), sn = Math.sin(q.th), cs = Math.cos(q.th);
      for (const sg of [-1, 1]) { const pts = []; for (let i = 0; i <= 6; i++) { const l = sg * run.T.HW * i / 6; pts.push([q.x - sn * l, q.y + cs * l]); } paths.push({ kind: 'zb', pts }); } }
    return { paths };
  }
  /* 面板：图例、各线车数、换线次数、滑块（M2.TUNE12 里属于已开模块的键）。拖动时只改数字，松手才发 tune（一次一条记录） */
  let lensKey = null;
  function lensPanel(run, snap, live) {
    const el = $('lensP'), on = !!(live && S.lens && run && snap);
    show('lensP', on); if (!on) return;
    const tu = run.tune || null, key = run.spec.run_id + '|' + (tu ? Object.keys(tu).join(',') : '-') + (cam.lowOn ? '|v:' + cam.view : '');
    if (key !== lensKey) {
      lensKey = key;
      const T12 = M2.TUNE_ALL || M2.TUNE12 || {}, ks = tu ? Object.keys(tu).filter(k => T12[k]) : [];
      const sl = ks.map(k => { const d = T12[k]; return '<label>' + UI.esc(d.name) + ' <b data-v="' + k + '">' + (+tu[k]).toFixed(2) + d.fmt + '</b><input type="range" data-k="' + k + '" min="' + d.min + '" max="' + d.max + '" step="' + d.step + '" value="' + tu[k] + '"></label>'; }).join('');
      el.innerHTML = '<div class="lh">调试透视 <span class="sub">按 F4 关闭</span></div>' +
        '<div class="lg">' + (snap.lines ? ['fast', 'def', 'rain'] : []).concat(snap.duel ? ['late', 'cut', 'wide', 'yld'] : []).concat(snap.weather && snap.weather.zones ? ['zb'] : []).map(k => '<span><i style="background:' + LN_CSS[k] + '"></i>' + LN_NAME[k] + '</span>').join('') + '</div>' +
        '<div class="lc" id="lensC"></div>' +
        (ks.length ? sl + '<div class="sub">滑块松手才生效；改动记进日志，回放时重现。' + (ks.some(k => k.indexOf('wz_') === 0) ? '雨区的滑块松手后从开赛重算各区天气。' : '') + '</div>' : '<div class="sub">本场三条线关着（同 impl-11）：没有可调的参数。</div>') + (cam.lowOn ? vPanelHtml() : '');
      shown.lensC = null; shown.lensV = null;
    }
    const n = { fast: 0, def: 0, rain: 0, lane: 0 }; let me = null;
    for (const c of snap.cars) { if (!c.ln) continue; if (c.ln.k) n[c.ln.k] = (n[c.ln.k] || 0) + 1; else if (!c.isPlayer) n.lane++; if (c.isPlayer) me = c.ln; }
    setHtml('lensC', (snap.lines ? '快线 ' + n.fast + '　守线 ' + n.def + '　雨线 ' + n.rain + (n.lane ? '　固定车道 ' + n.lane : '') + '<br>本场换线 ' + num(snap.lines.sw, 0) + ' 次' + (me && num(me.sl, 0) > 0.005 ? '　你脚下湿滑 ' + Math.round(me.sl * 100) + '%' : '') +
      (snap.duel ? '<br>攻防：本场出手 ' + num(snap.duel.n, 0) + ' 次，超过去 ' + num(snap.duel.pass, 0) + ' 次' + (num(M2.DUEL12 && M2.DUEL12.late_lock, 0) > 0 ? '<br>晚刹没抽中 = 锁胎，多磨 ' + Math.round(M2.DUEL12.late_lock * 100) + '%' : '') : '') : '') + zoneLine(snap) + p4Line(run, snap) + t13Line(run, snap) + rules14Line(snap) + wx13Line(run, snap) + fb13Line(run) + fairLine(run));
    if (cam.lowOn) setHtml('lensV', vInfoText());   // impl-12 P4b
    if (tu) for (const r of el.querySelectorAll('input[type=range][data-k]')) { if (r._drag) continue; const k = r.dataset.k; if (+r.value !== tu[k]) { r.value = tu[k]; const b = el.querySelector('b[data-v="' + k + '"]'); if (b) b.textContent = (+tu[k]).toFixed(2) + M2.TUNE_ALL[k].fmt; } }
  }
  function rules14Line(snap) {
    return snap.cars.filter(c => c.age14 || c.axle7).map(c => '<br>' + UI.esc(c.isPlayer ? '你' : c.name) + '：' + rule14Html(c, true)).join('');
  }
  /* impl-12 P4：透视面板里进站性格的分布、跟进 / 底线 / 防摇摆的次数、维修位让行（都关着时为空；只读这一场的记录） */
  function p4Line(run, snap) {
    let t = '';
    if (run.p4 && M2.PIT4) { const P = run.p4; t += '<br>进站性格：' + M2.PIT4.kinds.map(k => P4N(k) + ' ' + snap.cars.filter(c => c.ps === k).length).join(' · ') +
      '<br>跟进 ' + P.covers.filter(x => x.used).length + ' 次 · 底线强制 ' + P.floors.length + ' 次 · 防摇摆拦下 ' + P.flips.length + ' 次'; }
    if (run.box) t += '<br>维修位：出站让行 ' + num(run.box.waits, 0) + ' 次（' + num(run.box.waitS, 0).toFixed(1) + ' 秒）';
    return t;
  }
  /* impl-13 P1：透视面板里的轮胎与必须进站状态（只读快照；两个开关都关着时为空） */
  function t13Line(run, snap) {
    const p = snap.cars.find(c => c.isPlayer); if (!p || !(run.tyre13 || run.pitMand)) return '';
    const T = M2.TYRE_CUR, wear = num(p.wear, 0), f = num(p.tyreF, M2.tyreFactor(wear)), wpl = num(p.wearPerLap, 0);
    let t = '<br>轮胎（' + (run.tyre13 ? '12 圈新调' : 'impl-12') + '）：' + tyreRead(wear) + ' · 抓地 ' + pc(f) + '（磨到底 ' + pc(M2.tyreFactor(1)) + '）' + (wpl > 0 ? ' · 每圈消耗 ' + Math.round(wpl * 100) + ' 个百分点' : '');
    if (wear < T.cliff_at && wpl > 0) t += ' · 约 ' + ((T.cliff_at - wear) / wpl).toFixed(1) + ' 圈后衰退';
    if (snap.mand) t += '<br>必须进站：' + (snap.mand.done ? '已进站' : '还没进站，不进站罚 ' + snap.mand.pen_s + ' 秒') + (snap.floorWarn === 'mand' ? '（车下标签在闪）' : '');
    return t;
  }
  /* impl-13 P2：透视面板里的雨钟与雨前预警状态（只读快照；两个开关都关着时为空） */
  function wx13Line(run, snap) {
    if (!run.wxRamp && !snap.wxt) return '';
    const p = snap.cars.find(c => c.isPlayer), w = snap.weather, X = M2.WX13; let t = '';
    if (run.wxRamp && p && w) { const wet = p.tyre === 'I' ? 1 : 0, wl = num(p.wloc, 0);
      t += '<br>雨钟：你脚下积水 ' + pc(wl) + (p.tyre === 'W' ? '（全雨胎，不画）' : ' ÷ ' + pc(X.sw[wet]) + ' = ' + pc(clamp01(wl / X.sw[wet])) + '（满 = 该换' + (wet ? '全雨' : '半雨') + '）') + ' · 此刻雨量 ' + num(w.rain, 0).toFixed(2); }
    if (snap.wxt) { const x = snap.wxt, b = x.big;
      t += '<br>雨前预警：' + (x.armed ? '布防中' : '已撤防（雨在下 / 路面还湿）') + ' · ' + (x.warned ? '已提示' : '未提示') + ' · 提前 ' + num(x.tune && x.tune.wx_warn_laps, 0) + ' 圈起' + (w && w.v2 ? ' · 概率门槛 ' + pc(num(x.tune && x.tune.wx_warn_p, 0)) : '') + (b ? ' · 最近一条 #' + b.n + '「' + UI.esc(b.text) + '」' : ''); }
    return t;
  }
  /* impl-13 P4：透视面板里的明确反馈（指令账 + 估算与影子对照的实测；没开 fb13 时为空） */
  function fb13Line(run) {
    const s = run.fbst; if (!s) return '';
    const sg = x => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(2), PN = k => (M2.PUNCH13 && M2.PUNCH13.pace[k] ? M2.PUNCH13.pace[k].name : k), sd = fbSh && fbSh.run === run ? fbSh : null, ctl = sd && sd.ctl;
    let t = '<br>明确反馈：指令 ' + s.cmds.length + ' 条 · 弹字最短间隔 ' + num(run.tune && run.tune.fb_gap, 0).toFixed(1) + ' 秒';
    const c = s.cmds[s.cmds.length - 1]; if (c) t += '<br>最近一条：第 ' + c.lap + ' 圈 ' + PN(c.prev) + '→' + PN(c.pace) + '，估每圈 ' + sg(c.est) + ' 秒（' + (c.near ? '前后 ' + M2.FB13.near_dt + ' 秒内有车' : '前后没人') + '）';
    if (!ctl) return t + '<br>影子：没有开（同一场不按键的对照没有跑）';
    const gh = S.fbGhost ? (ctl.trace ? '影子车：开 · 位置记录 ' + Math.floor(ctl.trace.length / 4) + ' 组（每 0.1 秒一组）' : '影子车：开，但位置记录还没到') : '影子车：关（车库“影子车”）';
    t += '<br>影子（同一场你一个键都不按）：' + (ctl.res ? '算完' : '计算中，已算 ' + ctl.laps.length + ' 圈') + ' · ' + (ctl.mode === 'worker' ? '后台线程' : '主线程切片') + (ctl.ready_ms != null ? ' · 用了 ' + (ctl.ready_ms / 1000).toFixed(1) + ' 秒' : '') + (ctl.err ? ' · 出错 ' + UI.esc(String(ctl.err)) : '') + '<br>' + gh;
    const n = Math.min(s.laps.length, ctl.laps.length);
    if (n) { const a = s.laps[n - 1], b = ctl.laps[n - 1]; t += '<br>最近过线（第 ' + a.lap + ' 圈）：你比影子 ' + (b.at - a.at >= 0 ? '快 ' : '慢 ') + Math.abs(b.at - a.at).toFixed(2) + ' 秒 · 名次 你 ' + a.pos + ' / 影子 ' + b.pos;
      for (const x of s.laps.slice(0, n).filter(q => q.ns > 1).slice(-3)) { const cm = s.cmds.find(q => q.lap === x.lap && q.pace !== 'std'), y = ctl.laps[x.lap - 1]; t += '<br>　第 ' + x.lap + ' 圈 ' + PN(cm ? cm.pace : x.pace) + (cm ? '：估 ' + sg(cm.est) + '　' : '：') + '圈时比影子快 ' + sg(y.t - x.t) + ' 秒（影子在同一圈没调节奏，但被车挡的情况不同，单圈会有 ±1 秒的误差）'; } }
    return t;
  }
  /* impl-13 P4：透视面板里的公平骰子抽签记录（只在公平骰子开时有）：每次抽签的键 = (种子, 哪一种, 谁, 和谁, 哪一圈哪个弯, 同键第几次, 槽)，同一个键永远抽到同一个数，所以你的指令不会改写别人的运气 */
  function fairLine(run) {
    const L = run.fairLog; if (!L) return '';
    const KN = { 1: '守方选线', 2: '出手', 3: '电管失误', 4: '压迫失误', 5: '本圈失误' }, me = run.player(), nm = i => { const c = run.cars[i]; return c ? (c === me ? '你' : c.name) : '—'; };
    const desc = e => { const lap = e.k === 3 || e.k === 5 ? e.n : e.n >> 8, arc = e.k === 3 || e.k === 5 ? '' : ' 弯 ' + (e.n & 255), who = e.k === 3 ? '' : e.k === 5 ? nm(e.a) : nm(e.a) + (e.k === 1 ? ' 守 ' : e.k === 2 ? ' 打 ' : ' 被压 ') + nm(e.b), nth = e.k === 3 || e.k === 5 ? '' : ' · 第 ' + ((e.s >> 2) + 1) + ' 次';
      return KN[e.k] + (who ? ' · ' + who : '') + ' · 第 ' + lap + ' 圈' + arc + nth + ' → ' + e.u.toFixed(3); };
    return '<br>公平骰子：共抽 ' + L.n + ' 次（' + Object.keys(L.kinds).map(k => KN[k] + ' ' + L.kinds[k]).join(' · ') + '）' + L.last.slice(-5).reverse().map(e => '<br>　' + desc(e)).join('');
  }
  /* P3：透视面板里的一行雨区状态（没有分区时为空） */
  function zoneLine(snap) {
    const wz = snap.weather && snap.weather.zones ? snap.weather : null; if (!wz || !M2.WXZ12) return '';
    const thr = M2.WXZ12.wet_thr, nw = wz.zones.filter(q => num(q.W, 0) >= thr).length;
    return (snap.lines ? '<br>' : '') + '雨分 3 区：' + wz.zones.map((q, z) => (z + 1) + ' 区 ' + (num(q.W, 0) >= thr ? '湿 ' : '') + num(q.W, 0).toFixed(2) + (num(q.rain, 0) > 0.02 ? ' 下雨' : '')).join('　') +
      '<br>湿 ' + nw + ' 个区（湿 = 积水 ≥ ' + thr + '）· 你在 ' + (num(wz.pz, 0) + 1) + ' 区 · 本场雨会下到 ' + num(wz.zn, 3) + ' 个区' +
      (Array.isArray(wz.zc) ? '<br>预报此刻以为：扩到 1 个区 ' + Math.round(num(wz.zc[0], 0) * 100) + '% · 2 个区 ' + Math.round(num(wz.zc[1], 0) * 100) + '% · 3 个区 ' + Math.round(num(wz.zc[2], 0) * 100) + '%' : '');
  }
  $('lensP').addEventListener('input', e => { const r = e.target; if (!r || !r.dataset || !r.dataset.k) return; r._drag = true; const b = $('lensP').querySelector('b[data-v="' + r.dataset.k + '"]'); if (b) b.textContent = (+r.value).toFixed(2) + M2.TUNE_ALL[r.dataset.k].fmt; });
  $('lensP').addEventListener('change', e => { const r = e.target; if (!r || !r.dataset || !r.dataset.k) return; r._drag = false;
    if (S.run && !S.run.end && S.run.tune) S.run.handle({ kind: 'ui', action: 'tune', value: { key: r.dataset.k, v: +r.value }, seq: seq++ });
    sev('tune', { key: r.dataset.k, v: +r.value }); r.blur(); });
  /* impl-12 P4b 透视面板的镜头部分（只在低机位时出现）：数字 + 6 个滑块（只改画面，松手生效，记进日志：界面动作 camera） */
  const VT_NAME = { h: ['镜头离地高度', ' 单位'], back: ['镜头距离（车后）', ' 单位'], fov: ['基础视场角', '°'], widen: ['最大加宽', '°'], yaw_tau: ['朝向跟随（越小越紧）', ' 秒'], step: ['标杆间距', ' 单位'] };
  function vPanelHtml() {
    const q = cam.vq(), R = C3.views.tune;
    return '<div class="lh" style="margin-top:0.4em">镜头 · ' + UI.esc(C3.views.names[cam.view]) + ' <span class="sub">按 V 换档</span></div><div class="lc" id="lensV"></div>' +
      Object.keys(VT_NAME).map(k => '<label>' + VT_NAME[k][0] + ' <b data-vv="' + k + '">' + (+q[k]).toFixed(2) + VT_NAME[k][1] + '</b><input type="range" data-vk="' + k + '" min="' + R[k][0] + '" max="' + R[k][1] + '" step="' + R[k][2] + '" value="' + q[k] + '"></label>').join('') +
      '<div class="sub">镜头滑块只改画面，松手生效，记进日志；每档各记一份。</div>';
  }
  function vInfoText() {
    const I = cam.lowInfo; if (!I) return '';
    return '离地 ' + I.h.toFixed(2) + ' · 车后 ' + I.back.toFixed(1) + ' · 视场角 ' + I.fov.toFixed(1) + '°' +
      '<br>车速 ' + I.v.toFixed(1) + ' → 每秒 ' + I.vph.toFixed(1) + ' 个视高 · 每秒掠过 ' + I.poles_s.toFixed(1) + ' 根标杆（每侧）' +
      '<br>前方：看得到地平线，雾前约 ' + I.ahead_u.toFixed(0) + ' 单位' + (I.ahead_s != null ? ' ≈ ' + I.ahead_s.toFixed(1) + ' 秒' : '') + (I.guard ? '<br>朝向：车头偏离赛道 > ' + C3.views.yaw_guard_deg + '°，改跟赛道走向' : '');
  }
  const vWedge = () => { const P = cam.pose; return { x: P.px, y: P.py, yaw: P.yaw, half: Math.atan(Math.tan(P.fov_v_deg * Math.PI / 360) * P.aspect), len: 60 }; };
  $('lensP').addEventListener('input', e => { const r = e.target; if (!r || !r.dataset || !r.dataset.vk) return; r._drag = true; const b = $('lensP').querySelector('b[data-vv="' + r.dataset.vk + '"]'); if (b) b.textContent = (+r.value).toFixed(2) + VT_NAME[r.dataset.vk][1]; });
  $('lensP').addEventListener('change', e => { const r = e.target; if (!r || !r.dataset || !r.dataset.vk) return; r._drag = false; if (cam.setTune(r.dataset.vk, +r.value)) viewLog('tune_' + r.dataset.vk); r.blur(); });
  function advanceQ16(run,target,now){
    const current=run.q11&&run.q11.window,shown=M2.q14UI&&M2.q14UI.snapshot();
    if(current&&run.t>=current.openT&&run.t<current.closeT&&(!shown||!shown.timing||shown.timing.id!==current.id)){M2.q14Clock.observe(run,now);return;}
    const presentation=M2.q14Clock.snapshot().presentation;
    if(presentation&&presentation.pending)return;
    const limit=run.gridFloor(target),before=current&&current.id;
    const warning=run.q11&&run.q11.q16&&run.q11.q16.warning&&run.q11.q16.warning.id;
    // Never consume a newly opened window or warning within an invisible catch-up batch.
    for(let n=0;n<2400&&run.t+H*.5<limit&&ACTIVE[run.phase]&&!run.end;n++){
      run.advanceTo(run.gridFloor(run.t+H*1.01));
      const q=run.q11,wi=q&&q.window&&q.window.id,wa=q&&q.q16&&q.q16.warning&&q.q16.warning.id;
      if(wi!=null&&wi!==before||wa!=null&&wa!==warning){M2.q14Clock.observe(run,now);break;}
    }
  }
  /* DIAG-04：任何一帧抛错都不再让 requestAnimationFrame 链断掉（以前一旦抛错画面就永久定格、之后什么都不响应）；错误上红框。 */
  function frame(stamp) {
    try { frame0(stamp); } catch (e) { diagReport('frame', e); }
    requestAnimationFrame(frame);
  }
  function frame0(stamp) {
    q18Paints = 0;
    const now = performance.now(), dtWall = (now - lastWall) / 1000; lastWall = now;
    const frameTime = Q18F['q18.1.rafClock'] && Number.isFinite(stamp) ? stamp : now;
    if (DIAG_FAULT === 'frame' && S.screen === 'drive' && S.run && diagNearLine(S.run) && !S.run._diagFrameFault) { S.run._diagFrameFault = true; throw new Error('diag_fault=frame：模拟压线瞬间渲染帧抛错一次（故障注入，仅地址栏 ?diag_fault=frame）'); }
    if (S.screen === 'tunnel') M2.tunnelUI.step(now);
    const run = S.run;
    if (S.screen === 'drive' && run && !run.end) {
      const q18k0 = Q18F['q18.1.clamp'] ? q18MotionOf(run).frameK : run.k, q18gap = lastFrame !== null ? now - lastFrame : null;
      if (lastFrame !== null) { const gap = now - lastFrame; frameStats.n++; frameStats.max_gap_ms = Math.max(frameStats.max_gap_ms, gap); if (gap > 50) frameStats.gaps_over_50ms++; }
      if (!Q18F['q18.1.clamp'] && run.spec.q16!==true && lastFrame !== null && ACTIVE[run.phase] && now - lastFrame > M2.TIME.long_frame_ms) { feed({ kind: 'long_frame', raw_ts: now, t_req: null, gap_ms: now - lastFrame }); gapDetectWall = now; frameStats.long_frames++; render(); }
      else if (ACTIVE[run.phase]) { const targetSimTime = run.spec.q14 === true && M2.q14Clock ? M2.q14Clock.target(run, frameTime) : (frameTime - off) / 1000; if(Q18F['q18.1.clamp']||Q18F['q18.1.interp'])q18Advance(run,targetSimTime,now);else if(run.spec.q16===true)advanceQ16(run,targetSimTime,now);else run.advanceTo(run.gridFloor(targetSimTime)); if (run.spec.q14 === true && M2.q14Clock) M2.q14Clock.observe(run, frameTime); checkRunEnd(); }
      if (Q18F['q18.0.frames'] && q18gap !== null && S.run === run && ACTIVE[run.phase]) q18Frame(run, q18gap, run.k - q18k0);
      lastFrame = now;
    }
    const driving = S.screen === 'drive' && S.run;
    let tag = '';
    if (S.run && (driving || S.screen === 'result')) {   // 结果页保留最后一帧的场景与镜头（不跳镜头）
      const r2 = S.run;
      if(r2.spec.q16===true)M2.q14Clock.observe(r2,frameTime);
      const snap = r2.snapshot(), paused = snap.phase === 'PAUSED', t0 = performance.now();
      if (r2.q11 && r2.q11.r7 && M2.q18R7) snap.r7 = M2.q18R7.snapshot(r2);   // Q18 R7 只读快照（缺省没有）
      if (M2.q14Visual) M2.q14Visual.prepare(r2, snap, now, { live: !!driving && !paused, tone, view, use3d });
      const motion = q18MotionOf(r2), visual = Q18F['q18.1.interp'] && driving && !paused ? M2.q18Frame.interpolate(snap, motion.prev, motion.alpha) : snap;
      q18fs.interpOn = visual !== snap;
      cam.ersKey = !!(r2.Hs && r2.Hs.ShiftLeft); cam.update(visual, r2.T, dtWall, r2.spec.run_id);   // impl-12 P4b：电推键按住（只用于电推脉冲的触发）
      const live0 = driving && !paused;
      if (M2.r13Cmp && r2.spec.q18_cmp13 === 'on' && Q18F['q18.s1.cmp']) M2.r13Cmp.frame(r2, snap, { live: !!live0, ghost: Q18F['q18.0.ghost'], ghostSlice: Q18F['q18.1.ghostSlice'] });   // R13 可比层（只读快照；纯表现；q18.s1.cmp 开关）
      const ghost13 = M2.r13Cmp && r2.spec.q18_cmp13 === 'on' && Q18F['q18.s1.cmp'] && live0 && Q18F['q18.0.ghost'] ? M2.r13Cmp.ghostPose(r2, snap) : null;
      const ghost = !Q18F['q18.0.ghost'] ? null : ghost13 || (live0 && view.ghost && ins && ins.on && snap.mode === 'practice' && snap.phase === 'RUNNING' ? ins.ghost(snap.curLapT) : null) || (live0 ? fbGhostPose(r2, snap) : null);   // impl-13：影子车（缺省关，null 与上一版相同）
      if (!r2.spec.q15 && M2.q12Feedback) M2.q12Feedback.tick(r2, snap, now, { live: !!live0, cam, tone, view, use3d });
      if (M2.q14UI) M2.q14UI.tick(r2, snap, now, { live: !!live0, cam, tone, view, use3d, sprintReady: q12SprintReady(r2, snap), keys: Object.fromEntries(Object.keys(S.binds).map(k => [k, codeName(S.binds[k])])) });
      if (M2.r7Juice && M2.r7Juice.frame && snap.r7) M2.r7Juice.frame(snap, dtWall, now, { live: !!live0, tone, cam, use3d });   // Q18 R7 表现层（只读快照）
      const critical=!!(live0&&r2.spec.q16===true&&(r2.q11&&r2.q11.q16&&r2.q11.q16.warning||r2.q11&&r2.q11.window));
      const lens = live0&&!critical ? lensFor(r2) : null;   // impl-12（缺省关：opts 里没有 lens，与 impl-11 相同）
      paint(cam, r2.T, visual, Object.assign({ critical, diag: S.diag, fx: view.effects, ghost, dtWall, runKey: r2.spec.run_id, raceline: live0&&!critical ? rlFor(r2, snap, now) : null }, l2View.wake_viz ? { wake_viz: true } : {}, lens ? { lens } : {}, cam.lowOn && use3d && !critical ? { low: { step: cam.vq().step, fade: (b => [0.5 * b, 1.6 * b])(cam.lowInfo ? cam.lowInfo.back : cam.vq().back) } } : {}));   // impl-12 P4b（策略视角时不加 low：与 impl-11 相同）
      // 暗角：随 车速 / 自身极速 加深（只在风格化特效 + 动感镜头时）
      { const p0 = snap.cars[0], vt = playerTop(r2), vf = vt ? p0.v / vt : 0;
        setSty('vig', 'opacity', (live0 && use3d && view.effects === 'style' && cam.settings.dynamic && cam.settings.mode !== 'overview' ? 0.85 * clamp01((vf - 0.5) / 0.5) : 0).toFixed(2)); }
      if (driving && !paused) { if (lastGapT != null) { pfPush(PF.gap, now - lastGapT); pfPush(PF.draw, performance.now() - t0); } lastGapT = now; } else lastGapT = null;
      const live = driving && !paused;
      l2Hud(r2.T, snap, !!driving);
      labels(visual, live);
      lensPanel(r2, snap, live);
      // impl-9 导播：车手开、导播开时，小地图左边显示当前机位
      { const di = cam.directorInfo, dOn = !!(live && di && di.on);
        const manualQ14 = !!(live && r2.spec.q14 === true && cam.lowOn);
        show('dirTag', r2.spec.q16!==true&&(dOn || manualQ14)); if (manualQ14) setHtml('dirTag', '机位 · ' + UI.esc(C3.views.names[cam.view])); else if (dOn) setHtml('dirTag', '<i></i>导播 · ' + UI.esc(di.name || '')); }
      const mm = (live && cam.settings.mode !== 'overview') || (!!driving && l2View.wind_hud);
      show('mini', mm); if (mm) UI.drawMinimap(miniCtx, r2.T, snap, mini.width, mini.height, C3.minimap_yaw_deg * Math.PI / 180, S.lens && cam.lowOn && cam.pose ? vWedge() : undefined, l2View.wind_hud ? { wind_hud: true } : undefined);
      if (live) hud(snap, now); else hudOff();
      if (live) q11Hud(r2, snap); else { show('q11Hud', false); show('q11Result', false); }
      if (!r2.spec.q15 && M2.q12Feedback) M2.q12Feedback.present();
      const p = snap.cars[0];
      tone.update(driving && snap.phase === 'RUNNING', p.v, { slip: p.slip, draft: p.draft, vTop: playerTop(r2), near: hudRun && live ? hudRun.near : null, rain: hudRun && live && r2.wxRamp && snap.weather ? num(snap.weather.rain, 0) : 0,
        rumble: live && cam.settings.shake && cam.settings.tremor && cam.settings.mode !== 'overview' && cam.cine ? cam.cine.trauma : 0, windK: cam.lowOn ? C3.views.wind_k : 1, ...(snap.r11 && snap.r11.r12 ? { tow12: snap.r11.tow, pulse12: snap.r11.pulse > 0 } : {}) });   // impl-10：和画面颤抖同一个量；impl-12 P4b 低机位风噪 × wind_k
      if (cam.boomN !== boomSeen) { boomSeen = cam.boomN; if (driving && snap.phase === 'RUNNING') tone.boom(); }   // impl-12 P4b 电推释放的闷响（与视野脉冲同一帧）
      show('diag', S.diag && driving); if (S.diag && driving) $('diag').textContent = diagText(snap);
    } else {
      const T = menuTrack(); lastGapT = null;
      show('dirTag', false);
      if (isGarage() && use3d) {
        const sh = showroom(T, now);
        R3.draw({ pose: sh.pose }, T, sh.snap, { plain: true, effects: false, dtWall, runKey: 'showroom' });
        q18Paints++;
        tag = sh.model !== 'G1' ? '<b>固定 M1 车辆</b>（配置 ' + sh.config_id + '，不接受改装）'
          : (sh.preview ? '<b class="pre">预览，尚未装上</b>　' + sh.config_id : '<b>当前的车</b>　' + sh.config_id) +
            '<br><span class="sub">外观如实反映零件：尾翼/前翼 = 空力　胎侧色带 = 轮胎（红软 黄中 白硬）　进气口 = 大涡轮　侧箱青色 = 电池　制动盘 = 制动　车尾色点 = 差速（左）、底盘（右）' +
            '<br>行驶中：排气火焰 = 实际推进（增压、电推）　尾翼涡流 = 空力　车轮热流 = 制动　烟团颜色 = 轮胎</span>';
      } else { bgCam.update(BG, T, dtWall, 'bg'); paint(bgCam, T, BG, { cars: false, effects: false, dtWall, runKey: 'bg' }); }
      labels(BG, false); show('mini', false); show('q11Hud', false); show('q11Result', false); hudOff(); show('diag', false); setSty('vig', 'opacity', '0.00');
      l2Hud(null, null, false);
      lensPanel(null, null, false);
      tone.update(false, 0);
      if (M2.q12Feedback) M2.q12Feedback.tick(null, null, now, { live: false, cam, tone, view, use3d });
      if (M2.q14UI) M2.q14UI.tick(null, null, now, { live: false });
      if (M2.q14Visual) M2.q14Visual.prepare(null, null, now, { live: false });
    }
    if(driving&&S.run.spec.q16===true&&M2.q14Clock.afterRender)M2.q14Clock.afterRender(S.run);
    if (S.run) { const f = q18MotionOf(S.run); f.maxPaints = Math.max(f.maxPaints, q18Paints); f.frameK = S.run.k; }
    setHtml('carTag', tag); fitCarTag();
    { const mk = innerWidth + 'x' + innerHeight + '|' + S.screen + '|' + (tag ? 1 : 0); if (MS.win !== mk) { MS.win = mk; fitMenuL(); } }   // 窗口大小 / 屏 / 左下标签变了：左栏重排
    show('flash', now < flashUntil);
    show('focus', !document.hasFocus());
  }
  if(SCREENS.help)SCREENS.help.right=q11Guide;
  const oldResultItems=SCREENS.result.items,oldResultBack=SCREENS.result.back;
  SCREENS.result.items=()=>S.lastResult&&S.lastResult.spec&&S.lastResult.spec.q16===true?[{label:'Q18 再来一局（同配置）',act:()=>startRun(respec(S.lastResult.spec))},{label:'返回 Q18 主菜单',act:()=>go('title')},{label:'导出回放',val:()=> 'F10',act:exportLog}]:oldResultItems();
  SCREENS.result.back=()=>S.lastResult&&S.lastResult.spec&&S.lastResult.spec.q16===true?go('title'):oldResultBack();
  render();
  bcBoot();   // EXP-05：检查上一局是否停在冲线 / 结算 / 导出中途（有则角落提示，可导出黑匣子）
  const REGRESS = qs.get('regress') === '1';
  if (!REGRESS) requestAnimationFrame(frame);

  // 测试与研究者接口（只读；驾驶输入只来自真实键盘事件）
  window.__m2 = { S, cam, tone, view, buildLog, exportLog, fb13: () => (fbSh && fbSh.ctl ? { mode: fbSh.ctl.mode, err: fbSh.ctl.err ? String(fbSh.ctl.err) : null, ready_ms: fbSh.ctl.ready_ms != null ? fbSh.ctl.ready_ms : null, laps: fbSh.ctl.laps.length, done: !!fbSh.ctl.res, trace: fbSh.ctl.trace ? Math.floor(fbSh.ctl.trace.length / 4) : 0, n: fbSh.n, same: fbSh.run === S.run } : null), peek: () => (S.run ? S.run.snapshot() : null), ghostPose: () => (S.run ? fbGhostPose(S.run, S.run.snapshot()) : null), screen: () => S.screen, frameStats, q18Flags: () => Object.assign({}, Q18F), q18Frames: () => q18FramesOut(), layout: () => layoutInfo,
                  focusIndex: () => S.focus[curFocusKey()] || 0, rightOverflow: () => { const p = $('pR'); return p.scrollHeight - p.clientHeight; }, binds: () => Object.assign({}, S.binds), items: () => items().map(i => i.label),
                  itemTexts: () => items().map(i => i.label + (i.val ? ' ' + String(i.val()).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() : '')),
                  renderer: RENDERER, r3: () => (use3d ? R3.info() : { ok: false, reason: R3.reason }), sample: (nx, ny) => (use3d ? R3.samplePixel(nx, ny) : null),
                  q18: () => ({ ui: M2.q14UI ? M2.q14UI.observable() : null, audio: tone && tone.q17Snapshot ? tone.q17Snapshot() : null, perf: S.run && S.run._q18Perf ? Object.assign({}, S.run._q18Perf) : null }),
                  project: (x, y, z) => cam.project(x, y, z), perf, perfReset, showroom: () => showroom(menuTrack(), performance.now()),
                  ins: () => ins, insState: () => (ins ? { on: ins.on, delta: ins.delta, ref: ins.ref ? { config_id: ins.ref.config_id, time: ins.ref.time } : null, ref_label: ins.refLabel, laps: ins.laps.length, events: ins.events.length, best: ins.best ? ins.best.time : null } : null),
                  fx: () => (use3d ? R3.fxStats() : null), refLaps: () => Object.keys(S.refLaps).map(t => ({ track: t, order: S.refLaps[t].order.slice() })),
                  // impl-9
                  wx: () => (use3d && R3.wxStats ? R3.wxStats() : null),
                  raceline: () => (rlCache ? { key: rlCache.key, n: rlCache.n, ms: rlCache.ms, lapT: rlCache.L ? rlCache.L.lapT : null, pts: rlCache.L && rlCache.L.G ? rlCache.L.G.n : 0 } : null),
                  director: () => (cam.directorInfo ? Object.assign({}, cam.directorInfo) : null),
                  tunnel: () => tunnelOf(S.parts, S.ride),
                  // impl-10
                  cine: () => (cam.cine ? Object.assign({}, cam.cine) : null), pop: () => (hudRun && hudRun.pop ? Object.assign({}, hudRun.pop) : null),
                  carHudText: () => $('carHud').textContent, carHudShown: () => $('carHud').style.display !== 'none',
                  // impl-12
                  p4b: () => ({ view: cam.view, lowOn: cam.lowOn, info: cam.lowInfo, rear: lastRear, boomN: cam.boomN, blend: !!cam.vBlend, hint: vHint, dir: cam.directorInfo || null, desc: cam.describe().view || null,
        pose: cam.pose ? { px: cam.pose.px, py: cam.pose.py, pz: cam.pose.pz, yaw: cam.pose.yaw, pitch: cam.pose.pitch, dist: cam.pose.dist, fov: cam.pose.fov_v_deg } : null, r3: use3d && R3.lowStats ? R3.lowStats() : null,
        panel: $('lensV') ? $('lensV').textContent : null, sliders: [...$('lensP').querySelectorAll('input[data-vk]')].map(r => ({ k: r.dataset.vk, v: +r.value })) }),
      lens: () => ({ on: S.lens, drawn: use3d && R3.wxStats ? R3.wxStats().lens : 0, panel: $('lensP').style.display !== 'none', text: $('lensP').textContent, sliders: [...$('lensP').querySelectorAll('input[type=range]')].map(r => ({ k: r.dataset.k, v: +r.value })) }),
                  q8Hud: () => Object.assign({}, q8Hud.state),
                  tunnelViz: { ready: vizReady, state: vizState, apply: vizApply, html: tunnelVizHtml, status: M2.tunnelUI.status, trial: () => !!tunnelTrial }, l2: () => Object.assign({}, l2View), wx2: () => M2.wx2, pp, seedNow: () => seedNext(),
                  r5: () => (S.run && M2.Q18R5 ? M2.Q18R5.snapshot(S.run) : null),
                  r5Variant: R5_VARIANT };
  // ?regress=1: deterministic step mode — stop rAF, expose stepTicks/simHash
  // Tick origin = 0 at first RUNNING phase (not page load). See v3.5 §項一.10e.
  if (REGRESS) {
    let _rawTick = 0, _goldenTick = 0, _simHashChain = 0, _partCalls = 0, _running = false;
    const _hashUpdate = () => {
      const run = S.run; if (!run || !_running) return;
      let h = _simHashChain;
      // FNV-1a-like chain: mix golden tick + per-car state quantised to 10dp
      h = (h ^ _goldenTick) * 0x01000193 >>> 0;
      for (const c of run.cars) {
        const vals = [c.x, c.y, c.th, c.delta, c.v, c.s, c.lat, c.out, c.en ? c.en.E : 0, c.wear || 0];
        for (const v of vals) { const q = Math.round(v * 1e10); h = (h ^ (q & 0xFFFF)) * 0x01000193 >>> 0; h = (h ^ (q >>> 16)) * 0x01000193 >>> 0; }
        const p = c.pedal || (c.ctrl ? c.ctrl.pedal : '') || '';
        for (let i = 0; i < p.length; i++) h = (h ^ p.charCodeAt(i)) * 0x01000193 >>> 0;
      }
      const P = run.player();
      if (P) { h = (h ^ (P.passes || 0)) * 0x01000193 >>> 0; h = (h ^ (P.lap || 0)) * 0x01000193 >>> 0; }
      _simHashChain = h >>> 0;
    };
    const stepTicks = (n) => {
      const run = S.run; if (!run) return { error: 'no run' };
      for (let i = 0; i < n; i++) {
        _rawTick++;
        const targetTime = _rawTick * H;
        if (run.phase === 'READY' || run.phase === 'COUNTDOWN' || run.phase === 'RUNNING') {
          run.advanceTo(run.gridFloor(targetTime));
        }
        // Tick origin: start counting golden ticks only once RUNNING
        if (!_running && run.phase === 'RUNNING') { _running = true; _goldenTick = 0; _simHashChain = 0; }
        if (_running) { _goldenTick++; _hashUpdate(); }
      }
      try { frame0(0); } catch (e) { /* render errors don't break regress */ }
      _partCalls++;
      return { tick: _goldenTick, rawTick: _rawTick, simHash: _simHashChain, phase: run.phase, k: run.k, running: _running };
    };
    window.__q18 = {
      stepTicks,
      get simHash() { return _simHashChain; },
      get buildId() { return M2.BUILD ? M2.BUILD.id : null; },
      get partCalls() { return _partCalls; },
      get frameCount() { return _goldenTick; },
      get tick() { return _goldenTick; },
      get rawTick() { return _rawTick; },
      get running() { return _running; }
    };
  }
  window.addEventListener('pagehide', () => M2.tunnelUI.dispose());
})();
