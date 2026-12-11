/* M2 日志与回放。
 * 会话日志 = 元数据 + 多个 Run 的记录。每个 Run 记录：spec（模式/道路/零件）、解析后的车辆参数与配置标识、
 *   车辆模型（G1 / M0）、AI 定义与等级、道路摘要（含分区与测速点）、输入（含实际生效 tick）、事件（含接触、超车、测速）、
 *   轨迹（每辆车含磨损、尾流、推头量）、结束原因与摘要、镜头与窗口记录。
 * 回放：第 1 步配置一致性检查（版本、构建、规则表、道路、车辆参数是否与当前构建相同）；
 *       第 2 步用日志中的 spec 与输入（只取输入字段 + 生效 tick）重建 Run，逐项比较。
 * 镜头、窗口、声音只记录，不进入回放比较——它们不影响车辆运动（另由测试 CAM-TRAJ 证明）。
 * 这只是配置一致性检查，不是防篡改或真实性认证。日志记录模拟实际执行了什么，不记录玩家当时看到或理解了什么。
 * impl-12（用户 11-27 决定）：规则摘要 / 规则哈希不变（0ae29076）；摘要以外的规则表（impl-11 起新加的）另记成“扩展规则表” rules_ext，
 *   日志里有就逐表核对，没有（impl-11 及更早）就只写一句说明。另给兼容判定 compat：只差版本 / 格式 / 构建号而逐帧回放一致 = “其他版本的日志，规则相同”。
 *   回放不一致时写出从第几秒起分叉、第一处不同的事件。注意：浏览器录的日志要在同一种浏览器里回放（Node 与 Chrome 的数学函数末位可能不同，长比赛会放大成分叉）。
 */
