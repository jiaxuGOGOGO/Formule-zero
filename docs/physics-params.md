# Physics Parameters — 已钉死的行

每条格式：参数 / JS 文件:行 @ commit / 17 位值或公式

## carStepG1 核心参数（P.P，经零件表解析）

| 参数 | 值 (17位) | 来源 |
|---|---|---|
| wheelbase | 1.0000000000000000 | config.js:52 |
| delta_max_rad | 0.46364760900080609 | config.js:53 `Math.atan(0.5)` |
| t_build_s | 0.15000000000000001 | config.js:54 |
| grip | 10.000000000000000 | config.js:55 |
| wear_rate | 1.1500000000000000 | 零件表解析 |
| downforce_k | 0.030675000000000001 | 零件表解析 (base) |
| drag_k | 0.0036720000000000010 | 零件表解析 |
| accel_max | 7.0800000000000001 | 零件表解析 |
| power | 149.20500000000001 | 零件表解析 |
| gear | 1.0000000000000000 | config.js:61 |
| v_rev | 36.000000000000000 | 零件表解析 |
| rev_fade | 1.5000000000000000 | config.js:63 |
| brake_max | 7.0000000000000000 | config.js:64 |
| decel_coast | 0.80000000000000004 | config.js:65 |
| roll | 0.30000000000000004 | config.js:66 |
| scrub_k | 1.5000000000000000 | config.js:67 |
| v_eps | 1.0000000000000000 | config.js:68 |
| rear_k | 1.0200000000000000 | config.js:80 |
| diff_k | 1.3000000000000000 | config.js:81 |
| kerb_rear | 0.18000000000000000 | config.js:82 |
| brake_rear | 0.35000000000000003 | config.js:83 |
| kerb_pen | 0.50000000000000000 | config.js:76 |
| grass_pen | 1.0000000000000000 | config.js:76 |
| brake_wear | 1.0000000000000000 | config.js:78 |
| draft_gain | 1.0000000000000000 | config.js:75 |
| turbo | 0 | config.js:70 (关) |
| ers_cap | 0 | config.js:72 (关) |

## 外部系统钉死的行

### r11Launch = 1.25
- **JS**: sim.js:316 — `if (c.r11Launch && c.r11Launch !== 1) { A *= c.r11Launch; Wp *= c.r11Launch; }`
- **C#**: MultiTickProbeV4.cs:345 — `if (c.r11Launch != 0 && c.r11Launch != 1.0) { A *= c.r11Launch; Wp *= c.r11Launch; }`
- **值**: T-004 配置中 `r11Launch = 1.25`（Q18 R11 起步加速增益）
- **钉死 commit**: abf31b6 (T-012)

### r7s.gripK 条件乘
- **JS**: q13_tyres.js:44 publish — `q.gripK = q.wearGripK * q.thermalK; if (c.r7s) q.gripK *= c.r7s.gripK;`
- **C#**: MultiTickProbeV4.cs:202 — `q.gripK = q.thermalK * q.wearGripK;` (r7s.gripK=1, 乘1不影响)
- **值**: T-004 配置中 `c.r7s.gripK = 1.0000000000000000`
- **状态**: C# 未显式实现 `*= r7s.gripK`，但因值=1 不影响数值

### groundDownforce（q17Tune 地面下压力）
- **JS**: q17_tune.js:18-23 — `groundDownforce(base, v) = base + current().groundDf * band`
- **JS 调用**: q14_balance.js:38 — `c.P.downforce_k = M2.q17Tune.groundDownforce(q.baseDownforce17, c.v)`
- **C#**: MultiTickProbeV4.cs:181-184 — `GroundDownforce(v) = P_downforce_k + Q17_groundDf * band`
- **公式**: `band = smooth((v-6)/5) * (1 - 0.5*smooth((v-19)/6))`，`smooth(x) = clamp(x,0,1)² × (3-2×clamp(x,0,1))`
- **参数**: `groundDf = 0.0070000000000000001` (q17Tune.D)，`base = 0.030675`
- **效果**: v<6 时 df_k=base；v≈11-18 时 df_k≈base+0.007=0.037675；v>25 时 band 下降
- **钉死 commit**: T-015 (本轮)

## 常量块

### SLIDE — config.js:97-99
gain=1.2, tau_up=0.12, tau_down=0.35, tau_cs=0.14, beta_ref=0.5, slide_drop=0.08,
wear_rear=0.15, wear_from=0.4, lat_loss=0.15, drive_loss=0.15, ws_loss=0.3, drive_floor=0.5,
scrub=0.8, k_wear=1.5e-3, steer_couple=0.5, cs_frac=0.25, lat_share=0.5,
spin_at=0.62, spin_rate=3.2, spin_decel=9.0, spin_end_v=1.5, spin_max=2.6, fade_v=3.0

### SURFACE — config.js:120-127
grass_grip=0.55, grass_roll=3.0, grass_lin=0.6, grass_ramp_v=1.5

### WEAR — config.js:137
k_force=8.2e-4, k_slip=1.2e-2

### TYRE — config.js:138-139
lin=0.06, cliff_at=0.6, cliff=0.3, cliff_pow=1.6

### G1 — config.js:86
slip_cap=1.0, grip_use_cap=1.5

### DIRTY — config.js:269
loss=0.4, wear=0.35

### DAMAGE — config.js:303
aero_loss=0.6

### DRAFT — config.js:265
max_reduction=0.30

### TRACTION — config.js:446
ur_cap=1.03

### ENERGY — config.js:376-377
power_k=0.85, v_min=3, k_brake=0.95, k_coast=0.22, coast_v=4

### Q18R9 — config.js:763-765
plateauW=0.72, cliffW=0.75, saveWear=0.65

### STEER — config.js:334
g0=0.92, g1=1.0, t_full=0.6, t_in=0.1, t_out=0.1, t_rel=0.12, brake_k=0.75, min_deg=1.5

## q13Tyre 初始状态（T-004 配置）

| 参数 | 值 (17位) |
|---|---|
| tempC_init | 61.646412457405520 |
| totalM | 762.34295751511740 |
| wearMul | 1.0500000000000000 |
| perLap_T0 | 0.16400000000000001 |
| careK | 1.0625000000000000 |
| lowC | 75 |
| highC | 105 |
| warmS | 3.8 |
| coolS | 9.0 |

