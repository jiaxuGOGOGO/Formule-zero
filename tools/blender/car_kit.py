"""car_kit.py  --  T-035 geometry kit for the Q18 car (pure Python, no bpy, importable by build_car_v6.py and by stand-alone tests).

Frame: car-local  X forward (rear axle x=0, front axle x=1), Y left, Z up, ground z=0.

What this adds over the T-029..T-032 helpers (box / prism / cylinder / ruled loft only):
    pchip(xs, ys)                         monotone cubic interpolation (a profile that must fall monotonically never overshoots)
    profile(ctrl, corners, per)           closed cross-section through control points: smooth centripetal Catmull-Rom between sharp corners
    loft_stations(...)                    SPLINE LOFT: section control points interpolated along x with pchip, dense stations, each section resampled by profile()
    airfoil(...)                          cambered aerofoil outline (round leading edge, tapering tail, parabolic camber, angle of attack)
    foil_loft(...)                        aerofoil swept along y (optionally with a quarter-arc bend = a tip that curls up into an end plate)
    tube(...)                             circle swept along a curved path (parallel-transport frames) with end caps
    prism_xz / prism_y                    arbitrary (also concave) polygon extruded, ear-clipped caps
    check_group_manifold(g)               closedness / orientation test on a G without Blender
All faces are quads (a triangle is a quad with c == d); G.f rows are (a, b, c, d, material, group).
"""
import math


# ---------------------------------------------------------------- small vector helpers
def vsub(a, b): return (a[0] - b[0], a[1] - b[1], a[2] - b[2])
def vadd(a, b): return (a[0] + b[0], a[1] + b[1], a[2] + b[2])
def vmul(a, k): return (a[0] * k, a[1] * k, a[2] * k)
def vdot(a, b): return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
def vcross(a, b): return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
def vlen(a): return math.sqrt(vdot(a, a))
def vnorm(a):
    l = vlen(a)
    return (a[0] / l, a[1] / l, a[2] / l) if l > 1e-15 else (0.0, 0.0, 0.0)
def clamp(v, a, b): return max(a, min(b, v))
def lerp(a, b, k): return a + (b - a) * k


def centroid(pts):
    n = len(pts)
    return tuple(sum(p[i] for p in pts) / n for i in range(3))


# ---------------------------------------------------------------- face container
class G:
    """faces = list of (a, b, c, d, material, group); a quad with c == d is a triangle; groups keep separate vertex sets when meshed (one closed solid per group)"""
    def __init__(s): s.f = []; s.grp = 0
    def new(s): s.grp += 1
    def quad(s, a, b, c, d, m): s.f.append((tuple(a), tuple(b), tuple(c), tuple(d), m, s.grp))
    def tri(s, a, b, c, m): s.f.append((tuple(a), tuple(b), tuple(c), tuple(c), m, s.grp))
    def ntris(s):
        n = 0
        for a, b, c, d, m, gr in s.f:
            n += 1 if (c == d or a == d or a == b or b == c) else 2
        return n


def qdir(g, a, b, c, d, nx, ny, nz, m):
    """add the quad (a,b,c,d) wound so that its normal points to the half space of (nx,ny,nz)"""
    u = vsub(c, a); v = vsub(d, b); n = vcross(u, v)
    if vdot(n, n) < 1e-18: return
    if vdot(n, (nx, ny, nz)) >= 0: g.quad(a, b, c, d, m)
    else: g.quad(b, a, d, c, m)


def qout(g, a, b, c, d, ref, m):
    """quad wound so that the normal points away from the point `ref`"""
    cx = (a[0] + b[0] + c[0] + d[0]) / 4 - ref[0]; cy = (a[1] + b[1] + c[1] + d[1]) / 4 - ref[1]; cz = (a[2] + b[2] + c[2] + d[2]) / 4 - ref[2]
    qdir(g, a, b, c, d, cx, cy, cz, m)


