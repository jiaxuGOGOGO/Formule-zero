'use strict';
const plan = require('../qa/q17/plan.json');
const { M2, Driver } = require('../tests/driver.js');

function makeDriver(seed = 8, startPos = 'last') {
  const spec = { ...plan.baseSpec, parts: { ...plan.baseSpec.parts, tyre: 'T1' }, driver: 'D2', seed, q12_route: 'SH', startPos };
  return new Driver(spec);
}
function waitActive(r) {
  while ((r.phase !== 'RUNNING' || r.calm() || r.t < 20) && !r.end) r.advanceToTick(r.k + 1);
}
function placeCar(r, car, s, lat, dist, v) {
  const sn = r.T.norm(s);
  const p = r.T.poseAt(sn);
  const th = p.th != null ? p.th : Math.atan2(p.ty, p.tx);
  const nx = p.nx != null ? p.nx : -Math.sin(th), ny = p.ny != null ? p.ny : Math.cos(th);
  car.s = sn; car.lat = lat; car.dist = dist; car.v = v; car.out = 0; car.spin = 0; car.pit = null; car.pitReq = null;
  car.x = p.x + nx * lat; car.y = p.y + ny * lat; car.th = th; car.latV = 0;
}
function feedKey(d, code) {
  const r = d.run, ms = r.t * 1000;
  const x = d.feed({ kind: 'key', type: 'keydown', code, repeat: false, t_req: r.t, pre_discard: null }, ms);
  d.feed({ kind: 'key', type: 'keyup', code, repeat: false, t_req: r.t, pre_discard: null }, ms);
  return x;
}

const results = {};

