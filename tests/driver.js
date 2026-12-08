/* 测试辅助：Driver 复刻 app.js 的时间映射（墙钟毫秒 → t_req；离开暂停时重设偏移；帧循环只推进到网格点）。
 * scriptDrive：脚本驾驶（不是人类）。它借用对手控制器的策略函数（抓地感知的弯速与制动、被挡时换车道）决定 ←/→/W/S，但只能像玩家一样发送按键事件。
 * 脚本可以读取精确状态与完整道路几何，人类不能；脚本结果不说明人类能完成或觉得好玩。 */
'use strict';
const { M2 } = require('./load');
const H = M2.TIME.h_s;

class Driver {
  constructor(spec) { this.run = new M2.Run(Object.assign({ run_id: 'test' }, spec)); this.off = 0; this.seq = 0; this.recs = []; }
  tReq(ms) { return (ms - this.off) / 1000; }
  feed(inp, ms) {
    inp.seq = this.seq++;
    const was = this.run.phase === 'PAUSED';
    const rec = this.run.handle(inp);
    if (was && this.run.phase !== 'PAUSED' && !this.run.end) this.off = ms - this.run.t * 1000;
    this.recs.push(rec);
    return rec;
  }
  key(ms, type, code, opt) { opt = opt || {}; return this.feed({ kind: 'key', type: type === 'down' ? 'keydown' : 'keyup', code, repeat: !!opt.repeat, t_req: this.tReq(ms), pre_discard: opt.pre || null }, ms); }
  other(ms, kind, extra) { return this.feed(Object.assign({ kind, t_req: this.tReq(ms) }, extra || {}), ms); }
  ui(ms, action, value) { return this.feed({ kind: 'ui', action, value, t_req: this.tReq(ms) }, ms); }
  frameAt(ms) { const r = this.run; if (r.phase === 'READY' || r.phase === 'RUNNING' || r.phase === 'COUNTDOWN') r.advanceTo(r.gridFloor(this.tReq(ms))); }
  // 墙钟时刻的状态（复制后推进，不改变主模拟）——只用于检查转角等瞬时量
  snap() { return this.run.snapshot(); }
}

/* 脚本玩家的控制参数：与 AI 同一个策略函数（M2.ai.policy）、同样的决策频率（每个 tick 一次，即每 1/120 s 可以改一次按键），车道取中线。
 * 与 AI 的一处不同（第二轮）：脚本的转向请求可以每个 tick 切换一次（AI 至少隔 2 个 tick）。原因：间隔 2 个 tick 时脚本用快响应转向（S1）
 * 会来回摆动并冲出路面，无法用同一个脚本比较全部零件。这个按键频率人手做不到——脚本结果不代表人类能开成这样。
 * SCRIPT_LEVEL：脚本使用自身抓地/制动能力的比例。固定值，介于 AI“中”与“快”之间；所有配置都用同一个值，不按配置调整。 */
const CTL = Object.assign({}, M2.AI_CTL, { lane: 0, dwell_s: 1 / 120, yield_use: 1 });   // impl-8：脚本驾驶代表人类玩家，不自动让线（让线是对手与车手的行为）
const SCRIPT_LEVEL = Object.freeze({ grip_use: 0.90, brake_use: 0.88 });
/* 在 Driver 上脚本驾驶到 Run 结束或 tMax 秒。opt: { ctl, level, frameMs, stopWhen(run), onFrame(d, ms), t0Ms, pedalOverride, pitPlan }
 * pitPlan（impl-5）：[{ lap, to }]——在第 lap 圈末进站换 to（T0/T1/T2）。脚本像玩家一样按 P 键把进站请求切到 to。
 * 脚本每帧（默认 120 Hz）读取：玩家车精确状态、完整道路几何、其他车的赛道位置与速度；然后只通过按键事件驾驶。
 * 被前车挡住时按 AI 的同一条交通规则选旁边的空车道。 */
