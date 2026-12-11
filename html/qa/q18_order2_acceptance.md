# 订单 2 实施与验收记录

按负责人指示先完成实现并独立提交，未达标项集中汇总。

- self探针按W/S/A/D发送，240模拟秒未完成一圈；制动来源为player，但圈速判据失败，采用已批准的driver承载回退路径。只实现这一条A模式路径。
- A模式纵向指令只取W/S或既有rescue，不使用guard、autoBrake、follow、lock自治踏板；转向使用原A/D选线路径。
- `src/arbiter.js`纯函数：逐通道取选定来源，交接从上一条已输出指令线性过渡，不将AI和玩家指令相加。
- B模式四通道：ArrowUp/Down保胎循环、A/D偏置、E爆发1440tick冷却/每圈2次、Shift临时接管和24tick交回。C切换A/B，交接与安全门槛状态进入快照。
- `mode_change`带tick进入输入流；格式`m2-session/15`；index、tests/load、qa/r121_lab、离线回放和worker构建入口均接入。

| 检查 | 实测 |
|---|---|
| 33秒切换回放 | 3960tick，traceMaxAbs=0，仲裁序列逐项Object.is比较 |
| A制动来源 | 切换样本50个制动tick无非player/rescue来源；3圈样本1105个均player |
| B三圈不出界 | 样本三圈offTicks=0 |
| B平均圈速≤A最快圈×1.08 | B均值30.8765s；A最快34.2710s，比例0.90095 |
| 切换样本单tick速度跳变 | 最大0.083523m/s（非所有场景穷举） |
| 同tick双来源 | 样本0；每条仲裁仅一个source |
| A回退路径≤基线最快×1.15 | 未达标：A圈34.6421/34.2710/36.3617s；上限约32.0701s |
| A出界 | 3圈样本860个tick有轮胎出界；保留问题，不恢复自动刹车 |
| 操作≤1tick | 当前为tick状态处理，未完成真实键盘端到端8.33ms计时验收 |

输入/纯函数/回放检查：`node qa/q18_order2_check.cjs <项目外日志路径>`。
圈速样本为固定脚本，不代表人类最优圈。完整33秒日志和self/圈速探针报告在项目外 `%TEMP%/gencode/baseline/deliver/order2_*`。