// 1. 区界三态 + 区外拒绝 + 区外手动 [E] 放行 + 区内开窗 + 离区禁止提交 + 旧锁存失效 + 跨界延续不提前判失败 + 低电去硬门槛
(function testZoneAndCrossing() {
  const d = makeDriver(8, 'last'), r = d.run;
  waitActive(r);
  const c = r.player(), ahead = r.cars.find(x => x !== c && !x.pit);
  const baseDist = Math.floor(c.dist / r.T.L) * r.T.L;

  // A) 区外 (s=160) 紧跟前车
  placeCar(r, c, 160, 0, baseDist + 160, 16.0);
  placeCar(r, ahead, 168, 0.2, baseDist + 168, 14.5);
  c.en.E = c.en.cap * 0.85; c.en.lock = false; c.q18BoostCoolUntilT = 0; c.q18ManualBoostUntilT = 0;
  r.q11.q15.cooldown.attack = 0; r.q11.q16.latch = null;
  r.advanceToTick(r.k + 2);
  const outZoneCheck = M2.q17Duel.zoneAt(r, c.s);
  const outReady = M2.q17Duel.snapshot(r).ready;
  const outJ = feedKey(d, 'KeyJ');
  const outJReason = r.q11.q16.feedback && r.q11.q16.feedback.reason;
  const outE = feedKey(d, 'KeyE');

  // B) 区内 (OZ_DRS: 45..115 -> s=85) 开窗与动态 0-3 候选
  placeCar(r, c, 85, 0, baseDist + r.T.L + 85, 16.5);
  placeCar(r, ahead, 94, 0.0, baseDist + r.T.L + 94, 14.8);
  c.q18ManualBoostUntilT = 0; c.q18BoostCoolUntilT = 0;
  r.q11.q15.cooldown.attack = 0;
  r.advanceToTick(r.k + 3);
  const inZoneCheck = M2.q17Duel.zoneAt(r, c.s);
  const inJ = feedKey(d, 'KeyJ');
  const win1 = r.q11.window;
  const routes1 = win1 ? Object.entries(win1.q15.routes).map(([k, v]) => ({ side: k, present: v.present !== false, safe: v.safe, duplicate: !!v.duplicate, lat: +v.lat.toFixed(2) })) : [];

  // C) 拖到区外 (s=124) 再提交：必须被拦截 outside_zone_commit
  placeCar(r, c, 124, 0, baseDist + r.T.L + 124, 16.5);
  placeCar(r, ahead, 133, 0.0, baseDist + r.T.L + 133, 14.8);
  const commitOut = feedKey(d, 'KeyA');
  const commitOutReason = r.q11.q16.feedback && r.q11.q16.feedback.reason;

  // D) 区内锁存后拖到区外：旧锁存立刻失效，不能绕过区界
  placeCar(r, c, 78, 0, baseDist + r.T.L * 2 + 78, 16.5);
  placeCar(r, ahead, 87, 0.0, baseDist + r.T.L * 2 + 87, 14.8);
  r.q11.q15.cooldown.attack = 0; r.q11.window = null; r.q11.active = null;
  r.advanceToTick(r.k + 3);
  const latchBeforeExit = !!r.q11.q16.latch;
  placeCar(r, c, 126, 0, baseDist + r.T.L * 2 + 126, 16.5);
  placeCar(r, ahead, 135, 0.0, baseDist + r.T.L * 2 + 135, 14.8);
  const staleLatchJ = feedKey(d, 'KeyJ');
  const staleLatchReason = r.q11.q16.feedback && r.q11.q16.feedback.reason;

  // E) 区内合法提交后跨出区界：q18_zone_exit 必须为 in_progress（绝不提前判 fail）
  placeCar(r, c, 108, 0, baseDist + r.T.L * 3 + 108, 16.5);
  placeCar(r, ahead, 116, 0.5, baseDist + r.T.L * 3 + 116, 14.5);
  r.q11.q15.cooldown.attack = 0; r.q11.active = null; r.q11.window = null;
  r.advanceToTick(r.k + 2);
  const openCross = feedKey(d, 'KeyJ');
  r.advanceToTick(r.k + 2);
  const safeSide = r.q11.window && (r.q11.window.q15.routes.inner.safe ? 'KeyA' : 'KeyD');
  const commitCross = feedKey(d, safeSide || 'KeyA');
  const activeBeforeExit = !!r.q11.active;
  const t0 = r.t;
  while (r.t < t0 + 1.0 && !r.end) r.advanceToTick(r.k + 1);
  const exitEvs = r.log.events.filter(e => e.type === 'q18_zone_exit');
  const lastExit = exitEvs[exitEvs.length - 1];

  // F) 低电（12%）但在区内且安全线存在时，不再被 20% 电量硬门槛一刀切拦截
  const dLow = makeDriver(8, 'last'), rLow = dLow.run;
  waitActive(rLow);
  const cL = rLow.player(), aL = rLow.cars.find(x => x !== cL && !x.pit);
  const bL = Math.floor(cL.dist / rLow.T.L) * rLow.T.L;
  placeCar(rLow, cL, 72, 0, bL + rLow.T.L + 72, 16.0);
  placeCar(rLow, aL, 80, 0.4, bL + rLow.T.L + 80, 14.8);
  cL.en.E = cL.en.cap * 0.12; cL.en.lock = false;
  rLow.q11.q15.cooldown.attack = 0;
  rLow.advanceToTick(rLow.k + 3);
  const lowReady = M2.q17Duel.snapshot(rLow).ready;
  const lowJ = feedKey(dLow, 'KeyJ');

  results.zoneAndCrossing = {
    outZoneInZone: outZoneCheck.inZone,
    outReadyReason: outReady.reason,
    outJOutcome: outJ.decision, outJReason,
    outManualE: { decision: outE.decision, reason: outE.reason },
    inZoneInZone: inZoneCheck.inZone,
    inJOutcome: inJ.decision,
    routes1,
    commitOutsideOutcome: commitOut.decision, commitOutsideReason: commitOutReason,
    latchBeforeExit,
    staleLatchOutcome: staleLatchJ.decision, staleLatchReason,
    openCross: openCross.decision, commitCross: commitCross.decision, activeBeforeExit,
    crossExitResult: lastExit ? lastExit.result : null,
    lowEnergyPct: +(cL.en.E / cL.en.cap).toFixed(2),
    lowEnergyReady: lowReady.ready, lowEnergyReason: lowReady.reason, lowEnergyOpen: lowJ.decision
  };
})();

