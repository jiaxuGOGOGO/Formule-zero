"""shell_tools_v10.py -- T-038 step 2: geometry helpers for the curved parts (pure numpy, no Blender, no booleans).

A mesh is (V, T) as everywhere (design coordinates, closed, outward triangles, welded vertices).
  weld(V, T)                      merge vertices at the same position, drop triangles with a repeated vertex
  triangulate_loop(ids, xy)       ear clipping of a simple planar loop that tolerates duplicate and collinear points
  loft3d(loops)                   closed solid through 3D loops (same number of points, same order, one loop per station); both ends are closed by planar caps
  prism_xz(poly, y0, y1)          a polygon in (x, z) extruded between y0 and y1
  mirror_y(mesh), volume(mesh), consistent(mesh)
"""
import math
import numpy as np

KEY = 1e7


def volume(mesh):
    V, T = mesh
    a, b, c = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
    return float(np.einsum('ij,ij->i', a, np.cross(b, c)).sum() / 6.0)


def weld(V, T):
    V = np.asarray(V, dtype=float)
    T = np.asarray(T, dtype=np.int64).reshape(-1, 3)
    key = np.round(V * KEY).astype(np.int64)
    mp, newV = {}, []
    idx = np.empty(len(V), dtype=np.int64)
    for i, k in enumerate(map(tuple, key)):
        j = mp.get(k)
        if j is None:
            j = len(newV)
            mp[k] = j
            newV.append(V[i])
        idx[i] = j
    T2 = idx[T]
    keep = (T2[:, 0] != T2[:, 1]) & (T2[:, 1] != T2[:, 2]) & (T2[:, 0] != T2[:, 2])
    return np.array(newV), T2[keep], idx


def consistent(mesh):
    """every directed edge appears exactly once and its reverse exactly once (a closed, consistently oriented surface)"""
    V, T = mesh
    cnt = {}
    for t in T:
        for i in range(3):
            e = (int(t[i]), int(t[(i + 1) % 3]))
            cnt[e] = cnt.get(e, 0) + 1
    if any(v != 1 for v in cnt.values()):
        return False
    return all((b, a) in cnt for (a, b) in cnt)


def _cross(o, a, b):
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])


def triangulate_loop(ids, xy):
    """ids: vertex ids round a simple planar loop (consecutive repeats allowed); xy: dict id -> (u, v).  Returns triangles of ids with the SAME sense as the loop."""
    loop = []
    for i in ids:
        if not loop or loop[-1] != i:
            loop.append(i)
    while len(loop) > 1 and loop[0] == loop[-1]:
        loop.pop()
    n = len(loop)
    if n < 3:
        return []
    area = sum(xy[loop[i]][0] * xy[loop[(i + 1) % n]][1] - xy[loop[(i + 1) % n]][0] * xy[loop[i]][1] for i in range(n)) / 2
    flip = area < 0
    if flip:
        loop = loop[::-1]
    red = list(range(n))
    changed = True
    while changed and len(red) > 3:
        changed = False
        for k in range(len(red)):
            a, b, c = loop[red[k - 1]], loop[red[k]], loop[red[(k + 1) % len(red)]]
            cr = _cross(xy[a], xy[b], xy[c])
            if abs(cr) <= 1e-10 * max(1e-9, math.hypot(xy[c][0] - xy[a][0], xy[c][1] - xy[a][1])):
                red.pop(k)
                changed = True
                break
    R = [loop[i] for i in red]
    extra = {}
    for k in range(len(red)):
        i0, i1 = red[k], red[(k + 1) % len(red)]
        between = []
        j = (i0 + 1) % n
        while j != i1:
            between.append(loop[j])
            j = (j + 1) % n
        if between:
            extra[(loop[i0], loop[i1])] = between
    idx = list(range(len(R)))
    tris = []

    def strictly_inside(p, a, b, c):
        e = 1e-12
        return _cross(a, b, p) > e and _cross(b, c, p) > e and _cross(c, a, p) > e
    guard = 0
    while len(idx) > 3 and guard < 100000:
        guard += 1
        for k in range(len(idx)):
            i0, i1, i2 = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            a, b, c = xy[R[i0]], xy[R[i1]], xy[R[i2]]
            if _cross(a, b, c) <= 1e-14:
                continue
            if any(strictly_inside(xy[R[j]], a, b, c) for j in idx if j not in (i0, i1, i2)):
                continue
            tris.append((R[i0], R[i1], R[i2]))
            idx.pop(k)
            break
        else:
            raise RuntimeError('ear clipping stuck')
    if len(idx) == 3:
        tris.append((R[idx[0]], R[idx[1]], R[idx[2]]))
    out = []
    work = list(tris)
    while work:
        a, b, c = work.pop()
        done = False
        for (p, q, t) in ((a, b, c), (b, c, a), (c, a, b)):
            if (p, q) in extra:
                chain = [p] + extra.pop((p, q)) + [q]
                for u, v in zip(chain[:-1], chain[1:]):
                    work.append((u, v, t))
                done = True
                break
        if not done:
            out.append((a, b, c))
    if flip:
        out = [(a, c, b) for a, b, c in out]
    return out


