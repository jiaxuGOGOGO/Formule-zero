# Port Map — 移植对照表

## carStepG1 主循环（sim.js:290-473）

| 公式块 | JS 文件:行 | C# 文件:行 | 已实现 | 首个分歧 tick | 备注 |
|---|---|---|---|---|---|
| 转向（无 sa） | sim.js:294-298 | MultiTickProbeV4.cs:308-321 | ✓ | — | |
| 转向（有 sa） | sim.js:296-298 | MultiTickProbeV4.cs:313-317 | ✓ | — | 从 t011_ctrls.json 读 sa.cap/rin/rout |
| 离路惩罚 n4 | sim.js:299 | MultiTickProbeV4.cs:329-330 | ✓ | — | |
| mu 计算（无 wx/sdr） | sim.js:305 | MultiTickProbeV4.cs:341-342 | ✓ | — | 用 q13Tyre.gripK |
| mu 计算（有 wx/sdr） | sim.js:306-310 | — | ✗ | — | T-004 中 wx=undefined, sdr=0 → 不走此分支 |
| **r12DfCut** | sim.js:313 | — | **✗ 缺口** | **8** | q18R12.wall 每 tick 递增，tick 8 入口=0.008571；C# 未实现 |
| r12GripK / r12DfAdd | sim.js:312,314 | — | ✗ | — | T-004 中 r12GripK=0, r12DfAdd=0 |
| r11Launch 乘法 | sim.js:316 | MultiTickProbeV4.cs:345 | ✓ | — | 从 t012_entry.json 读 |
| turbo 功率 | sim.js:317 | — | ✗ | — | P.turbo=0, 不走 |
| energy power_k | sim.js:324 | MultiTickProbeV4.cs:353 | ✓ | — | Wp *= 0.85 |
| energy deploy/taper | sim.js:328-334 | MultiTickProbeV4.cs:357-375 | ✓ | — | dW=0 → eDep=false → 不走 |
| old ers | sim.js:336-337 | — | ✗ | — | ers_cap=0, 不走 |
| ot (超车能量) | sim.js:338-339 | — | ✗ | — | otOn=0, 不走 |
| QS (同步部署) | sim.js:341-342 | — | ✗ | — | en.qs=false, 不走 |
| vRev | sim.js:344-345 | MultiTickProbeV4.cs:383 | ✓ | — | |
| aD/absD (转向加速度) | sim.js:346 | MultiTickProbeV4.cs:386-388 | ✓ | — | |
| rearBudget | sim.js:347-348 | MultiTickProbeV4.cs:391-392 | ✓ | — | |
| dk (差速负载) | sim.js:349 | MultiTickProbeV4.cs:393 | ✓ | — | turbo_kick=0 |
| aReq (throttle) | sim.js:351-353 | MultiTickProbeV4.cs:396-399 | ✓ | — | 含 tv 渐变 |
| aReq (brake) | sim.js:355 | MultiTickProbeV4.cs:400-401 | ✓ | — | 含 bv 渐变 |
| aReq (coast) | sim.js:356 | MultiTickProbeV4.cs:402-403 | ✓ | — | |
| TC 牵引辅助 | sim.js:357-361 | MultiTickProbeV4.cs:406-411 | ✓ | — | TractionCap with ur_cap=1.03 |
| q13Tyre driveK | sim.js:362 | MultiTickProbeV4.cs:414 | ✓ | — | |
| r11Lock | sim.js:363 | — | ✗ | — | T-004 中 undefined |
| aTyre clamp | sim.js:364 | MultiTickProbeV4.cs:417 | ✓ | — | |
| q16 paid traction | sim.js:365-376 | MultiTickProbeV4.cs:420-430 | ✓ | — | eDep=false → 不走 |
| axle7 | sim.js:377-400 | — | ✗ | — | C# 不实现 |
| 摩擦圆 | sim.js:401-403 | MultiTickProbeV4.cs:434-437 | ✓ | — | |
| 滑移层 (ur/aLat/drive) | sim.js:405-409 | MultiTickProbeV4.cs:440-445 | ✓ | — | |
| resist | sim.js:410 | MultiTickProbeV4.cs:448-452 | ✓ | — | 含 q11Physics×1.10, r12DraftK |
| axle7 deploy gain | sim.js:411-424 | — | ✗ | — | C# 不实现 |
| 位置积分 | sim.js:425-429 | MultiTickProbeV4.cs:454-459 | ✓ | — | |
| 磨损 (q13Tyre) | sim.js:431 | MultiTickProbeV4.cs:462 → Q13Integrate | ✓ | — | |
| 磨损 (旧公式) | sim.js:432 | — | ✗ | — | q13Tyre 开着 → 不走 |
| beta 更新 | sim.js:433-448 | MultiTickProbeV4.cs:466-487 | ✓ | — | |
| turbo boost | sim.js:457-460 | — | ✗ | — | turbo=0 |
| old ers harvest | sim.js:461-464 | — | ✗ | — | ers_cap=0 |
| enAcct | sim.js:465 | MultiTickProbeV4.cs:490 → EnAcct | ✓ | — | |
| deploy/aLat/aLon/slip/mu/gripUse | sim.js:466-468 | MultiTickProbeV4.cs:493-498 | ✓ | — | |

