'use strict';
/* Regression test for the handoff content hash and the v10 registry rules (qa/handoff_v10.cjs).
 * Read-only against the repository: every mutation happens on in-memory copies or on a temp copy under os.tmpdir().
 * Usage (from html/):  node qa/handoff_v10_test.cjs
 * Exit 0 = every check passed. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const V = require('./handoff_v10.cjs');
const F = require('./handoff_v10_fixture.cjs');

const HTML = path.resolve(__dirname, '..');
const MONO = path.resolve(HTML, '..');
const read = p => fs.readFileSync(p, 'utf8');
const clone = o => JSON.parse(JSON.stringify(o));
const LEGACY_SHA = 'a7ea09ed08c3bcfc0674d141665111d391bd65db5d8a2c119fe8d901f013b51e';
let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + label); }
  else { fail++; console.log('  FAIL  ' + label + (detail ? '   -> ' + detail : '')); }
}
const section = t => console.log('\n== ' + t);

const FIX = path.join(__dirname, 'fixtures_v10');
const real = JSON.parse(read(path.join(HTML, 'handoff.json')));
const hasV10 = V.presence(real).mode === 'v10';
// The reference points below are FROZEN copies of the pre-registration baseline (ced4893), checked into qa/fixtures_v10/.
// They never depend on what the working tree holds today, so the meaning of every check is the same on any commit.
const LEGACY_FILE_SHA = '42516c9332afddc879e7b8f01011e26666d6279c8f672b19721fec88aa70c8c0';
const BASELINE_FREEZE_SHA = '2bf591fbc72a5a9de590505c117a038d0c9c8033412e92d24b46e81bf6afd81b';
const legacyRaw0 = fs.readFileSync(path.join(FIX, 'handoff_legacy_ced4893.json'));
const baselineFreeze = fs.readFileSync(path.join(FIX, 'FREEZE_baseline_ced4893.md'));
const sha256 = b => require('crypto').createHash('sha256').update(b).digest('hex');
if (sha256(legacyRaw0) !== LEGACY_FILE_SHA || sha256(baselineFreeze) !== BASELINE_FREEZE_SHA) { console.log('  FAIL  the frozen baseline fixtures were altered'); process.exit(1); }
const legacy = JSON.parse(legacyRaw0.toString('utf8'));       // the old data, exactly as it was before the v10 registration
const grp = F.buildFixtureGroup();
const withGroup = (h, g) => Object.assign(clone(h), clone(g));

section('1. legacy path is unchanged');
check('legacy data: group is "legacy" and has 0 errors', V.presence(legacy).mode === 'legacy' && V.validateV10(legacy).length === 0);
check('legacy data: content sha is the frozen a7ea09ed…', V.contentSha(legacy) === LEGACY_SHA, V.contentSha(legacy));
check('frozen old data -> content hash a7ea09ed… (the baseline value), and the file itself still says so',
  V.contentSha(legacy) === LEGACY_SHA && legacy.content_sha256 === LEGACY_SHA);
check('the registered data (if present) is still the old data plus the three segments: old top-level keys identical except content_sha256',
  !hasV10 || Object.keys(legacy).every(k => k === 'content_sha256' || JSON.stringify(legacy[k]) === JSON.stringify(real[k])));
const oldParts = legacy.parts.map(p => p.name);
check('the 10 old parts keep their names and order',
  JSON.stringify(oldParts) === JSON.stringify(['RW_FLAP', 'FW_FLAP', 'FENDER_FL', 'FENDER_FR', 'POD_LOUVER_L', 'POD_LOUVER_R', 'DIFF_FLAP', 'SPINE', 'DISC_FR', 'TAIL_BAR']), oldParts.join(','));

section('2. group rule: all three or none');
check('fixture group is valid (0 errors)', V.validateV10(withGroup(legacy, grp)).length === 0, V.formatErrors(V.validateV10(withGroup(legacy, grp))).join(' | '));
for (const k of V.V10_KEYS) {
  const h = withGroup(legacy, grp); delete h[k];
  const e = V.validateV10(h);
  check('missing ' + k + ' -> rejected, names the missing segment', e.length === 1 && e[0].field === k && /group/.test(e[0].reason), JSON.stringify(e));
}
for (const keep of V.V10_KEYS) {
  const h = withGroup(legacy, grp); for (const k of V.V10_KEYS) if (k !== keep) delete h[k];
  check('only ' + keep + ' present -> rejected', V.validateV10(h).length === 1);
}
check('a partial group never reaches the hash (canonical ignores partial segments)', (() => { const h = withGroup(legacy, grp); delete h.signals_v10; return V.contentSha(h) === LEGACY_SHA; })());

section('3. each segment changes the hash');
const base = withGroup(legacy, grp), baseSha = V.contentSha(base);
check('adding the group changes the hash away from the legacy value', baseSha !== LEGACY_SHA);
const mut = (name, fn) => { const h = clone(base); fn(h); const s = V.contentSha(h); check(name + ' -> hash changes', s !== baseSha); };
mut('parts_v10: travel value', h => { h.parts_v10.items.find(p => p.name === 'Z3A_L').travel = 0.081; });
mut('parts_v10: duration default', h => { h.parts_v10.items.find(p => p.name === 'Z5B').duration_s_default = 0.11; });
mut('parts_v10: display name (label only still locked)', h => { h.parts_v10.items.find(p => p.name === 'Z3B_L').display_cn = '改名'; });
mut('control_states_v10: state membership order/content', h => { h.control_states_v10.items.find(s => s.id === 'Z3').parts.reverse(); });
mut('control_states_v10: overlay field', h => { h.control_states_v10.overlays[0].ignored_signals.push('x'); });
mut('signals_v10: status', h => { h.signals_v10.items.find(s => s.id === 'throttleLevel').meaning = 'changed'; });
mut('signals_v10: unit', h => { h.signals_v10.items.find(s => s.id === 'speed').unit = 'm_per_s'; });
check('same content, different key order -> same hash (canonical sorts keys)', (() => {
  const h = clone(base); const g = h.parts_v10.items[0]; const o = {}; for (const k of Object.keys(g).reverse()) o[k] = g[k]; h.parts_v10.items[0] = o; return V.contentSha(h) === baseSha; })());
check('hash does not depend on the old canonical file (function takes handoff.json only)', V.contentSha.length === 1 && V.canonicalText.length === 1);

section('4. counter-examples are rejected, with object + field + reason');
function reject(name, fn, want) {
  const h = clone(base); fn(h);
  const e = V.validateV10(h);
  const hit = e.find(x => (!want.object || x.object === want.object) && (!want.field || x.field === want.field) && (!want.reason || want.reason.test(x.reason)));
  check(name, !!hit, hit ? '' : 'errors were: ' + JSON.stringify(e.slice(0, 4)));
  if (hit) check('  ...and the message is specific (object/field/reason all non-empty)', hit.object && hit.field && hit.reason.length > 10);
}
reject('duplicate part name', h => { h.parts_v10.items.push(clone(h.parts_v10.items[0])); }, { object: 'Z1B', field: 'name', reason: /duplicate/ });
reject('missing part (15 of 16)', h => { h.parts_v10.items = h.parts_v10.items.filter(p => p.name !== 'Z4C'); }, { object: 'Z4C', field: 'name', reason: /not registered/ });
reject('unknown extra part', h => { const p = clone(h.parts_v10.items[0]); p.name = 'Z9X'; h.parts_v10.items.push(p); }, { object: 'Z9X', reason: /unexpected/ });
reject('Chinese display name used as the key', h => { h.parts_v10.items.find(p => p.name === 'Z3B_L').name = '侧箱前口盖'; }, { object: '侧箱前口盖', reason: /unexpected/ });
reject('wheel ring on the wrong wheel (RL tagged FL)', h => { h.parts_v10.items.find(p => p.name === 'Z2A_RL').wheel = 'FL'; }, { object: 'Z2A_RL', field: 'wheel' });
reject('rear ring mounted to a front wheel node', h => { h.parts_v10.items.find(p => p.name === 'Z2A_RR').wheel_mount.planned_target = 'wheel:FR'; }, { object: 'Z2A_RR', field: 'wheel_mount.planned_target' });
reject('front ring that does not inherit steering', h => { h.parts_v10.items.find(p => p.name === 'Z2A_FL').wheel_mount.inherits_steer = false; }, { object: 'Z2A_FL', field: 'wheel_mount.inherits_steer' });
reject('rear ring that inherits steering', h => { h.parts_v10.items.find(p => p.name === 'Z2A_RL').wheel_mount.inherits_steer = true; }, { object: 'Z2A_RL', field: 'wheel_mount.inherits_steer' });
reject('ring slide in fixed body axis instead of wheel axis', h => { h.parts_v10.items.find(p => p.name === 'Z2A_FR').wheel_mount.slide_axis_space = 'car-local'; }, { object: 'Z2A_FR', field: 'wheel_mount.slide_axis_space' });
reject('scene node claimed as verified', h => { h.parts_v10.items.find(p => p.name === 'Z2A_FL').wheel_mount.scene_node_status = 'verified'; }, { object: 'Z2A_FL', field: 'wheel_mount.scene_node_status' });
reject('left ring slides outward instead of inward', h => { h.parts_v10.items.find(p => p.name === 'Z2A_FL').direction = [0, 1, 0]; }, { object: 'Z2A_FL', field: 'direction', reason: /wrong direction/ });
reject('right pair not mirrored (Z3A_R same Y as Z3A_L is fine, but Z2A_FR copies FL)', h => { h.parts_v10.items.find(p => p.name === 'Z2A_FR').direction = [0, -1, 0]; }, { object: 'Z2A_FR', field: 'direction' });
reject('Z3A slides down instead of up', h => { h.parts_v10.items.find(p => p.name === 'Z3A_L').direction = [0, 0, -1]; }, { object: 'Z3A_L', field: 'direction' });
reject('Z3B slides forward instead of to the tail', h => { h.parts_v10.items.find(p => p.name === 'Z3B_R').direction = [1, 0, 0]; }, { object: 'Z3B_R', field: 'direction' });
reject('Z3A_R travel differs from Z3A_L', h => { const p = h.parts_v10.items.find(q => q.name === 'Z3A_R'); p.travel = 0.07; p.source_travel_m = 0.07; }, { object: 'Z3A_R', field: 'travel', reason: /pair/ });
reject('travel rescaled by 2.8333 (handoff_unit value must equal the poses number)', h => { h.parts_v10.items.find(p => p.name === 'Z4B').travel = 0.05 * 2.8333; }, { object: 'Z4B', field: 'travel', reason: /unchanged/ });
reject('unit says metres', h => { h.parts_v10.items.find(p => p.name === 'Z4B').unit = 'm'; }, { object: 'Z4B', field: 'unit' });
reject('rotation axis +Y (would need the angle flipped)', h => { h.parts_v10.items.find(p => p.name === 'Z5B').axis_direction = [0, 1, 0]; }, { object: 'Z5B', field: 'axis_direction', reason: /wrong axis/ });
reject('rotation angle flipped a second time (Z4A positive)', h => { const p = h.parts_v10.items.find(q => q.name === 'Z4A'); p.angle_rad = -p.angle_rad; p.angle_deg = -p.angle_deg; }, { object: 'Z4A', field: 'angle_rad', reason: /sign/ });
reject('degrees disagree with radians', h => { h.parts_v10.items.find(p => p.name === 'Z1B').angle_deg += 0.5; }, { object: 'Z1B', field: 'angle_deg' });
reject('slide that carries an axis point', h => { h.parts_v10.items.find(p => p.name === 'Z4B').axis_point = [0, 0, 0]; }, { object: 'Z4B', field: 'axis_point' });
reject('deployed probe contradicts the action', h => { h.parts_v10.items.find(p => p.name === 'Z3A_L').probes.deployed[2] += 0.01; }, { object: 'Z3A_L', field: 'probes.deployed', reason: /contradicts/ });
reject('half-way probe contradicts the action', h => { h.parts_v10.items.find(p => p.name === 'Z5B').probes.half[0] += 0.01; }, { object: 'Z5B', field: 'probes.half' });
reject('left part placed at -Y', h => { const p = h.parts_v10.items.find(q => q.name === 'Z1A_L'); p.probes.stowed[1] = -0.2; p.probes.half[1] = -0.2; p.probes.deployed[1] = -0.2; }, { object: 'Z1A_L', field: 'probes.stowed', reason: /left/ });
reject('non-finite number', h => { h.parts_v10.items.find(p => p.name === 'Z4C').travel = null; }, { object: 'Z4C', field: 'travel' });
reject('part with a parent (poses semantics are null)', h => { h.parts_v10.items.find(p => p.name === 'Z4B').parent = 'Z4A'; }, { object: 'Z4B', field: 'parent' });
reject('part controlled by the wrong state', h => { h.parts_v10.items.find(p => p.name === 'Z4B').control_state = 'Z5'; }, { object: 'Z4B', field: 'control_state' });
reject('control state lists a part twice', h => { h.control_states_v10.items.find(s => s.id === 'Z3').parts.push('Z3A_L'); }, { object: 'Z3', field: 'parts', reason: /twice/ });
reject('control state lists an unregistered part', h => { h.control_states_v10.items.find(s => s.id === 'Z1').parts.push('Z1X'); }, { object: 'Z1', field: 'parts', reason: /unregistered/ });
reject('part says its state but the state omits it (one-way reference)', h => { h.control_states_v10.items.find(s => s.id === 'Z4').parts = ['Z4A', 'Z4C']; }, { object: 'Z4', field: 'parts', reason: /not listed/ });
reject('state lists a part that points elsewhere', h => { h.control_states_v10.items.find(s => s.id === 'Z5').parts.push('Z4B'); }, { object: 'Z5', field: 'parts', reason: /control_state/ });
reject('9th control state', h => { h.control_states_v10.items.push({ id: 'E', display_cn: 'E', zone: 'Z1', wheel: null, parts: [], overlay: 'E_show', signals: ['boost'] }); }, { object: 'E', reason: /unexpected/ });
reject('E is declared a control state', h => { h.control_states_v10.overlays[0].is_control_state = true; }, { object: 'E_show', field: 'is_control_state' });
reject('physics allowed to read animation state', h => { h.control_states_v10.overlays[0].physics_reads_animation_state = true; }, { object: 'E_show', field: 'physics_reads_animation_state' });
reject('denied request counted as a trigger', h => { h.control_states_v10.overlays[0].trigger_signals.push('cue_q18r12_pulse_denied'); }, { object: 'E_show', field: 'trigger_signals', reason: /denied/ });
reject('denied cue not listed as ignored', h => { h.control_states_v10.overlays[0].ignored_signals = []; }, { object: 'E_show', field: 'ignored_signals' });
reject('state refers to an unregistered signal', h => { h.control_states_v10.items.find(s => s.id === 'Z4').signals = ['speedFracX']; }, { object: 'Z4', field: 'signals', reason: /unregistered/ });
reject('wheel state reads the pedal as temperature', h => { h.control_states_v10.items.find(s => s.id === 'Z2_FL').signals = ['brake']; }, { object: 'Z2_FL', field: 'signals' });
reject('wheel state reads another wheel temperature', h => { h.control_states_v10.items.find(s => s.id === 'Z2_RR').signals = ['wheelBrakeTemp_FL']; }, { object: 'Z2_RR', field: 'signals', reason: /own wheel/ });
reject('level signal served by the binary brake driver', h => { h.control_states_v10.items.find(s => s.id === 'Z5').signals = ['brake']; }, { object: 'Z5', field: 'signals', reason: /must not stand in/ });
reject('missing signal marked readable', h => { const s = h.signals_v10.items.find(x => x.id === 'wheelBrakeTemp_FL'); s.status = 'readable'; s.source = { driver: 'brakeHeat' }; }, { object: 'wheelBrakeTemp_FL' });
reject('missing signal with a stand-in default value of 0', h => { h.signals_v10.items.find(s => s.id === 'throttleLevel').default_value = 0; }, { object: 'throttleLevel', field: 'default_value' });
reject('missing signal without the "unavailable, not zero" declaration', h => { delete h.signals_v10.items.find(s => s.id === 'brakeLevel').missing_semantics; }, { object: 'brakeLevel', field: 'missing_semantics' });
reject('one temperature duplicated for four wheels (wheel id wrong)', h => { h.signals_v10.items.find(s => s.id === 'wheelBrakeTemp_RR').wheel = 'FL'; }, { object: 'wheelBrakeTemp_RR', field: 'wheel' });
reject('signal that claims a driver the handoff does not have', h => { h.signals_v10.items.find(s => s.id === 'boost').source = { driver: 'nitro' }; }, { object: 'boost', field: 'source.driver' });
reject('signal that claims a cue the handoff does not have', h => { h.signals_v10.items.find(s => s.id === 'cue_q18r12_pulse').source = { cue: 'q18r99_pulse' }; }, { object: 'cue_q18r12_pulse', field: 'source.cue' });
reject('derived signal "derivable" while its input is missing', h => { h.signals_v10.items.find(s => s.id === 'speedFrac').status = 'derivable'; }, { object: 'speedFrac', field: 'status', reason: /input/ });
reject('derived signal marked readable', h => { h.signals_v10.items.find(s => s.id === 'steerFrac').status = 'readable'; }, { object: 'steerFrac', field: 'status' });
reject('duplicate signal id', h => { h.signals_v10.items.push(clone(h.signals_v10.items[0])); }, { object: 'steer', field: 'id', reason: /duplicate/ });
reject('required signal removed', h => { h.signals_v10.items = h.signals_v10.items.filter(s => s.id !== 'vTop'); }, { object: 'vTop', reason: /required/ });
reject('registry_version wrong', h => { h.signals_v10.registry_version = '2'; }, { object: 'signals_v10', field: 'registry_version' });

section('5. tools: dry-run is read-only and refuses unsynchronised data (temp copy)');
function makeRoot() {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'hv10test-'));
  fs.mkdirSync(path.join(r, 'unity/Q18_Unity/Assets/Handoff'), { recursive: true });
  fs.cpSync(HTML, path.join(r, 'html'), { recursive: true, filter: s => !/[\\/](dist|node_modules|golden|vendor)([\\/]|$)/.test(s) });
  for (const f of ['handoff.json', 'FREEZE.md']) fs.copyFileSync(path.join(MONO, 'unity/Q18_Unity/Assets/Handoff', f), path.join(r, 'unity/Q18_Unity/Assets/Handoff', f));
  return r;
}
const run = (script, args, cwd) => spawnSync(process.execPath, [path.join(cwd, 'html', 'qa', script), ...args, '--root=' + cwd], { encoding: 'utf8', cwd: path.join(cwd, 'html') });
const snap = r => ['html/handoff.json', 'html/handoff.canonical.json', 'unity/Q18_Unity/Assets/Handoff/handoff.json', 'unity/Q18_Unity/Assets/Handoff/FREEZE.md'].map(f => V.sha256buf(fs.readFileSync(path.join(r, f)))).join('|');

const roots = [];
{
  const r = makeRoot(); roots.push(r);
  const hv = path.join(r, 'html/handoff.json');
  const orig = JSON.parse(read(hv));
  const baseState = V.presence(orig).mode === 'v10';
  // dry-run on the current data in the copy
  const before = snap(r);
  const d0 = run('change_handoff.cjs', [], r);
  check('dry-run on the current data exits ' + (baseState ? '0 (v10 registered)' : '0 (legacy)'), d0.status === 0, d0.stdout.slice(-300) + d0.stderr.slice(-300));
  check('dry-run wrote nothing (4 files unchanged)', snap(r) === before);

  // stale canonical on disk
  fs.writeFileSync(path.join(r, 'html/handoff.canonical.json'), read(path.join(r, 'html/handoff.canonical.json')).replace('"hash_algo"', '"hash_algo_x"'));
  const d1 = run('change_handoff.cjs', [], r);
  check('stale canonical on disk -> dry-run exits non-zero', d1.status !== 0 && /stale/.test(d1.stderr + d1.stdout), 'status ' + d1.status);
  const g1 = run('gen_canonical.cjs', ['--check'], r);
  check('gen_canonical --check on a stale canonical exits non-zero and writes nothing', g1.status !== 0 && /stale|differs/.test(g1.stderr + g1.stdout), 'status ' + g1.status + ' ' + (g1.stderr || g1.stdout).slice(0, 160));
  fs.copyFileSync(path.join(HTML, 'handoff.canonical.json'), path.join(r, 'html/handoff.canonical.json'));

  // unity copy out of sync
  fs.appendFileSync(path.join(r, 'unity/Q18_Unity/Assets/Handoff/handoff.json'), ' ');
  const d2 = run('change_handoff.cjs', [], r);
  check('unity copy differs -> dry-run exits non-zero (was only a warning before)', d2.status !== 0 && /out of sync/.test(d2.stderr + d2.stdout), 'status ' + d2.status);
  fs.copyFileSync(hv, path.join(r, 'unity/Q18_Unity/Assets/Handoff/handoff.json'));

  // FREEZE file hash does not match
  const fp = path.join(r, 'unity/Q18_Unity/Assets/Handoff/FREEZE.md');
  const fz = read(fp);
  fs.writeFileSync(fp, fz.replace(/- handoff\.json sha256: [a-f0-9]{64}/, '- handoff.json sha256: ' + '0'.repeat(64)));
  const d3 = run('change_handoff.cjs', [], r);
  check('FREEZE file hash wrong -> dry-run exits non-zero', d3.status !== 0, 'status ' + d3.status);
  fs.writeFileSync(fp, fz);
}
{
  // v10 acceptance mode + dropped group, on a temp copy that is turned into v10 with the fixture
  const r = makeRoot(); roots.push(r);
  const hvp = path.join(r, 'html/handoff.json');
  const legacyRaw = read(hvp);
  const a0 = run('change_handoff.cjs', ['--require-v10'], r);
  if (V.presence(real).mode === 'legacy') check('legacy data + --require-v10 -> refuses (must not report success)', a0.status !== 0 && /v10 acceptance mode/.test(a0.stderr), 'status ' + a0.status);
  // insert the fixture group textually (the tool only rewrites the content_sha256 field)
  const h = JSON.parse(legacyRaw); Object.assign(h, clone(grp));
  fs.writeFileSync(hvp, JSON.stringify(h, null, 2) + '\n');
  const dm = run('change_handoff.cjs', [], r);
  check('v10 group added but hash not updated -> dry-run exits non-zero (mismatch)', dm.status !== 0 && /mismatch/i.test(dm.stderr + dm.stdout));
  const acc = run('change_handoff.cjs', ['--accept'], r);
  check('--accept on the fixture group succeeds', acc.status === 0, acc.stdout.slice(-300) + acc.stderr.slice(-300));
  const dr = run('change_handoff.cjs', ['--require-v10'], r);
  check('after accept: dry-run with --require-v10 exits 0', dr.status === 0, dr.stdout.slice(-300) + dr.stderr.slice(-300));
  check('after accept: unity copy is byte-identical to the html copy', read(hvp) === read(path.join(r, 'unity/Q18_Unity/Assets/Handoff/handoff.json')));
  const frz = read(path.join(r, 'unity/Q18_Unity/Assets/Handoff/FREEZE.md'));
  check('after accept: FREEZE has the v10 marker and the current content hash',
    V.FREEZE_MARKER_RE.test(frz) && /content_sha256 \(current\): [a-f0-9]{64}/.test(frz));
  check('after accept: the old "(v5)" history line is byte-for-byte untouched (value and label)',
    frz.split('\n').includes('- content_sha256 (v5): ' + LEGACY_SHA) && frz.includes('- content_sha256 (v3, 作废): 0d8644f3dd183e51627900806af173b57318fc4367f66dd7764accfea07421f1'));
  check('after accept: every FREEZE line of the baseline is still present unchanged except the handoff file-hash line',
    baselineFreeze.toString('utf8').split('\n').filter(l => !/^- handoff\.json sha256:/.test(l)).every(l => frz.split('\n').includes(l)));
  const again = snap(r); run('change_handoff.cjs', ['--accept'], r);
  check('second --accept produces no further change (idempotent)', snap(r) === again);
  const g2 = run('gen_canonical.cjs', [], r);
  check('gen_canonical on the v10 data agrees with change_handoff (exit 0, same canonical)', g2.status === 0 && snap(r) === again, g2.stdout.slice(-200));

  // drop the whole group from handoff.json, as if it had been deleted by mistake
  const dropped = JSON.parse(read(hvp)); for (const k of V.V10_KEYS) delete dropped[k];
  fs.writeFileSync(hvp, JSON.stringify(dropped, null, 2) + '\n');
  const canonBefore = read(path.join(r, 'html/handoff.canonical.json'));
  const dd = run('change_handoff.cjs', [], r);
  check('whole group deleted: dry-run exits non-zero and says the group was dropped', dd.status !== 0 && /dropped or damaged/.test(dd.stderr), dd.stderr.slice(-200));
  const da = run('change_handoff.cjs', ['--accept'], r);
  check('whole group deleted: --accept refuses (does not "repair" by regenerating a legacy canonical)', da.status !== 0, 'status ' + da.status);
  check('whole group deleted: the old canonical file on disk still holds the group (it is the stale evidence)', /"parts_v10"/.test(canonBefore));
  check('whole group deleted: neither tool refilled handoff.json from that canonical', !('parts_v10' in JSON.parse(read(hvp))));
  check('whole group deleted: neither tool rewrote the canonical file (still the v10 text)', read(path.join(r, 'html/handoff.canonical.json')) === canonBefore);
}
for (const r of roots) fs.rmSync(r, { recursive: true, force: true });

/* ------------------------------------------------------------------------------------------------------------------
 * 6. Rejections are decided BEFORE any write (both entry points, every applicable mode).
 *    For each bad sample: build the sample, snapshot the 4 files AFTER the damage and BEFORE the run (never the clean
 *    originals), run, then demand non-zero exit, the right reason, and byte-identical files. The sample dirs live in
 *    os.tmpdir(); the tools run with --root=, and nothing here touches the repository. */
