# Q18 VFX 绑定表（vfx_bindings）

日期：2026-12-15
配套：`docs/style/art-spec-v1.md`（色板、线、明暗、10 部件配色）、`html/handoff.json`（`drivers` / `parts` / `cues.kind_enum`）。
适用：Unity 侧 VFX、T-028 部件动画、接画面后的 VFX 验收。

## 0. 原则

- **动画只读 sim**：同一状态量既算物理又驱动画面，不许另编曲线（契约约束）。渲染侧每帧读快照里的 7 个 driver 与事件日志。
- 可读来源只有三类：
  1. **7 个 driver**：`aero` / `steer` / `speed` / `brake` / `boost` / `brakeHeat` / `lampState`（handoff `drivers`；`render3d.js:787-802` 每帧由快照派生）。
  2. **事件日志** `run.log.events`：`{type, k, ...data}`，`k` = 绝对 tick（0 起，120 Hz）。handoff `cues.kind_enum` 的 14 类是 announcer cue；物理还会发 `overtake` / `crash` / `offroad_start|end` 等事件，可直接用（§3）。
  3. **21 列快照**：`x y th delta v s lat out wear beta slip mu aLat aLon gripUse ur deploy pedal ctrlR enE spin`。VFX 用得到的是 `v`、`delta`、`aLat`、`aLon`、`pedal`、`deploy`、`enE`、`out`、`slip`、`beta`、`wear`。
- 时间：sim 步长 `h = 1/120 s`（1 tick = 1/120 s）。下表时长给秒并括号给 tick；渲染帧按实际帧率换算（60 fps 下 1 tick ≈ 0.5 帧）。
- 色板只用 art-spec §2：黑 `#010101`、白 `#FEFEFE`、红 `#BB0009`、暗红 `#7A0A0F`、黄 `#F2C900`（小面积）、青 `#35D7E6`（信号/能量）。**火花用纯白短线段，不用橙黄；烟雾用纯白或纯黑，不用灰。**
- **只糊背景，车锐利。**

## 1. 部件绑定（7 个 driver → 10 个部件）

映射与范围逐字来自 `html/src/car3d.js:38-47, 488-535`；配色表在 art-spec §5。

| 部件 | driver | 映射（源码） | driver 来源（快照） | 视觉规则（art-spec） |
|---|---|---|---|---|
| `RW_FLAP` | `aero` | 旋转 y：`lerp(0, 0.6981317, clamp(aero,0,1))` | `o.flapOpen`（平滑后的物理 `S.aero`，0=翼竖起高下压，1=平放低阻） | 红面；打开时下表面全黑（不做渐变） |
| `FW_FLAP` | `aero` | 旋转 y：`lerp(0, 0.30, clamp(aero,0,1))` | 同上（**不是转向**） | 红面，前缘 2 px 白边 |
| `FENDER_FL` / `FENDER_FR` | `steer` | 旋转 z：`lerp(-0.35, 0.35, clamp(delta/0.35,-1,1)*0.5+0.5)`，挂在各自前轮组下 | `c.delta`（21 列同名，弧度） | `#14161A` 深色面，白线读形 |
| `POD_LOUVER_L` / `_R` | `speed` | 旋转 x：`lerp(0, 0.45, clamp((v-25)/20, 0, 1))` | `c.v`（u/s） | 叶片内侧全黑。**阈值 25→45 u/s**，常规 15–31 u/s 只会微开 |
| `DIFF_FLAP` | `brake` | 旋转 y：`lerp(0, 0.25, clamp((brake-0.6)/0.4, 0, 1))` | `pedal === 'brake' ? 1 : 0`（且 v>0.3） | 深色面白线；受热边缘 `#FF2A1E`（§5） |
| `SPINE` | `boost` | `emissiveIntensity = lerp(0.35, 1.0, clamp(boost,0,1))` | 玩家 `snap.r11.pulse > 0`；AI `en.q18Boost` | 黑底发光条，发光色 `#35D7E6`；不描线 |
| `DISC_FR` | `brakeHeat` | 颜色：`brakeHeat 0` → 冷盘，随着 1 → `#FF2A1E` | `braking ? clamp(glow*0.8,0,1) : 0` | 四轮刹车盘；冷盘 `#E8EAEE`/`#4A4E55` 两值；热盘 `#FF2A1E` + 径向模糊（§5） |
| `TAIL_BAR` | `lampState` | 状态切换，见 §5 | 0 暗红（v≤0.3 或非刹车）、1 刹车（pedal=brake 且 v>0.3）、2 能量青（otOn>0 或玩家 pulse>0）、3 低电闪（`enE < 0.05×cap`，小数位 `(k%7)/7`） | 不描线，靠泛光；色值见 §5 |

