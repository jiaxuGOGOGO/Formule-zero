/* Q18 R12 — screenshots on the DEFAULT page (loopGP, R12 drive mode) by state injection + CDP keys.
 *   node qa/r12_shots.cjs [outDir] [--browser=<exe>]
 *  ① launch: lights out, W bite, D into the gap between the two grid columns -> three abreast into T1
 *  ② S0: W flat wing, short E tap within 1 s of the car ahead -> twin cyan flames, 100 / 50 m boards
 *  ③ T2: W + inside key on the red / white kerb -> golden sparks
 *  ④ pressure: the car ahead locks up into T1 and runs wide, player cuts inside -> stamp
 *  ⑤ proximity arcs lit + wheel-to-wheel rubbing sparks on S0
 * Scenes ②..⑤ place the cars (and ④ pre-loads the rival's pressure meter); everything after the placement is the live game. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const ROOT = path.resolve(__dirname, '..'), outDir = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(os.tmpdir(), 'r12_shots');
const EXE = [arg('browser'), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(p => fs.existsSync(p));
const PAGE = 'file:///' + path.join(ROOT, 'dist', 'M2_play.html').split(path.sep).join('/').replace(/^\//, '') + '?track=loopGP';   // the five scenes are scripted on loopGP stations
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PLACE = `window.__r12place = sc => { const r = __m2.S.run, T = r.T, P = r.player(), N = T.gates.length;
  const put = (c, s, v, lat) => { const sn = T.norm(s), p = T.poseAt(sn); Object.assign(c, { s: sn, lap: Math.max(2, c.lap || 2), dist: T.TOTAL * 2 + sn, lat: lat || 0, v, latV: 0, delta: 0, beta: 0, spin: 0, out: 0,
    passes: 2 * N + Math.max(1, T.gates.filter(g => g.s <= sn).length), x: p.x - Math.sin(p.th) * (lat || 0), y: p.y + Math.cos(p.th) * (lat || 0), th: p.th }); if (c.q18DuelBoostUntilT) c.q18DuelBoostUntilT = r.t;
    if (c.ai && c.ai.mem && c.ai.mem.r11) Object.assign(c.ai.mem.r11, { pull: 0, side: 0, peek: 0, lane: null, press: 0, cracked: false, crackUntil: null, slamUntil: null, dummy: null, folT: 0, coolT: 0 }); };
  const ai = r.cars.filter(c => !c.isPlayer);
  put(P, sc.s, sc.pV, sc.pLat || 0);
  (sc.rivals || []).forEach((rv, i) => { const c = ai[i]; if (c) { put(c, sc.s + rv.ds, rv.v, rv.lat || 0); if (rv.press != null && c.ai.mem.r11) c.ai.mem.r11.press = rv.press; } });
  for (let i = (sc.rivals || []).length; i < ai.length; i++) put(ai[i], sc.s + 300 + 90 * i, 20, 0);
  const S = r.r11; if (S) { S.u = (sc.pLat || 0) / Math.max(0.5, T.HW - 0.375); S.lock = 0; S.pulseUntil = -1; S.aero = 0; }
  if (P.en) P.en.E = P.en.cap * (sc.E == null ? 1 : sc.E);
  r.camEpoch += 1; window.__r12ev0 = r.log.events.length; return true; };`;
const STATE = `(() => { const r = __m2.S.run; if (!r) return JSON.stringify({ phase: null }); const P = r.player(), T = r.T, v = r.r11 ? M2.q18R11.view(r) : null;
  const st8 = document.querySelector('#r7Hud .st8'), ev = r.log.events.slice(window.__r12ev0 || 0);
  const near = r.cars.filter(c => !c.isPlayer).map(c => { const g = T.fwd(P.s, c.s); return { id: c.id, g: +((g > T.TOTAL / 2 ? g - T.TOTAL : g)).toFixed(2), lat: +c.lat.toFixed(2), v: +c.v.toFixed(1), out: c.out || 0, lock: !!c.r11Lock, nem: !!c.nemesis } }).filter(o => Math.abs(o.g) < 30);
  const piece = T.prims.find(p => P.s >= p.s0 && P.s < p.s0 + p.length);
  return JSON.stringify({ phase: r.phase, t: +r.t.toFixed(2), s: +P.s.toFixed(1), v: +P.v.toFixed(2), lat: +P.lat.toFixed(2), out: P.out || 0, piece: piece ? piece.id : null, r11: v, near, recoveries: r.recoveries,
    stamp: !!(st8 && getComputedStyle(st8).display !== 'none' && (st8.textContent || '').trim()), stampText: st8 ? (st8.textContent || '').trim() : '',
    outplay: ev.filter(e => e.type === 'q18r7_outplay').map(e => e.scene), lockups: ev.filter(e => e.type === 'q18r11_lockup').length, launch: ev.filter(e => e.type === 'q18r11_launch').map(e => e.kind),
    rubs: ev.filter(e => e.type === 'contact' && e.kind === 'rub').length, contacts: ev.filter(e => e.type === 'contact').length, cracks: ev.filter(e => e.type === 'q18r12_crack').length, punish: ev.filter(e => e.type === 'q18r7_punish').length,
    capText: ((document.querySelector('#r7Hud .caps8') || {}).textContent || '').trim(), build: M2.BUILD ? M2.BUILD.id : null }); })()`;
const VK = { KeyW: [87, 'w'], KeyS: [83, 's'], KeyA: [65, 'a'], KeyD: [68, 'd'], KeyE: [69, 'e'], Enter: [13, 'Enter'] };

(async () => {
  if (!EXE) { console.log('no browser'); process.exit(2); }
  fs.mkdirSync(outDir, { recursive: true });
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'r12shot_')), port = 9372;
  const proc = spawn(EXE, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + prof, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1600,900', 'about:blank'], { stdio: 'ignore' });
  const out = { url: PAGE, browser: EXE, errors: [], shots: {}, scenes: {}, samples: [] };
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
    const press = async (code, msDown) => { await key(code, true); await sleep(msDown || 30); await key(code, false); };
    const shot = async name => { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(outDir, name), Buffer.from(r.result.data, 'base64')); out.shots[name] = true; };
    const state = async () => { const s = JSON.parse(await ev(STATE)); out.samples.push(s); return s; };
    const place = async sc => { await ev('__r12place(' + JSON.stringify(sc) + ')'); await sleep(520); };
    const release = async () => { for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyE']) await key(k, false); };
    await cdp('Runtime.enable'); await cdp('Page.enable'); await cdp('Page.navigate', { url: PAGE });
    for (let i = 0; i < 80; i++) { const ok = await ev('!!(window.__m2 && __m2.S && window.M2)'); if (ok) break; await sleep(250); }
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
    for (let i = 0; i < 60; i++) { const ph = await ev('__m2.S.run ? __m2.S.run.phase : null'); if (ph === 'RUNNING' || ph === 'COUNTDOWN') break; if (i % 8 === 7) await press('Enter'); await sleep(250); }
    await ev(PLACE);
    // ① launch
    { const log = {}; let t0 = null, done = false;
      for (let i = 0; i < 500 && !done; i++) { const s = await state(); if (s.phase === 'RUNNING') { if (t0 == null) { t0 = s.t; await sleep(90); await key('KeyW', true); await key('KeyD', true); }
          if (held.KeyD && s.lat < 0.35) await key('KeyD', false);
          const side = s.near.filter(n => Math.abs(n.g) < 3.6), dt = s.t - t0;
          if ((dt > 0.6 && side.length >= 2 && side.some(n => n.lat > s.lat + 0.6) && side.some(n => n.lat < s.lat - 0.6)) || dt > 3.4) { await shot('r12_1_launch.png'); log.state = s; log.threeWide = side.length >= 2; log.dt = +dt.toFixed(2); done = true; } }
        await sleep(30); }
      await release(); out.scenes.launch = log; }
    // ② S0: flat wing + E tap within 1 s + boards
    { await place({ s: 72, pV: 27, pLat: 0.3, rivals: [{ ds: 17, v: 26.6, lat: 0.3 }, { ds: 46, v: 27.5, lat: -1.3 }] });
      const log = {}; await key('KeyW', true); let tapped = false, done = false;
      for (let i = 0; i < 200 && !done; i++) { const s = await state();
        if (!tapped && s.s > 104) { tapped = true; log.otAtTap = !!(s.r11 && s.r11.ot); log.capAtTap = s.capText; await press('KeyE', 90); }
        if (tapped && s.r11 && s.r11.pulse > 0 && s.s >= 133) { await shot('r12_2_pulse.png'); log.state = s; done = true; }
        if (s.s > 215 || s.piece !== 'S0') break; await sleep(30); }
      await release(); out.scenes.pulse = log; }
    // ③ T2 kerb hook
    { await place({ s: 300, pV: 25, pLat: 1.2, rivals: [{ ds: 24, v: 25, lat: -1.2 }] });
      const log = {}; await key('KeyW', true); await key('KeyA', true); let done = false, n = 0;
      for (let i = 0; i < 260 && !done; i++) { const s = await state(); if (s.piece === 'T2' && s.r11 && s.r11.hook) { n++; if (n >= 6 && s.s > 362) { await shot('r12_3_kerb.png'); log.state = s; done = true; } }
        if (s.piece === 'S2' || s.piece === 'T3') break; await sleep(30); }
      if (!done) { await shot('r12_3_kerb.png'); log.state = await state(); log.noHook = true; }
      await release(); out.scenes.kerb = log; }
    // ④ pressure: rival cracks into T1
    { await place({ s: 150, pV: 27, pLat: 0.3, rivals: [{ ds: 7.5, v: 27, lat: 0, press: 0.96 }] });
      const log = {}; let done = false, braked = false, fb = null; await key('KeyW', true);
      for (let i = 0; i < 420 && !done; i++) { const s = await state(), dT1 = 245 - s.s, rv = s.near[0];
        if (!braked && ((s.r11 && s.r11.late) || dT1 < 42)) { braked = true; await key('KeyW', false); await key('KeyS', true); }
        if (braked && held.KeyS && s.r11 && s.r11.vs != null && (s.v <= s.r11.vs * 1.04 || s.piece === 'T1')) await key('KeyS', false);
        if (dT1 < 30 && s.piece !== 'S1') await key('KeyA', true);
        if (s.piece === 'T1' && s.s > 245 + 8) await key('KeyW', true);
        if (rv && rv.lock) { log.lockN = (log.lockN || 0) + 1; if (!fb && log.lockN >= 14) { fb = true; await shot('r12_4_pressure_lock.png'); log.lockShot = { t: s.t, s: s.s, rival: rv }; } }
        if (s.stamp) { await shot('r12_4_pressure.png'); log.state = s; done = true; }
        if (s.piece === 'T2') break; await sleep(30); }
      if (!done) { log.noStamp = true; log.state = await state(); if (fb) fs.copyFileSync(path.join(outDir, 'r12_4_pressure_lock.png'), path.join(outDir, 'r12_4_pressure.png')); else await shot('r12_4_pressure.png'); out.shots['r12_4_pressure.png'] = true; }
      await release(); out.scenes.pressure = log; }
    // ⑤ arcs + wheel to wheel
    { await place({ s: 55, pV: 26, pLat: 0.62, rivals: [{ ds: 0.25, v: 26, lat: -0.5 }, { ds: -3.4, v: 26.2, lat: 1.5 }] });
      const log = {}; await key('KeyW', true); let done = false, t0 = null, leaned = false;
      for (let i = 0; i < 200 && !done; i++) { const s = await state(); if (t0 == null) t0 = s.t; const red = s.r11 && (s.r11.arcs || []).some(a => a.k === 'r'), amber = s.r11 && (s.r11.arcs || []).some(a => a.k === 'a');
        if (!leaned && s.t - t0 > 0.15) { leaned = true; await key('KeyD', true); }
        if (leaned && s.rubs > 0 && held.KeyD) await key('KeyD', false);
        if (red && !log.pre && s.t - t0 > 0.1) { log.pre = true; await shot('r12_5_arcs_pre.png'); }
        if (red && (s.rubs > 0 || s.contacts > 0) && s.t - t0 > 0.5) { await sleep(380); await shot('r12_5_arcs.png'); log.state = await state(); log.amber = amber; done = true; }
        if (s.t - t0 > 4) break; await sleep(30); }
      if (!done) { await shot('r12_5_arcs.png'); log.state = await state(); log.noRub = true; }
      await release(); out.scenes.arcs = log; }
    ws.close();
  } catch (e) { out.fatal = String(e && e.message || e); }
  finally { try { proc.kill(); } catch (e) { /* gone */ } await sleep(600); try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* locked */ } }
  const shots = ['r12_1_launch.png', 'r12_2_pulse.png', 'r12_3_kerb.png', 'r12_4_pressure.png', 'r12_5_arcs.png'];
  out.checks = { noErrors: !out.fatal && out.errors.length === 0, r12: out.samples.some(s => s.r11 && s.r11.r12), allShots: shots.every(n => out.shots[n]), missing: shots.filter(n => !out.shots[n]), recoveries: Math.max(0, ...out.samples.map(s => s.recoveries || 0)) };
  const samples = out.samples; delete out.samples; out.sampleN = samples.length; out.build = (samples.find(s => s.build) || {}).build;
  fs.writeFileSync(path.join(outDir, 'r12_shots_result.json'), JSON.stringify(out, null, 1));
  const brief = v => v.state ? Object.assign({}, v, { state: undefined, lockState: undefined, t: v.state.t, piece: v.state.piece, v: v.state.v, lat: v.state.lat, near: v.state.near, r11: v.state.r11 && { aero: v.state.r11.aero, pulse: v.state.r11.pulse, pulseOT: v.state.r11.pulseOT, hook: v.state.r11.hook, arcs: v.state.r11.arcs, lock: v.state.r11.lock, aiLock: v.state.r11.aiLock }, stamp: v.state.stampText, outplay: v.state.outplay, rubs: v.state.rubs, launch: v.state.launch, cap: v.state.capText }) : v;
  console.log(JSON.stringify({ checks: out.checks, build: out.build, fatal: out.fatal || null, errors: out.errors.slice(0, 5), scenes: Object.fromEntries(Object.entries(out.scenes).map(([k, v]) => [k, brief(v)])) }, null, 1));
})();
