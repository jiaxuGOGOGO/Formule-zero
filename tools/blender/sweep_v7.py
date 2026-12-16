"""sweep_v7.py -- T-035r1 step 1: full-travel sweeps with exact 3D nearest distances (Blender BVHTree on the EXPORTED OBJ solids).  Run (repo root):
    D:/blender/blender.exe -b --factory-startup --python tools/blender/sweep_v7.py
Writes t035r1_sweep.json and prints a summary.

A. FW_FLAP 0..0.3 rad about its pivot (axis = car y).  'opens' = the trailing edge rises (angle of attack grows); the opposite sign is swept too as a control.
   Minimum distance of the rotated flap to: element 4, the two end plates, the posts, the nose body (nose solid), every other BODY solid, the front tyres.
B. Front wheels steered -0.4636 .. +0.4636 rad about the vertical axis through the wheel centre (x = 1, y = +-0.3), with FW_FLAP at 0 and at 0.3 rad:
   minimum distance of each front tyre to: each of the 5 wing elements (the flap in its rotated position), the end plates, the nose solid (cone + posts), and 'the rest of the body'.
Distances are surface-to-surface: for two triangle meshes, min over vertices of A of the BVH nearest distance to B, and vice versa (exact for convex-ish well-sampled meshes; the meshes here are dense).
"""
import bpy, bmesh, math, json, sys
from pathlib import Path
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
FIX = HERE / 'fixtures_v7'


def read_obj(path):
    v = []
    f = []
    for line in Path(path).read_text().splitlines():
        t = line.split()
        if not t:
            continue
        if t[0] == 'v':
            v.append(Vector((float(t[3]), float(t[1]), float(t[2]))))      # OBJ (x_o, y_o, z_o) -> car (z_o, x_o, y_o)
        elif t[0] == 'f':
            f.append([int(c.split('/')[0]) - 1 for c in t[1:]])
    return v, f


def comps(v, f):
    par = list(range(len(v)))

    def find(a):
        while par[a] != a:
            par[a] = par[par[a]]
            a = par[a]
        return a
    for fa in f:
        for i in range(1, len(fa)):
            par[find(fa[i])] = find(fa[0])
    d = {}
    for i, fa in enumerate(f):
        d.setdefault(find(fa[0]), []).append(i)
    return list(d.values())


def split_components(v, f):
    out = []
    for c in comps(v, f):
        idx = sorted({i for fi in c for i in f[fi]})
        m = {o: n for n, o in enumerate(idx)}
        out.append(([v[i] for i in idx], [[m[i] for i in f[fi]] for fi in c]))
    return out


def bvh(v, f):
    tris = []
    for fa in f:
        for t in range(1, len(fa) - 1):
            tris.append((fa[0], fa[t], fa[t + 1]))
    return BVHTree.FromPolygons([tuple(p) for p in v], tris)


def tri_list(v, f):
    return [(fa[0], fa[t], fa[t + 1]) for fa in f for t in range(1, len(fa) - 1)]


def min_dist(vA, tree_B, vB=None, tree_A=None):
    """min distance between two surfaces: vertices of A to surface B, and (if given) vertices of B to surface A"""
    best = (9.0, None)
    for p in vA:
        loc, n, i, d = tree_B.find_nearest(p)
        if loc is not None and d < best[0]:
            best = (d, tuple(p))
    if vB is not None:
        for p in vB:
            loc, n, i, d = tree_A.find_nearest(p)
            if loc is not None and d < best[0]:
                best = (d, tuple(p))
    return best


def rot_y(pts, pivot, ang):
    """rotation about the car y axis through `pivot` by `ang` (positive: the trailing edge (-x side) goes UP, the nose goes down)"""
    c, s = math.cos(ang), math.sin(ang)
    out = []
    for p in pts:
        x, z = p.x - pivot[0], p.z - pivot[2]
        # a point behind the pivot (x < 0) must go up for ang > 0:  z' = z - s*x*(+1) when x negative -> z' = z + s*|x|
        xr = x * c + z * s
        zr = -x * s + z * c
        out.append(Vector((pivot[0] + xr, p.y, pivot[2] + zr)))
    return out


def rot_z(pts, centre, ang):
    c, s = math.cos(ang), math.sin(ang)
    return [Vector((centre[0] + (p.x - centre[0]) * c - (p.y - centre[1]) * s, centre[1] + (p.x - centre[0]) * s + (p.y - centre[1]) * c, p.z)) for p in pts]