## Energy 初始状态（T-004 配置）

| 参数 | 值 |
|---|---|
| E_init | 277.5 |
| cap | 555 |
| dW | 0 |
| dA | 0 |
| lapCap | 1000000000000 |
| hK | 1 |
| r9Taper.v_lo | 29.5 |
| r9Taper.v_hi | 33 |

## 额外 flags（T-004 配置）

| flag | 值 | 效果 |
|---|---|---|
| q11Physics | true | resist × 1.10 (sim.js:410) |
| r12DraftK | 1.4 | draft reduction 中 × 1.4 (sim.js:410) |
| r7HarvK | 0.97 | energy harvest × 0.97 (sim.js:484) |
| r11Launch | 1.25 | A, Wp × 1.25 (sim.js:316) |
| r12DfCut | 每 tick 由 q18R12.wall 设置 | mu -= downforce_k×v²×r12DfCut (sim.js:313) |

n4 恒 0 与真引擎一致（out=0, kerb=0 全 600 tick），非分歧来源。

### r12DfCut（T-019 钉死）
- **JS**: sim.js:313 — `if (c.r12DfCut) mu = Math.max(0, mu - P.downforce_k * v * v * c.r12DfCut);`
- **来源**: `q18R12.wall` (sim.js:1441) 在每 tick carStepG1 之后设置
- **C#**: ~~未实现~~ → **T-022 起 C# 自算**（MultiTickProbeV6.cs，S.aero 状态机；见下方 T-022 小节）
- **效果**: tick 8 入口 r12DfCut=0.008571，mu 被减 1.018e-6
- **验证**: 加入后 mu 逐位相等 (diff=0.0000)
- **钉死 commit**: T-019 (本轮)

### drag_k 精度
- 真引擎 hex: `3f6e14bdfd2630ee` (0.0036720000000000008)
- C# 常量 hex: `3f6e14bdfd2630ec` (0.0036719999999999999)
- ulp 距离: 2
- 效果: 3.5e-21 量级，排除为分歧来源

## T-022：care(c) 的取值来源（回答"tick 8 的 wear 是怎么变同的"）

- JS：`q13_tyres.js:18-24`
  `const rt = c.isPlayer && q.pilot === 'driver' && c.agent && c.agent.rt;`
  `if (rt) return clamp(1 - (rt.tyr - 73) * 0.0025, 0.93, 1.07);`
- 本场景实测（`qa/t022_care_probe.cjs`）：玩家车 `q13Tyre.pilot='driver'`，车手 D2（卡洛斯），`M2.DRIVERS.D2.tyr = 48`，
  `care = clamp(1 - (48 - 73) * 0.0025, 0.93, 1.07) = 1.0625`，与 `q13Tyre.careK` 逐位同（`3ff1000000000000`）。
- `wearMul = 1.05`：`run.wearMul(=1) × Q18R12.wearLapK(1.05)`（`q13_tyres.js` init 里 R12 分支）。
- C# 现在由公式算 careK（`MultiTickProbeV6.cs: Q13_careK`），输入只有 `tyr = 48`；不是硬编码 1.0625。
- 消融（C#，其余全开）：`T022_CAREK=1.0` → 7763 处不同，**tick 7** 的 wear 就分歧（5.4401176551257276e-8 对 5.7801250085710856e-8，差 5.9%）；`1.0625` → 600×21 全同。
  所以 wear 对得上靠的是 care，量级 6.25%，不是 ulp 级。
- 回答"那条 2.186e-7 本来就不是 V4 跑出来的？"：仓库里搜不到 `2.186e-7`（全部 .txt/.md/.log/.json/.cjs/.js/.cs），我不知道它的出处，不对它下结论。
  V4 的 tick 8 wear 是真跑出来的：C# 2.2863639558316698e-07，ref 2.2863638634416471e-07，差 9.2e-15（t016-seg.log:643），不是 care 造成的（V4 的 careK 一直是 1.0625），而是当时 r12DfCut / r12DragK / r11Launch 缺失使 v 偏小、ds 偏小。

## T-022：C# 自算的 R12 玩家状态

| 量 | 来源（JS 原文） | C# |
|---|---|---|
| S.aero | q18_r12.js:231-233 | 自算（latK / soon / open / 累加器） |
| r12DragK | q18_r12.js:234 `1 - (1 - 0.78) * aero` | 自算 |
| r12DfCut | q18_r12.js:234 `0.18 * aero` | 自算 |
| r12DfAdd | q18_r12.js:234 `Sk ? 0.12 : 0` | 自算（玩家路径，键 S） |
| r11Harvest | q18_r12.js:228 `Sk ? 2.2 : 1` | 自算 |
| r12HarvK | q18_r12.js:77 `0.35` | 自算（playerCtl 首调 tick 6 起） |
| r11Runoff | q18_r12.js:240 `12 * clamp((v-3)/6, 0, 1)` | 自算 |
| r11Launch | q18_r12.js:236-241 发车状态机 | 自算；场景常数 k0=372, kGo=360（见验收定义） |
| kapAt / E.kap | q18_r11.js:26-41, 61；config.js:816 kapSmoothM=6 | 自建 loopGP + 平滑，float32 存储 |
| s / lat / out | sim.js _updTrack / setSurface | 自算（赛道 nearest / onRoad） |


## T-024：常数位模式审计（V6 / T023R12 / T022Track 的全部物理常数 vs 真引擎运行时的 hex）

动机：`P_drag_k` 的十进制字面量 `0.003672` 与真引擎差 2 ulp（真引擎是 config 基准 0.012 逐级相乘出来的 `0.003672000000000001`，位模式 `3f6e14bdfd2630ee`），窗口 1 吸收了它，窗口 2 在 tick 581 才露出，藏了十几轮。

