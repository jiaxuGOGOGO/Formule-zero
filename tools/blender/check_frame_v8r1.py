"""check_frame_v8.py -- T-037 item 1: self-check of the frame and the four wheels, and export of the car-local OBJ.   Run (repo root):  python tools/blender/check_frame_v8.py
Writes unity/Q18_Unity/Assets/Art/Production/car/q18_car_v8r1_FRAME.obj, q18_car_v8r1_WHEELS.obj and docs/receipts/T-037-r1-data/frame_check.txt
"""
import sys
import json
import numpy as np
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_params_v8r1 as P
import frame_v8r1 as F
import tri_tools_v8 as T

ROOT = HERE.parents[1]
CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
DATA = ROOT / 'docs/receipts/T-037-r1-data'
DATA.mkdir(parents=True, exist_ok=True)
lines = []
RES = []


def say(s):
    print(s)
    lines.append(s)


def check(name, ok, detail=''):
    RES.append(bool(ok))
    say(('PASS ' if ok else 'FAIL ') + name + ('  ' + detail if detail else ''))


def box_mesh(b, shrink=0.0):
    """the box as a mesh; shrink > 0 pulls every face inwards by that much: a part whose face lies exactly ON the box surface (a zero gap) then does not count as entering, a part that goes deeper than `shrink` does"""
    return F.box(b['x'][0] + shrink, b['x'][1] - shrink, b['y'][0] + shrink, b['y'][1] - shrink, b['z'][0], b['z'][1] - shrink)


PENETRATION_TOL = 0.0002           # 0.2 mm: 'enters the keep-out' means deeper than this; a face lying on the box surface is a contact, reported separately


parts = F.frame_parts()
frame_no_susp = [(n, m) for n, m in parts if not n.startswith('susp_')]
susp = [(n, m) for n, m in parts if n.startswith('susp_')]
wheels = F.wheels()

say('== frame, wheels, suspension stand-ins (design coordinates)')
tri_total = 0
for n, m in parts + list(wheels.items()):
    b, nm = F.edge_check(m)
    tri_total += len(m[1])
    check('%-16s closed (0 boundary, 0 non-manifold edges), positive volume' % n, b == 0 and nm == 0 and F.volume(m) > 0, '%d triangles, volume %.6f' % (len(m[1]), F.volume(m)))
say('triangles: frame parts %d (of which suspension %d), wheels %d, total %d (limit for the whole assembled car %d)' % (
    sum(len(m[1]) for n, m in parts), sum(len(m[1]) for n, m in susp), sum(len(m[1]) for m in wheels.values()), tri_total, P.TRI_MAX))

say('')
say('== wheel dimensions read back from the meshes')
for n, m in wheels.items():
    lo, hi = m[0].min(axis=0), m[0].max(axis=0)
    check('%s diameter %.3f, width %.3f, centre height %.4f' % (n, P.WHEEL_D, P.TYRE_W, P.WHEEL_R), abs((hi[2] - lo[2]) - P.WHEEL_D) < 1e-9 and abs((hi[1] - lo[1]) - P.TYRE_W) < 1e-9 and abs(lo[2]) < 1e-12,
          'measured diameter %.6f width %.6f z %.4f..%.4f' % (hi[2] - lo[2], hi[1] - lo[1], lo[2], hi[2]))
wc = {n: 0.5 * (m[0].min(axis=0) + m[0].max(axis=0)) for n, m in wheels.items()}
check('wheelbase %.3f and track %.3f from the wheel centres' % (P.WHEELBASE, P.TRACK), abs(wc['WHEEL_RL'][0] - wc['WHEEL_FL'][0] - P.WHEELBASE) < 1e-9 and abs(wc['WHEEL_FL'][1] - wc['WHEEL_FR'][1] - P.TRACK) < 1e-9,
      'wheelbase %.6f track %.6f' % (wc['WHEEL_RL'][0] - wc['WHEEL_FL'][0], wc['WHEEL_FL'][1] - wc['WHEEL_FR'][1]))
