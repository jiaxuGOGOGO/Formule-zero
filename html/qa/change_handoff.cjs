'use strict';
/* One-command handoff change pipeline (shares its rules with qa/gen_canonical.cjs through qa/handoff_v10.cjs):
 *   1. Compute canonical text + content_sha256 from handoff.json ONLY (never from the canonical file on disk)
 *   2. Validate the v10 registry group (parts_v10 / control_states_v10 / signals_v10: all or none)
 *   3. Default (no flag): read-only. Exit 0 ONLY if the hash matches, the canonical file on disk is current,
 *      the two handoff copies are byte-identical, and FREEZE.md agrees. Anything else exits non-zero.
 *   4. With --accept: write canonical, sync unity copy, update FREEZE.md (file hash + current content hash).
 *      On --accept failure: revert all changed files via git checkout.
 *
 * Usage (run from html/):
 *   node qa/change_handoff.cjs                 # dry-run: compare only, writes nothing
 *   node qa/change_handoff.cjs --accept        # write canonical, sync, update FREEZE
 *   node qa/change_handoff.cjs --require-v10   # v10 acceptance mode: the v10 group must be present (dry-run only compares)
 *   node qa/change_handoff.cjs --root=<dir>    # operate on a copy: <dir>/html and <dir>/unity/... (tests, rehearsals) */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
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

const FILES_TO_REVERT = [HANDOFF_HTML, CANONICAL, HANDOFF_UNITY, FREEZE];
const sha256file = p => V.sha256buf(fs.readFileSync(p));

function fail(msg) {
  console.error('FAIL: ' + msg);
  if (accept) {
    console.error('Rolling back...');
    for (const f of FILES_TO_REVERT) {
      try {
        const rel = path.relative(MONO_ROOT, f).replace(/\\/g, '/');
        execSync(`git checkout HEAD -- "${rel}"`, { cwd: MONO_ROOT, stdio: 'pipe' });
        console.error('  reverted: ' + rel);
      } catch (e) { /* file may not be tracked yet, or the root is not a git checkout (rehearsal copy) */ }
    }
  }
  process.exit(1);
}

