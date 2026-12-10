/* 任务4验证：故意改错一个 pivot，证明构建流程会拦截。
 * 步骤：
 *   1. 备份 src/car3d.js 中 RW_FLAP 的 pivot
 *   2. 改成错误值 [9.999, 0, 0]
 *   3. 运行 node tools/build.js → 预期失败（退出码非0）
 *   4. 恢复原值
 *   5. 再运行 node tools/build.js → 预期成功（退出码0）
 * 用法: node qa/arc_assert_gate_test.cjs
 * 退出码 0 = 测试通过（即"改错会拦、改回会过"）; 1 = 测试失败 */
'use strict';
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const CAR3D = path.join(ROOT, 'src', 'car3d.js');

// Read original
const original = fs.readFileSync(CAR3D, 'utf8');

// Find the RW_FLAP pivot line: pivot: [-0.180, 0, 0.500]
const PIVOT_ORIG = 'pivot: [-0.180, 0, 0.500]';
const PIVOT_BAD  = 'pivot: [9.999, 0, 0.500]';

if (!original.includes(PIVOT_ORIG)) {
  console.error('ERROR: cannot find original RW_FLAP pivot in car3d.js');
  process.exit(1);
}

let pass = true;

// === Step 1: Inject bad pivot ===
console.log('=== Step 1: 故意改错 RW_FLAP pivot → [9.999, 0, 0.500] ===');
const tampered = original.replace(PIVOT_ORIG, PIVOT_BAD);
fs.writeFileSync(CAR3D, tampered);

// === Step 2: Run build — expect FAILURE ===
console.log('\n=== Step 2: 运行 node tools/build.js — 期望失败 ===');
let buildFailed = false;
try {
  execSync('node tools/build.js', { cwd: ROOT, stdio: 'pipe', timeout: 30000 });
  console.log('ERROR: build succeeded when it should have failed!');
  pass = false;
} catch (e) {
  buildFailed = true;
  const stdout = e.stdout ? e.stdout.toString() : '';
  const stderr = e.stderr ? e.stderr.toString() : '';
  const output = stdout + '\n' + stderr;
  console.log('构建失败（符合预期）:');
  // Show relevant lines
  for (const line of output.split('\n')) {
    if (line.includes('FAIL') || line.includes('abort') || line.includes('pivot') || line.includes('RW_FLAP') || line.includes('ARC') || line.includes('build')) {
      console.log('  ' + line.trim());
    }
  }
  console.log('退出码: ' + (e.status || 'non-zero'));
}

// === Step 3: Restore original ===
console.log('\n=== Step 3: 恢复原始 pivot ===');
fs.writeFileSync(CAR3D, original);

// === Step 4: Run build again — expect SUCCESS ===
console.log('\n=== Step 4: 运行 node tools/build.js — 期望成功 ===');
let buildOk = false;
try {
  const out = execSync('node tools/build.js', { cwd: ROOT, stdio: 'pipe', timeout: 30000 });
  buildOk = true;
  const stdout = out.toString();
  for (const line of stdout.split('\n')) {
    if (line.includes('build') || line.includes('PASS') || line.includes('bytes')) {
      console.log('  ' + line.trim());
    }
  }
  console.log('构建成功（符合预期）');
} catch (e) {
  console.log('ERROR: build failed when it should have succeeded!');
  const stderr = e.stderr ? e.stderr.toString() : '';
  console.log(stderr.slice(0, 500));
  pass = false;
}

// === Result ===
console.log('\n=== 结果 ===');
console.log('改错后构建失败: ' + (buildFailed ? 'YES ✓' : 'NO ✗'));
console.log('改回后构建成功: ' + (buildOk ? 'YES ✓' : 'NO ✗'));
pass = pass && buildFailed && buildOk;
console.log(pass ? '\nPASS — 断言脚本成功拦截了错误的 pivot' : '\nFAIL');
process.exit(pass ? 0 : 1);
