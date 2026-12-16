"""body_v7.py  --  T-035r1 car shell (everything of BODY except the wings and the nose, which live in wings_v7.py; wheels live in wheel_v7.py).
Pure Python, uses car_kit.  Frame: X forward (rear axle 0, front axle 1), Y left, Z up, ground z=0.

Design table (all numbers in this file or car_params_v7.py):
  monocoque  : spline loft (loft_stations, pchip along x) of an 8-control-point cross-section -> smooth shoulders, a waist, a cockpit hollow, NOT boxes
  engine cover: top falls monotonically from the air-box roof 0.300 -> top (<= 0.26) -> tail-end section height <= 0.06
  side pods  : spline loft, intake 0.105 x 0.075 (inner wall black), 2 guide fins behind the intake lip, waist half width 0.070 at x = -0.10, underside cut-away 0.03, one shoulder line,
               the underside tucks up toward the floor edge (the 'up-turn') with a visible crease
  floor      : half width 0.210, up-turned edge lip 0.015, edge vortex fins, 4 diffuser vanes that stay inside the floor outline
  halo 0.030 tube, suspension 2 A-arms per wheel (rod 0.012), 2 small vertical turning vanes per axle merged into BODY
"""
import math
import car_kit as K
from car_kit import G, qdir, qout, hex8, box, tube, prism_xz, prism_y, loft_stations, vsub, vadd, vmul, vnorm, vcross, centroid
from car_params_v7 import *

# ---------------------------------------------------------------- monocoque
# control point order (y, z), loop: 0 bottom-left, 1 bottom-right, 2 waist-right, 3 shoulder-right, 4 top-right, 5 top-left, 6 shoulder-left, 7 waist-left  (y>0 = left)
# so that a mirrored pair of points is (j, 8-j-1).  Stations (x, [..8 points..]).  Heights: the cockpit deck sits at 0.145, the air-box (separate loft) goes to 0.300.
def mono_ctrl(x_hw_bot, x_hw_waist, x_hw_sh, x_hw_top, zb, zw, zs, zt):
    return [(-x_hw_bot, zb), (x_hw_bot, zb), (x_hw_waist, zw), (x_hw_sh, zs), (x_hw_top, zt), (-x_hw_top, zt), (-x_hw_sh, zs), (-x_hw_waist, zw)]


# ---------------------------------------------------------------- r1 step 1: ONE continuous top line for the nose and the front of the monocoque
def nose_top_target(x):
    """centre top line of the SURFACE: 0.110 at x = 1.50, 0.140 at x = 1.30, 0.170 at x = 0.85, a quadratic through the three (concave: the slope only decreases towards the rear)"""
    pts = [(1.50, 0.110), (1.30, 0.140), (0.85, 0.170)]
    u = [1.5 - p[0] for p in pts]; z = [p[1] for p in pts]; uu = 1.5 - x; s_ = 0.0
    for i in range(3):
        t = z[i]
        for j in range(3):
            if j != i: t *= (uu - u[j]) / (u[i] - u[j])
        s_ += t
    return s_


def centre_surface_top(ctrl):
    """z of the highest crossing of the closed profile (the same Catmull-Rom profile the loft uses) with the plane y = 0"""
    pts, _ = K.profile(ctrl, corners=(0, 1), per=3)
    best = None
    for i in range(len(pts)):
        a, b = pts[i], pts[(i + 1) % len(pts)]
        if a[0] * b[0] < 0:
            t = (0 - a[0]) / (b[0] - a[0]); z = a[1] + t * (b[1] - a[1]); best = z if best is None else max(best, z)
    return best


def solve_zt(x, bot, waist, sh, top_hw, zb, zw, zs):
    """control-point height 'z top' that makes the surface centre line equal nose_top_target(x) (bisection on the real profile)"""
    want = nose_top_target(x); lo, hi = want - 0.03, want + 0.03
    for _ in range(50):
        mid = 0.5 * (lo + hi)
        if centre_surface_top(mono_ctrl(bot, waist, sh, top_hw, zb, zw, zs, mid)) < want: lo = mid
        else: hi = mid
    return round(0.5 * (lo + hi), 6)


