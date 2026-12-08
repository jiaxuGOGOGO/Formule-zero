/* Q18 R7 — presentation-layer smoke test (Node, no browser).  node qa/r7_juice_smoke.cjs */
'use strict';
// Headless smoke test of the presentation layer: feed real snapshots of a full-level race to r7Juice.frame and a stub
// car object to r7Juice.rig. Checks: no throw, gestures stay inside the configured limits, only o.body is written,
// and the race log hash is identical with and without the presentation layer being called.
const path = require('path'), crypto = require('crypto'), SRC = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(SRC, 'tests/driver')), plan = require(path.join(SRC, 'qa/q17/plan.json'));
if (!M2.r7Juice) { require(path.join(SRC, 'src/r7_juice.js')); }
const RAD = Math.PI / 180, C = M2.r7Juice.cfg;
function race(withJuice) {
  const spec = Object.assign({}, plan.baseSpec, { driver: 'D2', seed: 8, q12_route: 'SH', parts: Object.assign({}, plan.baseSpec.parts, { tyre: 'T1' }), q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full' });
  const d = new Driver(spec), r = d.run, P = r.player(), send = (t, c) => r.handle({ kind: 'key', type: t, code: c, repeat: false, t_req: r.t });
  const KEY = { left: 'KeyA', mid: 'KeyJ', right: 'KeyD' }, fired = {}, max = { pitch: 0, roll: 0, yaw: 0, bounce: 0, fov: 0, camYaw: 0 }, objs = {};
  let frames = 0, bad = 0;
  for (let k = 0; k < 120 * 90; k++) {
    r.advanceToTick(r.k + 1); if (r.phase !== 'RUNNING') continue;
    const S = M2.q18R7.state(r);
    if (!r.calm() && r.k % 6 === 0) { const tau = S.cars[P.id].tau, want = tau != null && tau < 1.6 && !S.act; if (want !== S.surge) { send('keydown', 'KeyB'); send('keyup', 'KeyB'); } }
    const W = S.win;
    if (W && !fired[W.id]) { let card = null;
      if (W.kind === 'attack') { const F = M2.q18R7.facts(r); if (F && r.q11.r7.cars[P.id].gapM < 6) { const en = W.cards.filter(c => c.enabled); card = en.find(c => F.counters[c.route]) || en[0]; } }
      else if (W.ai) card = W.cards.find(c => c.route === (W.ai.move === 'dive' ? 'yield' : 'hold')) || W.cards[1];
      if (card) { fired[W.id] = true; send('keydown', KEY[card.slot]); send('keyup', KEY[card.slot]); } }
    if (withJuice && r.k % 2 === 0) {   // 60 Hz presentation frames
      const snap = r.snapshot(); snap.r7 = M2.q18R7.snapshot(r);
      M2.r7Juice.frame(snap, 1 / 60, r.t * 1000, { live: true, tone: null, cam: null, use3d: false }); frames++;
      for (const c of snap.cars) { const o = objs[c.id] || (objs[c.id] = { roll: 0.01, pitch: -0.01, body: { rotation: { x: 0, y: 0, z: 0 }, position: { z: 0 } }, g: Object.freeze({ position: Object.freeze({ x: 1, y: 2, z: 0 }), rotation: Object.freeze({ z: 3 }) }), lamps: null, lightMat: null });
        M2.r7Juice.rig(o, c);
        max.pitch = Math.max(max.pitch, Math.abs(o.body.rotation.y - o.pitch)); max.roll = Math.max(max.roll, Math.abs(o.body.rotation.x - o.roll)); max.yaw = Math.max(max.yaw, Math.abs(o.body.rotation.z)); max.bounce = Math.max(max.bounce, o.body.position.z);
        if (!Number.isFinite(o.body.rotation.x + o.body.rotation.y + o.body.rotation.z + o.body.position.z)) bad++; }
      const cm = M2.r7Juice.cam(); max.fov = Math.max(max.fov, Math.abs(cm.fov)); max.camYaw = Math.max(max.camYaw, Math.abs(cm.yaw));
    }
  }
  const hash = crypto.createHash('sha256').update(JSON.stringify(r.log.events)).update(JSON.stringify(r.cars.map(c => [c.x, c.y, c.th, c.v, c.dist]))).digest('hex');
  return { hash, frames, bad, max, events: r.log.events.filter(e => /^q18r7_(outplay|punish|peak|fluster)/.test(e.type)).length, stats: withJuice ? M2.r7Juice.stats() : null };
}
const a = race(false), b = race(true), m = b.max;
const within = m.pitch <= C.pitchMaxDeg * RAD + 1e-9 && m.roll <= C.rollMaxDeg * RAD + 1e-9 && m.yaw <= C.yawMaxDeg * RAD + 1e-9 && m.bounce <= C.bounceMax + 1e-9 && m.fov <= Math.abs(C.fovPunchDeg) + 1e-9;
console.log(JSON.stringify({ logHashSame: a.hash === b.hash, frames: b.frames, nonFinite: b.bad, sceneEvents: b.events, withinLimits: within,
  maxDeg: { pitch: +(m.pitch / RAD).toFixed(1), roll: +(m.roll / RAD).toFixed(1), yaw: +(m.yaw / RAD).toFixed(1), fov: +m.fov.toFixed(2), camYaw: +(m.camYaw / RAD).toFixed(2) }, bounce: +m.bounce.toFixed(3), stats: b.stats }));
