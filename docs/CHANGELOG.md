# Q18 Changelog

## 2026-12-15 — T-022: Mono double.Parse 错 1 ulp；libm 逐位口径
- **Unity 2022.3.61f1 / Mono 的 `double.Parse("6.892867533757705")` 返回 0x401b924bdde4991c，正确值（IEEE round-to-nearest-even；Node / Python 都是）为 0x401b924bdde4991b，错 1 ulp。**
  影响：C# 比对器用它读 ref（t004_state_run1.jsonl）会把期望值读错。T-021 起用 BigInteger 精确解析（`T022Num.ExactParse`），不再用 `double.Parse` 读 ref 文本。
  实测影响面：关掉精确解析 → 600×21 里恰好 1 个值不同（tick 118 的 v，差 1 ulp）。
- 同期发现并移植的三项 libm 差异（各自独立成文件，默认开启，环境变量 =0 关闭）：
  `LibmExpm1.cs`（fdlibm expm1）、`LibmHypot.cs`（V8 hypot）、`LibmSinCos.cs`（fdlibm sin/cos，|x|<=π/4）。Mono `Math.Sin`/`Math.Cos` 对 V8 在 20 万点上分别有 6575 / 6321 个不同。
- **此前哪些"1 ulp 差"的结论因此要重看：**
  1. T-013（`tick 8 mu 差 1e-6` → 结论 B"运算顺序差异"）：1e-6 量级不是 1 ulp，不受影响；但 T-013 里凡是写成"1 ulp / 运算顺序"的子结论，没有区分 Mono 解析误差、expm1、hypot、sin/cos，需要重看。
  2. T-016（范围三数：首次分歧 tick 8、12/20、最大绝对差 18.0）：现已被 r12DfCut/r12DragK/r11Launch 等缺失解释并消除，原"mu 累积偏移"的归因不完整。
  3. T-020 的"q18R7.wear 链未实现"：已被 T-021 实测撤回（h≡0，贡献 0）。
  4. T-021 的"V5 全同"：全同依赖 expm1 + V8 hypot + 精确解析 + draft 灌入；T-021 当时还靠 Mono Math.Sin/Cos 的侥幸（600 个 th 里仅 3/2 个落在差异点上，且 lat 列当时不在比对集）。该结论只对当时的 20 字段集成立，不能外推。
  5. 任何此前用 `double.Parse` 读 ref 文本再判"差 1 ulp"的记录（T-005 diff、T-010/T-011 的 maxDiff 表）：期望值本身可能带 1 ulp 解析误差，判定方向可能反转。
- 验收盲区（T-022 负对照）：`xOpenS` 偏 1 ulp 在 600 tick 内不可见（被 Math.Min(1,·) 封顶并舍入吸收），`xCloseS` 同理未单独验证。

## 2026-12-11 — monorepo migration
- 26f87da: init monorepo (empty commit, HEAD for subtree)
- 42c24f1: Add 'html/' from commit c3d7e21 (HTML r13-feel branch, full history)
- 643f4b4: Add 'unity/Q18_Unity/' from commit 254bab5 (Unity master branch, full history)
- b19ceb1: .gitattributes + LFS rules + line-ending renormalize
- c3d7e21: HTML migrate preparation (STATE.md, CHANGELOG.md, baseline snapshot)
- 254bab5: Unity migrate preparation (STATE.md, CHANGELOG.md, Unity baseline)
- migrate-2026-12-10: tag alias (actual migration date was 2026-12-11 Asia/Shanghai; tag name reflects the session start date, not the commit date)

## 2026-12-10 — migrate preparation
- Path migration: from BaiduNetdiskDownload to D:\Q18 (monorepo subtree)
- Engine stays at 2022.3.61f1 (Hub cannot install newer patch; 72f1 rejected by Hub CLI)
