/* Q18 R6 engineering invariants (Node, scripted). Usage: node qa/r6_verify.cjs [out.json] [--quick]
 *
 * What this is: regression + rule invariants (did the rival move, did the warning come after an observed
 * commitment, was a brake/lift observed before the text claims one, does the F10 log replay exactly).
 * What this is NOT: evidence that a human can read the duel or enjoys it. Scenes marked placed:true put cars
 * at chosen positions; nothing here substitutes for the 1.0x human sessions in the observation sheet. */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const assert = require('assert/strict');
const { Driver, M2 } = require('../tests/driver');
const plan = require('./q17/plan.json');
const H = M2.TIME.h_s;
const QUICK = process.argv.includes('--quick');
const outPath = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(os.tmpdir(), 'r6_verify_results.json');
const hash = o => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');
const r3 = x => (Number.isFinite(x) ? +x.toFixed(3) : x);
const R6 = M2.Q18R6.rules;

function place(r, c, s, lat, v) {
  const T = r.T, sn = T.norm(s), p = T.poseAt(sn), th = p.th, N = T.gates.length;
  Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL + sn, lat, v, latV: 0, passes: N + Math.max(1, T.gates.filter(g => g.s <= sn).length),
    x: p.x - Math.sin(th) * lat, y: p.y + Math.cos(th) * lat, th, spin: 0, out: 0, pit: null, pitReq: null });
}
function makeRun(extra, driver) {
  const spec = Object.assign({}, plan.baseSpec, { driver: driver || 'D2', seed: 8, q12_route: 'SH',
    parts: Object.assign({}, plan.baseSpec.parts, { tyre: 'T1' }), q18_r5: 'B', q18_r5_grade_neutral: true }, extra);
  const d = new Driver(spec), r = d.run;
  while (r.phase !== 'RUNNING' || r.calm() || r.t < 20) r.advanceToTick(r.k + 1);
  return r;
}
const mode = m => (m === 'off' ? {} : { q18_r6: m });
function press(r, code) {
  const rec = r.handle({ kind: 'key', type: 'keydown', code, repeat: false, t_req: r.t });
  r.advanceToTick(r.k + 1);
  r.handle({ kind: 'key', type: 'keyup', code, repeat: false, t_req: r.t });
  return rec;
}
const evs = (r, type) => r.log.events.filter(e => e.type === type);
const keyOf = side => (side === 'left' ? 'KeyA' : 'KeyD');

