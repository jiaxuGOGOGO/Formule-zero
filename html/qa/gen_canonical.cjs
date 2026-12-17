'use strict';
/* Regenerate handoff.canonical.json from handoff.json and verify content_sha256.
 * Shares ONE rule set with qa/change_handoff.cjs through qa/handoff_v10.cjs: the same version judgement (legacy / v10 /
 * partial), the same FREEZE.md checks, the same "judge in memory first, write afterwards" order.
 * The canonical text is built from handoff.json only. The old canonical file is read as EVIDENCE (it can show that a group was
 * dropped), never as a source: a segment lost from handoff.json is never restored from stale canonical data.
 *
 * Usage (from html/):
 *   node qa/gen_canonical.cjs                 write handoff.canonical.json — but ONLY when every check below passed first
 *   node qa/gen_canonical.cjs --check         read-only; non-zero if anything disagrees (canonical file, unity copy, FREEZE record)
 *   node qa/gen_canonical.cjs --require-v10   the v10 group must be present (same meaning as in change_handoff.cjs)
 *   node qa/gen_canonical.cjs --root=<dir>    operate on a copy: <dir>/html and <dir>/unity/...
 * Exit 0 = the hash in handoff.json matches the computed canonical and nothing is inconsistent. Any rejection happens before
 * a single byte is written (the four files are byte-identical afterwards). */
const fs = require('fs');
const path = require('path');
const V = require('./handoff_v10.cjs');

const check = process.argv.includes('--check');
const requireV10 = process.argv.includes('--require-v10');
const rootArg = process.argv.find(a => a.startsWith('--root='));
const ROOT = rootArg ? path.join(path.resolve(rootArg.slice(7)), 'html') : path.resolve(__dirname, '..');
const MONO = path.resolve(ROOT, '..');
const CANON = path.join(ROOT, 'handoff.canonical.json');
const HANDOFF = path.join(ROOT, 'handoff.json');
const UNITY = path.join(MONO, 'unity', 'Q18_Unity', 'Assets', 'Handoff', 'handoff.json');
const FREEZE = path.join(MONO, 'unity', 'Q18_Unity', 'Assets', 'Handoff', 'FREEZE.md');
const readBuf = p => (fs.existsSync(p) ? fs.readFileSync(p) : null);

function refuse(title, problems) {
  console.error('FAIL: ' + title);
  for (const l of V.formatProblems(problems)) console.error(l);
  console.error('=== ' + (check ? 'CHECK' : 'GENERATE') + ' REFUSED: no file was written ===');
  process.exit(1);
}

const htmlBuf = readBuf(HANDOFF);
if (!htmlBuf) refuse('html/handoff.json is missing', [{ file: 'html/handoff.json', field: '(file)', reason: 'cannot read' }]);
let h; try { h = JSON.parse(htmlBuf.toString('utf8')); } catch (e) { refuse('html/handoff.json is not valid JSON', [{ file: 'html/handoff.json', field: '(file)', reason: e.message }]); }
const canonBuf = readBuf(CANON), unityBuf = readBuf(UNITY), freezeBuf = readBuf(FREEZE);
const canonicalDisk = canonBuf ? canonBuf.toString('utf8') : null;
const freezeText = freezeBuf ? freezeBuf.toString('utf8') : '';

// update:true in write mode: the source table may be ahead of the record, but the record must still match the frozen copy.
const a = V.assess({ h, freezeText, canonicalDisk, frozenCopy: unityBuf, requireV10, update: !check });

console.log('v10 registry group: ' + a.mode + (a.registered ? '   [already registered]' : ''));
if (a.errs.length) { for (const l of V.formatErrors(a.errs)) console.error(l); refuse(a.errs.length + ' v10 registry error(s)', []); }
console.log('canonical sha256: ' + a.sha);
console.log('handoff.json content_sha256: ' + h.content_sha256);
if (a.problems.length) refuse(a.problems.length + ' problem(s) found before any write', a.problems);

if (check) {
  const sync = V.checkSync({ canonical: a.canonical, canonicalDisk, htmlBuf, unityBuf, freezeText });
  if (sync.length) refuse(sync.length + ' disagreement(s)', sync);
  console.log('ASSERT: content_sha256 matches; canonical file, unity copy and FREEZE record agree — PASS (nothing written)');
  process.exit(0);
}

// write mode. A hash that does not match is rejected BEFORE the canonical file is touched.
if (a.fieldStale) refuse('content_sha256 mismatch', [{ file: 'html/handoff.json', field: 'content_sha256', reason: 'the field says ' + h.content_sha256 + ' but the canonical content computes to ' + a.sha + '; handoff.canonical.json was not written (run change_handoff.cjs --accept to update the field and the record)' }]);
if (canonicalDisk === a.canonical) console.log('canonical file already current (not rewritten)');
else { fs.writeFileSync(CANON, a.canonical); console.log('canonical file written: ' + CANON); }
console.log('ASSERT: content_sha256 matches — PASS');
process.exit(0);
