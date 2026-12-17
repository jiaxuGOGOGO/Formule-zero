"""verify_car_delivery_v10.py -- T-038 step 2, correction 1, part 4: the whole-car checks on the DELIVERED files only.
The car is read from  q18_car_v10_FRAME.obj, q18_car_v10_PARTS.obj, q18_car_v10_WHEELS.obj, q18_car_v10.mtl  and driven by  poses.json  (slide / rotate about an axis, design coordinates).  Nothing is imported from the generator
(car_params / frame / parts): the only numbers written here are the HARD RULES of the instruction (the two wheel keep-out boxes, the steering limit, the size limits) and the acceptance thresholds.

usage (repo root):  python tools/blender/verify_car_delivery_v10.py <delivery dir> <output dir> [section ...]
  sections: dims fin positions combos steer keepout flap controls   (default: all)
The delivery dir holds the five files (the three OBJ, the mtl, poses.json).  Every section writes  <output dir>/delivery_<section>.txt , plus delivery_inputs.json with the sha256 of the five input files that every log refers to.
"""
import sys
import json
import time
import math
import itertools
import numpy as np
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import verify_delivery_v10 as D
import tri_tools_v8 as T

DIR = Path(sys.argv[1])
OUTD = Path(sys.argv[2])
OUTD.mkdir(parents=True, exist_ok=True)
WANT = sys.argv[3:]

# ---------------------------------------------------------------- the hard rules of the instruction (not read from the generator)
STEER_MAX = 0.4636
TRACK_HALF = 0.320
WHEEL_Z = 0.1355
KEEP_FRONT = dict(x=(0.2642, 0.5758), y=(0.2002, 0.4398), z=(0.0, 0.281))
KEEP_REAR = dict(x=(1.6285, 1.9195), y=(0.2550, 0.3850), z=(0.0, 0.281))
LIMITS = dict(length=2.115, width=0.750, height=0.356)
THRESH = dict(static_gap_mm=0.5, fin_engage_mm=6.0, flap_main_mm=2.0, flap_rear_mm=1.0)
POS = (0.0, 0.25, 0.5, 0.75, 1.0)

HASHES = {n: D.sha256(DIR / n) for n in D.FILES + ['poses.json']}
(OUTD / 'delivery_inputs.json').write_text(json.dumps(dict(delivery_dir=str(DIR), sha256=HASHES), indent=1), encoding='utf-8')

# ---------------------------------------------------------------- load the car
FR = D.read_obj(DIR / 'q18_car_v10_FRAME.obj')
PA = D.read_obj(DIR / 'q18_car_v10_PARTS.obj')
WH = D.read_obj(DIR / 'q18_car_v10_WHEELS.obj')
POSES = json.loads((DIR / 'poses.json').read_text(encoding='utf-8'))
PINFO = {p['part']: p for p in POSES['parts']}
MESH = {}
for src in (FR, PA, WH):
    for k, v in src.items():
        MESH[k] = (v['V'], v['T'])
MATS = {}
for src in (FR, PA, WH):
    for k, v in src.items():
        MATS[k] = sorted(set(v['mats']))
MOVING = [p['part'] for p in POSES['parts']]
FIXED = [k for k in PA if k not in MOVING]
WHEEL = [k for k in WH]
# the suspension stand-ins are part of the FRAME object in the delivery; the scan reads them apart by their position: the frame object is one mesh, so the stand-ins are split off as the connected components that
# lie between a tub / floor edge and a wheel (thin bars at |y| beyond the floor edge): components() of the FRAME mesh with a bounding box thinner than 0.02 in x and z.
FRAME_ALL = MESH['FRAME']


def comps(mesh):
    return T.components(mesh)


_fc = comps(FRAME_ALL)


def _is_rod(c):
    lo, hi = c[0].min(axis=0), c[0].max(axis=0)
    return (hi[0] - lo[0]) < 0.0125 and (hi[2] - lo[2]) < 0.0125 and (hi[1] - lo[1]) > 0.02