## 2. handoff 14 类事件（`cues.kind_enum`）绑定

每条给出：触发条件（源码行 + 阈值）、事件字段、事件期间可读的状态量、视觉、持续。**事件 = 触发；状态量 = 持续期间的形状。**

| # | 事件 | 触发条件（源码） | 事件字段 | 状态量 / 阈值 | 视觉 | 持续 |
|---|---|---|---|---|---|---|
| 1 | `q18r12_pulse` | `q18_r12.js:65-68` E 键在 RUNNING、非 pit/crash、电量 `en.E ≥ 0.15×cap`（`eMinFrac`）时按下；或 `q18_e12='cancel'` 再按一次（`on:false`） | `{on, ot, E, untilT}`（`E`=电量比 0–1） | `boost` driver = 1 直到 `untilT`；`enE` 下降（耗 0.40×cap，`ot` 时 0.46）；`deploy`/`enE` 21 列可读 | `SPINE` 青发光 0.35→1.0（0.15 s 上升到顶）；`TAIL_BAR` 切状态 2（青）；无其他车身色变 | `pulseS = 2.5 s`（300 tick）；`on:false` 立即结束 |
| 2 | `q18r12_pulse_hold` | `q18_r12.js:66` 脉冲锁存期间再按 E（默认 R12.2 忽略，不切脉冲） | `{left, E}` | 无状态变化 | **不挂世界 VFX**（HUD/音效）；如需微反馈只允许 `TAIL_BAR` 1 帧暗红（≤12 tick） | 0.1 s |
| 3 | `q18r12_pulse_denied` | `q18_r12.js:69` 按 E 但 `en.E < 0.15×cap`，或不在 RUNNING / 在 pit / crash | `{E}` | `enE/cap = E < 0.15` | `SPINE` 青闪 2 次（每次 0.06 s，间隔 0.06 s）；`boost` 不变 | 0.24 s（约 29 tick） |
| 4 | `q18r11_lockup` | `q18_r11.js:129` / `q18_r12.js:224`：W 按住、非 S、非 guard、在重弯内、`over > lockK 1.10×v_safe`、`S.lock≤0`、`v > 8 u/s` | `{s, v, vs, r12?}` | `slip`、`beta`、`v`（21 列）；锁死物理时长 `lockSpinS = 1.5 s` | 前轮接地点向外：纯白短线段烟 0.3 s（36 tick）；`DISC_FR` 推 `#FF2A1E` 0.5 s；可叠 screech。**不用灰烟** | 烟 0.3 s；盘 0.5 s；物理锁死 1.5 s |
| 5 | `contact` | `sim.js:3453` 车-车接触，每对车至少间隔 `log_gap_ticks = 30` tick；`tier` 由 `closing` 定：`light_v 2.6` / `tbone_v 6.5` / `heavy_v 7.5`（`CONTACT2`）；`kind` 可为 `rub` | `{a, b, kind, tier, closing, pen, v_a, v_b}` | `closing`（u/s）、`v` | `light`（<2.6）：接触点纯白短线段火花 0.2 s（24 tick）；`mid`（2.6–7.5）：同 0.35 s（42 tick）；`heavy`（≥7.5，侧撞 T 字 ≥6.5）：纯黑团 + 白线速度线 0.6 s（72 tick），**不给写实碎片**；`rub`：白短线火花 0.15 s（18 tick） | 0.15–0.6 s，见左 |
| 6 | `lap` | `sim.js:3528` 车过计时线 | `{car, lap, time, assisted, tyre, wear, sc, pit}` | `s` 过 `TOTAL`；`wear` | 画面四角白框闪 1 帧（宽 8 px）；只对玩家车的 `lap` 触发全屏层 | 0.1 s（12 tick） |
| 7 | `finish` | `_endRun('finish')`（`sim.js:1754`）；AI 模式下先发 `player_finish {time}` | 结束摘要 | — | 四角白框 2 连闪 + 全屏白闪 1 帧，0.3 s 淡出；横向拉丝淡出为 0 | 0.3 s |
| 8 | `pit_enter` | `sim.js:1732` 车身越过 `s_in`、有进站请求、非末圈、未冲线、朝向对齐（`cos > 0.5`）、`v≥1` | `{car, lap, to, wear, v, repair, sc}` | 该车 `v`、`wear`、`pedal`；`repair` 真值 | 横向拉丝 0.2 s 内收为 0（保持到 `pit_exit`）；四角薄白框 1 帧（2 px） | 到 `pit_exit` |
| 9 | `pit_exit` | `sim.js:1716` 出站完成 | `{car, lap, v}` | `v` | 横向拉丝从 0 恢复到 `v` 对应强度，0.3 s 线性 | 0.3 s |
| 10 | `mode_change` | `q18_modes.js:15` 玩家↔driver 切换（KeyC 或自动接管） | `{k, pilot, takeover, why}`（`why`: requested / shift / shift_release / auto…） | `pilot` | 四角内框白线 2 px 闪 1 帧；无车身色变 | 0.1 s（12 tick） |
| 11 | `q18_pace` | `q18_modes.js:34` driver 模式下 ArrowUp/Down 调 pace（0–2） | `{k, pace}` | — | **不挂世界 VFX**（仅 HUD/音效） | — |
| 12 | `q18r10_apex_open` | `q18_r7.js:371-373` 非 drive 模式、弯 `T1/T5/T6` 内、越过弯长 `apexOpenFrac = 0.5`、该弯本圈未开过 | `{cornerId, v, untilT}` | 弯内即 `kapAt≠0`（`delta` 可作近似）；窗口 `apexWinS = 0.45 s`（54 tick） | **放射状速度线**（中心在消失点）从 0 升到目标强度，0.1 s 上升；保持到 `untilT`；不车身上色 | 到 `untilT`（0.45 s） |
| 13 | `q18r7_press` | `q18_r7.js:1318` R7 窗口内按下某个防御/攻击键（武装，未定胜负） | `{key, slot, windowId, tPress, armed}` | — | **不挂世界 VFX**（仅 HUD/音效）；可选的唯一车身反馈是 `TAIL_BAR` 1 帧（不推荐） | — |
| 14 | `q16_ready` | `q11_duel.js:1689-1691` Q16 就绪记录变化且不在 `r11&&r12&&mode==='drive'` 时发一次 | `{simT, sourceKey, ready, kind, targetId, reason, lights, gapM…}` | `lampState` 状态 3（低电闪）；phase READY→COUNTDOWN→RUNNING | `TAIL_BAR` 双闪 0.4 s（红/暗红交替，即 `lampState=3` 相位）+ 车尾热浪波纹；**不用绿色**（契约无绿态） | 0.4 s（48 tick） |

