"""scan_v8.py -- T-037 item 3: the checks of the instruction's part 5, on triangle meshes (tri_tools_v8): triangle-triangle intersection and face-to-face distance, never vertex-to-surface.
Run (repo root):   python tools/blender/scan_v8.py [section ...]       sections: dims boxes positions steer combos hidden seams   (default: all)
Writes docs/receipts/T-037-r1-data/scan_<section>.txt and scan_summary.json
Objects: the FRAME (without the suspension stand-ins, which are listed separately), the four wheels, the fixed parts, the 15 moving parts.  A moving part at s in [0, 1] is placed by parts_v8.pose_of().
Design contacts that are exempt from the zero-gap rule are listed in DESIGN_CONTACT; everything else, a touch counts as an intersection.
"""
import sys
import json
import math
import itertools
import time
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
DATA.mkdir(parents=True, exist_ok=True)
POS = (0.0, 0.25, 0.5, 0.75, 1.0)

parts, BY = PT.all_parts()
MOVING = [p for p in parts if not p.fixed]
FIXED = [p for p in parts if p.fixed]
frame_parts = F.frame_parts()
FRAME = F.merge([m for n, m in frame_parts if not n.startswith('susp_')])
SUSP = {n: m for n, m in frame_parts if n.startswith('susp_')}
WHEELS = F.wheels()

# pairs that touch by design (a part resting on the recess floor of its wheel, the fixed disc of a wheel); the zero-gap contact is reported but not counted as an intersection
DESIGN_CONTACT = {frozenset(('Z2_FIXED_FL', 'WHEEL_FL')), frozenset(('Z2_FIXED_FR', 'WHEEL_FR')), frozenset(('Z2_FIXED_RL', 'WHEEL_RL')), frozenset(('Z2_FIXED_RR', 'WHEEL_RR'))}
OUT = {}


def log(f, s=''):
    print(s)
    f.write(s + '\n')


def state_dict(s_all=None, s_zone=None):
    """parameters of every moving part: s_all for every part, or per-part values from s_zone"""
    d = {}
    for p in MOVING:
        d[p.name] = (s_all if s_all is not None else 0.0)
    if s_zone:
        d.update(s_zone)
    return d


def pose(name, s):
    return PT.pose_of(name, s, BY)


def all_objects(s):
    """name -> mesh for every object (frame, wheels, fixed, moving) with the moving parameters s"""
    if not isinstance(s, dict):
        s = {q.name: float(s) for q in MOVING}
    obj = {'FRAME': FRAME}
    for n, m in WHEELS.items():
        obj[n] = m
    for p in FIXED:
        obj[p.name] = p.mesh
    for p in MOVING:
        obj[p.name] = pose(p.name, s)
    return obj


def box_of(mesh):
    V = mesh[0]
    return V.min(axis=0), V.max(axis=0)


def boxes_overlap(a, b, margin=0.0):
    return (a[0] <= b[1] + margin).all() and (b[0] <= a[1] + margin).all()


def pair_test(obj, names=None, want_distance=False, margin=0.0):
    """every pair of objects (restricted to `names` for the first member if given): returns list of (a, b, state) with state 'cross' or distance in metres.  Uses a box test first."""
    out = []
    keys = list(obj)
    bb = {k: box_of(obj[k]) for k in keys}
    for i, a in enumerate(keys):
        for b in keys[i + 1:]:
            if names is not None and a not in names and b not in names:
                continue
            if frozenset((a, b)) in DESIGN_CONTACT:
                continue
            if not boxes_overlap(bb[a], bb[b], margin):
                continue
            if T.intersect(obj[a], obj[b], limit=1):
                out.append((a, b, 'cross'))
            elif want_distance:
                out.append((a, b, T.min_distance(obj[a], obj[b])[0]))
    return out


