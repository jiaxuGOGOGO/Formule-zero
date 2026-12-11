# R13 — 可比 / 因果 / 代价（一页说明）

基线 5dc569709ec6（分支 `base-5dc5`，commit 79baa4c，原样）。改动在分支 `r13-feel`。不改物理引擎、AI、赛道几何、抓地参数、tick 率；
老日志（m2-session/13）与 5dc5 现有日志一律不动，在新构建上回放仍逐位复原（见 §5）。

## 改了哪几处、为什么

| 文件 | 改动 | 为什么 |
|---|---|---|
| `src/replay.js` | + `rules_hash13`（规则摘要 + 扩展规则表的哈希，会话级与 run 级同口径）、`spec_eff13`（生效的完整 spec，含取默认值的开关）、`env13`（录制环境）；compat 分级新增 `rules_changed_not_covered`（规则/参数改了、逐帧仍一致 = 改动路径没被覆盖，**不算通过**）与 `rules_unverified`（日志缺当前构建的规则表 / 没有 rules_hash13，**不算通过**） | 以前调参表（推头 L12 等）不进任何指纹；改了参数、回放仍一致会被判“通过”。 |
| `src/config.js` | `LOG_FORMAT` 13 → 14；新增 `M2.Q18L12`（old = 5dc5 数值逐位相同，soft = 新值）、`M2.Q18R13`（开关默认值 / 旧值 / 值域 / 滑行与救急参数） | 让这些数进 rules_ext 与 rules_hash13；旧值留作可选档便于 A/B。 |
| `src/q18_r12.js` | 开关解析（缺键 = 5dc5 行为）；`ped13=coast`：松 W 后油门 0.2 s 线性收到 0，之后 0 油 0 刹，不交回自动驾驶，跟车防追尾 / 快弯护航 / 松 W 满刹三处自动刹车一并取消；`rescue13=on`：只在预计 0.5 s 内出界/撞墙、且车已越过自己的目标线并朝弯外侧移动、且超出抓地/车速包络时满刹（不转向），写事件 `q18r13_rescue`；`ol13=soft`：刮擦上限 20→7，转向削减建立后 0.15 s 线性到满额 | 松 W 只有一个结果；失误代价可承受；救急必须可见、可记录。 |
| `src/r13_cmp.js`（新） | 可比层（纯表现）：赛道现有分段再按 ≤50 m 切小段计时；每段最好 / 整圈最好 / 实时 delta（秒，两位小数）；幽灵车 = 最好圈的 spec + 输入序列 + 构建 + rules_hash13，用现有回放路径分片重建，末位姿核对一致才显示；最好成绩键 = 赛道 + 构建 + rules_hash13 + 车辆配置 + 物理开关，换构建/改规则后旧最好隔离、不参与比较 | 让玩家能比；跨版本不给排名。 |
| `src/app.js` | 解析 `?ped13 / rescue13 / ol13 / cmp13`，四个值显式写进 spec（→ 日志）与重开白名单；页面开关写进 `page13`；可比层记录写进 `cmp13`；引导文案按 coast 调整 | 开关值必须进日志。 |
| `src/r7_juice.js` | 胶囊：滑行态显示「· 滑行（0 油 0 刹）」，救急时「⚠ 辅助介入 · 自动刹车」；coast 下不再显示「护航」 | 玩家必须看得见辅助介入。 |
| `index.html` | 加载 `src/r13_cmp.js` | — |

## 开关（名字 / 默认值 / 值域；全部写进 spec 与日志 spec_eff13）

| 开关 | 默认（新） | 旧值（= 5dc5） | 值域 | URL |
|---|---|---|---|---|
| `q18_ped13` | `coast` | `auto` | auto / coast | `?ped13=auto` |
| `q18_rescue13` | `on` | `off` | off / on（仅 ped13=coast 下有意义） | `?rescue13=off` |
| `q18_ol13` | `soft` | `old` | old / soft | `?ol13=old` |
| `q18_cmp13` | `on` | `off` | off / on（纯表现层） | `?cmp13=off` |

参数（`M2.Q18R13`）：coastS 0.20 s；rescueS 0.50 s，rescueHoldS 0.15 s，rescueVMin 6，rescueOverM 0.10 m，rescueOlMin 0.05，rescueOverK 1.10，rescueBv 1.0。
推头（`M2.Q18L12.soft` vs `.old`）：scrubMax 7 vs 20；steerRampS 0.15 vs 0；其余相同。

## 旧行为的恢复方式

- 地址：`?ped13=auto&ol13=old&cmp13=off`（rescue13 随 ped13=auto 自动失效）。
- 或：`git checkout base-5dc5`（5dc5 原样源码与 dist；Temp\gencode\exp13\src_5dc5 / dist_5dc5 另有副本）。
- 老日志：spec 没有这四个键 → 引擎按 5dc5 行为回放，不需要任何处理。

## §5 验收结果：见回执。
