'use strict';
// coord_check.cjs — Pure-math coordinate validation (no Unity needed)
// Source system: X forward, Y left, Z up (right-handed)
// Unity system:  X right, Y up, Z forward (left-handed)

const fs = require('fs');
const path = require('path');

// ═══════════════════════════════════════════════════════════════
// Part A: Coordinate transform functions
// ═══════════════════════════════════════════════════════════════

// Position mapping: Ux = -Y, Uy = Z, Uz = X
function srcToUnity(x, y, z) {
  return { x: -y, y: z, z: x };
}

// Rotation mapping: yaw th (radians, source) → eulerY = -th (degrees)
function yawToUnityEulerY(th_rad) {
  return -th_rad * (180 / Math.PI);
}

// Axis mapping: source axis label → Unity axis label
// Source X (forward) → Unity Z (forward)
// Source Y (left)    → Unity -X (left in Unity is -X)
// Source Z (up)      → Unity Y (up)
function axisToUnity(srcAxis) {
  switch (srcAxis) {
    case 'x': return 'z';    // forward → forward
    case 'y': return '-x';   // left → left (negative X in Unity)
    case 'z': return 'y';    // up → up
    default:  return null;
  }
}

// ═══════════════════════════════════════════════════════════════
// Part B: Unit tests
// ═══════════════════════════════════════════════════════════════

console.log('════════════════════════════════════════════════════');
console.log('  Part B: Unit Tests — Basis Vector Transforms');
console.log('════════════════════════════════════════════════════');
console.log();

let passCount = 0;
let failCount = 0;