section('6. write-before-check: rejected inputs leave all four files byte-identical');
const FILES4 = ['html/handoff.json', 'html/handoff.canonical.json', 'unity/Q18_Unity/Assets/Handoff/handoff.json', 'unity/Q18_Unity/Assets/Handoff/FREEZE.md'];
const fp = r => Object.fromEntries(FILES4.map(f => [f, sha256(fs.readFileSync(path.join(r, f)))]));
const rdr = (r, f) => fs.readFileSync(path.join(r, f), 'utf8');
const wrr = (r, f, t) => fs.writeFileSync(path.join(r, f), t);
const [FH, FC, FU, FF] = FILES4;
function sample(name, damage) {
  if (!hasV10) return null;
  const r = makeRoot(); roots6.push(r); damage(r); return r;
}
const roots6 = [];
const dropSeg = (r, keepFieldOld) => {
  const h = JSON.parse(rdr(r, FH)); for (const k of V.V10_KEYS) delete h[k];
  if (keepFieldOld) h.content_sha256 = LEGACY_SHA;
  const t = JSON.stringify(h, null, 2) + '\n'; wrr(r, FH, t);          // only the INPUT table is damaged; Unity copy, canonical, FREEZE stay registered
};
function mustReject(label, r, script, args, reason) {
  const before = fp(r);
  const x = run(script, args, r);
  const after = fp(r);
  const same = FILES4.every(f => before[f] === after[f]);
  const why = reason.test(x.stderr + x.stdout);
  check(label + ' -> exit non-zero, right reason, 4 files byte-identical', x.status !== 0 && x.status !== null && why && same,
    'exit ' + x.status + (why ? '' : ', reason not matched: ' + (x.stderr || x.stdout).slice(0, 160)) + (same ? '' : ', CHANGED: ' + FILES4.filter(f => before[f] !== after[f]).join(',')));
  return { before, after, x };
}
const BOTH = [['change_handoff dry-run', 'change_handoff.cjs', []], ['change_handoff --require-v10', 'change_handoff.cjs', ['--require-v10']], ['change_handoff --accept', 'change_handoff.cjs', ['--accept']],
  ['gen_canonical --check', 'gen_canonical.cjs', ['--check']], ['gen_canonical (write)', 'gen_canonical.cjs', []], ['gen_canonical --require-v10 --check', 'gen_canonical.cjs', ['--require-v10', '--check']]];
