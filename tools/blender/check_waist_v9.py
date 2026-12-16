"""check_waist_v9.py -- T-038 step 1 (the waist): the side pods, the core, the floor and the tower well read back from the meshes.  Run (repo root): python tools/blender/check_waist_v9.py
Writes docs/receipts/T-038-step1-data/waist_check.txt.  Reads numbers only; the intersection scans are step 3.
"""
import sys
import numpy as np
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_params_v9 as P
import frame_v9 as F
import parts_v9 as PT
import tri_tools_v8 as T

ROOT = HERE.parents[1]
DATA = ROOT / 'docs/receipts/T-038-step1-data'
DATA.mkdir(parents=True, exist_ok=True)
lines, RES = [], []


def say(s=''):
    print(s)
    lines.append(s)


def check(name, ok, detail=''):
    RES.append(bool(ok))
    say(('PASS ' if ok else 'FAIL ') + name + ('  ' + detail if detail else ''))


parts, BY = PT.all_parts()


def ext(m):
    return m[0].min(axis=0), m[0].max(axis=0)


def pose(name, s):
    return PT.pose_of(name, {name: s}, BY)


def half_width_at(mesh, x, tol=1e-9, absolute=True):
    """the largest |y| of the mesh in the cross-section plane x (found from the triangle edges that cross the plane; vertices exactly on the plane are included)"""
    V, Tr = mesh
    ys = []
    for t in Tr:
        for i in range(3):
            a, b = V[t[i]], V[t[(i + 1) % 3]]
            if (a[0] - x) * (b[0] - x) <= 0 and abs(a[0] - b[0]) > tol:
                f = (x - a[0]) / (b[0] - a[0])
                ys.append(a[1] + f * (b[1] - a[1]))
            elif abs(a[0] - x) <= tol:
                ys.append(a[1])
    return float(np.max(np.abs(ys))) if absolute else float(np.max(ys))


say('== 1. the pod skin (outer face of Z3A_L), stowed: the half width read from the mesh against the instruction')
shell = pose('Z3A_L', 0.0)
want = [(0.900, 0.237), (1.000, 0.250), (1.125, 0.250), (1.250, 0.250), (1.4395, 0.240), (1.629, 0.230), (1.635, 0.230)]
for x, w in want:
    got = half_width_at(shell, x)
    check('skin half width at x %.4f: instruction %.4f' % (x, w), abs(got - w) < 5e-5, 'read %.4f' % got)
say('wall thickness %.3f, flange %.3f wide (follows the skin), top / bottom / travel unchanged: z %.4f..%.4f -> deployed %.4f..%.4f' % (PT.Z3_WALL, 0.018, ext(shell)[0][2], ext(shell)[1][2], ext(pose('Z3A_L', 1.0))[0][2], ext(pose('Z3A_L', 1.0))[1][2]))
check('Z3A top 0.145 / deployed 0.225, rear sweep x 1.640 / 1.6995 unchanged', abs(ext(shell)[1][2] - 0.145) < 1e-9 and abs(ext(pose('Z3A_L', 1.0))[1][2] - 0.225) < 1e-9 and abs(ext(shell)[1][0] - 1.6995) < 1e-9)

say('')
say('== 2. the core against the shell inner wall (stowed shell): the gap, the core outer face read at several x')
core = BY['Z3_FIXED_L'].mesh
worst = 9.0
for x in (0.9005, 0.95, 1.0, 1.05, 1.0805, 1.1, 1.25, 1.4, 1.5, 1.6, 1.6175):
    c_out = half_width_at(core, x)
    inner = PT.skin(x) - PT.Z3_WALL
    gap = inner - c_out
    worst = min(worst, gap)
    say('   x %.4f: core outer face |y| %.4f, shell inner wall %.4f -> gap %.2f mm' % (x, c_out, inner, gap * 1000))
check('the core outer face is at least 4 mm inside the shell inner wall everywhere sampled (it is more because it also clears the flange)', worst >= 0.004 - 1e-9, 'smallest %.2f mm' % (worst * 1000))
d = T.min_distance(core, shell)[0]
check('core to shell face-to-face distance (stowed and deployed)', d >= 0.004 - 1e-9 and T.min_distance(core, pose('Z3A_L', 1.0))[0] >= 0.004 - 1e-9, 'stowed %.2f mm, deployed %.2f mm' % (d * 1000, T.min_distance(core, pose('Z3A_L', 1.0))[0] * 1000))
cover0, cover1 = pose('Z3B_L', 0.0), pose('Z3B_L', 1.0)
say('Z3B cover stowed x %.4f..%.4f, deployed x %.4f..%.4f, |y| %.4f..%.4f, z %.4f..%.4f ; the hole |y| %.4f..%.4f z %.4f..%.4f x %.3f..%.3f (the intake opening was moved inwards 0.188 -> 0.181, T-038)' % (
    ext(cover0)[0][0], ext(cover0)[1][0], ext(cover1)[0][0], ext(cover1)[1][0], ext(cover0)[0][1], ext(cover0)[1][1], ext(cover0)[0][2], ext(cover0)[1][2],
    PT.INTAKE_CY - PT.INTAKE_W / 2, PT.INTAKE_CY + PT.INTAKE_W / 2, PT.INTAKE_CZ - PT.INTAKE_H / 2, PT.INTAKE_CZ + PT.INTAKE_H / 2, PT.HOLE_X[0], PT.HOLE_X[1]))
