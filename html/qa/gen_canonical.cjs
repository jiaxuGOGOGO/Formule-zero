'use strict';
/* Regenerate handoff.canonical.json from handoff.json and verify content_sha256.
 * Shares ONE rule set with qa/change_handoff.cjs through qa/handoff_v10.cjs (the v10 group is validated here too).
 * The canonical text is built from handoff.json only; the old canonical file is never read, so a segment that was
 * lost from handoff.json cannot be restored from stale canonical data.
 * Usage: node qa/gen_canonical.cjs                 (writes handoff.canonical.json — as it always did)
 *        node qa/gen_canonical.cjs --check         (writes nothing; non-zero if the file on disk differs)
 *        node qa/gen_canonical.cjs --root=<dir>    (operate on a copy: <dir>/html)
 * Exit 0 = sha matches handoff.json content_sha256 field and the v10 group (if any) is valid; non-0 = otherwise. */
const fs = require('fs');
const path = require('path');
const V = require('./handoff_v10.cjs');

const check = process.argv.includes('--check');
const rootArg = process.argv.find(a => a.startsWith('--root='));
const ROOT = rootArg ? path.join(path.resolve(rootArg.slice(7)), 'html') : path.resolve(__dirname, '..');
const CANON = path.join(ROOT, 'handoff.canonical.json');
const h = JSON.parse(fs.readFileSync(path.join(ROOT, 'handoff.json'), 'utf8'));

const errs = V.validateV10(h);
if (errs.length) {
  for (const l of V.formatErrors(errs)) console.error(l);
  console.error('FAIL: ' + errs.length + ' v10 registry error(s); canonical file not written');
  process.exit(1);
}

const canonical = V.canonicalText(h);
const sha = V.sha256buf(Buffer.from(canonical));
const expected = h.content_sha256;

console.log('v10 registry group: ' + V.presence(h).mode);
console.log('canonical sha256: ' + sha);
console.log('handoff.json content_sha256: ' + expected);

if (check) {
  const disk = fs.existsSync(CANON) ? fs.readFileSync(CANON, 'utf8') : null;
  if (disk !== canonical) { console.log('ASSERT: canonical file on disk differs from computed — FAIL (nothing written)'); process.exit(1); }
} else {
  fs.writeFileSync(CANON, canonical);
}

if (sha === expected) {
  console.log('ASSERT: content_sha256 matches — PASS');
  process.exit(0);
} else {
  console.log('ASSERT: content_sha256 MISMATCH — FAIL');
  process.exit(1);
}
