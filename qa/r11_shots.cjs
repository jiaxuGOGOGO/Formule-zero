/* Q18 R11 — deterministic screenshots on the DEFAULT page (loopGP, R11 drive mode) by state injection + CDP keys.
 *   node qa/r11_shots.cjs [outDir] [--browser=<exe>]
 *  ① launch: lights out, W in the window, 3-wide into T1        ② S0 tow at ~31 m/s pulling out, boards / rails flying past
 *  ③ T1 late brake: W held past the board then S -> smoke / sparks, wheel to wheel     ④ T3->T4 S-bend chase, spine cam steady
 *  ⑤ scissors: rival locks / runs wide in T5, player S + inside -> stamp in frame
 * Each placement bumps run.camEpoch (camera snaps, fx cleared) and waits ~30 frames before any capture. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const ROOT = path.resolve(__dirname, '..'), outDir = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(os.tmpdir(), 'r11_shots');
const EXE = [arg('browser'), 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].filter(Boolean).find(p => fs.existsSync(p));
const PAGE = 'file:///' + path.join(ROOT, 'dist', 'M2_play.html').split(path.sep).join('/').replace(/^\//, '');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PLACE = `window.__r11place = sc => { const r = __m2.S.run, T = r.T, P = r.player(), N = T.gates.length;
  const put = (c, s, v, lat) => { const sn = T.norm(s), p = T.poseAt(sn); Object.assign(c, { s: sn, lap: Math.max(2, c.lap || 2), dist: T.TOTAL * 2 + sn, lat: lat || 0, v, latV: 0, delta: 0, beta: 0, spin: 0, out: 0,
    passes: 2 * N + Math.max(1, T.gates.filter(g => g.s <= sn).length), x: p.x - Math.sin(p.th) * (lat || 0), y: p.y + Math.cos(p.th) * (lat || 0), th: p.th }); if (c.q18DuelBoostUntilT) c.q18DuelBoostUntilT = r.t; };
  const ai = r.cars.filter(c => !c.isPlayer);
  put(P, sc.s, sc.pV, sc.pLat || 0);
  (sc.rivals || []).forEach((rv, i) => { const c = ai[i]; if (c) put(c, sc.s + rv.ds, rv.v, rv.lat || 0); });
  for (let i = (sc.rivals || []).length; i < ai.length; i++) put(ai[i], sc.s + 300 + 90 * i, 20, 0);
  if (r.r11) { r.r11.u = (sc.pLat || 0) / Math.max(0.5, T.HW - 0.6); r.r11.lock = 0; r.r11.held = 0; }
  r.camEpoch += 1; window.__r11ev0 = r.log.events.length; return true; };`;
const STATE = `(() => { const r = __m2.S.run; if (!r) return JSON.stringify({ phase: null }); const P = r.player(), T = r.T, v = r.r11 ? M2.q18R11.view(r) : null;
  const st8 = document.querySelector('#r7Hud .st8'), ev = r.log.events.slice(window.__r11ev0 || 0);
  const near = r.cars.filter(c => !c.isPlayer).map(c => { const g = T.fwd(P.s, c.s); return { id: c.id, g: +((g > T.TOTAL / 2 ? g - T.TOTAL : g)).toFixed(2), lat: +c.lat.toFixed(2), v: +c.v.toFixed(1), out: c.out || 0, lock: !!c.r11Lock, brk: c.ctrl && c.ctrl.pedal === 'brake' } }).filter(o => Math.abs(o.g) < 30);
  const piece = T.prims.find(p => P.s >= p.s0 && P.s < p.s0 + p.length);
  return JSON.stringify({ phase: r.phase, t: +r.t.toFixed(2), k: r.k, kGo: r.kGo, s: +P.s.toFixed(1), v: +P.v.toFixed(2), lat: +P.lat.toFixed(2), piece: piece ? piece.id : null, r11: v, near,
    stamp: !!(st8 && getComputedStyle(st8).display !== 'none' && (st8.textContent || '').trim()), stampText: st8 ? (st8.textContent || '').trim() : '',
    outplay: ev.filter(e => e.type === 'q18r7_outplay').map(e => e.scene), lockups: ev.filter(e => e.type === 'q18r11_lockup').length, launch: ev.filter(e => e.type === 'q18r11_launch').map(e => e.kind), rubs: ev.filter(e => e.type === 'contact' && e.kind === 'rub').length,
    camYaw: __m2.cam && __m2.cam.pose ? +__m2.cam.pose.yaw.toFixed(3) : null, camPitch: __m2.cam && __m2.cam.pose ? +__m2.cam.pose.pitch.toFixed(3) : null, spine: !!(__m2.cam && __m2.cam.spine11),
    ribbonsVisible: !!(document.querySelector('#r7Hud .key8') && getComputedStyle(document.querySelector('#r7Hud .key8')).display !== 'none'), capText: ((document.querySelector('#r7Hud .caps8') || {}).textContent || '').trim(), build: M2.BUILD ? M2.BUILD.id : null }); })()`;
const VK = { KeyW: [87, 'w'], KeyS: [83, 's'], KeyA: [65, 'a'], KeyD: [68, 'd'], KeyE: [69, 'e'], KeyV: [86, 'v'], Enter: [13, 'Enter'] };

(async () => {
  if (!EXE) { console.log('no browser'); process.exit(2); }
  fs.mkdirSync(outDir, { recursive: true });
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'r11edge_')), port = 9364;
  const proc = spawn(EXE, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + prof, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1600,900', 'about:blank'], { stdio: 'ignore' });
  const out = { url: PAGE, errors: [], shots: {}, scenes: {}, samples: [] };
  try {
    let tab = null; for (let i = 0; i < 60 && !tab; i++) { await sleep(250); try { tab = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(t => t.type === 'page'); } catch (e) { /* not yet */ } }
    if (!tab) throw new Error('no devtools tab');
    const ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const pend = new Map();
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
      if (d.method === 'Runtime.exceptionThrown') out.errors.push(String(d.params.exceptionDetails.text + ' ' + (d.params.exceptionDetails.exception && d.params.exceptionDetails.exception.description || '')).slice(0, 300));
      if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') out.errors.push('console: ' + d.params.args.map(a => a.value || a.description).join(' ').slice(0, 300)); };
    const cdp = (method, params) => new Promise(res => { const k = ++id; pend.set(k, res); ws.send(JSON.stringify({ id: k, method, params: params || {} })); });
    const ev = async expr => { const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : undefined; };
    const held = {}; const key = async (code, down) => { if (!!held[code] === down) return; held[code] = down; await cdp('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code, key: VK[code][1], windowsVirtualKeyCode: VK[code][0], nativeVirtualKeyCode: VK[code][0] }); };
    const press = async code => { await key(code, true); await sleep(30); await key(code, false); };
    const shot = async name => { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(outDir, name), Buffer.from(r.result.data, 'base64')); out.shots[name] = true; };
    const state = async () => { const s = JSON.parse(await ev(STATE)); out.samples.push(s); return s; };
    await cdp('Runtime.enable'); await cdp('Page.enable'); await cdp('Page.navigate', { url: PAGE });
    for (let i = 0; i < 80; i++) { const ok = await ev('!!(window.__m2 && __m2.S && window.M2)'); if (ok) break; await sleep(250); }
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    // start the quick race (Enter until RUNNING or COUNTDOWN)
    for (let i = 0; i < 60; i++) { const ph = await ev('__m2.S.run ? __m2.S.run.phase : null'); if (ph === 'RUNNING' || ph === 'COUNTDOWN') break; if (i % 8 === 7) await press('Enter'); await sleep(250); }
    await ev(PLACE);
    const release = async () => { for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyE']) await key(k, false); };
    // ① launch: wait for lights out (phase COUNTDOWN -> RUNNING), W 0.1 s later, capture 1.9 s after go (3-wide into T1 braking)
    { const log = { tries: 1 }; let went = false, t0 = null;
      for (let i = 0; i < 400; i++) { const s = await state(); if (s.phase === 'RUNNING') { if (!went) { went = true; await sleep(100); await key('KeyW', true); t0 = s.t; }
          if (t0 != null && s.t - t0 > 1.9 && s.t - t0 < 4.5) { await shot('r11_1_launch.png'); log.state = s; break; } }
        await sleep(40); }
      await release(); out.scenes.launch = log; }
    // ② S0 tow: player at 24 behind two cars; W + E; capture when v > 29 and a rival within 25 m
    { await ev('__r11place(' + JSON.stringify({ s: 40, pV: 25, pLat: 0.6, rivals: [{ ds: 18, v: 24.5, lat: -0.4 }, { ds: 60, v: 26, lat: 0.5 }] }) + ')'); await sleep(560);
      const log = {}; await key('KeyW', true); await key('KeyE', true); let done = false;
      for (let i = 0; i < 160 && !done; i++) { const s = await state(); if (s.v > 28.5 && s.piece === 'S0' && s.near.some(n => n.g > 0 && n.g < 25)) { await key('KeyD', true); await sleep(120); await shot('r11_2_tow.png'); log.state = await state(); done = true; } else if (s.piece !== 'S0' && s.s > 250) break; await sleep(40); }
      await release(); out.scenes.tow = log; }
    // ③ T1 late brake: W held past the 50 m board, S at ~34 m with a rival alongside outside; capture while braking inside the arc
    { await ev('__r11place(' + JSON.stringify({ s: 95, pV: 29, pLat: 1.3, rivals: [{ ds: 2.5, v: 28.6, lat: -1.4 }] }) + ')'); await sleep(560);
      const log = {}; await key('KeyW', true); await key('KeyA', true); let done = false;
      for (let i = 0; i < 220 && !done; i++) { const s = await state(); const dT1 = 245 - s.s;
        if (dT1 < 36 && held.KeyW) { await key('KeyW', false); await key('KeyS', true); }
        if (s.piece === 'T1' || (dT1 < 8 && s.v < 24)) { await sleep(80); await shot('r11_3_latebrake.png'); log.state = await state(); done = true; }
        if (s.piece === 'S1') break; await sleep(40); }
      await release(); out.scenes.late = log; }
    // ④ S-bend chase: player behind a rival through T3 -> T4, hands off + A/D; capture inside X34 / T4
    { await ev('__r11place(' + JSON.stringify({ s: 420, pV: 24, pLat: -0.5, rivals: [{ ds: 7, v: 23.5, lat: 0.4 }, { ds: 15, v: 23.3, lat: -0.9 }] }) + ')'); await sleep(560);
      const log = {}; let done = false, yaws = [];
      for (let i = 0; i < 200 && !done; i++) { const s = await state(); yaws.push(s.camYaw);
        if (s.piece === 'T3') { await key('KeyA', false); await key('KeyD', true); } else if (s.piece === 'X34' || s.piece === 'T4') { await key('KeyD', false); await key('KeyA', true); }
        if (s.piece === 'T4' || (s.piece === 'X34' && s.s > 473)) { await sleep(60); await shot('r11_4_sbend.png'); log.state = await state(); done = true; }
        if (s.piece === 'S3') break; await sleep(40); }
      const dy = yaws.filter(x => x != null); let maxRate = 0; for (let i = 1; i < dy.length; i++) { let d = dy[i] - dy[i - 1]; d = Math.atan2(Math.sin(d), Math.cos(d)); maxRate = Math.max(maxRate, Math.abs(d) / 0.04); }
      log.camYawRateMaxDegS = +(maxRate * 180 / Math.PI).toFixed(1); await release(); out.scenes.sbend = log; }
    // ⑤ scissors at T5: rival dives inside hot (we place it fast, inside), player brakes (S) and cuts inside on its exit; wait for a stamp
    { await ev('__r11place(' + JSON.stringify({ s: 600, pV: 27, pLat: -0.2, rivals: [{ ds: -6, v: 30.5, lat: 2.2 }] }) + ')'); await sleep(560);
      const log = {}; let done = false, stampSeen = null;
      for (let i = 0; i < 300 && !done; i++) { const s = await state(); const dT5 = 662.4 - s.s;
        if (dT5 < 60 && dT5 > 0) { await key('KeyD', true); }   // stay outside on entry (right of a left corner)
        if (dT5 < 20 && dT5 > -4) { await key('KeyW', false); await key('KeyS', true); } else await key('KeyS', false);
        if (s.piece === 'T5' && 662.4 + 9 < s.s) { await key('KeyD', false); await key('KeyA', true); }
        if (s.stamp && !stampSeen) { stampSeen = s.stampText; await sleep(60); await shot('r11_5_scissors.png'); log.state = await state(); done = true; }
        if (s.piece === 'T6' || s.piece === 'S0') break; await sleep(40); }
      if (!done) { await shot('r11_5_scissors.png'); log.state = await state(); log.noStamp = true; }
      await release(); out.scenes.scissors = log; }
    ws.close();
  } catch (e) { out.fatal = String(e && e.message || e); }
  finally { try { proc.kill(); } catch (e) { /* gone */ } await sleep(600); try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* locked */ } }
  const shots = ['r11_1_launch.png', 'r11_2_tow.png', 'r11_3_latebrake.png', 'r11_4_sbend.png', 'r11_5_scissors.png'];
  out.checks = { noErrors: !out.fatal && out.errors.length === 0, r11: out.samples.some(s => s.r11), spine: out.samples.some(s => s.spine), allShots: shots.every(n => out.shots[n]), missing: shots.filter(n => !out.shots[n]), noRibbonGlyphs: !out.samples.some(s => s.ribbonsVisible) };
  const samples = out.samples; delete out.samples; out.sampleN = samples.length; out.build = (samples.find(s => s.build) || {}).build;
  fs.writeFileSync(path.join(outDir, 'r11_shots_result.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ checks: out.checks, build: out.build, fatal: out.fatal || null, errors: out.errors.slice(0, 5), scenes: Object.fromEntries(Object.entries(out.scenes).map(([k, v]) => [k, v.state ? { t: v.state.t, piece: v.state.piece, v: v.state.v, near: v.state.near, r11: v.state.r11 && { held: v.state.r11.held, lock: v.state.r11.lock, screech: v.state.r11.screech, launch: v.state.r11.launch }, stamp: v.state.stampText, lockups: v.state.lockups, launch: v.state.launch, cam: [v.state.camYaw, v.state.camPitch, v.state.spine], yawRate: v.camYawRateMaxDegS, cap: v.state.capText } : v])) }));
})();
