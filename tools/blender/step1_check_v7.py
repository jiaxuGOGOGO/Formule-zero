"""step1_check_v7.py -- T-035r1 step 1: independent read-back of the nose and the front wing from the EXPORTED solid files
(tools/blender/fixtures_v7/*.obj and q18_car_v7_FW_FLAP.obj).  Imports no modelling module.   Run:  python tools/blender/step1_check_v7.py
OBJ vertices are read as car-local (x forward, y left, z up) = (obj z, obj x, obj y), the same mapping as obj_to_car() in build_car_v7.py.
"""
import math
import sys
import json
import collections
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FIX = ROOT / 'tools/blender/fixtures_v7'
CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
RES = []


def check(name, ok, detail=''):
    RES.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + ('  ' + detail if detail else ''))


def info(s):
    print('INFO ' + s)


def read_obj(path):
    v = []
    f = []
    for line in Path(path).read_text().splitlines():
        t = line.split()
        if not t:
            continue
        if t[0] == 'v':
            v.append((float(t[3]), float(t[1]), float(t[2])))
        elif t[0] == 'f':
            f.append([int(c.split('/')[0]) - 1 for c in t[1:]])
    return v, f


def components(v, f):
    par = list(range(len(v)))

    def find(a):
        while par[a] != a:
            par[a] = par[par[a]]
            a = par[a]
        return a
    for fa in f:
        for i in range(1, len(fa)):
            par[find(fa[i])] = find(fa[0])
    comp = collections.defaultdict(list)
    for i, fa in enumerate(f):
        comp[find(fa[0])].append(i)
    return list(comp.values())


def bbox(pts):
    return [min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]


def ray_z(v, f, x, y):
    """sorted z of every crossing of the vertical line (x, y) with the triangles of the mesh"""
    zs = []
    for fa in f:
        for t in range(1, len(fa) - 1):
            a, b, c = v[fa[0]], v[fa[t]], v[fa[t + 1]]
            d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
            if abs(d) < 1e-14:
                continue
            l1 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d
            l2 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d
            l3 = 1 - l1 - l2
            if min(l1, l2, l3) >= -1e-9:
                zs.append(l1 * a[2] + l2 * b[2] + l3 * c[2])
    return sorted(zs)


def section_outline(vv, fl, y=0.0):
    """segments (x, z)-(x, z) of the section of the triangles by the plane y = const"""
    seg = []
    for fa in fl:
        for t in range(1, len(fa) - 1):
            tri = [vv[fa[0]], vv[fa[t]], vv[fa[t + 1]]]
            pts = []
            for i in range(3):
                a, b = tri[i], tri[(i + 1) % 3]
                if (a[1] - y) * (b[1] - y) < 0:
                    s = (y - a[1]) / (b[1] - a[1])
                    pts.append((a[0] + s * (b[0] - a[0]), a[2] + s * (b[2] - a[2])))
            if len(pts) == 2:
                seg.append(tuple(pts))
    return seg


def seg_dist(p, a, b):
    ax, az = a
    bx, bz = b
    px, pz = p
    dx, dz = bx - ax, bz - az
    L = dx * dx + dz * dz
    t = 0 if L < 1e-18 else max(0, min(1, ((px - ax) * dx + (pz - az) * dz) / L))
    return math.hypot(px - (ax + t * dx), pz - (az + t * dz))


def nearest(A, B):
    best = (9.0, None)
    for S, T in ((A, B), (B, A)):
        for (s0, s1) in S:
            for p in (s0, s1):
                for (t0, t1) in T:
                    d = seg_dist(p, t0, t1)
                    if d < best[0]:
                        best = (d, p)
    return best


# ---------------------------------------------------------------- front wing elements
v, f = read_obj(FIX / 'front_wing.obj')
elems = []
plates = []
for c in components(v, f):
    pts = sorted({i for fi in c for i in f[fi]})
    P = [v[i] for i in pts]
    lo, hi = bbox(P)
    rec = dict(P=P, lo=lo, hi=hi, faces=[f[i] for i in c], v=v)
    (elems if (hi[1] - lo[1]) > 0.25 else plates).append(rec)
fv, ff = read_obj(CAR / 'q18_car_v7_FW_FLAP.obj')
rep = json.loads((CAR / 'geometry_report_v7.json').read_text(encoding='utf-8'))
pv = rep['parts']['FW_FLAP']['pivot_carlocal']
fv = [(p[0] + pv[0], p[1] + pv[1], p[2] + pv[2]) for p in fv]
lo, hi = bbox(fv)
elems.append(dict(P=fv, lo=lo, hi=hi, faces=ff, v=fv, flap=True))
elems.sort(key=lambda e: -e['hi'][0])
info('front wing: %d aerofoil elements (4 in the BODY solid + FW_FLAP), %d end plates' % (len(elems), len(plates)))
check('5 aerofoil elements and 2 end plates', len(elems) == 5 and len(plates) == 2, '%d / %d' % (len(elems), len(plates)))

