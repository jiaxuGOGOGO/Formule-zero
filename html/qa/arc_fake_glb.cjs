/* ARC 假 GLB 注入测试 — 构造节点名全错的 Group, 注入 attach(), 验证:
 *   ① 10 条 console.warn（每个 ARC 件一条 "ARC: missing XXX, keeping procedural"）
 *   ② 画面不崩（renderer.info.render.calls > 0）
 *   ③ 截图 dist/shots/fake_glb.png
 * 用法: node qa/arc_fake_glb.cjs [--browser=<exe>]
 * 退出码 0 = PASS; 1 = FAIL */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const ROOT = path.resolve(__dirname, '..');
const SHOTS_DIR = path.join(ROOT, 'dist', 'shots');
const EXE = [arg('browser'), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(p => fs.existsSync(p));
const sleep = ms => new Promise(r => setTimeout(r, ms));

const VK = { Enter: [13, 'Enter'], KeyW: [87, 'w'] };

// JS to inject a fake GLB group with ALL WRONG names, then call attach.
// We construct a mock car with .parts matching the ARC_PARTS names (all empty Groups),
// so attach() will try to match each GLB node by name and fail on all 10.
const INJECT_FAKE = `(() => {
  try {
    const THREE = window.THREE;
    if (!THREE) return 'no THREE';
    // Build a fake "GLB" group with 10 wrong-named children
    const fakeGltf = new THREE.Group();
    const wrongNames = ['WRONG_PART_A', 'BOGUS_WING', 'FAKE_FENDER', 'NOT_A_LOUVER',
      'MISSING_DIFF', 'BAD_SPINE', 'NO_DISC', 'BROKEN_TAIL', 'GARBAGE_NODE', 'JUNK_MESH'];
    for (const name of wrongNames) {
      const g = new THREE.Group();
      g.name = name;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.5, 0.5, 0.5),
        new THREE.MeshBasicMaterial({ color: 0xff00ff })
      );
      g.add(mesh);
      fakeGltf.add(g);
    }
    // Construct a mock car object with .parts containing a Group for each ARC part
    const ARC = M2.car3d.ARC_PARTS;
    if (!ARC) return 'no ARC_PARTS';
    const mockParts = {};
    for (const def of ARC) {
      const g = new THREE.Group();
      g.name = def.name;
      // Add a placeholder child (like the real procedural geometry)
      g.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial({ color: 0x888888 })));
      mockParts[def.name] = g;
    }
    const mockCar = { parts: mockParts };
    // Call attach — all 10 GLB names are wrong, so all 10 should warn and keep procedural
    M2.car3d.attach(mockCar, fakeGltf);
    return 'injected:' + ARC.length;
  } catch (e) {
    return 'error:' + (e.message || e);
  }
})()`;

(async () => {
  if (!EXE) { console.error('No browser found'); process.exit(1); }
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'arc_fakeglb_')), port = 9378;
  const proc = spawn(EXE, [
    '--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + prof,
    '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
    '--window-size=1280,720', 'about:blank'
  ], { stdio: 'ignore' });

  const report = { browser: EXE, warns: [], errors: [], pass: false };

  try {
    let tab = null;
    for (let i = 0; i < 60 && !tab; i++) {
      await sleep(300);
      try { tab = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find(t => t.type === 'page'); } catch (e) { /* not ready */ }
    }
    if (!tab) throw new Error('no devtools tab');
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const pend = new Map();
    ws.onmessage = m => {
      const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
      if (d.method === 'Runtime.exceptionThrown') report.errors.push(String(d.params.exceptionDetails.text + ' ' + (d.params.exceptionDetails.exception && d.params.exceptionDetails.exception.description || '')).slice(0, 400));
      // Capture ALL console.warn calls
      if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'warning') {
        const msg = d.params.args.map(a => a.value || a.description || '').join(' ').trim();
        report.warns.push(msg);
      }
      if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') {
        report.errors.push('console.error: ' + d.params.args.map(a => a.value || a.description).join(' ').slice(0, 300));
      }
    };
    const cdp = (method, params) => new Promise(res => { const k = ++id; pend.set(k, res); ws.send(JSON.stringify({ id: k, method, params: params || {} })); });
    const ev = async expr => { const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : undefined; };
    const key = async (code, down) => { await cdp('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code, key: VK[code][1], windowsVirtualKeyCode: VK[code][0], nativeVirtualKeyCode: VK[code][0] }); };
    const press = async (code, ms) => { await key(code, true); await sleep(ms || 30); await key(code, false); };
    const shot = async name => { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS_DIR, name), Buffer.from(r.result.data, 'base64')); return true; };
    await cdp('Runtime.enable'); await cdp('Page.enable');

    // Open default page
    const pageUrl = 'file:///' + path.join(ROOT, 'dist', 'M2_play.html').split(path.sep).join('/').replace(/^\//, '') + '?laps=3';
    await cdp('Page.navigate', { url: pageUrl });
    for (let i = 0; i < 80; i++) { if (await ev('!!(window.__m2 && __m2.S && window.M2)')) break; await sleep(300); }
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await sleep(1500);

    // Get to race
    for (let i = 0; i < 80; i++) {
      const s = JSON.parse(await ev('JSON.stringify({phase: __m2.S.run ? __m2.S.run.phase : null, screen: __m2.S.screen})'));
      if (s.phase === 'RUNNING' || s.phase === 'COUNTDOWN') break;
      if (i % 6 === 5) await press('Enter');
      await sleep(300);
    }
    for (let i = 0; i < 80; i++) {
      const s = JSON.parse(await ev('JSON.stringify({phase: __m2.S.run ? __m2.S.run.phase : null})'));
      if (s.phase === 'RUNNING') break;
      await sleep(200);
    }
    await sleep(1000);

    // Clear any prior warns
    report.warns = [];

    // Inject fake GLB
    console.log('Injecting fake GLB with wrong node names...');
    const result = await ev(INJECT_FAKE);
    console.log('Inject result: ' + result);
    report.injectResult = result;

    // Wait for warns to arrive via CDP
    await sleep(1000);

    // Check renderer still works
    const info = JSON.parse(await ev('JSON.stringify(M2.render3d.info())'));
    report.afterInject = { draw_calls: info.draw_calls, triangles: info.triangles, ok: info.ok };
    console.log('After inject: draw_calls=' + info.draw_calls + '  triangles=' + info.triangles + '  ok=' + info.ok);

    // Take screenshot
    await shot('fake_glb.png');
    console.log('Screenshot saved: fake_glb.png');
    const fstat = fs.statSync(path.join(SHOTS_DIR, 'fake_glb.png'));
    report.screenshotSize = fstat.size;

    // Print warn messages
    console.log('\n=== Warn messages (' + report.warns.length + ') ===');
    const arcWarns = report.warns.filter(w => w.includes('ARC:'));
    for (const w of arcWarns) console.log('  ' + w);
    report.arcWarns = arcWarns;

    // Validate
    const warnCount = arcWarns.length;
    console.log('\nARC warn count: ' + warnCount + ' (expected 10)');
    console.log('Renderer alive: ' + info.ok + ' (draw_calls > 0: ' + (info.draw_calls > 0) + ')');
    console.log('No fatal errors: ' + (report.errors.length === 0));

    report.pass = warnCount === 10 && info.ok && info.draw_calls > 0;
    if (report.errors.length > 0) {
      console.log('\nErrors:');
      for (const e of report.errors) console.log('  ' + e);
      // Don't fail on non-fatal console errors that may come from other parts
      // Only fail if renderer is broken
      if (!info.ok) report.pass = false;
    }

    ws.close();
  } catch (e) {
    report.fatal = String(e && e.message || e);
    console.error('FATAL: ' + report.fatal);
  } finally {
    try { proc.kill(); } catch (e) { /* gone */ }
    await sleep(600);
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) { /* locked */ }
  }

  fs.writeFileSync(path.join(SHOTS_DIR, 'fake_glb_report.json'), JSON.stringify(report, null, 2));
  console.log('\n' + (report.pass ? 'PASS' : 'FAIL'));
  process.exit(report.pass ? 0 : 1);
})();
