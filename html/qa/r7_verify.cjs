/* Q18 R7 — mechanism verification (Node, scripted bots).  node qa/r7_verify.cjs [out.json] [--quick]
 *
 * Asserts that the mechanism chain works and cannot silently collapse:
 *   A1 off is inert                      no q18r7 state / events without spec.q18_r7
 *   A2 determinism                       every race below replays strictly (max |trace diff| = 0)
 *   A3 defence never collapses           every defence window offers 3 enabled cards; the legacy R6 defence flow never fires;
 *                                        threats that got no window are counted and listed with their reason
 *   A4 reading the rival pays            attacks judged "counter" succeed clearly more often than attacks judged "not counter";
 *                                        at least one Critical Outplay happens and at least one converts into a pass
 *   A5 wet (near-Q18 wet spec)           track grip baseline < 1, rivals never all 'concede', defence windows keep 3 cards
 *   A6 presentation cannot touch the sim log hash equal with / without the presentation layer; gestures inside their limits
 *   A7 surface-heat wear cap             extra wear <= 4 % of native wear for every car
 * Recorded but NOT asserted (track-geometry limits, accepted by the owner): per-corner / per-route success, run-wide of a
 * punished car, lap time with Surge held on. Bots are scripts written by the implementer: they read exact state and never
 * get tired. Nothing here says a human can read the duel or enjoys it. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const ROOT = path.resolve(__dirname, '..'), QUICK = process.argv.includes('--quick');
const outPath = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(os.tmpdir(), 'r7_verify_results.json');
const SECS = QUICK ? '90' : '150';
const sh = (args, env) => new Promise(res => { const p = spawn(process.execPath, args, { cwd: ROOT, env: Object.assign({}, process.env, env || {}) });
  let buf = ''; p.stdout.on('data', d => { buf += d; }); p.stderr.on('data', d => { buf += d; }); p.on('close', code => res({ code, text: buf })); });
async function pool(jobs, n) { const out = new Array(jobs.length); let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < jobs.length) { const k = i++; out[k] = await jobs[k](); } })); return out; }
function parse(text) { const L = text.split('\n'), sec = {}; let head = null, cur = null;
  try { head = JSON.parse(L[0]); } catch (e) { return { error: text.slice(0, 600) }; }
  for (const x of L) { if (x.startsWith('-- ')) { cur = x.split(' ')[1]; sec[cur] = []; } else if (x.startsWith('== ')) cur = null; else if (cur && x.trim().startsWith('[')) sec[cur].push(JSON.parse(x.trim())); }
  return { head, sec }; }
const DRV = QUICK ? [['D2', '8']] : [['D2', '8'], ['D3', '21'], ['D4', '37']];
const results = [], test = (name, fn) => { try { const detail = fn(); results.push({ name, pass: true, detail }); } catch (e) { results.push({ name, pass: false, error: String(e && e.message || e), detail: e && e.detail }); } };
const fail = (msg, detail) => { const e = new Error(msg); e.detail = detail; throw e; };

(async () => {
  const jobs = [];
  for (const [d, s] of DRV) for (const pick of ['smart', 'wrong']) jobs.push({ kind: 'atk', d, s, pick, run: () => sh(['qa/r7_probe_p1.cjs', 'full', d, SECS, s, pick, 'close']) });
  for (const [d, s] of DRV) jobs.push({ kind: 'atk', d, s, pick: 'hunter', run: () => sh(['qa/r7_probe_p1.cjs', 'full', d, SECS, s, 'smart', 'hunter']) });
  for (const [d, s] of DRV) for (const def of ['hunter', 'masher', 'none']) jobs.push({ kind: 'def', d, s, def, run: () => sh(['qa/r7_probe_p2.cjs', 'full', d, SECS, s, def]) });
  for (const [d, s, def] of [['D2', '8', 'hunter'], ['D3', '21', 'masher']]) jobs.push({ kind: 'wet', d, s, def, run: () => sh(['qa/r7_probe_p2.cjs', 'full', d, SECS, s, def], { R7_WET: 'rain' }) });
  jobs.push({ kind: 'off', run: () => sh(['qa/r7_probe_p0.cjs', 'off', 'D2', '60', '0']) });
  jobs.push({ kind: 'surge', run: () => sh(['qa/r7_probe_p0.cjs', 'p0', 'D2', SECS, '1']) });
  jobs.push({ kind: 'nosurge', run: () => sh(['qa/r7_probe_p0.cjs', 'p0', 'D2', SECS, '0']) });
  jobs.push({ kind: 'juice', run: () => sh(['qa/r7_juice_smoke.cjs']) });
  const raw = await pool(jobs.map(j => j.run), Math.max(2, Math.min(8, os.cpus().length - 1)));
  jobs.forEach((j, i) => { j.out = raw[i]; j.p = j.kind === 'atk' || j.kind === 'def' || j.kind === 'wet' ? parse(raw[i].text) : null; });
  const of = k => jobs.filter(j => j.kind === k), json = j => { try { return JSON.parse(j.out.text); } catch (e) { return null; } };
  const races = jobs.filter(j => j.p);

  test('A1 off is inert', () => { const o = json(of('off')[0]); if (!o) fail('off probe did not run', of('off')[0].out.text.slice(0, 400));
    if (o.r7 !== null && o.r7 !== undefined && o.r7 !== false) fail('R7 state exists with spec.q18_r7 unset', o.r7); return { r7State: o.r7 == null ? 'absent' : o.r7, replayPass: o.replayPass, traceMaxAbs: o.traceMaxAbs }; });

  test('A2 determinism: strict F10 self-replay on every race', () => { const rows = races.map(j => j.p.error ? { run: j.kind + ' ' + j.d, error: j.p.error } : { run: [j.kind, j.d, j.s, j.pick || j.def].join(' '), replayPass: j.p.head.replayPass, traceMaxAbs: j.p.head.traceMaxAbs });
    for (const s of ['surge', 'nosurge']) { const o = json(of(s)[0]); rows.push({ run: s, replayPass: o && o.replayPass, traceMaxAbs: o && o.traceMaxAbs }); }
    const bad = rows.filter(x => x.replayPass !== true || x.traceMaxAbs !== 0); if (bad.length) fail(bad.length + ' race(s) did not replay exactly', bad); return { races: rows.length, allExact: true }; });

  test('A3 defence never collapses: 3 enabled cards in every window, legacy defence flow silent', () => { const rows = [], noWin = {}; let win = 0, three = 0, legacy = 0;
    for (const j of of('def').concat(of('wet'))) { const h = j.p.head; win += h.defWindows; three += h.threeCards; legacy += Object.values(h.legacyDefence || {}).reduce((a, b) => a + b, 0);
      for (const [k, v] of Object.entries(h.p2.noWindow || {})) noWin[k] = (noWin[k] || 0) + v;
      rows.push({ run: [j.kind, j.d, j.def].join(' '), windows: h.defWindows, threeCards: h.threeCards, minBranchSepM: h.minBranchSepM, noWindow: h.p2.noWindow, outcomes: h.outcomes, aiMoves: h.p2.aiMoves }); }
    if (!win) fail('no defence window opened in any race', rows); if (three !== win) fail('a defence window had fewer than 3 enabled cards', rows); if (legacy) fail('legacy R6 defence flow fired with R7 p2+', rows);
    return { windows: win, threeCards: three, collapseRate: 0, threatsWithoutWindow: noWin, rows }; });

  test('A4 reading the rival pays: counter success rate > not-counter; Critical Outplay happens and converts', () => { const agg = { counter: { n: 0, ok: 0 }, not: { n: 0, ok: 0 } }, byRoute = {}, byCorner = {}, crit = [];
    for (const j of of('atk')) { const S = j.p.sec, corner = {}, cnt = {}, cr = {};
      for (const w of S.windows || []) corner[w[0]] = w[3]; for (const x of S.judges || []) { cnt[x[0]] = x[3]; cr[x[0]] = x[7]; }
      for (const r of S.results || []) { const k = cnt[r[0]] ? 'counter' : 'not', a = agg[k]; a.n++; if (r[4]) a.ok++;
        for (const [m, key] of [[byRoute, r[1] + ' ' + k], [byCorner, corner[r[0]] + ' ' + r[1] + ' ' + k]]) { const b = m[key] || (m[key] = { n: 0, ok: 0 }); b.n++; if (r[4]) b.ok++; }
        if (cr[r[0]]) crit.push({ run: j.d + ' ' + j.pick, corner: corner[r[0]], route: r[1], success: r[4], gapStartM: r[6], gapEndM: r[8] }); } }
    const rc = agg.counter.n ? agg.counter.ok / agg.counter.n : 0, rn = agg.not.n ? agg.not.ok / agg.not.n : 0, detail = { counter: agg.counter, notCounter: agg.not, rateCounter: +rc.toFixed(3), rateNot: +rn.toFixed(3), criticalOutplays: crit.length, criticalConverted: crit.filter(x => x.success).length, byRoute, byCorner, crit };
    if (agg.counter.n < 8 || agg.not.n < 8) fail('too few attack samples to compare', detail);
    if (!(rc >= rn + 0.10)) fail('counter attacks do not succeed clearly more often than non-counter attacks', detail);
    if (!crit.length) fail('no Critical Outplay in any race', detail); if (!crit.some(x => x.success)) fail('no Critical Outplay converted into a pass', detail); return detail; });

  test('A5 wet (near-Q18 wet spec, not reachable from the page quick start): rivals still contest', () => { const rows = of('wet').map(j => { const h = j.p.head, plans = Object.assign({}, h.rivalPlans), r6 = h.r6Plans || {};
      const n = Object.values(plans).reduce((a, b) => a + b, 0), concede = (plans.concede || 0) + Object.entries(r6).filter(([k]) => /low_grip/.test(k)).reduce((a, [, v]) => a + v, 0);
      return { run: j.d + ' ' + j.def, gripBase: h.gripBase, rivalPlans: plans, r6Plans: r6, decisions: n, concede, aiMoves: h.p2.aiMoves, defWindows: h.defWindows, threeCards: h.threeCards, passesByPlayer: h.passesByPlayer, passesOnPlayer: h.passesOnPlayer }; });
    for (const x of rows) { if (!(x.gripBase < 1)) fail('wet race has a dry grip baseline', rows); if (!x.decisions) fail('no rival decision recorded in a wet race', rows); if (x.concede >= x.decisions) fail('every rival decision in a wet race is concede', rows); if (x.threeCards !== x.defWindows) fail('wet defence window without 3 cards', rows); }
    return { rows, note: 'weather=rain with q12_route / tyre_age14 / pit_guard15 / soft5_q10 removed; the page quick start is dry only' }; });

  test('A6 presentation layer cannot change the simulation', () => { const o = json(of('juice')[0]); if (!o) fail('juice smoke did not run', of('juice')[0].out.text.slice(0, 600));
    if (!o.logHashSame) fail('race log differs with the presentation layer called', o); if (!o.withinLimits || o.nonFinite) fail('gesture outside its limits / non-finite value', o); if (!o.sceneEvents) fail('no scene event reached the presentation layer', o); return o; });

  test('A7 surface-heat wear cap <= 4 %', () => { const o = json(of('surge')[0]); if (!o) fail('surge probe did not run'); const x = o.r7.maxExtraWearRatioAnyCar; if (!(x <= 0.04 + 1e-9)) fail('extra wear above 4 %', x); return { maxExtraWearRatioAnyCar: x, playerExtraWearRatio: o.r7.playerExtraWearRatio }; });

  const s1 = json(of('surge')[0]), s0 = json(of('nosurge')[0]), wide = [];
  for (const j of of('def').concat(of('wet'))) for (const w of (j.p.sec.runWide || [])) wide.push({ run: j.kind + ' ' + j.d + ' ' + j.def, car: w[0], corner: w[1], gCap: w[3], wideOfRouteM: w[5], wheelsOut: w[7], slipMax: w[11] });
  const recorded = { note: 'recorded, not asserted (owner ruling: geometry-limited cases are reported as they are)',
    surgeLapTimes: { off: s0 && s0.player.lapTimes, heldOn: s1 && s1.player.lapTimes }, composureDrainS: s1 && s1.r7.drains.map(d => d.surgeLiveS), punishRunWide: wide };
  const R = { total: results.length, passed: results.filter(x => x.pass).length, quick: QUICK, seconds: +SECS, node: process.version, platform: process.platform, build: null, results, recorded };
  try { R.build = require('../tests/load').M2.BUILD.id; } catch (e) { /* build_info not generated yet */ }
  fs.writeFileSync(outPath, JSON.stringify(R, null, 1));
  for (const t of results) console.log((t.pass ? 'PASS ' : 'FAIL ') + t.name + (t.pass ? '' : ' :: ' + t.error));
  console.log(JSON.stringify({ total: R.total, passed: R.passed, build: R.build, output: outPath })); process.exitCode = R.passed === R.total ? 0 : 1;
})();
