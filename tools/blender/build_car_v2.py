"""T-029  Q18 car model v2  --  Blender headless build (shape correction, replaces v1's squashed hot-rod proportions).

Run (repo root):
    D:/blender/blender.exe -b --factory-startup --python tools/blender/build_car_v2.py -- [--no-render]

Frame: car-local  X forward (rear axle x=0, front axle x=1), Y left, Z up, ground z=0.  NO z remap any more: every number below is a real height.
OBJ export forward_axis=X, up_axis=Y -> OBJ (x=left, y=up, z=fwd) -> Unity = (-y_car, z_car, x_car) == CoordValidation.SrcToUnity.

Contract (docs/style/art-spec-v1.md item 7 + T-029 brief):
    length 1.627 (front-wing leading edge .. rear flap/endplate/diffuser/lamp), width 0.750 (wheel outer faces), wheel dia 0.360, tyre width 0.150,
    track 0.600, wheelbase 1.000, wheel-centre height 0.180;  height in [0.360, 0.470], wheel top 0.360, airbox top 0.440 +- 0.015 = highest point;
    triangles <= 4200;  10 handoff part names unchanged, everything else is merged into BODY (+ the 4 WHEEL_*).
"""
import bpy, bmesh, math, json, sys
from pathlib import Path
from mathutils import Vector

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
DO_RENDER = '--no-render' not in ARGS

ROOT = Path(__file__).resolve().parents[2]
OUT_CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
OUT_SHOT = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
DBG = ROOT / 't029_dbg'
HANDOFF = ROOT / 'html/handoff.json'
CAMJSON = ROOT / 'docs/style/camera.json'
BASELINE = ROOT / 'docs/style/baseline_v1.png'
STEM = 'q18_car_v2'

# ---------------------------------------------------------------- contract
C_LEN, C_WID = 1.627, 0.750
H_MIN, H_MAX, H_AIRBOX, H_AIRBOX_TOL = 0.360, 0.470, 0.440, 0.015
TRI_BUDGET = 4200
X_MAX, X_MIN = 1.352, -0.275           # front-wing leading edge / rear flap trailing edge = endplate = diffuser end = lamp back face
WR, TYRE_W, TRACK, WB = 0.18, 0.15, 0.6, 1.0
H = TYRE_W / 2
SEG = 24                                # tyre body segments (brief: >= 24)

# material slots.  The first four keep their T-028 names and colours; four wheel slots are new (T-029 section C colours).
HEX, DARK, BLK, STL, SIDE, FACE, LIP, WHT = range(8)
MATS = [('Body_MossGreen', 'D7262E'), ('Front_Scarlet', '7A0A0F'), ('Tyre_Black', '1D1D1E'), ('Rim_Steel', '959799'),
        ('Tyre_Sidewall', '1B1D22'), ('Wheel_Face', '14161A'), ('Rim_Lip', 'C9CDD2'), ('Marking_White', 'F5F3EE')]


def clamp(v, a, b): return max(a, min(b, v))
def lerp(a, b, k): return a + (b - a) * k
def log(*a): print('T029|', *a, flush=True)


# ---------------------------------------------------------------- quad helpers (ported from car3d.js, same as v1)
class G:
    def __init__(s): s.f = []; s.grp = 0
    def new(s): s.grp += 1
    def quad(s, a, b, c, d, m): s.f.append((tuple(a), tuple(b), tuple(c), tuple(d), m, s.grp))


def qdir(g, a, b, c, d, nx, ny, nz, m):
    ux, uy, uz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
    vx, vy, vz = d[0] - b[0], d[1] - b[1], d[2] - b[2]
    x, y, z = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
    if x * x + y * y + z * z < 1e-18: return
    if x * nx + y * ny + z * nz >= 0: g.quad(a, b, c, d, m)
    else: g.quad(b, a, d, c, m)


def qout(g, a, b, c, d, ref, m):
    qdir(g, a, b, c, d, (a[0] + b[0] + c[0] + d[0]) / 4 - ref[0], (a[1] + b[1] + c[1] + d[1]) / 4 - ref[1], (a[2] + b[2] + c[2] + d[2]) / 4 - ref[2], m)


def centroid(pts):
    n = len(pts)
    return [sum(p[i] for p in pts) / n for i in range(3)]


def cap(g, pts, ref, m):
    n = len(pts); k = 1
    while k < n - 1:
        c = pts[k + 1]; d = pts[min(k + 2, n - 1)]
        qout(g, pts[0], pts[k], c, d if k + 2 <= n - 1 else c, ref, m)
        k += 2


def hex8(g, p, m, mtop=None, mbot=None):
    g.new()
    ref = centroid(p)
    qout(g, p[0], p[1], p[2], p[3], ref, m if mbot is None else mbot)
    qout(g, p[4], p[5], p[6], p[7], ref, m if mtop is None else mtop)
    for i in range(4):
        j = (i + 1) & 3
        qout(g, p[i], p[j], p[j + 4], p[i + 4], ref, m)


def loft(g, secs, colfn, capA=None, capB=None):
    g.new()
    n = len(secs[0]); cs = [centroid(s) for s in secs]
    f = colfn if callable(colfn) else (lambda j, s: colfn)
    for s in range(len(secs) - 1):
        A, B = secs[s], secs[s + 1]
        ref = [(cs[s][i] + cs[s + 1][i]) / 2 for i in range(3)]
        for j in range(n):
            j2 = (j + 1) % n; m = f(j, s)
            if m is None: continue
            qout(g, A[j], A[j2], B[j2], B[j], ref, m)
    if capA is not None: cap(g, secs[0], cs[1], capA)
    if capB is not None: cap(g, secs[-1], cs[-2], capB)


def cyl(g, ax, ay, az, bx, by, bz, r, n, m, mA=None, mB=None, phase=0.0):
    dx, dy, dz = bx - ax, by - ay, bz - az
    l = math.sqrt(dx * dx + dy * dy + dz * dz)
    if l < 1e-9: return
    dx, dy, dz = dx / l, dy / l, dz / l
    rx = 1 if abs(dz) > 0.9 else 0; rz = 0 if abs(dz) > 0.9 else 1
    ux, uy, uz = dy * rz - dz * 0, dz * rx - dx * rz, dx * 0 - dy * rx
    ul = math.sqrt(ux * ux + uy * uy + uz * uz); ux, uy, uz = ux / ul, uy / ul, uz / ul
    vx, vy, vz = dy * uz - dz * uy, dz * ux - dx * uz, dx * uy - dy * ux
    A, B = [], []
    for k in range(n):
        t = phase + k * 2 * math.pi / n; c, s = math.cos(t) * r, math.sin(t) * r
        ox, oy, oz = ux * c + vx * s, uy * c + vy * s, uz * c + vz * s
        A.append((ax + ox, ay + oy, az + oz)); B.append((bx + ox, by + oy, bz + oz))
    loft(g, [A, B], m, m if mA is None else mA, m if mB is None else mB)


ROD_R = 0.006                           # square section, circumscribed circle diameter 0.012  (brief: rods dia <= 0.012)


def rod(g, a, b, m=BLK):
    cyl(g, a[0], a[1], a[2], b[0], b[1], b[2], ROD_R, 4, m, m, m, math.pi / 4)


