"""frame_v8.py -- T-037: the FRAME (never moves), the four wheels and the suspension stand-ins of the hidden-transformer grey model.  Pure Python/numpy, no Blender.

A mesh is (V, T) as in tri_tools_v8.  Everything is built in DESIGN coordinates (x from the nose, y half width, z height) and converted to car-local with to_car().
Closed, outward-facing triangles: boxes, extruded polygons, lathe solids.  Keeping the winding right matters for the later volume and 'hidden volume' numbers.
"""
import math
import numpy as np
import car_params_v8 as P


# ---------------------------------------------------------------- primitives (design coordinates), all closed and outward
def box(x0, x1, y0, y1, z0, z1):
    V = np.array([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], dtype=float)
    Q = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (0, 4, 7, 3), (1, 2, 6, 5)]        # bottom, top, -y, +y, -x, +x  (outward for a right-handed box)
    T = []
    for a, b, c, d in Q:
        T += [(a, b, c), (a, c, d)]
    return V, np.asarray(T, dtype=np.int64)


def clean_polygon(poly, tol=1e-12):
    """drop consecutive duplicate points and points that lie on the straight line between their neighbours (a zero-length edge or a collinear point blocks the ear clipping)"""
    pts = [tuple(p) for p in poly]
    changed = True
    while changed and len(pts) > 3:
        changed = False
        out = []
        n = len(pts)
        for i in range(n):
            a, b, c = pts[i - 1], pts[i], pts[(i + 1) % n]
            if abs(b[0] - a[0]) < tol and abs(b[1] - a[1]) < tol:
                changed = True
                continue
            cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
            if abs(cr) < tol and (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) > 0:
                changed = True
                continue
            out.append(b)
        pts = out
    return pts


def extrude_polygon_xy(poly, z0, z1):
    """a simple polygon in (x, y) (counter-clockwise when seen from +z), extruded from z0 to z1; ear clipping for the caps"""
    poly = clean_polygon(poly)
    n = len(poly)
    area = sum(poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1] for i in range(n)) / 2
    if area < 0:
        poly = poly[::-1]
    V = np.array([(p[0], p[1], z0) for p in poly] + [(p[0], p[1], z1) for p in poly], dtype=float)
    T = []
    for i in range(n):
        j = (i + 1) % n
        T += [(i, j, n + j), (i, n + j, n + i)]                      # side, outward for a counter-clockwise polygon
    for (a, b, c) in _ear_clip(poly):
        T.append((a, c, b))                                           # bottom: normal -z
        T.append((n + a, n + b, n + c))                               # top: normal +z
    return V, np.asarray(T, dtype=np.int64)


def _ear_clip(poly):
    n = len(poly)
    idx = list(range(n))
    out = []

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    def inside(p, a, b, c):
        return cross(a, b, p) >= -1e-14 and cross(b, c, p) >= -1e-14 and cross(c, a, p) >= -1e-14
    guard = 0
    while len(idx) > 3 and guard < 10000:
        guard += 1
        for k in range(len(idx)):
            i0, i1, i2 = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            a, b, c = poly[i0], poly[i1], poly[i2]
            if cross(a, b, c) <= 1e-14:
                continue
            if any(inside(poly[j], a, b, c) for j in idx if j not in (i0, i1, i2)):
                continue
            out.append((i0, i1, i2))
            idx.pop(k)
            break
        else:
            break
    if len(idx) == 3:
        out.append(tuple(idx))
    return out


def lathe_x_axis(profile, n=24):
    """solid of revolution about the y axis?  -> see wheel(): kept generic: a closed profile (r, h) revolved about an axis"""
    raise NotImplementedError


def merge(meshes):
    Vs, Ts, off = [], [], 0
    for V, T in meshes:
        Vs.append(V)
        Ts.append(T + off)
        off += len(V)
    return np.vstack(Vs), np.vstack(Ts)


def volume(mesh):
    V, T = mesh
    a, b, c = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
    return float(np.einsum('ij,ij->i', a, np.cross(b, c)).sum() / 6.0)


