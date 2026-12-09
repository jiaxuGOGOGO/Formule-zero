/* Q18 R12.1 lab — fast race slices for direction finding (exact browser quick-race spec + R11 + R12).
 *   node qa/r121_lab.cjs <track> <laps> <script|off> [overrides JSON for M2.Q18R12] [seed]
 *   script = scripted active player (W, S at the brake point, inside key, E taps, covers peeks); off = hands-off (cruise / auto brake only).
 * Reports per-car pace (best / mean lap, top speed, tyre, parts, grip_use), field spread on the classification, position swaps,
 * time inside 1.0 s of the car ahead, side-by-side seconds, contacts (hands-off rear-ends by the player), duel events, energy account.
 * Hard step cap (maxSteps) -> never hangs. */
'use strict';
const T0 = Date.now();
const fs = require('fs'), path = require('path');
const { Driver, M2 } = require('../tests/driver');
require('../src/arbiter.js'); require('../src/q18_modes.js');
if (!M2.q12Strategy) require('../src/q12_strategy.js');
const a = process.argv.slice(2), TRACK = a[0] || 'gpSpielberg', LAPS = +(a[1] || 3), MODE = a[2] || 'script', OV = a[3] ? JSON.parse(a[3]) : {}, SEED = +(a[4] || 8);
const thaw = o => JSON.parse(JSON.stringify(o)), deepFreeze = o => { Object.freeze(o); for (const k of Object.keys(o)) if (o[k] && typeof o[k] === 'object' && !Object.isFrozen(o[k])) deepFreeze(o[k]); return o; };
if (Object.keys(OV).length) { const q = thaw(M2.Q18R12); for (const [k, v] of Object.entries(OV)) { if (v && typeof v === 'object' && !Array.isArray(v) && q[k] && typeof q[k] === 'object') Object.assign(q[k], v); else q[k] = v; } M2.Q18R12 = deepFreeze(q); }
const H = M2.TIME.h_s, D12 = M2.Q18R12;
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8'), Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(src)[1]);
let spec = Object.assign({}, Q, { parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: SEED, wind_physics: true, fb13: false, q11_duel: true,
  q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard', q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true,
  q18_r11: true, q18_r12: true, track: TRACK, laps: M2.Q18R11.laps });
spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
if (process.argv.includes('--q18-orders')) spec.q18_flags = M2.q18Flags.simSpec(M2.q18Flags.resolve());
const Dv = new Driver(spec), r = Dv.run, P = r.player(), T = r.T, f = (x, n = 2) => x == null || !Number.isFinite(x) ? null : +x.toFixed(n);
let ms = 0; const send = (down, code) => Dv.key(ms, down ? 'down' : 'up', code), held = {}, set = (code, on) => { if (!!held[code] === on) return; held[code] = on; send(on, code); };
const tick = () => { r.advanceToTick(r.k + 1); ms = r.t * 1000; };
const sg = (x, y) => { const g = T.fwd(x, y); return g > T.TOTAL / 2 ? g - T.TOTAL : g; };
const pieceOf = s => T.prims.find(p => s >= p.s0 && s < p.s0 + p.length) || T.prims[T.prims.length - 1];
const maxSteps = Math.round((LAPS * 70 + 40) / H); let steps = 0;
while (r.phase !== 'RUNNING' && steps++ < maxSteps) tick();
for (let i = 0; i < Math.round(0.12 / H); i++) tick();
const SCRIPT = /^script/.test(MODE);
if (SCRIPT) set('KeyW', true);
const st = {}; for (const c of r.cars) st[c.id] = { lap: r.lapOf(c) || 0, t0: null, laps: [], vmax: 0 };
const KH = [], CL = []; let cSeen = 0;
let brk = false, eUp = -1, eTaps = 0, cover = null, evSeen = 0, lowE = 0, lastOrder = null, swaps = 0, swapsPlayer = 0, within1 = 0, sideT = 0, nT = 0, spreadSum = 0, spreadMax = 0, gapSum = 0;
const lapsDone = () => (r.lapOf(P) || 0) - 1;
while (r.phase !== 'FINISHED' && !r.end && steps++ < maxSteps && lapsDone() < LAPS) {
  tick(); const S = r.r11; if (!S || r.phase !== 'RUNNING') continue;
  for (const c of r.cars) { const q = st[c.id], lap = r.lapOf(c) || 0; if (lap !== q.lap) { if (q.t0 != null) q.laps.push(f(r.t - q.t0)); q.t0 = r.t; q.lap = lap; } if (!c.pit) q.vmax = Math.max(q.vmax, c.v); }
  // field metrics (classification order)
  if (r.k % 12 === 0) { const cls = r.standings(), ord = cls.map(x => x.id).join(','); if (lastOrder && ord !== lastOrder) { swaps++; const pa = lastOrder.split(',').indexOf(P.id), pb = cls.findIndex(x => x.id === P.id); if (pa !== pb) swapsPlayer++; } lastOrder = ord;
    const run = r.cars.filter(c => !c.pit).sort((x, y) => y.dist - x.dist); if (run.length > 1) { const sp = run[0].dist - run[run.length - 1].dist; spreadSum += sp; spreadMax = Math.max(spreadMax, sp); let g = 0; for (let i = 1; i < run.length; i++) { const dg = run[i - 1].dist - run[i].dist; g += dg; if (dg / Math.max(8, run[i].v) < 1.0) within1++; } gapSum += g / (run.length - 1); }
    let side = false; for (const x of r.cars) for (const y of r.cars) if (x !== y && !x.pit && !y.pit && Math.abs(sg(x.s, y.s)) < 2.2 && Math.abs(x.lat - y.lat) > 0.6 && Math.abs(x.lat - y.lat) < 3.2) side = true; if (side) sideT++; nT++; }
  if (P.en && P.en.E < 0.25 * P.en.cap) lowE++;
  KH.push([r.t, S.held, P.ctrl ? P.ctrl.pedal : '-']); if (KH.length > 240) KH.shift();
  for (let i = cSeen; i < r.log.events.length; i++) { const e = r.log.events[i]; if (e.type !== 'contact' || (e.a !== P.id && e.b !== P.id)) continue; const o = r.cars.find(x => x.id === (e.a === P.id ? e.b : e.a)), g = sg(P.s, o.s), kh = KH[KH.length - 1];
    CL.push({ t: f(r.t, 1), with: o.id, playerBehind: g > 0, gap: f(g, 2), dv: f(P.v - o.v, 1), held: kh[1], pedal: kh[2], kind: e.kind, tier: e.tier, piece: pieceOf(P.s).id, latP: f(P.lat, 2), latO: f(o.lat, 2) }); } cSeen = r.log.events.length;
  if (!SCRIPT) continue;
  if (eUp >= 0 && r.k >= eUp) { send(false, 'KeyE'); eUp = -1; }
  if (P.pit) { set('KeyW', false); set('KeyS', false); brk = false; continue; }
  const s = P.s, p = pieceOf(s), arc = p.kind === 'A', heavy = arc && p.R <= D12.heavyR, into = arc ? T.fwd(p.s0, s) / p.length : 0;
  if (!brk && S.late) brk = true; if (brk && P.v <= (S.vAhead || 0) * 1.02) brk = false;
  let ahead = null; for (const o of r.cars) { if (o === P || o.pit) continue; const g = sg(s, o.s); if (g > 0 && (!ahead || g < ahead.g)) ahead = { o, g }; }
  const blocked = ahead && ahead.g < 4.5 && Math.abs(ahead.o.lat - P.lat) < M2.CAR_BODY.width + 0.15 && ahead.o.v < P.v + 0.5;
  const wOn = !brk && !blocked && (!heavy || (into > 0.55 && P.v <= (S.lastAutoV || 0) * 1.04)) && !(S.lock > 0);
  set('KeyS', brk); set('KeyW', wOn && !brk);
  for (let i = evSeen; i < r.log.events.length; i++) { const e = r.log.events[i]; if (e.type === 'q18r12_peek') cover = { side: e.side, until: r.t + 1.7, from: r.t + 0.45 }; } evSeen = r.log.events.length;
  const nxt = T.prims.find(q => q.kind === 'A' && T.fwd(s, q.s0) > 0 && T.fwd(s, q.s0) < 90); let A = false, Dk = false; if (cover && r.t > cover.until) cover = null;
  if (arc) { if (into < 0.8) { if (p.sg > 0) A = true; else Dk = true; } } else if (cover && r.t >= cover.from) { if (cover.side > 0) A = true; else Dk = true; }
  else if (nxt && T.fwd(s, nxt.s0) < 24) { if (nxt.sg > 0) A = true; else Dk = true; }
  else if (ahead && ahead.g < 16 && ahead.g > 2 && Math.abs(ahead.o.lat - P.lat) < 1.0) { if (P.lat < 2.4) A = true; else Dk = true; }
  set('KeyA', A && !Dk); set('KeyD', Dk && !A);
  const en = P.en, long = !arc && p.length > 70 && T.fwd(s, p.s0 + p.length) > 75 && T.fwd(p.s0, s) > 4;
  if (en && eUp < 0 && !(r.t < S.pulseUntil) && long && wOn && MODE !== 'scriptNoE' && en.E >= D12.eMinFrac * en.cap && (MODE === 'scriptHog' || S.ot || en.E > 0.75 * en.cap)) { send(true, 'KeyE'); eUp = r.k + Math.round(0.1 / H); eTaps++; }
}
const ev = r.log.events, n = (t, fn) => ev.filter(e => e.type === t && (!fn || fn(e))).length, mine = e => e.a === P.id || e.b === P.id;
const rearEndsByPlayer = ev.filter(e => e.type === 'contact' && mine(e)).length;
const cls = r.standings();
const cars = cls.map(x => { const c = r.cars.find(y => y.id === x.id), q = st[c.id], L = q.laps; return { pos: x.pos, id: c.id, who: c.ai && c.ai.drv ? c.ai.drv.who : 'PLAYER', best: L.length ? Math.min(...L) : null, mean: L.length ? f(L.reduce((u, w) => u + w, 0) / L.length) : null,
  vmax: f(q.vmax, 1), tyre: c.tyre, parts: c.cfg.config_id, grip_use: c.ai ? f(c.ai.lv.grip_use, 3) : null, rec: c.recoveries || 0 }; });
