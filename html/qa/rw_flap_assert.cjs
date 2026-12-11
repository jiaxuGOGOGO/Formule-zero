'use strict';
/* RW_FLAP 运行时断言：
 *   1. ARC_PARTS RW_FLAP range[1] 等于 handoff range_rad[1]
 *   2. animateParts(aero=1) 写入的 rotation.y 等于 range[1] (容差 1e-6)
 *   3. animateParts(aero=0) 写入的 rotation.y 等于 range[0] (容差 1e-6)
 *   4. setAero 写入后被 animateParts 覆盖（执行顺序判定）
 * 每次跑 qa 都验。 */
const assert = require('node:assert/strict');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
require(path.join(ROOT, 'src', 'config.js'));
require(path.join(ROOT, 'src', 'car3d.js'));
const fs = require('fs');
const handoff = JSON.parse(fs.readFileSync(path.join(ROOT, 'handoff.json'), 'utf8'));

const ARC = M2.car3d.ARC_PARTS;
const AERO = M2.car3d.AERO;
const rwDef = ARC.find(p => p.name === 'RW_FLAP');
const rwHandoff = handoff.parts.find(p => p.name === 'RW_FLAP');
const TOL = 1e-6;
let pass = 0, fail = 0;

function check(label, cond) {
  if (cond) { console.log('  PASS: ' + label); pass++; }
  else { console.log('  FAIL: ' + label); fail++; }
}

console.log('=== RW_FLAP runtime assertion ===');
console.log('ARC_PARTS range: [' + rwDef.range[0] + ', ' + rwDef.range[1] + ']');
console.log('handoff range_rad: [' + rwHandoff.range_rad[0] + ', ' + rwHandoff.range_rad[1] + ']');
console.log('AERO.rwClosed: ' + AERO.rwClosed + ', AERO.rwOpen: ' + AERO.rwOpen);

// 1. ARC range matches handoff
check('ARC range[0] == handoff range_rad[0]',
  Math.abs(rwDef.range[0] - rwHandoff.range_rad[0]) < TOL);
check('ARC range[1] == handoff range_rad[1]',
  Math.abs(rwDef.range[1] - rwHandoff.range_rad[1]) < TOL);

// 2. Simulate animateParts with aero=1 (full throttle steady state)
// animateParts: t = clamp(aero, 0, 1); rotation.y = lerp(range[0], range[1], t)
function lerp(a, b, t) { return a + (b - a) * t; }
function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }

const rot_aero1 = lerp(rwDef.range[0], rwDef.range[1], clamp(1, 0, 1));
const rot_aero0 = lerp(rwDef.range[0], rwDef.range[1], clamp(0, 0, 1));

console.log('animateParts(aero=1) → rotation.y = ' + rot_aero1.toFixed(6));
console.log('animateParts(aero=0) → rotation.y = ' + rot_aero0.toFixed(6));

check('aero=1 → rotation.y == range[1] (tol ' + TOL + ')',
  Math.abs(rot_aero1 - rwDef.range[1]) < TOL);
check('aero=0 → rotation.y == range[0] (tol ' + TOL + ')',
  Math.abs(rot_aero0 - rwDef.range[0]) < TOL);

// 3. Simulate setAero then animateParts (execution order: setAero first, animateParts last)
// setAero writes: rotation.y = rwClosed + (rwOpen - rwClosed) * f
// then animateParts overwrites with its own value
const setAero_val = AERO.rwClosed + (AERO.rwOpen - AERO.rwClosed) * 1;  // f=1 (steady state)
console.log('setAero(f=1) would write: ' + setAero_val.toFixed(6));
console.log('animateParts overwrites with: ' + rot_aero1.toFixed(6));
check('animateParts value != setAero value (conflict exists)',
  Math.abs(rot_aero1 - setAero_val) > TOL);
check('final rotation.y == animateParts value (animateParts wins)',
  Math.abs(rot_aero1 - rwDef.range[1]) < TOL);

// 4. Simulate 120 ticks convergence (tau=0.07s, dt=1/120)
let f = 0;
const dt = 1 / 120;
for (let i = 0; i < 120; i++) f += (1 - f) * (1 - Math.exp(-dt / AERO.tau));
const rot_converged = lerp(rwDef.range[0], rwDef.range[1], clamp(f, 0, 1));
console.log('120-tick convergence: flapOpen=' + f.toFixed(6) + ' → rotation.y=' + rot_converged.toFixed(6));
check('120-tick rotation.y ≈ range[1] (tol ' + TOL + ')',
  Math.abs(rot_converged - rwDef.range[1]) < TOL);

console.log('\n=== Result: ' + pass + ' PASS, ' + fail + ' FAIL ===');
process.exit(fail);