def qin(g, a, b, c, d, ref, m):
    """quad wound so that the normal points TOWARDS `ref` (inner walls of a cavity)"""
    cx = ref[0] - (a[0] + b[0] + c[0] + d[0]) / 4; cy = ref[1] - (a[1] + b[1] + c[1] + d[1]) / 4; cz = ref[2] - (a[2] + b[2] + c[2] + d[2]) / 4
    qdir(g, a, b, c, d, cx, cy, cz, m)


# ---------------------------------------------------------------- polygon triangulation (ear clipping, planar polygon in 3-space)
def _newell(pts):
    n = [0.0, 0.0, 0.0]
    for i in range(len(pts)):
        p, q = pts[i], pts[(i + 1) % len(pts)]
        n[0] += (p[1] - q[1]) * (p[2] + q[2]); n[1] += (p[2] - q[2]) * (p[0] + q[0]); n[2] += (p[0] - q[0]) * (p[1] + q[1])
    return n


def triangulate(pts):
    """ear clipping; returns a list of index triples into `pts` (polygon must be simple and planar, any winding)"""
    n = len(pts)
    if n < 3: return []
    if n == 3: return [(0, 1, 2)]
    nm = _newell(pts); ax = max(range(3), key=lambda i: abs(nm[i]))
    u, v = [i for i in range(3) if i != ax]
    P = [(p[u], p[v]) for p in pts]
    area = sum(P[i][0] * P[(i + 1) % n][1] - P[(i + 1) % n][0] * P[i][1] for i in range(n)) / 2
    idx = list(range(n))
    if area < 0: idx.reverse()
    out = []; guard = 0

    def cross(o, a, b): return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    def inside(p, a, b, c):
        d1, d2, d3 = cross(a, b, p), cross(b, c, p), cross(c, a, p)
        return d1 >= -1e-14 and d2 >= -1e-14 and d3 >= -1e-14
    while len(idx) > 3 and guard < 10 * n * n:
        guard += 1; clipped = False
        m = len(idx)
        for k in range(m):
            i0, i1, i2 = idx[(k - 1) % m], idx[k], idx[(k + 1) % m]
            a, b, c = P[i0], P[i1], P[i2]
            if cross(a, b, c) <= 1e-14: continue
            if any(inside(P[j], a, b, c) for j in idx if j not in (i0, i1, i2)): continue
            out.append((i0, i1, i2)); idx.pop(k); clipped = True; break
        if not clipped:                         # no strictly convex ear: a (near) collinear vertex blocks the loop -> clip it away as a zero-area ear (the cap keeps every boundary edge)
            for k in range(m):
                i0, i1, i2 = idx[(k - 1) % m], idx[k], idx[(k + 1) % m]
                a, b, c = P[i0], P[i1], P[i2]
                if abs(cross(a, b, c)) <= 1e-9:
                    out.append((i0, i1, i2)); idx.pop(k); clipped = True; break
        if not clipped:                         # numerical dead end: fan the rest
            for k in range(1, len(idx) - 1): out.append((idx[0], idx[k], idx[k + 1]))
            idx = []; break
    if len(idx) == 3: out.append((idx[0], idx[1], idx[2]))
    return out


def cap_poly(g, pts, ref, m):
    """close a planar polygon with ear-clipped triangles; ALL triangles get the orientation of the polygon's Newell normal, flipped as a whole so that it faces away from `ref`
    (orienting every triangle against `ref` separately flips single triangles of a concave outline)"""
    nm = _newell(pts); c = centroid(pts)
    sgn = 1.0 if vdot(nm, vsub(c, ref)) >= 0 else -1.0
    tn = (nm[0] * sgn, nm[1] * sgn, nm[2] * sgn)
    # The cap must use EXACTLY the polygon vertices the side quads use (a vertex dropped here would leave an unpaired side edge), so collinear points stay; instead of
    # discarding them the ear clipper below is made robust: an ear with (near) zero area is clipped as a zero-area triangle that qdir() drops, and the neighbouring
    # triangles keep the shared vertex -> every polygon edge is still used exactly once by the cap.
    for i, j, k in triangulate(pts):
        qdir(g, pts[i], pts[j], pts[k], pts[k], tn[0], tn[1], tn[2], m)


def ring_normal(pts):
    """Newell normal of a closed ring (right-hand rule along the vertex order)"""
    return _newell(pts)