做法：
- `node html/qa/t024_const_audit.cjs --write`：真引擎 `setup()` 之后，从运行时对象（`player().P` / `M2.SLIDE` / `M2.SURFACE` / `M2.Q18R11` / `M2.Q18R12` / `M2.Q18L12.old` / `q13Tyre` / `player().en` / `r.T`）逐个取出，值按 IEEE 位模式（16 位 hex）；再对每个 C# 名取它在源码里的写法并按同样规则求值，逐个比 hex。
- 真值写进 `html/qa/expect/t024_consts.json`；C# 侧 `T024Consts.Get("名")`（`unity/.../T024Consts.cs`）读它。找不到键直接抛异常，不静默回退。
- 不能从真引擎读位模式的只有两类（见下）：局部变量 `dt`（= h，来自 ref 的固定步长 1/120），以及运行时计算的 `P_delta_max_rad`（C# 原先是 `LibmAtan2.Atan(0.5)`）——后者本轮也改成读位模式。
- 内联字面量（公式里的 `0.45`、`0.06` 之类，不在声明行）另外粗查：`node html/qa/t024_inline_literals.cjs`——抽出 C# 公式里所有十进制字面量，和真引擎相关 JS 源码里的数字字面量集合比；C# 里有而 JS 源码里一个都没有的才报。**这只是粗查，不是证明**（JS 里有同值字面量不证明用在同一处）。结果：58 个内联字面量里只有 2 个在 JS 源码里找不到：`210.0`（窗口 2 的起点常数，场景常数）和 `2.220446049250313e-16`（负对照的 1 ulp 扰动量，只在 `T023_NEG` / `T022_NEG` 下用）。

### 结论
- **改读位模式之前（T-024 开始时的 `3f99000`）**：154 项里，十进制字面量 / 表达式且与真引擎位模式相同的 149 项，读位模式且同的 4 项（`P_drag_k`、`wearK`、`careK15`、`oldCareK`），**差 ulp 的 0 项，未解析 0 项**。（`P_drag_k` 的 2 ulp 在 T-023 已经修掉，所以此刻审计里没有剩余的差。）
- **改读位模式之后（`35f5d12` 之后）**：149 项改读 `t024_consts.json`，4 项原本就读位模式，合计 154 项：读 t024_consts.json 149，读位模式且同 4，差 0，未解析 0。
- 三个窗口在改读位模式之后重跑仍然 600 × 21 全同。这一点是预期内的（审计本来就说明这 149 项的十进制写法和真引擎位模式相同），重跑是确认"换读法没有引入新的差异"。
- 各文件项数：V6 108，T023R12 43，T022Track 3。
- 没覆盖的范围：审计只覆盖**声明行里的常数**和上面的粗查；公式里的**算式结构**（运算顺序、括号、`Math.Pow(…, 1.1)` 之类）不在这里，它们由 600×21 逐位比对间接检验。`SURFACE` 里 V6 不用的键（`offroad_wheels`、`gate_margin` 等）没有审计。

### 审计表（完整版见 `html/qa/t024_const_audit.txt`；改动前版本见 `html/qa/t024_const_audit_before.txt`）

真引擎值来自 node 里 setup() 后的运行时对象（出处列）；C# 写法来自 V6 / T023R12 / T022Track 源码。

