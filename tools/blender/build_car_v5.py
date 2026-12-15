"""T-032  Q18 car model v5  --  Blender headless build (compromise visual proportions; docs/style/art-spec-v1.md item 9, user brief T-032).

Run (repo root):
    D:/blender/blender.exe -b --factory-startup --python tools/blender/build_car_v5.py -- [--no-render]

Frame: car-local  X forward (rear axle x=0, front axle x=1), Y left, Z up, ground z=0.
OBJ export forward_axis=X, up_axis=Y -> OBJ (x=left, y=up, z=fwd) -> Unity = (-y_car, z_car, x_car) == CoordValidation.SrcToUnity.

Contract (T-032):
    length 1.627, width 0.750, track 0.600, wheelbase 1.000 unchanged (diff=0);  wheel dia 0.228, wheel-centre height 0.114, front tyre 0.097, rear tyre 0.150, rim dia 0.145, tyre wall 0.0415;
    height 0.300 +-0.008 (airbox top = highest point), coaming 0.165, engine cover 0.190 sliding to 0.150 at the tail, NO shark fin (narrow ridge 0.12 x 0.03 x 0.010 behind the intake);  floor 0.371 (half 0.185), wheel windows 0.150, ground clearance 0.030;  tri <= 4600;
    10 part names unchanged, nothing else becomes an object (except BODY + 4 WHEEL_*).
"""
import bpy, bmesh, math, json, sys
from pathlib import Path
from mathutils import Vector

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
DO_RENDER = '--no-render' not in ARGS

ROOT = Path(__file__).resolve().parents[2]
OUT_CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
OUT_SHOT = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
DBG = ROOT / 't032_dbg'
HANDOFF = ROOT / 'html/handoff.json'
BASELINE = ROOT / 'docs/style/baseline_v1.png'
REPORT_PREV = OUT_CAR / 'geometry_report_v4.json'
STEM = 'q18_car_v5'

# ---------------------------------------------------------------- contract
C_LEN, C_WID = 1.627, 0.750
H_CAR, H_TOL = 0.300, 0.008
TRI_BUDGET = 4600
X_MAX, X_MIN = 1.352, -0.275            # front-wing leading edge / rear flap trailing edge = endplate = diffuser end = lamp back face
WR, TRACK, WB = 0.114, 0.6, 1.0         # wheel radius = wheel-centre height (dia 0.228)
TYRE_WF, TYRE_WR = 0.097, 0.150
HF, HR = TYRE_WF / 2, TYRE_WR / 2
SEG = 24                                # tyre body segments (>= 24, carried over from T-029)
CAM_POS_UNITY = (1.0, 0.75, 2.3)        # formal 3/4 camera position (Unity coordinates)
MARGIN = 0.08

# 7 material slots: the 5 of T-030 + Tyre_Sidewall (#1B1D22, outer sidewall) + Wheel_Face (#14161A, inner sidewall / wheel face)  (T-032 C: two-tone sidewall)
HEX, DARK, BLK, STL, WHT, SWL, FCE = range(7)
MATS = [('Body_MossGreen', 'D7262E'), ('Front_Scarlet', '7A0A0F'), ('Tyre_Black', '1D1D1E'), ('Rim_Steel', 'C9CDD2'), ('Marking_White', 'F5F3EE'),
        ('Tyre_Sidewall', '1B1D22'), ('Wheel_Face', '14161A')]


def clamp(v, a, b): return max(a, min(b, v))
def lerp(a, b, k): return a + (b - a) * k
def log(*a): print('T032|', *a, flush=True)


# ---------------------------------------------------------------- quad helpers (same as v3)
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


ROD_R = 0.006                           # square section, circumscribed dia 0.012  (suspension rods <= 0.012)
PYL_R = 0.012 / math.sqrt(2)            # square section with side 0.012  (swan-neck pylons "0.012 wide")


def rod(g, a, b, m=BLK, r=ROD_R):
    cyl(g, a[0], a[1], a[2], b[0], b[1], b[2], r, 4, m, m, m, math.pi / 4)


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


# ---------------------------------------------------------------- shape tables (T-032 numbers)
H_AIRBOX, H_COAMING, H_DECK, H_COVER, H_TAIL = 0.300, 0.165, 0.145, 0.190, 0.150
# monocoque: [x, w (half width at shoulder), wt (half width at top), z bottom, z shoulder, z top]
# engine cover: 0.190 right behind the cockpit (x=0.12) falling monotonically to 0.150 at the tail (T-032: 0.190, was 0.170 in T-031)
CORE = [[1.2585, 0.016, 0.010, 0.053, 0.061, 0.070], [1.200, 0.030, 0.020, 0.050, 0.070, 0.085], [1.050, 0.050, 0.032, 0.053, 0.082, 0.105],
        [0.850, 0.075, 0.050, 0.046, 0.098, 0.126], [0.700, 0.105, 0.070, 0.042, 0.112, 0.146], [0.580, 0.120, 0.085, 0.040, 0.116, H_DECK],
        [0.300, 0.125, 0.090, 0.040, 0.120, H_DECK], [0.120, 0.105, 0.070, 0.040, 0.122, H_COVER], [0.000, 0.085, 0.055, 0.040, 0.130, 0.176],
        [-0.100, 0.060, 0.040, 0.053, 0.125, 0.166], [-0.200, 0.040, 0.030, 0.082, 0.122, 0.158], [-0.272, 0.030, 0.024, 0.096, 0.126, H_TAIL]]   # tail bottoms sit above the diffuser ramp (ramp z = 0.0759 at x=-0.2, 0.0942 at x=-0.272)
# last station ends 3 mm short of X_MIN so the lamp (back face at X_MIN) stands proud (no coplanar faces)

FLOOR_HW, WIN_HW = 0.185, 0.150          # floor half width 0.185 (width 0.370; the brief writes 0.371 = "half 0.185"), wheel windows 0.150
FLOOR_ZB, FLOOR_T = 0.030, 0.012         # floor bottom (ground clearance) 0.030
FLOOR = [[1.15, 0.045], [1.08, 0.110], [1.00, WIN_HW], [0.85, WIN_HW], [0.82, FLOOR_HW], [0.19, FLOOR_HW], [0.16, WIN_HW], [-0.02, WIN_HW], [-0.15, 0.150], [X_MIN, 0.140]]
DIFF_X0, DIFF_RISE = -0.02, 0.065
VANE_Y = (-0.100, -0.045, 0.045, 0.100)


def floor_zb(x):
    return FLOOR_ZB if x >= DIFF_X0 else FLOOR_ZB + DIFF_RISE * (DIFF_X0 - x) / (DIFF_X0 - X_MIN)


