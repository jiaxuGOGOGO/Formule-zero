'use strict';
/* Shared rules for the handoff content hash and the v10 registry.
 * Used by qa/change_handoff.cjs and qa/gen_canonical.cjs, so both entry points apply ONE rule set.
 * Pure functions: this module never writes a file and never runs a command.
 *
 * Legacy rule: with none of parts_v10 / control_states_v10 / signals_v10 in handoff.json the canonical text is
 * byte-identical to what the two tools produced before this module existed.
 * v10 rule: the three segments are a group. None = legacy. Exactly one or two = error. All three = validated and
 * folded (whole content, not a whitelist) into the canonical text. */
const crypto = require('crypto');

const V10_KEYS = ['parts_v10', 'control_states_v10', 'signals_v10'];
const REGISTRY_VERSION = '1';
const TOL = { unit: 1e-9, probe: 1e-6, deg: 1e-3, pair: 1e-9 };
const DEG = 180 / Math.PI;
const WHEEL_IDS = ['FL', 'FR', 'RL', 'RR'];
const ROT_AXIS = [0, -1, 0];                    // car-local: rotation parts turn about -Y by the poses.json angle
const FRONT_REAR_SPLIT_X = 0.5;                 // car-local X of the wheelbase centre (rear axle 0, front axle 1)

/* The acceptance specification of the v10 car: 16 parts, 5 zones, 8 control states. Directions are car-local
 * (X forward, Y left, Z up). Magnitudes (travel, angle, duration) are data, checked against poses.json elsewhere. */
const UP = [0, 0, 1];
const EXPECTED_PARTS = {
  Z1B:    { zone: 'Z1', state: 'Z1',    action: 'rotate', side: 'C', angleSign: +1 },
  Z1A_L:  { zone: 'Z1', state: 'Z1',    action: 'slide',  side: 'L', dir: UP },
  Z1A_R:  { zone: 'Z1', state: 'Z1',    action: 'slide',  side: 'R', dir: UP },
  Z2A_FL: { zone: 'Z2', state: 'Z2_FL', action: 'slide',  side: 'L', dir: [0, -1, 0], wheel: 'FL' },
  Z2A_FR: { zone: 'Z2', state: 'Z2_FR', action: 'slide',  side: 'R', dir: [0, 1, 0],  wheel: 'FR' },
  Z2A_RL: { zone: 'Z2', state: 'Z2_RL', action: 'slide',  side: 'L', dir: [0, -1, 0], wheel: 'RL' },
  Z2A_RR: { zone: 'Z2', state: 'Z2_RR', action: 'slide',  side: 'R', dir: [0, 1, 0],  wheel: 'RR' },
  Z3A_L:  { zone: 'Z3', state: 'Z3',    action: 'slide',  side: 'L', dir: UP },
  Z3B_L:  { zone: 'Z3', state: 'Z3',    action: 'slide',  side: 'L', dir: [-1, 0, 0] },
  Z3A_R:  { zone: 'Z3', state: 'Z3',    action: 'slide',  side: 'R', dir: UP },
  Z3B_R:  { zone: 'Z3', state: 'Z3',    action: 'slide',  side: 'R', dir: [-1, 0, 0] },
  Z4A:    { zone: 'Z4', state: 'Z4',    action: 'rotate', side: 'C', angleSign: -1 },
  Z4B:    { zone: 'Z4', state: 'Z4',    action: 'slide',  side: 'C', dir: UP },
  Z4C:    { zone: 'Z4', state: 'Z4',    action: 'slide',  side: 'C', dir: UP },
  Z5A:    { zone: 'Z5', state: 'Z5',    action: 'slide',  side: 'C', dir: UP },
  Z5B:    { zone: 'Z5', state: 'Z5',    action: 'rotate', side: 'C', angleSign: +1 }
};
const MIRROR_PAIRS = [['Z1A_L', 'Z1A_R'], ['Z2A_FL', 'Z2A_FR'], ['Z2A_RL', 'Z2A_RR'], ['Z3A_L', 'Z3A_R'], ['Z3B_L', 'Z3B_R']];
const EXPECTED_STATES = {};
for (const [n, p] of Object.entries(EXPECTED_PARTS)) {
  const s = EXPECTED_STATES[p.state] || (EXPECTED_STATES[p.state] = { zone: p.zone, wheel: p.wheel || null, parts: [] });
  s.parts.push(n);
}
const REQUIRED_SIGNALS = ['steer', 'steerRequest', 'steerFrac', 'speed', 'vTop', 'speedFrac', 'throttleLevel', 'brakeLevel',
  'wheelBrakeTemp_FL', 'wheelBrakeTemp_FR', 'wheelBrakeTemp_RL', 'wheelBrakeTemp_RR', 'boost', 'cue_q18r12_pulse', 'cue_q18r12_pulse_denied'];
const PROXY_FORBIDDEN_IN_STATES = ['brake', 'brakeHeat', 'pedal'];   // binary / glow / tri-state values must not stand in for a level
const SIGNAL_KINDS = ['existing_driver', 'existing_cue', 'existing_snapshot_field', 'derived', 'new'];
const SIGNAL_STATUS = ['readable', 'derivable', 'not_exposed', 'missing'];
const VERIFY_STATES = ['unmeasured', 'measured'];

