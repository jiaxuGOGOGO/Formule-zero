# Q18 State — migrate checkpoint

## Status
本机迁移已验收 2026-12-11，commit a14197b；画面目检待人工。

## Identity hashes
- handoff.json file bytes sha256: a7b2b972a928d1e8cb9f7fc8359e5d54e490568f3dbc61f05a8f8d9203ee53f4
- content_sha256 (当前 v4): fa8bddc59020890a04f86e8c5ab9eba656da603c14682503213e2b6ea13d5e67
- golden hash (final): 3031348056

### sha 时间线

| 变更号 | 日期 | commit | handoff 字节 sha256 | content_sha256 | 备注 |
|---|---|---|---|---|---|
| C0 冻结 | 2026-12-11 | 42c24f1 | d3dc2fc1e71b51cfa87e44193cc369f7e83d647638f1df6e4a1aebcc263b8dfb | 7f3fba8407a4e6fb1f21a7c7bc2459ae1e8273b1bb7548ca36c98295133e21d3 (v1) | subtree add；v0=7d5bc7dc...在冻结前已升级为 v1 |
| C1 | 2026-12-11 | 079b17f | 6b99b772bb632ba177177ad1cfe2e6704e1c8eaf91fe1ccf637d1ada46693165 | 7f3fba84... (v1, 未变) | change_log 加 C1 date 字段；canonical(v1) 不含 change_log |
| C2 | 2026-12-11 | 6398659 | 28301067e990ad587b30b47531a788c1cd3c1e7d94ec53973a0f0e93b68af47e | 7f3fba84... (v1, 未变) | pivot_measured + setAero 冲突判定；canonical(v1) 不含 pivot_measured |
| C3 | 2026-12-11 | e12832f | b52c480a9c7ffdc4659a6409bcfa9f81348773373530cf627a1010a3b5ad6ee4 | 7f3fba84... (v1, 未变) | range 0.35→0.6981317 rad；canonical(v1) 不含 ARC；golden 不变 |
| C4 | 2026-12-11 | 858999a | 16e7999d032972378e850b89abe5cc4a95bbce682da55359cdd3f5a9eeaf9d40 | 638426f188ff889ca74c2951c002644ca7eb162eb9392bac4ae154266c2baef3 (v2) | canonical 增加 arc_parts；v1 作废 |
| C5 | 2026-12-11 | 80ccf49 | f7c81200f66929f731e56635ca9b8aff27e4afb5b23063705b05be9340a41c9a | 0d8644f3dd183e51627900806af173b57318fc4367f66dd7764accfea07421f1 (v3) | arc_parts 增加 pivot_measured + max_actual_rad；v2 作废 |

复现方法：`git show <commit>:html/handoff.json | sha256sum`；`git show <commit>:html/handoff.canonical.json | sha256sum`。
注：C1–C3 期间 content_sha256 值未变（均为 v1=7f3fba84），因为 canonical(v1) 只覆盖 simHash 协议，不含 ARC 契约。此前以 v1 相等推断"契约未变"的结论，需按 v3 范围重读。

## Engine versions
- Unity: 2022.3.61f1 (6c53ebaf375d)
- URP: com.unity.render-pipelines.universal 14.0.11

## Undecided items
1. RW_FLAP aero range: RESOLVED — animateParts 在 render3d.js:788 最后写入，真行程 0.6981317 rad (40°, C3)；setAero 1.1 rad 是 AERO.rwClosed 内部常量，每帧被覆盖。pivot_measured [-0.168, 0, 0.556] 已登记 (C2)。golden hash 不变 (3031348056)。
2. §3.2 方块 FBX: waiting for art team test asset (cube is sufficient)
3. §4 event table: fields and trigger conditions to be defined by contract side
4. 25 physics tuning constants (D-class in handoff ↔ code reconciliation): grip=10.0, drag_k=0.012, downforce_k=0.012, accel_max=6.0, power=75.0, brake_max=7.0, decel_coast=0.8, roll=0.3, v_rev=21.0, rev_fade=1.5, t_build_s=0.15, WR=0.18, AERO.tau=0.07, xOpenS=0.35, xCloseS=0.12, etc. — documented as code-only, not yet in handoff

## 阶段一结论（2026-12-11）
- 参数表：91 项手感/物理参数已逐条列出（全部活在 src/config.js + src/car3d.js，唯一真源）；Q18 乘子链生效值由 node 运行时导出：power=261 (75×1.45×2.40×1.0), accel_max=8.7 (6.0×1.45), v_rev=36 (21+3+12+0), drag_k=0.003672000000000001 (0.012×0.80×0.45×0.85), downforce_k=0.030675 (0.012×1.50×1.15=0.0207, 再向 0.034 插值 0.75 → 0.0207+(0.034−0.0207)×0.75)
- 资产规格：RW_FLAP 方块 FBX 要求已发出（20 面以内、轴心在 declared pivot Unity 坐标 (0.000, 0.500, -0.180) 待补 measured、命名 RW_FLAP、1:1 导出不换算、验收量 RW_FLAP 自身包围盒与 handoff 比），待美术回复
- pivot_measured 已确认来源：rwDims(car3d.js:175-177) 计算 hx=-0.168, hz=0.556；car-local [-0.168, 0, 0.556] = Unity (0, 0.556, -0.168)；已登记 handoff C2

## Tasks
- T-001 描边: pass（已被 T-002 取代）
- T-002 描边重做: fail — 闭合不过（车底与地面相接处无轮廓）；有外轮廓处线宽 2-3px 正确；0.014 薄板未单独验证；0.08ms/frame；sim 零改动
- T-003 资产入库量回: pass — 包围盒 6 轴 diff=0，材质槽 9/9 全匹配，车长 1.500 PASS，朝向 +Z=0°，sim 零改动
- T-004 取证+§4前提: pass — 口径真值已取、600 tick 两次 IDENTICAL、Unity 侧可按 1/120s 喂同一份输入
- T-005 C7+对齐diff: measured — 17/21 字段有差异（Unity 侧无物理），4 字段相同（out/slip/deploy/spin 均为 0）

## TODO
- C:/ 绝对路径：html/qa/ 下 14 处 Chrome/Edge 浏览器查找路径（arc_fake_glb.cjs, arc_full_evidence.cjs, arc_shots.cjs, r10_shots.cjs, r11_shots.cjs, r121_shots.cjs, r12_shots.cjs, r12_shots2.cjs, r7_browser.cjs, r8_shots.cjs, regress.cjs, 及 dist/shots/full_evidence.json）
- PNG 走 LFS：html/dist/shots/ 下 12 个 PNG 已被 LFS 接管（.gitattributes 规则生效）