const ZONES = {
  T5: { c: [336, 0, 15.8], o: [344, 14.0], park: i => 100 + 10 * i, sg: 1, note: 'OZ_BRAKE -> T5 (left-hander, inside = +lat), rival 7.7 m before the corner' },
  T5far: { c: [327, 0, 15.8], o: [335, 14.0], park: i => 100 + 10 * i, sg: 1, note: 'OZ_BRAKE zone entry, rival 16.7 m before T5' },
  T3: { c: [236.5, 0, 15.0], o: [244, 13.5], park: i => 90 + 10 * i, sg: -1, note: 'OZ_MULTI -> T3 (right-hander, inside = -lat)' }
};
function attackScene(m, zone, rivalLat, opt) {
  opt = opt || {};
  const Z = ZONES[zone], r = makeRun(Object.assign(mode(m), opt.spec || {}), opt.driver), c = r.player(), o = r.cars[1];
  place(r, c, Z.c[0], Z.c[1], Z.c[2]); place(r, o, Z.o[0], rivalLat, Z.o[1]);
  for (let i = 2; i < r.cars.length; i++) place(r, r.cars[i], Z.park(i), 0, 13.5);
  c.en.E = 0.85 * c.en.cap;
  if (opt.before) opt.before(r, c, o);
  return { r, c, o, k0: r.k, lat0: rivalLat };
}
/* Run an attack scene. pressSide: null | 'left' | 'right' | 'auto'; pressAfterS: seconds after the rival's plan commit. */
function runAttack(m, zone, rivalLat, pressSide, opt) {
  opt = opt || {};
  const S = attackScene(m, zone, rivalLat, opt), { r, c, o } = S, a0 = o.ai;
  const out = { mode: m, zone, rivalLat, placed: true, pressSide, planTick: null, pressTick: null, press: null, lockSeen: false, routeLockSeen: false,
    rivalLatMin: o.lat, rivalLatMax: o.lat, rivalBrakeTicks: 0, rivalLiftTicks: 0, trace: [], byTick: {} };
  const pressAfter = Math.round((opt.pressAfterS == null ? 0.9 : opt.pressAfterS) / H), limit = Math.round((opt.seconds || 12) / H);
  for (let i = 0; i < limit; i++) {
    r.advanceToTick(r.k + 1);
    const act = r.q11.active;
    if (act && act.targetId === o.id) {
      if (Number.isFinite(a0.mem.q11LaneLock)) out.lockSeen = true;
      if (M2.q15Duel.sampleControlLat(r, o, o.s + 4) != null) out.routeLockSeen = true;
    }
    out.rivalLatMin = Math.min(out.rivalLatMin, o.lat); out.rivalLatMax = Math.max(out.rivalLatMax, o.lat);
    if (o.ctrl && o.ctrl.pedal === 'brake') out.rivalBrakeTicks++; else if (o.ctrl && o.ctrl.pedal === 'coast') out.rivalLiftTicks++;
    if (i % 12 === 0) out.trace.push([r3(r.t), r3(c.lat), r3(o.lat), r3(o.v), o.ctrl ? o.ctrl.pedal : null]);
    out.byTick[r.k] = [o.lat, o.v];
    const st = M2.Q18R6.state(r);
    if (out.planTick == null && st && Object.values(st.plans).some(p => p.targetId === o.id && p.commitK > S.k0)) out.planTick = r.k;
    const due = m === 'off' ? i === pressAfter : out.planTick != null && r.k === out.planTick + pressAfter;
    if (pressSide && out.pressTick == null && due) {
      const snap = M2.Q18R5.snapshot(r), opts = snap.candidates.options.filter(x => x.selectable);
      out.optionsAtPress = opts.map(x => ({ side: x.trackSide, underlying: x.underlyingSide, label: x.label, tradeoff: x.tradeoff, lat: r3(x.lat) }));
      const pick = pressSide === 'auto' ? opts[0] : opts.find(x => x.trackSide === pressSide);
      out.pressTick = r.k;
      out.press = pick ? press(r, keyOf(pick.trackSide)) : { decision: 'no_option', reason: snap.situation.whyNot };
      out.pressed = pick ? pick.trackSide : null;
    }
    if (evs(r, 'q14_result').some(e => e.k > S.k0)) { for (let j = 0; j < 60; j++) r.advanceToTick(r.k + 1); break; }
    if (!pressSide && out.planTick != null && r.k >= out.planTick + Math.round(1.6 / H)) break;
    if (!pressSide && m === 'off' && i >= Math.round(2.4 / H)) break;
  }
  // Only events of THIS scene and THIS rival: the warm-up laps before the cars are placed can log plans of their own.
  const mine = type => evs(r, type).filter(e => e.k > S.k0 && (e.targetId == null || e.targetId === o.id));
  out.plan = mine('q18r6_opponent_plan')[0] || null; out.obs = mine('q18r6_opponent_obs')[0] || null;
  out.commit = mine('q18r6_commit')[0] || null; out.result = mine('q18r6_result')[0] || null; out.q14 = mine('q14_result')[0] || null;
  out.warmupPlans = evs(r, 'q18r6_opponent_plan').filter(e => e.k <= S.k0).length;
  // Contacts inside the scene only, with who touched whom (warm-up contacts are reported separately, not hidden).
  const sceneContacts = evs(r, 'contact').filter(e => e.k > S.k0);
  out.contacts = sceneContacts.length; out.contactPairs = sceneContacts.map(e => [r3(e.t), e.a, e.b, e.tier || null]);
  out.contactsPlayerRival = sceneContacts.filter(e => (e.a === 'P' && e.b === o.id) || (e.b === 'P' && e.a === o.id)).length;
  out.warmupContacts = evs(r, 'contact').filter(e => e.k <= S.k0).length;
  out.traceHash = hash(r.log.trace); out.rivalLatSpan = r3(out.rivalLatMax - out.rivalLatMin);
  out.run = r;
  return out;
}


function rearScene(m, opt) {
  opt = opt || {};
  const r = makeRun(Object.assign(mode(m), opt.spec || {}), opt.driver), c = r.player(), o = r.cars[1];
  place(r, c, opt.cS == null ? 336 : opt.cS, opt.cLat == null ? 0.3 : opt.cLat, 14.0);
  place(r, o, opt.oS == null ? 329 : opt.oS, opt.oLat == null ? -1.0 : opt.oLat, opt.oV == null ? 16.5 : opt.oV);
  o.en.E = 0.9 * o.en.cap;
  for (let i = 2; i < r.cars.length; i++) place(r, r.cars[i], 100 + 10 * i, 0, 14);
  return { r, c, o, k0: r.k };
}
/* branch: 'cover' (side the rival is on) | 'leave' (other side) | 'none' */
function runDefense(m, branch, opt) {
  opt = opt || {};
  const { r, c, o, k0 } = rearScene(m, opt);
  const evs = (run, type) => run.log.events.filter(e => e.type === type && e.k > k0);   // this scene only (shadows the global helper)
  const out = { mode: m, branch, placed: true, warn: null, open: null, press: null, pressed: null, options: null, playerLat: [], rivalLat: [], forceEvents: 0 };
  let done = null, pressedAt = null;
  for (let i = 0; i < Math.round((opt.seconds || 14) / H); i++) {
    r.advanceToTick(r.k + 1);
    if (i % 12 === 0) { out.playerLat.push(r3(c.lat)); out.rivalLat.push(r3(o.lat)); }
    const w = r.q11.window;
    if (w && w.kind === 'defend' && pressedAt == null) {
      // press 0.25 s into the window: a deliberate (not frame-perfect) reaction
      if (r.t - w.openT >= 0.25 - 1e-9) {
        pressedAt = r.k;
        const snap = M2.Q18R5.snapshot(r), opts = snap.candidates.options.filter(x => x.selectable);
        out.options = opts.map(x => ({ side: x.trackSide, underlying: x.underlyingSide, label: x.label, tradeoff: x.tradeoff }));
        out.doNothing = snap.candidates.doNothingMeaning;
        const rivalSide = o.lat - c.lat > 0 ? 'left' : 'right';
        const pick = branch === 'none' ? null : branch === 'cover' ? opts.find(x => x.trackSide === rivalSide) : opts.find(x => x.trackSide !== rivalSide);
        out.rivalSideAtPress = rivalSide;
        if (pick) { out.press = press(r, keyOf(pick.trackSide)); out.pressed = pick.trackSide; out.pressedUnderlying = pick.underlyingSide; }
        else if (branch !== 'none') out.press = { decision: 'no_option' };
      }
    }
    const a = r.q11.active;
    if (a && a.kind === 'defend') out.scriptedForce = out.scriptedForce || !!a.q14Force;
    done = evs(r, 'q14_result')[0] || evs(r, 'q18r6_yield_result')[0] || null;
    if (done) { for (let j = 0; j < 60; j++) r.advanceToTick(r.k + 1); break; }
  }
  out.warn = evs(r, 'q16_warning')[0] || null; out.open = evs(r, 'q16_open').find(e => e.kind === 'defend') || null;
  out.rearCommit = evs(r, 'q18r6_rear_commit')[0] || null; out.abandon = evs(r, 'q11_abandon')[0] || null;
  out.result = evs(r, 'q18r6_result')[0] || null; out.yieldResult = evs(r, 'q18r6_yield_result')[0] || null; out.q14 = evs(r, 'q14_result')[0] || null;
  out.forced = evs(r, 'q18r6_forced')[0] || null; out.forceEvents = evs(r, 'q14_force').length; out.contacts = evs(r, 'contact').length;
  out.contactPairs = evs(r, 'contact').map(e => [r3(e.t), e.a, e.b, e.tier || null]);
  out.endGapM = r3(o.dist - c.dist); out.endT = r3(r.t);
  return out;
}

