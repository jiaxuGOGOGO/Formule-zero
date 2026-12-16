"""make_jobs_v8.py -- T-037 item 4: poses every part in Python (design coordinates), converts to car-local, writes one OBJ per picture state and the job list for render_v8.py.
Run (repo root):   python tools/blender/make_jobs_v8.py [set ...]      sets: main chase zones v7v8 previews   (default: all except previews)
All states are written to t037_pics/states/*.obj (not committed); the pictures go to unity/Q18_Unity/Assets/Art/Test/shots/T038s2_*.png
"""
import sys
import json
import math
import numpy as np
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_params_v10 as P
import frame_v10 as F
import parts_v10 as PT
import tri_tools_v8 as T

ROOT = HERE.parents[1]
STATES = ROOT / 't037_pics/states'
JOBDIR = ROOT / 't037_pics'
SHOTS = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
STATES.mkdir(parents=True, exist_ok=True)
NL = chr(10)
parts, BY = PT.all_parts()
MOVING = [p for p in parts if not p.fixed]
frame_parts = F.frame_parts()
WHEELS = F.wheels()
XO = P.X_OFFSET


def to_obj_lines(name, mesh, mat, off):
    V, Tr = F.to_car_mesh(mesh)
    lines = ['o %s' % name]
    for v in V:
        lines.append('v %.6f %.6f %.6f' % (v[1], v[2], v[0]))
    mask = F.recess_mask(name, mesh)                     # the third grey: only on a few faces of three fixed objects (frame_v10.recess_mask)
    for grp, use in ((~mask, mat), (mask, 'Recess_Grey')):
        if grp.any():
            lines.append('usemtl %s' % use)
            for t in Tr[grp]:
                lines.append('f %d %d %d' % (t[0] + 1 + off, t[1] + 1 + off, t[2] + 1 + off))
    return lines, off + len(V)


def write_state(fname, s, only_zone=None, skip_zones=()):
    """s: dict part name -> s in [0, 1] (parts not listed stay stowed); an OBJ with the frame, the wheels, the fixed parts and the moving parts in that pose"""
    lines = ['# T-037r1 state, car-local']
    off = 0
    items = [('FRAME', F.merge([m for n, m in frame_parts]), 'Frame_Grey')]
    for n, m in WHEELS.items():
        items.append((n, m, 'Wheel_Grey'))
    for p in parts:
        if p.zone in skip_zones:
            continue
        mesh = PT.pose_of(p.name, s, BY)
        items.append((p.name, mesh, 'Fixed_DarkGrey' if p.fixed else 'Moving_Grey'))
    for name, mesh, mat in items:
        l, off = to_obj_lines(name, mesh, mat, off)
        lines += l
    path = STATES / (fname + '.obj')
    path.write_text(NL.join(lines) + NL, encoding='utf-8')
    return str(path)


def zone_state(zones_open):
    s = {}
    for p in MOVING:
        s[p.name] = 1.0 if p.zone in zones_open else 0.0
    return s


# ---------------------------------------------------------------- cameras (car-local: X forward, Y left, Z up).  Each gives the camera position, the image right and up directions.
CX = X0 = XO - 0.5 * P.C_LEN                       # car-local X of the middle of the car's length
CZ = 0.1775                                        # z of the middle of the deployed height 0.355


def cam_side(px):
    return dict(type='ortho', eye=[CX, 4.0, CZ], right=[-1, 0, 0], up=[0, 0, 1], px_per_m=px)           # on +y looking along -y: the image right is -X, the nose (X large) is at the LEFT


def cam_top(px):
    return dict(type='ortho', eye=[CX, 0, 4.0], right=[-1, 0, 0], up=[0, -1, 0], px_per_m=px)           # looking down: the image right is -X (nose left), the image up is -y (the car's right side on top)


def cam_front(px):
    return dict(type='ortho', eye=[6.0, 0, CZ], right=[0, 1, 0], up=[0, 0, 1], px_per_m=px)             # on +X looking along -X: the image right is +y (the car's left side)


def cam_rear(px):
    return dict(type='ortho', eye=[-6.0, 0, CZ], right=[0, -1, 0], up=[0, 0, 1], px_per_m=px)           # on -X looking along +X: the image right is -y


def cam_chase():
    eye = P.to_car((3.70, 0.0, 0.75))
    tgt = P.to_car((1.20, 0.0, 0.15))
    fwd = np.array(tgt) - np.array(eye)
    fwd = fwd / np.linalg.norm(fwd)
    up0 = np.array([0.0, 0.0, 1.0])
    right = np.cross(fwd, up0)
    right = right / np.linalg.norm(right)
    up = np.cross(right, fwd)
    return dict(type='persp', eye=list(eye), right=right.tolist(), up=up.tolist(), fov_deg=40.0)