(function (root) {
  'use strict';
  const M2 = root.M2;
  const INPUT_FIELDS = ['seq', 'kind', 'type', 'code', 'repeat', 't_req', 'pre_discard', 'too_small', 'gap_ms', 'action', 'value', 'w', 'h', 'tick', 'pilot'];
  const TOL = 1e-9;

  function rulesSnapshot() {
    // 全部规则表：车辆基线（M0 与 G1）、路面、磨损、尾流、接触、超车、零件、短赛（含 AI 等级）、AI、发车格、恢复、模式、全部道路（含分区）
    const TRACKS = {}; for (const id of Object.keys(M2.tracks)) TRACKS[id] = M2.tracks[id].descriptor;
    return JSON.parse(JSON.stringify({ BASE_CAR: M2.BASE_CAR, G1_CAR: M2.G1_CAR, G1: M2.G1, CAR_BODY: M2.CAR_BODY, TIME: M2.TIME, SURFACE: M2.SURFACE,
      WEAR: M2.WEAR, TYRE: M2.TYRE, PIT: M2.PIT, AI_PIT: M2.AI_PIT, DIRTY: M2.DIRTY, SYNERGIES: M2.SYNERGIES, SLIDE: M2.SLIDE, EVENTS: M2.EVENTS || null,
      DRAFT: M2.DRAFT, CONTACT: M2.CONTACT, OVERTAKE: M2.OVERTAKE, PARTS: M2.PARTS, DEFAULT_PARTS: M2.DEFAULT_PARTS,
      RACE: M2.RACE, PRACTICE: M2.PRACTICE, AI: M2.AI, AI_CTL: M2.AI_CTL, GRID: M2.GRID, RECOVER: M2.RECOVER, MODES: M2.MODES, TRACKS,
      CONTACT2: M2.CONTACT2, CRASH: M2.CRASH, DAMAGE: M2.DAMAGE, SC: M2.SC, INCIDENTS: M2.INCIDENTS, DRIVER_ERR: M2.DRIVER_ERR, ASSIST: M2.ASSIST, PACK: M2.PACK, ENGINEER: M2.ENGINEER,
      DRIVER_RATINGS: M2.DRIVER_RATINGS || null, DRIVERS: M2.DRIVERS || null,
      STEER: M2.STEER || null, BATTLE: M2.BATTLE || null, RIDE: M2.RIDE || null, WEATHER: M2.WEATHER || null, WET_TYRES: M2.WET_TYRES || null,   // impl-9
      WEATHER2: M2.WEATHER2 || null, ASSIST2: M2.ASSIST2 || null,   // impl-10
      // impl-11 / impl-12 的新常量（ENERGY / MANAGER / PEDAL / TRACTION / STYLES / LINES12 / TUNE12）不在摘要里：加进来会让旧日志全部被判不一致，要用户决定（KI-11-11）
      TRACE_EVERY: M2.TRACE_EVERY, TRACE_PER_CAR: M2.TRACE_PER_CAR }));
  }
  function rulesHash() { return M2.hash32(JSON.stringify(rulesSnapshot())); }
  /* impl-12 扩展规则表：M2 上所有大写名字的配置表，去掉已在摘要里的和纯显示用的（镜头、声音、文字标签、界面预设、构建信息）。
   * 自动收集：以后新加的规则表不用再登记，自动进日志、自动核对。
   * P5 修正：AUDIO_FX（audio.js 电推闷响）、FX3D（fx3d.js 画面特效）只在游戏页加载、只管声音和画面，原来漏了 → 游戏页导出的日志拿到 Node / 回放页核对报“当前构建没有这张规则表”。
   *   核对时日志里的这些表也忽略（开发期录的日志带着它们）。新加只管显示的大写表要记得加到这里（tests/impl12/q12_p5_ext.js 会查三种环境的扩展规则表是否相同）。 */
  const EXT_SKIP = ['WINDOW', 'TUNNEL_VIZ', 'PARAM_LABELS', 'STAT_LABELS', 'PRESETS', 'CAMERA', 'AUDIO', 'CAMERA3D', 'INSIGHT', 'BUILD', 'AUDIO_FX', 'FX3D'];
  function rulesExt() {
    const main = rulesSnapshot(), o = {};
    for (const k of Object.keys(M2).filter(x => /^[A-Z][A-Z0-9_]*$/.test(x)).sort()) { const v = M2[k]; if (!v || typeof v !== 'object' || k in main || EXT_SKIP.includes(k)) continue; o[k] = JSON.parse(JSON.stringify(v)); }
    if (M2.q17Tune) o.Q17_TUNING = JSON.parse(JSON.stringify(M2.q17Tune.current()));
    return o;
  }
  const IDENT = ['format', 'version', 'build.id'];   // 只说明“哪个版本录的”，不影响模拟
  /* R13 测量层（m2-session/14）：
   *  - rules_hash13 = hash(规则摘要 + 扩展规则表)。旧 rules_hash 原样保留（历史日志仍可比）；扩展表以前只逐表核对、不进任何哈希，
   *    所以 Q18R12 / Q18L12 / Q18R13 这类调参表改了也不会改变任何指纹，这里补上。ENV_SKIP13 去掉只在游戏页才有的显示表（CAMERA12 / PROX12），
   *    让游戏页与 Node 算出同一个值。
   *  - spec_eff13 = 生效的完整 spec：显式写的 + 引擎实际取的默认值（种子 / 圈数 / AI 等级 / 辅助 / R12–R13 开关）。
   *  - compat：规则或参数有改动、逐帧回放仍一致 → 不再算“通过”，标 rules_changed_not_covered（改动路径没被这份日志覆盖到）；
   *    日志缺当前构建的规则表（或没有 rules_hash13）→ rules_unverified，同样不算通过。 */
  const ENV_SKIP13 = ['CAMERA12', 'PROX12'];
  function extFor(runs) {   // 写进会话日志的扩展规则表（按 spec 裁掉不适用的表）；verify 用同一函数核对
    const ext = rulesExt(), anyOn = keys => runs.some(rr => rr.spec && keys.some(k => rr.spec[k] === true));
    if (!anyOn(['q17'])) delete ext.Q17_TUNING;
    if (!anyOn(['tyre_age14'])) delete ext.AGE14;
    if (!anyOn(['pit_guard15', 'axle_cycle15', 'axle_care15'])) delete ext.RULES15;
    const careApplies = rr => { const sp = rr.spec || {}, mode = M2.MODES[sp.mode], T = M2.tracks[sp.track];
      return sp.axle_care15 === true && sp.axle_u7 === true && mode && mode.model === 'G1' && sp.mode === 'race' && T && T.closed && !sp.event && !sp.challenge; };
    if (!runs.some(careApplies)) delete ext.AXLE_CARE15;
    if (!runs.some(rr => M2.windPhysics.eligible(rr.spec || {}))) delete ext.WIND_L3;
    return ext;
  }
  function rulesHash13(ext) {
    const src = ext || rulesExt(), e = {}; for (const k of Object.keys(src).sort()) if (!ENV_SKIP13.includes(k) && k !== 'TYRE_CUR' && k !== 'Q17_TUNING') e[k] = src[k];   // Q17_TUNING 是运行期状态，另有逐表核对
    return M2.hash32(JSON.stringify({ rules: rulesSnapshot(), ext: e }));
  }
  function specEff(run) {   // 生效的完整 spec（引擎实际取值；缺省项补上）
    const sp = run.spec || {}, o = Object.assign({}, sp);
    o.seed = run.seed; o.laps = run.laps; o.mode = sp.mode; o.track = run.T ? run.T.id : sp.track; o.ai_level = run.aiLevel ? run.aiLevel.id : null;
    o.pilot = run.pilot || null; o.assist = Object.assign({}, run.assist || {}); o.weather = sp.weather != null ? sp.weather : 'dry';
    if (M2.q18R12 && M2.q18R12.eff) Object.assign(o, M2.q18R12.eff(run));   // q18_lock12 / q18_e12 / q18_ped13 / q18_rescue13 / q18_ol13 / q18_cmp13 的生效值
    return o;
  }
  function envRecord() {
    if (typeof navigator !== 'undefined' && navigator.userAgent) return { kind: 'browser', userAgent: navigator.userAgent, platform: navigator.platform || null };
    if (typeof process !== 'undefined' && process.version) return { kind: 'node', node: process.version, platform: process.platform + ' ' + (process.arch || '') };
    return { kind: 'unknown' };
  }

  function runRecord(run, extra) {
    return Object.assign({
      spec: run.spec, spec_eff13: specEff(run), config: { model: run.cfg.model, config_id: run.cfg.config_id, parts: run.cfg.parts, params: run.cfg.params, params_hash: run.cfg.params_hash },
      ai_level: run.aiLevel || null,
      ai: run.cars.filter(c => c.ai).map(c => ({ id: c.id, config_id: c.cfg.config_id, parts: c.cfg.parts, params: c.cfg.params, ctl: c.ai.def.ctl, color: c.ai.def.color })),
      track: { id: run.T.id, hash: run.T.hash, descriptor: run.T.descriptor },
      rules_hash: rulesHash(), k_final: run.k, t_final: run.t, end: run.end,
      ...(run.q18f && run.q18f['q18.0.brakesrc'] === true ? { q18_brake_src: run.q18BrakeSrc() } : {}),   // q18-tel/1：玩家车 pedal=2 的 tick 按来源计数（开关关着就没有这个键）
      inputs: run.log.inputs, events: run.log.events, trace: run.log.trace,
      ...(run.q18Mode ? { arbitration: run.log.arbitration || [], q18_mode: M2.q18Modes.snapshot(run) } : {}),
      ...(run.q18Input ? { q18_input: JSON.parse(JSON.stringify(run.q18Input)) } : {}),
      trace_columns: ['k', '每辆车依次 ' + M2.TRACE_PER_CAR + ' 列：x', 'y', 'θ', 'δ', 'v', '出界轮数', '转向请求r', '踏板(0滑行/1推进/2制动)', '已过门数', '轮胎磨损 wear', '尾流强度 draft', '推头量 slip', '涡轮增压 boost', '电池能量 ers', '进站阶段(0无/1进/3停/4出)', '事故阶段(0无/1腾空/2滑行/3静止)', '前翼损伤 dmgA', '车尾滑移角 β（rad，车身相对运动方向）'],
      ...(run.spec.q15 === true ? { trace_every_ticks: 1, trace_hz: 1/M2.TIME.h_s } : {}),
      trace_note: '每 ' + (run.spec.q15 === true ? 1 : M2.TRACE_EVERY) + ' 个 tick 一行；在该 tick 的接触、赛道位置、尾流计算之后、AI 决策之前记录。车辆顺序 = 玩家，然后 AI 按发车顺序。',
    }, extra || {});
  }

  function sessionLog(runs, extra) {
    const ext = extFor(runs);
    return Object.assign({ format: M2.LOG_FORMAT, telemetry_schema: M2.TELEMETRY_SCHEMA, version: M2.VERSION, build: M2.BUILD || null, rules_hash: rulesHash(), rules_hash13: rulesHash13(ext), rules: rulesSnapshot(), rules_ext: ext, env13: envRecord(),
      note: '会话日志：模拟实际执行了什么；不记录玩家当时看到或理解了什么。镜头/窗口/声音只记录，不影响模拟。', runs }, extra || {});
  }

  function inputOnly(r) { const o = {}; for (const f of INPUT_FIELDS) if (r[f] !== undefined) o[f] = r[f]; return o; }

  function replayRun(rr) {
    const run = new M2.Run(rr.spec);
    for (const rec of rr.inputs) { if (rec.auto) continue; run.handle(Object.assign(inputOnly(rec), { t_eff_logged: rec.t_eff }), { replay: true }); }   // q18-tel/2: auto mode_change records are reproduced by the simulation itself; feeding them again would double-fire
    run.advanceTo(rr.t_final);
    return run;
  }

  const nd = (a, b) => (a === b ? 0 : (Number.isFinite(a) && Number.isFinite(b) ? Math.abs(a - b) : Infinity));

  function compareRun(rr, run) {
    const R = { inputs: { n_log: rr.inputs.length, n_replay: run.log.inputs.length, mismatches: [] },
                trace: { n_log: rr.trace.length, n_replay: run.log.trace.length, max_abs: 0, first_mismatch: null },
                events: { n_log: rr.events.length, n_replay: run.log.events.length, mismatches: 0 }, end: null };
    for (let i = 0; i < Math.min(rr.inputs.length, run.log.inputs.length); i++) {
      const a = rr.inputs[i], b = run.log.inputs[i];
      for (const f of ['decision', 'reason', 'phase_before', 'phase_after']) if (a[f] !== b[f]) R.inputs.mismatches.push({ i, f, log: a[f], replay: b[f] });
      if (JSON.stringify(a.H_after) !== JSON.stringify(b.H_after)) R.inputs.mismatches.push({ i, f: 'H_after' });
      if (nd(a.t_eff, b.t_eff) > TOL) R.inputs.mismatches.push({ i, f: 't_eff' });
      for (let j = 0; j < 5; j++) if (nd(a.veh_after[j], b.veh_after[j]) > TOL) { R.inputs.mismatches.push({ i, f: 'veh_after' }); break; }
    }
    for (let i = 0; i < Math.min(rr.trace.length, run.log.trace.length); i++) {
      const a = rr.trace[i], b = run.log.trace[i];
      if (a.length !== b.length) { if (!R.trace.first_mismatch) R.trace.first_mismatch = { i, f: 'len' }; continue; }
      for (let j = 0; j < a.length; j++) { const d = nd(a[j], b[j]); if (d > R.trace.max_abs) R.trace.max_abs = d; if (d > (rr.spec.q16===true ? 0 : TOL) && !R.trace.first_mismatch) R.trace.first_mismatch = { i, j, log: a[j], replay: b[j], k: a[0] }; }
    }
    for (let i = 0; i < Math.min(rr.events.length, run.log.events.length); i++) if (rr.events[i].type !== run.log.events[i].type || rr.events[i].k !== run.log.events[i].k) { R.events.mismatches += 1; if (!R.events.first) R.events.first = { i, log: rr.events[i].type + '@' + rr.events[i].k, replay: run.log.events[i].type + '@' + run.log.events[i].k, k: Math.min(rr.events[i].k, run.log.events[i].k) }; }
    // The original verifier checks event type and tick. For new rule audit records also verify
    // the *payload* (axle, reason, age, penalty), so a modified F10 explanation cannot pass.
    {
      const auditEvent = e => /^(?:q18r7_|q18r6_|q17_|q16_|q15_|q14_|q13_(?:counter|pit_plan|pit_call|pursuit)|q11_(?:open|press|resolve|defense|strategy)|en_order|en_ot_use|finish_classification|radio_profile_q8|wind_l3|age14|tyre_age|age_|pit_guard15|axle|u7)/i.test(e.type);
      for (let i=0; i<Math.min(rr.events.length,run.log.events.length); i++) {
        const a=rr.events[i], b=run.log.events[i]; if (!auditEvent(a) || a.k!==b.k || a.type!==b.type) continue;
        const ds=[]; diff(a, b, 'event', ds); if (ds.length) { R.events.mismatches++; if (!R.events.first) R.events.first={i,k:a.k,log:a.type+'@'+a.k,replay:b.type+'@'+b.k,payload:ds[0].path}; }
      }
    }
    const ea = rr.end, eb = run.end;
    R.end = { log: ea ? ea.reason : null, replay: eb ? eb.reason : null, t_log: ea ? ea.t : null, t_replay: eb ? eb.t : null };
    /* impl-5：摘要里有逐圈磨损等浮点数；不同浏览器 / Node 的数学库末位可能不同（实测 Chrome 157 与 Node 22 差 1e-13）。
       与轨迹相同：数值按 TOL 比较；结构、文字、布尔必须完全相同。 */
    const sdiff = [];
    (function cmp(a, b, p) {
      if (sdiff.length) return;
      if (typeof a === 'number' && typeof b === 'number') { if (nd(a, b) > TOL) sdiff.push(p); return; }
      if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') { if (a !== b) sdiff.push(p); return; }
      if (Array.isArray(a) !== Array.isArray(b)) { sdiff.push(p); return; }
      const ka = Object.keys(a), kb = Object.keys(b);
      if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) { sdiff.push(p + '{keys}'); return; }
      for (const k of ka) cmp(a[k], b[k], p + '.' + k);
    })(ea ? ea.summary : null, eb ? eb.summary : null, 'summary');
    R.summary_equal = !sdiff.length; R.summary_first_diff = sdiff[0] || null;
    R.pass = R.inputs.n_log === R.inputs.n_replay && !R.inputs.mismatches.length && R.trace.n_log === R.trace.n_replay && !R.trace.first_mismatch &&
              R.events.n_log === R.events.n_replay && !R.events.mismatches && R.end.log === R.end.replay && nd(R.end.t_log, R.end.t_replay) <= TOL && R.summary_equal;
    R.arbitration = 'unknown';
    if (Array.isArray(rr.arbitration)) {
      const current = run.log.arbitration || [], fields = ['k','throttle','brake','steer','source'];
      const first = rr.arbitration.findIndex((a,i) => !current[i] || fields.some(k => !Object.is(a[k],current[i][k])));
      R.arbitration = { equal: first < 0 && rr.arbitration.length === current.length, first_mismatch: first };
      R.pass = R.pass && R.arbitration.equal;
    }
    // q18-tel/2: compare q18_input state (steering/brake histograms, rescue counts, damage state)
    R.q18_input = 'unknown';
    if (rr.q18_input && typeof rr.q18_input === 'object') {
      const cur = run.q18Input ? JSON.parse(JSON.stringify(run.q18Input)) : null;
      if (!cur) { R.q18_input = { equal: false, reason: 'replay_has_no_q18_input' }; R.pass = false; }
      else { const ds = []; diff(rr.q18_input, cur, 'q18_input', ds); R.q18_input = { equal: ds.length === 0, first_diff: ds[0] || null }; if (ds.length) R.pass = false; }
    }
    return R;
  }

  function diff(a, b, path, out) {
    if (typeof a === 'number' && typeof b === 'number') { if (a !== b && !(Math.abs(a - b) <= 1e-12)) out.push({ path, log: a, current: b }); return; }
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') { if (a !== b) out.push({ path, log: a === undefined ? '（缺失）' : a, current: b === undefined ? '（缺失）' : b }); return; }
    const keys = Array.from(new Set(Object.keys(a).concat(Object.keys(b)))).sort();
    for (const k of keys) diff(a[k], b[k], path + '.' + k, out);
  }

  /* 配置一致性检查：日志声明 vs 当前构建 */
  function checkConfig(log) {
    const mis = [], unknown = [];   // q18-tel/1：日志里缺的字段记到 unknown（不抛错、不算不一致）
    if (log.format !== M2.LOG_FORMAT) mis.push({ path: 'format', log: log.format, current: M2.LOG_FORMAT });
    if (log.version !== M2.VERSION) mis.push({ path: 'version', log: log.version, current: M2.VERSION });
    const bid = M2.BUILD ? M2.BUILD.id : null;
    if (!log.build || log.build.id !== bid) mis.push({ path: 'build.id', log: log.build ? log.build.id : '（缺失）', current: bid });
    diff(log.rules, rulesSnapshot(), 'rules', mis);
    // impl-12 扩展规则表：日志里有就逐表核对（表在日志里有、当前没有 → 不一致；当前有、日志里没有 → 只写说明）；日志里没有这一项 → 只写说明
    const notes = [], curExt = rulesExt(), cur0 = M2.TYRE_CUR, extCur = extFor(log.runs || []), h13cur = rulesHash13(extCur);   // impl-13 补丁 44：下面逐场临时切轮胎曲线，核对完恢复；extCur / h13cur 与写日志时同口径（按 spec 裁掉不适用的表）
    let missingExt13 = null;
    // 补丁 44：TYRE_CUR = 导出那一刻正在用的轮胎曲线（状态，不是规则），由 TYRE / TYRE13 / TYRE13P + spec 决定，这三张表另有核对，所以这里不比 TYRE_CUR
    if (log.rules_ext && typeof log.rules_ext === 'object') {
      for (const k of Object.keys(log.rules_ext).filter(x => !EXT_SKIP.includes(x) && x !== 'TYRE_CUR').sort()) { if (!(k in curExt)) mis.push({ path: 'rules_ext.' + k, log: '（有这张表）', current: '当前构建没有这张规则表' }); else diff(log.rules_ext[k], curExt[k], 'rules_ext.' + k, mis); }
      const newer = Object.keys(extCur).filter(k => !(k in log.rules_ext) && !ENV_SKIP13.includes(k)); if (newer.length) notes.push('日志里没有这些较新的规则表（录日志时还没有）：' + newer.join(' / '));   // R13：对照裁剪后的当前表（与写日志同口径），不把按 spec 本来就不写的表算作缺失
      missingExt13 = newer;   // R13：缺表 = 这些参数无法核对（见 verify 的 compat 分级）
    } else notes.push('这份日志没有记录扩展规则表（impl-11 及更早的日志）：' + Object.keys(curExt).join(' / ') + ' 这些参数没法逐项核对；第 2 步逐帧回放仍然会检查结果。');
    // R13：rules_hash13（摘要 + 扩展表）有就核对；没有 → 规则未核实
    const hasH13 = log.rules_hash13 != null;
    if (hasH13 && log.rules_hash13 !== h13cur) mis.push({ path: 'rules_hash13', log: log.rules_hash13, current: h13cur });
    (log.runs || []).forEach((rr, i) => {
      const p = 'runs[' + i + ']';
      let cfg = null;
      const t13 = !!(rr.spec && rr.spec.tyre13) && !!(M2.MODES[rr.spec.mode] && M2.MODES[rr.spec.mode].model === 'G1'), p13 = t13 && !!rr.spec.punch13 && rr.spec.mode === 'race';   // 与 Run 构造里的 tyre13 / punch13 同口径
      M2.useTyre13(t13, p13);
      // impl-6 赛事条件：磨损倍数 spec.wear_mul 乘到每辆 G1 车的 wear_rate 上（与 Run._modCfg 相同）
      const wm = rr.spec && rr.spec.wear_mul != null && M2.MODES[rr.spec.mode] && M2.MODES[rr.spec.mode].model === 'G1' ? rr.spec.wear_mul : 1;
      const modP = (q, tm) => { const p0 = t13 && q.model === 'G1' && q.parts && q.parts.tyre ? M2.tyreScale(q.params, q.parts.tyre) : q.params, k = wm * (tm || 1); return (k === 1 || q.model !== 'G1') ? p0 : Object.assign({}, p0, { wear_rate: p0.wear_rate * k }); };   // impl-7：AI 再乘车手保胎倍数
      // impl-9 离地高度 spec.setup.ride（只改玩家车）：下压、路肩惩罚、路肩对车尾的削减，并记下 ride（与 Run._mods 相同）
      const rd = rr.spec && rr.spec.setup && rr.spec.setup.ride && M2.MODES[rr.spec.mode] && M2.MODES[rr.spec.mode].model === 'G1' ? rr.spec.setup.ride : null;
      const RR = rd && rd !== 'mid' && M2.RIDE ? M2.RIDE[rd] : null;
      const rideP = (q, p0) => (!RR || q.model !== 'G1') ? p0 : Object.assign({}, p0, { downforce_k: p0.downforce_k * RR.df, kerb_pen: p0.kerb_pen * RR.kerb, kerb_rear: p0.kerb_rear * RR.kerb_rear, ride: rd });
      // Q18 R9 flow band (spec.q18_r9 only; same order as Run._mods: wear, ride, then the R9 multipliers)
      const A9 = rr.spec && rr.spec.q18_r9 === true && M2.Q18R9 ? M2.Q18R9 : null;
      const r9P = (q, p0) => { if (!A9 || q.model !== 'G1') return p0; const df = (p0.aeroDfMul || 1) * A9.dfK, dr = (p0.aeroDragMul || 1) * A9.dragK;
        return Object.assign({}, p0, { downforce_k: p0.downforce_k * df, drag_k: p0.drag_k * dr, power: p0.power * A9.powerK, v_rev: p0.v_rev + A9.vRevAdd, q18r9: true }); };
      // Q18 R11 grand-prix band (spec.q18_r11 only; after R9, same order as Run._mods)
      const A11 = rr.spec && rr.spec.q18_r11 === true && M2.Q18R11 ? M2.Q18R11 : null;
      const r11P = (q, p0) => (!A11 || q.model !== 'G1') ? p0 : Object.assign({}, p0, { downforce_k: p0.downforce_k * A11.dfK, drag_k: p0.drag_k * A11.dragK, power: p0.power * A11.powerK, v_rev: p0.v_rev + A11.vRevAdd, accel_max: p0.accel_max * A11.accelK, q18r11: true });
      // Q18 R12 band (spec.q18_r12 only; after R11, same order as Run._mods)
      const V12 = A11 && rr.spec.q18_r12 === true && M2.Q18R12 ? M2.Q18R12.veh : null;
      const r12P = (q, p0) => (!V12 || q.model !== 'G1') ? p0 : Object.assign({}, p0, { drag_k: p0.drag_k * V12.dragK, power: p0.power * V12.powerK, v_rev: p0.v_rev + V12.vRevAdd }, V12.dfComp ? { downforce_k: p0.downforce_k + (V12.dfRef - p0.downforce_k) * V12.dfComp } : {}, { q18r12: true });
      try { cfg = M2.configFor(rr.spec); } catch (e) { mis.push({ path: p + '.spec.parts', log: rr.spec.parts, current: '无法解析' }); }
      if (!rr.config) { unknown.push(p + '.config'); cfg = null; }
      if (cfg) diff(rr.config.params, JSON.parse(JSON.stringify(r12P(cfg, r11P(cfg, r9P(cfg, rideP(cfg, modP(cfg))))))), p + '.config.params', mis);
      if (cfg && rr.config.config_id !== cfg.config_id) mis.push({ path: p + '.config.config_id', log: rr.config.config_id, current: cfg.config_id });
      if (cfg && rr.config.model !== cfg.model) mis.push({ path: p + '.config.model', log: rr.config.model, current: cfg.model });
      // AI：日志声明的每辆 AI 车的参数、控制参数 vs 当前构建；AI 等级 vs 当前等级表
      (rr.ai || []).forEach((a, j) => {
        const def = M2.AI.find(z => z.id === a.id);
        if (!def) { mis.push({ path: p + '.ai[' + j + '].id', log: a.id, current: '无此 AI' }); return; }
        const sp=rr.spec, road=M2.tracks[sp.track], md=M2.MODES[sp.mode];
        const age14=sp.tyre_age14===true && sp.mode==='race' && !sp.event && !sp.challenge && (sp.laps||M2.RACE.laps)===(sp.q18_r11===true && M2.Q18R11 ? M2.Q18R11.laps : M2.AGE14.laps) && md && md.model==='G1' && road && road.closed && road.pit && (sp.weather==null || sp.weather==='dry');
        const ac=M2.resolveParts(age14?Object.assign({},def.parts,{tyre:M2.ai.age14StartTyre(def.drv)}):def.parts);
        diff(a.params, JSON.parse(JSON.stringify(r12P(ac, r11P(ac, r9P(ac, modP(ac, def.drv && def.drv.tyre)))))), p + '.ai[' + j + '].params', mis);
        diff(a.ctl, JSON.parse(JSON.stringify(def.ctl)), p + '.ai[' + j + '].ctl', mis);
        if (a.config_id !== ac.config_id) mis.push({ path: p + '.ai[' + j + '].config_id', log: a.config_id, current: ac.config_id });
      });
      if (M2.MODES[rr.spec.mode] && M2.MODES[rr.spec.mode].ai) {
        const lv = M2.RACE.ai_levels.find(l => l.id === (rr.spec.ai_level != null ? rr.spec.ai_level : M2.RACE.ai_level));
        diff(rr.ai_level, lv ? JSON.parse(JSON.stringify(lv)) : null, p + '.ai_level', mis);
      }
      const T = M2.tracks[rr.spec.track];
      if (!T) mis.push({ path: p + '.track', log: rr.spec.track, current: '无此道路' });
      else if (!rr.track) unknown.push(p + '.track');
      else diff(rr.track.descriptor, JSON.parse(JSON.stringify(T.descriptor)), p + '.track.descriptor', mis);
      if (rr.rules_hash !== rulesHash()) mis.push({ path: p + '.rules_hash', log: rr.rules_hash, current: rulesHash() });
    });
    M2.TYRE_CUR = cur0;
    const tables = Array.from(new Set(mis.filter(m => /^rules(_ext)?\./.test(m.path)).map(m => m.path.split('.')[1])));
    return { consistent: mis.length === 0, mismatches: mis, label: mis.length ? '元数据不一致（' + mis.length + ' 处）' : '元数据一致',
             identity_only: mis.length > 0 && mis.every(m => IDENT.includes(m.path)), changed_tables: tables, notes, unknown,
             rules_unverified13: !hasH13 || !!(missingExt13 && missingExt13.length) || !(log.rules_ext && typeof log.rules_ext === 'object'), missing_ext13: missingExt13 };
  }

  function verify(log) {
    let meta; const tyre0 = M2.TYRE_CUR;   // q18 订单 0.4：元数据核对移入受控路径（出错 = 元数据 unknown，不让 verify 整个抛出）
    try { meta = checkConfig(log); }
    catch (e) { M2.TYRE_CUR = tyre0; meta = { consistent: false, mismatches: [{ path: 'meta', log: 'unknown', current: String(e && e.message || e) }], label: '元数据无法核对（unknown）', identity_only: false, changed_tables: [], notes: [], unknown: ['meta'], rules_unverified13: true, missing_ext13: null, error: String(e && e.message || e) }; }
    const UNK = 'unknown', tel = log.telemetry_schema != null ? log.telemetry_schema : UNK;
    const runs = (log.runs || []).map((rr, i) => {
      try { const run = replayRun(rr); const c = compareRun(rr, run);
        return { i, run_id: rr.spec.run_id, mode: rr.spec.mode, config_id: rr.config ? rr.config.config_id : UNK, end: rr.end ? rr.end.reason : null, pass: c.pass, cmp: c,
          q18: { telemetry_schema: tel, flags: rr.spec.q18_flags || UNK, brake_src: rr.q18_brake_src || UNK, brake_src_replay: run.q18f['q18.0.brakesrc'] === true ? run.q18BrakeSrc() : UNK } }; }
      catch (e) { return { i, run_id: rr.spec && rr.spec.run_id, pass: false, error: String(e && e.message || e) }; }
    });
    const replayOk = runs.every(r => r.pass);
    const overall = meta.consistent ? (replayOk ? 'consistent' : 'replay_mismatch') : (replayOk ? 'meta_mismatch' : 'meta_and_replay_mismatch');
    const L = { consistent: '一致', meta_mismatch: '元数据不一致', replay_mismatch: '回放不一致', meta_and_replay_mismatch: '元数据不一致；回放也不一致' };
    // impl-12 兼容判定（不改 overall / pass 的含义）：只差版本 / 格式 / 构建号且逐帧一致 = 其他版本的日志，规则相同
    const H = M2.TIME.h_s, sec = k => (k * H).toFixed(1) + ' 秒';
    for (const r of runs) if (!r.pass && r.cmp) { const k1 = r.cmp.trace.first_mismatch && r.cmp.trace.first_mismatch.k, e1 = r.cmp.events.first;
      r.diverge = { k: k1 != null ? k1 : (e1 ? e1.k : null), event: e1 || null, label: (k1 != null ? '从第 ' + sec(k1) + ' 起轨迹超出容差' : '轨迹在容差内') + (e1 ? '；第一处不同的事件：日志 ' + e1.log + '，回放 ' + e1.replay : '；事件序列相同') }; }
    // R13 分级：规则或参数有改动而逐帧仍一致 = 改动路径没被这份日志覆盖到，不算通过；日志缺当前构建的规则表 / 没有 rules_hash13 = 规则未核实，也不算通过
    const compat = overall === 'consistent' ? (meta.rules_unverified13 ? 'rules_unverified' : 'consistent') : !replayOk ? overall
      : meta.identity_only ? (meta.rules_unverified13 ? 'rules_unverified' : 'other_build_same_rules') : 'rules_changed_not_covered';
    const bad = runs.filter(r => !r.pass).map(r => '第 ' + r.i + ' 场' + (r.error ? '回放出错' : r.diverge ? r.diverge.label : '')).join('；');
    const CL = { consistent: '一致', other_build_same_rules: '其他版本录的日志：规则与参数相同，逐帧回放一致',
      rules_changed_not_covered: '规则或参数有改动（' + (meta.changed_tables.join(' / ') || '见下表') + '）；逐帧回放一致只说明这份日志没有走到改动的路径，不算通过',
      rules_unverified: '逐帧回放一致，但规则未核实：' + (meta.missing_ext13 && meta.missing_ext13.length ? '日志缺当前构建的规则表 ' + meta.missing_ext13.join(' / ') : '日志没有 rules_hash13 / 扩展规则表') + '，这些参数是否相同无法确认，不算通过' };
    const compat_label = CL[compat] || (L[overall] + (bad ? '：' + bad : '') + (meta.identity_only ? '（规则与参数相同；如果日志是浏览器录的、回放在别的环境里做，末位误差可能被放大，请在同一种浏览器里回放）' : ''));
    return { meta, runs, replay_pass: replayOk, overall, overall_label: L[overall], pass: overall === 'consistent', compat, compat_label, pass_compat: compat === 'consistent' || compat === 'other_build_same_rules' };
  }

  /* Q18 R6 · F10 防守分支对照（只给复盘工具用，游戏本身从不调用）。
   * 对日志里一个真实出现过的防守窗：按日志输入重放到分叉 tick（不摆车、不改时钟、不人工开窗），
   * 然后分别走“按左 / 按右 / 不按”，各自用同一套固定步模拟算到这次交锋结算。
   * 分叉之后日志里玩家后来的按键不再重放，所以每条分支只回答“这一下按别的会怎样”，不是另一场完整比赛。
   * 表里的对手横移 / 刹车 / 收油是分支里直接量出来的，不是从结算文字反推的。 */
  const BRANCH_KEYS = { left: 'KeyA', right: 'KeyD' };
  const r3 = v => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
  function rowAtTick(trace, k) {
    if (!trace || !trace.length) return null;
    const g = trace[k - 1]; if (g && g[0] === k) return g;
    let lo = 0, hi = trace.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (trace[m][0] < k) lo = m + 1; else hi = m; }
    return trace[lo][0] === k ? trace[lo] : null;
  }
  function rowDiff(a, b) { if (!a || !b || a.length !== b.length) return Infinity; let m = 0; for (let j = 0; j < a.length; j++) m = Math.max(m, nd(a[j], b[j])); return m; }
  const winOf = e => (e.windowId != null ? e.windowId : e.id);
  function defenseWindows(rr) {
    const ev = rr.events || [];
    return ev.filter(e => e.type === 'q16_open' && e.kind === 'defend').map(op => {
      const wid = winOf(op), press = ev.find(e => e.type === 'q16_press' && e.windowId === wid) || null;
      const res = ev.filter(e => (e.type === 'q18r6_result' || e.type === 'q18r6_yield_result' || e.type === 'q14_result') && winOf(e) === wid).pop() || null;
      return { windowId: wid, targetId: op.targetId, openK: op.k, openT: op.t, loggedSide: press ? press.trackSide || null : null, loggedPressK: press ? press.k : null,
        loggedTitle: res ? res.title || res.r5Title || null : null };
    });
  }
  function defenseBranches(rr, windowId, opt) {
    opt = opt || {};
    const h = M2.TIME.h_s, ev = rr.events || [], inputs = rr.inputs || [];
    const W = defenseWindows(rr).find(w => w.windowId === windowId);
    if (!W) return { supported: false, reason: 'no_such_defense_window' };
    if (!rr.spec || rr.spec.q18_r5 !== 'B' || !M2.Q18R5 || !M2.Q18R5.snapshot) return { supported: false, reason: 'not_an_r5b_or_r6_log' };
    const pressEv = ev.find(e => e.type === 'q16_press' && e.windowId === windowId) || null;
    let pressIdx = -1;
    if (pressEv) for (let i = inputs.length - 1; i >= 0; i--) { const z = inputs[i];
      if (z.kind === 'key' && z.type === 'keydown' && z.code === pressEv.sourceKey && z.decision === 'accepted' && Math.abs(z.t_eff - pressEv.t) <= h + 1e-9) { pressIdx = i; break; } }
    const forkK = pressIdx >= 0 ? Math.round(inputs[pressIdx].t_eff / h) : W.openK + Math.round((opt.delayS == null ? 0.25 : opt.delayS) / h);
    let nPrefix = 0; while (nPrefix < inputs.length && inputs[nPrefix].t_eff <= forkK * h + 1e-9) nPrefix++;
    if (pressIdx >= 0) nPrefix = Math.min(nPrefix, pressIdx);
    // First logged player action after the fork: the logged branch can only be compared with the log up to there.
    let nextK = rr.k_final;
    for (let i = pressIdx >= 0 ? pressIdx + 1 : nPrefix; i < inputs.length; i++) { const z = inputs[i]; if (!(z.kind === 'key' && z.type === 'keyup')) { nextK = Math.round(z.t_eff / h); break; } }
    const horizonK = Math.round((opt.horizonS == null ? 8 : opt.horizonS) / h), tailK = Math.round(0.5 / h);
    const out = { supported: true, windowId, targetId: W.targetId, openK: W.openK, openT: r3(W.openT), forkK, forkT: r3(forkK * h),
      forkBasis: pressIdx >= 0 ? 'logged_press_tick' : 'default_delay_after_open', loggedSide: pressIdx >= 0 ? W.loggedSide : null, loggedTitle: W.loggedTitle,
      prefixInputs: nPrefix, prefixMaxAbs: null, options: [], branches: [],
      note: '分叉后不再重放日志里玩家后来的按键；每条分支只回答这一下按别的会怎样。' };
    function prefix() {
      const b = new M2.Run(rr.spec);
      for (let i = 0; i < nPrefix; i++) b.handle(Object.assign(inputOnly(inputs[i]), { t_eff_logged: inputs[i].t_eff }), { replay: true });
      b.advanceToTick(forkK);
      const mine = rowAtTick(b.log.trace, forkK), logged = rowAtTick(rr.trace, forkK);
      out.prefixMaxAbs = mine && logged ? rowDiff(mine, logged) : null;
      return b;
    }
    function branch(side) {
      const b = prefix(), c = b.player(), w = b.q11.window;
      if (!w || w.id !== windowId || w.kind !== 'defend') return { id: side || 'none', error: 'window_not_open_at_fork' };
      const o = b.cars.find(x => x.id === w.targetId);
      const opts = M2.Q18R5.snapshot(b).candidates.options.filter(x => x.selectable);
      if (!out.options.length) out.options = opts.map(x => ({ side: x.trackSide, underlying: x.underlyingSide, label: x.label, tradeoff: x.tradeoff }));
      const R = { id: side || 'none', key: side ? BRANCH_KEYS[side] : null, label: side ? (opts.find(x => x.trackSide === side) || {}).label || null : '不按', isLogged: (side || null) === out.loggedSide,
        decision: side ? null : 'no_input', reason: null };
      if (side) {
        if (!opts.some(x => x.trackSide === side)) return Object.assign(R, { error: 'side_not_offered_at_fork' });
        const rec = b.handle({ kind: 'key', type: 'keydown', code: BRANCH_KEYS[side], repeat: false, t_req: b.t });
        b.handle({ kind: 'key', type: 'keyup', code: BRANCH_KEYS[side], repeat: false, t_req: b.t });
        R.decision = rec.decision; R.reason = rec.reason || null;
      }
      const n0 = b.log.events.length, k0 = b.k, M = { lat0: o.lat, v0: o.v, maxAbs: 0, minV: o.v, brakeS: 0, liftS: 0 }, gap0 = o.dist - c.dist;
      let endK = null, endedBy = 'horizon', cmpMax = 0, cmpTicks = 0;
      const settled = () => { let hit = null; for (let i = n0; i < b.log.events.length; i++) { const e = b.log.events[i];
        if (/^(q18r6_result|q18r6_yield_result|q14_result|q11_resolve)$/.test(e.type) && winOf(e) === windowId) hit = e; }
        const st = M2.Q18R6 ? M2.Q18R6.state(b) : null; return hit && !b.q11.active && !(st && st.yieldWatch) ? hit : null; };
      while (b.k < k0 + horizonK && !b.end) {
        b.advanceToTick(b.k + 1);
        M.maxAbs = Math.max(M.maxAbs, Math.abs(o.lat - M.lat0)); M.minV = Math.min(M.minV, o.v);
        if (o.ctrl) { if (o.ctrl.pedal === 'brake') M.brakeS += h; else if (o.ctrl.pedal === 'coast') M.liftS += h; }
        if (R.isLogged && b.k < nextK) { const a = rowAtTick(b.log.trace, b.k), l = rowAtTick(rr.trace, b.k); if (a && l) { cmpMax = Math.max(cmpMax, rowDiff(a, l)); cmpTicks++; } }
        if (endK == null) { const e = settled(); if (e) { endK = b.k + tailK; endedBy = e.type; } } else if (b.k >= endK) break;
      }
      const after = b.log.events.slice(n0), res = after.filter(e => (e.type === 'q18r6_result' || e.type === 'q18r6_yield_result' || e.type === 'q14_result') && winOf(e) === windowId);
      const fin = res.find(e => e.type === 'q18r6_result') || res.find(e => e.type === 'q18r6_yield_result') || res[0] || null;
      const contacts = after.filter(e => e.type === 'contact'), endGap = o.dist - c.dist, opp = fin && fin.opponent || null;
      return Object.assign(R, { endedBy, simS: r3((b.k - k0) * h),
        rival: { latDeltaM: r3(o.lat - M.lat0), maxAbsLatDeltaM: r3(M.maxAbs), brakeS: r3(M.brakeS), liftS: r3(M.liftS), startV: r3(M.v0), minV: r3(M.minV),
          forcedBrakeS: r3(opp ? opp.opponentForcedBrakeS : fin ? fin.forcedBrakeS : null), forcedLiftS: r3(opp ? opp.opponentForcedLiftS : fin ? fin.forcedLiftS : null) },
        playerLatEnd: r3(c.lat), startGapM: r3(gap0), endGapM: r3(endGap), rivalAheadAtEnd: endGap > 0,
        title: fin ? fin.title || fin.r5Title || null : null, fact: fin ? fin.fact || fin.r5Reason || fin.causeText || null : null, success: fin ? !!fin.success : null,
        contactsWithPlayer: contacts.filter(e => e.a === 'P' || e.b === 'P').length, contactsTotal: contacts.length,
        reproducesLog: R.isLogged ? { ticksCompared: cmpTicks, maxAbs: cmpMax, exact: cmpTicks > 0 && cmpMax === 0 } : null });
    }
    const none = branch(null);
    out.branches = (none.error ? [] : out.options.map(x => branch(x.side))).concat([none]);
    return out;
  }

  const rulesHash13For = run => rulesHash13(extFor([{ spec: run.spec }]));   // the same value the session log of this run will carry
  M2.replay = { INPUT_FIELDS, rulesSnapshot, rulesHash, rulesExt, rulesHash13, rulesHash13For, extFor, specEff, envRecord, runRecord, sessionLog, replayRun, compareRun, checkConfig, verify, defenseWindows, defenseBranches };
})(typeof globalThis !== 'undefined' ? globalThis : this);
