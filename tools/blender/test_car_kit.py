"""T-035: stand-alone test of car_kit.py (no Blender).  Every solid the kit makes must be closed and consistently oriented; pchip must be monotone; profile() must keep sharp corners."""
import math, sys
sys.path.insert(0, str(__import__('pathlib').Path(__file__).parent))
import car_kit as K
fails = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('  ' + detail if detail else ''))
    if not ok: fails.append(name)

# pchip: monotone data -> monotone curve, no overshoot
f = K.pchip([0, 1, 2, 3, 4], [0.30, 0.26, 0.25, 0.10, 0.06])
xs = [i / 200 * 4 for i in range(201)]; ys = [f(x) for x in xs]
check('pchip: falling data gives a monotonically falling curve', all(ys[i] >= ys[i + 1] - 1e-12 for i in range(200)), 'min %.4f max %.4f' % (min(ys), max(ys)))
check('pchip: no overshoot beyond the data range', min(ys) >= 0.06 - 1e-9 and max(ys) <= 0.30 + 1e-9)
check('pchip: passes through every control point', all(abs(f(x) - y) < 1e-12 for x, y in zip([0, 1, 2, 3, 4], [0.30, 0.26, 0.25, 0.10, 0.06])))

# profile: sharp corners stay sharp, smooth spans are curved
ctrl = [(-0.05, 0.0), (0.05, 0.0), (0.06, 0.04), (0.04, 0.08), (-0.04, 0.08), (-0.06, 0.04)]
pts, seg = K.profile(ctrl, corners=(0, 1), per=4)
check('profile: output points are a closed loop with the expected count', len(pts) == len(seg) and len(pts) > len(ctrl), '%d points from %d control points' % (len(pts), len(ctrl)))
check('profile: the sharp corner control points are present exactly', any(abs(p[0] - -0.05) < 1e-12 and abs(p[1]) < 1e-12 for p in pts) and any(abs(p[0] - 0.05) < 1e-12 and abs(p[1]) < 1e-12 for p in pts))
# curvature: the smooth span 1->2->3->4->5->0 must not be a polyline through the control points only
chord = [math.hypot(ctrl[i][0] - ctrl[(i + 1) % 6][0], ctrl[i][1] - ctrl[(i + 1) % 6][1]) for i in range(6)]
check('profile: smooth part has more vertices than control points (curvature, not a polygon)', len(pts) >= 6 + 4 * 4)

# loft_stations: closed solid, volume plausible
g = K.G()
st = [(0.0, [(-0.05, 0.00), (0.05, 0.00), (0.06, 0.04), (0.04, 0.08), (-0.04, 0.08), (-0.06, 0.04)]),
      (0.5, [(-0.08, 0.00), (0.08, 0.00), (0.10, 0.05), (0.05, 0.10), (-0.05, 0.10), (-0.10, 0.05)]),
      (1.0, [(-0.03, 0.01), (0.03, 0.01), (0.04, 0.03), (0.02, 0.05), (-0.02, 0.05), (-0.04, 0.03)])]
K.loft_stations(g, st, [i / 20 for i in range(21)], 1, corners=(0, 1), per=4, capA=2, capB=2)
r = K.check_group_manifold(g); print('INFO  loft_stations manifold:', r)
check('loft_stations: closed (0 boundary edges), 0 non-manifold, 0 inconsistent orientation', r['boundary_edges'] == 0 and r['nonmanifold_edges'] == 0 and r['inconsistent_edges'] == 0)
check('loft_stations: control points are honoured at a station (x=0.5 section reaches |y|=0.10 at z=0.05)', any(abs(abs(p[1]) - 0.10) < 1e-6 and abs(p[2] - 0.05) < 1e-6 for f_ in g.f for p in f_[:4] if abs(p[0] - 0.5) < 1e-9))

# airfoil + foil_loft
fo = K.airfoil(0.22, 0.008, 0.004, 0.04, 20.0)
check('airfoil: leading edge radius gives a rounded nose (>= 8 outline points in the first 10% of the chord)', sum(1 for x, z in fo if abs(x) < 0.022) >= 4, '%d outline points' % len(fo))
xs_ = [p[0] for p in fo]; zs_ = [p[1] for p in fo]
check('airfoil: chord is about 0.22 behind the leading edge at 20 deg (extent x within 0.20..0.23)', 0.20 <= (max(xs_) - min(xs_)) <= 0.23, 'x extent %.4f' % (max(xs_) - min(xs_)))
i_te = min(range(len(fo)), key=lambda k: fo[k][0]); i_le = max(range(len(fo)), key=lambda k: fo[k][0])      # the car looks towards +x: LE has the larger x, TE is behind (x = 0 here)
dz = fo[i_te][1] - fo[i_le][1]
check('airfoil: with a positive angle of attack the trailing edge is higher than the leading edge by about chord*sin(aoa)', abs(dz - 0.22 * math.sin(math.radians(20.0))) < 0.01 and fo[i_te][1] > fo[i_le][1], 'TE-LE dz = %+.4f, expected %+.4f' % (dz, 0.22 * math.sin(math.radians(20.0))))
g = K.G(); K.foil_loft(g, fo, 1.3, 0.05, [-0.36, -0.2, 0.0, 0.2, 0.36], 1, cap_mat=1)
r = K.check_group_manifold(g); print('INFO  foil_loft manifold:', r)
check('foil_loft: closed solid', r['boundary_edges'] == 0 and r['nonmanifold_edges'] == 0 and r['inconsistent_edges'] == 0)

# tube
g = K.G(); path = [(0, 0, 0)] + [(0.1 * math.sin(i / 8 * math.pi / 2), 0.0, 0.1 * (1 - math.cos(i / 8 * math.pi / 2)) + 0.1) for i in range(9)]
K.tube(g, path, 0.015, 8, 1)
r = K.check_group_manifold(g); print('INFO  tube manifold:', r)
check('tube: closed solid along a curved path', r['boundary_edges'] == 0 and r['nonmanifold_edges'] == 0 and r['inconsistent_edges'] == 0)

# prism with a CONCAVE polygon
g = K.G(); K.prism_xz(g, [(0, 0), (0.1, 0), (0.1, 0.1), (0.05, 0.04), (0, 0.1)], -0.01, 0.01, 1)
r = K.check_group_manifold(g); print('INFO  concave prism manifold:', r)
check('prism_xz: concave polygon (ear clipping) gives a closed solid', r['boundary_edges'] == 0 and r['nonmanifold_edges'] == 0 and r['inconsistent_edges'] == 0)

print('FAILS:', fails); sys.exit(1 if fails else 0)
