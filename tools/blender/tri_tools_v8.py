"""tri_tools_v8.py -- T-037: triangle-triangle intersection and face-to-face distance between triangle meshes.  Pure Python + numpy (no Blender), so every step can be run and tested on its own.

Why this exists: the T-035r1 sweep measured 'vertex to nearest surface point'.  That cannot see a thin plate that crosses another plate without any vertex of either lying near the other
(the front-wing flap crossing the front-wheel vane was reported as 28 mm).  Here two meshes are compared TRIANGLE against TRIANGLE:
    intersect(A, B)       -> list of (i, j) triangle pairs that cross or touch (distance 0)
    min_distance(A, B)    -> (distance, point on A, point on B, tri index in A, tri index in B)   exact triangle-triangle distance (edge-edge, vertex-face, face-face crossing = 0)
A mesh is (V, T): V an (n,3) float array, T an (m,3) int array.  Quads are triangulated by the caller (tri_from_faces).
Orientation is not used: the tests are on the geometry only.
"""
import math
import numpy as np

EPS = 1e-12


def tri_from_faces(V, faces):
    """fan-triangulate polygon faces (lists of indices) into an (m,3) int array"""
    out = []
    for f in faces:
        for k in range(1, len(f) - 1):
            out.append((f[0], f[k], f[k + 1]))
    return np.asarray(out, dtype=np.int64).reshape(-1, 3)


def aabb(V, T):
    P = V[T]                                    # (m,3,3)
    return P.min(axis=1), P.max(axis=1)         # (m,3) each


# ---------------------------------------------------------------- point / segment / triangle distances
def _closest_pt_seg(p, a, b):
    ab = b - a
    t = np.dot(p - a, ab) / max(np.dot(ab, ab), EPS)
    t = min(1.0, max(0.0, t))
    return a + t * ab


def _closest_pt_tri(p, a, b, c):
    """Ericson, Real-Time Collision Detection: closest point on triangle abc to p"""
    ab, ac, ap = b - a, c - a, p - a
    d1, d2 = np.dot(ab, ap), np.dot(ac, ap)
    if d1 <= 0 and d2 <= 0:
        return a
    bp = p - b
    d3, d4 = np.dot(ab, bp), np.dot(ac, bp)
    if d3 >= 0 and d4 <= d3:
        return b
    vc = d1 * d4 - d3 * d2
    if vc <= 0 and d1 >= 0 and d3 <= 0:
        return a + (d1 / (d1 - d3)) * ab
    cp = p - c
    d5, d6 = np.dot(ab, cp), np.dot(ac, cp)
    if d6 >= 0 and d5 <= d6:
        return c
    vb = d5 * d2 - d1 * d6
    if vb <= 0 and d2 >= 0 and d6 <= 0:
        return a + (d2 / (d2 - d6)) * ac
    va = d3 * d6 - d5 * d4
    if va <= 0 and (d4 - d3) >= 0 and (d5 - d6) >= 0:
        w = (d4 - d3) / ((d4 - d3) + (d5 - d6))
        return b + w * (c - b)
    den = 1.0 / (va + vb + vc)
    return a + ab * (vb * den) + ac * (vc * den)


def _seg_seg_closest(p1, q1, p2, q2):
    """closest points between segments p1q1 and p2q2 (Ericson)"""
    d1, d2, r = q1 - p1, q2 - p2, p1 - p2
    a, e, f = np.dot(d1, d1), np.dot(d2, d2), np.dot(d2, r)
    if a <= EPS and e <= EPS:
        return p1, p2
    if a <= EPS:
        s, t = 0.0, min(1.0, max(0.0, f / e))
    else:
        c = np.dot(d1, r)
        if e <= EPS:
            t, s = 0.0, min(1.0, max(0.0, -c / a))
        else:
            b = np.dot(d1, d2)
            den = a * e - b * b
            s = min(1.0, max(0.0, (b * f - c * e) / den)) if den > EPS else 0.0
            t = (b * s + f) / e
            if t < 0.0:
                t = 0.0
                s = min(1.0, max(0.0, -c / a))
            elif t > 1.0:
                t = 1.0
                s = min(1.0, max(0.0, (b - c) / a))
    return p1 + d1 * s, p2 + d2 * t


# ---------------------------------------------------------------- triangle - triangle intersection (Moller 1997, interval overlap on the intersection line)
def _plane(a, b, c):
    n = np.cross(b - a, c - a)
    return n, -np.dot(n, a)


