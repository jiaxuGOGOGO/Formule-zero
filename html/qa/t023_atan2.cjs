// T-023: generate bit-exact expectations for LibmAtan2 (C# port of V8 fdlibm atan / atan2).
// Output html/qa/expect/t023_atan2.json = { atan: [[xHex, atanHex],...], atan2: [[yHex, xHex, atan2Hex],...] }
// All values are 16-hex-digit bit patterns (no decimal text). Deterministic: seeded mulberry32, no Math.random.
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
const rng = mulberry32(0x7A7A2023);
function u01() { return rng() + rng() * 2.3283064365386963e-10; }
function uniform(lo, hi) { return lo + (hi - lo) * u01(); }
function sign() { return rng() < 0.5 ? -1 : 1; }
function randInt(lo, hi) { return lo + Math.floor(rng() * (hi - lo + 1)); } // inclusive
function pow2(e) { return Math.pow(2, e); } // exact for the integer exponents used here
function randMag(e) { return (1 + u01()) * pow2(e); } // mantissa in [1,2) * 2^e, e within normal range

function stepUlp(x, n) {   // moves |x| by n ulps (bit pattern arithmetic), sign preserved
  if (!isFinite(x)) return x;
  return fromBits(bits(x) + BigInt(n));
}

// ---------------- atan ----------------
const atanArgs = [];
for (let i = 0; i < 40000; i++) atanArgs.push(uniform(-2, 2));
for (let i = 0; i < 20000; i++) atanArgs.push(sign() * pow2(uniform(-60, 60)));
const thresholds = [7 / 16, 11 / 16, 19 / 16, 39 / 16, pow2(66), pow2(-27), 0.5, 1];
for (const t of thresholds) {
  for (let n = -64; n <= 64; n++) {
    const v = stepUlp(t, n);
    atanArgs.push(v); atanArgs.push(-v);
  }
}
const MIN_VALUE = 5e-324, MAX_VALUE = 1.7976931348623157e308;
const specials = [0, -0, Infinity, -Infinity, NaN, MIN_VALUE, -MIN_VALUE, MAX_VALUE, -MAX_VALUE];
for (const s of specials) atanArgs.push(s);

const atanOut = atanArgs.map(x => [hex(x), hex(Math.atan(x))]);

// ---------------- atan2 ----------------
const pairs = [];
function addPair(y, x) { pairs.push([y, x]); }

// (a) real use: (dy,dx) both in [-30,30]
for (let i = 0; i < 60000; i++) addPair(uniform(-30, 30), uniform(-30, 30));
// (b) random exponents [-40,40] both args, random signs
for (let i = 0; i < 30000; i++) {
  addPair(sign() * randMag(randInt(-40, 40)), sign() * randMag(randInt(-40, 40)));
}
// (c) 9x9 specials grid
for (const y of specials) for (const x of specials) addPair(y, x);
// (d) axis aligned and diagonal for 2000 random k
for (let i = 0; i < 2000; i++) {
  const k = randMag(randInt(-40, 40));
  addPair(k, k); addPair(-k, k); addPair(k, -k); addPair(-k, -k);
  addPair(0, k); addPair(0, -k); addPair(-0, k); addPair(-0, -k);
  addPair(k, 0); addPair(-k, 0); addPair(k, -0); addPair(-k, -0);
}
// (e) |y/x| near 2^60 and 2^-60 (k=(iy-ix)>>20 thresholds), +-few ulps, all sign combos
for (let i = 0; i < 30; i++) {
  const ex = randInt(-300, 300);
  const xb = randMag(ex);
  for (let d = 58; d <= 63; d++) {
    for (const dd of [d, -d]) {
      const yb = xb * pow2(dd);
      for (let n = -1; n <= 1; n++) {
        const y = stepUlp(yb, n);
        for (const sy of [-1, 1]) for (const sx of [-1, 1]) addPair(sy * y, sx * xb);
      }
    }
  }
}
// threshold in terms of high words: iy-ix = 61<<20 exactly, mantissa-dependent; vary x ulps too
for (let i = 0; i < 20; i++) {
  const xb = randMag(randInt(-200, 200));
  for (let n = -2; n <= 2; n++) {
    const x = stepUlp(xb, n);
    for (const dd of [61, 60, -60, -61]) {
      const y = xb * pow2(dd);
      for (const sy of [-1, 1]) for (const sx of [-1, 1]) addPair(sy * y, sx * x);
    }
  }
}

const atan2Out = pairs.map(([y, x]) => [hex(y), hex(x), hex(Math.atan2(y, x))]);

const outDir = path.join(__dirname, 'expect');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 't023_atan2.json');
const text = JSON.stringify({ atan: atanOut, atan2: atan2Out });
fs.writeFileSync(outFile, text);
console.log('atan args: ' + atanOut.length + ', atan2 pairs: ' + atan2Out.length + ', bytes: ' + text.length);
if (text.length >= 10 * 1024 * 1024) { console.error('FILE TOO LARGE'); process.exit(1); }
