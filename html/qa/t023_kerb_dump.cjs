'use strict';
/* T-023: dump the REAL engine's loopGP onRoad / kerbAt for a deterministic point set. Coordinates are IEEE-754 bit patterns (16 hex digits).
 * Usage: node qa/t023_kerb_dump.cjs  -> qa/expect/t023_kerb_dump.json  = [[qxHex, qyHex, onRoad(0/1), kerbAt(0/1)], ...] */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));
const spec = M2.q11Duel.applyField(M2.q12Strategy.apply(Object.assign({}, Q, {
  parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42,
  wind_physics: false, fb13: false, q11_duel: true, q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
  q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
  track: 'loopGP', laps: 8, q18_flags: q18f }), null));
const d = new Driver(spec), r = d.run;
while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);

const T = r.T, HW = T.HW, TOTAL = T.TOTAL;
if (T.id !== 'loopGP') throw new Error('unexpected track ' + T.id);
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
const h64 = v => { f64[0] = v; return u64[0].toString(16).padStart(16, '0'); };

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rows = [];
let nKerb = 0, nRoad = 0;
function add(x, y) {
  const on = T.onRoad(x, y) ? 1 : 0, kb = T.kerbAt(x, y) ? 1 : 0;
  nRoad += on; nKerb += kb;
  rows.push([h64(x), h64(y), on, kb]);
}
function addLat(s, lat) {
  const p = T.poseAt(s);
  add(p.x - Math.sin(p.th) * lat, p.y + Math.cos(p.th) * lat);
}

// (a) dense centreline sweep with edge-critical lateral offsets
const base = [0, HW - 0.02, HW - 1e-9, HW, HW + 1e-9, HW + 0.02, HW + 0.25, HW + 0.5 - 1e-9, HW + 0.5, HW + 0.5 + 1e-9, HW + 0.52, HW + 0.9];
const LATS = [0];
for (let i = 1; i < base.length; i++) { LATS.push(base[i]); LATS.push(-base[i]); }
for (let j = 0; ; j++) {
  const s = j * 0.37;
  if (s > TOTAL) break;
  for (const lat of LATS) addLat(s, lat);
}
const nA = rows.length;

// (b) seeded random points in the bounding box expanded by 12 m
const b = T.bounds, rnd = mulberry32(0x1234abcd);
const x0 = b.minX - 12, x1 = b.maxX + 12, y0 = b.minY - 12, y1 = b.maxY + 12;
for (let i = 0; i < 30000; i++) { const x = x0 + (x1 - x0) * rnd(), y = y0 + (y1 - y0) * rnd(); add(x, y); }
const nB = rows.length - nA;

// (c) prim boundaries (and kerb boundaries) with laterals just outside the road
const bounds = [];
for (const p of T.prims) { bounds.push(p.s0, p.s1); }
for (const k of T.kerbs) { bounds.push(k.s0, k.s1); }
const OUT = [HW + 1e-9, HW + 0.01, HW + 0.1, HW + 0.25, HW + 0.49, HW + 0.5 - 1e-9, HW + 0.5, HW + 0.5 + 1e-9, HW + 0.52, HW - 1e-9, HW];
const DS = [0, 1e-9, -1e-9, 0.01, -0.01];
for (const sb of bounds) for (const ds of DS) for (const lo of OUT) { addLat(sb + ds, lo); addLat(sb + ds, -lo); }
const nC = rows.length - nA - nB;

const p = path.join(__dirname, 'expect', 't023_kerb_dump.json');
fs.writeFileSync(p, JSON.stringify(rows) + '\n');
const sz = fs.statSync(p).size;
console.log('wrote', p, 'points=', rows.length, '(a)', nA, '(b)', nB, '(c)', nC, 'bytes=', sz, 'onRoad=1:', nRoad, 'kerbAt=1:', nKerb,
  'sha256=', crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));
if (sz >= 10 * 1024 * 1024) throw new Error('file too large');
