/* 补2+补3：浏览器控制台检测脚本
 * 打开游戏页面，等比赛开始（6车同屏），按 F12 → Console → 粘贴执行 */

// === 补2: 绘制调用实测 ===
console.log('=== 补2: 绘制调用 ===');
var ri = M2.render3d.info();
console.log('draw_calls: ' + ri.draw_calls);
console.log('triangles: ' + ri.triangles);
console.log('meshes: ' + ri.meshes);
console.log('NOTE: 8 个新 ARC 占位件是空 Group，不增加 draw call');
console.log('预算: ~18 call/车 × 6 = ~108');

// === 补3: 枢轴坐标表 ===
console.log('\n=== 补3: 枢轴坐标表 ===');
var ARC = M2.car3d.ARC_PARTS;
console.log('契约 JSON pivot:');
console.table(ARC.map(function(p) {
  return { name: p.name, px: p.pivot[0], py: p.pivot[1], pz: p.pivot[2], axis: p.axis, driver: p.driver };
}));

// 尝试获取运行时 parts
var peek = window.__m2 && window.__m2.peek();
if (peek) {
  console.log('\n运行时 parts 检查:');
  // render3d 的车辆对象
  var r3info = M2.render3d.info();
  console.log('render3d meshes: ' + r3info.meshes + ', draw_calls: ' + r3info.draw_calls);
}

console.log('\n指令: 在地址栏加 ?arc=parts 可看爆炸图+枢轴指示器');