## 外部系统（_substep 内、carStepG1 外）

| 公式块 | JS 文件:行 | C# 文件:行 | 已实现 | 首个分歧 tick | 备注 |
|---|---|---|---|---|---|
| q14Balance.prepare → hardware | q14_balance.js:20-31 | — | ✗ | — | C# 用原始 P.P 值 (baseAccel=7.08) |
| q14Balance.prepare → duelBoost | q14_balance.js:87-101 | — | ✗ | — | T-004 中 duelBoost=0 → P 不变 |
| q14Balance.prepare → groundDownforce | q14_balance.js:38 + q17_tune.js:18-23 | MultiTickProbeV4.cs:181-184 | ✓ | — | GroundDownforce(v) |
| q13Tyres.prepare → publish | q13_tyres.js:61-68 | MultiTickProbeV4.cs:753 Q13Publish | ✓ | — | 在 carStepG1 前调用 |
| q13Tyres.integrate | q13_tyres.js:70-97 | MultiTickProbeV4.cs:209-238 Q13Integrate | ✓ | — | |
| q13Tyres.publish (thermalK) | q13_tyres.js:43 | MultiTickProbeV4.cs:198-200 | ✓ | — | |
| q13Tyres.publish (wearGrip9) | q13_tyres.js:33-38 | MultiTickProbeV4.cs:182-191 WearGrip9 | ✓ | — | |
| q13Tyres.publish (gripK) | q13_tyres.js:44 | MultiTickProbeV4.cs:202 | ✓ | — | 不含 r7s.gripK×（=1） |
| setSurface (out/kerb) | sim.js:1447 | — | ✗ | — | C# 不实现赛道坐标 |
| ctrl.sa (速度感应转向) | sim.js:1417 / sim.js:2066-2079 | — | ✗ | — | 从 t011_ctrls.json 读取 |
| ctrl.tc (牵引辅助) | sim.js:1419 | — | ✗ | — | 从 t011_ctrls.json 读取 |
| ctrl (输入处理) | sim.js:1411-1412 | — | ✗ | — | 从 t011_ctrls.json 读取 |
| enAcct (energy 记账) | sim.js:477-490 | MultiTickProbeV4.cs:504-519 EnAcct | ✓ | — | |

## T-020 新发现的缺口

| 公式块 | JS 文件:行 | C# | 状态 | 说明 |
|---|---|---|---|---|
| **r12DfCut** | sim.js:313 + q18_r12.js:234,399 | — | **✗ 缺口** | 每 tick 由 q18R12 设置，tick 7-48 线性递增到 0.18 封顶，tick 361-374 衰减归零 |
| **q18R7.wear** | q13_tyres.js:93 + q18_r7.js:238-245 | — | **— 本窗口贡献恒 0（T-021 更正）** | c.r7s 存在时 dw += dw0 × R7.heatWearK × h；此窗口 h≡0，Σextra=0 |

