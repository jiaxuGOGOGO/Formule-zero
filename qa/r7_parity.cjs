/* Q18 R7 — zero-regression gate.
 *   node qa/r7_parity.cjs <same-machine R6 baseline fingerprint.json> [outDir]
 * 1. R7 off: the 35-field fingerprint (5 natural races x 7 hashes) must equal the fingerprint recorded by the UNMODIFIED
 *    R6 source on this machine (make it there with: node qa/r6_r5_parity.cjs <file>). Fingerprints are not comparable
 *    across machines / platforms (last-bit floating point differences), so the baseline must be a same-machine one.
 * 2. R4 20/20, R5 15/15, R6 10/10 (quick) re-run unchanged.
 * 3. r7=full natural races with a scripted player: F10 record -> strict self-replay, max |trace diff| must be 0.
 * Engineering invariants only; nothing here says how the game feels. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const ROOT = path.resolve(__dirname, '..'), base = process.argv[2], outDir = process.argv[3] || path.join(os.tmpdir(), 'r7_parity');
if (!base || !fs.existsSync(base)) { console.error('usage: node qa/r7_parity.cjs <baseline fingerprint.json> [outDir]'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true }); fs.mkdirSync('/tmp', { recursive: true });   // r5_scenarios_verify.cjs writes to /tmp
const run = (args, name) => new Promise(res => { const out = fs.createWriteStream(path.join(outDir, name + '.log')), p = spawn(process.execPath, args, { cwd: ROOT });
  let buf = ''; p.stdout.on('data', d => { buf += d; out.write(d); }); p.stderr.on('data', d => { buf += d; out.write(d); }); p.on('close', code => { out.end(); res({ code, text: buf }); }); });
const lastJson = t => { const L = t.trim().split('\n'); for (let i = L.length - 1; i >= 0; i--) { try { return JSON.parse(L[i]); } catch (e) { /* keep looking */ } } return null; };

(async () => {
  const fp = path.join(outDir, 'parity_r7_off.json');
  const jobs = await Promise.all([
    run(['qa/r6_r5_parity.cjs', fp], 'parity').then(() => run(['qa/r6_report_tools.cjs', 'parity', base, fp], 'parity_compare')),
    run(['qa/r4_core_verify.cjs', path.join(outDir, 'r4.json')], 'r4'),
    run(['qa/r6_verify.cjs', path.join(outDir, 'r6.json'), '--quick'], 'r6_quick'),
    run(['qa/r7_probe_p2.cjs', 'full', 'D2', '150', '8', 'hunter'], 'full_D2'),
    run(['qa/r7_probe_p2.cjs', 'full', 'D3', '150', '21', 'masher'], 'full_D3'),
    run(['qa/r7_probe_p2.cjs', 'full', 'D4', '150', '37', 'none'], 'full_D4'),
  ]);
  const r5 = await run(['qa/r5_scenarios_verify.cjs', path.join(outDir, 'r5.json')], 'r5');
  const [cmp, r4, r6, ...full] = jobs, m = /PARITY_IDENTICAL \((\d+) fields\)/.exec(cmp.text);
  const suite = (j, want) => { const o = lastJson(j.text); return { passed: o ? o.passed : null, total: o ? o.total : null, ok: !!o && o.passed === want && o.total === want }; };
  const f10 = full.map(j => { const h = lastJson(j.text.split('\n')[0]); return h ? { driver: h.driver, seed: h.seed, def: h.def, replayPass: h.replayPass, traceMaxAbs: h.traceMaxAbs } : { error: j.text.slice(0, 300) }; });
  const R = { parity: { identical: !!m, fields: m ? +m[1] : 0, baseline: base, detail: m ? null : cmp.text.slice(0, 1500) }, r4: suite(r4, 20), r5: suite(r5, 15), r6_quick: suite(r6, 10),
    f10_full: f10, f10_ok: f10.every(x => x.replayPass === true && x.traceMaxAbs === 0), node: process.version, platform: process.platform + ' ' + os.release(), outDir };
  R.pass = R.parity.identical && R.parity.fields === 35 && R.r4.ok && R.r5.ok && R.r6_quick.ok && R.f10_ok;
  fs.writeFileSync(path.join(outDir, 'r7_parity_result.json'), JSON.stringify(R, null, 1));
  console.log(JSON.stringify(R, null, 1)); console.log(R.pass ? 'R7_PARITY_PASS' : 'R7_PARITY_FAIL'); process.exitCode = R.pass ? 0 : 1;
})();
