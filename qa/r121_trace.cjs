/* R12.1 diagnostic: hands-off race slice, trace one AI car (piece, s, v, lat, out, offroad, pedal) whenever it is slow or off the road.
 *   node qa/r121_trace.cjs <track> <carId> [laps=3] */
'use strict';
const fs = require('fs'), path = require('path');
const { Driver, M2 } = require('../tests/driver');
if (!M2.q12Strategy) require('../src/q12_strategy.js');
const TRACK = process.argv[2] || 'loopGP', ID = process.argv[3] || 'AI-1', LAPS = +(process.argv[4] || 3), H = M2.TIME.h_s, f = (x, n = 1) => x == null || !Number.isFinite(x) ? null : +x.toFixed(n);
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8'), Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(src)[1]);
let spec = Object.assign({}, Q, { parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 8, wind_physics: true, fb13: false, q11_duel: true,
  q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard', q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true, track: TRACK, laps: 8 });
spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
const r = new Driver(spec).run, T = r.T, c = r.cars.find(x => x.id === ID), P = r.player();
const maxSteps = Math.round((LAPS * 75 + 30) / H); let n = 0, k0 = -999; const rows = [], laps = []; let lap = 0, t0 = null;
while (r.phase !== 'FINISHED' && n++ < maxSteps && ((r.lapOf(P) || 0) - 1) < LAPS) {
  r.advanceToTick(r.k + 1); if (r.phase !== 'RUNNING') continue;
  const l = r.lapOf(c) || 0; if (l !== lap) { if (t0 != null) laps.push(f(r.t - t0, 2)); t0 = r.t; lap = l; }
  const p = T.primAt(T.norm(c.s));
  if ((c.v < 8 || (c.out || 0) > 0 || c.offroad) && r.k - k0 >= 30 && rows.length < 160) { k0 = r.k;
    rows.push([f(r.t), p.id, f(c.s, 0), f(c.v), f(c.lat, 2), c.out || 0, c.offroad ? 'OFF' : '.', c.ctrl ? c.ctrl.pedal : '-', c.ai ? c.ai.offK : '-', c.ai ? c.ai.slowK : '-', c.pit ? c.pit.ph : '.', c.spin ? 'spin' : '.', f(c.beta || 0, 2)].join(' ')); }
}
const ev = r.log.events.filter(e => (e.car === ID || e.a === ID || e.b === ID) && /contact|recover|offroad|crash|pit_/.test(e.type)).map(e => [f(e.t), e.type, e.kind || e.why || '', e.a ? e.a + '>' + e.b : '', e.tier || '', e.closing != null ? f(e.closing) : ''].join(' '));
console.log(JSON.stringify({ track: TRACK, car: ID, who: c.ai.drv.who, laps, events: ev.slice(0, 40) }, null, 1));
console.log('t piece s v lat out off pedal offK slowK pit spin beta');
for (const x of rows) console.log(x);
