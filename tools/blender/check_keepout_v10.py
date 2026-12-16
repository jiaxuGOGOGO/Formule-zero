"""check_keepout_v8r1.py -- T-037r1 step 3: (1) every part against the four wheel keep-out boxes (enters / touches / nearest distance), moving parts at s = 0, 0.25, 0.5, 0.75, 1;
(2) the triangle count of the assembled car (frame + wheels + one mesh per fixed part + one mesh per moving part).
Run (repo root):  python tools/blender/check_keepout_v8r1.py        Writes docs/receipts/T-038-step2-data/keepout.txt
"""
import sys
import numpy as np
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_params_v10 as P
import frame_v10 as F
import parts_v10 as PT
import tri_tools_v8 as T

ROOT = HERE.parents[1]
DATA = ROOT / 'docs/receipts/T-038-step2-data'
lines = []


def say(s=''):
    print(s)
    lines.append(s)


parts, BY = PT.all_parts()
MOVING = [p for p in parts if not p.fixed]
FIXED = [p for p in parts if p.fixed]
frame_parts = [(n, m) for n, m in F.frame_parts() if not n.startswith('susp_')]
FRAME = F.merge([m for n, m in frame_parts])
WHEELS = F.wheels()
kf, kr = P.front_keepout(), P.rear_keepout()
TOL = 0.0002


def bmesh(b, shrink=0.0):
    return F.box(b['x'][0] + shrink, b['x'][1] - shrink, b['y'][0] + shrink, b['y'][1] - shrink, b['z'][0], b['z'][1] - shrink)


KB = {'front L': dict(x=kf['x'], y=kf['y'], z=kf['z']), 'front R': dict(x=kf['x'], y=(-kf['y'][1], -kf['y'][0]), z=kf['z']),
      'rear L': dict(x=kr['x'], y=kr['y'], z=kr['z']), 'rear R': dict(x=kr['x'], y=(-kr['y'][1], -kr['y'][0]), z=kr['z'])}
say('== 1. wheel keep-out boxes (recomputed from the wheel geometry, the same two boxes as v8): front x %.4f..%.4f |y| %.4f..%.4f ; rear x %.4f..%.4f |y| %.4f..%.4f ; z 0..%.3f' %
    (kf['x'][0], kf['x'][1], kf['y'][0], kf['y'][1], kr['x'][0], kr['x'][1], kr['y'][0], kr['y'][1], kf['z'][1]))
say('   "enters" = still intersecting after every face of the box is pulled in by 0.2 mm; "touches" = intersects the box itself but not the shrunk box (a zero-gap contact); "nearest" = face-to-face distance when neither')
rows = []
objs = [('FRAME', FRAME)] + [(p.name, p.mesh) for p in FIXED]
for p in MOVING:
    for s in (0.0, 0.25, 0.5, 0.75, 1.0):
        objs.append(('%s@%.2f' % (p.name, s), PT.pose_of(p.name, {p.name: s}, BY)))
enter_any, touch_any = [], []
per_part = {}
for lab, b in KB.items():
    bi, bo = bmesh(b, TOL), bmesh(b)
    for n, m in objs:
        base = n.split('@')[0]
        lo, hi = m[0].min(axis=0), m[0].max(axis=0)
        near_box = (lo[0] <= b['x'][1] + 0.1) and (hi[0] >= b['x'][0] - 0.1) and (lo[1] <= b['y'][1] + 0.1) and (hi[1] >= b['y'][0] - 0.1) and lo[2] <= b['z'][1] + 0.1
        if not near_box:
            continue
        if T.intersect(m, bi, limit=1):
            enter_any.append((lab, n))
            st = 'ENTERS'
            d = 0.0
        elif T.intersect(m, bo, limit=1):
            touch_any.append((lab, n))
            st = 'touches'
            d = 0.0
        else:
            st = 'clear'
            d = T.min_distance(m, bo)[0]
        k = base
        if k not in per_part or d < per_part[k][0]:
            per_part[k] = (d, lab, n, st)
        elif st != 'clear' and per_part[k][3] == 'clear':
            per_part[k] = (d, lab, n, st)
say('   parts within 100 mm of a box in some position: %d' % len(per_part))
say('   %-14s %-10s %-9s %s' % ('part', 'nearest box', 'state', 'distance / where'))
for k, (d, lab, n, st) in sorted(per_part.items(), key=lambda kv: kv[1][0]):
    say('   %-14s %-10s %-9s %8.2f mm  (%s)' % (k, lab, st, d * 1000, n))
say('parts that ENTER a keep-out box (deeper than 0.2 mm): %d %s' % (len(enter_any), enter_any[:6]))
say('parts that TOUCH a keep-out box (zero gap): %d %s' % (len(touch_any), touch_any[:6]))
say('the front floor section is |y| <= %.3f against the front box |y| >= %.4f: %.2f mm clear (T-038: r1 had 0.200 and 0.21 mm)' % (P.FLOOR_FRONT_HW, kf['y'][0], (kf['y'][0] - P.FLOOR_FRONT_HW) * 1000))

say('')
say('== 2. triangle count of the assembled car (design: ONE mesh per part)')
tri_frame = sum(len(m[1]) for n, m in F.frame_parts() if not n.startswith('susp_'))
tri_susp = sum(len(m[1]) for n, m in F.frame_parts() if n.startswith('susp_'))
tri_wheels = sum(len(m[1]) for m in WHEELS.values())
tri_fixed = sum(len(p.mesh[1]) for p in FIXED)
tri_moving = sum(len(p.mesh[1]) for p in MOVING)
total = tri_frame + tri_susp + tri_wheels + tri_fixed + tri_moving
say('frame %d + suspension stand-ins %d + wheels %d + fixed parts %d + moving parts %d = %d  (limit %d)' % (tri_frame, tri_susp, tri_wheels, tri_fixed, tri_moving, total, P.TRI_MAX))
per_zone = {}
for p in parts:
    per_zone[p.zone] = per_zone.get(p.zone, 0) + len(p.mesh[1])
say('per zone: ' + ', '.join('%s %d' % (z, n) for z, n in sorted(per_zone.items())))
say('RESULT: enters %d, touches %d, triangles %d %s %d' % (len(enter_any), len(touch_any), total, '<=' if total <= P.TRI_MAX else '>', P.TRI_MAX))
(DATA / 'keepout.txt').write_text('\n'.join(lines), encoding='utf-8')
sys.exit(0 if (not enter_any and total <= P.TRI_MAX) else 1)
