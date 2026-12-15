'use strict';
/* T-023 diagnostic (pure arithmetic, no engine): recompute JS's `resist` at the tick-581 entry state with the JS expression order, and with
 * the C# expression order, from the entry state recorded by t023_step_probe.cjs (bit patterns).  Shows whether operation ORDER explains the 1-ulp. */
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
const B = h => { u64[0] = BigInt('0x' + h); return f64[0]; };
const H = v => { f64[0] = v; return u64[0].toString(16).padStart(16, '0'); };
const v = B('402fa1f0c035a198'), r12Scrub = B('3fe92f519fd01fa9'), r11Runoff = B('4028000000000000'), r12DragK = B('3fe8f5c28f5c28f6');
const drag_k = B('3f6e14bdfd2630ee'), roll = 0.3, draft = 0, r12DraftK = 1.4, maxRed = 0.30, grass_roll = 3.0, grass_lin = 0.6, ramp = 1.5, n4 = 0;
const scrub_k = 1.5, SLscrub = 0.8, sb = Math.min(1, Math.abs(B('3f34f16ec4624918')) / 0.5), slipC = 0, out = 0;
const dr = 1 - Math.min(0.6, maxRed * 1 * 1 * r12DraftK * draft);
// JS source order (sim.js:410):  q * ((dragK * (drag_k*v*v*(1 - red) * (sdr?..:1)) + roll) + grass + scrub_k*slipC + SL.scrub*sb + spin + runoff + r12Scrub
const jsFirst = 1.10 * (r12DragK * (drag_k * v * v * dr * 1) + roll);
const js = jsFirst + (grass_roll * Math.min(1, v / ramp) + grass_lin * v) * n4 + scrub_k * slipC + SLscrub * sb + 0 + (r11Runoff && out > 0.5 ? (out - 0.5) / 3.5 * r11Runoff : 0) + (r12Scrub || 0);
console.log('JS-order resist =', H(js), js, '  (first term', H(jsFirst), ')');
// sdr factor: JS multiplies by (sdr ? 1 + BT.sd_drag*sdr : 1) INSIDE the drag product: drag_k*v*v*(1-red)*(sdrfactor)
// C# has (P_drag_k * v * v * (1.0 - red)) without the factor.  1 * x == x exactly, so no change.
console.log('sb=', sb, ' dr=', dr);
// ---- decompose: which operand order reproduces the C# value 3ffe7d9fc7517d78 ?
const t1 = 1.10 * (r12DragK * (drag_k * v * v * dr) + roll);
const gr = (grass_roll * Math.min(1, v / ramp) + grass_lin * v) * n4;
const a = t1 + gr, b = a + scrub_k * slipC, c1 = b + SLscrub * sb, d1 = c1 + 0, e1 = d1 + 0, f1 = e1 + r12Scrub;
console.log('step-by-step JS order:', H(t1), H(a), H(b), H(c1), H(f1));
// C# source as written: (q * (dragK*(...) + roll)) + grass + scrub_k*slipC + SL_scrub*sb + spin + runoff + r12Scrub   -- the same left-assoc order
// but C# `1.10` literal: (C_q11Physics ? 1.10 : 1.0) * (...)  vs JS (c.q11Physics ? 1.10 : 1) * (...)  -- same.
// Try the alternative: r12Scrub added into the first group (i.e. JS precedence puts `+ P.roll` INSIDE the q-product)
const alt = 1.10 * ((r12DragK * (drag_k * v * v * dr) + roll)) ;
console.log('1.10*(...) =', H(alt));
// ---- what must C#'s sb / terms be to give 3ffe7d9fc7517d78 ?
const sbJS = Math.min(1, Math.abs(B('3f34f16ec4624918')) / 0.5);
console.log('sb (JS)=', H(sbJS), ' SL.scrub*sb=', H(0.8 * sbJS), ' c1 with exact add order');
// try permutations of the 4 trailing adds (all left-assoc starting from t1) and see which give ...78
const terms = { grass: gr, scrubk: scrub_k * slipC, slscrub: SLscrub * sbJS, spin: 0, runoff: 0, r12: r12Scrub };
const names = Object.keys(terms);
const perms = (arr) => arr.length <= 1 ? [arr] : arr.flatMap((x, i) => perms(arr.filter((_, j) => j !== i)).map(p => [x, ...p]));
const seen = {};
for (const p of perms(names)) { let s = t1; for (const k of p) s = s + terms[k]; (seen[H(s)] = seen[H(s)] || []).push(p.join('>')); }
for (const k of Object.keys(seen)) console.log(k, seen[k].length, 'orders; e.g.', seen[k][0]);
// also: add the six terms first, then add t1 last
let s2 = 0; for (const k of names) s2 += terms[k]; console.log('terms-first-then-t1:', H(t1 + s2), H(s2 + t1));