## 3. 可直接用的非 cue 事件

| 事件 | 触发（源码） | 字段 | 视觉 |
|---|---|---|---|
| `overtake` | `sim.js:3495` 领先量翻转越过 margin，`kind` 如 `on_track` / `other_offroad` | `{a, b, s, zone, zone_name, zone_begin, zone_begin_name, kind}` | 追随线：短促、平行于相对速度方向，只 0.2–0.3 s；对手车降饱和 10%。只在 `a`/`b` 含玩家车时触发镜头层 |
| `crash` | `sim.js:1957` `_crash`（重撞 / 失控 / 翻车），`why` 如 `contact` | `{car, why, by, hit, v, flip, lap, s}` | 纯黑团 + 白线速度线 0.6 s，不给写实碎片 |
| `offroad_start` / `offroad_end` | `sim.js:3458` 进/出路外（`out === 4`） | `{car}` | 可选：车底 1 帧尘土线（纯白短线段），不改变车色；`out`（21 列）在事件间为真 |
| `q18r10_apex_hit` / `q18r10_apex_miss` | `q18_r7.js:372` 窗口内按 E 触发 slingshot / 窗口过期未按 | `{cornerId, …}` | `hit`：放射状速度线再 +20% 0.15 s；`miss`：无 |
| `player_finish` | `sim.js:1752` AI 模式玩家冲线（早于 `finish` 结束事件） | `{time}` | 同 `finish` 前三帧预告：全屏白闪 1 帧 |