function vec3Eq(a, b) {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

function fmtVec(v) {
  return `(${v.x}, ${v.y}, ${v.z})`;
}

function runTest(label, srcX, srcY, srcZ, expX, expY, expZ) {
  const actual = srcToUnity(srcX, srcY, srcZ);
  const expected = { x: expX, y: expY, z: expZ };
  const ok = vec3Eq(actual, expected);
  const tag = ok ? 'PASS' : 'FAIL';
  if (ok) passCount++; else failCount++;
  console.log(`  [${tag}] ${label}`);
  console.log(`         Source:   (${srcX}, ${srcY}, ${srcZ})`);
  console.log(`         Expected: ${fmtVec(expected)}`);
  console.log(`         Actual:   ${fmtVec(actual)}`);
  console.log();
}

// Test 1: Forward basis (1,0,0) → Unity (0, 0, 1) = +Z forward
runTest('Forward basis (1,0,0) → Unity +Z', 1, 0, 0, 0, 0, 1);

// Test 2: Left basis (0,1,0) → Unity (-1, 0, 0) = -X (left in Unity)
runTest('Left basis (0,1,0) → Unity -X', 0, 1, 0, -1, 0, 0);

// Test 3: Up basis (0,0,1) → Unity (0, 1, 0) = +Y up
runTest('Up basis (0,0,1) → Unity +Y', 0, 0, 1, 0, 1, 0);

// Test 4: Yaw rotation test — 90° left turn
const yaw90 = Math.PI / 2;
const eulerY90 = yawToUnityEulerY(yaw90);
const yawOk = Math.abs(eulerY90 - (-90)) < 1e-10;
if (yawOk) passCount++; else failCount++;
console.log(`  [${yawOk ? 'PASS' : 'FAIL'}] Yaw 90° left → Unity eulerY`);
console.log(`         Source yaw: ${yaw90.toFixed(6)} rad (π/2)`);
console.log(`         Expected:   -90°`);
console.log(`         Actual:     ${eulerY90.toFixed(6)}°`);
console.log();

// Test 5: Yaw rotation test — -45° right turn
const yawN45 = -Math.PI / 4;
const eulerYN45 = yawToUnityEulerY(yawN45);
const yawN45Ok = Math.abs(eulerYN45 - 45) < 1e-10;
if (yawN45Ok) passCount++; else failCount++;
console.log(`  [${yawN45Ok ? 'PASS' : 'FAIL'}] Yaw -45° right → Unity eulerY`);
console.log(`         Source yaw: ${yawN45.toFixed(6)} rad (-π/4)`);
console.log(`         Expected:   45°`);
console.log(`         Actual:     ${eulerYN45.toFixed(6)}°`);
console.log();

console.log(`  Summary: ${passCount} passed, ${failCount} failed`);
console.log();

// ═══════════════════════════════════════════════════════════════
// Part C: ARC 10 parts pivot transform
// ═══════════════════════════════════════════════════════════════

console.log('════════════════════════════════════════════════════');
console.log('  Part C: ARC 10 Parts — Pivot Transform');
console.log('════════════════════════════════════════════════════');
console.log();

const handoffPath = path.join(__dirname, '..', 'handoff.json');
const handoff = JSON.parse(fs.readFileSync(handoffPath, 'utf8'));
const parts = handoff.parts;

console.log(`  Found ${parts.length} parts in handoff.json`);
console.log();

// Determine expected quadrant from Unity coords
function quadrant(uv) {
  const xSign = uv.x > 0 ? '+' : uv.x < 0 ? '-' : '0';
  const ySign = uv.y > 0 ? '+' : uv.y < 0 ? '-' : '0';
  const zSign = uv.z > 0 ? '+' : uv.z < 0 ? '-' : '0';
  return `X${xSign} Y${ySign} Z${zSign}`;
}

let partPassCount = 0;
let partFailCount = 0;

for (const p of parts) {
  console.log(`  ── ${p.name} ──`);

  if (p.pivot === null) {
    console.log(`     Pivot: null (non-spatial part — emissive/color/state)`);
    console.log(`     Axis:  ${p.axis === null ? 'null' : p.axis}`);
    console.log(`     → SKIP (no position transform needed)`);
    console.log();
    continue;
  }

  const [sx, sy, sz] = p.pivot;
  const uPivot = srcToUnity(sx, sy, sz);
  const srcAxis = p.axis;
  const uAxis = axisToUnity(srcAxis);

  console.log(`     Source pivot: (${sx}, ${sy}, ${sz})`);
  console.log(`     Unity pivot:  ${fmtVec(uPivot)}`);
  console.log(`     Quadrant:     ${quadrant(uPivot)}`);
  console.log(`     Source axis:  ${srcAxis}`);
  console.log(`     Unity axis:   ${uAxis}`);
  console.log();
}

// ── Fender symmetry check ──
console.log('  ── FENDER Symmetry Check ──');
const fenderFL = parts.find(p => p.name === 'FENDER_FL');
const fenderFR = parts.find(p => p.name === 'FENDER_FR');

if (fenderFL && fenderFR && fenderFL.pivot && fenderFR.pivot) {
  const uFL = srcToUnity(...fenderFL.pivot);
  const uFR = srcToUnity(...fenderFR.pivot);

  console.log(`     FENDER_FL Unity pivot: ${fmtVec(uFL)}`);
  console.log(`     FENDER_FR Unity pivot: ${fmtVec(uFR)}`);

  const xOpposite = (uFL.x > 0 && uFR.x < 0) || (uFL.x < 0 && uFR.x > 0);
  const yEqual = uFL.y === uFR.y;
  const zEqual = uFL.z === uFR.z;
  const symOk = xOpposite && yEqual && zEqual;

  if (symOk) partPassCount++; else partFailCount++;
  console.log(`     X signs opposite: ${xOpposite ? 'YES' : 'NO'} (FL.x=${uFL.x}, FR.x=${uFR.x})`);
  console.log(`     Y equal:          ${yEqual ? 'YES' : 'NO'}`);
  console.log(`     Z equal:          ${zEqual ? 'YES' : 'NO'}`);
  console.log(`     [${symOk ? 'PASS' : 'FAIL'}] FENDER FL/FR have mirrored Unity pivots`);
  console.log();

  // Also check POD_LOUVER symmetry
  const louverL = parts.find(p => p.name === 'POD_LOUVER_L');
  const louverR = parts.find(p => p.name === 'POD_LOUVER_R');
  if (louverL && louverR && louverL.pivot && louverR.pivot) {
    const uLL = srcToUnity(...louverL.pivot);
    const uLR = srcToUnity(...louverR.pivot);
    const lxOpp = (uLL.x > 0 && uLR.x < 0) || (uLL.x < 0 && uLR.x > 0);
    const lyEq = uLL.y === uLR.y;
    const lzEq = uLL.z === uLR.z;
    const lSymOk = lxOpp && lyEq && lzEq;
    if (lSymOk) partPassCount++; else partFailCount++;
    console.log(`  ── POD_LOUVER Symmetry Check ──`);
    console.log(`     POD_LOUVER_L Unity pivot: ${fmtVec(uLL)}`);
    console.log(`     POD_LOUVER_R Unity pivot: ${fmtVec(uLR)}`);
    console.log(`     X signs opposite: ${lxOpp ? 'YES' : 'NO'} (L.x=${uLL.x}, R.x=${uLR.x})`);
    console.log(`     [${lSymOk ? 'PASS' : 'FAIL'}] POD_LOUVER L/R have mirrored Unity pivots`);
    console.log();
  }
}

// ── Axis mapping summary table ──
console.log('  ── Axis Mapping Summary ──');
console.log('     Part             Source Axis → Unity Axis');
console.log('     ─────────────    ───────────────────────');
for (const p of parts) {
  if (p.axis !== null) {
    const ua = axisToUnity(p.axis);
    const padded = (p.name + '             ').slice(0, 17);
    console.log(`     ${padded}${p.axis}           → ${ua}`);
  }
}
console.log();

// ═══════════════════════════════════════════════════════════════
// Final summary
// ═══════════════════════════════════════════════════════════════

const totalPass = passCount + partPassCount;
const totalFail = failCount + partFailCount;
console.log('════════════════════════════════════════════════════');
console.log(`  TOTAL: ${totalPass} PASS, ${totalFail} FAIL`);
if (totalFail === 0) {
  console.log('  All coordinate transforms validated ✓');
} else {
  console.log('  *** FAILURES DETECTED ***');
}
console.log('════════════════════════════════════════════════════');
