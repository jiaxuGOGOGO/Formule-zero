/* Q18 order 2: pure per-tick ownership. Timers/state are explicit inputs, never globals. */
(function(root) {
  'use strict';
  function arbitrate(player, ai, mode, tick) {
    const m = typeof mode === 'string' ? { pilot: mode } : mode;
    const source = m.takeover || m.pilot === 'player' ? 'player' : 'driver';
    const selected = source === 'player' ? player : ai;
    const clamp = (v, a, b) => Math.max(a, Math.min(b, Number.isFinite(v) ? v : 0));
    const out = { throttle: clamp(selected.throttle, 0, 1), brake: clamp(selected.brake, 0, 1), steer: clamp(selected.steer, -1, 1), source, tick };
    // One selected owner; transitions slew from the last emitted command, not AI+player summation.
    if (m.from && m.blendTicks > 0) {
      const u = clamp((tick - m.blendStart + 1) / m.blendTicks, 0, 1);
      for (const k of ['throttle', 'brake', 'steer']) out[k] = m.from[k] + (out[k] - m.from[k]) * u;
    }
    if (out.brake > 0) out.throttle = 0;
    return out;
  }
  const M2 = root.M2 || (root.M2 = {}); M2.arbitrate = arbitrate;
})(typeof globalThis !== 'undefined' ? globalThis : this);