def edge_check(mesh):
    """(boundary edges, non-manifold edges) counting by vertex index"""
    V, T = mesh
    cnt = {}
    for t in T:
        for i in range(3):
            e = tuple(sorted((int(t[i]), int(t[(i + 1) % 3]))))
            cnt[e] = cnt.get(e, 0) + 1
    return sum(1 for v in cnt.values() if v == 1), sum(1 for v in cnt.values() if v > 2)


# ---------------------------------------------------------------- the wheel: a cylinder about the y axis with chamfered shoulders
SEG = 28                      # radial segments (a grey model; 28 keeps one wheel near 150 triangles)
SHOULDER = 0.012              # chamfer size on both shoulders (my choice: about a ninth of the tyre width)


GROOVE_R, GROOVE_DEPTH = 0.090, 0.034      # a round recess in the OUTER side of every tyre for the rim discs (Z2): radius 0.090 (the rim is r <= 0.088), depth 0.034; added in T-037 item 2, the outside shape of the tyre is unchanged


def wheel(cx, cy, cz, segs=SEG):
    """closed solid: tread cylinder radius WHEEL_R, width TYRE_W (y), both outer edges chamfered by SHOULDER, and a round recess GROOVE_R x GROOVE_DEPTH in the outer side face (the side facing away from the car centre line);
    centre (cx, cy, cz) in design coordinates; axis along y.  Built as a lathe solid from a closed profile (radius, y) with the recess on the outer side."""
    R, hw = P.WHEEL_R, P.TYRE_W / 2
    sd = 1 if cy > 0 else -1                     # outer side is +y for a left wheel, -y for a right wheel
    o = sd * hw                                   # y offset of the outer face
    i_ = -sd * hw                                 # y offset of the inner face
    sh = SHOULDER
    # profile as (r, y) going round; r = 0 points lie on the axis.  inner face centre -> inner face edge -> chamfer -> tread -> chamfer -> outer face edge -> recess wall -> recess floor -> axis
    prof = [(0.0, i_), (R - sh, i_), (R, i_ + sd * sh), (R, o - sd * sh), (R - sh, o), (GROOVE_R, o), (GROOVE_R, o - sd * GROOVE_DEPTH), (0.0, o - sd * GROOVE_DEPTH)]
    V = []
    ring = []
    for (r, y) in prof:
        if r == 0.0:
            ring.append(None)
        else:
            ring.append(len(V))
            for k in range(segs):
                a = 2 * math.pi * k / segs
                V.append((cx + r * math.cos(a), cy + y, cz + r * math.sin(a)))
    c_a = len(V)
    V.append((cx, cy + prof[0][1], cz))
    c_b = len(V)
    V.append((cx, cy + prof[-1][1], cz))
    T = []
    r_idx = [q for q in ring if q is not None]       # the rings with r > 0, in profile order (6 rings)
    for q in range(len(r_idx) - 1):
        for k in range(segs):
            a, b = r_idx[q] + k, r_idx[q] + (k + 1) % segs
            c, d = r_idx[q + 1] + (k + 1) % segs, r_idx[q + 1] + k
            T += [(a, b, c), (a, c, d)]
    for k in range(segs):                            # the two flat discs on the axis: inner face and recess floor
        a, b = r_idx[0] + k, r_idx[0] + (k + 1) % segs
        T.append((c_a, b, a))
        a, b = r_idx[-1] + k, r_idx[-1] + (k + 1) % segs
        T.append((c_b, a, b))
    mesh = (np.asarray(V, dtype=float), np.asarray(T, dtype=np.int64))
    if volume(mesh) < 0:
        mesh = (mesh[0], mesh[1][:, ::-1].copy())
    return mesh


def wheels():
    W = {}
    for name, c in P.wheel_centres_design().items():
        W['WHEEL_' + name] = wheel(*c)
    return W