def v7_deployed_state():
    """the committed v7 car (q18_car_v7.obj, car-local, the stowed/rest pose) with the two wings and the diffuser flap turned to their handoff travel: FW_FLAP 0.3 rad, RW_FLAP 0.6981317 rad, DIFF_FLAP 0.25 rad, each about the car y axis through its pivot
    (rotation sign: the trailing edge rises for the two wing flaps, the diffuser flap depresses: an assumption taken from the handoff words 'flap opens' / 'depresses downward', not checked against the Three.js code).
    The POD_LOUVERs (travel 0.45 rad about x) are not turned: they are hardly visible from the side.  The whole car is shifted by -0.177 in X so that its rear wheel centre lies on the rear wheel centre of v8 (X -0.177)."""
    import json as _json
    car = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
    rep = _json.loads((car / 'geometry_report_v7.json').read_text(encoding='utf-8'))
    objs = T.read_obj_objects(car / 'q18_car_v7.obj')
    turn = {'FW_FLAP': 0.3, 'RW_FLAP': 0.6981317, 'DIFF_FLAP': -0.25}
    lines = ['# v7 deployed, car-local shifted by -0.177 in X']
    off = 0
    for name, (V, Tr) in objs.items():
        if name in turn:
            pv = rep['parts'][name]['pivot_carlocal']
            # car-local frame X forward: a rotation about +y by +a lifts the points with X < pivot (the trailing edge) in the (x, z) plane handed over to T.rotate_about (right-handed about +y: z' = -x sin + z cos): points behind the pivot (x < 0) go UP for a > 0
            V = T.rotate_about((V, Tr), pv, (0, 1, 0), turn[name])[0]
        V = V + np.array([-0.177, 0.0, 0.0])
        lines.append('o %s' % name)
        for v in V:
            lines.append('v %.6f %.6f %.6f' % (v[1], v[2], v[0]))
        lines.append('usemtl %s' % ('Grey' if name.startswith('BODY') else 'Moving_Grey' if name.startswith(('FW', 'RW', 'DIFF')) else 'Wheel_Grey' if name.startswith('WHEEL') else 'Grey'))
        for t in Tr:
            lines.append('f %d %d %d' % (t[0] + 1 + off, t[1] + 1 + off, t[2] + 1 + off))
        off += len(V)
    path = STATES / 'v7_deployed.obj'
    path.write_text(NL.join(lines) + NL, encoding='utf-8')
    return str(path)


def v7_jobs(v8_obj):
    v7 = v7_deployed_state()
    pr = probes()
    return [dict(name='T038s2_v7v8_v8', obj=v8_obj, camera=cam_side(850), probe=pr), dict(name='T038s2_v7v8_v7', obj=v7, camera=cam_side(850), probe=pr)]


def v9_deployed_state():
    """the committed v9 car (T-038 step 1: frame_v9 / parts_v9, read only), all moving parts at s = 1, written as a state OBJ in car-local coordinates"""
    import frame_v9 as F9
    import parts_v9 as PT9
    parts9, by9 = PT9.all_parts()
    s9 = {p.name: 1.0 for p in parts9 if not p.fixed}
    lines = ['# v9 deployed, car-local']
    off = 0
    items = [('FRAME', F9.merge([m for n, m in F9.frame_parts()]), 'Frame_Grey')] + [(n, m, 'Wheel_Grey') for n, m in F9.wheels().items()]
    for p in parts9:
        items.append((p.name, PT9.pose_of(p.name, s9, by9), 'Fixed_DarkGrey' if p.fixed else 'Moving_Grey'))
    for name, mesh, mat in items:
        l, off = to_obj_lines(name, mesh, mat, off)
        lines += l
    path = STATES / 'v9_deployed.obj'
    path.write_text(NL.join(lines) + NL, encoding='utf-8')
    return str(path)


def zone_cam(zone, state_open):
    """close-up of a zone: an orthographic side view centred on the zone"""
    centre = {'Z1': (0.18, 0.0, 0.10), 'Z2': (0.42, 0.375, 0.1355), 'Z3': (1.30, 0.0, 0.11), 'Z4': (1.33, 0.0, 0.26), 'Z5': (1.90, 0.0, 0.20)}[zone]       # T-038: Z1 is centred on the nose tip (the flap Z1B at x 0.075..0.300)
    c = P.to_car(centre)
    px = {'Z1': 700, 'Z2': 2200, 'Z3': 780, 'Z4': 880, 'Z5': 1500}[zone]        # each close-up is a 640 x 720 picture: the zone must fit into 640 px
    return dict(type='ortho', eye=[c[0], 4.0, c[2]], right=[-1, 0, 0], up=[0, 0, 1], px_per_m=px)