# x, bottom hw, waist hw, shoulder hw, top hw, z bottom, z waist, z shoulder   (the 'z top' column is solved from the one target curve of nose_top_target for x >= 0.85)
# r1 step 1, ruling A: x in [1.16, 1.30] the underside is >= 0.095 (static wing top 0.070 + 0.025); x in [1.05, 1.16] it comes smoothly back to the v6 value; x <= 1.05 is exactly v6.
# The v6 rows (x = 1.05, 1.00) are the v6 pchip values; x = 0.85 keeps the v6 widths/heights with only the top line changed.
_FRONT = [(1.300, 0.044, 0.056, 0.058, 0.034, 0.095, 0.108, 0.124),      # hand-over to the nose cone (the nose station at 1.29 has the same section)
          (1.230, 0.040, 0.053, 0.056, 0.032, 0.095, 0.107, 0.122),
          (1.160, 0.0367, 0.0503, 0.0543, 0.0290, 0.095, 0.106, 0.121),    # widths = the v6 values at x 1.16; the bottom stays 0.095 up to here
          (1.105, 0.0449, 0.0605, 0.0641, 0.0352, 0.075, 0.093, 0.107),     # transition: the underside comes down from 0.095 towards the v6 0.0488
          (1.050, 0.0524, 0.0693, 0.0719, 0.0402, 0.0488, 0.0752, 0.0986),  # = v6 at x 1.05 (bottom, waist, shoulder and all widths exactly v6)
          (1.000, 0.0600, 0.0780, 0.0800, 0.0450, 0.0480, 0.0780, 0.1040),  # = v6
          (0.850, 0.0840, 0.1040, 0.1060, 0.0580, 0.0460, 0.0880, 0.1200)]  # = v6 widths and heights (only the top line is new)
MONO_FRONT = [(r[0],) + r[1:] + (solve_zt(r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7]),) for r in _FRONT]
MONO = MONO_FRONT + [
    (0.70, 0.104, 0.126, 0.130, 0.074, 0.044, 0.094, 0.132, 0.158),
    (0.55, 0.112, 0.136, 0.140, 0.086, 0.042, 0.100, 0.138, 0.162),
    (0.40, 0.116, 0.140, 0.144, 0.092, 0.042, 0.102, 0.140, 0.162),
    (0.25, 0.112, 0.136, 0.138, 0.080, 0.042, 0.104, 0.146, 0.243),
    (0.10, 0.092, 0.114, 0.118, 0.060, 0.042, 0.108, 0.162, 0.244),
    (-0.05, 0.070, 0.088, 0.092, 0.046, 0.046, 0.100, 0.154, 0.226),
    (-0.20, 0.050, 0.064, 0.066, 0.034, 0.056, 0.096, 0.128, 0.158),
    (-0.34, 0.034, 0.042, 0.044, 0.024, 0.074, 0.098, 0.112, 0.124),
]
# engine-cover top: the 'z top' column above is the cover for x < 0.25.  It must be monotone (non-increasing) from the maximum behind the air box, max in [0.24, 0.26], tail <= 0.06 tall.
COVER_X = [0.25, 0.10, -0.05, -0.20, -0.34]


MONO_SEGMENTS = 120                          # dense stations along x: the spline loft is what makes the curvature; more stations = a smoother surface (and the BODY triangle floor of 14000)


def build_monocoque(g):
    stations = [(r[0], mono_ctrl(*r[1:])) for r in MONO]
    xs = sorted({round(r[0], 4) for r in MONO} | {round(MONO[0][0] + (MONO[-1][0] - MONO[0][0]) * k / MONO_SEGMENTS, 4) for k in range(MONO_SEGMENTS + 1)}, reverse=True)

    def col(seg, s):
        if seg in (0, 1): return BLK            # underside / bottom corners
        return HEX
    secs = loft_stations(g, stations, xs, col, corners=(0, 1), per=3, capA=HEX, capB=BLK)
    return secs