def wedge(g, cx, cy, cz, sx, sy, sz, tXY, tZ, rz, m, mtop=None):
    co, si = math.cos(rz or 0), math.sin(rz or 0)
    hx, hy, hz = sx / 2, sy / 2, sz / 2
    ty = 1 if tXY is None else tXY; tz = (tZ or 0) * sz

    def P(a, b, c):
        y = b * hy * (ty if a > 0 else 1)
        z = c * hz - (tz if (a > 0 and c > 0) else 0)
        return (cx + a * hx * co - y * si, cy + a * hx * si + y * co, cz + z)
    hex8(g, [P(-1, -1, -1), P(1, -1, -1), P(1, 1, -1), P(-1, 1, -1), P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)], m, mtop)


def box5(g, cx, cy, cz, sx, sy, sz, rz, m, mtop=None):
    g.new()
    co, si = math.cos(rz or 0), math.sin(rz or 0)
    hx, hy, hz = sx / 2, sy / 2, sz / 2

    def P(a, b, c): return (cx + a * hx * co - b * hy * si, cy + a * hx * si + b * hy * co, cz + c * hz)
    g.quad(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), m if mtop is None else mtop)
    g.quad(P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), P(1, -1, 1), m)
    g.quad(P(-1, 1, -1), P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), m)
    g.quad(P(1, 1, -1), P(-1, 1, -1), P(-1, 1, 1), P(1, 1, 1), m)
    g.quad(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), m)
    g.quad(P(-1, 1, -1), P(1, 1, -1), P(1, -1, -1), P(-1, -1, -1), m)


def plate(g, poly_xz, yc, th, m, mout=None):
    """vertical plate: polygon in the x-z plane, extruded +-th/2 about y=yc"""
    a, b = yc - th / 2, yc + th / 2
    hex8(g, [(x, a, z) for x, z in poly_xz] + [(x, b, z) for x, z in poly_xz], m, m if mout is None else mout, m)


def ball(g, cx, cy, cz, r, lats, nSeg, colfn):
    g.new()
    ref = (cx, cy, cz)

    def P(la, k):
        a = (k - 0.5) * 2 * math.pi / nSeg; cl = math.cos(math.radians(la)); sl = math.sin(math.radians(la))
        return (cx + r * cl * math.cos(a), cy + r * cl * math.sin(a), cz + r * sl)
    for s in range(len(lats) - 1):
        for k in range(nSeg):
            qout(g, P(lats[s], k), P(lats[s], k + 1), P(lats[s + 1], k + 1), P(lats[s + 1], k), ref, colfn(s, k))
    cap(g, [P(lats[0], k) for k in range(nSeg)], ref, colfn(0, 0))


# ---------------------------------------------------------------- shape tables (all real car-local metres, no remap)
# monocoque: [x, w (half width at shoulder), wt (half width at top), z bottom, z shoulder, z top]
CORE = [[1.270, 0.016, 0.010, 0.070, 0.082, 0.098], [1.200, 0.030, 0.020, 0.065, 0.095, 0.120], [1.050, 0.050, 0.032, 0.070, 0.115, 0.150],
        [0.850, 0.075, 0.050, 0.060, 0.140, 0.190], [0.700, 0.105, 0.070, 0.055, 0.160, 0.220],         [0.580, 0.120, 0.085, 0.050, 0.165, 0.215],
        [0.300, 0.125, 0.090, 0.050, 0.170, 0.215], [0.120, 0.105, 0.070, 0.050, 0.165, 0.240], [0.000, 0.085, 0.055, 0.050, 0.160, 0.250],
        [-0.100, 0.060, 0.040, 0.070, 0.160, 0.245], [-0.200, 0.040, 0.030, 0.090, 0.170, 0.235], [-0.272, 0.030, 0.024, 0.120, 0.190, 0.225]]
# cockpit rim 0.235 (x 0.58..0.30), engine cover 0.250 at the rear axle, tail 0.225.  Last station ends 3 mm short of X_MIN so the lamp stands proud (no coplanar faces).

# floor planform: [x, half width];  windows around the 4 wheels (cx +-0.21 = tyre radius 0.18 + 0.03 skirt) narrow to 0.170, elsewhere 0.210
FLOOR_HW, WIN_HW = 0.210, 0.170
FLOOR = [[1.20, 0.045], [1.12, 0.120], [1.00, WIN_HW], [0.79, WIN_HW], [0.76, FLOOR_HW], [0.24, FLOOR_HW], [0.21, WIN_HW], [-0.02, WIN_HW], [-0.15, 0.160], [X_MIN, 0.150]]
FLOOR_ZB, FLOOR_T = 0.025, 0.015
DIFF_X0 = -0.02                          # diffuser ramp starts, rises 0.09 over 0.255
DIFF_RISE = 0.090


def floor_zb(x):
    return FLOOR_ZB if x >= DIFF_X0 else FLOOR_ZB + DIFF_RISE * (DIFF_X0 - x) / (DIFF_X0 - X_MIN)


# side pods: [x, w (widest half width), z top];  outer wall: y = 1.2 w at z=0.05  ->  y = w at z=0.14 (undercut), vertical above
POD = [[0.66, 0.140, 0.185], [0.60, 0.175, 0.205], [0.45, 0.175, 0.225], [0.30, 0.172, 0.222], [0.00, 0.125, 0.195], [-0.08, 0.105, 0.190]]
POD_ZB, POD_ZCUT, POD_YI = 0.05, 0.14, 0.04


def pod_sec(r, sd):
    x, w, zt = r
    yb = w + (0.210 - 0.175) * (w / 0.175)
    return [(x, sd * POD_YI, POD_ZB), (x, sd * yb, POD_ZB), (x, sd * w, POD_ZCUT), (x, sd * w, zt - 0.035), (x, sd * (w - 0.035), zt), (x, sd * POD_YI, zt)]


def core_sec(r):
    x, w, wt, zb, zs, zt = r
    wb, ws = w * 0.8, wt * 0.5
    return [(x, -wb, zb), (x, wb, zb), (x, w, zs), (x, wt, zt), (x, ws, zt), (x, -ws, zt), (x, -wt, zt), (x, -w, zs)]


# airbox (also the roll hoop): [x, half width, z top]; top is the highest point of the car
AIRBOX = [[0.31, 0.040, H_AIRBOX], [0.20, 0.046, H_AIRBOX], [0.10, 0.040, 0.398], [0.00, 0.028, 0.330], [-0.10, 0.016, 0.275]]
FIN_TOP0, FIN_X0, FIN_X1, FIN_Z1 = 0.436, 0.20, -0.10, 0.370      # shark fin top line: airbox top (0.20, 0.436) -> wing root (-0.10, 0.370)


def fin_top(x): return FIN_Z1 + (x - FIN_X1) * (FIN_TOP0 - FIN_Z1) / (FIN_X0 - FIN_X1)


# front wing: span 0.731, LE = X_MAX straight, chord 0.164 (centre) -> 0.220 (tip) extending rearward, 4 elements, overlap 0.012
FW_HALF, FW_IN, FW_EP_T = 0.3655, 0.3535, 0.012
FW_C0, FW_C1 = 0.164, 0.220
FW_OV = 0.012
FW_EL = [(0.42, 0.030, 0.045), (0.64, 0.055, 0.065), (0.83, 0.085, 0.095), (1.00, 0.110, 0.125)]      # (rear edge as fraction of local chord, z bottom, z top)
FW_CUT = 0.035                                                                                         # centre cut-out of the three flaps (nose passes through)
FW_EP_Z0, FW_EP_H_LE, FW_EP_H_TE = 0.020, 0.055, 0.135


