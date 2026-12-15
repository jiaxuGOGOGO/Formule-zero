// T-022: 发车状态机的场景常数与逐 tick 状态（JS 侧，包装 playerCtl 记录；无害性 600 tick x 21 列逐位）
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { Driver, M2 } = require(path.join(ROOT, 'tests', 'driver'));
if (!M2.q12Strategy) require(path.join(ROOT, 'src', 'q12_strategy.js'));
const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');
const Q = JSON.parse(/Q11_QUICK_SPEC = (\{.*?\});/.exec(appSrc)[1]);
const q18f = M2.q18Flags.simSpec(M2.q18Flags.resolve(() => null));
let spec = Object.assign({}, Q, { parts: Object.assign({}, Q.parts), assist: Object.assign({}, Q.assist), ai_ids: Q.ai_ids.slice(), driver: 'D2', seed: 42,
  wind_physics: false, fb13: false, q11_duel: true, q17: true, q16: true, q15: true, q14: true, q13: true, q13_field: 'standard',
  q18_r5: 'B', q18_r5_grade_neutral: true, q18_r6: 'p2a', q18_r7: 'full', q18_r8: true, q18_r9: true, q18_r10: true, q18_r11: true, q18_r12: true, track: 'loopGP', laps: 8, q18_flags: q18f });
spec = M2.q11Duel.applyField(M2.q12Strategy.apply(spec, null));
const d = new Driver(spec), r = d.run, P = r.player();
const log = [];
log.push(`after construct: phase=${r.phase} k=${r.k} t=${r.t} kGo=${r.kGo}`);
while (r.phase !== 'RUNNING') r.advanceToTick(r.k + 1);
log.push(`phase RUNNING: k=${r.k} t=${r.t} kGo=${r.kGo}`);
for (let i = 0; i < 12; i++) r.advanceToTick(r.k + 1);
log.push(`after 12 extra: k=${r.k} t=${r.t}   (setup() 结束，tick 0 的 keydown 在此之后)`);
const L = r.r11.launch;
log.push(`launch: ${JSON.stringify(L)}`);
const k0 = r.k, kGo = r.kGo, h = M2.TIME.h_s, boostK = M2.Q18R11.launchBoostK, winS = M2.Q18R11.launchWinS, boostS = M2.Q18R11.launchBoostS, jumpPenS = M2.Q18R11.jumpPenS;
log.push(`k0(setup end)=${k0} kGo=${kGo} h=${h} launchBoostK=${boostK} launchWinS=${winS} launchBoostS=${boostS} jumpPenS=${jumpPenS}`);
const sn = r.T.norm(15), p = r.T.poseAt(sn);
Object.assign(P, { s: sn, lap: 2, dist: r.T.TOTAL + sn, lat: 0, v: 0, latV: 0, passes: r.T.gates.length + 1, x: p.x, y: p.y, th: p.th, spin: 0, out: 0, delta: 0, beta: 0 });
if (r.r11) { r.r11.u = 0; r.r11.lock = 0; }
P.en.E = 0.50 * P.en.cap;
const inputByTick = { 0: [['keydown', 'KeyW']], 360: [['keyup', 'KeyW'], ['keydown', 'ArrowRight']], 480: [['keyup', 'ArrowRight'], ['keydown', 'KeyS']], 599: [['keyup', 'KeyS']] };
const rec = [];
for (let i = 0; i < 600; i++) {
  if (inputByTick[i]) for (const [ty, code] of inputByTick[i]) r.handle({ kind: 'key', type: ty, code, repeat: false, t_req: r.t });
  const kBefore = r.k, tBefore = r.t;
  r.advanceToTick(r.k + 1);
  rec.push({ tick: i, kBefore, tBefore, kAfter: r.k, tAfter: r.t, launchNow: P.r11Launch, L: JSON.parse(JSON.stringify(r.r11.launch)) });
}
log.push('tick 0..9 launch record:');
for (const x of rec.slice(0, 10)) log.push(JSON.stringify(x));
const ch = []; let prev; for (const x of rec) { const k = String(x.launchNow); if (k !== prev) { ch.push(`tick ${x.tick}: r11Launch=${x.launchNow}`); prev = k; } }
log.push('r11Launch 变化点: ' + ch.join(' | '));
fs.writeFileSync(path.join(__dirname, 't022_launch_probe.txt'), log.join('\n') + '\n');
fs.writeFileSync(path.join(__dirname, 'expect', 't022_launch_scene.json'), JSON.stringify({ k0, kGo, h, launchBoostK: boostK, launchWinS: winS, launchBoostS: boostS, jumpPenS, rec: rec.map(x => ({ tick: x.tick, k: x.kAfter, t: x.tAfter, r11Launch: x.launchNow })) }) + '\n');
console.log(log.join('\n'));
