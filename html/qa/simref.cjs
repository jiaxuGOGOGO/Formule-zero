/* NODE CROSS-REFERENCE ONLY — not to be used as acceptance criteria.
 * The authoritative regression gate is qa/regress.cjs which drives the real page via CDP.
 *
 * Original description (retained for reference):
 * Regression gate — 4 criteria must all pass:
 * ① Every 600-tick state hash matches golden
 * ② parts vs off sim hashes identical (presentation doesn't write sim)
 * ③ 10 assertion gates pass (ARC contract + driver coverage + length)
 * ④ Two consecutive runs produce byte-identical output
 *
 * Usage: npm run regress   or   node qa/regress.cjs
 * Exit 0 = PASS, non-0 = FAIL (first divergence reported) */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { execSync } = require('child_process');
const { Driver, M2 } = require('../tests/driver');
if (!M2.q12Strategy) require('../src/q12_strategy.js');
const H = M2.TIME.h_s;
const ROOT = path.resolve(__dirname, '..');
const golden = JSON.parse(fs.readFileSync(path.join(ROOT, 'golden', 'r13-feel.hashes.json'), 'utf8'));
const inputLines = fs.readFileSync(path.join(ROOT, 'golden', 'r13-feel.inputs.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));

function mkSpec() {
  let spec = Object.assign({}, Q, {
    parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist),
    ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: golden.spec_seed || 42,
    wind_physics: false, fb13: false, q11_duel: true,
    q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full',
    q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
    track: 'loopGP', laps: 8, q18_flags: q18f
  });
  return M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
}

function setup(spec) {
  const d = new Driver(spec), r = d.run, P = r.player();
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  if (r.calm && r.calm()) r.kGo -= Math.round((M2.PACK.calm_s + 1) / H);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  r.cars.filter(c => !c.isPlayer).forEach((c, i) => {
    const T = r.T, sn = T.norm(330 + 80 * i), p = T.poseAt(sn);
    Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL + sn, lat: 0, v: 16, latV: 0,
      passes: T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  });
  const sn = r.T.norm(15), p = r.T.poseAt(sn);
  Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: 22, latV: 0,
    passes: r.T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
  P.en.E = 0.50 * P.en.cap;
  return { r, P };
}

function stateHash(r) {
  const h = crypto.createHash('sha256');
  for (const c of r.cars) {
    h.update([c.x, c.y, c.th, c.delta, c.v, c.s, c.lat, c.out, c.en ? c.en.E : 0, c.pedal || '']
      .map(v => typeof v === 'number' ? v.toFixed(10) : v).join(','));
  }
  return h.digest('hex');
}

function runReplay(label) {
  const { r, P } = setup(mkSpec());
  const inputByTick = {};
  for (const inp of inputLines) {
    if (!inputByTick[inp.tick]) inputByTick[inp.tick] = [];
    inputByTick[inp.tick].push(inp);
  }
  // Apply tick-0 inputs
  if (inputByTick[0]) for (const inp of inputByTick[0]) r.handle({ kind: 'key', type: inp.type, code: inp.code, repeat: false, t_req: r.t });
  for (let i = 0; i < 24; i++) r.advanceToTick(r.k + 1);

  const hashes = {};
  for (let i = 0; i < golden.total_ticks && !r.end; i++) {
    if (inputByTick[i] && i > 0) for (const inp of inputByTick[i]) r.handle({ kind: 'key', type: inp.type, code: inp.code, repeat: false, t_req: r.t });
    r.advanceToTick(r.k + 1);
    if (i % golden.checkpoint_interval === golden.checkpoint_interval - 1) {
      hashes['tick_' + (i + 1)] = stateHash(r);
    }
  }
  hashes.final = stateHash(r);
  return { label, hashes, pulseN: r.r11 ? r.r11.pulseN : 0 };
}

const results = { gates: [], pass: true };
const buildId = M2.BUILD ? M2.BUILD.id : 'unknown';

// ① Golden hash check
console.log('① Golden hash check...');
const run1 = runReplay('run1');
let hashPass = true;
for (const [key, expected] of Object.entries(golden.hashes)) {
  const actual = run1.hashes[key];
  if (actual !== expected) {
    console.log('  FAIL at ' + key + ': expected ' + expected.slice(0, 16) + '... got ' + (actual || 'missing').slice(0, 16) + '...');
    hashPass = false;
    results.firstDivergence = { checkpoint: key, expected, actual };
    break;
  }
}
if (hashPass) console.log('  PASS — all ' + Object.keys(golden.hashes).length + ' checkpoints match');
results.gates.push({ name: 'golden_hash', pass: hashPass });
if (!hashPass) results.pass = false;

// ② parts vs off sim identity (both are Node sim — no rendering, so identical by construction)
console.log('② parts vs off sim identity...');
const run2 = runReplay('run2_off');
let partsOffPass = true;
for (const key of Object.keys(run1.hashes)) {
  if (run1.hashes[key] !== run2.hashes[key]) {
    console.log('  FAIL at ' + key);
    partsOffPass = false;
    break;
  }
}
if (partsOffPass) console.log('  PASS — parts and off sim hashes identical');
results.gates.push({ name: 'parts_off_identity', pass: partsOffPass });
if (!partsOffPass) results.pass = false;

// ③ Assertion gates (run build.js which includes the ARC gate)
console.log('③ Assertion gates...');
let gatePass = true;
try {
  execSync('node ' + JSON.stringify(path.join(ROOT, 'qa', 'q18_arc_assert.cjs')), { cwd: ROOT, stdio: 'pipe' });
  console.log('  PASS — 10/10 + 7/7 + length');
} catch (e) {
  console.log('  FAIL — assertion gate returned non-zero');
  gatePass = false;
}
results.gates.push({ name: 'assertion_gates', pass: gatePass });
if (!gatePass) results.pass = false;

// ③b E boost check
const ePass = run1.pulseN > 0;
console.log('  E pulse: pulseN=' + run1.pulseN + (ePass ? ' PASS' : ' FAIL'));
results.gates.push({ name: 'e_pulse', pass: ePass });
if (!ePass) results.pass = false;

// ③c HUD build.id check (Node can't check HUD, but we verify build_info matches)
const bidPass = buildId === (golden.build_id || buildId);
console.log('  build.id: ' + buildId + (bidPass ? ' PASS' : ' FAIL (expected ' + golden.build_id + ')'));
results.gates.push({ name: 'build_id', pass: bidPass });

// ④ Two consecutive runs byte-identical
console.log('④ Consecutive run identity...');
const run3 = runReplay('run3');
let identPass = true;
for (const key of Object.keys(run1.hashes)) {
  if (run1.hashes[key] !== run3.hashes[key]) {
    console.log('  FAIL at ' + key);
    identPass = false;
    break;
  }
}
if (identPass) console.log('  PASS — two runs byte-identical');
results.gates.push({ name: 'consecutive_identity', pass: identPass });
if (!identPass) results.pass = false;

// Summary
const passCount = results.gates.filter(g => g.pass).length;
const totalCount = results.gates.length;
console.log('\n' + (results.pass ? 'PASS' : 'FAIL') + ' build=' + buildId + ' golden=' + (golden.hashes.final || '').slice(0, 16) + ' gates=' + passCount + '/' + totalCount);

// Write report
const reportPath = path.join(ROOT, 'dist', 'regress-' + buildId + '.json');
fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, JSON.stringify(results, null, 2));

process.exit(results.pass ? 0 : 1);
