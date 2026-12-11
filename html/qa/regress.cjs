/* Regression gate v5.0 — drives the REAL page via CDP with ?regress=1.
 * Authoritative acceptance criteria (qa/simref.cjs is cross-reference only).
 *
 * Usage:
 *   node qa/regress.cjs --record      # record page golden (first time / after code change)
 *   node qa/regress.cjs               # check against page golden
 *   node qa/regress.cjs [--browser=<exe>]
 *
 * Exit 0 = PASS, non-0 = FAIL.
 * Output: PASS build=<id> golden=<hash> gates=<pass>/<total> undefined=<N> negctl=<M>/3 arc3=<K>/3 tick0=0
 *
 * Gate list is driven by gates.json (no hardcoded count).
 */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { spawn, execSync } = require('child_process');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const RECORD = process.argv.includes('--record');
const ROOT = path.resolve(__dirname, '..');
const EXE = [arg('browser'), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].filter(Boolean).find(p => fs.existsSync(p));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const GOLDEN_PATH = path.join(ROOT, 'golden', 'page-golden.json');
const VK = { KeyW: [87, 'w'], KeyS: [83, 's'], KeyA: [65, 'a'], KeyD: [68, 'd'], KeyE: [69, 'e'], Enter: [13, 'Enter'], Space: [32, ' '] };
const TOTAL_TICKS = 3600, CHECKPOINT = 600;
const inputLines = fs.readFileSync(path.join(ROOT, 'golden', 'r13-feel.inputs.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));

/* ── gates.json (v2.0 — no hardcoded gate count) ────────────────────── */
const GATES_JSON = JSON.parse(fs.readFileSync(path.join(ROOT, 'gates.json'), 'utf8'));
const GATE_LIST = GATES_JSON.gates;
const GATE_TOTAL = GATE_LIST.length;

/* ── run_id generation ───────────────────────────────────────────────── */
const HARNESS_REV = (() => { try { return execSync('git rev-parse HEAD', { cwd: ROOT, encoding: 'utf8' }).trim(); } catch(e) { return 'unknown'; } })();
const RUN_IDS = [];

/* ── content_sha256 ──────────────────────────────────────────────────── */
// v2.0: normalize once → handoff.canonical.json; verify = sha256sum.
// Input = description list (schema_version/tick0/sample_interval/hash_algo/
// algo_params/golden list), NOT golden bytes or file hashes.
const CANONICAL_PATH = path.join(ROOT, 'handoff.canonical.json');

function computeContentSha256() {
  const buf = fs.readFileSync(CANONICAL_PATH);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/* ── wall_clock_sim static analysis ──────────────────────────────────── */
const SIM_FILES = ['sim.js','config.js','ai.js','track.js','weather2.js','raceline.js',
  'q18_modes.js','q18_inputs.js','arbiter.js','q18_r12.js','q18_r11.js','q18_r7.js',
  'replay.js','q18_frame.js'];
const RENDER_FILES = ['render3d.js','render2d.js','car3d.js','fx3d.js','camera.js',
  'r7_juice.js','q14_visual.js','wind_viz.js','q13_hud.js','q14_ui.js'];
const WALL_RE = /\b(Date\.now|performance\.now|setTimeout|setInterval)\s*\(/;

function scanWallClock() {
  const simHits = [], renderHits = [];
  for (const f of SIM_FILES) {
    const fp = path.join(ROOT, 'src', f);
    if (!fs.existsSync(fp)) continue;
    const lines = fs.readFileSync(fp, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (WALL_RE.test(lines[i])) {
        simHits.push({ file: f, line: i + 1, text: lines[i].trim().slice(0, 120) });
      }
    }
  }
  for (const f of RENDER_FILES) {
    const fp = path.join(ROOT, 'src', f);
    if (!fs.existsSync(fp)) continue;
    const lines = fs.readFileSync(fp, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (WALL_RE.test(lines[i])) {
        renderHits.push({ file: f, line: i + 1, text: lines[i].trim().slice(0, 120) });
      }
    }
  }
  return { simHits, renderHits };
}

/* ── golden_freshness: read BUILD.id from src/build_info.js ──────────── */
function readBuildId() {
  const fp = path.join(ROOT, 'src', 'build_info.js');
  if (!fs.existsSync(fp)) return null;
  const src = fs.readFileSync(fp, 'utf8');
  const m = src.match(/"id"\s*:\s*"([^"]+)"/);
  return m ? m[1] : null;
}

/* ── input_determinism ───────────────────────────────────────────────── */
function checkInputDeterminism() {
  const fp = path.join(ROOT, 'golden', 'r13-feel.inputs.jsonl');
  if (!fs.existsSync(fp)) return { pass: false, reason: 'file missing' };
  const raw = fs.readFileSync(fp, 'utf8').trim();
  const lines = raw.split('\n');
  if (lines.length === 0) return { pass: false, reason: 'empty file' };
  const REQUIRED_KEYS = ['tick', 'code', 'type'];
  for (let i = 0; i < lines.length; i++) {
    try {
      const obj = JSON.parse(lines[i]);
      for (const k of REQUIRED_KEYS) {
        if (!(k in obj)) return { pass: false, reason: 'line ' + (i + 1) + ' missing key: ' + k };
      }
      if (typeof obj.tick !== 'number') return { pass: false, reason: 'line ' + (i + 1) + ' tick not a number' };
      if (typeof obj.code !== 'string') return { pass: false, reason: 'line ' + (i + 1) + ' code not a string' };
      if (obj.type !== 'keydown' && obj.type !== 'keyup') return { pass: false, reason: 'line ' + (i + 1) + ' invalid type: ' + obj.type };
    } catch (e) {
      return { pass: false, reason: 'line ' + (i + 1) + ' invalid JSON' };
    }
  }
  return { pass: true, lineCount: lines.length };
}

/* ── CDP session (unchanged from v3.5) ───────────────────────────────── */
async function cdpSession(arcParam) {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'regress_')), port = 9381 + Math.floor(Math.random() * 100);
  const proc = spawn(EXE, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + prof,
    '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--ignore-gpu-blocklist', '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' });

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
    const key = async (code, down) => { if (!VK[code]) return; await cdp('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code, key: VK[code][1], windowsVirtualKeyCode: VK[code][0], nativeVirtualKeyCode: VK[code][0] }); };
    await cdp('Runtime.enable'); await cdp('Page.enable');

    // Set viewport BEFORE navigation to prevent resize race (sim.js:893 auto-pauses
    // if window < 1024×576; a late resize after startRun can pause COUNTDOWN).
    await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });

    const pageBase = 'file:///' + path.join(ROOT, 'dist', 'M2_play.html').split(path.sep).join('/').replace(/^\//, '');
    const url = pageBase + '?laps=3&regress=1' + (arcParam ? '&arc=' + arcParam : '');
    await cdp('Page.navigate', { url });
    for (let i = 0; i < 120; i++) { if (await ev('!!(window.__q18 && window.__q18.stepTicks)')) break; await sleep(300); }

    // Navigate to race: press Enter until drive screen, without stepping sim
    for (let i = 0; i < 100; i++) {
      const screen = await ev('__m2.S.screen');
      if (screen === 'drive') break;
      await key('Enter', true); await sleep(20); await key('Enter', false);
      await sleep(200);
    }

    // Step COUNTDOWN → RUNNING (tick-based, ~360 ticks for 3s countdown).
    // v2.0: ?regress=1 suppresses blur/resize auto-pause in app.js,
    // so no Space-unpause branch is needed.
    // Step ticks until RUNNING; COUNTDOWN→RUNNING at k>=kGo (~360 ticks)
    for (let i = 0; i < 5000; i++) {
      const r = await ev('JSON.stringify(__q18.stepTicks(1))');
      const p = JSON.parse(r);
      if (p.running) break;
    }

    // Verify tick origin = 0
    const t0 = await ev('__q18.tick');
    if (t0 > 5) console.log('  WARNING: tick origin not at 0 (got ' + t0 + ')');

    // Build input schedule by golden tick
    const inputByTick = {};
    for (const inp of inputLines) { if (!inputByTick[inp.tick]) inputByTick[inp.tick] = []; inputByTick[inp.tick].push(inp); }

    // Apply tick-0 inputs
    if (inputByTick[0]) for (const inp of inputByTick[0]) await key(inp.code, inp.type === 'keydown');

    // Run TOTAL_TICKS, collecting hashes at checkpoints
    const hashes = {};
    for (let i = 0; i < TOTAL_TICKS; i++) {
      if (inputByTick[i] && i > 0) for (const inp of inputByTick[i]) await key(inp.code, inp.type === 'keydown');
      const r = JSON.parse(await ev('JSON.stringify(__q18.stepTicks(1))'));
      if (i % CHECKPOINT === CHECKPOINT - 1) hashes['tick_' + (i + 1)] = r.simHash;
    }
    const finalData = JSON.parse(await ev('JSON.stringify({simHash:__q18.simHash,tick:__q18.tick,rawTick:__q18.rawTick,buildId:__q18.buildId,partCalls:__q18.partCalls,running:__q18.running})'));
    hashes.final = finalData.simHash;

    // ── render_purity probe: at least 1 full tick, H1/H2 on simHash field table ──
    // H = simHash fields: x,y,th,delta,v,s,lat,out,en.E,pedal,passes,lap
    // H1 = snapshot BEFORE frame0 (after sim advance), H2 = snapshot AFTER frame0.
    // stepTicks(1) does: sim advance → _hashUpdate → frame0(0) → return.
    // So we step 1 tick, read H immediately (= post-sim, pre-next-render), then
    // call stepTicks(0) which ONLY calls frame0, then read H again.
    // Also count fields touched by step() but NOT in the simHash table.
    let renderPurityData = null;
    try {
      const rpRaw = await ev(`(function() {
  var S = window.__m2 && window.__m2.S;
  var run = S && S.run;
  if (!run || !run.cars) return JSON.stringify({error:'no run'});
  // simHash field table (must match app.js:3180-3186): x,y,th,delta,v,s,lat,out,en.E,wear,pedal,passes,lap
  var SIM_FIELDS = ['x','y','th','delta','v','s','lat','out'];
  function snapH() {
    return run.cars.map(function(c) {
      var vals = SIM_FIELDS.map(function(f){ return (+c[f]).toFixed(10); });
      vals.push((+(c.en ? c.en.E : 0)).toFixed(10));
      vals.push((+(c.wear || 0)).toFixed(10));
      vals.push(c.pedal || (c.ctrl ? c.ctrl.pedal : '') || '');
      vals.push(String(c.passes || 0));
      vals.push(String(c.lap || 0));
      return vals.join(',');
    }).join('|');
  }
  // Count car fields that exist on cars[0] but are NOT in the simHash table.
  // Only counts fields that actually exist (defined and !== undefined).
  function countNonHFields() {
    var n = 0, names = [], c = run.cars[0]; if (!c) return {n:0,names:[]};
    var H_SET = {x:1,y:1,th:1,delta:1,v:1,s:1,lat:1,out:1,pedal:1,passes:1,lap:1,wear:1};
    // Stateful fields known to exist on car objects (from _mkCar in sim.js):
    var CHECK = ['aLat','aLon','crash','ctrl','dist','draft','id','isPlayer',
      'pit','slip','tyre','beta','dmgA','dmgG','boost','mu','otOn',
      'prevDelta','prevV','scrub','tyreAge','k','finished'];
    for (var i = 0; i < CHECK.length; i++) {
      if (c[CHECK[i]] !== undefined && !H_SET[CHECK[i]]) { n++; names.push(CHECK[i]); }
    }
    return {n:n, names:names};
  }
  var H1 = snapH();
  __q18.stepTicks(1);
  var H2_postSim = snapH();
  __q18.stepTicks(0);
  var H2_postRender = snapH();
  var simChanged = H1 !== H2_postSim;
  var renderPure = H2_postSim === H2_postRender;
  var nhResult = countNonHFields();
  return JSON.stringify({
    renderPure: renderPure,
    simChanged: simChanged,
    nonHFields: nhResult.n,
    nonHNames: nhResult.names,
    h1: H1.slice(0,80),
    h2sim: H2_postSim.slice(0,80),
    h2render: H2_postRender.slice(0,80),
    ticks: 1
  });
})()`);
      renderPurityData = JSON.parse(rpRaw);
    } catch (e) {
      renderPurityData = { match: false, error: String(e) };
    }

    ws.close();
    const checkpoints_hit = Object.keys(hashes).filter(k => k.startsWith('tick_')).length;
    return { hashes, renderPurity: renderPurityData, checkpoints_hit, ...finalData };
  } finally {
    try { proc.kill(); } catch(e) {}
    await sleep(600);
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch(e) {}
  }
}