def cover_report(g):
    """independent read-back of the engine-cover top line from the faces: max z per station x for x <= 0.25"""
    import collections
    bx = collections.defaultdict(lambda: [1e9, -1e9])
    for a, b, c, d, m, gr in g.f:
        for p in (a, b, c, d):
            k = round(p[0], 4); v = bx[k]; v[0] = min(v[0], p[2]); v[1] = max(v[1], p[2])
    xs = sorted([x for x in bx if x <= 0.25 + 1e-9], reverse=True)
    top = [bx[x][1] for x in xs]
    mono = all(top[i] >= top[i + 1] - 1e-9 for i in range(len(top) - 1))
    return dict(xs=xs, top=top, monotone=mono, peak=max(top), peak_x=xs[top.index(max(top))], tail_height=bx[xs[-1]][1] - bx[xs[-1]][0], tail_x=xs[-1])


# ---------------------------------------------------------------- floor (brief 5f): half width 0.210, up-turned edge lip 0.015, edge vortex fins, 4 diffuser vanes inside the outline
FLOOR_ZB, FLOOR_T = 0.030, 0.012
DIFF_X0 = -0.02                              # diffuser ramp starts here and rises to X_MIN
DIFF_RISE = 0.066
FLOOR_PLAN = [(1.12, 0.030), (1.05, 0.120), (1.00, WIN_HW), (0.86, WIN_HW), (0.80, FLOOR_HW), (0.20, FLOOR_HW), (0.14, WIN_HW), (-0.04, WIN_HW), (-0.20, 0.160), (X_MIN, 0.150)]
VANE_Y = (-0.100, -0.045, 0.045, 0.100)


def floor_zb(x):
    return FLOOR_ZB if x >= DIFF_X0 else FLOOR_ZB + DIFF_RISE * (DIFF_X0 - x) / (DIFF_X0 - X_MIN)


def floor_hw_at(x):
    pts = FLOOR_PLAN
    for i in range(len(pts) - 1):
        (x0, h0), (x1, h1) = pts[i], pts[i + 1]
        if x1 <= x <= x0: return K.lerp(h1, h0, (x - x1) / (x0 - x1))
    return pts[-1][1]


def build_floor(g):
    """floor slab as a spline loft of a 4-point section whose half width follows FLOOR_PLAN; the outer edge is turned UP by FLOOR_LIP (0.015) = a lip, plus vortex fins and 4 diffuser vanes.
    The slab itself is a closed solid; lip, fins and vanes are separate closed solids (each their own group)."""
    xs = sorted({p[0] for p in FLOOR_PLAN} | {-0.10, 0.5, 0.35, 0.65, 0.95, 0.90}, reverse=True)
    # 6-point section: bottom-left, bottom-right, right lip foot, right lip top, ..., all mirrored (the lip is part of the section)
    secs = []
    for x in xs:
        hw = floor_hw_at(x); zb = floor_zb(x); zt = zb + FLOOR_T; lip = max(0.001, FLOOR_LIP * K.clamp((1.0 - x) / 0.10, 0.0, 1.0)) if x > 0.90 else FLOOR_LIP      # lip eases from 0.001 (x >= 1.00) to full 0.015 (x <= 0.90); never 0: a zero lip makes lip-foot and lip-top coincide, the zero-area side quad is dropped and leaves an unpaired edge
        ring = [(x, -hw, zb), (x, hw, zb), (x, hw, zt + lip), (x, hw - 0.006, zt + lip), (x, hw - 0.006, zt), (x, -hw + 0.006, zt), (x, -hw + 0.006, zt + lip), (x, -hw, zt + lip)]
        secs.append(ring)
    K.loft(g, secs, BLK, BLK, BLK)
    # edge vortex fins: three small vertical strakes along each outer edge (x 0.62, 0.40, 0.28), height 0.016, thickness 0.004
    for sd in (1, -1):
        for fx in (0.62, 0.42, 0.28):
            hw = floor_hw_at(fx)
            prism_xz(g, [(fx + 0.050, floor_zb(fx) + FLOOR_T + 0.000), (fx - 0.050, floor_zb(fx) + FLOOR_T + 0.000), (fx - 0.050, floor_zb(fx) + FLOOR_T + 0.016), (fx + 0.030, floor_zb(fx) + FLOOR_T + 0.016)],
                     sd * (hw - 0.013), sd * (hw - 0.013) + 0.004 if sd > 0 else sd * (hw - 0.013) - 0.004, DARK)
    # diffuser: 4 vanes (dark red); the ramp underside is the slab itself.  The vanes sit between the slab bottom plane and the ramp (z from the ramp bottom to the ramp top)
    for y in VANE_Y:
        z0 = floor_zb(-0.05); 
        prism_xz(g, [(-0.06, floor_zb(-0.06)), (X_MIN + 0.002, floor_zb(X_MIN + 0.002)), (X_MIN + 0.002, floor_zb(X_MIN + 0.002) + 0.040), (-0.06, floor_zb(-0.06) + 0.012)], y - 0.002, y + 0.002, DARK)