def probes():
    """car-local points to find in each picture: the rear axle centre x=0 (physical), the middle of the visual rear wheel, the nose tip"""
    return {'nose_tip': list(P.to_car((0.0, 0.0, 0.07))), 'rear_wheel_centre_left': list(P.to_car((P.X_REAR_AXLE, 0.320, P.WHEEL_R))),
            'front_wheel_centre_left': list(P.to_car((P.X_FRONT_AXLE, 0.320, P.WHEEL_R))), 'origin_physical_rear_axle': [0.0, 0.0, 0.0]}


def main():
    want = sys.argv[1:] or ['main', 'chase', 'zones']
    if 'previews' in want:
        want = ['previews']
    jobs = []
    allopen = {p.name: 1.0 for p in MOVING}
    stowed = {p.name: 0.0 for p in MOVING}
    st = {'stowed': write_state('stowed', stowed), 'deployed': write_state('deployed', allopen)}
    pr = probes()
    if 'previews' in want:
        for tag in ('stowed', 'deployed'):
            jobs += [dict(name='T038s2_preview_side_%s' % tag, obj=st[tag], camera=cam_side(850), probe=pr), dict(name='T038s2_preview_top_%s' % tag, obj=st[tag], camera=cam_top(850), probe=pr),
                     dict(name='T038s2_preview_rear_%s' % tag, obj=st[tag], camera=cam_rear(850), probe=pr)]
            ch = write_state('chase_preview_' + tag, stowed if tag == 'stowed' else allopen)
            jobs += [dict(name='T038s2_preview_chase_%s' % tag, obj=ch, camera=cam_chase(), probe=pr)]
    if 'main' in want:
        for tag in ('stowed', 'deployed'):
            jobs += [dict(name='T038s2_side_ortho_%s' % tag, obj=st[tag], camera=cam_side(850), probe=pr),
                     dict(name='T038s2_top_ortho_%s' % tag, obj=st[tag], camera=cam_top(850), probe=pr),
                     dict(name='T038s2_rear_ortho_%s' % tag, obj=st[tag], camera=cam_rear(850), probe=pr)]
        jobs.append(dict(name='T038s2_front_ortho_deployed', obj=st['deployed'], camera=cam_front(850), probe=pr))
        pods = write_state('rear_pods_only', zone_state({'Z3'}))
        jobs.append(dict(name='T038s2_rear_pods_only', obj=pods, camera=cam_rear(850), probe=pr))      # a measuring picture, not one of the 21
    if 'chase' in want:
        combos = [('1_all_stowed', set()), ('2_Z3_only', {'Z3'}), ('3_Z3_Z4', {'Z3', 'Z4'}), ('4_Z1_only', {'Z1'}), ('5_Z1_Z3_Z4', {'Z1', 'Z3', 'Z4'}), ('6_Z4_Z5', {'Z4', 'Z5'}), ('7_all_deployed', {'Z1', 'Z2', 'Z3', 'Z4', 'Z5'})]
        for tag, zs in combos:
            obj = write_state('chase_' + tag, zone_state(zs))
            jobs.append(dict(name='T038s2_chase_%s' % tag, obj=obj, camera=cam_chase(), probe=pr))
        v9 = v9_deployed_state()
        jobs.append(dict(name='T038s2_chase_v9_deployed_raw', obj=v9, camera=cam_chase(), probe=pr))
        jobs.append(dict(name='T038s2_top_v9_deployed_raw', obj=v9, camera=cam_top(850), probe=pr))
    if 'zones' in want:
        for z in ('Z1', 'Z3', 'Z5'):
            for tag, s_ in (('stowed', 0.0), ('half', 0.5), ('deployed', 1.0)):
                obj = write_state('zone_%s_%s' % (z, tag), {p.name: (s_ if p.zone == z else 0.0) for p in MOVING})
                jobs.append(dict(name='T038s2_zone_%s_%s' % (z, tag), obj=obj, camera=zone_cam(z, tag), probe=pr, res=[640, 720]))
    (JOBDIR / 'jobs.json').write_text(json.dumps(dict(outdir=str(JOBDIR / 'raw'), jobs=jobs), indent=1), encoding='utf-8')
    print('jobs written:', len(jobs))


if __name__ == '__main__':
    main()