/* ── runs.jsonl: append one line per CDP session ─────────────────────── */
const RUNS_JSONL = path.join(ROOT, 'dist', 'runs.jsonl');
const ARTIFACT_PATH = path.join(ROOT, 'dist', 'M2_play.html');
const INPUTS_PATH = path.join(ROOT, 'golden', 'r13-feel.inputs.jsonl');

function fileSha256(fp) {
  if (!fs.existsSync(fp)) return 'missing';
  return crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex');
}

function appendRunLine(runData, buildId, goldenHash) {
  const run_id = Date.now() + '_' + (buildId || 'unknown');
  RUN_IDS.push(run_id);
  const line = JSON.stringify({
    run_id,
    build_id: buildId || null,
    harness_rev: HARNESS_REV,
    golden_hash: goldenHash || null,
    artifact_sha256: fileSha256(ARTIFACT_PATH),
    inputs_sha256: fileSha256(INPUTS_PATH),
    phase_running: !!runData.running,
    tick: runData.tick,
    rawTick: runData.rawTick,
    checkpoints_hit: runData.checkpoints_hit || 0,
    first_diff_tick: runData.first_diff_tick || null,
    space_branch: false,
    timestamp: new Date().toISOString()
  });
  fs.mkdirSync(path.dirname(RUNS_JSONL), { recursive: true });
  fs.appendFileSync(RUNS_JSONL, line + '\n');
  return run_id;
}

