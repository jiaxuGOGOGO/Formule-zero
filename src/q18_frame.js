/* Q18 order 1: presentation-only accumulator and pose interpolation. No simulation writes. */
(function (root) {
  'use strict';
  const M2 = root.M2;
  function budget(t, target, h, remaining, gapMs) {
    const debt = Math.max(0, target - t);
    if (gapMs > 250) return { target: t, dropped: debt, alpha: 0 };
    const ticks = Math.floor((debt + h * 1e-10) / h);
    const dropped = Math.max(0, ticks - Math.max(0, remaining)) * h;
    return { target: target - dropped, dropped, alpha: Math.max(0, Math.min(1, (debt - ticks * h) / h)) };
  }
  function poses(run) {
    const bc = M2.CAR_BODY.body_center[0];
    return { k: run.k, epoch: run.camEpoch, cars: run.cars.map(c => {
      const th = c.th + (c.beta || 0);
      return { id: c.id, x: c.x, y: c.y, th: c.th,
        bx: c.beta ? c.x + bc * Math.cos(c.th) - bc * Math.cos(th) : c.x,
        by: c.beta ? c.y + bc * Math.sin(c.th) - bc * Math.sin(th) : c.y,
        bth: c.crash ? c.crash.dir + c.crash.yaw : th };
    }) };
  }
  function interpolate(snap, prev, alpha) {
    if (!prev || prev.k !== snap.k - 1 || prev.epoch !== snap.camEpoch) return snap;
    const a = Math.max(0, Math.min(1, alpha)), wrap = x => Math.atan2(Math.sin(x), Math.cos(x));
    return Object.assign({}, snap, { cars: snap.cars.map(c => {
      const p = prev.cars.find(p => p.id === c.id); if (!p) return c;
      const o = Object.assign({}, c);
      for (const k of ['x', 'y', 'bx', 'by']) o[k] = p[k] + (c[k] - p[k]) * a;
      for (const k of ['th', 'bth']) o[k] = p[k] + wrap(c[k] - p[k]) * a;
      return o;
    }) });
  }
  M2.q18Frame = { budget, poses, interpolate };
})(typeof globalThis !== 'undefined' ? globalThis : this);