const results = [];
const ONLY = process.env.R6_ONLY ? new RegExp(process.env.R6_ONLY) : null;   // debugging aid: run a subset; the report records it
function test(name, fn) {
  if (ONLY && !ONLY.test(name)) return;
  try { const detail = fn(); results.push({ name, pass: true, detail }); console.log('PASS', name); }
  catch (e) { results.push({ name, pass: false, error: String(e && e.stack || e) }); console.log('FAIL', name, '\n  ', String(e && e.message || e).split('\n')[0]); }
}

// ---------------------------------------------------------------- P0
test('P0_rival_makes_one_visible_choice_within_0p8s', () => {
  const rows = [];
  for (const zone of ['T5far', 'T5', 'T3']) for (const lat of [1.35, -1.35, 0.05]) {
    const x = runAttack('p0', zone, lat, null), cf = runAttack('off', zone, lat, null, { seconds: 3 });
    assert(x.plan, zone + ' lat ' + lat + ': rival must commit a plan');
    assert(x.obs, zone + ' lat ' + lat + ': observation at 0.8 s must be logged');
    assert(Math.abs(x.obs.t - x.plan.t - R6.observeS) < 2 * H, 'observation must be at commit + 0.8 s');
    const P = x.plan.opponentPlan, moves = P === 'cover_inside' || P === 'cut_inside';
    if (moves) {
      assert(Math.abs(x.obs.opponentLatDeltaAtObserve) >= R6.minMoveM, zone + ' lat ' + lat + ' ' + P + ': moved only ' + x.obs.opponentLatDeltaAtObserve + ' m in 0.8 s');
      assert(Math.sign(x.obs.opponentLatDeltaAtObserve) === ZONES[zone].sg, P + ' must move toward the inside of the corner');
    }
    if (P === 'concede') assert(x.obs.opponentLift || x.obs.opponentBrake, 'concede must show no throttle');
    assert.equal(x.obs.visibleChoice, true);
    assert.equal(x.plan.readsPlayerKey, false); assert.equal(x.plan.random, false);
    // Attribution: the same scene with no plan (R5 code path, nobody pressing). The racing line itself sweeps to the apex,
    // so part of the absolute move would have happened anyway; this isolates what the plan added.
    const kObs = x.obs.k, a = x.byTick[kObs], b = cf.byTick[kObs];
    assert(a && b, 'counterfactual tick missing');
    const dLat = a[0] - b[0], dV = a[1] - b[1];
    if (moves) assert(Math.abs(dLat) >= 0.1 || Math.abs(dV) >= 0.5, zone + ' lat ' + lat + ' ' + P + ': indistinguishable from doing nothing (dLat ' + dLat + ', dV ' + dV + ')');
    rows.push({ zone, rivalLat: lat, plan: P, reason: x.plan.reason, cornerDistM: r3(x.plan.rule.cornerDistM), nativeLine: x.plan.nativeLine && x.plan.nativeLine.kind,
      latDeltaAt0p8s: r3(x.obs.opponentLatDeltaAtObserve), sameSceneNoPlanLatDeltaAt0p8s: r3(b[0] - lat), attributableLatM: r3(dLat), attributableSpeedMps: r3(dV),
      lift: x.obs.opponentLift, brake: x.obs.opponentBrake, contacts: x.contacts });
  }
  const off = runAttack('off', 'T5', -1.35, null);
  assert.equal(off.plan, null, 'R5 baseline must not create a rival plan');
  return { rows, r5BaselineRivalLatSpanNoPress: off.rivalLatSpan };
});

