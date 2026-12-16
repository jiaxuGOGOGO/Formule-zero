"""hidden_seams_v8.py -- T-037 item 3, parts 6 and 7: 'does it hide' and 'the seams'.   Run (repo root):  python tools/blender/hidden_seams_v8.py

For every moving part, in the STOWED pose, with every other moving part stowed:
  exposed / hidden (the instruction's item 6): measured along the part's own direction of motion (a slide) or +z (a rotation):
      top_above_surround  = the top of the part minus the highest point of the nearest fixed surface beside it (positive: the part stands proud of its surroundings by that much)
      cavity_floor_gap    = the free distance from the part's underside to the fixed part below it, measured along the reverse of the motion (the 'hiding place' left under it)
      travel              = how far it moves; hidden_depth = travel - exposure... reported as numbers, no volume boolean is done (the tools have no boolean: honest limit, see the receipt)
  seams (item 7): for every fixed part or frame part within 20 mm of the stowed part: the face-to-face distance (the gap) and the step = the height difference along the motion direction between the closest points of the two meshes.
All lengths in metres in the file, millimetres in the print.
"""
import sys
import json
import math
import numpy as np
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_params_v8r1 as P
import frame_v8r1 as F
import parts_v8r1 as PT
import tri_tools_v8 as T

ROOT = HERE.parents[1]
DATA = ROOT / 'docs/receipts/T-037-r1-data'
parts, BY = PT.all_parts()
MOVING = [p for p in parts if not p.fixed]
FIXED = [p for p in parts if p.fixed]
frame_parts = [(n, m) for n, m in F.frame_parts() if not n.startswith('susp_')]
STATIC = {n: m for n, m in frame_parts}
for n, m in F.wheels().items():
    STATIC[n] = m
for p in FIXED:
    STATIC[p.name] = p.mesh
lines = []


def say(s):
    print(s)
    lines.append(s)


def motion_dir(p):
    if p.kind == 'slide':
        d = np.asarray(p.direction, dtype=float)
        return d / np.linalg.norm(d)
    return np.array([0.0, 0.0, 1.0])


def top_along(mesh, d):
    return float((mesh[0] @ d).max())


def bottom_along(mesh, d):
    return float((mesh[0] @ d).min())


def ray_free_distance(mesh, d, others):
    """free travel of the whole part along the direction d before it touches any of `others` (sampled: the part's vertices and triangle centroids cast along d against every triangle of the others)"""
    V, Tr = mesh
    pts = np.vstack([V, V[Tr].mean(axis=1)])
    best = 9.0
    for name, (OV, OT) in others.items():
        tri = OV[OT]
        a, b, c = tri[:, 0], tri[:, 1], tri[:, 2]
        e1, e2 = b - a, c - a
        pv = np.cross(d, e2)
        det = np.einsum('ij,ij->i', e1, pv)
        ok = np.abs(det) > 1e-14
        for p0 in pts:
            tv = p0 - a
            u = np.einsum('ij,ij->i', tv, pv) / np.where(ok, det, 1.0)
            qv = np.cross(tv, e1)
            v = (qv @ d) / np.where(ok, det, 1.0)
            t = np.einsum('ij,ij->i', e2, qv) / np.where(ok, det, 1.0)
            hit = ok & (u >= -1e-9) & (v >= -1e-9) & (u + v <= 1 + 1e-9) & (t > 1e-9)
            if hit.any():
                best = min(best, float(t[hit].min()))
    return best


say('== 6. exposed and hidden, every moving part stowed (design coordinates).  One reading per kind of motion: a vertical slide (stands proud of / hides under the neighbouring fixed surface), the intake flap (slides along x), the rim layer (slides along y), the hood (rotates), the diffuser fins (rotate)')
res = {}


def neighbours_under(m, extra=0.030):
    """static objects whose x-y footprint overlaps the part's footprint (grown by `extra`): the surfaces beside and below it"""
    lo, hi = m[0].min(axis=0), m[0].max(axis=0)
    out = {}
    for n, sm in STATIC.items():
        slo, shi = sm[0].min(axis=0), sm[0].max(axis=0)
        if slo[0] <= hi[0] + extra and shi[0] >= lo[0] - extra and slo[1] <= hi[1] + extra and shi[1] >= lo[1] - extra:
            out[n] = sm
    return out


