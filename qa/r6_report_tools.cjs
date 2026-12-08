/* Q18 R6 helper: compare parity fingerprints / print a verification summary.
 *   node qa/r6_report_tools.cjs parity <baseline.json> <candidate.json>
 *   node qa/r6_report_tools.cjs summary <r6_verify_results.json> [skipRegex] */
'use strict';
const fs = require('fs');
const [cmd, a, b] = process.argv.slice(2);
const load = f => JSON.parse(fs.readFileSync(f, 'utf8'));
if (cmd === 'parity') {
  const A = load(a), B = load(b); let ok = true, n = 0;
  for (const k of Object.keys(A)) {
    if (k === 'note') continue;
    for (const f of ['ticks', 'presses', 'trace', 'events', 'inputs', 'nEvents', 'contacts']) {
      n++;
      if (!B[k] || A[k][f] !== B[k][f]) { ok = false; console.log('DIFF', k, f, A[k][f], B[k] && B[k][f]); }
    }
  }
  console.log(ok ? 'PARITY_IDENTICAL (' + n + ' fields)' : 'PARITY_BROKEN');
  if (!ok) process.exitCode = 1;
} else if (cmd === 'summary') {
  const R = load(a), skip = b ? new RegExp(b) : null;
  console.log('total', R.total, 'passed', R.passed, 'build', R.build, 'quick', R.quick);
  for (const t of R.results) {
    if (skip && skip.test(t.name) && t.pass) { console.log('===== PASS', t.name, '(detail skipped)'); continue; }
    console.log('=====', t.pass ? 'PASS' : 'FAIL', t.name);
    if (!t.pass) { console.log(String(t.error).slice(0, 1200)); continue; }
    const d = t.detail, rows = Array.isArray(d) ? d : d && d.rows;
    if (rows) { for (const x of rows) console.log(JSON.stringify(x)); const rest = Object.assign({}, d); delete rest.rows; if (!Array.isArray(d) && Object.keys(rest).length) console.log(JSON.stringify(rest)); }
    else console.log(JSON.stringify(d));
  }
} else { console.log('usage: parity <a> <b> | summary <file> [skipRegex]'); process.exitCode = 2; }