SPAN = (0.68, 0.65, 0.62, 0.59, 0.56)
CH = (0.065, 0.060, 0.055, 0.050, 0.045)
TE_WANT = (1.410, 1.343, 1.281, 1.223, 1.171)
rows = []
for k, e in enumerate(elems):
    xs = [p[0] for p in e['P']]
    ys = [p[1] for p in e['P']]
    zs = [p[2] for p in e['P']]
    r = dict(k=k + 1, x_le=max(xs), x_te=min(xs), chord=max(xs) - min(xs), span=max(ys) - min(ys), zmin=min(zs), zmax=max(zs))
    best = (0.0, None)
    for i in range(1, 400):
        x = r['x_te'] + (r['x_le'] - r['x_te']) * i / 400
        z = ray_z(e['v'], e['faces'], x, 0.0)
        if len(z) >= 2 and z[-1] - z[0] > best[0]:
            best = (z[-1] - z[0], x)
    r['tmax'], r['tmax_x'] = best
    rows.append(r)
    info('el%d  x_le %.4f  x_te %.4f  chord %.4f  span %.4f  z %.4f..%.4f  max vertical thickness %.2f mm at x=%.4f = %.1f %% of the chord' %
         (k + 1, r['x_le'], r['x_te'], r['chord'], r['span'], r['zmin'], r['zmax'], r['tmax'] * 1000, r['tmax_x'], 100 * r['tmax'] / r['chord']))
for k, r in enumerate(rows):
    check('el%d chord %.3f (+-0.002)' % (k + 1, CH[k]), abs(r['chord'] - CH[k]) <= 0.002, 'measured %.4f' % r['chord'])
    check('el%d span %.2f (+-0.002)' % (k + 1, SPAN[k]), abs(r['span'] - SPAN[k]) <= 0.002, 'measured %.4f' % r['span'])
    check('el%d max thickness >= 0.004 (the instruction stops here if not)' % (k + 1), r['tmax'] >= 0.004,
          '%.2f mm = %.1f %% of the chord' % (r['tmax'] * 1000, 100 * r['tmax'] / r['chord']))
    check('el%d trailing edge x %.3f +-0.003' % (k + 1, TE_WANT[k]), abs(r['x_te'] - TE_WANT[k]) <= 0.003, 'measured %.4f' % r['x_te'])
check('last trailing edge x >= 1.150', rows[4]['x_te'] >= 1.150, '%.4f' % rows[4]['x_te'])
top = max(r['zmax'] for r in rows)
check('static group top <= 0.085', top <= 0.085, '%.4f' % top)
check('static group top below the front wheel centre 0.114', top < 0.114, '%.4f' % top)
check('lowest point of element 1 about 0.022 (+-0.002)', abs(rows[0]['zmin'] - 0.022) <= 0.002, '%.4f' % rows[0]['zmin'])
check('first leading edge x <= 1.475', rows[0]['x_le'] <= 1.475 + 1e-6, '%.4f' % rows[0]['x_le'])

SEGS = [section_outline(e['v'], e['faces']) for e in elems]
for k in range(4):
    d, p = nearest(SEGS[k], SEGS[k + 1])
    info('gap %d between element %d and %d: nearest surface-to-surface distance %.2f mm at (x %.4f, z %.4f)' % (k + 1, k + 1, k + 2, d * 1000, p[0], p[1]))
    check('gap %d within 0.006 .. 0.012' % (k + 1), 0.006 <= d <= 0.012, '%.2f mm' % (d * 1000))
    rows[k]['gap_next'] = d
    rows[k]['gap_pt'] = p
for k in range(4):
    ov = rows[k + 1]['x_le'] - rows[k]['x_te']
    info('x distance between element %d and %d: rear end (trailing edge) of %d at x %.4f, front end (leading edge) of %d at x %.4f -> %.1f mm of EMPTY x range between them (a positive number = the two elements do not overlap in x; the top view sees the background through it)' %
         (k + 1, k + 2, k + 1, rows[k]['x_te'], k + 2, rows[k + 1]['x_le'], -ov * 1000))

# ---------------------------------------------------------------- nose + monocoque top line
nv, nf = read_obj(FIX / 'nose.obj')
mv, mf = read_obj(FIX / 'monocoque.obj')


