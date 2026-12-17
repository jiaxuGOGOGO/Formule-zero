'use strict';
/* One-command handoff change pipeline. Shares ALL of its rules with qa/gen_canonical.cjs through qa/handoff_v10.cjs.
 *   1. Read the four files ONCE into memory.
 *   2. In memory: parse, decide the version, validate the v10 group, compute the canonical text and hash, check the FREEZE
 *      record, and build the exact bytes that would be written. Nothing is written until every one of these passed.
 *   3. Default (no flag): read-only. Exit 0 ONLY if the hash matches, the canonical file on disk is current,
 *      the two handoff copies are byte-identical, and FREEZE.md agrees. Anything else exits non-zero.
 *   4. With --accept: write canonical, sync unity copy, update FREEZE.md. A rejected input never reaches this step.
 *      If a write itself fails half-way, the files are put back from the bytes held in memory (never with git).
 *
 * Usage (run from html/):
 *   node qa/change_handoff.cjs                 # dry-run: compare only, writes nothing
 *   node qa/change_handoff.cjs --accept        # write canonical, sync, update FREEZE
 *   node qa/change_handoff.cjs --require-v10   # v10 acceptance mode: the v10 group must be present
 *   node qa/change_handoff.cjs --root=<dir>    # operate on a copy: <dir>/html and <dir>/unity/... (tests, rehearsals) */
const fs = require('fs');
const path = require('path');
const V = require('./handoff_v10.cjs');

const accept = process.argv.includes('--accept');
const requireV10 = process.argv.includes('--require-v10');
const rootArg = process.argv.find(a => a.startsWith('--root='));

const HTML_ROOT = rootArg ? path.join(path.resolve(rootArg.slice(7)), 'html') : path.resolve(__dirname, '..');
const MONO_ROOT = path.resolve(HTML_ROOT, '..');
const HANDOFF_HTML = path.join(HTML_ROOT, 'handoff.json');
const CANONICAL = path.join(HTML_ROOT, 'handoff.canonical.json');
const HANDOFF_UNITY = path.join(MONO_ROOT, 'unity', 'Q18_Unity', 'Assets', 'Handoff', 'handoff.json');
const FREEZE = path.join(MONO_ROOT, 'unity', 'Q18_Unity', 'Assets', 'Handoff', 'FREEZE.md');

const readBuf = p => (fs.existsSync(p) ? fs.readFileSync(p) : null);
const ORIGINAL = new Map([HANDOFF_HTML, CANONICAL, HANDOFF_UNITY, FREEZE].map(p => [p, readBuf(p)]));   // bytes as they were at start

function stop(title, problems) {
  console.error('FAIL: ' + title);
  for (const l of V.formatProblems(problems)) console.error(l);
  console.error(accept ? '=== --accept REFUSED: no file was written ===' : '=== DRY-RUN FAILED (no files written) ===');
  process.exit(1);
}
function restoreFromMemory() {
  for (const [p, buf] of ORIGINAL) {
    try { if (buf === null) { if (fs.existsSync(p)) fs.rmSync(p); } else if (!fs.existsSync(p) || Buffer.compare(fs.readFileSync(p), buf) !== 0) { fs.writeFileSync(p, buf); console.error('  restored from memory: ' + p); } }
    catch (e) { console.error('  COULD NOT RESTORE ' + p + ': ' + e.message); }
  }
}