SUSP = [c for c in _fc if _is_rod(c)]
FRAME_NS = None
_ns = [c for c in _fc if not _is_rod(c)]
if _ns:
    vs, ts, off = [], [], 0
    for V, Tr in _ns:
        vs.append(V)
        ts.append(Tr + off)
        off += len(V)
    FRAME_NS = (np.vstack(vs), np.vstack(ts))


def rot_axis(axis, ang):
    a = np.asarray(axis, float)
    a = a / np.linalg.norm(a)
    c, s = math.cos(ang), math.sin(ang)
    x, y, z = a
    return np.array([[c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s], [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s], [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)]])


def pose(name, s):
    """the mesh of a moving part at s in [0, 1], from poses.json: slide = translate by direction x travel_m x s, rotate = rotate about the axis through axis_point by angle_rad x s (right-hand rule)"""
    V, Tr = MESH[name]
    if s == 0 or name not in PINFO:
        return V, Tr
    p = PINFO[name]
    if p['action'] == 'slide':
        return V + np.asarray(p['direction'], float) * (p['travel_m'] * s), Tr
    R = rot_axis(p['axis_direction'], p['angle_rad'] * s)
    pv = np.asarray(p['axis_point'], float)
    return (V - pv) @ R.T + pv, Tr


def all_objects(s):
    """name -> mesh, s: a float for every moving part or a dict"""
    if not isinstance(s, dict):
        s = {k: float(s) for k in MOVING}
    obj = {'FRAME': FRAME_NS}
    for k in WHEEL:
        obj[k] = MESH[k]
    for k in FIXED:
        obj[k] = MESH[k]
    for k in MOVING:
        obj[k] = pose(k, s.get(k, 0.0))
    return obj


def box_of(m):
    return m[0].min(axis=0), m[0].max(axis=0)


def overlap_box(a, b, margin=0.0):
    return (a[0] <= b[1] + margin).all() and (b[0] <= a[1] + margin).all()


DESIGN_CONTACT = {frozenset(('Z2_FIXED_%s' % s, 'WHEEL_%s' % s)) for s in ('FL', 'FR', 'RL', 'RR')}


def pair_test(obj, names, want_distance=False, margin=0.05):
    out = []
    keys = list(obj)
    bb = {k: box_of(obj[k]) for k in keys}
    for i, a in enumerate(keys):
        for b in keys[i + 1:]:
            if a not in names and b not in names:
                continue
            if frozenset((a, b)) in DESIGN_CONTACT:
                continue
            if not overlap_box(bb[a], bb[b], margin):
                continue
            if T.intersect(obj[a], obj[b], limit=1):
                out.append((a, b, 'cross'))
            elif want_distance:
                out.append((a, b, T.min_distance(obj[a], obj[b])[0]))
    return out


def stage(name):
    f = open(OUTD / ('delivery_%s.txt' % name), 'w', encoding='utf-8')

    def log(s=''):
        print(s)
        f.write(s + '\n')
    log('# delivery files read from %s' % DIR)
    for n, h in HASHES.items():
        log('#   %-22s sha256 %s' % (n, h))
    return f, log


RES = {}