check('the cover (hiding place) still fits: deployed cover end <= hole end 1.081 and 1 mm clear', ext(cover1)[1][0] <= PT.HOLE_X[1] - 0.001 + 1e-9, 'deployed end %.4f' % ext(cover1)[1][0])
wall_out = half_width_at(core, 0.9005)
say('the thinnest wall left beside the hole: at x 0.900 the core outer face is %.4f and the hole outer edge %.4f -> %.1f mm of core wall (the intake opening was moved inwards 0.188 -> 0.181)' % (wall_out, PT.INTAKE_CY + PT.INTAKE_W / 2, (wall_out - (PT.INTAKE_CY + PT.INTAKE_W / 2)) * 1000))

say('')
say('== 3. the floor against the pod skin and the keep-out boxes (the floor half width read from the vertices of the floor meshes)')
fl = [m for n, m in F.frame_parts() if n.startswith('floor')]
fv = np.vstack([m[0] for m in fl])


def floor_hw(x):
    # from the edge polyline (the floor outline), checked against the vertices below
    e = P.FLOOR['edge']
    for (xa, wa), (xb, wb) in zip(e[:-1], e[1:]):
        if xa - 1e-12 <= x <= xb + 1e-12:
            return wa + (wb - wa) * (x - xa) / (xb - xa)
    return e[-1][1]


for x, w in ((0.300, 0.199), (0.576, 0.199), (0.900, 0.225), (1.000, 0.238), (1.250, 0.238), (1.629, 0.218), (2.045, 0.218)):
    sel = fv[np.abs(fv[:, 0] - x) < 1e-9]
    got = float(np.abs(sel[:, 1]).max()) if len(sel) else float('nan')
    check('floor half width at the corner x %.3f: instruction %.3f' % (x, w), abs(got - w) < 1e-9, 'read from the vertices %.4f' % got)
worst, wx = 9.0, None
for x in np.linspace(0.900, 1.629, 74):
    m = half_width_at(shell, x) - floor_hw(x)
    if m < worst:
        worst, wx = m, x
check('between x 0.900 and 1.629 the floor is never wider than the skin minus 0.012 (checked at 74 stations; margin is skin - floor)', worst >= 0.012 - 1e-9, 'smallest margin %.4f at x %.3f' % (worst, wx))
worst2 = 9.0
for x in np.linspace(0.300, 2.045, 175):
    worst2 = min(worst2, floor_hw(x))
kf, kr = P.front_keepout(), P.rear_keepout()
say('front keep-out box inner face |y| %.4f ; floor front section |y| %.3f -> %.2f mm clear ; rear box inner face |y| %.4f ; floor behind x 1.629 |y| %.3f -> %.1f mm clear' % (kf['y'][0], 0.199, (kf['y'][0] - 0.199) * 1000, kr['y'][0], 0.218, (kr['y'][0] - 0.218) * 1000))
check('floor to the front keep-out box inner face at least 0.5 mm', kf['y'][0] - 0.199 >= 0.0005, '%.2f mm' % ((kf['y'][0] - 0.199) * 1000))

say('')
say('== 4. the tower well (well floor 0.130 -> 0.120, tower lower end 0.135 -> 0.125)')
t0, t1 = pose('Z4B', 0.0), pose('Z4B', 1.0)
say('Z4B stowed z %.4f..%.4f, deployed z %.4f..%.4f ; platform top 0.235 ; well floor %.3f' % (ext(t0)[0][2], ext(t0)[1][2], ext(t1)[0][2], ext(t1)[1][2], P.WELL['floor']))
check('tower deployed: top 0.3555, in the well %.1f mm (target 20)' % ((0.235 - ext(t1)[0][2]) * 1000), abs(ext(t1)[1][2] - 0.3555) < 1e-9 and abs((0.235 - ext(t1)[0][2]) - 0.020) < 1e-9)
check('tower stowed: bottom 0.125, 5.0 mm over the well floor; top 0.2655 unchanged', abs(ext(t0)[0][2] - 0.125) < 1e-9 and abs(ext(t0)[0][2] - P.WELL['floor'] - 0.005) < 1e-9 and abs(ext(t0)[1][2] - 0.2655) < 1e-9)
tub_rear = [m for n, m in F.frame_parts() if n == 'tub4' or n == 'tub5' or n.startswith('tub')]
tl = np.vstack([m[0] for m in tub_rear])
say('the tub top block under the well: tub z range %.3f..%.3f; the well floor %.3f leaves %.0f mm of tub below it' % (tl[:, 2].min(), tl[:, 2].max(), P.WELL['floor'], (P.WELL['floor'] - tl[:, 2].min()) * 1000))

say('')
say('RESULT: %s (%d PASS, %d FAIL)' % ('ALL PASS' if all(RES) else 'FAILED', sum(RES), len(RES) - sum(RES)))
(DATA / 'waist_check.txt').write_text('\n'.join(lines), encoding='utf-8')
sys.exit(0 if all(RES) else 1)