let wrote = false;
try {
  console.log('mode: ' + (accept ? '--accept (write)' : 'dry-run (compare only)') + (requireV10 ? ' + require-v10' : ''));
  console.log('');
  console.log('=== 1. Read and judge (all in memory) ===');
  const htmlBuf = ORIGINAL.get(HANDOFF_HTML);
  if (!htmlBuf) stop('html/handoff.json is missing', [{ file: 'html/handoff.json', field: '(file)', reason: 'cannot read' }]);
  let h; try { h = JSON.parse(htmlBuf.toString('utf8')); } catch (e) { stop('html/handoff.json is not valid JSON', [{ file: 'html/handoff.json', field: '(file)', reason: e.message }]); }
  const freezeBuf = ORIGINAL.get(FREEZE), canonBuf = ORIGINAL.get(CANONICAL), unityBuf = ORIGINAL.get(HANDOFF_UNITY);
  const freezeText = freezeBuf ? freezeBuf.toString('utf8') : '';
  const canonicalDisk = canonBuf ? canonBuf.toString('utf8') : null;

  const a = V.assess({ h, freezeText, canonicalDisk, frozenCopy: unityBuf, requireV10, update: accept });
  console.log('  v10 registry group: ' + a.mode + (a.present.length ? ' (present: ' + a.present.join(', ') + ')' : '') + (a.registered ? '   [already registered]' : ''));
  if (a.errs.length) { for (const l of V.formatErrors(a.errs)) console.error(l); stop(a.errs.length + ' v10 registry error(s)', []); }
  console.log(a.mode === 'v10' ? '  v10 registry valid (' + h.parts_v10.items.length + ' parts, ' + h.control_states_v10.items.length + ' control states, ' + h.signals_v10.items.length + ' signals)' : '  no v10 group: legacy rules only');
  console.log('  computed canonical sha256: ' + a.sha);
  console.log('  handoff content_sha256:    ' + h.content_sha256);
  if (a.problems.length) stop(a.problems.length + ' problem(s) found before any write', a.problems);

  if (!accept) {
    const sync = V.checkSync({ canonical: a.canonical, canonicalDisk, htmlBuf, unityBuf, freezeText });
    console.log('');
    console.log('=== 2. Files agree with each other (canonical, unity copy, FREEZE) ===');
    if (sync.length) stop(sync.length + ' disagreement(s)', sync);
    console.log('  canonical == computed; html == unity; FREEZE file hash == actual' + (a.mode === 'v10' ? '; FREEZE current + marker == data' : ''));
    console.log('');
    console.log('=== DRY-RUN COMPLETE (no files written) ===');
    process.exit(0);
  }

  // --accept: build everything in memory first
  console.log('');
  console.log('=== 2. Plan the writes (in memory) ===');
  let newHtml = htmlBuf;
  if (a.fieldStale) {
    const raw = htmlBuf.toString('utf8');
    const updated = raw.replace(/"content_sha256": "[a-f0-9]{64}"/, '"content_sha256": "' + a.sha + '"');
    if (updated === raw) stop('cannot update handoff.json', [{ file: 'html/handoff.json', field: 'content_sha256', reason: 'could not find the "content_sha256" field to update' }]);
    newHtml = Buffer.from(updated, 'utf8');
    console.log('  handoff.json content_sha256: ' + h.content_sha256 + ' -> ' + a.sha);
  } else console.log('  handoff.json content_sha256 already current');
  const fileSha = V.sha256buf(newHtml);
  let newFreeze;
  try { newFreeze = V.planFreeze(freezeText, { h, mode: a.mode, sha: a.sha, fileSha, fieldStale: a.fieldStale }); }
  catch (e) { stop('cannot plan the FREEZE.md update', [{ file: 'unity/Q18_Unity/Assets/Handoff/FREEZE.md', field: '(structure)', reason: e.message }]); }
  // the planned result must itself pass the strict read-only judgement before anything is written
  const planned = new Map([[HANDOFF_HTML, newHtml], [CANONICAL, Buffer.from(a.canonical, 'utf8')], [HANDOFF_UNITY, newHtml], [FREEZE, Buffer.from(newFreeze, 'utf8')]]);
  const pj = V.judgePlanned({ htmlBuf: newHtml, canonical: a.canonical, freezeText: newFreeze, requireV10 });
  if (pj.length) stop('the planned result would not pass its own dry-run', pj);
  console.log('  planned result passes the read-only judgement: OK');

  console.log('=== 3. Write ===');
  for (const [p, buf] of planned) {
    const old = ORIGINAL.get(p);
    if (old && Buffer.compare(old, buf) === 0) { console.log('  unchanged: ' + path.relative(MONO_ROOT, p)); continue; }
    wrote = true; fs.writeFileSync(p, buf); console.log('  written:   ' + path.relative(MONO_ROOT, p));
  }
  console.log('=== 4. Final assertion ===');
  const finalHtml = V.sha256buf(fs.readFileSync(HANDOFF_HTML)), finalUnity = V.sha256buf(fs.readFileSync(HANDOFF_UNITY));
  if (finalHtml !== finalUnity) throw new Error('final sha256 mismatch between the html and unity copies');
  console.log('  ASSERT: both copies sha256 = ' + finalHtml + ' — PASS');
  console.log('=== DONE ===');
  process.exit(0);
} catch (e) {
  console.error('FAIL: ' + e.message);
  if (accept && wrote) { console.error('A write failed half-way; restoring the files from the bytes read at start (git is not used):'); restoreFromMemory(); }
  process.exit(1);
}