test('P0_target_is_not_lane_locked_during_the_duel_R5_is', () => {
  const rows = [];
  for (const [zone, lat] of [['T5far', -1.35], ['T5far', 1.35], ['T5', -1.35], ['T3', 1.35]]) {
    const off = runAttack('off', zone, lat, 'auto'), on = runAttack('p0', zone, lat, 'auto');
    assert.equal(off.press && off.press.decision, 'accepted', 'R5 scene must accept a press: ' + JSON.stringify(off.press));
    assert.equal(on.press && on.press.decision, 'accepted', 'R6 scene must accept a press: ' + JSON.stringify(on.press));
    assert(off.lockSeen && off.routeLockSeen, 'R5 baseline is expected to lock the target (lane lock + route lock)');
    assert(!on.lockSeen, 'R6: q11LaneLock must never be written for the duel target');
    assert(!on.routeLockSeen, 'R6: q15 control route must not command the duel target');
    assert(on.result, 'R6 duel must settle with q18r6_result');
    const O = on.result.opponent;
    for (const k of ['opponentPlan', 'opponentCommitT', 'opponentLatDelta', 'opponentBrake', 'opponentLift']) assert(k in O, 'log must carry ' + k);
    const acted = Math.abs(O.opponentMaxAbsLatDelta) >= R6.minMoveM || O.opponentBrake || O.opponentLift;
    assert(acted, 'R6: during the duel the rival must show lateral move, brake or lift');
    rows.push({ zone, rivalLat: lat, pressed: on.pressed, plan: O.opponentPlan, rivalMaxLatDelta: r3(O.opponentMaxAbsLatDelta), rivalBrakeS: r3(O.opponentBrakeS), rivalLiftS: r3(O.opponentLiftS),
      r6: { success: on.result.success, title: on.result.title, contacts: on.contacts, contactsPlayerRival: on.contactsPlayerRival, contactPairs: on.contactPairs },
      r5: { rivalLatSpan: off.rivalLatSpan, success: off.q14 && off.q14.success, title: off.q14 && off.q14.r5Title, contacts: off.contacts, contactsPlayerRival: off.contactsPlayerRival, contactPairs: off.contactPairs } });
  }
  return rows;
});

test('P0_plan_is_deterministic_and_blind_to_the_player_key', () => {
  // press early (0.15 s after the plan) so both sides are still offered; the plan must not depend on which key follows
  const E = { pressAfterS: 0.15 };
  const a = runAttack('p0', 'T5far', -1.35, 'left', E), b = runAttack('p0', 'T5far', -1.35, 'right', E), n = runAttack('p0', 'T5far', -1.35, null), a2 = runAttack('p0', 'T5far', -1.35, 'left', E);
  assert.deepEqual(a.plan, b.plan, 'plan must be identical whichever key follows');
  assert.deepEqual(a.plan, n.plan, 'plan must be identical with no key at all');
  assert.deepEqual(a.obs && a.obs.opponentPlan, b.obs && b.obs.opponentPlan);
  const keyIn = x => x.run.log.inputs.find(i => i.type === 'keydown' && /^(KeyA|KeyD)$/.test(i.code));
  for (const x of [a, b]) { assert(keyIn(x), 'a key must have been sent'); assert(x.plan.t < keyIn(x).t_eff, 'plan must be committed before the key'); }
  assert.equal(a.traceHash, a2.traceHash, 'same inputs must reproduce the same trajectory');
  // same-tick press: the rule still only reads positions
  const s0 = runAttack('p0', 'T5far', -1.35, 'left', { pressAfterS: 0 }), s1 = runAttack('p0', 'T5far', -1.35, 'right', { pressAfterS: 0 });
  assert.deepEqual(s0.plan, s1.plan);
  return { plan: a.plan.opponentPlan, planT: r3(a.plan.t), leftKeyT: r3(keyIn(a).t_eff), leftPress: a.press.decision, rightPress: b.press.decision,
    leftJudge: a.commit && a.commit.judge.text, rightJudge: b.commit && b.commit.judge.text, leftTitle: a.result && a.result.title, rightTitle: b.result && b.result.title,
    sameTickLeft: s0.press.decision, sameTickRight: s1.press.decision };
});

