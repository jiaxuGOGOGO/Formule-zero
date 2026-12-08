/* Q18 R9 — deterministic screenshots on the DEFAULT page (no URL parameters) by STATE INJECTION.
 *   node qa/r10_shots.cjs [outDir] [--browser=<exe>]
 * Starts the quick race, waits for the start-discipline period to end, then for each scene places the player and one rival
 * at fixed positions / speeds (same placement as qa/duel_lab.cjs), presses the scene's keys and captures 1600x900 frames:
 *   r10_1_apex.png      out-in-out exit of T2 above 20 m/s (airflow streaks, "标准" capsule)
 *   r10_2_attack.png    attack window: cyan / amber / royal-blue full-length ribbons, one blocked (red/black hazard), ‹A J D› keys
 *   r10_3_defend.png    defence window (incoming cone) + r10_3b_blocked.png after the door is shut (front-wheel lock-up smoke)
 *   r10_4_stamp.png     sweet-zone commit -> arcade stamp + sparks
 *   r10_5_w2w.png       twin out-in-out corridors, wheel to wheel, duel zoom
 * Injection writes car state directly, so the F10 self-replay is NOT meaningful for this run (the final gate runs
 * qa/r8_shots.cjs on an untouched race for that). Fails on any page exception / console error / visible text panel. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const ROOT = path.resolve(__dirname, '..'), outDir = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(os.tmpdir(), 'r10_shots');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const EXE = [arg('browser'), 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/microsoft-edge', '/usr/bin/google-chrome'].filter(Boolean).find(p => fs.existsSync(p));
const PAGE = 'file:///' + path.join(ROOT, 'dist', 'M2_play.html').split(path.sep).join('/').replace(/^\//, '') + (arg('url') || '');

const PLACE = `window.__r9place = sc => { const r = __m2.S.run, T = r.T, P = r.player(), N = T.gates.length;
  const o = r.cars.find(x => x.id === sc.rival) || r.cars.find(x => !x.isPlayer), lap = Math.max(2, r.lapOf(P) || 1);
  const pl = (c, s, lat, v) => { const sn = T.norm(s), p = T.poseAt(sn), th = p.th;
    Object.assign(c, { s: sn, lap, dist: (lap - 1) * T.TOTAL + sn, lat, v, latV: 0, passes: (lap - 1) * N + Math.max(1, T.gates.filter(g => g.s <= sn).length),
      x: p.x - Math.sin(th) * lat, y: p.y + Math.cos(th) * lat, th, spin: 0, out: 0, pit: null, pitReq: null }); };
  pl(P, sc.s, sc.pLat || 0, sc.pV);
  if (sc.gap != null) pl(o, sc.s + sc.gap, sc.oLat || 0, sc.oV);
  r.cars.filter(c => c !== P && (sc.gap == null || c !== o)).forEach((c, i) => pl(c, sc.s + 175 + 24 * i, 0, 14));
  const S = r.q11.r7; S.win = null; S.act = null; S.enc = null; S.inp = null; S.held = {};
  if (S.r8) { S.r8.lock = null; S.r8.sling = null; S.r8.charge = sc.charge == null ? 0.8 : sc.charge; }
  for (const c of r.cars) if (c.en) c.en.E = 0.85 * c.en.cap;
  // R9.5: a teleport is a camera cut. camEpoch + 1 makes camera.update hard-snap to the new place (camera.js snapNow) and
  // render3d clear every fx history buffer (trails / skid quads / particles: render3d.js clearFx) on the next frame.
  r.camEpoch = (r.camEpoch || 0) + 1;
  window.__r9fired = false; window.__r9ev0 = r.log.events.length; return o.id; };`;
const STATE = `(() => { const r = __m2.S.run; if (!r || r.phase !== 'RUNNING' || !r.q11 || !r.q11.r7) return JSON.stringify({ phase: r && r.phase });
  const S = M2.q18R7.state(r), W = S.win, Q = S.r8, P = r.player(), j = M2.r7Juice && M2.r7Juice.stats8 ? M2.r7Juice.stats8() : null, v8 = M2.q18R7.snapshot(r).r8;
  const vis = id => { const e = document.getElementById(id); if (!e) return false; const cs = getComputedStyle(e); return !e.hidden && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' && e.getClientRects().length > 0 && (e.textContent || '').trim().length > 0; };
  const st8 = document.querySelector('#r7Hud .st8'), ev = r.log.events.slice(window.__r9ev0 || 0);
  const oo = r.cars.find(x => !x.isPlayer && Math.abs(((r.T.fwd(P.s, x.s) + r.T.TOTAL / 2) % r.T.TOTAL) - r.T.TOTAL / 2) < 4) || {};
  return JSON.stringify({ phase: r.phase, t: +r.t.toFixed(2), calm: r.calm(), oLat: oo.lat != null ? +oo.lat.toFixed(2) : null, oOut: oo.out || 0, s: +P.s.toFixed(1), v: +P.v.toFixed(2), lat: +P.lat.toFixed(2), pace: P.q13Tyre ? M2.q13Tyres.pace(P) : P.agent.pace, r9: !!(v8 && v8.r9), r10: !!(v8 && v8.r10), apex: v8 && v8.r10 && v8.r10.apex ? v8.r10.apex : null, sling: !!(v8 && v8.r10 && v8.r10.sling), oS: oo.s != null ? +oo.s.toFixed(1) : null, oV: oo.v != null ? +oo.v.toFixed(2) : null,
    win: W ? W.kind : null, ai: !!(W && W.ai), sweet: !!(W && W.sweet && r.t >= W.sweet.lo && r.t <= W.sweet.hi), openFor: W ? +(r.t - W.openT).toFixed(2) : null,
    cards: W ? W.cards.map(c => ({ slot: c.slot, route: c.route, en: !!c.enabled })) : null,
    ribbons: v8 && v8.ribbons ? v8.ribbons.map(b => ({ route: b.route, en: b.enabled, pts: b.pts.length, chosen: b.chosen })) : [],
    lock: !!(Q && Q.lock && !Q.lock.rel), zoom: j, cone: !!(v8 && v8.cone),
    stamp: !!(st8 && getComputedStyle(st8).display !== 'none' && (st8.textContent || '').trim()), stampText: st8 ? (st8.textContent || '').trim() : '',
    blocked: ev.filter(e => e.type === 'q18r8_blocked').length, punish: ev.filter(e => e.type === 'q18r7_punish').length, outplay: ev.filter(e => e.type === 'q18r7_outplay').map(e => e.scene || e.r8 || '-'),
    capText: ((document.querySelector('#r7Hud .caps8') || {}).textContent || '').trim(),
    textVisible: ['q18WorldLayer', 'q18ZoneBar', 'q18SideBadge', 'q16Warning', 'q17Routes', 'q18BeatBanner', 'q16Duel', 'q18KeyBar', 'q18RearBar'].filter(vis),
    r7hudText: Array.from(document.querySelectorAll('#r7Hud .cards,#r7Hud .kind,#r7Hud .banner,#r7Hud .radio,#r7Hud .chip')).filter(e => getComputedStyle(e).opacity !== '0' && getComputedStyle(e).display !== 'none' && (e.textContent || '').trim()).map(e => e.className) }); })()`;
const VK = { KeyE: [69, 'e'], KeyA: [65, 'a'], KeyD: [68, 'd'], KeyJ: [74, 'j'], KeyB: [66, 'b'], Enter: [13, 'Enter'] }, SLOTKEY = { left: 'KeyA', mid: 'KeyJ', right: 'KeyD' };

(async () => {
  if (!EXE) { console.log('no browser'); process.exit(2); }
  fs.mkdirSync(outDir, { recursive: true });
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'r10edge_')), port = 9362;
  const proc = spawn(EXE, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + prof, '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--window-size=1600,900', 'about:blank'], { stdio: 'ignore' });
  const out = { url: PAGE, errors: [], shots: {}, scenes: {}, samples: [] };
  try {
    let tab = null; for (let i = 0; i < 60 && !tab; i++) { await sleep(250); try { tab = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(t => t.type === 'page'); } catch (e) { /* not up */ } }
    const ws = new WebSocket(tab.webSocketDebuggerUrl), pend = new Map(); let id = 0;
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws')); });
    ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
      else if (m.method === 'Runtime.exceptionThrown') out.errors.push('exception: ' + String(m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description || m.params.exceptionDetails.text).slice(0, 300));
      else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') out.errors.push('console.error: ' + m.params.args.map(a => a.value || a.description || '').join(' ').slice(0, 300)); };
    const cdp = (method, params) => new Promise(res => { const k = ++id; pend.set(k, res); ws.send(JSON.stringify({ id: k, method, params: params || {} })); });
    const ev = async expr => { const m = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (m.result && m.result.exceptionDetails) throw new Error('eval ' + JSON.stringify(m.result.exceptionDetails).slice(0, 400)); return m.result && m.result.result ? m.result.result.value : undefined; };
    const press = async code => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, code, key: VK[code][1], windowsVirtualKeyCode: VK[code][0], nativeVirtualKeyCode: VK[code][0] }); };
    const shot = async name => { const m = await cdp('Page.captureScreenshot', { format: 'png' }); if (m.result && m.result.data) { fs.writeFileSync(path.join(outDir, name), Buffer.from(m.result.data, 'base64')); out.shots[name] = true; return true; } return false; };
    const state = async () => { const s = JSON.parse(await ev(STATE)); out.samples.push(s); return s; };
    await cdp('Runtime.enable'); await cdp('Page.enable'); await cdp('Page.navigate', { url: PAGE });
    for (let i = 0; i < 80; i++) { await sleep(250); if (await ev('!!(window.__m2 && window.M2)')) break; }
    await press('Enter');
    for (let i = 0; i < 40; i++) { await sleep(250); if (await ev("__m2.screen() === 'drive'")) break; }
    for (let i = 0; i < 60; i++) { const ph = await ev('__m2.S.run ? __m2.S.run.phase : null'); if (ph === 'RUNNING') break; if (i % 8 === 7) await press('Enter'); await sleep(250); }
    await ev(PLACE);
    for (let i = 0; i < 120; i++) { const s = await state(); if (s.phase === 'RUNNING' && !s.calm && s.t > 16) break; await sleep(250); }
    // run one scene: place, then poll every 40 ms; step(s) returns a key to press, 'shot:<name>' or 'done'
    const scene = async (name, sc, step, maxS) => {
      const rid = await ev('__r9place(' + JSON.stringify(sc) + ')'); const t0 = Date.now(), log = { rival: rid, tries: 1 }; let surged = false, pend = null;
      // ~30 frames for the snapped camera and the cleared fx buffers to settle before ANY capture of this scene
      const settled = () => (Date.now() - t0) >= 520;
      while ((Date.now() - t0) / 1000 < (maxS || 12)) {
        const s = await state();
        if (sc.surge && !surged && s.r9) { surged = true; await press('KeyB'); }
        const a = pend && settled() ? pend : await step(s, (Date.now() - t0) / 1000);
        if (a === 'done') { log.ok = true; break; }
        if (a && a.startsWith('shot:') && !settled()) { pend = a; await sleep(40); continue; }
        if (a && a.startsWith('shot:')) { pend = null; await shot(a.slice(5)); log[a.slice(5)] = s; }
        else if (a) await press(a);
        await sleep(40);
      }
      if (surged) await press('KeyB');
      out.scenes[name] = log; return !!log.ok;
    };
    const keyOf = (s, route) => { const c = s.cards && s.cards.find(x => x.route === route && x.en); return c ? SLOTKEY[c.slot] : null; };
    // ① flow: T2 exit, out-in-out track-out above 20 m/s
    let eSent = false;
    await scene('apex', { s: 150, pV: 13.0, pLat: -1.2 }, (s, t) => { if (s.apex && !s.apex.hit && !eSent) { eSent = true; return 'KeyE'; } if (s.sling && s.apex && s.apex.k > 0.05 || (s.sling && t > 0.2)) return out.shots['r10_1_apex.png'] ? 'done' : 'shot:r10_1_apex.png'; return s.s > 60 && s.s < 140 && t > 2 ? 'done' : null; }, 12);
    // ② attack window, three full ribbons, rival on the left third so one corridor is shut (hazard ribbon)
    await scene('attack', { s: 40, gap: 4.5, pV: 18.4, oV: 17.6, oLat: 1.55, rival: 'AI-4', surge: true },
      s => s.win === 'attack' && s.openFor > 0.3 && s.ribbons.length === 3 ? (out.shots['r10_2_attack.png'] ? 'done' : 'shot:r10_2_attack.png') : null, 10);
    // ③ defence: real lunge from behind -> cone; shut the door -> the lunging car locks its fronts
    let coneDone = false, shut = false;
    await scene('defend', { s: 270, gap: -3.8, pV: 15.0, oV: 16.5, rival: 'AI-2' }, s => {
      if (s.win === 'defend' && s.ai && s.cone && !coneDone) { coneDone = true; return 'shot:r10_3_defend.png'; }
      if (s.win === 'defend' && s.ai && coneDone && !shut) { const k = keyOf(s, 'block'); if (k) { shut = true; return k; } }
      if (s.blocked > 0) return out.shots['r10_3b_blocked.png'] ? 'done' : (out.__bt = (out.__bt || 0) + 1) >= 4 ? 'shot:r10_3b_blocked.png' : null;
      return null; }, 12);
    // ④ sweet commit -> stamp (yield + switchback on the inside lunge; fallback: a sweet dive at T5)
    for (const [i, sc] of [[0, { s: 40, gap: -4.0, pV: 17.2, oV: 18.7, rival: 'AI-1', kind: 'yield' }], [1, { s: 250, gap: 4.0, pV: 17.4, oV: 16.8, rival: 'AI-1', kind: 'divebomb', surge: true }],
      [2, { s: 40, gap: -4.0, pV: 17.2, oV: 18.7, rival: 'AI-2', kind: 'yield' }], [3, { s: 40, gap: 4.2, pV: 18.4, oV: 17.6, rival: 'AI-1', kind: 'divebomb', surge: true }]]) {
      let fired = false;
      await scene('stamp' + i, sc, s => {
        if (s.stamp) return out.shots['r10_4_stamp.png'] ? 'done' : 'shot:r10_4_stamp.png';
        if (!fired && s.win && (s.kind === 'yield' ? s.ai : true) && (s.sweet || s.openFor > 2.4)) { const k = keyOf(s, sc.kind); if (k) { fired = true; return k; } }
        return null; }, 12);
      if (out.shots['r10_4_stamp.png']) break;
    }
    // ⑤ wheel to wheel at T5 (dive) -> twin corridors, duel zoom
    let dove = false;
    await scene('w2w', { s: 270, gap: 4.0, pV: 15.5, oV: 15.0, rival: 'AI-1', surge: true }, s => {
      if (!dove && s.win === 'attack' && s.openFor > 0.35) { const k = keyOf(s, 'divebomb'); if (k) { dove = true; return k; } }
      if (s.lock && s.zoom && s.zoom.z > 0.6 && Math.abs(s.oLat - s.lat) < 3.2 && s.oOut === 0 && s.oS != null && Math.abs(s.oS - s.s) < 1.0) return out.shots['r10_5_w2w.png'] ? 'done' : 'shot:r10_5_w2w.png';
      return null; }, 12);
    ws.close();
  } catch (e) { out.fatal = String(e && e.message || e); }
  finally { try { proc.kill(); } catch (e) { /* gone */ } await sleep(600); try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* locked */ } }
  const leaked = out.samples.filter(s => s.textVisible && s.textVisible.length || s.r7hudText && s.r7hudText.length);
  const shots = ['r10_1_apex.png', 'r10_2_attack.png', 'r10_3_defend.png', 'r10_3b_blocked.png', 'r10_4_stamp.png', 'r10_5_w2w.png'];
  out.checks = { noErrors: !out.fatal && out.errors.length === 0, r9: out.samples.some(s => s.r9), r10: out.samples.some(s => s.r10), noTextLeak: leaked.length === 0, allShots: shots.every(n => out.shots[n]), missing: shots.filter(n => !out.shots[n]) };
  const brief = k => { const s = Object.values(out.scenes[k] || {}).find(x => x && x.t); return s ? { t: s.t, s: s.s, oS: s.oS, dS: s.oS != null ? +(s.oS - s.s).toFixed(2) : null, apex: s.apex, sling: s.sling, v: s.v, lat: s.lat, pace: s.pace, cap: s.capText, win: s.win, sweet: s.sweet, cards: s.cards, ribbons: s.ribbons, lock: s.lock, zoom: s.zoom && s.zoom.z, cone: s.cone, stamp: s.stampText, blocked: s.blocked, outplay: s.outplay } : null; };
  const samples = out.samples; delete out.samples; out.sampleN = samples.length; out.leaked = leaked.slice(0, 3);
  fs.writeFileSync(path.join(outDir, 'r10_shots_result.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ checks: out.checks, fatal: out.fatal || null, errors: out.errors.slice(0, 5), shots: Object.keys(out.shots),
    flow: brief('flow'), attack: brief('attack'), defend: brief('defend'), stamp: ['stamp0', 'stamp1', 'stamp2', 'stamp3'].map(brief).filter(Boolean), w2w: brief('w2w') }));
})();
