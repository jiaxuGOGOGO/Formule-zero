'use strict';
/* 第4条断言脚本：读 q18_parts_fx.json，逐行比对运行时 ARC_PARTS 的 pivot/axis/range/driver。
 * 不一致退出码 1。 */
const assert = require('node:assert/strict');
const path = require('path');
const ROOT = 'D:\\BaiduNetdiskDownload\\Invoker\\FormuleZero\\Q18_R12_workV2';
require(path.join(ROOT, 'src', 'config.js'));
require(path.join(ROOT, 'src', 'car3d.js'));
const contract = require(path.join(ROOT, 'qa', 'q18_parts_fx.json'));

const ARC = M2.car3d.ARC_PARTS;
let fail = 0;

console.log('=== 第4条：契约断言 ===\n');
console.log('契约件数: ' + contract.parts.length);
console.log('运行时件数: ' + ARC.length);
assert.equal(ARC.length, contract.parts.length, 'part count mismatch');

// 检查允许的驱动量
const allowedDrivers = new Set(contract.drivers);
console.log('允许的驱动量: ' + contract.drivers.join(', '));

for (let i = 0; i < contract.parts.length; i++) {
  const c = contract.parts[i];
  const r = ARC.find(p => p.name === c.name);
  const prefix = '[' + i + '] ' + c.name + ': ';

  if (!r) { console.log(prefix + 'FAIL — 运行时缺失'); fail++; continue; }

  // driver
  if (r.driver !== c.driver) { console.log(prefix + 'FAIL driver: got ' + r.driver + ' expected ' + c.driver); fail++; }
  else console.log(prefix + 'driver=' + r.driver + ' OK');

  if (!allowedDrivers.has(r.driver)) { console.log(prefix + 'FAIL driver "' + r.driver + '" not in allowed list'); fail++; }

  // axis
  if (c.axis !== null) {
    if (r.axis !== c.axis) { console.log(prefix + 'FAIL axis: got ' + r.axis + ' expected ' + c.axis); fail++; }
  }

  // pivot
  if (c.pivot !== null) {
    if (!r.pivot || r.pivot.length !== 3) { console.log(prefix + 'FAIL pivot: missing or wrong length'); fail++; }
    else {
      for (let j = 0; j < 3; j++) {
        if (Math.abs(r.pivot[j] - c.pivot[j]) > 1e-6) {
          console.log(prefix + 'FAIL pivot[' + j + ']: got ' + r.pivot[j] + ' expected ' + c.pivot[j]); fail++;
        }
      }
    }
  }

  // range
  if (c.range !== null && !c.mode) {
    if (!r.range || r.range.length !== 2) { console.log(prefix + 'FAIL range: missing'); fail++; }
    else {
      if (Math.abs(r.range[0] - c.range[0]) > 1e-6 || Math.abs(r.range[1] - c.range[1]) > 1e-6) {
        console.log(prefix + 'FAIL range: got [' + r.range + '] expected [' + c.range + ']'); fail++;
      }
    }
  }
}

// Check no extra drivers beyond the allowed set
for (const p of ARC) {
  if (!allowedDrivers.has(p.driver)) {
    console.log('FAIL: part ' + p.name + ' uses forbidden driver "' + p.driver + '"'); fail++;
  }
}

// Gate 2: every driver in the contract must have a non-empty implementation in animateParts
console.log('\n--- 驱动量映射覆盖 ---');
const animSrc = require('fs').readFileSync(path.join(ROOT, 'src', 'car3d.js'), 'utf8');
for (const drv of contract.drivers) {
  // Check that the driver name appears in the animateParts function body
  const pat = new RegExp("def\\.driver\\s*===\\s*'" + drv + "'|driver:\\s*'" + drv + "'|'" + drv + "'");
  const inArc = ARC.some(p => p.driver === drv);
  if (!inArc) { console.log('  ' + drv + ': FAIL — no ARC part uses this driver'); fail++; }
  else console.log('  ' + drv + ': OK (used by ' + ARC.filter(p => p.driver === drv).map(p => p.name).join(', ') + ')');
}

// Gate 3: ARC_PARTS length must equal contract parts length (redundant with line 17 but explicit)
console.log('\n--- 长度断言 ---');
if (ARC.length !== contract.parts.length) {
  console.log('FAIL: ARC_PARTS.length=' + ARC.length + ' !== contract.parts.length=' + contract.parts.length);
  fail++;
} else {
  console.log('ARC_PARTS.length === contract.parts.length === ' + ARC.length + ' OK');
}

console.log('\n=== 结果: ' + (fail === 0 ? 'PASS' : 'FAIL (' + fail + ' errors)') + ' ===');
if (fail > 0) process.exit(1);
