'use strict';
const fs = require('fs');
const path = require('path');
const plan = require(path.join(__dirname, 'q17/plan.json'));
const { Driver } = require(path.join(__dirname, '../tests/driver.js'));
const M2 = globalThis.M2;

function makeDriver(seed = 8, drv = 'D2', route = 'SH') {
  const d = new Driver({ ...plan.baseSpec, parts: { ...plan.baseSpec.parts, tyre: 'T1' }, driver: drv, seed, q12_route: route });
  const r = d.run;
  while ((r.phase !== 'RUNNING' || r.calm() || r.t < 20) && !r.end) r.advanceToTick(r.k + 1);
  return { d, r };
}

function placeCar(r, car, lap, s, lat, v) {
  const L = r.T.TOTAL || r.T.L, nG = r.T.gates.length;
  const sn = r.T.norm(s), p = r.T.poseAt(sn);
  const th = p.th != null ? p.th : Math.atan2(p.ty, p.tx);
  const nx = p.nx != null ? p.nx : -Math.sin(th), ny = p.ny != null ? p.ny : Math.cos(th);
  car.lap = lap; car.s = sn; car.dist = (lap - 1) * L + sn; car.lat = lat; car.v = v;
  const gIdx = r.T.gates.filter(g => g.s <= sn).length;
  car.passes = (lap - 1) * nG + Math.max(1, gIdx);
  car.x = p.x + nx * lat; car.y = p.y + ny * lat; car.th = th;
  car.out = 0; car.spin = 0; car.pit = null; car.pitReq = null;
}

const out = {};

// 1. 左右弯内外映射 + 真实反切成立条件
{
  const { r } = makeDriver(8);
  const c = r.player(), o = r.cars.find(x => x !== c);
  const corners = r.T.prims.filter(p => p.kind === 'A');
  const leftC = corners.find(p => p.sg > 0);
  const rightC = corners.find(p => p.sg < 0);

  const probeCorner = (corner, oLat) => {
    const sAtk = r.T.norm(corner.s0 - 14);
    placeCar(r, c, 2, sAtk, 0, 15.5);
    placeCar(r, o, 2, sAtk + 8, oLat, 14.2);
    for (const x of r.cars) if (x !== c && x !== o) placeCar(r, x, 2, sAtk + 120, 0, 14.0);
    const z = { p: r.T.primAt(c.s), corner, context: 'braking', eta: 0, d: 14 };
    const base = { cornerSign: corner.sg, cornerS: corner.s0, cornerId: corner.id, innerLat: corner.sg * 1.1, outerLat: -corner.sg * 1.1, opponentLat: o.lat, opponentLine: o.lat * corner.sg >= 0 ? 'inner' : 'outer', recommended: 'inner' };
    const P = M2.q15Duel.plan(r, c, o, 'attack', z, base);
    return {
      cornerId: corner.id, cornerSg: corner.sg, cornerDir: P.cornerDir,
      inner: { lat: +P.routes.inner.lat.toFixed(2), screenSide: P.routes.inner.screenSide, title: P.routes.inner.actionTitle, safe: P.routes.inner.safe },
      outer: { lat: +P.routes.outer.lat.toFixed(2), screenSide: P.routes.outer.screenSide, title: P.routes.outer.actionTitle, safe: P.routes.outer.safe },
      middle: { present: P.routes.middle.present, safe: P.routes.middle.safe, lat: +P.routes.middle.lat.toFixed(2), title: P.routes.middle.actionTitle, failReason: P.routes.middle.failReason }
    };
  };

  out.leftRightAndSwitchback = {
    hasBothCorners: !!(leftC && rightC),
    leftCornerCenterRival: leftC ? probeCorner(leftC, 0.0) : null,
    leftCornerOffCenterRival: leftC ? probeCorner(leftC, 1.35) : null,
    rightCornerCenterRival: rightC ? probeCorner(rightC, 0.0) : null,
    rightCornerOffCenterRival: rightC ? probeCorner(rightC, -1.35) : null
  };
}

