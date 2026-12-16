"""frame_v8r1.py -- T-037r1 (copy of frame_v8.py: floor, shoulder band, rear platform and well changed per the r1 instruction):  the FRAME (never moves), the four wheels and the suspension stand-ins of the hidden-transformer grey model.  Pure Python/numpy, no Blender.

A mesh is (V, T) as in tri_tools_v8.  Everything is built in DESIGN coordinates (x from the nose, y half width, z height) and converted to car-local with to_car().
Closed, outward-facing triangles: boxes, extruded polygons, lathe solids.  Keeping the winding right matters for the later volume and 'hidden volume' numbers.
"""
import math
import numpy as np
import car_params_v10 as P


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
def tub_rear_blocks(x0, x1, hw, z0, z1):
    """the rear block x 1.560..1.700 of the tub, round the well (x 1.580..1.660, |y| <= 0.062, floor z 0.130): five boxes, no booleans"""
    w = P.WELL
    wx0, wx1 = w['x']
    wh = w['hw']
    fs = P.FIN_SLOT                                          # step 2: the slot for the shark fin (|y| <= 0.006, floor 0.160) is cut through the rear block behind the well
    return [box(x0, wx0, -hw, hw, z0, z1),
            box(wx1, x1, fs['hw'], hw, z0, z1), box(wx1, x1, -hw, -fs['hw'], z0, z1), box(wx1, x1, -fs['hw'], fs['hw'], z0, fs['floor']),
            box(wx0, wx1, wh, hw, z0, z1), box(wx0, wx1, -hw, -wh, z0, z1),
            box(wx0, wx1, -wh, wh, z0, w['floor'])]


def rear_platform_blocks():
    """the raised cockpit rear platform x 1.560..1.700, |y| <= 0.145, z 0.200..0.235 (r1 item 1.3), round the same well"""
    pl, w = P.REAR_PLATFORM, P.WELL
    x0, x1 = pl['x']
    hw = pl['hw']
    z0, z1 = P.MONO['z'][1], pl['top']
    wx0, wx1 = w['x']
    wh = w['hw']
    fs = P.FIN_SLOT                                          # step 2: the same slot through the platform (the platform bottom 0.200 is above the slot floor 0.160: the slot goes through, the tub top below it has it too)
    return [box(x0, wx0, -hw, hw, z0, z1), box(wx1, x1, fs['hw'], hw, z0, z1), box(wx1, x1, -hw, -fs['hw'], z0, z1), box(wx0, wx1, wh, hw, z0, z1), box(wx0, wx1, -hw, -wh, z0, z1)]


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
             *tub_rear_blocks(cx1, x1, hw, z0, z1),         # rear block, with the well of the intake tower Z4B (r1 item 1.3)
             box(cx0, cx1, chw, hw, z0, z1),                 # left wall
             box(cx0, cx1, -hw, -chw, z0, z1),               # right wall
             box(cx0, cx1, -chw, chw, z0, zf)]               # floor of the pocket
    return parts, dict(pocket_floor=zf)


def floor_plate():
    """T-038 floor: z 0.012..0.030; the outline follows P.FLOOR['edge'] (the waist polyline: 0.199 in front, then out to the pod skin minus 0.012, then 0.218 behind x 1.629), mirrored.
    Behind x 1.970 the top 6 mm are cut into three grooves for the diffuser fins Z5B (a thin slab z 0.012..0.024 plus four ribs z 0.024..0.030 between the grooves).  Returns a list of closed meshes."""
    f = P.FLOOR
    edge = f['edge']
    g = P.FIN_GROOVE
    xg0 = g['x'][0]
    x1 = f['x'][1]
    z0, z1 = f['z']
    main = [(x, y) for x, y in edge if x < xg0 - 1e-12]
    # the outline up to x 1.970 (the edge value there is interpolated on the last straight piece, which is constant 0.218 behind x 1.629)
    main.append((xg0, edge[-1][1]))
    right = [(x, -y) for x, y in main]
    left = [(x, y) for x, y in main][::-1]
    out = [extrude_polygon_xy(right + left, z0, z1)]
    hw = edge[-1][1]
    out.append(box(xg0, x1, -hw, hw, z0, g['z_floor']))
    edges = []
    hwg = g['fin_hw'] + g['side_clear']
    lo = -hw
    for c in sorted(g['centres']):
        edges.append((lo, c - hwg))
        lo = c + hwg
    edges.append((lo, hw))
    for ya, yb in edges:
        out.append(box(xg0, x1, ya, yb, g['z_floor'], z1))
    return out