def topline(x, y=0.0):
    best = None
    for vv, fl in ((nv, nf), (mv, mf)):
        zs = ray_z(vv, fl, x, y)
        if zs:
            best = zs[-1] if best is None else max(best, zs[-1])
    return best


xs = [1.50 - 0.05 * i for i in range(14)]
tl = [topline(x - 1e-5 if x >= 1.5 - 1e-9 else x) for x in xs]
sl = [None]
for i in range(1, len(xs)):
    sl.append((tl[i] - tl[i - 1]) / (xs[i - 1] - xs[i]) if tl[i] is not None and tl[i - 1] is not None else None)
for x, z, s_ in zip(xs, tl, sl):
    info('top line (|y| = 0)  x %.2f  z %s   slope per metre towards the rear %s' % (x, ('%.4f' % z) if z is not None else 'none', ('%+.4f' % s_) if s_ is not None else '-'))
vals = [z for z in tl if z is not None]
check('top line rises monotonically from the tip (x 1.50) to x 0.85', all(vals[i] <= vals[i + 1] + 1e-6 for i in range(len(vals) - 1)), str([round(z, 4) for z in vals]))
sv = [s_ for s_ in sl if s_ is not None]
check('slope only decreases from the tip to x 0.85 (0.5 mm/m read tolerance)', all(sv[i + 1] <= sv[i] + 5e-4 for i in range(len(sv) - 1)), str([round(s_, 4) for s_ in sv]))
tip = max(p[0] for p in nv)
wing_max = max(max(p[0] for p in e['P']) for e in elems)
check('nose tip is the front-most point of the whole car x = 1.500', abs(tip - 1.5) <= 1e-6 and wing_max <= 1.5 + 1e-6, 'nose %.5f wing max %.5f' % (tip, wing_max))
for x, want in ((1.30, 0.140), (0.85, 0.170)):
    z = topline(x)
    check('top line at x=%.2f is %.3f (+-0.003)' % (x, want), z is not None and abs(z - want) <= 0.003, '%s' % z)
z = topline(1.499)
check('top line at the tip is about 0.110 (+-0.004)', z is not None and abs(z - 0.110) <= 0.004, '%s' % z)
yy = [abs(mv[i][1]) for fa in mf for i in fa if abs(mv[i][0] - 1.30) < 1e-4]
info('monocoque front ring x=1.30: full width %.4f' % (2 * max(yy)) if yy else 'no monocoque vertex at x=1.30')
if yy:
    check('full width at x=1.30 within 0.10 .. 0.12', 0.10 <= 2 * max(yy) <= 0.12, '%.4f' % (2 * max(yy)))
# the posts are part of the nose solid: read the nose BODY underside away from the posts (|y| > 0.045, posts are inside |y| 0.020..0.040), and the posts separately
nz_body = [p[2] for p in nv if p[0] > 1.30 and abs(p[1]) > 0.045]
nz_post = [p[2] for p in nv if p[0] > 1.40 and p[0] < 1.48 and abs(p[1]) <= 0.045 and p[2] < 0.09]
info('nose body underside (|y| > 0.045, x > 1.30) min z %.4f ; posts: lowest z %.4f over x %.3f..%.3f ; highest wing point %.4f' %
     (min(nz_body), min(nz_post) if nz_post else float('nan'), min(p[0] for p in nv if abs(p[1]) <= 0.045 and p[2] < 0.09 and p[0] > 1.40), max(p[0] for p in nv if abs(p[1]) <= 0.045 and p[2] < 0.09 and p[0] > 1.40), top))
check('nose body underside - highest wing point >= 0.015', min(nz_body) - top >= 0.015, '%.4f' % (min(nz_body) - top))
# which wing element does each post land on: the post bottom z vs the element top surface at the post x
pb = [(p[0], p[1], p[2]) for p in nv if abs(p[1]) <= 0.045 and p[2] < 0.09 and p[0] > 1.40]
if pb:
    px0, px1 = min(p[0] for p in pb), max(p[0] for p in pb)
    py0, py1 = min(abs(p[1]) for p in pb), max(abs(p[1]) for p in pb)
    pz0 = min(p[2] for p in pb)
    for k, e in enumerate(elems):
        zs = ray_z(e['v'], e['faces'], 0.5 * (px0 + px1), 0.5 * (py0 + py1))
        if zs: info('post foot x %.3f..%.3f |y| %.3f..%.3f lowest z %.4f lands over element %d (its top surface there z %.4f -> clearance %.1f mm)' % (px0, px1, py0, py1, pz0, k + 1, zs[-1], (pz0 - zs[-1]) * 1000))


