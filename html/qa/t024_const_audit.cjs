'use strict';
/* T-024 第 3 条：V6 / T023R12 / T022Track 里所有"物理常数"逐个与真引擎运行时的值按 hex 比。
 * 用法：node qa/t024_const_audit.cjs [--write]
 *   --write：写 qa/t024_const_audit.txt（审计表）和 qa/expect/t024_consts.json（真引擎位模式，C# 读它）。
 * 真值来源只有真引擎对象（P.P / M2.* / Q18R* / q13Tyre / P.en / r.T），不从 C# 源码取。
 * C# 侧：解析源码里的字面量（IEEE 最近舍入，与 C# 编译器一致）；算式（1.0/45.0、0.75/2.0）按 JS 同序求值，与 C# 对 double 常量折叠一致。
 * C# 侧若写的是 BitConverter.Int64BitsToDouble(0x...) / B(0x...) / T024Consts.Get("名")，则取其位模式（Get 的值按 t024_consts.json 取，即与真引擎同源）。 */
const fs = require('fs'), path = require('path');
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

// ---- T-025 第 5 条：自校验元数据（t024_consts.json 的 `_` 前缀键；C# T024Consts.Load() 与 `--check` 共用同一套定义）
// 指纹只覆盖"取值闭包"：tests/load.js 加载的模块 + q12_strategy.js（审计脚本自己 require）+ app.js（只读 Q11_QUICK_SPEC 文本）+ driver.js / load.js / 本脚本。
// build_info.js 每次构建都会变（构建号 / 时间），不影响常数，排除。哈希对"去 BOM、\r\n/\r -> \n"之后的文本算，所以工作区是 CRLF 还是 LF 都一样。
const crypto = require('crypto');
const REPO = path.resolve(ROOT, '..');
const SRC_FILES = ['html/src/arbiter.js', 'html/src/q18_modes.js', 'html/src/q18_inputs.js']
  .concat(['config', 'q17_tune', 'q13_tyres', 'q13_pit', 'q14_balance', 'track', 'sim', 'weather2', 'ai', 'shadow13', 'raceline', 'q11_duel', 'q18_r7', 'q18_r11', 'q18_r12', 'replay', 'camera', 'insight'].map(n => 'html/src/' + n + '.js'))
  .concat(['html/src/q12_strategy.js', 'html/src/app.js', 'html/tests/driver.js', 'html/tests/load.js', 'html/qa/t024_const_audit.cjs']);
const sha256 = s => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const normText = s => s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
const fileSha = rel => sha256(normText(fs.readFileSync(path.join(REPO, rel), 'utf8')));
const manifestOf = () => SRC_FILES.slice().sort().map(p => p + ':' + fileSha(p)).join(';');
const valsSha = o => sha256(Object.keys(o).filter(k => !k.startsWith('_')).sort().map(k => k + '=' + o[k]).join('\n') + '\n');
const specSha = () => sha256(JSON.stringify({ driver: 'D2', seed: 42, track: 'loopGP', laps: 8, q: 'Q11_QUICK_SPEC+flags(see script)' }) + '|Q17_CANDIDATE=' + (process.env.Q17_CANDIDATE || '') + '|node=' + process.version);
const META_SCHEMA = 't024-consts/2';
const Pp = P.P, q = P.q13Tyre, R11 = M2.Q18R11, R12 = M2.Q18R12, R9 = M2.Q18R9, L12 = M2.Q18L12.old, A7 = M2.axle7Rules;
const base17 = P.q14Balance ? P.q14Balance.baseDownforce17 : Pp.downforce_k;

const T = [];
const add = (n, file, v, src) => T.push({ n, file, v, src });
for (const k of ['wheelbase', 't_build_s', 'grip', 'wear_rate', 'accel_max', 'power', 'gear', 'v_rev', 'rev_fade', 'brake_max', 'decel_coast', 'roll', 'scrub_k', 'v_eps', 'rear_k', 'diff_k', 'kerb_rear', 'brake_rear', 'kerb_pen', 'grass_pen', 'brake_wear', 'draft_gain', 'drag_k'])
  add('P_' + k, 'V6', Pp[k], 'player().P.' + k);