def main():
    rep = json.loads((CAR / 'geometry_report_v7.json').read_text(encoding='utf-8'))
    pv = rep['parts']['FW_FLAP']['pivot_carlocal']
    # solids
    fv_, ff_ = read_obj(CAR / 'q18_car_v7_FW_FLAP.obj')
    fv = [p + Vector(pv) for p in fv_]
    wing_v, wing_f = read_obj(FIX / 'front_wing.obj')
    parts = split_components(wing_v, wing_f)
    elems = []
    plates = []
    for v, f in parts:
        ys = [p.y for p in v]
        (elems if max(ys) - min(ys) > 0.25 else plates).append((v, f))
    elems.sort(key=lambda e: -max(p.x for p in e[0]))                      # front to back: element 1..4
    nose_v, nose_f = read_obj(FIX / 'nose.obj')
    # separate the posts from the nose body: components of the nose solid
    nparts = split_components(nose_v, nose_f)
    nose_body = max(nparts, key=lambda c: len(c[1]))
    posts = [c for c in nparts if c is not nose_body]
    others = {}
    for nm in ('monocoque', 'airbox', 'floor', 'pod_L', 'pod_R', 'pod_extras_L', 'pod_extras_R', 'suspension', 'halo', 'turning_vanes'):
        v, f = read_obj(FIX / (nm + '.obj'))
        others[nm] = (v, f)
    print('solids: elements in BODY %d, end plates %d, nose components %d (body %d faces + %d posts)' % (len(elems), len(plates), len(nparts), len(nose_body[1]), len(posts)))
    out = dict(pivot=pv, flap_sweep={}, steer_sweep={})

    # ---------- A. flap sweep
    static = {'element4': elems[3], 'plate_L': plates[0], 'plate_R': plates[1], 'nose_body': nose_body}
    for i, pst in enumerate(posts):
        static['post%d' % (i + 1)] = pst
    for nm, vf in others.items():
        static['BODY:' + nm] = vf
    trees = {k: bvh(v, f) for k, (v, f) in static.items()}
    # front tyres from the exported wheel files
    wheel = {}
    for nm in ('WHEEL_FL', 'WHEEL_FR'):
        wv, wf = read_obj(CAR / ('q18_car_v7_' + nm + '.obj'))
        wp = rep['parts'][nm]['pivot_carlocal']
        wheel[nm] = ([p + Vector(wp) for p in wv], wf)
    for nm, (v, f) in wheel.items():
        trees[nm] = bvh(v, f)
        static[nm] = (v, f)
    flap_tris = tri_list(fv, ff_)
    for sign, label in ((1, 'opens (TE up)'), (-1, 'closes (TE down, control)')):
        rows = []
        angs = sorted({round(0.01 * i, 4) for i in range(0, 31)} | {round(0.3 * k / 60, 5) for k in range(61)})
        for a in angs:
            rv = rot_y(fv, pv, sign * a)
            tf = BVHTree.FromPolygons([tuple(p) for p in rv], flap_tris)
            r = dict(angle=a)
            for k, (v, f) in static.items():
                d, p = min_dist(rv, trees[k], v, tf)
                r[k] = (d, p)
            rows.append(r)
        keys = list(static.keys())
        worst = {}
        for k in keys:
            m = min(rows, key=lambda r: r[k][0])
            worst[k] = dict(min_mm=round(m[k][0] * 1000, 3), at_angle=m['angle'], point=[round(x, 4) for x in m[k][1]])
        top_open = max(p.z for p in rot_y(fv, pv, sign * 0.3))
        xmax_open = max(p.x for p in rot_y(fv, pv, sign * 0.3)); xmin_open = min(p.x for p in rot_y(fv, pv, sign * 0.3))
        out['flap_sweep'][label] = dict(worst=worst, top_z_at_0p3=round(top_open, 5), x_range_at_0p3=[round(xmin_open, 5), round(xmax_open, 5)],
                                        z_range_at_0p3=[round(min(p.z for p in rot_y(fv, pv, sign * 0.3)), 5), round(top_open, 5)], n_angles=len(angs))
        print('FLAP %s: top at 0.3 rad %.4f x %.4f..%.4f' % (label, top_open, xmin_open, xmax_open))
        for k, w in sorted(worst.items(), key=lambda kv: kv[1]['min_mm']):
            print('   closest to %-22s %8.3f mm at %.4f rad  point %s' % (k, w['min_mm'], w['at_angle'], w['point']))

    # ---------- B. steering sweep (front tyres), flap closed and open
    for flap_open in (0.0, 0.3):
        rv = rot_y(fv, pv, flap_open)
        rtri = tri_list(fv, ff_)
        ftree = BVHTree.FromPolygons([tuple(p) for p in rv], rtri)
        obst = {}
        for i, (v, f) in enumerate(elems):
            obst['element%d' % (i + 1)] = (v, f)
        obst['element5(flap@%.1f)' % flap_open] = (rv, ff_)
        obst['plate_L'] = plates[0]
        obst['plate_R'] = plates[1]
        obst['nose_body'] = nose_body
        for i, pst in enumerate(posts):
            obst['post%d' % (i + 1)] = pst
        otrees = {k: (ftree if k.startswith('element5') else bvh(v, f)) for k, (v, f) in obst.items()}
        steer = sorted({round(0.02 * i - 0.4636, 5) for i in range(0, 47)} | {-0.4636, 0.4636, 0.0} | {round(-0.4636 + 0.4636 * k / 12, 5) for k in range(0, 25)})
        steer = [a for a in steer if -0.4636 - 1e-9 <= a <= 0.4636 + 1e-9]
        # rest of the body (everything that is not wing / nose / wheels): include in the clearance as 'body'
        rest = {}
        for nm, (v, f) in others.items():
            rest[nm] = (v, bvh(v, f))
        res = {}
        for wn, wc in (('WHEEL_FL', (1.0, 0.3)), ('WHEEL_FR', (1.0, -0.3))):
            wv, wf = wheel[wn]
            sub = {}
            for a in steer:
                rw = rot_z(wv, wc, a)
                wtree = BVHTree.FromPolygons([tuple(p) for p in rw], tri_list(wv, wf))
                for k, (v, f) in obst.items():
                    d, p = min_dist(rw, otrees[k], v, wtree)
                    if k not in sub or d < sub[k][0]:
                        sub[k] = (d, a, p)
                for k, (v, tr) in rest.items():
                    d, p = min_dist(rw, tr)
                    kk = 'BODY:' + k
                    if kk not in sub or d < sub[kk][0]:
                        sub[kk] = (d, a, p)
            res[wn] = {k: dict(min_mm=round(d * 1000, 3), at_steer=a, point=[round(x, 4) for x in p]) for k, (d, a, p) in sub.items()}
            print('STEER sweep, flap %.1f, %s (%d angles):' % (flap_open, wn, len(steer)))
            for k, w in sorted(res[wn].items(), key=lambda kv: kv[1]['min_mm'])[:8]:
                print('   closest to %-22s %8.2f mm at steer %+.4f  point %s' % (k, w['min_mm'], w['at_steer'], w['point']))
        out['steer_sweep']['flap_%.1f' % flap_open] = res
    # ---------- C. front suspension attachment points: the inboard ends of the 4 front rods per side (body_v7.build_suspension), distance to the monocoque surface
    mono_v, mono_f = others['monocoque']
    mtree = bvh(mono_v, mono_f)
    pts_in = ((1.045, 0.054, 0.090), (0.955, 0.058, 0.094), (1.040, 0.054, 0.060), (0.960, 0.058, 0.064))
    att = []
    for sd in (1, -1):
        for (x, y, z) in pts_in:
            P = Vector((x, sd * y, z))
            loc, n, i, d = mtree.find_nearest(P)
            # inside / outside by a ray cast along +z and -z parity is unreliable on a lofted shell; use the signed side: the normal of the nearest face vs the vector to the point
            inside = (P - loc).dot(n) < 0
            # parity test: count crossings of a ray along +y direction away from the centre line
            cnt = 0
            o = P.copy(); dvec = Vector((0, 1 if sd > 0 else -1, 0))
            for k in range(40):
                hit, hn, hi, hd = mtree.ray_cast(o, dvec)
                if hit is None:
                    break
                cnt += 1
                o = hit + dvec * 1e-5
            att.append(dict(point=[x, sd * y, z], distance_to_surface_mm=round(d * 1000, 3), nearest=[round(c, 4) for c in loc], crossings_along_outward_y=cnt, inside_by_parity=(cnt % 2 == 1), inside_by_normal=bool(inside)))
    out['suspension_attachment'] = att
    print('SUSPENSION attachment points (front, 4 per side) vs the monocoque surface:')
    for a_ in att:
        print('   point %s  distance to the shell surface %.3f mm  nearest %s  crossings outward %d  inside(parity) %s' % (a_['point'], a_['distance_to_surface_mm'], a_['nearest'], a_['crossings_along_outward_y'], a_['inside_by_parity']))
    (ROOT / 't035r1_sweep.json').write_text(json.dumps(out, indent=1), encoding='utf-8')
    print('written t035r1_sweep.json')


main()
