# Q18 Playtest 说明

## 三个默认值
| 设置 | 默认值 | 含义 |
|------|--------|------|
| 松 W 收油 | 即刻 (releaseRampS=0) | 松开 W 当帧油门归零，减速只来自阻力 |
| 推头保护 | 软 (scrubMax=7, rampS=0.15) | 入弯过快时渐进削转向+轻微刮擦减速，不会突然转圈 |
| 救急辅助 | 前 3 圈开 / 第 4 圈起关 | 即将出界时自动满刹（不转向），HUD 显示"辅助介入" |

## AI 三档
| 档位 | 说明 | 适合谁 |
|------|------|--------|
| 慢 (107%) | 比熟练玩家慢 7% | 新手，第一次跑 |
| 中 (103%) | 比熟练玩家慢 3% | 有几圈经验后 |
| 快 (100%) | 熟练玩家水平 | 挑战，赢在稳定和出弯 |

## 操控
| 键 | 作用 |
|-----|------|
| W | 油门（按住全油，松开即滑行） |
| S | 刹车（唯一刹车源） |
| A / D | 左 / 右选线 |
| Space | 暂停 |
| R | 重来 |

## 预设（地址栏参数）
- `?laps=3` — 3 圈比赛（默认）
- `?preset=rampOn` — 松 W 改为 0.2s 线性收油
- `?preset=clamp20` — 推头刮擦上限改为 20（旧值）
- `?preset=noRescue` — 关闭救急辅助

## HUD
- 上方：分段 delta（绿 = 比最好快，红 = 慢）
- 下方：当前圈 / 上圈 / 最好圈 / 理论最好
- 中央：推头/刹车提示（T2 弯前 3 圈会标出松油区和刹车区）
- 半透明车：幽灵车（你的最好圈回放）

## 启动
双击 `start-playtest.bat`，或命令行：
```
node tools/build.js
npx serve . -l 8080
```
然后打开 `http://localhost:8080/dist/M2_play.html?laps=3`

## negctl（负控制 3/3）

防止"页面录、页面比"自证。三条均在 HEAD=ccfea63 源码基础上执行，改动不 commit，跑完立刻 `git checkout` 恢复。

| # | 改动 | 文件:行 | 改前 → 改后 | 命令 | 期望 | 实际 | 通过 |
|---|------|---------|-------------|------|------|------|------|
| 1 | 纯视觉：尾灯熄灭色 | `src/render3d.js:780` | `0x5a1010` → `0x5a1011` | `node tools/build.js && node qa/regress.cjs` | golden_hash PASS（simHash 不变） | `PASS — all 7 checkpoints match` | Yes |
| 2 | 物理常量：轮胎抓地 | `src/config.js:55` | `grip: 10.0` → `grip: 10.1` | `node tools/build.js && node qa/regress.cjs` | golden_hash FAIL（simHash 变） | `FAIL at tick_600: expected 3163664862 got 1163060956` | Yes |
| 3 | golden 篡改 | `golden/page-golden.json:6` | `tick_600: 3163664862` → `3163664863` | `node qa/regress.cjs` | FAIL **at tick_600**（精确到该检查点） | `FAIL at tick_600: expected 3163664863 got 3163664862` | Yes |

结论：simHash 只覆盖物理状态（x,y,th,delta,v,s,lat,out,en.E,pedal,passes,lap），视觉改动不影响；golden 单值篡改能在对应检查点精确报红。negctl=3/3。

## 断言门 15/15（v4.0）

| # | 门名 | 理由 | 判据 |
|---|------|------|------|
| G1 | golden_hash | 物理确定性主证 | 页面录 golden 每 600 tick 比对，7 检查点全 match |
| G2 | tick_origin | golden tick 从 RUNNING 而非页面加载起计 | tick0 偏移 ≤5 |
| G3 | arc_purity | ARC 可动件不影响模拟 | default vs `?arc=off` simHash 一致 |
| G4 | arc_assert | ARC 契约件数/驱动量/覆盖断言 | `qa/q18_arc_assert.cjs` exit 0 |
| G5 | frameCount | 模拟实际跑了 ≥3600 tick | tick ≥ TOTAL_TICKS |
| G6 | partCalls | 渲染管线至少被调用一次 | partCalls > 0 |
| G7 | consecutive_identity | 两次默认运行哈希一致（确定性） | run1 vs run2 所有检查点 match |
| G8 | build_id_match | golden 录制版本与当前运行版本一致 | run.buildId === golden.build_id（仅告警） |
| G9 | negctl | 负控制证伪自证 | 3/3 手动验证（见上方 negctl 表） |
| G10 | arc3 | 三模式一致性（default/off/parts） | arc3 === 3 |
| G11 | content_sha256 | handoff 载荷不可篡改 | sha256 长 64 hex，可重现 |
| G12 | render_purity | 渲染不写模拟状态 | stepTicks(0) 前后物理快照一致 |
| G13 | wall_clock_sim | 纯 sim 文件无墙钟依赖 | 14 个 sim 文件零 Date.now/performance.now/setTimeout/setInterval 命中；render 文件仅告警 |
| G14 | golden_freshness | golden 对应当前 build | golden.build_id === src/build_info.js BUILD.id |
| G15 | input_determinism | 输入文件格式正确 | inputs.jsonl 每行含 tick(number)/code(string)/type(keydown\|keyup) |

## Date.now / performance.now 读取点清单

纯模拟文件（sim.js, config.js, ai.js, track.js, weather2.js, raceline.js, q18_modes.js, q18_inputs.js, arbiter.js, q18_r12.js, q18_r11.js, q18_r7.js, replay.js, q18_frame.js）：**零命中**。

