'use strict';
/* T-025 probe (real engine only, read-only): which `s` does q18_r12.js playerCtl feed to kapAt (-> ins), relative to what t025_ctl7_dump.cjs
 * reconstructs (P.s before the advance)?  Wraps M2.q18R11._int.kapAt: the first call in each playerCtl whose 2nd arg equals the player's
 * CURRENT c.s is the `kap` of q18_r12.js:76.  Prints, for the listed ticks, the s seen by playerCtl, the s I reconstruct, and sign(kap) both ways.
 * Usage: node qa/t025_ins_probe.cjs <inputs.jsonl> <startS> <startV> <T0> <T1> */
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
const I = M2.q18R11._int, origKap = I.kapAt;   // q18R11._int is frozen: do not patch kapAt; trap S.hook (written at q18_r12.js:104, right after ins) instead
let tickNow = -1, seenS = null, seenKap = null, sEntry = null;
{ const S = r.r11; let hv = S.hook;
  Object.defineProperty(S, 'hook', { configurable: true, enumerable: true, get() { return hv; }, set(x) {
    if (seenS === null) { seenS = P.s; seenKap = origKap.call(I, S.env, P.s); }   // P.s at this instant == c.s that playerCtl just used for kap (q18_r12.js:76)
    hv = x; } }); }
let diffs = 0, n = 0;
for (let i = 0; i < 600 && !r.end; i++) {
  tickNow = i; seenS = null; seenKap = null; sEntry = P.s;
  if (byTick[i]) for (const e of byTick[i]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
  r.advanceToTick(r.k + 1);
  const mine = origKap.call(I, r.r11.env, sEntry);
  const sgnE = seenKap ? Math.sign(seenKap) : 0, sgnM = mine ? Math.sign(mine) : 0;
  if (i >= 6) { n++; if (sgnE !== sgnM) diffs++; }
  if (i >= T0 && i <= T1) console.log('tick ' + i + ' engine playerCtl s=' + (seenS === null ? 'n/a' : seenS.toFixed(6)) + ' ins=' + sgnE + ' | my sEntry=' + sEntry.toFixed(6) + ' ins=' + sgnM + (sgnE !== sgnM ? '   <-- DIFF' : ''));
}
console.log('ticks>=6 compared: ' + n + ', ins differs (engine playerCtl s vs reconstructed sEntry): ' + diffs);