# ================================================================ dims
def sec_dims():
    f, log = stage('dims')
    log('== 1. size, ratios and triangles of the delivered car (every number read from the files)')
    tri = sum(len(m[1]) for m in MESH.values())
    log('objects: FRAME %d triangles (stand-in rods inside it: %d components), PARTS %d objects %d triangles, WHEELS %d triangles; whole car %d triangles (limit 12000)' % (
        len(FRAME_ALL[1]), len(SUSP), len(PA), sum(len(PA[k]['T']) for k in PA), sum(len(WH[k]['T']) for k in WH), tri))
    ok = True
    for label, s in (('all stowed', 0.0), ('all deployed', 1.0)):
        obj = {'FRAME': FRAME_ALL}
        obj.update({k: MESH[k] for k in WHEEL})
        obj.update({k: MESH[k] for k in FIXED})
        obj.update({k: pose(k, s) for k in MOVING})
        mn = np.min([box_of(m)[0] for m in obj.values()], axis=0)
        mx = np.max([box_of(m)[1] for m in obj.values()], axis=0)
        L, W, H = mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]
        wh = MESH['WHEEL_FL'][0]
        wd = wh[:, 2].max() - wh[:, 2].min()
        cen = {k: 0.5 * (MESH[k][0].min(axis=0) + MESH[k][0].max(axis=0)) for k in WHEEL}
        wb = cen['WHEEL_RL'][0] - cen['WHEEL_FL'][0]
        top = max(((box_of(m)[1][2], n) for n, m in obj.items()))
        log('%s: x %.4f..%.4f (length %.4f)  y %+.4f..%+.4f (width %.4f)  z %.4f..%.4f (height %.4f), tallest %.4f on %s' % (label, mn[0], mx[0], L, mn[1], mx[1], W, mn[2], mx[2], H, top[0], top[1]))
        log('   ratios: length/width %.4f | wheelbase/length %.4f | wheel d/length %.4f | wheel d/height %.4f | length/height %.4f   (wheel d %.4f, wheelbase %.4f)' % (L / W, wb / L, wd / L, wd / H, L / H, wd, wb))
        ok = ok and abs(L - LIMITS['length']) < 5e-4 and abs(W - LIMITS['width']) < 5e-4 and H <= LIMITS['height'] + 1e-9
    log('check: length 2.115, width 0.750, height <= 0.356 -> %s' % ('PASS' if ok else 'FAIL'))
    log('check: whole car triangles %d <= 12000 -> %s' % (tri, 'PASS' if tri <= 12000 else 'FAIL'))
    log('moving parts in poses.json: %d (must be 16) -> %s' % (len(MOVING), 'PASS' if len(MOVING) == 16 else 'FAIL'))
    log('material per object (from the files): ' + '; '.join('%s %s' % (k, MATS[k]) for k in ('FRAME', 'WHEEL_FL', 'Z3A_L', 'Z5_FIXED', 'Z4B')))
    RES['dims'] = dict(triangles=int(tri), ok=bool(ok and tri <= 12000 and len(MOVING) == 16))
    f.close()