# ---------------------------------------------------------------- side pods (brief 5c)
# Outer half of one pod (sd = +1 left).  Section = 8 control points (y_abs, z) going round the OUTER half: inner-bottom -> bottom -> undercut -> belly turn-up ... -> shoulder -> top-inner.
# Columns: x, y_in (inner wall |y|), y_out (outer wall |y| at the belly), y_sh (outer wall |y| at the shoulder), y_top (|y| of the top edge), z_bot, z_cut (underside after the 0.03 cut-away), z_sh (shoulder line), z_top
POD_X0 = 0.78                                 # intake mouth plane (front of the pod)
POD = [
    (0.78, 0.060, 0.168, 0.166, 0.128, 0.052, 0.084, 0.120, 0.130),   # intake mouth: outer wall |y| 0.168 so the 0.105-wide opening (|y| 0.060 .. 0.165) sits INSIDE the pod front
    (0.70, 0.056, 0.168, 0.164, 0.126, 0.047, 0.081, 0.124, 0.140),
    (0.58, 0.052, 0.166, 0.162, 0.124, 0.043, 0.078, 0.128, 0.148),
    (0.45, 0.050, 0.162, 0.158, 0.120, 0.043, 0.078, 0.128, 0.150),
    (0.30, 0.046, 0.146, 0.142, 0.106, 0.043, 0.074, 0.124, 0.146),
    (0.15, 0.044, 0.118, 0.114, 0.088, 0.043, 0.070, 0.116, 0.150),
    (0.00, 0.042, 0.092, 0.090, 0.070, 0.043, 0.064, 0.108, 0.146),
    (-0.10, 0.040, 0.078, 0.076, 0.060, 0.045, 0.078, 0.100, 0.136),   # the waist: outer half width must stay >= 0.070 here (brief 5c)
    (-0.22, 0.032, 0.062, 0.060, 0.054, 0.056, 0.086, 0.098, 0.116),     # y_top must stay OUTSIDE y_in + 0.014 (0.046): at 0.044/0.048 the top-outer and top-inner control points swapped order and the section crossed itself
]