### r12DfCut 600 tick 序列

| tick 区间 | 行为 | 值范围 |
|---|---|---|
| 0-6 | undefined | — |
| 7-48 | 每 tick +0.004286 (=3/700) | 0.004286 → 0.1800 |
| 48-360 | 封顶 | 0.1800 |
| 361-374 | 每 tick -0.0125 | 0.1675 → 0.005 |
| 375-599 | 归零 | 0.000 |

触发条件：`q18R12` 系统在 `spec.q18_r12=true` 且 `r11.r12=true` 时激活。
赋值：`c.r12DfCut = D.xDfCut × S.aero`（q18_r12.js:234,399）。
复位：`idle()` 时归零（q18_r12.js:251）。

### q18R7.wear (磨损额外项)

`dw = dw0 + dw0 × R7.heatWearK × r7s.h`（有 `R7.wearBudget × base` 上限）。
c.r7s 在 T-004 中存在（`h=0, gripK=1, base=5.78e-8, extra=0`）。
当 `h=0` 时 `extra = dw0 × 0 = 0` → 不影响 dw。
但 `q.base += dw0` 会累积 → 后续 tick `room` 增大 → 若 `h` 变非零则 extra > 0。

### tick 对齐规则（T-021 按值重验，覆盖 T-020 的写法）

- ref（`html/qa/t004_state_run1.jsonl`）里 `tick = N` 那一行 = setup 完成后**第 N+1 次** `advanceToTick(r.k+1)` 返回后的玩家车输出。
  例：`tick = 7` = 第 8 次；`tick = 8` = 第 9 次。
- 这是按值验证出来的，不是按调用次数推断：对 ref 每一行 N，在真引擎逐次 advance 的输出里找 21 个字段逐位（IEEE hex）全同的那一次，N = 0,1,2,7,8,9,15,29 都恰好唯一命中第 N+1 次（`html/qa/t021_replay.txt` 第 0 节）。
- 同一 tick 内 `_substep` 恰好 1 次（600 个 advance min=max=1），`_postGrid`（写 `c.s`/`c.lat`/`c.dist`）在 `_substep` 之后、同一次 advance 内。
- 快照重放口径：取"第 N+1 次 advance 之后"的状态为 tick N 的输出快照；喂 tick N+1 的输入后调一次 `_substep`（再加 `_postGrid` 得到 s/lat），对 ref 第 N+1 行。
- ref 只有 21 列，没有 `kerb` / `draft` / `boost`；这三列的期望值取真引擎逐 tick 输出（`qa/expect/t021_extra_out.json`）。

### T-021 更正与结论

- **q18R7.wear 缺口撤回**：此窗口内 `r7s.h` 恒为 0，Σextra = 0，对 wear 的贡献恒为 0.0000%（`t021_probe.txt` ③）。上表"✗ 缺口"不成立；仅当 `h > 0`（表面热）时才需要它。
- **r12DfCut**：C# 仍是按真引擎记录值逐 tick 喂入（`expect/t021_entry.json`），未自算；它是 `S.aero`（开度 0..1，每步 +h/xOpenS 封顶 1 / −h/xCloseS 夹零）× xDfCut，逐位复核 600 tick 全同。触发条件与全部原文见 `docs/receipts/T-021.md`。
- **libm 级差异**（逐位对齐必需，C# 默认写法会差 1ulp）：`-Math.expm1(-dt/tau)`（fdlibm 移植）、`Math.hypot`（V8 缩放 + Kahan 算法）、十进制解析（Mono `double.Parse` 对 `6.892867533757705` 错 1ulp，需精确解析）。
- 全序列（C# V5，draft 注入 + expm1 + V8 hypot，TOL=0）：600 tick × 20 字段 **逐位全同，fails=0**。单独关任一开关都不全同（见回执消融表）。

## T-023：R12 控制器系数搬进 C#（自算，不喂入）

### 边界规则

**外部输入 = 驾驶员指令 + 环境；必须自算 = 进入 car step 的车体、轮胎、空气状态。**