test('P0_weak_or_non_defending_rival_concedes_visibly', () => {
  const x = runAttack('p0', 'T5', -1.35, null, { before: (r, c, o) => { o.ai.lv = Object.assign({}, o.ai.lv, { defend: false }); } });
  assert.equal(x.plan.opponentPlan, 'concede'); assert.equal(x.plan.reason, 'no_defend_ability');
  assert(x.obs.opponentLiftS + x.obs.opponentBrakeS > 0.3, 'conceding rival must be off throttle, got lift ' + x.obs.opponentLiftS);
  assert.equal(x.plan.nativeLine && x.plan.nativeLine.kind, 'yld');
  // "Does not take the inside" is judged against the same scene with no plan and against a defending rival.
  // The absolute inward drift is reported, not asserted: it was 0.42 m in this scene on the previous build.
  const cf = runAttack('off', 'T5', -1.35, null, { seconds: 3 }), def = runAttack('p0', 'T5', -1.35, null);
  assert(x.obs && def.obs, 'both runs must log the 0.8 s observation');
  const k = x.obs.k;
  for (const [name, run, kk] of [['concede', x, k], ['no-plan', cf, k], ['defending', def, def.obs.k]]) assert(run.byTick[kk], name + ' run has no sample at tick ' + kk + ' (scene ticks ' + Object.keys(run.byTick)[0] + '..' + Object.keys(run.byTick).pop() + ')');
  const concedeLat = x.byTick[k][0], noPlanLat = cf.byTick[k][0], defendLat = def.byTick[def.obs.k][0];
  assert(noPlanLat - concedeLat >= 0.5, 'conceding rival must stay clearly outside the no-plan line: ' + concedeLat + ' vs ' + noPlanLat);
  assert(defendLat - concedeLat >= 0.5, 'conceding rival must stay clearly outside a defending rival: ' + concedeLat + ' vs ' + defendLat);
  assert(ZONES.T5.sg * concedeLat < 0, 'conceding rival must still be on the outside half at 0.8 s');
  const lv0 = runAttack('p0', 'T5', -1.35, null, { spec: { ai_level: 0 } });
  // A faster attacker alone must not make a defending-capable rival concede.
  const fast = runAttack('p0', 'T5far', -1.35, null, { before: (r, c) => { c.v = 19; } });
  assert.notEqual(fast.plan.opponentPlan, 'concede', 'closing speed alone must not cause a concede');
  return { plan: x.plan.opponentPlan, liftS: r3(x.obs.opponentLiftS), inwardDriftAt0p8sM: r3(x.obs.opponentLatDeltaAtObserve),
    latAt0p8s: { concede: r3(concedeLat), sameSceneNoPlan: r3(noPlanLat), defendingRival: r3(defendLat) },
    aiLevel0Plan: lv0.plan && lv0.plan.opponentPlan, aiLevel0Reason: lv0.plan && lv0.plan.reason,
    fastAttackerPlan: fast.plan.opponentPlan, fastAttackerReason: fast.plan.reason, fastAttackerClosingMps: r3(fast.plan.rule.closingMps) };
});

// ---------------------------------------------------------------- P1
test('P1_warning_follows_an_observed_commitment_and_leads_the_window', () => {
  const x = runDefense('p1', 'none');
  assert(x.rearCommit, 'rear rival commitment must be logged'); assert(x.warn, 'warning must appear'); assert(x.open, 'defense window must open');
  assert.equal(x.warn.trigger, 'observed_commitment'); assert(x.warn.r6Commit, 'warning must carry the commitment it is bound to');
  assert(x.rearCommit.t <= x.warn.t + 1e-9, 'commitment must be observed before the warning');
  const lead = x.open.openT - x.warn.openT, dur = x.open.closeT - x.open.openT;
  assert(lead >= 0.9 - 1e-6, 'warning lead ' + lead); assert(dur >= 0.6 - 1e-6, 'window ' + dur); assert.equal(x.open.scale, 1);
  // A rival sitting straight behind and closing is NOT a commitment: no warning until it actually pulls out.
  const { r, c, o } = rearScene('p1', { cLat: 0, oLat: 0, oS: 328.5, oV: 16.2 });
  let firstCommit = null, firstWarn = null;
  for (let i = 0; i < Math.round(6 / H); i++) { r.advanceToTick(r.k + 1); firstCommit = firstCommit || evs(r, 'q18r6_rear_commit')[0]; firstWarn = firstWarn || evs(r, 'q16_warning')[0]; if (firstWarn) break; }
  if (firstWarn) { assert(firstCommit && firstCommit.t <= firstWarn.t, 'warning without a prior commitment'); assert.equal(firstWarn.trigger, 'observed_commitment'); }
  const base = rearScene('off', { cLat: 0, oLat: 0, oS: 328.5, oV: 16.2 }); let r5Warn = null;
  for (let i = 0; i < Math.round(6 / H); i++) { base.r.advanceToTick(base.r.k + 1); r5Warn = evs(base.r, 'q16_warning')[0]; if (r5Warn) break; }
  return { commit: { kind: x.rearCommit.kind, t: r3(x.rearCommit.t), side: x.rearCommit.trackSide, offsetM: r3(x.rearCommit.offsetM), closingMps: r3(x.rearCommit.closingMps) },
    warnT: r3(x.warn.openT), windowOpenT: r3(x.open.openT), warningLeadS: r3(lead), windowS: r3(dur),
    straightBehind: { r6Warned: !!firstWarn, r6WarnT: firstWarn ? r3(firstWarn.t) : null, r6CommitKind: firstCommit ? firstCommit.kind : null, r6CommitT: firstCommit ? r3(firstCommit.t) : null,
      r5WarnedOnScoreAlone: !!r5Warn, r5WarnT: r5Warn ? r3(r5Warn.t) : null, r5StartT: r3(base.r.t - 0) } };
});

