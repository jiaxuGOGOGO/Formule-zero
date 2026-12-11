'use strict';
/* Regenerate handoff.canonical.json from handoff.json and verify content_sha256.
 * Usage: node qa/gen_canonical.cjs
 * Exit 0 = sha matches handoff.json content_sha256 field; non-0 = mismatch. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const h = JSON.parse(fs.readFileSync(path.join(ROOT, 'handoff.json'), 'utf8'));
const old = JSON.parse(fs.readFileSync(path.join(ROOT, 'handoff.canonical.json'), 'utf8'));

function sortKeys(obj) {
  if (Array.isArray(obj)) return obj.map(sortKeys);
  if (obj && typeof obj === 'object') {
    const sorted = {};
    for (const k of Object.keys(obj).sort()) sorted[k] = sortKeys(obj[k]);
    return sorted;
  }
  return obj;
}

// Extract ARC parts contract fields (including pivot_measured and max_actual_rad)
const partsContract = h.parts.map(p => {
  const o = { name: p.name, driver: p.driver };
  if (p.pivot) o.pivot = p.pivot;
  // pivot_measured: include even if null (explicit absence is contractual)
  o.pivot_measured = p.pivot_measured || null;
  // max_actual_rad: include even if absent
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

// Add render_pipeline from world section
if (h.world && h.world.render_pipeline) {
  old.render_pipeline = h.world.render_pipeline;
}

// Add geometry_truth from car_body section
if (h.car_body && h.car_body.geometry_truth) {
  old.geometry_truth = h.car_body.geometry_truth;
}

// Add track_geometry from car_body section
if (h.car_body && h.car_body.track_geometry) {
  old.track_geometry = h.car_body.track_geometry;
}

// Rebuild canonical: keep existing simHash protocol fields, add/update arc_parts
old.arc_parts = partsContract;
const canonical = JSON.stringify(sortKeys(old)) + '\n';
fs.writeFileSync(path.join(ROOT, 'handoff.canonical.json'), canonical);

const sha = crypto.createHash('sha256').update(canonical).digest('hex');
const expected = h.content_sha256;

console.log('canonical sha256: ' + sha);
console.log('handoff.json content_sha256: ' + expected);

if (sha === expected) {
  console.log('ASSERT: content_sha256 matches — PASS');
  process.exit(0);
} else {
  console.log('ASSERT: content_sha256 MISMATCH — FAIL');
  process.exit(1);
}