# side pods: [x, w (widest half width), z top]; the rear section tapers 0.154 -> 0.095 and the top slides down (wedge)
POD = [[0.66, 0.123, 0.132], [0.60, 0.154, 0.150], [0.45, 0.154, 0.155], [0.30, 0.140, 0.152], [0.00, 0.108, 0.130], [-0.08, 0.095, 0.115]]
POD_ZB, POD_ZCUT, POD_CHAMFER = 0.040, 0.085, 0.020
POD_W = 0.154


def pod_sec(r, sd):
    x, w, zt = r
    yb = w + (FLOOR_HW - POD_W) * (w / POD_W); yi = min(0.085, w - 0.035)
    return [(x, sd * yi, POD_ZB), (x, sd * yb, POD_ZB), (x, sd * w, POD_ZCUT), (x, sd * w, zt - POD_CHAMFER), (x, sd * (w - POD_CHAMFER), zt), (x, sd * yi, zt)]


def core_sec(r):
    x, w, wt, zb, zs, zt = r
    wb, ws = w * 0.8, wt * 0.5
    return [(x, -wb, zb), (x, wb, zb), (x, w, zs), (x, wt, zt), (x, ws, zt), (x, -ws, zt), (x, -wt, zt), (x, -w, zs)]


# panel lines: grooves 0.002 deep x 0.004 wide cut into the planar part of the pod outer wall (x 0.45..0.60, |y| = 0.154); the wall top is pod top - 0.020 chamfer (0.130 at x=0.60)
GROOVE_D, GROOVE_W = 0.002, 0.004
GROOVES = [('V1', 0.462, 0.462, 0.088, 0.126), ('V2', 0.580, 0.580, 0.088, 0.126), ('H1', 0.474, 0.570, 0.092, 0.092), ('H2', 0.474, 0.570, 0.122, 0.122)]   # (id, x0, x1, z0, z1) centre lines

# airbox / roll hoop: forward-leaning front face (30 deg from vertical), flat top 0.300, roof falling to the engine cover
AIR_ZB, AIR_X0, AIR_LEAN = 0.150, 0.26, math.radians(30)
AIRBOX = [[0.20, 0.046, H_AIRBOX], [0.10, 0.040, 0.272], [0.00, 0.028, 0.226], [-0.10, 0.016, 0.189]]
RIDGE_X0, RIDGE_X1, RIDGE_LEN, RIDGE_H, RIDGE_T, RIDGE_Z_END = 0.20, 0.08, 0.12, 0.030, 0.010, 0.250      # T-032: no shark fin. A narrow ridge behind the intake top: length 0.12 (x 0.20 -> 0.08), height 0.030, thickness 0.010; its top line falls from 0.300 to 0.250 at the rear end; nothing else stands behind it
LIP_W, LIP_X, LIP_Z = 0.06, 0.02, 0.012                                   # roof lip of the intake: 0.06 wide x 0.02 deep (x), 0.012 high


def ridge_top(x): return RIDGE_Z_END + (x - RIDGE_X1) * (H_AIRBOX - RIDGE_Z_END) / (RIDGE_X0 - RIDGE_X1)


def air_x(z): return AIR_X0 + (z - AIR_ZB) * math.tan(AIR_LEAN)


# front wing: unchanged from T-030
FW_HALF, FW_IN, FW_EP_T = 0.3655, 0.3555, 0.010
FW_C0, FW_C1 = 0.187, 0.187
FW_OV = 0.012
FW_EL = [(0.42, 0.025, 0.038), (0.64, 0.050, 0.062), (0.83, 0.072, 0.084), (1.00, 0.090, 0.102)]
FW_CUT = 0.035
FW_EP_Z0, FW_EP_H_LE, FW_EP_H_TE = 0.015, 0.040, 0.095


def fw_chord(y): return FW_C0 + (FW_C1 - FW_C0) * abs(y) / FW_HALF


def fw_x(k, y):
    c = fw_chord(y)
    rear = X_MAX - FW_EL[k][0] * c
    front = X_MAX if k == 0 else X_MAX - FW_EL[k - 1][0] * c + FW_OV       # +x is forward: this element's leading edge sits 0.012 further FORWARD than the previous element's trailing edge = a 0.012 chordwise overlap
    return front, rear


# rear wing (T-032: smaller): span 0.380, chord 0.100 (main and flap), plan slot 0.020, endplate height 0.14 (top 0.290)
RW_HALF = 0.190
RW_TE = X_MIN
RW_CHORD, RW_SLOT = 0.100, 0.020
RW_FLAP_LE = RW_TE + RW_CHORD
RW_MAIN_TE = RW_FLAP_LE + RW_SLOT        # plan-view gap: main plane trailing edge is RW_SLOT (0.020) AHEAD of the flap leading edge
RW_MAIN_LE = RW_MAIN_TE + RW_CHORD
RW_MAIN_Z, RW_FLAP_Z = (0.235, 0.250), (0.265, 0.280)      # vertical gap 0.015 (as in T-030); everything under the 0.290 endplate top
RW_EP_T = 0.008                                      # T-032: endplate thickness 0.008
RW_EP_TOP, RW_EP_BOT = 0.290, 0.170                  # height 0.12 at the trailing edge, top 0.290
RW_EP_CHORD = 0.080                                  # T-032: endplate chord 0.08 (x from the trailing edge forward)
RW_EP_POLY = [(X_MIN + RW_EP_CHORD, 0.215), (X_MIN, RW_EP_BOT), (X_MIN, RW_EP_TOP), (X_MIN + RW_EP_CHORD, 0.275)]


