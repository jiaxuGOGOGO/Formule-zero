/* Q18 R12.1 — four live screenshots on the built page (default page = gpSpielberg) by CDP.   node qa/r121_shots.cjs [outDir] [--browser=<exe>]
 *  ① title screen (driving guide) + garage: 2026 car on the stand + the circuit list   ② lights out, three abreast into T1 (up to 3 tries)
 *  ③ lap 2-style full-speed main straight: field in X-mode (green flaps), the player's E pulse (cyan flames), no 0.0 s card
 *  ④ heavy braking into the T2 hairpin: Z-mode flaps, boards, discs / sparks / smoke, rear light matrix flashing (S harvest)
 * Placement (③ ④) bumps run.camEpoch and waits before capturing. Hard loop caps everywhere. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const ROOT = path.resolve(__dirname, '..'), outDir = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(os.tmpdir(), 'r121_shots');
const EXE = [arg('browser'), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(p => fs.existsSync(p));
const PAGE = 'file:///' + path.join(ROOT, 'dist', 'M2_play.html').split(path.sep).join('/').replace(/^\//, '');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PLACE = `window.__r12place = sc => { const r = __m2.S.run, T = r.T, P = r.player(), N = T.gates.length;
  const put = (c, s, v, lat) => { const sn = T.norm(s), p = T.poseAt(sn); Object.assign(c, { s: sn, lap: Math.max(2, c.lap || 2), dist: T.TOTAL * 2 + sn, lat: lat || 0, v, latV: 0, delta: 0, beta: 0, spin: 0, out: 0,
    passes: 2 * N + Math.max(1, T.gates.filter(g => g.s <= sn).length), x: p.x - Math.sin(p.th) * (lat || 0), y: p.y + Math.cos(p.th) * (lat || 0), th: p.th }); };
  const ai = r.cars.filter(c => !c.isPlayer); put(P, sc.s, sc.pV, sc.pLat || 0);
  (sc.rivals || []).forEach((rv, i) => { const c = ai[i]; if (c) put(c, sc.s + rv.ds, rv.v, rv.lat || 0); });
  for (let i = (sc.rivals || []).length; i < ai.length; i++) put(ai[i], sc.s + 300 + 90 * i, 20, 0);
  const S = r.r11; if (S) { S.u = (sc.pLat || 0) / Math.max(0.5, T.HW - 0.375); S.lock = 0; S.pulseUntil = -1; S.aero = 0; }
  if (P.en) P.en.E = P.en.cap * (sc.E == null ? 1 : sc.E); r.camEpoch += 1; return true; };`;
const STATE = `(() => { const r = __m2.S.run; if (!r) return JSON.stringify({ phase: null, screen: __m2.S.screen }); const P = r.player(), T = r.T, v = r.r11 ? M2.q18R11.view(r) : null, tx = id => { const e = document.getElementById(id); return e ? (e.textContent || '').trim() : null; };
  const near = r.cars.filter(c => !c.isPlayer).map(c => { const g = T.fwd(P.s, c.s); return { id: c.id, g: +((g > T.TOTAL / 2 ? g - T.TOTAL : g)).toFixed(2), lat: +c.lat.toFixed(2), v: +c.v.toFixed(1), aero: c.r12Aero || 0 }; }).filter(o => Math.abs(o.g) < 40);
  const piece = T.prims.find(p => P.s >= p.s0 && P.s < p.s0 + p.length), t2 = T.byId.T2, dT2 = t2 ? T.fwd(P.s, t2.s0) : null;
  return JSON.stringify({ phase: r.phase, screen: __m2.S.screen, track: T.id, t: +r.t.toFixed(2), s: +P.s.toFixed(1), v: +P.v.toFixed(2), lat: +P.lat.toFixed(2), piece: piece ? piece.id : null, dT2, near, r11: v && { aero: v.aero, pulse: v.pulse, late: v.late, sk: v.sk, eLow: v.eLow, aiAero: v.aiAero, va: v.va },
    dSpd: tx('dSpd'), dTop: tx('dTop'), boost: [tx('q18BoostLabel'), tx('q18BoostSec')], cap: ((document.querySelector('#r7Hud .caps8') || {}).textContent || '').trim(), recoveries: r.recoveries, build: M2.BUILD ? M2.BUILD.id : null }); })()`;
const VK = { KeyW: [87, 'w'], KeyS: [83, 's'], KeyA: [65, 'a'], KeyD: [68, 'd'], KeyE: [69, 'e'], Enter: [13, 'Enter'], ArrowDown: [40, 'ArrowDown'] };
(async () => {
  if (!EXE) { console.log('no browser'); process.exit(2); }
  fs.mkdirSync(outDir, { recursive: true });
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'r121shot_')), port = 9376;
  const proc = spawn(EXE, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + prof, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1600,900', 'about:blank'], { stdio: 'ignore' });
  const out = { browser: EXE, errors: [], shots: {}, scenes: {} };
  try {
    let tab = null; for (let i = 0; i < 60 && !tab; i++) { await sleep(250); try { tab = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(t => t.type === 'page'); } catch (e) { /* not yet */ } }
    if (!tab) throw new Error('no devtools tab');
    const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const pend = new Map();
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
      if (d.method === 'Runtime.exceptionThrown') out.errors.push(String(d.params.exceptionDetails.text + ' ' + (d.params.exceptionDetails.exception && d.params.exceptionDetails.exception.description || '')).slice(0, 400));
      if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') out.errors.push('console: ' + d.params.args.map(a => a.value || a.description).join(' ').slice(0, 300)); };
    const cdp = (method, params) => new Promise(res => { const k = ++id; pend.set(k, res); ws.send(JSON.stringify({ id: k, method, params: params || {} })); });
    const ev = async expr => { const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : undefined; };
    const held = {}; const key = async (code, down) => { if (!!held[code] === down) return; held[code] = down; await cdp('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code, key: VK[code][1], windowsVirtualKeyCode: VK[code][0], nativeVirtualKeyCode: VK[code][0] }); };
    const press = async (code, ms) => { await key(code, true); await sleep(ms || 30); await key(code, false); };
    const shot = async name => { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(outDir, name), Buffer.from(r.result.data, 'base64')); out.shots[name] = true; };
    const state = async () => JSON.parse(await ev(STATE));
    const release = async () => { for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyE']) await key(k, false); };
    const open = async () => { for (const k of Object.keys(held)) held[k] = false; await cdp('Page.navigate', { url: PAGE }); for (let i = 0; i < 80; i++) { if (await ev('!!(window.__m2 && __m2.S && window.M2)')) break; await sleep(250); }
      await cdp('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(1200); };
    const toRace = async () => { for (let i = 0; i < 80; i++) { const s = await state(); if (s.phase === 'RUNNING' || s.phase === 'COUNTDOWN') return; if (i % 8 === 7) await press('Enter'); await sleep(250); } };
    await cdp('Runtime.enable'); await cdp('Page.enable');
    // ① title + garage
    await open(); await shot('r121_1a_title.png');
    out.scenes.title = await ev("(() => { const t = document.body.innerText; return { guide: /2026 F1 · 实时战术驾驶/.test(t), legacy: /先看对手做了什么/.test(t), garageItem: /车库（看 2026 赛车/.test(t) }; })()");
    out.scenes.garageClick = await ev("(() => { const els = Array.from(document.querySelectorAll('*')).filter(e => e.children.length <= 3 && /车库（看 2026 赛车/.test(e.textContent || '') && (e.textContent || '').length < 60); const el = els[els.length - 1]; if (!el) return 'none'; const row = el.closest('[data-i],li,button,.item,.row') || el; row.click(); return (row.className || row.tagName) + ''; })()");
    await sleep(1500); let scr = (await state()).screen;
    if (scr !== 'garage') { for (let i = 0; i < 12 && scr !== 'garage'; i++) { await press('ArrowDown'); await sleep(120); const t = await ev("(() => { const a = document.querySelector('.sel, .selected, [data-sel=\"1\"], .focus'); return a ? a.textContent : ''; })()"); if (/车库（看 2026/.test(t || '')) { await press('Enter'); await sleep(1500); } scr = (await state()).screen; } }
    out.scenes.garage = { screen: scr, text: (await ev("(() => document.body.innerText.slice(0, 900))()") || '').replace(/\s+/g, ' ').slice(0, 500) };
    await sleep(1800); await shot('r121_1b_garage.png');
    // ② launch, three abreast into T1 (up to 3 tries)
    for (let tryN = 1; tryN <= 3 && !out.scenes.launch?.threeWide; tryN++) { await open(); await toRace(); await sleep(100); const log = { tryN }; let t0 = null, done = false;
      for (let i = 0; i < 500 && !done; i++) { const s = await state(); if (s.phase === 'RUNNING') { if (t0 == null) { t0 = s.t; await sleep(90); await key('KeyW', true); await key(tryN === 2 ? 'KeyA' : 'KeyD', true); }
          if ((held.KeyD && s.lat < 0.35) || (held.KeyA && s.lat > -0.35)) { await key('KeyD', false); await key('KeyA', false); }
          const side = s.near.filter(n => Math.abs(n.g) < 4.5), dt = s.t - t0, tw = side.length >= 2 && side.some(n => n.lat > s.lat + 0.6) && side.some(n => n.lat < s.lat - 0.6), sc = side.length + (tw ? 2 : 0);
          if (dt > 0.6 && sc > (log.best || 0)) { log.best = sc; await shot('r121_2_launch.png'); log.threeWide = tw; log.dt = +dt.toFixed(2); log.near = side; log.piece = s.piece; }
          if ((tw && side.length >= 2) || dt > 9) done = true; }
        await sleep(30); }
      await release(); out.scenes.launch = log; }
    // ③ full-speed straight: field in X-mode, E pulse
    { await ev(PLACE); const s0 = await state(); await ev('__r12place(' + JSON.stringify({ s: 40, pV: 30, pLat: 0.4, E: 0.9, rivals: [{ ds: 14, v: 30.2, lat: 0.5 }, { ds: 26, v: 30.4, lat: -1.4 }, { ds: -7, v: 30.4, lat: -1.2 }] }) + ')'); await sleep(700);
      const log = {}; await key('KeyW', true); let tapped = false, done = false;
      for (let i = 0; i < 260 && !done; i++) { const s = await state();
        if (!tapped && s.s > 75) { tapped = true; log.capAtTap = s.cap; await press('KeyE', 90); }
        const aiOpen = s.near.filter(n => n.aero > 0.8).length;
        if (tapped && s.r11 && s.r11.pulse > 0.6 && s.r11.aero > 0.8 && aiOpen >= 2) { await shot('r121_3_straight.png'); log.state = s; log.aiOpen = aiOpen; done = true; }
        if (s.piece !== 'S0' && s.s > 100) break; await sleep(30); }
      if (!done) { await shot('r121_3_straight.png'); log.state = await state(); log.fallback = true; }
      await release(); out.scenes.straight = log; }
    // ④ heavy braking into the T2 hairpin (S held: Z-mode, harvest light matrix)
    { const t2 = await ev('(() => { const T = __m2.S.run.T, p = T.byId.T2; return p ? p.s0 : null; })()');
      await ev('__r12place(' + JSON.stringify({ s: t2 - 95, pV: 31, pLat: 0.6, E: 0.5, rivals: [{ ds: 3, v: 30.8, lat: -1.3 }, { ds: -6, v: 31, lat: 1.5 }] }) + ')'); await sleep(700);
      const log = { t2 }; await key('KeyW', true); let braking = false, done = false, n = 0;
      for (let i = 0; i < 260 && !done; i++) { const s = await state();
        if (!braking && ((s.r11 && s.r11.late) || s.dT2 < 52)) { braking = true; await key('KeyW', false); await key('KeyS', true); log.brakeAt = s.dT2; }
        if (braking) n++; if (braking && n >= 9) { await shot('r121_4_brake.png'); log.state = s; done = true; }
        await sleep(30); }
      await release(); out.scenes.brake = log; }
    ws.close();
  } catch (e) { out.fatal = String(e && e.message || e); }
  finally { try { proc.kill(); } catch (e) { /* gone */ } await sleep(600); try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* locked */ } }
  out.checks = { noErrors: !out.fatal && out.errors.length === 0, allShots: ['r121_1a_title.png', 'r121_1b_garage.png', 'r121_2_launch.png', 'r121_3_straight.png', 'r121_4_brake.png'].every(n => out.shots[n]) };
  fs.writeFileSync(path.join(outDir, 'r121_shots_result.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1).slice(0, 7000));
})();