- 外部输入：踏板 / 转向 / bv / tv（来自 ctrl）、键事件、环境（路面、旁车的 draft / r7Tow）。
- 自算：任何写进车体、再被 `carStepG1` 读取的量，包括控制器"替物理准备好"的系数（aero 三系数、ol、hook → r12GripK、r12ShedK、launch、runoff、harvest）。
- 不因此把整个 `playerCtl` 搬进来：踏板状态机、转向、刹车分配仍读 ctrl。
- 依据与代码内说明：`T023R12.cs:4-7`。

### 四个新入参

C# 写入点统一在 `MultiTickProbeV6.cs:916`（`c.r12GripK = …; c.r11Lock = …; c.r12Scrub = …; c.r12ShedK = …`），由 `T023R12` 在每 tick 的 playerCtl 阶段算出；车体字段声明在 `MultiTickProbeV6.cs:163`。

| 入参 | 公式 | JS 文件:行（定义） | C# 文件:行（计算） | JS 消费点 | C# 消费点 |
|---|---|---|---|---|---|
| `r12Scrub` | `ol > 0 ? scrubMax × ol × clamp((v − scrubVLo)/6, 0, 1) : 0`（scrubMax=20，scrubVLo=6） | q18_r12.js:210 | T023R12.cs:212 | sim.js:410（`+ (c.r12Scrub \|\| 0)`，进 resist） | MultiTickProbeV6.cs:492 |
| `r11Lock` | `ol > 0 ? gripLock × ol : 0`（gripLock=0.30） | q18_r12.js:209 | T023R12.cs:211 | sim.js:363（`mu *= 1 − r11Lock × 0.45`） | MultiTickProbeV6.cs:447-448 |
| `r12GripK` | `hook ? kerbGripK : 0`（kerbGripK=1.07） | q18_r12.js:105 | T023R12.cs:159 | sim.js:312（`mu *= r12GripK`） | MultiTickProbeV6.cs:374-375 |
| `r12ShedK` | `Sk ? heatShedS : 1`（heatShedS=2.0） | q18_r12.js:228 | T023R12.cs:236 | q18_r7.js:276（散热加速） | **无**（本 spec 无 `c.r7s`，只算不消费） |

`ol` 的来源（两个入参共用）：`olT = W && !Sk && !guard && nearArc != 0 && v > 8 ? clamp((over − olK0)/olSpan, 0, 1) : 0`；`ol += (olT − ol) × (1 − exp(−h / (olT > ol ? tauUp : tauDn)))`，`ol < 1e-4` 归零。JS q18_r12.js:193-212，C# T023R12.cs:208-210。常数取 `Q18L12.old`（olK0=1.05，olSpan=0.20，tauUp=0.15，tauDn=0.90），因为 T-004 spec 没有 `q18_ol13` 键（真引擎实测 `L12of = old`）。

`hook` 的来源：`hook = insKey && u × ins ≥ hookU && v > 6 ? 1 : 0`（hookU=0.74）。JS q18_r12.js:104，C# T023R12.cs:158（T-024 起窗口 3 覆盖置位分支，见下方 T-024 节）。~~置位分支未被检验~~（T-024 更正：窗口 3 起检验，见下）。

### 同时补上的口径与缺口（此前表里标 ✗ 的项）