// 2. 防长按穿透 + 不按不默认选中线
{
  const { r } = makeDriver(8);
  const c = r.player(), o = r.cars.find(x => x !== c);
  placeCar(r, c, 2, 65, 0, 16.5);
  placeCar(r, o, 2, 73, 1.35, 14.5);
  for (const x of r.cars) if (x !== c && x !== o) placeCar(r, x, 2, 180, 0, 14.0);
  r.advanceToTick(r.k + 2);
  const openRes = r.handle({ kind: 'key', type: 'keydown', code: 'KeyJ', repeat: false, t_req: r.t });
  r.advanceToTick(r.k + 6); // > 0.025s while still held
  const repeatRes = r.handle({ kind: 'key', type: 'keydown', code: 'KeyJ', repeat: true, t_req: r.t });
  const heldRes = r.handle({ kind: 'key', type: 'keydown', code: 'KeyJ', repeat: false, t_req: r.t });
  // Simulate timeout with NO release/press -> must NOT auto-select middle
  while (r.q11.window && !r.end) r.advanceToTick(r.k + 1);
  const afterTimeout = { active: !!r.q11.active, lastReason: r.q11.last && r.q11.last.reason, lastGrade: r.q11.last && r.q11.last.grade };
  r.handle({ kind: 'key', type: 'keyup', code: 'KeyJ', repeat: false, t_req: r.t });

  // Now test explicit release + second press commits middle when middle is safe
  r.q11.q15.cooldown.attack = 0;
  placeCar(r, c, 2, 65, 0, 16.5);
  placeCar(r, o, 2, 73, 1.45, 14.5);
  r.advanceToTick(r.k + 2);
  const open2 = r.handle({ kind: 'key', type: 'keydown', code: 'KeyJ', repeat: false, t_req: r.t });
  r.handle({ kind: 'key', type: 'keyup', code: 'KeyJ', repeat: false, t_req: r.t });
  r.advanceToTick(r.k + 6);
  const midSafeNow = !!(r.q11.window && r.q11.window.q15 && r.q11.window.q15.routes.middle && r.q11.window.q15.routes.middle.safe);
  const secondJ = r.handle({ kind: 'key', type: 'keydown', code: 'KeyJ', repeat: false, t_req: r.t });
  out.explicitCommitGuard = {
    openRes: openRes.decision + ':' + openRes.reason,
    repeatRes: repeatRes.decision + ':' + repeatRes.reason,
    heldRes: heldRes.decision + ':' + heldRes.reason,
    afterTimeout,
    open2: open2.decision + ':' + open2.reason,
    midSafeNow,
    secondJ: secondJ.decision + ':' + secondJ.reason,
    committedChoice: r.q11.active ? r.q11.active.choice : null
  };
}

// 3. 同起点对照 A：进攻两条安全路线（抢内 inner vs 留外 outer）+ 低电量 vs 高电量
{
  const runAttackSide = (choiceKey, energyRatio = 0.85) => {
    const { r } = makeDriver(8);
    const c = r.player(), o = r.cars.find(x => x !== c);
    // Braking zone OZ_BRAKE (s0=325..372), rival centered so both inner & outer are genuinely clear
    placeCar(r, c, 2, 336, 0.0, 15.8);
    placeCar(r, o, 2, 344, 0.05, 14.2);
    for (const x of r.cars) if (x !== c && x !== o) placeCar(r, x, 2, 120, 0, 14.0);
    if (c.en) c.en.E = c.en.cap * energyRatio;
    r.advanceToTick(r.k + 2);
    const e0 = c.en ? c.en.E / c.en.cap : 0;
    const d0 = c.dist;
    const openR = r.handle({ kind: 'key', type: 'keydown', code: 'KeyJ', repeat: false, t_req: r.t });
    r.handle({ kind: 'key', type: 'keyup', code: 'KeyJ', repeat: false, t_req: r.t });
    // Advance into perfect band
    for (let i = 0; i < 24; i++) r.advanceToTick(r.k + 1);
    const commitR = r.handle({ kind: 'key', type: 'keydown', code: choiceKey, repeat: false, t_req: r.t });
    r.handle({ kind: 'key', type: 'keyup', code: choiceKey, repeat: false, t_req: r.t });
    const duelBoostTriggered = !!(c.q18DuelBoostUntilT && c.q18DuelBoostUntilT > r.t);
    const latSamples = [], vSamples = [];
    for (let i = 0; i < 360; i++) {
      r.advanceToTick(r.k + 1);
      if (i % 30 === 0) { latSamples.push(+c.lat.toFixed(2)); vSamples.push(+c.v.toFixed(2)); }
    }
    const e1 = c.en ? c.en.E / c.en.cap : 0;
    return {
      open: openR.decision, commit: commitR.decision + ':' + commitR.reason,
      duelBoostTriggered,
      latAt1s: latSamples[4], latAt2s: latSamples[8],
      exitV: +c.v.toFixed(2), minV: Math.min(...vSamples),
      distGainM: +(c.dist - d0).toFixed(2),
      gapAfterM: +(o.dist - c.dist).toFixed(2),
      energyUsedPct: +((e0 - e1) * 100).toFixed(2),
      out4: c.out > 0, recoveries: c.recoveries,
      lastOutcome: r.q11.last ? { outcome: r.q11.last.outcome, success: r.q11.last.success, cause: r.q11.last.causeText } : null
    };
  };
  out.sameStartAttackCompare = {
    innerHighE: runAttackSide('KeyA', 0.85),
    outerHighE: runAttackSide('KeyD', 0.85),
    innerLowE12: runAttackSide('KeyA', 0.12)
  };
}