## 4. 三种速度线的触发量

| 线型 | 场合 | 触发量 / 阈值 | 形状 |
|---|---|---|---|
| 横向拉丝 | 直道 | `v` driver（21 列 `v`）；强度 `clamp((v − 6)/25, 0, 1)`，`v < 6 u/s` 为 0；只在直道（`kapAt == 0`，或 `|delta| < 0.05 rad` 近似） | 只作用背景层，随速度线性 |
| 放射状 | 弯心、隧道 | 弯内（`kapAt ≠ 0`）开关；`q18r10_apex_open` 事件期间（到 `untilT`）强度 +30%；隧道段按赛道区段开启 | 中心在消失点，向画面外发散 |
| 追随线 | 超车瞬间 | `overtake` 事件（含玩家车）；并排时 | 短促、平行相对速度方向，0.2–0.3 s |

## 5. 相对 handoff 占位色的覆盖（只改颜色，不改 driver 语义）

| 件 / 效果 | handoff 占位 | art-spec v1 采用 | 说明 |
|---|---|---|---|
| `DISC_FR` 色带 | `range_color: ["#FF6A1A", "#FFE08A"]` | 冷盘 `#E8EAEE`（亮）/ `#4A4E55`（暗）；热盘 `#FF2A1E` | `brakeHeat` 0–1 映射不变；只换色阶，避免橙黄大块 |
| `TAIL_BAR` 色 | `0=#5a1010 / 1=#ff2020 / 2=#35d7e6 / 3 闪` | 沿用（#FF2020≈#FF2A1E） | 不加绿色、不描线 |
| `SPINE` 发光 | `CYAN` `#35d7e6` | 同 | 不是红漆面 |
| `DIFF_FLAP` 受热边缘 | 无 | `#FF2A1E` 渐显 0.15 s，触发 `pedal == 'brake'` 且 `aLon ≤ −2`（21 列 `aLon`，ref 实测范围 −8.34…+8.31） | 只边缘，不整片变色 |

## 6. 本版未绑定（没有数据，别猜）

- **离地 / 悬挂行程 = 0**：21 列与 7 个 driver 里都没有悬挂行程或轮载；等 `Q18.Sim` 运行时导出轮载 / 离地高度再挂「车底阴影断开 + 落地白闪」。**不要用 `aLat/aLon` 去反推。**
- **起步绿灯**：契约 `lampState` 无绿态；起步只走 `q16_ready`（§2 #14）。
- **撞车退赛**：走 `crash` 事件（§3），`contact` 的 `heavy` 档也触发同一视觉；不另造「退赛」事件。
- 21 列里没有 `aero`、`boost`、`brakeHeat`、`lampState`，这些必须从 driver 读，不要从 21 列猜。
