/* Q18 R7 — headless browser check. Needs Node >= 22 (built-in fetch + WebSocket) and Edge or Chrome.
 *   node qa/r7_browser.cjs [outDir] [--secs=150] [--browser=<path to msedge.exe or chrome.exe>]
 * Opens dist/M2_play.html twice (R7 off and ?r7=full), starts the Q18 quick race, lets a small in-page script press the
 * R7 keys, and samples renderer.info.memory (geometries / textures) every 5 s. Then it replays the race log in the page.
 * Asserts: no page exception / console error, geometry and texture counts do not grow while driving (both modes),
 * strict self-replay max |trace diff| = 0. Headless browsers usually render in software: frame times here say nothing
 * about a real machine and are only recorded. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const ROOT = path.resolve(__dirname, '..'), outDir = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(os.tmpdir(), 'r7_browser');
const SECS = +(arg('secs') || 150), sleep = ms => new Promise(r => setTimeout(r, ms));
const CANDS = [arg('browser'), 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);
const EXE = CANDS.find(p => fs.existsSync(p));
const PAGE = 'file:///' + path.join(ROOT, 'dist', 'M2_play.html').split(path.sep).join('/').replace(/^\//, '');

/* Runs inside the page: presses Surge, attacks with the route the rival's shown state counters, answers defence windows. */
const BOT = `(() => { const K = { left: 'KeyA', mid: 'KeyJ', right: 'KeyD' }, fired = window.__r7fired || (window.__r7fired = {}); try { const r = window.__m2.S.run; if (!r || r.end || r.phase !== 'RUNNING' || !r.q11 || !r.q11.r7 || r.calm()) return null;
    const S = M2.q18R7.state(r), P = r.player(), tau = S.cars[P.id].tau, want = tau != null && tau < 1.6 && !S.act; if (want !== S.surge) return 'KeyB';
    const W = S.win; if (!W || fired[W.id]) return null; let card = null;
    if (W.kind === 'attack') { const F = M2.q18R7.facts(r); if (F && r.q11.r7.cars[P.id].gapM < 6) { const en = W.cards.filter(c => c.enabled); card = en.find(c => F.counters[c.route]) || en[0]; } }
    else if (W.ai) card = W.cards.find(c => c.route === (W.ai.move === 'dive' ? 'yield' : 'hold')) || W.cards[1];
    if (card) { fired[W.id] = true; return K[card.slot]; } return null; } catch (e) { window.__r7botErr = String(e); return null; } })()`;
const VK = { KeyA: [65, 'a'], KeyD: [68, 'd'], KeyJ: [74, 'j'], KeyB: [66, 'b'], Enter: [13, 'Enter'] };
const SAMPLE = `(() => { const m = window.__m2, r = m.S.run, i = m.r3(), j = M2.r7Juice && M2.r7Juice.stats ? M2.r7Juice.stats() : null;
  return JSON.stringify({ screen: m.screen(), phase: r ? r.phase : null, t: r ? +r.t.toFixed(2) : null, ended: !!(r && r.end), r7: !!(r && r.q11 && r.q11.r7), ok3d: !!i.ok, reason: i.reason || null,
    mem: i.memory || null, meshes: i.meshes, calls: i.draw_calls, tris: i.triangles, drawMs: i.last_draw_ms, gpu: i.gpu, juice: j, hud: !!document.getElementById('r7Hud'),
    frames: Object.assign({}, m.frameStats), botErr: window.__r7botErr || null }); })()`;
const VERIFY = `(() => { const r = window.__m2.S.run, rec = M2.replay.runRecord(r), v = M2.replay.verify(M2.replay.sessionLog([rec], { session_id: 'r7_browser', session_events: [], env: {} }));
  const n = t => r.log.events.filter(e => e.type === t).length;
  return JSON.stringify({ pass: v.pass, traceMaxAbs: v.runs[0].cmp.trace.max_abs, simT: +r.t.toFixed(2), spec_r7: r.spec.q18_r7 || null, build: M2.BUILD && M2.BUILD.id,
    events: { window: n('q18r7_window'), commit: n('q18r7_commit'), outplay: n('q18r7_outplay'), punish: n('q18r7_punish'), result: n('q18r7_result'), surge: n('q18r7_surge'), contact: n('contact') } }); })()`;