add('P_downforce_k', 'V6', base17, 'player().q14Balance.baseDownforce17');
add('P_delta_max_rad', 'V6', Pp.delta_max_rad, 'player().P.delta_max_rad（C# = LibmAtan2.Atan(0.5)，运行时计算，位模式另见下方"运行时计算项"）');
for (const k of Object.keys(M2.SLIDE)) if (typeof M2.SLIDE[k] === 'number') add('SL_' + k, 'V6', M2.SLIDE[k], 'M2.SLIDE.' + k);
for (const k of ['grass_grip', 'grass_roll', 'grass_lin', 'grass_ramp_v']) add('S_' + k, 'V6', M2.SURFACE[k], 'M2.SURFACE.' + k);   // V6 只用这四项；SURFACE 的其余键（offroad_wheels / gate_margin 等）V6 不用
for (const k of ['k_force', 'k_slip']) add('W_' + k, 'V6', M2.WEAR[k], 'M2.WEAR.' + k);
for (const k of ['lin', 'cliff_at', 'cliff', 'cliff_pow']) add('T_' + k, 'V6', M2.TYRE[k], 'M2.TYRE.' + k);
for (const k of ['slip_cap', 'grip_use_cap']) add('G1_' + k, 'V6', M2.G1[k], 'M2.G1.' + k);
for (const k of ['loss', 'wear']) add('DIRTY_' + k, 'V6', M2.DIRTY[k], 'M2.DIRTY.' + k);
add('DAMAGE_aero_loss', 'V6', M2.DAMAGE.aero_loss, 'M2.DAMAGE.aero_loss');
add('DRAFT_max_reduction', 'V6', M2.DRAFT.max_reduction, 'M2.DRAFT.max_reduction');
add('TRACTION_ur_cap', 'V6', M2.TRACTION.ur_cap, 'M2.TRACTION.ur_cap');
for (const k of ['power_k', 'v_min', 'k_brake', 'k_coast', 'coast_v']) add('EN_' + k, 'V6', M2.ENERGY[k], 'M2.ENERGY.' + k);
add('Q13_tempC_init', 'V6', q.tempC, 'player().q13Tyre.tempC');
add('Q13_totalM', 'V6', q.totalM, 'player().q13Tyre.totalM');
add('Q13_wearMul', 'V6', q.wearMul, 'player().q13Tyre.wearMul');
add('Q13_perLap_T0', 'V6', M2.q13Tyres.rules.perLap.T0, 'M2.q13Tyres.rules.perLap.T0');
for (const k of ['lowC', 'highC', 'warmS', 'coolS']) add('Q13_' + k, 'V6', M2.q13Tyres.rules[k], 'M2.q13Tyres.rules.' + k);
add('Q13_careK', 'V6', q.careK, 'player().q13Tyre.careK');
add('R9_plateauW', 'V6', R9.plateauW, 'M2.Q18R9.plateauW');
add('R9_cliffW', 'V6', R9.cliffW, 'M2.Q18R9.cliffW');
add('R9_v_lo', 'V6', P.r9Taper.v_lo, 'player().r9Taper.v_lo');
add('R9_v_hi', 'V6', P.r9Taper.v_hi, 'player().r9Taper.v_hi');
add('C_r12DraftK', 'V6', P.r12DraftK, 'player().r12DraftK');
add('C_r7HarvK', 'V6', M2.q18R7.rules.leaderHarvestK, 'M2.q18R7.rules.leaderHarvestK（q18_r7.js:228 air() 写给领跑者）');
add('EN_E_init', 'V6', 0.5 * P.en.cap, 'setup(): P.en.E = 0.50 * P.en.cap');
add('EN_cap', 'V6', P.en.cap, 'player().en.cap');
add('EN_hK', 'V6', P.en.hK, 'player().en.hK');
add('EN_dW', 'V6', P.en.dW, 'player().en.dW');
add('EN_dA', 'V6', P.en.dA, 'player().en.dA');
add('Q17_groundDf', 'V6', M2.q17Tune.current().groundDf, 'M2.q17Tune.current().groundDf');
for (const k of ['xDragK', 'xLatOnK', 'xLatOffK', 'xKapMin', 'xOpenS', 'xCloseS', 'xAheadS', 'brakeDfK']) add(k, 'V6', R12[k], 'M2.Q18R12.' + k);
add('xDfCutBase', 'V6', R12.xDfCut, 'M2.Q18R12.xDfCut');
for (const k of ['harvestS', 'harvestK', 'runoffDecel']) add(k, 'V6', R12[k], 'M2.Q18R12.' + k);
for (const k of ['launchWinS', 'launchBoostS', 'launchBoostK', 'jumpPenS']) add(k, 'V6', R11[k], 'M2.Q18R11.' + k);
add('h (dt)', 'V6', M2.TIME.h_s, 'M2.TIME.h_s');
for (const k of ['cornerK0', 'cornerK1', 'cornerR0', 'cornerR1', 'gripLo', 'gripHi', 'axleBrokenK', 'axleWearK', 'laneFrac', 'relaxRate', 'hookU', 'kerbGripK', 'brakeUse', 'fastR', 'heatShedS', 'wallM', 'wallDecel', 'wallVFloor', 'wallYawK', 'towLoM', 'towHiM', 'towLatM', 'besideM', 'besideGapM', 'besidePredS'])   // T-025: tow* = q18_r12.js:96 soft tow attraction; T-026: beside* = q18_r12.js:81/:97
  add(k, 'T023R12', R12[k], 'M2.Q18R12.' + k);