| 公式块 | JS 文件:行 | C# 文件:行 | 状态 | 备注 |
|---|---|---|---|---|
| r12GripK / r12DfAdd（carStepG1 内） | sim.js:312,314 | MultiTickProbeV6.cs:374-375 | ✓（r12GripK） | r12DfAdd 在 T-022 已自算 |
| r11Lock（carStepG1 内） | sim.js:363 | MultiTickProbeV6.cs:447-448 | ✓ | 上文 |
| axle7 前轴累积 | sim.js:451-454 | T023R12.cs:239-256，调用 MultiTickProbeV6.cs:536-537 | ✓（只做前轴） | 只为 `q18_r12.js:51` 的 `gripK` 的 `axK` 服务，不直接进 mu；后轴、deploy gain（sim.js:411-424）仍未实现 |
| gripK(c) | q18_r12.js:50-55 | T023R12.cs:180-185 | ✓ | `tyreGrip × axK × (1 − dmgG)`，夹在 [0.45, 1.15] |
| 软墙 wall() | q18_r12.js:254-261 | T023R12.cs:259-272，调用 MultiTickProbeV6.cs:873 | ✓ | carStepG1 之后、`_postGrid` / setSurface 之前；只在 \|lat\| > HW + 0.05 时动 x / y / th / v |
| kerb 计数 | — | T022Track.cs `KerbAt`；MultiTickProbeV6.cs:887 | ✓ | 82683 点 0 不一致 |
| 包络线 vin / vopt / vout / kap（float32） | q18_r11.js:26-46 | T023R12.cs:62-99 | ✓ | 763 点 × 4 逐位 |
| vSafeUi / kapAt | q18_r11.js:58-61 | T023R12.cs:102-109 | ✓ | 15606 采样逐位 |
| 起点参数化 | — | MultiTickProbeV6.cs（`T023_WINDOW`） | ✓ | 默认仍是窗口 1 |

### 本次未搬（仍读 ctrl / 不进物理）

踏板状态机、rescue、risk / tB（只给 HUD）、follow / geo（场上只有玩家）、S.lock 分支（N12 路径不走）、pulse（无 E 键）。

### 结果

窗口 1（T-004）与窗口 2（T1 发卡弯，s=norm(210)，v=22）默认配置均 600 tick × 21 列，TOL=0，fails=0。窗口 2 的 vMax=26.22（要求 ≥30，**未覆盖**）；`r12Scrub` +1 ulp 的负对照未被捕获（盲区）。详见 `docs/receipts/T-023.md`。

## T-024：窗口 3、tiered 转向、hook 分支表、常数位模式

### 1. 窗口 3（v=30 + 内侧键压 kerb）
起点 s=norm(200)、v=30；键序列：W(0) → ArrowLeft(110..190) → 松 W 按 S(170..210) → W(210)。三个窗口默认配置均 600 tick × 21 列、TOL=0、fails=0。

### 2. 本轮发现并改掉的一处 T-023 的错误
`q18_r12.js:91` 的 `tiered = channels.on(r,'steering')`：`q18.3.steering` 默认 true（config.js:860；真引擎实测）。T-023 的 `StepULaneAndHook` 注释写"tiered 分支不走"是**错的**：窗口 1/2 没有 A/D 键，`dir==0`，该分支从没被执行，所以没暴露。窗口 3 第一次按 ArrowLeft 就出现分歧（tick 110 的 `u`：C# 1.36e-3，真引擎 3.65e-2）。
修正：移植 `q18_inputs.js:7-13 steering(r,dir)` 的档位（按住 <18 tick = 0.45，≤48 = 0.72，其后 1）→ `T023R12.cs:171 Steering`；`u` 在 dir≠0 时按 `q18_r12.js:100`（`S.u += (dir·uMax·steerTier − S.u)·k`）更新 → `T023R12.cs:156`；`vsAt` 的 `uT` 分支（`q18_r12.js:121-123`）→ `T023R12.cs:196-200`。修正后 11 个 R12 量 594 tick 逐位对齐（`t024_r12cmp.cjs`：u / hook / gk / vAhead / ol / olT / r11Lock / r12Scrub / r12GripK / r12ShedK / axFront 全部 0 不同）。

### 3. `hook` 所有分支（q18_r12.js:90-105 + 121-123）：测了哪些、没测哪些
计数来自 `T023R12.HookBr`（诊断，不影响计算），输出在 `t023_v6_win{2,3}.txt` 的 `hook-branch[..]` 行。