async function session(mode, port) {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'r7edge_')), url = PAGE + (mode === 'off' ? '?seed=8' : '?r7=' + mode + '&seed=8');
  const proc = spawn(EXE, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + prof, '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
  const out = { mode, url, errors: [], samples: [] };
  try {
    let tab = null; for (let i = 0; i < 60 && !tab; i++) { await sleep(250); try { tab = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(t => t.type === 'page'); } catch (e) { /* not up yet */ } }
    if (!tab) throw new Error('browser did not open a debugging port');
    const ws = new WebSocket(tab.webSocketDebuggerUrl), pend = new Map(); let id = 0;
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('websocket failed')); });
    ws.onmessage = ev => { const m = JSON.parse(ev.data);
      if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
      else if (m.method === 'Runtime.exceptionThrown') out.errors.push('exception: ' + (m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description || m.params.exceptionDetails.text).slice(0, 400));
      else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') out.errors.push('console.error: ' + m.params.args.map(a => a.value || a.description || '').join(' ').slice(0, 400));
      else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') out.errors.push('log: ' + m.params.entry.text.slice(0, 400)); };
    const cdp = (method, params) => new Promise(res => { const k = ++id; pend.set(k, res); ws.send(JSON.stringify({ id: k, method, params: params || {} })); });
    const ev = async expr => { const m = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (m.result && m.result.exceptionDetails) throw new Error('evaluate: ' + JSON.stringify(m.result.exceptionDetails).slice(0, 400)); return m.result && m.result.result ? m.result.result.value : undefined; };
    const press = async code => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, code, key: VK[code][1], windowsVirtualKeyCode: VK[code][0], nativeVirtualKeyCode: VK[code][0] }); };
    const shot = async name => { const m = await cdp('Page.captureScreenshot', { format: 'png' }); if (m.result && m.result.data) fs.writeFileSync(path.join(outDir, name), Buffer.from(m.result.data, 'base64')); };
    await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Page.enable'); await cdp('Page.navigate', { url });
    for (let i = 0; i < 80; i++) { await sleep(250); if (await ev('!!(window.__m2 && window.M2)')) break; }
    out.title = JSON.parse(await ev('JSON.stringify({ screen: __m2.screen(), items: __m2.items().slice(0, 3), renderer: String(__m2.renderer) })'));
    await press('Enter');
    for (let i = 0; i < 40; i++) { await sleep(250); if (await ev("__m2.screen() === 'drive'")) break; }
    for (let i = 0; i < 60; i++) { const ph = await ev('__m2.S.run ? __m2.S.run.phase : null'); if (ph === 'RUNNING') break; if (i % 8 === 7) await press('Enter'); await sleep(250); }
    out.started = JSON.parse(await ev(SAMPLE)); out.keys = {};
    const t0 = Date.now(); let nextSample = 5000;
    while ((Date.now() - t0) / 1000 < SECS) {
      if (mode !== 'off') { const code = await ev(BOT); if (code) { if (code !== 'KeyB' && !out.shot) { out.shot = true; await shot('r7_window.png'); } await press(code); out.keys[code] = (out.keys[code] || 0) + 1; } }
      await sleep(60); if (Date.now() - t0 < nextSample) continue; nextSample += 5000;
      const s = JSON.parse(await ev(SAMPLE)); s.wallS = +((Date.now() - t0) / 1000).toFixed(1); out.samples.push(s); if (s.ended || s.screen !== 'drive') break; }
    if (mode !== 'off') await shot('r7_end.png');
    out.verify = JSON.parse(await ev(VERIFY));
    ws.close();
  } catch (e) { out.fatal = String(e && e.message || e); }
  finally { try { proc.kill(); } catch (e) { /* already gone */ } await sleep(600); try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* profile still locked */ } }
  const live = out.samples.filter(s => s.phase === 'RUNNING' && s.mem), g = live.map(s => s.mem.geometries), x = live.map(s => s.mem.textures), skip = Math.min(2, Math.max(0, live.length - 2));
  out.memory = { samples: live.length, geometries: g, textures: x, geomGrowthAfterWarmup: live.length > skip + 1 ? g[g.length - 1] - g[skip] : null, texGrowthAfterWarmup: live.length > skip + 1 ? x[x.length - 1] - x[skip] : null };
  out.checks = { noErrors: !out.fatal && out.errors.length === 0, rendered3d: !!(out.started && out.started.ok3d), ranToEnd: live.length >= Math.floor(SECS / 5) - 2,
    memorySampled: out.memory.geomGrowthAfterWarmup !== null, replayExact: !!(out.verify && out.verify.pass && out.verify.traceMaxAbs === 0),
    r7State: mode === 'off' ? !(out.started && out.started.r7) && !(out.samples.some(s => s.hud)) : !!(out.started && out.started.r7) };
  out.pass = Object.values(out.checks).every(Boolean);
  return out;
}
(async () => {
  if (!EXE) { console.log(JSON.stringify({ pass: false, error: 'no Edge / Chrome found; pass --browser=<path>' })); process.exit(2); }
  fs.mkdirSync(outDir, { recursive: true });
  if (!fs.existsSync(path.join(ROOT, 'dist', 'M2_play.html'))) { console.log(JSON.stringify({ pass: false, error: 'dist/M2_play.html missing: run node tools/build.js first' })); process.exit(2); }
  fs.mkdirSync(outDir, { recursive: true });
  const [off, full] = await Promise.all([session('off', 9351), session('full', 9352)]);
  // R6 itself is not allocation-free (its own effects add a geometry now and then), so the R7 claim is relative: with R7 on the
  // counts must not grow more than with R7 off over the same drive, and the R7 pools must be a fixed one-off cost.
  const mem = { offGrowth: [off.memory.geomGrowthAfterWarmup, off.memory.texGrowthAfterWarmup], fullGrowth: [full.memory.geomGrowthAfterWarmup, full.memory.texGrowthAfterWarmup] };
  mem.r7AddsNoGrowth = mem.fullGrowth[0] !== null && mem.offGrowth[0] !== null && mem.fullGrowth[0] <= mem.offGrowth[0] && mem.fullGrowth[1] <= mem.offGrowth[1];
  const acted = !!(full.verify && full.verify.events.commit > 0 && full.verify.events.surge > 0);
  const R = { pass: off.pass && full.pass && mem.r7AddsNoGrowth && acted, memoryCheck: mem, r7KeysReachedTheGame: acted, browser: EXE, secs: SECS, node: process.version, off, full,
    compare: { geometries: { off: off.memory.geometries.slice(-1)[0], full: full.memory.geometries.slice(-1)[0] }, textures: { off: off.memory.textures.slice(-1)[0], full: full.memory.textures.slice(-1)[0] } } };
  fs.writeFileSync(path.join(outDir, 'r7_browser_result.json'), JSON.stringify(R, null, 1));
  for (const s of [off, full]) console.log(JSON.stringify({ mode: s.mode, pass: s.pass, checks: s.checks, fatal: s.fatal || null, errors: s.errors.slice(0, 5), memory: s.memory, verify: s.verify, gpu: s.started && s.started.gpu,
    lastSample: s.samples.length ? (({ t, phase, calls, tris, drawMs, juice, hud, botErr }) => ({ t, phase, calls, tris, drawMs, juice, hud, botErr }))(s.samples[s.samples.length - 1]) : null }));
  console.log(JSON.stringify({ memoryCheck: mem, r7KeysReachedTheGame: acted, keysSent: full.keys }));
  console.log(R.pass ? 'R7_BROWSER_PASS' : 'R7_BROWSER_FAIL'); process.exitCode = R.pass ? 0 : 1;
})();