say('outer tyre edge |y| = %.4f (half width %.4f)' % (max(m[0][:, 1].max() for m in wheels.values()), P.C_WID / 2))

say('')
say('== wheel keep-out boxes (recomputed from the wheel geometry, see car_params_v8.py)')
kf, kr = P.front_keepout(), P.rear_keepout()
for lab, k in (('front', kf), ('rear', kr)):
    say('%s keep-out: x %.4f..%.4f  |y| %.4f..%.4f  z 0..%.3f' % (lab, k['x'][0], k['x'][1], k['y'][0], k['y'][1], k['z'][1]))
# the steered wheel really stays inside the front box: sweep the tyre mesh over the lock in 0.02 rad steps
fl = wheels['WHEEL_FL']
c = wc['WHEEL_FL']
ex = [1e9, -1e9, 1e9, -1e9]
steps = [-P.STEER_MAX + 0.02 * i for i in range(0, 47)] + [P.STEER_MAX]
for a in steps:
    V, _ = T.rotate_about(fl, (c[0], c[1], c[2]), (0, 0, 1), a)
    ex = [min(ex[0], V[:, 0].min()), max(ex[1], V[:, 0].max()), min(ex[2], V[:, 1].min()), max(ex[3], V[:, 1].max())]
say('the swept front-left tyre mesh (%d steering angles incl. +-%.4f) covers x %.4f..%.4f, y %.4f..%.4f' % (len(steps), P.STEER_MAX, ex[0], ex[1], ex[2], ex[3]))
check('the swept tyre mesh lies inside the front keep-out box (the box is the envelope plus %.3f)' % P.CLEAR,
      kf['x'][0] <= ex[0] and ex[1] <= kf['x'][1] and kf['y'][0] <= ex[2] and ex[3] <= kf['y'][1],
      'margins x %.2f / %.2f mm, y %.2f / %.2f mm' % ((ex[0] - kf['x'][0]) * 1000, (kf['x'][1] - ex[1]) * 1000, (ex[2] - kf['y'][0]) * 1000, (kf['y'][1] - ex[3]) * 1000))
ex_r = [wheels['WHEEL_RL'][0][:, 0].min(), wheels['WHEEL_RL'][0][:, 0].max(), wheels['WHEEL_RL'][0][:, 1].min(), wheels['WHEEL_RL'][0][:, 1].max(), wheels['WHEEL_RL'][0][:, 2].max()]
check('the rear tyre lies inside the rear keep-out box', kr['x'][0] <= ex_r[0] and ex_r[1] <= kr['x'][1] and kr['y'][0] <= ex_r[2] and ex_r[3] <= kr['y'][1] and ex_r[4] <= kr['z'][1],
      'margins x %.2f / %.2f mm, y %.2f / %.2f mm, z %.2f mm' % ((ex_r[0] - kr['x'][0]) * 1000, (kr['x'][1] - ex_r[1]) * 1000, (ex_r[2] - kr['y'][0]) * 1000, (kr['y'][1] - ex_r[3]) * 1000, (kr['z'][1] - ex_r[4]) * 1000))

say('')
say('== frame against the keep-out boxes (triangle against box; the suspension stand-ins are excluded, they must reach the wheel)')
KB = {'front L': dict(x=kf['x'], y=kf['y'], z=kf['z']), 'front R': dict(x=kf['x'], y=(-kf['y'][1], -kf['y'][0]), z=kf['z']),
      'rear L': dict(x=kr['x'], y=kr['y'], z=kr['z']), 'rear R': dict(x=kr['x'], y=(-kr['y'][1], -kr['y'][0]), z=kr['z'])}
