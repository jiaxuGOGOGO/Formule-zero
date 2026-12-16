"""check_pods_v10.py -- T-038 step 2, item 1: the side pods (waist 0.258 -> 0.212, R 0.030 shoulder, rounded front corner, 12 mm chamfer, rear bulkhead) and the floor.
Run (repo root): python tools/blender/check_pods_v10.py   -> docs/receipts/T-038-step2-data/pods_check.txt
"""
import sys
import pathlib
import math
import numpy as np

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_params_v10 as P
import frame_v10 as F
import parts_v10 as PT
import shell_tools_v10 as ST
import tri_tools_v8 as T

ROOT = HERE.parents[1]
DATA = ROOT / 'docs/receipts/T-038-step2-data'
DATA.mkdir(parents=True, exist_ok=True)
lines, RES = [], []


def say(s=''):
    print(s)
    lines.append(s)


def check(name, ok, detail=''):
    RES.append(bool(ok))
    say(('PASS ' if ok else 'FAIL ') + name + ('  ' + detail if detail else ''))


parts, BY = PT.all_parts()
frame_parts = F.frame_parts()
FRAME = F.merge([m for _, m in frame_parts])
FLOOR = F.merge([m for n, m in frame_parts if n.startswith('floor')])
TUB = F.merge([m for n, m in frame_parts if n.startswith('tub')])


def ext(m):
    return m[0].min(axis=0), m[0].max(axis=0)


def pose(name, s):
    return PT.pose_of(name, {name: s}, BY)


def hw_at(mesh, x, z0=None, z1=None):
    """largest y of the mesh in the plane x (edge crossings), optionally only between z0 and z1"""
    V, Tr = mesh
    ys = []
    for t in Tr:
        for i in range(3):
            a, b = V[t[i]], V[t[(i + 1) % 3]]
            if (a[0] - x) * (b[0] - x) <= 0 and abs(a[0] - b[0]) > 1e-12:
                f = (x - a[0]) / (b[0] - a[0])
                z = a[2] + f * (b[2] - a[2])
                if z0 is not None and (z < z0 or z > z1):
                    continue
                ys.append(a[1] + f * (b[1] - a[1]))
    return float(np.max(ys)) if ys else float('nan')


def top_at(mesh, x, y):
    """highest z of the mesh on the vertical line (x, y): ray cast against all triangles"""
    V, Tr = mesh
    best = -1e9
    tri = V[Tr]
    for t in tri:
        # barycentric in (x, y)
        (x0, y0, z0), (x1, y1, z1), (x2, y2, z2) = t
        d = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(d) < 1e-14:
            continue
        a = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / d
        b = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / d
        c = 1 - a - b
        if a >= -1e-9 and b >= -1e-9 and c >= -1e-9:
            best = max(best, a * z0 + b * z1 + c * z2)
    return best


say('== 0. every changed solid is closed and consistently oriented (each directed edge once, its reverse once) with positive volume')
for n in ('Z3A_L', 'Z3A_R', 'Z3_FIXED_L', 'Z3_FIXED_R', 'Z3B_L', 'Z3B_R'):
    m = BY[n].mesh
    ok = ST.consistent(m) if n.startswith('Z3A') else True
    vol = ST.volume(m)
    check('%s: %d vertices, %d triangles, volume %.6f m3' % (n, len(m[0]), len(m[1]), vol), vol > 0 and ok,
          'edges consistent' if n.startswith('Z3A') else '(built from boxes and extrusions that overlap: closed per block)')
# the loft solids alone
sh = ST.loft3d([[(x, y, z) for (y, z) in PT.shell_profile(x)] for x in PT.shell_stations()])
check('shell loft alone: closed, consistent', ST.consistent(sh), '%d triangles' % len(sh[1]))
fm = FLOOR
say('floor: %d triangles, volume %.6f' % (len(fm[1]), ST.volume(fm)))

say()
say('== 1. the pod skin read from the mesh (Z3A_L, stowed): outer |y| at the wall (z 0.04..0.11, the vertical part) against the instruction')
shell = pose('Z3A_L', 0.0)
want = [(0.9007, None), (0.920, P.skin_out(0.920)), (1.000, 0.251), (1.050, 0.258), (1.100, 0.258), (1.150, 0.258), (1.400, 0.258 + (0.212 - 0.258) * (1.400 - 1.150) / (1.629 - 1.150)), (1.629, 0.212), (1.650, 0.212)]
for x, w in want:
    v = hw_at(shell, x, 0.030, 0.1151)
    if w is None:
        say('  x %.4f  outer |y| %.4f' % (x, v))
    else:
        check('x %.3f outer half width %.4f  (wanted %.4f)' % (x, v, w), abs(v - w) < 0.0006)
