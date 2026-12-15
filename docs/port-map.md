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

## 范围三数（T-016 交付）

- **首次分歧 tick**: 8
- **分歧字段数**: 12 / 20
- **分段最大绝对差**: [0-99]=1.83e-1 [100-199]=1.01e+0 [200-299]=1.78e+0 [300-399]=2.28e+0 [400-499]=4.05e+0 [500-599]=1.80e+1
- **误差模式**: 从 tick 8 起单调放大（非突变），主要来自 mu 累积偏移