def tri_tri_intersect(t1, t2, tol=1e-9):
    """True when triangles t1, t2 (each (3,3)) share at least one point (crossing, touching, coplanar overlap)"""
    a1, b1, c1 = t1
    a2, b2, c2 = t2
    n2, d2 = _plane(a2, b2, c2)
    if np.dot(n2, n2) < EPS:
        return False                                            # degenerate
    du = np.array([np.dot(n2, p) + d2 for p in t1])
    sc = max(1.0, np.abs(t1).max(), np.abs(t2).max()) * math.sqrt(np.dot(n2, n2))
    du[np.abs(du) < tol * sc] = 0.0
    if (du > 0).all() or (du < 0).all():
        return False
    n1, d1 = _plane(a1, b1, c1)
    if np.dot(n1, n1) < EPS:
        return False
    dv = np.array([np.dot(n1, p) + d1 for p in t2])
    sc = max(1.0, np.abs(t1).max(), np.abs(t2).max()) * math.sqrt(np.dot(n1, n1))
    dv[np.abs(dv) < tol * sc] = 0.0
    if (dv > 0).all() or (dv < 0).all():
        return False
    if (du == 0).all():                                         # coplanar: 2D overlap test
        return _coplanar_tri_tri(t1, t2, n1)
    D = np.cross(n1, n2)
    ax = int(np.argmax(np.abs(D)))
    pu = [p[ax] for p in t1]
    pv = [p[ax] for p in t2]

    def interval(pp, dd):
        # the vertex on one side alone, the other two on the other side (or on the plane)
        if dd[0] * dd[1] > 0:
            i, j, k = 2, 0, 1
        elif dd[0] * dd[2] > 0:
            i, j, k = 1, 0, 2
        elif dd[1] * dd[2] > 0 or dd[0] != 0:
            i, j, k = 0, 1, 2
        elif dd[1] != 0:
            i, j, k = 1, 0, 2
        elif dd[2] != 0:
            i, j, k = 2, 0, 1
        else:
            return None
        t_a = pp[j] + (pp[i] - pp[j]) * dd[j] / (dd[j] - dd[i]) if dd[j] != dd[i] else pp[j]
        t_b = pp[k] + (pp[i] - pp[k]) * dd[k] / (dd[k] - dd[i]) if dd[k] != dd[i] else pp[k]
        return (min(t_a, t_b), max(t_a, t_b))
    I1 = interval(pu, du)
    I2 = interval(pv, dv)
    if I1 is None or I2 is None:
        return False
    return not (I1[1] < I2[0] - 1e-12 or I2[1] < I1[0] - 1e-12)