| C# 名 | 文件 | C# 写法 | C# hex | 真引擎 hex | 真引擎出处 | 判定 |
|---|---|---|---|---|---|---|
| P_wheelbase | V6 | `T024Consts.Get("P_wheelbase")` | 3ff0000000000000 | 3ff0000000000000 | player().P.wheelbase | 读真引擎位模式（t024_consts.json） |
| P_t_build_s | V6 | `T024Consts.Get("P_t_build_s")` | 3fc3333333333333 | 3fc3333333333333 | player().P.t_build_s | 读真引擎位模式（t024_consts.json） |
| P_grip | V6 | `T024Consts.Get("P_grip")` | 4024000000000000 | 4024000000000000 | player().P.grip | 读真引擎位模式（t024_consts.json） |
| P_wear_rate | V6 | `T024Consts.Get("P_wear_rate")` | 3ff2666666666666 | 3ff2666666666666 | player().P.wear_rate | 读真引擎位模式（t024_consts.json） |
| P_accel_max | V6 | `T024Consts.Get("P_accel_max")` | 401c51eb851eb852 | 401c51eb851eb852 | player().P.accel_max | 读真引擎位模式（t024_consts.json） |
| P_power | V6 | `T024Consts.Get("P_power")` | 4062a68f5c28f5c3 | 4062a68f5c28f5c3 | player().P.power | 读真引擎位模式（t024_consts.json） |
| P_gear | V6 | `T024Consts.Get("P_gear")` | 3ff0000000000000 | 3ff0000000000000 | player().P.gear | 读真引擎位模式（t024_consts.json） |
| P_v_rev | V6 | `T024Consts.Get("P_v_rev")` | 4042000000000000 | 4042000000000000 | player().P.v_rev | 读真引擎位模式（t024_consts.json） |
| P_rev_fade | V6 | `T024Consts.Get("P_rev_fade")` | 3ff8000000000000 | 3ff8000000000000 | player().P.rev_fade | 读真引擎位模式（t024_consts.json） |
| P_brake_max | V6 | `T024Consts.Get("P_brake_max")` | 401c000000000000 | 401c000000000000 | player().P.brake_max | 读真引擎位模式（t024_consts.json） |
| P_decel_coast | V6 | `T024Consts.Get("P_decel_coast")` | 3fe999999999999a | 3fe999999999999a | player().P.decel_coast | 读真引擎位模式（t024_consts.json） |
| P_roll | V6 | `T024Consts.Get("P_roll")` | 3fd3333333333333 | 3fd3333333333333 | player().P.roll | 读真引擎位模式（t024_consts.json） |
| P_scrub_k | V6 | `T024Consts.Get("P_scrub_k")` | 3ff8000000000000 | 3ff8000000000000 | player().P.scrub_k | 读真引擎位模式（t024_consts.json） |
| P_v_eps | V6 | `T024Consts.Get("P_v_eps")` | 3ff0000000000000 | 3ff0000000000000 | player().P.v_eps | 读真引擎位模式（t024_consts.json） |
| P_rear_k | V6 | `T024Consts.Get("P_rear_k")` | 3ff051eb851eb852 | 3ff051eb851eb852 | player().P.rear_k | 读真引擎位模式（t024_consts.json） |
| P_diff_k | V6 | `T024Consts.Get("P_diff_k")` | 3ff4cccccccccccd | 3ff4cccccccccccd | player().P.diff_k | 读真引擎位模式（t024_consts.json） |
| P_kerb_rear | V6 | `T024Consts.Get("P_kerb_rear")` | 3fc70a3d70a3d70a | 3fc70a3d70a3d70a | player().P.kerb_rear | 读真引擎位模式（t024_consts.json） |
| P_brake_rear | V6 | `T024Consts.Get("P_brake_rear")` | 3fd6666666666666 | 3fd6666666666666 | player().P.brake_rear | 读真引擎位模式（t024_consts.json） |
| P_kerb_pen | V6 | `T024Consts.Get("P_kerb_pen")` | 3fe0000000000000 | 3fe0000000000000 | player().P.kerb_pen | 读真引擎位模式（t024_consts.json） |
| P_grass_pen | V6 | `T024Consts.Get("P_grass_pen")` | 3ff0000000000000 | 3ff0000000000000 | player().P.grass_pen | 读真引擎位模式（t024_consts.json） |
| P_brake_wear | V6 | `T024Consts.Get("P_brake_wear")` | 3ff0000000000000 | 3ff0000000000000 | player().P.brake_wear | 读真引擎位模式（t024_consts.json） |
| P_draft_gain | V6 | `T024Consts.Get("P_draft_gain")` | 3ff0000000000000 | 3ff0000000000000 | player().P.draft_gain | 读真引擎位模式（t024_consts.json） |
| P_drag_k | V6 | `读位模式 0x3f6e14bdfd2630ee` | 3f6e14bdfd2630ee | 3f6e14bdfd2630ee | player().P.drag_k | 读位模式，同 |
| P_downforce_k | V6 | `T024Consts.Get("P_downforce_k")` | 3f9f694467381d7e | 3f9f694467381d7e | player().q14Balance.baseDownforce17 | 读真引擎位模式（t024_consts.json） |
| P_delta_max_rad | V6 | `T024Consts.Get("P_delta_max_rad")` | 3fddac670561bb4f | 3fddac670561bb4f | player().P.delta_max_rad（C# = LibmAtan2.Atan(0.5)，运行时计算，位模式另见下方"运行时计算项"） | 读真引擎位模式（t024_consts.json） |
| SL_gain | V6 | `T024Consts.Get("SL_gain")` | 3ff3333333333333 | 3ff3333333333333 | M2.SLIDE.gain | 读真引擎位模式（t024_consts.json） |
| SL_tau_up | V6 | `T024Consts.Get("SL_tau_up")` | 3fbeb851eb851eb8 | 3fbeb851eb851eb8 | M2.SLIDE.tau_up | 读真引擎位模式（t024_consts.json） |
| SL_tau_down | V6 | `T024Consts.Get("SL_tau_down")` | 3fd6666666666666 | 3fd6666666666666 | M2.SLIDE.tau_down | 读真引擎位模式（t024_consts.json） |
| SL_tau_cs | V6 | `T024Consts.Get("SL_tau_cs")` | 3fc1eb851eb851ec | 3fc1eb851eb851ec | M2.SLIDE.tau_cs | 读真引擎位模式（t024_consts.json） |
| SL_beta_ref | V6 | `T024Consts.Get("SL_beta_ref")` | 3fe0000000000000 | 3fe0000000000000 | M2.SLIDE.beta_ref | 读真引擎位模式（t024_consts.json） |
| SL_slide_drop | V6 | `T024Consts.Get("SL_slide_drop")` | 3fb47ae147ae147b | 3fb47ae147ae147b | M2.SLIDE.slide_drop | 读真引擎位模式（t024_consts.json） |
| SL_wear_rear | V6 | `T024Consts.Get("SL_wear_rear")` | 3fc3333333333333 | 3fc3333333333333 | M2.SLIDE.wear_rear | 读真引擎位模式（t024_consts.json） |
| SL_wear_from | V6 | `T024Consts.Get("SL_wear_from")` | 3fd999999999999a | 3fd999999999999a | M2.SLIDE.wear_from | 读真引擎位模式（t024_consts.json） |
| SL_lat_loss | V6 | `T024Consts.Get("SL_lat_loss")` | 3fc3333333333333 | 3fc3333333333333 | M2.SLIDE.lat_loss | 读真引擎位模式（t024_consts.json） |
| SL_drive_loss | V6 | `T024Consts.Get("SL_drive_loss")` | 3fc3333333333333 | 3fc3333333333333 | M2.SLIDE.drive_loss | 读真引擎位模式（t024_consts.json） |
| SL_ws_loss | V6 | `T024Consts.Get("SL_ws_loss")` | 3fd3333333333333 | 3fd3333333333333 | M2.SLIDE.ws_loss | 读真引擎位模式（t024_consts.json） |
| SL_drive_floor | V6 | `T024Consts.Get("SL_drive_floor")` | 3fe0000000000000 | 3fe0000000000000 | M2.SLIDE.drive_floor | 读真引擎位模式（t024_consts.json） |
| SL_scrub | V6 | `T024Consts.Get("SL_scrub")` | 3fe999999999999a | 3fe999999999999a | M2.SLIDE.scrub | 读真引擎位模式（t024_consts.json） |
| SL_k_wear | V6 | `T024Consts.Get("SL_k_wear")` | 3f589374bc6a7efa | 3f589374bc6a7efa | M2.SLIDE.k_wear | 读真引擎位模式（t024_consts.json） |
| SL_steer_couple | V6 | `T024Consts.Get("SL_steer_couple")` | 3fe0000000000000 | 3fe0000000000000 | M2.SLIDE.steer_couple | 读真引擎位模式（t024_consts.json） |
| SL_cs_frac | V6 | `T024Consts.Get("SL_cs_frac")` | 3fd0000000000000 | 3fd0000000000000 | M2.SLIDE.cs_frac | 读真引擎位模式（t024_consts.json） |
| SL_lat_share | V6 | `T024Consts.Get("SL_lat_share")` | 3fe0000000000000 | 3fe0000000000000 | M2.SLIDE.lat_share | 读真引擎位模式（t024_consts.json） |
| SL_spin_at | V6 | `T024Consts.Get("SL_spin_at")` | 3fe3d70a3d70a3d7 | 3fe3d70a3d70a3d7 | M2.SLIDE.spin_at | 读真引擎位模式（t024_consts.json） |
| SL_spin_rate | V6 | `T024Consts.Get("SL_spin_rate")` | 400999999999999a | 400999999999999a | M2.SLIDE.spin_rate | 读真引擎位模式（t024_consts.json） |
| SL_spin_decel | V6 | `T024Consts.Get("SL_spin_decel")` | 4022000000000000 | 4022000000000000 | M2.SLIDE.spin_decel | 读真引擎位模式（t024_consts.json） |
| SL_spin_end_v | V6 | `T024Consts.Get("SL_spin_end_v")` | 3ff8000000000000 | 3ff8000000000000 | M2.SLIDE.spin_end_v | 读真引擎位模式（t024_consts.json） |
| SL_spin_max | V6 | `T024Consts.Get("SL_spin_max")` | 4004cccccccccccd | 4004cccccccccccd | M2.SLIDE.spin_max | 读真引擎位模式（t024_consts.json） |
| SL_fade_v | V6 | `T024Consts.Get("SL_fade_v")` | 4008000000000000 | 4008000000000000 | M2.SLIDE.fade_v | 读真引擎位模式（t024_consts.json） |
| S_grass_grip | V6 | `T024Consts.Get("S_grass_grip")` | 3fe199999999999a | 3fe199999999999a | M2.SURFACE.grass_grip | 读真引擎位模式（t024_consts.json） |
| S_grass_roll | V6 | `T024Consts.Get("S_grass_roll")` | 4008000000000000 | 4008000000000000 | M2.SURFACE.grass_roll | 读真引擎位模式（t024_consts.json） |
| S_grass_lin | V6 | `T024Consts.Get("S_grass_lin")` | 3fe3333333333333 | 3fe3333333333333 | M2.SURFACE.grass_lin | 读真引擎位模式（t024_consts.json） |
| S_grass_ramp_v | V6 | `T024Consts.Get("S_grass_ramp_v")` | 3ff8000000000000 | 3ff8000000000000 | M2.SURFACE.grass_ramp_v | 读真引擎位模式（t024_consts.json） |
| W_k_force | V6 | `T024Consts.Get("W_k_force")` | 3f4adea897635e74 | 3f4adea897635e74 | M2.WEAR.k_force | 读真引擎位模式（t024_consts.json） |
| W_k_slip | V6 | `T024Consts.Get("W_k_slip")` | 3f889374bc6a7efa | 3f889374bc6a7efa | M2.WEAR.k_slip | 读真引擎位模式（t024_consts.json） |
| T_lin | V6 | `T024Consts.Get("T_lin")` | 3faeb851eb851eb8 | 3faeb851eb851eb8 | M2.TYRE.lin | 读真引擎位模式（t024_consts.json） |
| T_cliff_at | V6 | `T024Consts.Get("T_cliff_at")` | 3fe3333333333333 | 3fe3333333333333 | M2.TYRE.cliff_at | 读真引擎位模式（t024_consts.json） |
| T_cliff | V6 | `T024Consts.Get("T_cliff")` | 3fd3333333333333 | 3fd3333333333333 | M2.TYRE.cliff | 读真引擎位模式（t024_consts.json） |
| T_cliff_pow | V6 | `T024Consts.Get("T_cliff_pow")` | 3ff999999999999a | 3ff999999999999a | M2.TYRE.cliff_pow | 读真引擎位模式（t024_consts.json） |
| G1_slip_cap | V6 | `T024Consts.Get("G1_slip_cap")` | 3ff0000000000000 | 3ff0000000000000 | M2.G1.slip_cap | 读真引擎位模式（t024_consts.json） |
| G1_grip_use_cap | V6 | `T024Consts.Get("G1_grip_use_cap")` | 3ff8000000000000 | 3ff8000000000000 | M2.G1.grip_use_cap | 读真引擎位模式（t024_consts.json） |
| DIRTY_loss | V6 | `T024Consts.Get("DIRTY_loss")` | 3fd999999999999a | 3fd999999999999a | M2.DIRTY.loss | 读真引擎位模式（t024_consts.json） |
| DIRTY_wear | V6 | `T024Consts.Get("DIRTY_wear")` | 3fd6666666666666 | 3fd6666666666666 | M2.DIRTY.wear | 读真引擎位模式（t024_consts.json） |
| DAMAGE_aero_loss | V6 | `T024Consts.Get("DAMAGE_aero_loss")` | 3fe3333333333333 | 3fe3333333333333 | M2.DAMAGE.aero_loss | 读真引擎位模式（t024_consts.json） |
| DRAFT_max_reduction | V6 | `T024Consts.Get("DRAFT_max_reduction")` | 3fd3333333333333 | 3fd3333333333333 | M2.DRAFT.max_reduction | 读真引擎位模式（t024_consts.json） |
| TRACTION_ur_cap | V6 | `T024Consts.Get("TRACTION_ur_cap")` | 3ff07ae147ae147b | 3ff07ae147ae147b | M2.TRACTION.ur_cap | 读真引擎位模式（t024_consts.json） |
| EN_power_k | V6 | `T024Consts.Get("EN_power_k")` | 3feb333333333333 | 3feb333333333333 | M2.ENERGY.power_k | 读真引擎位模式（t024_consts.json） |
| EN_v_min | V6 | `T024Consts.Get("EN_v_min")` | 4008000000000000 | 4008000000000000 | M2.ENERGY.v_min | 读真引擎位模式（t024_consts.json） |
| EN_k_brake | V6 | `T024Consts.Get("EN_k_brake")` | 3fee666666666666 | 3fee666666666666 | M2.ENERGY.k_brake | 读真引擎位模式（t024_consts.json） |
| EN_k_coast | V6 | `T024Consts.Get("EN_k_coast")` | 3fcc28f5c28f5c29 | 3fcc28f5c28f5c29 | M2.ENERGY.k_coast | 读真引擎位模式（t024_consts.json） |
| EN_coast_v | V6 | `T024Consts.Get("EN_coast_v")` | 4010000000000000 | 4010000000000000 | M2.ENERGY.coast_v | 读真引擎位模式（t024_consts.json） |
| Q13_tempC_init | V6 | `T024Consts.Get("Q13_tempC_init")` | 404ed2bda4b62450 | 404ed2bda4b62450 | player().q13Tyre.tempC | 读真引擎位模式（t024_consts.json） |
| Q13_totalM | V6 | `T024Consts.Get("Q13_totalM")` | 4087d2be60827ac6 | 4087d2be60827ac6 | player().q13Tyre.totalM | 读真引擎位模式（t024_consts.json） |
| Q13_wearMul | V6 | `T024Consts.Get("Q13_wearMul")` | 3ff0cccccccccccd | 3ff0cccccccccccd | player().q13Tyre.wearMul | 读真引擎位模式（t024_consts.json） |
| Q13_perLap_T0 | V6 | `T024Consts.Get("Q13_perLap_T0")` | 3fc4fdf3b645a1cb | 3fc4fdf3b645a1cb | M2.q13Tyres.rules.perLap.T0 | 读真引擎位模式（t024_consts.json） |
| Q13_lowC | V6 | `T024Consts.Get("Q13_lowC")` | 4052c00000000000 | 4052c00000000000 | M2.q13Tyres.rules.lowC | 读真引擎位模式（t024_consts.json） |
| Q13_highC | V6 | `T024Consts.Get("Q13_highC")` | 405a400000000000 | 405a400000000000 | M2.q13Tyres.rules.highC | 读真引擎位模式（t024_consts.json） |
| Q13_warmS | V6 | `T024Consts.Get("Q13_warmS")` | 400e666666666666 | 400e666666666666 | M2.q13Tyres.rules.warmS | 读真引擎位模式（t024_consts.json） |
| Q13_coolS | V6 | `T024Consts.Get("Q13_coolS")` | 4022000000000000 | 4022000000000000 | M2.q13Tyres.rules.coolS | 读真引擎位模式（t024_consts.json） |
| Q13_careK | V6 | `T024Consts.Get("Q13_careK")` | 3ff1000000000000 | 3ff1000000000000 | player().q13Tyre.careK | 读真引擎位模式（t024_consts.json） |
| R9_plateauW | V6 | `T024Consts.Get("R9_plateauW")` | 3fe70a3d70a3d70a | 3fe70a3d70a3d70a | M2.Q18R9.plateauW | 读真引擎位模式（t024_consts.json） |
| R9_cliffW | V6 | `T024Consts.Get("R9_cliffW")` | 3fe8000000000000 | 3fe8000000000000 | M2.Q18R9.cliffW | 读真引擎位模式（t024_consts.json） |
| R9_v_lo | V6 | `T024Consts.Get("R9_v_lo")` | 403d800000000000 | 403d800000000000 | player().r9Taper.v_lo | 读真引擎位模式（t024_consts.json） |
| R9_v_hi | V6 | `T024Consts.Get("R9_v_hi")` | 4040800000000000 | 4040800000000000 | player().r9Taper.v_hi | 读真引擎位模式（t024_consts.json） |
| C_r12DraftK | V6 | `T024Consts.Get("C_r12DraftK")` | 3ff6666666666666 | 3ff6666666666666 | player().r12DraftK | 读真引擎位模式（t024_consts.json） |
| C_r7HarvK | V6 | `T024Consts.Get("C_r7HarvK")` | 3fef0a3d70a3d70a | 3fef0a3d70a3d70a | M2.q18R7.rules.leaderHarvestK（q18_r7.js:228 air() 写给领跑者） | 读真引擎位模式（t024_consts.json） |
| EN_E_init | V6 | `T024Consts.Get("EN_E_init")` | 4071580000000000 | 4071580000000000 | setup(): P.en.E = 0.50 * P.en.cap | 读真引擎位模式（t024_consts.json） |
| EN_cap | V6 | `T024Consts.Get("EN_cap")` | 4081580000000000 | 4081580000000000 | player().en.cap | 读真引擎位模式（t024_consts.json） |
| EN_hK | V6 | `T024Consts.Get("EN_hK")` | 3ff0000000000000 | 3ff0000000000000 | player().en.hK | 读真引擎位模式（t024_consts.json） |
| EN_dW | V6 | `T024Consts.Get("EN_dW")` | 0000000000000000 | 0000000000000000 | player().en.dW | 读真引擎位模式（t024_consts.json） |
| EN_dA | V6 | `T024Consts.Get("EN_dA")` | 0000000000000000 | 0000000000000000 | player().en.dA | 读真引擎位模式（t024_consts.json） |
| Q17_groundDf | V6 | `T024Consts.Get("Q17_groundDf")` | 3f7cac083126e979 | 3f7cac083126e979 | M2.q17Tune.current().groundDf | 读真引擎位模式（t024_consts.json） |
| xDragK | V6 | `T024Consts.Get("xDragK")` | 3fe8f5c28f5c28f6 | 3fe8f5c28f5c28f6 | M2.Q18R12.xDragK | 读真引擎位模式（t024_consts.json） |
| xLatOnK | V6 | `T024Consts.Get("xLatOnK")` | 3fdae147ae147ae1 | 3fdae147ae147ae1 | M2.Q18R12.xLatOnK | 读真引擎位模式（t024_consts.json） |
| xLatOffK | V6 | `T024Consts.Get("xLatOffK")` | 3fe199999999999a | 3fe199999999999a | M2.Q18R12.xLatOffK | 读真引擎位模式（t024_consts.json） |
| xKapMin | V6 | `T024Consts.Get("xKapMin")` | 3f96c16c16c16c17 | 3f96c16c16c16c17 | M2.Q18R12.xKapMin | 读真引擎位模式（t024_consts.json） |
| xOpenS | V6 | `T024Consts.Get("xOpenS")` | 3fd6666666666666 | 3fd6666666666666 | M2.Q18R12.xOpenS | 读真引擎位模式（t024_consts.json） |
| xCloseS | V6 | `T024Consts.Get("xCloseS")` | 3fbeb851eb851eb8 | 3fbeb851eb851eb8 | M2.Q18R12.xCloseS | 读真引擎位模式（t024_consts.json） |
| xAheadS | V6 | `T024Consts.Get("xAheadS")` | 3fdccccccccccccd | 3fdccccccccccccd | M2.Q18R12.xAheadS | 读真引擎位模式（t024_consts.json） |
| brakeDfK | V6 | `T024Consts.Get("brakeDfK")` | 3fbeb851eb851eb8 | 3fbeb851eb851eb8 | M2.Q18R12.brakeDfK | 读真引擎位模式（t024_consts.json） |
| xDfCutBase | V6 | `T024Consts.Get("xDfCutBase")` | 3fc70a3d70a3d70a | 3fc70a3d70a3d70a | M2.Q18R12.xDfCut | 读真引擎位模式（t024_consts.json） |
| harvestS | V6 | `T024Consts.Get("harvestS")` | 400199999999999a | 400199999999999a | M2.Q18R12.harvestS | 读真引擎位模式（t024_consts.json） |
| harvestK | V6 | `T024Consts.Get("harvestK")` | 3fd6666666666666 | 3fd6666666666666 | M2.Q18R12.harvestK | 读真引擎位模式（t024_consts.json） |
| runoffDecel | V6 | `T024Consts.Get("runoffDecel")` | 4028000000000000 | 4028000000000000 | M2.Q18R12.runoffDecel | 读真引擎位模式（t024_consts.json） |
| launchWinS | V6 | `T024Consts.Get("launchWinS")` | 3fd6666666666666 | 3fd6666666666666 | M2.Q18R11.launchWinS | 读真引擎位模式（t024_consts.json） |
| launchBoostS | V6 | `T024Consts.Get("launchBoostS")` | 3ff8000000000000 | 3ff8000000000000 | M2.Q18R11.launchBoostS | 读真引擎位模式（t024_consts.json） |
| launchBoostK | V6 | `T024Consts.Get("launchBoostK")` | 3ff4000000000000 | 3ff4000000000000 | M2.Q18R11.launchBoostK | 读真引擎位模式（t024_consts.json） |
| jumpPenS | V6 | `T024Consts.Get("jumpPenS")` | 3fd0000000000000 | 3fd0000000000000 | M2.Q18R11.jumpPenS | 读真引擎位模式（t024_consts.json） |
| h (dt) | V6 | `dt = h，来自 ref 的固定步长（1/120）` | - | 3f81111111111111 | M2.TIME.h_s | 局部变量 |
| cornerK0 | T023R12 | `T024Consts.Get("cornerK0")` | 3ff1eb851eb851ec | 3ff1eb851eb851ec | M2.Q18R12.cornerK0 | 读真引擎位模式（t024_consts.json） |
| cornerK1 | T023R12 | `T024Consts.Get("cornerK1")` | 3fc70a3d70a3d70a | 3fc70a3d70a3d70a | M2.Q18R12.cornerK1 | 读真引擎位模式（t024_consts.json） |
| cornerR0 | T023R12 | `T024Consts.Get("cornerR0")` | 403c000000000000 | 403c000000000000 | M2.Q18R12.cornerR0 | 读真引擎位模式（t024_consts.json） |
| cornerR1 | T023R12 | `T024Consts.Get("cornerR1")` | 4022000000000000 | 4022000000000000 | M2.Q18R12.cornerR1 | 读真引擎位模式（t024_consts.json） |
| gripLo | T023R12 | `T024Consts.Get("gripLo")` | 3fdccccccccccccd | 3fdccccccccccccd | M2.Q18R12.gripLo | 读真引擎位模式（t024_consts.json） |
| gripHi | T023R12 | `T024Consts.Get("gripHi")` | 3ff2666666666666 | 3ff2666666666666 | M2.Q18R12.gripHi | 读真引擎位模式（t024_consts.json） |
| axleBrokenK | T023R12 | `T024Consts.Get("axleBrokenK")` | 3fe999999999999a | 3fe999999999999a | M2.Q18R12.axleBrokenK | 读真引擎位模式（t024_consts.json） |
| axleWearK | T023R12 | `T024Consts.Get("axleWearK")` | 3fb999999999999a | 3fb999999999999a | M2.Q18R12.axleWearK | 读真引擎位模式（t024_consts.json） |
| laneFrac | T023R12 | `T024Consts.Get("laneFrac")` | 3fe0000000000000 | 3fe0000000000000 | M2.Q18R12.laneFrac | 读真引擎位模式（t024_consts.json） |
| relaxRate | T023R12 | `T024Consts.Get("relaxRate")` | 3feccccccccccccd | 3feccccccccccccd | M2.Q18R12.relaxRate | 读真引擎位模式（t024_consts.json） |
| hookU | T023R12 | `T024Consts.Get("hookU")` | 3fe7ae147ae147ae | 3fe7ae147ae147ae | M2.Q18R12.hookU | 读真引擎位模式（t024_consts.json） |
| kerbGripK | T023R12 | `T024Consts.Get("kerbGripK")` | 3ff11eb851eb851f | 3ff11eb851eb851f | M2.Q18R12.kerbGripK | 读真引擎位模式（t024_consts.json） |
| brakeUse | T023R12 | `T024Consts.Get("brakeUse")` | 3feb333333333333 | 3feb333333333333 | M2.Q18R12.brakeUse | 读真引擎位模式（t024_consts.json） |
| fastR | T023R12 | `T024Consts.Get("fastR")` | 4030000000000000 | 4030000000000000 | M2.Q18R12.fastR | 读真引擎位模式（t024_consts.json） |
| heatShedS | T023R12 | `T024Consts.Get("heatShedS")` | 4000000000000000 | 4000000000000000 | M2.Q18R12.heatShedS | 读真引擎位模式（t024_consts.json） |
| wallM | T023R12 | `T024Consts.Get("wallM")` | 3fa999999999999a | 3fa999999999999a | M2.Q18R12.wallM | 读真引擎位模式（t024_consts.json） |
| wallDecel | T023R12 | `T024Consts.Get("wallDecel")` | 4038000000000000 | 4038000000000000 | M2.Q18R12.wallDecel | 读真引擎位模式（t024_consts.json） |
| wallVFloor | T023R12 | `T024Consts.Get("wallVFloor")` | 4014000000000000 | 4014000000000000 | M2.Q18R12.wallVFloor | 读真引擎位模式（t024_consts.json） |
| wallYawK | T023R12 | `T024Consts.Get("wallYawK")` | 3fb47ae147ae147b | 3fb47ae147ae147b | M2.Q18R12.wallYawK | 读真引擎位模式（t024_consts.json） |
| uMaxR12 | T023R12 | `T024Consts.Get("uMaxR12")` | 3fea3d70a3d70a3d | 3fea3d70a3d70a3d | M2.Q18R12.uMax | 读真引擎位模式（t024_consts.json） |
| R11_uMax | T023R12 | `T024Consts.Get("R11_uMax")` | 3fed70a3d70a3d71 | 3fed70a3d70a3d71 | M2.Q18R11.uMax | 读真引擎位模式（t024_consts.json） |
| kapSmoothM | T023R12 | `T024Consts.Get("kapSmoothM")` | 4018000000000000 | 4018000000000000 | M2.Q18R12.kapSmoothM | 读真引擎位模式（t024_consts.json） |
| duRate | T023R12 | `T024Consts.Get("duRate")` | 3ffa666666666666 | 3ffa666666666666 | M2.Q18R11.duRate | 读真引擎位模式（t024_consts.json） |
| duEase | T023R12 | `T024Consts.Get("duEase")` | 3fb47ae147ae147b | 3fb47ae147ae147b | M2.Q18R11.duEase | 读真引擎位模式（t024_consts.json） |
| olK0 | T023R12 | `T024Consts.Get("olK0")` | 3ff0cccccccccccd | 3ff0cccccccccccd | M2.Q18L12.old.olK0 | 读真引擎位模式（t024_consts.json） |
| olSpan | T023R12 | `T024Consts.Get("olSpan")` | 3fc999999999999a | 3fc999999999999a | M2.Q18L12.old.olSpan | 读真引擎位模式（t024_consts.json） |
| tauUp | T023R12 | `T024Consts.Get("tauUp")` | 3fc3333333333333 | 3fc3333333333333 | M2.Q18L12.old.tauUp | 读真引擎位模式（t024_consts.json） |
| tauDn | T023R12 | `T024Consts.Get("tauDn")` | 3feccccccccccccd | 3feccccccccccccd | M2.Q18L12.old.tauDn | 读真引擎位模式（t024_consts.json） |
| steerCut | T023R12 | `T024Consts.Get("steerCut")` | 3fe199999999999a | 3fe199999999999a | M2.Q18L12.old.steerCut | 读真引擎位模式（t024_consts.json） |
| steerRampS | T023R12 | `T024Consts.Get("steerRampS")` | 0000000000000000 | 0000000000000000 | M2.Q18L12.old.steerRampS | 读真引擎位模式（t024_consts.json） |
| gripLock | T023R12 | `T024Consts.Get("gripLock")` | 3fd3333333333333 | 3fd3333333333333 | M2.Q18L12.old.gripLock | 读真引擎位模式（t024_consts.json） |
| scrubMax | T023R12 | `T024Consts.Get("scrubMax")` | 4034000000000000 | 4034000000000000 | M2.Q18L12.old.scrubMax | 读真引擎位模式（t024_consts.json） |
| scrubVLo | T023R12 | `T024Consts.Get("scrubVLo")` | 4018000000000000 | 4018000000000000 | M2.Q18L12.old.scrubVLo | 读真引擎位模式（t024_consts.json） |
| AX_frontBrake | T023R12 | `T024Consts.Get("AX_frontBrake")` | 3fa374bc6a7ef9db | 3fa374bc6a7ef9db | M2.axle7Rules.frontBrake | 读真引擎位模式（t024_consts.json） |
| AX_frontCorner | T023R12 | `T024Consts.Get("AX_frontCorner")` | 3f613404ea4a8c15 | 3f613404ea4a8c15 | M2.axle7Rules.frontCorner | 读真引擎位模式（t024_consts.json） |
| AX_warn | T023R12 | `T024Consts.Get("AX_warn")` | 3fe70a3d70a3d70a | 3fe70a3d70a3d70a | M2.axle7Rules.warn | 读真引擎位模式（t024_consts.json） |
| wearK | T023R12 | `读位模式 0x3ff08b2009ff3c80` | 3ff08b2009ff3c80 | 3ff08b2009ff3c80 | player().wearK | 读位模式，同 |
| careK15 | T023R12 | `读位模式 0x3ff1a403789facb1` | 3ff1a403789facb1 | 3ff1a403789facb1 | player().axleCare15.k | 读位模式，同 |
| oldCareK | T023R12 | `读位模式 0x3ff08b2009ff3c80` | 3ff08b2009ff3c80 | 3ff08b2009ff3c80 | player().axleCare15.oldCareK | 读位模式，同 |
| wear_rate | T023R12 | `T024Consts.Get("wear_rate")` | 3ff2666666666666 | 3ff2666666666666 | player().P.wear_rate | 读真引擎位模式（t024_consts.json） |
| brake_max | T023R12 | `T024Consts.Get("brake_max")` | 401c000000000000 | 401c000000000000 | player().P.brake_max | 读真引擎位模式（t024_consts.json） |
| halfW | T023R12 | `T024Consts.Get("halfW")` | 3fd8000000000000 | 3fd8000000000000 | M2.CAR_BODY.width / 2 | 读真引擎位模式（t024_consts.json） |
| bodyCx | T023R12 | `T024Consts.Get("bodyCx")` | 3fe0000000000000 | 3fe0000000000000 | M2.CAR_BODY.body_center[0] | 读真引擎位模式（t024_consts.json） |
| DS | T022Track | `T024Consts.Get("DS")` | 3ff0000000000000 | 3ff0000000000000 | 格距（场景常数 = 1） | 读真引擎位模式（t024_consts.json） |
| HW | T022Track | `T024Consts.Get("HW")` | 4010cccccccccccd | 4010cccccccccccd | r.T.HW | 读真引擎位模式（t024_consts.json） |
| KERB_W | T022Track | `T024Consts.Get("KERB_W")` | 3fe0000000000000 | 3fe0000000000000 | track.js:348 KERB_W | 读真引擎位模式（t024_consts.json） |
合计 154 项：十进制字面量且同 0；差 0；读位模式且同 4；读位模式但不同 0；读 t024_consts.json 149；未解析 0。
