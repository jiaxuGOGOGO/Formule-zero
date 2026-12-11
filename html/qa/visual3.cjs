/* Visual three-state screenshots — Z-mode / X-mode / E-pulse + HUD frame.
 * Fixed camera, fixed track point, 1920×1080.
 * Usage: node qa/visual3.cjs [--browser=<exe>]
 * Output: dist/shots/vis_z.png, vis_x.png, vis_e.png, vis_hud.png */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const ROOT = path.resolve(__dirname, '..');
const SHOTS = path.join(ROOT, 'dist', 'shots');
const EXE = [arg('browser'), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(p => fs.existsSync(p));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const VK = { KeyW: [87, 'w'], KeyS: [83, 's'], KeyA: [65, 'a'], KeyD: [68, 'd'], KeyE: [69, 'e'], Enter: [13, 'Enter'] };

const PLACE = `window.__vp = (sc) => {
  const r = __m2.S.run, T = r.T, P = r.player(), N = T.gates.length;
  const put = (c, s, v, lat) => { const sn = T.norm(s), p = T.poseAt(sn);
    Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL * 2 + sn, lat: lat || 0, v, latV: 0, delta: 0, beta: 0, spin: 0, out: 0,
      passes: 2 * N + Math.max(1, T.gates.filter(g => g.s <= sn).length),
      x: p.x - Math.sin(p.th) * (lat || 0), y: p.y + Math.cos(p.th) * (lat || 0), th: p.th }); };
  put(P, sc.s, sc.v, sc.lat || 0);
  if (sc.E != null && P.en) P.en.E = sc.E * P.en.cap;
  r.cars.filter(c => !c.isPlayer).forEach((c, i) => put(c, sc.s + 200 + 60 * i, 16, 0));
  r.camEpoch += 1; return true; };`;

(async () => {
  if (!EXE) { console.error('No browser'); process.exit(1); }
  fs.mkdirSync(SHOTS, { recursive: true });
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'vis3_')), port = 9380;
  const proc = spawn(EXE, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + prof,
    '--no-first-run', '--no-default-browser-check', '--mute-audio', '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist', '--window-size=1920,1080', 'about:blank'], { stdio: 'ignore' });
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
    const shot = async name => { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, name), Buffer.from(r.result.data, 'base64')); console.log('  saved ' + name); };
    const release = async () => { for (const k of Object.keys(held)) if (held[k]) await key(k, false); };
    await cdp('Runtime.enable'); await cdp('Page.enable');

    const pageUrl = 'file:///' + path.join(ROOT, 'dist', 'M2_play.html').split(path.sep).join('/').replace(/^\//, '') + '?laps=3';
    await cdp('Page.navigate', { url: pageUrl });
    for (let i = 0; i < 80; i++) { if (await ev('!!(window.__m2 && __m2.S && window.M2)')) break; await sleep(300); }
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await sleep(1500);
    for (let i = 0; i < 80; i++) { const ph = await ev('__m2.S.run ? __m2.S.run.phase : null'); if (ph === 'RUNNING' || ph === 'COUNTDOWN') break; if (i % 6 === 5) await press('Enter'); await sleep(300); }
    for (let i = 0; i < 80; i++) { const ph = await ev('__m2.S.run ? __m2.S.run.phase : null'); if (ph === 'RUNNING') break; await sleep(200); }
    await sleep(800);
    await ev(PLACE);

    // Frame 1: Z-mode (heavy braking — aero closed, flaps raised)
    console.log('Frame 1: Z-mode (heavy braking)...');
    await ev('__vp({s:150, v:28, lat:0, E:0.5})');
    await sleep(500);
    await key('KeyW', true); await sleep(800);
    await key('KeyW', false); await key('KeyS', true);
    await sleep(1500); // let brake settle
    await shot('vis_z.png');
    await release();

    // Frame 2: X-mode (high speed straight — aero open, flaps flat)
    console.log('Frame 2: X-mode (high speed straight)...');
    await ev('__vp({s:30, v:30, lat:0, E:0.5})');
    await sleep(500);
    await key('KeyW', true);
    await sleep(2000); // let aero open
    await shot('vis_x.png');
    await release();

    // Frame 3: E-pulse (boost active — SPINE lit, cyan tail)
    console.log('Frame 3: E-pulse...');
    await ev('__vp({s:30, v:25, lat:0, E:0.8})');
    await sleep(500);
    await key('KeyW', true);
    await sleep(500);
    await press('KeyE', 80);
    await sleep(600); // mid-pulse
    await shot('vis_e.png');
    await release();

    // Frame 4: HUD close-up (shows build.id, boost box, ARC tag)
    console.log('Frame 4: HUD...');
    await ev('__vp({s:50, v:20, lat:0, E:0.3})');
    await sleep(500);
    await key('KeyW', true);
    await sleep(1000);
    await shot('vis_hud.png');
    await release();

    ws.close();
    console.log('\nAll 4 frames saved to dist/shots/');
  } catch (e) {
    console.error('FATAL: ' + (e.message || e));
  } finally {
    try { proc.kill(); } catch(e) {}
    await sleep(600);
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch(e) {}
  }
})();