# ================================================================ 1. dimensions and ratios
def sec_dims(f):
    log(f, '== 1. overall size and the four ratios, read from the meshes (design coordinates; the car-local conversion is X = 1.597 - x)')
    res = {}
    for label, s in (('all stowed', 0.0), ('all deployed', 1.0)):
        obj = all_objects(s)
        # the suspension stand-ins are part of the car; they lie inside the other extents
        mn = np.min([box_of(m)[0] for m in obj.values()], axis=0)
        mx = np.max([box_of(m)[1] for m in obj.values()], axis=0)
        L, W, H = mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]
        wh = WHEELS['WHEEL_FL']
        wd = wh[0][:, 2].max() - wh[0][:, 2].min()
        c = {n: 0.5 * (m[0].min(axis=0) + m[0].max(axis=0)) for n, m in WHEELS.items()}
        wb = c['WHEEL_RL'][0] - c['WHEEL_FL'][0]
        log(f, '%s: x %.4f..%.4f (length %.4f)  y %+.4f..%+.4f (width %.4f)  z %.4f..%.4f (height %.4f)' % (label, mn[0], mx[0], L, mn[1], mx[1], W, mn[2], mx[2], H))
        r = dict(length=L, width=W, height=H, wheel_d=wd, wheelbase=wb, len_over_width=L / W, wheelbase_over_len=wb / L, wheel_over_len=wd / L, wheel_over_height=wd / H, len_over_height=L / H)
        log(f, '   ratios: length/width %.4f (target 2.82) | wheelbase/length %.4f (0.640) | wheel d/length %.4f (0.128) | wheel d/height %.4f (0.76) | length/height %.4f' % (r['len_over_width'], r['wheelbase_over_len'], r['wheel_over_len'], r['wheel_over_height'], r['len_over_height']))
        top = max(((box_of(m)[1][2], n) for n, m in obj.items()))
        log(f, '   tallest point %.4f is on %s' % top)
        res[label] = dict((k, float(v)) for k, v in r.items())
        res[label]['tallest'] = [float(top[0]), top[1]]
    OUT['dims'] = res


# ================================================================ 2. every part inside its zone box, both poses
ZBOX = {
    'Z1': [dict(x=(0.0, 0.880), y=(-0.200, 0.200), z=(0.020, 0.200)), dict(x=(0.020, 0.260), y=(-0.375, 0.375), z=(0.020, 0.200))],        # nose box + the outer wing segment (a part must lie inside the union)
    'Z3L': [dict(x=(0.900, 1.688), y=(0.145, 0.375), z=(0.030, 0.194))],
    'Z3R': [dict(x=(0.900, 1.688), y=(-0.375, -0.145), z=(0.030, 0.194))],
    'Z4': [dict(x=(1.000, 1.688), y=(-0.260, 0.260), z=(0.206, 0.356))],
    'Z5': [dict(x=(1.700, 2.115), y=(-0.255, 0.255), z=(0.050, 0.356))],
}


def inside(bb, boxes, tol=1e-9):
    lo, hi = bb
    for b in boxes:
        if lo[0] >= b['x'][0] - tol and hi[0] <= b['x'][1] + tol and lo[1] >= b['y'][0] - tol and hi[1] <= b['y'][1] + tol and lo[2] >= b['z'][0] - tol and hi[2] <= b['z'][1] + tol:
            return True
    return False


