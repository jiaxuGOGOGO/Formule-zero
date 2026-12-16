"""export_parts_v8.py -- T-037 item 2: write poses.json, the car-local OBJ of every part (stowed pose), and two quick side previews (all stowed / all deployed; NOT a criterion, no pixel measuring).
Run (repo root):  python tools/blender/export_parts_v8.py
"""
import sys
import json
import math
import numpy as np
from pathlib import Path
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_params_v10 as P
import frame_v10 as F
import parts_v10 as PT
import tri_tools_v8 as T

ROOT = HERE.parents[1]
CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
DATA = ROOT / 'docs/receipts/T-038-step2-data'
SHOTS = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
DATA.mkdir(parents=True, exist_ok=True)
SHOTS.mkdir(parents=True, exist_ok=True)

parts, by = PT.all_parts()
moving = [p for p in parts if not p.fixed]

# ---------------------------------------------------------------- poses.json
rows = []
for p in moving:
    row = dict(part=p.name, zone=p.zone, stowed='identity (the mesh is built in the stowed pose)', action=p.kind, duration_s=p.dur, parent=p.parent)
    if p.kind == 'slide':
        row.update(direction=list(p.direction), travel_m=round(p.travel, 6), deployed='translate by direction x travel (design coordinates)')
    else:
        row.update(axis_point=[round(v, 6) for v in p.axis_point], axis_direction=list(p.axis_dir), angle_rad=round(p.angle, 6), angle_deg=round(math.degrees(p.angle), 4), travel_m=None,
                   deployed='rotate about the axis through axis_point along axis_direction by angle_rad (right-hand rule, design coordinates)')
    if p.note:
        row['note'] = p.note
    rows.append(row)
doc = dict(coordinates='design coordinates: x from the nose tip 0 backwards to the tail 2.115, y half width (left +), z height; car-local X = %.3f - x' % P.X_OFFSET,
           note='a child (parent != null) first follows its parent, then performs its own action', parts=rows)
(DATA / 'poses.json').write_text(json.dumps(doc, indent=1, ensure_ascii=False), encoding='utf-8')
print('poses.json: %d moving parts' % len(rows))


# ---------------------------------------------------------------- OBJ export, car-local, stowed pose, one object per part
def write_obj(path, objs):
    lines = ['# T-037r1 q18_car_v8r1 parts, car-local (X forward, Y left, Z up), X = %.3f - x_design, STOWED pose' % P.X_OFFSET, 'mtllib q18_car_v10.mtl']
    off = 0
    for name, mesh, mat in objs:
        V, Tr = F.to_car_mesh(mesh)
        lines.append('o %s' % name)
        for v in V:
            lines.append('v %.6f %.6f %.6f' % (v[1], v[2], v[0]))
        mask = F.recess_mask(name, mesh)
        for grp, use in ((~mask, mat), (mask, 'Recess_Grey')):
            if grp.any():
                lines.append('usemtl %s' % use)
                for t in Tr[grp]:
                    lines.append('f %d %d %d' % (t[0] + 1 + off, t[1] + 1 + off, t[2] + 1 + off))
        off += len(V)
    Path(path).write_text('\n'.join(lines) + '\n', encoding='utf-8')


MAT = {'fixed': 'Fixed_DarkGrey', 'grey': 'Grey', 'moving': 'Moving_Grey'}
objs = [(p.name, p.mesh, MAT[p.mat]) for p in parts]
write_obj(CAR / 'q18_car_v10_PARTS.obj', objs)
(CAR / 'q18_car_v10.mtl').write_text('newmtl Fixed_DarkGrey\nKd 0.231 0.239 0.255\nnewmtl Grey\nKd 0.549 0.561 0.584\nnewmtl Moving_Grey\nKd 0.760 0.776 0.800\nnewmtl Wheel_Grey\nKd 0.380 0.390 0.410\nnewmtl Recess_Grey\nKd 0.180 0.196 0.231\n', encoding='utf-8')
print('q18_car_v10_PARTS.obj: %d objects, %d triangles' % (len(objs), sum(len(m[1]) for _, m, _ in objs)))


# ---------------------------------------------------------------- previews (side view, nose to the left; a painter's algorithm on projected triangles)
ZONE_TINT = {'Z1': ((150, 190, 255), (70, 100, 150)), 'Z2': ((150, 235, 170), (60, 120, 80)), 'Z3': ((255, 200, 140), (150, 100, 60)), 'Z4': ((220, 170, 255), (110, 80, 140)), 'Z5': ((140, 230, 235), (60, 120, 125))}


def assembled(state):
    """state 0 stowed, 1 deployed: list of (mesh, grey) for everything"""
    out = []
    for n, m in F.frame_parts():
        out.append((m, (122, 126, 136)))
    for n, m in F.wheels().items():
        out.append((m, (96, 100, 112)))
    s = {p.name: float(state) for p in moving}
    for p in parts:
        mesh = PT.pose_of(p.name, s, by)
        out.append((mesh, ZONE_TINT[p.zone][0 if not p.fixed else 1]))      # PREVIEW colours only (a hue per zone so that the large shapes can be told apart); the model itself stays grey as ordered
    return out


def render_side(state, path, ppm=850, W=1920, H=1080):
    img = Image.new('RGB', (W, H), (58, 63, 74))
    d = ImageDraw.Draw(img)
    cx, cz = 1.0575, 0.17
    tris = []
    for mesh, col in assembled(state):
        V, Tr = mesh
        for t in Tr:
            P3 = V[t]
            n = np.cross(P3[1] - P3[0], P3[2] - P3[0])
            if n[1] > 0:                     # seen from +y (the left side of the car): keep faces whose outward normal has a +y component (back faces dropped)
                continue
            depth = P3[:, 1].mean()
            tris.append((depth, P3, col))
    tris.sort(key=lambda a: a[0], reverse=True)          # far (large y... the camera is at -y looking +y here, nose to the left): draw the largest y first
    for depth, P3, col in tris:
        xy = [(W / 2 + (p[0] - cx) * ppm, H / 2 - (p[2] - cz) * ppm) for p in P3]
        d.polygon(xy, fill=col)
    img.save(path)


print('no PIL previews in r1: the four preview pictures are Blender renders (make_jobs_v8r1.py previews + render_v8r1.py)')
