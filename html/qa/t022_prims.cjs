// T-022: 导出 loopGP 每个 prim 的几何量(JS 引擎真实 T.prims)，供 C# 赛道模块逐位对比。只作期望值。
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
const T = M2.tracks.loopGP;
const rows = T.prims.map(p => ({ id: p.id, kind: p.kind, x0: p.x0, y0: p.y0, th0: p.th0, s0: p.s0, s1: p.s1, length: p.length, x1: p.x1, y1: p.y1, th1: p.th1,
  tx: p.tx === undefined ? null : p.tx, ty: p.ty === undefined ? null : p.ty, cx: p.cx === undefined ? null : p.cx, cy: p.cy === undefined ? null : p.cy,
  alpha0: p.alpha0 === undefined ? null : p.alpha0, R: p.R === undefined ? null : p.R, sg: p.sg === undefined ? null : p.sg, ang: p.ang === undefined ? null : p.ang }));
fs.writeFileSync(path.join(__dirname, 'expect', 't022_prims.json'), JSON.stringify({ TOTAL: T.TOTAL, HW: T.HW, prims: rows }) + '\n');
console.log('prims', rows.length, 'TOTAL', T.TOTAL, 'HW', T.HW);