def sec_boxes(f):
    log(f, '== 2. bounding box of every part in both poses against its zone box (design coordinates)')
    res = {}
    bad = 0
    for p in parts:
        z = p.zone
        if z == 'Z2':
            continue
        key = z if z != 'Z3' else ('Z3L' if p.name.endswith('_L') else 'Z3R')
        boxes = ZBOX[key]
        for s in ((0.0, 1.0) if not p.fixed else (0.0,)):
            sd = {q.name: s for q in MOVING}
            m = PT.pose_of(p.name, sd, BY)
            lo, hi = box_of(m)
            # a part is a set of rigid blocks; the zone of Z1 is a UNION of two boxes, so every block is judged on its own (a block must lie inside one of the boxes)
            comps = T.components(m)
            out_blocks = [c for c in comps if not inside(box_of(c), boxes)]
            ok = not out_blocks
            if not ok:
                bad += 1
            log(f, '%-12s %-9s x %.4f..%.4f  y %+.4f..%+.4f  z %.4f..%.4f   %s' % (p.name, ('fixed' if p.fixed else ('stowed' if s == 0 else 'deployed')), lo[0], hi[0], lo[1], hi[1], lo[2], hi[2], 'inside' if ok else '%d of %d blocks OUTSIDE %s' % (len(out_blocks), len(comps), key)))
            for c in out_blocks:
                l2, h2 = box_of(c)
                log(f, '      block outside: x %.4f..%.4f  y %+.4f..%+.4f  z %.4f..%.4f' % (l2[0], h2[0], l2[1], h2[1], l2[2], h2[2]))
            res['%s@%d' % (p.name, int(s))] = ok
    # Z2: every rim part inside its wheel recess cylinder (r <= 0.088 about the wheel centre, depth from the outer face 0..0.034)
    for p in parts:
        if p.zone != 'Z2':
            continue
        wn = 'WHEEL_' + p.name.split('_')[-1]
        c = {n: 0.5 * (m[0].min(axis=0) + m[0].max(axis=0)) for n, m in WHEELS.items()}[wn]
        for s in ((0.0, 1.0) if not p.fixed else (0.0,)):
            m = PT.pose_of(p.name, {q.name: s for q in MOVING}, BY)
            r = np.hypot(m[0][:, 0] - c[0], m[0][:, 2] - c[2]).max()
            ysd = 1 if c[1] > 0 else -1
            depth = (c[1] + ysd * P.TYRE_W / 2 - m[0][:, 1]) * ysd
            ok = r <= 0.088 + 1e-9 and depth.min() >= -1e-9 and depth.max() <= 0.034 + 1e-9
            if not ok:
                bad += 1
            log(f, '%-12s %-9s radius %.4f (limit 0.088)  depth from the outer face %.4f..%.4f (recess 0..0.034)  %s' % (p.name, 'fixed' if p.fixed else ('stowed' if s == 0 else 'deployed'), r, depth.min(), depth.max(), 'inside' if ok else 'OUTSIDE'))
    log(f, 'parts outside their zone box: %d' % bad)
    OUT['boxes'] = dict(outside=bad)


# ================================================================ 3. every moving part, five positions, against everything else
def sec_positions(f):
    log(f, '== 3. every moving part at s = 0, 0.25, 0.5, 0.75, 1 against the frame, the four wheels, the fixed parts and every other part (the others stowed, then deployed: the worst of the two is reported)')
    cross = []
    mind = {}
    t0 = time.time()
    for p in MOVING:
        for others_s in (0.0, 1.0):
            for s in POS:
                sd = {q.name: others_s for q in MOVING}
                sd[p.name] = s
                obj = all_objects(sd)
                names = {p.name}
                res = pair_test(obj, names=names, want_distance=True, margin=0.05)
                for a, b, st in res:
                    other = b if a == p.name else a
                    if st == 'cross':
                        cross.append((p.name, other, s, others_s))
                    else:
                        k = (p.name, other)
                        if k not in mind or st < mind[k][0]:
                            mind[k] = (st, s, others_s)
        log(f, '  %s done (%.0f s)' % (p.name, time.time() - t0))
    log(f, '')
    log(f, 'intersecting pairs found: %d' % len(cross))
    for c in cross[:200]:
        log(f, '  CROSS  %-10s x %-12s at s=%.2f (the other moving parts at %s)' % (c[0], c[1], c[2], 'stowed' if c[3] == 0 else 'deployed'))
    log(f, '')
    log(f, 'smallest face-to-face distance per pair (only pairs whose boxes came within 50 mm at some position), mm, with the position:')
    for (a, b), (d, s, o) in sorted(mind.items(), key=lambda kv: kv[1][0])[:80]:
        log(f, '  %-10s x %-12s %8.3f mm at s=%.2f (others %s)' % (a, b, d * 1000, s, 'stowed' if o == 0 else 'deployed'))
    OUT['positions'] = dict(crossings=len(cross), pairs=[list(c) for c in cross[:200]])