def fw_chord(y): return FW_C0 + (FW_C1 - FW_C0) * abs(y) / FW_HALF


def fw_x(k, y):
    c = fw_chord(y)
    rear = X_MAX - FW_EL[k][0] * c
    front = X_MAX if k == 0 else X_MAX - FW_EL[k - 1][0] * c + FW_OV
    return front, rear


# rear wing: span 0.400, main plane chord 0.175, flap chord 0.120, 0.020 chordwise slot (DRS), endplate height 0.24
RW_HALF = 0.200
RW_TE = X_MIN
RW_FLAP_C, RW_MAIN_C, RW_SLOT = 0.120, 0.175, 0.020
RW_FLAP_LE = RW_TE + RW_FLAP_C
RW_MAIN_TE = RW_FLAP_LE - RW_SLOT
RW_MAIN_LE = RW_MAIN_TE + RW_MAIN_C
RW_MAIN_Z, RW_FLAP_Z = (0.360, 0.375), (0.400, 0.415)
RW_EP_T = 0.012
RW_EP_POLY = [(RW_MAIN_LE, 0.275), (X_MIN, 0.195), (X_MIN, 0.435), (RW_MAIN_LE, 0.385)]       # height 0.24 at the rear, top 0.435 < airbox 0.440


# ---------------------------------------------------------------- parts
def build_body():
    g = G()
    # 1 floor + diffuser ramp (no solid vertical board at the tail) + 4 diffuser vanes
    fl = [[x, hw, floor_zb(x), floor_zb(x) + FLOOR_T] for x, hw in FLOOR]
    fl.insert(8, [-0.08, 0.165, floor_zb(-0.08), floor_zb(-0.08) + FLOOR_T])
    loft(g, [[(r[0], -r[1], r[2]), (r[0], r[1], r[2]), (r[0], r[1], r[3]), (r[0], -r[1], r[3])] for r in fl], BLK, BLK, BLK)
    for y in (-0.100, -0.045, 0.045, 0.100):
        plate(g, [(-0.06, 0.028), (X_MIN, 0.028), (X_MIN, floor_zb(X_MIN) + 0.003), (-0.06, floor_zb(-0.06) + 0.003)], y, 0.004, BLK)

    # 2 monocoque
    def colcore(j, s):
        if j == 0: return BLK
        if j == 1 or j == 7: return DARK
        return HEX
    loft(g, [core_sec(r) for r in CORE], colcore, HEX, BLK)
    for sd in (1, -1):
        wedge(g, 0.44, sd * 0.092, 0.220, 0.26, 0.026, 0.030, 1, 0.0, 0, HEX)        # cockpit coaming, top 0.235; the deck between the two coamings is 0.215 (20 mm recess)

    # 3 side pods: undercut, waist 0.175 -> 0.105, dark inlet at the front-top corner
    for sd in (1, -1):
        loft(g, [pod_sec(r, sd) for r in POD], lambda j, s: BLK if j == 0 else (DARK if j == 1 or (j == 4 and s == 0) else HEX), BLK, DARK)

    # 4 airbox / roll hoop (top 0.440), headrest, helmet, halo, shark fin
    loft(g, [[(r[0], -r[1], 0.22), (r[0], r[1], 0.22), (r[0], r[1], r[2] - 0.030), (r[0], r[1] * 0.5, r[2]), (r[0], -r[1] * 0.5, r[2]), (r[0], -r[1], r[2] - 0.030)] for r in AIRBOX],
         lambda j, s: BLK if j == 0 else HEX, BLK, HEX)
    box5(g, 0.347, 0, 0.2675, 0.030, 0.070, 0.055, 0, HEX, BLK)                      # headrest
    ball(g, 0.425, 0, 0.275, 0.045, [-30, 4, 36, 66, 90], 8,
         lambda s, k: BLK if (s == 1 and k in (0, 7)) else (DARK if (s >= 2 and k in (0, 4)) else HEX))
    prism_halo(g)
    plate(g, [(FIN_X0, 0.20), (FIN_X0, fin_top(FIN_X0)), (FIN_X1, fin_top(FIN_X1)), (FIN_X1, 0.20)], 0, 0.012, HEX)

    # 5 rear wing: main plane + endplates + swan-neck pylons (the DRS flap is RW_FLAP)
    hw = RW_HALF - RW_EP_T + 0.001
    zb, zt = RW_MAIN_Z
    hex8(g, [(RW_MAIN_LE, -hw, zb), (RW_MAIN_LE, hw, zb), (RW_MAIN_TE, hw, zb), (RW_MAIN_TE, -hw, zb),
             (RW_MAIN_LE, -hw, zt), (RW_MAIN_LE, hw, zt), (RW_MAIN_TE, hw, zt), (RW_MAIN_TE, -hw, zt)], DARK, HEX, DARK)
    for sd in (1, -1):
        plate(g, RW_EP_POLY, sd * (RW_HALF - RW_EP_T / 2), RW_EP_T, DARK, HEX)
        y = sd * 0.040
        rod(g, (-0.14, y, 0.232), (-0.03, y, 0.300)); rod(g, (-0.03, y, 0.300), (-0.095, y, 0.362))

    # 6 front wing: main plane + 2 static flaps + endplates + nose pylon (the top flap is FW_FLAP)
    fw_element(g, 0, 0.0, DARK)
    fw_element(g, 1, FW_CUT, DARK)
    fw_element(g, 2, FW_CUT, DARK)
    ct = X_MAX - 0.5 * FW_C0
    for sd in (1, -1):
        xr = X_MAX - FW_C1
        plate(g, [(X_MAX, FW_EP_Z0), (xr, FW_EP_Z0), (xr, FW_EP_Z0 + FW_EP_H_TE), (X_MAX, FW_EP_Z0 + FW_EP_H_LE)], sd * (FW_HALF - FW_EP_T / 2), FW_EP_T, DARK)
    box5(g, ct - 0.015, 0, 0.0595, 0.060, 0.020, 0.031, 0, DARK)                      # nose pylon: apex joins the chord middle

    # 7 bargeboards (two per side, behind the front wheel), cockpit-side dark patches
    for sd in (1, -1):
        wedge(g, 0.725, sd * 0.165, 0.095, 0.110, 0.008, 0.115, 1, 0, sd * 0.30, HEX)
        wedge(g, 0.700, sd * 0.115, 0.100, 0.080, 0.008, 0.130, 1, 0, sd * 0.35, DARK)

    # 8 suspension: 3 rods per wheel (upper / lower wishbone, push-pull), square 0.012 section
    for sd in (1, -1):
        yo = sd * 0.227
        for (a, b) in [((1.0, yo, 0.215), (0.93, sd * 0.040, 0.150)), ((1.0, yo, 0.095), (0.95, sd * 0.045, 0.085)), ((1.0, yo, 0.120), (0.97, sd * 0.040, 0.140)),
                       ((0.0, yo, 0.235), (0.07, sd * 0.060, 0.220)), ((0.0, yo, 0.095), (0.09, sd * 0.070, 0.085)), ((0.0, yo, 0.120), (-0.05, sd * 0.050, 0.210))]:
            rod(g, a, b)
    return g


