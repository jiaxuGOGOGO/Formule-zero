'use strict';
const assert = require('node:assert/strict');
const { M2 } = require('../tests/load');
require('../src/q18_frame');
const H = M2.TIME.h_s, F = M2.q18Frame;
let b = F.budget(0, 10 * H + H / 2, H, 4, 90);
assert.ok(Math.abs(b.target - 4.5 * H) < 1e-15);
assert.ok(Math.abs(b.dropped - 6 * H) < 1e-15);
assert.ok(Math.abs(b.alpha - .5) < 1e-12);
b = F.budget(0, .3, H, 4, 300);
assert.equal(b.target, 0); assert.equal(b.dropped, .3);
b = F.budget(1, 1 + 2.5 * H, H, 1, 20);
assert.ok(b.target <= 1 + 1.5 * H + 1e-15);
const p = { id: 'P', x: 0, y: 2, bx: 4, by: 6, th: Math.PI - .1, bth: -Math.PI + .1 };
const c = { id: 'P', x: 2, y: 4, bx: 6, by: 8, th: -Math.PI + .1, bth: Math.PI - .1 };
const snap = { k: 2, camEpoch: 1, cars: [c] }, prev = { k: 1, epoch: 1, cars: [p] };
const before = JSON.stringify(snap), out = F.interpolate(snap, prev, .5);
assert.deepEqual([out.cars[0].x, out.cars[0].y, out.cars[0].bx, out.cars[0].by], [1, 3, 5, 7]);
assert.ok(Math.abs(Math.abs(out.cars[0].th) - Math.PI) < 1e-12);
assert.ok(Math.abs(Math.abs(out.cars[0].bth) - Math.PI) < 1e-12);
assert.equal(JSON.stringify(snap), before);
assert.equal(F.interpolate(snap, { ...prev, epoch: 0 }, .5), snap);
assert.equal(F.interpolate(snap, { ...prev, k: 0 }, .5), snap);
// Real track geometry with a no-op raster surface: a stationary camera must not rebake.
require('../src/render2d');
function context() {
  return new Proxy({ getTransform: () => ({ a: 1, b: 0, c: 0, d: 1 }), measureText: () => ({ width: 0 }) },
    { get: (o, k) => k in o ? o[k] : () => {} });
}
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: context }) };
const T = M2.tracks.gpSpielberg, cam = { ppu: 40, cx: 0, cy: 0, cyOffPx: 0,
  toScreen(x, y) { return [960 + 40 * (x - this.cx), 540 - 40 * M2.camConst.SIN_E * (y - this.cy)]; }, heightPx: h => h * 40 };
const ctx = context(), empty = { cars: [], passes: 0 };
M2.render2d.draw(ctx, cam, T, empty, { plain: true, staticLayer: true });
const baked = M2.render2d.staticStats();
assert.ok(baked.bakes > 0);
M2.render2d.draw(ctx, cam, T, empty, { plain: true, staticLayer: true });
assert.deepEqual(M2.render2d.staticStats(), baked);
cam.cx += .01;
M2.render2d.draw(ctx, cam, T, empty, { plain: true, staticLayer: true });
assert.deepEqual(M2.render2d.staticStats(), baked);
delete globalThis.document;
console.log('ORDER1_UNIT_PASS: four-step budget, tab-return reset, shortest-arc six-field interpolation, immutable snapshot');
console.log('ORDER1_STATIC_PASS: gpSpielberg tiles reused across stationary and translated frames');