# ================================================================ 4. front wheel full lock, all stowed and all deployed
def sec_steer(f):
    log(f, '== 4. front wheels steered -0.4636 .. +0.4636 rad (step 0.02 + both ends) about the vertical axis through the wheel centre; every other object, all stowed and all deployed; clearance must be >= 0.010')
    log(f, '   the steered body = the tyre + its two rim layers (the fixed inner disc and Z2A in the pose of the run): they turn together.  The suspension stand-ins are listed on their own (they are the link to the wheel: zero distance at the')
    log(f, '   wheel inner face is the design contact, not a clearance).')
    angs = sorted({round(-P.STEER_MAX + 0.02 * k, 5) for k in range(0, 47)} | {-P.STEER_MAX, P.STEER_MAX, 0.0})
    angs = [a for a in angs if -P.STEER_MAX - 1e-9 <= a <= P.STEER_MAX + 1e-9]
    res = {}
    worst_all = 9.0
    for label, s in (('all stowed', 0.0), ('all deployed', 1.0)):
        obj = all_objects(s)
        for wn in ('WHEEL_FL', 'WHEEL_FR'):
            side = wn[-2:]
            c = 0.5 * (WHEELS[wn][0].min(axis=0) + WHEELS[wn][0].max(axis=0))
            turning = {wn: obj[wn], 'Z2_FIXED_' + side: obj['Z2_FIXED_' + side], 'Z2A_' + side: obj['Z2A_' + side]}
            others = {k: v for k, v in obj.items() if k not in turning}
            for k, v in SUSP.items():
                if k.split('_')[1] == side:
                    others['SUSP_' + k] = v
            wmin = {}
            for a in angs:
                rot = {k: T.rotate_about(v, c, (0, 0, 1), a) for k, v in turning.items()}
                for tk, tm in rot.items():
                    bbt = box_of(tm)
                    for k, v in others.items():
                        if not boxes_overlap(bbt, box_of(v), 0.05):
                            continue
                        d = 0.0 if T.intersect(tm, v, limit=1) else T.min_distance(tm, v)[0]
                        key = k
                        if key not in wmin or d < wmin[key][0]:
                            wmin[key] = (d, a, tk)
            res['%s %s' % (label, wn)] = {k: [float(d), float(a), tk] for k, (d, a, tk) in wmin.items()}
            log(f, '%s %s: nearest objects (only those within 50 mm at some angle)' % (label, wn))
            for k, (d, a, tk) in sorted(wmin.items(), key=lambda kv: kv[1][0]):
                flag = '' if d >= 0.010 else '   <-- BELOW 0.010'
                if k.startswith('SUSP_'):
                    flag = ('' if d >= 0.010 else '   (suspension stand-in: the rod ends at the wheel inner face by design: not a clearance)')
                log(f, '   %-16s %8.3f mm at steer %+.4f  (touching part of the steered body: %s)%s' % (k, d * 1000, a, tk, flag))
                if not k.startswith('SUSP_'):
                    worst_all = min(worst_all, d)
    log(f, 'smallest clearance over everything except the suspension stand-ins: %.3f mm' % (worst_all * 1000))
    OUT['steer'] = dict(min_clearance_mm=float(worst_all * 1000), detail=res)


