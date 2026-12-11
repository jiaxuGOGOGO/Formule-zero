'use strict';
/* T-004 B5-B7: Fixed-input 600-tick export + replay determinism check.
 * Input: straight full-throttle 3s (360 ticks) + steer right 1s (120 ticks) + brake 1s (120 ticks)
 * Usage: node qa/t004_export.cjs
 * Output: qa/t004_input.jsonl, qa/t004_state_run1.jsonl, qa/t004_state_run2.jsonl, qa/t004_diff.txt */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const H = M2.TIME.h_s;

const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));

function mkSpec() {
  let spec = Object.assign({}, Q, {
    parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist),
    ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42,
    wind_physics: false, fb13: false, q11_duel: true,
    q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full',
    q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
    track: 'loopGP', laps: 8, q18_flags: q18f
  });
  return M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
}

function setup() {
  const spec = mkSpec();
  const d = new Driver(spec), r = d.run, P = r.player();
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  // Place player on straight
  const sn = r.T.norm(15), p = r.T.poseAt(sn);
  Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: 0, latV: 0,
    passes: r.T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
  P.en.E = 0.50 * P.en.cap;
  return { r, P };
}

// Generate fixed input sequence: 600 ticks
// tick 0-359: full throttle (W key down)
// tick 360-479: steer right (ArrowRight down) + throttle released
// tick 480-599: brake (S key down) + steer released
function generateInputs() {
  const inputs = [];
  // tick 0: press W (throttle)
  inputs.push({ tick: 0, type: 'keydown', code: 'KeyW' });
  // tick 360: release W, press ArrowRight (steer)
  inputs.push({ tick: 360, type: 'keyup', code: 'KeyW' });
  inputs.push({ tick: 360, type: 'keydown', code: 'ArrowRight' });
  // tick 480: release ArrowRight, press S (brake)
  inputs.push({ tick: 480, type: 'keyup', code: 'ArrowRight' });
  inputs.push({ tick: 480, type: 'keydown', code: 'KeyS' });
  // tick 599: release S (end)
  inputs.push({ tick: 599, type: 'keyup', code: 'KeyS' });
  return inputs;
}

function captureState(r, tick) {
  const c = r.player();
  return {
    tick,
    x: c.x, y: c.y, th: c.th, delta: c.delta, v: c.v,
    s: c.s, lat: c.lat, out: c.out,
    wear: c.wear, beta: c.beta, slip: c.slip, mu: c.mu,
    aLat: c.aLat, aLon: c.aLon, gripUse: c.gripUse,
    ur: c.ur, deploy: c.deploy ? 1 : 0,
    pedal: c.ctrl ? c.ctrl.pedal : (c.pedal || 'coast'),
    ctrlR: c.ctrl ? c.ctrl.r : 0,
    enE: c.en ? c.en.E : 0,
    spin: c.spin || 0
  };
}

function runOnce(label) {
  const { r, P } = setup();
  const inputs = generateInputs();
  const inputByTick = {};
  for (const inp of inputs) {
    if (!inputByTick[inp.tick]) inputByTick[inp.tick] = [];
    inputByTick[inp.tick].push(inp);
  }

  const states = [];
  for (let i = 0; i < 600 && !r.end; i++) {
    if (inputByTick[i]) {
      for (const inp of inputByTick[i]) {
        r.handle({ kind: 'key', type: inp.type, code: inp.code, repeat: false, t_req: r.t });
      }
    }
    r.advanceToTick(r.k + 1);
    states.push(captureState(r, i));
  }
  return states;
}

console.log('T-004: generating fixed input...');
const inputs = generateInputs();
fs.writeFileSync(path.join(__dirname, 't004_input.jsonl'),
  inputs.map(i => JSON.stringify(i)).join('\n') + '\n');
console.log('T-004: input saved (' + inputs.length + ' events)');

console.log('T-004: run 1...');
const states1 = runOnce('run1');
fs.writeFileSync(path.join(__dirname, 't004_state_run1.jsonl'),
  states1.map(s => JSON.stringify(s)).join('\n') + '\n');
console.log('T-004: run 1 done (' + states1.length + ' ticks)');

console.log('T-004: run 2...');
const states2 = runOnce('run2');
fs.writeFileSync(path.join(__dirname, 't004_state_run2.jsonl'),
  states2.map(s => JSON.stringify(s)).join('\n') + '\n');
console.log('T-004: run 2 done (' + states2.length + ' ticks)');

// Compare
console.log('T-004: comparing...');
let diffs = 0;
const diffLines = [];
for (let i = 0; i < Math.min(states1.length, states2.length); i++) {
  const s1 = JSON.stringify(states1[i]);
  const s2 = JSON.stringify(states2[i]);
  if (s1 !== s2) {
    diffs++;
    diffLines.push('tick ' + i + ': DIFF');
    diffLines.push('  run1: ' + s1);
    diffLines.push('  run2: ' + s2);
    if (diffs >= 10) { diffLines.push('... (truncated)'); break; }
  }
}
if (diffs === 0) {
  diffLines.push('600 ticks compared: IDENTICAL');
}
const diffText = diffLines.join('\n') + '\n';
fs.writeFileSync(path.join(__dirname, 't004_diff.txt'), diffText);
console.log(diffText);

// Summary
const sha1 = crypto.createHash('sha256').update(states1.map(s => JSON.stringify(s)).join('\n')).digest('hex');
const sha2 = crypto.createHash('sha256').update(states2.map(s => JSON.stringify(s)).join('\n')).digest('hex');
console.log('T-004: run1 state sha256: ' + sha1);
console.log('T-004: run2 state sha256: ' + sha2);
console.log('T-004: match: ' + (sha1 === sha2 ? 'YES' : 'NO'));

// Print sample ticks
console.log('\nT-004: sample states (tick 0, 180, 360, 480, 599):');
for (const t of [0, 180, 360, 480, 599]) {
  if (t < states1.length) console.log('  tick ' + t + ': ' + JSON.stringify(states1[t]));
}
