/* L2/Q8: native M2.Run, normal 120 Hz gates/driver. No mocks or estimated lap times.
 * Browser automation is Worker-only: Run mutates tyre-table context, so NEVER run it in the UI realm. */
(function (root) {
  'use strict';
  const M2 = root.M2, TS = M2.tunnelSetup;
  function result(run, id, options, observations) {
    const p = run.player(), laps = p.lapTimes.map((l, i) => ({ lap: i + 1, t: l.t, assisted: !!l.assisted }));
    const out = { setup: id, config_id: run.cfg.config_id, ride: run.ride, driver: run.spec.driver, seed: run.seed,
      laps, actual_laps: laps.length, total_s: laps.reduce((n, l) => n + l.t, 0), finish_s: p.finishT,
      finished: !!p.finished, reason: run.end ? run.end.reason : 'timeout', ticks: run.k, gate_passes: p.passes,
      gate_events: run.log.events.filter(e => e.type === 'lap' && e.car === p.id),
      trace_hash: M2.hash32(JSON.stringify(run.log.trace)), model: 'native G1; dry; no environmental wind' };
    const env = TS.environment(options);
    if (env.linked || run.windPhysics) {
      out.environment = env.linked ? env : { linked: true, source: 'l3', active: true, label: '正式 L3 · L3 分段物理风' };
      out.wind_active = !!run.windPhysics;
      out.model = run.windPhysics ? 'native G1; dry; segmented-load-v1 L3 (same race physics)' : out.model;
      out.physics = { mode: run.spec.mode, track: run.spec.track, laps: run.spec.laps, pilot: run.spec.pilot,
        stability: M2.windPhysics.stability(p), wind_observations: observations || null };
    }
    return out;
  }
  function runTwo(id, driver, seed, onLap, options) {
    const run = new M2.Run(TS.trialSpec(id, driver, 'driver', seed, options));
    let ms = 0, seen = 0;
    const observations = { counts: { S0: 0, END: 0 }, first: {} };
    while (!run.end && ms < 240000) {
      ms += 50; run.advanceTo(run.gridFloor(ms / 1000));
      if (run.windPhysics) {
        const w = M2.windPhysics.snapshot(run.player());
        if (w.zone) { observations.counts[w.zone]++; if (!observations.first[w.zone]) observations.first[w.zone] = { sim_s: run.t, ...w }; }
      }
      while (seen < run.player().lapTimes.length) {
        const l = run.player().lapTimes[seen++];
        if (onLap) onLap({ setup: id, actual_laps: seen, lap_s: l.t, sim_s: run.t });
      }
    }
    return result(run, id, options, observations);
  }
  function runPair(driver, seed, onLap, options) { return ['A', 'B'].map(id => runTwo(id, driver, seed, onLap, options)); }
  const files = ['config', 'track', 'sim', 'weather2', 'ai', 'shadow13', 'raceline', 'tunnel_setup', 'tunnel_engine'];
  async function sources(signal) {
    const inline = [...document.querySelectorAll('script[data-m2eng]')].map(s => s.textContent);
    if (inline.length >= files.length && inline.every(s => s.length > 100)) return inline;
    if (location.protocol === 'file:') throw new Error('请打开生成后的 dist/M2_play.html；源码 file 页面不能加载隔离引擎');
    return Promise.all(files.map(async f => {
      const r = await fetch(new URL('src/' + f + '.js', document.baseURI), { signal });
      if (!r.ok) throw new Error('引擎源码不可用：' + f); return r.text();
    }));
  }
  const tail = '\nself.onmessage = function(e) { try { var res = self.M2.tunnelEngine.runPair(e.data.driver, e.data.seed, function(p) { self.postMessage({type:"lap", value:p}); }, e.data.options); self.postMessage({type:"done", value:res}); } catch(err) { self.postMessage({type:"error", value:String(err.message || err)}); } };';
  function start(driver, seed, onProgress, onDone, options) {
    const ctl = { mode: 'worker', busy: true, stopped: false, url: null, worker: null, results: null, error: null, progress: [],
      stop() { ctl.stopped = true; ctl.busy = false; cleanup(); } };
    const abort = new AbortController(); let timer = null;
    function cleanup() {
      abort.abort(); if (timer) clearTimeout(timer); timer = null;
      if (ctl.worker) { ctl.worker.terminate(); ctl.worker.onmessage = ctl.worker.onerror = null; ctl.worker = null; }
      if (ctl.url) { URL.revokeObjectURL(ctl.url); ctl.url = null; }
    }
    function finish(res, error) {
      if (ctl.stopped || !ctl.busy) return;
      ctl.busy = false; ctl.results = res; ctl.error = error || null; cleanup(); if (onDone) onDone(res, ctl.error);
    }
    (async () => {
      try {
        if (typeof Worker !== 'function') throw new Error('Worker 不可用：工程师席已停用，不在主线程同步试跑');
        const src = await sources(abort.signal); if (ctl.stopped) return;
        ctl.url = URL.createObjectURL(new Blob([src.map(s => ';' + s).join('\n') + tail], { type: 'text/javascript' }));
        ctl.worker = new Worker(ctl.url);
        ctl.worker.onmessage = e => {
          if (ctl.stopped) return; const m = e.data;
          if (m.type === 'lap') { ctl.progress.push(m.value); if (onProgress) onProgress(m.value); }
          else if (m.type === 'done') finish(m.value, null);
          else if (m.type === 'error') finish(null, m.value);
        };
        ctl.worker.onerror = e => { e.preventDefault(); finish(null, '隔离引擎失败；未改比赛配置'); };
        timer = setTimeout(() => finish(null, '后台试跑超时；结果不是实测完成'), 120000);
        ctl.worker.postMessage({ driver, seed, options });
      } catch (e) { if (!ctl.stopped) finish(null, String(e.message || e)); }
    })();
    return ctl;
  }
  M2.tunnelEngine = { result, runTwo, runPair, start };
})(typeof globalThis !== 'undefined' ? globalThis : this);
