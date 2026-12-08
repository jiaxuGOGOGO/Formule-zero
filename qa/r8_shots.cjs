/* Q18 R8 — screenshots + browser smoke on the DEFAULT page (no URL parameters at all).
 *   node qa/r8_shots.cjs [outDir] [--secs=60] [--browser=<msedge.exe>] [--url=<extra query, e.g. ?r7=off>]
 * Starts the quick race, a small in-page bot presses the keys (Surge in the tow, picks a ribbon when a window opens,
 * answers defence windows), and captures up to four 1600x900 frames:
 *   r8_follow.png  plain following, no window      r8_attack.png  attack window open (ribbons + rival shadow)
 *   r8_defend.png  defence window (incoming cone)    r8_w2w.png     wheel-to-wheel lock (duel zoom)
 * Then it self-replays the race log in the page (F10 path). Fails on any page exception / console error. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const ROOT = path.resolve(__dirname, '..'), outDir = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(os.tmpdir(), 'r8_shots');
const SECS = +(arg('secs') || 60), sleep = ms => new Promise(r => setTimeout(r, ms));
const EXE = [arg('browser'), 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/microsoft-edge', '/usr/bin/google-chrome'].filter(Boolean).find(p => fs.existsSync(p));
const PAGE = 'file:///' + path.join(ROOT, 'dist', 'M2_play.html').split(path.sep).join('/').replace(/^\//, '') + (arg('url') || '');

const BOT = `(() => { const K = { left: 'KeyA', mid: 'KeyJ', right: 'KeyD' }, fired = window.__r8fired || (window.__r8fired = {}); try { const r = window.__m2.S.run; if (!r || r.end || r.phase !== 'RUNNING' || !r.q11 || !r.q11.r7 || r.calm()) return null;
    const S = M2.q18R7.state(r), P = r.player(), tau = S.cars[P.id].tau, want = tau != null && tau < 1.8 && !S.act; if (want !== S.surge) return 'KeyB';
    const W = S.win; if (!W || fired[W.id]) return null; if (r.t - W.openT < 0.35) return null; let card = null;
    if (W.kind === 'attack') { const en = W.cards.filter(c => c.enabled); card = en.find(c => c.route === 'divebomb') || en[0]; }
    else if (W.ai) card = (window.__r8def = (window.__r8def || 0) + 1) % 2 ? W.cards.find(c => c.route === 'block') : W.cards.find(c => c.route === 'yield');
    if (card) { fired[W.id] = true; return K[card.slot]; } return null; } catch (e) { window.__r8botErr = String(e); return null; } })()`;
const STATE = `(() => { const m = window.__m2, r = m.S.run; if (!r || r.phase !== 'RUNNING' || !r.q11 || !r.q11.r7) return JSON.stringify({ phase: r && r.phase });
  const S = M2.q18R7.state(r), W = S.win, Q = S.r8, j = M2.r7Juice && M2.r7Juice.stats8 ? M2.r7Juice.stats8() : null;
  const vis = id => { const e = document.getElementById(id); if (!e) return false; const cs = getComputedStyle(e); return !e.hidden && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' && e.getClientRects().length > 0 && (e.textContent || '').trim().length > 0; };
  return JSON.stringify({ phase: r.phase, t: +r.t.toFixed(2), lap: r.lapOf(r.player()), r8: !!Q, win: W ? W.kind : null, ai: !!(W && W.ai), lock: !!(Q && Q.lock && !Q.lock.rel), zoom: j, clean: document.getElementById('stage').classList.contains('r8-clean'),
    textVisible: ['q18WorldLayer', 'q18ZoneBar', 'q18SideBadge', 'q16Warning', 'q17Routes', 'q18BeatBanner', 'q16Duel', 'q18KeyBar', 'q18RearBar'].filter(vis),
    r7hudText: Array.from(document.querySelectorAll('#r7Hud .cards,#r7Hud .kind,#r7Hud .banner,#r7Hud .radio,#r7Hud .chip')).filter(e => getComputedStyle(e).opacity !== '0' && getComputedStyle(e).display !== 'none' && (e.textContent || '').trim()).map(e => e.className),
    stamp: (() => { const e = document.querySelector('#r7Hud .st8'); return !!(e && getComputedStyle(e).display !== 'none' && (e.textContent || '').trim()); })(), stampText: ((document.querySelector('#r7Hud .st8') || {}).textContent || '').trim(),
    botErr: window.__r8botErr || null }); })()`;
const VERIFY = `(() => { const r = window.__m2.S.run, rec = M2.replay.runRecord(r), v = M2.replay.verify(M2.replay.sessionLog([rec], { session_id: 'r8_shots', session_events: [], env: {} }));
  const n = t => r.log.events.filter(e => e.type === t).length;
  return JSON.stringify({ pass: v.pass, traceMaxAbs: v.runs[0].cmp.trace.max_abs, simT: +r.t.toFixed(2), spec_r7: r.spec.q18_r7 || null, spec_r8: !!r.spec.q18_r8, spec_r9: !!r.spec.q18_r9, build: M2.BUILD && M2.BUILD.id,
    events: { window: n('q18r7_window'), commit: n('q18r7_commit'), lock: n('q18r8_lock'), swap: n('q18r8_swap'), result: n('q18r7_result'), contact: n('contact') } }); })()`;
const VK = { KeyA: [65, 'a'], KeyD: [68, 'd'], KeyJ: [74, 'j'], KeyB: [66, 'b'], Enter: [13, 'Enter'] };

(async () => {
  if (!EXE) { console.log('no browser'); process.exit(2); }
  fs.mkdirSync(outDir, { recursive: true });
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'r8edge_')), port = 9361;
  const proc = spawn(EXE, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + prof, '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1600,900', 'about:blank'], { stdio: 'ignore' });
  const out = { url: PAGE, errors: [], shots: {}, samples: [] };
  try {
    let tab = null; for (let i = 0; i < 60 && !tab; i++) { await sleep(250); try { tab = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(t => t.type === 'page'); } catch (e) { /* not up */ } }
    const ws = new WebSocket(tab.webSocketDebuggerUrl), pend = new Map(); let id = 0;
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws')); });
    ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
      else if (m.method === 'Runtime.exceptionThrown') out.errors.push('exception: ' + String(m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description || m.params.exceptionDetails.text).slice(0, 300));
      else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') out.errors.push('console.error: ' + m.params.args.map(a => a.value || a.description || '').join(' ').slice(0, 300)); };
    const cdp = (method, params) => new Promise(res => { const k = ++id; pend.set(k, res); ws.send(JSON.stringify({ id: k, method, params: params || {} })); });
    const ev = async expr => { const m = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (m.result && m.result.exceptionDetails) throw new Error('eval ' + JSON.stringify(m.result.exceptionDetails).slice(0, 300)); return m.result && m.result.result ? m.result.result.value : undefined; };
    const press = async code => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, code, key: VK[code][1], windowsVirtualKeyCode: VK[code][0], nativeVirtualKeyCode: VK[code][0] }); };
    const shot = async name => { const m = await cdp('Page.captureScreenshot', { format: 'png' }); if (m.result && m.result.data) { fs.writeFileSync(path.join(outDir, name), Buffer.from(m.result.data, 'base64')); return true; } return false; };
    await cdp('Runtime.enable'); await cdp('Page.enable'); await cdp('Page.navigate', { url: PAGE });
    for (let i = 0; i < 80; i++) { await sleep(250); if (await ev('!!(window.__m2 && window.M2)')) break; }
    await press('Enter');
    for (let i = 0; i < 40; i++) { await sleep(250); if (await ev("__m2.screen() === 'drive'")) break; }
    for (let i = 0; i < 60; i++) { const ph = await ev('__m2.S.run ? __m2.S.run.phase : null'); if (ph === 'RUNNING') break; if (i % 8 === 7) await press('Enter'); await sleep(250); }
    const t0 = Date.now(); let lastS = 0, followAt = null;
    while ((Date.now() - t0) / 1000 < SECS) {
      const code = await ev(BOT); if (code) await press(code);
      const st = JSON.parse(await ev(STATE));
      if (Date.now() - lastS > 2000) { lastS = Date.now(); out.samples.push(st); }
      if (st.phase === 'RUNNING' && st.r8) {
        if (!out.shots.follow && !st.win && !st.lock && st.t > 20) { if (followAt == null) followAt = Date.now(); else if (Date.now() - followAt > 400) { await shot('r8_follow.png'); out.shots.follow = st; } } else followAt = null;
        if (!out.shots.attack && st.win === 'attack') { await sleep(250); await shot('r8_attack.png'); out.shots.attack = st; }
        if (!out.shots.defend && st.win === 'defend') { await sleep(150); await shot('r8_defend.png'); out.shots.defend = st; }
        if (!out.shots.w2w && st.lock && st.zoom && st.zoom.z > 0.6) { await shot('r8_w2w.png'); out.shots.w2w = JSON.parse(await ev(STATE)); }
        if (!out.shots.stamp && st.stamp) { await shot('r8_stamp.png'); out.shots.stamp = st; }
      }
      await sleep(40);
    }
    out.verify = JSON.parse(await ev(VERIFY));
    ws.close();
  } catch (e) { out.fatal = String(e && e.message || e); }
  finally { try { proc.kill(); } catch (e) { /* gone */ } await sleep(600); try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* locked */ } }
  const leaked = out.samples.filter(s => s.textVisible && s.textVisible.length || s.r7hudText && s.r7hudText.length);
  out.checks = { noErrors: !out.fatal && out.errors.length === 0, defaultIsR8: !!(out.verify && out.verify.spec_r8), replayExact: !!(out.verify && out.verify.pass && out.verify.traceMaxAbs === 0), noTextLeak: leaked.length === 0 };
  fs.writeFileSync(path.join(outDir, 'r8_shots_result.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ url: PAGE, checks: out.checks, fatal: out.fatal || null, errors: out.errors.slice(0, 5), shots: Object.keys(out.shots), verify: out.verify, leaked: leaked.slice(0, 3), last: out.samples.slice(-1)[0] }));
})();