def prism_halo(g):
    """cockpit halo: arc over the helmet from two rear feet (x 0.31, y +-0.095) to a front pillar (x 0.52) -- thin square rods"""
    n = 3; x0, x1, hy, z0, z1 = 0.31, 0.52, 0.095, 0.262, 0.332; e = 0.55
    for sd in (1, -1):
        q = (x1, 0.0, z1)
        for k in range(1, n + 1):
            ph = k / n * math.pi / 2; c = math.cos(ph) ** e; s = math.sin(ph) ** e
            p = (x0 + (x1 - x0) * c, sd * hy * s, z0 + (z1 - z0) * c)
            rod(g, q, p); q = p
        rod(g, q, (q[0] - 0.012, q[1], 0.236))
    rod(g, (0.56, 0, 0.226), (x1 - ROD_R, 0, z1))


def fw_element(g, k, y0, m):
    zb, zt = FW_EL[k][1], FW_EL[k][2]
    for sd in (1, -1):
        f0, r0 = fw_x(k, y0); f1, r1 = fw_x(k, FW_IN)
        ring = lambda z: [(f0, sd * y0, z), (f1, sd * FW_IN, z), (r1, sd * FW_IN, z), (r0, sd * y0, z)]
        hex8(g, ring(zb) + ring(zt), m, m, m)


def build_fw_flap():
    g = G(); k = 3
    fw_element(g, k, FW_CUT, DARK)
    f0, _ = fw_x(k, 0.0); zc = 0.5 * (FW_EL[k][1] + FW_EL[k][2])
    return g, (f0, 0, zc)


def build_rw_flap():
    g = G(); hw = RW_HALF - RW_EP_T - 0.001; zb, zt = RW_FLAP_Z; xa, xb = RW_FLAP_LE, RW_TE
    hex8(g, [(xa, -hw, zb), (xa, hw, zb), (xb, hw, zb), (xb, -hw, zb), (xa, -hw, zt), (xa, hw, zt), (xb, hw, zt), (xb, -hw, zt)], DARK, HEX, DARK)
    hx = xa - 0.012
    return g, (hx, 0, 0.5 * (zb + zt))


def build_louver(sd):
    g = G(); w = 0.175; px, py, pz = 0.50, sd * (w + 0.0025), 0.162
    for oz in (-0.012, 0.0, 0.012):
        wedge(g, px, sd * (w + 0.001), pz + oz, 0.12, 0.005, 0.009, 1, 0, 0, BLK, BLK)
    return g, (px, py, pz)


def build_diff_flap():
    g = G(); px, py, pz = -0.20, 0, 0.065
    wedge(g, px, py, pz, 0.10, 0.004, 0.060, 1, 0, 0, BLK, BLK)
    return g, (px, py, pz)


def build_spine():
    """black strip riding on the fin top line (x 0.15 .. -0.08), flush 3 mm above it"""
    g = G(); secs = []
    for x in (0.15, 0.04, -0.08):
        zc = fin_top(x) + 0.0015                                                   # bottom 1 mm inside the fin, top 4 mm above its top line
        secs.append([(x, -0.007, zc - 0.0025), (x, 0.007, zc - 0.0025), (x, 0.007, zc + 0.0025), (x, -0.007, zc + 0.0025)])
    loft(g, secs, BLK, BLK, BLK)
    xm = 0.035
    return g, (xm, 0, fin_top(xm) + 0.0015)


def build_tail_bar():
    """tail light strip: 0.060 wide x 0.014 high, back face at X_MIN, 3 mm proud of the crash structure"""
    g = G(); sx, sy, sz = 0.012, 0.060, 0.014; cz = 0.205
    cx = X_MIN + sx / 2
    hex8(g, [(cx - sx / 2, -sy / 2, cz - sz / 2), (cx - sx / 2, sy / 2, cz - sz / 2), (cx + sx / 2, sy / 2, cz - sz / 2), (cx + sx / 2, -sy / 2, cz - sz / 2),
             (cx - sx / 2, -sy / 2, cz + sz / 2), (cx - sx / 2, sy / 2, cz + sz / 2), (cx + sx / 2, sy / 2, cz + sz / 2), (cx + sx / 2, -sy / 2, cz + sz / 2)], DARK)
    return g, (cx, 0, cz)


def build_fender(sd):
    """front-wheel rear deflector vane, mounted on the wheel group (steers with it); origin = wheel centre = steering axis"""
    g = G(); wx, wy = 1.0, sd * 0.3
    wedge(g, 0.778, sd * 0.335, 0.105, 0.075, 0.004, 0.110, 1, 0, sd * 0.26, BLK, BLK)
    return g, (wx, wy, WR)


def build_disc_fr():
    g = G(); wx, wy = 1.0, -0.3; y = wy + (H + 0.011)
    cyl(g, wx, y - 0.009, WR, wx, y + 0.009, WR, 0.095, 12, FACE)          # T-029: dark (was Rim_Steel grey #959799, which showed as a big grey plate through the wheel)
    return g, (wx, y, WR)


# ---------------------------------------------------------------- wheels (section C)
RIM_R, LIP_R0, RING_R0, RING_R1, SW_R1 = 0.115, 0.108, 0.147, 0.153, 0.162     # rim outer dia 0.230, lip 0.108-0.115, white ring r=0.150 +-0.003
SHOULDER = 0.018
DISH_FRONT, DISH_REAR = 0.030, 0.060                                            # rear rim recessed 0.06 (brief), front 0.03 (my choice)
SPOKE_W, SPOKE_SLOT, SPOKE_H, LOCK_R = 0.008, 0.008, 0.010, 0.015


def wheel_profile(dish):
    hp = H - dish
    pts = [(0.0, hp), (LIP_R0, hp), (LIP_R0, H), (RIM_R, H), (RING_R0, H), (RING_R1, H), (SW_R1, H)]
    mats = [FACE, FACE, LIP, SIDE, WHT, SIDE]
    for th in (45, 90):                                                          # outer shoulder, 2 segments, radius 0.018
        t = math.radians(th); pts.append((SW_R1 + SHOULDER * math.sin(t), H - SHOULDER + SHOULDER * math.cos(t))); mats.append(SIDE)
    pts += [(WR, -H + SHOULDER), (SW_R1, -H), (RIM_R, -H), (0.0, -H)]
    mats += [BLK, SIDE, SIDE, FACE]
    return pts, mats, hp


