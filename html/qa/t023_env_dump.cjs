'use strict';
/* T-023 step A: dump the REAL engine's R12 envelope (E = r.r11.env) as bit patterns, plus a dense deterministic sample of
 * vSafeUi(E,s,ui) / kapAt(E,s) so the C# port can be compared bit-for-bit (never decimal text).
 * Usage: node qa/t023_env_dump.cjs  -> qa/expect/t023_env_dump.json
 *   { n, ds, total, vin/vopt/vout/kap: [8-digit hex of the float32 bits], P: {grip, downforce_k, v_rev}, samples: [[sHex, uiHex, vSafeUiHex, kapHex], ...] } */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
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
const E = r.r11.env, I = M2.q18R11._int;
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
const h32 = v => { f32[0] = v; return u32[0].toString(16).padStart(8, '0'); };
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
const h64 = v => { f64[0] = v; return u64[0].toString(16).padStart(16, '0'); };
const arr = a => Array.from(a, h32);
const samples = [];
const UIS = [0, 0.5, 1, -1, 0.3, -0.7];
const TOTAL = r.T.TOTAL;
for (let j = 0; ; j++) {
  const s = j * 0.37;
  if (s > TOTAL + 200) break;
  for (const ui of UIS) samples.push([h64(s), h64(ui), h64(I.vSafeUi(E, s, ui)), h64(I.kapAt(E, s))]);
}
const out = { n: E.n, ds: E.ds, total: h64(TOTAL), P: { grip: h64(P.P.grip), downforce_k: h64(P.P.downforce_k), v_rev: h64(P.P.v_rev) },
  vin: arr(E.vin), vopt: arr(E.vopt), vout: arr(E.vout), kap: arr(E.kap), samples };
const p = path.join(__dirname, 'expect', 't023_env_dump.json');
fs.writeFileSync(p, JSON.stringify(out) + '\n');
console.log('wrote', p, 'n=', E.n, 'samples=', samples.length, 'sha256=', crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));
console.log('P.grip=', P.P.grip, 'downforce_k=', P.P.downforce_k, 'v_rev=', P.P.v_rev, ' TOTAL=', TOTAL);
console.log('vin[250..262]=', Array.from(E.vin.slice(250, 262)).join(' '));
