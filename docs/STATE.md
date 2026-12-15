# Q18 State — 2026-12-15 (T-026 收口)

本文件给下一个接手的人看：每个值都写全，并标注"本轮现算 / 沿用旧值 / 无法复核"。不要写"见上文"。

## Status
- 物理移植（R12 控制器 + 车体）对真 JS 引擎的 600 tick × 21 列逐位比对：窗口 1–7 全部 `fails=0`（TOL=0）。控制器七量（u du dir steerTier ins insKey hook）窗口 1–7 各 594 tick × 7 量 0 不同。验收口径、窗口表、分支矩阵见 `docs/port-map.md` 的 T-025 / T-026 两节，回执见 `docs/receipts/T-025.md`、`T-026.md`。
- 画面目检仍待人工（自 2026-12-11 迁移验收起未变）。
- 子系统移植进度见 `docs/NEXT.md`；**车间交互物理（`_cushion`、`_contacts`）与 R13 rescue 未移植**，见"未决项"。

## 六个身份值（本轮 2026-12-15 在 D:\Q18_verify 上现取）

| # | 项 | 值 | 来源 / 状态 |
|---|---|---|---|
| 1 | 工作副本 A：`D:\Q18_verify`（有 origin）HEAD | `6249db1335fdf7614f523d2f4fa037a5656eecb7`（分支 main，origin = `https://github.com/jiaxuGOGOGO/Formule-zero.git`，共 132 个提交，提交时间 2026-12-15 16:44 +0800） | **本轮现取**（`git rev-parse HEAD`）。本文件所在提交会让 HEAD 前进，以 `git log -1` 为准；上面这个 hash 是写本文件时的 HEAD，即"T-026 第 2 条"提交 |
| 1' | 工作副本 B：`D:\BaiduNetdiskDownload\Invoker\FormuleZero\Q18_R12_workV2` HEAD | `c3d7e21`（"chore: migrate preparation — STATE.md, CHANGELOG.md, baseline snapshot"，2026-12-11 11:59 +0800）。**没有 origin 远端**；分支含 `base-5dc5`、`feat/arc-animateparts`、`fix/q18-arc-e-boost`；工作区有未跟踪的 `dist/receipt-*.json` | **本轮现取**。`html/handoff.json` 的 `generated_from` 写的是 "Q18_R12_workV2 r13-feel"，即 A 的 `html/` 来自 B；两边 `html/` 的逐文件一致性**本轮没有比对** |
| 2 | handoff.json 字节 sha256 | `42516c9332afddc879e7b8f01011e26666d6279c8f672b19721fec88aa70c8c0`（17732 字节，文件时间 2026-12-11 19:09） | **本轮现算**（`sha256sum html/handoff.json`），与 2026-12-11 的 C5 记录一致，即 12-11 之后没有改过 |
| 3 | content_sha256（当前 v5，canonical） | `a7ea09ed08c3bcfc0674d141665111d391bd65db5d8a2c119fe8d901f013b51e`（`html/handoff.canonical.json` 字节 sha256 同此值，3754 字节） | **本轮现算**；`regress.cjs` 回执（`dist/receipt-…`）里的 `content_sha256` 与此相同。历代：v0 `7d5bc7dc…`、v1 `7f3fba84…`、v2 `638426f1…`、v3 `0d8644f3…`（见下方 sha 时间线） |
| 4 | golden hash（final） | `3031348056`（32 位整数 simHash，`golden/page-golden.json` 的 `hashes.final`，等于 `hashes.tick_3600`；handoff `change_log` C1 记 `new_golden_final: 3031348056`，旧值 `199279096`） | **本轮在真页面上复现**：`node qa/regress.cjs`（Chrome via CDP）输出 `golden=3031348056 gates=15/15 negctl=3/3 arc3=3/3 tick0=0`，但判定行是 **`INCOMPLETE`（undefined=2）**，见未决项 3。**注意**：`node qa/simref.cjs`（纯 node 的交叉参考，文件头声明"不得作验收"）现算的是 `golden=e4632f36e2c2f3ff gates=5/6`，口径不同，不能当 golden 复现 |
| 5 | 引擎版本 | Unity `2022.3.61f1 (6c53ebaf375d)`；URP `com.unity.render-pipelines.universal 14.0.11`；Node `v24.15.0`（真引擎与所有比对脚本都跑在它上）；handoff `schema_version 1.0.0`、`build_id efb7fc39de66`；页面 golden 的 `build_id 53343dbc874d`；`regress.cjs` 回执的 `build=a7ea09ed08c3`（= content_sha256 前 12 位） | **本轮现取**（`ProjectVersion.txt`、`packages-lock.json`、`node --version`、`handoff.json`、`page-golden.json`、`regress.cjs` 输出）。三个 build 标识（`efb7fc39de66` / `53343dbc874d` / `a7ea09ed08c3`）**各自来自不同文件，没有统一**——这就是 gates.json B2 `three_hashes_separate` 还在 outstanding 的原因，不是笔误 |
| 6 | 未排除的结构疑点数 | **无法给出数字** | 仓库里没有任何文档定义或统计"结构疑点"（`docs/*.md` 全文检索无此词），交接文档 §10 不在本仓库。我不编数。能给出的可复核近似见下方"疑点清单"：`handoff.json known_conflicts` 1 项 + 本轮物理未覆盖/未移植项 5 项。**需要接手人对照交接文档 §10 的定义补这一格** |

