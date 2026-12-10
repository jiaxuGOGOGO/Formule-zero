/* ARC 验收截图 + draw_calls/triangles 采集 — 三个模式: 默认 / ?arc=parts / ?arc=off
 * 输出: dist/shots/default_6cars.png, arc_parts.png, arc_off.png + JSON 报告
 * 用法: node qa/arc_shots.cjs [--browser=<exe>]
 * 退出码 0 = 全部截图成功; 1 = 失败 */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const ROOT = path.resolve(__dirname, '..');
const SHOTS_DIR = path.join(ROOT, 'dist', 'shots');
const EXE = [arg('browser'), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(p => fs.existsSync(p));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 固定机位: 比赛开始第 60 帧, 追踪镜头 (默认)
const WAIT_FRAME = 60;

// 场景放置: 6 车同屏, 固定位置
const PLACE = `window.__arcPlace = () => {
  const r = __m2.S.run, T = r.T, P = r.player(), N = T.gates.length;
  const put = (c, s, v, lat) => {
    const sn = T.norm(s), p = T.poseAt(sn);
    Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL * 2 + sn, lat: lat || 0, v, latV: 0, delta: 0, beta: 0, spin: 0, out: 0,
      passes: 2 * N + Math.max(1, T.gates.filter(g => g.s <= sn).length),
      x: p.x - Math.sin(p.th) * (lat || 0), y: p.y + Math.cos(p.th) * (lat || 0), th: p.th });
  };
  put(P, 80, 28, 0);
  const ai = r.cars.filter(c => !c.isPlayer);
  const offsets = [{ds:8, v:27.5, lat:1.2}, {ds:16, v:27, lat:-1.0}, {ds:-6, v:28.5, lat:0.8}, {ds:-14, v:26.5, lat:-0.6}, {ds:24, v:27, lat:0.3}];
  offsets.forEach((rv, i) => { if (ai[i]) put(ai[i], 80 + rv.ds, rv.v, rv.lat); });
  r.camEpoch += 1;
  return true;
};`;

const STATE = `(() => {
  const r = __m2.S.run;
  if (!r) return JSON.stringify({ phase: null, screen: __m2.S.screen });
  return JSON.stringify({ phase: r.phase, screen: __m2.S.screen, t: +r.t.toFixed(2), k: r.k, cars: r.cars.length });
})()`;

const INFO = `(() => {
  const ri = M2.render3d.info();
  return JSON.stringify({ ok: ri.ok, draw_calls: ri.draw_calls, triangles: ri.triangles, meshes: ri.meshes, quality: ri.quality, shadow_map: ri.shadow_map });
})()`;

const VK = { KeyW: [87, 'w'], KeyS: [83, 's'], Enter: [13, 'Enter'] };

const MODES = [
  { name: 'default_6cars', arc: null, file: 'default_6cars.png' },
  { name: 'arc_parts',     arc: 'parts', file: 'arc_parts.png' },
  { name: 'arc_off',        arc: 'off',   file: 'arc_off.png' }
];

(async () => {
  if (!EXE) { console.error('No browser found'); process.exit(1); }
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'arc_shots_')), port = 9377;
  const proc = spawn(EXE, [
    '--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + prof,
    '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
    '--window-size=1280,720', 'about:blank'
  ], { stdio: 'ignore' });

  const report = { browser: EXE, modes: {}, errors: [], pass: false };

  try {
    // Connect via CDP
    let tab = null;
    for (let i = 0; i < 60 && !tab; i++) {
      await sleep(300);
      try { tab = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(t => t.type === 'page'); } catch (e) { /* not ready */ }
    }
    if (!tab) throw new Error('no devtools tab');
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const pend = new Map();
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
      if (d.method === 'Runtime.exceptionThrown') report.errors.push(String(d.params.exceptionDetails.text + ' ' + (d.params.exceptionDetails.exception && d.params.exceptionDetails.exception.description || '')).slice(0, 400));
      if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') report.errors.push('console: ' + d.params.args.map(a => a.value || a.description).join(' ').slice(0, 300)); };
    const cdp = (method, params) => new Promise(res => { const k = ++id; pend.set(k, res); ws.send(JSON.stringify({ id: k, method, params: params || {} })); });
    const ev = async expr => { const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : undefined; };
    const key = async (code, down) => { await cdp('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code, key: VK[code][1], windowsVirtualKeyCode: VK[code][0], nativeVirtualKeyCode: VK[code][0] }); };
    const press = async (code, ms) => { await key(code, true); await sleep(ms || 30); await key(code, false); };
    const shot = async name => { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS_DIR, name), Buffer.from(r.result.data, 'base64')); return true; };
    const state = async () => JSON.parse(await ev(STATE));
    const getInfo = async () => JSON.parse(await ev(INFO));
    await cdp('Runtime.enable'); await cdp('Page.enable');

    for (const mode of MODES) {
      console.log('\n=== Mode: ' + mode.name + ' ===');
      const pageBase = 'file:///' + path.join(ROOT, 'dist', 'M2_play.html').split(path.sep).join('/').replace(/^\//, '');
      const url = mode.arc ? pageBase + '?laps=3&arc=' + mode.arc : pageBase + '?laps=3';
      console.log('URL: ' + url);

      // Navigate
      await cdp('Page.navigate', { url });
      for (let i = 0; i < 80; i++) { if (await ev('!!(window.__m2 && __m2.S && window.M2)')) break; await sleep(300); }
      await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
      await sleep(1500);

      // Get to race
      for (let i = 0; i < 80; i++) {
        const s = await state();
        if (s.phase === 'RUNNING' || s.phase === 'COUNTDOWN') break;
        if (i % 6 === 5) await press('Enter');
        await sleep(300);
      }

      // Wait for RUNNING
      for (let i = 0; i < 80; i++) {
        const s = await state();
        if (s.phase === 'RUNNING') break;
        await sleep(200);
      }

      // Place cars and wait for fixed frame
      await ev(PLACE);
      await ev('__arcPlace()');
      await sleep(500);

      // Let it run a bit for frame rendering
      await press('KeyW', 50);
      await sleep(1500);

      // Wait for specific frame count
      for (let i = 0; i < 120; i++) {
        const s = await state();
        if (s.k >= WAIT_FRAME) break;
        await sleep(100);
      }
      await sleep(500);

      // Collect render info BEFORE screenshot
      const info = await getInfo();
      console.log('draw_calls: ' + info.draw_calls);
      console.log('triangles: ' + info.triangles);
      console.log('meshes: ' + info.meshes);
      console.log('quality: ' + info.quality);
      console.log('shadow_map: ' + info.shadow_map);

      // Take screenshot
      await shot(mode.file);
      console.log('Screenshot saved: ' + mode.file);

      // Verify file exists and has non-trivial size
      const fpath = path.join(SHOTS_DIR, mode.file);
      const fstat = fs.statSync(fpath);
      console.log('File size: ' + fstat.size + ' bytes');

      report.modes[mode.name] = {
        file: mode.file,
        arc: mode.arc,
        draw_calls: info.draw_calls,
        triangles: info.triangles,
        meshes: info.meshes,
        quality: info.quality,
        shadow_map: info.shadow_map,
        file_size: fstat.size
      };
    }

    ws.close();

    // Validate results
    const def = report.modes.default_6cars;
    const parts = report.modes.arc_parts;
    const off = report.modes.arc_off;

    console.log('\n=== 验收分析 ===');
    console.log('默认模式:  draw_calls=' + def.draw_calls + '  triangles=' + def.triangles);
    console.log('parts模式: draw_calls=' + parts.draw_calls + '  triangles=' + parts.triangles);
    console.log('off模式:   draw_calls=' + off.draw_calls + '  triangles=' + off.triangles);

    // 增量分析
    const dcDelta = def.draw_calls - off.draw_calls;
    const triDelta = def.triangles - off.triangles;
    console.log('\n默认 vs off 增量: draw_calls +' + dcDelta + '  triangles +' + triDelta);
    console.log('预期: 8件 × 6车 = +48 draw calls (最少)');

    // Check: default should have MORE draw calls than off (ARC parts add calls)
    if (dcDelta < 24) {
      console.log('WARNING: draw_call 增量不足 (' + dcDelta + '), ARC 件可能未建出来');
    }

    // Check screenshots are different
    const defHash = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(SHOTS_DIR, 'default_6cars.png'))).digest('hex');
    const partsHash = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(SHOTS_DIR, 'arc_parts.png'))).digest('hex');
    const offHash = require('crypto').createHash('sha256').update(fs.readFileSync(path.join(SHOTS_DIR, 'arc_off.png'))).digest('hex');
    console.log('\nSHA-256 hashes:');
    console.log('  default:  ' + defHash.slice(0, 16));
    console.log('  parts:    ' + partsHash.slice(0, 16));
    console.log('  off:      ' + offHash.slice(0, 16));
    console.log('  default≠off: ' + (defHash !== offHash));
    console.log('  parts≠off:   ' + (partsHash !== offHash));
    console.log('  parts≠default: ' + (partsHash !== defHash));
    report.hashes = { default: defHash.slice(0, 16), parts: partsHash.slice(0, 16), off: offHash.slice(0, 16) };
    report.distinct = { default_vs_off: defHash !== offHash, parts_vs_off: partsHash !== offHash, parts_vs_default: partsHash !== defHash };

    report.pass = def.draw_calls > 0 && parts.draw_calls > 0 && off.draw_calls > 0 && report.errors.length === 0;

  } catch (e) {
    report.fatal = String(e && e.message || e);
    console.error('FATAL: ' + report.fatal);
  } finally {
    try { proc.kill(); } catch (e) { /* gone */ }
    await sleep(600);
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* locked */ }
  }

  fs.writeFileSync(path.join(SHOTS_DIR, 'arc_shots_report.json'), JSON.stringify(report, null, 2));
  // Also write a human-readable report.txt
  const lines = ['ARC 三模式 draw_calls / triangles 报告', ''];
  if (report.modes) {
    for (const [name, m] of Object.entries(report.modes)) {
      lines.push(name + ':  draw_calls=' + m.draw_calls + '  triangles=' + m.triangles + '  meshes=' + m.meshes + '  quality=' + m.quality);
    }
  }
  if (report.hashes) {
    lines.push('', 'SHA-256 (前16位):', '  default: ' + report.hashes.default, '  parts: ' + report.hashes.parts, '  off: ' + report.hashes.off);
  }
  if (report.distinct) {
    lines.push('', '截图差异:', '  default≠off: ' + report.distinct.default_vs_off, '  parts≠off: ' + report.distinct.parts_vs_off, '  parts≠default: ' + report.distinct.parts_vs_default);
  }
  lines.push('', report.pass ? 'PASS' : 'FAIL');
  fs.writeFileSync(path.join(SHOTS_DIR, 'report.txt'), lines.join('\n'));
  console.log('\n=== Reports saved to dist/shots/ ===');
  console.log(report.pass ? 'PASS' : 'FAIL');
  process.exit(report.pass ? 0 : 1);
})();