# ---------------------------------------------------------------- ruling A: monocoque front underside, nose posts
mono_pts = {}
for fa in mf:
    for i in fa:
        mono_pts.setdefault(round(mv[i][0], 4), []).append(mv[i])


def mono_section(x):
    """lowest z, highest z and max |y| of the exported monocoque surface at the station x (nearest vertex ring)"""
    k = min(mono_pts, key=lambda q: abs(q - x))
    P = mono_pts[k]
    return k, min(p[2] for p in P), max(p[2] for p in P), max(abs(p[1]) for p in P)


info('monocoque front: station x | lowest z | highest z | max half width  (exported surface, nearest vertex ring)')
for x in (1.30, 1.28, 1.24, 1.20, 1.16, 1.13, 1.10, 1.07, 1.05, 1.00, 0.95, 0.90, 0.85):
    k, zl, zh, hw = mono_section(x)
    info('   x %.4f   lowest %.4f   highest %.4f   half width %.4f' % (k, zl, zh, hw))
low = min(mono_section(x)[1] for x in [1.16 + 0.002 * i for i in range(0, 71)])
check('monocoque x in [1.16, 1.30]: nothing lower than 0.095 (-0.2 mm read tolerance)', low >= 0.095 - 2e-4, 'lowest %.5f' % low)
rings = sorted([k for k in mono_pts if 1.05 - 1e-6 <= k <= 1.16 + 1e-6], reverse=True)          # the real vertex rings in the transition, x from 1.16 down to 1.05
zr = [min(p[2] for p in mono_pts[k]) for k in rings]
sl_r = [(zr[i + 1] - zr[i]) / (rings[i + 1] - rings[i]) for i in range(len(rings) - 1)]         # dz/dx per ring pair (x decreasing -> the underside lowers, so dz/dx > 0 ... read the sign below)
info('transition rings x %s' % [round(k, 4) for k in rings])
info('underside z at the rings %s' % [round(z, 4) for z in zr])
info('underside slope dz/dx between rings %s' % [round(q, 3) for q in sl_r])
check('underside goes down monotonically while x goes from 1.16 to 1.05', all(zr[i] >= zr[i + 1] - 1e-6 for i in range(len(zr) - 1)), 'rings %d' % len(rings))
jump = max(abs(sl_r[i + 1] - sl_r[i]) for i in range(len(sl_r) - 1))
info('largest change of the underside slope between neighbouring ring pairs: %.3f (dz per dx)' % jump)
check('no kink in the transition: the slope changes by less than 1.5 between neighbouring rings and has one sign', jump < 1.5 and all(q > 0 for q in sl_r), 'max change %.3f ; signs %s' % (jump, sorted(set(1 if q > 0 else -1 for q in sl_r))))
# end of the transition at x = 1.05: the slope must continue into the v6 part (x <= 1.05) without a jump: compare the last transition slope with the first slope after 1.05
rings_v6 = sorted([k for k in mono_pts if 0.95 - 1e-6 <= k <= 1.05 + 1e-6], reverse=True)
zv = [min(p[2] for p in mono_pts[k]) for k in rings_v6]
sl_v = [(zv[i + 1] - zv[i]) / (rings_v6[i + 1] - rings_v6[i]) for i in range(len(zv) - 1)]
info('slope after 1.05 (v6 part) %s ; last transition slope %.3f' % ([round(q, 3) for q in sl_v[:3]], sl_r[-1]))
feet = []
for x in [1.420 + 0.005 * i for i in range(9)]:
    zs = ray_z(nv, nf, x, 0.030)
    zw = ray_z(elems[0]['v'], elems[0]['faces'], x, 0.030)
    if zs and zw:
        feet.append((x, zs[0], zw[-1]))
for x, zf, zt in feet:
    info('post foot at x %.3f: post lowest z %.4f ; element-1 top surface z %.4f -> the foot is %.2f mm %s the wing surface' % (x, zf, zt, abs(zf - zt) * 1000, 'BELOW' if zf < zt else 'ABOVE'))
check('post foot never above the element-1 top surface (nothing visible on element 1)', bool(feet) and all(zf <= zt + 1e-6 for x, zf, zt in feet),
      ('sink min %.2f mm max %.2f mm' % (min((zt - zf) * 1000 for x, zf, zt in feet), max((zt - zf) * 1000 for x, zf, zt in feet))) if feet else 'no foot read')

print('\nRESULT: %s  (%d PASS, %d FAIL)' % ('ALL PASS' if all(RES) else 'FAILED', sum(RES), len(RES) - sum(RES)))
json.dump(dict(rows=rows), open(ROOT / 't035r1_step1_rows.json', 'w'), default=float, indent=1)
sys.exit(0 if all(RES) else 1)