def build_wheel(wx, wy, dish):
    g = G(); sd = 1 if wy > 0 else -1; cz = WR
    pts, mats, hp = wheel_profile(dish)
    P = lambda r, y, a: (wx + r * math.cos(a), wy + sd * y, cz + r * math.sin(a))
    g.new()
    for k in range(SEG):
        a0, a1 = k * 2 * math.pi / SEG, (k + 1) * 2 * math.pi / SEG; am = 0.5 * (a0 + a1)
        for j in range(len(mats)):
            (r0, y0), (r1, y1) = pts[j], pts[j + 1]
            tr, ty = r1 - r0, y1 - y0; nr, ny = -ty, tr                           # outward normal in the (r, y) half plane (clockwise boundary)
            qdir(g, P(r0, y0, a0), P(r0, y0, a1), P(r1, y1, a1), P(r1, y1, a0), nr * math.cos(am), ny * sd, nr * math.sin(am), mats[j])
    # 10 spokes = 5 pairs (width 0.008, slot 0.008), triangular ridge prisms standing on the recessed dish
    for gi in range(5):
        th = math.radians(90 + gi * 72)
        er = (math.cos(th), 0.0, math.sin(th)); et = (-math.sin(th), 0.0, math.cos(th))
        for u in (-(SPOKE_W + SPOKE_SLOT) / 2, (SPOKE_W + SPOKE_SLOT) / 2):
            rin, rout = 0.018, 0.1085
            B = lambda r, t: (wx + er[0] * r + et[0] * t, wy + sd * (hp - 0.001), cz + er[2] * r + et[2] * t)
            T = lambda r: (wx + er[0] * r + et[0] * u, wy + sd * (hp + SPOKE_H), cz + er[2] * r + et[2] * u)
            A_, B_, C_, D_ = B(rin, u - SPOKE_W / 2), B(rin, u + SPOKE_W / 2), B(rout, u + SPOKE_W / 2), B(rout, u - SPOKE_W / 2)
            Ri, Ro = T(rin), T(rout)
            g.new(); ref = centroid([A_, B_, C_, D_, Ri, Ro])
            qout(g, A_, B_, C_, D_, ref, FACE)
            qout(g, A_, D_, Ro, Ri, ref, FACE); qout(g, B_, C_, Ro, Ri, ref, FACE)
            qout(g, A_, B_, Ri, Ri, ref, FACE); qout(g, D_, C_, Ro, Ro, ref, FACE)
    cyl(g, wx, wy + sd * (hp - 0.001), cz, wx, wy + sd * (hp + 0.012), cz, LOCK_R, 8, WHT)           # centre lock, dia 0.030
    return g, (wx, wy, cz)


# ---------------------------------------------------------------- blender objects
def srgb2lin(c): return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
def hex_rgb(h): return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def make_materials():
    out = []
    for name, hx in MATS:
        m = bpy.data.materials.new(name); r, g_, b = [srgb2lin(c) for c in hex_rgb(hx)]
        m.diffuse_color = (r, g_, b, 1)
        try:
            m.use_nodes = True
            bs = m.node_tree.nodes.get('Principled BSDF')
            if bs:
                bs.inputs['Base Color'].default_value = (r, g_, b, 1); bs.inputs['Roughness'].default_value = 1.0
        except Exception as e:
            log('material nodes skipped', name, e)
        out.append(m)
    return out


def make_object(name, g, pivot, mats, coll):
    pv = tuple(pivot)
    bm = bmesh.new(); vmap = {}

    def V(p, gr):
        k = (gr, round(p[0], 6), round(p[1], 6), round(p[2], 6))
        v = vmap.get(k)
        if v is None:
            v = bm.verts.new((k[1] - pv[0], k[2] - pv[1], k[3] - pv[2])); vmap[k] = v
        return v
    skipped = 0
    for (a, b, c, d, m, gr) in g.f:
        vs = []
        for p in (a, b, c, d):
            v = V(p, gr)
            if v not in vs: vs.append(v)
        if len(vs) < 3: skipped += 1; continue
        n = Vector((0, 0, 0))
        for i in range(1, len(vs) - 1): n += (vs[i].co - vs[0].co).cross(vs[i + 1].co - vs[0].co)
        if n.length < 1e-10: skipped += 1; continue
        try:
            f = bm.faces.new(vs); f.material_index = m; f.smooth = False
        except ValueError:
            skipped += 1
    me = bpy.data.meshes.new(name + '_mesh'); bm.to_mesh(me); bm.free()
    for m in mats: me.materials.append(m)
    ob = bpy.data.objects.new(name, me); ob.location = pv
    coll.objects.link(ob)
    ob['skipped_faces'] = skipped
    return ob


def mesh_stats(ob):
    me = ob.data; bm = bmesh.new(); bm.from_mesh(me); bm.edges.ensure_lookup_table()
    loc = ob.location
    co = [v.co + loc for v in bm.verts]
    mn = [min(p[i] for p in co) for i in range(3)]; mx = [max(p[i] for p in co) for i in range(3)]
    tris = sum(len(f.verts) - 2 for f in bm.faces)
    boundary = sum(1 for e in bm.edges if len(e.link_faces) == 1)
    nonman = sum(1 for e in bm.edges if len(e.link_faces) > 2)
    wire = sum(1 for e in bm.edges if len(e.link_faces) == 0)
    vol = bm.calc_volume(signed=True)
    seen = set(); isl = 0
    for v0 in bm.verts:
        if v0.index in seen: continue
        isl += 1; st = [v0]; seen.add(v0.index)
        while st:
            v = st.pop()
            for e in v.link_edges:
                w = e.other_vert(v)
                if w.index not in seen: seen.add(w.index); st.append(w)
    used = sorted({f.material_index for f in bm.faces})
    st = dict(verts=len(bm.verts), faces=len(bm.faces), triangles=tris, boundary_edges=boundary, nonmanifold_edges=nonman, wire_edges=wire,
              closed=(boundary == 0 and wire == 0 and nonman == 0), islands=isl, signed_volume=round(vol, 9),
              bbox_min=[round(x, 6) for x in mn], bbox_max=[round(x, 6) for x in mx], bbox_size=[round(mx[i] - mn[i], 6) for i in range(3)],
              materials_used=[MATS[i][0] for i in used], skipped_faces=int(ob.get('skipped_faces', 0)))
    bm.free()
    return st


def wheel_face_areas(ob, sd):
    """outboard-facing area projected on the wheel plane, per material (faces whose normal is within 60 deg of the axle direction)"""
    bm = bmesh.new(); bm.from_mesh(ob.data); bm.normal_update()
    out = {}
    for f in bm.faces:
        ny = f.normal.y * sd
        if ny > 0.5:
            nm = MATS[f.material_index][0]
            if nm == 'Marking_White':
                c = f.calc_center_median(); nm = 'Marking_White_lock' if math.hypot(c.x, c.z) < 0.05 else 'Marking_White_ring'
            out[nm] = out.get(nm, 0.0) + f.calc_area() * ny
    bm.free()
    return out


def to_unity(p): return [round(-p[1], 6), round(p[2], 6), round(p[0], 6)]


# ---------------------------------------------------------------- export helpers (same as v1)
def lf(path):
    b = Path(path).read_bytes().replace(b'\r\n', b'\n')
    Path(path).write_bytes(b)


def fix_mtl(mtl_path):
    txt = Path(mtl_path).read_text(); out = []; cur = None
    kd = {n: hex_rgb(h) for n, h in MATS}
    for line in txt.splitlines():
        if line.startswith('newmtl '): cur = line.split(None, 1)[1].strip()
        if line.startswith('Kd ') and cur in kd:
            line = 'Kd %.6f %.6f %.6f' % kd[cur]
        out.append(line)
    Path(mtl_path).write_text('\n'.join(out) + '\n')


def add_groups(obj_path):
    out = []
    for l in Path(obj_path).read_text().splitlines():
        out.append(l)
        if l.startswith('o '): out.append('g ' + l[2:])
    Path(obj_path).write_text('\n'.join(out) + '\n')


def patch_mtllib(obj_path, mtl_name):
    lines = Path(obj_path).read_text().splitlines()
    lines = [('mtllib ' + mtl_name) if l.startswith('mtllib ') else l for l in lines]
    Path(obj_path).write_text('\n'.join(lines) + '\n')


def export_obj(path, objs, apply_transform):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.wm.obj_export(filepath=str(path), check_existing=False, forward_axis='X', up_axis='Y', global_scale=1.0, apply_modifiers=False,
                          apply_transform=apply_transform, export_selected_objects=True, export_uv=False, export_normals=True, export_colors=False,
                          export_materials=True, export_triangulated_mesh=True, export_object_groups=False, export_material_groups=False,
                          export_vertex_groups=False, export_smooth_groups=False, path_mode='STRIP')