def pod_ctrl(r, sd):
    x, yi, yo, ys, yt, zb, zc, zs, zt = r
    # 8 points, mirrored y sign applied at the end.  Order: inner-bottom, outer-bottom (belly), undercut start, undercut top, shoulder, top-outer, top-inner, inner-mid
    wide = yo >= 0.110
    belly = (yo - 0.040) if wide else max(yi + 0.012, yo - 0.014)    # wide pods: the flat belly ends 40 mm inside the outer wall and the strip beyond it is lifted; the narrow tail stations have no room for that
    lift = 0.010 if wide else 0.002                                  # horizontal run of the lift; ALWAYS 9 control points (the loft interpolates every control point along x, so the count must be the same at every station)
    pts = [(yi, zb), (belly, zb), (belly + lift, zc), (yo, zc), (ys, zs), (yt + 0.018, zt - 0.006), (yt, zt), (yi + 0.014, zt), (yi, (zb + zt) / 2)]
    return [(sd * y, z) for y, z in pts]


def build_pod(g, sd):
    stations = [(r[0], pod_ctrl(r, sd)) for r in POD]
    xs = sorted({r[0] for r in POD} | {POD[0][0] + (POD[-1][0] - POD[0][0]) * k / 40 for k in range(41)}, reverse=True)

    def col(seg, s):
        if seg in (0, 1): return BLK          # underside (black belly)
        if seg in (2, 3): return DARK         # the turned-up belly strip that must read as a line from the side (a dark band against the red)
        return HEX
    return loft_stations(g, stations, xs, col, corners=(0, 1, 7, 8), per=3, capA=BLK, capB=HEX)


def section_self_intersects(pts):
    """True when the closed polyline `pts` ((y,z) pairs) crosses itself (any two non-adjacent edges intersect)"""
    n = len(pts)

    def ccw(a, b, c): return (c[1] - a[1]) * (b[0] - a[0]) - (b[1] - a[1]) * (c[0] - a[0])
    for i in range(n):
        a, b = pts[i], pts[(i + 1) % n]
        for j in range(i + 2, n):
            if (j + 1) % n == i: continue
            c, d = pts[j], pts[(j + 1) % n]
            if ccw(a, b, c) * ccw(a, b, d) < 0 and ccw(c, d, a) * ccw(c, d, b) < 0: return True
    return False


def check_pod_stations():
    out = []
    for r in POD:
        c = pod_ctrl(r, 1)
        prof, _ = K.profile(c, corners=(0, 1, 7, 8), per=3)
        out.append((r[0], section_self_intersects(c), section_self_intersects(prof)))
    return out


# ---------------------------------------------------------------- pod extras: intake mouth (0.105 x 0.075, black inner wall), 2 guide fins behind the intake lip
INTAKE_W, INTAKE_H, INTAKE_DEPTH = 0.105, 0.075, 0.015


def build_pod_extras(g, sd):
    """intake: a shallow black-walled recess (depth 0.015, not a through cavity) = 4 thin black plates lining a 0.105 (y) x 0.075 (z) opening in front of the pod mouth plane x = 0.78 plus a black face plate.
    2 guide fins: thin plates (thickness 0.004) standing on the pod top behind the intake lip (upright; no outward lean is modelled)."""
    x0 = POD_X0; xc = x0 + 0.020                       # the lip leading edge sits 0.020 in front of the mouth plane; the lining is sunk 1 mm into the pod so that no face of it is coplanar with the pod front cap (x = 0.78)
    yc = sd * (0.060 + INTAKE_W / 2 + 0.0)             # centre of the opening (y) -- the opening spans |y| 0.060 .. 0.165
    zc = 0.090                                          # centre height: the opening 0.075 high spans z 0.0525 .. 0.1275; the lining plates (t 0.004) reach 0.0485 .. 0.1315, so the mouth section must cover z 0.052 .. 0.130
    hw, hh = INTAKE_W / 2, INTAKE_H / 2
    t = 0.004
    # face plate (black, closes the recess) at x = xc - INTAKE_DEPTH
    box(g, xc - INTAKE_DEPTH + t / 2 - 0.001, yc, zc, t, INTAKE_W, INTAKE_H, BLK, BLK)
    # lining walls: top / bottom / inner / outer (black)
    box(g, xc - INTAKE_DEPTH / 2, yc, zc + hh + t / 2, INTAKE_DEPTH, INTAKE_W + 2 * t, t, BLK, BLK)
    box(g, xc - INTAKE_DEPTH / 2, yc, zc - hh - t / 2, INTAKE_DEPTH, INTAKE_W + 2 * t, t, BLK, BLK)
    box(g, xc - INTAKE_DEPTH / 2, yc - hw - t / 2, zc, INTAKE_DEPTH, t, INTAKE_H - 0.002, BLK, BLK)      # 2 mm shorter than the opening: the four lining plates overlap instead of meeting edge to edge (edge-to-edge welds into 4-face edges)
    box(g, xc - INTAKE_DEPTH / 2, yc + hw + t / 2, zc, INTAKE_DEPTH, t, INTAKE_H - 0.002, BLK, BLK)
    # 2 guide fins behind the lip: plates x 0.58..0.70, standing on the pod top, ~0.030 high
    for k, (fy, fx0) in enumerate(((0.092, 0.70), (0.118, 0.64))):
        base = [(fx0, 0.138), (fx0 - 0.060, 0.140), (fx0 - 0.060, 0.170), (fx0 - 0.010, 0.168)]
        prism_xz(g, base, sd * fy, sd * fy + 0.004 if sd > 0 else sd * fy - 0.004, HEX)


