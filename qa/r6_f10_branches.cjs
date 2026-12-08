/* Q18 R6 · F10 defense branch comparison (Node, scripted). Usage: node qa/r6_f10_branches.cjs <out_dir> [--quick]
 *
 * Natural races only: no placed cars, no clock edits, no hand-opened windows. A scripted player presses in some
 * defense windows and deliberately leaves others alone, the race is exported as a normal F10 log, and
 * M2.replay.defenseBranches() is then run on every real defense window in that log.
 *
 * Checked: the replayed prefix equals the log at the fork tick (max abs 0); the branch that repeats the logged key
 * reproduces the logged trace exactly until the player's next logged action; "no press" really sends no input.
 * Not checked, and not claimed: that a human can read these differences on screen. */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const assert = require('assert/strict');
const { Driver, M2 } = require('../tests/driver');
const plan = require('./q17/plan.json');
const H = M2.TIME.h_s;
const QUICK = process.argv.includes('--quick');
const outDir = path.resolve(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '.');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const keyOf = side => (side === 'left' ? 'KeyA' : 'KeyD');

function race(mode, driver, seed, seconds) {
  const spec = Object.assign({}, plan.baseSpec, { driver, seed, q12_route: 'SH', parts: Object.assign({}, plan.baseSpec.parts, { tyre: 'T1' }),
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: mode });
  const d = new Driver(spec), r = d.run, seen = {}; let nDef = 0;
  const tap = code => { const rec = r.handle({ kind: 'key', type: 'keydown', code, repeat: false, t_req: r.t }); r.handle({ kind: 'key', type: 'keyup', code, repeat: false, t_req: r.t }); return rec; };
  for (let i = 0; i < Math.round(seconds / H); i++) {
    r.advanceToTick(r.k + 1);
    if (r.phase !== 'RUNNING' || r.calm()) continue;
    const w = r.q11.window;
    if (w && w.kind === 'defend') {
      if (seen[w.id] || r.t - w.openT < 0.25 - 1e-9) continue;
      seen[w.id] = true; nDef++;
      if (nDef % 2 === 0) continue;                       // every second defense window is deliberately left alone
      const opts = M2.Q18R5.snapshot(r).candidates.options.filter(x => x.selectable);
      if (opts.length) tap(keyOf(opts[0].trackSide));
      continue;
    }
    if (r.k % 6 !== 0) continue;
    const snap = M2.Q18R5.snapshot(r);
    if (snap.situation.canActNow && snap.candidates.options.length) tap(keyOf(snap.candidates.options[0].trackSide));
  }
  r.handle({ kind: 'ui', action: 'to_garage', seq: 999 });
  const rec = M2.replay.runRecord(r, { views: [], binds: {}, frames: {} });
  return M2.replay.sessionLog([rec], { session_id: 'r6_f10_' + mode + '_' + driver + '_s' + seed, session_events: [], env: { node: process.version },
    note_test: 'Q18 R6 natural race, Node scripted player (not a human). Used for the F10 defense branch comparison.' });
}

const secs = QUICK ? 90 : 150, tries = QUICK ? [['D2', 8], ['D3', 8], ['D2', 29]] : [['D2', 8], ['D3', 8], ['D2', 29], ['D3', 37], ['D4', 37], ['D2', 3]];
const report = { suite: 'Q18 R6 F10 defense branch comparison', build: M2.BUILD ? M2.BUILD.id : null, node: process.version, quick: QUICK, mode: 'p2a', simSecondsPerRace: secs,
  disclaimer: 'Scripted Node races, natural (no placed cars). Branches after the fork do not replay the player\'s later logged keys. No human was involved.',
  races: [], pass: false, failures: [] };