def side_quads(g, A, B, m, fm=None):
    """join two corresponding rings A, B (same count, `B` displaced along the sweep direction d) with quads that face OUTWARD, decided from the ring's own winding and the sweep direction
    (NOT from a centroid: a centroid test flips the quads that line a concave notch or a thin tail).  fm(j) -> material of edge j (None skips)."""
    n = len(A); cA = centroid(A); cB = centroid(B)
    d = vsub(cB, cA); nm = ring_normal(A)
    # outward side normal of edge (A[j], A[j+1]) for a ring whose Newell normal is nm and which is swept along d:  e x d  (e = edge direction) points outward when nm . d > 0
    sgn = 1.0 if vdot(nm, d) > 0 else -1.0
    for j in range(n):
        j2 = (j + 1) % n
        mm = m if fm is None else fm(j)
        if mm is None: continue
        e = vsub(A[j2], A[j]); o = vcross(e, d); o = (o[0] * sgn, o[1] * sgn, o[2] * sgn)
        qdir(g, A[j], A[j2], B[j2], B[j], o[0], o[1], o[2], mm)


# ---------------------------------------------------------------- lofting (ruled between given sections: the same behaviour as T-032 `loft`)
def loft(g, secs, colfn, capA=None, capB=None):
    """secs: list of closed loops with equal point counts (consecutive sections are joined by quads facing OUTWARD by the ring's own winding, so U-shaped / notched sections are safe);
    colfn: material or fn(j, s) -> material (None skips the quad); capA/capB: material of the end caps (None = left open)"""
    g.new()
    n = len(secs[0]); cs = [centroid(s) for s in secs]
    f = colfn if callable(colfn) else (lambda j, s: colfn)
    for s in range(len(secs) - 1):
        side_quads(g, secs[s], secs[s + 1], 0, fm=(lambda j, s=s: f(j, s)))
    if capA is not None: cap_poly(g, secs[0], cs[1], capA)
    if capB is not None: cap_poly(g, secs[-1], cs[-2], capB)


# ---------------------------------------------------------------- monotone cubic interpolation (Fritsch-Carlson / Butland)
def pchip(xs, ys):
    pts = sorted(zip(xs, ys)); X = [p[0] for p in pts]; Y = [p[1] for p in pts]; n = len(X)
    if n == 1: return lambda x: Y[0]
    h = [X[i + 1] - X[i] for i in range(n - 1)]; d = [(Y[i + 1] - Y[i]) / h[i] for i in range(n - 1)]
    m = [0.0] * n
    if n == 2: m = [d[0], d[0]]
    else:
        for i in range(1, n - 1):
            if d[i - 1] * d[i] <= 0: m[i] = 0.0
            else:
                w1 = 2 * h[i] + h[i - 1]; w2 = h[i] + 2 * h[i - 1]
                m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])

        def endslope(h0, h1, d0, d1):
            s = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1)
            if s * d0 <= 0: return 0.0
            if d0 * d1 <= 0 and abs(s) > 3 * abs(d0): return 3 * d0
            return s
        m[0] = endslope(h[0], h[1], d[0], d[1]); m[-1] = endslope(h[-1], h[-2], d[-1], d[-2])

    def f(x):
        if x <= X[0]: return Y[0]            # clamp (no extrapolation): a station outside the control range keeps the end value
        if x >= X[-1]: return Y[-1]
        lo, hi = 0, n - 1
        while hi - lo > 1:
            mid = (lo + hi) // 2
            if X[mid] <= x: lo = mid
            else: hi = mid
        t = (x - X[lo]) / h[lo]; t2, t3 = t * t, t * t * t
        return (2 * t3 - 3 * t2 + 1) * Y[lo] + (t3 - 2 * t2 + t) * h[lo] * m[lo] + (-2 * t3 + 3 * t2) * Y[lo + 1] + (t3 - t2) * h[lo] * m[lo + 1]
    return f


