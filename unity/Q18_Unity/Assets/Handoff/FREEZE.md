# Handoff Freeze Record

Source: Q18_R12_workV2 commit fb272ea (HTML-side seal)

## File byte hashes (proves these copies are unmodified)
- handoff.json sha256: dd8637e6d7a9bafb2be3ce651e1194cc73bb71f02f2ebdb5c6e040bbabb458d3
- handoff.schema.json sha256: a7eb45085bd87d6a6ff89c24188bc717327b6c8dae984447f1f21d2ed35fbeaf

## Design content hash (from handoff.canonical.json, covers simHash protocol + ARC parts contract)
- content_sha256 (v5): a7ea09ed08c3bcfc0674d141665111d391bd65db5d8a2c119fe8d901f013b51e
- content_sha256 (current): bf3eda0747f8ebf812556bd0cb8bde0c6088ee5844fab9a532b78e1c01fe9357
- v10 registry (parts_v10 / control_states_v10 / signals_v10): present — 16 parts / 8 control states / 15 signals
- content_sha256 (v3, 作废): 0d8644f3dd183e51627900806af173b57318fc4367f66dd7764accfea07421f1

## Engine version (environment, not design — not in content_sha256)
- Unity: 2022.3.61f1 (6c53ebaf375d)
- URP: com.unity.render-pipelines.universal 14.0.11
- ProjectVersion.txt: m_EditorVersion: 2022.3.61f1

## Sim asmdef gate verification
- With EngineProbe.cs (using UnityEngine): error CS0246 'UnityEngine' not found — PASS (gate works)
- Without EngineProbe.cs: compilation successful — PASS (no false positive)

## Pivot decision
- RW_FLAP declared pivot: [-0.18, 0, 0.5] (car-local) = Unity (0, 0.5, -0.18)
- RW_FLAP pivot_measured: [-0.168, 0, 0.556] (car-local) = Unity (0, 0.556, -0.168)
- Offset: dx=+0.012, dz=+0.056 (car-local); from rwDims hx=xm+0.012, hz=z0+0.016
- setAero conflict resolved: animateParts writes last (render3d.js :788 after :786), true travel = 0.6981317 rad (40°, C3)

## 变更记录
- C1 (2026-12-11): wear 加入 simHash。golden hash 199279096 → 3031348056。commit fb272ea。本条变更早于 FREEZE 冻结，故 FREEZE 只记变更后的 sha。
- C2 (2026-12-11): RW_FLAP pivot_measured [-0.168,0,0.556] + max_actual_rad 0.35 + setAero 冲突判定。测量方法：rwDims(car3d.js:175-177) 计算铰链位置。
- C3 (2026-12-11): RW_FLAP range 0.35 rad (20°) → 0.6981317 rad (40°)。视觉变更，golden hash 不变 (3031348056)。
- C4 (2026-12-11): content_sha256 v1→v2，canonical 增加 arc_parts 段。旧值 7f3fba84…(simHash-only) 作废。
- C5 (2026-12-11): content_sha256 v2→v3，arc_parts 增加 pivot_measured + max_actual_rad（null 表示无值）。旧值 638426f1…作废。
- C6 (2026-12-11): render_pipeline = builtin。画风为硬边平涂，不吃 URP 特性；切换需重做全部材质、光照与导入验证，收益为零。
- C7 (2026-12-11): geometry_truth + track_geometry 写入 car_body。
- C8 (2026-12-11): geometry_truth + track_geometry 加入 canonical。content_sha256 fa8bddc5→a7ea09ed。
- C9 (2026-12-17): 登记 T-038 v10 新车的 16 个动件、8 个独立控制状态与信号接口。**只追加，不替换旧车**。
  - 原因：v10 整车灰模已通过验收（ced4893）。新车的动件、轴心、行程、控制归属此前只存在于回执与 poses.json，没有可校验的登记。
  - 内容：handoff.json 顶层新增三段，是一组——`parts_v10`（16 件）、`control_states_v10`（8 个状态 + E 覆盖层）、`signals_v10`（15 个信号接口）。数值由脚本从 `docs/receipts/T-038-step2-data/poses.json` 与 v10 OBJ 顶点算出，不手填。工具（`qa/change_handoff.cjs`、`qa/gen_canonical.cjs`，共用 `qa/handoff_v10.cjs`）逐项校验后把三段整体纳入 content_sha256。
  - 旧件保留：旧 `parts` 十件及顺序、`drivers`、`car_body`、`geometry_truth`、物理、回放、旧信号、历史字段均未改动；本次未给旧车补造 FENDER_RL/RR，也未改旧车轴距或比例。
  - 新段可选：三段全无 = 旧版规则，摘要同变更前；缺其中任一段 = 报错；三段齐全才校验并计入摘要。FREEZE 上方的 v10 标记行用于识别三段被整体误删（此时工具拒绝通过，也不会用旧 canonical 补回）。
  - 单位与坐标：登记用 car-local（X 前、Y 左、Z 上），`X = 1.597 − x设计`；位置与行程的单位是 handoff_unit（1 单位 = 2.8333 m），数值原样取自模型与 poses，不额外乘除；`source_travel_m` 保留 poses 原值。三个旋转件在 car-local 用轴 `[0,-1,0]` 配 poses 原角度（弧度为主值，度仅作显示）。
  - 时长：`duration_s_default` 是真实时间的表现层默认值，运行时可覆盖，不是验收门槛；缓动、各区起止时刻、阈值、互锁、打断策略不写进契约。
  - 信号：这里只登记接口与状态。`vTop`（本车无尾流极速）、`throttleLevel`、`brakeLevel`、逐轮 `wheelBrakeTemp`、`steerRequest` 目前**未提供给消费端**，标为缺失/未暴露，语义是"不可得"而不是 0；没有用踏板三态、二值刹车或发光标量冒充。
  - 未实测：Unity 导入比例、轴向、场景层级；四个轮辋环的场景挂载目标（`wheel:FL/FR/RL/RR`，需随轮自转，前轮再继承转向）尚无 Unity 节点；`HandoffFieldScan` 未重跑。均标 `unmeasured` / `not_instantiated`，不是已验证引用。
  - 回退：本次登记是独立的一笔提交，`git revert` 该提交即恢复 `handoff.json`、`handoff.canonical.json`、Unity 副本与本文件；回退后用 `node qa/change_handoff.cjs`（干跑）应显示摘要一致、两份同步。

## Rules
- These files are read-only copies. Do not edit in the Unity project.
- Deleting or modifying a field is a contract change — requires registration and contract-side sign-off.
- Unity-side code reads by field name, ignores unknown fields, never iterates all segments.
