/* M2 impl-13 P4 D3 影子对照（spec.fb13；规则见 config.js M2.FB13，设计见 docs/设计_impl-13.md）。
 *
 * 影子 = 用完全相同的设置（同种子、同公平骰子、同车手和车子）另跑一场“你一个键都不按”的比赛：车手按他自己的默认规则开、进站。
 * 它不读你的任何操作，所以比赛一开始就能在后台算；每圈过线的时间和名次与你的比赛逐圈对照，就知道“你的指令到底赚了没有”。
 *
 * 三种跑法：
 *   1) Web Worker（首选）：从页面里带 data-m2eng 的脚本取源码文本，拼成 Blob 在后台线程里跑；双击 M2_play.html（file://）也能用；
 *   2) 主线程切片（Worker 不可用，或开发时脚本是 src= 外链读不到文本）：每次 setTimeout 里最多算 budget 毫秒，不卡画面；
 *   3) Node 里同步跑完（测试）。
 * 影子比赛只用 M2.Run，不依赖 DOM / three.js；与你的比赛是同一份引擎代码，所以同一个设置得到同一个结果（逐位一致，测试里验证）。
 * 纯函数 settle / decompose 把“你的逐圈记录”和“影子的逐圈记录”对成一行弹字和结果页的拆名次，各行相加等于总差。 */
