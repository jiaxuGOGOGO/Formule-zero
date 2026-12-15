'use strict';
/* T-025 probe (real engine only, read-only): who writes r.r11.u around tick T0..T1 in a given window?
 * Same setup as t025_ctl7_dump.cjs. Installs a setter trap on S.u that prints the writer's stack and old/new value (hex).
 * Usage: node qa/t025_u_probe.cjs <inputs.jsonl> <startS> <startV> <T0> <T1> */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const [, , inputPath, START_S, START_V, T0s, T1s] = process.argv;
const SS = +START_S, SV = +START_V, T0 = +T0s, T1 = +T1s;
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
const byTick = {}; for (const e of inputs) (byTick[e.tick] = byTick[e.tick] || []).push(e);
const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer); const hx = v => { f64[0] = v; return u64[0].toString(16).padStart(16, '0'); };
const S = r.r11; let uVal = S.u, tickNow = -1;
Object.defineProperty(S, 'u', { configurable: true, enumerable: true, get() { return uVal; }, set(x) {
  if (tickNow >= T0 && tickNow <= T1) { const st = new Error().stack.split('\n').slice(2, 4).map(s => s.trim().replace(/\(.*[\\/]src[\\/]/, '(src/')).join(' <- ');
    console.log('tick=' + tickNow + ' S.u ' + hx(uVal) + ' -> ' + hx(x) + '  held=' + S.held + '  by ' + st); }
  uVal = x; } });
for (let i = 0; i <= T1 && !r.end; i++) {
  tickNow = i;
  if (byTick[i]) for (const e of byTick[i]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
  r.advanceToTick(r.k + 1);
}