test('P1_cover_leave_and_no_press_are_three_different_outcomes_with_factual_wording', () => {
  // Find a constructed scene in which BOTH directional options are offered at the press tick (searched, not tuned per outcome).
  let scene = null; const tried = [];
  search: for (const cS of [318, 322, 326, 330, 334]) for (const cLat of [0, 0.4, -0.4]) for (const dLat of [-1.2, 1.2]) {
    const opt = { cS, cLat, oS: cS - 7, oLat: cLat + dLat }, probe = runDefense('p1', 'none', opt);
    tried.push({ cS, cLat, oLat: opt.oLat, windowOpened: !!probe.open, options: (probe.options || []).map(o => o.label) });
    if (probe.open && probe.options && probe.options.length === 2) { scene = opt; break search; }
  }
  assert(scene, 'no constructed scene offered both defense options: ' + JSON.stringify(tried));
  const cover = runDefense('p1', 'cover', scene), leave = runDefense('p1', 'leave', scene), none = runDefense('p1', 'none', scene);
  for (const b of [cover, leave]) assert.equal(b.press && b.press.decision, 'accepted', b.branch + ' press: ' + JSON.stringify(b.press) + ' options ' + JSON.stringify(b.options));
  assert.notEqual(cover.pressed, leave.pressed);
  assert(cover.playerLat.some((v, i) => Math.abs(v - leave.playerLat[i]) > 0.3), 'cover and leave must put the player car in different places');
  assert(cover.playerLat.some((v, i) => Math.abs(v - none.playerLat[i]) > 0.3) || leave.playerLat.some((v, i) => Math.abs(v - none.playerLat[i]) > 0.3), 'pressing must differ from not pressing');
  assert.equal(none.abandon && none.abandon.r5Title, '未防守 · 让线'); assert(!none.result, 'no press must not produce a duel result');
  for (const b of [cover, leave]) {
    const R = b.result; assert(R, b.branch + ' must settle'); assert.equal(b.scriptedForce, false, 'no scripted force-brake in P1'); assert.equal(b.forceEvents, 0);
    const O = R.opponent, forced = O.opponentForcedBrakeS >= R6.forcedBrakeS || O.opponentForcedLiftS >= R6.forcedLiftS;
    if (R.success) assert(forced, 'a defense may only succeed when the rival was observed to brake / lift');
    if (/被迫收油/.test(R.title)) assert(forced, 'title claims a forced lift without an observation');
    if (/干净过去/.test(R.title)) assert(!forced && !R.success, 'clean pass must not be a success');
    assert(!/守住/.test(R.title + (R.fact || '')) || /不记为守住/.test(R.fact || ''), 'P1 must not say held: ' + R.title + ' / ' + R.fact);
  }
  if (none.yieldResult) assert(!/守住|失守/.test(none.yieldResult.r5Title), 'letting him go is neither held nor lost');
  const row = b => ({ pressed: b.pressed, underlying: b.pressedUnderlying, rivalSideAtPress: b.rivalSideAtPress, title: b.result ? b.result.title : b.yieldResult ? b.yieldResult.r5Title : b.abandon && b.abandon.r5Title,
    fact: b.result ? b.result.fact : b.yieldResult ? b.yieldResult.r5Reason : null, success: b.result ? b.result.success : false,
    rivalForcedBrakeS: b.result ? r3(b.result.opponent.opponentForcedBrakeS) : b.yieldResult ? r3(b.yieldResult.forcedBrakeS) : null,
    rivalForcedLiftS: b.result ? r3(b.result.opponent.opponentForcedLiftS) : b.yieldResult ? r3(b.yieldResult.forcedLiftS) : null,
    rivalMaxLatDelta: b.result ? r3(b.result.opponent.opponentMaxAbsLatDelta) : null, endGapM: b.endGapM, contacts: b.contacts, contactPairs: b.contactPairs, playerLatEnd: b.playerLat[b.playerLat.length - 1] });
  return { scene, scenesTried: tried.length, options: cover.options, doNothing: cover.doNothing, cover: row(cover), leave: row(leave), none: row(none) };
});

test('P0_only_keeps_R5_defense_trigger_and_wording', () => {
  const x = runDefense('p0', 'cover');
  assert(x.warn && !x.warn.r6Commit, 'P0-only must keep the R5 warning trigger'); assert(!x.rearCommit, 'P0-only must not run P1 commitment tracking');
  assert(x.open, 'defense window must open'); assert.equal(x.press && x.press.decision, 'accepted', 'press: ' + JSON.stringify(x.press) + ' options ' + JSON.stringify(x.options));
  assert(x.q14, 'P0-only defense must settle'); assert(x.result && x.result.level === 1, 'P0-only settlement still logs opponent facts');
  assert(!/被迫收油|干净过去|未见他受迫/.test(x.q14.r5Title), 'P0-only keeps R5 wording, got ' + x.q14.r5Title);
  const none = runDefense('p0', 'none'); assert.equal(none.abandon && none.abandon.r5Title, '未出手 · 保持原线'); assert(!none.yieldResult);
  return { warnT: r3(x.warn.openT), title: x.q14.r5Title, success: x.q14.success, noPressTitle: none.abandon.r5Title };
});

