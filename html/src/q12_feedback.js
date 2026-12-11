/* Q12 presentation only: consumes native q11/q12 facts; never writes Run/spec/input/RNG.
 * Loaded after app.js. Hooks are optional so older app builds remain safe.
 * Perfect hit-stop freezes render submission, NOT advanceTo / Run.t / input timestamps.
 */
(function (root) {
  'use strict';
  const M2 = root.M2;
  if (!M2 || M2.q12Feedback) return;
  const state = { motion: true, sound: true, hitStop: true };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const $ = id => document.getElementById(id);
  const media = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  let runRef = null, ctx = null, canvas = null, panel = null, env = null;
  let impulse = null, contact = null, prev = null, eRequest = null, sequence = 0;
  let ePending = null;
  let captureUntil = 0, captureTime = null, lastEvent = null;
  const history = [], seen = new Set();
  const causeFallback = {
    timeout: '窗口结束，本次未出手', target_out_of_range: '目标车已离开可争夺范围',
    phase_changed_before_press: '前后位置已变化，原窗口不再适用', no_safe_side: '没有安全的并排空间',
    interrupted: '车辆状态或驾驶方式变化，中断争位', physical_outcome: '执行结束，未形成真实位置优势'
  };
  function cause(last) {
    if (!last) return '';
    if (last.causeText) return String(last.causeText);
    if (last.q17 && last.q17.failureText) return String(last.q17.failureText);
    if (last.safetyCar || last.sc) return '安全车中断争位';
    if (last.contact && last.success !== true) return '接触后未完成争位';
    return causeFallback[last.reason || last.cause] || '未赢下这次争位；真实车距没有满足成功条件';
  }
  function mount() {
    if (canvas || !$('stage')) return;
    const style = document.createElement('style'); style.id = 'q12-feedback-style';
    style.textContent = `
      #stage.q12-duel-focus #carHud{display:none!important}
      #q12Fx{position:absolute;inset:0;width:100%;height:100%;z-index:6;pointer-events:none}
      #q12Feedback{position:absolute;left:1.2%;top:40%;width:22%;box-sizing:border-box;z-index:12;pointer-events:none;color:#eef6fa;font-size:.62em;line-height:1.45}
      #q12Feedback[hidden]{display:none!important}
      #q12Feedback .q12-card{padding:.5em .65em;border-left:3px solid #73dfef;background:rgba(8,16,23,.9);border-radius:3px}
      #q12Feedback[data-feedback="perfect"] .q12-card{border-color:#ffe579}
      #q12Feedback[data-feedback="success"] .q12-card{border-color:#76f2b5}
      #q12Feedback[data-feedback="failure"] .q12-card{border-color:#eea08e}
      #q12Feedback strong{display:block;font-size:1.35em;letter-spacing:.045em}
      #q12Feedback .q12-detail{color:#c0d0d8;font-size:.94em}
      #q12Feedback .q12-velocity{font-variant-numeric:tabular-nums;color:#8de8f4;font-weight:700}
      #q12FeedbackOptions{position:absolute;right:1.2%;bottom:1%;z-index:15;font-size:.53em;color:#bfcbd0;background:rgba(8,16,23,.83);border-radius:3px;padding:.2em .45em}
      #q12FeedbackOptions[hidden]{display:none!important} #q12FeedbackOptions summary{cursor:pointer}
      #q12FeedbackOptions label{display:block;margin:.3em 0} #q12FeedbackOptions input{vertical-align:middle}
      #q11Hud .q11-kicker{color:#a0cbd6} #q11Hud .q12-last-four{color:#ffdc84;font-weight:700}
      #q11Hud .q11-hint{display:block!important;white-space:normal;line-height:1.4}
      #q11Hud .q12-segment{font-weight:700;color:#bde6ed;margin-top:.2em}
      #q11Hud .q12-band-note{font-size:.9em;color:#ffe9a0}
      #q11Result[data-success="true"]{border-color:#76f2b5}
      @media(max-width:820px){#q11Hud,#q11Result,#q12Feedback{width:29%;font-size:.57em} #q12FeedbackOptions{font-size:.55em}}
    `;
    document.head.appendChild(style);
    canvas = document.createElement('canvas'); canvas.id = 'q12Fx'; canvas.setAttribute('aria-hidden', 'true');
    $('stage').appendChild(canvas); ctx = canvas.getContext('2d');
    panel = document.createElement('aside'); panel.id = 'q12Feedback'; panel.hidden = true;
    panel.setAttribute('role', 'status'); panel.setAttribute('aria-live', 'polite'); panel.setAttribute('aria-atomic', 'true');
    panel.innerHTML = '<div class="q12-card"><strong id="q12FeedbackTitle"></strong><div id="q12FeedbackDetail" class="q12-detail"></div><div id="q12FeedbackSpeed" class="q12-velocity"></div></div>';
    $('stage').appendChild(panel);
    const opt = document.createElement('details'); opt.id = 'q12FeedbackOptions'; opt.hidden = true;
    opt.innerHTML = '<summary>反馈选项</summary><label><input type="checkbox" data-q12-option="motion" checked> 焦点动效（遵循系统减弱动态）</label><label><input type="checkbox" data-q12-option="hitStop" checked> Perfect 100ms画面微顿</label><label><input type="checkbox" data-q12-option="sound" checked> 确认音（遵循游戏静音）</label>';
    opt.addEventListener('change', e => { if (e.target.dataset.q12Option) state[e.target.dataset.q12Option] = e.target.checked; });
    $('stage').appendChild(opt);
  }
  function options() {
    const e = env || {}, cs = e.cam && e.cam.settings || {};
    return { motion: state.motion && !media.matches && !!e.live && e.view && e.view.effects !== false && e.view.effects !== 'off',
      shake: cs.shake !== false && cs.tremor !== false && cs.mode !== 'overview',
      fov: cs.dynamic !== false && cs.mode !== 'overview', sound: state.sound && e.live && e.tone && e.tone.enabled };
  }
  // Reuse the game's unlocked context/master; no second context, timer or RNG.
  function sound(kind) {
    const op = options(), tone = env && env.tone;
    if (!op.sound || !tone.ctx || tone.ctx.state !== 'running') return;
    const ac = tone.ctx, time = ac.currentTime;
    const notes = kind === 'counter' ? [[135, 0, .13], [67, .016, .18], [820, .045, .055]] : kind === 'perfect' ? [[740, 0, .09], [1110, .065, .12]] : kind === 'success' ? [[660, 0, .10], [990, .09, .14]] : kind === 'energy' ? [[230, 0, .16], [740, .035, .11]] : kind === 'contact' ? [[95, 0, .05]] : [[620, 0, .065]];
    notes.forEach(([f, d, duration]) => {
      const osc = ac.createOscillator(), gain = ac.createGain(), t = time + d;
      osc.type = kind === 'counter' ? 'triangle' : kind === 'contact' || kind === 'energy' ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f, t);
      if (kind === 'contact') osc.frequency.exponentialRampToValueAtTime(48, t + duration);
      if (kind === 'counter' && f < 200) osc.frequency.exponentialRampToValueAtTime(38, t + duration);
      gain.gain.setValueAtTime(0, t); gain.gain.linearRampToValueAtTime(kind === 'counter' ? .24 : kind === 'contact' ? .12 : .16, t + .004);
      gain.gain.exponentialRampToValueAtTime(.0001, t + duration);
      osc.connect(gain); gain.connect(tone.master || ac.destination); osc.start(t); osc.stop(t + duration + .015);
      osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    });
  }
  function emit(kind, row, title, detail, duration, now) {
    const p = env.snap.cars[0];
    impulse = { kind, t0: now, until: now + duration, startV: p.v, title, detail };
    if ((kind === 'perfect' || kind === 'counter') && options().motion && state.hitStop) impulse.holdUntil = now + 100;
    sound(kind);
    lastEvent = Object.freeze({ sequence: ++sequence, type: kind, wallMs: now, runT: env.run.t, grid: env.snap.k,
      id: row && row.id != null ? row.id : null, grade: row && row.grade || null,
      success: row && row.success === true, pending: !!(row && row.pending), causeText: row && row.causeText || null,
      speed: p.v, title, detail });
    history.push(lastEvent); if (history.length > 24) history.shift();
    root.dispatchEvent(new CustomEvent('q12-feedback', { detail: lastEvent }));
  }
  function reset() {
    seen.clear(); impulse = contact = prev = eRequest = lastEvent = null;
    ePending = null;
    captureUntil = 0; captureTime = null; history.length = 0;
  }
  function keyRequest(e) {
    const a = root.__m2;
    if (!e.isTrusted || e.repeat || !a || a.S.screen !== 'drive' || !a.S.run || a.S.run.phase !== 'RUNNING') return;
    const binds = a.binds ? a.binds() : {}, key = binds.KeyE || 'KeyE';
    if (e.code === key) eRequest = { wallMs: performance.now(), run: a.S.run, runT: a.S.run.t };
  }
  root.addEventListener('keydown', keyRequest, true);
  // Main loop calls BEFORE paint, with native latest snapshot. No snapshot edits.
  function tick(run, snap, now, extra) {
    mount(); if (!canvas) return;
    if (run !== runRef) { reset(); runRef = run; }
    env = Object.assign({ run, snap, now }, extra || {});
    if (run && run.spec.q14 === true) { impulse = contact = null; panel.hidden = true; $('q12FeedbackOptions').hidden = true; clear(); return; }
    const q13 = !!(run && run.spec && run.spec.q13 === true);
    const q13Events = M2.q13Hud ? M2.q13Hud.prepare(run, snap, now, extra) : [];
    const q = run && (run.q12 || run.q11), p = snap && snap.cars && snap.cars[0];
    const eligible = !!((q13 || q && q.enabled !== false) && p && env.live);
    $('stage').classList.toggle('q12-duel-focus', !!(eligible && q && (q.window || q.active)));
    $('q12FeedbackOptions').hidden = !eligible;
    if (!eligible) { impulse = contact = null; captureUntil = 0; panel.hidden = true; clear(); return; }
    const a = q && q.active, last = q && q.last;
    const pressed = a || (last && last.pending ? last : null);
    if (pressed) {
      const preparing = !!(pressed.q17 && pressed.q17.phase === 'approach');
      const key = 'press:' + pressed.id + (pressed.q17 ? ':' + pressed.q17.phase : '');
      if (!seen.has(key)) {
        seen.add(key);
        const perfect = pressed.grade === 'Perfect';
        emit(preparing ? 'queued' : perfect ? 'perfect' : 'good', Object.assign({}, pressed, { pending: true, success: false }),
          preparing ? '预选已记录 · 等待贴身' : perfect ? 'PERFECT · 精准出手' : 'GOOD · 已出手',
          preparing ? '尚未交锋 · 不启动走线或部署' : q13 ? '争位执行中' : perfect ? '完美时机已确认 · 争位执行中，不代表已超车' : '时机已确认 · 争位执行中', perfect ? 1300 : 850, now);
      }
    }
    if (last && !last.pending) {
      const key = 'resolve:' + last.id + ':' + (last.grade || '');
      if (!seen.has(key)) {
        seen.add(key);
        const success = last.success === true;
        const title = success ? (last.kind === 'defend' || last.held ? '守成成功 · 守住位置' : last.kind === 'counter' ? '反超成功 · 夺回位置' : '超车成功 · 已超过目标') : last.grade === 'Pass' ? '本次未出手' : '争位未成功';
        emit(success ? 'success' : 'failure', last, title,
          success ? (last.kind === 'defend' || last.held ? '真实防守结果已确认' : '真实纵向位置交换已确认') + (last.contact ? ' · 发生过接触' : '') : cause(last), 2800, now);
      }
    }
    const raw = run.player ? run.player() : p, en = raw.en || p.en;
    const on = !!(en && ((en.credit && en.credit.on) || (en.cr && en.cr.on))) || (p.otOn || 0) > 0;
    const ot = p.otOn || raw.otOn || 0;
    if (eRequest && eRequest.run === run && now - eRequest.wallMs < 700 && en && en.otNow) {
      ePending = { run, wallMs: now };
      emit('queued', null, 'E · 指令已收到', '待推进时释放 · 尚未开始冲刺', 1400, now);
      eRequest = null;
    }
    const requested = ePending && ePending.run === run || eRequest && eRequest.run === run && now - eRequest.wallMs < 700;
    if (prev && requested && (on && !prev.on || ot > prev.ot + .05)) {
      emit('energy', null, 'E · 冲刺已释放', '真实冲刺生效 · 电推加速中', 1600, now); eRequest = null;
      ePending = null;
    }
    if (ePending && (!en || !en.otNow && !on || now - ePending.wallMs > 60000)) ePending = null;
    if (eRequest && now - eRequest.wallMs > 700) eRequest = null;
    // tiers counts are native collision classifications; continuous contactK is NOT a fresh event.
    const tiers = raw.tiers || p.tiers || {}, light = tiers.light || 0;
    if (prev && light > prev.light) {
      contact = { t0: now, until: now + 500 };
      sound('contact');
      const event = Object.freeze({ sequence: ++sequence, type: 'contact', wallMs: now, runT: run.t, grid: snap.k, tier: 'light', speed: p.v });
      lastEvent = event;
      history.push(event); if (history.length > 24) history.shift(); root.dispatchEvent(new CustomEvent('q12-feedback', { detail: event }));
    }
    prev = { on, ot, light };
    // Only the actual one-move door-close triggers a counter thud. Window,
    // unavailable and resolve are factual states, not fresh impacts.
    for (const row of q13Events) if (row.type === 'q13_counter' && row.phase === 'close') {
      const key = 'counter:' + row.counterId;
      if (!seen.has(key)) {
        seen.add(key);
        emit('counter', Object.assign({}, row, { id: row.counterId, success: false }),
          'COUNTER · 对手封线', '改走空侧 · 出弯留意链窗', 1900, now);
      }
    }
  }
  function clear() { if (ctx && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height); }
  function time() { return env && captureTime != null && env.now < captureUntil ? captureTime : env ? env.now : performance.now(); }
  function renderState() {
    const op = options(), now = time(), age = impulse ? now - impulse.t0 : Infinity;
    const energy = impulse && impulse.kind === 'energy', perfect = impulse && impulse.kind === 'perfect';
    const counter = impulse && impulse.kind === 'counter';
    const f = op.motion && (energy || perfect || counter) ? Math.max(0, 1 - age / (counter ? 220 : energy ? 850 : 420)) : 0;
    const contactAge = contact ? now - contact.t0 : Infinity;
    const shake = op.motion && op.shake ? (perfect ? .0025 * Math.sin(age * .09) * Math.max(0, 1 - age / 160) : impulse && impulse.kind === 'good' ? .0014 * Math.sin(age * .10) * Math.max(0, 1 - age / 100) : 0) + (contact && contactAge < 110 ? .0012 * Math.sin(contactAge * .11) * Math.max(0, 1 - contactAge / 110) : 0) : 0;
    // Capture may retain visual accents, but NEVER stretches the real 100ms render hold.
    return { hold: !!(op.motion && state.hitStop && (perfect || counter) && env.now < impulse.holdUntil), fov: op.fov ? f * (counter ? -3.2 : energy ? 3 : 2.1) : 0, roll: shake,
      contactDamp: contact && contactAge < 500 ? .18 : 1 };
  }
  function project(lx, ly, z) {
    const p = env.snap.cars[0], w = M2.geomUtil.bodyToWorld(p.x, p.y, p.th, lx, ly), cam = env.cam;
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (env.use3d) { const s = cam.project(w[0], w[1], z); return s && s.w > 0 ? [(s.x + 1) * W / 2, (1 - s.y) * H / 2] : null; }
    const s = cam.toScreen(w[0], w[1]); return [s[0] * W / 1920, (s[1] - cam.heightPx(z)) * H / 1080];
  }
  function drawFx(now) {
    clear(); if (!ctx || !env || !env.live || !options().motion) return;
    const W = canvas.clientWidth, H = canvas.clientHeight, dpr = Math.min(root.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const CB = M2.CAR_BODY, rear = (CB.body_center ? CB.body_center[0] : .5) - CB.length / 2;
    const tail = project(rear - .2, 0, .36), front = project(rear + CB.length, 0, .4);
    if (!tail || !front) return;
    const dx = tail[0] - front[0], dy = tail[1] - front[1], len = Math.max(1, Math.hypot(dx, dy)), ux = dx / len, uy = dy / len;
    const a = impulse ? now - impulse.t0 : Infinity, kind = impulse && impulse.kind;
    const boost = kind === 'perfect' || kind === 'energy', fade = boost ? Math.max(0, 1 - a / (kind === 'energy' ? 1100 : 720)) : 0;
    if (fade > 0) {
      const L = clamp(len * .75, 20, 65), grad = ctx.createLinearGradient(tail[0], tail[1], tail[0] + ux * L, tail[1] + uy * L);
      grad.addColorStop(0, 'rgba(112,245,255,' + (.6 * fade) + ')'); grad.addColorStop(1, 'rgba(85,215,255,0)');
      ctx.strokeStyle = grad; ctx.lineWidth = clamp(len * .16, 5, 12); ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(...tail); ctx.lineTo(tail[0] + ux * L, tail[1] + uy * L); ctx.stroke();
      // Six short trails, beside/behind vehicle; never across its body or whole viewport.
      ctx.strokeStyle = 'rgba(162,239,255,' + (.55 * fade) + ')'; ctx.lineWidth = 1.2;
      for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
        const offset = clamp(len * .35, 13, 34) + i * 7, advance = 8 + i * 13 + (a % 90) / 6;
        const x = tail[0] - uy * side * offset + ux * advance, y = tail[1] + ux * side * offset + uy * advance;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + ux * (14 + i * 5), y + uy * (14 + i * 5)); ctx.stroke();
      }
    }
    if ((kind === 'perfect' && a < 150) || (kind === 'success' && a < 480)) {
      const duration = kind === 'perfect' ? 150 : 480, f = Math.max(0, 1 - a / duration), radius = clamp(len * .6, 22, 64) + a * .025;
      ctx.strokeStyle = kind === 'perfect' ? 'rgba(255,226,112,' + f + ')' : 'rgba(114,243,176,' + (.9 * f) + ')'; ctx.lineWidth = 2;
      const cx = (front[0] + tail[0]) / 2, cy = (front[1] + tail[1]) / 2;
      for (let i = 0; i < 4; i++) { const angle = Math.PI / 4 + i * Math.PI / 2; ctx.beginPath(); ctx.arc(cx, cy, radius, angle, angle + .32); ctx.stroke(); }
    }
    if (contact && now < contact.until) {
      const t = now - contact.t0, f = 1 - t / 500, side = project(rear + CB.length * .48, CB.width * .65, .15);
      if (side) {
        ctx.fillStyle = 'rgba(190,199,206,' + (.16 * f) + ')'; ctx.beginPath(); ctx.ellipse(side[0] + ux * t * .035, side[1] + uy * t * .035, 5 + t * .025, 3 + t * .013, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(255,199,102,' + f + ')'; ctx.lineWidth = 1.3;
        for (let i = 0; i < 5; i++) { const angle = i * 1.17, r = 3 + t * .035; ctx.beginPath(); ctx.moveTo(side[0] + Math.cos(angle) * r, side[1] + Math.sin(angle) * r); ctx.lineTo(side[0] + Math.cos(angle) * (r + 5), side[1] + Math.sin(angle) * (r + 5)); ctx.stroke(); }
      }
    }
    ctx.globalAlpha = 1;
  }
  function present() {
    if (!panel || !env) return;
    const now = time(), q13 = !!(env.run && env.run.spec && env.run.spec.q13 === true), show = !!(!q13 && env.live && impulse && now < impulse.until);
    panel.hidden = !show;
    if (show) {
      panel.dataset.feedback = impulse.kind; panel.dataset.sequence = String(sequence);
      const title = $('q12FeedbackTitle'), detail = $('q12FeedbackDetail');
      if (title.textContent !== impulse.title) title.textContent = impulse.title;
      if (detail.textContent !== impulse.detail) detail.textContent = impulse.detail;
      const p = env.snap.cars[0], delta = p.v - impulse.startV;
      $('q12FeedbackSpeed').textContent = (impulse.kind === 'energy' ? '实时速度 ' : '速度 ') + p.v.toFixed(1) + (Math.abs(delta) >= .05 ? ' · ' + (delta > 0 ? '+' : '') + delta.toFixed(1) : '') + '（游戏单位/秒）';
      // Stack under the native window/result, never add another car-following text block.
      let bottom = 0;
      for (const id of ['hud', 'windHud', 'q11Hud', 'q11Result']) { const el = $(id); if (el && el.offsetHeight && getComputedStyle(el).display !== 'none') bottom = Math.max(bottom, el.offsetTop + el.offsetHeight); }
      panel.style.top = Math.min(bottom + 8, canvas.clientHeight - panel.offsetHeight - 12) + 'px';
    }
    drawFx(now);
  }
  // Capture pins ONLY transient presentation clock for a short screenshot opportunity.
  // Does not synthesize outcomes, stop the race, inject keys or enter replay/F10.
  function capture(ms) {
    if (!env || !impulse && !contact) return null;
    captureTime = time(); captureUntil = env.now + clamp(Number(ms) || 350, 80, 1500);
    present(); return snapshot();
  }
  function snapshot() {
    return { event: lastEvent, history: history.slice(), presentation: impulse ? Object.assign({}, impulse) : null,
      contact: contact ? Object.assign({}, contact) : null,
      render: renderState(), options: Object.assign({}, state), reducedMotion: media.matches,
      carHudHidden: !!($('stage') && $('stage').classList.contains('q12-duel-focus')),
      selectors: { window: '#q11Hud', perfectBand: '#q11Perfect', result: '#q11Result', feedback: '#q12Feedback', title: '#q12FeedbackTitle', detail: '#q12FeedbackDetail', speed: '#q12FeedbackSpeed', fx: '#q12Fx', options: '#q12FeedbackOptions' } };
  }
  function configure(next) { for (const k of Object.keys(state)) if (next && typeof next[k] === 'boolean') { state[k] = next[k]; const el = document.querySelector('[data-q12-option="' + k + '"]'); if (el) el.checked = state[k]; } return Object.assign({}, state); }
  function q17State(run) {
    const s = M2.q17Duel && M2.q17Duel.snapshot(run); if (!s) return null;
    const a = s.active, ready = s.ready, last = s.last;
    return { phase: a && a.state ? a.state.phase : s.window ? 'selecting' : ready && ready.ready ? 'ready' : 'idle',
      ready, routes: a ? a.routes : s.window ? s.window.routes : ready && ready.routes,
      risk: a && a.state ? a.state.risk : null, warning: s.warning, wallFeedbackMs: 800,
      result: last, causeText: cause(last), cinematic: last && last.q15Highlight || null };
  }
  M2.q12Feedback = Object.freeze({ tick, present, renderState, cause, capture, snapshot, configure, q17State });
  root.__q12Feedback = M2.q12Feedback;
  root.addEventListener('pagehide', () => { root.removeEventListener('keydown', keyRequest, true); clear(); });
  mount();
})(typeof globalThis !== 'undefined' ? globalThis : this);