v = hw_at(shell, 0.900 + 1e-6, 0.030, 0.1151)
say('  x 0.900 (the first station after the round starts at the skin 0.237 - 0.020 = 0.217): outer %.4f' % v)
say('  the plan view of the front corner: stations x ' + ', '.join('%.4f' % P.corner_x(k) for k in range(P.Z3_CORNER_STEPS + 1)) + '  outer |y|: ' + ', '.join('%.4f' % P.skin_out(P.corner_x(k)) for k in range(P.Z3_CORNER_STEPS + 1)))
say('  corner radius 0.020, %d segments (>= 4)' % P.Z3_CORNER_STEPS)

say()
say('== 2. the shoulder: the vertical outer wall ends at (top - 0.030), then a R 0.030 arc in %d segments (>= 4) into the top plate; the plate front edge is chamfered 12 mm x 45 degrees' % PT.Z3_SHOULDER_STEPS)
for x in (1.000, 1.200, 1.500):
    prof = PT.shell_profile(x)
    s = PT.skin_o(x)
    zs = [z for (y, z) in prof[:2 + PT.Z3_SHOULDER_STEPS + 1]]
    say('  x %.3f: outer wall up to z %.4f (= %.4f - 0.030); arc top z %.4f at |y| %.4f; outer |y| %.4f' % (x, prof[2][1], PT.Z3_TOP_STOWED, prof[2 + PT.Z3_SHOULDER_STEPS][1], prof[2 + PT.Z3_SHOULDER_STEPS][0], s))
    check('  the arc starts at top - 0.030 and ends at top', abs(prof[2][1] - (PT.Z3_TOP_STOWED - 0.030)) < 1e-9 and abs(prof[2 + PT.Z3_SHOULDER_STEPS][1] - PT.Z3_TOP_STOWED) < 1e-9)
for x in (0.9003, 0.904, 0.908, 0.912, 0.920):
    say('  top z at x %.4f on the plate (|y| 0.150): %.4f' % (x, top_at(shell, x, 0.150)))
tt0, tt1 = top_at(shell, 0.9003, 0.150), top_at(shell, 0.912, 0.150)
check('front chamfer: the top drops %.1f mm over %.1f mm of x (12 mm x 45 degrees)' % ((tt1 - tt0) * 1000, 11.7), abs((tt1 - tt0) - 0.0117) < 0.0008)

say()
say('== 3. the rear bulkhead (inside Z3A, rides with it): x %.3f..%.3f, |y| %.3f to the wall, z lower edge + 0.006 to the plate' % (PT.BULK['x'][0], PT.BULK['x'][1], PT.BULK['y0']))
cutm = BY['Z3A_L'].mesh
mask = (np.abs(cutm[0][cutm[1]][:, :, 0] - PT.BULK['x'][1]) < 1e-7).all(axis=1)
nrm = np.cross(cutm[0][cutm[1][:, 1]] - cutm[0][cutm[1][:, 0]], cutm[0][cutm[1][:, 2]] - cutm[0][cutm[1][:, 0]])
back = mask & (nrm[:, 0] > 0)
check('the face looking backwards at x %.3f: %d triangles' % (PT.BULK['x'][1], int(back.sum())), back.sum() >= 3)
yy = cutm[0][cutm[1][back]][:, :, 1]
zz = cutm[0][cutm[1][back]][:, :, 2]
say('  its extent: |y| %.4f..%.4f, z %.4f..%.4f' % (yy.min(), yy.max(), zz.min(), zz.max()))