| 分支 | JS | 窗口 2 | 窗口 3 | 判定 |
|---|---|---|---|---|
| ins==0（直道，insKey=false） | q18_r12.js:103 | 459 | 485 | 已测 |
| ins>0，A 未按 | :103 | 135 | 81 | 已测 |
| ins>0，A 按住，u·ins < hookU(0.74) | :104 | 0 | 7 | 已测（仅窗口 3） |
| ins>0，A 按住，u 够，v ≤ 6 | :104 | 0 | 0 | **未测** |
| ins>0，hook=1（r12GripK=1.07） | :104-105 | 0 | 21 | 已测（仅窗口 3） |
| ins<0（右弯），D 未按 | :103 | 0 | 0 | **未测**（loopGP 的 T3 是右弯，参考序列没走到） |
| ins<0，D 按住（三种子情形） | :103-104 | 0 | 0 | **未测** |
| A 与 D 同时按住 | :90 | 0 | 0 | **未测** |
| u 更新：dir==0（松弛） | :93-99 | 594 | 514 | 已测 |
| u 更新：dir=+1（A，tiered） | :100 | 0 | 80 | 已测（仅窗口 3） |
| u 更新：dir=−1（D，tiered） | :100 | 0 | 0 | **未测** |
| steerTier 0.45 / 0.72 / 1 | q18_inputs.js:11 | 0 / 0 / 0 | 18 / 31 / 31 | 已测（仅窗口 3） |
| `vsAt` 的 `ui >= hookU` 分支（用 sqH） | :123 | — | 窗口 3 的 vAhead 594 tick 逐位同 | 已测（含在 vAhead 里） |
| tiered=false 的 clamp 分支（:101） | :101 | 不走（q18.3.steering 默认开） | 不走 | 本配置下不可达 |

**窗口 3 之后仍未测的 hook 分支**：右弯（ins<0）整条、D 键、A+D 同按、v≤6 时的置位。（T-025 更正：窗口 4 已全部走到，见下方 T-025 节；上表"未测"各行以 T-025 节为准。）

### 4. `r12ShedK`：只算不消费
`r12ShedK = Sk ? heatShedS(2.0) : 1`（q18_r12.js:228；C# T023R12.cs:236）。**只有 q18_r7.js:276 读它**（`dn = R7.kDn · … · (c.r12ShedK || 1) · q.h`，表面热散热速率）。本 spec 没有 `c.r7s`（q18_r7 的车表面热对象），所以 C# 里**没有消费方**：这个量被算、被逐位对齐（594 tick 0 不同），但它不进 21 列比对集的任何一列，也不影响任何物理量。如果以后 spec 打开 q18_r7 的表面热（`c.r7s`），必须在 V6 里补消费方，否则会静默偏离。

### 5. 常数位模式
见 `docs/physics-params.md` 的"T-024：常数位模式审计"一节。结论：154 项常数里没有再差 ulp 的；所有物理常数现在都读真引擎运行时的位模式（`T024Consts.Get`，数据 `html/qa/expect/t024_consts.json`），C# 里不再有十进制字面量声明的物理常数。

## T-025：窗口 4（右弯 T3 + D 键 + A+D 同按 + v≤6 置位）

### 1. 窗口 4
起点 s=norm(447)、v=5（loopGP 的 T3 入口，T3 是右弯 s=450..466，T4 是左弯 s=481..496；用 `html/qa/t025_scout.cjs` 查的 kap 符号）。键序列（`t025_input.jsonl`，写死）：ArrowRight(0..210) → W(70..150) → ArrowLeft(90..100，与 ArrowRight 重叠) → W(270..285) → ArrowLeft(320..590) → W(340..355)。`T023_WINDOW=4`，输入前缀 `t025_`。三个旧窗口默认配置回归不变（600×21 fails=0，输出文件 sha 与改动前相同）。

### 2. hook 分支表（窗口 4 的 C# `HookBr` 计数，输出在 `t023_v6_win4.txt`）

| 分支 | JS | 窗口 4 | 判定 |
|---|---|---|---|
| ins<0（右弯），D 未按 | q18_r12.js:103 | 134 | 已测 |
| ins<0，D 按住，u·ins < hookU | :104 | 119 | 已测 |
| ins<0，D 按住，u 够，v ≤ 6 | :104 | 34 | 已测 |
| ins<0，hook=1（r12GripK=1.07） | :104-105 | 51 | 已测 |
| ins>0，A 按住，u 够，v ≤ 6 | :104 | 30 | 已测 |
| ins>0，hook=1 | :104-105 | 63 | 已测 |
| A 与 D 同时按住（dir=0） | :90 | 10 | 已测（这 10 tick 在弯内，ins≠0） |
| u 更新：dir=−1（D，tiered） | :100 | 194 | 已测 |
| steerTier 0.45 / 0.72 / 1 | q18_inputs.js:11 | 54 / 93 / 317 | 已测 |
| ins>0，A 按住，u·ins < hookU | :104 | 0 | **窗口 4 未走到**（窗口 3 已测 7 tick） |

