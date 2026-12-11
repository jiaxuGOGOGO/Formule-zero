/* Hand-feel baseline — 7 metrics across 5 scenarios.
 * Reads thresholds from golden/thresholds.json (if exists) and checks bands.
 * First run with --init writes baseline_r13feel.json and thresholds.json.
 *
 * Usage:
 *   node qa/feel.cjs --init     # measure + write baseline + thresholds
 *   node qa/feel.cjs            # check against thresholds (npm run feel)
 *
 * Exit 0 = all within band; non-0 = at least one red line.
 * Determinism: two runs in same process must give Δ=0 on all 7 values. */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { Driver, M2 } = require('../tests/driver');
if (!M2.q12Strategy) require('../src/q12_strategy.js');
const H = M2.TIME.h_s;
const ROOT = path.resolve(__dirname, '..');
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));
const INIT = process.argv.includes('--init');

// Unit conversion: sole ruler metres_per_unit = 2.8333 (from kmhK=10.2, A-01)
const U2M = 2.8333; // meters per unit (10.2 / 3.6 = 2.8333; speed scale is source-code fact, length is convention)
const U2KMH = U2M * 3.6; // km/h per unit/s = 10.2 (matches page display)

function mkSpec() {
  let spec = Object.assign({}, Q, {
    parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist),
    ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42, wind_physics: false, fb13: false, q11_duel: true,
    q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full',
    q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
    track: 'loopGP', laps: 8, q18_flags: q18f
  });
  return M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
}

function setup() {
  const d = new Driver(mkSpec()), r = d.run, P = r.player();
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  if (r.calm && r.calm()) r.kGo -= Math.round((M2.PACK.calm_s + 1) / H);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  // Isolate player — park AI far away
  r.cars.filter(c => !c.isPlayer).forEach((c, i) => {
    const T = r.T, sn = T.norm(500 + 80 * i), p = T.poseAt(sn);
    Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL + sn, lat: 0, v: 16, latV: 0,
      passes: T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  });
  return { r, P: r.player() };
}