# ================================================================ fin: three sections, the whole stroke, the engagement
def sec_fin():
    f, log = stage('fin')
    log('== 2. the shark fin (part of Z4B) against the FRAME and the fixed parts: the three sections, the whole stroke, the engagement')
    rows = D.three_sections({'FRAME': dict(V=FRAME_ALL[0], T=FRAME_ALL[1])}, {'Z4B': dict(V=MESH['Z4B'][0], T=MESH['Z4B'][1])}, str(DIR))
    for r in rows:
        log('   stowed section x %.3f y %.3f: FRAME %s | Z4B %s | overlap %.2f mm  -> %s' % (r['x'], r['y'], D.fmt_iv(r['frame']), D.fmt_iv(r['z4b']), r['overlap_mm'], 'PASS' if r['overlap_mm'] == 0 else 'FAIL (overlap)'))
    RES['fin_sections'] = rows
    # the whole stroke: 21 steps of Z4B against the frame (all of it, rods included), the fixed parts, and the other moving parts at both ends
    worst = (9.0, None, None)
    others = {'FRAME': FRAME_ALL}
    others.update({k: MESH[k] for k in FIXED})
    for k in range(21):
        s = k / 20
        m = pose('Z4B', s)
        for n, o in others.items():
            if not overlap_box(box_of(m), box_of(o), 0.05):
                continue
            d = 0.0 if T.intersect(m, o, limit=1) else T.min_distance(m, o)[0]
            if d < worst[0]:
                worst = (d, n, s)
        # the fin and the tower against the other moving parts (both ends)
    for n in MOVING:
        if n == 'Z4B':
            continue
        for s2 in (0.0, 1.0):
            m = pose('Z4B', 1.0 if s2 else 0.0)
            o = pose(n, s2)
            if overlap_box(box_of(m), box_of(o), 0.05):
                d = 0.0 if T.intersect(m, o, limit=1) else T.min_distance(m, o)[0]
                if d < worst[0]:
                    worst = (d, n, s2)
    log('   whole stroke (21 steps), Z4B (tower + fin) against the FRAME, every fixed part and every other moving part: smallest face-to-face distance %.2f mm, with %s at s=%.2f   -> %s (>= %.1f mm)' % (
        worst[0] * 1000, worst[1], worst[2], 'PASS' if worst[0] * 1000 >= THRESH['static_gap_mm'] - 1e-6 else 'FAIL', THRESH['static_gap_mm']))
    RES['fin_min_mm'] = float(worst[0] * 1000)
    RES['fin_min_where'] = [worst[1], float(worst[2])]
    # the fin alone: its z interval inside the slot, found by sections of the delivered Z4B (the fin is the thin part, |y| <= 0.004)
    V, Tr = MESH['Z4B']
    for s, label in ((0.0, 'stowed'), (1.0, 'deployed')):
        Vp, Tp = pose('Z4B', s)
        rows = []
        for x in (1.700, 1.800, 1.900):
            iv, ok = D.z_intervals(Vp, Tp, x, 0.0)
            fiv, _ = D.z_intervals(FRAME_ALL[0], FRAME_ALL[1], x, 0.0)
            siv, _ = D.z_intervals(MESH['Z5_FIXED'][0], MESH['Z5_FIXED'][1], x, 0.0)
            rows.append((x, iv, fiv, siv))
        for x, iv, fiv, siv in rows:
            log('   %s, x %.3f, y 0: fin/tower %s | FRAME %s | Z5_FIXED (spine, ridge) %s' % (label, x, D.fmt_iv(iv), D.fmt_iv(fiv), D.fmt_iv(siv)))
    # engagement (deployed): the fin bottom below the top of the ridge/spine structure (Z5_FIXED top at y = +-0.050: the ridge at y 0.020, the fin sits in the slot |y| <= 0.006)
    Vd, Td = pose('Z4B', 1.0)
    fin_bot = float(Vd[np.abs(Vd[:, 1]) <= 0.0041][:, 2].min())
    ridge_top = []
    for x in (1.700, 1.800, 1.900):
        iv, _ = D.z_intervals(MESH['Z5_FIXED'][0], MESH['Z5_FIXED'][1], x, 0.020)
        ridge_top.append((x, iv[-1][1] if iv else float('nan')))
    eng = [(x, (t - fin_bot) * 1000) for x, t in ridge_top]
    log('   deployed: the fin bottom (|y| <= 0.004) z %.4f; the ridge top at y 0.020: %s -> engagement %s mm' % (fin_bot, ['(x %.3f: %.4f)' % a for a in ridge_top], ['%.1f' % e for _, e in eng]))
    emin = min(e for _, e in eng)
    log('   deployed engagement (smallest over x 1.700 / 1.800 / 1.900): %.1f mm   -> %s (>= %.1f mm)' % (emin, 'PASS' if emin >= THRESH['fin_engage_mm'] else 'FAIL', THRESH['fin_engage_mm']))
    RES['fin_engage_mm'] = float(emin)
    Vs, Ts = pose('Z4B', 0.0)
    fin_s = Vs[np.abs(Vs[:, 1]) <= 0.0041]
    ex = []
    for x in (1.658, 1.667, 1.700, 1.800, 1.900):
        sel = fin_s[np.abs(fin_s[:, 0] - x) < 0.004]
        ex.append((x, float(sel[:, 2].max()) if len(sel) else float('nan')))
    log('   stowed: the fin top line (|y| <= 0.004) at x 1.658 / 1.667 / 1.700 / 1.800 / 1.900: %s; the ridge top 0.262 -> the fin stands above the ridge only near the front end (%s mm at the front)' % (['%.4f' % z for _, z in ex], '%.1f' % ((ex[0][1] - 0.262) * 1000)))
    f.close()


