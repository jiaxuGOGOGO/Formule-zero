'use strict';
/* Builds a SMALL, self-consistent v10 registry group for the regression test only.
 * It is test scaffolding: it is not the production data and is never written into handoff.json by any tool.
 * Geometry here is synthetic (one probe point per part); the production numbers are generated from poses.json + OBJ. */
const V = require('./handoff_v10.cjs');
const DEG = 180 / Math.PI;

function probe(side, x, z) { return [x, side === 'L' ? 0.2 : side === 'R' ? -0.2 : 0, z]; }

function buildFixtureGroup() {
  const parts = [];
  const mk = (name, extra) => {
    const ex = V.EXPECTED_PARTS[name];
    const p = Object.assign({
      name, display_cn: '测试-' + name, zone: ex.zone, control_state: ex.state, side: ex.side,
      model: { file: 'q18_car_v10_PARTS.obj', object: name }, frame: 'car-local', unit: 'handoff_unit', stowed: 'identity',
      action: ex.action, duration_s_default: 0.14, duration_clock: 'real_time', duration_overridable: true, parent: null,
      source: { poses: 'docs/receipts/T-038-step2-data/poses.json', record: name },
      verification: { unity_import: 'unmeasured', scene_mount: 'unmeasured' }
    }, extra);
    if (ex.wheel) {
      p.wheel = ex.wheel;
      p.wheel_mount = { planned_target: 'wheel:' + ex.wheel, follows_wheel_spin: true, inherits_steer: ex.wheel[0] === 'F', slide_axis_space: 'wheel_local_axis', scene_node_status: 'not_instantiated' };
    } else p.wheel = null;
    parts.push(p);
  };
  for (const [name, ex] of Object.entries(V.EXPECTED_PARTS)) {
    const x = ex.wheel ? (ex.wheel[0] === 'F' ? 1.18 : -0.18) : 0.3;
    const st = probe(ex.side, x, 0.1);
    if (ex.action === 'slide') {
      const travel = 0.05;
      mk(name, {
        axis_point: null, axis_direction: null, angle_rad: null, angle_deg: null, angle_primary: undefined,
        direction: ex.dir.slice(), travel, travel_unit: 'handoff_unit', source_travel_m: travel,
        probes: { stowed: st, half: V.probeAt({ action: 'slide', direction: ex.dir, travel }, st, 0.5), deployed: V.probeAt({ action: 'slide', direction: ex.dir, travel }, st, 1) }
      });
    } else {
      const ang = ex.angleSign * 0.2, ap = [0.0, 0.0, 0.05];
      const base = { action: 'rotate', axis_point: ap, axis_direction: V.ROT_AXIS.slice(), angle_rad: ang };
      mk(name, {
        axis_point: ap, axis_direction: V.ROT_AXIS.slice(), angle_rad: ang, angle_deg: ang * DEG, angle_primary: 'rad',
        direction: null, travel: null, source_travel_m: undefined,
        probes: { stowed: st, half: V.probeAt(base, st, 0.5), deployed: V.probeAt(base, st, 1) }
      });
    }
  }
  const strip = o => JSON.parse(JSON.stringify(o));   // drop undefined keys, deep copy
  const stateItems = Object.entries(V.EXPECTED_STATES).map(([id, s]) => ({
    id, display_cn: '状态-' + id, zone: s.zone, wheel: s.wheel, parts: s.parts.slice(), overlay: 'E_show',
    signals: s.wheel ? ['wheelBrakeTemp_' + s.wheel] : (s.zone === 'Z1' ? ['steer', 'steerRequest', 'steerFrac', 'speedFrac']
      : s.zone === 'Z3' ? ['throttleLevel', 'brakeLevel', 'speedFrac'] : s.zone === 'Z4' ? ['speedFrac'] : ['brakeLevel', 'speedFrac'])
  }));
  const sig = (id, o) => Object.assign({ id, kind: 'new', status: 'missing', unit: 'normalized_0_1', range: [0, 1], meaning: 'test ' + id, source: null, origin_hint: 'test', missing_semantics: 'unavailable_not_zero' }, o);
  const signals = [
    sig('steer', { kind: 'existing_driver', status: 'readable', unit: 'rad', range: [-0.4636, 0.4636], source: { driver: 'steer' }, missing_semantics: undefined, origin_hint: undefined }),
    sig('steerRequest', { kind: 'existing_snapshot_field', status: 'not_exposed', unit: 'normalized_-1_1', range: [-1, 1], source: undefined, origin_hint: 'snapshot r' }),
    sig('steerFrac', { kind: 'derived', status: 'derivable', derived_from: ['steer'], formula: 'abs(steer)/delta_max_rad', missing_semantics: undefined, origin_hint: undefined, source: undefined }),
    sig('speed', { kind: 'existing_driver', status: 'readable', unit: 'units_per_s', range: [0, 21], source: { driver: 'speed' }, missing_semantics: undefined, origin_hint: undefined }),
    sig('vTop', { kind: 'existing_snapshot_field', status: 'not_exposed', unit: 'units_per_s', range: [0, 60], source: undefined, origin_hint: 'snapshot vTop' }),
    sig('speedFrac', { kind: 'derived', status: 'missing', derived_from: ['speed', 'vTop'], formula: 'speed / vTop', range: [0, 2] }),
    sig('throttleLevel'), sig('brakeLevel'),
    sig('wheelBrakeTemp_FL', { wheel: 'FL' }), sig('wheelBrakeTemp_FR', { wheel: 'FR' }), sig('wheelBrakeTemp_RL', { wheel: 'RL' }), sig('wheelBrakeTemp_RR', { wheel: 'RR' }),
    sig('boost', { kind: 'existing_driver', status: 'readable', unit: 'binary_0_1', source: { driver: 'boost' }, missing_semantics: undefined, origin_hint: undefined }),
    sig('cue_q18r12_pulse', { kind: 'existing_cue', status: 'readable', unit: 'event', range: null, source: { cue: 'q18r12_pulse' }, missing_semantics: undefined, origin_hint: undefined }),
    sig('cue_q18r12_pulse_denied', { kind: 'existing_cue', status: 'readable', unit: 'event', range: null, source: { cue: 'q18r12_pulse_denied' }, missing_semantics: undefined, origin_hint: undefined })
  ];
  // derived signals whose input is missing must not be "derivable": speedFrac above is "missing" with derived_from; keep it consistent
  signals.find(s => s.id === 'speedFrac').status = 'missing';
  return strip({
    parts_v10: { registry_version: V.REGISTRY_VERSION, items: parts },
    control_states_v10: { registry_version: V.REGISTRY_VERSION, overlays: [{ id: 'E_show', is_control_state: false, physics_reads_animation_state: false, trigger_signals: ['boost', 'cue_q18r12_pulse'], ignored_signals: ['cue_q18r12_pulse_denied'] }], items: stateItems },
    signals_v10: { registry_version: V.REGISTRY_VERSION, items: signals }
  });
}
module.exports = { buildFixtureGroup };
