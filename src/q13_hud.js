/* Q13 presentation only. No simulation writes, random draws, input injection or timers.
 * Loaded after app.js. q12_feedback prepares facts before paint; q11Hud presents after HUD.
 */
(function (root) {
  'use strict';
  const M2 = root.M2;
  if (!M2 || M2.q13Hud) return;
  const $ = id => document.getElementById(id);
  const finite = Number.isFinite;
  const clamp = v => Math.max(0, Math.min(1, v));
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const selectors = Object.freeze({ card: '#q13Card', state: '#q13Card[data-state]', title: '#q13Title', tags: '#q13Tags', progress: '#q13Progress', perfectBand: '#q13Perfect', cursor: '#q13Cursor', keys: '#q13Keys', sprint: '#q13Sprint', temperatures: '#q13Temperatures', temperature: '[data-q13-temp]', call: '#q13Call', fx: '#q12Fx' });
  let env = null, ref = null, cursor = 0, events = [], call = null, counter = null, changedTyre = null, previousTyre = null;
  let captureTime = null, captureUntil = 0, captureModel = null, lastModel = null;
  const enabled = run => !!(run && run.spec && run.spec.q13 === true && run.spec.q16 !== true);
  function mount() {
    if ($('q13Card') || !$('stage')) return;
    const style = document.createElement('style'); style.id = 'q13-hud-style';
    style.textContent = `
      #stage.q13-focus #hud,#stage.q13-focus #q11Hud,#stage.q13-focus #q11Result,#stage.q13-focus #q12Feedback,
      #stage.q13-focus #wall,#stage.q13-focus #board,#stage.q13-focus #carHud,#stage.q13-focus #rdq,
      #stage.q13-focus #q8Panel,#stage.q13-focus #q8Alert,#stage.q13-focus #pop,#stage.q13-focus #toast,
      #stage.q13-focus #wxBig,#stage.q13-focus #hudR,#stage.q13-focus #info,#stage.q13-focus #cinfo,
      #stage.q13-focus #dTyreRow,#stage.q13-focus #dTyre2,#stage.q13-focus #dEnRow,#stage.q13-focus #dPitRow {display:none!important}
      #stage.q13-focus #windHud,#stage.q13-running #center{display:none!important}
      #q13Card[hidden],#q13Call[hidden]{display:none!important}
      #q13Card{position:absolute;z-index:14;left:1.2%;top:1.4%;width:clamp(250px,24%,365px);box-sizing:border-box;background:rgba(5,12,20,.96);border:1px solid #6fe5f0;border-left:4px solid #6fe5f0;border-radius:5px;color:#f4fbff;padding:.55em .7em;font-size:clamp(11px,.66em,17px);line-height:1.38;pointer-events:none;font-variant-numeric:tabular-nums;box-shadow:0 3px 14px #0006}
      #q13Card[data-kind=defend]{border-color:#ffc06b} #q13Card[data-kind=counter],#q13Card[data-state=counter]{border-color:#d3adff}
      #q13Card[data-state=result][data-success=true]{border-color:#85f1b6}
      #q13Card .q13-meta{display:flex;justify-content:space-between;gap:1em;font-size:.86em;color:#b2d7df}
      #q13Title{display:block;color:#fff5be;font-size:1.38em;letter-spacing:.025em;margin:.2em 0 .12em}
      #q13Tags{display:flex;gap:.35em;margin:.3em 0;flex-wrap:wrap} #q13Tags span{background:#213944;color:#d3f7fb;padding:.1em .4em;border-radius:3px;font-size:.88em;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #q13Progress{position:relative;height:1.42em;border:1px solid #c0d2df;border-radius:3px;background:#53363a;overflow:hidden;margin:.45em 0 .25em}
      #q13Perfect{position:absolute;inset-block:0;background:repeating-linear-gradient(135deg,#ffdd57 0,#ffdd57 5px,#c78f18 5px,#c78f18 9px);border-inline:2px solid #fff3b1;box-sizing:border-box;color:#171100;font-size:.78em;font-weight:900;text-align:center}
      #q13Elapsed{position:absolute;left:0;bottom:0;height:3px;background:#68f4ff} #q13Cursor{position:absolute;top:0;bottom:0;width:3px;background:#fff;box-shadow:0 0 5px #000}
      #q13Keys{display:flex;justify-content:space-between;align-items:center;gap:.6em;color:#fff2c5;font-size:.92em} #q13Keys kbd,#q13Sprint kbd{background:#f7e7ac;color:#151915;border:0;padding:.1em .4em;border-radius:2px;font:900 1em ui-monospace,monospace}
      #q13Sprint{color:#87eff1;font-size:.94em;margin:.3em 0} #q13Detail{color:#c3dce4;font-size:.92em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #q13Telemetry{margin-top:.25em;color:#a9c3ce;font-size:.9em}#q13Telemetry summary{pointer-events:auto;cursor:pointer;width:max-content}#q13Telemetry:not([open]) #q13Temperatures{display:none}#q13Temperatures{display:grid;grid-template-columns:repeat(3,1fr);gap:.22em .55em;border-top:1px solid #536974;padding-top:.4em;margin-top:.4em;font-size:.78em}
      #q13Temperatures span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis} #q13Temperatures b{color:#fff0b3} #q13Temperatures [data-player=true]{color:#8af4d2} #q13Temperatures [data-band=hot]{color:#ffb49a} #q13Temperatures [data-band=cold]{color:#9cd4ff}
      #q13Call{position:absolute;z-index:14;top:1.5%;left:calc(1.2% + clamp(250px,24%,365px) + 14px);right:17%;width:max-content;max-width:calc(80% - clamp(250px,24%,365px) - 20px);box-sizing:border-box;padding:.35em .7em;border-left:3px solid #ffe08a;border-radius:3px;background:rgba(5,12,20,.93);color:#fff2b9;font-size:clamp(11px,.67em,17px);font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none}
      @media(max-width:820px){#q13Card{width:clamp(230px,32%,280px);font-size:11px}#q13Call{left:calc(1.2% + clamp(230px,32%,280px) + 10px);right:1%;max-width:calc(97% - clamp(230px,32%,280px) - 10px);font-size:11px}}
    `;
    document.head.appendChild(style);
    const card = document.createElement('aside'); card.id = 'q13Card'; card.hidden = true; card.setAttribute('aria-label', '攻防与胎温');
    card.innerHTML = '<div class="q13-meta"><span id="q13Position"></span><span id="q13Lap"></span></div><strong id="q13Title"></strong><div id="q13Tags"></div><div id="q13Progress" role="progressbar" aria-label="出手窗口：金带 Perfect，带外 Good"><i id="q13Elapsed"></i><span id="q13Perfect">Perfect</span><i id="q13Cursor"></i></div><div id="q13Keys"></div><div id="q13Detail"></div><div id="q13Sprint"></div><details id="q13Telemetry"><summary>车阵胎温</summary><div id="q13Temperatures" aria-label="六车真实胎温"></div></details>';
    const radio = document.createElement('div'); radio.id = 'q13Call'; radio.hidden = true; radio.setAttribute('role', 'status'); radio.setAttribute('aria-live', 'polite');
    $('stage').appendChild(card); $('stage').appendChild(radio);
  }
  function temperatures(run, snap) {
    return (snap.cars || []).slice(0, 6).map((c, i) => {
      const raw = (run.cars || []).find(r => r.id === c.id), tyre = c.q13Tyre || raw && raw.q13Tyre || {};
      const band = tyre.band, bandText = ({ cold: '冷窗', warm: '升温', optimal: '最佳窗', window: '最佳窗', hot: '过热', overheated: '过热' })[band] || (typeof band === 'string' ? band : '—');
      return { id: c.id, name: c.name || String(c.id), player: c.isPlayer === true || i === 0, tyre: c.tyre, tempC: finite(tyre.tempC) ? tyre.tempC : null, band: band || null, bandText, lowC: finite(tyre.lowC) ? tyre.lowC : null, highC: finite(tyre.highC) ? tyre.highC : null };
    });
  }
  function nativeEvents(run, snap) {
    const rows = run && run.log && run.log.events || snap && snap.events || [];
    if (cursor > rows.length) cursor = 0;
    const next = rows.slice(cursor); cursor = rows.length;
    return next.filter(e => ['q13_counter', 'q13_pit_call', 'q13_pursuit', 'pit_service'].includes(e.type));
  }
  function eventText(e, snap) {
    const p = snap.cars[0], id = e.carId || e.car, c = snap.cars.find(c => c.id === id), name = e.name || c && c.name || id || '';
    const text = e.text || e.callText || e.message || e.call;
    if (typeof text === 'string') return text.split('\n')[0].slice(0, 78);
    const tyre = ({ T1: '软胎', T0: '中胎', T2: '硬胎', I: '半雨胎', W: '全雨胎' })[e.to || e.tyre] || e.to || e.tyre;
    if (e.type === 'q13_pit_call') return (name ? name + ' · ' : '') + '请求进站' + (tyre ? '换' + tyre : '') + ' · ' + (({ legal_last_entry: '最后合法入口', wear_boundary: '胎况临界', avoid_empty_extra_lap: '提前保胎', planned_stint: '按胎段计划', near_rival_undercut: '近身提前切站' })[e.reason] || '执行计划');
    if (e.type === 'q13_pursuit' && e.stop === 2) return name + ' · 二停新软出站，开始追击';
    if (e.type === 'pit_service' && e.stop === 2) return name + ' · 二停完成，换上' + (tyre || '新胎');
    if (e.type === 'pit_service') return (id === p.id || !id ? '你已换胎' : name + ' 已换胎') + (tyre ? ' → ' + tyre : '');
    if (e.type === 'q13_pursuit') return (name || '对手') + ' · 新软胎出站，开启追击' + (finite(e.gapSec) ? ' · 差 ' + Math.abs(e.gapSec).toFixed(2) + ' s' : '');
    return '';
  }
  function prepare(run, snap, now, extra) {
    mount(); const live = !!(enabled(run) && snap && snap.cars && snap.cars[0] && extra && extra.live);
    if ($('stage')) $('stage').classList.toggle('q13-focus', live);
    if ($('stage')) $('stage').classList.toggle('q13-running', live && snap.phase === 'RUNNING');
    if (!live) { if ($('q13Card')) $('q13Card').hidden = true; if ($('q13Call')) $('q13Call').hidden = true; env = lastModel = captureModel = null; captureUntil = 0; return []; }
    if (ref !== run) { ref = run; cursor = 0; events = []; call = counter = changedTyre = previousTyre = null; captureUntil = 0; captureTime = captureModel = null; }
    env = { run, snap, now, extra }; events = nativeEvents(run, snap);
    for (const e of events) {
      if (e.type === 'q13_counter') {
        if (['close', 'crossover', 'window', 'unavailable'].includes(e.phase)) counter = { event: e, t0: now, until: now + (e.phase === 'close' ? 2100 : 1700) };
        else if (e.phase === 'resolve') counter = null;
      }
      else {
        const actor = e.carId || e.car;
        const isPlayer = actor == null || actor === snap.cars[0].id;
        if (e.type === 'pit_service' && isPlayer) changedTyre = { until: now + 2600 };
        // Keep one tactical sentence. Important player calls preempt; opponents are throttled.
        const important = actor === snap.gapAhead?.id || actor === snap.gapBehind?.id || e.type === 'q13_pursuit';
        const rank = e.stop === 2 && e.type === 'q13_pursuit' ? 5 : e.stop === 2 && e.type === 'pit_service' ? 4 : isPlayer ? 3 : important ? 2 : 1;
        if (!call || now >= call.until || rank > (call.rank || 0) || rank === call.rank && now - call.t0 > 2500) { const text = eventText(e, snap); if (text) call = { event: e, text, rank, t0: now, until: now + (rank >= 4 ? 4700 : 3600) }; }
      }
    }
    const p = snap.cars[0], key = p.tyre + ':' + (p.pits || 0);
    if (previousTyre != null && previousTyre !== key) changedTyre = { until: now + 2600 };
    previousTyre = key;
    return events.slice();
  }
  function sprint(run, snap) {
    const p = snap.cars[0], raw = typeof run.player === 'function' ? run.player() : p, en = p.en || raw.en || {}, cr = en.cr || en.credit;
    const pct = finite(en.pct) ? en.pct : finite(en.E) && en.cap > 0 ? en.E / en.cap : null;
    const on = !!(cr && cr.on || p.otOn > 0);
    const legal = snap.phase === 'RUNNING' && !p.pit && !p.crash && !p.spin && !p.finished && !run.sc && !en.lock;
    let ready = false;
    if (legal && !on && !en.otNow) {
      if (typeof run.q12SprintReady === 'function') ready = run.q12SprintReady() === true;
      else if (typeof run._q12SprintReady === 'function') { const r = run._q12SprintReady(raw); ready = typeof r === 'boolean' ? r : !!(r && r.ready); }
      else ready = !!(cr && cr.left > .05 && pct != null && pct > .12 && !(cr.last && cr.uses > 0));
    }
    return { ready, on, pending: !!en.otNow, pct, text: on ? '冲刺生效' + (cr && finite(cr.left) ? ' · ' + cr.left.toFixed(1) + ' s' : '') : en.otNow ? '指令已收到' : ready ? '冲刺就绪 · 点按释放' : en.lock ? '充电恢复中' : '冲刺未就绪' };
  }
  function model(run, snap, now) {
    if (!enabled(run) || !snap || !snap.cars || !snap.cars[0]) return null;
    const p = snap.cars[0], q = run.q13 && (run.q13.window !== undefined || run.q13.active !== undefined) ? run.q13 : snap.q13 && snap.q13.window !== undefined ? snap.q13 : run.q12 || run.q11 || {};
    const t = run.t, w = q.window, a = q.active, last = q.last;
    const open = !!(w && finite(w.openT) && finite(w.closeT) && t >= w.openT && t < w.closeT);
    const fx = M2.q12Feedback && M2.q12Feedback.snapshot().presentation;
    const energy = sprint(run, snap), temps = temperatures(run, snap), mine = temps.find(c => c.player);
    let state = 'cruise', kind = '', title = '保持节奏', detail = '', tags = [], progress = null, success = null;
    const row = a || (open ? w : last), target = row && snap.cars.find(c => c.id === row.targetId);
    if (open) {
      state = 'window'; kind = w.kind; title = ({ attack: '超车窗口', defend: '防守窗口', counter: 'Counter · 反超窗口' })[kind] || '攻防窗口';
      if (w.secondChance && w.kind !== 'counter') title = 'Counter · ' + title;
      const duration = w.closeT - w.openT, elapsed = clamp((t - w.openT) / duration);
      progress = { duration, elapsed, lo: finite(w.perfectLo) ? clamp((w.perfectLo - w.openT) / duration) : 0, hi: finite(w.perfectHi) ? clamp((w.perfectHi - w.openT) / duration) : 0, remaining: w.closeT - t };
      const rr = w.resources || {}, risk = w.traits?.hardCounter ? '强敌防守' : w.tier === 'slow' ? '越级窄窗' : null;
      const reserve = w.softDelta > 0 ? '新软胎加宽' : rr.draft > .2 ? (rr.tailwind > 0 ? '尾流＋顺风' : '吃到尾流') : rr.energyPct > .55 ? '电量充足' : rr.energyPct < .2 ? '低电窄窗' : mine && mine.tempC != null ? mine.tempC.toFixed(0) + '°C · ' + mine.bandText : null;
      tags = [target ? target.name || target.id : w.targetId, risk || (finite(w.gapSec) ? Math.abs(w.gapSec).toFixed(2) + ' s' : null), reserve].filter(v => v != null).slice(0, 3);
      detail = w.secondChance ? '链窗已开 · J 再出手' : w.kind === 'counter' ? 'J 点按反超' : '';
    } else if (a || last && last.pending) {
      const r = a || last; state = 'executing'; kind = r.kind; title = (r.grade || '已出手') + ' · ' + (({ attack: '正在超车', defend: '正在守位', counter: '正在反超' })[kind] || '正在争位'); detail = target ? '目标 ' + target.name : '争位执行中';
    } else if (last && !last.pending && (finite(last.untilT) && t < last.untilT || fx && now < fx.until && ['success', 'failure'].includes(fx.kind))) {
      state = 'result'; kind = last.kind; success = last.success === true;
      title = success ? kind === 'defend' || last.held ? '守住位置' : kind === 'counter' ? '反超成功' : '超车成功' : last.grade === 'Pass' ? '窗口已过' : '争位未成';
      detail = success ? (target ? target.name : '') : last.grade === 'Pass' ? '' : (last.causeText || (last.sc ? '安全车 · 争位中断' : last.contact ? '轻擦后仍在并排' : '对手守住走线'));
    } else if (energy.pending || energy.on || energy.ready) { state = 'energy'; title = energy.on ? 'E · 冲刺生效' : energy.pending ? 'E · 指令已收到' : 'E · 冲刺就绪'; }
    else if (p.pit) { state = 'pit'; title = p.pit.ph === 'stop' ? '换胎中' : p.pit.ph === 'in' ? '进入维修区' : '出站'; detail = p.pit.to ? '目标胎 ' + p.pit.to : ''; }
    if (counter && now < counter.until && !open) {
      const phase = counter.event.phase; state = phase === 'unavailable' ? 'counter-unavailable' : 'counter'; kind = 'counter';
      title = phase === 'unavailable' ? '反击窗口未开' : phase === 'close' ? 'COUNTER · 对手封线' : phase === 'crossover' ? 'COUNTER · 交叉回击' : 'COUNTER · 链窗开启';
      detail = phase === 'unavailable' ? (({ no_safe_side: '无安全空侧', target_out_of_range: '目标离开争位范围', resources_low: '资源不足', interrupted: '攻防中断', no_corner_exit: '未形成出弯机会' })[counter.event.reason] || '等待下一机会') : phase === 'window' ? 'J 再次出手' : '改走空侧 · 出弯留意链窗';
    }
    if (changedTyre && now < changedTyre.until && !open && !a && state !== 'counter') { state = 'tyre-change'; title = '已换胎 · ' + (p.tyre || ''); detail = mine && mine.tempC != null ? mine.tempC.toFixed(1) + '°C · ' + mine.bandText : '新胎升温中'; }
    if (!tags.length) tags = [target && (target.name || target.id), mine && mine.tempC != null ? mine.tempC.toFixed(1) + '°C · ' + mine.bandText : null].filter(v => v != null);
    if (p.crash) { state = 'crash'; title = p.crash.flip ? '车辆翻转' : '事故'; detail = '等待车辆恢复'; }
    else if (p.finished) { state = 'finish'; title = '已冲线 · P' + p.pos; detail = 'Enter 查看结果'; }
    return { state, kind, title, detail, tags, progress, success, windowId: row && row.id, position: p.pos, count: snap.standings ? snap.standings.length : snap.cars.length, lap: Math.min(snap.laps || 12, Math.max(1, snap.lap || p.lap || 1)), laps: snap.laps, energy, temperatures: temps, call: call && now < call.until ? { text: call.text, source: call.event.type, event: call.event } : null, counter: counter && now < counter.until ? counter.event : null };
  }
  function text(id, value) { const el = $(id), s = String(value == null ? '' : value); if (el && el.textContent !== s) el.textContent = s; }
  function key(code) { const a = root.__m2, binds = a && a.binds ? a.binds() : {}; return esc(String(binds[code] || code).replace(/^Key/, '').replace(/^Digit/, '')); }
  function present(run, snap) {
    if (!env || !enabled(run)) return;
    const pinned = captureModel && env.now < captureUntil;
    const now = pinned ? captureTime : env.now, m = pinned ? captureModel : model(run, snap, now);
    if (!m || !$('q13Card')) return; lastModel = m;
    const card = $('q13Card'); card.hidden = false; card.dataset.state = m.state; card.dataset.kind = m.kind; card.dataset.success = String(m.success); card.dataset.windowId = m.windowId == null ? '' : String(m.windowId);
    const own = snap.cars[0], compound = ({T1:'软',T0:'中',T2:'硬'})[own.tyre] || own.tyre || '';
    text('q13Position', 'P' + (m.position || '—') + ' / ' + m.count + (finite(own.wear) ? '　' + compound + ' ' + Math.round(100 * clamp(1 - own.wear)) + '%' : '')); text('q13Lap', (({save:'保胎',std:'标准',push:'进攻'})[snap.agent?.pace] || '') + '　圈 ' + m.lap + ' / ' + (m.laps || '—')); text('q13Title', m.title); text('q13Detail', m.detail);
    const tags = m.tags.map(v => '<span>' + esc(v) + '</span>').join(''); if ($('q13Tags').innerHTML !== tags) $('q13Tags').innerHTML = tags;
    $('q13Progress').hidden = !m.progress;
    if (m.progress) {
      const p = m.progress; $('q13Progress').setAttribute('aria-valuemin', '0'); $('q13Progress').setAttribute('aria-valuemax', p.duration.toFixed(2)); $('q13Progress').setAttribute('aria-valuenow', (p.elapsed * p.duration).toFixed(2));
      $('q13Elapsed').style.width = p.elapsed * 100 + '%'; $('q13Cursor').style.left = 'calc(' + p.elapsed * 100 + '% - 2px)'; $('q13Perfect').style.left = p.lo * 100 + '%'; $('q13Perfect').style.width = Math.max(0, p.hi - p.lo) * 100 + '%';
      $('q13Keys').innerHTML = '<span><kbd>' + key('KeyJ') + '</kbd> 点按出手</span><span>余 ' + p.remaining.toFixed(1) + ' s · 带外 Good</span>';
    } else $('q13Keys').innerHTML = '';
    $('q13Sprint').dataset.ready = String(m.energy.ready); $('q13Sprint').innerHTML = '<kbd>' + key('KeyE') + '</kbd> ' + esc(m.energy.text) + (m.energy.pct != null ? ' · 电量 ' + Math.round(clamp(m.energy.pct) * 100) + '%' : '');
    const tempHtml = m.temperatures.map(c => '<span data-q13-temp="' + esc(c.id) + '" data-player="' + c.player + '" data-band="' + esc(c.band) + '" title="' + esc(c.name + ' · ' + c.tyre + ' · ' + c.bandText) + '">' + esc(c.player ? '你' : c.name.slice(0, 4)) + ' <b>' + (c.tempC == null ? '—' : c.tempC.toFixed(0) + '°C') + '</b> ' + esc(c.bandText) + '</span>').join('');
    if ($('q13Temperatures').innerHTML !== tempHtml) $('q13Temperatures').innerHTML = tempHtml;
    $('q13Call').hidden = !m.call; if (m.call) { text('q13Call', m.call.text); $('q13Call').dataset.source = m.call.source; }
  }
  function snapshot() { return { enabled: !!env, card: lastModel ? JSON.parse(JSON.stringify(lastModel)) : null, singleCard: !!($('q13Card') && !$('q13Card').hidden), selectors, events: events.slice() }; }
  // Pin only a copied card model, never Run.t, temperatures, input or render hold.
  function capture(ms) { if (!env) return null; captureTime = env.now; captureModel = JSON.parse(JSON.stringify(model(env.run, env.snap, env.now))); captureUntil = env.now + Math.max(80, Math.min(1500, Number(ms) || 500)); present(env.run, env.snap); return snapshot(); }
  M2.q13Hud = Object.freeze({ prepare, present, model, snapshot, capture, selectors, enabled }); root.__q13Hud = M2.q13Hud; mount();
})(typeof globalThis !== 'undefined' ? globalThis : this);
