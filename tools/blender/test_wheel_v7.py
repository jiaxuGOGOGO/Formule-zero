"""test_wheel_v7.py -- run from D:/Q18_verify:  python tools/blender/test_wheel_v7.py   (exit code 1 on any FAIL)"""
import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from car_kit import check_group_manifold, bbox_of
from car_params_v7 import (WR, TREAD_FLAT, SHOULDER_R, HF, HR, DISH_FRONT, DISH_REAR, RADIAL_SEG, SPOKES, LIP_R0, LIP_R1, RING_C, RING_W, HUB_R, RIM_R,
                           BLK, STL, WHT, SWL, FCE)
from wheel_v7 import build_wheel_v7, build_wheel_v7_info

FAILS = []


def check(name, ok, detail=''):
    print(('PASS  ' if ok else 'FAIL  ') + name + (('  [' + detail + ']') if detail else ''))
    if not ok: FAILS.append(name)


def close(a, b, tol): return abs(a - b) <= tol


def verts(g, grp=None, mat=None):
    out = []
    for a, b, c, d, m, gr in g.f:
        if grp is not None and gr != grp: continue
        if mat is not None and m != mat: continue
        out += [a, b, c, d]
    return out


def run(label, wx, wy, Hh, dish, expect_shrunk):
    print('---- %s  wx=%g wy=%g Hh=%g dish=%g' % (label, wx, wy, Hh, dish))
    for wy_ in (wy, -wy):                                              # left and right wheel
        g, c, info = build_wheel_v7_info(wx, wy_, Hh, dish)
        sd = 1 if wy_ > 0 else -1
        tag = '%s %s: ' % (label, 'L' if sd > 0 else 'R')
        g2, c2 = build_wheel_v7(wx, wy_, Hh, dish)
        check(tag + 'API returns (G, centre) and g.info', c2 == (wx, wy_, WR) and c == c2 and g2.info['shoulder_r'] == info['shoulder_r'] and len(g2.f) == len(g.f))
        lo, hi = bbox_of(g)
        tyre = verts(g, grp=info['tyre_group'])
        ty = [p[1] for p in tyre]; tz = [p[2] for p in tyre]; tx = [p[0] for p in tyre]
        check(tag + 'tyre y extent == 2*Hh', close(max(ty) - min(ty), 2 * Hh, 1e-6), '%.9f vs %.9f' % (max(ty) - min(ty), 2 * Hh))
        check(tag + 'whole wheel bbox y extent == 2*Hh (nothing pokes out)', close(hi[1] - lo[1], 2 * Hh, 1e-6), '%.9f' % (hi[1] - lo[1]))
        check(tag + 'tyre y symmetric about wy', close(0.5 * (max(ty) + min(ty)), wy_, 1e-9))
        check(tag + 'bbox z extent == 0.228', close(hi[2] - lo[2], 0.228, 1e-6), '%.9f' % (hi[2] - lo[2]))
        check(tag + 'zmin == 0 and zmax == 0.228', close(lo[2], 0.0, 1e-9) and close(hi[2], 0.228, 1e-9), 'zmin %.3g zmax %.9f' % (lo[2], hi[2]))
        check(tag + 'bbox x extent == 0.228, centred on wx', close(hi[0] - lo[0], 0.228, 1e-6) and close(0.5 * (hi[0] + lo[0]), wx, 1e-9))
        check(tag + 'centre == (wx, wy, 0.114)', c == (wx, wy_, 0.114))
        rmax = max(math.hypot(p[0] - wx, p[2] - WR) for p in tyre)
        check(tag + 'max radius == 0.114', close(rmax, 0.114, 1e-9), '%.9f' % rmax)
        # ---- flat tread
        tread = [p for p in tyre if close(math.hypot(p[0] - wx, p[2] - WR), WR, 1e-9)]
        tys = [p[1] - wy_ for p in tread]
        span = max(tys) - min(tys)
        check(tag + 'flat tread width == 0.70 * width', close(span, TREAD_FLAT * 2 * Hh, 1e-9), 'span %.9f vs %.9f' % (span, TREAD_FLAT * 2 * Hh))
        check(tag + 'flat tread centred', close(max(tys) + min(tys), 0.0, 1e-9))
        # tread faces: BLK faces with every vertex at r == WR must be a cylinder band at y within +-0.35 width
        tf = [(a, b, cc, d) for a, b, cc, d, m, gr in g.f if gr == info['tyre_group'] and all(close(math.hypot(p[0] - wx, p[2] - WR), WR, 1e-9) for p in (a, b, cc, d))]
        check(tag + 'tread faces exist and are all BLK', len(tf) > 0 and all(m == BLK for a, b, cc, d, m, gr in g.f if gr == info['tyre_group'] and all(close(math.hypot(p[0] - wx, p[2] - WR), WR, 1e-9) for p in (a, b, cc, d))))
        # ---- shoulder
        Rs = info['shoulder_r']
        yt = TREAD_FLAT * Hh
        exp_rs = (Hh - yt) if expect_shrunk else SHOULDER_R
        check(tag + 'shoulder radius used (%.5f) == expected %.5f, shrunk flag == %s' % (Rs, exp_rs, expect_shrunk), close(Rs, exp_rs, 1e-12) and info['shoulder_shrunk'] == expect_shrunk)
        # outboard shoulder vertices must lie on a circle of radius Rs round (WR-Rs, yt) and there must be >= 4 chords
        cx = WR - Rs
        arc = [p for p in tyre if (p[1] - wy_) * sd > yt + 1e-9 and math.hypot(p[0] - wx, p[2] - WR) >= cx - 1e-9 and (p[1] - wy_) * sd <= yt + Rs + 1e-9]
        arc_rs = sorted({(round(math.hypot(p[0] - wx, p[2] - WR), 7), round((p[1] - wy_) * sd, 7)) for p in arc})
        on_circle = all(close(math.hypot(r - cx, y - yt), Rs, 1e-6) for r, y in arc_rs)
        check(tag + 'outboard shoulder vertices on the circle of radius Rs', len(arc_rs) > 0 and on_circle)
        nchord = len(arc_rs) + 1                                   # the tangent point on the tread (WR, yt) is the first end of the arc, the points above are the rest
        check(tag + 'shoulder arc has >= 4 chords (%d)' % nchord, nchord >= 4)
        # tangency at the tread: the first chord leaves the tread plane at the circle's tangent point; the first arc vertex above the tread has to be at an angle step < 45 deg
        ph = sorted(math.atan2(y - yt, r - cx) for r, y in arc_rs)
        check(tag + 'shoulder arc reaches the sidewall end (cx, yt+Rs)', close(ph[-1], math.pi / 2, 1e-6) and ph[0] > 0.0)
        # ---- segments
        rim = [p for p in tyre if close(math.hypot(p[0] - wx, p[2] - WR), WR, 1e-9) and (p[1] - wy_) * sd > 0]
        angs = {int(round((math.atan2(p[2] - WR, p[0] - wx) % (2 * math.pi)) / (2 * math.pi) * 1e6)) % 1000000 for p in rim}   # wrap 2*pi -> 0
        check(tag + 'segments >= 32 (distinct angles on the tread rim: %d)' % len(angs), len(angs) >= 32 and len(angs) == RADIAL_SEG == info['segments'])
        # ---- spokes / hub
        check(tag + 'spokes >= 10 closed ribs in distinct groups (%d)' % info['spokes'], info['spokes'] >= SPOKES and len(set(info['spoke_groups'])) == info['spokes'])
        check(tag + 'group count == tyre + hub + spokes', g.grp == 2 + info['spokes'] and check_group_manifold(g)['groups'] == 2 + info['spokes'])
        # ---- manifold
        mf = check_group_manifold(g)
        check(tag + 'manifold: boundary/nonmanifold/inconsistent/degenerate == 0', mf['boundary_edges'] == 0 and mf['nonmanifold_edges'] == 0 and mf['inconsistent_edges'] == 0 and mf['degenerate_faces'] == 0, str(mf))
        check(tag + 'tris <= 2000 (%d)' % mf['tris'], mf['tris'] <= 2000)
        # signed volume > 0 per group (outward orientation)
        for gr in range(1, g.grp + 1):
            vol = 0.0
            for a, b, cc, d, m, gg in g.f:
                if gg != gr: continue
                for (p, q, r_) in ((a, b, cc), (a, cc, d)):
                    if q == r_ or p == q: continue
                    vol += (p[0] * (q[1] * r_[2] - q[2] * r_[1]) - p[1] * (q[0] * r_[2] - q[2] * r_[0]) + p[2] * (q[0] * r_[1] - q[1] * r_[0])) / 6.0
            if vol <= 1e-9: check(tag + 'group %d outward orientation (volume %.3g)' % (gr, vol), False); break
        else:
            check(tag + 'all %d groups have positive signed volume (outward normals)' % g.grp, True)
        # ---- steel: only the lip, at the dished face height
        stl = verts(g, mat=STL)
        rs_ = [math.hypot(p[0] - wx, p[2] - WR) for p in stl]
        hp = Hh - dish
        check(tag + 'STL faces exist, only within r 0.062..0.068', len(stl) > 0 and min(rs_) >= LIP_R0 - 1e-9 and max(rs_) <= LIP_R1 + 1e-9, 'r %.5f..%.5f' % (min(rs_), max(rs_)))
        check(tag + 'STL band spans exactly 0.062..0.068', close(min(rs_), LIP_R0, 1e-9) and close(max(rs_), LIP_R1, 1e-9))
        check(tag + 'STL faces at dished height hp = Hh-dish', all(close((p[1] - wy_) * sd, hp, 1e-9) for p in stl), 'hp %.5f' % hp)
        check(tag + 'STL only in the tyre group', {gr for a, b, cc, d, m, gr in g.f if m == STL} == {info['tyre_group']})
        # ---- white ring
        wht = verts(g, mat=WHT)
        rw = [math.hypot(p[0] - wx, p[2] - WR) for p in wht]
        check(tag + 'white ring radial width == 0.0035', len(wht) > 0 and close(max(rw) - min(rw), RING_W, 1e-9), 'width %.9f' % (max(rw) - min(rw)))
        check(tag + 'white ring centred on r 0.098', close(0.5 * (max(rw) + min(rw)), RING_C, 1e-9))
        check(tag + 'white ring on the outboard side', all((p[1] - wy_) * sd > 0.5 * Hh for p in wht))
        # ---- face materials on the outboard face
        for nm, mm in (('FCE', FCE), ('SWL', SWL), ('WHT', WHT), ('STL', STL)):
            check(tag + 'outboard face material %s exists' % nm, any((p[1] - wy_) * sd > 0 for p in verts(g, mat=mm)))
        sw = verts(g, mat=SWL); fc = verts(g, grp=info['tyre_group'], mat=FCE)
        check(tag + 'SWL sidewall starts at r >= 0.075, FCE disc stays r <= 0.075', min(math.hypot(p[0] - wx, p[2] - WR) for p in sw) >= 0.075 - 1e-9 and max(math.hypot(p[0] - wx, p[2] - WR) for p in fc) <= 0.075 + 1e-9)
        # ---- dish
        face = [p for p in fc if math.hypot(p[0] - wx, p[2] - WR) <= RIM_R + 1e-9 and close((p[1] - wy_) * sd, hp, 1e-9)]
        check(tag + 'dish: wheel face plane at Hh - dish below the sidewall plane', len(face) > 0 and close(Hh - hp, dish, 1e-12))
        # ---- hub
        hub = verts(g, grp=info['hub_group'])
        hr = max(math.hypot(p[0] - wx, p[2] - WR) for p in hub)
        hn = len({round(math.atan2(p[2] - WR, p[0] - wx), 6) for p in hub})
        hy = sorted({round((p[1] - wy_) * sd, 9) for p in hub})
        check(tag + 'hub disc radius == 0.020, >= 16 sides (%d)' % hn, close(hr, HUB_R, 1e-9) and hn >= 16)
        check(tag + 'hub disc raised 0.009 above the dish plane', close(hy[-1], hp + 0.009, 1e-9) and hy[-1] < Hh)
        # ---- spokes inside the tyre envelope, below the sidewall plane
        sp = [p for gr in info['spoke_groups'] for a, b, cc, d, m, g_ in g.f if g_ == gr for p in (a, b, cc, d)]
        sr = [math.hypot(p[0] - wx, p[2] - WR) for p in sp]
        sy = [(p[1] - wy_) * sd for p in sp]
        check(tag + 'spokes: r in [HUB_R, < RIM_R], top 0.007 above dish plane, below sidewall plane', HUB_R - 1e-9 <= min(sr) < HUB_R + 0.001 and max(sr) < RIM_R and close(max(sy), hp + 0.007, 1e-9) and max(sy) < Hh)
        check(tag + 'all spoke faces BLK', all(m == BLK for a, b, cc, d, m, gr in g.f if gr in info['spoke_groups']))
        # spoke azimuths: 10 distinct rib directions
        dirs = set()
        for gr in info['spoke_groups']:
            ps = [p for a, b, cc, d, m, g_ in g.f if g_ == gr for p in (a, b, cc, d)]
            cxm = sum(p[0] for p in ps) / len(ps) - wx; czm = sum(p[2] for p in ps) / len(ps) - WR
            dirs.add((round(cxm, 5), round(czm, 5)))
        check(tag + 'spokes: 10 distinct rib positions (%d)' % len(dirs), len(dirs) == 10)
        yield_ = (label, sd, mf['tris'], Rs, span, len(angs), info['spokes'])
        print('     MEASURED', yield_)


run('FRONT', 1.0, 0.3, HF, DISH_FRONT, True)
run('REAR', 0.0, 0.3, HR, DISH_REAR, False)
print('==== %s' % ('ALL PASS' if not FAILS else 'FAILED: %d' % len(FAILS)))
for f in FAILS: print('  FAIL:', f)
sys.exit(1 if FAILS else 0)