# ---------------------------------------------------------------- remaining BODY pieces (suspension A-arms, halo, vertical turning vanes) and the small moving parts
def rod(g, a, b, r=ROD_D / 2, n=6, m=BLK):
    tube(g, [a, b], r, n, m)


def build_suspension(g):
    """2 A-arms per wheel (upper + lower wishbone), each arm = 2 rods forming a V from the wheel upright to two points on the monocoque; rod diameter 0.012"""
    for sd in (1, -1):
        for (wx, hh, pts_in) in ((1.0, HF, ((1.045, 0.054, 0.090), (0.955, 0.058, 0.094), (1.040, 0.054, 0.060), (0.960, 0.058, 0.064))),
                                 (0.0, HR, ((0.070, 0.082, 0.150), (-0.050, 0.070, 0.146), (0.065, 0.082, 0.064), (-0.045, 0.070, 0.066)))):
            yw = sd * (TRACK / 2 - hh - 0.008)              # the rod ends stop 6 mm short of the tyre inner face: the wheels stay completely outside the body outline (brief 10)
            up_out = (wx, yw, WR + 0.030); lo_out = (wx, yw, WR - 0.050)
            for (inx, iny, inz), out in ((pts_in[0], up_out), (pts_in[1], up_out), (pts_in[2], lo_out), (pts_in[3], lo_out)):
                rod(g, (inx, sd * iny, inz), out)


HALO_R = HALO_D / 2


def build_halo(g):
    """halo: arc over the cockpit from two rear feet (x 0.34, y +-0.080) to a front pillar (x 0.56, y 0), tube diameter 0.030"""
    x0, x1, hy, z0, z1 = 0.34, 0.56, 0.085, 0.160, 0.250
    for sd in (1, -1):
        path = []
        n = 10
        for k in range(n + 1):
            ph = k / n * math.pi / 2
            c = math.cos(ph) ** 0.8; s_ = math.sin(ph) ** 0.8
            path.append((x0 + (x1 - x0) * c, sd * hy * s_, z0 + (z1 - z0) * c))
        tube(g, path, HALO_R, 8, BLK, BLK)
    tube(g, [(x1, 0.0, z1), (x1 + 0.060, 0.0, 0.150)], HALO_R, 8, BLK, BLK)      # front pillar down to the nose deck


