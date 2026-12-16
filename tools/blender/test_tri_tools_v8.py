"""test_tri_tools_v8.py -- known-answer tests of tri_tools_v8 (no Blender).  Run: python tools/blender/test_tri_tools_v8.py"""
import sys
import math
import numpy as np
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import tri_tools_v8 as T

R = []


def check(name, ok, detail=''):
    R.append(bool(ok))
    print(('PASS ' if ok else 'FAIL ') + name + ('  ' + detail if detail else ''))


def tri(*pts):
    return np.array(pts, dtype=float)


A = tri((0, 0, 0), (1, 0, 0), (0, 1, 0))
# 1 crossing: a triangle standing through A
B = tri((0.2, 0.2, -0.5), (0.4, 0.2, 0.5), (0.3, 0.6, 0.5))
check('crossing triangles intersect', T.tri_tri_intersect(A, B))
check('crossing distance is 0', T.tri_tri_distance(A, B)[0] == 0.0)
# 2 parallel, 0.3 above
C = A + np.array([0, 0, 0.3])
check('parallel triangles do not intersect', not T.tri_tri_intersect(A, C))
d = T.tri_tri_distance(A, C)[0]
check('parallel distance 0.3', abs(d - 0.3) < 1e-12, '%.6f' % d)
# 3 vertex above a face
D = tri((0.2, 0.2, 0.1), (0.9, 0.9, 1.0), (0.1, 0.7, 1.0))
check('vertex-face distance 0.1', abs(T.tri_tri_distance(A, D)[0] - 0.1) < 1e-12, '%.6f' % T.tri_tri_distance(A, D)[0])
# 4 edge-edge skew distance
E = tri((0.5, -0.5, 0.2), (0.5, 0.5, 0.2), (2.0, 0.0, 0.2))        # edge x=0.5 crossing above the hypotenuse side of A
dd = T.tri_tri_distance(A, E)[0]
check('edge-edge distance 0.2', abs(dd - 0.2) < 1e-9, '%.6f' % dd)
# 5 touching at a vertex
F = tri((0, 0, 0), (-1, 0, 0.5), (0, -1, 0.5))
check('touching at a vertex counts as intersecting', T.tri_tri_intersect(A, F))
# 6 coplanar overlap and coplanar separated
G = tri((0.2, 0.2, 0), (1.2, 0.2, 0), (0.2, 1.2, 0))
check('coplanar overlapping triangles intersect', T.tri_tri_intersect(A, G))
H = tri((2, 0, 0), (3, 0, 0), (2, 1, 0))
check('coplanar separated triangles do not intersect', not T.tri_tri_intersect(A, H))
check('coplanar separated distance 1.0', abs(T.tri_tri_distance(A, H)[0] - 1.0) < 1e-12)
# 7 THE case the vertex method misses: two long thin plates crossing like an X, no vertex of either near the other
P1 = np.array([[-1.0, -0.01, 0.0], [1.0, -0.01, 0.0], [1.0, 0.01, 0.0], [-1.0, 0.01, 0.0]])
P2 = np.array([[0.0, -1.0, -0.2], [0.0, 1.0, -0.2], [0.0, 1.0, 0.2], [0.0, -1.0, 0.2]])
m1 = (P1, T.tri_from_faces(P1, [[0, 1, 2, 3]]))
m2 = (P2, T.tri_from_faces(P2, [[0, 1, 2, 3]]))
hits = T.intersect(m1, m2)
check('X-crossing thin plates are reported as intersecting', len(hits) > 0, '%d triangle pairs' % len(hits))
# nearest vertex of plate 1 to plate 2: the vertices are 1.0 away, which is what the T-035r1 vertex method would have reported
vd = min(float(np.min(np.linalg.norm(m2[0][m2[1]].reshape(-1, 3) - p, axis=1))) for p in P1)
check('the vertex-to-vertex distance of that pair is large (the old method could not see it)', vd > 0.9, 'nearest vertex pair %.3f' % vd)
# 8 mesh min distance: two boxes 0.05 apart
def box(x0, x1, y0, y1, z0, z1):
    V = np.array([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], dtype=float)
    F = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [0, 4, 7, 3], [1, 2, 6, 5]]
    return V, T.tri_from_faces(V, F)
b1 = box(0, 1, 0, 1, 0, 1)
b2 = box(1.05, 2, 0, 1, 0, 1)
d = T.min_distance(b1, b2)[0]
check('box-box face distance 0.05', abs(d - 0.05) < 1e-12, '%.6f' % d)
b3 = box(0.9, 2, 0.2, 0.8, 0.2, 0.8)
check('overlapping boxes report distance 0', T.min_distance(b1, b3)[0] == 0.0 and len(T.intersect(b1, b3)) > 0)
b4 = box(0.2, 0.8, 0.2, 0.8, 0.2, 0.8)                                 # a box fully inside another: surfaces do not intersect, distance to the surface 0.2
check('box fully inside another: no surface intersection', len(T.intersect(b1, b4)) == 0)
check('...and the surface distance is 0.2', abs(T.min_distance(b1, b4)[0] - 0.2) < 1e-12)
# 9 rotation helper: 90 degrees about z maps (1,0,0) to (0,1,0)
V2, _ = T.rotate_about((np.array([[1.0, 0, 0]]), np.zeros((0, 3), dtype=int)), (0, 0, 0), (0, 0, 1), math.pi / 2)
check('rotate_about z by 90 degrees', np.allclose(V2[0], [0, 1, 0], atol=1e-12))
print('\nRESULT: %s (%d PASS, %d FAIL)' % ('ALL PASS' if all(R) else 'FAILED', sum(R), len(R) - sum(R)))
sys.exit(0 if all(R) else 1)