// 2. 手动 [E] 与对决联动电推分离 & resolve() 收尾收敛不误伤手动 [E] + 资源选择差异对照
(function testEnergySeparationAndStrategyDiff() {
  const d1 = makeDriver(8, 'last'), r1 = d1.run;
  waitActive(r1);
  const c1 = r1.player(), a1 = r1.cars.find(x => x !== c1 && !x.pit);
  const b1 = Math.floor(c1.dist / r1.T.L) * r1.T.L;
  placeCar(r1, c1, 75, 0, b1 + r1.T.L + 75, 16.0);
  placeCar(r1, a1, 83, 0.5, b1 + r1.T.L + 83, 14.5);
  c1.en.E = c1.en.cap * 0.85; c1.en.lock = false; c1.q18BoostCoolUntilT = 0; c1.q18ManualBoostUntilT = 0;
  r1.q11.q15.cooldown.attack = 0;
  r1.advanceToTick(r1.k + 2);
  feedKey(d1, 'KeyJ');
  r1.advanceToTick(r1.k + 2);
  const s1Key = r1.q11.window && (r1.q11.window.q15.routes.inner.safe ? 'KeyA' : 'KeyD');
  feedKey(d1, s1Key || 'KeyA');
  const duelBoostDuring = +(c1.q18DuelBoostUntilT - r1.t).toFixed(2);
  const snapDuring = r1.snapshot().cars[0].en;
  const manualPress = feedKey(d1, 'KeyE');
  const manualUntilBeforeResolve = c1.q18ManualBoostUntilT;
  r1.advanceToTick(r1.k + 5);
  if (r1.q11.active) r1.q11.active.endT = r1.t - 0.01;
  r1.advanceToTick(r1.k + 2);
  const duelLeftAfterResolve = Math.max(0, (c1.q18DuelBoostUntilT || 0) - r1.t);
  const manualLeftAfterResolve = Math.max(0, (c1.q18ManualBoostUntilT || 0) - r1.t);

  // 同一场景：现在按 [E] 用电 vs 留电不按
  const dUse = makeDriver(8, 'first'), dSave = makeDriver(8, 'first');
  const rUse = dUse.run, rSave = dSave.run;
  waitActive(rUse); waitActive(rSave);
  const eUse0 = rUse.player().en.E / rUse.player().en.cap;
  feedKey(dUse, 'KeyE');
  const tStart = rUse.t;
  while (rUse.t < tStart + 3.2 && !rUse.end) rUse.advanceToTick(rUse.k + 1);
  while (rSave.t < tStart + 3.2 && !rSave.end) rSave.advanceToTick(rSave.k + 1);
  results.energySeparation = {
    duelBoostDuring,
    boostSourceDuringDuel: snapDuring.boostSource,
    manualPressDuringDuel: { decision: manualPress.decision, reason: manualPress.reason },
    duelLeftAfterResolve: +duelLeftAfterResolve.toFixed(3),
    manualLeftAfterResolve: +manualLeftAfterResolve.toFixed(3),
    manualPreserved: manualUntilBeforeResolve === c1.q18ManualBoostUntilT && manualLeftAfterResolve > 2.5,
    useVsSave: {
      startEnergyPct: +(eUse0 * 100).toFixed(1),
      useNowEnergyEndPct: +((rUse.player().en.E / rUse.player().en.cap) * 100).toFixed(1),
      saveEnergyEndPct: +((rSave.player().en.E / rSave.player().en.cap) * 100).toFixed(1),
      distGainM: +(rUse.player().dist - rSave.player().dist).toFixed(2)
    }
  };
})();