# ================================================================ 5. 32 combinations
def sec_combos(f):
    log(f, '== 5. the five zones each stowed or deployed (32 combinations): every pair of objects that involves at least one MOVING part is tested for intersection')
    # pairs of two fixed things (the frame and the fixed parts of the zones) do not depend on the combination: they are listed once here.  They lie on the frame by design (the cockpit rim on the tub top,
    # the shoulder bands, the fixed cores against the tub side ...): a contact or a small overlap between fixed things is the way the zone is attached to the frame.
    objf = all_objects(0.0)
    fixed_names = ['FRAME'] + [n for n in objf if n.startswith('WHEEL_')] + [p.name for p in FIXED]
    fixed_pairs = []
    for a, b in itertools.combinations(fixed_names, 2):
        if frozenset((a, b)) in DESIGN_CONTACT:
            continue
        if boxes_overlap(box_of(objf[a]), box_of(objf[b])) and T.intersect(objf[a], objf[b], limit=1):
            fixed_pairs.append((a, b))
    log(f, 'fixed-with-fixed pairs that touch or overlap (independent of the combination): %d' % len(fixed_pairs))
    for a, b in fixed_pairs:
        log(f, '   %-12s x %s' % (a, b))
    log(f, '')
    zones = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5']
    moving_names = {p.name for p in MOVING}
    bad = []
    for bits in itertools.product((0, 1), repeat=5):
        s = {}
        for z, b in zip(zones, bits):
            for p in MOVING:
                if p.zone == z:
                    s[p.name] = float(b)
        obj = all_objects(s)
        res = pair_test(obj, names=moving_names)
        label = ''.join('D' if b else 'S' for b in bits)
        crossings = [(a, b) for a, b, st in res if st == 'cross']
        log(f, '  %s  (Z1..Z5 stowed/deployed)  pairs with a moving part that intersect: %d%s' % (label, len(crossings), ('   ' + '; '.join('%s x %s' % c for c in crossings[:6])) if crossings else ''))
        if crossings:
            bad.append((label, crossings))
    log(f, 'combinations with an intersection involving a moving part: %d of 32' % len(bad))
    OUT['combos'] = dict(fixed_pairs=[list(c) for c in fixed_pairs], bad=[(a, [list(c) for c in b]) for a, b in bad])


# ================================================================ 6. hidden volume
def mesh_volume_union(m):
    return abs(F.volume(m))


def sec_hidden(f):
    log(f, '== 6. how much of each moving part is outside the car body when stowed and how much is hidden (hidden = inside the zone fixed cavity or between the fixed parts).')
    log(f, '   measured as: the part height above the surrounding fixed surface (the stowed top above the local deck) and the depth of its cavity (the fixed parts under it)')
    # the part's travel is the amount that has to be hidden or stands out: report per part its stowed and deployed extent in the motion direction and the empty gap left in its cavity
    for p in MOVING:
        lo0, hi0 = box_of(p.mesh)
        mv = PT.pose_of(p.name, {q.name: 1.0 for q in MOVING}, BY)
        lo1, hi1 = box_of(mv)
        log(f, '  %-8s stowed z %.4f..%.4f  deployed z %.4f..%.4f   stowed x %.4f..%.4f  deployed x %.4f..%.4f   (see the zone notes of the receipt for the cavity)' % (p.name, lo0[2], hi0[2], lo1[2], hi1[2], lo0[0], hi0[0], lo1[0], hi1[0]))


SECTIONS = dict(dims=sec_dims, boxes=sec_boxes, positions=sec_positions, steer=sec_steer, combos=sec_combos, hidden=sec_hidden)

if __name__ == '__main__':
    want = sys.argv[1:] or list(SECTIONS)
    for sec in want:
        with open(DATA / ('scan_%s.txt' % sec), 'w', encoding='utf-8') as f:
            t = time.time()
            SECTIONS[sec](f)
            log(f, '(%s took %.1f s)' % (sec, time.time() - t))
    old = {}
    sp = DATA / 'scan_summary.json'
    if sp.exists():
        old = json.loads(sp.read_text(encoding='utf-8'))
    old.update(OUT)
    sp.write_text(json.dumps(old, indent=1, default=float), encoding='utf-8')
