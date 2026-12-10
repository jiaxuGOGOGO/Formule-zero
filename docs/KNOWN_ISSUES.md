# 已知问题与不做

封版 build.id: `5a2cf03ed1d4`  
tag: `html-closed/5a2cf03ed1d4`

## 本轮刻意不做

| 项目 | 为什么留到 Unity 之后 |
|------|---------------------|
| compact_hud / q13_hud 调试读数直接读 `run.*` | 这些 HUD 是调试用途，Unity 会重写整个 HUD 层；本轮拆它会触碰太多表现层代码 |
| 视角不统一（track/follow/chase/overview 参数差异大） | 镜头系统从来如此，属于设计差异而非 bug；Unity 会重新设计镜头 |
| 车头俯仰观感（加速时车头微翘 ±3.7°） | 由 aLon 驱动的视觉效果，所有版本一致；是设计意图不是 bug |
| RW/FW_FLAP 双写者冲突（setAero vs animateParts） | 已在 handoff.json `known_conflicts` 中文档化；Unity 侧应只用一个写者 |
| FENDER 正常驾驶中摆幅很小（±4°） | 受 steering assist 物理限幅，映射本身正确；放大需要改合约，不在本轮范围 |
| 渲染层直读 sim 内部字段（q14_visual/q14_ui/q13_hud 等） | 核心渲染链（render3d/fx3d/car3d）已干净；HUD 层重构需要补齐 snapshot 13 类缺失字段，工作量大，Unity 会重写 |
| 浏览器 p95 draw_ms 实测 | Node 无法测量 WebGL 绘制时间；headless Chrome 用 SwiftShader 不代表真实 GPU；需要带显卡的桌面浏览器手动测 |
| 120 Hz tick 与 Unity 50 Hz FixedUpdate 不整除 | handoff.json 已注明；Unity 侧需用 120 Hz FixedUpdate 或子步进 |