# ---------------------------------------------------------------- parts
def build_body():
    """returns (G of everything that goes straight into BODY, [(panel name, G, cutter boxes)] for the grooved side pods)"""
    g = G()
    fl = [[x, hw, floor_zb(x), floor_zb(x) + FLOOR_T] for x, hw in FLOOR]
    fl.insert(8, [-0.08, 0.150, floor_zb(-0.08), floor_zb(-0.08) + FLOOR_T])
    loft(g, [[(r[0], -r[1], r[2]), (r[0], r[1], r[2]), (r[0], r[1], r[3]), (r[0], -r[1], r[3])] for r in fl], BLK, BLK, BLK)
    for y in VANE_Y:                                                                  # 4 diffuser vanes (dark red: readable against the black floor), bottom flush with the floor bottom plane (0.030)
        plate(g, [(-0.06, FLOOR_ZB), (X_MIN, FLOOR_ZB), (X_MIN, floor_zb(X_MIN) + 0.003), (-0.06, floor_zb(-0.06) + 0.003)], y, 0.004, DARK)

    def colcore(j, s):
        if j == 0: return BLK
        if j == 1 or j == 7: return DARK
        return HEX
    loft(g, [core_sec(r) for r in CORE], colcore, HEX, BLK)
    for sd in (1, -1):
        wedge(g, 0.44, sd * 0.092, 0.150, 0.26, 0.026, 0.030, 1, 0.0, 0, HEX)        # cockpit coaming, top 0.165; the deck between the coamings is 0.145

    # airbox with a forward-leaning (30 deg) mouth, roof lip, headrest, helmet, halo, shark fin
    def air_sec0(hw, zt):
        zs = [AIR_ZB, AIR_ZB, zt - 0.030, zt, zt, zt - 0.030]
        ys = [-hw, hw, hw, hw * 0.5, -hw * 0.5, -hw]
        return [(air_x(z), y, z) for y, z in zip(ys, zs)]
    secs = [air_sec0(AIRBOX[0][1], H_AIRBOX)]
    secs += [[(r[0], -r[1], AIR_ZB), (r[0], r[1], AIR_ZB), (r[0], r[1], r[2] - 0.030), (r[0], r[1] * 0.5, r[2]), (r[0], -r[1] * 0.5, r[2]), (r[0], -r[1], r[2] - 0.030)] for r in AIRBOX]
    loft(g, secs, lambda j, s: BLK if j == 0 else HEX, BLK, HEX)                       # capA = the leaning intake mouth (dark)
    box5(g, air_x(H_AIRBOX) + 0.005, 0, H_AIRBOX - 0.002 - LIP_Z / 2, LIP_X, LIP_W, LIP_Z, 0, BLK, BLK)    # roof lip 0.02 (x) x 0.06 (y); top 2 mm below the roof plane so no coplanar faces
    box5(g, 0.347, 0, 0.175, 0.030, 0.070, 0.040, 0, HEX, BLK)                        # headrest
    ball(g, 0.425, 0, 0.185, 0.034, [-30, 4, 36, 66, 90], 8, lambda s, k: BLK if (s == 1 and k in (0, 7)) else (DARK if (s >= 2 and k in (0, 4)) else HEX))
    prism_halo(g)
    # (T-032: the shark fin plate is gone; the narrow ridge is the SPINE part)

    # rear wing: main plane + endplates + swan-neck pylons (the DRS flap is RW_FLAP)
    hw = RW_HALF - RW_EP_T + 0.001
    zb, zt = RW_MAIN_Z
    hex8(g, [(RW_MAIN_LE, -hw, zb), (RW_MAIN_LE, hw, zb), (RW_MAIN_TE, hw, zb), (RW_MAIN_TE, -hw, zb),
             (RW_MAIN_LE, -hw, zt), (RW_MAIN_LE, hw, zt), (RW_MAIN_TE, hw, zt), (RW_MAIN_TE, -hw, zt)], DARK, HEX, DARK)
    zmid = 0.5 * (zb + zt)
    for sd in (1, -1):
        plate(g, RW_EP_POLY, sd * (RW_HALF - RW_EP_T / 2), RW_EP_T, DARK, HEX)
        y = sd * 0.040
        rod(g, (-0.140, y, 0.140), (-0.060, y, 0.190), BLK, PYL_R); rod(g, (-0.060, y, 0.190), (-0.115, y, zmid), BLK, PYL_R)     # swan neck: up and forward, then back into the main plane

    # front wing: main plane + 2 static flaps + endplates + nose pylon (the top flap is FW_FLAP)
    fw_element(g, 0, 0.0, DARK); fw_element(g, 1, FW_CUT, DARK); fw_element(g, 2, FW_CUT, DARK)
    ct = X_MAX - 0.5 * FW_C0
    for sd in (1, -1):
        xr = X_MAX - FW_C1
        plate(g, [(X_MAX, FW_EP_Z0), (xr, FW_EP_Z0), (xr, FW_EP_Z0 + FW_EP_H_TE), (X_MAX, FW_EP_Z0 + FW_EP_H_LE)], sd * (FW_HALF - FW_EP_T / 2), FW_EP_T, DARK)
    box5(g, ct - 0.015, 0, 0.046, 0.060, 0.020, 0.020, 0, DARK)

    # bargeboards (BODY, two per side behind the front wheel)
    for sd in (1, -1):
        wedge(g, 0.725, sd * 0.165, 0.075, 0.110, 0.008, 0.090, 1, 0, sd * 0.30, HEX)
        wedge(g, 0.700, sd * 0.115, 0.080, 0.080, 0.008, 0.100, 1, 0, sd * 0.35, DARK)

    # suspension: 3 rods per wheel (upper wishbone / lower wishbone / push-pull), square section, circumscribed dia 0.012; wheel-end heights follow the wheel centre 0.114
    for sd in (1, -1):
        yf, yr = sd * (0.3 - HF - 0.002), sd * (0.3 - HR - 0.002)
        for (a, b) in [((1.0, yf, WR + 0.025), (0.93, sd * 0.040, 0.100)), ((1.0, yf, WR - 0.060), (0.95, sd * 0.045, 0.060)), ((1.0, yf, WR - 0.042), (0.97, sd * 0.040, 0.085)),
                       ((0.0, yr, WR + 0.039), (0.07, sd * 0.060, 0.150)), ((0.0, yr, WR - 0.060), (0.09, sd * 0.070, 0.056)), ((0.0, yr, WR - 0.042), (-0.05, sd * 0.050, 0.140))]:
            rod(g, a, b)

    # side pods (grooved by boolean in main())
    panels = []
    for sd in (1, -1):
        pg = G()
        loft(pg, [pod_sec(r, sd) for r in POD], lambda j, s: BLK if j == 0 else (DARK if j == 1 or (j == 4 and s == 0) else HEX), BLK, DARK)
        cutters = []
        for gid, x0, x1, z0, z1 in GROOVES:
            cutters.append((gid, x0 - GROOVE_W / 2 if x0 == x1 else x0, x1 + GROOVE_W / 2 if x0 == x1 else x1, z0 - GROOVE_W / 2 if z0 == z1 else z0, z1 + GROOVE_W / 2 if z0 == z1 else z1))
        panels.append(('POD_L' if sd == 1 else 'POD_R', pg, sd, cutters))
    return g, panels


def prism_halo(g):
    """cockpit halo: arc over the helmet from two rear feet (x 0.31, y +-0.095) to a front pillar (x 0.52)"""
    n = 3; x0, x1, hy, z0, z1 = 0.31, 0.52, 0.095, 0.170, 0.235; e = 0.55
    for sd in (1, -1):
        q = (x1, 0.0, z1)
        for k in range(1, n + 1):
            ph = k / n * math.pi / 2; c = math.cos(ph) ** e; s = math.sin(ph) ** e
            p = (x0 + (x1 - x0) * c, sd * hy * s, z0 + (z1 - z0) * c)
            rod(g, q, p); q = p
        rod(g, q, (q[0] - 0.012, q[1], 0.148))
    rod(g, (0.56, 0, 0.130), (x1 - ROD_R, 0, z1))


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
    return g, (xa - 0.012, 0, 0.5 * (zb + zt))