def _cap(loop_ids, W, d_out):
    """triangles closing a planar loop of welded vertex ids, oriented so that the normal points along d_out (a 3-vector)"""
    pts = np.array([W[i] for i in loop_ids])
    # Newell normal
    nrm = np.zeros(3)
    for k in range(len(pts)):
        a, b = pts[k], pts[(k + 1) % len(pts)]
        nrm += np.array([(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])])
    drop = int(np.argmax(np.abs(nrm)))
    keep = [k for k in range(3) if k != drop]
    xy = {i: (float(W[i][keep[0]]), float(W[i][keep[1]])) for i in loop_ids}
    tris = triangulate_loop(loop_ids, xy)
    out = []
    for a, b, c in tris:
        n = np.cross(W[b] - W[a], W[c] - W[a])
        out.append((a, b, c) if n @ d_out > 0 else (a, c, b))
    return out


def loft3d(loops):
    """closed solid through 3D loops (each a list of (x, y, z)); consecutive loops are joined point to point"""
    m = len(loops)
    n = len(loops[0])
    V = []
    for L in loops:
        assert len(L) == n
        V += [tuple(p) for p in L]
    T = []
    for i in range(m - 1):
        for k in range(n):
            k2 = (k + 1) % n
            a, b, c, d = i * n + k, i * n + k2, (i + 1) * n + k2, (i + 1) * n + k
            T += [(a, b, c), (a, c, d)]
    W, T2, idx = weld(V, T)
    c0 = np.mean([W[idx[k]] for k in range(n)], axis=0)
    c1 = np.mean([W[idx[(m - 1) * n + k]] for k in range(n)], axis=0)
    ax = c1 - c0
    front = [int(idx[k]) for k in range(n)]
    rear = [int(idx[(m - 1) * n + k]) for k in range(n)]
    caps = _cap(front, W, -ax) + _cap(rear, W, ax)
    caps = np.asarray(caps, dtype=np.int64).reshape(-1, 3)
    m1 = (W, np.vstack([T2, caps]))
    m2 = (W, np.vstack([T2[:, ::-1], caps]))
    if consistent(m1) and volume(m1) > 0:
        return m1
    if consistent(m2) and volume(m2) > 0:
        return m2
    # last resort: report which of them is closer to consistent (the caller's checks will flag it)
    return m1 if volume(m1) > 0 else m2


def prism_xz(poly, y0, y1):
    """a simple polygon in (x, z), extruded between y0 < y1: closed, outward"""
    n = len(poly)
    V = [(p[0], y0, p[1]) for p in poly] + [(p[0], y1, p[1]) for p in poly]
    T = []
    for i in range(n):
        j = (i + 1) % n
        T += [(i, j, n + j), (i, n + j, n + i)]
    W, T2, idx = weld(V, T)
    left = [int(idx[k]) for k in range(n)]
    right = [int(idx[n + k]) for k in range(n)]
    caps = _cap(left, W, np.array([0, -1.0, 0])) + _cap(right, W, np.array([0, 1.0, 0]))
    caps = np.asarray(caps, dtype=np.int64).reshape(-1, 3)
    m1 = (W, np.vstack([T2, caps]))
    m2 = (W, np.vstack([T2[:, ::-1], caps]))
    if consistent(m1) and volume(m1) > 0:
        return m1
    if consistent(m2) and volume(m2) > 0:
        return m2
    return m1 if volume(m1) > 0 else m2


def mirror_y(mesh):
    V, T = mesh
    W = V.copy()
    W[:, 1] = -W[:, 1]
    return W, T[:, ::-1].copy()