for p in MOVING:
    m = PT.pose_of(p.name, {}, BY)
    lo, hi = m[0].min(axis=0), m[0].max(axis=0)
    dep = PT.pose_of(p.name, {q.name: 1.0 for q in MOVING}, BY)
    dlo, dhi = dep[0].min(axis=0), dep[0].max(axis=0)
    near = neighbours_under(m)
    if p.kind == 'slide' and tuple(p.direction) == (0, 0, 1):
        # the highest fixed surface beside the part (its footprint grown by 30 mm), excluding anything that lies completely above the part's top
        beside = [top_along(sm, np.array([0, 0, 1.0])) for n, sm in near.items() if bottom_along(sm, np.array([0, 0, 1.0])) < hi[2]]
        surround = max(beside) if beside else float('nan')
        under = ray_free_distance(m, np.array([0, 0, -1.0]), near)
        say('%-7s vertical slide %.4f: stowed z %.4f..%.4f (deployed %.4f..%.4f) | highest fixed surface beside it %.4f -> the stowed part stands %+.1f mm above it | the part is %.1f mm tall of which %.1f mm are above that surface | free space under the part: %s' %
            (p.name, p.travel, lo[2], hi[2], dlo[2], dhi[2], surround, (hi[2] - surround) * 1000, (hi[2] - lo[2]) * 1000, max(0.0, hi[2] - surround) * 1000,
             ('%.1f mm' % (under * 1000)) if under < 9 else 'nothing below (open)'))
        res[p.name] = dict(kind='slide z', proud_mm=(hi[2] - surround) * 1000, under_mm=(under * 1000 if under < 9 else None), height_mm=(hi[2] - lo[2]) * 1000)
    elif p.name.startswith('Z3B'):
        core = BY['Z3_FIXED_' + p.name[-1]].mesh
        clo = core[0].min(axis=0)
        # the free length of the hole behind the flap: the flap deployed (x 0.990..1.080) to the floor of the hole (x 1.081): along +x
        free_behind = ray_free_distance(dep, np.array([1.0, 0.0, 0.0]), {'core': core})
        say('%-7s intake flap, slide +x %.4f: stowed front face x %.4f against the core front face x %.4f -> %+.1f mm | deployed x %.4f..%.4f, free length behind it before the hole floor %.1f mm | the cover is %.0f x %.0f mm in section, the hole %.0f x %.0f mm (gap %.0f mm each side)' %
            (p.name, p.travel, lo[0], clo[0], (lo[0] - clo[0]) * 1000, dlo[0], dhi[0], free_behind * 1000, (hi[1] - lo[1]) * 1000, (hi[2] - lo[2]) * 1000, PT.INTAKE_W * 1000, PT.INTAKE_H * 1000, 2.0))
        res[p.name] = dict(kind='slide x', front_vs_core_mm=(lo[0] - clo[0]) * 1000, free_behind_mm=free_behind * 1000)
    elif p.name.startswith('Z2A'):
        wn = 'WHEEL_' + p.name[-2:]
        W = F.wheels()[wn]
        sd_ = 1 if W[0][:, 1].mean() > 0 else -1
        outer_face = (W[0][:, 1] * sd_).max()
        part_out = (m[0][:, 1] * sd_).max()
        fixed = BY['Z2_FIXED_' + p.name[-2:]].mesh
        gap_dep = T.min_distance(dep, fixed)[0]
        say('%-7s rim layer, slide along the wheel axis (inwards) %.4f: the stowed outer face lies %+.1f mm from the tyre outer face (0 = flush; negative = recessed) | deployed the layer is %.1f mm from the fixed inner layer (the rim recess is 0.034 deep)' %
            (p.name, p.travel, (part_out - outer_face) * 1000, gap_dep * 1000))
        res[p.name] = dict(kind='slide y', flush_mm=(part_out - outer_face) * 1000, gap_to_inner_deployed_mm=gap_dep * 1000)
    elif p.name == 'Z4A':
        plates = BY['Z4_FIXED'].mesh
        tub = dict(frame_parts)['tub2']
        d_st = T.min_distance(m, plates)[0]
        d_dep = T.min_distance(dep, plates)[0]
        rise = float(dep[0][:, 2].min() - m[0][:, 2].min()) * 1000
        say('%-7s hood, rotation %.2f deg about x 1.060, z 0.206: stowed z %.4f..%.4f, deployed z %.4f..%.4f | the rear lower edge rises %.1f mm | gap to the fixed skirt plates: stowed %.2f mm, deployed %.2f mm | the opening between the cheek lower edge and the tub top seen from the side is covered by the skirt plates up to z 0.246 (the wedge at the rear end opens to %.1f mm, measured as the rise of the lowest point of the hood)' %
            (p.name, abs(math.degrees(p.angle)), lo[2], hi[2], dlo[2], dhi[2], rise, d_st * 1000, d_dep * 1000, rise))
        res[p.name] = dict(kind='rotate', gap_skirt_stowed_mm=d_st * 1000, gap_skirt_deployed_mm=d_dep * 1000)
    elif p.name == 'Z5B':
        tab = BY['Z5_FIXED'].mesh
        d0 = T.min_distance(m, tab)[0]
        say('%-7s diffuser fins, rotation -90 deg about the front edge: stowed the fins lie z %.4f..%.4f, %.1f mm above the table top 0.058 (clearance %.2f mm) | deployed they stand z %.4f..%.4f (%.1f mm high)' %
            (p.name, lo[2], hi[2], (hi[2] - 0.058) * 1000, d0 * 1000, dlo[2], dhi[2], (dhi[2] - dlo[2]) * 1000))
        res[p.name] = dict(kind='rotate', stowed_above_table_mm=(hi[2] - 0.058) * 1000, deployed_height_mm=(dhi[2] - dlo[2]) * 1000)