| 文件:行 | API | 用途 | 是否已改 |
|---------|-----|------|----------|
| `q11_duel.js:1145` | `performance.now()` | 路线规划耗时计数器（`_q18Perf`），不影响物理 | 否（已排除出 sim 扫描列表） |
| `q11_duel.js:1237` | `performance.now()` | 同上，记录 `routeCalcLastMs` | 否 |
| `shadow13.js:20,38,54,55` | `Date.now()` | 后台影子跑的 wall_ms/ready_ms 元数据 | 否 |
| `shadow13.js:63,65` | `setTimeout` | 主线程切片调度，每片 ≤720 步 | 否 |
| `r13_cmp.js:79` | `Date.now()` | PB 存储时间戳 | 否 |
| `r13_cmp.js:95,105` | `performance.now()` | 幽灵车增量重建截止期限 | 否 |
| `render3d.js:815,825,838,842,853,866,930` | `performance.now()` | 灯光闪烁、火焰动画、draw 耗时测量 | 否 |
| `render2d.js:155` | `performance.now()` | 2D 安全车顶灯交替 | 否 |
| `r7_juice.js:262` | `performance.now()` | 效果活跃性判定（600ms 超时） | 否 |
| `q14_visual.js:55` | `performance.now()` | 展示时钟 firstPresentedWall | 否 |
| `q14_ui.js:208` | `performance.now()/Date.now()` | 按键反馈延迟测量 | 否 |
| `q14_ui.js:754` | `setInterval` | 33ms DOM 刷新轮询（唯一 interval） | 否 |
| `q12_feedback.js:113,189` | `performance.now()` | E 键反应计时 / 展示时间 | 否 |
| `audio.js:177,190,207` | `performance.now()/Date.now()` | 语音零积压策略延迟测量 | 否 |
| `audio.js:136,144,240,245,248,259,268,269,282` | `setTimeout` | 音频琶音/警告延迟 blip | 否 |
| `app.js:176,180,...` | `performance.now()` | 帧循环时间映射、会话事件戳、HUD 动画 | 否 |
| `app.js:951,974,1056,1150` | `setTimeout` | 诊断重抛/Blob URL 回收 | 否 |
| `app.js:3045,3139` | `requestAnimationFrame` | 主帧循环（`?regress=1` 时不启动） | 否 |
| `tunnel_engine.js:78` | `setTimeout` | 隔离引擎 120s 看门狗 | 否 |

结论：sim 段零命中；render 段仅告警，全部是展示/计时/动画用途，不回写模拟状态。

## 已知事项
- **最好圈隔离**：每次构建（build.id 变更）后，之前的最好圈记录会被隔离（不显示、不排名）。这是 r13_cmp 的设计行为——不同构建的成绩不可比。首次跑完一圈后会建立新的最好圈基线。
- **?arc=parts**：地址栏加此参数可看到十个可动件的枢轴坐标轴（红=x 绿=y 蓝=z），用于核对挂点。
- **?arc=off**：回到无可动件的原始车辆外观（不建 ARC 骨架，draw call 更低）。
- **build.id 变更**：`9b28d924e7a5` → `e6ef8a5ed609`（接线 `?arc=` 开关 + 存储 parts 引用） → `2146c8b7a721`（修复 E 键 player 模式不触发 pulse） → `e3de9afc1f4d`（接线 animateParts 7 驱动量 + SPINE emissiveIntensity + HUD ARC/build 标签 + 断言门扩展）。旧最好圈会被隔离一次。
- **steer / FENDER 翼子板**：正常驾驶中 FENDER 只有约 ±4° 的摆动（对应 delta ≈ ±0.07 rad），因为前轮转角被 R12 steering assist（sa.cap）根据抓地力和弯速动态限幅。这不是 bug——合约 range ±0.35 rad（±20°）对应的是物理极限转角（delta_max ≈ 0.464 rad），只有极低速（< 3 m/s）停车打满方向时才接近。映射曲线 `clamp(delta / 0.35)` 是正确的，不打算放大。
- **合并后观察（不阻塞合并）**：① 同会话 `?arc=parts` vs `?arc=off` 对照（确认件可见差异是纯视觉）；② animateParts 每帧调用是否有性能退化（draw_ms）。停止条件：在一次真实会话里看不出差异就结案，不再追。
- **build.id 变更**：→ `5a2cf03ed1d4`（钉随机源 + 回归骨架 + 手感基线 + 视觉三态 + 闭环验证 + handoff.json）。
- **封版**：tag `html-closed/5a2cf03ed1d4`，6 条判据全过。regress 6/6、feel 7/7、loop 5/5、visual 4帧、handoff + schema。
- **七值重测标尺说明**：物理代码一行没动，变的只是标尺——页面唯一的 km/h 通路是 `kmhK=10.2`（`config.js:814`，display only），对应 `metres_per_unit=10.2/3.6=2.8333`。旧标尺 3.733 下 100 km/h = 7.44 u/s，新标尺 2.8333 下 100 km/h = 9.804 u/s，所以 t_0_100 从 1.008 s 变为 1.292 s。其余六值同理。详见 `constants.json`。
- **v_corner_max 标记 unmeasured**：259.65 km/h 是二分法搜索区间 [80,260] 的上界端点，车在该弯根本没到抓地极限，二分只会一直返回上界。不许再扩 bracket——真要这个数得换测法，那是下一轮。`baseline_r13feel.json` 与 `thresholds.json` 均标 `role=observed`。