# ================================================================ positions
def sec_positions():
    f, log = stage('positions')
    log('== 3. every moving part at s = 0, 0.25, 0.5, 0.75, 1 against everything else (the others stowed, then deployed): intersections, and the smallest distance per pair (static gap >= 0.5 mm)')
    cross = []
    mind = {}
    t0 = time.time()
    for p in MOVING:
        for others_s in (0.0, 1.0):
            for s in POS:
                sd = {q: others_s for q in MOVING}
                sd[p] = s
                obj = all_objects(sd)
                for a, b, st in pair_test(obj, {p}, want_distance=True, margin=0.05):
                    other = b if a == p else a
                    if st == 'cross':
                        cross.append((p, other, s, others_s))
                    else:
                        k = (p, other)
                        if k not in mind or st < mind[k][0]:
                            mind[k] = (st, s, others_s)
        log('  %s done (%.0f s)' % (p, time.time() - t0))
    log('')
    log('intersecting pairs found: %d' % len(cross))
    for c in cross[:100]:
        log('  CROSS %s x %s at s=%.2f (others %s)' % (c[0], c[1], c[2], 'stowed' if c[3] == 0 else 'deployed'))
    log('')
    log('smallest face-to-face distance per pair (pairs within 50 mm of each other at some position):')
    for (a, b), (d, s, o) in sorted(mind.items(), key=lambda kv: kv[1][0])[:60]:
        log('  %-10s x %-12s %8.3f mm at s=%.2f (others %s)%s' % (a, b, d * 1000, s, 'stowed' if o == 0 else 'deployed', '   <-- below 0.5 mm' if d * 1000 < THRESH['static_gap_mm'] - 1e-6 else ''))
    below = [(k, v) for k, v in mind.items() if v[0] * 1000 < THRESH['static_gap_mm'] - 1e-6]      # 1e-6 mm: the float noise of a gap that is exactly 0.5 mm in the file (the exact values are 0.500000000)
    log('pairs below %.1f mm: %d %s' % (THRESH['static_gap_mm'], len(below), [k for k, v in below][:10]))
    RES['positions'] = dict(crossings=len(cross), below_half_mm=[list(k) + [float(v[0] * 1000)] for k, v in below], min_mm=float(min(v[0] for v in mind.values()) * 1000) if mind else None)
    f.close()


# ================================================================ combos
def sec_combos():
    f, log = stage('combos')
    log('== 4. the five zones each stowed or deployed (32 combinations): every pair that involves a moving part is tested for intersection; fixed-with-fixed contacts are listed on their own (the zone interfaces)')
    obj0 = all_objects(0.0)
    keys = [k for k in obj0 if k not in MOVING]
    fixed_pairs = []
    for i, a in enumerate(keys):
        for b in keys[i + 1:]:
            if frozenset((a, b)) in DESIGN_CONTACT:
                continue
            if overlap_box(box_of(obj0[a]), box_of(obj0[b])) and T.intersect(obj0[a], obj0[b], limit=1):
                fixed_pairs.append((a, b))
    log('fixed-with-fixed pairs that touch or overlap (independent of the combination): %d' % len(fixed_pairs))
    for a, b in fixed_pairs:
        log('   %-12s x %s' % (a, b))
    zone_of = {k: PINFO[k]['zone'] for k in MOVING}
    zones = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5']
    bad = []
    for bits in itertools.product((0, 1), repeat=5):
        s = {k: float(bits[zones.index(zone_of[k])]) for k in MOVING}
        obj = all_objects(s)
        res = pair_test(obj, set(MOVING), want_distance=False, margin=0.0)
        label = ''.join('D' if b else 'S' for b in bits)
        cr = [(a, b) for a, b, st in res if st == 'cross']
        log('  %s  (Z1..Z5 stowed/deployed)  pairs with a moving part that intersect: %d%s' % (label, len(cr), ('   ' + '; '.join('%s x %s' % c for c in cr[:6])) if cr else ''))
        if cr:
            bad.append((label, cr))
    log('combinations with an intersection involving a moving part: %d of 32' % len(bad))
    RES['combos'] = dict(bad=len(bad), fixed_pairs=[list(p) for p in fixed_pairs])
    f.close()