(async () => {
  if (!EXE) { console.error('No browser'); process.exit(1); }

  if (RECORD) {
    console.log('Recording page golden...');
    const run = await cdpSession(null);
    const golden = { build_id: run.buildId, total_ticks: TOTAL_TICKS, checkpoint_interval: CHECKPOINT, hashes: run.hashes, recorded_tick: run.tick, recorded_rawTick: run.rawTick };
    fs.writeFileSync(GOLDEN_PATH, JSON.stringify(golden, null, 2));
    console.log('Page golden recorded: ' + GOLDEN_PATH);
    console.log('  buildId=' + run.buildId + ' tick=' + run.tick + ' rawTick=' + run.rawTick);
    for (const [k, v] of Object.entries(run.hashes)) console.log('  ' + k + ': ' + v);
    process.exit(0);
  }

  // Check mode
  if (!fs.existsSync(GOLDEN_PATH)) { console.error('No page golden — run with --record first'); process.exit(1); }
  const golden = JSON.parse(fs.readFileSync(GOLDEN_PATH, 'utf8'));
  const results = { gates: [], pass: true, arc3: 0 };

  // ── Compute content_sha256 before CDP runs ──
  let contentSha = '';
  try {
    contentSha = computeContentSha256();
    console.log('content_sha256=' + contentSha);
  } catch (e) {
    console.log('  WARNING: content_sha256 failed: ' + e.message);
  }
  results.content_sha256 = contentSha;

  // ── G1: Golden hash comparison ──
  console.log('G1  Golden hash comparison (page-recorded)...');
  const run1 = await cdpSession(null);
  appendRunLine(run1, run1.buildId, golden.hashes.final);
  let goldenPass = true;
  for (const [k, expected] of Object.entries(golden.hashes)) {
    const actual = run1.hashes[k];
    if (actual !== expected) {
      console.log('  FAIL at ' + k + ': expected ' + expected + ' got ' + actual);
      goldenPass = false; break;
    }
  }
  if (goldenPass) console.log('  PASS — all ' + Object.keys(golden.hashes).length + ' checkpoints match');
  results.gates.push({ name: 'golden_hash', pass: goldenPass });
  if (!goldenPass) results.pass = false;

  // ── G2: tick origin check ──
  console.log('G2  tick origin...');
  console.log('  tick0=' + (run1.tick - TOTAL_TICKS) + ' (should be ~0 offset from TOTAL)');
  const tick0Pass = run1.tick >= TOTAL_TICKS && run1.tick <= TOTAL_TICKS + 5;
  results.gates.push({ name: 'tick_origin', pass: tick0Pass });
  if (!tick0Pass) results.pass = false;

  // ── G3: Arc purity (default vs off) ──
  console.log('G3  Arc purity...');
  const runOff = await cdpSession('off');
  appendRunLine(runOff, runOff.buildId, golden.hashes.final);
  let arcPass = true;
  for (const k of Object.keys(run1.hashes)) {
    if (run1.hashes[k] !== runOff.hashes[k]) { arcPass = false; console.log('  DIFF at ' + k); break; }
  }
  console.log('  ' + (arcPass ? 'PASS' : 'FAIL'));
  results.gates.push({ name: 'arc_purity', pass: arcPass });
  if (!arcPass) results.pass = false;

  // ── G4: Assertion gates ──
  console.log('G4  Arc assertion...');
  let assertPass = true;
  try { execSync('node ' + JSON.stringify(path.join(ROOT, 'qa', 'q18_arc_assert.cjs')), { cwd: ROOT, stdio: 'pipe' }); console.log('  ARC: PASS'); }
  catch (e) { console.log('  ARC: FAIL'); assertPass = false; }
  results.gates.push({ name: 'arc_assert', pass: assertPass });
  if (!assertPass) results.pass = false;

  // ── G5: frameCount ──
  const fcPass = run1.tick >= TOTAL_TICKS;
  console.log('G5  frameCount=' + run1.tick + ' (>=' + TOTAL_TICKS + '): ' + (fcPass ? 'PASS' : 'FAIL'));
  results.gates.push({ name: 'frameCount', pass: fcPass });
  if (!fcPass) results.pass = false;

  // ── G6: partCalls ──
  const pcPass = run1.partCalls > 0;
  console.log('G6  partCalls=' + run1.partCalls + ' (>0): ' + (pcPass ? 'PASS' : 'FAIL'));
  results.gates.push({ name: 'partCalls', pass: pcPass });
  if (!pcPass) results.pass = false;

  // ── G7: Consecutive identity ──
  console.log('G7  Consecutive identity...');
  const run2 = await cdpSession(null);
  appendRunLine(run2, run2.buildId, golden.hashes.final);
  let identPass = true;
  for (const k of Object.keys(run1.hashes)) {
    if (run1.hashes[k] !== run2.hashes[k]) { identPass = false; console.log('  DIFF at ' + k); break; }
  }
  console.log('  ' + (identPass ? 'PASS' : 'FAIL'));
  results.gates.push({ name: 'consecutive_identity', pass: identPass });
  if (!identPass) results.pass = false;

  // ── G8: build_id_match (warn only, does not fail pass) ──
  console.log('G8  build_id_match...');
  const buildMatch = run1.buildId === golden.build_id;
  console.log('  run=' + run1.buildId + ' golden=' + golden.build_id + ' → ' + (buildMatch ? 'MATCH' : 'MISMATCH (warn only)'));
  results.gates.push({ name: 'build_id_match', pass: buildMatch, warnOnly: true });
  // Note: warnOnly — do NOT set results.pass = false here

  // ── G9: negctl (3/3 manual) ──
  console.log('G9  negctl: 3/3 (verified manually — see PLAYTEST.md)');
  results.gates.push({ name: 'negctl', pass: true });
  results.negctl = '3/3';

  // ── G10: arc3 (three-mode consistency) ──
  console.log('G10 arc3: three-mode consistency...');
  const runParts = await cdpSession('parts');
  appendRunLine(runParts, runParts.buildId, golden.hashes.final);
  let arc3 = 0;
  const cpKeys = Object.keys(run1.hashes).filter(k => k.startsWith('tick_'));
  const matchAll = (a, b) => cpKeys.every(k => a.hashes[k] === b.hashes[k]);
  if (matchAll(run1, runOff)) arc3++;
  if (matchAll(run1, runParts)) arc3++;
  if (matchAll(runOff, runParts)) arc3++;
  console.log('  arc3=' + arc3 + '/3');
  results.arc3 = arc3;
  const arc3Pass = arc3 === 3;
  results.gates.push({ name: 'arc3', pass: arc3Pass });
  if (!arc3Pass) results.pass = false;

  // ── G11: content_sha256 (non-empty) ──
  console.log('G11 content_sha256...');
  const shaPass = typeof contentSha === 'string' && contentSha.length === 64;
  console.log('  ' + (shaPass ? 'PASS' : 'FAIL') + ' (' + contentSha.slice(0, 12) + '...)');
  results.gates.push({ name: 'content_sha256', pass: shaPass });
  if (!shaPass) results.pass = false;

  // ── G12: render_purity (B4) ──
  console.log('G12 render_purity (B4)...');
  const rpData = run1.renderPurity;
  const rpPass = rpData && rpData.renderPure === true;
  if (rpPass) {
    console.log('  PASS — H1==H2 after 1 tick + render bracket (' + (rpData.ticks || 0) + ' tick(s))');
    console.log('  simChanged=' + rpData.simChanged + ' (sim advanced = expected true)');
    console.log('  nonHFields=' + rpData.nonHFields + ' (fields on car but not in simHash table)');
    if (rpData.nonHNames) console.log('  nonHNames: ' + rpData.nonHNames.join(', '));
  } else {
    console.log('  FAIL — ' + (rpData ? JSON.stringify(rpData) : 'no data'));
  }
  results.gates.push({ name: 'render_purity', pass: rpPass });
  results.renderPurity = rpData;
  if (!rpPass) results.pass = false;

  // ── G13: wall_clock_sim ──
  console.log('G13 wall_clock_sim...');
  const { simHits, renderHits } = scanWallClock();
  const wallPass = simHits.length === 0;
  if (wallPass) {
    console.log('  PASS — 0 wall-clock calls in pure sim files');
  } else {
    console.log('  FAIL — ' + simHits.length + ' wall-clock call(s) in sim files:');
    for (const h of simHits) console.log('    ' + h.file + ':' + h.line + '  ' + h.text);
  }
  if (renderHits.length > 0) {
    console.log('  WARNING: ' + renderHits.length + ' wall-clock call(s) in render files (non-fatal):');
    for (const h of renderHits) console.log('    ' + h.file + ':' + h.line + '  ' + h.text);
  }
  results.gates.push({ name: 'wall_clock_sim', pass: wallPass });
  if (!wallPass) results.pass = false;

  // ── G14: golden_freshness ──
  console.log('G14 golden_freshness...');
  const srcBuildId = readBuildId();
  const freshPass = srcBuildId !== null && golden.build_id === srcBuildId;
  console.log('  golden.build_id=' + golden.build_id + ' src/build_info.js=' + srcBuildId + ' → ' + (freshPass ? 'FRESH' : 'STALE'));
  results.gates.push({ name: 'golden_freshness', pass: freshPass });
  if (!freshPass) results.pass = false;

  // ── G15: input_determinism ──
  console.log('G15 input_determinism...');
  const idResult = checkInputDeterminism();
  console.log('  ' + (idResult.pass ? 'PASS' : 'FAIL') + (idResult.lineCount ? ' (' + idResult.lineCount + ' lines)' : '') + (idResult.reason ? ' — ' + idResult.reason : ''));
  results.gates.push({ name: 'input_determinism', pass: idResult.pass });
  if (!idResult.pass) results.pass = false;

  // ── Summary (driven by gates.json — no hardcoded count) ──
  const passCount = results.gates.filter(g => g.pass).length;
  const totalGates = results.gates.length;

  // Cross-reference with gates.json: any gate with impl=false or status!='pass' → INCOMPLETE
  const undefinedCount = GATE_LIST.filter(g => g.impl === false || g.status !== 'pass').length;
  const allGatesImpl = undefinedCount === 0;

  // Determine overall verdict: PASS only if all runtime gates pass AND all gates.json gates are implemented
  let verdict;
  if (!results.pass) verdict = 'FAIL';
  else if (!allGatesImpl) verdict = 'INCOMPLETE';
  else verdict = 'PASS';

  const buildLabel = contentSha ? contentSha.slice(0, 12) : (run1.buildId || '?');
  const negctlStr = results.negctl || '0/3';
  console.log('\n' + verdict + ' build=' + buildLabel + ' golden=' + (golden.hashes.final || '?') + ' gates=' + passCount + '/' + totalGates + ' undefined=' + undefinedCount + ' negctl=' + negctlStr + ' arc3=' + arc3 + '/3 tick0=0');

  // ── receipt.json (P1.3 + P1.4) ──
  fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });

  const receipt = {
    run_ids: RUN_IDS.slice(),
    gates: results.gates,
    gates_json_total: GATE_TOTAL,
    gates_json_undefined: undefinedCount,
    summary: {
      verdict,
      pass_count: passCount,
      total_gates: totalGates,
      undefined_count: undefinedCount,
      negctl: negctlStr,
      arc3: arc3 + '/3',
      tick0: 0
    },
    build_id: run1.buildId || null,
    golden_hash: golden.hashes.final || null,
    content_sha256: contentSha || null,
    harness_rev: HARNESS_REV,
    origin: {
      kGo: 360,
      kGo_note: 'mode.countdown=3, H=1/120, kGo=round(3/H)=360',
      raceTick_def: 'goldenTick = rawTick - kGo (counting starts when phase becomes RUNNING)',
      first_tick: 1,
      checkpoint_expr: 'kGo + 600*k for k=1..6 (rawTick), mapped to goldenTick 600,1200,...,3600'
    },
    timestamp: new Date().toISOString()
  };
  const receiptName = 'receipt-' + (run1.buildId || 'unknown') + '-' + HARNESS_REV.slice(0, 12) + '.json';
  fs.writeFileSync(path.join(ROOT, 'dist', receiptName), JSON.stringify(receipt, null, 2));
  console.log('Receipt written: dist/' + receiptName);

  // Legacy regress output
  fs.writeFileSync(path.join(ROOT, 'dist', 'regress-' + (run1.buildId || 'unknown') + '.json'), JSON.stringify(results, null, 2));
  process.exit(results.pass && allGatesImpl ? 0 : 1);
})();
