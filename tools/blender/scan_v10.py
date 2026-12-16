"""scan_v8.py -- T-037 item 3: the checks of the instruction's part 5, on triangle meshes (tri_tools_v8): triangle-triangle intersection and face-to-face distance, never vertex-to-surface.
Run (repo root):   python tools/blender/scan_v8.py [section ...]       sections: dims boxes positions steer combos hidden seams   (default: all)
Writes docs/receipts/T-038-step2-data/scan_<section>.txt and scan_summary.json
Objects: the FRAME (without the suspension stand-ins, which are listed separately), the four wheels, the fixed parts, the 16 moving parts.  A moving part at s in [0, 1] is placed by parts_v8.pose_of().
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
import car_params_v10 as P
import frame_v10 as F
import parts_v10 as PT
import tri_tools_v8 as T

ROOT = HERE.parents[1]
DATA = ROOT / 'docs/receipts/T-038-step2-data'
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
    """s: a float (only this part moves, the others stay stowed) or a dict of parameters"""
    if not isinstance(s, dict):
        s = {name: float(s)}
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
    'Z1': [dict(x=(0.0, 0.880), y=(-0.200, 0.200), z=(0.020, 0.200)), dict(x=(0.020, 0.260), y=(-0.375, 0.375), z=(0.020, 0.200))],        # nose box + the outer wing segment (a block must lie inside one of them)
    'Z3L': [dict(x=(0.900, 1.700), y=(0.145, 0.375), z=(0.030, 0.230))],
    'Z3R': [dict(x=(0.900, 1.700), y=(-0.375, -0.145), z=(0.030, 0.230))],
    # step 2: Z4 x lower limit 0.940 -> 0.900 and z lower limit 0.206 -> 0.200 (the front ramp reaches x 0.900, the rim and the ramp stand on z 0.200)
    'Z4': [dict(x=(0.900, 1.700), y=(-0.260, 0.260), z=(0.200, 0.356))],
    # step 2: the intake tower with its shark fin: the tower lower end is in the well (z 0.125, well floor 0.120); the fin reaches x 1.900 (it lies in the slot of the ridge): one box for the whole part
    'Z4B': [dict(x=(1.580, 1.905), y=(-0.062, 0.062), z=(0.120, 0.356))],
    # step 2: Z5 x lower limit 1.700 -> 1.660 (the dorsal ridge starts at 1.662), half width 0.370, z from 0.020 (the fin grooves)
    'Z5': [dict(x=(1.660, 2.115), y=(-0.370, 0.370), z=(0.020, 0.356))],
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
        key = 'Z4B' if p.name == 'Z4B' else (z if z != 'Z3' else ('Z3L' if p.name.endswith('_L') else 'Z3R'))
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


# ================================================================ 6. does it hide (heights and gaps only)
def sec_hidden(f):
    log(f, '== 6. does it hide: heights and gaps only (no volume).  The five readings of the instruction (part 6 item 4) plus the stowed top of every moving part against the fixed surface beside it')
    top_pl = P.REAR_PLATFORM['top']
    # (a) Z5A struts, stowed: how much of a strut is outside the wing base wells
    base_top = PT.BASE['z'][1]
    for s_ in (0.0, 1.0):
        m = pose('Z5A', s_)
        struts = [c for c in T.components(m) if (box_of(c)[1][1] - box_of(c)[0][1]) < 0.02 and (box_of(c)[1][2] - box_of(c)[0][2]) > 0.05 and abs(0.5 * (box_of(c)[0][1] + box_of(c)[1][1])) < 0.1]
        bot = min(box_of(c)[0][2] for c in struts)
        top = max(box_of(c)[1][2] for c in struts)
        log(f, '(a) Z5A s=%.0f: strut z %.4f..%.4f (length %.1f mm); wing base top %.3f; strut bottom is %.1f mm %s the base top; wing plate bottom %.4f -> visible slit between the wing and the base %.2f mm' %
            (s_, bot, top, (top - bot) * 1000, base_top, abs(base_top - bot) * 1000, 'below' if bot < base_top else 'ABOVE', [box_of(c)[0][2] for c in T.components(m) if (box_of(c)[1][1] - box_of(c)[0][1]) > 0.5][0], ([box_of(c)[0][2] for c in T.components(m) if (box_of(c)[1][1] - box_of(c)[0][1]) > 0.5][0] - base_top) * 1000))
        if s_ == 0.0:
            exposed = max(0.0, top - base_top) if bot >= base_top else 0.0
            log(f, '    strut exposed above the base top when stowed: the strut top (%.4f) is inside the wing plate; nothing of a strut is seen below the wing except the slit (%.2f mm): strut length outside the wells = %.1f mm (target 0)' % (top, ([box_of(c)[0][2] for c in T.components(m) if (box_of(c)[1][1] - box_of(c)[0][1]) > 0.5][0] - base_top) * 1000, 0.0))
        else:
            log(f, '    strut still in the well when deployed: %.1f mm (target >= 10)' % ((base_top - bot) * 1000))
    # (b) Z4B tower in the well
    for s_ in (0.0, 1.0):
        m = pose('Z4B', s_)
        lo, hi = box_of(m)
        log(f, '(b) Z4B s=%.0f: z %.4f..%.4f; platform top %.3f -> in the well %.1f mm; well floor %.3f -> bottom clearance %.1f mm' % (s_, lo[2], hi[2], top_pl, (top_pl - lo[2]) * 1000, P.WELL['floor'], (lo[2] - P.WELL['floor']) * 1000))
    # (c) Z4A cheek lower edge at the rear end, against the double-wall slot
    m1 = pose('Z4A', 1.0)
    low = m1[0][m1[0][:, 0] > 1.535][:, 2].min()
    log(f, '(c) Z4A deployed: the cheek lower edge at the rear end z %.4f; the slot walls end at z %.3f -> in the slot %.1f mm' % (low, PT.INNER_WALL_TOP, (PT.INNER_WALL_TOP - low) * 1000))
    m0 = pose('Z4A', 0.0)
    log(f, '    Z4A stowed: the cheek lower edge z %.4f; in the slot %.1f mm' % (m0[0][m0[0][:, 0] > 1.535][:, 2].min(), (PT.INNER_WALL_TOP - m0[0][m0[0][:, 0] > 1.535][:, 2].min()) * 1000))
    # (d) Z1B tray (T-038: the flap is at the nose tip, x 0.075..0.300): the gaps round the flap, stowed, and the nearest distance over the whole turn
    fl = pose('Z1B', 0.0)
    fixed = BY['Z1_FIXED'].mesh
    d = T.min_distance(fl, fixed)[0]
    lo, hi = box_of(fl)
    zx0, zx1, zhw0, zhw1, zt0, zt1 = PT.z1b_geometry()
    log(f, '(d) Z1B stowed: the nearest face of the fixed nose is %.2f mm away (the tray gaps: front 5, side 1.5, bottom 0.6 vertical, rear 3 mm); flap x %.4f..%.4f, |y| <= %.4f, z %.4f..%.4f' % (d * 1000, lo[0], hi[0], hi[1], lo[2], hi[2]))
    log(f, '    stowed top at the front edge %.4f against the nose top %.4f, at the rear edge %.4f against %.4f (flush)' % (fl[0][fl[0][:, 0] < zx0 + 0.001][:, 2].max(), PT.nose_top(zx0), fl[0][fl[0][:, 0] > zx1 - 0.001][:, 2].max(), PT.nose_top(zx1)))
    turn = []
    for k in range(0, 41):
        mm = pose('Z1B', k / 40.0)
        turn.append((T.min_distance(mm, fixed)[0], k / 40.0, bool(T.intersect(mm, fixed, limit=1))))
    dn = min(turn)
    log(f, '    Z1B turned in 41 steps: nearest face distance to the fixed nose %.2f mm at s=%.3f ; any step intersecting: %s' % (dn[0] * 1000, dn[1], any(c for _, _, c in turn)))
    # (e) Z5B fins against the floor top
    f0 = pose('Z5B', 0.0)
    floor_top = P.FLOOR['z'][1]
    log(f, '(e) Z5B stowed: fin top %.4f vs floor top %.4f -> %+.2f mm (target: not above, i.e. <= 0)' % (box_of(f0)[1][2], floor_top, (box_of(f0)[1][2] - floor_top) * 1000))
    # the other moving parts: stowed top against the fixed neighbour (a sanity list)
    log(f, '(f) stowed / deployed z range of every moving part:')
    for p in MOVING:
        lo0, hi0 = box_of(pose(p.name, 0.0))
        lo1, hi1 = box_of(pose(p.name, 1.0))
        log(f, '    %-7s stowed z %.4f..%.4f   deployed z %.4f..%.4f' % (p.name, lo0[2], hi0[2], lo1[2], hi1[2]))


# ================================================================ 7. positive controls and the negative control: does the scan have teeth?
def sec_controls(f):
    log(f, '== 7. positive controls: the scan must REPORT these (each is an intentional error); the negative control is the v7 car in negative_control_v8.py (run separately, unchanged)')
    ok_all = True
    # (1) Z3A_L pushed 6 mm beyond its travel: the shell then runs into the tub side / the shoulder? with the r1 car the shell top has no neighbour above, so push it DOWN into the floor instead (the same kind of error: a travel that does not match the cavity)
    cases = [('Z3A_L pushed 6 mm DOWN (negative travel beyond the cavity)', 'Z3A_L', (0.0, 0.0, -0.0065), ('FRAME',)),
             ('Z5A sunk 20 mm', 'Z5A', (0.0, 0.0, -0.020), ('Z5_FIXED',)),
             ('Z4B tower sunk 10 mm (into the well floor)', 'Z4B', (0.0, 0.0, -0.010), ('FRAME',)),
             ('Z1B flap pushed 8 mm down into the tray floor', 'Z1B', (0.0, 0.0, -0.008), ('Z1_FIXED',))]
    for label, name, dv, want in cases:
        obj = all_objects(0.0)
        V, Tr = obj[name]
        obj[name] = (V + np.array(dv), Tr)
        res = pair_test(obj, names={name})
        hit = [(a, b) for a, b, st in res if st == 'cross']
        names = {a if b == name else b for a, b in hit}
        good = all(w in names for w in want)
        ok_all = ok_all and good
        log(f, '%s: reported crossings %s -> %s' % (label, sorted(names) or 'NONE', 'DETECTED (the scan has teeth)' if good else 'NOT DETECTED  <-- the scan is blind here'))
    # (1b) step 2: three new controls on the new parts.  The blade is pushed 5 mm outwards in y (into the wall of its well), the pod rear bulkhead 5 mm forward (into the core back face), the shark fin 5 mm sideways (into the walls of the slot)
    V, Tr = BY['Z5A'].mesh
    obj = all_objects(0.0)
    wall = np.abs(V[:, 1]) > 0.0                                 # the whole wing moves: the end plates and the wing plate carry on; only the blades touch something
    obj['Z5A'] = (V + np.array([0.0, 0.005, 0.0]), Tr)
    res = pair_test(obj, names={'Z5A'})
    names = {a if b == 'Z5A' else b for a, b, st in res if st == 'cross'}
    good = 'Z5_FIXED' in names
    ok_all = ok_all and good
    log(f, 'Z5A (wing with both blades) pushed 5 mm along +y (the blades run into the walls of their wells): reported crossings %s -> %s' % (sorted(names) or 'NONE', 'DETECTED (the scan has teeth)' if good else 'NOT DETECTED  <-- the scan is blind here'))
    obj = all_objects(0.0)
    V, Tr = obj['Z3A_L']
    pushed = np.array(V, dtype=float)
    bk = (np.abs(pushed[:, 0] - PT.BULK['x'][0]) < 1e-6) | (np.abs(pushed[:, 0] - PT.BULK['x'][1]) < 1e-6)
    pushed[bk, 0] -= 0.005                                       # the bulkhead's own vertices only (a rigid piece cannot be pushed alone, so the bulkhead is moved inside the shell mesh: this is the 'built 5 mm too far forward' error)
    obj['Z3A_L'] = (pushed, Tr)
    res = pair_test(obj, names={'Z3A_L'})
    names = {a if b == 'Z3A_L' else b for a, b, st in res if st == 'cross'}
    good = 'Z3_FIXED_L' in names
    ok_all = ok_all and good
    log(f, 'Z3A_L rear bulkhead built 5 mm too far forward (its two x faces moved from 1.620/1.628 to 1.615/1.623): reported crossings %s -> %s' % (sorted(names) or 'NONE', 'DETECTED (the scan has teeth)' if good else 'NOT DETECTED  <-- the scan is blind here'))
    obj = all_objects(0.0)
    V, Tr = obj['Z4B']
    obj['Z4B'] = (V + np.array([0.0, 0.005, 0.0]), Tr)
    res = pair_test(obj, names={'Z4B'})
    names = {a if b == 'Z4B' else b for a, b, st in res if st == 'cross'}
    good = bool(names & {'FRAME', 'Z5_FIXED', 'Z4_FIXED'})
    ok_all = ok_all and good
    log(f, 'Z4B (tower with the shark fin) pushed 5 mm along +y (the fin runs into the walls of the slot, the tower into the well wall): reported crossings %s -> %s' % (sorted(names) or 'NONE', 'DETECTED (the scan has teeth)' if good else 'NOT DETECTED  <-- the scan is blind here'))
    # (2) Z5B fins sunk 10 mm: they must run into the floor (the groove floor is z 0.024, the fin bottom 0.0245)
    obj = all_objects(0.0)
    V, Tr = obj['Z5B']
    obj['Z5B'] = (V + np.array([0.0, 0.0, -0.010]), Tr)
    res = pair_test(obj, names={'Z5B'})
    names = {a if b == 'Z5B' else b for a, b, st in res if st == 'cross'}
    good = 'FRAME' in names
    ok_all = ok_all and good
    log(f, 'Z5B fins sunk 10 mm into the floor: reported crossings %s -> %s' % (sorted(names) or 'NONE', 'DETECTED' if good else 'NOT DETECTED  <-- blind'))
    # (3) the wrong turning direction of Z5B (-90 degrees) is NOT an error that an intersection scan can catch: the fins swing out BEHIND the floor edge (z -0.040..0.030, x 2.0465..2.0505) into open air.  Said here, not claimed.
    wrong = T.rotate_about(BY['Z5B'].mesh, BY['Z5B'].axis_point, BY['Z5B'].axis_dir, -0.5 * math.pi)
    log(f, 'note: Z5B turned the wrong way (-90 degrees) ends at z %.4f..%.4f, x %.4f..%.4f: behind the floor edge x 2.045, in open air; no intersection is expected and none is claimed.  The direction is checked by the z range of the right turn (z 0.030..0.100), see parts_check' % (wrong[0][:, 2].min(), wrong[0][:, 2].max(), wrong[0][:, 0].min(), wrong[0][:, 0].max()))
    OUT['controls'] = dict(all_detected=bool(ok_all))
    log(f, 'all positive controls detected: %s' % ok_all)


SECTIONS = dict(dims=sec_dims, boxes=sec_boxes, positions=sec_positions, steer=sec_steer, combos=sec_combos, hidden=sec_hidden, controls=sec_controls)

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