function sortKeys(obj) {
  if (Array.isArray(obj)) return obj.map(sortKeys);
  if (obj && typeof obj === 'object') {
    const sorted = {};
    for (const k of Object.keys(obj).sort()) sorted[k] = sortKeys(obj[k]);
    return sorted;
  }
  return obj;
}
function sha256buf(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

/* ---- canonical content: the legacy part is a verbatim copy of the rule both tools used before ---- */
function legacyBase(h) {
  const base = {
    algo_params: h.simHash_coverage ? {
      chain_seed: 'previous_hash',
      extra_fields: ['pedal_chars', 'passes', 'lap'],
      fields_per_car: ['x', 'y', 'th', 'delta', 'v', 's', 'lat', 'out', 'en.E'],
      quantisation: '1e10',
      tick_mixed: true
    } : {},
    golden: [
      { final: true, name: 'page-golden', ticks: [600, 1200, 1800, 2400, 3000, 3600] },
      { format: 'jsonl', lines: 9, name: 'r13-feel.inputs' },
      { format: 'json', name: 'r13-feel.hashes', ticks: [600, 1200, 1800, 2400, 3000, 3600] }
    ],
    hash_algo: 'fnv1a_32',
    metres_per_unit: '10.2/3.6',
    sample_interval: 600,
    schema_version: '1.0.0',
    tick0: 0,
    tick_rate_hz: 120
  };
  base.arc_parts = h.parts.map(p => {
    const o = { name: p.name, driver: p.driver };
    if (p.pivot) o.pivot = p.pivot;
    o.pivot_measured = p.pivot_measured || null;
    o.max_actual_rad = p.max_actual_rad != null ? p.max_actual_rad : null;
    if (p.axis) o.axis = p.axis;
    if (p.range_rad) o.range_rad = p.range_rad;
    if (p.range_emissive) o.range_emissive = p.range_emissive;
    if (p.range_color) o.range_color = p.range_color;
    if (p.range_state) o.range_state = p.range_state;
    if (p.pivot_space) o.pivot_space = p.pivot_space;
    if (p.axis_space) o.axis_space = p.axis_space;
    if (p.positive_direction) o.positive_direction = p.positive_direction;
    return o;
  });
  if (h.world && h.world.render_pipeline) base.render_pipeline = h.world.render_pipeline;
  if (h.car_body && h.car_body.geometry_truth) base.geometry_truth = h.car_body.geometry_truth;
  if (h.car_body && h.car_body.track_geometry) base.track_geometry = h.car_body.track_geometry;
  return base;
}

function presence(h) {
  const present = V10_KEYS.filter(k => Object.prototype.hasOwnProperty.call(h, k));
  const absent = V10_KEYS.filter(k => !present.includes(k));
  const mode = present.length === 0 ? 'legacy' : (present.length === V10_KEYS.length ? 'v10' : 'partial');
  return { present, absent, mode };
}

/* Built ONLY from handoff.json. Never from the canonical file on disk, so a lost segment cannot be restored from stale data. */
function buildCanonicalObject(h) {
  const base = legacyBase(h);
  if (presence(h).mode === 'v10') for (const k of V10_KEYS) base[k] = h[k];
  return base;
}
function canonicalText(h) { return JSON.stringify(sortKeys(buildCanonicalObject(h))) + '\n'; }
function contentSha(h) { return sha256buf(Buffer.from(canonicalText(h))); }

/* ---- FREEZE marker: lets the tool notice that a registered v10 group was dropped ---- */
const FREEZE_MARKER_RE = /^- v10 registry \(parts_v10 \/ control_states_v10 \/ signals_v10\): (.*)$/m;
function freezeMarker(text) {
  const m = FREEZE_MARKER_RE.exec(text || '');
  if (!m) return { declared: false, line: null };
  return { declared: /^present/.test(m[1]), line: m[0] };
}
function freezeMarkerLine(h) {
  return '- v10 registry (parts_v10 / control_states_v10 / signals_v10): present — ' +
    h.parts_v10.items.length + ' parts / ' + h.control_states_v10.items.length + ' control states / ' + h.signals_v10.items.length + ' signals';
}

/* ---- validation ---- */
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const isVec3 = v => Array.isArray(v) && v.length === 3 && v.every(isNum);
const isStr = v => typeof v === 'string' && v.length > 0;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const norm3 = v => Math.hypot(v[0], v[1], v[2]);
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dist3 = (a, b) => norm3(sub3(a, b));
function eqVec(a, b, tol) { return isVec3(a) && isVec3(b) && dist3(a, b) <= tol; }

/* right-hand rotation of point p about the axis through ap with direction ad by ang radians */
function rotateAbout(p, ap, ad, ang) {
  const n = norm3(ad), u = [ad[0] / n, ad[1] / n, ad[2] / n], v = sub3(p, ap);
  const c = Math.cos(ang), s = Math.sin(ang);
  return add3(ap, add3(add3(mul3(v, c), mul3(cross3(u, v), s)), mul3(u, dot3(u, v) * (1 - c))));
}
/* where the stowed probe of a registered part is at progress t (0 stowed, 1 deployed) */
function probeAt(part, stowed, t) {
  if (part.action === 'slide') return add3(stowed, mul3(part.direction, part.travel * t));
  return rotateAbout(stowed, part.axis_point, part.axis_direction, part.angle_rad * t);
}

function validateV10(h) {
  const errs = [];
  const E = (object, field, reason) => errs.push({ object, field, reason });
  const pr = presence(h);
  if (pr.mode === 'partial') {
    E('handoff.json', pr.absent.join(', '), 'the v10 registry is a group: ' + pr.present.join(', ') + ' present but ' + pr.absent.join(', ') + ' missing');
    return errs;
  }
  if (pr.mode === 'legacy') return errs;

  for (const k of V10_KEYS) {
    const seg = h[k];
    if (!isObj(seg)) { E(k, '(segment)', 'must be an object with registry_version and items'); continue; }
    if (seg.registry_version !== REGISTRY_VERSION) E(k, 'registry_version', 'must be the string "' + REGISTRY_VERSION + '"');
    if (!Array.isArray(seg.items) || seg.items.length === 0) E(k, 'items', 'must be a non-empty array');
  }
  if (errs.length) return errs;

  const driverNames = new Set((h.drivers || []).map(d => d && d.name));
  const cueKinds = new Set((h.cues && h.cues.kind_enum) || []);

  /* ---------- signals ---------- */
  const sigs = new Map(), sigItems = h.signals_v10.items;
  sigItems.forEach((s, i) => {
    const id = isObj(s) && isStr(s.id) ? s.id : '(signals_v10.items[' + i + '])';
    if (!isObj(s)) { E(id, '(item)', 'must be an object'); return; }
    if (!isStr(s.id) || !/^[A-Za-z0-9_]+$/.test(s.id)) E(id, 'id', 'must be a non-empty identifier [A-Za-z0-9_]');
    else if (sigs.has(s.id)) E(id, 'id', 'duplicate signal id');
    else sigs.set(s.id, s);
  });
  for (const id of REQUIRED_SIGNALS) if (!sigs.has(id)) E(id, 'id', 'required signal interface is not registered');
  for (const [id, s] of sigs) {
    if (!SIGNAL_KINDS.includes(s.kind)) E(id, 'kind', 'must be one of ' + SIGNAL_KINDS.join('/') + ', got ' + JSON.stringify(s.kind));
    if (!SIGNAL_STATUS.includes(s.status)) E(id, 'status', 'must be one of ' + SIGNAL_STATUS.join('/') + ', got ' + JSON.stringify(s.status));
    if (!isStr(s.unit)) E(id, 'unit', 'must be a non-empty string');
    if (s.range !== null && !(Array.isArray(s.range) && s.range.length === 2 && s.range.every(isNum) && s.range[0] < s.range[1])) E(id, 'range', 'must be null or [lo, hi] finite numbers with lo < hi');
    if (!isStr(s.meaning)) E(id, 'meaning', 'must say in words what the value is');
    if (s.status === 'readable') {
      if (!isObj(s.source)) E(id, 'source', 'a readable signal needs a source naming the handoff driver or cue it is read from');
      else if (s.kind === 'existing_driver' && !driverNames.has(s.source.driver)) E(id, 'source.driver', 'status readable but handoff.drivers has no driver ' + JSON.stringify(s.source.driver));
      else if (s.kind === 'existing_cue' && !cueKinds.has(s.source.cue)) E(id, 'source.cue', 'status readable but handoff.cues.kind_enum has no cue ' + JSON.stringify(s.source.cue));
      else if (s.kind !== 'existing_driver' && s.kind !== 'existing_cue') E(id, 'status', 'kind ' + s.kind + ' cannot be readable: only an existing handoff driver or cue is readable by the consumer');
    }
    if (s.status === 'not_exposed' || s.status === 'missing') {
      if (s.missing_semantics !== 'unavailable_not_zero') E(id, 'missing_semantics', 'a ' + s.status + ' signal must declare "unavailable_not_zero": absent is not the value 0');
      if (s.source !== null && s.source !== undefined && s.status === 'missing') E(id, 'source', 'a missing signal has no source yet; put the where-it-could-come-from hint in "origin_hint"');
      for (const bad of ['default_value', 'substitute_for', 'proxy', 'proxy_of']) if (bad in s) E(id, bad, 'a ' + s.status + ' signal must not carry a stand-in value or proxy');
    }
    if (s.kind === 'derived') {
      if (!Array.isArray(s.derived_from) || s.derived_from.length === 0 || !s.derived_from.every(x => sigs.has(x))) E(id, 'derived_from', 'must list registered signal ids');
      else {
        const inputsOk = s.derived_from.every(x => ['readable', 'derivable'].includes(sigs.get(x).status));
        if (s.status === 'derivable' && !inputsOk) E(id, 'status', 'derivable, but an input is ' + s.derived_from.filter(x => !['readable', 'derivable'].includes(sigs.get(x).status)).map(x => x + '=' + sigs.get(x).status).join(', '));
        if (s.status === 'readable') E(id, 'status', 'a derived signal is derivable, never readable');
      }
      if (!isStr(s.formula)) E(id, 'formula', 'a derived signal needs a formula string');
    } else if (s.derived_from !== undefined) E(id, 'derived_from', 'only derived signals have derived_from');
    if (s.kind === 'new' && s.status !== 'missing') E(id, 'status', 'a new interface that no consumer provides yet must be "missing", got ' + JSON.stringify(s.status));
    const m = /^wheelBrakeTemp_(.+)$/.exec(id);
    if (m) {
      if (!WHEEL_IDS.includes(m[1])) E(id, 'id', 'wheel suffix must be one of ' + WHEEL_IDS.join('/'));
      if (s.wheel !== m[1]) E(id, 'wheel', 'must equal the id suffix ' + m[1] + ', got ' + JSON.stringify(s.wheel));
      if (s.unit !== 'normalized_0_1' || !(Array.isArray(s.range) && s.range[0] === 0 && s.range[1] === 1)) E(id, 'unit/range', 'brake temperature is normalized 0..1 per wheel');
    }
  }

  /* ---------- control states ---------- */
  const states = new Map();
  h.control_states_v10.items.forEach((s, i) => {
    const id = isObj(s) && isStr(s.id) ? s.id : '(control_states_v10.items[' + i + '])';
    if (!isObj(s)) { E(id, '(item)', 'must be an object'); return; }
    if (!isStr(s.id)) E(id, 'id', 'must be a non-empty string');
    else if (states.has(s.id)) E(id, 'id', 'duplicate control state id');
    else states.set(s.id, s);
  });
  const overlays = h.control_states_v10.overlays;
  const overlayIds = new Set();
  if (!Array.isArray(overlays) || overlays.length === 0) E('control_states_v10', 'overlays', 'must list the E overlay (it is an overlay, not a ninth state)');
  else overlays.forEach((o, i) => {
    const oid = isObj(o) && isStr(o.id) ? o.id : '(overlays[' + i + '])';
    if (!isObj(o)) { E(oid, '(item)', 'must be an object'); return; }
    overlayIds.add(o.id);
    if (o.is_control_state !== false) E(oid, 'is_control_state', 'an overlay is not a control state: must be false');
    if (o.physics_reads_animation_state !== false) E(oid, 'physics_reads_animation_state', 'must be false: physics never reads animation state');
    if (!Array.isArray(o.trigger_signals) || o.trigger_signals.length === 0) E(oid, 'trigger_signals', 'must list the success signals');
    else for (const t of o.trigger_signals) {
      if (!sigs.has(t)) E(oid, 'trigger_signals', 'unknown signal ' + JSON.stringify(t));
      else if (sigs.get(t).status !== 'readable') E(oid, 'trigger_signals', t + ' is ' + sigs.get(t).status + ', only a readable signal can trigger');
    }
    if (!Array.isArray(o.ignored_signals) || !o.ignored_signals.includes('cue_q18r12_pulse_denied')) E(oid, 'ignored_signals', 'must name cue_q18r12_pulse_denied: a denied request is not a success');
    if (Array.isArray(o.trigger_signals) && o.trigger_signals.includes('cue_q18r12_pulse_denied')) E(oid, 'trigger_signals', 'a denied request must not be a trigger');
  });
  for (const sid of states.keys()) if (overlayIds.has(sid)) E(sid, 'id', 'collides with an overlay id');
  for (const sid of Object.keys(EXPECTED_STATES)) if (!states.has(sid)) E(sid, 'id', 'expected control state is not registered');
  for (const sid of states.keys()) if (!EXPECTED_STATES[sid]) E(sid, 'id', 'unexpected control state: the v10 car has exactly ' + Object.keys(EXPECTED_STATES).length + ' (' + Object.keys(EXPECTED_STATES).join(', ') + ')');

  /* ---------- parts ---------- */
  const parts = new Map(), partItems = h.parts_v10.items;
  partItems.forEach((p, i) => {
    const id = isObj(p) && isStr(p.name) ? p.name : '(parts_v10.items[' + i + '])';
    if (!isObj(p)) { E(id, '(item)', 'must be an object'); return; }
    if (!isStr(p.name)) E(id, 'name', 'must be a non-empty string');
    else if (parts.has(p.name)) E(id, 'name', 'duplicate part name');
    else parts.set(p.name, p);
  });
  for (const n of Object.keys(EXPECTED_PARTS)) if (!parts.has(n)) E(n, 'name', 'expected moving part is not registered');
  for (const n of parts.keys()) if (!EXPECTED_PARTS[n]) E(n, 'name', 'unexpected part: the v10 car has exactly 16 moving parts');

  const membership = new Map();
  for (const [n, p] of parts) {
    const ex = EXPECTED_PARTS[n];
    if (!ex) continue;
    if (!isStr(p.display_cn)) E(n, 'display_cn', 'display name is required (it is a label, never a key)');
    if (p.zone !== ex.zone) E(n, 'zone', 'expected ' + ex.zone + ', got ' + JSON.stringify(p.zone));
    if (p.control_state !== ex.state) E(n, 'control_state', 'expected ' + ex.state + ', got ' + JSON.stringify(p.control_state));
    if (!states.has(p.control_state)) E(n, 'control_state', 'refers to a control state that is not registered: ' + JSON.stringify(p.control_state));
    if (p.side !== ex.side) E(n, 'side', 'expected ' + ex.side + ', got ' + JSON.stringify(p.side));
    if (!isObj(p.model) || !isStr(p.model.file) || p.model.object !== n) E(n, 'model', 'needs model.file and model.object equal to the part name');
    if (p.frame !== 'car-local') E(n, 'frame', 'must be "car-local"');
    if (p.unit !== 'handoff_unit') E(n, 'unit', 'must be "handoff_unit", got ' + JSON.stringify(p.unit));
    if (p.stowed !== 'identity') E(n, 'stowed', 'the stowed baseline is "identity"');
    if (p.action !== ex.action) E(n, 'action', 'expected ' + ex.action + ', got ' + JSON.stringify(p.action));
    if (!(isNum(p.duration_s_default) && p.duration_s_default > 0)) E(n, 'duration_s_default', 'must be a finite positive number');
    if (p.duration_clock !== 'real_time') E(n, 'duration_clock', 'must be "real_time"');
    if (p.duration_overridable !== true) E(n, 'duration_overridable', 'the default duration may be overridden at run time: must be true');
    if (p.parent !== null) E(n, 'parent', 'poses.json records parent=null for all 16 parts: keep the source semantics (null)');
    if (!isObj(p.source) || !isStr(p.source.poses) || p.source.record !== n) E(n, 'source', 'needs source.poses and source.record equal to the part name');
    if (!isObj(p.verification) || !VERIFY_STATES.includes(p.verification.unity_import) || !VERIFY_STATES.includes(p.verification.scene_mount)) E(n, 'verification', 'unity_import and scene_mount must each be one of ' + VERIFY_STATES.join('/'));
    else for (const f of ['unity_import', 'scene_mount']) if (p.verification[f] === 'measured' && !isStr(p.verification[f + '_evidence'])) E(n, 'verification.' + f, '"measured" needs ' + f + '_evidence');
    // action data
    if (p.action === 'slide') {
      if (p.axis_point !== null) E(n, 'axis_point', 'a slide has no axis point: must be null (not applicable)');
      if (p.axis_direction !== null) E(n, 'axis_direction', 'a slide has no axis: must be null (not applicable)');
      if (p.angle_rad !== null || p.angle_deg !== null) E(n, 'angle_rad/angle_deg', 'a slide has no angle: must be null');
      if (!isVec3(p.direction) || Math.abs(norm3(p.direction) - 1) > TOL.unit) E(n, 'direction', 'must be a finite unit vector');
      else if (ex.dir && !eqVec(p.direction, ex.dir, TOL.unit)) E(n, 'direction', 'wrong direction: expected ' + JSON.stringify(ex.dir) + ' (car-local), got ' + JSON.stringify(p.direction));
      if (!(isNum(p.travel) && p.travel > 0)) E(n, 'travel', 'must be a finite positive number');
      if (p.travel_unit !== 'handoff_unit') E(n, 'travel_unit', 'must be "handoff_unit"');
      if (!isNum(p.source_travel_m)) E(n, 'source_travel_m', 'keep the untouched poses.json travel_m value');
      else if (isNum(p.travel) && p.source_travel_m !== p.travel) E(n, 'travel', 'handoff_unit value must equal the poses.json number unchanged (' + p.source_travel_m + '), got ' + p.travel);
    } else if (p.action === 'rotate') {
      if (p.direction !== null || p.travel !== null) E(n, 'direction/travel', 'a rotation has no translation: must be null');
      if (!isVec3(p.axis_point)) E(n, 'axis_point', 'must be 3 finite numbers (car-local)');
      if (!isVec3(p.axis_direction) || Math.abs(norm3(p.axis_direction) - 1) > TOL.unit) E(n, 'axis_direction', 'must be a finite unit vector');
      else if (!eqVec(p.axis_direction, ROT_AXIS, TOL.unit)) E(n, 'axis_direction', 'wrong axis: expected ' + JSON.stringify(ROT_AXIS) + ' (car-local, with the original poses.json angle), got ' + JSON.stringify(p.axis_direction));
      if (!isNum(p.angle_rad) || p.angle_rad === 0) E(n, 'angle_rad', 'must be a finite non-zero number');
      else if (ex.angleSign && Math.sign(p.angle_rad) !== ex.angleSign) E(n, 'angle_rad', 'wrong sign: the poses.json angle for ' + n + ' is ' + (ex.angleSign > 0 ? 'positive' : 'negative') + ' and must not be flipped again, got ' + p.angle_rad);
      if (!isNum(p.angle_deg)) E(n, 'angle_deg', 'must be a finite number');
      else if (isNum(p.angle_rad) && Math.abs(p.angle_deg - p.angle_rad * DEG) > TOL.deg) E(n, 'angle_deg', 'radians are the primary value; the degree value differs by ' + Math.abs(p.angle_deg - p.angle_rad * DEG).toExponential(2) + ' deg (limit ' + TOL.deg + ')');
      if (p.angle_primary !== 'rad') E(n, 'angle_primary', 'must be "rad"');
      if (p.travel_unit !== undefined && p.travel_unit !== null) E(n, 'travel_unit', 'a rotation has no travel unit');
    }
    // start, half-way and end positions of one probe vertex, recomputed from the registered action
    const pb = p.probes;
    if (!isObj(pb) || !isVec3(pb.stowed) || !isVec3(pb.half) || !isVec3(pb.deployed)) E(n, 'probes', 'needs stowed, half and deployed probe points (3 finite numbers each)');
    else if ((p.action === 'slide' && isVec3(p.direction) && isNum(p.travel)) || (p.action === 'rotate' && isVec3(p.axis_point) && isVec3(p.axis_direction) && isNum(p.angle_rad))) {
      for (const [lab, t] of [['half', 0.5], ['deployed', 1]]) {
        const want = probeAt(p, pb.stowed, t);
        if (!eqVec(pb[lab], want, TOL.probe)) E(n, 'probes.' + lab, 'end point contradicts the registered action: expected ' + JSON.stringify(want.map(x => +x.toFixed(6))) + ', got ' + JSON.stringify(pb[lab]) + ' (limit ' + TOL.probe + ')');
      }
      if (ex.side === 'L' && !(pb.stowed[1] > 0)) E(n, 'probes.stowed', 'left part must sit at +Y (car-local), probe y=' + pb.stowed[1]);
      if (ex.side === 'R' && !(pb.stowed[1] < 0)) E(n, 'probes.stowed', 'right part must sit at -Y (car-local), probe y=' + pb.stowed[1]);
      if (ex.wheel) {
        const front = ex.wheel[0] === 'F';
        if (front !== (pb.stowed[0] > FRONT_REAR_SPLIT_X)) E(n, 'probes.stowed', 'wheel ' + ex.wheel + ' is ' + (front ? 'a front' : 'a rear') + ' wheel but the probe is at X=' + pb.stowed[0]);
      }
    }
    // wheel ring mount
    if (ex.wheel) {
      if (p.wheel !== ex.wheel) E(n, 'wheel', 'expected ' + ex.wheel + ', got ' + JSON.stringify(p.wheel));
      const wm = p.wheel_mount;
      if (!isObj(wm)) E(n, 'wheel_mount', 'the ring follows its wheel: needs wheel_mount');
      else {
        if (wm.planned_target !== 'wheel:' + ex.wheel) E(n, 'wheel_mount.planned_target', 'expected "wheel:' + ex.wheel + '", got ' + JSON.stringify(wm.planned_target));
        if (wm.follows_wheel_spin !== true) E(n, 'wheel_mount.follows_wheel_spin', 'the ring spins with the wheel: must be true');
        if (wm.inherits_steer !== (ex.wheel[0] === 'F')) E(n, 'wheel_mount.inherits_steer', 'a ' + (ex.wheel[0] === 'F' ? 'front' : 'rear') + ' wheel ring ' + (ex.wheel[0] === 'F' ? 'inherits' : 'does not inherit') + ' steering');
        if (wm.slide_axis_space !== 'wheel_local_axis') E(n, 'wheel_mount.slide_axis_space', 'the inward slide is along the wheel\'s own axis: must be "wheel_local_axis"');
        if (wm.scene_node_status !== 'not_instantiated') E(n, 'wheel_mount.scene_node_status', 'no Unity node exists yet: must be "not_instantiated", not a verified reference');
      }
    } else if (p.wheel !== null && p.wheel !== undefined) E(n, 'wheel', 'only the four wheel rings carry a wheel id');
    // control membership
    if (isStr(p.control_state)) {
      if (!membership.has(p.control_state)) membership.set(p.control_state, []);
      membership.get(p.control_state).push(n);
    }
  }

  // mirrored pairs
  for (const [a, b] of MIRROR_PAIRS) {
    const pa = parts.get(a), pb2 = parts.get(b);
    if (!pa || !pb2) continue;
    for (const f of ['action', 'travel', 'duration_s_default']) if (pa[f] !== pb2[f]) E(b, f, 'left/right pair ' + a + '/' + b + ' must match: ' + JSON.stringify(pa[f]) + ' vs ' + JSON.stringify(pb2[f]));
    if (isVec3(pa.direction) && isVec3(pb2.direction) && !(Math.abs(pa.direction[0] - pb2.direction[0]) < TOL.pair && Math.abs(pa.direction[1] + pb2.direction[1]) < TOL.pair && Math.abs(pa.direction[2] - pb2.direction[2]) < TOL.pair)) E(b, 'direction', 'must mirror ' + a + ' (Y negated): ' + JSON.stringify(pa.direction) + ' vs ' + JSON.stringify(pb2.direction));
    if (isObj(pa.probes) && isObj(pb2.probes) && isVec3(pa.probes.stowed) && isVec3(pb2.probes.stowed) && !(Math.abs(pa.probes.stowed[0] - pb2.probes.stowed[0]) < TOL.pair && Math.abs(pa.probes.stowed[1] + pb2.probes.stowed[1]) < TOL.pair && Math.abs(pa.probes.stowed[2] - pb2.probes.stowed[2]) < TOL.pair)) E(b, 'probes.stowed', 'must mirror ' + a + ' (Y negated)');
  }

  // each part belongs to exactly one control state; both directions agree
  for (const [sid, s] of states) {
    const ex = EXPECTED_STATES[sid];
    if (!Array.isArray(s.parts)) { E(sid, 'parts', 'must list part names'); continue; }
    const seen = new Set();
    for (const pn of s.parts) {
      if (seen.has(pn)) E(sid, 'parts', 'part listed twice: ' + pn);
      seen.add(pn);
      if (!parts.has(pn)) E(sid, 'parts', 'refers to an unregistered part ' + JSON.stringify(pn));
      else if (parts.get(pn).control_state !== sid) E(sid, 'parts', pn + ' is listed here but its control_state is ' + JSON.stringify(parts.get(pn).control_state));
    }
    const back = (membership.get(sid) || []).filter(n => !seen.has(n));
    for (const n of back) E(sid, 'parts', n + ' says control_state=' + sid + ' but is not listed here');
    if (ex) {
      if (s.zone !== ex.zone) E(sid, 'zone', 'expected ' + ex.zone + ', got ' + JSON.stringify(s.zone));
      if ((s.wheel || null) !== ex.wheel) E(sid, 'wheel', 'expected ' + JSON.stringify(ex.wheel) + ', got ' + JSON.stringify(s.wheel));
      if (!isStr(s.display_cn)) E(sid, 'display_cn', 'display name is required');
    }
    if (!Array.isArray(s.signals) || s.signals.length === 0) E(sid, 'signals', 'must list the signal interfaces this state consumes');
    else for (const sg of s.signals) {
      if (!sigs.has(sg)) E(sid, 'signals', 'refers to an unregistered signal ' + JSON.stringify(sg));
      if (PROXY_FORBIDDEN_IN_STATES.includes(sg)) E(sid, 'signals', sg + ' is a binary/glow/tri-state value and must not stand in for a level or temperature');
    }
    if (ex && ex.wheel) {
      const want = 'wheelBrakeTemp_' + ex.wheel;
      if (!Array.isArray(s.signals) || s.signals.length !== 1 || s.signals[0] !== want) E(sid, 'signals', 'a wheel state reads only its own wheel temperature: expected ["' + want + '"], got ' + JSON.stringify(s.signals));
    }
    if (s.overlay !== 'E_show' || !overlayIds.has(s.overlay)) E(sid, 'overlay', 'must name a registered overlay (E_show)');
  }
  const stateCount = states.size, partCount = parts.size;
  if (partCount !== 16) E('parts_v10', 'items', 'need exactly 16 distinct parts, have ' + partCount);
  if (stateCount !== 8) E('control_states_v10', 'items', 'need exactly 8 control states, have ' + stateCount);
  return errs;
}

function formatErrors(errs) { return errs.map(e => '  [' + e.object + '] ' + e.field + ': ' + e.reason); }

/* ======================================================================================================
 * Version judgement and write-before-check rules, shared by change_handoff.cjs and gen_canonical.cjs.
 * Everything below is a PURE function over in-memory text/bytes: no file is read, written or removed here.
 * A caller reads its inputs once, calls assess(), and only if that returns no problem does it write anything.
 *
 * Which version applies (per handoff.json):
 *   - none of the three segments ........ legacy rules, UNLESS something shows that v10 was registered before
 *     (FREEZE.md carries a v10 marker, the frozen Unity copy or the canonical file on disk holds v10 segments)
 *     or the caller demanded v10 (--require-v10): then the missing group is an error, never a quiet fallback.
 *   - one or two segments ............... always an error.
 *   - all three ......................... validated, folded into the hash, and FREEZE.md must carry exactly one
 *     well-formed marker and exactly one well-formed "(current)" hash that agree with the data.
 * The canonical file on disk is only ever used as EVIDENCE that a group existed; it is never used to fill handoff.json.
 * ====================================================================================================== */
const HTML_HANDOFF = 'html/handoff.json', UNITY_HANDOFF = 'unity/Q18_Unity/Assets/Handoff/handoff.json', FREEZE_FILE = 'unity/Q18_Unity/Assets/Handoff/FREEZE.md', CANON_FILE = 'html/handoff.canonical.json';
const FILE_HASH_PREFIX = /^- handoff\.json sha256:/;
const FILE_HASH_RE = /^- handoff\.json sha256: ([a-f0-9]{64})$/;
const CURRENT_PREFIX = /^- content_sha256 \(current\)/;
const CURRENT_RE = /^- content_sha256 \(current\): ([a-f0-9]{64})$/;
const V5_PREFIX = /^- content_sha256 \(v5\):/;
const V5_RE = /^- content_sha256 \(v5\): ([a-f0-9]{64})$/;
const MARKER_PREFIX = /^- v10 registry \(parts_v10 \/ control_states_v10 \/ signals_v10\)/;
const MARKER_STRICT = /^- v10 registry \(parts_v10 \/ control_states_v10 \/ signals_v10\): present — (\d+) parts \/ (\d+) control states \/ (\d+) signals$/;

function parseFreeze(text) {
  const lines = String(text == null ? '' : text).split('\n');
  const pick = re => lines.map((line, i) => ({ line, no: i + 1 })).filter(x => re.test(x.line));
  return { lines, fileHash: pick(FILE_HASH_PREFIX), current: pick(CURRENT_PREFIX), v5: pick(V5_PREFIX), markers: pick(MARKER_PREFIX) };
}
const groupCounts = h => [h.parts_v10.items.length, h.control_states_v10.items.length, h.signals_v10.items.length];
function groupKeysOf(obj) { return obj && typeof obj === 'object' ? V10_KEYS.filter(k => Object.prototype.hasOwnProperty.call(obj, k)) : []; }

/* o: { h, freezeText, canonicalDisk (string|null), frozenCopy (Buffer|null: the Unity copy as it is on disk), requireV10, update }
 * update=false: every file must already agree (dry-run, gen_canonical).  update=true: the SOURCE table may have moved ahead
 * of the record, but the record must still match the frozen copy as it was before the update.
 * Returns { mode, registered, evidence, canonical, sha, fieldStale, errs (registry errors), problems [{file, field, reason}] } */
function assess(o) {
  const h = o.h, requireV10 = !!o.requireV10, update = !!o.update;
  const problems = [];
  const P = (file, field, reason) => problems.push({ file, field, reason });
  const pr = presence(h);
  const fz = parseFreeze(o.freezeText);
  const GROUP = V10_KEYS.join(' / ');
  let canonical = null, sha = null;
  try { canonical = canonicalText(h); sha = sha256buf(Buffer.from(canonical)); } catch (e) { P(HTML_HANDOFF, '(canonical)', 'cannot compute the canonical text: ' + e.message); }

  // what the frozen Unity copy says about itself
  let frozen = null;
  if (o.frozenCopy) {
    frozen = { sha256: sha256buf(o.frozenCopy) };
    try { const fh = JSON.parse(o.frozenCopy.toString('utf8')); frozen.mode = presence(fh).mode; frozen.content = contentSha(fh); if (frozen.mode === 'v10') frozen.counts = groupCounts(fh); }
    catch (e) { frozen.error = e.message; }
  }
  // Evidence that a v10 group was registered before this run. "registered" rests on the two RECORD files only (the FREEZE
  // marker and the frozen Unity copy). The canonical file on disk is evidence of a dropped group, never of a registration:
  // running gen_canonical.cjs before the first change_handoff.cjs --accept is a legitimate order of work.
  const evidence = [];
  if (fz.markers.length) evidence.push('FREEZE.md carries a v10 registry marker line');
  if (frozen && frozen.mode && frozen.mode !== 'legacy') evidence.push('the frozen Unity copy holds ' + (frozen.mode === 'v10' ? 'the v10 segments' : 'part of the v10 segments'));
  const registered = evidence.length > 0;
  const dropEvidence = evidence.slice();
  if (typeof o.canonicalDisk === 'string') {
    let c = null; try { c = JSON.parse(o.canonicalDisk); } catch (e) { /* an unreadable canonical is reported by the file-agreement check */ }
    if (groupKeysOf(c).length) dropEvidence.push('handoff.canonical.json on disk holds v10 segments');
  }

  const errs = validateV10(h);
  if (pr.mode !== 'v10') {
    if (requireV10) P(HTML_HANDOFF, GROUP, 'v10 acceptance mode needs parts_v10, control_states_v10 and signals_v10 in handoff.json; found: ' + (pr.present.join(', ') || 'none'));
    if (dropEvidence.length) P(HTML_HANDOFF, GROUP, 'the v10 registry was dropped or damaged: handoff.json has ' + (pr.mode === 'legacy' ? 'none of' : 'only part of') + ' the three segments, but ' + dropEvidence.join('; ') + '. It will not be restored from the old canonical file and will not fall back to the legacy rules.');
  }

  // ---- FREEZE: file hash line, current line, marker line
  if (fz.fileHash.length > 1) P(FREEZE_FILE, 'handoff.json sha256', 'appears ' + fz.fileHash.length + ' times (lines ' + fz.fileHash.map(x => x.no).join(', ') + '); exactly one is allowed');
  else if (fz.fileHash.length === 1 && !FILE_HASH_RE.test(fz.fileHash[0].line)) P(FREEZE_FILE, 'handoff.json sha256', 'line ' + fz.fileHash[0].no + ' is not "- handoff.json sha256: <64 lowercase hex>"');
  if (fz.current.length > 1) P(FREEZE_FILE, 'content_sha256 (current)', 'appears ' + fz.current.length + ' times (lines ' + fz.current.map(x => x.no).join(', ') + '); exactly one is allowed');
  else if (fz.current.length === 1 && !CURRENT_RE.test(fz.current[0].line)) P(FREEZE_FILE, 'content_sha256 (current)', 'line ' + fz.current[0].no + ' is not "- content_sha256 (current): <64 lowercase hex>"');
  const curVal = fz.current.length === 1 && CURRENT_RE.test(fz.current[0].line) ? CURRENT_RE.exec(fz.current[0].line)[1] : null;
  const v5Val = fz.v5.length === 1 && V5_RE.test(fz.v5[0].line) ? V5_RE.exec(fz.v5[0].line)[1] : null;
  if (fz.v5.length > 1) P(FREEZE_FILE, 'content_sha256 (v5)', 'history line appears ' + fz.v5.length + ' times; exactly one is expected');

  if (pr.mode === 'v10') {
    if (fz.markers.length > 1) P(FREEZE_FILE, 'v10 registry marker', 'appears ' + fz.markers.length + ' times (lines ' + fz.markers.map(x => x.no).join(', ') + '); exactly one is allowed');
    else if (fz.markers.length === 1) {
      const m = MARKER_STRICT.exec(fz.markers[0].line);
      if (!m) P(FREEZE_FILE, 'v10 registry marker', 'line ' + fz.markers[0].no + ' is not "- v10 registry (…): present — N parts / N control states / N signals" (it may say "absent", or be cut)');
      else if (errs.length === 0) {
        const got = [+m[1], +m[2], +m[3]], want = groupCounts(h);
        if (!update && got.join('/') !== want.join('/')) P(FREEZE_FILE, 'v10 registry marker', 'says ' + got.join('/') + ' parts/states/signals but handoff.json holds ' + want.join('/'));
        if (update && frozen && frozen.counts && got.join('/') !== frozen.counts.join('/')) P(FREEZE_FILE, 'v10 registry marker', 'says ' + got.join('/') + ' but the frozen copy holds ' + frozen.counts.join('/'));
      }
    } else if (registered) P(FREEZE_FILE, 'v10 registry marker', 'missing, although ' + evidence.join('; ') + '. A registered group needs its marker line; --accept does not re-create it for a damaged record.');

    if (registered) {
      if (fz.current.length === 0) P(FREEZE_FILE, 'content_sha256 (current)', 'missing. A registered v10 FREEZE needs it; the (v5) history line is not a substitute and --accept does not re-create it for a damaged record.');
      else if (curVal !== null && !update && sha && curVal !== sha) P(FREEZE_FILE, 'content_sha256 (current)', 'is ' + curVal + ' but handoff.json computes to ' + sha);
    } else if (!update) {
      P(FREEZE_FILE, 'v10 registry marker / content_sha256 (current)', 'handoff.json holds the v10 group but FREEZE.md has no marker: the registration was never recorded (run change_handoff.cjs --accept to register it)');
    }
  } else if (pr.mode === 'legacy' && !dropEvidence.length) {
    // legacy rules, exactly as before: a "(current)" line is optional; if one is there it has to be right
    if (curVal !== null && !update && sha && curVal !== sha) P(FREEZE_FILE, 'content_sha256 (current)', 'is ' + curVal + ' but handoff.json computes to ' + sha);
  }

  // ---- the hash field inside handoff.json
  const fieldStale = !!sha && h.content_sha256 !== sha;
  if (fieldStale && !update) P(HTML_HANDOFF, 'content_sha256', 'mismatch: the field says ' + h.content_sha256 + ' but the canonical content computes to ' + sha + ' (run change_handoff.cjs --accept to update)');

  // ---- update only: the frozen copy must still match the record it is about to replace
  if (update) {
    if (!frozen) P(UNITY_HANDOFF, '(file)', 'the frozen Unity copy is missing, so the record cannot be verified before the update');
    else if (frozen.error) P(UNITY_HANDOFF, '(file)', 'the frozen Unity copy cannot be read as JSON (' + frozen.error + ') or its content hash cannot be computed');
    else {
      if (fz.fileHash.length === 1 && FILE_HASH_RE.test(fz.fileHash[0].line)) {
        const rec = FILE_HASH_RE.exec(fz.fileHash[0].line)[1];
        if (rec !== frozen.sha256) P(FREEZE_FILE, 'handoff.json sha256', 'FREEZE.md records ' + rec + ' but the frozen Unity copy is ' + frozen.sha256 + ': the record and the frozen copy already disagree before this update; fix that first (--accept will not paper over it)');
      } else if (fz.fileHash.length === 0) P(FREEZE_FILE, 'handoff.json sha256', 'no "- handoff.json sha256:" line');
      const recorded = curVal !== null ? curVal : (registered ? null : v5Val);
      if (recorded === null) { if (fz.current.length <= 1 && !(registered && fz.current.length === 0)) P(FREEZE_FILE, 'content_sha256 (current) / (v5)', 'no well-formed recorded content hash to check the frozen copy against'); }
      else if (frozen.content && recorded !== frozen.content) P(FREEZE_FILE, 'content_sha256 (current)', 'FREEZE.md records ' + recorded + ' but the frozen Unity copy computes to ' + frozen.content + ': the record and the frozen copy already disagree before this update');
    }
  }
  return { mode: pr.mode, present: pr.present, registered, evidence: dropEvidence, canonical, sha, fieldStale, errs, problems };
}

/* Agreement between the four files (read-only comparison of in-memory contents). */
function checkSync(o) {
  const problems = [], P = (file, field, reason) => problems.push({ file, field, reason });
  if (o.canonicalDisk === null || o.canonicalDisk === undefined) P(CANON_FILE, '(file)', 'handoff.canonical.json is missing');
  else if (o.canonicalDisk !== o.canonical) P(CANON_FILE, '(file)', 'handoff.canonical.json on disk is stale: its sha256 is ' + sha256buf(Buffer.from(o.canonicalDisk)) + ', the computed canonical is ' + sha256buf(Buffer.from(o.canonical)));
  const htmlSha = sha256buf(o.htmlBuf), unitySha = o.unityBuf ? sha256buf(o.unityBuf) : '(missing)';
  if (htmlSha !== unitySha) P(UNITY_HANDOFF, '(file)', 'html/unity handoff out of sync: html ' + htmlSha + ', unity ' + unitySha);
  const fz = parseFreeze(o.freezeText);
  if (fz.fileHash.length !== 1) P(FREEZE_FILE, 'handoff.json sha256', fz.fileHash.length ? 'appears ' + fz.fileHash.length + ' times' : 'FREEZE.md has no "handoff.json sha256" line');
  else {
    const m = FILE_HASH_RE.exec(fz.fileHash[0].line);
    if (!m) P(FREEZE_FILE, 'handoff.json sha256', 'malformed line');
    else if (m[1] !== htmlSha) P(FREEZE_FILE, 'handoff.json sha256', 'FREEZE.md handoff.json sha256 ' + m[1] + ' != actual ' + htmlSha);
  }
  return problems;
}

/* The FREEZE.md text that --accept intends to write. Throws instead of guessing when an anchor line is missing.
 * o: { h, mode ('v10'|'legacy'), sha, fileSha, fieldStale }. History lines are never touched. */
function planFreeze(text, o) {
  const lines = String(text).split('\n');
  const idx = re => lines.findIndex(l => re.test(l));
  const fi = idx(FILE_HASH_PREFIX);
  if (fi < 0) throw new Error('FREEZE.md has no "handoff.json sha256" line');
  lines[fi] = '- handoff.json sha256: ' + o.fileSha;
  let ci = idx(CURRENT_PREFIX);
  const v5i = idx(V5_PREFIX);
  const curLine = '- content_sha256 (current): ' + o.sha;
  if (o.mode === 'v10') {
    if (ci >= 0) lines[ci] = curLine;
    else {
      if (v5i < 0) throw new Error('FREEZE.md has neither "content_sha256 (current)" nor "content_sha256 (v5)" to anchor the registration');
      lines.splice(v5i + 1, 0, curLine); ci = v5i + 1;       // the history line stays exactly as written; the current value follows it
    }
    const mline = freezeMarkerLine(o.h), mi = idx(MARKER_PREFIX);
    if (mi >= 0) lines[mi] = mline; else lines.splice(ci + 1, 0, mline);
  } else if (ci >= 0) lines[ci] = curLine;
  else if (o.fieldStale && v5i >= 0) {
    const m = V5_RE.exec(lines[v5i]);
    if (m && m[1] !== o.sha) lines.splice(v5i + 1, 0, curLine);
  }
  return lines.join('\n');
}

/* The net under --accept: the files it is about to write are judged by the SAME strict read-only rules a later dry-run would apply.
 * o: { htmlBuf (the handoff.json bytes that will be written to both places), canonical (text), freezeText (planned), requireV10 }.
 * Returns the list of problems; empty = the plan is acceptable. Pure: reads and writes nothing. */
function judgePlanned(o) {
  const h2 = JSON.parse(o.htmlBuf.toString('utf8'));
  const a2 = assess({ h: h2, freezeText: o.freezeText, canonicalDisk: o.canonical, frozenCopy: o.htmlBuf, requireV10: !!o.requireV10, update: false });
  const s2 = checkSync({ canonical: a2.canonical, canonicalDisk: o.canonical, htmlBuf: o.htmlBuf, unityBuf: o.htmlBuf, freezeText: o.freezeText });
  const regErrs = a2.errs.map(e => ({ file: 'html/handoff.json', field: e.object + '.' + e.field, reason: e.reason }));
  return [...a2.problems, ...s2, ...regErrs];
}

function formatProblems(ps) { return ps.map(p => '  [' + p.file + '] ' + p.field + ': ' + p.reason); }

module.exports = {
  V10_KEYS, REGISTRY_VERSION, TOL, ROT_AXIS, EXPECTED_PARTS, EXPECTED_STATES, MIRROR_PAIRS, REQUIRED_SIGNALS,
  sortKeys, sha256buf, legacyBase, presence, buildCanonicalObject, canonicalText, contentSha,
  freezeMarker, freezeMarkerLine, FREEZE_MARKER_RE, validateV10, formatErrors, probeAt, rotateAbout,
  parseFreeze, assess, checkSync, planFreeze, judgePlanned, formatProblems, MARKER_STRICT, CURRENT_RE, FILE_HASH_RE
};
