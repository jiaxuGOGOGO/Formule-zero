'use strict';
/* T-023 diagnostic: compare the car-parameter literals hard-coded in MultiTickProbeV6.cs (P_* / S_* / SL_* ... consts) with the REAL engine's values, bit by bit.
 * Real values come from the engine (player().P, M2.SURFACE, M2.SLIDE, M2.WEAR, M2.G1, M2.DIRTY, M2.DRAFT, M2.TRACTION, M2.ENERGY).
 * V6 literals are parsed from the .cs source text with JS Number() = correctly-rounded, same as the C# compiler would produce (C# literal parse is exact on .NET/Mono compilers). */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));
const spec = M2.q11Duel.applyField(M2.q12Strategy.apply(Object.assign({}, Q, {
  parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42,
  wind_physics: false, fb13: false, q11_duel: true, q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
  q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
  track: 'loopGP', laps: 8, q18_flags: q18f }), null));
const d = new Driver(spec), r = d.run, P = r.player();
while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
const H = v => { f64[0] = v; return u64[0].toString(16).padStart(16, '0'); };
const src = fs.readFileSync(path.join(ROOT, '..', 'unity', 'Q18_Unity', 'Assets', 'Scripts', 'Editor', 'MultiTickProbeV6.cs'), 'utf8');
const lit = name => { const m = new RegExp(String.raw`(?:const double|,)\s*` + name + String.raw`\s*=\s*([-0-9.eE+]+)\s*[,;]`).exec(src); return m ? Number(m[1]) : undefined; };
const Pp = P.P;
const pairs = [
  ['P_wheelbase', Pp.wheelbase], ['P_t_build_s', Pp.t_build_s], ['P_grip', Pp.grip], ['P_wear_rate', Pp.wear_rate], ['P_downforce_k', P.q14Balance ? P.q14Balance.baseDownforce17 : Pp.downforce_k],
  ['P_drag_k', Pp.drag_k], ['P_accel_max', Pp.accel_max], ['P_power', Pp.power], ['P_gear', Pp.gear], ['P_v_rev', Pp.v_rev], ['P_rev_fade', Pp.rev_fade],
  ['P_brake_max', Pp.brake_max], ['P_decel_coast', Pp.decel_coast], ['P_roll', Pp.roll], ['P_scrub_k', Pp.scrub_k], ['P_v_eps', Pp.v_eps], ['P_rear_k', Pp.rear_k],
  ['P_diff_k', Pp.diff_k], ['P_kerb_rear', Pp.kerb_rear], ['P_brake_rear', Pp.brake_rear], ['P_kerb_pen', Pp.kerb_pen], ['P_grass_pen', Pp.grass_pen], ['P_brake_wear', Pp.brake_wear], ['P_draft_gain', Pp.draft_gain],
  ['S_grass_grip', M2.SURFACE.grass_grip], ['S_grass_roll', M2.SURFACE.grass_roll], ['S_grass_lin', M2.SURFACE.grass_lin], ['S_grass_ramp_v', M2.SURFACE.grass_ramp_v],
  ['DIRTY_loss', M2.DIRTY.loss], ['DAMAGE_aero_loss', M2.DAMAGE.aero_loss], ['DRAFT_max_reduction', M2.DRAFT.max_reduction], ['TRACTION_ur_cap', M2.TRACTION.ur_cap],
  ['EN_power_k', M2.ENERGY.power_k], ['EN_v_min', M2.ENERGY.v_min], ['EN_k_brake', M2.ENERGY.k_brake], ['EN_k_coast', M2.ENERGY.k_coast], ['EN_coast_v', M2.ENERGY.coast_v],
  ['G1_slip_cap', M2.G1.slip_cap], ['G1_grip_use_cap', M2.G1.grip_use_cap],
];
for (const k of ['gain', 'tau_up', 'tau_down', 'tau_cs', 'beta_ref', 'slide_drop', 'wear_rear', 'wear_from', 'lat_loss', 'drive_loss', 'ws_loss', 'drive_floor', 'scrub', 'k_wear', 'steer_couple', 'cs_frac', 'lat_share', 'spin_at', 'spin_rate', 'spin_decel', 'spin_end_v', 'spin_max', 'fade_v'])
  pairs.push(['SL_' + k, M2.SLIDE[k]]);
let bad = 0, miss = 0;
for (const [n, v] of pairs) {
  const l = lit(n);
  if (l === undefined) { miss++; console.log(n.padEnd(22), 'literal not found in V6 source (non-const / other form)'); continue; }
  if (H(l) !== H(v)) { bad++; console.log(n.padEnd(22), 'MISMATCH  V6 literal', H(l), l, '  engine', H(v), v); }
}
console.log('checked', pairs.length, 'constants:', bad, 'bit mismatches,', miss, 'not matched by the regex');
console.log('P_delta_max_rad engine=', H(Pp.delta_max_rad), ' atan(0.5)=', H(Math.atan(0.5)));
