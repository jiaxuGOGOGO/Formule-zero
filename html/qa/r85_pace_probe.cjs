/* R8.5 phase-1 probe: what pace does the player actually run at in the default quick race, and how hot / worn are the tyres per lap. */
'use strict';
const { Driver, M2 } = require('../tests/driver'), plan = require('./q17/plan.json');
const laps = +(process.argv[2] || 5);
// exact browser quick-race spec (app.js Q11_QUICK_SPEC + startQ11), default field 'standard'
const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(src)[1]);
let spec = Object.assign({}, Q, { parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 8, wind_physics: true, fb13: false, q11_duel: true,
  q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard', q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true });
if (!M2.q12Strategy) require('../src/q12_strategy.js');
spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
if (process.argv.includes('--off')) { delete spec.q18_r7; delete spec.q18_r8; }
const r = new Driver(spec).run, P = r.player();
console.log('spec pilot', r.spec.pilot, 'tyre', P.tyre, 'q13Tyres', !!r.q13Tyres, 'q14', r.spec.q14, 'punch13', !!r.punch13, 'laps', r.laps);
let last = -1;
while (r.phase !== 'FINISHED' && (r.lapOf(P) || 0) < laps) {
  r.advanceToTick(r.k + 1);
  const lap = r.lapOf(P) || 0;
  if (lap !== last || r.k % 1200 === 0) { last = lap;
    const q = P.q13Tyre || P.q13 || {};
    console.log('t', r.t.toFixed(1), 'lap', lap, 'agent.pace', P.agent && P.agent.pace, 'q13Pit.pace', P.q13Pit && P.q13Pit.pace, 'tyre', P.tyre, 'wear', (P.wear || 0).toFixed(3), 'heat', P.heat != null ? P.heat.toFixed(2) : '-', 'tempC', JSON.stringify(P.q13T || P.tyreT || q.temp || null).slice(0, 60), 'pos', r.posOf ? r.posOf(P) : '-');
  }
}
console.log('pace changes', r.paceChanges, 'events pace', r.log.events.filter(e => /pace/.test(e.type)).slice(0, 8).map(e => e.type + ':' + (e.pace || e.to || '') + '@' + (e.t || 0).toFixed(1)).join(' '));
