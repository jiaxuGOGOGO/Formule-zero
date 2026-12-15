'use strict';
/* T-025: third reference window (v=30, inside key + kerb). Real engine only (no port output is used anywhere).
 * Window = T-004's export recipe (t004_export.cjs setup/captureState/key replay), with ONE change of start state:
 *   s = norm(START_S) (default 210), lat = 0, th = poseAt(s).th, v = START_V (default 22); all other setup fields as T-004.
 * Numbering: row tick=N = state after the (N+1)-th advanceToTick; key events with tick=N are applied BEFORE that advance.
 * Usage: node qa/t025_gen.cjs <inputs.jsonl> [--write] [--start 210] [--v 22]
 *   no --write: dry run (prints coverage + unported-field screen, writes nothing)
 *   --write: writes qa/t025_state_run1.jsonl, t025_state_run2.jsonl, qa/expect/t025_ctrls.json, t025_env.json, t025_ctrl_tail.json, t025_scene.json
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const H = M2.TIME.h_s;

const args = process.argv.slice(2);
const inputPath = args[0];
const WRITE = args.includes('--write'), BRIEF = args.includes('--brief');
const argVal = (k, d) => { const i = args.indexOf(k); return i >= 0 ? parseFloat(args[i + 1]) : d; };
const START_S = argVal('--start', 200), START_V = argVal('--v', 30);
const NT = 600;
// T-025: JSON.stringify(-0) === '0' drops the sign bit, which the C# side reads back as +0 (T022Num keeps '-0' as -0.0). The real engine
// does produce -0 (v==0 with delta<0 -> aLat = 0*0*tan(delta)/L = -0, window 4 standstill), so serialize it as a bare -0 (valid JSON number text).
const NZ = '__NEGZERO__';
const jstr = o => JSON.stringify(o, (k, v) => (Object.is(v, -0) ? NZ : v)).split('"' + NZ + '"').join('-0');
const PFX = (() => { const i = args.indexOf('--prefix'); return i >= 0 ? args[i + 1] : 't025'; })();   // output file prefix (window 4 = t025, window 5 = t025w5)

const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));
function mkSpec() {
  const spec = Object.assign({}, Q, {
    parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist),
    ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42,
    wind_physics: false, fb13: false, q11_duel: true,
    q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
    q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full',
    q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true,
    track: 'loopGP', laps: 8, q18_flags: q18f
  });
  return M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
}
function setup() {
  const spec = mkSpec();
  const d = new Driver(spec), r = d.run, P = r.player();
  while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
  for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
  const sn = r.T.norm(START_S), p = r.T.poseAt(sn);
  Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: START_V, latV: 0,
    passes: r.T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
  if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
  P.en.E = 0.50 * P.en.cap;
  return { r, P, spec };
}
function captureState(r, tick) {
  const c = r.player();
  return { tick, x: c.x, y: c.y, th: c.th, delta: c.delta, v: c.v, s: c.s, lat: c.lat, out: c.out,
    wear: c.wear, beta: c.beta, slip: c.slip, mu: c.mu, aLat: c.aLat, aLon: c.aLon, gripUse: c.gripUse,
    ur: c.ur, deploy: c.deploy ? 1 : 0, pedal: c.ctrl ? c.ctrl.pedal : (c.pedal || 'coast'), ctrlR: c.ctrl ? c.ctrl.r : 0,
    enE: c.en ? c.en.E : 0, spin: c.spin || 0 };
}
function snapCtrl(ctrl) {
  if (!ctrl) return { r: 0, pedal: 'coast' };
  const s = { r: ctrl.r, pedal: ctrl.pedal };
  if (ctrl.sa) s.sa = { cap: ctrl.sa.cap, rin: ctrl.sa.rin, rout: ctrl.sa.rout };
  if (ctrl.tc) s.tc = true;
  if (ctrl.ers != null) s.ers = ctrl.ers;
  if (ctrl.tv != null) s.tv = ctrl.tv;
  if (ctrl.bv != null) s.bv = ctrl.bv;
  if (ctrl.q16) s.q16 = true;
  return s;
}
const UNPORTED = { r12Scrub: 0, r12GripK: 0, r12PulseK: 0, r12Drain: 0, r12ShedK: 1, r11Lock: 0, r7HarvK: 0.97, errK: undefined, dmgG: 0, dmgA: 0, r12DraftK: 1.4 };

function runOnce(inputs) {
  const { r, P } = setup();
  const byTick = {};
  for (const e of inputs) (byTick[e.tick] = byTick[e.tick] || []).push(e);
  const proto = Object.getPrototypeOf(r), origSub = proto._substep;
  const ctrls = [];
  proto._substep = function (t0, t1, g) { origSub.call(this, t0, t1, g); ctrls.push(snapCtrl(P.ctrl)); };
  const states = [], env = [], diag = [];
  const kapAt = M2.q18R11._int.kapAt;
  try {
    for (let i = 0; i < NT && !r.end; i++) {
      if (byTick[i]) for (const e of byTick[i]) r.handle({ kind: 'key', type: e.type, code: e.code, repeat: false, t_req: r.t });
      env.push({ tick: i, draft: P.draft || 0, r7Tow: P.r7Tow || 0 });
      const pre = { s: P.s, v: P.v, kap: kapAt(r.r11.env, P.s) }; const nBefore = ctrls.length; const r7hEntry = P.r7HarvK == null ? -1 : P.r7HarvK;
      r.advanceToTick(r.k + 1);
      states.push(captureState(r, i));
      const S = r.r11, E = S.env;
      const d = { pre, tick: i, subs: ctrls.length - nBefore, aero: S.aero, kap: kapAt(E, P.s), kapLA: kapAt(E, P.s + 0.45 * P.v),
        dfAdd: P.r12DfAdd || 0, dfCut: P.r12DfCut || 0, dragK: P.r12DragK, kerb: P.kerb || 0, held: S.held, ol: S.ol || 0, guard: !!S.guard,
        contacts: P.contacts, crash: !!P.crash, pit: !!P.pit, launch: P.r11Launch, bv: P.ctrl && P.ctrl.bv, tv: P.ctrl && P.ctrl.tv, src: P.ctrl && P.ctrl.src };
      d.r12 = { r7hEntry, ol: S.ol || 0, olT: S.olT || 0, hook: S.hook || 0, u: S.u, du: S.du, gk: S.gk, vAhead: S.vAhead, guard: S.guard ? 1 : 0, late: S.late ? 1 : 0,
        r12Scrub: P.r12Scrub || 0, r11Lock: P.r11Lock || 0, r12GripK: P.r12GripK || 0, r12ShedK: P.r12ShedK, r11Harvest: P.r11Harvest, r11Runoff: P.r11Runoff,
        r12DfCut: P.r12DfCut, r12DfAdd: P.r12DfAdd, r12DragK: P.r12DragK, aero: S.aero, tvLast: S.tvLast, risk: S.risk || 0, wallN: S.wallN || 0, rescueN: S.rescueN || 0, rescueOn: S.rescueOn ? 1 : 0, axF: (P.axle7 && P.axle7.front) || 0, axR: (P.axle7 && P.axle7.rear) || 0, axBrk: P.axle7 && P.axle7.frontBroken ? 1 : 0, dmgG: P.dmgG || 0, r7h: (P.r7s && P.r7s.h) || 0, r7gk: P.r7s ? P.r7s.gripK : 1, tyreGripK: P.q13Tyre ? P.q13Tyre.gripK : 1, cs: P.s, cv: P.v, clat: P.lat, wearK: P.wearK === undefined ? -1 : P.wearK, care15: P.axleCare15 ? 1 : 0, wx: P.wx ? 1 : 0, sdr: P.sdr || 0, errK: P.errK === undefined ? -1 : P.errK, olT2: S.olT || 0 };
      d.unp = {}; for (const k of Object.keys(UNPORTED)) { const v = P[k]; if (v !== UNPORTED[k] && !(v == null && UNPORTED[k] == null)) d.unp[k] = v; }
      diag.push(d);
    }
  } finally { proto._substep = origSub; }
  const tail = { tick: NT - 1, pedal: P.ctrl ? P.ctrl.pedal : 'coast', tv: P.ctrl && P.ctrl.tv != null ? P.ctrl.tv : 0, r: P.ctrl ? P.ctrl.r : 0, note: 'playerCtl(599) output = ctrl[600], not present in t025_ctrls.json (600 rows). captured from the real engine after the last advance.' };
  return { states, ctrls, env, diag, tail, r, P, T: r.T };
}

function readInputs(p) { return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); }
const inputs = readInputs(inputPath);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const R1 = runOnce(inputs);
const ser = a => a.map(s => jstr(s)).join('\n') + '\n';
const s1 = ser(R1.states);

if (args.includes('--audit-negzero')) {   // usage: node qa/t025_gen.cjs <inputs.jsonl> --start S --v V --audit-negzero <stored_ref.jsonl>   (qa/-relative)
  const ref = fs.readFileSync(path.resolve(__dirname, args[args.indexOf('--audit-negzero') + 1]), 'utf8').split('\n').filter(Boolean);
  const mine = s1.split('\n').filter(Boolean); let onlySign = 0, other = 0, firstOther = null, firstSign = null;
  for (let i = 0; i < Math.max(ref.length, mine.length); i++) { if (ref[i] === mine[i]) continue;
    if (ref[i] !== undefined && mine[i] !== undefined && mine[i].replace(/-0([,}\]])/g, '0$1') === ref[i]) { onlySign++; if (!firstSign) firstSign = i; } else { other++; if (!firstOther) firstOther = i; } }
  console.log('audit-negzero: rows ref=' + ref.length + ' regenerated=' + mine.length + ' identical=' + (ref.length - onlySign - other) + ' differ-only-by-(-0 vs 0)=' + onlySign + (firstSign !== null ? ' (first tick ' + firstSign + ')' : '') + ' other-differences=' + other + (firstOther !== null ? ' (first tick ' + firstOther + ')' : ''));
  process.exit(0);
}
if (args.includes('--r12trace')) {
  const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer); const hx = v => { f64[0] = v; return u64[0].toString(16).padStart(16, '0'); };
  const out = R1.diag.map(d => { const o = { tick: d.tick }; for (const k of Object.keys(d.r12)) o[k] = typeof d.r12[k] === 'number' ? hx(d.r12[k]) : d.r12[k]; return o; });
  const ti = args.indexOf('--trace-out'); const p = path.join(__dirname, 'expect', ti >= 0 ? args[ti + 1] : PFX + '_r12trace.jsonl'); fs.writeFileSync(p, ser(out));
  const ci = args.indexOf('--cmp'); if (ci >= 0) console.log('states vs ' + args[ci + 1] + ': identical=' + (fs.readFileSync(path.resolve(__dirname, args[ci + 1]), 'utf8') === s1)); console.log('wrote ' + p + ' rows=' + out.length + ' sha256=' + sha(fs.readFileSync(p)));
  process.exit(0);
}
// ---------- coverage / screen ----------
const st = R1.states, dg = R1.diag, P_grip = R1.P.P.grip;
const cov = {};
cov.ticks = st.length;
cov.subsPerAdvanceAllOne = dg.every(d => d.subs === 1);
cov.kapNonzero = dg.filter(d => d.kap !== 0).length;
cov.kapAbsGt1_45 = dg.filter(d => Math.abs(d.kap) > 1 / 45).length;
cov.kapLAorKapSoon = dg.filter(d => Math.abs(d.kapLA) > 1 / 45 || Math.abs(d.kap) > 1 / 45).length;
let openToClosed = 0, reopenAfterZero = 0, wasZero = false, everOpened = false, prevAero = 0, prevOpen = false; const openSeq = [];
for (let i = 0; i < dg.length; i++) {
  const a = dg[i].aero, open = a > prevAero || a === 1;
  if (i > 0 && prevOpen && !open) openToClosed++;
  if (a === 0 && everOpened) wasZero = true;
  if (open) { if (wasZero) { reopenAfterZero++; wasZero = false; } everOpened = true; }
  openSeq.push(open ? 1 : 0); prevOpen = open; prevAero = a;
}
cov.openTo0 = openToClosed; cov.reopenAfterAeroZero = reopenAfterZero;
cov.dfAddPos = dg.filter(d => d.dfAdd > 0).length;
const latK = st.map(s => Math.abs(s.aLat) / Math.max(1, s.mu > 0 ? s.mu : P_grip));
const cross = th => { let up = 0, dn = 0; for (let i = 1; i < latK.length; i++) { if (latK[i - 1] < th && latK[i] >= th) up++; if (latK[i - 1] >= th && latK[i] < th) dn++; } return { up, dn }; };
cov.latK042 = cross(0.42); cov.latK055 = cross(0.55); cov.latKmax = Math.max(...latK);
cov.outPos = st.filter(s => s.out > 0).length; cov.kerbPos = dg.filter(d => d.kerb > 0).length;
cov.vMax = Math.max(...st.map(s => s.v)); cov.vMin = Math.min(...st.map(s => s.v));
cov.sFirst = st[0].s; cov.sLast = st[st.length - 1].s;
cov.contactsLast = dg[dg.length - 1].contacts; cov.crashTicks = dg.filter(d => d.crash).length; cov.pitTicks = dg.filter(d => d.pit).length;
cov.draftNonzero = R1.env.filter(e => e.draft !== 0).length; cov.r7TowNonzero = R1.env.filter(e => e.r7Tow !== 0).length;
cov.pedalCount = {}; for (const s of st) cov.pedalCount[s.pedal] = (cov.pedalCount[s.pedal] || 0) + 1;
const unpTicks = dg.filter(d => Object.keys(d.unp).length);
cov.unportedDeviationTicks = unpTicks.length;
cov.unportedFirst = unpTicks.length ? { tick: unpTicks[0].tick, unp: unpTicks[0].unp } : null;
const unpByField = {}; for (const d of unpTicks) for (const k of Object.keys(d.unp)) unpByField[k] = (unpByField[k] || 0) + 1;
cov.unportedByField = unpByField;
const relU = dg.filter(d => d.tick >= 6 && ['r12Scrub','r11Lock','r12GripK','r12PulseK','r12Drain'].some(k => d.unp[k] !== undefined));
cov.relevantUnportedTicks = relU.length; cov.relevantUnportedFirst = relU.length ? { tick: relU[0].tick, unp: relU[0].unp } : null;
cov.shedKticks = dg.filter(d => d.tick >= 6 && d.unp.r12ShedK !== undefined).length;
cov.olPos = dg.filter(d => d.ol > 0).length;
cov.vGe30 = st.filter(x => x.v >= 30).length; cov.hookPos = dg.filter(d => d.r12.hook !== 0).length; cov.gripK107 = dg.filter(d => d.r12.r12GripK === 1.07).length; cov.kerbOrOut = dg.filter((d, i) => d.kerb > 0 || st[i].out > 0).length; cov.heldA = dg.filter(d => (d.held & 4) !== 0).length; cov.guardTicks = dg.filter(d => d.guard).length;

// ---- T-025: hook branch coverage (pre-advance s/v = what playerCtl saw; held/u/hook = recorded after the same tick's control)
{ const hb = { insNeg: 0, insNegD: 0, insNegDUok: 0, insNegHook: 0, insNegDUokVle6: 0, insPos: 0, insPosA: 0, insPosHook: 0, insPosDUokVle6: 0, bothAD: 0, bothADins: 0, dirNegUpd: 0, dirPosUpd: 0, relax: 0, wrongKeyInsNeg_A: 0, wrongKeyInsPos_D: 0 };
  for (const d of dg) { const ins = d.pre.kap ? Math.sign(d.pre.kap) : 0, A = (d.held & 4) !== 0, Dk = (d.held & 8) !== 0, u = d.r12.u, v = d.pre.v;
    if (A && Dk) { hb.bothAD++; if (ins) hb.bothADins++; }
    if (A && !Dk) hb.dirPosUpd++; else if (Dk && !A) hb.dirNegUpd++; else hb.relax++;
    if (ins < 0) { hb.insNeg++; if (Dk) { hb.insNegD++; if (u * ins >= 0.74) { hb.insNegDUok++; if (v <= 6) hb.insNegDUokVle6++; } } if (A) hb.wrongKeyInsNeg_A++; if (d.r12.hook) hb.insNegHook++; }
    if (ins > 0) { hb.insPos++; if (A) { hb.insPosA++; if (u * ins >= 0.74 && v <= 6) hb.insPosDUokVle6++; } if (Dk) hb.wrongKeyInsPos_D++; if (d.r12.hook) hb.insPosHook++; } }
  cov.hookBranches = hb; }
if (args.includes('--trace-ins')) { for (const d of dg) { const ins = d.pre.kap ? Math.sign(d.pre.kap) : 0; if (ins > 0 && d.tick % 6 === 0) console.log('INS+ tick=' + d.tick + ' s=' + d.pre.s.toFixed(2) + ' v=' + d.pre.v.toFixed(3) + ' kap=' + d.pre.kap.toFixed(4) + ' held=' + d.held + ' u=' + d.r12.u.toFixed(4) + ' hook=' + d.r12.hook); } process.exit(0); }
if (BRIEF) { console.log(path.basename(inputPath)+' kapNZ='+cov.kapNonzero+' kap>1/45='+cov.kapAbsGt1_45+' open1to0='+cov.openTo0+' reopen='+cov.reopenAfterAeroZero+' dfAdd='+cov.dfAddPos+' latK.42up='+cov.latK042.up+' latK.55up='+cov.latK055.up+' out>0='+cov.outPos+' vMax='+cov.vMax.toFixed(2)+' unportedTicks(scrub/lock/grip/pulse/drain)='+cov.relevantUnportedTicks+' shed='+cov.shedKticks+' kerb='+cov.kerbPos+' olPos='+cov.olPos+' vGe30='+cov.vGe30+' hook='+cov.hookPos+' gk107='+cov.gripK107+' kerbOrOut='+cov.kerbOrOut+' heldA='+cov.heldA+' hb='+JSON.stringify(cov.hookBranches)+' crash='+cov.crashTicks+' sLast='+cov.sLast.toFixed(1)); process.exit(0); }
console.log('INPUT ' + inputPath + '  start s=norm(' + START_S + ') v=' + START_V + '  P.grip=' + P_grip);
console.log('TOTAL=' + R1.T.TOTAL);
console.log(JSON.stringify(cov, null, 1));
if (!WRITE) {
  const rows = [];
  for (let i = 0; i < NT; i += 20) { const s = st[i], d = dg[i]; rows.push([i, s.s.toFixed(1), s.v.toFixed(2), s.lat.toFixed(2), s.out, s.pedal, 'kap=' + d.kap.toFixed(4), 'aero=' + d.aero.toFixed(3), 'latK=' + latK[i].toFixed(3), 'dfAdd=' + d.dfAdd, 'ol=' + d.ol.toFixed(3), 'bv=' + d.bv].join(' ')); }
  console.log(rows.join('\n'));
  process.exit(0);
}

// ---------- write + determinism ----------
const R2 = runOnce(inputs);
const s2 = ser(R2.states);
const qa = __dirname, ex = path.join(qa, 'expect');
fs.writeFileSync(path.join(qa, PFX + '_state_run1.jsonl'), s1);
fs.writeFileSync(path.join(qa, PFX + '_state_run2.jsonl'), s2);
const ctrlsTxt = jstr(R1.ctrls) + '\n';
fs.writeFileSync(path.join(ex, PFX + '_ctrls.json'), ctrlsTxt);
fs.writeFileSync(path.join(ex, PFX + '_env.json'), jstr(R1.env) + '\n');
fs.writeFileSync(path.join(ex, PFX + '_ctrl_tail.json'), jstr(R1.tail) + '\n');
const dump = { start: { s: START_S, norm: R1.T.norm(START_S), v: START_V }, k0: 372, kGo: 360, h: H, TOTAL: R1.T.TOTAL, grip: P_grip, coverage: cov, openSeq: openSeq.join('') };
fs.writeFileSync(path.join(ex, PFX + '_scene.json'), JSON.stringify(dump) + '\n');
// self-check of the ctrl[N+1] rule on the REAL engine data
let echoBad = 0; for (let i = 0; i < NT - 1; i++) if (st[i].pedal !== R1.ctrls[i + 1].pedal || st[i].ctrlR !== R1.ctrls[i + 1].r) echoBad++;
console.log('determinism: run1 sha256(states)=' + sha(s1) + '\n             run2 sha256(states)=' + sha(s2) + '  identical=' + (s1 === s2));
console.log('ctrl count=' + R1.ctrls.length + '  echo rule pedal/ctrlR[N]==ctrl[N+1] violations=' + echoBad + '/' + (NT - 1));
console.log('sha256 ' + PFX + '_ctrls.json=' + sha(Buffer.from(ctrlsTxt)));