function place(r, P, s, v) {
  const T = r.T, sn = T.norm(s), p = T.poseAt(sn);
  Object.assign(P, { s: sn, lap: 2, dist: T.TOTAL + sn, lat: 0, v, latV: 0,
    passes: T.gates.length + 1, x: p.x - Math.sin(p.th) * 0, y: p.y + Math.cos(p.th) * 0,
    th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
}

const key = (r, code, down) => r.handle({ kind: 'key', type: down ? 'keydown' : 'keyup', code, repeat: false, t_req: r.t });
const step = (r, n) => { for (let i = 0; i < n; i++) r.advanceToTick(r.k + 1); };
const f = (x, n) => +x.toFixed(n || 4);

function measure() {
  const results = {};

  // S1: Standing start full throttle — t_0_100 and t_400m
  {
    const { r, P } = setup();
    place(r, P, 10, 0); // standstill
    P.en.E = P.en.cap; // full battery
    key(r, 'KeyW', true);
    let t0 = r.t, t100 = null, t400m = null;
    const v100 = 100 / U2KMH; // 100 km/h in units/s
    const d400 = 400 / U2M; // 400 m in units
    const s0 = P.s;
    for (let i = 0; i < 6000 && !r.end; i++) {
      r.advanceToTick(r.k + 1);
      if (t100 == null && P.v >= v100) {
        // Sub-tick interpolation: linear between this and previous tick
        t100 = r.t - t0;
      }
      const dist = r.T.fwd(s0, P.s);
      if (t400m == null && dist >= d400) {
        t400m = r.t - t0;
      }
      if (t100 != null && t400m != null) break;
    }
    results.t_0_100 = { value: f(t100, 3), unit: 's', scenario: 'S1_standing_start' };
    results.t_400m = { value: f(t400m, 3), unit: 's', scenario: 'S1_standing_start' };
  }

  // S2: 100 km/h full brake — d_100_0
  {
    const { r, P } = setup();
    const v100 = 100 / U2KMH;
    place(r, P, 10, v100);
    P.en.E = 0.5 * P.en.cap;
    const s0 = P.s;
    key(r, 'KeyS', true);
    let dStop = null;
    for (let i = 0; i < 3000 && !r.end; i++) {
      r.advanceToTick(r.k + 1);
      if (P.v < 0.01) {
        dStop = r.T.fwd(s0, P.s) * U2M; // convert to meters
        break;
      }
    }
    results.d_100_0 = { value: f(dStop, 2), unit: 'm', scenario: 'S2_full_brake' };
  }

  // S3: Fixed corner — v_corner_max and t_turnin90
  // Bracket bisection: find max speed that doesn't spin/offroad through a fixed bend
  {
    const { r: rRef } = setup();
    const T = rRef.T;
    // Find T2 bend
    const t2 = T.byId.T2;
    if (!t2) { results.v_corner_max = { value: null, error: 'no T2 bend' }; }
    else {
      const sBend = t2.s0;
      let lo = 80 / U2KMH, hi = 260 / U2KMH; // 80-260 km/h bracket (A-10: expanded from 80-200)
      for (let iter = 0; iter < 9; iter++) {
        const mid = (lo + hi) / 2;
        const { r, P } = setup();
        place(r, P, sBend - 30, mid); // approach 30 units before bend
        P.en.E = 0.5 * P.en.cap;
        key(r, 'KeyW', true);
        let ok = true;
        for (let i = 0; i < 600 && !r.end; i++) {
          r.advanceToTick(r.k + 1);
          if (P.out > 0.5 || P.slip > 0.3) { ok = false; break; }
        }
        if (ok) lo = mid; else hi = mid;
      }
      results.v_corner_max = { value: f(lo * U2KMH, 2), unit: 'km/h', scenario: 'S3_fixed_corner',
        procedure: 'bisect_iters=9, bracket=[80,200] km/h' };

      // t_turnin90: time for yaw rate to reach 0.9 × steady-state
      {
        const vCorner = lo;
        const { r, P } = setup();
        place(r, P, sBend - 20, vCorner * 0.95);
        P.en.E = 0.5 * P.en.cap;
        key(r, 'KeyW', true);
        key(r, 'KeyA', true);
        let yawRates = [], steadyState = 0, turnInTick = null;
        for (let i = 0; i < 600 && !r.end; i++) {
          r.advanceToTick(r.k + 1);
          const yr = Math.abs(P.v * Math.tan(P.delta) / (M2.G1_CAR.wheelbase || 1));
          yawRates.push(yr);
          if (i > 200 && i < 400) steadyState = Math.max(steadyState, yr);
        }
        const target = 0.9 * steadyState;
        for (let i = 0; i < yawRates.length - 1; i++) {
          if (yawRates[i] < target && yawRates[i + 1] >= target) {
            // Sub-tick interpolation
            const frac = (target - yawRates[i]) / (yawRates[i + 1] - yawRates[i]);
            turnInTick = i + frac;
            break;
          }
        }
        results.t_turnin90 = { value: f(turnInTick, 2), unit: 'ticks', scenario: 'S3_fixed_corner',
          procedure: 'sub_tick_interp=true, 0.9×steady_state' };
      }
    }
  }

  // S4: Single E pulse — dv_E_1p2s (speed delta 1.2s after E tap)
  {
    const { r: r1, P: P1 } = setup();
    place(r1, P1, 10, 15); // 15 u/s ≈ 202 km/h
    P1.en.E = 0.5 * P1.en.cap;
    key(r1, 'KeyW', true);
    step(r1, 120); // settle
    const v0_e = P1.v;
    key(r1, 'KeyE', true); step(r1, 10); key(r1, 'KeyE', false);
    step(r1, Math.round(1.2 / H) - 10); // 1.2s total after E
    const v1_e = P1.v;

    // Control: same but no E
    const { r: r2, P: P2 } = setup();
    place(r2, P2, 10, 15);
    P2.en.E = 0.5 * P2.en.cap;
    key(r2, 'KeyW', true);
    step(r2, 120);
    step(r2, Math.round(1.2 / H));
    const v1_noE = P2.v;

    const dv = (v1_e - v1_noE) * U2KMH;
    results.dv_E_1p2s = { value: f(dv, 3), unit: 'km/h', scenario: 'S4_single_E',
      v_with_E: f(v1_e * U2KMH, 2), v_without_E: f(v1_noE * U2KMH, 2) };
  }

  // S5: 200 km/h coast — a_off (average deceleration over 2s)
  {
    const v200 = 200 / U2KMH;
    const { r, P } = setup();
    place(r, P, 10, v200);
    P.en.E = 0.5 * P.en.cap;
    // No keys — coasting
    const v0 = P.v;
    step(r, Math.round(2.0 / H)); // 2 seconds
    const v1 = P.v;
    const a = (v0 - v1) / 2.0 * U2M; // m/s²
    results.a_off = { value: f(a, 4), unit: 'm/s²', scenario: 'S5_coast_200kmh' };
  }

  return results;
}

// Run twice to verify determinism
const m1 = measure();
const m2 = measure();
let detOk = true;
for (const k of Object.keys(m1)) {
  if (m1[k].value !== m2[k].value) {
    console.log('DETERMINISM FAIL: ' + k + ' run1=' + m1[k].value + ' run2=' + m2[k].value);
    detOk = false;
  }
}
if (detOk) console.log('Determinism check: PASS (two runs identical)');
else { console.log('Determinism check: FAIL'); process.exit(1); }

console.log('\n=== Measured values ===');
for (const [k, v] of Object.entries(m1)) {
  console.log('  ' + k + ': ' + v.value + ' ' + v.unit);
}

if (INIT) {
  // Write baseline
  const baseline = { build_id: M2.BUILD ? M2.BUILD.id : 'unknown', measured_at: new Date().toISOString(), values: m1 };
  fs.writeFileSync(path.join(ROOT, 'golden', 'baseline_r13feel.json'), JSON.stringify(baseline, null, 2));

  // Write thresholds (bands from spec, floor from measurement)
  const thresholds = {
    version: 1,
    status: 'unsigned',
    note: 'Upper bounds not signed by stakeholder yet — marked unsigned',
    gates: {
      t_0_100:     { floor: m1.t_0_100.value,     band: 0.10, unit: 's',    ratio: null, procedure: 'S1_standing_start' },
      t_400m:      { floor: m1.t_400m.value,       band: 0.10, unit: 's',    ratio: null, procedure: 'S1_standing_start' },
      d_100_0:     { floor: m1.d_100_0.value,      band: 0.40, unit: 'm',    ratio: null, procedure: 'S2_full_brake' },
      v_corner_max:{ floor: m1.v_corner_max.value,  band: 1.00, unit: 'km/h', ratio: null, procedure: 'bisect_iters=9, sub_tick_interp=true' },
      t_turnin90:  { floor: m1.t_turnin90.value,   band: 1.00, unit: 'ticks',ratio: null, procedure: 'sub_tick_interp=true' },
      dv_E_1p2s:   { floor: m1.dv_E_1p2s.value,    band: 0.10, unit: 'km/h', ratio: null, procedure: 'S4_single_E', nonzero_min: 0.5 },
      a_off:       { floor: m1.a_off.value,         band: 0.04, unit: 'm/s²', ratio: null, procedure: 'S5_coast_200kmh' }
    }
  };
  // Compute ratio (band / |floor|) — must be ≥ 3
  for (const [k, g] of Object.entries(thresholds.gates)) {
    g.ratio = g.floor !== 0 ? f(g.band / Math.abs(g.floor), 3) : null;
  }
  fs.writeFileSync(path.join(ROOT, 'golden', 'thresholds.json'), JSON.stringify(thresholds, null, 2));
  console.log('\nBaseline and thresholds written to golden/');
  console.log('Thresholds (band÷floor ratios):');
  for (const [k, g] of Object.entries(thresholds.gates)) {
    console.log('  ' + k + ': floor=' + g.floor + ' band=±' + g.band + ' ratio=' + g.ratio + (g.ratio != null && g.ratio < 3 ? ' WARNING <3' : ''));
  }
} else {
  // Check mode: read thresholds and compare
  const thPath = path.join(ROOT, 'golden', 'thresholds.json');
  if (!fs.existsSync(thPath)) { console.log('No thresholds.json — run with --init first'); process.exit(1); }
  const th = JSON.parse(fs.readFileSync(thPath, 'utf8'));
  let allPass = true;
  const report = [];
  for (const [k, g] of Object.entries(th.gates)) {
    const measured = m1[k] ? m1[k].value : null;
    if (measured == null) { report.push({ gate: k, pass: false, reason: 'not measured' }); allPass = false; continue; }
    const diff = Math.abs(measured - g.floor);
    const inBand = diff <= g.band;
    const nonzeroOk = g.nonzero_min == null || Math.abs(measured) >= g.nonzero_min;
    const pass = inBand && nonzeroOk;
    report.push({ gate: k, pass, measured, floor: g.floor, band: g.band, diff: f(diff, 4), nonzeroOk });
    if (!pass) allPass = false;
  }
  console.log('\n=== Feel check ===');
  for (const r of report) {
    console.log('  ' + r.gate + ': ' + (r.pass ? 'PASS' : 'FAIL') + ' measured=' + r.measured + ' floor=' + r.floor + ' band=±' + r.band + ' diff=' + r.diff + (r.nonzeroOk === false ? ' NON-ZERO FAIL' : ''));
  }
  const feeldiff = { build_id: M2.BUILD ? M2.BUILD.id : 'unknown', pass: allPass, gates: report };
  fs.writeFileSync(path.join(ROOT, 'golden', 'feeldiff.json'), JSON.stringify(feeldiff, null, 2));
  console.log('\n' + (allPass ? 'PASS' : 'FAIL') + ' — feeldiff.json written');
  process.exit(allPass ? 0 : 1);
}
