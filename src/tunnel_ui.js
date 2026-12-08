/* L2 presentation only. All animation uses deterministic functions of display time.
 * No random, no physics writes, no external images/fonts/assets. */
(function (root) {
  'use strict';
  const M2 = root.M2, TS = M2.tunnelSetup, esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const state = { setup: 'A', driver: M2.DRIVERS[0].id, direction: 'head', strength: 1, results: null, trial: null, notice: '', tunnel_wind_link_q8: false, wind: 'garage' };
  let el = null, ctx = null, ctl = null, api = null, last = -Infinity, resultKey = null;
  const options = () => ({ tunnel_wind_link_q8: state.tunnel_wind_link_q8 === true, wind: state.wind, garageWind: !!(api && api.wind && api.wind()) });
  const condition = () => TS.environment(options());
  const key = () => JSON.stringify([state.driver, condition()]);
  function invalidate() { if (ctl && ctl.busy) ctl.stop(); ctl = null; state.results = null; state.trial = null; resultKey = null; }
  const dirs = { head: '迎面', left: '左侧', right: '右侧' }, strengths = ['关', '轻', '强'];
  function html() { return '<div id="tunnelViz" class="tunnel-l2"></div>'; }
  function mount(node, options) {
    api = options; if (el === node) { update(); return; }
    dispose(); el = node; api = options;
    el.innerHTML = '<div class="tw-handles"><fieldset><legend>01 演示风 · 仅预览</legend><label>方向 <select id="tw-dir">' + Object.keys(dirs).map(k => '<option value="' + k + '">' + dirs[k] + '</option>').join('') + '</select></label><label>强度 <select id="tw-strength">' + strengths.map((s, i) => '<option value="' + i + '">' + s + '</option>').join('') + '</select></label></fieldset>' +
      '<fieldset><legend>02 Setup · 尚未应用</legend><select id="tw-setup" aria-label="预览调校 A/B">' + TS.setups.map(s => '<option value="' + s.id + '">' + s.name + '</option>').join('') + '</select></fieldset>' +
      '<fieldset><legend>03 试跑车手 · 不招募</legend><select id="tw-driver" aria-label="试跑车手">' + M2.DRIVERS.map(d => '<option value="' + d.id + '">' + esc(d.who) + '</option>').join('') + '</select></fieldset>' +
      '<fieldset><legend>04 试跑物理风 · 不写正式配置</legend><label>Q8 联动 <select id="tw-link" aria-label="试跑风场联动"><option value="off">关 · 旧无风路径</option><option value="on">开 · 真实分段物理风</option></select></label><select id="tw-wind" aria-label="试跑风场来源"><option value="garage">跟车库（默认）</option><option value="none">无风基线</option><option value="l3">随正式 L3（强制开启）</option></select></fieldset></div>' +
      '<div class="tw-stage"><canvas id="tw-canvas" width="800" height="300" aria-label="车身与演示气流，非流体仿真"></canvas><span id="tw-flow"></span><b>DISPLAY ONLY / 非 CFD</b></div>' +
      '<div id="tw-facts" class="tw-facts"></div><div class="tw-seat"><h2>工程师席 <small>原生引擎 · 单车 · 干地 · 各 2 圈</small></h2><div id="tw-results" aria-live="polite"></div><div id="tw-trial"></div></div><div id="tw-notice" role="status"></div>';
    ctx = el.querySelector('canvas').getContext('2d');
    for (const [id, key] of [['tw-dir', 'direction'], ['tw-strength', 'strength'], ['tw-setup', 'setup'], ['tw-driver', 'driver']]) {
      const select = el.querySelector('#' + id); select.value = state[key];
      select.onchange = () => { if (key === 'driver') invalidate(); if (key === 'setup') state.trial = null; state[key] = key === 'strength' ? Number(select.value) : select.value; state.notice = '预览已更新；正赛零件、车手和种子未变。'; update(); };
    }
    const link = el.querySelector('#tw-link'), wind = el.querySelector('#tw-wind');
    link.value = state.tunnel_wind_link_q8 ? 'on' : 'off'; wind.value = state.wind;
    link.onchange = () => { invalidate(); state.tunnel_wind_link_q8 = link.value === 'on'; state.notice = '试跑条件已切换；旧成绩已清空，需重新实跑。正式赛不变。'; update(); };
    wind.onchange = () => { invalidate(); state.wind = wind.value; state.notice = '试跑风场已切换；旧成绩已清空，需重新实跑。'; update(); };
    update(); draw(0);
  }
  function update() {
    if (!el) return; if (resultKey && resultKey !== key()) invalidate();
    const env = condition(), s = TS.get(state.setup), W = M2.windTunnel(s.parts, s.ride), current = api.state();
    el.querySelector('#tw-wind').disabled = !state.tunnel_wind_link_q8;
    el.querySelector('#tw-facts').innerHTML = '<p><b>配置事实</b> ' + esc(M2.resolveParts(s.parts).config_id) + ' · 离地 ' + esc(M2.RIDE[s.ride].name) + '；车库仍是 ' + esc(M2.resolveParts(current.parts).config_id) + ' / ' + esc(M2.RIDE[current.ride].name) + '</p>' +
      '<p><b>模型读数，非圈速实测</b> 下压 ' + W.df.toFixed(5) + ' / 阻力 ' + W.drag.toFixed(4) + ' · 无尾流极速 ' + W.top.toFixed(2) + ' u/s · 路肩惩罚 ' + W.kerb.toFixed(2) + '</p>' +
      '<p><b>物理边界</b> ' + esc(s.note) + ' 演示风仅改线条/微动，不进入正式赛。正式 L3 另在车库独立开启。Q8 开启时，工程师席与亲自试车同步使用所选真实风场；关闭仍走旧无风路径。单车无跟驰，不是 CFD 或圈速预估。</p>';
    el.querySelector('#tw-facts').innerHTML += '<p><b>当前试验配置</b> ' + esc(s.name) + ' / 车手 ' + esc(M2.DRIVERS.find(d => d.id === state.driver).who) + ' / ' + esc(env.label) + ' / loopB / 干地 / 单车 / 2圈 / seed ' + TS.seed + '；A/B 工程师比较同时跑两套。车库正式风：' + (options().garageWind ? '开' : '关') + '。本人驾驶也同步该风场；原生模型仍读取所选车手 agent.rt.con 稳定性，不是中性自驾假设。</p>';
    el.querySelector('#tw-flow').textContent = state.strength === 0 ? '气流 Ⅰ：静止' : state.direction === 'head' ? '气流 Ⅱ：平顺演示' : '气流 Ⅲ：侧向偏转演示';
    const lines = state.results ? state.results.map(r => '<div><b>' + esc(r.setup) + '</b> <small>[' + esc(r.environment ? r.environment.label : '旧路径 · 无环境风') + ']</small> ' + (r.finished && r.actual_laps === 2 ? r.total_s.toFixed(3) + ' 秒 / 实际 2 圈' : '未完成 / 实际 ' + r.actual_laps + ' 圈') + ' <small>' + r.laps.map((l, i) => (i + 1) + '圈 ' + l.t.toFixed(3) + 's').join(' · ') + ' / ' + esc(r.config_id) + ' / 车手 ' + esc(M2.DRIVERS.find(d => d.id === r.driver).who) + '</small></div>').join('') : (ctl && ctl.busy ? '后台 Worker 计算中：' + (ctl.progress.length ? ctl.progress.map(p => p.setup + ' 实际 ' + p.actual_laps + '/2 圈').join(' · ') : '准备原生引擎') : '未跑实测。明确点击左侧「工程师跑 A/B」后计算。');
    el.querySelector('#tw-results').innerHTML = lines + '<small>同车手、固定试跑种子 ' + TS.seed + '、同发车位；总秒数 = 两次真实过线圈时之和（不含倒计时及发车至首线）。不代表 12 圈正赛。</small>';
    el.querySelector('#tw-trial').textContent = state.trial ? '亲自驾驶：实际 ' + state.trial.actual_laps + ' 圈' + (state.trial.actual_laps ? ' / ' + state.trial.total_s.toFixed(3) + ' 秒' : '，已退出') + '（' + (state.trial.wind_active ? '真实 L3 物理风' : '无环境风') + ' · ' + state.trial.setup + ' / ' + state.trial.config_id + ' / ' + state.trial.driver + ' · 独立试车，未计入正赛成绩）' : '可选亲自驾驶 2 圈；W 推进 / S 制动 / ←→ 转向；Esc 暂停后可退出。';
    el.querySelector('#tw-notice').textContent = state.notice;
  }
  function engineer() {
    if (ctl && ctl.busy) { state.notice = '正在试跑，重复启动已忽略。'; update(); return; }
    state.results = null; state.notice = '正在隔离线程中执行；没有改正赛配置。';
    const driver = state.driver, opt = options(); resultKey = key();
    ctl = M2.tunnelEngine.start(driver, TS.seed, () => update(), (res, error) => { state.results = res; state.notice = error || 'A/B 实际试跑完成；演示风未进入比赛物理。车手 ' + M2.DRIVERS.find(d => d.id === driver).who; update(); }, opt); update();
  }
  function apply() {
    const s = TS.get(state.setup), res = api.apply({ parts: Object.assign({}, s.parts), ride: s.ride });
    state.notice = res.ok ? '已明确应用 ' + s.id + '：六件 + ride 一次提交；没有更改车手、天气或种子。' : '未应用：' + res.rejected.join(', '); update();
  }
  function drive() { if (ctl && ctl.busy) ctl.stop(); api.drive(TS.trialSpec(state.setup, state.driver, 'self', TS.seed, options())); }
  function stop() { if (ctl) ctl.stop(); state.notice = '后台试跑已取消并清理。'; update(); }
  function trialDone(r) { state.trial = r; resultKey = key(); }
  function dispose() { if (ctl && ctl.busy) ctl.stop(); if (el) el.querySelectorAll('select').forEach(s => { s.onchange = null; }); el = ctx = null; last = -Infinity; }
  function step(now) { if (!ctx || now - last < 33) return; last = now; draw(now / 1000); }
  function draw(t) {
    if (!ctx) return; const c = ctx, s = TS.get(state.setup), side = state.direction === 'left' ? 1 : state.direction === 'right' ? -1 : 0, k = state.strength;
    c.clearRect(0, 0, 800, 300); c.fillStyle = '#0b1522'; c.fillRect(0, 0, 800, 300);
    c.strokeStyle = '#1e3449'; c.lineWidth = 1;
    for (let x = 0; x <= 800; x += 40) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, 300); c.stroke(); }
    for (let y = 0; y <= 300; y += 40) { c.beginPath(); c.moveTo(0, y); c.lineTo(800, y); c.stroke(); }
    for (let i = 0; i < 18; i++) {
      const y = 16 + i * 15, phase = k ? (t * (22 + k * 20) + i * 19) % 60 : 0;
      c.strokeStyle = side ? '#8abaf0' : '#68d8cf'; c.globalAlpha = k ? 0.56 : 0.16; c.lineWidth = k === 2 ? 1.7 : 1;
      c.setLineDash(k ? [34, 26] : []); c.lineDashOffset = -phase; c.beginPath();
      for (let x = 0; x <= 800; x += 16) {
        const envelope = Math.exp(-Math.pow((x - 430) / 155, 2)), away = y < 164 ? -1 : 1;
        const deflect = k ? envelope * away * Math.max(0, 1 - Math.abs(y - 164) / 130) * (s.id === 'A' ? 30 : 19) : 0;
        const yy = y + deflect + side * k * (x / 800 - 0.5) * 50;
        if (x === 0) c.moveTo(x, yy); else c.lineTo(x, yy);
      } c.stroke();
    }
    c.globalAlpha = 1; c.setLineDash([]);
    c.strokeStyle = '#657a8d'; c.beginPath(); c.moveTo(0, 233); c.lineTo(800, 233); c.stroke();
    const heave = k ? Math.sin(t * 2.3) * k * 1.1 : 0, ride = s.ride === 'high' ? -10 : -2;
    c.save(); c.translate(400, 205 + ride + heave); c.rotate(side * k * Math.sin(t * 1.8) * 0.007);
    c.fillStyle = '#dda941'; c.beginPath(); c.moveTo(-164, -12); c.lineTo(-66, -22); c.lineTo(-12, -47); c.lineTo(58, -42); c.lineTo(110, -17); c.lineTo(172, -15); c.lineTo(166, 6); c.lineTo(-162, 8); c.closePath(); c.fill();
    c.fillStyle = '#24485d'; c.beginPath(); c.moveTo(-47, -25); c.lineTo(-9, -42); c.lineTo(47, -38); c.lineTo(69, -22); c.closePath(); c.fill();
    c.fillStyle = '#f5d480'; c.fillRect(-183, 2, 34, s.id === 'A' ? 8 : 4); c.fillRect(123, s.id === 'A' ? -50 : -28, 63, s.id === 'A' ? 8 : 4); c.fillRect(150, -27, 5, 29);
    for (const x of [-101, 105]) { c.fillStyle = '#05080c'; c.beginPath(); c.ellipse(x, 5, 28, 27, 0, 0, Math.PI * 2); c.fill(); c.strokeStyle = s.parts.tyre === 'T1' ? '#ec6864' : '#d7c24b'; c.lineWidth = 3; c.stroke(); c.fillStyle = '#718391'; c.beginPath(); c.arc(x, 5, 11, 0, Math.PI * 2); c.fill(); }
    c.fillStyle = '#101c28'; c.font = 'bold 21px sans-serif'; c.fillText(s.id, -15, -2); c.restore();
  }
  M2.tunnelUI = { html, mount, engineer, apply, drive, stop, dispose, step, trialDone, state,
    status: () => ({ busy: !!(ctl && ctl.busy), mode: ctl ? ctl.mode : null, url_live: !!(ctl && ctl.url), worker_live: !!(ctl && ctl.worker), error: ctl && ctl.error, results: state.results }) };
})(typeof globalThis !== 'undefined' ? globalThis : this);