# ---------------------------------------------------------------- closed cross-section through control points with optional sharp corners
def _cr_open(P, per, alpha=0.5):
    """centripetal Catmull-Rom through P[0..n-1] (n >= 2), phantom end points by reflection; returns (points, ctrl_seg_index_of_each_edge)"""
    n = len(P)
    if n == 2:
        pts = [(lerp(P[0][0], P[1][0], k / per), lerp(P[0][1], P[1][1], k / per)) for k in range(per + 1)]
        return pts, [0] * per
    Q = [(2 * P[0][0] - P[1][0], 2 * P[0][1] - P[1][1])] + list(P) + [(2 * P[-1][0] - P[-2][0], 2 * P[-1][1] - P[-2][1])]
    out = [P[0]]; seg = []
    for i in range(1, n):
        p0, p1, p2, p3 = Q[i - 1], Q[i], Q[i + 1], Q[i + 2]

        def tj(ti, a, b): return ti + max(math.hypot(b[0] - a[0], b[1] - a[1]), 1e-9) ** alpha
        t0 = 0.0; t1 = tj(t0, p0, p1); t2 = tj(t1, p1, p2); t3 = tj(t2, p2, p3)
        for k in range(1, per + 1):
            t = t1 + (t2 - t1) * k / per

            def mix(a, b, ta, tb): return tuple(((tb - t) / (tb - ta)) * a[c] + ((t - ta) / (tb - ta)) * b[c] for c in range(2))
            A1 = mix(p0, p1, t0, t1); A2 = mix(p1, p2, t1, t2); A3 = mix(p2, p3, t2, t3)
            B1 = mix(A1, A2, t0, t2); B2 = mix(A2, A3, t1, t3)
            out.append(mix(B1, B2, t1, t2)); seg.append(i - 1)
    return out, seg


def profile(ctrl, corners=(), per=4):
    """closed profile through control points ctrl (list of (y, z), loop order), smooth between the control points listed as spans between `corners`
    (indices of control points that stay sharp; none -> one smooth closed loop).  Returns (points, seg) with seg[i] = control segment of the edge points[i] -> points[i+1 mod n]."""
    n = len(ctrl); corners = sorted(set(corners))
    if not corners:
        P = list(ctrl) + [ctrl[0], ctrl[1], ctrl[2]]
        P0 = [ctrl[-1]] + list(ctrl) + [ctrl[0], ctrl[1]]
        out = []; seg = []
        for i in range(n):
            p0, p1, p2, p3 = P0[i], P0[i + 1], P0[i + 2], P0[i + 3]

            def tj(ti, a, b): return ti + max(math.hypot(b[0] - a[0], b[1] - a[1]), 1e-9) ** 0.5
            t0 = 0.0; t1 = tj(t0, p0, p1); t2 = tj(t1, p1, p2); t3 = tj(t2, p2, p3)
            for k in range(per):
                t = t1 + (t2 - t1) * k / per

                def mix(a, b, ta, tb): return tuple(((tb - t) / (tb - ta)) * a[c] + ((t - ta) / (tb - ta)) * b[c] for c in range(2))
                A1 = mix(p0, p1, t0, t1); A2 = mix(p1, p2, t1, t2); A3 = mix(p2, p3, t2, t3)
                B1 = mix(A1, A2, t0, t2); B2 = mix(A2, A3, t1, t3)
                out.append(mix(B1, B2, t1, t2)); seg.append(i)
        return out, seg
    out = []; seg = []
    for ci in range(len(corners)):
        a = corners[ci]; b = corners[(ci + 1) % len(corners)]
        idx = [a]; k = a
        while k != b:
            k = (k + 1) % n; idx.append(k)
        span = [ctrl[i] for i in idx]
        pts, sg = _cr_open(span, per)
        out += pts[:-1]; seg += [(a + s) % n for s in sg]
    return out, seg


