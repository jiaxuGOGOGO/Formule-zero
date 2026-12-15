'use strict';
/* T-024 第 3 条（补充）：公式里"内联"的十进制字面量检查（t024_const_audit.cjs 只覆盖声明行里的常数）。
 * 做法：从 V6 / T023R12 的方法体里抽出所有十进制浮点字面量（去掉注释 / 字符串 / const|static readonly 声明行），
 *       再从真引擎的 JS 源码（sim.js / q13_tyres.js / q18_r11.js / q18_r12.js / q17_tune.js / q18_inputs.js / q14_balance.js / config.js）抽出所有数字字面量，
 *       按数值比较。C# 里有、JS 源码里一个都没有的字面量 = "JS 里可能是乘出来的 / 别处算出来的值，被 C# 写成了字面量"，是 P_drag_k 那类风险。
 * 这只能发现"JS 源码里根本没有这个字面量"；JS 里有同值字面量并不证明用在同一处（粗查，不是证明）。 */
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, '..', 'unity', 'Q18_Unity', 'Assets', 'Scripts', 'Editor');
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ').replace(/"(?:[^"\\]|\\.)*"/g, '""');
const numRe = /(?<![A-Za-z_0-9.])(\d+\.\d+(?:[eE][-+]?\d+)?|\d+[eE][-+]?\d+|\.\d+)(?![A-Za-z_0-9])/g;
const csFiles = ['MultiTickProbeV6.cs', 'T023R12.cs'];
const cs = new Map();   // value -> {text, where[]}
for (const f of csFiles) {
  const lines = strip(fs.readFileSync(path.join(DIR, f), 'utf8')).split('\n');
  lines.forEach((ln, i) => {
    if (/\b(const|static readonly)\s+(double|int)\b/.test(ln) || /T024Consts\.Get/.test(ln)) return;   // 声明行另有审计
    let m; numRe.lastIndex = 0;
    while ((m = numRe.exec(ln))) { const v = Number(m[1]); if (!cs.has(v)) cs.set(v, { text: m[1], where: [] }); cs.get(v).where.push(f + ':' + (i + 1)); }
  });
}
const jsFiles = ['sim.js', 'q13_tyres.js', 'q18_r11.js', 'q18_r12.js', 'q17_tune.js', 'q18_inputs.js', 'q14_balance.js', 'config.js', 'q18_r7.js'];
const js = new Set();
for (const f of jsFiles) {
  const t = strip(fs.readFileSync(path.join(ROOT, 'src', f), 'utf8')).replace(/'(?:[^'\\]|\\.)*'/g, "''");
  let m; const re = /(?<![A-Za-z_0-9.])(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+)(?![A-Za-z_0-9])/g;
  while ((m = re.exec(t))) js.add(Number(m[1]));
}
const missing = [...cs.entries()].filter(([v]) => !js.has(v) && !(v === 1 || v === 0));
const out = ['# T-024 内联字面量粗查（C# 公式里的十进制字面量 vs JS 源码字面量集合）', '',
  'C# 方法体内联字面量 ' + cs.size + ' 个（去重后）；其中 JS 源码里找不到同值字面量的：' + missing.length + ' 个。', ''];
for (const [v, o] of missing) out.push('- `' + o.text + '`（= ' + v + '）  出现在 ' + [...new Set(o.where)].slice(0, 6).join(', '));
console.log(out.join('\n'));
if (process.argv.includes('--write')) fs.writeFileSync(path.join(__dirname, 't024_inline_literals.txt'), out.join('\n') + '\n');
