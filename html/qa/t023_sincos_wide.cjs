'use strict';
/* T-023: Math.sin / Math.cos reference (node's V8) over a wide, deterministic argument set, for the C# LibmSinCos port.
 * Output: html/qa/expect/t023_sincos_wide.json = [[argHex, sinHex, cosHex], ...], each a 16-digit hex of the 64-bit pattern.
 * No decimal text is ever used for a double. Usage: node qa/t023_sincos_wide.cjs
 */
const fs = require('fs');
const path = require('path');

const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
const bitsOf = (x) => { f64[0] = x; return u64[0]; };
const fromBits = (b) => { u64[0] = b; return f64[0]; };
const hex = (x) => bitsOf(x).toString(16).padStart(16, '0');

// mulberry32, deterministic
let seed = 0x23C0FFEE >>> 0;
function rnd() {
  seed = (seed + 0x6D2B79F5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const rnd53 = () => (Math.floor(rnd() * 2097152) * 4294967296 + Math.floor(rnd() * 4294967296)) / 9007199254740992; // [0,1)
const rbits = () => (BigInt(Math.floor(rnd() * 4294967296)) << 32n) | BigInt(Math.floor(rnd() * 4294967296));

const args = [];
const add = (x) => { args.push(x); };
const addPM = (x) => { add(x); add(-x); };

// specials
[0, 1, 2, 0.5, Math.PI / 4, Math.PI / 2, Math.PI, 3 * Math.PI / 2, 2 * Math.PI, 1e-300, 5e-324, 2 ** -27, 2 ** -28, 2 ** -26,
 1e22, 1e300, 2 ** 1000, 2 ** 1023, 2 ** 20, 2 ** 20 * Math.PI / 2, 2 ** 19 * Math.PI / 2, Number.MAX_VALUE, 1.7976931348623157e308,
 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e23, 1e100, 1e200, 123456789.123, 2 ** 52, 2 ** 53, 2 ** 31, 2 ** 32, 2 ** 63, 2 ** 64
].forEach(addPM);
add(-0); add(Infinity); add(-Infinity); add(NaN);
// 1.. and exact huge powers of two
for (let e = 1; e <= 1023; e += 1) addPM(2 ** e);
for (let e = 1; e <= 1023; e += 7) addPM(1e1 ** (e % 300) * 3);

// (pi/4, 3pi/4) and neighbours: dense uniform
for (let i = 0; i < 20000; i++) addPM(0.7853981633974483 + rnd53() * (2.356194490192345 - 0.7853981633974483));
// near the pi/4 boundary and the 3pi/4 and pi/2 boundaries (+- ulps)
for (const c of [Math.PI / 4, 3 * Math.PI / 4, Math.PI / 2, 2.356194490192345, 0.7853981633974483, 1.5707963267948966]) {
  const b = bitsOf(c);
  for (let d = -64n; d <= 64n; d++) addPM(fromBits(b + d));
}
// k*pi/2 +- few ulps, k = 0..200 (computed in double: k * (pi/2))
for (let k = 0; k <= 200; k++) {
  const c = k * (Math.PI / 2), b = bitsOf(c);
  for (let d = -8n; d <= 8n; d++) addPM(fromBits(b + d));
  const c2 = (k * Math.PI) / 2, b2 = bitsOf(c2);
  for (let d = -4n; d <= 4n; d++) addPM(fromBits(b2 + d));
}
// k*pi/2 +- ulps for larger k (hits 2nd/3rd iteration and the medium/huge boundaries)
for (const k of [1000, 4096, 65535, 65536, 100000, 524287, 524288, 1000000, 1048575, 1048576, 2 ** 24, 2 ** 30]) {
  const c = k * (Math.PI / 2), b = bitsOf(c);
  for (let d = -16n; d <= 16n; d++) addPM(fromBits(b + d));
}
for (let i = 0; i < 4000; i++) {
  const k = 1 + Math.floor(rnd() * 1000000), c = k * (Math.PI / 2), b = bitsOf(c);
  addPM(fromBits(b + BigInt(Math.floor(rnd() * 9) - 4)));
}
// medium: up to 2^20 * pi/2 (log-uniform and uniform)
const MED = 2 ** 20 * (Math.PI / 2);
for (let i = 0; i < 60000; i++) addPM(rnd53() * MED);
for (let i = 0; i < 60000; i++) addPM(Math.exp(rnd() * Math.log(MED)));
for (let i = 0; i < 20000; i++) addPM(MED * (0.99 + 0.02 * rnd53()));
// beyond medium: log-uniform up to 2^60 and random exponent doubles up to 2^1023
for (let i = 0; i < 30000; i++) addPM(MED * Math.exp(rnd() * Math.log(2 ** 40)));
for (let i = 0; i < 30000; i++) {
  const e = 1023 + 20 + Math.floor(rnd() * (1023 - 20 + 1)); // biased exponent 1043..2046
  const b = (BigInt(Math.min(e, 2046)) << 52n) | (rbits() & 0xFFFFFFFFFFFFFn);
  add(fromBits(b));
}
// full random bit patterns with exponent < 2^-27 .. tiny, plus small values
for (let i = 0; i < 5000; i++) {
  const e = 1 + Math.floor(rnd() * 1022); // 1..1022 -> |x|<1
  add(fromBits((BigInt(e) << 52n) | (rbits() & 0xFFFFFFFFFFFFFn)));
}

const rows = [];
for (const x of args) rows.push([hex(x), hex(Math.sin(x)), hex(Math.cos(x))]);
const out = path.join(__dirname, 'expect', 't023_sincos_wide.json');
fs.writeFileSync(out, JSON.stringify(rows));
console.log('wrote ' + out + ' rows=' + rows.length + ' node=' + process.version + ' v8=' + process.versions.v8);