try {
  console.log('mode: ' + (accept ? '--accept (write)' : 'dry-run (compare only)') + (requireV10 ? ' + require-v10' : ''));
  console.log('');
  console.log('=== 1. Compute canonical (from handoff.json only) ===');
  const h = JSON.parse(fs.readFileSync(HANDOFF_HTML, 'utf8'));
  const pr = V.presence(h);
  console.log('  v10 registry group: ' + pr.mode + (pr.present.length ? ' (present: ' + pr.present.join(', ') + ')' : ''));

  const freezeText = fs.existsSync(FREEZE) ? fs.readFileSync(FREEZE, 'utf8') : '';
  const marker = V.freezeMarker(freezeText);
  if (marker.declared && pr.mode !== 'v10') {
    fail('FREEZE.md declares the v10 registry as present, but handoff.json has ' + (pr.mode === 'legacy' ? 'none of' : 'only part of') +
      ' parts_v10 / control_states_v10 / signals_v10. The group was dropped or damaged; it will not be restored from the old canonical file.');
  }
  if (requireV10 && pr.mode !== 'v10') {
    fail('v10 acceptance mode needs parts_v10, control_states_v10 and signals_v10 in handoff.json; found: ' + (pr.present.join(', ') || 'none'));
  }

  console.log('=== 1b. Validate v10 registry ===');
  const errs = V.validateV10(h);
  if (errs.length) {
    for (const l of V.formatErrors(errs)) console.error(l);
    fail(errs.length + ' v10 registry error(s)');
  }
  console.log(pr.mode === 'v10' ? '  v10 registry valid (' + h.parts_v10.items.length + ' parts, ' + h.control_states_v10.items.length + ' control states, ' + h.signals_v10.items.length + ' signals)' : '  no v10 group: legacy rules only');

  const canonical = V.canonicalText(h);
  const contentSha = V.sha256buf(Buffer.from(canonical));
  console.log('  computed canonical sha256: ' + contentSha);
  console.log('  handoff content_sha256:    ' + h.content_sha256);

  let mismatch = false;
  if (h.content_sha256 !== contentSha) {
    mismatch = true;
    console.log('  MISMATCH: content_sha256 field does not match computed canonical');
    if (!accept) fail('content_sha256 mismatch (run with --accept to update)');
    console.log('  --accept: updating handoff.json content_sha256');
    const raw = fs.readFileSync(HANDOFF_HTML, 'utf8');
    const updated = raw.replace(/"content_sha256": "[a-f0-9]{64}"/, '"content_sha256": "' + contentSha + '"');
    if (updated === raw) fail('could not find the "content_sha256" field to update');
    fs.writeFileSync(HANDOFF_HTML, updated);
  } else {
    console.log('  content_sha256 matches');
  }

  if (!accept) {
    // Dry-run: every disagreement is a failure, not a warning.
    const problems = [];
    const diskCanonical = fs.existsSync(CANONICAL) ? fs.readFileSync(CANONICAL, 'utf8') : null;
    console.log('');
    console.log('=== 2. Canonical file on disk ===');
    if (diskCanonical === null) problems.push('handoff.canonical.json is missing');
    else if (diskCanonical !== canonical) {
      problems.push('handoff.canonical.json on disk is stale: its sha256 is ' + V.sha256buf(Buffer.from(diskCanonical)) + ', the computed canonical is ' + contentSha);
    } else console.log('  canonical file == computed canonical: OK');
    console.log('');
    console.log('=== 3. Dual-source check ===');
    const htmlSha = sha256file(HANDOFF_HTML);
    const unitySha = fs.existsSync(HANDOFF_UNITY) ? sha256file(HANDOFF_UNITY) : '(missing)';
    console.log('  html  handoff sha256: ' + htmlSha);
    console.log('  unity handoff sha256: ' + unitySha);
    if (htmlSha !== unitySha) problems.push('html/unity handoff out of sync'); else console.log('  html == unity: OK');
    console.log('');
    console.log('=== 4. FREEZE.md ===');
    const m1 = /- handoff\.json sha256: ([a-f0-9]{64})/.exec(freezeText);
    if (!m1) problems.push('FREEZE.md has no "handoff.json sha256" line');
    else if (m1[1] !== htmlSha) problems.push('FREEZE.md handoff.json sha256 ' + m1[1] + ' != actual ' + htmlSha);
    else console.log('  FREEZE handoff.json sha256 == actual: OK');
    const m2 = /^- content_sha256 \(current\): ([a-f0-9]{64})/m.exec(freezeText);
    if (m2) {
      if (m2[1] !== contentSha) problems.push('FREEZE.md content_sha256 (current) ' + m2[1] + ' != computed ' + contentSha);
      else console.log('  FREEZE content_sha256 (current) == computed: OK');
    } else console.log('  FREEZE has no "content_sha256 (current)" line (legacy FREEZE: content hash recorded as "(v5)" only)');
    if (problems.length) {
      console.log('');
      for (const p of problems) console.error('FAIL: ' + p);
      console.log('=== DRY-RUN FAILED (no files written) ===');
      process.exit(1);
    }
    console.log('');
    console.log('=== DRY-RUN COMPLETE (no files written) ===');
    process.exit(0);
  }

  // --accept mode: write everything
  console.log('');
  console.log('=== 2. Write canonical ===');
  fs.writeFileSync(CANONICAL, canonical);
  console.log('  written: ' + CANONICAL);

  console.log('=== 3. Sync html → unity ===');
  fs.copyFileSync(HANDOFF_HTML, HANDOFF_UNITY);
  const shaHtml = sha256file(HANDOFF_HTML);
  const shaUnity = sha256file(HANDOFF_UNITY);
  console.log('  html  sha256: ' + shaHtml);
  console.log('  unity sha256: ' + shaUnity);
  if (shaHtml !== shaUnity) fail('html/unity handoff sha256 mismatch');

  console.log('=== 4. Update FREEZE.md ===');
  let freeze = fs.readFileSync(FREEZE, 'utf8');
  const before = freeze;
  const oldFreezeMatch = freeze.match(/- handoff\.json sha256: ([a-f0-9]{64})/);
  if (!oldFreezeMatch) fail('FREEZE.md has no "handoff.json sha256" line');
  if (oldFreezeMatch[1] !== shaHtml) {
    freeze = freeze.replace(/- handoff\.json sha256: [a-f0-9]{64}/, '- handoff.json sha256: ' + shaHtml);
    console.log('  FREEZE handoff sha: ' + oldFreezeMatch[1] + ' → ' + shaHtml);
  } else console.log('  FREEZE handoff sha unchanged');
  // Current content hash. Legacy FREEZE files (no marker line yet) are left alone so the legacy path stays byte-stable.
  const curRe = /^- content_sha256 \(current\): ([a-f0-9]{64})$/m;
  if (curRe.test(freeze)) {
    const old = curRe.exec(freeze)[1];
    if (old !== contentSha) { freeze = freeze.replace(curRe, '- content_sha256 (current): ' + contentSha); console.log('  FREEZE content_sha256 (current): ' + old + ' → ' + contentSha); }
    else console.log('  FREEZE content_sha256 (current) unchanged');
  } else if (pr.mode === 'v10' || /\(v5\): [a-f0-9]{64}/.test(freeze) && mismatch) {
    // first time the content hash changes: keep the superseded value as history, add the current line
    const v5 = /^- content_sha256 \(v5\): ([a-f0-9]{64})$/m.exec(freeze);
    if (v5 && v5[1] !== contentSha) {
      // The history line stays EXACTLY as written (value and label untouched); the current value is appended after it.
      freeze = freeze.replace(v5[0], v5[0] + '\n- content_sha256 (current): ' + contentSha);
      console.log('  FREEZE content_sha256: the (v5) history line is left untouched, current = ' + contentSha);
    } else if (!v5) fail('FREEZE.md has neither "content_sha256 (current)" nor "content_sha256 (v5)" to update');
  }
  if (pr.mode === 'v10') {
    const line = V.freezeMarkerLine(h);
    if (V.FREEZE_MARKER_RE.test(freeze)) freeze = freeze.replace(V.FREEZE_MARKER_RE, line);
    else if (/^- content_sha256 \(current\): [a-f0-9]{64}$/m.test(freeze)) freeze = freeze.replace(/^(- content_sha256 \(current\): [a-f0-9]{64})$/m, '$1\n' + line);
    else fail('FREEZE.md has no place for the v10 registry marker line');
    console.log('  FREEZE v10 registry marker: ' + line);
  }
  if (freeze !== before) fs.writeFileSync(FREEZE, freeze);

  console.log('=== 5. Final assertion ===');
  const finalHtml = sha256file(HANDOFF_HTML);
  const finalUnity = sha256file(HANDOFF_UNITY);
  if (finalHtml !== finalUnity) fail('final sha256 mismatch');
  console.log('  ASSERT: both copies sha256 = ' + finalHtml + ' — PASS');

  console.log('=== DONE ===');
  process.exit(0);
} catch (e) {
  fail(e.message);
}
