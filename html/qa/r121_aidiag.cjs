/* R12.1 AI pace diagnostic: each AI alone on the track (others parked far away in the pit lane area), 2 flying laps.
 * Per corner: minimum speed, lateral offset at the apex; per straight: max speed; plus what limited it (vCap / follow / safety risk / q15 route lat).
 *   node qa/r121_aidiag.cjs [track] */
'use strict';
const fs = require('fs'), path = require('path');
const { Driver, M2 } = require('../tests/driver');
if (!M2.q12Strategy) require('../src/q12_strategy.js');
const TRACK = process.argv[2] || 'gpSpielberg', H = M2.TIME.h_s, f = (x, n = 1) => x == null || !Number.isFinite(x) ? null : +x.toFixed(n);
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8'), Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(src)[1]);
function mk() {
  let spec = Object.assign({}, Q, { parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 8, wind_physics: true, fb13: false, q11_duel: true,
    q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard', q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true, track: TRACK, laps: 8 });
  spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
  const r = new Driver(spec).run; let n = 0; while (r.phase !== 'RUNNING' && n++ < 20000) r.advanceToTick(r.k + 1); if (r.calm && r.calm()) r.kGo -= Math.round((M2.PACK.calm_s + 1) / H); for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1); return r;
}
const place = (r, c, s, v, lat) => { const T = r.T, sn = T.norm(s), p = T.poseAt(sn), N = T.gates.length;
  Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL + sn, lat: lat || 0, v, latV: 0, passes: N + Math.max(1, T.gates.filter(g => g.s <= sn).length), x: p.x - Math.sin(p.th) * (lat || 0), y: p.y + Math.cos(p.th) * (lat || 0), th: p.th, spin: 0, out: 0, delta: 0, beta: 0 }); };
const out = { track: TRACK, cars: {} };
for (const id of ['AI-1', 'AI-2', 'AI-3', 'AI-4', 'AI-5']) {
  const r = mk(), T = r.T, c = r.cars.find(x => x.id === id), others = r.cars.filter(x => x !== c);
  others.forEach((o, i) => place(r, o, T.TOTAL * 0.5 + 6 * i, 0, 0)); others.forEach(o => { o.v = 0; o.vCap = 0; });
  place(r, c, 40, 22, 0);
  const rec = {}, lim = {}; let prevS = c.s, t0 = null, lapT = null, laps = 0;
  for (let i = 0; i < 120 / H && laps < 2; i++) { r.advanceToTick(r.k + 1); for (const o of others) { o.v = 0; }
    const s = c.s, cross = T.fwd(prevS, 60) < T.fwd(prevS, s) && T.fwd(prevS, s) < 30; prevS = s; if (cross) { if (t0 != null) { laps++; lapT = r.t - t0; } t0 = r.t; }
    if (t0 == null) continue; const p = T.prims.find(q => s >= q.s0 && s < q.s0 + q.length) || T.prims[T.prims.length - 1];
    const q = rec[p.id] || (rec[p.id] = { vmin: 99, vmax: 0, latAtMin: 0, brk: 0, n: 0 }); q.n++; if (c.v < q.vmin) { q.vmin = c.v; q.latAtMin = c.lat; } q.vmax = Math.max(q.vmax, c.v); if (c.ctrl && c.ctrl.pedal === 'brake') q.brk++;
    const m = c.ai && c.ai.mem; if (m) { const why = m.q16Control ? m.q16Control.reason : null; if (why) lim[why] = (lim[why] || 0) + 1; } }
  out.cars[id] = { who: c.ai.drv.who, parts: c.cfg.config_id, tyre: c.tyre, grip_use: f(c.ai.lv.grip_use, 3), brake_use: f(c.ai.lv.brake_use, 3), lapT: f(lapT, 2), P: { grip: f(c.P.grip, 2), df: f(c.P.downforce_k, 4), drag: f(c.P.drag_k, 5), power: f(c.P.power, 1), v_rev: f(c.P.v_rev, 1), accel: f(c.P.accel_max, 2) },
    pieces: Object.fromEntries(Object.entries(rec).map(([k, q]) => [k, T.byId[k].kind === 'A' ? 'min ' + f(q.vmin) + ' lat ' + f(q.latAtMin, 2) + ' brk ' + Math.round(100 * q.brk / q.n) + '%' : 'max ' + f(q.vmax)])), why: lim };
}
console.log(JSON.stringify(out, null, 1));