add('uMaxR12', 'T023R12', R12.uMax, 'M2.Q18R12.uMax');
add('R11_uMax', 'T023R12', R11.uMax, 'M2.Q18R11.uMax');
add('kapSmoothM', 'T023R12', R12.kapSmoothM, 'M2.Q18R12.kapSmoothM');
add('duRate', 'T023R12', R11.duRate, 'M2.Q18R11.duRate');
add('duEase', 'T023R12', R11.duEase, 'M2.Q18R11.duEase');
for (const k of ['olK0', 'olSpan', 'tauUp', 'tauDn', 'steerCut', 'steerRampS', 'gripLock', 'scrubMax', 'scrubVLo']) add(k, 'T023R12', L12[k], 'M2.Q18L12.old.' + k);
add('AX_frontBrake', 'T023R12', A7.frontBrake, 'M2.axle7Rules.frontBrake');
add('AX_frontCorner', 'T023R12', A7.frontCorner, 'M2.axle7Rules.frontCorner');
add('AX_warn', 'T023R12', A7.warn, 'M2.axle7Rules.warn');
add('wearK', 'T023R12', P.wearK, 'player().wearK');
add('careK15', 'T023R12', P.axleCare15.k, 'player().axleCare15.k');
add('oldCareK', 'T023R12', P.axleCare15.oldCareK, 'player().axleCare15.oldCareK');
add('wear_rate', 'T023R12', Pp.wear_rate, 'player().P.wear_rate');
add('brake_max', 'T023R12', Pp.brake_max, 'player().P.brake_max');
add('halfW', 'T023R12', M2.CAR_BODY.width / 2, 'M2.CAR_BODY.width / 2');
add('bodyCx', 'T023R12', M2.CAR_BODY.body_center[0], 'M2.CAR_BODY.body_center[0]');
add('DS', 'T022Track', 1.0, '格距（场景常数 = 1）');
add('HW', 'T022Track', r.T.HW, 'r.T.HW');
add('KERB_W', 'T022Track', 0.5, 'track.js:348 KERB_W');

