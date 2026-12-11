/* Q18 R8 duel microscope. Places two (or three) cars before a corner, runs a short slice and prints what a human
 * actually cares about. Diagnostic sandbox for tuning: cars are PLACED (not a natural race), the player is scripted.
 *
 *   node qa/duel_lab.cjs                    whole default suite (target: a few seconds)
 *   node qa/duel_lab.cjs atk                only scenes whose name starts with "atk"
 *   node qa/duel_lab.cjs atk_T1_dive -v     one scene + 0.2 s tick trace
 *   node qa/duel_lab.cjs --mode=full        run on the R7 logic instead of R8 (comparison)
 *
 * Metrics (per scene):
 *   entryGapM -> apexGapM   gap when the window opened -> gap when the attacker reached the corner apex
 *   wheelToWheelSec         time with longitudinal body overlap AND the cars laterally clear of each other
 *   chopViolations          contacts between the two + squeezes (lateral gap closed below a body width while overlapped)
 *   repass / corners        lead changes after first contact range, and the corners during which they were wheel to wheel
 *   defendThreatRate        share of real rear lunges that pass a player who does not defend
 */
'use strict';
const T0 = Date.now();
const { Driver, M2 } = require('../tests/driver'), plan = require('./q17/plan.json');
const H = M2.TIME.h_s, BODY = M2.CAR_BODY, L = BODY.length, W = BODY.width;
const args = process.argv.slice(2), opt = k => { const a = args.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const MODE = opt('mode') || 'r10', VERBOSE = args.includes('-v'), FILTER = args.find(x => !x.startsWith('-')) || '';
const f = (x, n = 2) => x == null || !Number.isFinite(x) ? null : +x.toFixed(n);

function place(r, c, s, lat, v) {
  const T = r.T, sn = T.norm(s), p = T.poseAt(sn), th = p.th, N = T.gates.length;
  Object.assign(c, { s: sn, lap: 2, dist: T.TOTAL + sn, lat, v, latV: 0, passes: N + Math.max(1, T.gates.filter(g => g.s <= sn).length),
    x: p.x - Math.sin(th) * lat, y: p.y + Math.cos(th) * lat, th, spin: 0, out: 0, pit: null, pitReq: null });
}
function makeRun(seed, extra, ids) {
  const spec = Object.assign({}, plan.baseSpec, { driver: 'D2', seed, q12_route: 'SH', parts: Object.assign({}, plan.baseSpec.parts, { tyre: 'T1' }),
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a' }, ids ? { ai_ids: ids } : {}, MODE === 'off' ? {} : MODE === 'r10' ? { q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true } : MODE === 'r9' ? { q18_r7: 'full', q18_r8: true, q18_r9: true } : MODE === 'r8' ? { q18_r7: 'full', q18_r8: true } : { q18_r7: MODE }, extra || {});
  const r = new Driver(spec).run;
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  // Sandbox only: the cars are placed by hand anyway, so the 14 s start-discipline period is skipped by moving the
  // recorded "lights out" tick back (nothing else in the run is touched). Saves ~1.6 s per scene.
  if (r.calm()) r.kGo -= Math.round((M2.PACK.calm_s + 1) / H);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  return r;
}
const send = (r, type, code) => r.handle({ kind: 'key', type, code, repeat: false, t_req: r.t });
const tap = (r, code) => { send(r, 'keydown', code); send(r, 'keyup', code); };
const KEY = { left: 'KeyA', mid: 'KeyJ', right: 'KeyD' };
const fwdGap = (T, a, b) => { const g = T.fwd(a.s, b.s); return g > T.TOTAL / 2 ? g - T.TOTAL : g; };

/* scene: { name, kind:'atk'|'def', s (player s), gap (rival ahead + / behind -), pLat, oLat, pV, oV, rival, pick: route name | slot | null, secs, third } */
function runScene(sc) {
  // only the cars of the scene are simulated (rival + one filler, or the third car): a 2-3 car slice is ~3x cheaper than 6
  const rid = sc.rival || 'AI-1', r = makeRun(sc.seed || 8, sc.spec, [rid, rid === 'AI-4' ? 'AI-3' : 'AI-4']), T = r.T, P = r.player(), o = r.cars.find(x => x.id === (sc.rival || 'AI-1'));
  const far = r.cars.filter(x => x !== P && x !== o);
  place(r, P, sc.s, sc.pLat || 0, sc.pV || 15.5); place(r, o, sc.s + sc.gap, sc.oLat || 0, sc.oV || 15);
  far.forEach((x, i) => { if (sc.third && i === 0) place(r, x, sc.s + sc.third.gap, sc.third.lat || 0, sc.third.v || 15); else place(r, x, sc.s + 150 + 22 * i, 0, 14); });
  for (const x of [P, o]) if (x.en) x.en.E = (sc.energy == null ? 0.85 : sc.energy) * x.en.cap;
  // endgame staging: put the pair on the final laps, with (or without) the long-game state the race would have built up
  if (sc.final) { const L = r.laps - 2; for (const x of r.cars) { const N = T.gates.length; x.lap = L; x.dist = (L - 1) * T.TOTAL + x.s; x.passes = (L - 1) * N + Math.max(1, T.gates.filter(g => g.s <= x.s).length); } }
  if (sc.preset && r.q11.r7 && r.q11.r7.r8) { const Q8 = r.q11.r7.r8; Q8.showdown = sc.preset.showdown || 0; Q8.grind[o.id] = sc.preset.grind || 0; Q8.tension[o.id] = sc.preset.tension || 0; }
  if (r.q11.r7 && r.q11.r7.r8 && sc.kind === 'atk') r.q11.r7.r8.charge = sc.charge == null ? 0.8 : sc.charge;   // the player arrives having sat in the tow
  if (sc.before) sc.before(r, P, o);
  const k0 = r.k, corners = M2.q18R7.corners(T), cornerOf = s => corners.find(c => { const d = T.fwd(c.s0, s); return d >= 0 && d <= c.len; });
  const m = { name: sc.name, kind: sc.kind, rival: o.id, win: null, commit: null, entryGapM: null, projApexGapM: null, apexGapM: null, minAbsGapM: Infinity, w2wTicks: 0, w2wCorners: [], chop: 0, contacts: 0,
    leadChanges: 0, lunge: null, endGapM: null, passed: null, trace: [] };
  let lead = Math.sign(sc.gap), ranged = false, squeeze = false, fired = false, surge = false, apexS = null, w2wRun = 0, w2wBest = 0;
  const secs = sc.secs || 14;
  for (let i = 0; i < secs / H; i++) {
    r.advanceToTick(r.k + 1); if (r.phase !== 'RUNNING') break;
    const S = r.q11.r7, g = fwdGap(T, P, o), dl = Math.abs(P.lat - o.lat);
    if (S) {
      if (sc.surge !== false && sc.kind === 'atk' && !surge && S.cars[P.id].tau < 1.6) { tap(r, 'KeyB'); surge = true; }
      const Wn = S.win;
      // false warning (spec): a defence window opened while the rear car is still beyond 4 m and closing slower than +2.2 m/s
      if (Wn && !m.win && Wn.kind === 'defend' && -g > 4.0 && o.v - P.v < 2.2) m.falseWarn = true;
      if (Wn && !m.win) { m.win = { kind: Wn.kind, corner: Wn.corner.id, dCorner: f(Wn.dOpen, 1), gapM: f(Math.abs(g)), dv: f(sc.kind === 'atk' ? P.v - o.v : o.v - P.v), proj: f(Wn.projApexGapM) }; m.entryGapM = f(Math.abs(g)); m.projApexGapM = f(Wn.projApexGapM);
        apexS = T.norm(Wn.corner.s0 + Wn.corner.len / 2); }
      if (Wn && !fired && sc.pick && (sc.pickDelay == null || r.t - Wn.openT >= sc.pickDelay) && (!sc.pickSweet || (Wn.sweet && r.t >= Wn.sweet.lo && r.t <= Wn.sweet.hi) || r.t - Wn.openT > 2.5) && (sc.kind === 'atk' || !sc.afterLunge || Wn.ai)) {
        const card = Wn.cards.find(c => c.enabled && (c.route === sc.pick || c.slot === sc.pick || (sc.pick === 'toward' && Wn.lungeSide != null && c.route === 'block')));
        if (card) { fired = true; tap(r, KEY[card.slot]); m.commit = { route: card.route, gapM: f(Math.abs(g)), dCorner: f(Wn.dist, 1) }; }
      }
      const E = S.enc; if (E && E.ai && !m.lunge) m.lunge = { move: E.ai.move, gapM: f(-g), dv: f(o.v - P.v), side: E.ai.side || null, latSep: f(dl) };
    }
    const att = sc.kind === 'atk' ? P : o;
    if (apexS != null && m.apexGapM == null) { const d = T.fwd(apexS, att.s); if (d < T.TOTAL / 2 && d < 4) m.apexGapM = f(g * (sc.kind === 'atk' ? 1 : -1)); }
    if (Math.abs(g) < m.minAbsGapM) m.minAbsGapM = Math.abs(g);
    if (Math.abs(g) < L + 1.8) ranged = true;
    const overlap = Math.abs(g) < L, clear = dl >= W - 0.02;
    if (overlap && clear) { m.w2wTicks++; w2wRun++; if (w2wRun > w2wBest) w2wBest = w2wRun; const c = cornerOf(P.s); if (c && m.w2wCorners.indexOf(c.id) < 0) m.w2wCorners.push(c.id); } else w2wRun = 0;
    // squeeze: bodies overlapped lengthwise and the lateral gap pushed under a body width + 0.10 m (one count per episode)
    const sq = g > -(L + 0.50) && g < L + 0.65 && Math.abs(g) < L && dl < W + 0.10 && dl > 0.25;
    if (sq && !squeeze) m.chop++; squeeze = sq;
    if (ranged && Math.abs(g) > 0.35 && Math.sign(g) !== lead) { lead = Math.sign(g); m.leadChanges++; }
    if (VERBOSE && i % 24 === 0) { const K = M2.q18R7.corners && cornerOf(P.s);
      m.trace.push(['t', f(r.t - k0 * H, 1), 's', f(P.s, 0), K ? K.id : '-', '| P v', f(P.v, 1), 'lat', f(P.lat), P.ctrl && P.ctrl.pedal, ((P.agent && P.agent.mem && P.agent.mem.q16Control) || {}).reason, 'xVt', f(((P.agent && P.agent.mem && P.agent.mem.q16Control) || {}).externalVt, 1), 'rVt', f(((P.agent && P.agent.mem && P.agent.mem.q16Control) || {}).routeVt, 1),
        '| O v', f(o.v, 1), 'lat', f(o.lat), o.ctrl && o.ctrl.pedal, ((o.ai && o.ai.mem && o.ai.mem.q16Control) || {}).reason, '| gap', f(g), 'dl', f(dl),
        S && S.win ? 'WIN:' + S.win.kind : '', S && S.act ? 'ACT:' + S.act.route : '', S && S.enc && S.enc.ai ? 'AI:' + S.enc.ai.move : '', S && S.chain ? 'CHAIN' : '', S && S.r8 && S.r8.lock ? 'LOCK' + (S.r8.lock.rel ? ':rel' : '') : ''].join(' ')); }
  }
  const ev = r.log.events.filter(e => e.k > k0), g1 = fwdGap(T, P, o);
  const ct = ev.filter(e => e.type === 'contact' && ((e.a === P.id && e.b === o.id) || (e.b === P.id && e.a === o.id)));
  m.contacts = ct.length; m.chop += ct.length; m.endGapM = f(g1);
  m.passed = sc.kind === 'atk' ? g1 < -0.5 * L : g1 > 0.5 * L;   // atk: player got ahead; def: rival got ahead
  m.w2wSec = f(m.w2wTicks * H); m.w2wBestSec = f(w2wBest * H); m.minAbsGapM = f(m.minAbsGapM);
  m.result = ev.filter(e => e.type === 'q18r7_result').map(e => e.kind + ':' + (e.route || '-') + ':' + e.end + ':' + (e.kind === 'attack' ? (e.success ? 'ok' : 'no') : e.outcome));
  m.noWin = ev.filter(e => e.type === 'q18r7_no_window').map(e => e.reason);
  m.windows = ev.filter(e => e.type === 'q18r7_window').length;
  m.cushions = ev.filter(e => e.type === 'cushion' && (e.car === P.id || e.car === o.id)).length;
  m.cushionMax = f(Math.max(0, ...ev.filter(e => e.type === 'cushion' && (e.car === P.id || e.car === o.id)).map(e => e.dec)));
  m.r8 = ev.filter(e => /^q18r8_(blocked|flip)$/.test(e.type)).map(e => e.type.slice(6)).concat(ev.filter(e => e.type === 'q18r7_punish').map(() => 'ranDeep'));
  if (sc.final) { const S7 = r.q11.r7, ct = S7 && S7.cars[o.id];
    m.end = { finalLaps: r.laps - (r.lapOf(P) || 0) < 3, Cmin: ct ? f(ct.Cmin) : null, tells: ev.filter(e => e.type === 'q18r7_tele' && e.car === o.id).length, punish: ev.filter(e => e.type === 'q18r7_punish' && e.victimId === o.id).length,
      showdownSling: ev.filter(e => e.type === 'q18r8_sling' && e.showdown > 0).length, gripK: f(o.r7s && o.r7s.gripK, 3) }; }
  m.ms = Date.now() - T0;
  return m;
}

// ---------------------------------------------------------------- suite (loopB: T1 s0 150 L, T2 183 L, T3 251 R, T4 259 L, T5 352 L, T6 407 L)
const SC = [];
const atk = (name, s, gap, pick, x) => SC.push(Object.assign({ name, kind: 'atk', s, gap, pick }, x || {}));
const def = (name, s, gap, pick, x) => SC.push(Object.assign({ name, kind: 'def', s, gap: -gap, pick, pV: 15, oV: 16.5, afterLunge: true }, x || {}));
atk('atk_T1_far_nowindow', 60, 12.5, 'divebomb', { secs: 6 });   // R9.5: past T1 entry in 5 s at R9 pace            // 12.5 m back, like the screenshot: must NOT open
atk('atk_T1_dive', 60, 4.5, 'divebomb', { secs: 16 });
atk('atk_T1_switch', 60, 4.5, 'switchback', { secs: 16 });
atk('atk_T1_sweep', 60, 4.5, 'sweep', { secs: 16 });
atk('atk_T5_dive', 270, 4.0, 'divebomb', { secs: 8 });
atk('atk_T5_switch', 270, 4.0, 'switchback', { secs: 12 });
// T3 (36 m straight) is a chain corner in R8.5: staged as a fight carried out of T2 (1.6 m behind, already pulled out)
atk('atk_T3_chain', 218, 1.6, 'sweep', { secs: 12, rival: 'AI-3', pLat: -1.0, pV: 15.8 });      // outside at T3 -> inside at T4 -> T5
atk('atk_T3_dive', 218, 1.6, 'divebomb', { secs: 14, rival: 'AI-3', pLat: 1.0, pV: 15.8 });
def('def_T1_far_nowarning', 60, 5.7, null, { oV: 16.1, pV: 15, secs: 6 }); // 5.7 m, +1.1 m/s: must NOT warn
def('def_T1_block', 60, 4.0, 'block', { secs: 11 });
def('def_T1_yield', 60, 4.0, 'yield', { secs: 8 });
def('def_T5_block', 270, 3.5, 'block', { secs: 13 });
def('def_T5_yield', 270, 3.5, 'yield', { secs: 13 });
for (const id of ['AI-1', 'AI-2', 'AI-3', 'AI-4', 'AI-5']) for (const c of [['T1', 60], ['T5', 270]]) def('threat_' + c[0] + '_' + id, c[1], 3.8, null, { rival: id, secs: 10, threat: true });

// endgame pairs (--endgame): same placement on the final laps, with vs without the built-up long game (tension 0.8 / grind 0.8 / showdown 1)
for (const [c, s, g] of [['T1', 30, 3.0], ['T5', 250, 3.0]]) for (const id of ['AI-1', 'AI-3']) {
  atk('end_' + c + '_' + id + '_built', s, g, 'divebomb', { secs: 16, rival: id, final: true, preset: { tension: 0.8, grind: 0.8, showdown: 1 } });
  atk('end_' + c + '_' + id + '_fresh', s, g, 'divebomb', { secs: 16, rival: id, final: true, preset: { tension: 0, grind: 0, showdown: 0 } }); }
// R9 single-corner slices (each < 15 s simulated): fresh soft vs an old hard car ahead; endgame crack vs the same pair calm
atk('fresh_soft_pass_old_hard', 60, 4.0, 'divebomb', { secs: 14, rival: 'AI-3', oV: 15.5, before: (r, P, o) => { r._setTyre(o, 'T2'); o.wear = 0.78; r._setTyre(P, 'T1'); P.wear = 0; } });
atk('climax_pressure_crack', 40, 2.8, 'divebomb', { secs: 14, pickSweet: true, rival: 'AI-1', final: true, preset: { tension: 0.9, grind: 0.8, showdown: 1 } });
atk('climax_pressure_calm', 40, 2.8, 'divebomb', { secs: 14, pickSweet: true, rival: 'AI-1', final: true, preset: { tension: 0, grind: 0, showdown: 0 } });
/* Default = the core set (about 3 s on a 20-thread machine: more parallel children than that just fight for cores).
 * --all runs every scene (about 7 s). A name prefix selects scenes from the full list. */
const CORE = ['atk_T1_far_nowindow', 'atk_T5_dive', 'atk_T3_chain', 'def_T1_far_nowarning', 'def_T1_yield', 'threat_T5_AI-2'];
const R9SET = ['atk_T1_dive', 'atk_T5_dive', 'def_T1_yield', 'threat_T5_AI-2', 'fresh_soft_pass_old_hard', 'climax_pressure_crack', 'climax_pressure_calm'];
const list = FILTER ? SC.filter(s => s.name.startsWith(FILTER)) : args.includes('--r9') ? SC.filter(s => R9SET.includes(s.name)) : args.includes('--endgame') ? SC.filter(s => s.final) : args.includes('--all') ? SC.filter(s => !s.final) : SC.filter(s => CORE.includes(s.name));
const CHILD = opt('child');
if (CHILD != null) { process.stdout.write(JSON.stringify(runScene(SC.find(s => s.name === CHILD)))); return; }
/* One scene per child process, all in parallel: the wall time is that of the slowest scene, not the sum. */
const { spawn } = require('child_process');
const runChild = sc => new Promise(res => { const p = spawn(process.execPath, [__filename, '--child=' + sc.name, '--mode=' + MODE].concat(VERBOSE ? ['-v'] : []), { stdio: ['ignore', 'pipe', 'pipe'] });
  let o = '', e = ''; p.stdout.on('data', d => { o += d; }); p.stderr.on('data', d => { e += d; });
  p.on('close', () => { try { res(JSON.parse(o)); } catch (x) { res({ name: sc.name, kind: sc.kind, error: (e || o).slice(0, 600), w2wCorners: [], result: [], noWin: [], chop: 0, contacts: 0, leadChanges: 0, w2wSec: 0, trace: [] }); } }); });
// bounded pool: more children than ~half the hardware threads only slows every scene down (measured 2.4 s alone -> 15 s at 23 wide)
const POOL = +(opt('jobs') || Math.max(2, Math.floor(require('os').cpus().length / 2)));
(async () => { const out = new Array(list.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(POOL, list.length) }, async () => { while (next < list.length) { const i = next++; out[i] = await runChild(list[i]); } }));
  report(out); })();
function report(out) {
const pad = (s, n) => String(s == null ? '-' : s).padEnd(n);
console.log('duel_lab  mode=' + MODE + '  build=' + (M2.BUILD && M2.BUILD.id) + '  car ' + L + ' x ' + W + ' m');
console.log(pad('scene', 24) + pad('window', 30) + pad('entryGap->apexGap', 20) + pad('minGap', 8) + pad('w2wSec(best)', 14) + pad('corners', 12) + pad('chop', 6) + pad('leadChg', 8) + pad('pass', 6) + 'result');
for (const m of out) {
  if (m.error) { console.log(pad(m.name, 24) + 'ERROR ' + m.error); continue; }
  console.log(pad(m.name, 24) + pad(m.win ? m.win.kind + '@' + m.win.corner + ' d' + m.win.dCorner + ' dv' + m.win.dv + ' pj' + m.win.proj : 'none', 30) +
    pad((m.entryGapM == null ? '-' : m.entryGapM) + ' -> ' + (m.apexGapM == null ? '-' : m.apexGapM), 20) + pad(m.minAbsGapM, 8) + pad(m.w2wSec + ' (' + m.w2wBestSec + ')', 14) + pad(m.w2wCorners.join('+') || '-', 12) +
    pad(m.chop, 6) + pad(m.leadChanges, 8) + pad(m.passed ? 'YES' : 'no', 6) + (m.lunge ? 'lunge ' + m.lunge.move + ' g' + m.lunge.gapM + ' dv' + m.lunge.dv + ' sep' + m.lunge.latSep + '  ' : '') + m.result.join(' ') + (m.r8 && m.r8.length ? ' [' + m.r8.join(',') + ']' : '') + ' ' + m.ms + 'ms' + (m.noWin.length ? ' noWin:' + m.noWin.join(',') : ''));
  if (m.end) console.log('    endgame ' + JSON.stringify(m.end));
  if (VERBOSE) for (const x of m.trace) console.log('    ' + x);
}
out = out.filter(m => !m.error);
const A = out.filter(m => m.kind === 'atk' && m.commit), Th = out.filter(m => /^threat_/.test(m.name)), lunged = Th.filter(m => m.lunge && m.lunge.move !== 'follow');
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
console.log('--');
console.log('SUMMARY attacks committed ' + A.length + ' | apexGap mean ' + f(mean(A.filter(m => m.apexGapM != null).map(m => m.apexGapM))) + ' m | side-by-side (apexGap < 1.2 m) ' + A.filter(m => m.apexGapM != null && m.apexGapM < 1.2).length + '/' + A.length +
  ' | w2w mean ' + f(mean(A.map(m => m.w2wSec))) + ' s | in 1.5-5.0 s ' + A.filter(m => m.w2wSec >= 1.5 && m.w2wSec <= 5).length + '/' + A.length + ' | passes ' + A.filter(m => m.passed).length + '/' + A.length);
console.log('SUMMARY chopViolations total ' + out.reduce((n, m) => n + m.chop, 0) + ' (contacts ' + out.reduce((n, m) => n + m.contacts, 0) + ') | multi-corner w2w scenes ' + out.filter(m => m.w2wCorners.length >= 2).map(m => m.name + '[' + m.w2wCorners.join('+') + ']').join(' ') +
  ' | re-pass scenes ' + out.filter(m => m.leadChanges >= 2).map(m => m.name).join(' '));
console.log('SUMMARY falseWarnings (defence window while > 4 m and < +2.2 m/s) ' + out.filter(m => m.falseWarn).map(m => m.name).join(' ') + ' | count ' + out.filter(m => m.falseWarn).length +
  ' | cushion events (player) ' + out.reduce((n, m) => n + (m.cushions || 0), 0));
console.log('SUMMARY defendThreatRate (no defence) ' + lunged.filter(m => m.passed).length + '/' + lunged.length + ' real lunges passed' + (lunged.length ? ' = ' + Math.round(100 * lunged.filter(m => m.passed).length / lunged.length) + '%' : '') + ' | scenes without a lunge ' + (Th.length - lunged.length) + '/' + Th.length);
console.log('wall ' + ((Date.now() - T0) / 1000).toFixed(1) + ' s for ' + out.length + ' scenes' + (out.some(m => m.error) ? '  (' + out.filter(m => m.error).length + ' ERRORS)' : ''));
}