let pressedWindows = 0, unpressedWindows = 0, differing = 0;
for (const [driver, seed] of tries) {
  const log = race('p2a', driver, seed, secs), rr = log.runs[0], v = M2.replay.verify(log);
  const wins = M2.replay.defenseWindows(rr), row = { driver, seed, strictReplayPass: v.pass, traceMaxAbs: v.runs[0].cmp ? v.runs[0].cmp.trace.max_abs : null, defenseWindows: wins.length, windows: [] };
  if (!v.pass) report.failures.push(driver + '/s' + seed + ': strict replay failed');
  for (const w of wins) {
    const B = M2.replay.defenseBranches(rr, w.windowId);
    if (!B.supported) { report.failures.push(driver + '/s' + seed + ' #' + w.windowId + ': ' + B.reason); continue; }
    try {
      assert.equal(B.prefixMaxAbs, 0, 'prefix must equal the log at the fork tick');
      const none = B.branches.find(b => b.id === 'none');
      assert(none && !none.error, 'no-press branch missing: ' + JSON.stringify(none));
      assert.equal(none.decision, 'no_input');
      for (const b of B.branches) if (b.id !== 'none' && !b.error) assert.equal(b.decision, 'accepted', 'offered side must be accepted: ' + JSON.stringify([b.id, b.decision, b.reason]));
      const logged = B.branches.find(b => b.isLogged);
      assert(logged && logged.reproducesLog && logged.reproducesLog.exact, 'the branch that repeats the log must reproduce it exactly: ' + JSON.stringify(logged && logged.reproducesLog));
    } catch (e) { report.failures.push(driver + '/s' + seed + ' #' + w.windowId + ': ' + e.message); }
    if (B.loggedSide) pressedWindows++; else unpressedWindows++;
    const ok = B.branches.filter(b => !b.error), sig = b => [b.title, b.rivalAheadAtEnd, b.rival.maxAbsLatDeltaM, b.rival.brakeS, b.rival.liftS, b.endGapM].join('|');
    if (new Set(ok.map(sig)).size > 1) differing++;
    row.windows.push(B);
  }
  if (wins.length) {
    const gz = zlib.gzipSync(Buffer.from(JSON.stringify(log) + '\n'), { level: 6 }), name = 'Q18_R6_F10_natural_p2a_' + driver + '_s' + seed + '.json.gz';
    fs.writeFileSync(path.join(outDir, name), gz); row.f10 = { name, sha256: sha(gz), bytes: gz.length };
  }
  report.races.push(row);
  if (pressedWindows >= 1 && unpressedWindows >= 1 && QUICK) break;
}
report.totals = { defenseWindows: pressedWindows + unpressedWindows, pressedInLog: pressedWindows, notPressedInLog: unpressedWindows, windowsWhereBranchesDiffer: differing };
if (!pressedWindows) report.failures.push('no natural defense window with a logged press was found');
if (!unpressedWindows) report.failures.push('no natural defense window without a press was found');
report.pass = !report.failures.length;
fs.writeFileSync(path.join(outDir, 'r6_f10_branches.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ pass: report.pass, totals: report.totals, failures: report.failures, races: report.races.map(x => [x.driver, x.seed, x.defenseWindows, x.strictReplayPass]) }));
for (const x of report.races) for (const B of x.windows) console.log(JSON.stringify({ race: x.driver + '/s' + x.seed, window: B.windowId, target: B.targetId, forkT: B.forkT, forkBasis: B.forkBasis, loggedSide: B.loggedSide,
  rows: B.branches.map(b => b.error ? [b.id, b.error] : [b.id, b.label, b.title, 'ahead=' + b.rivalAheadAtEnd, 'gap=' + b.endGapM, 'lat=' + b.rival.maxAbsLatDeltaM, 'brk=' + b.rival.brakeS, 'lift=' + b.rival.liftS, 'fB=' + b.rival.forcedBrakeS, 'contactsP=' + b.contactsWithPlayer, b.reproducesLog ? 'repro=' + b.reproducesLog.exact + '/' + b.reproducesLog.ticksCompared : '']) }));
if (!report.pass) process.exitCode = 1;
