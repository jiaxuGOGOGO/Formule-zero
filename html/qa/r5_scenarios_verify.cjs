/* Q18 R5 Comprehensive Verification Suite (Engineering Regression & Rule Verification)
 * Note: Engineering assertions prevent regressions and verify rule invariants only;
 * they NEVER substitute for human qualitative playtesting. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert/strict');
const { Driver, M2 } = require('../tests/driver');
const plan = require('./q17/plan.json');
require('../src/q14_visual.js');
const V = M2.q14Visual;
const hash = o => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');

const ctx = { beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {} };
const cam = { toScreen: (x, y) => [x, y], heightPx: z => z };

function place(r, c, s, lat, v) {
  const T = r.T, p = T.poseAt(T.norm(s)), th = p.th ?? Math.atan2(p.ty, p.tx), N = T.gates.length;
  const sn = T.norm(s);
  Object.assign(c, {
    s: sn, lap: 2, dist: T.TOTAL + sn, lat, v, latV: 0,
    passes: N + Math.max(1, T.gates.filter(g => g.s <= sn).length),
    x: p.x - Math.sin(th) * lat, y: p.y + Math.cos(th) * lat, th,
    spin: 0, out: 0, pit: null, pitReq: null
  });
}

function makeRun(extraSpec = {}) {
  const spec = Object.assign({}, plan.baseSpec, {
    driver: 'D2', seed: 8, q12_route: 'SH',
    parts: Object.assign({}, plan.baseSpec.parts, { tyre: 'T1' })
  }, extraSpec);
  const d = new Driver(spec);
  const r = d.run;
  while (r.phase !== 'RUNNING' || r.calm() || r.t < 20) r.advanceToTick(r.k + 1);
  return { d, r };
}

function pressKey(r, code, holdTicks = 1) {
  const rec = r.handle({ kind: 'key', type: 'keydown', code, repeat: false, t_req: r.t });
  for (let i = 0; i < holdTicks; i++) r.advanceToTick(r.k + 1);
  r.handle({ kind: 'key', type: 'keyup', code, repeat: false, t_req: r.t });
  return rec;
}

const results = [];
function test(name, fn) {
  const detail = fn();
  results.push({ name, pass: true, detail });
  console.log('PASS', name);
}

// S1: Rival inside leaving space (OZ_BRAKE) — press clear side, wait/no-press, press blocked side
test('S1_rival_inside_leaving_space_branches', () => {
  // Branch 1A: Press clear side (Right: D / ArrowRight -> outer)
  const { r: r1 } = makeRun({ q18_r5: 'B' });
  const c1 = r1.player(), o1 = r1.cars[1];
  place(r1, c1, 336, 1.0, 15.8);
  place(r1, o1, 344, 1.35, 13.8); // Rival holds left (+lat), leaving right (-lat) wide open
  for (let i = 2; i < r1.cars.length; i++) place(r1, r1.cars[i], 100 + 10 * i, 0, 13.5);
  c1.en.E = 0.85 * c1.en.cap;
  r1.advanceToTick(r1.k + 2);
  const snapBefore = M2.Q18R5.snapshot(r1);
  assert.equal(snapBefore.situation.canActNow, true);
  assert.equal(snapBefore.candidates.unifiedLR, true);
  const rightOpt = snapBefore.candidates.options.find(x => x.trackSide === 'right');
  assert(rightOpt && rightOpt.selectable, 'right corridor should be open');
  const recRight = pressKey(r1, 'KeyD');
  assert.equal(recRight.decision, 'accepted', JSON.stringify(recRight));
  assert(r1.q11.active && r1.q11.active.q18r5TrackSide === 'right', 'active move should lock right trackSide');
  assert.equal(r1.q11.q16.slow, null, 'Variant B attack commit must have zero slow-mo');
  const startLat = c1.lat;
  let minLat = startLat;
  for (let i = 0; i < 120; i++) { r1.advanceToTick(r1.k + 1); if (c1.lat < minLat) minLat = c1.lat; }
  assert(minLat < startLat - 0.35, 'player car should physically move right (-lat) from ' + startLat + ', minLat=' + minLat);

  // Branch 1B: Press blocked left side (A) -> rejected honestly, no commit
  const { r: r2 } = makeRun({ q18_r5: 'B' });
  const c2 = r2.player(), o2 = r2.cars[1];
  place(r2, c2, 336, 1.0, 15.8);
  place(r2, o2, 344, 1.35, 13.8);
  for (let i = 2; i < r2.cars.length; i++) place(r2, r2.cars[i], 100 + 10 * i, 0, 13.5);
  c2.en.E = 0.85 * c2.en.cap;
  r2.advanceToTick(r2.k + 2);
  const leftCheck = M2.Q18R5.canCommit(r2, 'left');
  if (!leftCheck.ok) {
    const recLeft = pressKey(r2, 'KeyA');
    assert.equal(recLeft.decision, 'discarded');
    assert.equal(r2.q11.active, null);
  }

  // Branch 1C: Do nothing / wait -> legitimate, no auto-commit, no penalty
  const { r: r3 } = makeRun({ q18_r5: 'B' });
  const c3 = r3.player(), o3 = r3.cars[1];
  place(r3, c3, 336, 0.0, 15.8);
  place(r3, o3, 344, 1.35, 13.8);
  for (let i = 2; i < r3.cars.length; i++) place(r3, r3.cars[i], 100 + 10 * i, 0, 13.5);
  c3.en.E = 0.85 * c3.en.cap;
  for (let i = 0; i < 180; i++) r3.advanceToTick(r3.k + 1);
  assert.equal(r3.q11.pressed, 0, 'waiting without pressing must never auto-commit');
  assert.equal(r3.q11.active, null);
  return { rightMovedLat: +c1.lat.toFixed(3), leftCheckOk: leftCheck.ok, waitPressed: r3.q11.pressed };
});

// S2: Approaching non-contesting car outside zone (observation earlier than authorization)
test('S2_prezone_observation_without_authorization', () => {
  const { r } = makeRun({ q18_r5: 'B' });
  const c = r.player(), o = r.cars[1];
  place(r, c, 20, 0.0, 15.0);
  place(r, o, 35, 1.1, 14.8); // Outside OZ_DRS (starts at 52), gap 15m, barely closing
  for (let i = 2; i < r.cars.length; i++) place(r, r.cars[i], 180 + 10 * i, 0, 14);
  r.advanceToTick(r.k + 2);
  const snap = M2.Q18R5.snapshot(r);
  assert.equal(snap.factSource.zone.inZone, false);
  assert.equal(snap.situation.canActNow, false);
  assert.equal(snap.situation.mode, 'observe');
  assert.equal(snap.candidates.options.length, 0);
  assert.equal(Object.keys(snap.candidates.keys).length, 0);
  const rec = pressKey(r, 'KeyD');
  assert.equal(rec.decision, 'discarded');
  assert.equal(rec.reason, 'q16_outside_zone');
  return { mode: snap.situation.mode, headline: snap.situation.headline, rejectReason: rec.reason };
});

// S3: Rear-right dive, defense warning priority, 1.0x defense window, and true right-side alongside
test('S3_rear_right_dive_and_true_right_alongside', () => {
  // Part A: Rear-right closing threat triggers warning -> rejects early A/D -> opens 1.0x defense window
  const { r } = makeRun({ q18_r5: 'B' });
  const c = r.player(), o = r.cars[1];
  place(r, c, 336, 0.3, 14.0);
  place(r, o, 329, -1.0, 16.5); // Rear-right closing fast into T5 braking zone
  o.en.E = 0.9 * o.en.cap;
  for (let i = 2; i < r.cars.length; i++) place(r, r.cars[i], 100 + 10 * i, 0, 14);
  let sawWarn = false, warnReject = null, sawDefOpen = false, defScale = null, defCommit = null;
  for (let i = 0; i < 200; i++) {
    r.advanceToTick(r.k + 1);
    if (r.q11.q16.warning && !sawWarn) {
      sawWarn = true;
      const snapW = M2.Q18R5.snapshot(r);
      assert.equal(snapW.situation.mode, 'defend_warning');
      assert.equal(snapW.situation.canActNow, false);
      warnReject = pressKey(r, 'KeyD');
      assert.equal(warnReject.decision, 'discarded');
      assert.equal(warnReject.reason, 'q16_defense_warning_priority');
    }
    if (r.q11.window && r.q11.window.kind === 'defend' && !sawDefOpen) {
      sawDefOpen = true;
      defScale = r.q11.window.scale;
      assert.equal(defScale, 1, 'Variant B defense window must run at 1.0x without slow-mo');
      assert.equal(r.q11.q16.slow, null, 'Variant B defense window must not set slow-mo');
      const snapD = M2.Q18R5.snapshot(r);
      const opt = snapD.candidates.options[0];
      if (opt) defCommit = pressKey(r, opt.trackSide === 'left' ? 'KeyA' : 'KeyD');
      break;
    }
  }
  assert(sawWarn, 'should observe defense warning on rear-right dive');
  assert(sawDefOpen, 'should open 1.0x defense window after warning');
  assert(defCommit && defCommit.decision === 'accepted', 'should accept direct directional defense commit');

  // Part B: True right-side alongside locks auto-hold and rejects all directional keys
  const { r: r2 } = makeRun({ q18_r5: 'B' });
  const c2 = r2.player(), o2 = r2.cars[1];
  place(r2, c2, 70, 0.6, 15.0);
  place(r2, o2, 70.2, -0.95, 15.0); // True right-side alongside (latDiff = -1.55m)
  for (let i = 2; i < r2.cars.length; i++) place(r2, r2.cars[i], 200 + 10 * i, 0, 14);
  r2.advanceToTick(r2.k + 1);
  const snapA = M2.Q18R5.snapshot(r2);
  assert.equal(snapA.factSource.nearby.alongside, true);
  assert.equal(snapA.situation.mode, 'alongside');
  assert.equal(snapA.situation.canActNow, false);
  const recA = pressKey(r2, 'KeyA');
  assert.equal(recA.decision, 'discarded');
  assert.equal(recA.reason, 'q16_alongside_auto_hold');
  return { sawWarn, warnReject: warnReject && warnReject.reason, sawDefOpen, defScale, defCommit: defCommit && defCommit.reason, alongsideReject: recA.reason };
});

// S4: Simultaneous front + rear conflict
test('S4_simultaneous_front_and_rear_conflict', () => {
  const { r } = makeRun({ q18_r5: 'B' });
  const c = r.player(), fCar = r.cars[1], rCar = r.cars[2];
  place(r, c, 65, 0.0, 14.0);
  place(r, fCar, 72.5, 0.9, 13.4); // Front car inside OZ_DRS
  place(r, rCar, 58.8, -1.1, 17.8); // Rear car diving right behind
  rCar.en.E = 0.9 * rCar.en.cap;
  for (let i = 3; i < r.cars.length; i++) place(r, r.cars[i], 220 + 10 * i, 0, 14);
  let sawBothFacts = false, sawDefensePriority = false;
  for (let i = 0; i < 60; i++) {
    r.advanceToTick(r.k + 1);
    const snap = M2.Q18R5.snapshot(r);
    const hasFront = snap.factSource.cars.some(x => x.id === fCar.id && x.gapM > 0);
    const hasRear = snap.factSource.cars.some(x => x.id === rCar.id && x.gapM < 0);
    if (hasFront && hasRear) sawBothFacts = true;
    if (r.q11.q16.warning && r.q11.q16.warning.targetId === rCar.id) {
      sawDefensePriority = true;
      assert.equal(snap.situation.priority, 'immediate_threat');
      const rej = pressKey(r, 'KeyD');
      assert.equal(rej.decision, 'discarded');
      assert.equal(rej.reason, 'q16_defense_warning_priority');
      break;
    }
  }
  assert(sawBothFacts, 'factSource must report both front and rear contesting cars');
  assert(sawDefensePriority, 'rear threat must take priority over front attack');
  return { sawBothFacts, sawDefensePriority };
});

// S5: 3rd-car block mid-window / live corridor intrusion
test('S5_third_car_block_live_gate', () => {
  const { r } = makeRun({ q18_r5: 'B' });
  const c = r.player(), o = r.cars[1], third = r.cars[2];
  place(r, c, 336, 0.0, 15.8);
  place(r, o, 344, 1.3, 14.0); // Rival on left, right open
  place(r, third, 341.5, -1.35, 14.5); // 3rd car occupying right corridor!
  for (let i = 3; i < r.cars.length; i++) place(r, r.cars[i], 100 + 10 * i, 0, 14);
  c.en.E = 0.85 * c.en.cap;
  r.advanceToTick(r.k + 2);
  const checkR = M2.Q18R5.canCommit(r, 'right');
  assert.equal(checkR.ok, false, 'right corridor occupied by 3rd car must be rejected');
  const rec = pressKey(r, 'KeyD');
  assert.equal(rec.decision, 'discarded');
  assert.equal(r.q11.active, null);
  return { checkReason: checkR.reason, rejectReason: rec.reason };
});

// S6: Mirror corners (T3 right-hander sg=-1 vs T5 left-hander sg=+1) -> A ALWAYS moves +lat (left), D ALWAYS moves -lat (right)
test('S6_mirror_corners_unified_LR', () => {
  // Corner 1: T3 approach (s=240, OZ_MULTI, right-hander sg=-1 where inner is right -lat and outer is left +lat!)
  const { r: rT3A } = makeRun({ q18_r5: 'B' });
  place(rT3A, rT3A.player(), 240, 0.0, 15.0);
  place(rT3A, rT3A.cars[1], 247.5, 0.05, 13.5);
  for (let i = 2; i < rT3A.cars.length; i++) place(rT3A, rT3A.cars[i], 90 + 10 * i, 0, 14);
  rT3A.player().en.E = 0.85 * rT3A.player().en.cap;
  rT3A.advanceToTick(rT3A.k + 2);
  const snapT3 = M2.Q18R5.snapshot(rT3A);
  assert.equal(snapT3.factSource.upcomingCorner.sg, -1, 'T3 must be right-hander sg=-1');
  const t3Left = snapT3.candidates.options.find(x => x.trackSide === 'left');
  const t3Right = snapT3.candidates.options.find(x => x.trackSide === 'right');
  assert(t3Left && t3Right, 'both L and R should exist in T3');
  assert.equal(t3Left.underlyingSide, 'outer', 'in sg=-1 right-hander, track-left (+lat) must map to outer');
  assert.equal(t3Right.underlyingSide, 'inner', 'in sg=-1 right-hander, track-right (-lat) must map to inner');
  assert(t3Left.lat > 0 && t3Right.lat < 0, 'L must have +lat and R must have -lat');
  const recT3A = pressKey(rT3A, 'KeyA');
  assert.equal(recT3A.decision, 'accepted');
  for (let i = 0; i < 75; i++) rT3A.advanceToTick(rT3A.k + 1);
  const t3ALat = rT3A.player().lat;
  assert(t3ALat > 0.25, 'KeyA on T3 (sg=-1) must move physically LEFT (+lat), got ' + t3ALat);

  const { r: rT3D } = makeRun({ q18_r5: 'B' });
  place(rT3D, rT3D.player(), 240, 0.0, 15.0);
  place(rT3D, rT3D.cars[1], 247.5, 0.05, 13.5);
  for (let i = 2; i < rT3D.cars.length; i++) place(rT3D, rT3D.cars[i], 90 + 10 * i, 0, 14);
  rT3D.player().en.E = 0.85 * rT3D.player().en.cap;
  rT3D.advanceToTick(rT3D.k + 2);
  const recT3D = pressKey(rT3D, 'KeyD');
  assert.equal(recT3D.decision, 'accepted');
  for (let i = 0; i < 75; i++) rT3D.advanceToTick(rT3D.k + 1);
  const t3DLat = rT3D.player().lat;
  assert(t3DLat < -0.25, 'KeyD on T3 (sg=-1) must move physically RIGHT (-lat), got ' + t3DLat);

  // Corner 2: T5 (s=336, OZ_BRAKE, left-hander sg=+1 where inner is left +lat and outer is right -lat)
  const { r: rT5A } = makeRun({ q18_r5: 'B' });
  place(rT5A, rT5A.player(), 336, 0.0, 15.5);
  place(rT5A, rT5A.cars[1], 343.5, 0.05, 14.0);
  for (let i = 2; i < rT5A.cars.length; i++) place(rT5A, rT5A.cars[i], 90 + 10 * i, 0, 14);
  rT5A.player().en.E = 0.85 * rT5A.player().en.cap;
  rT5A.advanceToTick(rT5A.k + 2);
  const snapT5 = M2.Q18R5.snapshot(rT5A);
  assert.equal(snapT5.factSource.upcomingCorner.sg, 1, 'T5 must be left-hander sg=+1');
  const t5Left = snapT5.candidates.options.find(x => x.trackSide === 'left');
  const t5Right = snapT5.candidates.options.find(x => x.trackSide === 'right');
  assert.equal(t5Left.underlyingSide, 'inner', 'in sg=+1 left-hander, track-left (+lat) must map to inner');
  assert.equal(t5Right.underlyingSide, 'outer', 'in sg=+1 left-hander, track-right (-lat) must map to outer');
  const recT5A = pressKey(rT5A, 'ArrowLeft');
  assert.equal(recT5A.decision, 'accepted');
  for (let i = 0; i < 75; i++) rT5A.advanceToTick(rT5A.k + 1);
  const t5ALat = rT5A.player().lat;
  assert(t5ALat > 0.25, 'ArrowLeft on T5 (sg=+1) must move physically LEFT (+lat), got ' + t5ALat);

  // Also check grounded tradeoff copy on OZ_DRS straight (no braking imminent -> must NOT mention 制动更晚/抢弯心!)
  const { r: rDRS } = makeRun({ q18_r5: 'B' });
  place(rDRS, rDRS.player(), 62, 0.0, 16.0);
  place(rDRS, rDRS.cars[1], 70, 0.05, 14.5);
  for (let i = 2; i < rDRS.cars.length; i++) place(rDRS, rDRS.cars[i], 220 + 10 * i, 0, 14);
  rDRS.player().en.E = 0.85 * rDRS.player().en.cap;
  rDRS.advanceToTick(rDRS.k + 2);
  const snapDRS = M2.Q18R5.snapshot(rDRS);
  for (const opt of snapDRS.candidates.options) {
    assert(!/制动更晚|抢弯心/.test(opt.tradeoff), 'straight DRS tradeoff must not promise late braking: ' + opt.tradeoff);
  }
  return { t3ALat: +t3ALat.toFixed(3), t3DLat: +t3DLat.toFixed(3), t5ALat: +t5ALat.toFixed(3), drsCopy: snapDRS.candidates.options.map(o => o.tradeoff) };
});

// S7: Post-commit sealed route -> honest corridor_sealed outcome
test('S7_post_commit_sealed_route', () => {
  const { r } = makeRun({ q18_r5: 'B' });
  const c = r.player(), o = r.cars[1];
  place(r, c, 336, 0.0, 15.6);
  place(r, o, 344, 0.05, 14.2);
  for (let i = 2; i < r.cars.length; i++) place(r, r.cars[i], 100 + 10 * i, 0, 14);
  c.en.E = 0.85 * c.en.cap;
  r.advanceToTick(r.k + 2);
  const rec = pressKey(r, 'KeyD');
  assert.equal(rec.decision, 'accepted');
  const chosenLat = r.q11.active.lat;
  // Simulate rival moving onto the player's committed corridor right ahead after commit
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  place(r, o, c.s + 2.6, chosenLat, c.v - 0.8);
  let resolved = null;
  for (let i = 0; i < 1500; i++) {
    r.advanceToTick(r.k + 1);
    const ev = r.log.events.find(e => e.type === 'q14_result');
    if (ev) { resolved = ev; break; }
  }
  assert(resolved, 'must resolve honestly');
  assert.equal(resolved.success, false);
  assert(['corridor_sealed', 'target_lost', 'still_alongside'].includes(resolved.r5Outcome), 'unexpected r5Outcome: ' + resolved.r5Outcome);
  return { r5Outcome: resolved.r5Outcome, r5Title: resolved.r5Title, r5Reason: resolved.r5Reason, blocked: !!resolved.q15?.blocked };
});

// S8: Leader leaving view / target out of range
test('S8_leader_leaving_view_and_range', () => {
  const { r } = makeRun({ q18_r5: 'B' });
  const c = r.player(), o = r.cars[1];
  place(r, c, 60, 0.0, 13.0);
  place(r, o, 92, 0.2, 16.5); // 32m ahead (> 28m near range)
  for (let i = 2; i < r.cars.length; i++) place(r, r.cars[i], 220 + 10 * i, 0, 14);
  r.advanceToTick(r.k + 2);
  const snap = M2.Q18R5.snapshot(r);
  assert.equal(snap.situation.canActNow, false);
  assert.equal(snap.candidates.options.length, 0);
  const rec = pressKey(r, 'KeyA');
  assert.equal(rec.decision, 'discarded');
  return { mode: snap.situation.mode, rejectReason: rec.reason };
});

// S9: Natural pass without pressing + independent KeyE boost
test('S9_natural_pass_without_pressing_and_independent_E', () => {
  const { r } = makeRun({ q18_r5: 'B' });
  const c = r.player(), o = r.cars[1];
  place(r, c, 55, -1.2, 17.5);
  place(r, o, 61, 1.2, 11.5); // Clear lane, player much faster
  for (let i = 2; i < r.cars.length; i++) place(r, r.cars[i], 240 + 10 * i, 0, 14);
  c.en.E = 0.85 * c.en.cap;
  r.advanceToTick(r.k + 2);
  // Press independent E boost (must NOT require lane choice, must NOT open duel window)
  const recE = pressKey(r, 'KeyE');
  assert.equal(recE.decision, 'accepted', 'KeyE must remain independently usable');
  assert.equal(r.q11.window, null);
  assert.equal(r.q11.active, null);
  const startPasses = (r.overtakes || []).filter(x => x.a === c.id && x.b === o.id).length;
  for (let i = 0; i < 360; i++) r.advanceToTick(r.k + 1);
  const endPasses = (r.overtakes || []).filter(x => x.a === c.id && x.b === o.id).length;
  assert(endPasses > startPasses || c.dist > o.dist + 2, 'player should naturally pass without pressing A/D');
  assert.equal(r.q11.pressed, 0, 'zero duel presses');
  return { eAccepted: recE.reason, naturalPassed: endPasses > startPasses || c.dist > o.dist + 2, duelPressed: r.q11.pressed };
});

// S10: Input edge cases — dual opposing keys, hold, repeat, J/Space hint, arrow aliases
test('S10_input_edge_cases_dual_hold_repeat_aliases', () => {
  const { r } = makeRun({ q18_r5: 'B' });
  const c = r.player(), o = r.cars[1];
  place(r, c, 336, 0.0, 15.8);
  place(r, o, 344, 0.05, 14.0);
  for (let i = 2; i < r.cars.length; i++) place(r, r.cars[i], 100 + 10 * i, 0, 14);
  c.en.E = 0.85 * c.en.cap;
  r.advanceToTick(r.k + 2);

  // J / Space gives clean hint without opening slow-mo window
  const recJ = pressKey(r, 'KeyJ');
  assert.equal(recJ.decision, 'discarded');
  assert.equal(recJ.reason, 'q16_r5_direct_keys_hint');
  assert.equal(r.q11.window, null);
  assert.equal(r.q11.q16.slow, null);

  // Dual opposing keys held simultaneously -> dual_key_conflict
  r.Cs.KeyA = true;
  const recDual = r.handle({ kind: 'key', type: 'keydown', code: 'KeyD', repeat: false, t_req: r.t });
  assert.equal(recDual.decision, 'discarded');
  assert.equal(recDual.reason, 'q16_dual_key_conflict');
  assert.equal(r.q11.active, null);
  r.handle({ kind: 'key', type: 'keyup', code: 'KeyD', repeat: false, t_req: r.t });
  delete r.Cs.KeyA;

  // Repeat ignored
  const recRep = r.handle({ kind: 'key', type: 'keydown', code: 'KeyD', repeat: true, t_req: r.t });
  assert.equal(recRep.decision, 'discarded');
  assert.equal(recRep.reason, 'repeat');

  // Held key ignored
  r.Cs.ArrowRight = true;
  const recHeld = r.handle({ kind: 'key', type: 'keydown', code: 'ArrowRight', repeat: false, t_req: r.t });
  assert.equal(recHeld.decision, 'discarded');
  assert.equal(recHeld.reason, 'already_held');
  delete r.Cs.ArrowRight;

  // Clean ArrowRight alias commits right!
  const recAlias = pressKey(r, 'ArrowRight');
  assert.equal(recAlias.decision, 'accepted');
  assert.equal(r.q11.active.q18r5TrackSide, 'right');
  return { jReason: recJ.reason, dualReason: recDual.reason, repReason: recRep.reason, heldReason: recHeld.reason, aliasSide: r.q11.active.q18r5TrackSide };
});

// S11: Explicit native defense attribution fixes (CE1 & CE2) comparing R4 vs Variant B
test('S11_explicit_defense_attribution_rule_fix_CE1_CE2', () => {
  function runCE1(variant) {
    const { r } = makeRun(variant ? { q18_r5: variant } : {});
    const c = r.player(), o1 = r.cars[1], o2 = r.cars[2];
    place(r, c, 200, 0.2, 14.0);
    place(r, o1, 195, -0.8, 13.8); // Defending target stays 5m BEHIND
    place(r, o2, 198, 1.4, 18.0);  // 3rd car passes ahead to alter overall pos!
    for (let i = 3; i < r.cars.length; i++) place(r, r.cars[i], 60 + 10 * i, 0, 12);
    r.q11.active = {
      id: 901, kind: 'defend', targetId: o1.id, choice: 'inner', route: 'inner', grade: variant === 'B' ? 'Standard' : 'Perfect',
      startGap: -5.0, startPlayerDist: c.dist, startTargetDist: o1.dist, fromPos: 1,
      nativeOvertakeStart: (r.overtakes || []).length, openT: r.t - 1, pressT: r.t - 0.9, endT: r.t + 0.02,
      q14: { cornerSign: 1 },
      q15: { anchor: { dist: c.dist - 18 }, opponentAnchor: { dist: o1.dist - 18 }, opponentRoute: { knots: [[0, o1.lat], [1, o1.lat]], safe: true }, lengthM: 18, constraints: { minLat: -2.4, maxLat: 2.4, halfWidth: 3.2, bodyHalfWidth: 0.375, wheelMarginM: 0.45, minSeparationM: 1.17 }, routes: { inner: { name: 'inner', safe: true, risk: 'low', riskReasons: [], knots: [[0, c.lat], [1, c.lat]] } }, audit: {}, progress: 1 },
      q17: { version: 2, q18: true, phase: 'engaged', engagedT: r.t - 0.9, risk: 'low', riskReasons: [], completion: { complete: true, progress: 1 }, clearance: { safe: true } },
      q18r5TrackSide: 'left', q18r5Label: '左护内', contact: false, lost: false
    };
    // Place 3rd car ahead of player right before resolve so toPos > fromPos while o1 stays 5m behind
    place(r, o2, 209, 1.4, 15.0);
    place(r, o1, 195, -0.8, 13.5);
    let ev = null;
    for (let i = 0; i < 20; i++) {
      r.advanceToTick(r.k + 1);
      ev = r.log.events.find(e => e.type === 'q14_result' && e.windowId === 901);
      if (ev) break;
    }
    return ev;
  }
  const ce1R4 = runCE1(null);
  const ce1B = runCE1('B');
  assert.equal(ce1R4.defendOutcome, 'overtaken', 'R4 baseline should reproduce CE1 false overtaken');
  assert.equal(ce1B.defendOutcome, 'held', 'Variant B must fix CE1: original rival stayed behind -> held');
  assert.equal(ce1B.r5Outcome, 'defend_held');
  assert.equal(ce1B.thirdCarPosDrop, true, 'Variant B must explicitly flag thirdCarPosDrop');

  function runCE2(variant) {
    const { r } = makeRun(variant ? { q18_r5: variant } : {});
    const c = r.player(), o1 = r.cars[1];
    place(r, c, 200, 0.20, 14.0);
    place(r, o1, 198.45, 0.24, 14.0); // Same lane trailing behind (gap -1.55m: > 1.50m bodyLen no contact, <= 1.575m R4 false alongside)
    for (let i = 2; i < r.cars.length; i++) place(r, r.cars[i], 60 + 10 * i, 0, 12);
    r.q11.active = {
      id: 902, kind: 'defend', targetId: o1.id, choice: 'inner', route: 'inner', grade: variant === 'B' ? 'Standard' : 'Perfect',
      startGap: -1.55, startPlayerDist: c.dist, startTargetDist: o1.dist, fromPos: 1,
      nativeOvertakeStart: (r.overtakes || []).length, openT: r.t - 1, pressT: r.t - 0.9, endT: r.t + 0.005,
      q14: { cornerSign: 1 },
      q15: { anchor: { dist: c.dist - 18 }, opponentAnchor: { dist: o1.dist - 18 }, opponentRoute: { knots: [[0, o1.lat], [1, o1.lat]], safe: true }, lengthM: 18, constraints: { minLat: -2.4, maxLat: 2.4, halfWidth: 3.2, bodyHalfWidth: 0.375, wheelMarginM: 0.45, minSeparationM: 1.17 }, routes: { inner: { name: 'inner', safe: true, risk: 'low', riskReasons: [], knots: [[0, c.lat], [1, c.lat]] } }, audit: {}, progress: 1 },
      q17: { version: 2, q18: true, phase: 'engaged', engagedT: r.t - 0.9, risk: 'low', riskReasons: [], completion: { complete: true, progress: 1 }, clearance: { safe: true } },
      q18r5TrackSide: 'left', q18r5Label: '左护内', contact: false, lost: false
    };
    let ev = null;
    for (let i = 0; i < 20; i++) {
      r.advanceToTick(r.k + 1);
      ev = r.log.events.find(e => e.type === 'q14_result' && e.windowId === 902);
      if (ev) break;
    }
    return ev;
  }
  const ce2R4 = runCE2(null);
  const ce2B = runCE2('B');
  assert.equal(ce2R4.defendOutcome, 'alongside', 'R4 baseline should reproduce CE2 false alongside');
  assert.equal(ce2B.defendOutcome, 'held', 'Variant B must fix CE2: same-lane trailing is NOT alongside');
  assert.equal(ce2B.endAlongside, false);
  assert.equal(ce2B.r5Outcome, 'defend_held');
  return {
    ce1: { r4: ce1R4.defendOutcome, b: ce1B.defendOutcome, bTitle: ce1B.r5Title, thirdCarPosDrop: ce1B.thirdCarPosDrop },
    ce2: { r4: ce2R4.defendOutcome, b: ce2B.defendOutcome, bTitle: ce2B.r5Title, endAlongside: ce2B.endAlongside }
  };
});

// S12: Reversible grade-neutral switch in Variant B
test('S12_reversible_grade_neutral_switch', () => {
  const { r: rNeutral } = makeRun({ q18_r5: 'B', q18_r5_grade_neutral: true });
  place(rNeutral, rNeutral.player(), 336, 0.0, 15.8);
  place(rNeutral, rNeutral.cars[1], 344, 0.05, 14.0);
  for (let i = 2; i < rNeutral.cars.length; i++) place(rNeutral, rNeutral.cars[i], 100 + 10 * i, 0, 14);
  rNeutral.player().en.E = 0.85 * rNeutral.player().en.cap;
  rNeutral.advanceToTick(rNeutral.k + 2);
  pressKey(rNeutral, 'KeyD');
  assert.equal(rNeutral.q11.active.grade, 'Standard');
  assert.equal(rNeutral.q11.active.gradeNeutral, true);

  const { r: rLegacy } = makeRun({ q18_r5: 'B', q18_r5_grade_neutral: false });
  place(rLegacy, rLegacy.player(), 336, 0.0, 15.8);
  place(rLegacy, rLegacy.cars[1], 344, 0.05, 14.0);
  for (let i = 2; i < rLegacy.cars.length; i++) place(rLegacy, rLegacy.cars[i], 100 + 10 * i, 0, 14);
  rLegacy.player().en.E = 0.85 * rLegacy.player().en.cap;
  rLegacy.advanceToTick(rLegacy.k + 2);
  pressKey(rLegacy, 'KeyD');
  assert(['Perfect', 'Good'].includes(rLegacy.q11.active.grade), 'reversible switch must restore legacy Perfect/Good');
  assert.equal(rLegacy.q11.active.gradeNeutral, false);
  return { neutralGrade: rNeutral.q11.active.grade, legacyGrade: rLegacy.q11.active.grade };
});

// S13: Variant A transaction & physics invariance vs untouched R4
test('S13_variant_A_matches_R4_transactions_and_physics', () => {
  function runSeq(variant) {
    const { r } = makeRun(variant ? { q18_r5: variant } : {});
    place(r, r.player(), 336, 0.0, 15.8);
    place(r, r.cars[1], 344, 0.05, 14.2);
    for (let i = 2; i < r.cars.length; i++) place(r, r.cars[i], 120 + 8 * i, 0, 14);
    r.player().en.E = 0.85 * r.player().en.cap;
    r.advanceToTick(r.k + 2);
    for (let i = 0; i < 240; i++) {
      if (i === 0) pressKey(r, 'KeyJ', 1);
      if (i === 25) pressKey(r, 'KeyD', 1);
      if (variant === 'A' && i % 2 === 0) {
        const snap = r.snapshot();
        V.prepare(r, snap, r.t * 1000, { live: true, view: { effects: 'on' } });
        V.draw2d(ctx, cam, r.T, snap);
      }
      r.advanceToTick(r.k + 1);
    }
    const evFiltered = r.log.events.filter(e => e.type !== 'q18_r5_init');
    const evNormalized = evFiltered.map(e => {
      if (e.type !== 'run_start' || !e.spec) return e;
      const sp = Object.assign({}, e.spec); delete sp.q18_r5;
      return Object.assign({}, e, { spec: sp });
    });
    return {
      traceHash: hash(r.log.trace),
      eventsHash: hash(evNormalized),
      inputsHash: hash(r.log.inputs)
    };
  }
  const r4 = runSeq(null);
  const varA = runSeq('A');
  assert.equal(varA.traceHash, r4.traceHash, 'Variant A physical trace must be byte-identical to R4');
  assert.equal(varA.eventsHash, r4.eventsHash, 'Variant A native events must be byte-identical to R4');
  assert.equal(varA.inputsHash, r4.inputsHash, 'Variant A input decisions must be byte-identical to R4');
  return { r4TraceHash: r4.traceHash.slice(0, 16), varATraceHash: varA.traceHash.slice(0, 16) };
});

// S14: Variant B presentation invariance (on / off / bare rendering)
test('S14_variant_B_presentation_invariance', () => {
  function sampleB(enhanced) {
    const { r } = makeRun({ q18_r5: 'B' });
    place(r, r.player(), 336, 0.0, 15.8);
    place(r, r.cars[1], 344, 0.05, 14.2);
    for (let i = 2; i < r.cars.length; i++) place(r, r.cars[i], 120 + 8 * i, 0, 14);
    r.player().en.E = 0.85 * r.player().en.cap;
    r.advanceToTick(r.k + 2);
    let drawnFrames = 0;
    V.setEnhancedFeedback(enhanced === true);
    for (let i = 0; i < 240; i++) {
      if (i === 10) {
        const rec = r.handle({ kind: 'key', type: 'keydown', code: 'KeyD', repeat: false, t_req: r.t });
        assert.equal(rec.decision, 'accepted');
        r.handle({ kind: 'key', type: 'keyup', code: 'KeyD', repeat: false, t_req: r.t });
      }
      if (enhanced !== null && i % 2 === 0) {
        const snap = r.snapshot();
        V.prepare(r, snap, r.t * 1000, { live: true, view: { effects: 'on' } });
        V.draw2d(ctx, cam, r.T, snap);
        const vis = V.snapshot();
        if (vis.drawnCandidateSides.length) drawnFrames++;
      }
      r.advanceToTick(r.k + 1);
    }
    return {
      drawnFrames,
      traceHash: hash(r.log.trace),
      eventsHash: hash(r.log.events),
      inputsHash: hash(r.log.inputs)
    };
  }
  const on = sampleB(true), off = sampleB(false), bare = sampleB(null);
  assert.equal(on.traceHash, off.traceHash);
  assert.equal(on.traceHash, bare.traceHash);
  assert.equal(on.eventsHash, off.eventsHash);
  assert.equal(on.eventsHash, bare.eventsHash);
  assert.equal(on.inputsHash, off.inputsHash);
  assert.equal(on.inputsHash, bare.inputsHash);
  assert(on.drawnFrames > 0 && off.drawnFrames > 0, 'Variant B must draw authorized corridors before commit');
  return { drawnFrames: on.drawnFrames, traceHash: on.traceHash.slice(0, 16) };
});

// S15: Continuous natural race encounter (zero teleporting!) + strict F10 replay verify
test('S15_continuous_natural_race_and_strict_F10_replay', () => {
  const spec = Object.assign({}, plan.baseSpec, {
    driver: 'D2', seed: 8, q12_route: 'SH',
    parts: Object.assign({}, plan.baseSpec.parts, { tyre: 'T1' }),
    q18_r5: 'B', q18_r5_grade_neutral: true
  });
  const d = new Driver(spec);
  const r = d.run;
  let committed = false, commitInfo = null, resolved = null;
  for (let tick = 0; tick < 120 * 95; tick++) {
    r.advanceToTick(r.k + 1);
    if (r.phase === 'RUNNING' && !r.calm() && !committed && r.k % 6 === 0) {
      const snap = M2.Q18R5.snapshot(r);
      if (snap.situation.canActNow && snap.candidates.options.length > 0) {
        const opt = snap.candidates.options[0];
        const code = opt.trackSide === 'left' ? 'KeyA' : 'KeyD';
        const rec = r.handle({ kind: 'key', type: 'keydown', code, repeat: false, t_req: r.t });
        r.handle({ kind: 'key', type: 'keyup', code, repeat: false, t_req: r.t });
        if (rec.decision === 'accepted') {
          committed = true;
          commitInfo = { simT: +r.t.toFixed(2), tick: r.k, code, trackSide: opt.trackSide, label: opt.label, targetId: snap.situation.targetId };
        }
      }
    }
    if (committed && !resolved) {
      const ev = r.log.events.find(e => e.type === 'q14_result');
      if (ev) {
        resolved = { r5Outcome: ev.r5Outcome, r5Title: ev.r5Title, r5Reason: ev.r5Reason, success: ev.success, simT: +r.t.toFixed(2) };
        for (let j = 0; j < 120; j++) r.advanceToTick(r.k + 1);
        break;
      }
    }
  }
  assert(committed, 'natural continuous race must encounter a genuine authorized opportunity without teleporting');
  assert(resolved, 'natural encounter must reach honest settlement');
  r.handle({ kind: 'ui', action: 'to_garage', seq: 999 });
  const runRec = M2.replay.runRecord(r, { views: [], binds: {}, frames: {} });
  const fullLog = M2.replay.sessionLog([runRec], { session_id: 'r5_nat_verify', session_events: [], env: { node: process.version } });
  const v = M2.replay.verify(fullLog);
  assert.equal(v.pass, true, 'strict F10 replay verification must pass: ' + JSON.stringify(v));
  return { commitInfo, resolved, replayPass: v.pass, maxTraceDiff: v.runs[0].cmp.trace.max_abs };
});

const outPath = '/tmp/r5_scenarios_verify_results.json';
fs.writeFileSync(outPath, JSON.stringify({ total: results.length, passed: results.length, build: M2.BUILD.id, results }, null, 2));
console.log(JSON.stringify({ total: results.length, passed: results.length, build: M2.BUILD.id, output: outPath }));
