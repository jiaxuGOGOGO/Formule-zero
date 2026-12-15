"""T-028: does any BODY face lie in the plane of the TAIL_BAR back face (x = X_MIN) AND overlap the lamp's footprint (y, z)?
Pure Python on the exported per-part OBJ files (no Blender).  Exit 1 if a coplanar-overlapping face exists (z-fighting risk)."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
STEM = sys.argv[1] if len(sys.argv) > 1 else 'q18_car_v1'      # T-029: pass q18_car_v2


def load(name):
    """-> (faces as list of 3 car-local points, pivot) for the ASSEMBLED obj's object `name` (world positions)."""
    verts = []; faces = {}; cur = None
    for l in (CAR / (STEM + '.obj')).read_text().splitlines():
        t = l.split()
        if not t: continue
        if t[0] == 'v': verts.append((float(t[3]), float(t[1]), float(t[2])))      # OBJ (x=left,y=up,z=fwd) -> car (x fwd, y left, z up)
        elif t[0] == 'o': cur = t[1]; faces[cur] = []
        elif t[0] == 'f': faces[cur].append([verts[int(c.split('/')[0]) - 1] for c in t[1:]])
    return faces[name]


tail = load('TAIL_BAR'); body = load('BODY')
xs = [p[0] for f in tail for p in f]; X0 = min(xs)
ys = [p[1] for f in tail for p in f]; zs = [p[2] for f in tail for p in f]
y0, y1, z0, z1 = min(ys), max(ys), min(zs), max(zs)
print('TAIL_BAR back plane x=%.6f footprint y[%.4f,%.4f] z[%.4f,%.4f]' % (X0, y0, y1, z0, z1))
hits = []
for f in body:
    fx = [p[0] for p in f]
    if max(fx) - min(fx) > 1e-6: continue                      # not a plane x=const
    if abs(fx[0] - X0) > 1e-4: continue                        # not in the lamp plane (0.1 mm)
    fy = [p[1] for p in f]; fz = [p[2] for p in f]
    if max(fy) < y0 or min(fy) > y1 or max(fz) < z0 or min(fz) > z1: continue   # no bbox overlap with the lamp footprint
    hits.append((fx[0], (min(fy), max(fy)), (min(fz), max(fz))))
near = []
for f in body:
    fx = [p[0] for p in f]
    if max(fx) - min(fx) > 1e-6: continue
    if 1e-4 < abs(fx[0] - X0) <= 0.0105: 
        fy = [p[1] for p in f]; fz = [p[2] for p in f]
        if not (max(fy) < y0 or min(fy) > y1 or max(fz) < z0 or min(fz) > z1): near.append(round(fx[0], 6))
print('BODY faces coplanar with the lamp back face AND overlapping its footprint: %d' % len(hits))
for h in hits: print('   ', h)
print('BODY x=const faces overlapping the footprint within 10.5 mm in front of the lamp back face (x values):', sorted(set(near)))
sys.exit(1 if hits else 0)
