"""negative_control_v8.py -- T-037 item 1: run the NEW triangle tools on the ALREADY COMMITTED v7 car at rest and report the two crossings that the old vertex method could not see:
    (1) FW_FLAP (element 5) crosses the front-wheel vane (turning_vanes, |y| 0.138-0.150, x 1.12-1.24)
    (2) element 4 (rear part, x 1.2236-1.24) crosses the same vane
If a crossing is NOT reported the tool is wrong and this script exits with 2 (the instruction says: stop).
Run (repo root):  python tools/blender/negative_control_v8.py
"""
import sys
import json
import numpy as np
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import tri_tools_v8 as T

ROOT = HERE.parents[1]
CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
FIX = HERE / 'fixtures_v7'
OUT = ROOT / 'docs/receipts/T-037-data'
OUT.mkdir(parents=True, exist_ok=True)
lines = []


def say(s):
    print(s)
    lines.append(s)


# the committed v7 pieces, in car-local coordinates
solids = T.read_obj_objects(FIX / 'front_wing.obj')
(name_fw, mesh_fw), = list(solids.items())
comps = T.components(mesh_fw)
elements = [c for c in comps if (c[0][:, 1].max() - c[0][:, 1].min()) > 0.25]
elements.sort(key=lambda m: -m[0][:, 0].max())                      # front to back: element 1..4
say('v7 front_wing solid: %d connected pieces, %d of them full-width elements (1..4), the rest are end plates' % (len(comps), len(elements)))
flap_all = T.read_obj_objects(CAR / 'q18_car_v7_FW_FLAP.obj')       # part-local (origin at the pivot): add the pivot back
rep = json.loads((CAR / 'geometry_report_v7.json').read_text(encoding='utf-8'))
pv = np.array(rep['parts']['FW_FLAP']['pivot_carlocal'])
(fn, (fV, fT)), = list(flap_all.items())
flap = (fV + pv, fT)
vane_all = T.read_obj_objects(FIX / 'turning_vanes.obj')
(vn, vane_mesh), = list(vane_all.items())
vanes = T.components(vane_mesh)
# the two front vanes ahead of the front wheel (x centre 1.18): the components whose x range is 1.12..1.24
front_vanes = [v for v in vanes if 1.10 < v[0][:, 0].mean() < 1.26]
say('turning_vanes solid: %d vanes, %d of them at the front wheel (x centre 1.18)' % (len(vanes), len(front_vanes)))
for k, v in enumerate(front_vanes):
    lo, hi = v[0].min(axis=0), v[0].max(axis=0)
    say('   front vane %d: x %.3f..%.3f  y %+.3f..%+.3f  z %.3f..%.3f  (%d triangles)' % (k + 1, lo[0], hi[0], lo[1], hi[1], lo[2], hi[2], len(v[1])))
lo, hi = flap[0].min(axis=0), flap[0].max(axis=0)
say('FW_FLAP at rest (pivot added back): x %.4f..%.4f  y %+.4f..%+.4f  z %.4f..%.4f  (%d triangles)' % (lo[0], hi[0], lo[1], hi[1], lo[2], hi[2], len(flap[1])))
lo, hi = elements[3][0].min(axis=0), elements[3][0].max(axis=0)
say('element 4: x %.4f..%.4f  y %+.4f..%+.4f  z %.4f..%.4f' % (lo[0], hi[0], lo[1], hi[1], lo[2], hi[2]))

fail = 0
say('')
say('--- NEW tool: triangle-triangle intersection, v7 at rest ---')
for label, mesh in (('FW_FLAP (element 5)', flap), ('element 4', elements[3])):
    for k, v in enumerate(front_vanes):
        hits = T.intersect(mesh, v)
        d = T.min_distance(mesh, v)
        say('%-20s x front vane %d (y %+.3f): %d intersecting triangle pairs ; face-to-face distance %.4f mm' % (label, k + 1, 0.5 * (v[0][:, 1].min() + v[0][:, 1].max()), len(hits), d[0] * 1000))
        if hits:
            # report one crossing: the bounding box of the intersecting flap triangles
            idx = sorted({i for i, j in hits})
            P = mesh[0][mesh[1][idx]].reshape(-1, 3)
            say('      the crossing lies in x %.4f..%.4f  y %+.4f..%+.4f  z %.4f..%.4f' % (P[:, 0].min(), P[:, 0].max(), P[:, 1].min(), P[:, 1].max(), P[:, 2].min(), P[:, 2].max()))
        else:
            fail += 1

say('')
say('--- OLD method (T-035r1: vertex to nearest surface point), same pair, for the record ---')
for label, mesh in (('FW_FLAP (element 5)', flap), ('element 4', elements[3])):
    for k, v in enumerate(front_vanes):
        # nearest distance from every vertex of the wing piece to the vane triangles, and from every vane vertex to the wing piece triangles
        def vert_to_mesh(P, M):
            best = 1e9
            for p in P:
                for t in M[0][M[1]]:
                    q = T._closest_pt_tri(p, t[0], t[1], t[2])
                    best = min(best, float(np.linalg.norm(p - q)))
            return best
        d1 = vert_to_mesh(mesh[0], v)
        d2 = vert_to_mesh(v[0], mesh)
        say('%-20s x front vane %d: vertex method distance %.3f mm' % (label, k + 1, min(d1, d2) * 1000))
say('')
say('NEGATIVE CONTROL: %s' % ('PASSED - the new tool reports the crossings' if fail == 0 else 'FAILED - %d expected crossing(s) NOT reported: stop' % fail))
(OUT / 'negative_control_v7.txt').write_text('\n'.join(lines), encoding='utf-8')
sys.exit(0 if fail == 0 else 2)