// ---------------------------------------------------------------- P2(a)
test('P2a_corridors_are_named_as_corridors', () => {
  const banned = /晚刹|晚收油|抢弯心|切内线|绕外线|divebomb|switchback|squeeze|chop/;
  const snapOf = m => { const S = attackScene(m, 'T5', 0.05); S.r.advanceToTick(S.r.k + 2); return M2.Q18R5.snapshot(S.r).candidates.options; };
  const p2 = snapOf('p2a'), p1 = snapOf('p1');
  assert(p2.length >= 1);
  for (const o of p2) { assert(/走廊/.test(o.label), 'label must say corridor: ' + o.label); assert(!banned.test(o.label + o.tradeoff), 'banned promise: ' + o.label + ' / ' + o.tradeoff); }
  assert(p1.some(o => /切内线|绕外线/.test(o.label)), 'P1 tier keeps R5 attack naming so the tiers stay separable');
  const x = runAttack('p2a', 'T5', 0.05, 'auto');
  assert.equal(x.press.decision, 'accepted'); const names = Object.values(evs(x.run, 'q17_commit')[0].routes).map(R => R.name);
  for (const n of names) assert(!banned.test(n), 'route name ' + n);
  return { p2a: p2.map(o => ({ label: o.label, tradeoff: o.tradeoff })), p1: p1.map(o => o.label), routeNames: names };
});

// ---------------------------------------------------------------- P3
test('P3_control_variables_logged_and_judgement_is_frozen_at_the_press', () => {
  const rows = {};
  for (const d of ['D2', 'D3']) {
    const x = runAttack('p1', 'T5', -1.35, 'right', { driver: d });
    const init = evs(x.run, 'q18r6_init')[0];
    assert.equal(init.control.driverId, d); assert(init.control.ratings && Number.isFinite(init.control.ratings.spd)); assert.equal(init.control.ai_level, 1);
    assert.deepEqual(init.control.ai_ids, plan.baseSpec.ai_ids);
    assert.equal(x.press.decision, 'accepted', d + ': ' + JSON.stringify(x.press));
    const C = x.result.columns; assert(C.judge && C.exec && C.result, 'three settlement columns');
    assert.deepEqual(x.commit.judge, C.judge, 'judgement must be the one frozen at the press, not derived from the result');
    assert.equal(x.result.control.driverId, d);
    rows[d] = { ratings: init.control.ratings, judge: C.judge.text, judgeOk: C.judge.ok, exec: C.exec.text, execOk: C.exec.ok, result: C.result.text, title: x.result.title, success: x.result.success };
  }
  assert.equal(rows.D2.judgeOk, rows.D3.judgeOk, 'same scene, same side: the read must not depend on the driver');
  // wrong read: press the side the rival is already visibly covering
  const w = runAttack('p1', 'T5', -1.35, 'left', { pressAfterS: 0.9 });
  const wrong = w.press && w.press.decision === 'accepted' ? { judge: w.commit.judge.text, ok: w.commit.judge.ok, title: w.result && w.result.title } : { rejected: w.press, note: 'the covered side was no longer offered at the press tick' };
  const lv = runAttack('p1', 'T5', -1.35, null, { spec: { ai_level: 2 } });
  assert.equal(evs(lv.run, 'q18r6_init')[0].control.ai_level, 2);
  return { strongVsWeak: rows, wrongSide: wrong };
});