def read_obj(path):
    v = []; tris = 0; objs = []
    for line in Path(path).read_text().splitlines():
        if line.startswith('v '): v.append(tuple(float(x) for x in line.split()[1:4]))
        elif line.startswith('f '): tris += len(line.split()) - 3
        elif line.startswith('o '): objs.append(line.split(None, 1)[1].strip())
    return v, tris, objs


def obj_to_car(p): return (p[2], p[0], p[1])


# ---------------------------------------------------------------- main
def fw_tyre_overlap():
    """depth (m) by which the front-wing elements / endplate reach rearwards into the front tyres' envelope (tyre front surface x_t(z) = 1 + sqrt(r^2-(z-0.18)^2), y 0.225..0.375)"""
    worst = 0.0; where = None
    def xt(z):
        d = WR * WR - (z - WR) ** 2
        return 1.0 + math.sqrt(d) if d > 0 else None
    for k in range(4):
        zb, zt = FW_EL[k][1], FW_EL[k][2]
        for i in range(0, 41):
            y = 0.225 + (FW_IN - 0.225) * i / 40
            _, r = fw_x(k, y)
            for z in (zb, zt):
                t = xt(z)
                if t is not None and t - r > worst: worst = t - r; where = ('element %d' % k, round(y, 4), z)
    xr = X_MAX - FW_C1
    for z in (FW_EP_Z0, FW_EP_Z0 + FW_EP_H_TE):
        t = xt(z)
        if t is not None and t - xr > worst: worst = t - xr; where = ('endplate rear edge', round(FW_HALF, 4), z)
    return round(worst, 4), where