def loft_stations(g, stations, xs, colfn, corners=(), per=4, capA=None, capB=None, flip=False):
    """SPLINE LOFT.  stations: list of (x, [(y,z) control points ...]) with the same number of control points; xs: the dense x list to cut sections at (sorted, any direction).
    Every control-point coordinate is interpolated along x with pchip, each dense section is turned into a smooth closed profile, consecutive sections are joined by quads.
    colfn(seg_index, s) -> material or None  (seg_index = control segment of the quad, s = dense station index)."""
    sx = [s[0] for s in stations]; nc = len(stations[0][1])
    fy = [pchip(sx, [s[1][j][0] for s in stations]) for j in range(nc)]
    fz = [pchip(sx, [s[1][j][1] for s in stations]) for j in range(nc)]
    secs = []; segs = None
    for x in xs:
        ctrl = [(fy[j](x), fz[j](x)) for j in range(nc)]
        pts, sg = profile(ctrl, corners, per)
        secs.append([(x, p[0], p[1]) for p in pts]); segs = sg
    g.new()
    cs = [centroid(s) for s in secs]; n = len(secs[0])
    f = colfn if callable(colfn) else (lambda j, s: colfn)
    for s in range(len(secs) - 1):
        side_quads(g, secs[s], secs[s + 1], 0, fm=(lambda j, s=s: f(segs[j], s)))
    if capA is not None: cap_poly(g, secs[0], cs[1], capA)
    if capB is not None: cap_poly(g, secs[-1], cs[-2], capB)
    return secs


# ---------------------------------------------------------------- aerofoil
def airfoil(chord, t_max, r_le, camber, aoa_deg, n=14, t_te=0.003, taper_from=0.6):
    """closed aerofoil outline in the (x, z) plane, LE at the origin, chord towards -x (the car looks towards +x, so the trailing edge is BEHIND the leading edge).
    thickness: round nose of radius r_le (needs t_max = 2 r_le for a full semicircle), constant half thickness t_max/2 to taper_from*chord, then a linear taper to t_te at the tail;
    camber: parabolic mean line with maximum camber*chord (camber > 0 bulges the upper surface); aoa_deg rotates the whole foil about the LE, nose DOWN / tail UP for a positive angle.
    returns a list of (x, z): lower surface LE -> TE, then upper surface TE -> LE (without repeating the end points)."""
    ht = t_max / 2.0
    xs = [0.5 * chord * (1 - math.cos(math.pi * i / n)) for i in range(n + 1)]            # cosine spacing: dense at LE and TE

    def half(x):
        if x < r_le: return math.sqrt(max(r_le * r_le - (r_le - x) ** 2, 0.0)) * (ht / r_le)
        if x <= taper_from * chord: return ht
        k = (x - taper_from * chord) / ((1 - taper_from) * chord)
        return lerp(ht, t_te / 2.0, k)

    def zc(x): s = x / chord; return camber * chord * 4 * s * (1 - s)
    low = [(x, zc(x) - half(x)) for x in xs]; up = [(x, zc(x) + half(x)) for x in xs]
    ring = low + list(reversed(up))[:-1]
    ring = ring[:-1] if abs(ring[-1][0]) < 1e-12 and abs(ring[-1][1] - ring[0][1]) < 1e-12 else ring
    a = math.radians(aoa_deg); ca, sa = math.cos(a), math.sin(a)
    out = []
    for x, z in ring:                                   # chord direction is -x; rotate so that the TE goes up for aoa > 0
        px, pz = -x, z                                  # local: +px towards the TE (backwards)
        rx, rz = px * ca - pz * sa, px * sa + pz * ca   # rotation about the LE by +aoa in the (px, z) plane: a point at px > 0 (towards the tail) goes UP
        out.append((-rx, rz))
    return out


def foil_loft(g, foil, x0, z0, ys, colfn, scale=None, cap_mat=None, ref_shift=0.0):
    """sweep the aerofoil outline `foil` ((x,z) relative to its LE) along y: one section per entry of `ys` (list of y values; or of (y, dz, dxscale) tuples),
    LE at (x0, y, z0 + dz).  Quads facing outward; end caps with ear clipping.  colfn(i, s) -> material of outline edge i (None skips)."""
    g.new(); secs = []
    for e in ys:
        y, dz, sx = (e, 0.0, 1.0) if not isinstance(e, tuple) else (e[0], e[1], e[2])
        secs.append([(x0 + sx * px, y, z0 + dz + pz) for px, pz in foil])
    n = len(foil); cs = [centroid(s) for s in secs]
    f = colfn if callable(colfn) else (lambda j, s: colfn)
    for s in range(len(secs) - 1):
        side_quads(g, secs[s], secs[s + 1], 0, fm=(lambda j, s=s: f(j, s)))
    if cap_mat is not None:
        cap_poly(g, secs[0], cs[1], cap_mat); cap_poly(g, secs[-1], cs[-2], cap_mat)
    return secs