function scriptDrive(d, opt) {
  opt = opt || {};
  const ctl = Object.assign({}, CTL, opt.ctl || {}), level = Object.assign({}, SCRIPT_LEVEL, opt.level || {}), run = d.run, frameMs = opt.frameMs || 1000 / 120;
  const mem = M2.ai.newMem(ctl);
  const KEY = { 1: 'ArrowLeft', '-1': 'ArrowRight' }, PK = { throttle: 'KeyW', brake: 'KeyS', coast: null };
  let r = 0, pedal = 'coast', ms = opt.t0Ms || 0, frames = 0, epoch = run.camEpoch, inPit = false;
  const pitDone = new Set();
  const tMax = opt.tMax || 300;
  while (!run.end && run.t < tMax) {
    ms += frameMs; frames++;
    d.frameAt(ms);
    if (run.end) break;
    if (opt.onFrame && opt.onFrame(d, ms) === 'stop') break;
    if (run.phase === 'PAUSED') continue;
    const p = run.player();
    if (run.camEpoch !== epoch) { epoch = run.camEpoch; r = 0; pedal = 'coast'; Object.assign(mem, M2.ai.newMem(ctl)); }   // 恢复（T）清空了按住集合：脚本也从头开始
    if (p.pit) { if (!inPit) { inPit = true; pitDone.add(run.lapOf(p)); } if (opt.stopWhen && opt.stopWhen(run)) break; continue; }   // 维修区接管：不按键
    if (inPit) { inPit = false; Object.assign(mem, M2.ai.newMem(ctl)); }
    let want;
    if (opt.pitPlan && (run.phase === 'RUNNING' || run.phase === 'COUNTDOWN')) {
      const L = run.lapOf(p), e = opt.pitPlan.find(x => x.lap === L && !pitDone.has(x.lap)); want = e ? e.to : null;
    } else if (opt.autoPit && run.phase === 'RUNNING' && run.T.pit && run.laps != null) {   // 与 AI 同一条进站规则，在同一个决策点
      const sd = run.T.norm(run.T.pit.s_in - M2.AI_PIT.pit_look), f = run.T.fwd(sd, p.s);
      if (f >= 0 && f < 6 && p.passes >= 1) want = M2.ai.pitDecide(p, run); else want = p.pitReq;
    }
    if (want !== undefined && want !== p.pitReq) {
      for (let n = 0; n < 4 && p.pitReq !== want; n++) { const rr = d.key(ms, 'down', 'KeyP'); d.key(ms, 'up', 'KeyP'); if (rr.decision !== 'accepted') break; }
    }
    let out = { r: 0, pedal: 'throttle' };
    if (run.phase === 'RUNNING' || run.phase === 'READY') out = M2.ai.policy(p, run.T, p.P, ctl, mem, ms / 1000, { others: M2.ai.othersOf(p, run) }, level, frameMs / 1000);
    if (run.phase === 'COUNTDOWN') out = { r: 0, pedal: 'coast' };
    if (opt.pedalOverride) out.pedal = opt.pedalOverride(run, out.pedal);
    if (out.pedal !== pedal) { if (PK[pedal]) d.key(ms, 'up', PK[pedal]); if (PK[out.pedal]) d.key(ms, 'down', PK[out.pedal]); pedal = out.pedal; }
    // impl-6：电推改为按住 ShiftLeft 释放。脚本在车上有电池时一直按住（= impl-5 的“推进即释放”）；opt.ers === false 时不按
    if (p.P.ers_cap > 0 && opt.ers !== false && (run.phase === 'RUNNING' || run.phase === 'READY') && !run.Hs.ShiftLeft) d.key(ms, 'down', 'ShiftLeft');
    if (out.r !== r) { if (r) d.key(ms, 'up', KEY[r]); if (out.r) d.key(ms, 'down', KEY[out.r]); r = out.r; }
    if (opt.stopWhen && opt.stopWhen(run)) break;
  }
  return { ms, frames };
}

function exportLog(drivers) { return M2.replay.sessionLog(drivers.map(d => M2.replay.runRecord(d.run)), { note_test: 'node test' }); }

module.exports = { M2, Driver, scriptDrive, exportLog, H, SCRIPT_LEVEL, SCRIPT_CTL: CTL };