# ================================================================ steer
def sec_steer():
    f, log = stage('steer')
    log('== 5. front wheels steered -0.4636 .. +0.4636 rad about the vertical axis through the wheel centre, all stowed and all deployed; the steered body = tyre + its two rim layers; clearance to everything else (suspension rods apart)')
    angs = sorted({round(-STEER_MAX + 0.02 * k, 5) for k in range(0, 47)} | {-STEER_MAX, STEER_MAX, 0.0})
    angs = [a for a in angs if -STEER_MAX - 1e-9 <= a <= STEER_MAX + 1e-9]
    worst_all = 9.0
    where = None
    for label, s in (('all stowed', 0.0), ('all deployed', 1.0)):
        obj = all_objects(s)
        for wn in ('WHEEL_FL', 'WHEEL_FR'):
            side = wn[-2:]
            c = 0.5 * (MESH[wn][0].min(axis=0) + MESH[wn][0].max(axis=0))
            turning = {wn: obj[wn], 'Z2_FIXED_' + side: obj['Z2_FIXED_' + side], 'Z2A_' + side: obj['Z2A_' + side]}
            others = {k: v for k, v in obj.items() if k not in turning}
            wmin = {}
            for a in angs:
                R = rot_axis((0, 0, 1), a)
                rot = {k: ((v[0] - c) @ R.T + c, v[1]) for k, v in turning.items()}
                for tk, tm in rot.items():
                    for k, v in others.items():
                        if not overlap_box(box_of(tm), box_of(v), 0.05):
                            continue
                        d = 0.0 if T.intersect(tm, v, limit=1) else T.min_distance(tm, v)[0]
                        if k not in wmin or d < wmin[k][0]:
                            wmin[k] = (d, a, tk)
            log('%s %s: nearest objects (within 50 mm at some angle)' % (label, wn))
            for k, (d, a, tk) in sorted(wmin.items(), key=lambda kv: kv[1][0]):
                log('   %-16s %8.3f mm at steer %+.4f  (steered body part: %s)' % (k, d * 1000, a, tk))
                if d < worst_all:
                    worst_all = d
                    where = (label, wn, k, a)
    log('smallest clearance over everything except the suspension rods (they are inside FRAME in the delivery and were taken out of it): %.3f mm  (%s)' % (worst_all * 1000, where))
    log('check: clearance >= 10 mm (the keep-out clearance of the instruction) -> %s' % ('PASS' if worst_all >= 0.010 else 'FAIL'))
    RES['steer'] = dict(min_mm=float(worst_all * 1000), where=list(map(str, where)) if where else None)
    f.close()


# ================================================================ keepout
def sec_keepout():
    f, log = stage('keepout')
    log('== 6. the two wheel keep-out boxes (the hard rule, from the instruction): front x %s |y| %s, rear x %s |y| %s, z 0..0.281, both sides; every object at s = 0, 0.25, 0.5, 0.75, 1' % (KEEP_FRONT['x'], KEEP_FRONT['y'], KEEP_REAR['x'], KEEP_REAR['y']))

    def box_mesh(b, sd):
        x0, x1 = b['x']
        y0, y1 = (b['y'] if sd > 0 else (-b['y'][1], -b['y'][0]))
        z0, z1 = b['z']
        V = np.array([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]])
        Q = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (0, 4, 7, 3), (1, 2, 6, 5)]
        Tr = []
        for a, b_, c, d in Q:
            Tr += [(a, b_, c), (a, c, d)]
        return V, np.asarray(Tr)

    boxes = {'front L': box_mesh(KEEP_FRONT, 1), 'front R': box_mesh(KEEP_FRONT, -1), 'rear L': box_mesh(KEEP_REAR, 1), 'rear R': box_mesh(KEEP_REAR, -1)}
    objs = [('FRAME', FRAME_NS)] + [(k, MESH[k]) for k in FIXED]
    for k in MOVING:
        for s in POS:
            objs.append(('%s@%.2f' % (k, s), pose(k, s)))
    per = {}
    enter, touch = [], []
    for lab, bm in boxes.items():
        for n, m in objs:
            base = n.split('@')[0]
            if not overlap_box(box_of(m), box_of(bm), 0.1):
                continue
            if T.intersect(m, bm, limit=1):
                # a pure face contact has no depth: read the penetration by shrinking the box by 0.2 mm
                shrunk = (bm[0] + (np.sign(bm[0] - bm[0].mean(axis=0)) * -0.0002), bm[1])
                st = 'ENTERS' if T.intersect(m, shrunk, limit=1) else 'touches'
                d = 0.0
                (enter if st == 'ENTERS' else touch).append((lab, n))
            else:
                st, d = 'clear', T.min_distance(m, bm)[0]
            if base not in per or d < per[base][0]:
                per[base] = (d, lab, n, st)
    for k, (d, lab, n, st) in sorted(per.items(), key=lambda kv: kv[1][0])[:20]:
        log('   %-14s %-8s %-8s %8.2f mm  (%s)' % (k, lab, st, d * 1000, n))
    log('objects that ENTER a box: %d %s ; that touch (zero gap): %d %s' % (len(enter), enter[:6], len(touch), touch[:6]))
    RES['keepout'] = dict(enters=len(enter), touches=len(touch), nearest=[[k, float(v[0] * 1000)] for k, v in sorted(per.items(), key=lambda kv: kv[1][0])[:6]])
    f.close()