def frame_parts():
    """list of (name, mesh) of everything that never moves, design coordinates"""
    parts = []
    shell, info = monocoque_shell()
    for k, m in enumerate(shell):
        parts.append(('tub%d' % k, m))
    for k, m in enumerate(floor_plate()):
        parts.append(('floor%d' % k, m))
    for k, m in enumerate(rear_platform_blocks()):
        parts.append(('rear_platform%d' % k, m))
    parts.append(('seat', box(1.360, 1.480, -0.060, 0.060, info['pocket_floor'], 0.150)))
    parts.append(('steering_wheel', box(1.120, 1.150, -0.050, 0.050, 0.140, 0.190)))
    for x0, x1 in P.BAND_X:
        parts.append(('band_x_%.3f' % x0, box(x0, x1, -P.MONO['hw'], P.MONO['hw'], P.MONO['z'][0], P.MONO['z'][1])))
    # suspension stand-ins: two rods per wheel from the tub/floor edge to the wheel centre height (thin boxes; placeholders)
    for name, (cx, cy, cz) in P.wheel_centres_design().items():
        sd = 1 if cy > 0 else -1
        inner = sd * (0.145 if cx > 0.88 else P.FLOOR_FRONT_HW)           # T-038: the front rods end at the floor edge, which is 0.199 now (r1 0.200)
        hub_in = cy - sd * (P.TYRE_W / 2)
        for k, z in enumerate((cz + 0.040, cz - 0.060)):
            y0, y1 = sorted((inner, hub_in))
            parts.append(('susp_%s_%d' % (name, k), box(cx - 0.006, cx + 0.006, y0, y1, z - 0.006, z + 0.006)))
    return parts


def frame_mesh():
    return merge([m for _, m in frame_parts()])


RECESS_TOL = 1e-6


def recess_mask(name, mesh):
    """T-038: which triangles of the object `name` (DESIGN coordinates) get the third grey 'Recess_Grey' (#2E323B).  Only three things:
       the inner faces of the dark slot at the tail (Z5_FIXED): its floor face (x 2.000, |y| <= 0.030, z 0.150..0.262, normal +x) and its two side faces (|y| 0.030, x 2.000..2.115, z 0.150..0.262, normal pointing into the slot);
       the rear end face of the tail shell (Z5_FIXED): x 2.045, |y| <= 0.150, z 0.105..0.150, normal +x;
       the face of the side-pod core that looks backwards (Z3_FIXED_L / _R): x 1.618, normal +x.
       Everything else: False."""
    V, T = mesh
    out = np.zeros(len(T), dtype=bool)
    if name not in ('Z5_FIXED', 'Z3_FIXED_L', 'Z3_FIXED_R', 'Z3A_L', 'Z3A_R'):
        return out
    tri = V[T]
    nrm = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    x, y, z = tri[:, :, 0], tri[:, :, 1], tri[:, :, 2]
    tol = RECESS_TOL
    flat_x = lambda x0: (np.abs(x - x0) < tol).all(axis=1)
    flat_y = lambda y0: (np.abs(y - y0) < tol).all(axis=1)
    if name == 'Z5_FIXED':
        sh_, z0_, z1_ = 0.024, 0.170, 0.262                                     # step 2: the slot is |y| <= 0.024, z 0.170..0.262 (v9 0.030, 0.150..0.262)
        zin = (z >= z0_ - tol).all(axis=1) & (z <= z1_ + tol).all(axis=1)
        slot_floor = flat_x(2.000) & (np.abs(y) <= sh_ + tol).all(axis=1) & zin & (nrm[:, 0] > 0)
        in_x = (x >= 2.000 - tol).all(axis=1) & (x <= 2.115 + tol).all(axis=1) & zin
        side_pos = flat_y(sh_) & in_x & (nrm[:, 1] < 0)                          # the face at y = +0.024 that looks into the slot has its normal towards -y
        side_neg = flat_y(-sh_) & in_x & (nrm[:, 1] > 0)
        slot_bottom = (np.abs(z - z0_) < tol).all(axis=1) & in_x & (np.abs(y) <= sh_ + tol).all(axis=1) & (nrm[:, 2] > 0)
        shell_rear = flat_x(2.045) & (np.abs(y) <= 0.150 + tol).all(axis=1) & (z >= 0.105 - tol).all(axis=1) & (z <= 0.150 + tol).all(axis=1) & (nrm[:, 0] > 0)
        out = slot_floor | side_pos | side_neg | slot_bottom | shell_rear
    elif name.startswith('Z3A'):
        out = flat_x(1.628) & (nrm[:, 0] > 0)           # step 2: the rear bulkhead of the pod shell, its face looking backwards
    else:
        out = flat_x(1.618) & (nrm[:, 0] > 0)
    return out


def to_car_mesh(mesh):
    V, T = mesh
    W = np.empty_like(V)
    W[:, 0] = P.X_OFFSET - V[:, 0]
    W[:, 1] = V[:, 1]
    W[:, 2] = V[:, 2]
    T2 = T[:, [0, 2, 1]].copy()                              # the x flip mirrors the model: reverse the winding to keep the normals outward
    return W, T2
