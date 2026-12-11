/* L1: setup presets are NOT old parts presets or race wind scenarios. No Run/global writes. */
(function (root) {
  'use strict';
  const M2 = root.M2;
  const freeze = o => { Object.values(o).forEach(v => { if (v && typeof v === 'object') freeze(v); }); return Object.freeze(o); };
  const setups = freeze([
    { id: 'A', name: 'A 高下压 · 稳健', parts: { tyre: 'T1', aero: 'A1', power: 'P0', diff: 'D1', brake: 'B0', chassis: 'C1' }, ride: 'high', note: '高下压翼 + 电磁悬挂 + 高姿态；路肩稳健，直道阻力较高。' },
    { id: 'B', name: 'B 低阻破风 · 贴地', parts: { tyre: 'T0', aero: 'A2', power: 'P1', diff: 'D0', brake: 'B0', chassis: 'C0' }, ride: 'low', note: '破风翼 + 大涡轮 + 低趴；直道低阻，低下压、压路肩更颠。' }
  ]);
  const get = id => setups.find(s => s.id === id) || null;
  // Validate the WHOLE patch before callers commit once. Only six actual dry slots and ride.
  function validate(patch, current) {
    const rejected = [], plain = v => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) !== null;
    if (!plain(patch)) return { ok: false, rejected: ['patch'] };
    for (const k of Object.keys(patch)) if (k !== 'parts' && k !== 'ride') rejected.push(k);
    if ('parts' in patch) {
      if (!plain(patch.parts)) rejected.push('parts');
      else for (const k of Object.keys(patch.parts)) {
        const c = M2.PARTS.find(c => c.cat === k);
        if (!c || !c.options.some(o => o.id === patch.parts[k])) rejected.push('parts.' + k);
      }
    }
    if ('ride' in patch && !M2.RIDE.order.includes(patch.ride)) rejected.push('ride');
    if (!Object.keys(patch).length) rejected.push('empty');
    if (rejected.length) return { ok: false, rejected };
    const parts = Object.assign({}, M2.DEFAULT_PARTS, current.parts, patch.parts || {}), ride = 'ride' in patch ? patch.ride : current.ride;
    return { ok: true, rejected: [], parts, ride, config_id: M2.resolveParts(parts).config_id };
  }
  // Pure experiment options: never copied into formal Run spec or garage state.
  function environment(options) {
    const linked = !!options && options.tunnel_wind_link_q8 === true;
    const source = linked ? (options.wind || 'garage') : 'legacy';
    if (linked && !['garage', 'none', 'l3'].includes(source)) throw new Error('invalid tunnel wind');
    const active = linked && (source === 'l3' || (source === 'garage' && options.garageWind === true));
    return { linked, source, active, label: !linked ? '旧路径 · 无环境风' : (source === 'garage' ? '跟车库 · ' : source === 'none' ? '无风基线 · ' : '正式 L3 · ') + (active ? 'L3 分段物理风' : '无环境风') };
  }
  function trialSpec(id, driver, pilot, seed, options) {
    const s = get(id);
    if (!s || !M2.DRIVERS.some(d => d.id === driver)) throw new Error('invalid tunnel setup / driver');
    if (!['self', 'driver'].includes(pilot)) throw new Error('invalid tunnel pilot');
    if (!Number.isInteger(seed) || seed < 0 || seed >= 2147483648) throw new Error('invalid tunnel seed');
    // Fixed, independently stated conditions. Never read garage/weather/seedNext or demo wind.
    const spec = { mode: 'race', track: M2.RACE.track, laps: 2, ai_ids: [], ai_level: M2.RACE.ai_level,
      parts: Object.assign({}, s.parts), setup: { ride: s.ride }, driver, pilot, seed,
      weather: 'dry', incidents: 'off', strategy: 'manual', rules_style: 'classic', battle: false,
      tyre13: true, fair_rng: true, start_pos: 'last', run_id: 'tunnel-' + id };
    if (environment(options).active) spec.wind_physics = true;
    return spec;
  }
  M2.tunnelSetup = { version: 1, setups, get, validate, trialSpec, environment, seed: 21502 };
})(typeof globalThis !== 'undefined' ? globalThis : this);
