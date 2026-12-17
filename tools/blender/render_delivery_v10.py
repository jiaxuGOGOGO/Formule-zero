"""render_delivery_v10.py -- T-038 step 2, correction 1, part 4: the 10 pictures of the DELIVERED car.
Everything about the car (vertices, triangles, object names, the material of every object / triangle, the 16 poses) is read from the delivered files (the three OBJ, the mtl, poses.json) of the directory given on the command line;
nothing is imported from the generator.  The poses come from poses.json (slide / rotate), exactly as verify_car_delivery_v10.pose().
The only conventions that are NOT in the delivered files and are the same as in the original pictures (make_jobs_v10.py): the camera definitions (below, copied) and the render colour of the skeleton: the original state files draw the FRAME
with the material 'Frame_Grey' (#8C919B) although the delivered FRAME object uses 'Fixed_DarkGrey'; the same is done here so that the picture difference against the original pictures shows geometry and not a colour convention.

usage (repo root):  python tools/blender/render_delivery_v10.py <delivery dir> <work dir>
  writes <work dir>/states/*.obj (state files), <work dir>/jobs.json (for render_v10.py), <work dir>/manifest.json (the input hashes and the state file hashes)
then:  D:/blender/blender.exe -b --factory-startup --python tools/blender/render_v10.py -- <work dir>/jobs.json
"""
import sys
import json
import math
import hashlib
import numpy as np
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import verify_delivery_v10 as D

DIR, WORK = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()      # absolute paths: Blender interprets relative paths from its own working directory
(WORK / 'states').mkdir(parents=True, exist_ok=True)

XO = 1.597                      # car-local X = XO - x_design  (the convention of the delivered files, also written in poses.json)
CLEN = 2.115
CX = XO - 0.5 * CLEN            # car-local X of the middle of the car's length
CZ = 0.1775


def to_car(p):
    return (XO - p[0], p[1], p[2])


def cam_side(px):
    return dict(type='ortho', eye=[CX, 4.0, CZ], right=[-1, 0, 0], up=[0, 0, 1], px_per_m=px)


def cam_top(px):
    return dict(type='ortho', eye=[CX, 0, 4.0], right=[-1, 0, 0], up=[0, -1, 0], px_per_m=px)


def cam_rear(px):
    return dict(type='ortho', eye=[-6.0, 0, CZ], right=[0, -1, 0], up=[0, 0, 1], px_per_m=px)


def cam_chase():
    eye = to_car((3.70, 0.0, 0.75))
    tgt = to_car((1.20, 0.0, 0.15))
    fwd = np.array(tgt) - np.array(eye)
    fwd = fwd / np.linalg.norm(fwd)
    right = np.cross(fwd, np.array([0.0, 0.0, 1.0]))
    right = right / np.linalg.norm(right)
    up = np.cross(right, fwd)
    return dict(type='persp', eye=list(eye), right=right.tolist(), up=up.tolist(), fov_deg=40.0)


def probes():
    return {'nose_tip': list(to_car((0.0, 0.0, 0.07))), 'rear_wheel_centre_left': list(to_car((1.774, 0.320, 0.1355))),
            'front_wheel_centre_left': list(to_car((0.420, 0.320, 0.1355))), 'origin_physical_rear_axle': [0.0, 0.0, 0.0]}


def rot_axis(axis, ang):
    a = np.asarray(axis, float)
    a = a / np.linalg.norm(a)
    c, s = math.cos(ang), math.sin(ang)
    x, y, z = a
    return np.array([[c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s], [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s], [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)]])


FR = D.read_obj(DIR / 'q18_car_v10_FRAME.obj')
PA = D.read_obj(DIR / 'q18_car_v10_PARTS.obj')
WH = D.read_obj(DIR / 'q18_car_v10_WHEELS.obj')
POSES = {p['part']: p for p in json.loads((DIR / 'poses.json').read_text(encoding='utf-8'))['parts']}


def posed(name, src, s):
    V = src[name]['V']
    if name in POSES and s:
        p = POSES[name]
        if p['action'] == 'slide':
            V = V + np.asarray(p['direction'], float) * (p['travel_m'] * s)
        else:
            R = rot_axis(p['axis_direction'], p['angle_rad'] * s)
            pv = np.asarray(p['axis_point'], float)
            V = (V - pv) @ R.T + pv
    return V


def write_state(fname, s_of):
    """s_of: part name -> s; the state OBJ in car-local coordinates (columns y z X), objects FRAME, the wheels, then the parts in the file order; materials from the delivered files, the FRAME drawn with Frame_Grey"""
    lines = ['# delivered v10 car, state %s, read from %s' % (fname, DIR)]
    off = 0
    items = []
    for n in FR:
        items.append((n, FR, 'Frame_Grey'))
    for n in WH:
        items.append((n, WH, None))
    for n in PA:
        items.append((n, PA, None))
    for n, src, force in items:
        V = posed(n, src, s_of.get(n, 0.0))
        Tr = src[n]['T']
        mats = src[n]['mats']
        lines.append('o %s' % n)
        for v in V:
            lines.append('v %.6f %.6f %.6f' % (v[1], v[2], XO - v[0]))
        cur = None
        for t, m in zip(Tr, mats):
            mm = force or m
            if mm != cur:
                lines.append('usemtl %s' % mm)
                cur = mm
            # the delivered faces are already in car-local winding (the exporter flipped them once with the x flip): written as they are
            lines.append('f %d %d %d' % (t[0] + 1 + off, t[1] + 1 + off, t[2] + 1 + off))
        off += len(V)
    path = WORK / 'states' / (fname + '.obj')
    path.write_bytes(('\n'.join(lines) + '\n').encode('utf-8'))
    return str(path)


moving = list(POSES)
stowed = {k: 0.0 for k in moving}
deployed = {k: 1.0 for k in moving}
pods = {k: (1.0 if POSES[k]['zone'] == 'Z3' else 0.0) for k in moving}
st = {'stowed': write_state('stowed', stowed), 'deployed': write_state('deployed', deployed), 'pods': write_state('pods_only', pods)}
pr = probes()
jobs = []
for tag in ('stowed', 'deployed'):
    jobs += [dict(name='fix1_side_%s' % tag, obj=st[tag], camera=cam_side(850), probe=pr), dict(name='fix1_top_%s' % tag, obj=st[tag], camera=cam_top(850), probe=pr),
             dict(name='fix1_rear_%s' % tag, obj=st[tag], camera=cam_rear(850), probe=pr), dict(name='fix1_chase_%s' % tag, obj=st[tag], camera=cam_chase(), probe=pr)]
jobs += [dict(name='fix1_rear_pods_only', obj=st['pods'], camera=cam_rear(850), probe=pr), dict(name='fix1_chase_pods_only', obj=st['pods'], camera=cam_chase(), probe=pr)]
(WORK / 'jobs.json').write_text(json.dumps(dict(outdir=str(WORK / 'raw'), jobs=jobs), indent=1), encoding='utf-8')
man = dict(delivery_dir=str(DIR), inputs={n: D.sha256(DIR / n) for n in D.FILES + ['poses.json']},
           states={k: D.sha256(Path(v)) for k, v in st.items()}, pictures=[j['name'] for j in jobs],
           scripts={n: D.sha256(HERE / n) for n in ('render_delivery_v10.py', 'render_v10.py', 'verify_delivery_v10.py')})
(WORK / 'manifest.json').write_text(json.dumps(man, indent=1), encoding='utf-8')
print('states: %s ; %d jobs; inputs hashed' % (list(st), len(jobs)))