(function (root) {
  'use strict';
  const M2 = root.M2;

  /* 影子比赛的设置：与你的设置相同（保留 fb13：引擎用同一个函数记逐圈数据，口径一致），只换 run_id。 */
  function shadowSpec(spec) { const s = JSON.parse(JSON.stringify(spec)); s.run_id = 'shadow'; if (typeof s.mgr_advice === 'boolean') s.mgr_advice = false; delete s.radio_profile_q8; return s; }

  class Shadow {
    constructor(spec, opt) { this.run = new M2.Run(shadowSpec(spec)); this.ms = 0; this.nSeen = 0; this.t0 = Date.now(); this.trace = opt && opt.trace ? [] : null; }   // trace：影子车的位置记录（平铺 [t, x, y, th, …]，每 0.1 秒一组；只读车的位置，不影响比赛）
    get end() { return !!this.run.end; }
    /* 推进 simMs 毫秒的比赛时间（50 ms 一格，与测试里的 Driver 相同）；返回这次新过线的圈记录 */
    advance(simMs) {
      const run = this.run, out = [], stop = this.ms + simMs;
      while (!run.end && this.ms < stop && this.ms < 1500000) {
        this.ms += 50;
        if (run.phase === 'READY' || run.phase === 'RUNNING' || run.phase === 'COUNTDOWN') run.advanceTo(run.gridFloor(this.ms / 1000));
        if (this.trace && this.ms % 100 === 0) { const q = run.player(), r3 = x => Math.round(x * 1000) / 1000; this.trace.push(r3(run.t), r3(q.x), r3(q.y), r3(q.th)); }
        const L = run.fbst && run.fbst.laps; if (L) while (this.nSeen < L.length) out.push(L[this.nSeen++]);
      }
      return out;
    }
    /* 同步跑完（Worker 和 Node 测试用）；onLap 每圈回调一次 */
    runAll(onLap) { while (!this.end && this.ms < 1500000) { const r = this.advance(2000); if (onLap) for (const x of r) onLap(x); } if (this.end) this.advance(0); const L = this.run.fbst && this.run.fbst.laps; if (onLap && L) while (this.nSeen < L.length) onLap(L[this.nSeen++]); return this.result(); }
    result() {
      const run = this.run, P0 = run.player(), s = run.summary(), me = s.standings ? s.standings.find(r => r.id === P0.id) : null;
      return { laps: run.fbst ? run.fbst.laps.slice() : [], pits: P0.pits.length, done: !!run.end,
        fin: { t: s.finish_t, pen: s.mand ? s.mand.player_pen_s || 0 : 0, tot: s.mand && s.mand.finish_total != null ? s.mand.finish_total : s.finish_t, pos: me ? me.pos : null, n: s.standings ? s.standings.length : null, finished: !!s.finished }, wall_ms: Date.now() - this.t0 };
    }
  }

  /* 页面里的引擎源码文本（built 单文件里每个引擎脚本带 data-m2eng）。取不到返回 null。 */
  function engineSources() {
    if (typeof document === 'undefined') return null;
    const a = document.querySelectorAll('script[data-m2eng]'); if (a.length < 7) return null;   // config / track / sim / weather2 / ai / shadow13 / raceline（ai.js 用 M2.raceline.geometry）
    const out = []; for (const s of a) { if (!s.textContent || s.textContent.length < 1000) return null; out.push(s.textContent); }
    return out;
  }
  const WORKER_TAIL = "\n;self.onmessage = function (e) { var m = e.data; if (!m || m.cmd !== 'start') return; try { var sh = new self.M2.shadow13.Shadow(m.spec, { trace: !!m.trace }); var res = sh.runAll(function (rec) { self.postMessage({ t: 'lap', rec: rec }); }); if (sh.trace) self.postMessage({ t: 'trace', trace: sh.trace }); self.postMessage({ t: 'done', res: res }); } catch (err) { self.postMessage({ t: 'error', msg: String(err && err.message || err) }); } };\n";

  /* 开始跑影子：返回控制器 { mode, laps, res, err, done, stop() }；onLap(rec) 每过一圈、onDone(res) 跑完时回调（都在主线程）。 */
  function start(spec, onLap, onDone, opt) {
    const wantTrace = !!(opt && opt.trace);
    const ctl = { mode: 'none', laps: [], res: null, err: null, done: false, t0: Date.now(), ready_ms: null, stop() { ctl.stopped = true; if (ctl._w) { try { ctl._w.terminate(); } catch (e) { /* 忽略 */ } } } };
    const fin = res => { ctl.res = res; ctl.done = true; ctl.ready_ms = Date.now() - ctl.t0; if (onDone) onDone(res); };
    const slice = () => {   // 主线程切片：每次最多 6 ms 墙钟，剩下的留给画面
      ctl.mode = 'slice';
      let sh; try { sh = new Shadow(spec, { trace: wantTrace }); } catch (e) { ctl.err = String(e && e.message || e); return; }
      const STEPS_PER_SLICE = 720;   // deterministic: ~6 ms worth at typical speed, replaces Date.now budget
      const tick = () => {
        if (ctl.stopped) return; let steps = 0;
        try { while (!sh.end && steps < STEPS_PER_SLICE) { for (const r of sh.advance(250)) { ctl.laps.push(r); if (onLap) onLap(r); } steps++; } } catch (e) { ctl.err = String(e && e.message || e); return; }
        if (sh.end) { for (const r of sh.advance(0)) { ctl.laps.push(r); if (onLap) onLap(r); } if (sh.trace) ctl.trace = sh.trace; fin(sh.result()); } else setTimeout(tick, 8);
      };
      setTimeout(tick, 0);
    };
    try {
      const src = engineSources();
      if (src && typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
        const url = URL.createObjectURL(new Blob([src.map(s => ';' + s).join('\n') + WORKER_TAIL], { type: 'text/javascript' }));
        const w = new Worker(url); ctl._w = w; ctl.mode = 'worker';
        let got = false;
        w.onmessage = e => { const m = e.data; got = true; if (m.t === 'lap') { ctl.laps.push(m.rec); if (onLap) onLap(m.rec); } else if (m.t === 'trace') ctl.trace = m.trace; else if (m.t === 'done') { fin(m.res); w.terminate(); } else if (m.t === 'error') { ctl.err = m.msg; w.terminate(); if (!ctl.stopped) slice(); } };
        w.onerror = () => { if (ctl.done || ctl.stopped) return; ctl.err = 'worker_error'; try { w.terminate(); } catch (e) { /* 忽略 */ } slice(); };
        w.postMessage({ cmd: 'start', spec: JSON.parse(JSON.stringify(spec)), trace: wantTrace });
        return ctl;
      }
    } catch (e) { ctl.err = String(e && e.message || e); }
    slice(); return ctl;
  }

  /* 影子车在比赛时间 t 的位置（trace 是平铺的 [t, x, y, th, …]）；t 在记录之前返回第一组，之后返回最后一组；空记录返回 null。th 按最短弧插值。 */
  function ghostAt(trace, t) {
    const n = trace ? Math.floor(trace.length / 4) : 0; if (!n || !(t === t)) return null;
    if (t <= trace[0]) return { x: trace[1], y: trace[2], th: trace[3] };
    if (t >= trace[(n - 1) * 4]) return { x: trace[(n - 1) * 4 + 1], y: trace[(n - 1) * 4 + 2], th: trace[(n - 1) * 4 + 3] };
    let lo = 0, hi = n - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (trace[mid * 4] <= t) lo = mid; else hi = mid; }
    const a = lo * 4, b = hi * 4, f = (t - trace[a]) / (trace[b] - trace[a] || 1); let d = trace[b + 3] - trace[a + 3]; d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
    return { x: trace[a + 1] + (trace[b + 1] - trace[a + 1]) * f, y: trace[a + 2] + (trace[b + 2] - trace[a + 2]) * f, th: trace[a + 3] + d * f };
  }

  /* ---------- 纯函数：对账 ---------- */
  const f1 = x => (Math.round(x * 10) / 10).toFixed(1);
  const sgn = x => (x >= 0 ? '+' : '−') + f1(Math.abs(x));
  /* 过线报账：real / sh 是同一圈号的逐圈记录（{ lap, at, pos, ... }）；返回 { dPos（你比影子好几名，正 = 更好）, dT（你比影子快几秒，正 = 更快）, text, cls } */
  function settle(real, sh) {
    if (!real || !sh) return null;
    const F = M2.FB13, dPos = (sh.pos != null && real.pos != null) ? sh.pos - real.pos : 0, dT = sh.at - real.at;
    const same = Math.abs(dT) < F.settle_dt && dPos === 0;
    const pos = dPos === 0 ? '名次一样' : (dPos > 0 ? '+' + dPos + ' 名' : '−' + (-dPos) + ' 名');
    const text = same ? '和你一个键都不按差不多' : '比你一个键都不按：' + pos + '，' + (dT >= 0 ? '快 ' : '慢 ') + f1(Math.abs(dT)) + ' 秒';
    return { dPos, dT, text, cls: same ? 'info' : dT > 0 ? 'up' : dT < 0 ? 'down' : 'info' };
  }

  /* 结果页拆名次。R / S = { laps: [{ lap, at, pit, ns, t, ... }], fin: { tot, pen, pos, n }, cmds? }（R 来自你的 summary.fb，S 来自影子 result()）。
   * 逐圈用“过线时刻”相减（正 = 你更快）；按那一圈发生了什么归到三行：
   *   进站圈（你或影子那一圈在进站）／你调过节奏的圈（非标准节奏跑了 ≥ 1/4 圈）／其余圈（车手自己的发挥、被谁挡住、事故……）；
   * 再加一行罚时差。各行相加 = 总差，不留残差。节奏那一行同时给出“你下指令时弹字估的账”，估与实对着看。 */
  function decompose(R, S) {
    if (!R || !S || !R.laps || !S.laps) return null;
    const n = Math.min(R.laps.length, S.laps.length), F = M2.FB13, rows = { pit: { id: 'pit', name: '进站圈', s: 0, laps: [] }, pace: { id: 'pace', name: '你调过节奏的圈', s: 0, laps: [] }, other: { id: 'other', name: '其余圈（车手发挥 / 被挡 / 运气）', s: 0, laps: [] } };
    let pr = 0, ps = 0;
    for (let i = 0; i < n; i++) {
      const a = R.laps[i], b = S.laps[i], d = (b.at - ps) - (a.at - pr); pr = a.at; ps = b.at;
      const key = a.pit || b.pit ? 'pit' : (a.ns || 0) >= 0.25 * (a.t || 30) ? 'pace' : 'other';
      rows[key].s += d; rows[key].laps.push(i + 1);
    }
    const pen = { id: 'pen', name: '罚时（没进站）', s: ((S.fin && S.fin.pen) || 0) - ((R.fin && R.fin.pen) || 0), laps: [] };
    const list = [rows.pit, rows.pace, rows.other, pen].filter(r => r.laps.length || Math.abs(r.s) > 1e-9);
    const total = list.reduce((x, r) => x + r.s, 0);
    // 弹字估的账：每条节奏指令生效到下一条指令（或结束）之间的圈数 × 估算的每圈得失
    let est = 0; const cm = (R.cmds || []).filter(c => c.kind === 'pace'), lapT = R.laps.length ? R.laps[R.laps.length - 1].at / R.laps.length : 33, endK = R.laps.length ? Math.round(R.laps[R.laps.length - 1].at / M2.TIME.h_s) : 0;
    for (let i = 0; i < cm.length; i++) {
      const c = cm[i], k1 = cm[i + 1] ? cm[i + 1].k : endK;
      est += (c.est || 0) * Math.max(0, (k1 - c.k) * M2.TIME.h_s / lapT);   // 这条指令生效的圈数 × 弹字估的每圈得失
    }
    return { rows: list, total, est_pace: est, pos_real: R.fin ? R.fin.pos : null, pos_sh: S.fin ? S.fin.pos : null, n: R.fin ? R.fin.n : null, d_tot: S.fin && R.fin ? S.fin.tot - R.fin.tot : null, laps: n, fmt: { f1, sgn } };
  }

  M2.shadow13 = { Shadow, shadowSpec, start, settle, decompose, engineSources, ghostAt };
})(typeof globalThis !== 'undefined' ? globalThis : this);