for lab, b in KB.items():
    bm = box_mesh(b)
    bm_in = box_mesh(b, PENETRATION_TOL)
    bad, touch = [], []
    for n, m in frame_no_susp:
        if T.intersect(m, bm_in, limit=1):
            bad.append(n)
        elif T.intersect(m, bm, limit=1):
            touch.append(n)
    near = min(T.min_distance(m, bm)[0] for n, m in frame_no_susp if n not in touch and n not in bad) if len(touch) + len(bad) < len(frame_no_susp) else float('nan')
    check('no frame part enters the %s keep-out box (deeper than %.1f mm)' % (lab, PENETRATION_TOL * 1000), not bad, ('offenders %s' % bad) if bad else ('parts lying exactly on the box surface (contact, zero gap): %s ; nearest other part %.2f mm away' % (touch, near * 1000)))

say('')
say('== wheels against the frame (no suspension) and against each other')
allf = F.merge([m for n, m in frame_no_susp])
for n, m in wheels.items():
    h = T.intersect(m, allf, limit=1)
    d = T.min_distance(m, allf)[0]
    check('%s does not touch the frame (without the suspension)' % n, not h, 'nearest face-to-face distance %.2f mm' % (d * 1000))
check('the four wheels do not touch each other', all(not T.intersect(wheels[a], wheels[b], limit=1) for a, b in (('WHEEL_FL', 'WHEEL_FR'), ('WHEEL_RL', 'WHEEL_RR'), ('WHEEL_FL', 'WHEEL_RL'), ('WHEEL_FR', 'WHEEL_RR'))))
say('')
say('== suspension stand-ins: a design contact (each rod ends at the tub / floor edge and at the wheel inner face)')
for n, m in susp:
    wn = 'WHEEL_' + n.split('_')[1]
    d = T.min_distance(m, wheels[wn])[0]
    say('   %-12s to %s: %.2f mm' % (n, wn, d * 1000))
say('   rods touch or overlap the tub/floor by design; they are not tested against the keep-out boxes (the instruction asks both that they exist and that nothing enters the keep-out: a rod has to cross it to reach the wheel; decision in the receipt)')

# ---------------------------------------------------------------- export
def write_obj(path, objs):
    lines_obj, off = ['# T-037r1 q18_car_v8r1, car-local (X forward, Y left, Z up); X = %.3f - x_design' % P.X_OFFSET, 'mtllib q18_car_v8r1.mtl'], 0
    for name, mesh in objs:
        V, Tr = F.to_car_mesh(mesh)
        lines_obj.append('o %s' % name)
        for v in V:
            lines_obj.append('v %.6f %.6f %.6f' % (v[1], v[2], v[0]))              # OBJ axes as the earlier files: forward_axis X -> obj z, up -> obj y, left -> obj x
        lines_obj.append('usemtl %s' % ('Fixed_DarkGrey' if not name.startswith('WHEEL') else 'Wheel_Grey'))
        for t in Tr:
            lines_obj.append('f %d %d %d' % (t[0] + 1 + off, t[1] + 1 + off, t[2] + 1 + off))
        off += len(V)
    Path(path).write_text('\n'.join(lines_obj) + '\n', encoding='utf-8')


write_obj(CAR / 'q18_car_v8r1_FRAME.obj', [('FRAME', F.merge([m for n, m in parts]))])
write_obj(CAR / 'q18_car_v8r1_WHEELS.obj', [(n, m) for n, m in wheels.items()])
say('')
say('exported q18_car_v8r1_FRAME.obj (%d triangles) and q18_car_v8r1_WHEELS.obj (%d triangles)' % (sum(len(m[1]) for n, m in parts), sum(len(m[1]) for m in wheels.values())))
say('RESULT: %s (%d PASS, %d FAIL)' % ('ALL PASS' if all(RES) else 'FAILED', sum(RES), len(RES) - sum(RES)))
(DATA / 'frame_check.txt').write_text('\n'.join(lines), encoding='utf-8')
sys.exit(0 if all(RES) else 1)