## 疑点清单（"未排除的结构疑点数"的可复核素材，不是那个数）
1. `known_conflicts`（handoff.json，1 项）：RW_FLAP / FW_FLAP 的 `rotation.y` 有两个写入者（setAero 与 animateParts），animateParts 最后写入并胜出，"documented, not yet resolved in HTML"。
2. `_cushion()`（sim.js:3275，车间护栏）：玩家前方近距有车且相对速度 > 0.2 时一次性扣 `v`。**C# 未移植**。窗口 1–5、窗口 6（第二版）、窗口 7 均 0 次触发，所以对已通过的窗口无影响；任何近距跟车的序列都会触发（第一版窗口 6 在 tick 544 出现 0.056 m/s 的 `v` 分歧，已弃用）。
3. `_contacts()`（sim.js:3357，车间碰撞/擦碰）：**C# 未移植**，七个窗口接触数均为 0。
4. R13 rescue（q18_r12.js:132-152）：交付规格（Q11_QUICK_SPEC，无 `q18_ped13 / q18_rescue13` 键）下引擎回退 `legacy = {ped13:'auto', rescue13:'off', ol13:'old'}`，`rescueEnabled` 恒为 false，**死代码**；648 组键序列扫描 0 触发。是否打开是手感决策，不是移植问题。
5. beside 的两个子条件未覆盖：`sd=+1`（可达，未入库为窗口）、旁车 `|latV|>4` 夹紧（1620 + 432 组 0 触发）。
6. 21 列对 beside 不敏感（V6 里 `ctrlR / delta` 是 ctrl 回声），beside 只被七量直比检验。

## sha 时间线（handoff）