### 3. 窗口 4 没覆盖的
`ol` / `olT` / `r11Lock` / `r12Scrub` 全程 0（v≤8.7，没有过载），所以这四个量在窗口 4 里**没被检验**（窗口 2/3 已检验）。窗口 4 没有 kerb / out（`kerbPos=0`、`outPos=0`）、`r12DfAdd` 也是 0。窗口 4 不覆盖高速（vMax=8.66）。

### 4. 直比
窗口 4 的 11 个 R12 量 594 tick 与真引擎按 hex 逐 tick 直比（`t024_r12cmp.cjs`，trace=`html/qa/expect/t025_r12trace.jsonl`）：0 不同。

### T-025 起的文件命名规则与"文件 → 哪一轮产物"表

V6 的所有输出统一为 `<TAG>_<种类>_win<N>`，`TAG` 是 `MultiTickProbeV6.cs` 里的常量（T-025 起 = `t025`），窗口 1 也带 `win1`。下一轮只改一处常量，不会再有"新一轮覆盖上一轮的同名文件"。输入（参考序列）文件名带**造它那一轮**的 T 号，不跟着 TAG 走。

| 窗口 | 起点 | 输入（造于） | V6 输出（T-025 轮） |
|---|---|---|---|
| 1 | s=15 v=0 | `t004_*` / `t011_ctrls.json` / `t022_env.json`（T-004 / T-011 / T-022） | `t025_v6_win1.txt`、`t025_cs_r12dump_win1.tsv`、`expect/t025_cs_aero_win1.tsv`、`expect/t025_cs_ctl7_win1.tsv` |
| 2 | s=210 v=22 | `t023_*`（T-023） | `…_win2` 同上 |
| 3 | s=200 v=30 | `t024_*`（T-024） | `…_win3` 同上 |
| 4 | s=405 v=25 | `t025_*`（T-025，规格窗口 4：右弯 T3） | `…_win4` 同上 |
| 5 | s=447 v=5 | `t025w5_*`（T-025，上一轮误占 `t025_` 前缀的序列，改名保留） | `…_win5` 同上 |

| 旧文件 | 是哪一轮的产物 | 处理 |
|---|---|---|
| `t023_v6_win1/2/3.txt` | T-024 的三窗口输出（T-025 重跑后内容 sha 不变） | `git mv` 为 `t025_v6_win1/2/3.txt` |
| `t023_cs_r12dump_win2/3.tsv`、`expect/t024_cs_aero_win1/2/3.tsv` | T-024 | 同上改为 `t025_…` |
| `t022_v6.txt`、`t022_v6_*.txt`、`expect/t022_cs_aero.tsv` | T-022（窗口 1 的旧默认输出名，无窗口号，这是 T-023/T-024 里覆盖事故的来源） | 保留原样不动；V6 不再写这些名字 |
| `t023_v6_win2_neg_*.txt`、`t022_v6_neg*.txt`、`t022_v6_abl_*.txt` | T-022 / T-023 的负对照与消融 | 保留；V6 负对照现在写 `t025_v6_win<N>_neg<tag>.txt` |

## 范围三数（T-016 交付）

- **首次分歧 tick**: 8
- **分歧字段数**: 12 / 20
- **分段最大绝对差**: [0-99]=1.83e-1 [100-199]=1.01e+0 [200-299]=1.78e+0 [300-399]=2.28e+0 [400-499]=4.05e+0 [500-599]=1.80e+1
- **误差模式**: 从 tick 8 起单调放大（非突变），主要来自 mu 累积偏移