def _coplanar_tri_tri(t1, t2, n):
    ax = int(np.argmax(np.abs(n)))
    keep = [i for i in range(3) if i != ax]
    A = [p[keep] for p in t1]
    B = [p[keep] for p in t2]

    def inside(p, T):
        def s(a, b, c):
            return (a[0] - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (a[1] - c[1])
        d1, d2, d3 = s(p, T[0], T[1]), s(p, T[1], T[2]), s(p, T[2], T[0])
        return not ((d1 < 0 or d2 < 0 or d3 < 0) and (d1 > 0 or d2 > 0 or d3 > 0))

    def seg_cross(p1, p2, q1, q2):
        def o(a, b, c):
            return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        d1, d2, d3, d4 = o(q1, q2, p1), o(q1, q2, p2), o(p1, p2, q1), o(p1, p2, q2)
        return d1 * d2 < 0 and d3 * d4 < 0
    for i in range(3):
        for j in range(3):
            if seg_cross(A[i], A[(i + 1) % 3], B[j], B[(j + 1) % 3]):
                return True
    return any(inside(A[i], B) for i in range(3)) or any(inside(B[i], A) for i in range(3))


def tri_tri_distance(t1, t2):
    """exact minimum distance between two triangles: 0 when they intersect, otherwise the minimum over vertex-face and edge-edge pairs; returns (d, pA, pB)"""
    if tri_tri_intersect(t1, t2):
        # a point of the intersection is not needed; report the centroid distance of nothing -> zero
        return 0.0, None, None
    best = (1e18, None, None)
    for P, Q, flip in ((t1, t2, False), (t2, t1, True)):
        for p in P:
            q = _closest_pt_tri(p, Q[0], Q[1], Q[2])
            d = float(np.linalg.norm(p - q))
            if d < best[0]:
                best = (d, (q, p) if flip else (p, q), None)
    for i in range(3):
        for j in range(3):
            p, q = _seg_seg_closest(t1[i], t1[(i + 1) % 3], t2[j], t2[(j + 1) % 3])
            d = float(np.linalg.norm(p - q))
            if d < best[0]:
                best = (d, (p, q), None)
    pa, pb = best[1]
    return best[0], pa, pb


# ---------------------------------------------------------------- mesh level
def _pairs_by_aabb(mnA, mxA, mnB, mxB, margin=0.0):
    """index pairs of boxes (A boxes, B boxes) that overlap when A is grown by `margin`; numpy broadcast in chunks"""
    out = []
    nb = len(mnB)
    for i in range(len(mnA)):
        hit = np.where((mnB <= mxA[i] + margin).all(axis=1) & (mxB >= mnA[i] - margin).all(axis=1))[0]
        for j in hit:
            out.append((i, int(j)))
    return out


def intersect(meshA, meshB, tol=1e-9, limit=None):
    """all triangle pairs of two meshes that intersect (distance 0).  meshA, meshB = (V, T).  Returns a list of (i, j)."""
    VA, TA = meshA
    VB, TB = meshB
    mnA, mxA = aabb(VA, TA)
    mnB, mxB = aabb(VB, TB)
    hits = []
    for i, j in _pairs_by_aabb(mnA, mxA, mnB, mxB):
        if tri_tri_intersect(VA[TA[i]], VB[TB[j]], tol):
            hits.append((i, j))
            if limit is not None and len(hits) >= limit:
                break
    return hits


def min_distance(meshA, meshB, start=0.05):
    """minimum face-to-face distance between two meshes: (d, pA, pB, i, j).  0 when any pair of triangles intersects.  The search radius doubles until a pair is found."""
    VA, TA = meshA
    VB, TB = meshB
    mnA, mxA = aabb(VA, TA)
    mnB, mxB = aabb(VB, TB)
    r = start
    best = (1e18, None, None, -1, -1)
    for _ in range(12):
        pairs = _pairs_by_aabb(mnA, mxA, mnB, mxB, margin=r)
        if pairs:
            for i, j in pairs:
                d, pa, pb = tri_tri_distance(VA[TA[i]], VB[TB[j]])
                if d < best[0]:
                    best = (d, pa, pb, i, j)
                    if d == 0.0:
                        return best
            if best[0] <= r:
                return best
        r *= 2.0
    return best


def transform(mesh, R=None, t=None):
    V, T = mesh
    V2 = V.copy()
    if R is not None:
        V2 = V2 @ np.asarray(R).T
    if t is not None:
        V2 = V2 + np.asarray(t)
    return V2, T


def rot_axis(axis, angle):
    ax = np.asarray(axis, dtype=float)
    ax = ax / np.linalg.norm(ax)
    c, s = math.cos(angle), math.sin(angle)
    x, y, z = ax
    return np.array([[c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s],
                     [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s],
                     [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)]])


def rotate_about(mesh, pivot, axis, angle):
    V, T = mesh
    R = rot_axis(axis, angle)
    p = np.asarray(pivot, dtype=float)
    return ((V - p) @ R.T + p), T


# ---------------------------------------------------------------- OBJ reading (car-local, the same mapping as the other tools: obj (x, y, z) -> car (z, x, y))
def read_obj_objects(path):
    """{object name: (V (n,3) in car-local, T)} from an OBJ with 'o NAME' lines; vertices are shared across objects in the file"""
    V = []
    objs = {}
    cur = None
    for line in open(path, encoding='utf-8').read().splitlines():
        t = line.split()
        if not t:
            continue
        if t[0] == 'v':
            V.append((float(t[3]), float(t[1]), float(t[2])))
        elif t[0] == 'o':
            cur = t[1]
            objs[cur] = []
        elif t[0] == 'f' and cur is not None:
            objs[cur].append([int(c.split('/')[0]) - 1 for c in t[1:]])
    V = np.asarray(V, dtype=float)
    out = {}
    for name, faces in objs.items():
        T = tri_from_faces(V, faces)
        used = np.unique(T)
        remap = -np.ones(len(V), dtype=np.int64)
        remap[used] = np.arange(len(used))
        out[name] = (V[used], remap[T])
    return out


def components(mesh):
    """connected components (by shared vertex index) of a mesh -> list of meshes"""
    V, T = mesh
    par = list(range(len(V)))

    def find(a):
        while par[a] != a:
            par[a] = par[par[a]]
            a = par[a]
        return a
    for t in T:
        par[find(t[1])] = find(t[0])
        par[find(t[2])] = find(t[0])
    groups = {}
    for i, t in enumerate(T):
        groups.setdefault(find(t[0]), []).append(i)
    out = []
    for g in groups.values():
        Tg = T[g]
        used = np.unique(Tg)
        remap = -np.ones(len(V), dtype=np.int64)
        remap[used] = np.arange(len(used))
        out.append((V[used], remap[Tg]))
    return out