def foil_bend(g, foil, x0, z0, y_start, sign, bend_r, wall_h, colfn, n_arc=6, n_wall=1, cap_mat=None):
    """tip of an aerofoil wing that curls up into a vertical wall: the aerofoil outline (offsets h = z - z0 measured along the path normal) is swept along a path
    that runs along y from y_start (flat), turns by 90 degrees up with radius bend_r (quarter arc, n_arc steps) and continues straight up for wall_h.
    `sign` = +1 for the left (+y) wing tip, -1 for the right.  At the wall the offset direction is horizontal and points to the car centre line, i.e. the wall has the aerofoil as its horizontal section.
    returns the list of 3D sections."""
    g.new(); secs = []
    path = [(y_start, z0, 0.0, 1.0)]                    # (y_abs, z, normal_y, normal_z): flat part, normal = +z
    for k in range(1, n_arc + 1):
        a = k / n_arc * math.pi / 2
        py = y_start + bend_r * math.sin(a); pz = z0 + bend_r * (1 - math.cos(a))
        path.append((py, pz, -math.sin(a), math.cos(a)))   # normal rotates from +z to -y (towards the centre line)
    last = path[-1]
    for k in range(1, n_wall + 1):
        path.append((last[0], last[1] + wall_h * k / n_wall, -1.0, 0.0))
    for py, pz, ny, nz in path:
        sec = []
        for px, h in foil:
            sec.append((x0 + px, sign * (py + ny * (h - 0.0) ), pz + nz * (h - 0.0)))
        secs.append(sec)
    return secs


# ---------------------------------------------------------------- extrusions
def prism_xz(g, poly_xz, y0, y1, m_side, m_out=None, m_in=None):
    """polygon in the (x, z) plane (any simple polygon) extruded from y0 to y1; m_out = material of the face at max(y0,y1), m_in of the face at min(y0,y1)"""
    g.new()
    lo, hi = min(y0, y1), max(y0, y1)
    A = [(x, lo, z) for x, z in poly_xz]; B = [(x, hi, z) for x, z in poly_xz]
    ref = centroid(A + B)
    side_quads(g, A, B, m_side)
    cap_poly(g, B, ref, m_side if m_out is None else m_out)
    cap_poly(g, A, ref, m_side if m_in is None else m_in)


def prism_y(g, poly_xy, z0, z1, m_side, m_top=None, m_bot=None):
    """polygon in the (x, y) plane extruded from z0 to z1"""
    g.new()
    lo, hi = min(z0, z1), max(z0, z1)
    A = [(x, y, lo) for x, y in poly_xy]; B = [(x, y, hi) for x, y in poly_xy]
    ref = centroid(A + B)
    side_quads(g, A, B, m_side)
    cap_poly(g, B, ref, m_side if m_top is None else m_top)
    cap_poly(g, A, ref, m_side if m_bot is None else m_bot)


def hex8(g, p, m, mtop=None, mbot=None):
    """convex hexahedron: p[0..3] bottom ring, p[4..7] top ring"""
    g.new()
    ref = centroid(p)
    qout(g, p[0], p[1], p[2], p[3], ref, m if mbot is None else mbot)
    qout(g, p[4], p[5], p[6], p[7], ref, m if mtop is None else mtop)
    for i in range(4):
        j = (i + 1) & 3
        qout(g, p[i], p[j], p[j + 4], p[i + 4], ref, m)