// 3. 领先后方态势（区分排名后车与套圈并排车）+ 防守预警不抢开进攻 + 四分类归因（自然退开 = threat_cleared）
(function testRearSituationAndDefense() {
  const d = makeDriver(8, 'first'), r = d.run;
  waitActive(r);
  const c = r.player(), others = r.cars.filter(x => x !== c);
  const p2 = others[0], lappedCar = others[1];
  const baseDist = Math.floor(c.dist / r.T.L) * r.T.L + r.T.L * 2;
  // 玩家 P1，P2 后方 12m 逼近，套圈车在左侧并排
  const topLap = Math.max(...r.cars.map(x => x.lap || 1)) + 2;
  placeCar(r, c, 200, 0, topLap * r.T.L + 200, 15.0); c.lap = topLap;
  placeCar(r, p2, 188, 0.1, topLap * r.T.L + 188, 16.8); p2.lap = topLap;
  placeCar(r, lappedCar, 200.5, 2.4, (topLap - 1) * r.T.L + 200.5, 14.9); lappedCar.lap = topLap - 1;
  for (let i = 2; i < others.length; i++) { placeCar(r, others[i], 100 - i * 10, 0, topLap * r.T.L + 100 - i * 10, 14.5); others[i].lap = topLap; }
  const snap1 = r.snapshot();

  // 防守预警期间按 KeyJ 不抢开进攻
  r.q11.q16.warning = { id: 99, targetId: p2.id, side: 'inner', openT: r.t, closeT: r.t + 0.8 };
  const jDuringWarn = feedKey(d, 'KeyJ');
  const jDuringWarnReason = r.q11.q16.feedback && r.q11.q16.feedback.reason;

  // 防守四分类：后车自然退开到后方 18m（非被迫刹车）-> threat_cleared（绝不冒算主动防守成功）
  r.q11.q16.warning = null;
  placeCar(r, c, 250, 0, topLap * r.T.L + 250, 16.0); c.lap = topLap;
  placeCar(r, p2, 232, 0.2, topLap * r.T.L + 232, 14.0); p2.lap = topLap;
  r.q11.active = {
    id: 101, kind: 'defend', targetId: p2.id, grade: 'Perfect', choice: 'inner', route: 'inner',
    hitOpen: true, startGap: -6, pressT: r.t - 1.0, endT: r.t - 0.01, q14: { cornerId: 0, opponentLine: 'inner' },
    q15: { anchor: { s: 250, dist: topLap * r.T.L + 250, lat: 0 }, lengthM: 40, routes: { inner: { name: 'inner', safe: true, risk: 'low', riskReasons: [], knots: [[0,0],[1,0]], lat: 0 } }, audit: {}, constraints: { maxLat: 4, minSeparationM: 2 } },
    q17: { version: 2, q18: true, phase: 'engaged', engagedT: r.t - 1.0, risk: 'low', riskReasons: [], completion: { complete: true, progress: 1 }, clearance: { safe: true, samples: 10 } },
    fromPos: 1, nativeOvertakeStart: r.overtakes.length, forceObserved: null
  };
  r.advanceToTick(r.k + 2);
  const naturalRetreatRow = r.q11.last;

  results.rearAndDefense = {
    pos: snap1.rearSituation.pos,
    rankBehindId: snap1.rearSituation.rankBehind && snap1.rearSituation.rankBehind.id,
    rankBehindGapDt: snap1.rearSituation.rankBehind && snap1.rearSituation.rankBehind.dt,
    rankBehindTrend: snap1.rearSituation.rankBehind && snap1.rearSituation.rankBehind.trend,
    nearestPhysicalId: snap1.rearSituation.nearestPhysical && snap1.rearSituation.nearestPhysical.id,
    nearestRelation: snap1.rearSituation.nearestPhysical && snap1.rearSituation.nearestPhysical.relation,
    nearestSideBySide: snap1.rearSituation.nearestPhysical && snap1.rearSituation.nearestPhysical.sideBySide,
    nearestSide: snap1.rearSituation.nearestPhysical && snap1.rearSituation.nearestPhysical.side,
    jDuringWarnOutcome: jDuringWarn.decision, jDuringWarnReason,
    naturalRetreatSuccess: naturalRetreatRow && naturalRetreatRow.success,
    naturalRetreatOutcome: naturalRetreatRow && naturalRetreatRow.outcome,
    naturalRetreatDefendOutcome: naturalRetreatRow && naturalRetreatRow.defendOutcome,
    naturalRetreatCause: naturalRetreatRow && naturalRetreatRow.causeText
  };
})();

// 4. 封线安全收手（opponent_sealed）
(function testSealedCorridorSafeAbort() {
  const d = makeDriver(8, 'last'), r = d.run;
  waitActive(r);
  const c = r.player(), o = r.cars.find(x => x !== c && !x.pit);
  const b = Math.floor(c.dist / r.T.L) * r.T.L + r.T.L;
  placeCar(r, c, 70, 0.0, b + 70, 16.5);
  placeCar(r, o, 77, 1.4, b + 77, 15.0);
  c.en.E = c.en.cap * 0.85; c.en.lock = false;
  r.q11.q15.cooldown.attack = 0;
  r.advanceToTick(r.k + 2);
  feedKey(d, 'KeyJ');
  r.advanceToTick(r.k + 2);
  const w = r.q11.window;
  const sideKey = w && w.q15.routes.inner.safe ? 'KeyA' : 'KeyD';
  const sideName = sideKey === 'KeyA' ? 'inner' : 'outer';
  feedKey(d, sideKey);
  const a = r.q11.active;
  let blockedObserved = false, blockedReason = null, choiceStayed = false, duelBoostAfterBlock = null;
  if (a) {
    const goalLat = a.q15.routes[a.choice].lat;
    placeCar(r, c, c.s, goalLat, c.dist, c.v);
    placeCar(r, o, c.s + 1.2, goalLat, c.dist + 1.2, c.v - 0.5);
    a.q17.engagedT = r.t - 1.0;
    const motion = M2.q11Duel.motion(r, c);
    blockedObserved = !!a.q15Blocked && motion === null;
    blockedReason = a.q15.blockedReason || null;
    choiceStayed = a.choice === sideName;
    duelBoostAfterBlock = Math.max(0, (c.q18DuelBoostUntilT || 0) - r.t);
  }
  results.sealedCorridor = { opened: !!w, active: !!a, chosenSide: sideName, blockedObserved, blockedReason, choiceStayed, duelBoostAfterBlock };
})();

console.log(JSON.stringify(results, null, 2));