// ---------------------------------------------------------------- natural races + strict F10 replay
function natural(m, seconds, driver) {
  const spec = Object.assign({}, plan.baseSpec, { driver: driver || 'D2', seed: 8, q12_route: 'SH', parts: Object.assign({}, plan.baseSpec.parts, { tyre: 'T1' }),
    q18_r5: 'B', q18_r5_grade_neutral: true }, mode(m));
  const d = new Driver(spec), r = d.run; let presses = 0;
  for (let tick = 0; tick < 120 * seconds; tick++) {
    r.advanceToTick(r.k + 1);
    if (r.phase !== 'RUNNING' || r.calm() || r.k % 6 !== 0) continue;
    const snap = M2.Q18R5.snapshot(r);
    if (!snap.situation.canActNow || !snap.candidates.options.length) continue;
    const code = keyOf(snap.candidates.options[0].trackSide), rec = r.handle({ kind: 'key', type: 'keydown', code, repeat: false, t_req: r.t });
    r.handle({ kind: 'key', type: 'keyup', code, repeat: false, t_req: r.t });
    if (rec.decision === 'accepted') presses++;
  }
  return { r, presses };
}
test('NATURAL_races_replay_exactly_and_report_contact_and_rival_action', () => {
  const secs = QUICK ? 70 : 150, rows = {};
  for (const m of ['off', 'p0', 'p1', 'p2a']) {
    const { r, presses } = natural(m, secs);
    const contacts = evs(r, 'contact'), withP = contacts.filter(e => e.a === 'P' || e.b === 'P');
    const plans = evs(r, 'q18r6_opponent_plan'), obs = evs(r, 'q18r6_opponent_obs'), res = evs(r, 'q18r6_result'), q14 = evs(r, 'q14_result');
    const atk = res.filter(e => e.kind !== 'defend');
    const acted = atk.filter(e => e.opponent && (Math.abs(e.opponent.opponentMaxAbsLatDelta || 0) >= R6.minMoveM || e.opponent.opponentBrake || e.opponent.opponentLift));
    const warns = evs(r, 'q16_warning'), duelContacts = q14.filter(e => e.contact).length;
    if (m !== 'off') {
      assert.equal(obs.filter(e => !e.visibleChoice).length, 0, m + ': every rival plan must be a visible choice: ' + JSON.stringify(obs.filter(e => !e.visibleChoice).map(e => [e.opponentPlan, e.opponentLatDeltaAtObserve])));
      assert.equal(acted.length, atk.length, m + ': a settled attack without any rival move / brake / lift');
      // A car rejoining from the pit lane must not be given a duel plan (regression: 150 s p0 race, AI-1 at its pit_exit tick).
      const exits = evs(r, 'pit_exit'), early = plans.filter(p => exits.some(x => x.car === p.targetId && p.t - x.t >= -1e-9 && p.t - x.t < R6.pitExitGraceS));
      assert.equal(early.length, 0, m + ': rival plan given to a car just out of the pits: ' + JSON.stringify(early.map(p => [p.targetId, r3(p.t), p.opponentPlan])));
      // ...and the player must not be offered a corridor against it (regression: press 0.108 s after AI-1's pit_exit settled with no rival plan).
      const earlyAtk = evs(r, 'q18r6_commit').filter(e => e.kind !== 'defend' && exits.some(x => x.car === e.targetId && e.t - x.t >= -1e-9 && e.t - x.t < R6.pitExitGraceS));
      assert.equal(earlyAtk.length, 0, m + ': attack accepted against a car just out of the pits: ' + JSON.stringify(earlyAtk.map(e => [e.targetId, r3(e.t)])));
      const noPlan = evs(r, 'q18r6_commit').filter(e => e.kind !== 'defend' && !e.opponentPlan);
      assert.equal(noPlan.length, 0, m + ': attack committed with no rival plan: ' + JSON.stringify(noPlan.map(e => [e.targetId, r3(e.t)])));
    }
    if (m === 'p1' || m === 'p2a') for (const w of warns) {
      assert(w.r6Commit && w.r6Commit.obsT <= w.openT + 1e-9, m + ': warning without a prior observed commitment');
      assert(Number.isFinite(w.commitLiveAgoS) && w.commitLiveAgoS <= R6.commitFreshS + 1e-9, m + ': warning bound to a commitment that is no longer happening: ' + w.commitLiveAgoS);
    }
    r.handle({ kind: 'ui', action: 'to_garage', seq: 999 });
    const rec = M2.replay.runRecord(r, { views: [], binds: {}, frames: {} });
    const v = M2.replay.verify(M2.replay.sessionLog([rec], { session_id: 'r6_nat_' + m, session_events: [], env: { node: process.version } }));
    assert.equal(v.pass, true, m + ': strict F10 replay must pass: ' + JSON.stringify(v.runs && v.runs[0] && v.runs[0].diverge));
    const count = a => a.reduce((o, k) => (o[k] = (o[k] || 0) + 1, o), {});
    rows[m] = { simSeconds: secs, presses, contactsTotal: contacts.length, contactsWithPlayer: withP.length, duelsWithContact: duelContacts, duelsSettled: q14.length,
      rivalPlans: count(plans.map(e => e.opponentPlan)), rivalPlanReasons: count(plans.map(e => e.opponentPlan + '/' + e.reason)),
      planLeadBeforePressS: evs(r, 'q18r6_commit').filter(e => e.kind !== 'defend' && e.opponentCommitT != null).map(e => r3(e.t - e.opponentCommitT)), attacksSettled: atk.length, attacksWhereRivalActed: acted.length,
      titles: count((m === 'off' ? q14.map(e => e.r5Title) : res.map(e => e.title))), warnings: warns.length, defenseWindows: evs(r, 'q16_open').filter(e => e.kind === 'defend').length,
      yieldResults: count(evs(r, 'q18r6_yield_result').map(e => e.outcome)), pitExits: evs(r, 'pit_exit').length,
      warningCommitAgeS: warns.filter(w => w.r6Commit).map(w => r3(w.t - w.r6Commit.obsT)),
      warningCommitLiveAgoS: warns.filter(w => w.r6Commit).map(w => r3(w.commitLiveAgoS)), replayPass: v.pass, traceMaxAbs: v.runs[0].cmp.trace.max_abs };
  }
  return rows;
});

const report = { suite: 'Q18 R6 engineering invariants', build: M2.BUILD ? M2.BUILD.id : null, node: process.version, quick: QUICK, subsetOnly: ONLY ? String(ONLY) : null,
  disclaimer: 'Scripted Node runs. Scenes with placed cars are constructed, not natural play. No human was involved; nothing here measures readability or fun.',
  rules: R6, total: results.length, passed: results.filter(x => x.pass).length, results };
fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ total: report.total, passed: report.passed, build: report.build, output: outPath }));
if (report.passed !== report.total) process.exitCode = 1;