| 变更号 | 日期 | commit | handoff 字节 sha256 | content_sha256 | 备注 |
|---|---|---|---|---|---|
| C0 冻结 | 2026-12-11 | 42c24f1 | d3dc2fc1e71b51cfa87e44193cc369f7e83d647638f1df6e4a1aebcc263b8dfb | 7f3fba8407a4e6fb1f21a7c7bc2459ae1e8273b1bb7548ca36c98295133e21d3 (v1) | subtree add；v0=7d5bc7dc...在冻结前已升级为 v1 |
| C1 | 2026-12-11 | 079b17f | 6b99b772bb632ba177177ad1cfe2e6704e1c8eaf91fe1ccf637d1ada46693165 | 7f3fba84... (v1, 未变) | change_log 加 C1 date 字段；canonical(v1) 不含 change_log |
| C2 | 2026-12-11 | 6398659 | 28301067e990ad587b30b47531a788c1cd3c1e7d94ec53973a0f0e93b68af47e | 7f3fba84... (v1, 未变) | pivot_measured + setAero 冲突判定；canonical(v1) 不含 pivot_measured |
| C3 | 2026-12-11 | e12832f | b52c480a9c7ffdc4659a6409bcfa9f81348773373530cf627a1010a3b5ad6ee4 | 7f3fba84... (v1, 未变) | range 0.35→0.6981317 rad；canonical(v1) 不含 ARC；golden 不变 |
| C4 | 2026-12-11 | 858999a | 16e7999d032972378e850b89abe5cc4a95bbce682da55359cdd3f5a9eeaf9d40 | 638426f188ff889ca74c2951c002644ca7eb162eb9392bac4ae154266c2baef3 (v2) | canonical 增加 arc_parts；v1 作废 |
| C5 | 2026-12-11 | 80ccf49 | f7c81200f66929f731e56635ca9b8aff27e4afb5b23063705b05be9340a41c9a | 0d8644f3dd183e51627900806af173b57318fc4367f66dd7764accfea07421f1 (v3) | arc_parts 增加 pivot_measured + max_actual_rad；v2 作废 |
| C6 | 2026-12-11 | dfb5a91 | a7b2b972a928d1e8…（仅前 16 位，全值用复现方法取） | fa8bddc59020…（v4，仅前 12 位） | T-002 Step 0：`render_pipeline=builtin`；content_sha256 v3→v4 |
| C7 | 2026-12-11 | 86361cb | 9a375d333c54b292…（仅前 16 位） | fa8bddc59020…（v4，未变） | T-005 交回：C7 入契约 + 对齐 diff |
| C8 | 2026-12-11 | 1910b5c | 42516c9332afddc879e7b8f01011e26666d6279c8f672b19721fec88aa70c8c0 | a7ea09ed08c3bcfc0674d141665111d391bd65db5d8a2c119fe8d901f013b51e (v5) | T-006 Step 0：`geometry_truth` 加入 canonical；v4→v5。**这就是当前值**（2026-12-15 现算与 C8 一致，C8 之后 handoff 没有再提交修改） |

2026-12-15 补全：之前这张表停在 C5，而 `git log -- html/handoff.json` 里 C5 之后还有 C6/C7/C8 三次提交；C6/C7 的字节 sha 只取了前 16 位（需要全值时用下面的复现方法）。另外 `e5bece4`（"A — content_sha256 v2 纳入 ARC 契约正文"，字节 sha 前 16 位 `8a5da4ad996833ec`，content 仍是 v2）也是 handoff 的一次提交，不在 C 序列里。

复现方法：`git show <commit>:html/handoff.json | sha256sum`；`git show <commit>:html/handoff.canonical.json | sha256sum`。
注：C1–C3 期间 content_sha256 值未变（均为 v1=7f3fba84），因为 canonical(v1) 只覆盖 simHash 协议，不含 ARC 契约。此前以 v1 相等推断"契约未变"的结论，需按 v3 范围重读。

## Undecided items（未决项）
1. RW_FLAP aero range: RESOLVED — animateParts 在 render3d.js:788 最后写入，真行程 0.6981317 rad (40°, C3)；setAero 1.1 rad 是 AERO.rwClosed 内部常量，每帧被覆盖。pivot_measured [-0.168, 0, 0.556] 已登记 (C2)。golden hash 不变。
2. §3.2 方块 FBX: waiting for art team test asset (cube is sufficient)
3. **`regress.cjs` 判定 `INCOMPLETE`（undefined=2）**：`gates.json` 15 个门里 2 个 `impl=false`、`status=outstanding`：**B2 `three_hashes_separate`**（content / artifact / source_rev 三个身份的正式审计未做，当前代码无混淆）、**B3 `hud_build_identity`**（HUD 已显示 `source_rev`，dirty 标志的正式检查推迟）。其余 13 个门 pass；`negctl=3/3`、`arc3=3/3`、`tick0=0`。这不是失败，但不是"全绿"，不要把它报成 PASS。
4. §4 event table: fields and trigger conditions to be defined by contract side
5. 25 physics tuning constants (D-class in handoff ↔ code reconciliation): grip=10.0, drag_k=0.012, downforce_k=0.012, accel_max=6.0, power=75.0, brake_max=7.0, decel_coast=0.8, roll=0.3, v_rev=21.0, rev_fade=1.5, t_build_s=0.15, WR=0.18, AERO.tau=0.07, xOpenS=0.35, xCloseS=0.12, etc. — documented as code-only, not yet in handoff。T-024 起这些常数在 C# 里已全部读真引擎运行时位模式（`html/qa/expect/t024_consts.json`，现 160 项，`node html/qa/t024_const_audit.cjs --check` 为强制门禁），但 handoff 里仍未登记。
6. 车间交互物理（`_cushion`、`_contacts`）与 R13 rescue 未移植（见疑点清单 2–4）。
7. 工作副本 A / B 的 `html/` 一致性未比对；B 没有 origin，只在本机。