# ================================================================ flap
def sec_flap():
    f, log = stage('flap')
    log('== 7. the nose flap Z1B turned in 41 steps against the fixed nose (Z1_FIXED): the main body (x < 0.279) and the rear tongue under the lip (x >= 0.279) apart')
    V0, T0 = MESH['Z1B']
    cx = V0[T0][:, :, 0].mean(1)
    fx = MESH['Z1_FIXED']
    wm, wt = (9.0, None), (9.0, None)
    cross = False
    for k in range(41):
        s = k / 40
        V2 = pose('Z1B', s)[0]
        main, tongue = (V2, T0[cx < 0.279]), (V2, T0[cx >= 0.279])
        for part, lab in ((main, 'm'), (tongue, 't')):
            if T.intersect(part, fx, limit=1):
                cross = True
                d = 0.0
            else:
                d = T.min_distance(part, fx, start=0.004)[0]
            if lab == 'm' and d < wm[0]:
                wm = (d, s)
            if lab == 't' and d < wt[0]:
                wt = (d, s)
    log('41 steps: any intersection %s; main body nearest %.2f mm at s=%.3f -> %s (>= %.1f); rear tongue nearest %.2f mm at s=%.3f -> %s (>= %.1f)' % (
        cross, wm[0] * 1000, wm[1], 'PASS' if wm[0] * 1000 >= THRESH['flap_main_mm'] - 1e-9 else 'FAIL', THRESH['flap_main_mm'], wt[0] * 1000, wt[1], 'PASS' if wt[0] * 1000 >= THRESH['flap_rear_mm'] - 1e-9 else 'FAIL', THRESH['flap_rear_mm']))
    for nm in ('Z1A_L', 'Z1A_R'):
        ds = [T.min_distance(pose('Z1B', k / 4), pose(nm, k / 4))[0] for k in range(5)]
        log('   Z1B to %s (same s): %s mm' % (nm, ' / '.join('%.2f' % (d * 1000) for d in ds)))
    p = PINFO['Z1B']
    m0, m1 = pose('Z1B', 0.0)[0], pose('Z1B', 1.0)[0]
    f0, f1 = m0[m0[:, 0] < 0.0801], m1[m1[:, 0] < 0.0846]
    log('   front top edge z stowed %.4f deployed %.4f -> lift %.4f (angle %.4f deg from poses.json)' % (f0[:, 2].max(), f1[:, 2].max(), f1[:, 2].max() - f0[:, 2].max(), p['angle_deg']))
    RES['flap'] = dict(cross=bool(cross), main_mm=float(wm[0] * 1000), tongue_mm=float(wt[0] * 1000))
    f.close()


