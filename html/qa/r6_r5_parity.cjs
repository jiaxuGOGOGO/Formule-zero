/* Q18 R6 — R5 parity fingerprint.
 * Runs fixed natural races with q18_r6 unset and hashes trace / events / inputs.
 * Run once on the untouched R5 source (baseline) and again on the R6 source: the
 * hashes must be identical, proving that R6 code is inert unless spec.q18_r6 is set.
 * Engineering invariant only; says nothing about how the game feels. */
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { Driver, M2 } = require('../tests/driver');
const plan = require('./q17/plan.json');
const hash = o => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex');

function natural(extra, press, seconds, driver) {
  const spec = Object.assign({}, plan.baseSpec, { driver: driver || 'D2', seed: 8, q12_route: 'SH',
    parts: Object.assign({}, plan.baseSpec.parts, { tyre: 'T1' }) }, extra);
  const d = new Driver(spec), r = d.run;
  let presses = 0;
  for (let tick = 0; tick < 120 * seconds; tick++) {
    r.advanceToTick(r.k + 1);
    if (!press || r.phase !== 'RUNNING' || r.calm() || r.k % 6 !== 0 || !M2.Q18R5) continue;
    const snap = M2.Q18R5.snapshot(r);
    if (!snap.situation.canActNow || !snap.candidates.options.length) continue;
    const opt = snap.candidates.options[0], code = opt.trackSide === 'left' ? 'KeyA' : opt.trackSide === 'right' ? 'KeyD' : null;
    if (!code) continue;
    const rec = r.handle({ kind: 'key', type: 'keydown', code, repeat: false, t_req: r.t });
    r.handle({ kind: 'key', type: 'keyup', code, repeat: false, t_req: r.t });
    if (rec.decision === 'accepted') presses++;
  }
  const types = {};
  for (const e of r.log.events) if (/^q1[1-8]|^q18/.test(e.type)) types[e.type] = (types[e.type] || 0) + 1;
  return { ticks: r.k, presses, trace: hash(r.log.trace), events: hash(r.log.events.map(e => Object.assign({}, e))), inputs: hash(r.log.inputs),
    nEvents: r.log.events.length, contacts: r.log.events.filter(e => e.type === 'contact').length, duelEvents: types };
}

const out = {
  note: 'q18_r6 unset in every case',
  B_press_D2: natural({ q18_r5: 'B', q18_r5_grade_neutral: true }, true, 150, 'D2'),
  B_idle_D2: natural({ q18_r5: 'B', q18_r5_grade_neutral: true }, false, 100, 'D2'),
  B_press_D3: natural({ q18_r5: 'B', q18_r5_grade_neutral: true }, true, 100, 'D3'),
  A_idle_D2: natural({ q18_r5: 'A' }, false, 80, 'D2'),
  R4_idle_D2: natural({}, false, 80, 'D2')
};
const dst = process.argv[2];
if (dst) fs.writeFileSync(dst, JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 1));