def build_turning_vanes(g):
    """brief 5g: front and rear wheels each get 2 small vertical turning vanes (8 in total) merged into BODY (not steered), 0.12 (x) x 0.10 (z) x 0.012 (y) (art-spec item 12).
    They STAND ON THE FLOOR EDGE (y = the floor half width at that x, minus the plate half thickness) so they are attached to the body; one ahead of and one behind each wheel."""
    for wx in (1.0, 0.0):
        for sd in (1, -1):
            for dx in (0.18, -0.18):
                cx = wx + dx; hw = floor_hw_at(cx); yv = sd * (hw - 0.006)
                zb = floor_zb(cx) + FLOOR_T                                                   # top of the floor slab
                prism_xz(g, [(cx - 0.060, zb - 0.002), (cx + 0.060, zb - 0.002), (cx + 0.060, zb + 0.100), (cx - 0.060, zb + 0.050)], yv - 0.006, yv + 0.006, DARK)

def groups_aabb(g):
    """per group: (min, max) corners"""
    import collections
    d = collections.defaultdict(lambda: [[1e9] * 3, [-1e9] * 3])
    for a, b, c, dd, m, gr in g.f:
        for p in (a, b, c, dd):
            for i in range(3):
                d[gr][0][i] = min(d[gr][0][i], p[i]); d[gr][1][i] = max(d[gr][1][i], p[i])
    return dict(d)


def connected_components(g, tol=0.0005):
    """connected components of the solids in g, two solids being connected when their AABBs overlap (touch within tol).  An AABB test is an OVER-estimate of contact (it reports 'connected' for
    solids that only share a bounding box), so a component count > 1 is a certain floating part, a count of 1 is only 'no part is provably floating'."""
    bb = groups_aabb(g); ids = sorted(bb); par = {i: i for i in ids}

    def f(a):
        while par[a] != a: par[a] = par[par[a]]; a = par[a]
        return a
    for i in range(len(ids)):
        for j in range(i + 1, len(ids)):
            a, b = bb[ids[i]], bb[ids[j]]
            if all(a[0][k] <= b[1][k] + tol and b[0][k] <= a[1][k] + tol for k in range(3)): par[f(ids[i])] = f(ids[j])
    comp = {}
    for i in ids: comp.setdefault(f(i), []).append(i)
    return list(comp.values()), bb


# ---------------------------------------------------------------- the small moving parts (each its own object; pivots in car-local coordinates)
def build_louver(sd):
    """5 louvres (brief 5c): thin slats on the outer wall of the pod, depth 0.018 (y), tilted 25 deg about the x axis; hinge = the slat row centre"""
    g = G(); px, py, pz = 0.52, sd * (0.166 + 0.004), 0.098
    n = 5; pitch = 0.0155
    for k in range(n):
        zc = pz + (k - (n - 1) / 2) * pitch
        a = math.radians(25.0)
        c, s = math.cos(a), math.sin(a)
        # a slat: x -0.045..+0.045, thickness 0.003, depth 0.018 in y; tilted by 25 deg about the x axis (the hinge line), outward edge down
        hx, ht, hd = 0.045, 0.0015, 0.009
        pts = []
        for (yy, zz) in ((-hd, -ht), (hd, -ht), (hd, ht), (-hd, ht)):
            yy2 = yy * c - zz * s; zz2 = yy * s + zz * c
            pts.append((yy2, zz2))
        bot = [(px - hx, py + sd * pts[i][0], zc + pts[i][1]) for i in range(4)]
        top = [(px + hx, py + sd * pts[i][0], zc + pts[i][1]) for i in range(4)]
        hex8(g, bot + top, BLK, BLK, BLK)
    return g, (px, py, pz)


def build_diff_flap():
    g = G(); px, py, pz = -0.200, 0.0, 0.062                # pivot 'as in v5' (brief 4): (-0.200, 0, 0.062)
    prism_xz(g, [(px - 0.040, pz - 0.014), (px + 0.040, pz - 0.014), (px + 0.040, pz + 0.014), (px - 0.040, pz + 0.014)], -0.020, 0.020, BLK)
    return g, (px, py, pz)