def build_louver(sd):
    g = G(); px, py, pz = 0.52, sd * (POD_W + 0.0025), 0.108
    for oz in (-0.008, 0.0, 0.008):
        wedge(g, px, sd * (POD_W + 0.001), pz + oz, 0.07, 0.005, 0.005, 1, 0, 0, BLK, BLK)
    return g, (px, py, pz)


def build_diff_flap():
    g = G(); px, py, pz = -0.20, 0, 0.062
    wedge(g, px, py, pz, 0.10, 0.004, 0.045, 1, 0, 0, BLK, BLK)
    return g, (px, py, pz)


def build_spine():
    """T-032 narrow ridge behind the intake top: x 0.20 -> 0.08 (length 0.12), thickness 0.010, height 0.030; the top line falls from 0.300 (a hair below the airbox roof: 0.299) to 0.250"""
    g = G(); ht = RIDGE_T / 2
    top0 = H_AIRBOX - 0.001
    x0, x1 = RIDGE_X0 - 0.010, RIDGE_X1                      # starts 10 mm inside the airbox roof so it grows out of the intake top
    z_top = lambda x: top0 if x >= RIDGE_X0 else ridge_top(x) - 0.001 * (x - RIDGE_X1) / (RIDGE_X0 - RIDGE_X1)
    secs = []
    for x in (x0, RIDGE_X0 - 0.04, RIDGE_X0 - 0.08, x1):
        zt = z_top(x)
        secs.append([(x, -ht, zt - RIDGE_H), (x, ht, zt - RIDGE_H), (x, ht, zt), (x, -ht, zt)])
    loft(g, secs, BLK, BLK, BLK)
    xm = 0.5 * (RIDGE_X0 + RIDGE_X1)
    return g, (xm, 0, z_top(xm) - 0.5 * RIDGE_H)


TAIL_LAMP_W, TAIL_LAMP_Z = 0.050, 0.130


def build_tail_bar():
    g = G(); sx, sy, sz = 0.012, TAIL_LAMP_W, 0.014; cz = TAIL_LAMP_Z
    cx = X_MIN + sx / 2
    hex8(g, [(cx - sx / 2, -sy / 2, cz - sz / 2), (cx - sx / 2, sy / 2, cz - sz / 2), (cx + sx / 2, sy / 2, cz - sz / 2), (cx + sx / 2, -sy / 2, cz - sz / 2),
             (cx - sx / 2, -sy / 2, cz + sz / 2), (cx - sx / 2, sy / 2, cz + sz / 2), (cx + sx / 2, sy / 2, cz + sz / 2), (cx + sx / 2, -sy / 2, cz + sz / 2)], DARK)
    return g, (cx, 0, cz)


FENDER_RI, FENDER_T, FENDER_A0, FENDER_A1, FENDER_N = 0.135, 0.005, 30.0, 150.0, 6        # 120 deg arc over the top of the tyre (r 0.135 unchanged from T-030; the tyre is now r 0.114, gap to the tyre top 0.021)


def build_fender(sd):
    """front-wheel fender: 120 deg arc over the tyre top, r 0.135, thickness 0.005, width 0.112; origin = wheel centre = steering axis"""
    g = G(); wx, wy = 1.0, sd * 0.3; cz = WR; ri, ro = FENDER_RI, FENDER_RI + FENDER_T; w = HF + 0.002
    ang = [math.radians(FENDER_A0 + (FENDER_A1 - FENDER_A0) * i / FENDER_N) for i in range(FENDER_N + 1)]
    pt = lambda r, y, a: (wx + r * math.cos(a), wy + y, cz + r * math.sin(a))
    for i in range(FENDER_N):
        p, q = ang[i], ang[i + 1]; m = 0.5 * (p + q); rad = (math.cos(m), 0, math.sin(m))
        qdir(g, pt(ro, -w, p), pt(ro, -w, q), pt(ro, w, q), pt(ro, w, p), rad[0], 0, rad[2], BLK)
        qdir(g, pt(ri, -w, p), pt(ri, -w, q), pt(ri, w, q), pt(ri, w, p), -rad[0], 0, -rad[2], BLK)
        for y, ny in ((-w, -1), (w, 1)):
            qdir(g, pt(ri, y, p), pt(ri, y, q), pt(ro, y, q), pt(ro, y, p), 0, ny, 0, BLK)
    for a, sgn in ((ang[0], -1), (ang[-1], 1)):
        tx, tz = math.sin(a) * sgn, -math.cos(a) * sgn
        qdir(g, pt(ri, -w, a), pt(ro, -w, a), pt(ro, w, a), pt(ri, w, a), tx, 0, tz, BLK)
    return g, (wx, wy, cz)


def build_disc_fr():
    g = G(); wx, wy = 1.0, -0.3; y = wy + (HF + 0.011)
    cyl(g, wx, y - 0.009, WR, wx, y + 0.009, WR, 0.060, 12, STL, BLK, BLK)          # Rim_Steel = the disc edge (side wall of this cylinder); faces are Tyre_Black; centre follows the wheel centre height 0.114
    return g, (wx, y, WR)


# ---------------------------------------------------------------- wheels (T-032 C)
RIM_R = 0.145 / 2                                  # rim outer dia 0.145 (r 0.0725); tyre wall (0.228-0.145)/2 = 0.0415
LOCK_R0, LOCK_R1 = 0.052, 0.056                    # lock ring: T-032 same colour as the wheel (Tyre_Black); the geometry stays
LIP_R0, LIP_R1 = 0.062, 0.068                      # steel rim lip, retreated to the inside of the wheel face (width 0.006)
SW_SPLIT = 0.075                                   # sidewall: inner part (r < 0.075) #14161A Wheel_Face, outer part #1B1D22 Tyre_Sidewall
RING_C, RING_W = 0.098, 0.0035                     # white ring centred on r 0.098, width 0.0035
RING_R0, RING_R1 = RING_C - RING_W / 2, RING_C + RING_W / 2
SHOULDER = 0.012                                   # tyre shoulder round r 0.012 (2 segments of 45 deg, as in v3: triangle budget)
SW_R1 = WR - SHOULDER
DISH_FRONT, DISH_REAR = 0.024, 0.060               # rim recess: front 0.024 (my choice), rear 0.06 (T-029 visual width difference)
SPOKE_W, SPOKE_SLOT, SPOKE_H = 0.006, 0.008, 0.007
SPOKE_RIN, SPOKE_ROUT = 0.020, 0.0715              # spokes run from the hub to just inside the rim edge, crossing both steel rings


