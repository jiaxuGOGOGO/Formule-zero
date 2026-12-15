// T-023: LibmTan (V8 fdlibm tan C# port) bit-exact expectation generator.
// Output html/qa/expect/t023_tan.json = [[argHex, tanHex], ...], 16-hex-digit bit patterns only.
// Deterministic: own mulberry32, no Math.random.
'use strict';
const fs = require('fs');
const path = require('path');

const f64 = new Float64Array(1);
const u64 = new BigUint64Array(f64.buffer);
function bits(d) { f64[0] = d; return u64[0]; }
function fromBits(b) { u64[0] = b; return f64[0]; }
function hex(d) { return bits(d).toString(16).padStart(16, '0'); }

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(0x7023A7A1);
function u01() { return rng() + rng() * 2.3283064365386963e-10; }
function uniform(lo, hi) { return lo + (hi - lo) * u01(); }

const args = [];
const seen = new Set();
function add(x) {
  const b = bits(x);
  if (seen.has(b)) return;
  seen.add(b);
  args.push(x);
}
function stepUlp(x, n) { if (!isFinite(x)) return x; return fromBits(bits(x) + BigInt(n)); }
function addUlpWalk(center, ulps) { for (let i = -ulps; i <= ulps; i++) add(stepUlp(center, i)); }

const ATAN_HALF = 0.4636476090008061;
if (Math.atan(0.5) !== ATAN_HALF) throw new Error('atan(0.5) mismatch');

// (a) real use: x = delta + 0.5*beta, delta in [-atan(.5)-0.05, +atan(.5)+0.05], beta in [-0.7,0.7]
{
  const dLim = ATAN_HALF + 0.05, NG_D = 161, NG_B = 81;
  for (let i = 0; i < NG_D; i++) {
    const delta = -dLim + (2 * dLim) * i / (NG_D - 1);
    for (let j = 0; j < NG_B; j++) {
      const beta = -0.7 + 1.4 * j / (NG_B - 1);
      add(delta + 0.5 * beta);
    }
  }
  // steering extremes exactly
  for (const delta of [ATAN_HALF, -ATAN_HALF, 0]) {
    for (const beta of [0.7, -0.7, 0]) add(delta + 0.5 * beta);
  }
  for (let i = 0; i < 60000; i++) add(uniform(-0.9, 0.9));
}

// (b) +-64 ulps around boundaries
for (const c of [0.6744, Math.PI / 4, ATAN_HALF, 0, Math.pow(2, -27), Math.pow(2, -28)]) {
  addUlpWalk(c, 64);
  addUlpWalk(-c, 64);
}
// high-word thresholds 0x3FE59428 (0.6744), 0x3FE921FB (pi/4), 0x3E300000 (2^-28)
for (const hw of [0x3FE59428, 0x3FE921FB, 0x3E300000, 0x3E400000]) {
  const base = BigInt(hw) << 32n;
  for (let i = -8; i <= 8; i++) { const d = fromBits(base + BigInt(i)); add(d); add(-d); }
}

// (c) random in [-pi/2-0.1, pi/2+0.1]
for (let i = 0; i < 40000; i++) add(uniform(-(Math.PI / 2 + 0.1), Math.PI / 2 + 0.1));

// (d) k*pi/2 +- few ulps
for (let k = -200; k <= 200; k++) {
  const c = k * (Math.PI / 2);
  for (let d = -3; d <= 3; d++) add(stepUlp(c, d));
}

// (e) random up to 2^20*pi/2
{
  const lim = Math.pow(2, 20) * (Math.PI / 2);
  for (let i = 0; i < 20000; i++) add(uniform(-lim, lim));
}

// (f) log-uniform up to MAX_VALUE
for (let i = 0; i < 10000; i++) {
  const s = rng() < 0.5 ? -1 : 1;
  let m = Math.pow(2, uniform(-40, 1024));
  if (!isFinite(m) || m > Number.MAX_VALUE) m = Number.MAX_VALUE;
  add(s * m);
}

// (g) specials
for (const s of [0, -0, Infinity, -Infinity, NaN, Number.MIN_VALUE, -Number.MIN_VALUE,
  Number.MAX_VALUE, -Number.MAX_VALUE, Math.atan(0.5), -Math.atan(0.5), 1, -1, Math.PI, Math.PI / 2, -Math.PI / 2]) add(s);

const rows = new Array(args.length);
for (let i = 0; i < args.length; i++) rows[i] = [hex(args[i]), hex(Math.tan(args[i]))];

const outDir = path.join(__dirname, 'expect');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 't023_tan.json');
const text = '[' + rows.map(r => '["' + r[0] + '","' + r[1] + '"]').join(',') + ']';
fs.writeFileSync(outFile, text);
console.log('rows=' + rows.length + ' bytes=' + text.length);
if (text.length > 8 * 1024 * 1024) { console.error('FILE TOO LARGE'); process.exit(1); }