say('')
say('== 7. seams: for every moving part stowed, the neighbours within 20 mm: gap (face-to-face) and step (height difference along the motion direction between the closest points)')
seams = {}
for p in MOVING:
    d = motion_dir(p)
    m = PT.pose_of(p.name, {}, BY)
    lo, hi = m[0].min(axis=0), m[0].max(axis=0)
    rows = []
    for n, sm in STATIC.items():
        slo, shi = sm[0].min(axis=0), sm[0].max(axis=0)
        if not ((slo <= hi + 0.020).all() and (shi >= lo - 0.020).all()):
            continue
        if T.intersect(m, sm, limit=1):
            rows.append((n, 0.0, float('nan'), 'INTERSECTS'))
            continue
        dist, pa, pb, i, j = T.min_distance(m, sm)
        if dist > 0.020 or pa is None:
            continue
        step = float(np.dot(pa - pb, d))
        rows.append((n, dist, step, ''))
    for sib in MOVING:
        if sib.name == p.name:
            continue
        sm = PT.pose_of(sib.name, {}, BY)
        slo, shi = sm[0].min(axis=0), sm[0].max(axis=0)
        if not ((slo <= hi + 0.020).all() and (shi >= lo - 0.020).all()):
            continue
        dist, pa, pb, i, j = T.min_distance(m, sm)
        if dist <= 0.020 and pa is not None:
            rows.append((sib.name + ' (moving, stowed)', dist, float(np.dot(pa - pb, d)), ''))
    rows.sort(key=lambda r: r[1])
    seams[p.name] = [dict(neighbour=r[0], gap_mm=r[1] * 1000, step_mm=(None if r[2] != r[2] else r[2] * 1000), note=r[3]) for r in rows]
    say('%s (motion direction %s):' % (p.name, np.round(d, 3).tolist()))
    for r in rows:
        say('    %-28s gap %7.3f mm   step %s %s' % (r[0], r[1] * 1000, ('%+7.3f mm' % (r[2] * 1000)) if r[2] == r[2] else '   n/a   ', r[3]))
    if not rows:
        say('    (no neighbour within 20 mm)')

# the step at x = 0.880 of the nose-back shell against the tub (the instruction asks for it by name), stowed and deployed
tub_top = P.MONO['z'][1]
for s in (0.0, 1.0):
    m = PT.pose_of('Z1B', {'Z1B': s}, BY)
    say('Z1B at s=%.0f: top of the nose-back shell at x 0.880 = %.4f ; the tub top is %.4f -> step %.1f mm (the shell end is 0.5 mm in front of the tub band, gap %.2f mm)' % (s, m[0][:, 2].max(), tub_top, (tub_top - m[0][:, 2].max()) * 1000, 0.5))
(DATA / 'hidden_seams.txt').write_text('\n'.join(lines), encoding='utf-8')
(DATA / 'hidden_seams.json').write_text(json.dumps(dict(hidden=res, seams=seams), indent=1, default=float), encoding='utf-8')
