// T-022: tick 86 lat 差 1 ulp 的拆解（JS 侧）。取 ref 的 x/y/th，复算 _postGrid 的 nearest(bodyCenter)，打印每个中间量的 hex。
'use strict';
const fs = require('fs'), path = require('path');
const ref = fs.readFileSync(path.join(__dirname, 't004_state_run1.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
const hx = v => { const b = Buffer.alloc(8); b.writeDoubleBE(v); return b.toString('hex'); };
const r = ref[86];
const x = r.x, y = r.y, th = r.th;
const bcx = x + 0.5 * Math.cos(th) - 0 * Math.sin(th), bcy = y + 0.5 * Math.sin(th) + 0 * Math.cos(th);
console.log('x,y,th', x, y, th, hx(th));
console.log('cos(th)', Math.cos(th), hx(Math.cos(th)), ' sin(th)', Math.sin(th), hx(Math.sin(th)));
console.log('bodyCenter', bcx, hx(bcx), bcy, hx(bcy));
// S0 直道: lat = -dx*ty + dy*tx, 但 nearest 用 poseAt(s)+投影: 取 s 对应点
console.log('ref s', r.s, hx(r.s), ' ref lat', r.lat, hx(r.lat));
// nearest() 在 S0 (th0=0, tx=1, ty=0): u = dx*tx+dy*ty = bcx ; q = poseAt(u) = (u, 0, th0=0); lat = -(qx-x)*sin(0)+(qy-y)*cos(0)
const u = bcx * 1 + bcy * 0;
const qx = 0 + u * 1, qy = 0 + u * 0, qth = 0;
const lat = -(bcx - qx) * Math.sin(qth) + (bcy - qy) * Math.cos(qth);
console.log('u', u, hx(u), ' lat(recomputed)', lat, hx(lat));
console.log('prim at s:', 'S0 if s<=245');