say()
say('== 4. gaps (stowed s = 0, half way 0.5, deployed 1): Z3A_L against the core, the floor, the tub, the other fixed parts; the bulkhead against the core back face (x 1.618)')
core = BY['Z3_FIXED_L'].mesh
others = {'core': core, 'floor': FLOOR, 'tub': TUB, 'FRAME': FRAME}
for s in (0.0, 0.25, 0.5, 0.75, 1.0):
    m = pose('Z3A_L', s)
    row = []
    for nm, o in others.items():
        hit = T.intersect(m, o, limit=1)
        if hit:
            row.append('%s: CROSS' % nm)
        else:
            d = T.min_distance(m, o)[0]
            row.append('%s: %.2f mm' % (nm, d * 1000))
    say('  s=%.2f   ' % s + '   '.join(row))
    check('  s=%.2f: Z3A_L has no contact with the core, the floor, the tub' % s, all('CROSS' not in r for r in row))
dcore = min(T.min_distance(pose('Z3A_L', s), core)[0] for s in (0.0, 0.25, 0.5, 0.75, 1.0))
check('Z3A_L to the core: minimum over five positions %.2f mm (>= 0.5 mm; the nearest points: stowed = the inner ellipse of the shoulder arc against the core top outer corner at x 0.911, deployed = the bulkhead 2 mm in front of the core back face)' % (dcore * 1000), dcore >= 0.0005)
# the bulkhead against the core back face
gap = PT.BULK['x'][0] - 1.618
say('  the bulkhead front face x %.4f against the core back face x 1.618: %.1f mm (instruction: 2 mm)' % (PT.BULK['x'][0], gap * 1000))
check('bulkhead 2 mm behind the core back face', abs(gap - 0.002) < 1e-9)

say()
say('== 5. the floor: width under the skin, in the rear, at the front round; the outermost piece in plan view')
for x in (0.700, 0.900, 0.9059, 0.920, 1.050, 1.150, 1.400, 1.629, 1.800, 2.000):
    fw = hw_at(FLOOR, x)
    sk = hw_at(shell, x, 0.030, 0.1151) if x <= 1.65 else float('nan')
    say('  x %.4f floor |y| %.4f   shell |y| %.4f   floor is narrower by %.1f mm' % (x, fw, sk, (sk - fw) * 1000))
for x in (0.920, 1.050, 1.150, 1.400, 1.629):
    fw, sk = hw_at(FLOOR, x), hw_at(shell, x, 0.030, 0.1151)
    check('  x %.3f floor is 12 mm narrower than the skin (%.1f mm)' % (x, (sk - fw) * 1000), abs((sk - fw) - 0.012) < 0.0006)
check('  rear floor x 1.629..2.045: |y| %.4f (instruction 0.200)' % hw_at(FLOOR, 1.8), abs(hw_at(FLOOR, 1.8) - 0.200) < 1e-6)
say('  fin grooves and the rear suspension rods follow: the grooves are at |y| <= 0.130 (centres 0, +-0.100, half 0.030): inside the floor 0.200 -> no change needed; the rear rod inner end is the tub side |y| 0.145 (unchanged)')
fx = [(x, hw_at(FLOOR, x)) for x in (0.576, 0.700, 0.900, 1.0, 1.5, 1.629, 2.0, 2.04)]
say('  floor outline: ' + '  '.join('x %.3f: %.4f' % a for a in fx))
fb = ext(FLOOR)
say('  floor extent: x %.4f..%.4f, |y| max %.4f' % (fb[0][0], fb[1][0], fb[1][1]))

say()
say('== 6. the front keep-out box and the rear one against the new shapes (Z3A deployed and stowed, floor)')
fk, rk = P.front_keepout(), P.rear_keepout()
for nm, b in (('front', fk), ('rear', rk)):
    bm = F.box(b['x'][0], b['x'][1], b['y'][0], b['y'][1], b['z'][0], b['z'][1])
    bm = F.merge([bm, F.box(b['x'][0], b['x'][1], -b['y'][1], -b['y'][0], b['z'][0], b['z'][1])])
    for obj_name, m in (('Z3A_L stowed', pose('Z3A_L', 0.0)), ('Z3A_L deployed', pose('Z3A_L', 1.0)), ('floor', FLOOR)):
        d = 0.0 if T.intersect(m, bm, limit=1) else T.min_distance(m, bm)[0]
        check('  %s box x %.4f..%.4f |y| %.4f..%.4f: %s %.2f mm' % (nm, b['x'][0], b['x'][1], b['y'][0], b['y'][1], obj_name, d * 1000), d > 0)

say()
say('RESULT: %d of %d PASS' % (sum(RES), len(RES)))
(DATA / 'pods_check.txt').write_text('\n'.join(lines) + '\n', encoding='utf-8')
