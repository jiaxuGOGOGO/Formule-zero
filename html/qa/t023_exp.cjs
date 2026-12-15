// T-023: 生成 LibmExp（V8 fdlibm exp 的 C# 移植）的逐位对照期望值。
// 输出 html/qa/expect/t023_exp.json = [[argHex, expHex], ...]，全部为 64 位十六进制，无十进制文本。
// 参数完全确定性：自带 mulberry32 种子 PRNG，不使用 Math.random。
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
const rng = mulberry32(0x7023E4F1);
function u01() { return rng() + rng() * 2.3283064365386963e-10; }   // ~64 位分辨率，仍 < 1
function uniform(lo, hi) { return lo + (hi - lo) * u01(); }

const args = [];
const seen = new Set();
function add(x) {
  const b = bits(x);
  if (seen.has(b)) return;
  seen.add(b);
  args.push(x);
}

// ulp 步进（按位模式，对正负数都是“远离 0 为 +”）
function stepUlp(x, n) {
  if (!isFinite(x)) return x;
  return fromBits(bits(x) + BigInt(n));
}
function addUlpWalk(center, ulps) {
  for (let i = -ulps; i <= ulps; i++) add(stepUlp(center, i));
}

// 1) 实际用到的两个参数: -h/tau，h = 1/120
const h = 1 / 120;
if (h !== 0.008333333333333333) throw new Error('h mismatch');
const argTau015 = -h / 0.15;
const argTau09 = -h / 0.9;
add(argTau015); add(argTau09);

// 2) 随机区间
for (let i = 0; i < 60000; i++) add(uniform(-745.2, 710));
for (let i = 0; i < 40000; i++) add(uniform(-2, 2));
for (let i = 0; i < 40000; i++) {
  // |x| < 2^-20：一半均匀，一半按指数对数均匀（覆盖 2^-28 临界与更小）
  const s = rng() < 0.5 ? -1 : 1;
  let m;
  if (i & 1) m = u01() * 9.5367431640625e-07;                     // 2^-20
  else m = (1 + u01()) * Math.pow(2, -20 - 1 - Math.floor(rng() * 50)); // 2^-21 .. 2^-70
  add(s * m);
}

// 3) 关键边界 ±64 ulp
const LN2 = Math.LN2;
const centers = [0.5 * LN2, 1.5 * LN2, LN2, 709.78, 709.782712893384, -745.13, -745.1332191019411];
for (const c of centers) { addUlpWalk(c, 64); addUlpWalk(-c, 64); }
// 0.5ln2 / 1.5ln2 的高字阈值: 0x3FD62E42 / 0x3FF0A2B2 -> 附近高字边界的最小/最大数
for (const hw of [0x3FD62E42, 0x3FF0A2B2, 0x3E300000, 0x40862E42]) {
  const base = BigInt(hw) << 32n;
  for (let i = -8; i <= 8; i++) { const d = fromBits(base + BigInt(i)); add(d); add(-d); }
}

// 4) k*ln2，k ∈ [-1075, 1024]，±几 ulp
for (let k = -1075; k <= 1024; k++) {
  const c = k * LN2;
  for (let d = -3; d <= 3; d++) add(stepUlp(c, d));
}
// 5) 次正规结果区间（exp(x) < 2^-1022 对应 x < -708.396...）
for (let i = 0; i < 6000; i++) add(uniform(-745.2, -708.3));

// 6) 特殊值
const specials = [0, -0, Infinity, -Infinity, NaN, 1, -1, Number.MAX_VALUE, -Number.MAX_VALUE,
  Number.MIN_VALUE, -Number.MIN_VALUE, 2.2250738585072014e-308, 710, -746, 709.782712893384, 745, -745,
  Math.E, 2, -2, 0.5, -0.5, LN2, -LN2];
for (const s of specials) add(s);

// 输出
const rows = new Array(args.length);
for (let i = 0; i < args.length; i++) rows[i] = [hex(args[i]), hex(Math.exp(args[i]))];

// 自检
const exp015 = hex(Math.exp(argTau015));
const exp09 = hex(Math.exp(argTau09));
if (exp015 !== '3fee454ccac9798a') throw new Error('exp(-h/0.15) unexpected: ' + exp015);

const outDir = path.join(__dirname, 'expect');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 't023_exp.json');
const text = '[' + rows.map(r => '["' + r[0] + '","' + r[1] + '"]').join(',') + ']';
fs.writeFileSync(outFile, text);
console.log('rows=' + rows.length + ' bytes=' + text.length);
console.log('-h/0.15 arg=' + hex(argTau015) + ' exp=' + exp015);
console.log('-h/0.9  arg=' + hex(argTau09) + ' exp=' + exp09);
if (text.length > 8 * 1024 * 1024) { console.error('FILE TOO LARGE'); process.exit(1); }