def build_spine():
    """SPINE = the black self-lit strip (art-spec item 4: 0.30 x 0.012 x 0.008, NOT a red paint surface, NOT a fin): a flat strip lying ON the engine-cover top line, 0.008 high."""
    g = G(); xs = [0.20 - 0.30 * k / 10 for k in range(11)]
    top = {}
    secs = None
    # cover top line read from the monocoque stations (pchip along x of the 'z top' column)
    fz = K.pchip([r[0] for r in MONO], [r[8] for r in MONO])
    sec = []
    for x in xs:
        z0 = fz(x) - 0.002; z1 = z0 + 0.008
        sec.append([(x, -0.006, z0), (x, 0.006, z0), (x, 0.006, z1), (x, -0.006, z1)])
    K.loft(g, sec, BLK, BLK, BLK)
    xm = 0.05; return g, (xm, 0.0, fz(xm) + 0.002)


def build_tail_bar():
    g = G(); sx, sy, sz = 0.012, 0.060, 0.014; cx = X_MIN + sx / 2; cz = 0.100
    hex8(g, [(cx - sx / 2, -sy / 2, cz - sz / 2), (cx - sx / 2, sy / 2, cz - sz / 2), (cx + sx / 2, sy / 2, cz - sz / 2), (cx + sx / 2, -sy / 2, cz - sz / 2),
             (cx - sx / 2, -sy / 2, cz + sz / 2), (cx - sx / 2, sy / 2, cz + sz / 2), (cx + sx / 2, sy / 2, cz + sz / 2), (cx + sx / 2, -sy / 2, cz + sz / 2)], DARK)
    return g, (cx, 0.0, cz)


def build_disc_fr():
    g = G(); wx, wy = 1.0, -0.3; y = wy + (HF + 0.011)
    tube(g, [(wx, y - 0.009, WR), (wx, y + 0.009, WR)], 0.060, 16, STL)
    return g, (wx, y, WR)


def build_fender(sd):
    """T-035r1: the wheel-arch fender is NOT drawn (art-spec item 12: FENDER_FL/FR deleted, wheels fully exposed, no arches).  The handoff still names the object, so a tiny hidden stand-in
    (a 0.004 cube at the wheel centre, inside the tyre) keeps the name and the pivot; it is recorded in the receipt as a decision."""
    g = G(); wx, wy = 1.0, sd * 0.3
    K.box(g, wx, wy, WR, 0.004, 0.004, 0.004, BLK)
    return g, (wx, wy, WR)


# ---------------------------------------------------------------- air box / roll hoop: the highest point of the car (0.300)
AIR_ZB, AIR_X0, AIR_LEAN = 0.150, 0.34, math.radians(28)
AIR = [(0.30, 0.050, H_AIRBOX), (0.24, 0.048, 0.282), (0.16, 0.040, 0.266)]       # (x, half width, roof z): roof at 0.300 at the mouth, easing down to meet the cover peak (0.257 at x=0.25 is under it)


def air_x(z): return AIR_X0 + (z - AIR_ZB) * math.tan(AIR_LEAN)


def build_airbox(g):
    """air box with a forward-leaning (28 deg) black mouth: spline-lofted sections, flat roof 0.300, roof falling backwards into the engine cover; no fin, no ridge behind it."""
    mouth_top = H_AIRBOX
    secs = []
    def ring(x, hw, zt, zb=AIR_ZB):
        return [(x, -hw, zb), (x, hw, zb), (x, hw, zt - 0.030), (x, hw * 0.55, zt), (x, -hw * 0.55, zt), (x, -hw, zt - 0.030)]
    secs.append([(air_x(z), y, z) for (y, z) in ((-0.050, AIR_ZB), (0.050, AIR_ZB), (0.050, mouth_top - 0.030), (0.027, mouth_top), (-0.027, mouth_top), (-0.050, mouth_top - 0.030))])
    for x, hw, zt in AIR: secs.append(ring(x, hw, zt))
    secs.append(ring(0.04, 0.030, 0.250))
    K.loft(g, secs, lambda j, s: BLK if (j == 0 and s == 0) else HEX, BLK, HEX)