// T024_SRC_DIR：指向改动前的 C# 源码目录（git show 取出的旧版），用来重放"改读位模式之前"的审计；此时只写 t024_const_audit_before.txt，不覆盖 t024_consts.json
const BEFORE = !!process.env.T024_SRC_DIR;
const DIR = BEFORE ? process.env.T024_SRC_DIR : path.join(ROOT, '..', 'unity', 'Q18_Unity', 'Assets', 'Scripts', 'Editor');
const src = { V6: fs.readFileSync(path.join(DIR, 'MultiTickProbeV6.cs'), 'utf8'), T023R12: fs.readFileSync(path.join(DIR, 'T023R12.cs'), 'utf8'), T022Track: fs.readFileSync(path.join(DIR, 'T022Track.cs'), 'utf8') };
const evalNum = s => { s = s.trim().replace(/[dDfF]$/, ''); return /^[-0-9eE.+*\/ ()]+$/.test(s) ? Function('"use strict";return (' + s + ')')() : undefined; };
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LIT_PRE = '(?:const double|static readonly double|public const double|,)\\s*';
const lit = (file, n) => { const m = new RegExp(LIT_PRE + esc(n) + '\\s*=\\s*([^,;]+?)\\s*[,;]').exec(src[file]); return m ? { raw: m[1], v: evalNum(m[1]) } : null; };
const bitsOf = (file, n) => { const m = new RegExp('\\b' + esc(n) + '\\s*=\\s*(?:BitConverter\\.Int64BitsToDouble\\(|B\\()\\s*0x([0-9a-fA-F]+)L?\\)').exec(src[file]); return m ? m[1].toLowerCase().padStart(16, '0') : null; };
const getOf = (file, n) => { const m = new RegExp('\\b' + esc(n) + '\\s*=[^;]*?T024Consts\\.Get\\("([^"]+)"\\)').exec(src[file]); return m ? m[1] : null; };

let nDiff = 0, nMiss = 0, nBitsSame = 0, nBitsBad = 0, nGetSame = 0, nGetBad = 0, nSame = 0;
const rows = [];
const dist = (a, b) => { const x = BigInt('0x' + a), y = BigInt('0x' + b); return (x > y ? x - y : y - x).toString(); };
for (const t of T) {
  const eng = H(t.v); let status = '', csHex = '-', csRaw = '';
  if (t.n === 'h (dt)') { rows.push({ ...t, eng, csHex: '-', csRaw: 'dt = h，来自 ref 的固定步长（1/120）', status: '局部变量' }); continue; }
  const g = getOf(t.file, t.n), b = bitsOf(t.file, t.n);
  if (g) { csRaw = 'T024Consts.Get("' + g + '")'; csHex = H(t.v); status = '读真引擎位模式（t024_consts.json）'; nGetSame++; }
  else if (b) { csRaw = '读位模式 0x' + b; csHex = b; if (b === eng) { status = '读位模式，同'; nBitsSame++; } else { status = '读位模式，**不同** ' + dist(b, eng) + ' ulp'; nBitsBad++; } }
  else {
    const L = lit(t.file, t.n);
    if (t.n === 'Q13_careK' && src[t.file].includes('Math.Min(1.07, Math.Max(0.93, 1.0 - (48.0 - 73.0) * 0.0025))')) {
      const v = Math.min(1.07, Math.max(0.93, 1.0 - (48.0 - 73.0) * 0.0025)); csRaw = 'Math.Min(1.07, Math.Max(0.93, 1.0 - (48.0 - 73.0) * 0.0025))（按 JS 同序求值）'; csHex = H(v);
      if (csHex === eng) { status = '同（表达式）'; nSame++; } else { status = '**差** ' + dist(csHex, eng) + ' ulp'; nDiff++; }
    } else if (t.n === 'P_delta_max_rad' && src[t.file].includes('LibmAtan2.Atan(0.5)')) {
      csRaw = 'LibmAtan2.Atan(0.5)（运行时；与 V8 Math.atan 逐位同：t023_atan2.txt 62073 点 0 不一致）'; csHex = H(Math.atan(0.5));
      if (csHex === eng) { status = '同（表达式）'; nSame++; } else { status = '**差**'; nDiff++; }
    } else if (!L || L.v === undefined) { status = '未解析'; nMiss++; csRaw = '(非字面量)'; }
    else { csRaw = L.raw; csHex = H(L.v); if (csHex === eng) { status = '同'; nSame++; } else { status = '**差** ' + dist(csHex, eng) + ' ulp'; nDiff++; } }
  }
  rows.push({ ...t, eng, csHex, csRaw, status });
}
const out = ['# T-024 常数位模式审计（真引擎运行时 vs C# 写法）', '',
  '真引擎值来自 node 里 setup() 后的运行时对象（出处列）；C# 写法来自 V6 / T023R12 / T022Track 源码。', '',
  '| C# 名 | 文件 | C# 写法 | C# hex | 真引擎 hex | 真引擎出处 | 判定 |', '|---|---|---|---|---|---|---|'];