# ---------------------------------------------------------------- the frame (one object FRAME)
def monocoque_shell():
    """the tub x 0.880..1.700, |y| <= 0.145, z 0.020..0.200 with the cockpit opening x 1.060..1.560, |y| <= 0.102 as a pocket from the top down to z 0.060 (the tub floor); a thin-walled hollow is not needed: the tub is a solid with a pocket.
    Built as six boxes round the pocket (no booleans): front, rear, left, right walls, the floor and nothing on top of the opening."""
    m = P.MONO
    x0, x1 = m['x']
    hw = m['hw']
    z0, z1 = m['z']
    cx0, cx1 = P.COCKPIT['x']
    chw = P.COCKPIT['hw']
    zf = 0.060                                               # pocket floor
    parts = [box(x0, cx0, -hw, hw, z0, z1),                  # front
             box(cx1, x1, -hw, hw, z0, z1),                  # rear
             box(cx0, cx1, chw, hw, z0, z1),                 # left wall
             box(cx0, cx1, -hw, -chw, z0, z1),               # right wall
             box(cx0, cx1, -chw, chw, z0, zf)]               # floor of the pocket
    return parts, dict(pocket_floor=zf)


def floor_plate():
    f = P.FLOOR
    (x0, x1), hw = f['x'], f['hw']
    fx0, fx1 = f['front']['x']
    fhw = f['front']['hw']
    rx0, rx1 = f['rear']['x']
    rhw = f['rear']['hw']
    # outline from the front right corner, right side going back, then the left side coming forward.  The front wheel section starts AT the front edge of the floor (x0 == fx0 after the clip in
    # car_params_v8), so the floor front edge is only as wide as that section (|y| <= fhw): the points (x0, +-hw) of an un-notched floor must not be in the outline.
    right = []
    if fx0 > x0 + 1e-12:
        right += [(x0, -hw), (fx0, -hw)]
    right += [(fx0, -fhw), (fx1, -fhw), (fx1, -hw), (rx0, -hw), (rx0, -rhw), (rx1, -rhw), (rx1, -hw), (x1, -hw)]
    left = [(x1, hw), (rx1, hw), (rx1, rhw), (rx0, rhw), (rx0, hw), (fx1, hw), (fx1, fhw), (fx0, fhw)] + ([(fx0, hw), (x0, hw)] if fx0 > x0 + 1e-12 else [])
    return extrude_polygon_xy(right + left, f['z'][0], f['z'][1])


def frame_parts():
    """list of (name, mesh) of everything that never moves, design coordinates"""
    parts = []
    shell, info = monocoque_shell()
    for k, m in enumerate(shell):
        parts.append(('tub%d' % k, m))
    parts.append(('floor', floor_plate()))
    parts.append(('seat', box(1.360, 1.480, -0.060, 0.060, info['pocket_floor'], 0.150)))
    parts.append(('steering_wheel', box(1.120, 1.150, -0.050, 0.050, 0.140, 0.190)))
    for x0, x1 in P.BAND_X:
        parts.append(('band_x_%.3f' % x0, box(x0, x1, -P.MONO['hw'], P.MONO['hw'], P.MONO['z'][0], P.MONO['z'][1])))
    for sd in (1, -1):
        y0, y1 = sorted((sd * P.BAND_SHOULDER['y'][0], sd * P.BAND_SHOULDER['y'][1]))
        parts.append(('shoulder_band_%s' % ('L' if sd > 0 else 'R'), box(P.MONO['x'][0], P.MONO['x'][1], y0, y1, *P.BAND_SHOULDER['z'])))
    # suspension stand-ins: two rods per wheel from the tub/floor edge to the wheel centre height (thin boxes; placeholders)
    for name, (cx, cy, cz) in P.wheel_centres_design().items():
        sd = 1 if cy > 0 else -1
        inner = sd * (0.145 if cx > 0.88 else 0.200)
        hub_in = cy - sd * (P.TYRE_W / 2)
        for k, z in enumerate((cz + 0.040, cz - 0.060)):
            y0, y1 = sorted((inner, hub_in))
            parts.append(('susp_%s_%d' % (name, k), box(cx - 0.006, cx + 0.006, y0, y1, z - 0.006, z + 0.006)))
    return parts


def frame_mesh():
    return merge([m for _, m in frame_parts()])


def to_car_mesh(mesh):
    V, T = mesh
    W = np.empty_like(V)
    W[:, 0] = P.X_OFFSET - V[:, 0]
    W[:, 1] = V[:, 1]
    W[:, 2] = V[:, 2]
    T2 = T[:, [0, 2, 1]].copy()                              # the x flip mirrors the model: reverse the winding to keep the normals outward
    return W, T2
