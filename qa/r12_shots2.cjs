/* Q18 R12 — track / car screenshots on the built page (CDP).   node qa/r12_shots2.cjs [outDir] [--browser=<exe>]
 * For the default page: one capture after every Enter on the way to the race (title / garage screens).
 * For each of ?track=gpSpielberg|gpMonza|gpSilverstone|gpInterlagos: (a) main straight, W held, X-mode open, (b) heavy braking with S (Z-mode),
 * (c) V -> overview of the whole circuit. Records the speedometer text, wing state, recoveries and page errors. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const ROOT = path.resolve(__dirname, '..'), outDir = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(os.tmpdir(), 'r12_shots2');
const EXE = [arg('browser'), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(p => fs.existsSync(p));
const BASE = 'file:///' + path.join(ROOT, 'dist', 'M2_play.html').split(path.sep).join('/').replace(/^\//, '');
const TRACKS = ['gpSpielberg', 'gpMonza', 'gpSilverstone', 'gpInterlagos'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const STATE = `(() => { const r = window.__m2 && __m2.S ? __m2.S.run : null; if (!r) return JSON.stringify({ phase: null, screen: window.__m2 && __m2.S ? __m2.S.screen : null });
  const P = r.player(), T = r.T, v = r.r11 ? M2.q18R11.view(r) : null, piece = T.prims.find(p => P.s >= p.s0 && P.s < p.s0 + p.length), tx = id => { const e = document.getElementById(id); return e ? (e.textContent || '').trim() : null; };
  return JSON.stringify({ phase: r.phase, screen: __m2.S.screen, track: T.id, t: +r.t.toFixed(2), s: +P.s.toFixed(1), v: +P.v.toFixed(2), piece: piece ? piece.id : null, aero: v ? v.aero : null, late: v ? v.late : null, r12: !!(v && v.r12), recoveries: r.recoveries,
    dSpd: tx('dSpd'), dSpdU: tx('dSpdU'), dTop: tx('dTop'), cap: ((document.querySelector('#r7Hud .caps8') || {}).textContent || '').trim(), car3d: !!(window.M2 && M2.CAR3D_ON && M2.car3d), build: M2.BUILD ? M2.BUILD.id : null }); })()`;
const VK = { KeyW: [87, 'w'], KeyS: [83, 's'], KeyV: [86, 'v'], Enter: [13, 'Enter'] };
(async () => {
  if (!EXE) { console.log('no browser'); process.exit(2); }
  fs.mkdirSync(outDir, { recursive: true });
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'r12shot2_')), port = 9374;
  const proc = spawn(EXE, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + prof, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1600,900', 'about:blank'], { stdio: 'ignore' });
  const out = { browser: EXE, errors: [], shots: [], tracks: {}, ui: [] };
  try {
    let tab = null; for (let i = 0; i < 60 && !tab; i++) { await sleep(250); try { tab = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(t => t.type === 'page'); } catch (e) { /* not yet */ } }
    if (!tab) throw new Error('no devtools tab');
    const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0, cur = 'default'; const pend = new Map();
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
      if (d.method === 'Runtime.exceptionThrown') out.errors.push(cur + ': ' + String(d.params.exceptionDetails.text + ' ' + (d.params.exceptionDetails.exception && d.params.exceptionDetails.exception.description || '')).slice(0, 400));
      if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') out.errors.push(cur + ': console: ' + d.params.args.map(a => a.value || a.description).join(' ').slice(0, 300)); };
    const cdp = (method, params) => new Promise(res => { const k = ++id; pend.set(k, res); ws.send(JSON.stringify({ id: k, method, params: params || {} })); });
    const ev = async expr => { const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : undefined; };
    const held = {}; const key = async (code, down) => { if (!!held[code] === down) return; held[code] = down; await cdp('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code, key: VK[code][1], windowsVirtualKeyCode: VK[code][0], nativeVirtualKeyCode: VK[code][0] }); };
    const press = async code => { await key(code, true); await sleep(30); await key(code, false); };
    const shot = async name => { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(outDir, name), Buffer.from(r.result.data, 'base64')); out.shots.push(name); };
    const state = async () => JSON.parse(await ev(STATE));
    const open = async (url, uiShots) => { for (const k of Object.keys(held)) held[k] = false; await cdp('Page.navigate', { url });
      for (let i = 0; i < 80; i++) { const ok = await ev('!!(window.__m2 && __m2.S && window.M2)'); if (ok) break; await sleep(250); }
      await cdp('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
      let n = 0; for (let i = 0; i < 80; i++) { const s = await state(); if (s.phase === 'RUNNING' || s.phase === 'COUNTDOWN') break;
        if (i % 8 === 7) { if (uiShots && n < 5) { await shot('r12_ui_' + n + '.png'); out.ui.push({ n, screen: s.screen }); n++; } await press('Enter'); } await sleep(250); } };
    await cdp('Runtime.enable'); await cdp('Page.enable');
    await open(BASE, true); out.defaultTrack = (await state()).track;
    for (const tid of TRACKS) { cur = tid; const log = {}; await open(BASE + '?track=' + tid, false);
      let s = await state(); for (let i = 0; i < 300 && s.phase !== 'RUNNING'; i++) { await sleep(60); s = await state(); }
      log.track = s.track; log.r12 = s.r12; log.car3d = s.car3d; await sleep(120); await key('KeyW', true);
      let a = false, b = false, vTop = 0, aeroMax = 0;
      for (let i = 0; i < 520 && !b; i++) { s = await state(); vTop = Math.max(vTop, s.v); aeroMax = Math.max(aeroMax, s.aero || 0);
        if (!a && s.aero > 0.9 && s.v > 25.5 && s.piece === 'S0') { a = true; await shot('r12_trk_' + tid + '_xmode.png'); log.xmode = { s: s.s, v: s.v, dSpd: s.dSpd, unit: s.dSpdU, dTop: s.dTop, cap: s.cap, aero: s.aero }; }
        if (a && s.late) { await key('KeyW', false); await key('KeyS', true); await sleep(330); await shot('r12_trk_' + tid + '_brake.png'); const q = await state(); log.brake = { s: q.s, v: q.v, piece: q.piece, dSpd: q.dSpd, dTop: q.dTop, cap: q.cap, aero: q.aero }; b = true; await key('KeyS', false); }
        if (s.piece !== 'S0' && s.s > 100) break; await sleep(30); }
      log.vTop = +vTop.toFixed(2); log.aeroMax = aeroMax; await sleep(500); log.camMode = await ev("(() => { try { const c = __m2.cam; const m0 = c.settings.mode; c.settings.mode = 'overview'; c.r11Cam = 'overview'; c.epoch = -1; return m0 + '->' + c.settings.mode; } catch (e) { return 'ERR ' + e.message; } })()"); await sleep(1200); await shot('r12_trk_' + tid + '_overview.png'); s = await state(); log.recoveries = s.recoveries; log.build = s.build;
      out.tracks[tid] = log; }
    // title screen: circuit picker (ArrowDown to the item, ArrowRight cycles)
    { cur = 'title'; for (const k of Object.keys(held)) held[k] = false; await cdp('Page.navigate', { url: BASE }); for (let i = 0; i < 80; i++) { const ok = await ev('!!(window.__m2 && __m2.S && window.M2)'); if (ok) break; await sleep(250); }
      await cdp('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(1500);
      const txt = async () => await ev("(() => { const e = Array.from(document.querySelectorAll('*')).filter(x => x.children.length === 0 && /大奖赛赛道/.test(x.textContent || ''))[0]; const row = e ? (e.closest('[data-i]') || e.parentElement) : null; return row ? (row.textContent || '').replace(/\\s+/g, ' ').trim() : null; })()");
      VK.ArrowDown = [40, 'ArrowDown']; VK.ArrowRight = [39, 'ArrowRight']; const seen = [await txt()];
      for (let i = 0; i < 3; i++) await press('ArrowDown'); await sleep(200);
      for (let i = 0; i < 2; i++) { await press('ArrowRight'); await sleep(700); seen.push(await txt()); }
      await shot('r12_ui_title_track.png'); out.titlePicker = seen; }
    ws.close();
  } catch (e) { out.fatal = String(e && e.message || e); }
  finally { try { proc.kill(); } catch (e) { /* gone */ } await sleep(600); try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* locked */ } }
  out.checks = { noErrors: !out.fatal && out.errors.length === 0, allTracks: TRACKS.every(t => out.tracks[t] && out.tracks[t].track === t && out.tracks[t].xmode && out.tracks[t].brake), car3d: TRACKS.every(t => out.tracks[t] && out.tracks[t].car3d), kmh: TRACKS.every(t => out.tracks[t] && out.tracks[t].xmode && /km\/h/.test(out.tracks[t].xmode.unit || '')) };
  fs.writeFileSync(path.join(outDir, 'r12_shots2_result.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1));
})();