for (const x of rows) out.push('| ' + x.n + ' | ' + x.file + ' | `' + x.csRaw + '` | ' + x.csHex + ' | ' + x.eng + ' | ' + x.src + ' | ' + x.status + ' |');
out.push('', '合计 ' + rows.length + ' 项：十进制字面量且同 ' + nSame + '；差 ' + nDiff + '；读位模式且同 ' + nBitsSame + '；读位模式但不同 ' + nBitsBad + '；读 t024_consts.json ' + nGetSame + '；未解析 ' + nMiss + '。');
if (!process.argv.includes('--check')) console.log(out.join('\n'));   // --check stays quiet: only the CHECK lines below
if (process.argv.includes('--write')) {
  fs.writeFileSync(path.join(__dirname, BEFORE ? 't024_const_audit_before.txt' : 't024_const_audit.txt'), out.join('\n') + '\n');
  if (!BEFORE) { const vals = {}; for (const t of T) vals[t.n] = H(t.v);
    const meta = { _schema: META_SCHEMA, _count: String(T.length), _node: process.version, _spec_sha256: specSha(), _src_manifest: manifestOf(), _vals_sha256: valsSha(vals) };
    fs.writeFileSync(path.join(__dirname, 'expect', 't024_consts.json'), JSON.stringify(Object.assign(meta, vals), null, 1) + '\n'); }
}
// ---- T-025 第 5 条：--check。真引擎现算全部常数，与 json 逐项（位模式）比对，再校验元数据；任何不一致 exit 1；不写任何文件。
if (process.argv.includes('--check')) {
  const jp = path.join(__dirname, 'expect', 't024_consts.json'); const bad = [];
  let J; try { J = JSON.parse(fs.readFileSync(jp, 'utf8')); } catch (e) { console.error('CHECK FAIL: cannot read ' + jp + ': ' + e.message); process.exit(1); }
  const eng = {}; for (const t of T) eng[t.n] = H(t.v);
  const jk = Object.keys(J).filter(k => !k.startsWith('_'));
  for (const k of Object.keys(eng)) { if (!(k in J)) bad.push('missing in json: ' + k); else if (J[k] !== eng[k]) bad.push('value differs: ' + k + ' json=' + J[k] + ' engine=' + eng[k]); }
  for (const k of jk) if (!(k in eng)) bad.push('extra in json (engine has no such constant): ' + k);
  if (J._schema !== META_SCHEMA) bad.push('_schema ' + J._schema + ' != ' + META_SCHEMA);
  if (J._count !== String(T.length)) bad.push('_count ' + J._count + ' != ' + T.length);
  if (J._vals_sha256 !== valsSha(J)) bad.push('_vals_sha256 does not match the json values (hand-edited?)');
  if (J._src_manifest !== manifestOf()) { const a = new Map((J._src_manifest || '').split(';').map(x => x.split(':'))), b = new Map(manifestOf().split(';').map(x => x.split(':')));
    for (const [p, h] of b) if (a.get(p) !== h) bad.push('source file changed since --write: ' + p);
    for (const p of a.keys()) if (!b.has(p)) bad.push('manifest lists a file the checker does not know: ' + p); }
  if (J._spec_sha256 !== specSha()) bad.push('_spec_sha256 differs (Q17_CANDIDATE / node version / spec changed)');
  console.log('CHECK: engine constants=' + T.length + ' json constants=' + jk.length + ' mismatches=' + bad.length);
  for (const b of bad.slice(0, 40)) console.log('  ' + b);
  process.exit(bad.length ? 1 : 0);
}