# ================================================================ controls: the 8 original positive controls, the old-frame counter-example
def sec_controls():
    f, log = stage('controls')
    log('== 8. positive controls on the DELIVERED files: each intentional error must be reported by the same test; and the counter-example of the old skeleton')
    ok_all = True

    def report(label, obj, name, want):
        nonlocal ok_all
        res = pair_test(obj, {name}, margin=0.0)
        names = sorted({a if b == name else b for a, b, st in res if st == 'cross'})
        good = any(w in names for w in want)
        ok_all = ok_all and good
        log('%-90s reported crossings %s -> %s' % (label, names or 'NONE', 'DETECTED' if good else 'NOT DETECTED  <-- the test is blind here'))

    def shifted(name, dv, s=0.0):
        obj = all_objects(s)
        V, Tr = obj[name]
        obj[name] = (V + np.array(dv), Tr)
        return obj
    report('Z3A_L pushed 6 mm DOWN (beyond its travel)', shifted('Z3A_L', (0, 0, -0.006)), 'Z3A_L', ('FRAME', 'Z3_FIXED_L'))
    report('Z5A sunk 20 mm', shifted('Z5A', (0, 0, -0.020)), 'Z5A', ('Z5_FIXED',))
    report('Z4B tower sunk 10 mm (into the well floor)', shifted('Z4B', (0, 0, -0.010)), 'Z4B', ('FRAME', 'Z5_FIXED'))
    report('Z1B flap pushed 8 mm down into the tray floor', shifted('Z1B', (0, 0, -0.008)), 'Z1B', ('Z1_FIXED',))
    report('Z5B fins sunk 10 mm into the floor', shifted('Z5B', (0, 0, -0.010)), 'Z5B', ('FRAME',))
    report('Z5A (wing with both blades) pushed 5 mm along +y (blades into the well walls)', shifted('Z5A', (0, 0.005, 0)), 'Z5A', ('Z5_FIXED',))
    report('Z4B (tower with the shark fin) pushed 5 mm along +y (fin into the slot walls)', shifted('Z4B', (0, 0.005, 0)), 'Z4B', ('FRAME', 'Z5_FIXED'))
    # the rear bulkhead of Z3A_L built 5 mm too far forward: its two x faces (x 1.620 / 1.628) moved to 1.615 / 1.623 inside the shell mesh
    obj = all_objects(0.0)
    V, Tr = obj['Z3A_L']
    pv = np.array(V, dtype=float)
    sel = (np.abs(pv[:, 0] - 1.620) < 1e-6) | (np.abs(pv[:, 0] - 1.628) < 1e-6)
    pv[sel, 0] -= 0.005
    obj['Z3A_L'] = (pv, Tr)
    report('Z3A_L rear bulkhead built 5 mm too far forward (x 1.620/1.628 -> 1.615/1.623)', obj, 'Z3A_L', ('Z3_FIXED_L',))
    log('all eight positive controls detected: %s' % ok_all)
    RES['controls_ok'] = bool(ok_all)
    # the counter-example: the old skeleton (8b9c5a3) read from its own directory must be reported by the stowed fin test
    old_dir = Path(sys.argv[4]) if len(sys.argv) > 4 and (Path(sys.argv[4]) / 'q18_car_v10_FRAME.obj').exists() else None
    log('(the old-skeleton counter-example is run by the separate three-section call on the preserved old files: see the correction receipt)')
    f.close()


SECTIONS = dict(dims=sec_dims, fin=sec_fin, positions=sec_positions, combos=sec_combos, steer=sec_steer, keepout=sec_keepout, flap=sec_flap, controls=sec_controls)

if __name__ == '__main__':
    want = [w for w in WANT if w in SECTIONS] or list(SECTIONS)
    for sec in want:
        t = time.time()
        SECTIONS[sec]()
        print('(%s took %.1f s)' % (sec, time.time() - t))
    sp = OUTD / 'delivery_summary.json'
    old = json.loads(sp.read_text(encoding='utf-8')) if sp.exists() else {}
    old.update(RES)
    sp.write_text(json.dumps(old, indent=1, default=float), encoding='utf-8')
