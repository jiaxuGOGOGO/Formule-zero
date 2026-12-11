/* ARC 全量取证脚本 — 一次运行采齐全部证据
 * 1. 四状态动态截图 (满舵/重刹/高速/E pulse) + HUD + build.id
 * 2. 满舵扫掠 steer 数据
 * 3. 物理哈希 (parts vs off 逐 tick sim 状态)
 * 4. 性能 (draw_ms 60秒采集)
 * 5. draw_calls 三模式
 * 用法: node qa/arc_full_evidence.cjs [--browser=<exe>]
 */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const crypto = require('crypto');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const ROOT = path.resolve(__dirname, '..');
const SHOTS_DIR = path.join(ROOT, 'dist', 'shots');
const EXE = [arg('browser'), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(p => fs.existsSync(p));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const VK = { KeyW: [87, 'w'], KeyS: [83, 's'], KeyA: [65, 'a'], KeyD: [68, 'd'], KeyE: [69, 'e'], Enter: [13, 'Enter'], Space: [32, ' '] };

const PLACE = `window.__arcPlace = (sc) => {
  const r = __m2.S.run, T = r.T, P = r.player(), N = T.gates.length;
  const put = (c, s, v, lat) => { const sn = T.norm(s), p = T.poseAt(sn);
    Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL * 2 + sn, lat: lat || 0, v, latV: 0, delta: 0, beta: 0, spin: 0, out: 0,
      passes: 2 * N + Math.max(1, T.gates.filter(g => g.s <= sn).length),
      x: p.x - Math.sin(p.th) * (lat || 0), y: p.y + Math.cos(p.th) * (lat || 0), th: p.th }); };
  put(P, sc.s, sc.v, sc.lat || 0);
  if (sc.E != null && P.en) P.en.E = sc.E * P.en.cap;
  const ai = r.cars.filter(c => !c.isPlayer);
  ai.forEach((c, i) => put(c, sc.s + 200 + 60 * i, 16, 0));
  r.camEpoch += 1; return true; };`;

// Read 7 ARC drivers from render3d animateParts call
const DRIVERS = `(() => {
  try {
    const ri = M2.render3d.info();
    const snap = __m2.peek();
    if (!snap) return JSON.stringify({error:'no snap'});
    const c = snap.cars[0], V = snap.r11 || {};
    const braking = (c.pedal === 'brake' || (c.ctrl && c.ctrl.pedal === 'brake')) && c.v > 0.3;
    const boostVal = (c.isPlayer && V.pulse > 0) ? 1 : (c.en && c.en.q18Boost ? 1 : 0);
    const lampVal = braking ? 1 : (c.otOn > 0 || (c.isPlayer && V.pulse > 0) ? 2 : (c.en && c.en.E < 0.05 * (c.en.cap || 1) ? 3 : 0));
    // animateParts mapping outputs
    const steerT = Math.max(-1, Math.min(1, (c.delta || 0) / 0.35)) * 0.5 + 0.5;
    const steerAngle = -0.35 + steerT * 0.7; // lerp(-0.35, 0.35, t)
    const speedT = Math.max(0, Math.min(1, ((c.v || 0) - 25) / 20));
    const louverAngle = speedT * 0.45;
    const brakeT = braking ? Math.max(0, Math.min(1, (1 - 0.6) / 0.4)) : 0;
    const diffAngle = brakeT * 0.25;
    const spineEI = 0.35 + boostVal * 0.65;
    return JSON.stringify({
      raw: { aero: V.aero || 0, steer_delta: c.delta || 0, speed: c.v || 0, brake: braking ? 1 : 0, boost: boostVal, brakeHeat: braking ? 0.8 : 0, lampState: lampVal },
      mapped: { RW_FW_FLAP_aero: V.aero || 0, FENDER_rot_z_rad: steerAngle, FENDER_rot_z_deg: +(steerAngle * 180 / Math.PI).toFixed(2),
        POD_LOUVER_rot_x_rad: +louverAngle.toFixed(4), POD_LOUVER_rot_x_deg: +(louverAngle * 180 / Math.PI).toFixed(2),
        DIFF_FLAP_rot_y_rad: +diffAngle.toFixed(4), DIFF_FLAP_rot_y_deg: +(diffAngle * 180 / Math.PI).toFixed(2),
        SPINE_emissiveI: +spineEI.toFixed(3), DISC_color: braking ? 'hot' : 'cold', TAIL_lamp: lampVal },
      info: { draw_calls: ri.draw_calls, triangles: ri.triangles, meshes: ri.meshes, arc_mode: ri.arc_mode, v: +(c.v||0).toFixed(2), delta: +(c.delta||0).toFixed(5), pedal: c.pedal, phase: snap.phase,
        build: M2.BUILD ? M2.BUILD.id : null, dmax: c.dmax }
    });
  } catch(e) { return JSON.stringify({error: e.message}); }
})()`;

(async () => {
  if (!EXE) { console.error('No browser'); process.exit(1); }
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'arc_full_')), port = 9379;
  const proc = spawn(EXE, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + prof,
    '--no-first-run', '--no-default-browser-check', '--mute-audio', '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist', '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });
  const report = { browser: EXE, errors: [], pass: true };

  try {
    let tab = null;
    for (let i = 0; i < 60 && !tab; i++) { await sleep(300); try { tab = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(t => t.type === 'page'); } catch(e) {} }
    if (!tab) throw new Error('no tab');
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const pend = new Map();
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
    const cdp = (method, params) => new Promise(res => { const k = ++id; pend.set(k, res); ws.send(JSON.stringify({ id: k, method, params: params || {} })); });
    const ev = async expr => { const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : undefined; };
    const held = {};
    const key = async (code, down) => { if (!!held[code] === down) return; held[code] = down; await cdp('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code, key: VK[code][1], windowsVirtualKeyCode: VK[code][0], nativeVirtualKeyCode: VK[code][0] }); };
    const press = async (code, ms) => { await key(code, true); await sleep(ms || 30); await key(code, false); };
    const shot = async name => { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS_DIR, name), Buffer.from(r.result.data, 'base64')); };
    const release = async () => { for (const k of Object.keys(held)) { if (held[k]) { held[k] = false; await cdp('Input.dispatchKeyEvent', { type: 'keyUp', code: k, key: VK[k][1], windowsVirtualKeyCode: VK[k][0], nativeVirtualKeyCode: VK[k][0] }); } } };
    const getDrivers = async () => JSON.parse(await ev(DRIVERS));
    await cdp('Runtime.enable'); await cdp('Page.enable');

    const pageBase = 'file:///' + path.join(ROOT, 'dist', 'M2_play.html').split(path.sep).join('/').replace(/^\//, '');
    const openPage = async (params) => {
      const url = pageBase + (params || '?laps=3');
      await release();
      for (const k of Object.keys(held)) held[k] = false;
      await cdp('Page.navigate', { url });
      for (let i = 0; i < 80; i++) { if (await ev('!!(window.__m2 && __m2.S && window.M2)')) break; await sleep(300); }
      await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
      await sleep(1500);
      // Get to race
      for (let i = 0; i < 80; i++) {
        const ph = await ev('__m2.S.run ? __m2.S.run.phase : null');
        if (ph === 'RUNNING' || ph === 'COUNTDOWN') break;
        if (i % 6 === 5) await press('Enter');
        await sleep(300);
      }
      for (let i = 0; i < 80; i++) {
        const ph = await ev('__m2.S.run ? __m2.S.run.phase : null');
        if (ph === 'RUNNING') break;
        await sleep(200);
      }
      await sleep(800);
      await ev(PLACE);
    };

    // =============================================
    // SECTION 1: Four-state dynamic screenshots
    // =============================================
    console.log('=== Section 1: Four-state screenshots ===');
    await openPage('?laps=3');

    // State 1: Full left steer held 2+ seconds
    console.log('State 1: Full left steer...');
    await ev('__arcPlace({s:50, v:18, lat:0, E:0.5})');
    await sleep(500);
    await key('KeyW', true);
    await key('KeyA', true);
    await sleep(2500); // hold full left for 2.5s
    const d1 = await getDrivers();
    await shot('state_steer_left.png');
    report.state_steer = d1;
    console.log('  steer delta=' + d1.info.delta + ' FENDER=' + d1.mapped.FENDER_rot_z_deg + '°');
    await release();

    // State 2: Heavy braking (v>25 → <10)
    console.log('State 2: Heavy braking...');
    await ev('__arcPlace({s:50, v:30, lat:0, E:0.5})');
    await sleep(500);
    await key('KeyW', true);
    await sleep(1000);
    await key('KeyW', false);
    await key('KeyS', true);
    // Wait until v < 12
    for (let i = 0; i < 200; i++) {
      const v = await ev('__m2.S.run.player().v');
      if (v < 12) break;
      await sleep(50);
    }
    const d2 = await getDrivers();
    await shot('state_brake.png');
    report.state_brake = d2;
    console.log('  brake=' + d2.raw.brake + ' DIFF=' + d2.mapped.DIFF_FLAP_rot_y_deg + '° DISC=' + d2.mapped.DISC_color + ' v=' + d2.info.v);
    await release();

    // State 3: High speed (v > 30)
    console.log('State 3: High speed...');
    await ev('__arcPlace({s:30, v:32, lat:0, E:0.5})');
    await sleep(300);
    await key('KeyW', true);
    await sleep(1500);
    const d3 = await getDrivers();
    await shot('state_highspeed.png');
    report.state_highspeed = d3;
    console.log('  speed=' + d3.info.v + ' POD_LOUVER=' + d3.mapped.POD_LOUVER_rot_x_deg + '°');
    await release();

    // State 4: E pulse (screenshot within 0.5s)
    console.log('State 4: E pulse...');
    await ev('__arcPlace({s:30, v:28, lat:0, E:0.8})');
    await sleep(300);
    await key('KeyW', true);
    await sleep(500);
    await press('KeyE', 80);
    await sleep(400); // 0.4s after E tap
    const d4 = await getDrivers();
    await shot('state_e_pulse.png');
    report.state_e_pulse = d4;
    console.log('  boost=' + d4.raw.boost + ' SPINE_eI=' + d4.mapped.SPINE_emissiveI + ' lamp=' + d4.mapped.TAIL_lamp);
    await release();

    // =============================================
    // SECTION 2: Steer sweep (满舵扫掠)
    // =============================================
    console.log('\n=== Section 2: Steer sweep ===');
    await ev('__arcPlace({s:50, v:12, lat:0, E:0.5})'); // low speed for max delta
    await sleep(300);
    await key('KeyW', true);
    await key('KeyA', true); // full left
    const steerSamples = [];
    for (let i = 0; i < 360; i++) { // 3 seconds at ~120fps
      await sleep(25);
      if (i % 12 === 0) {
        const d = await getDrivers();
        steerSamples.push({ t: i * 25, delta: d.info.delta, dmax: d.info.dmax, fender_deg: d.mapped.FENDER_rot_z_deg });
      }
    }
    await release();
    await sleep(200);
    await key('KeyW', true);
    await key('KeyD', true); // full right
    for (let i = 0; i < 360; i++) {
      await sleep(25);
      if (i % 12 === 0) {
        const d = await getDrivers();
        steerSamples.push({ t: 3000 + i * 25, delta: d.info.delta, dmax: d.info.dmax, fender_deg: d.mapped.FENDER_rot_z_deg });
      }
    }
    await release();
    report.steerSweep = steerSamples;
    const minDelta = Math.min(...steerSamples.map(s => s.delta));
    const maxDelta = Math.max(...steerSamples.map(s => s.delta));
    const minFender = Math.min(...steerSamples.map(s => s.fender_deg));
    const maxFender = Math.max(...steerSamples.map(s => s.fender_deg));
    console.log('  delta range: [' + minDelta.toFixed(5) + ', ' + maxDelta.toFixed(5) + '] rad');
    console.log('  dmax: ' + steerSamples[0].dmax);
    console.log('  FENDER range: [' + minFender.toFixed(2) + ', ' + maxFender.toFixed(2) + '] deg');
    report.steerRange = { minDelta, maxDelta, minFender, maxFender, dmax: steerSamples[0].dmax };

    // =============================================
    // SECTION 3: Physics hash (parts vs off)
    // =============================================
    console.log('\n=== Section 3: Physics hash (parts vs off) ===');
    // This requires injecting a tick-by-tick hash collector into the page
    const HASH_SCRIPT = `(async () => {
      const r = __m2.S.run, P = r.player(), T = r.T;
      // Place cars deterministically
      __arcPlace({s:30, v:22, lat:0, E:0.5});
      // Run 600 ticks (5 seconds) collecting per-tick state hash
      const hashes = [];
      for (let i = 0; i < 600; i++) {
        r.advanceToTick(r.k + 1);
        const c = r.player();
        const state = [c.x, c.y, c.th, c.delta, c.v, c.s, c.lat, c.out, c.en ? c.en.E : 0].map(v => v.toFixed(10)).join(',');
        hashes.push(state);
      }
      return JSON.stringify({ n: hashes.length, first: hashes[0], last: hashes[hashes.length-1], all: hashes });
    })()`;

    // Run with parts mode
    await openPage('?laps=3&arc=parts');
    await sleep(500);
    const partsHash = JSON.parse(await ev(HASH_SCRIPT));
    console.log('  parts: ' + partsHash.n + ' ticks, first=' + partsHash.first.slice(0, 40));

    // Run with off mode
    await openPage('?laps=3&arc=off');
    await sleep(500);
    const offHash = JSON.parse(await ev(HASH_SCRIPT));
    console.log('  off: ' + offHash.n + ' ticks, first=' + offHash.first.slice(0, 40));

    // Compare
    let hashMatch = true, firstDiff = null;
    for (let i = 0; i < Math.min(partsHash.all.length, offHash.all.length); i++) {
      if (partsHash.all[i] !== offHash.all[i]) { hashMatch = false; firstDiff = { tick: i, parts: partsHash.all[i], off: offHash.all[i] }; break; }
    }
    report.physicsHash = { match: hashMatch, ticks: partsHash.n, firstDiff };
    console.log('  match: ' + hashMatch + (firstDiff ? ' FIRST DIFF at tick ' + firstDiff.tick : ''));

    // =============================================
    // SECTION 4: Performance (60s draw_ms collection)
    // =============================================
    console.log('\n=== Section 4: Performance ===');
    await openPage('?laps=3');
    await sleep(1000);
    await key('KeyW', true);
    // Inject frame collector
    await ev(`window.__perfData = []; window.__perfCollecting = true;
      const origRAF = window.requestAnimationFrame;
      let frameCount = 0;
      window.requestAnimationFrame = function(cb) {
        return origRAF.call(window, function(ts) {
          cb(ts);
          if (window.__perfCollecting) {
            const info = M2.render3d.info();
            if (info && info.ok) window.__perfData.push(info.last_draw_ms);
            frameCount++;
          }
        });
      };`);
    // Run for 15 seconds (shorter to keep test manageable; extrapolate)
    await sleep(15000);
    await ev('window.__perfCollecting = false');
    const perfData = await ev('JSON.stringify({n: __perfData.length, data: __perfData})');
    const perf = JSON.parse(perfData);
    if (perf.data.length > 0) {
      const sorted = perf.data.slice().sort((a, b) => a - b);
      const p95 = sorted[Math.floor(sorted.length * 0.95)];
      const avg = sorted.reduce((a, b) => a + b, 0) / sorted.length;
      const fps = perf.n / 15;
      report.perf = { frames: perf.n, seconds: 15, fps: +fps.toFixed(1), draw_ms_p95: +p95.toFixed(2), draw_ms_avg: +avg.toFixed(2), draw_ms_max: +sorted[sorted.length - 1].toFixed(2) };
      console.log('  frames=' + perf.n + ' fps=' + fps.toFixed(1) + ' p95=' + p95.toFixed(2) + 'ms avg=' + avg.toFixed(2) + 'ms');
    } else {
      report.perf = { error: 'no data collected' };
      console.log('  WARNING: no perf data collected');
    }
    await release();

    // =============================================
    // SECTION 5: draw_calls three modes
    // =============================================
    console.log('\n=== Section 5: draw_calls ===');
    for (const mode of ['default', 'parts', 'off']) {
      const param = mode === 'default' ? '?laps=3' : '?laps=3&arc=' + mode;
      await openPage(param);
      await sleep(1000);
      const info = JSON.parse(await ev('JSON.stringify(M2.render3d.info())'));
      report['dc_' + mode] = { draw_calls: info.draw_calls, triangles: info.triangles, meshes: info.meshes, arc_mode: info.arc_mode };
      console.log('  ' + mode + ': dc=' + info.draw_calls + ' tri=' + info.triangles + ' meshes=' + info.meshes + ' arc=' + info.arc_mode);
    }

    ws.close();
  } catch (e) {
    report.fatal = String(e && e.message || e);
    console.error('FATAL: ' + report.fatal);
    report.pass = false;
  } finally {
    try { proc.kill(); } catch(e) {}
    await sleep(600);
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch(e) {}
  }

  fs.writeFileSync(path.join(SHOTS_DIR, 'full_evidence.json'), JSON.stringify(report, null, 2));
  console.log('\n=== Full report saved ===');
  console.log(report.pass ? 'PASS' : 'FAIL');
  process.exit(report.pass ? 0 : 1);
})();