def wheel_profile(Hh, dish):
    hp = Hh - dish
    pts = [(0.0, hp), (LOCK_R0, hp), (LOCK_R1, hp), (LIP_R0, hp), (LIP_R1, hp), (RIM_R, hp), (SW_SPLIT, Hh), (RING_R0, Hh), (RING_R1, Hh), (SW_R1, Hh)]
    mats = [FCE, BLK, FCE, STL, FCE, FCE, SWL, WHT, SWL]          # face, lock ring (Tyre_Black, T-032), face, lip (the only bright ring), face, rim barrel (slanted wall to r 0.075), outer sidewall, white ring, outer sidewall
    for th in (45, 90):
        t = math.radians(th); pts.append((SW_R1 + SHOULDER * math.sin(t), Hh - SHOULDER + SHOULDER * math.cos(t))); mats.append(BLK)
    pts += [(WR, -Hh), (0.0, -Hh)]
    mats += [BLK, BLK]                                             # tread, inboard face (hidden)
    return pts, mats, hp


def build_wheel(wx, wy, Hh, dish):
    g = G(); sd = 1 if wy > 0 else -1; cz = WR
    pts, mats, hp = wheel_profile(Hh, dish)
    assert len(mats) == len(pts) - 1
    P = lambda r, y, a: (wx + r * math.cos(a), wy + sd * y, cz + r * math.sin(a))
    g.new()
    for k in range(SEG):
        a0, a1 = k * 2 * math.pi / SEG, (k + 1) * 2 * math.pi / SEG; am = 0.5 * (a0 + a1)
        for j in range(len(mats)):
            (r0, y0), (r1, y1) = pts[j], pts[j + 1]
            tr, ty = r1 - r0, y1 - y0; nr, ny = -ty, tr
            qdir(g, P(r0, y0, a0), P(r0, y0, a1), P(r1, y1, a1), P(r1, y1, a0), nr * math.cos(am), ny * sd, nr * math.sin(am), mats[j])
    for gi in range(5):                                                        # 10 spokes = 5 pairs (width 0.006, pair gap 0.008), dark
        th = math.radians(90 + gi * 72)
        er = (math.cos(th), 0.0, math.sin(th)); et = (-math.sin(th), 0.0, math.cos(th))
        for u in (-(SPOKE_W + SPOKE_SLOT) / 2, (SPOKE_W + SPOKE_SLOT) / 2):
            rin, rout = SPOKE_RIN, SPOKE_ROUT
            B = lambda r, t: (wx + er[0] * r + et[0] * t, wy + sd * (hp - 0.001), cz + er[2] * r + et[2] * t)
            T = lambda r: (wx + er[0] * r + et[0] * u, wy + sd * (hp + SPOKE_H), cz + er[2] * r + et[2] * u)
            A_, B_, C_, D_ = B(rin, u - SPOKE_W / 2), B(rin, u + SPOKE_W / 2), B(rout, u + SPOKE_W / 2), B(rout, u - SPOKE_W / 2)
            Ri, Ro = T(rin), T(rout)
            g.new(); ref = centroid([A_, B_, C_, D_, Ri, Ro])
            qout(g, A_, B_, C_, D_, ref, BLK)
            qout(g, A_, D_, Ro, Ri, ref, BLK); qout(g, B_, C_, Ro, Ri, ref, BLK)
            qout(g, A_, B_, Ri, Ri, ref, BLK); qout(g, D_, C_, Ro, Ro, ref, BLK)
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


def box_mesh(name, boxes, mats):
    """closed cutter solids (x0,x1,y0,y1,z0,z1); all faces material 0"""
    bm = bmesh.new()
    for (x0, x1, y0, y1, z0, z1) in boxes:
        v = [bm.verts.new(p) for p in ((x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1))]
        for idx in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (0, 4, 7, 3), (1, 2, 6, 5)):
            f = bm.faces.new([v[i] for i in idx]); f.material_index = 0
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for m in mats: me.materials.append(m)
    return me


def carve(name, g, sd, cutters, mats, coll):
    """exact-boolean the grooves into one closed solid; returns (mesh, cutter boxes in world coords)"""
    ob = make_object('TMP_' + name, g, (0, 0, 0), mats, coll)
    boxes = []
    for gid, x0, x1, z0, z1 in cutters:
        w_at = POD_W                                  # the groove lies in the planar part of the wall (stations 0.45..0.60 are both 0.154)
        ya, yb = sorted((sd * (w_at - GROOVE_D), sd * (w_at + 0.010)))
        boxes.append((x0, x1, ya, yb, z0, z1))
    cm = box_mesh('CUT_' + name, boxes, mats)
    co = bpy.data.objects.new('CUT_' + name, cm); coll.objects.link(co)
    md = ob.modifiers.new('carve', 'BOOLEAN'); md.object = co; md.operation = 'DIFFERENCE'; md.solver = 'EXACT'
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), depsgraph=dg)
    n_in = len(ob.data.polygons)
    bpy.data.objects.remove(ob); bpy.data.objects.remove(co)
    log('carve', name, 'faces', n_in, '->', len(me.polygons), 'verts', len(me.vertices))
    return me, boxes


def append_mesh(bm, me, boxes):
    """append a mesh to a bmesh; faces lying inside a cutter box (the groove walls / bottoms) get the dark Tyre_Black slot"""
    vm = [bm.verts.new(v.co) for v in me.vertices]; groove_faces = 0
    for p in me.polygons:
        f = bm.faces.new([vm[i] for i in p.vertices]); f.material_index = p.material_index; f.smooth = False
        c = p.center
        for (x0, x1, y0, y1, z0, z1) in boxes:
            e = 2e-5
            if x0 - e <= c.x <= x1 + e and y0 - e <= c.y <= y1 + e and z0 - e <= c.z <= z1 + e:
                f.material_index = BLK; groove_faces += 1; break
    return groove_faces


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
    """outboard-facing area projected on the wheel plane, per material (NOMINAL: occlusion by the spokes is not subtracted here; verify_car_v5.py rasterises the visible share)"""
    bm = bmesh.new(); bm.from_mesh(ob.data); bm.normal_update()
    out = {}
    for f in bm.faces:
        ny = f.normal.y * sd
        if ny > 0.5:
            nm = MATS[f.material_index][0]
            out[nm] = out.get(nm, 0.0) + f.calc_area() * ny
    bm.free()
    return out


def to_unity(p): return [round(-p[1], 6), round(p[2], 6), round(p[0], 6)]