def main():
    OUT_CAR.mkdir(parents=True, exist_ok=True); OUT_SHOT.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene; coll = bpy.data.collections.new('Q18_CAR'); scene.collection.children.link(coll)
    mats = make_materials()
    handoff = json.load(open(HANDOFF, encoding='utf-8'))
    objs = {}

    objs['BODY'] = make_object('BODY', build_body(), (0, 0, 0), mats, coll)
    for nm, fn in (('RW_FLAP', build_rw_flap), ('FW_FLAP', build_fw_flap), ('DIFF_FLAP', build_diff_flap), ('SPINE', build_spine), ('TAIL_BAR', build_tail_bar)):
        g, pv = fn(); objs[nm] = make_object(nm, g, pv, mats, coll)
    for nm, sd in (('POD_LOUVER_L', 1), ('POD_LOUVER_R', -1)):
        g, pv = build_louver(sd); objs[nm] = make_object(nm, g, pv, mats, coll)
    for nm, sd in (('FENDER_FL', 1), ('FENDER_FR', -1)):
        g, pv = build_fender(sd); objs[nm] = make_object(nm, g, pv, mats, coll)
    g, pv = build_disc_fr(); objs['DISC_FR'] = make_object('DISC_FR', g, pv, mats, coll)
    for nm, wx, wy, dish in (('WHEEL_RL', 0.0, 0.3, DISH_REAR), ('WHEEL_RR', 0.0, -0.3, DISH_REAR), ('WHEEL_FL', 1.0, 0.3, DISH_FRONT), ('WHEEL_FR', 1.0, -0.3, DISH_FRONT)):
        g, pv = build_wheel(wx, wy, dish); objs[nm] = make_object(nm, g, pv, mats, coll)

    PART10 = ['RW_FLAP', 'FW_FLAP', 'FENDER_FL', 'FENDER_FR', 'POD_LOUVER_L', 'POD_LOUVER_R', 'DIFF_FLAP', 'SPINE', 'DISC_FR', 'TAIL_BAR']
    ORDER = PART10 + ['BODY', 'WHEEL_RL', 'WHEEL_RR', 'WHEEL_FL', 'WHEEL_FR']
    for nm in ORDER: assert nm in objs and objs[nm].name == nm, nm

    stats = {nm: mesh_stats(objs[nm]) for nm in ORDER}
    tot_tris = sum(s['triangles'] for s in stats.values())
    allmin = [min(s['bbox_min'][i] for s in stats.values()) for i in range(3)]
    allmax = [max(s['bbox_max'][i] for s in stats.values()) for i in range(3)]
    size = [round(allmax[i] - allmin[i], 6) for i in range(3)]
    log('triangles_total', tot_tris, 'budget', TRI_BUDGET, 'bbox_min', allmin, 'bbox_max', allmax, 'size(x,y,z)', size)
    for nm in ORDER:
        s = stats[nm]; log(nm, 'tris', s['triangles'], 'closed', s['closed'], 'bnd', s['boundary_edges'], 'nonman', s['nonmanifold_edges'], 'isl', s['islands'], 'zmax', s['bbox_max'][2])
    top_part = max(ORDER, key=lambda n: stats[n]['bbox_max'][2])
    log('highest part', top_part, stats[top_part]['bbox_max'][2])

    # ---- export
    assembled = OUT_CAR / (STEM + '.obj')
    export_obj(assembled, [objs[n] for n in ORDER], True)
    fix_mtl(OUT_CAR / (STEM + '.mtl'))
    add_groups(assembled)
    part_files = {}
    for nm in ORDER:
        p = OUT_CAR / (STEM + '_' + nm + '.obj')
        export_obj(p, [objs[nm]], False)
        mt = OUT_CAR / (STEM + '_' + nm + '.mtl')
        if mt.exists(): mt.unlink()
        patch_mtllib(p, STEM + '.mtl'); part_files[nm] = p.name
    for nm in ORDER: objs[nm].data.polygons.foreach_set('use_smooth', [True] * len(objs[nm].data.polygons)); objs[nm].data.update()
    sm = OUT_CAR / (STEM + '_smoothnormals.obj')
    export_obj(sm, [objs[n] for n in ORDER], True)
    mt = OUT_CAR / (STEM + '_smoothnormals.mtl')
    if mt.exists(): mt.unlink()
    patch_mtllib(sm, STEM + '.mtl'); add_groups(sm)
    for nm in ORDER: objs[nm].data.polygons.foreach_set('use_smooth', [False] * len(objs[nm].data.polygons)); objs[nm].data.update()

    # ---- read back the assembled OBJ
    v, otris, oobjs = read_obj(assembled)
    cv = [obj_to_car(p) for p in v]
    rb_min = [min(p[i] for p in cv) for i in range(3)]; rb_max = [max(p[i] for p in cv) for i in range(3)]
    rb_size = [round(rb_max[i] - rb_min[i], 6) for i in range(3)]
    diff_lw = [round(rb_size[0] - C_LEN, 6), round(rb_size[1] - C_WID, 6)]
    log('OBJ readback size(L,W,H)', rb_size, 'diff L/W vs contract', diff_lw, 'height in [%.3f,%.3f]' % (H_MIN, H_MAX), H_MIN <= rb_size[2] <= H_MAX, 'tris', otris, 'objects', oobjs)
    part_local = {}
    for nm in ORDER:
        pv_, pt_, _ = read_obj(OUT_CAR / part_files[nm])
        pc = [obj_to_car(p) for p in pv_]
        part_local[nm] = dict(local_bbox_min=[round(min(p[i] for p in pc), 6) for i in range(3)], local_bbox_max=[round(max(p[i] for p in pc), 6) for i in range(3)], triangles=pt_, file=part_files[nm])

    # ---- pivot table (handoff vs model)
    code_pivot = {'RW_FLAP': [-0.168, 0, 0.556], 'FW_FLAP': [1.2368, 0, 0.09]}
    ptable = []
    for hp in handoff['parts']:
        nm = hp['name']; o = objs[nm]; mp = [round(x, 6) for x in o.location]
        hv = hp.get('pivot'); hm = hp.get('pivot_measured')
        row = dict(name=nm, handoff_pivot=hv, handoff_pivot_measured=hm, car3d_code_pivot=code_pivot.get(nm), model_pivot_carlocal=mp, model_pivot_unity=to_unity(mp), handoff_axis=hp.get('axis'))
        if hv is not None:
            row['diff_vs_handoff_pivot'] = [round(mp[i] - hv[i], 6) for i in range(3)]; row['dist_vs_handoff_pivot'] = round(math.dist(mp, hv), 6)
        if hm is not None:
            row['diff_vs_handoff_measured'] = [round(mp[i] - hm[i], 6) for i in range(3)]
        ptable.append(row)

    # ---- wheel / shape metrics
    wfa = wheel_face_areas(objs['WHEEL_FL'], 1); disk = math.pi * WR * WR
    wfa_r = {k: round(a / disk, 5) for k, a in wfa.items()}
    bright = wfa.get('Rim_Lip', 0) + wfa.get('Marking_White_lock', 0)                # brief: "亮面只留辋唇 + 中心锁"; the tyre white ring is reported separately
    bright_ring = bright + wfa.get('Marking_White_ring', 0)
    ov, ov_where = fw_tyre_overlap()
    shape = dict(
        floor_half_width=FLOOR_HW, floor_window_half_width=WIN_HW, floor_windows_x=[[-0.21, 0.21], [0.79, 1.21]], tyre_inner_face_y=0.225, floor_gap_to_tyre=round(0.225 - FLOOR_HW, 4),
        pod_max_half_width=0.175, pod_tail_half_width=POD[-1][1], pod_undercut='y=0.210 at z=0.05 -> y=0.175 at z=0.14',
        cockpit_rim_top=0.235, airbox_top=H_AIRBOX, engine_cover_top_at_rear_axle=0.250, tail_top=0.225,
        front_wing=dict(span=2 * FW_HALF, le_x=X_MAX, chord_centre=FW_C0, chord_tip=FW_C1, elements=[dict(rear_fraction=e[0], z_bottom=e[1], z_top=e[2]) for e in FW_EL],
                        overlap=FW_OV, endplate_height_le_te=[FW_EP_H_LE, FW_EP_H_TE], endplate_z0=FW_EP_Z0, endplate_thickness=FW_EP_T, nose_apex_x=CORE[0][0],
                        overlap_into_front_tyre_envelope_m=ov, overlap_where=ov_where),
        rear_wing=dict(span=2 * RW_HALF, main_chord=RW_MAIN_C, flap_chord=RW_FLAP_C, slot_chordwise=RW_SLOT, main_z=list(RW_MAIN_Z), flap_z=list(RW_FLAP_Z), vertical_gap=round(RW_FLAP_Z[0] - RW_MAIN_Z[1], 4),
                       endplate_height=0.24, endplate_top=0.435, main_x=[RW_MAIN_TE, RW_MAIN_LE], flap_x=[RW_TE, RW_FLAP_LE]),
        wheel=dict(rim_outer_dia=2 * RIM_R, tyre_radial=round(WR - RIM_R, 4), spokes=10, spoke_w=SPOKE_W, slot=SPOKE_SLOT, dish_front=DISH_FRONT, dish_rear=DISH_REAR, segments=SEG,
                   lip=[LIP_R0, RIM_R], white_ring=[RING_R0, RING_R1], lock_dia=2 * LOCK_R, shoulder=SHOULDER,
                   face_area_share_vs_full_disc=wfa_r, bright_share_lip_plus_lock=round(bright / disk, 5),
                   bright_share_with_white_ring=round(bright_ring / disk, 5)))
    log('front wing / front tyre envelope overlap', ov, ov_where)
    log('wheel face area shares (of full disc pi*0.18^2)', wfa_r)

    report = dict(
        task='T-029', blender=bpy.app.version_string, frame='car-local: X forward (rear axle 0, front axle 1), Y left, Z up, ground z=0; OBJ axes: forward_axis=X up_axis=Y',
        unity_mapping='Unity = (-y_car, z_car, x_car)  (CoordValidation.SrcToUnity); OBJ x=+left, Unity importer negates x',
        contract=dict(length=C_LEN, width=C_WID, height_range=[H_MIN, H_MAX], airbox_top=H_AIRBOX, airbox_tol=H_AIRBOX_TOL, wheel_diameter=2 * WR, tyre_width=TYRE_W, track=TRACK, wheelbase=WB,
                      wheel_center_height=WR, triangle_budget=TRI_BUDGET),
        measured=dict(source='re-parsed assembled OBJ ' + assembled.name, bbox_min=[round(x, 6) for x in rb_min], bbox_max=[round(x, 6) for x in rb_max], size_length_width_height=rb_size,
                      diff_length_width_vs_contract=diff_lw, height_in_range=(H_MIN <= rb_size[2] <= H_MAX), triangles_in_obj=otris, triangles_blender=tot_tris, objects_in_obj=oobjs,
                      highest_part=top_part, highest_z=stats[top_part]['bbox_max'][2], wheel_top_z=2 * WR),
        shape=shape,
        materials=[dict(slot=i, name=n, hex='#' + h) for i, (n, h) in enumerate(MATS)],
        files=dict(assembled=assembled.name, smooth_normals=sm.name, mtl=STEM + '.mtl', parts=part_files),
        parts={nm: dict(stats[nm], **part_local[nm], pivot_carlocal=[round(x, 6) for x in objs[nm].location], pivot_unity=to_unity(objs[nm].location)) for nm in ORDER},
        pivot_table=ptable)
    if DO_RENDER:
        report['renders'] = render_all(objs, ORDER)
    (OUT_CAR / 'geometry_report_v2.json').write_text(json.dumps(report, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    log('report written', OUT_CAR / 'geometry_report_v2.json')


# ---------------------------------------------------------------- renders
def setup_render(scene):
    res = {}
    for eng in ('BLENDER_WORKBENCH', 'BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        try:
            scene.render.engine = eng; res['engine'] = eng; break
        except Exception as e:
            log('engine', eng, 'unavailable:', str(e)[:80])
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = 1920, 1080, 100
    scene.render.image_settings.file_format = 'PNG'; scene.render.image_settings.color_mode = 'RGBA'; scene.render.image_settings.color_depth = '8'
    try: scene.view_settings.view_transform = 'Standard'
    except Exception as e: log('view_transform', e)
    w = bpy.data.worlds.new('W'); scene.world = w
    r, g, b = [srgb2lin(c) for c in hex_rgb('3A3F4A')]
    w.color = (r, g, b)
    try:
        w.use_nodes = True; bgn = w.node_tree.nodes.get('Background')
        if bgn: bgn.inputs['Color'].default_value = (r, g, b, 1)
    except Exception: pass
    if res['engine'] == 'BLENDER_WORKBENCH':
        sh = scene.display.shading
        sh.light = 'STUDIO'; sh.color_type = 'MATERIAL'; sh.show_shadows = False; sh.show_cavity = False; sh.show_object_outline = False
        try: sh.show_specular_highlight = False
        except Exception as e: log('specular', e)
        try: scene.display.render_aa = '8'
        except Exception: pass
    return res


def mk_cam(name, loc, rot_euler=None, look_dir=None, ortho=None, fov_deg=None):
    cd = bpy.data.cameras.new(name); cd.clip_start, cd.clip_end = 0.1, 100
    if ortho: cd.type = 'ORTHO'; cd.ortho_scale = ortho
    else: cd.sensor_fit = 'VERTICAL'; cd.angle = math.radians(fov_deg)
    ob = bpy.data.objects.new(name, cd); bpy.context.scene.collection.objects.link(ob); ob.location = loc
    if look_dir is not None: ob.rotation_euler = Vector(look_dir).to_track_quat('-Z', 'Y').to_euler()
    else: ob.rotation_euler = rot_euler
    return ob


def unity_forward(rx, ry, rz):
    rx, ry = math.radians(rx), math.radians(ry)
    v = (0.0, -math.sin(rx), math.cos(rx))
    return (v[0] * math.cos(ry) + v[2] * math.sin(ry), v[1], -v[0] * math.sin(ry) + v[2] * math.cos(ry))


def unity_to_car(u): return (u[2], -u[0], u[1])


def render_png(scene, cam, path, transparent=False):
    scene.camera = cam; scene.render.film_transparent = transparent; scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def sil_bbox(path):
    import numpy as np
    img = bpy.data.images.load(str(path)); w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32); img.pixels.foreach_get(a); a = a.reshape(h, w, 4)[:, :, 3] > 0.5
    ys, xs = np.nonzero(a); bpy.data.images.remove(img)
    return [int(xs.min()), int(xs.max()), int(ys.min()), int(ys.max()), w, h]


def compose_compare(new_png, base_png, out_png):
    """left: the new 3/4 render, right: baseline_v1.png scaled to the same height; 1920+1920 x 1080"""
    import numpy as np
    A = bpy.data.images.load(str(new_png)); B = bpy.data.images.load(str(base_png))
    bw, bh = B.size; nw = int(round(bw * 1080 / bh)); B.scale(nw, 1080)
    W = 3840; canvas = np.zeros((1080, W, 4), dtype=np.float32); canvas[:, :, 3] = 1.0
    a = np.empty(A.size[0] * A.size[1] * 4, dtype=np.float32); A.pixels.foreach_get(a); a = a.reshape(A.size[1], A.size[0], 4)
    b = np.empty(nw * 1080 * 4, dtype=np.float32); B.pixels.foreach_get(b); b = b.reshape(1080, nw, 4)
    canvas[:, :1920, :] = a[:, :1920, :]
    x0 = 1920 + (1920 - nw) // 2 if nw <= 1920 else 1920
    canvas[:, x0:x0 + min(nw, 1920), :] = b[:, :min(nw, 1920), :]
    canvas[:, 1918:1922, :3] = 0.0
    C = bpy.data.images.new('cmp', W, 1080, alpha=True); C.colorspace_settings.name = 'sRGB'
    C.pixels.foreach_set(canvas.reshape(-1)); C.filepath_raw = str(out_png); C.file_format = 'PNG'; C.save()
    for im in (A, B, C): bpy.data.images.remove(im)


def render_all(objs, ORDER):
    scene = bpy.context.scene; info = setup_render(scene); cj = json.load(open(CAMJSON))
    upos = cj['position']; urot = cj['rotation']; fwd_u = unity_forward(*urot)
    cam34 = mk_cam('CAM34', unity_to_car(upos), look_dir=unity_to_car(fwd_u), fov_deg=cj['fov'])
    cxm = 0.5 * (X_MAX + X_MIN); cz = 0.2
    camS = mk_cam('CAM_SIDE', (cxm, 3.0, cz), rot_euler=(math.pi / 2, 0, math.pi), ortho=2.4)
    camT = mk_cam('CAM_TOP', (cxm, 0, 3.0), rot_euler=(0, 0, math.radians(-90)), ortho=2.4 * 16 / 9)
    # camera.json frames the car so close that the front wing is cut off: same line of sight, pulled back 2.6 m from the car centre
    fc = unity_to_car(fwd_u); tgt = (0.5 * (X_MAX + X_MIN), 0.0, 0.2)
    camW = mk_cam('CAM34_WIDE', (tgt[0] - 2.6 * fc[0], tgt[1] - 2.6 * fc[1], tgt[2] - 2.6 * fc[2]), look_dir=fc, fov_deg=cj['fov'])
    shots = {'T029_iso34.png': cam34, 'T029_extra_wide34.png': camW, 'T029_side_ortho.png': camS, 'T029_top_ortho.png': camT}
    out = dict(info)
    for fn, cam in shots.items(): render_png(scene, cam, OUT_SHOT / fn)
    compose_compare(OUT_SHOT / 'T029_extra_wide34.png', BASELINE, OUT_SHOT / 'T029_compare_baseline.png')
    # debug views (not committed): rear 3/4 (old camera), front, rear, close front 3/4, left 3/4 from the rear-left, under side
    DBG.mkdir(exist_ok=True)
    dbg = {'rear34': mk_cam('D1', (-1.8, -0.8, 0.6), look_dir=(0.908, 0.330, -0.259), fov_deg=40),
           'front': mk_cam('D2', (3.2, 0, 0.35), look_dir=(-1, 0, -0.03), fov_deg=30),
           'rear': mk_cam('D3', (-3.0, 0, 0.5), look_dir=(1, 0, -0.1), fov_deg=30),
           'closefront34': mk_cam('D4', (2.0, 0.95, 0.55), look_dir=(-0.75, -0.55, -0.25), fov_deg=40),
           'closerear34': mk_cam('D5', (-1.0, 0.85, 0.65), look_dir=(0.65, -0.55, -0.35), fov_deg=40),
           'wheelF': mk_cam('D6', (1.0, 1.0, 0.2), look_dir=(0, -1, 0), fov_deg=18),
           'wheelR': mk_cam('D7', (0.0, 1.0, 0.2), look_dir=(0, -1, 0), fov_deg=18)}
    for k, cam in dbg.items(): render_png(scene, cam, DBG / (k + '.png'))
    sil = {}
    tmp = DBG / 'sil.png'
    for key, cam, ortho_w in (('side', camS, 2.4), ('top', camT, 2.4 * 16 / 9)):
        render_png(scene, cam, tmp, transparent=True)
        x0, x1, y0, y1, w, h = sil_bbox(tmp); ppm = w / ortho_w
        sil[key] = dict(px_bbox=[x0, x1, y0, y1], px_per_m=round(ppm, 3), width_m=round((x1 - x0 + 1) / ppm, 4), height_m=round((y1 - y0 + 1) / ppm, 4))
    if tmp.exists(): tmp.unlink()
    out['silhouette_check'] = sil
    out['camera34'] = dict(unity_position=upos, unity_euler=urot, fov_vertical=cj['fov'], car_local_position=[round(x, 4) for x in unity_to_car(upos)], car_local_forward=[round(x, 4) for x in unity_to_car(fwd_u)])
    out['ortho'] = dict(side_scale_m=2.4, top_scale_m=round(2.4 * 16 / 9, 4), side_view='from car left (+Y looking -Y), nose to image left', top_view='from above, nose to image top')
    log('renders', json.dumps(out))
    return out


main()