const READ_ONLY = BOTH.filter(b => !/--accept|write/.test(b[0]));
const T = (name, builder, reason, modes) => { if (!hasV10) return; for (const [lab, script, args] of modes || BOTH) mustReject(name + ' | ' + lab, sample(name, builder), script, args, reason); };

// A: FREEZE of a registered v10 loses a line, or holds a bad one
T('A: FREEZE has no "content_sha256 (current)" line', r => wrr(r, FF, rdr(r, FF).replace(/^- content_sha256 \(current\): [a-f0-9]{64}\n/m, '')), /content_sha256 \(current\).*missing/s);
T('A2: FREEZE (current) line duplicated', r => wrr(r, FF, rdr(r, FF).replace(/^(- content_sha256 \(current\): [a-f0-9]{64})\n/m, '$1\n$1\n')), /content_sha256 \(current\).*appears 2 times/s);
T('A3: FREEZE (current) value wrong', r => wrr(r, FF, rdr(r, FF).replace(/^(- content_sha256 \(current\): )[a-f0-9]{64}/m, '$1' + 'a'.repeat(64))), /content_sha256 \(current\)/, READ_ONLY);
T('A4: FREEZE (current) value malformed (63 hex)', r => wrr(r, FF, rdr(r, FF).replace(/^(- content_sha256 \(current\): )[a-f0-9]{64}/m, '$1' + 'a'.repeat(63))), /content_sha256 \(current\).*not "- content_sha256/s);
T('A5: FREEZE v10 marker line missing', r => wrr(r, FF, rdr(r, FF).replace(/^- v10 registry .*\n/m, '')), /v10 registry marker.*missing|dropped or damaged|marker/s);
T('A6: FREEZE v10 marker duplicated', r => wrr(r, FF, rdr(r, FF).replace(/^(- v10 registry .*)\n/m, '$1\n$1\n')), /marker.*appears 2 times/s);
T('A7: FREEZE v10 marker says "absent"', r => wrr(r, FF, rdr(r, FF).replace(/present — /, 'absent — ')), /marker/);
T('A8: FREEZE v10 marker counts disagree with the data', r => wrr(r, FF, rdr(r, FF).replace('16 parts', '15 parts')), /marker.*15\/8\/15|says 15\/8\/15/s, READ_ONLY);
T('A9: FREEZE file-hash line duplicated', r => wrr(r, FF, rdr(r, FF).replace(/^(- handoff\.json sha256: [a-f0-9]{64})\n/m, '$1\n$1\n')), /handoff\.json sha256.*appears 2 times/s);
T('A10: only the (v5) history line left as "current" (marker removed AND current removed)', r => wrr(r, FF, rdr(r, FF).replace(/^- content_sha256 \(current\): [a-f0-9]{64}\n/m, '').replace(/^- v10 registry .*\n/m, '')), /dropped or damaged|current/);
T('A11: FREEZE record points at a different Unity copy (file hash line altered)', r => wrr(r, FF, rdr(r, FF).replace(/^(- handoff\.json sha256: )[a-f0-9]{64}/m, '$1' + 'b'.repeat(64))), /handoff\.json sha256/);

// B: the three segments are lost from the INPUT table (Unity copy, canonical and FREEZE stay registered)
T('B: three segments deleted, hash field kept', r => dropSeg(r, false), /dropped or damaged|v10 acceptance mode/);
T('B2: three segments deleted AND the old hash a7ea09ed swapped back in', r => dropSeg(r, true), /dropped or damaged|v10 acceptance mode/);
for (const k of V.V10_KEYS) T('B3: only ' + k + ' deleted (partial group)', r => { const h = JSON.parse(rdr(r, FH)); delete h[k]; wrr(r, FH, JSON.stringify(h, null, 2) + '\n'); }, /group|missing/);
for (const keep of V.V10_KEYS) T('B4: only ' + keep + ' kept', r => { const h = JSON.parse(rdr(r, FH)); for (const k of V.V10_KEYS) if (k !== keep) delete h[k]; wrr(r, FH, JSON.stringify(h, null, 2) + '\n'); }, /group|missing/);
T('B5: segments deleted, FREEZE marker also removed but the frozen Unity copy and canonical still hold them', r => { dropSeg(r, true); wrr(r, FF, rdr(r, FF).replace(/^- v10 registry .*\n/m, '')); }, /dropped or damaged/);
T('B6: three segments deleted and every other file damaged to match (canonical rebuilt as legacy, FREEZE edited) but the frozen Unity copy still holds them', r => {
  dropSeg(r, true); const h = JSON.parse(rdr(r, FH)); wrr(r, FC, V.canonicalText(h));
  wrr(r, FF, rdr(r, FF).replace(/^- content_sha256 \(current\): [a-f0-9]{64}\n/m, '').replace(/^- v10 registry .*\n/m, ''));
}, /dropped or damaged|frozen Unity copy/);

// C: wrong hash / wrong file state
T('C: handoff.json content_sha256 field wrong (v10 data intact)', r => wrr(r, FH, rdr(r, FH).replace(/"content_sha256": "[a-f0-9]{64}"/, '"content_sha256": "' + 'c'.repeat(64) + '"')), /mismatch/i, BOTH.filter(b => !/--accept/.test(b[0]) && !/--require-v10 --check/.test(b[0])));
T('C2: canonical file on disk stale', r => wrr(r, FC, rdr(r, FC).replace('"hash_algo"', '"hash_algo_x"')), /stale|differs/, READ_ONLY);
T('C3: Unity copy differs from the html copy', r => fs.appendFileSync(path.join(r, FU), ' '), /out of sync/, READ_ONLY);
T('C4: handoff.json is not valid JSON', r => wrr(r, FH, rdr(r, FH).slice(0, 500)), /not valid JSON/);
T('C5: v10 content invalid (a required signal removed; hash re-stamped so only the registry rule can catch it)', r => {
  const h = JSON.parse(rdr(r, FH)); h.signals_v10.items = h.signals_v10.items.filter(s => s.id !== 'vTop'); wrr(r, FH, JSON.stringify(h, null, 2) + '\n');
}, /vTop|required/);

// D: legacy data and --require-v10
if (hasV10) {
  const legacyRoot = () => {
    const r = makeRoot(); roots6.push(r);
    const lh = path.join(r, FH); fs.writeFileSync(lh, legacyRaw0); fs.copyFileSync(lh, path.join(r, FU));
    fs.writeFileSync(path.join(r, FC), V.canonicalText(legacy));
    fs.writeFileSync(path.join(r, FF), baselineFreeze.toString('utf8').replace(/^(- handoff\.json sha256: )[a-f0-9]{64}/m, '$1' + sha256(legacyRaw0)));
    return r;
  };
  for (const [lab, script, args] of BOTH.filter(b => /require-v10/.test(b[0]) && !/--accept/.test(b[0]))) {
    const r = legacyRoot(); mustReject('D: legacy data + --require-v10 | ' + lab, r, script, args, /v10 acceptance mode/);
  }
  // positive: legacy rules still work on pure legacy data, in both tools, and write nothing in read-only modes
  for (const [lab, script, args] of [['change_handoff dry-run', 'change_handoff.cjs', []], ['gen_canonical --check', 'gen_canonical.cjs', ['--check']]]) {
    const r = legacyRoot(), before = fp(r); const x = run(script, args, r);
    check('E+: legacy data, legacy rules, no flag | ' + lab + ' -> exit 0 and nothing written', x.status === 0 && FILES4.every(f => before[f] === fp(r)[f]), 'exit ' + x.status + ' ' + (x.stderr || x.stdout).slice(-200));
  }
  { // first-time registration from legal legacy data: the formal tool writes current + marker, history lines stay
    const r = legacyRoot(); const h = JSON.parse(legacyRaw0.toString('utf8')); Object.assign(h, clone(grp));
    fs.writeFileSync(path.join(r, FH), JSON.stringify(h, null, 2) + '\n');
    const dry = run('gen_canonical.cjs', ['--check'], r);
    check('F: first-time registration: before --accept the read-only gen_canonical --check refuses (record and canonical not yet updated)', dry.status !== 0);
    const acc = run('change_handoff.cjs', ['--accept'], r);
    const frz = rdr(r, FF);
    check('F: first-time registration with change_handoff --accept succeeds', acc.status === 0, (acc.stderr || acc.stdout).slice(-300));
    check('F: ...FREEZE now has exactly one (current), exactly one marker, and the (v5) line is untouched',
      (frz.match(/^- content_sha256 \(current\)/gm) || []).length === 1 && (frz.match(/^- v10 registry /gm) || []).length === 1 && frz.split('\n').includes('- content_sha256 (v5): ' + LEGACY_SHA));
    const again = fp(r);
    check('F: ...a second --accept and a gen_canonical write change nothing (stable)', (run('change_handoff.cjs', ['--accept'], r), run('gen_canonical.cjs', [], r), FILES4.every(f => again[f] === fp(r)[f])));
    check('F: ...both read-only entry points now exit 0', run('change_handoff.cjs', ['--require-v10'], r).status === 0 && run('gen_canonical.cjs', ['--check', '--require-v10'], r).status === 0);
  }
  { // gen_canonical may be run BEFORE the first change_handoff --accept: it must not mistake that for damage, and must not touch handoff.json
    const r = legacyRoot(); const h = JSON.parse(legacyRaw0.toString('utf8')); Object.assign(h, clone(grp));
    const raw = JSON.stringify(h, null, 2) + '\n'; fs.writeFileSync(path.join(r, FH), raw);
    const before = fp(r); const x = run('gen_canonical.cjs', [], r);
    check('G: gen_canonical (write) on a hash that is not yet updated is refused BEFORE it writes the canonical file', x.status !== 0 && /mismatch/i.test(x.stderr + x.stdout) && FILES4.every(f => before[f] === fp(r)[f]), 'exit ' + x.status);
  }
  { // damage that must NOT be washed out by --accept: the same samples, accept run first on a copy
    const r = sample('H', q => wrr(q, FF, rdr(q, FF).replace(/^- content_sha256 \(current\): [a-f0-9]{64}\n/m, '')));
    const before = fp(r); const x = run('change_handoff.cjs', ['--accept'], r);
    check('H: a damaged registered FREEZE is not silently repaired by --accept', x.status !== 0 && FILES4.every(f => before[f] === fp(r)[f]));
  }
  { // normal v10 update: the source table moved first, the record still matches the frozen copy
    const r = makeRoot(); roots6.push(r);
    const h = JSON.parse(rdr(r, FH)); h.signals_v10.items.find(s => s.id === 'throttleLevel').meaning += ' (edited)';
    wrr(r, FH, JSON.stringify(h, null, 2) + '\n');
    const dry = run('change_handoff.cjs', [], r);
    check('I: normal update, before --accept: dry-run refuses (hash field is stale)', dry.status !== 0);
    const acc = run('change_handoff.cjs', ['--accept'], r);
    check('I: normal update: --accept succeeds, then both read-only checks pass', acc.status === 0 && run('change_handoff.cjs', ['--require-v10'], r).status === 0 && run('gen_canonical.cjs', ['--check', '--require-v10'], r).status === 0, (acc.stderr || acc.stdout).slice(-200));
    const nf = rdr(r, FF), cur = /^- content_sha256 \(current\): ([a-f0-9]{64})$/m.exec(nf);
    check('I: normal update: FREEZE (current) moved to the new content hash, history lines untouched',
      cur && cur[1] === V.contentSha(JSON.parse(rdr(r, FH))) && nf.includes('- content_sha256 (v5): ' + LEGACY_SHA));
  }
  { // update while the record and the frozen copy ALREADY disagree: refused
    const r = makeRoot(); roots6.push(r);
    const h = JSON.parse(rdr(r, FH)); h.signals_v10.items.find(s => s.id === 'throttleLevel').meaning += ' (edited)'; wrr(r, FH, JSON.stringify(h, null, 2) + '\n');
    fs.appendFileSync(path.join(r, FU), '\n');                        // frozen copy no longer equals what FREEZE recorded
    const before = fp(r); const x = run('change_handoff.cjs', ['--accept'], r);
    check('J: --accept refuses when the frozen copy no longer matches the record (update-time check), 4 files unchanged', x.status !== 0 && /frozen/.test(x.stderr) && FILES4.every(f => before[f] === fp(r)[f]), 'exit ' + x.status + ' ' + x.stderr.slice(0, 160));
  }
}
if (hasV10) {
  { // M3-type gap: the FREEZE marker alone must be enough evidence. The frozen Unity copy is made legacy, the canonical made legacy,
    // so nothing but the marker line says "v10 was registered".
    const r = makeRoot(); roots6.push(r);
    const h = JSON.parse(rdr(r, FH)); for (const k of V.V10_KEYS) delete h[k]; h.content_sha256 = LEGACY_SHA;
    const t = JSON.stringify(h, null, 2) + '\n'; wrr(r, FH, t); wrr(r, FU, t); wrr(r, FC, V.canonicalText(h));
    wrr(r, FF, rdr(r, FF).replace(/^(- handoff\.json sha256: )[a-f0-9]{64}/m, '$1' + sha256(Buffer.from(t))).replace(/^- content_sha256 \(current\): [a-f0-9]{64}\n/m, ''));
    for (const [lab, script, args] of [['change_handoff dry-run', 'change_handoff.cjs', []], ['gen_canonical --check', 'gen_canonical.cjs', ['--check']], ['change_handoff --accept', 'change_handoff.cjs', ['--accept']], ['gen_canonical (write)', 'gen_canonical.cjs', []]])
      mustReject('K: only the FREEZE marker still says v10 | ' + lab, r, script, args, /dropped or damaged|marker/);
  }
  { // M11-type gap: the planned result is judged by the same strict read-only rules. Prove that rule can fail: plan a FREEZE
    // that lacks the marker and check that assess() rejects it (this is the net under planFreeze).
    const h = JSON.parse(read(path.join(HTML, 'handoff.json'))), fz = fs.readFileSync(path.join(MONO, 'unity/Q18_Unity/Assets/Handoff/FREEZE.md'), 'utf8');
    const planned = V.planFreeze(fz, { h, mode: 'v10', sha: V.contentSha(h), fileSha: sha256(fs.readFileSync(path.join(HTML, 'handoff.json'))), fieldStale: false });
    const ok = V.assess({ h, freezeText: planned, canonicalDisk: V.canonicalText(h), frozenCopy: fs.readFileSync(path.join(HTML, 'handoff.json')), update: false });
    check('L: planFreeze on registered data yields a FREEZE that passes the strict read-only judgement', ok.problems.length === 0, JSON.stringify(ok.problems));
    const broken = planned.replace(/^- v10 registry .*\n/m, '');
    const bad = V.assess({ h, freezeText: broken, canonicalDisk: V.canonicalText(h), frozenCopy: fs.readFileSync(path.join(HTML, 'handoff.json')), update: false });
    check('L: a planned FREEZE without the marker would be rejected by that same judgement (the net under --accept)', bad.problems.some(p => /marker/.test(p.field)));
    const hb0 = fs.readFileSync(path.join(HTML, 'handoff.json')), cn0 = V.canonicalText(h);
    check('L: judgePlanned accepts the good plan', V.judgePlanned({ htmlBuf: hb0, canonical: cn0, freezeText: planned }).length === 0);
    check('L: judgePlanned rejects a plan whose FREEZE lacks the marker', V.judgePlanned({ htmlBuf: hb0, canonical: cn0, freezeText: broken }).length > 0);
    check('L: judgePlanned rejects a plan whose canonical differs from the data', V.judgePlanned({ htmlBuf: hb0, canonical: cn0.replace('"hash_algo"', '"hash_algo_x"'), freezeText: planned }).length > 0);
    check('L: judgePlanned rejects a plan whose FREEZE file-hash line points elsewhere', V.judgePlanned({ htmlBuf: hb0, canonical: cn0, freezeText: planned.replace(/^(- handoff\.json sha256: )[a-f0-9]{64}/m, '$1' + 'd'.repeat(64)) }).length > 0);
    const noAnchor = (() => { try { V.planFreeze('# empty\n', { h, mode: 'v10', sha: 'x', fileSha: 'y', fieldStale: true }); return 'no throw'; } catch (e) { return 'throws'; } })();
    check('L: planFreeze refuses to guess when FREEZE.md has no anchor lines (throws instead of inventing them)', noAnchor === 'throws');
  }
  { // M16-type gap: a rejected input must never trigger git (checkout/reset/clean). The sample is a REAL git repo that holds an
    // uncommitted edit; after a rejected --accept the edit must still be there. Skipped (not passed) if git is unavailable.
    const g = spawnSync('git', ['--version'], { encoding: 'utf8' });
    if (g.status !== 0) console.log('  SKIP  N: git is not available, the no-git-rollback check was not run');
    else {
      const r = makeRoot(); roots6.push(r);
      const gitc = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'safe.directory=' + r.replace(/\\/g, '/'), ...a], { cwd: r, encoding: 'utf8' });
      gitc('init', '-q'); gitc('add', '-A'); const cm = gitc('commit', '-q', '-m', 'sample baseline');
      // an UNCOMMITTED, pre-existing edit of a tracked file, then a bad input that gets rejected
      wrr(r, FU, rdr(r, FU) + '\n');                                              // Unity copy edited, not committed (this is "the user's own change")
      wrr(r, FF, rdr(r, FF).replace(/^- content_sha256 \(current\): [a-f0-9]{64}\n/m, ''));   // damage -> rejected
      const before = fp(r);
      const x = run('change_handoff.cjs', ['--accept'], r);
      const st = gitc('status', '--short').stdout;
      check('N: committing the sample worked (the test is meaningful)', cm.status === 0, cm.stderr);
      check('N: --accept rejected the damaged input with a non-zero exit', x.status !== 0);
      check('N: ...and the four files are byte-identical, i.e. the pre-existing uncommitted edits were NOT wiped by a git rollback', FILES4.every(f => before[f] === fp(r)[f]) && /M .*handoff\.json/.test(st) && /M .*FREEZE\.md/.test(st), st);
    }
  }
}
for (const r of roots6) fs.rmSync(r, { recursive: true, force: true });

section('summary');
console.log('  ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