# ---------------------------------------------------------------- export helpers (same as v3)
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
def main():
    OUT_CAR.mkdir(parents=True, exist_ok=True); OUT_SHOT.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene; coll = bpy.data.collections.new('Q18_CAR'); scene.collection.children.link(coll)
    mats = make_materials()
    handoff = json.load(open(HANDOFF, encoding='utf-8'))
    objs = {}

    body_g, panels = build_body()
    objs['BODY'] = make_object('BODY', body_g, (0, 0, 0), mats, coll)
    bm = bmesh.new(); bm.from_mesh(objs['BODY'].data)
    groove_info = []
    for pname, pg, sd, cutters in panels:
        me, boxes = carve(pname, pg, sd, cutters, mats, coll)
        nf = append_mesh(bm, me, boxes); bpy.data.meshes.remove(me)
        groove_info.append(dict(panel=pname, side=sd, grooves=len(cutters), groove_faces=nf))
    bm.to_mesh(objs['BODY'].data); bm.free(); objs['BODY'].data.update()
    for nm, fn in (('RW_FLAP', build_rw_flap), ('FW_FLAP', build_fw_flap), ('DIFF_FLAP', build_diff_flap), ('SPINE', build_spine), ('TAIL_BAR', build_tail_bar)):
        g, pv = fn(); objs[nm] = make_object(nm, g, pv, mats, coll)
    for nm, sd in (('POD_LOUVER_L', 1), ('POD_LOUVER_R', -1)):
        g, pv = build_louver(sd); objs[nm] = make_object(nm, g, pv, mats, coll)
    for nm, sd in (('FENDER_FL', 1), ('FENDER_FR', -1)):
        g, pv = build_fender(sd); objs[nm] = make_object(nm, g, pv, mats, coll)
    g, pv = build_disc_fr(); objs['DISC_FR'] = make_object('DISC_FR', g, pv, mats, coll)
    for nm, wx, wy, Hh, dish in (('WHEEL_RL', 0.0, 0.3, HR, DISH_REAR), ('WHEEL_RR', 0.0, -0.3, HR, DISH_REAR), ('WHEEL_FL', 1.0, 0.3, HF, DISH_FRONT), ('WHEEL_FR', 1.0, -0.3, HF, DISH_FRONT)):
        g, pv = build_wheel(wx, wy, Hh, dish); objs[nm] = make_object(nm, g, pv, mats, coll)

    PART10 = ['RW_FLAP', 'FW_FLAP', 'FENDER_FL', 'FENDER_FR', 'POD_LOUVER_L', 'POD_LOUVER_R', 'DIFF_FLAP', 'SPINE', 'DISC_FR', 'TAIL_BAR']
    ORDER = PART10 + ['BODY', 'WHEEL_RL', 'WHEEL_RR', 'WHEEL_FL', 'WHEEL_FR']
    for nm in ORDER: assert nm in objs and objs[nm].name == nm, nm
    assert sorted(o.name for o in coll.objects) == sorted(ORDER), [o.name for o in coll.objects]

    stats = {nm: mesh_stats(objs[nm]) for nm in ORDER}
    tot_tris = sum(s['triangles'] for s in stats.values())
    allmin = [min(s['bbox_min'][i] for s in stats.values()) for i in range(3)]
    allmax = [max(s['bbox_max'][i] for s in stats.values()) for i in range(3)]
    size = [round(allmax[i] - allmin[i], 6) for i in range(3)]
    log('triangles_total', tot_tris, 'budget', TRI_BUDGET, 'bbox_min', allmin, 'bbox_max', allmax, 'size(x,y,z)', size)
    for nm in ORDER:
        s = stats[nm]; log(nm, 'tris', s['triangles'], 'closed', s['closed'], 'bnd', s['boundary_edges'], 'nonman', s['nonmanifold_edges'], 'isl', s['islands'], 'zmax', s['bbox_max'][2])
    top_part = max(ORDER, key=lambda n: stats[n]['bbox_max'][2])
    log('highest part', top_part, stats[top_part]['bbox_max'][2], 'grooves', groove_info)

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

    v, otris, oobjs = read_obj(assembled)
    cv = [obj_to_car(p) for p in v]
    rb_min = [min(p[i] for p in cv) for i in range(3)]; rb_max = [max(p[i] for p in cv) for i in range(3)]
    rb_size = [round(rb_max[i] - rb_min[i], 6) for i in range(3)]
    diff_lw = [round(rb_size[0] - C_LEN, 6), round(rb_size[1] - C_WID, 6)]
    log('OBJ readback size(L,W,H)', rb_size, 'diff L/W vs contract', diff_lw, 'height', rb_size[2], 'vs', H_CAR, '+-', H_TOL, 'tris', otris, 'objects', oobjs)
    part_local = {}
    for nm in ORDER:
        pv_, pt_, _ = read_obj(OUT_CAR / part_files[nm])
        pc = [obj_to_car(p) for p in pv_]
        part_local[nm] = dict(local_bbox_min=[round(min(p[i] for p in pc), 6) for i in range(3)], local_bbox_max=[round(max(p[i] for p in pc), 6) for i in range(3)], triangles=pt_, file=part_files[nm])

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
    # pivot changes against the previous (T-030 v3) report
    pchg = {}
    try:
        v3 = json.loads(REPORT_PREV.read_text(encoding='utf-8'))['parts']
        for nm in ORDER:
            old = v3[nm]['pivot_carlocal']; new = [round(x, 6) for x in objs[nm].location]
            pchg[nm] = dict(old_v4=old, new_v5=new, diff=[round(new[i] - old[i], 6) for i in range(3)])
    except Exception as e:
        log('v3 report not readable', e)

    wfa = wheel_face_areas(objs['WHEEL_FL'], 1); disk = math.pi * WR * WR
    wfa_r = {k: round(a / disk, 5) for k, a in wfa.items()}
    bright = wfa.get('Rim_Steel', 0)        # T-032: the rim lip is the only steel ring; the white ring is reported separately
    shape = dict(
        floor_half_width=FLOOR_HW, floor_width=2 * FLOOR_HW, floor_window_half_width=WIN_HW, floor_bottom_z=FLOOR_ZB,
        tyre_inner_face_y=dict(rear=round(0.3 - HR, 4), front=round(0.3 - HF, 4)), floor_gap_to_tyre=dict(rear=round(0.3 - HR - FLOOR_HW, 4), front=round(0.3 - HF - FLOOR_HW, 4)),
        pod_max_half_width=POD_W, pod_tail_half_width=POD[-1][1], pod_planar_wall_x=[0.45, 0.60], pod_tops=[[r[0], r[2]] for r in POD], pod_half_widths=[[r[0], r[1]] for r in POD],
        grooves=dict(count=2 * len(GROOVES), depth=GROOVE_D, width=GROOVE_W, per_pod=[dict(id=g_[0], x=[g_[1], g_[2]], z=[g_[3], g_[4]]) for g_ in GROOVES], panels=groove_info),
        heights=dict(airbox_top=H_AIRBOX, cockpit_coaming_top=H_COAMING, cockpit_deck=H_DECK, engine_cover_top=H_COVER, engine_cover_top_x=0.12, tail_top=H_TAIL, ridge=dict(x=[RIDGE_X1, RIDGE_X0], length=RIDGE_LEN, height=RIDGE_H, thickness=RIDGE_T, top_start=H_AIRBOX - 0.001, top_end=RIDGE_Z_END), shark_fin=None,
                     core_top_profile=[[r[0], r[5]] for r in CORE]),
        intake=dict(front_face_lean_deg=30, face_base_x=AIR_X0, face_base_z=AIR_ZB, face_top_x=round(air_x(H_AIRBOX), 4), lip=[LIP_W, LIP_X, LIP_Z]),
        front_wing=dict(span=2 * FW_HALF, le_x=X_MAX, chord_centre=FW_C0, chord_tip=FW_C1, te_x_tip=round(X_MAX - FW_C1, 4), front_tyre_front_x=round(1.0 + WR, 4),
                        clearance_to_front_tyre_m=round((X_MAX - FW_C1) - (1.0 + WR), 4), elements=[dict(rear_fraction=e[0], z_bottom=e[1], z_top=e[2]) for e in FW_EL], overlap=FW_OV,
                        endplate_height_le_te=[FW_EP_H_LE, FW_EP_H_TE], endplate_z0=FW_EP_Z0, endplate_thickness=FW_EP_T),
        rear_wing=dict(span=2 * RW_HALF, chord=RW_CHORD, slot_plan_gap=round(RW_MAIN_TE - RW_FLAP_LE, 4), main_z=list(RW_MAIN_Z), flap_z=list(RW_FLAP_Z), vertical_gap=round(RW_FLAP_Z[0] - RW_MAIN_Z[1], 4),
                       endplate_height_at_te=round(RW_EP_TOP - RW_EP_BOT, 4), endplate_top=RW_EP_TOP, main_x=[RW_MAIN_TE, RW_MAIN_LE], flap_x=[RW_TE, RW_FLAP_LE], pylons=2, pylon_width=0.012),
        diffuser=dict(vanes_y=list(VANE_Y), vane_material='Front_Scarlet', ramp_start_x=DIFF_X0, ramp_rise=DIFF_RISE),
        tail_lamp=dict(width=TAIL_LAMP_W, centre_z=TAIL_LAMP_Z),
        fender=dict(arc_deg=FENDER_A1 - FENDER_A0, r_inner=FENDER_RI, thickness=FENDER_T, width=2 * (HF + 0.002), gap_to_tyre_top=round(FENDER_RI - WR, 4), pivot='front wheel centre (1.0, +-0.3, 0.114)'),
        wheel=dict(diameter=2 * WR, front_width=TYRE_WF, rear_width=TYRE_WR, rim_outer_dia=2 * RIM_R, tyre_radial=round(WR - RIM_R, 4), shoulder_round=SHOULDER,
                   lip_r=[LIP_R0, LIP_R1], lock_ring_r=[LOCK_R0, LOCK_R1], sidewall_split_r=SW_SPLIT, white_ring_centre_r=RING_C, white_ring_width=RING_W, white_ring_r=[round(RING_R0, 5), round(RING_R1, 5)],
                   spokes=10, spoke_w=SPOKE_W, slot=SPOKE_SLOT, dish_front=DISH_FRONT, dish_rear=DISH_REAR, segments=SEG,
                   face_area_share_vs_full_disc_nominal=wfa_r, bright_share_nominal_no_occlusion=round(bright / disk, 5)))
    log('front wing TE', shape['front_wing']['te_x_tip'], 'tyre front', shape['front_wing']['front_tyre_front_x'], 'clearance', shape['front_wing']['clearance_to_front_tyre_m'])
    log('wheel face area shares (nominal, of full disc pi*0.114^2)', wfa_r, 'bright (lip+lock)', round(bright / disk, 5))

    report = dict(
        task='T-032', blender=bpy.app.version_string, frame='car-local: X forward (rear axle 0, front axle 1), Y left, Z up, ground z=0; OBJ axes: forward_axis=X up_axis=Y',
        unity_mapping='Unity = (-y_car, z_car, x_car)  (CoordValidation.SrcToUnity); OBJ x=+left, Unity importer negates x',
        contract=dict(length=C_LEN, width=C_WID, height=H_CAR, height_tol=H_TOL, wheel_diameter=2 * WR, wheel_top_tol=0.003, tyre_width_front=TYRE_WF, tyre_width_rear=TYRE_WR, rim_outer_dia=2 * RIM_R,
                      track=TRACK, wheelbase=WB, wheel_center_height=WR, triangle_budget=TRI_BUDGET),
        measured=dict(source='re-parsed assembled OBJ ' + assembled.name, bbox_min=[round(x, 6) for x in rb_min], bbox_max=[round(x, 6) for x in rb_max], size_length_width_height=rb_size,
                      diff_length_width_vs_contract=diff_lw, diff_height_vs_contract=round(rb_size[2] - H_CAR, 6), triangles_in_obj=otris, triangles_blender=tot_tris, objects_in_obj=oobjs,
                      highest_part=top_part, highest_z=stats[top_part]['bbox_max'][2], wheel_top_z=2 * WR),
        shape=shape,
        materials=[dict(slot=i, name=n, hex='#' + h) for i, (n, h) in enumerate(MATS)],
        files=dict(assembled=assembled.name, smooth_normals=sm.name, mtl=STEM + '.mtl', parts=part_files),
        parts={nm: dict(stats[nm], **part_local[nm], pivot_carlocal=[round(x, 6) for x in objs[nm].location], pivot_unity=to_unity(objs[nm].location)) for nm in ORDER},
        pivot_table=ptable, pivot_changes_vs_v4=pchg)
    if DO_RENDER:
        report['renders'] = render_all(objs, ORDER)
    (OUT_CAR / 'geometry_report_v5.json').write_text(json.dumps(report, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    log('report written', OUT_CAR / 'geometry_report_v5.json')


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


def unity_to_car(u): return (u[2], -u[0], u[1])


def car_to_unity(c): return (-c[1], c[2], c[0])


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
    """1920x1080: two 960x1080 cells side by side, each image scaled to the cell width and centred vertically; left = new 3/4, right = baseline_v1.png"""
    import numpy as np
    A = bpy.data.images.load(str(new_png)); B = bpy.data.images.load(str(base_png))
    aw, ah = A.size; bw, bh = B.size
    na = (960, int(round(ah * 960 / aw))); nb = (960, int(round(bh * 960 / bw)))
    A.scale(*na); B.scale(*nb)
    W, Hh = 1920, 1080
    canvas = np.zeros((Hh, W, 4), dtype=np.float32); canvas[:, :, 0], canvas[:, :, 1], canvas[:, :, 2], canvas[:, :, 3] = 58 / 255, 63 / 255, 74 / 255, 1.0
    a = np.empty(na[0] * na[1] * 4, dtype=np.float32); A.pixels.foreach_get(a); a = a.reshape(na[1], na[0], 4)
    b = np.empty(nb[0] * nb[1] * 4, dtype=np.float32); B.pixels.foreach_get(b); b = b.reshape(nb[1], nb[0], 4)
    ya, yb = (Hh - na[1]) // 2, (Hh - nb[1]) // 2
    canvas[ya:ya + na[1], 0:960, :] = a
    canvas[yb:yb + nb[1], 960:1920, :] = b
    canvas[:, 959:961, :3] = 0.0
    C = bpy.data.images.new('cmp', W, Hh, alpha=True); C.colorspace_settings.name = 'sRGB'
    C.pixels.foreach_set(canvas.reshape(-1)); C.filepath_raw = str(out_png); C.file_format = 'PNG'; C.save()
    for im in (A, B, C): bpy.data.images.remove(im)


def fit_camera(scene, cam, pos, centre, pts, want=MARGIN + 0.005):
    """camera at `pos` (fixed), look-at point and vertical fov adjusted until the silhouette of every vertex is centred and each of the 4 margins >= `want` of the frame"""
    from bpy_extras.object_utils import world_to_camera_view
    pos = Vector(pos); target = Vector(centre); fov = 40.0
    P = [Vector(p) for p in pts]

    def proj(target, fov):
        cam.location = pos; cam.rotation_euler = (target - pos).to_track_quat('-Z', 'Y').to_euler(); cam.data.angle = math.radians(fov)
        bpy.context.view_layer.update()
        xs, ys = [], []
        for p in P:
            c = world_to_camera_view(scene, cam, p); xs.append(c.x); ys.append(c.y)
        return min(xs), max(xs), min(ys), max(ys)
    for _ in range(14):
        x0, x1, y0, y1 = proj(target, fov)
        depth = (target - pos).length; half_h = depth * math.tan(math.radians(fov) / 2); half_w = half_h * 16 / 9
        m = cam.matrix_world.to_3x3(); right, up = m @ Vector((1, 0, 0)), m @ Vector((0, 1, 0))
        target = target + right * ((x0 + x1) / 2 - 0.5) * 2 * half_w + up * ((y0 + y1) / 2 - 0.5) * 2 * half_h
        ex, ey = x1 - x0, y1 - y0
        r = max(ex, ey) / (1 - 2 * want)
        fov = 2 * math.degrees(math.atan(math.tan(math.radians(fov) / 2) * r ** 0.9))
    x0, x1, y0, y1 = proj(target, fov)
    return target, fov, dict(left=round(x0, 4), right=round(1 - x1, 4), bottom=round(y0, 4), top=round(1 - y1, 4))


def render_all(objs, ORDER):
    scene = bpy.context.scene; info = setup_render(scene)
    cxm = 0.5 * (X_MAX + X_MIN)
    pts = [tuple(o.location + v.co) for o in objs.values() for v in o.data.vertices]
    pos_car = Vector(unity_to_car(CAM_POS_UNITY))
    cam34 = mk_cam('CAM34', pos_car, look_dir=(0, 0, -1), fov_deg=40)
    tgt, fov, margins = fit_camera(scene, cam34, pos_car, (cxm, 0.0, 0.15), pts)
    fwd = (tgt - pos_car).normalized(); fu = car_to_unity(fwd)
    pitch = math.degrees(math.asin(-fu[1])); yaw = math.degrees(math.atan2(fu[0], fu[2])) % 360
    log('camera34 target(car)', [round(x, 4) for x in tgt], 'fov', round(fov, 3), 'unity euler', (round(pitch, 3), round(yaw, 3), 0), 'margins', margins)
    camS = mk_cam('CAM_SIDE', (cxm, 3.0, 0.17), rot_euler=(math.pi / 2, 0, math.pi), ortho=2.4)
    camT = mk_cam('CAM_TOP', (cxm, 0, 3.0), rot_euler=(0, 0, math.radians(-90)), ortho=2.4 * 16 / 9)
    out = dict(info)
    render_png(scene, cam34, OUT_SHOT / 'T032_iso34.png'); render_png(scene, camS, OUT_SHOT / 'T032_side_ortho.png'); render_png(scene, camT, OUT_SHOT / 'T032_top_ortho.png')
    compose_compare(OUT_SHOT / 'T032_iso34.png', BASELINE, OUT_SHOT / 'T032_compare_baseline.png')
    DBG.mkdir(exist_ok=True)
    dbg = {'rear34': mk_cam('D1', (-1.8, -0.8, 0.5), look_dir=(0.908, 0.330, -0.259), fov_deg=40),
           'front': mk_cam('D2', (3.2, 0, 0.25), look_dir=(-1, 0, -0.03), fov_deg=26),
           'rear': mk_cam('D3', (-3.0, 0, 0.30), look_dir=(1, 0, -0.07), fov_deg=26),
           'rearlow': mk_cam('D3b', (-1.2, 0.0, 0.10), look_dir=(1, 0, 0.02), fov_deg=34),
           'closefront34': mk_cam('D4', (1.9, 0.9, 0.40), look_dir=(-0.75, -0.55, -0.22), fov_deg=40),
           'closerear34': mk_cam('D5', (-0.9, 0.8, 0.45), look_dir=(0.65, -0.55, -0.3), fov_deg=40),
           'pod': mk_cam('D6', (0.52, 0.8, 0.11), look_dir=(0, -1, 0), fov_deg=14),
           'wheelF': mk_cam('D7', (1.0, 1.0, 0.115), look_dir=(0, -1, 0), fov_deg=13),
           'wheelR': mk_cam('D8', (0.0, 1.0, 0.115), look_dir=(0, -1, 0), fov_deg=13),
           'wheelF34': mk_cam('D8b', (1.35, 0.75, 0.24), look_dir=(-0.35, -0.45, -0.12), fov_deg=14),
           'intake': mk_cam('D9', (0.9, 0.55, 0.40), look_dir=(-0.8, -0.5, -0.25), fov_deg=22)}
    for k, cam in dbg.items(): render_png(scene, cam, DBG / (k + '.png'))
    sil = {}
    tmp = DBG / 'sil.png'
    for key, cam, ortho_w in (('side', camS, 2.4), ('top', camT, 2.4 * 16 / 9)):
        render_png(scene, cam, tmp, transparent=True)
        x0, x1, y0, y1, w, h = sil_bbox(tmp); ppm = w / ortho_w
        sil[key] = dict(px_bbox=[x0, x1, y0, y1], px_per_m=round(ppm, 3), width_m=round((x1 - x0 + 1) / ppm, 4), height_m=round((y1 - y0 + 1) / ppm, 4))
    if tmp.exists(): tmp.unlink()
    out['silhouette_check'] = sil
    out['camera34'] = dict(unity_position=list(CAM_POS_UNITY), unity_euler=[round(pitch, 4), round(yaw, 4), 0.0], fov_vertical=round(fov, 4), look_at_car_local=[round(x, 5) for x in tgt],
                           car_local_position=[round(x, 4) for x in pos_car], margins_fraction_of_frame=margins, margin_required=MARGIN)
    out['ortho'] = dict(side_scale_m=2.4, top_scale_m=round(2.4 * 16 / 9, 4), side_view='from car left (+Y looking -Y), nose to image left', top_view='from above, nose to image top')
    log('renders', json.dumps(out))
    return out


main()
