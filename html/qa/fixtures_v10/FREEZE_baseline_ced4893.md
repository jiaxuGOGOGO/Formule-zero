# Handoff Freeze Record

Source: Q18_R12_workV2 commit fb272ea (HTML-side seal)

## File byte hashes (proves these copies are unmodified)
- handoff.json sha256: 42516c9332afddc879e7b8f01011e26666d6279c8f672b19721fec88aa70c8c0
- handoff.schema.json sha256: a7eb45085bd87d6a6ff89c24188bc717327b6c8dae984447f1f21d2ed35fbeaf

## Design content hash (from handoff.canonical.json, covers simHash protocol + ARC parts contract)
- content_sha256 (v5): a7ea09ed08c3bcfc0674d141665111d391bd65db5d8a2c119fe8d901f013b51e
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

## Rules
- These files are read-only copies. Do not edit in the Unity project.
- Deleting or modifying a field is a contract change — requires registration and contract-side sign-off.
- Unity-side code reads by field name, ignores unknown fields, never iterates all segments.
