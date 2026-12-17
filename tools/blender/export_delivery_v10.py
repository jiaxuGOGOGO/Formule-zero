"""export_delivery_v10.py -- T-038 step 2, correction 1: ONE batch export of the whole v10 delivery (FRAME, PARTS, WHEELS, the material file and poses.json) from the baseline v10 definition (car_params_v10 / frame_v10 / parts_v10).
It writes only into the directory given on the command line (never into the repository's delivery directory by itself) and it changes no geometry: the OBJ writers are the original ones
(PARTS: export_parts_v10.write_obj, FRAME and WHEELS: check_frame_v10.write_obj, the material text of export_parts_v10) copied verbatim; poses.json is built exactly as in export_parts_v10.

All files are written as bytes with LF line endings (the repository stores them with LF; a Windows text-mode write would add CR and the delivered bytes would differ from the committed bytes).

usage (repo root):  python tools/blender/export_delivery_v10.py <output directory>
"""
import sys
import json
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_params_v10 as P
import frame_v10 as F
import parts_v10 as PT

OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)

parts, by = PT.all_parts()
moving = [p for p in parts if not p.fixed]


# ---------------------------------------------------------------- poses.json (as export_parts_v10)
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
(OUT / 'poses.json').write_bytes(json.dumps(doc, indent=1, ensure_ascii=False).encode('utf-8'))


# ---------------------------------------------------------------- PARTS (export_parts_v10.write_obj, verbatim)
def write_obj_parts(path, objs):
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
    Path(path).write_bytes(('\n'.join(lines) + '\n').encode('utf-8'))


MAT = {'fixed': 'Fixed_DarkGrey', 'grey': 'Grey', 'moving': 'Moving_Grey'}
objs = [(p.name, p.mesh, MAT[p.mat]) for p in parts]
write_obj_parts(OUT / 'q18_car_v10_PARTS.obj', objs)
(OUT / 'q18_car_v10.mtl').write_bytes(('newmtl Fixed_DarkGrey\nKd 0.231 0.239 0.255\nnewmtl Grey\nKd 0.549 0.561 0.584\nnewmtl Moving_Grey\nKd 0.760 0.776 0.800\nnewmtl Wheel_Grey\nKd 0.380 0.390 0.410\nnewmtl Recess_Grey\nKd 0.180 0.196 0.231\n').encode('utf-8'))


# ---------------------------------------------------------------- FRAME and WHEELS (check_frame_v10.write_obj, verbatim)
def write_obj_frame(path, objs):
    lines_obj, off = ['# T-037r1 q18_car_v8r1, car-local (X forward, Y left, Z up); X = %.3f - x_design' % P.X_OFFSET, 'mtllib q18_car_v10.mtl'], 0
    for name, mesh in objs:
        V, Tr = F.to_car_mesh(mesh)
        lines_obj.append('o %s' % name)
        for v in V:
            lines_obj.append('v %.6f %.6f %.6f' % (v[1], v[2], v[0]))              # OBJ axes as the earlier files: forward_axis X -> obj z, up -> obj y, left -> obj x
        lines_obj.append('usemtl %s' % ('Fixed_DarkGrey' if not name.startswith('WHEEL') else 'Wheel_Grey'))
        for t in Tr:
            lines_obj.append('f %d %d %d' % (t[0] + 1 + off, t[1] + 1 + off, t[2] + 1 + off))
        off += len(V)
    Path(path).write_bytes(('\n'.join(lines_obj) + '\n').encode('utf-8'))


frame_parts = F.frame_parts()
wheels = F.wheels()
write_obj_frame(OUT / 'q18_car_v10_FRAME.obj', [('FRAME', F.merge([m for n, m in frame_parts]))])
write_obj_frame(OUT / 'q18_car_v10_WHEELS.obj', [(n, m) for n, m in wheels.items()])
print('exported to %s: FRAME %d triangles, PARTS %d objects %d triangles, WHEELS %d triangles, %d moving parts' % (
    OUT, sum(len(m[1]) for n, m in frame_parts), len(objs), sum(len(m[1]) for _, m, _ in objs), sum(len(m[1]) for m in wheels.values()), len(rows)))