## 阶段一结论（2026-12-11，沿用，未重验）
- 参数表：91 项手感/物理参数已逐条列出（全部活在 src/config.js + src/car3d.js，唯一真源）；Q18 乘子链生效值由 node 运行时导出：power=261 (75×1.45×2.40×1.0), accel_max=8.7 (6.0×1.45), v_rev=36 (21+3+12+0), drag_k=0.003672000000000001 (0.012×0.80×0.45×0.85), downforce_k=0.030675 (0.012×1.50×1.15=0.0207, 再向 0.034 插值 0.75 → 0.0207+(0.034−0.0207)×0.75)
- 资产规格：RW_FLAP 方块 FBX 要求已发出（20 面以内、轴心在 declared pivot Unity 坐标 (0.000, 0.500, -0.180) 待补 measured、命名 RW_FLAP、1:1 导出不换算、验收量 RW_FLAP 自身包围盒与 handoff 比），待美术回复
- pivot_measured 已确认来源：rwDims(car3d.js:175-177) 计算 hx=-0.168, hz=0.556；car-local [-0.168, 0, 0.556] = Unity (0, 0.556, -0.168)；已登记 handoff C2

## Tasks
- T-001 描边: pass（已被 T-002 取代）
- T-002 描边重做: fail — 闭合不过（车底与地面相接处无轮廓）；有外轮廓处线宽 2-3px 正确；0.014 薄板未单独验证；0.08ms/frame；sim 零改动
- T-003 资产入库量回: pass — 包围盒 6 轴 diff=0，材质槽 9/9 全匹配，车长 1.500 PASS，朝向 +Z=0°，sim 零改动
- T-004 取证+§4前提: pass — 口径真值已取、600 tick 两次 IDENTICAL、Unity 侧可按 1/120s 喂同一份输入
- T-005 C7+对齐diff: measured — 17/21 字段有差异（Unity 侧无物理），4 字段相同
- T-006 … T-024: 见 `docs/receipts/`（C# 侧 aero / R12 / 常数位模式的逐项移植；每份回执里有判定状态与未覆盖项）
- T-025: measured — 窗口 4（右弯）+ 窗口 5 + 七量 hex 直比 + 常数自校验 + tow 环境量；窗口 1–5 600×21 fails=0
- T-026: measured — 窗口 6（beside）+ 窗口 7（弯内 A+D）+ beside 移植 + R12 控制器分支矩阵；窗口 1–7 600×21 fails=0，七量 594×7 全 0 不同。未覆盖项见 port-map T-026 §4

## TODO
- C:/ 绝对路径：html/qa/ 下 14 处 Chrome/Edge 浏览器查找路径（arc_fake_glb.cjs, arc_full_evidence.cjs, arc_shots.cjs, r10_shots.cjs, r11_shots.cjs, r121_shots.cjs, r12_shots.cjs, r12_shots2.cjs, r7_browser.cjs, r8_shots.cjs, regress.cjs, 及 dist/shots/full_evidence.json）。本机 Chrome 与 Edge 恰好都在这些默认路径上，所以 2026-12-15 `regress.cjs` 能跑；换机器会失败。
- PNG 走 LFS：html/dist/shots/ 下 12 个 PNG 已被 LFS 接管（.gitattributes 规则生效）
- 工作区遗留未跟踪文件（旧 `*.log`、`*.meta`、`html/dist/receipt-*.json`、`regress-*.json`、`runs.jsonl`、`t021_*`、`t010_*`、`t019_*`、`t020_*`、`PackageManagerSettings.asset`、`verify-rerun.txt`、`t022_v6.txt`）没有提交也没有清理，不要当作本项目交付物。