const means = cars.filter(c => c.mean != null && c.id !== P.id).map(c => c.mean);
console.log(JSON.stringify({ track: TRACK, laps: LAPS, mode: MODE, ov: OV, seed: SEED, simS: f(r.t, 1), wallS: f((Date.now() - T0) / 1000, 2), hung: steps >= maxSteps,
  field: { aiMeanLapSpreadS: means.length ? f(Math.max(...means) - Math.min(...means)) : null, spreadMeanM: f(spreadSum / Math.max(1, nT), 0), spreadMaxM: f(spreadMax, 0), meanGapM: f(gapSum / Math.max(1, nT), 1), within1sShare: f(within1 / Math.max(1, nT * (r.cars.length - 1))), sideBySideShare: f(sideT / Math.max(1, nT)), swaps, swapsPlayer },
  player: { pos: cars.find(c => c.id === P.id).pos, recoveries: r.recoveries, contacts: rearEndsByPlayer, rubs: n('contact', e => mine(e) && e.kind === 'rub'), wallTicks: S0(r.r11.wallN), lockups: n('q18r11_lockup'), eTaps, pulses: r.r11.pulseN, denied: r.r11.denyN, lowEShare: f(lowE / Math.max(1, r.k)), E_end: f(P.en.E / P.en.cap), used: f(P.en.used, 0), harvested: f(P.en.harvested, 0) },
  duel: { peeks: n('q18r12_peek'), slams: n('q18r8_blocked', e => e.r12), dummies: n('q18r12_dummy'), switchbacks: n('q18r12_switchback'), cracks: n('q18r12_crack'), nemesis: n('nemesis'), stamps: n('q18r7_outplay'), clears: n('q18r12_clear') },
  ghosts: { q16_ready: n('q16_ready'), q17_latch: n('q17_latch'), q17_latch_clear: n('q17_latch_clear'), apex: n('q18r10_apex_open'), r7_press: n('q18r7_press'), r7_window: n('q18r7_window') },
  aiRecovers: ev.filter(e => e.type === 'recover' || e.type === 'crash').map(e => [f(e.t, 1), e.type, e.car, e.why || '', e.s != null ? f(e.s, 0) : '']).slice(0, 8), contactLog: CL.slice(0, 12), playerRearEndsHandsOff: CL.filter(x => x.playerBehind && !(x.held & 1)).length, recAll: r.cars.reduce((u, c) => u + (c.recoveries || 0), 0), crashes: n('crash'), contactsAll: n('contact'), cars }));
function S0(x) { return x || 0; }