def box(g, cx, cy, cz, sx, sy, sz, m, mtop=None):
    hx, hy, hz = sx / 2, sy / 2, sz / 2
    hex8(g, [(cx - hx, cy - hy, cz - hz), (cx + hx, cy - hy, cz - hz), (cx + hx, cy + hy, cz - hz), (cx - hx, cy + hy, cz - hz),
             (cx - hx, cy - hy, cz + hz), (cx + hx, cy - hy, cz + hz), (cx + hx, cy + hy, cz + hz), (cx - hx, cy + hy, cz + hz)], m, mtop)


# ---------------------------------------------------------------- tube along a path
def tube(g, path, radius, nsides, m, cap_m=None, phase=0.0, radius_fn=None):
    """circle (regular nsides-gon) swept along the 3D polyline `path` (>= 2 points) with parallel-transport frames; flat end caps.  radius_fn(k) overrides the radius per path point."""
    g.new(); n = len(path)
    T = []
    for i in range(n):
        a = path[max(i - 1, 0)]; b = path[min(i + 1, n - 1)]
        T.append(vnorm(vsub(b, a)))
    ref = (0, 0, 1) if abs(T[0][2]) < 0.9 else (1, 0, 0)
    U = vnorm(vcross(T[0], ref)); V = vcross(T[0], U)
    frames = [(U, V)]
    for i in range(1, n):
        ax = vcross(T[i - 1], T[i]); s = vlen(ax); c = vdot(T[i - 1], T[i])
        U0, V0 = frames[-1]
        if s < 1e-9: frames.append((U0, V0)); continue
        ax = vmul(ax, 1 / s); ang = math.atan2(s, c)

        def rot(v):                                                   # Rodrigues
            return vadd(vadd(vmul(v, math.cos(ang)), vmul(vcross(ax, v), math.sin(ang))), vmul(ax, vdot(ax, v) * (1 - math.cos(ang))))
        frames.append((rot(U0), rot(V0)))
    secs = []
    for i in range(n):
        r = radius if radius_fn is None else radius_fn(i); U, V = frames[i]
        secs.append([vadd(path[i], vadd(vmul(U, r * math.cos(phase + 2 * math.pi * k / nsides)), vmul(V, r * math.sin(phase + 2 * math.pi * k / nsides)))) for k in range(nsides)])
    cs = [centroid(s) for s in secs]
    for s in range(n - 1):
        A, B = secs[s], secs[s + 1]; ref_ = tuple((cs[s][i] + cs[s + 1][i]) / 2 for i in range(3))
        for j in range(nsides):
            j2 = (j + 1) % nsides
            qout(g, A[j], A[j2], B[j2], B[j], ref_, m)
    cm = m if cap_m is None else cap_m
    cap_poly(g, secs[0], cs[1], cm); cap_poly(g, secs[-1], cs[-2], cm)


# ---------------------------------------------------------------- manifold check without Blender
def check_group_manifold(g, tol=6):
    """weld vertices per group (rounded to `tol` decimals); returns dict(groups, boundary_edges, nonmanifold_edges, inconsistent_edges, degenerate_faces, tris).
    A closed, consistently oriented solid has boundary 0, nonmanifold 0, inconsistent 0."""
    from collections import defaultdict
    per = defaultdict(list)
    for a, b, c, d, m, gr in g.f: per[gr].append((a, b, c, d))
    bnd = nm = inc = deg = 0; tris = 0
    for gr, faces in per.items():
        und = defaultdict(int); dr = defaultdict(int)
        for q in faces:
            vs = []
            for p in q:
                k = tuple(round(x, tol) for x in p)
                if k not in vs: vs.append(k)
            if len(vs) < 3: deg += 1; continue
            tris += len(vs) - 2
            for i in range(len(vs)):
                e = (vs[i], vs[(i + 1) % len(vs)])
                dr[e] += 1; und[frozenset(e)] += 1
        for e, k in und.items():
            if k == 1: bnd += 1
            elif k > 2: nm += 1
        inc += sum(1 for e, k in dr.items() if k > 1)
    return dict(groups=len(per), boundary_edges=bnd, nonmanifold_edges=nm, inconsistent_edges=inc, degenerate_faces=deg, tris=tris)


def bbox_of(g):
    pts = [p for f in g.f for p in f[:4]]
    return [min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]
