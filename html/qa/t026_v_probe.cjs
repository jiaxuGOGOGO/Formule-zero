'use strict';
/* T-026 probe (real engine, read-only): why does the player's v turn from accelerating to decelerating at window 6 tick ~544 (pedal = throttle all along)?
 * Prints per tick: v, boost, draft, drive-side flags. Usage: node qa/t026_v_probe.cjs <inputs.jsonl> <S> <V> <T0> <T1> */
const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const [, , inputPath, SSs, SVs, T0s, T1s] = process.argv; const SS = +SSs, SV = +SVs, T0 = +T0s, T1 = +T1s;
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
const sn = r.T.norm(SS), pose = r.T.poseAt(sn);
Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: SV, latV: 0, passes: r.T.gates.length + 1, x: pose.x, y: pose.y, th: pose.th, spin: 0, out: 0, delta: 0, beta: 0 });
if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
P.en.E = 0.50 * P.en.cap;
const inputs = fs.readFileSync(path.resolve(inputPath), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const by = {}; for (const e of inputs) (by[e.tick] = by[e.tick] || []).push(e);
console.log('P.turbo=' + P.P.turbo + ' turbo_over=' + P.P.turbo_over + ' turbo_spool_s=' + P.P.turbo_spool_s + ' turbo_draft_k=' + P.P.turbo_draft_k + ' turbo_drop_s=' + P.P.turbo_drop_s);
for (let i = 0; i < 600 && !r.end; i++) {
  if (by[i]) for (const e of by[i]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
  r.advanceToTick(r.k + 1);
  if (i >= T0 && i <= T1) console.log('tick ' + i + ' v=' + P.v.toFixed(5) + ' boost=' + (P.boost || 0).toFixed(5) + " r8Rev=" + (P.r8Rev || 0) + ' draft=' + P.draft + ' pedal=' + (P.ctrl && P.ctrl.pedal) + ' tv=' + (P.ctrl && P.ctrl.tv) + ' q18Boost=' + (P.q18BoostUntilT > r.t) + ' deploy=' + (P.deploy ? 1 : 0) + ' enE=' + (P.en ? P.en.E.toFixed(3) : '-') + ' r12PulseK=' + (P.r12PulseK || 0) + ' dmgA=' + (P.dmgA || 0));
}
