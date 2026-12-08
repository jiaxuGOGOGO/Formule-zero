/* Q18 R12 — F10 self-replay check in Node on a complex edge-input sequence (default R12 spec, loopGP):
 * launch W, A / D holds, 0.08 s E taps (latch + cancel), S braking, Space / J (silenced), P (smart tyre) + P again (cancel),
 * two C toggles, Digit2. Records the run, replays it from the log and compares every trace sample + metadata.
 *   node qa/r12_f10.cjs [seconds=45] */
'use strict';
const fs = require('fs'), path = require('path');
const { Driver, M2 } = require('../tests/driver');
if (!M2.q12Strategy) require('../src/q12_strategy.js');
const SECS = +(process.argv[2] || 45), H = M2.TIME.h_s;
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(src)[1]);
let spec = Object.assign({}, Q, { parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 8, wind_physics: true, fb13: false, q11_duel: true,
  q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard', q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true,
  q18_r11: true, q18_r12: true, track: process.argv[3] || M2.Q18R12.defaultTrack, laps: M2.Q18R11.laps });
spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
const D = new Driver(spec), r = D.run, P = r.player();
let ms = 0; const seq = [];
const key = (down, code) => { D.key(ms, down ? 'down' : 'up', code); seq.push((down ? 'd' : 'u') + code.replace(/^Key|^Digit/, '')); };
const tick = () => { r.advanceToTick(r.k + 1); ms = r.t * 1000; };
while (r.phase !== 'RUNNING') tick();
const t0 = r.t;
// script: [time after lights out, down?, code]
const S = [[0.10, 1, 'KeyW'], [1.2, 1, 'KeyD'], [1.9, 0, 'KeyD'], [2.4, 1, 'KeyE'], [2.48, 0, 'KeyE'], [3.3, 1, 'KeyE'], [3.38, 0, 'KeyE'], [4.0, 1, 'Space'], [4.0, 0, 'Space'], [4.0, 1, 'Space'], [4.0, 0, 'Space'], [5.0, 1, 'KeyA'], [5.6, 0, 'KeyA'],
  [6.0, 1, 'KeyE'], [6.09, 0, 'KeyE'], [7.4, 0, 'KeyW'], [7.4, 1, 'KeyS'], [8.6, 0, 'KeyS'], [8.7, 1, 'KeyA'], [10.4, 0, 'KeyA'], [10.5, 1, 'KeyW'], [11.0, 1, 'KeyJ'], [11.05, 0, 'KeyJ'], [12.0, 1, 'KeyE'], [12.1, 0, 'KeyE'],
  [13.5, 1, 'KeyP'], [13.55, 0, 'KeyP'], [14.5, 1, 'KeyP'], [14.55, 0, 'KeyP'], [15.0, 1, 'KeyA'], [17.0, 0, 'KeyA'], [18.0, 0, 'KeyW'], [18.2, 1, 'KeyC'], [18.25, 0, 'KeyC'], [21.0, 1, 'KeyC'], [21.05, 0, 'KeyC'],
  [21.5, 1, 'KeyW'], [22.0, 1, 'KeyD'], [23.0, 0, 'KeyD'], [24.0, 1, 'KeyE'], [24.08, 0, 'KeyE'], [26.0, 0, 'KeyW'], [26.0, 1, 'KeyS'], [27.0, 0, 'KeyS'], [28.0, 1, 'KeyW'], [29.0, 1, 'Digit2'], [29.05, 0, 'Digit2'],
  [30.0, 1, 'KeyA'], [31.5, 0, 'KeyA'], [33.0, 1, 'KeyE'], [33.1, 0, 'KeyE'], [36.0, 0, 'KeyW'], [38.0, 1, 'KeyW'], [40.0, 1, 'KeyD'], [41.0, 0, 'KeyD'], [43.0, 0, 'KeyW']];
let i = 0, guard = 0; const phases = {};
while (r.t - t0 < SECS && !r.end && guard++ < (SECS + 20) / H) { phases[r.phase] = (phases[r.phase] || 0) + 1; while (i < S.length && r.t - t0 >= S[i][0]) { key(!!S[i][1], S[i][2]); i++; } tick(); }
const rec = M2.replay.runRecord(r), v = M2.replay.verify(M2.replay.sessionLog([rec], { session_id: 'r12_f10', session_events: [], env: {} }));
const run0 = v.runs && v.runs[0] ? v.runs[0] : {}, cmp = run0.cmp || {}, ev = r.log.events, n = t => ev.filter(e => e.type === t).length;
const out = { build: M2.BUILD ? M2.BUILD.id : null, track: r.T.id, hung: !(r.t - t0 >= SECS || r.end), phases, spec_r12: r.spec.q18_r12 === true, simS: +r.t.toFixed(2), pass: v.pass, overall: v.overall != null ? v.overall : run0.overall, traceMaxAbs: cmp.trace ? cmp.trace.max_abs : null,
  inputs: { n_log: rec.inputs.length, n_replay: cmp.inputs ? cmp.inputs.n_replay : null, mismatches: cmp.inputs ? cmp.inputs.mismatches : null },
  meta: v.meta ? { consistent: v.meta.consistent, n: (v.meta.mismatches || []).length, first: (v.meta.mismatches || []).slice(0, 3) } : (run0.meta ? { consistent: run0.meta.consistent, n: (run0.meta.mismatches || []).length, first: (run0.meta.mismatches || []).slice(0, 3) } : null),
  events: { pulse: n('q18r12_pulse'), denied: n('q18r12_pulse_denied'), mode: n('q18r11_mode'), pit_request: n('pit_request'), lockup: n('q18r11_lockup'), q16_ready: n('q16_ready'), q17_latch: n('q17_latch'), apex_open: n('q18r10_apex_open'), r7_press: n('q18r7_press') },
  decisions: rec.inputs.reduce((m, x) => { const k = x.decision + ':' + x.reason; m[k] = (m[k] || 0) + 1; return m; }, {}),
  recoveries: r.recoveries, heldSeq: seq.join(' '), vKeys: Object.keys(v), runKeys: Object.keys(run0) };
console.log(JSON.stringify(out, null, 1));
process.exitCode = out.pass === true && out.traceMaxAbs === 0 ? 0 : 1;
