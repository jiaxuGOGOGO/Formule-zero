'use strict';
/* One-command handoff change pipeline:
 *   1. Regenerate handoff.canonical.json (in memory) from handoff.json
 *   2. Compare computed content_sha256 with handoff.json field
 *   3. Default (no flag): only compare, non-zero exit on mismatch
 *   4. With --accept: write canonical, sync unity copy, update FREEZE.md
 *   On --accept failure: revert all changed files via git checkout
 *
 * Usage:
 *   node qa/change_handoff.cjs            # dry-run: compare only
 *   node qa/change_handoff.cjs --accept   # write canonical, sync, update FREEZE */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const accept = process.argv.includes('--accept');

const HTML_ROOT = path.resolve(__dirname, '..');
const MONO_ROOT = path.resolve(HTML_ROOT, '..');
const HANDOFF_HTML = path.join(HTML_ROOT, 'handoff.json');
const CANONICAL = path.join(HTML_ROOT, 'handoff.canonical.json');
const HANDOFF_UNITY = path.join(MONO_ROOT, 'unity', 'Q18_Unity', 'Assets', 'Handoff', 'handoff.json');
const FREEZE = path.join(MONO_ROOT, 'unity', 'Q18_Unity', 'Assets', 'Handoff', 'FREEZE.md');

const FILES_TO_REVERT = [HANDOFF_HTML, CANONICAL, HANDOFF_UNITY, FREEZE];

function sha256buf(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}
function sha256file(p) {
  return sha256buf(fs.readFileSync(p));
}

function sortKeys(obj) {
  if (Array.isArray(obj)) return obj.map(sortKeys);
  if (obj && typeof obj === 'object') {
    const sorted = {};
    for (const k of Object.keys(obj).sort()) sorted[k] = sortKeys(obj[k]);
    return sorted;
  }
  return obj;
}

function fail(msg) {
  console.error('FAIL: ' + msg);
  if (accept) {
    console.error('Rolling back...');
    for (const f of FILES_TO_REVERT) {
      try {
        const rel = path.relative(MONO_ROOT, f).replace(/\\/g, '/');
        execSync(`git checkout HEAD -- "${rel}"`, { cwd: MONO_ROOT, stdio: 'pipe' });
        console.error('  reverted: ' + rel);
      } catch (e) { /* file may not be tracked yet */ }
    }
  }
  process.exit(1);
}

try {
  console.log('mode: ' + (accept ? '--accept (write)' : 'dry-run (compare only)'));
  console.log('');

  console.log('=== 1. Compute canonical ===');
  const h = JSON.parse(fs.readFileSync(HANDOFF_HTML, 'utf8'));

  const base = {
    algo_params: h.simHash_coverage ? {
      chain_seed: 'previous_hash',
      extra_fields: ['pedal_chars', 'passes', 'lap'],
      fields_per_car: ['x', 'y', 'th', 'delta', 'v', 's', 'lat', 'out', 'en.E'],
      quantisation: '1e10',
      tick_mixed: true
    } : {},
    golden: [
      { final: true, name: 'page-golden', ticks: [600, 1200, 1800, 2400, 3000, 3600] },
      { format: 'jsonl', lines: 9, name: 'r13-feel.inputs' },
      { format: 'json', name: 'r13-feel.hashes', ticks: [600, 1200, 1800, 2400, 3000, 3600] }
    ],
    hash_algo: 'fnv1a_32',
    metres_per_unit: '10.2/3.6',
    sample_interval: 600,
    schema_version: '1.0.0',
    tick0: 0,
    tick_rate_hz: 120
  };

  const partsContract = h.parts.map(p => {
    const o = { name: p.name, driver: p.driver };
    if (p.pivot) o.pivot = p.pivot;
    o.pivot_measured = p.pivot_measured || null;
    o.max_actual_rad = p.max_actual_rad != null ? p.max_actual_rad : null;
    if (p.axis) o.axis = p.axis;
    if (p.range_rad) o.range_rad = p.range_rad;
    if (p.range_emissive) o.range_emissive = p.range_emissive;
    if (p.range_color) o.range_color = p.range_color;
    if (p.range_state) o.range_state = p.range_state;
    if (p.pivot_space) o.pivot_space = p.pivot_space;
    if (p.axis_space) o.axis_space = p.axis_space;
    if (p.positive_direction) o.positive_direction = p.positive_direction;
    return o;
  });
  base.arc_parts = partsContract;

  // Add render_pipeline from world section
  if (h.world && h.world.render_pipeline) {
    base.render_pipeline = h.world.render_pipeline;
  }

  // Add geometry_truth from car_body section
  if (h.car_body && h.car_body.geometry_truth) {
    base.geometry_truth = h.car_body.geometry_truth;
  }

  // Add track_geometry from car_body section
  if (h.car_body && h.car_body.track_geometry) {
    base.track_geometry = h.car_body.track_geometry;
  }

  const canonical = JSON.stringify(sortKeys(base)) + '\n';
  const contentSha = sha256buf(Buffer.from(canonical));
  console.log('  computed canonical sha256: ' + contentSha);
  console.log('  handoff content_sha256:    ' + h.content_sha256);

  if (h.content_sha256 !== contentSha) {
    console.log('  MISMATCH: content_sha256 field does not match computed canonical');
    if (!accept) {
      fail('content_sha256 mismatch (run with --accept to update)');
    }
    console.log('  --accept: updating handoff.json content_sha256');
    const raw = fs.readFileSync(HANDOFF_HTML, 'utf8');
    const updated = raw.replace(
      /"content_sha256": "[a-f0-9]{64}"/,
      '"content_sha256": "' + contentSha + '"'
    );
    fs.writeFileSync(HANDOFF_HTML, updated);
  } else {
    console.log('  content_sha256 matches');
  }

  if (!accept) {
    // Dry-run: also check canonical file on disk matches
    const diskCanonical = fs.existsSync(CANONICAL) ? fs.readFileSync(CANONICAL, 'utf8') : '';
    const diskSha = sha256buf(Buffer.from(diskCanonical));
    if (diskSha !== contentSha) {
      console.log('  WARNING: canonical file on disk sha256 = ' + diskSha + ' (stale)');
    }
    // Check unity copy matches html
    const htmlSha = sha256file(HANDOFF_HTML);
    const unitySha = fs.existsSync(HANDOFF_UNITY) ? sha256file(HANDOFF_UNITY) : '(missing)';
    console.log('');
    console.log('=== 2. Dual-source check ===');
    console.log('  html  handoff sha256: ' + htmlSha);
    console.log('  unity handoff sha256: ' + unitySha);
    if (htmlSha !== unitySha) {
      console.log('  WARNING: html/unity handoff out of sync');
    } else {
      console.log('  html == unity: OK');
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
  const oldFreezeMatch = freeze.match(/- handoff\.json sha256: ([a-f0-9]{64})/);
  if (oldFreezeMatch && oldFreezeMatch[1] !== shaHtml) {
    freeze = freeze.replace(
      /- handoff\.json sha256: [a-f0-9]{64}/,
      '- handoff.json sha256: ' + shaHtml
    );
    fs.writeFileSync(FREEZE, freeze);
    console.log('  FREEZE handoff sha: ' + oldFreezeMatch[1] + ' → ' + shaHtml);
  } else {
    console.log('  FREEZE handoff sha unchanged');
  }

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
