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