// 4. 同起点对照 B：防守（护内 inner vs 保线 middle vs 不提交）+ 已并排收起失效线
{
  const runDefend = (choiceKey) => {
    const { r } = makeDriver(8);
    const c = r.player(), o = r.cars.find(x => x !== c);
    placeCar(r, c, 2, 340, 0.0, 14.0);
    placeCar(r, o, 2, 332.5, 0.4, 17.5);
    for (const x of r.cars) if (x !== c && x !== o) placeCar(r, x, 2, 120, 0, 14.0);
    // Open defense window naturally or force wait until warning->open
    let opened = false;
    for (let i = 0; i < 240 && !opened; i++) {
      r.advanceToTick(r.k + 1);
      if (r.q11.window && r.q11.window.kind === 'defend') opened = true;
    }
    let commit = 'no_input';
    if (opened && choiceKey) {
      for (let i = 0; i < 16; i++) r.advanceToTick(r.k + 1);
      const res = r.handle({ kind: 'key', type: 'keydown', code: choiceKey, repeat: false, t_req: r.t });
      r.handle({ kind: 'key', type: 'keyup', code: choiceKey, repeat: false, t_req: r.t });
      commit = res.decision + ':' + res.reason;
    }
    const latMid = [];
    for (let i = 0; i < 300; i++) {
      r.advanceToTick(r.k + 1);
      if (i % 60 === 0) latMid.push(+c.lat.toFixed(2));
    }
    return {
      opened, commit, latTrace: latMid, exitV: +c.v.toFixed(2),
      gapToRivalM: +(c.dist - o.dist).toFixed(2),
      last: r.q11.last ? { outcome: r.q11.last.outcome, defendOutcome: r.q11.last.defendOutcome, cause: r.q11.last.causeText } : null
    };
  };
  // Alongside test: check invalid crossing routes are hidden (present === false)
  const { r: rSide } = makeDriver(8);
  const cS = rSide.player(), oS = rSide.cars.find(x => x !== cS);
  placeCar(rSide, cS, 2, 340, 0.6, 15.0);
  placeCar(rSide, oS, 2, 339.4, -0.6, 15.5); // right side alongside
  const zS = M2.q15Duel.zone(rSide, cS) || { p: rSide.T.primAt(cS.s), corner: rSide.T.prims.find(p => p.kind === 'A'), context: 'braking', eta: 0, d: 10 };
  const baseS = { cornerSign: zS.corner.sg, cornerS: zS.corner.s0, cornerId: zS.corner.id, innerLat: zS.corner.sg * 1.1, outerLat: -zS.corner.sg * 1.1, opponentLat: oS.lat, opponentLine: 'outer', recommended: 'outer' };
  const pSide = M2.q15Duel.plan(rSide, cS, oS, 'defend', zS, baseS);

  out.sameStartDefendCompare = {
    holdInner: runDefend('KeyA'),
    holdMiddle: runDefend('KeyJ'),
    noInput: runDefend(null),
    alongsideCheck: {
      defendAlongside: pSide.defendAlongside,
      alongsideSide: pSide.alongsideSide,
      routes: Object.fromEntries(['inner', 'middle', 'outer'].map(k => [k, { present: pSide.routes[k].present, safe: pSide.routes[k].safe, title: pSide.routes[k].actionTitle }]))
    }
  };
}

// 5. 进站取消「跨维修区入口后实际行为」对照实测（第 6 节硬性要求）
{
  const runPitCross = (cancelBeforeEntry) => {
    const { r } = makeDriver(8);
    const c = r.player(), sIn = r.T.pit.s_in;
    // Place player 45m before pit entry on lap 3 (pit valid)
    const startS = r.T.norm(sIn - 45);
    placeCar(r, c, 3, startS, 0, 14.0);
    for (const x of r.cars) if (x !== c) placeCar(r, x, 3, r.T.norm(sIn + 140), 0, 14.0);
    r.advanceToTick(r.k + 2);
    const bookRes = r.handle({ kind: 'key', type: 'keydown', code: 'Digit1', repeat: false, t_req: r.t });
    r.handle({ kind: 'key', type: 'keyup', code: 'Digit1', repeat: false, t_req: r.t });
    const reqAfterBook = c.pitReq;
    // Drive 15m forward, still before pit entry
    for (let i = 0; i < 60; i++) r.advanceToTick(r.k + 1);
    let cancelRes = null;
    if (cancelBeforeEntry) {
      cancelRes = r.handle({ kind: 'key', type: 'keydown', code: 'Digit0', repeat: false, t_req: r.t });
      r.handle({ kind: 'key', type: 'keyup', code: 'Digit0', repeat: false, t_req: r.t });
    }
    const reqBeforeEntry = c.pitReq;
    // Now run 6 seconds (approx 80m+) fully crossing pit entry s_in!
    let enteredPit = false;
    for (let i = 0; i < 720; i++) {
      r.advanceToTick(r.k + 1);
      if (c.pit) enteredPit = true;
    }
    return {
      pitEntryS: +sIn.toFixed(1),
      startS: +startS.toFixed(1),
      endS: +c.s.toFixed(1),
      bookDecision: bookRes.decision,
      reqAfterBook,
      cancelDecision: cancelRes ? cancelRes.decision : null,
      reqBeforeEntry,
      enteredPit,
      pitsCount: c.pits.length,
      currentTyre: c.tyre
    };
  };
  out.pitCancelCrossEntry = {
    cancelledBeforeEntry: runPitCross(true),
    keptBookedControl: runPitCross(false)
  };
}

fs.writeFileSync('/tmp/q18_r3_verify_results.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
