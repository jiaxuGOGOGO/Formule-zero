"""T-028  Q18 car model v1  --  Blender headless build.

Run (repo root):
    D:/blender/blender.exe -b --factory-startup --python tools/blender/build_car_v1.py -- [--no-render]

Shape source of truth: html/src/car3d.js  (bodywork(), ARC_PARTS, fwDims(), rwDims(), wheelSolid(), lampGeom()).
Dimension contract: html/handoff.json car_body.geometry_truth + docs/style/concept/README.md
    length 1.627 (incl. wings)  width 0.750 (incl. wheel outer face)  height 0.360 (wheel top)
Frame: car-local  X forward (rear axle x=0, front axle x=1), Y left, Z up, ground z=0.
The Blender scene uses exactly this frame.  OBJ export: forward_axis=X, up_axis=Y  ->  OBJ (x=left, y=up, z=forward),
which Unity (negates x on OBJ import) turns into  Unity = (-y_car, z_car, x_car)  == CoordValidation.SrcToUnity.

Deliberate deviations from car3d.js (each one is reported in docs/receipts/T-028.md):
  * Z is remapped (ZMAP below): code height 0.67 -> 0.350, so nothing but the wheels reaches 0.36.  X/Y untouched.
  * X trimmed to the contract length: front-wing centre leading edge 1.36 -> 1.352, rear endplate/diffuser/lamp/flap
    trailing edge -> -0.275.
  * wheel lock-nut / ribs omitted (they stick out of the 0.75 width), SPINE / FENDER / DIFF_FLAP redesigned (code placeholders
    are hidden inside other solids or have no visible motion).
"""
import bpy, bmesh, math, json, sys, os, re, hashlib
from pathlib import Path
from mathutils import Vector

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
DO_RENDER = '--no-render' not in ARGS

ROOT = Path(__file__).resolve().parents[2]
OUT_CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
OUT_SHOT = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
HANDOFF = ROOT / 'html/handoff.json'
CAMJSON = ROOT / 'docs/style/camera.json'
STEM = 'q18_car_v1'

# ---------------------------------------------------------------- contract
C_LEN, C_WID, C_HEI = 1.627, 0.750, 0.360
X_MAX, X_MIN = 1.352, -0.275           # CORE table nose tip / rear crash structure
WR, TYRE_W, TRACK, WB = 0.18, 0.15, 0.6, 1.0
H = TYRE_W / 2
SEG = 20

# material slots (names fixed by contract) and colours (docs/style/art-spec-v1.md)
HEX, DARK, BLK, STL = 0, 1, 2, 3
MATS = [('Body_MossGreen', 'D7262E'), ('Front_Scarlet', '7A0A0F'), ('Tyre_Black', '1D1D1E'), ('Rim_Steel', '959799')]

# z remap (code z -> model z); piecewise linear, monotone, wheels not affected
Z_KNEE, Z_K1 = 0.31, 0.75
Z_CODE_TOP, Z_MODEL_TOP = 0.67, 0.350
Z_K2 = (Z_MODEL_TOP - Z_K1 * Z_KNEE) / (Z_CODE_TOP - Z_KNEE)


def zmap(z):
    return Z_K1 * z if z <= Z_KNEE else Z_K1 * Z_KNEE + (z - Z_KNEE) * Z_K2


def clamp(v, a, b): return max(a, min(b, v))
def lerp(a, b, k): return a + (b - a) * k
def log(*a): print('T028|', *a, flush=True)


# ---------------------------------------------------------------- port of car3d.js quad helpers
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


def tube(g, ax, ay, az, bx, by, bz, r, m):
    cyl(g, ax, ay, az, bx, by, bz, r * math.sqrt(2), 4, m, m, m, math.pi / 4)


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
    """GB.box of render3d.js (five faces) + a bottom face so the shell is closed."""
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


def prism_ring(g, x0, x1, halfW, z0, z1, r, m, segs, px=None, pz=None):
    n = segs or 5; e = 0.55
    for sd in (1, -1):
        q = [x1, 0, z1]
        for k in range(1, n + 1):
            ph = k / n * math.pi / 2; c = math.cos(ph) ** e; s = math.sin(ph) ** e
            p = [x0 + (x1 - x0) * c, sd * halfW * s, z0 + (z1 - z0) * c]
            tube(g, q[0], q[1], q[2], p[0], p[1], p[2], r, m); q = p
        tube(g, q[0], q[1], q[2], q[0] - 0.012, q[1], q[2] - 0.04, r, m)
    if px is not None: tube(g, px, 0, pz, x1 - r, 0, z1, r * 1.15, m)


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


# ---------------------------------------------------------------- shape tables (car3d.js, BASE_L defaults)
L = dict(wingW=0.72, wingChord=0.2, wingZ=0.54, fwW=0.72, fwChord=0.14, tyreW=0.15, intake=0, exhaust=0.035, pod=0, disc=0.095, ers=0)
CORE = [[1.352, 0.018, 0.011, 0.106, 0.114, 0.124], [1.30, 0.030, 0.020, 0.100, 0.117, 0.140], [1.18, 0.042, 0.028, 0.100, 0.130, 0.163],
        [1.00, 0.058, 0.040, 0.105, 0.150, 0.195], [0.80, 0.085, 0.060, 0.075, 0.160, 0.270], [0.62, 0.120, 0.085, 0.055, 0.170, 0.305],
        [0.56, 0.125, 0.090, 0.055, 0.170, 0.310], [0.30, 0.130, 0.095, 0.055, 0.170, 0.315], [0.10, 0.110, 0.070, 0.055, 0.170, 0.290],
        [-0.06, 0.070, 0.045, 0.080, 0.160, 0.240], [-0.20, 0.040, 0.030, 0.120, 0.175, 0.240], [-0.275, 0.030, 0.024, 0.160, 0.200, 0.258]]
FLOOR = [[0.92, 0.05], [0.80, 0.075], [0.74, 0.26], [0.66, 0.36], [0.20, 0.36], [0.15, 0.20], [-0.02, 0.195]]


def core_sec(r):
    x, w, wt, zc = r[0], r[1], r[2], r[5] + 0.006
    wb, ws = w * 0.8, wt * 0.5
    return [(x, -wb, r[3]), (x, wb, r[3]), (x, w, r[4]), (x, wt, r[5]), (x, ws, zc), (x, -ws, zc), (x, -wt, r[5]), (x, -w, r[4])]


def pod_stations(p=0):
    return [[0.62 + 0.04 * p, 0.275 + 0.07 * p, 0.13, 0.25 + 0.04 * p], [0.54, 0.31 + 0.075 * p, 0.12, 0.265 + 0.05 * p], [0.40, 0.305 + 0.08 * p, 0.11, 0.255 + 0.05 * p],
            [0.25, 0.215 + 0.06 * p, 0.09, 0.215 + 0.03 * p], [0.09, 0.14, 0.08, 0.17], [-0.05, 0.085, 0.08, 0.13]]


def pod_sec(r, sd):
    x, yo, zb, zt, yi = r[0], r[1], r[2], r[3], 0.04
    u = min(0.06, (yo - yi) * 0.3); zm = zb + 0.45 * (zt - zb)
    return [(x, sd * yi, zb), (x, sd * (yo - u), zb), (x, sd * yo, zm), (x, sd * (yo - 0.012), zt - 0.025), (x, sd * max(yi + 0.01, yo - 0.06), zt), (x, sd * yi, zt + 0.005)]


def fw_dims():
    ct = 0.06 + 0.5 * L['fwChord']; half = max(0.2, L['fwW'] / 2); xTE = 1.19; xTipLE = xTE + 0.8 * ct
    xC = X_MAX                       # code: 1.36 ; trimmed so the bbox length is the contract length
    return dict(ct=ct, half=half, xTE=xTE, xTipLE=xTipLE, xC=xC, xh=xTE + 0.36 * ct, zh=0.09, ci=0.61 * ct, co=0.36 * ct, yIn=0.05, yOut=half - 0.012,
                le=lambda t: xC - (xC - xTipLE) * (t ** 1.6))


def rw_dims():
    c = L['wingChord']; W = L['wingW']; z0 = L['wingZ']; xLE = -0.18 + c / 2; cm = 0.5 * c; xm = xLE - cm
    hx = xm + 0.012; hz = z0 + 0.016
    cf = hx - X_MIN                  # code: 0.6*c = 0.12 ; shortened so the flap trailing edge stops at X_MIN
    return dict(c=c, W=W, z0=z0, xLE=xLE, cm=cm, xm=xm, cf=cf, cf_code=0.6 * c, hx=hx, hz=hz)


FWD, RWD = fw_dims(), rw_dims()
ZTA = 0.455                           # airbox top (intake = 0)


def ridge(x):
    """airbox ridge height (code z) from the SP table, linear between stations"""
    st = [(0.30, ZTA - 0.01), (0.20, ZTA), (0.04, 0.36), (-0.13, 0.25)]
    if x >= st[0][0]: return st[0][1]
    for (xa, za), (xb, zb) in zip(st, st[1:]):
        if xb <= x <= xa: return lerp(zb, za, (x - xb) / (xa - xb))
    return st[-1][1]


# ---------------------------------------------------------------- parts (all coordinates are CODE-scale car-local, world position)
def build_body():
    g = G(); R = RWD; F = FWD
    # 1 floor + tea tray + diffuser ramp
    DF = [[-0.15, 0.198, 0.07, 0.10], [X_MIN, 0.2, 0.125, 0.15]]
    fl = [(r[0], r[1], 0.035, 0.06) for r in FLOOR] + [tuple(r) for r in DF]
    loft(g, [[(r[0], -r[1], r[2]), (r[0], r[1], r[2]), (r[0], r[1], r[3]), (r[0], -r[1], r[3])] for r in fl], BLK, BLK, BLK)

    # 2 monocoque
    def colcore(j, s):
        if j == 0: return BLK
        if s == 10: return BLK
        if j == 1 or j == 7: return DARK
        if s == 6 and 3 <= j <= 5: return BLK
        return HEX
    loft(g, [core_sec(r) for r in CORE], colcore, HEX, BLK)

    # 5 sidepods (louver slats are a separate part)
    for sd in (1, -1):
        loft(g, [pod_sec(r, sd) for r in pod_stations()], lambda j, s: BLK if j == 0 else (DARK if j == 1 else HEX), BLK, DARK)

    # 7 airbox + engine cover, headrest
    SP = [[0.30, 0.042, 0.34, ZTA - 0.01], [0.20, 0.048, 0.30, ZTA], [0.04, 0.034, 0.28, 0.36], [-0.13, 0.018, 0.20, 0.25]]
    loft(g, [[(r[0], -r[1], r[2]), (r[0], r[1], r[2]), (r[0], r[1], r[3] - 0.03), (r[0], r[1] * 0.5, r[3]), (r[0], -r[1] * 0.5, r[3]), (r[0], -r[1], r[3] - 0.03)] for r in SP],
         lambda j, s: BLK if j == 0 else HEX, BLK, HEX)
    box5(g, 0.30, 0, 0.3425, 0.06, 0.17, 0.085, 0, HEX, BLK)
    # shark fin
    zf = max(0.27, min(0.37, L['wingZ'] - 0.045))
    finP = lambda y: [(0.17, y, ZTA - 0.012), (-0.085, y, zf), (-0.115, y, zf - 0.035), (-0.115, y, 0.23), (0.17, y, 0.30)]
    loft(g, [finP(-0.006), finP(0.006)], lambda j, s: HEX, HEX, HEX)

    # 9 rear wing main plane + endplates
    th = 0.016; zL = R['z0'] - 0.008; zT = R['z0'] + 0.006; hw = R['W'] / 2
    hex8(g, [(R['xLE'], -hw, zL - th / 2), (R['xLE'], hw, zL - th / 2), (R['xm'], hw, zT - th / 2), (R['xm'], -hw, zT - th / 2),
             (R['xLE'], -hw, zL + th / 2), (R['xLE'], hw, zL + th / 2), (R['xm'], hw, zT + th / 2), (R['xm'], -hw, zT + th / 2)], DARK, HEX)
    epX1 = R['xLE'] + 0.02; epX0 = max(R['xLE'] - 1.12 * R['c'] - 0.012, X_MIN); epZ0 = R['z0'] - 0.11; epZ1 = R['z0'] + 0.03 + 0.5 * R['c']
    for sd in (1, -1):
        wedge(g, (epX0 + epX1) / 2, sd * hw, (epZ0 + epZ1) / 2, epX1 - epX0, 0.014, epZ1 - epZ0, 1, 0.35, 0, DARK, HEX)
    # swan-neck pylons + beam wing
    er = clamp(L['exhaust'], 0.02, 0.08); ezc = 0.275 + er
    py = clamp(max(0.05, er + 0.016), 0.03, max(0.03, hw - 0.03))
    for sd in (1, -1):
        y = sd * py
        pts = [(-0.05, 0.215), (R['xLE'] + 0.05, R['z0'] + 0.03), (R['xLE'] - 0.01, R['z0'] + 0.045), (R['xLE'] - 0.35 * R['cm'], R['z0'] + 0.006)]
        for k in range(3): tube(g, pts[k][0], y, pts[k][1], pts[k + 1][0], y, pts[k + 1][1], 0.009, BLK)
    bz = clamp(R['z0'] - 0.17, 0.2, 0.31); bIn = er + 0.006 if (bz > 0.255 and bz < ezc + er + 0.01) else 0.02; bOut = min(0.21, hw - 0.012)
    for sd in (1, -1):
        hex8(g, [(-0.20, sd * bIn, bz - 0.012), (-0.20, sd * bOut, bz - 0.012), (-0.27, sd * bOut, bz + 0.006), (-0.27, sd * bIn, bz + 0.006),
                 (-0.20, sd * bIn, bz), (-0.20, sd * bOut, bz), (-0.27, sd * bOut, bz + 0.018), (-0.27, sd * bIn, bz + 0.018)], BLK, BLK)
    # 11 exhaust
    cyl(g, -0.15, 0, ezc, X_MIN, 0, ezc, er, 8, STL, STL, BLK, math.pi / 8)

    # 3 front wing main planes + endplates (flap is a separate part)
    def slab(ts, f0, f1, z0, z1, thk, mtop):
        for sd in (1, -1):
            for k in range(len(ts) - 1):
                ta, tb = ts[k], ts[k + 1]
                ya, yb = sd * ta * (F['half'] - 0.006), sd * tb * (F['half'] - 0.006); la, lb = F['le'](ta), F['le'](tb)
                xa0, xa1, xb0, xb1 = lerp(la, F['xh'], f0), lerp(la, F['xh'], f1), lerp(lb, F['xh'], f0), lerp(lb, F['xh'], f1)
                hex8(g, [(xa0, ya, z0 - thk / 2), (xb0, yb, z0 - thk / 2), (xb1, yb, z1 - thk / 2), (xa1, ya, z1 - thk / 2),
                         (xa0, ya, z0 + thk / 2), (xb0, yb, z0 + thk / 2), (xb1, yb, z1 + thk / 2), (xa1, ya, z1 + thk / 2)], DARK, DARK)
    slab([0, 0.35, 0.7, 1], 0, 0.58, 0.05, 0.062, 0.012, HEX)
    slab([0.12, 0.35, 0.7, 1], 0.48, 1.0, 0.068, 0.084, 0.01, HEX)
    for sd in (1, -1):
        xr = F['xTE'] - 0.012; xf = F['xTipLE'] + 0.016; xm = lerp(xr, xf, 0.5); y = sd * F['half']
        wedge(g, (xr + xm) / 2, y, 0.0975, xm - xr + 0.004, 0.012, 0.125, 1, 0, 0, DARK, DARK)
        wedge(g, (xm + xf) / 2, y - sd * 0.011, 0.0975, xf - xm + 0.006, 0.012, 0.125, 1, 0.55, -sd * 0.34, DARK, DARK)

    # 4 bargeboards, 6 cockpit rim, helmet, halo
    for sd in (1, -1):
        box5(g, 0.74, sd * 0.245, 0.15, 0.12, 0.012, 0.18, sd * 0.28, HEX)
        box5(g, 0.765, sd * 0.305, 0.115, 0.075, 0.01, 0.11, sd * 0.28, DARK)
        wedge(g, 0.40, sd * 0.098, 0.295, 0.26, 0.028, 0.10, 1, 0.3, 0, HEX)
    ball(g, 0.405, 0, 0.335, 0.046, [-30, 4, 36, 66, 90], 8,
         lambda s, k: BLK if (s == 1 and k in (0, 7)) else (DARK if (s >= 2 and k in (0, 4)) else HEX))
    prism_ring(g, 0.29, 0.555, 0.105, 0.372, 0.405, 0.012, BLK, 5, 0.59, 0.30)

    # 8 suspension: upper/lower wishbone (two legs each) + push/pull rod per wheel
    yo = 0.3 - L['tyreW'] / 2 + 0.004; Rr = 0.0105
    for sd in (1, -1):
        for (ax, ay, az, bx, by, bz, rr) in [
            (1.0, sd * yo, 0.245, 1.05, sd * 0.045, 0.172, Rr), (1.0, sd * yo, 0.245, 0.86, sd * 0.07, 0.225, Rr),
            (1.0, sd * yo, 0.105, 1.07, sd * 0.04, 0.115, Rr), (1.0, sd * yo, 0.105, 0.84, sd * 0.065, 0.10, Rr),
            (1.0, sd * yo, 0.115, 0.95, sd * 0.05, 0.215, Rr * 0.9),
            (0.0, sd * yo, 0.245, 0.11, sd * 0.06, 0.235, Rr), (0.0, sd * yo, 0.245, -0.11, sd * 0.035, 0.215, Rr),
            (0.0, sd * yo, 0.105, 0.13, sd * 0.08, 0.095, Rr), (0.0, sd * yo, 0.105, -0.11, sd * 0.04, 0.125, Rr),
            (0.0, sd * yo, 0.235, 0.07, sd * 0.06, 0.105, Rr * 0.9)]:
            tube(g, ax, ay, az, bx, by, bz, rr, BLK)
    return g


def build_rw_flap():
    g = G(); R = RWD; hw = R['W'] / 2 - 0.009; th = 0.014; hx, hz = R['hx'], R['hz']; cf = R['cf']
    hex8(g, [(hx, -hw, hz), (hx, hw, hz), (hx - cf, hw, hz), (hx - cf, -hw, hz), (hx, -hw, hz + th), (hx, hw, hz + th), (hx - cf, hw, hz + th), (hx - cf, -hw, hz + th)], DARK, HEX, HEX)
    hex8(g, [(hx - cf + 0.012, -hw, hz + th - 0.002), (hx - cf + 0.012, hw, hz + th - 0.002), (hx - cf, hw, hz + th - 0.002), (hx - cf, -hw, hz + th - 0.002),
             (hx - cf + 0.012, -hw, hz + th + 0.012), (hx - cf + 0.012, hw, hz + th + 0.012), (hx - cf, hw, hz + th + 0.012), (hx - cf, -hw, hz + th + 0.012)], HEX)
    return g, (hx, 0, hz)


def build_fw_flap():
    g = G(); F = FWD; th = 0.01; hx, hz = F['xh'], F['zh']
    for sd in (1, -1):
        a, b = sd * F['yIn'], sd * F['yOut']
        hex8(g, [(hx, a, hz), (hx, b, hz), (hx - F['co'], b, hz), (hx - F['ci'], a, hz), (hx, a, hz + th), (hx, b, hz + th), (hx - F['co'], b, hz + th), (hx - F['ci'], a, hz + th)], DARK, DARK, DARK)
    return g, (hx, 0, hz)


def build_louver(sd):
    g = G(); px, py, pz = 0.5, sd * 0.33, 0.24
    for sl in range(3):
        oz = (sl - 1) * 0.035
        wedge(g, px, py, pz + oz, 0.06, 0.003, 0.03, 1, 0, 0, BLK, BLK)
    return g, (px, py, pz)


def build_diff_flap():
    g = G(); px, py, pz = -0.2, 0, 0.09
    wedge(g, px, py, pz, 0.10, 0.004, 0.08, 1, 0, 0, BLK, BLK)
    return g, (px, py, pz)


def build_spine():
    """0.30 x 0.012 x 0.008 strip riding on the airbox ridge (code puts it at z=0.32, i.e. inside the airbox)"""
    g = G(); xs = [0.23, 0.04, -0.07]
    secs = []
    for x in xs:
        zc = ridge(x) + 0.006
        secs.append([(x, -0.006, zc - 0.004), (x, 0.006, zc - 0.004), (x, 0.006, zc + 0.004), (x, -0.006, zc + 0.004)])
    loft(g, secs, BLK, BLK, BLK)
    c = (0.5 * (xs[0] + xs[-1]), 0, ridge(0.5 * (xs[0] + xs[-1])) + 0.006)
    return g, c


def build_tail_bar():
    g = G(); sx, sy, sz, ch = 0.022, 0.056, 0.085, 0.014; hy, hz = sy / 2, sz / 2; cx, cz = X_MIN + sx / 2, 0.212
    o = lambda x: [(x, -hy + ch, cz - hz), (x, hy - ch, cz - hz), (x, hy, cz - hz + ch), (x, hy, cz + hz - ch), (x, hy - ch, cz + hz), (x, -hy + ch, cz + hz), (x, -hy, cz + hz - ch), (x, -hy, cz - hz + ch)]
    loft(g, [o(cx - sx / 2), o(cx + sx / 2)], DARK, DARK, DARK)
    return g, (cx, 0, cz)


def build_wheel(wx, wy):
    g = G(); sd = 1 if wy > 0 else -1; cz = WR
    prof = [(0.105, H), (0.165, H), (WR, H - 0.025), (WR, -H + 0.025), (0.165, -H), (0.105, -H)]
    P = lambda r, y, a: (wx + r * math.cos(a), wy + sd * y, cz + r * math.sin(a))
    O = (wx, wy, cz)
    for k in range(SEG):
        a0, a1 = k * 2 * math.pi / SEG, (k + 1) * 2 * math.pi / SEG
        for j in range(5):
            qout(g, P(prof[j][0], prof[j][1], a0), P(prof[j][0], prof[j][1], a1), P(prof[j + 1][0], prof[j + 1][1], a1), P(prof[j + 1][0], prof[j + 1][1], a0), O, BLK)
        c = P(0, H, 0); e0 = P(0.105, H, a0); e1 = P(0.105, H, a1); qdir(g, c, e0, e1, e1, 0, sd, 0, STL)
        ci = P(0, -H, 0); i0 = P(0.105, -H, a0); i1 = P(0.105, -H, a1); qdir(g, ci, i0, i1, i1, 0, -sd, 0, BLK)
    return g, (wx, wy, cz)


def build_fender(wx, wy):
    """thin arch guard hugging the front-top of the tyre, steers with the wheel; origin = wheel centre (steering axis)"""
    g = G(); cz = WR; ri, ro = WR + 0.004, WR + 0.010; a0, a1, n = math.radians(-10), math.radians(60), 5; w = H
    ang = [a0 + (a1 - a0) * i / n for i in range(n + 1)]
    pt = lambda r, y, a: (wx + r * math.cos(a), wy + y, cz + r * math.sin(a))
    for i in range(n):
        p, q = ang[i], ang[i + 1]; m = 0.5 * (p + q); rad = (math.cos(m), 0, math.sin(m))
        qdir(g, pt(ro, -w, p), pt(ro, -w, q), pt(ro, w, q), pt(ro, w, p), rad[0], 0, rad[2], BLK)
        qdir(g, pt(ri, -w, p), pt(ri, -w, q), pt(ri, w, q), pt(ri, w, p), -rad[0], 0, -rad[2], BLK)
        for y, ny in ((-w, -1), (w, 1)):
            qdir(g, pt(ri, y, p), pt(ri, y, q), pt(ro, y, q), pt(ro, y, p), 0, ny, 0, BLK)
    for a, sgn in ((ang[0], -1), (ang[-1], 1)):
        tx, tz = -math.sin(a) * sgn * -1, math.cos(a) * sgn * -1
        tx, tz = math.sin(a) * sgn, -math.cos(a) * sgn
        qdir(g, pt(ri, -w, a), pt(ro, -w, a), pt(ro, w, a), pt(ri, w, a), tx, 0, tz, BLK)
    return g, (wx, wy, cz)


def build_disc_fr():
    g = G(); wx, wy = 1.0, -0.3; y = wy + (H + 0.011)          # inboard of the front-right tyre (code: disc.position.y = -sd*(h+0.011))
    cyl(g, wx, y - 0.009, WR, wx, y + 0.009, WR, L['disc'], SEG, STL)
    return g, (wx, y, WR)


# ---------------------------------------------------------------- blender object construction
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


def make_object(name, g, pivot, zm, mats, coll):
    pv = (pivot[0], pivot[1], zmap(pivot[2]) if zm else pivot[2])
    bm = bmesh.new(); vmap = {}

    def V(p, gr):
        z = zmap(p[2]) if zm else p[2]
        k = (gr, round(p[0], 6), round(p[1], 6), round(z, 6))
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


def to_unity(p): return [round(-p[1], 6), round(p[2], 6), round(p[0], 6)]


# ---------------------------------------------------------------- export helpers
def lf(path):
    """repo is eol=lf: make every generated text file LF-only so the sha256 in the receipt equals the committed blob"""
    b = Path(path).read_bytes().replace(b'
', b'
')
    Path(path).write_bytes(b)


def fix_mtl(mtl_path):
    """Blender writes Kd in linear; the contract colour is the sRGB hex, so write hex/255 into Kd (documented in the receipt)."""
    txt = Path(mtl_path).read_text(); out = []; cur = None
    kd = {n: hex_rgb(h) for n, h in MATS}
    for line in txt.splitlines():
        if line.startswith('newmtl '): cur = line.split(None, 1)[1].strip()
        if line.startswith('Kd ') and cur in kd:
            line = 'Kd %.6f %.6f %.6f' % kd[cur]
        out.append(line)
    Path(mtl_path).write_text('\n'.join(out) + '\n')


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


def obj_to_car(p): return (p[2], p[0], p[1])           # OBJ (x=left, y=up, z=fwd) -> car-local (x fwd, y left, z up)


# ---------------------------------------------------------------- main
def main():
    OUT_CAR.mkdir(parents=True, exist_ok=True); OUT_SHOT.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene; coll = bpy.data.collections.new('Q18_CAR'); scene.collection.children.link(coll)
    mats = make_materials()
    handoff = json.load(open(HANDOFF, encoding='utf-8'))
    objs = {}

    body = build_body(); objs['BODY'] = make_object('BODY', body, (0, 0, 0), True, mats, coll)
    for nm, fn in (('RW_FLAP', build_rw_flap), ('FW_FLAP', build_fw_flap), ('DIFF_FLAP', build_diff_flap), ('SPINE', build_spine), ('TAIL_BAR', build_tail_bar)):
        g, pv = fn(); objs[nm] = make_object(nm, g, pv, True, mats, coll)
    for nm, sd in (('POD_LOUVER_L', 1), ('POD_LOUVER_R', -1)):
        g, pv = build_louver(sd); objs[nm] = make_object(nm, g, pv, True, mats, coll)
    for nm, wx, wy in (('FENDER_FL', 1.0, 0.3), ('FENDER_FR', 1.0, -0.3)):
        g, pv = build_fender(wx, wy); objs[nm] = make_object(nm, g, pv, False, mats, coll)
    g, pv = build_disc_fr(); objs['DISC_FR'] = make_object('DISC_FR', g, pv, False, mats, coll)
    for nm, wx, wy in (('WHEEL_RL', 0.0, 0.3), ('WHEEL_RR', 0.0, -0.3), ('WHEEL_FL', 1.0, 0.3), ('WHEEL_FR', 1.0, -0.3)):
        g, pv = build_wheel(wx, wy); objs[nm] = make_object(nm, g, pv, False, mats, coll)

    PART10 = ['RW_FLAP', 'FW_FLAP', 'FENDER_FL', 'FENDER_FR', 'POD_LOUVER_L', 'POD_LOUVER_R', 'DIFF_FLAP', 'SPINE', 'DISC_FR', 'TAIL_BAR']
    ORDER = PART10 + ['BODY', 'WHEEL_RL', 'WHEEL_RR', 'WHEEL_FL', 'WHEEL_FR']
    for nm in ORDER: assert nm in objs and objs[nm].name == nm, nm

    # ---- stats
    stats = {nm: mesh_stats(objs[nm]) for nm in ORDER}
    tot_tris = sum(s['triangles'] for s in stats.values())
    allmin = [min(s['bbox_min'][i] for s in stats.values()) for i in range(3)]
    allmax = [max(s['bbox_max'][i] for s in stats.values()) for i in range(3)]
    size = [round(allmax[i] - allmin[i], 6) for i in range(3)]
    nonwheel_zmax = max(s['bbox_max'][2] for nm, s in stats.items() if not nm.startswith('WHEEL_') and nm != 'DISC_FR')
    log('triangles_total', tot_tris, 'bbox_min', allmin, 'bbox_max', allmax, 'size(x,y,z)', size)
    log('non-wheel max z (must be <= 0.36)', nonwheel_zmax)
    for nm in ORDER:
        s = stats[nm]; log(nm, 'tris', s['triangles'], 'closed', s['closed'], 'bnd', s['boundary_edges'], 'nonman', s['nonmanifold_edges'], 'isl', s['islands'], 'vol', s['signed_volume'])

    # ---- export (flat normals)
    assembled = OUT_CAR / (STEM + '.obj')
    export_obj(assembled, [objs[n] for n in ORDER], True)
    fix_mtl(OUT_CAR / (STEM + '.mtl'))
    part_files = {}
    for nm in ORDER:
        p = OUT_CAR / (STEM + '_' + nm + '.obj')
        export_obj(p, [objs[nm]], False)
        mt = OUT_CAR / (STEM + '_' + nm + '.mtl')
        if mt.exists(): mt.unlink()
        patch_mtllib(p, STEM + '.mtl'); part_files[nm] = p.name
    # ---- smooth-normal copy for the outline pass (same vertices / faces, averaged vertex normals)
    for nm in ORDER: objs[nm].data.polygons.foreach_set('use_smooth', [True] * len(objs[nm].data.polygons)); objs[nm].data.update()
    sm = OUT_CAR / (STEM + '_smoothnormals.obj')
    export_obj(sm, [objs[n] for n in ORDER], True)
    mt = OUT_CAR / (STEM + '_smoothnormals.mtl')
    if mt.exists(): mt.unlink()
    patch_mtllib(sm, STEM + '.mtl')
    for nm in ORDER: objs[nm].data.polygons.foreach_set('use_smooth', [False] * len(objs[nm].data.polygons)); objs[nm].data.update()

    # ---- read back the assembled OBJ: bbox / triangles / objects, independent of Blender's in-memory mesh
    v, otris, oobjs = read_obj(assembled)
    cv = [obj_to_car(p) for p in v]
    rb_min = [min(p[i] for p in cv) for i in range(3)]; rb_max = [max(p[i] for p in cv) for i in range(3)]
    rb_size = [round(rb_max[i] - rb_min[i], 6) for i in range(3)]
    contract = [C_LEN, C_WID, C_HEI]
    diff = [round(rb_size[i] - contract[i], 6) for i in range(3)]
    log('OBJ readback size(L,W,H)', rb_size, 'contract', contract, 'diff', diff, 'tris', otris, 'objects', oobjs)
    part_local = {}
    for nm in ORDER:
        pv_, pt_, _ = read_obj(OUT_CAR / part_files[nm])
        pc = [obj_to_car(p) for p in pv_]
        part_local[nm] = dict(local_bbox_min=[round(min(p[i] for p in pc), 6) for i in range(3)], local_bbox_max=[round(max(p[i] for p in pc), 6) for i in range(3)], triangles=pt_, file=part_files[nm])

    # ---- pivot table
    code_pivot = {'RW_FLAP': [RWD['hx'], 0, RWD['hz']], 'FW_FLAP': [FWD['xh'], 0, FWD['zh']]}
    ptable = []
    for hp in handoff['parts']:
        nm = hp['name']; o = objs[nm]; mp = [round(x, 6) for x in o.location]
        hv = hp.get('pivot'); hm = hp.get('pivot_measured')
        row = dict(name=nm, handoff_pivot=hv, handoff_pivot_measured=hm, car3d_code_pivot=code_pivot.get(nm), model_pivot_carlocal=mp, model_pivot_unity=to_unity(mp), handoff_axis=hp.get('axis'))
        if hv is not None:
            row['diff_vs_handoff_pivot'] = [round(mp[i] - hv[i], 6) for i in range(3)]; row['dist_vs_handoff_pivot'] = round(math.dist(mp, hv), 6)
        ref = hm if hm is not None else None
        if ref is not None:
            row['diff_vs_handoff_measured'] = [round(mp[i] - ref[i], 6) for i in range(3)]
        ptable.append(row)

    report = dict(
        task='T-028', blender=bpy.app.version_string, frame='car-local: X forward (rear axle 0, front axle 1), Y left, Z up, ground z=0; OBJ axes: forward_axis=X up_axis=Y',
        unity_mapping='Unity = (-y_car, z_car, x_car)  (CoordValidation.SrcToUnity); OBJ x=+left, Unity importer negates x',
        contract=dict(length=C_LEN, width=C_WID, height=C_HEI, wheel_diameter=2 * WR, tyre_width=TYRE_W, track=TRACK, wheelbase=WB, wheel_center_height=WR),
        measured=dict(source='re-parsed assembled OBJ ' + assembled.name, bbox_min=[round(x, 6) for x in rb_min], bbox_max=[round(x, 6) for x in rb_max], size_length_width_height=rb_size,
                      diff_vs_contract=diff, triangles_in_obj=otris, triangles_blender=tot_tris, triangle_budget=3000, objects_in_obj=oobjs,
                      non_wheel_max_z=nonwheel_zmax, wheel_top_z=2 * WR),
        zmap=dict(knee=Z_KNEE, k_below=Z_K1, k_above=round(Z_K2, 9), code_top=Z_CODE_TOP, model_top=Z_MODEL_TOP, note='code z -> model z, piecewise linear; wheels/fender/disc not remapped'),
        x_trims=dict(front_wing_centre_LE='1.36 -> 1.352', rear_endplate_trailing='-0.316 -> -0.275', diffuser_end='-0.28 -> -0.275',
                     rw_flap_chord='%.3f -> %.3f' % (RWD['cf_code'], RWD['cf']), tail_lamp_x='-0.283 centre -> %.3f centre (flush with crash structure)' % (X_MIN + 0.011)),
        materials=[dict(slot=i, name=n, hex='#' + h) for i, (n, h) in enumerate(MATS)],
        files=dict(assembled=assembled.name, smooth_normals=sm.name, mtl=STEM + '.mtl', parts=part_files),
        parts={nm: dict(stats[nm], **part_local[nm], pivot_carlocal=[round(x, 6) for x in objs[nm].location], pivot_unity=to_unity(objs[nm].location)) for nm in ORDER},
        pivot_table=ptable)
    # ---- renders
    if DO_RENDER:
        report['renders'] = render_all(objs, ORDER)
    (OUT_CAR / 'geometry_report.json').write_text(json.dumps(report, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    log('report written', OUT_CAR / 'geometry_report.json')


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
    v = (0.0, -math.sin(rx), math.cos(rx))                                   # Unity: +X rotation pitches forward down
    return (v[0] * math.cos(ry) + v[2] * math.sin(ry), v[1], -v[0] * math.sin(ry) + v[2] * math.cos(ry))


def unity_to_car(u): return (u[2], -u[0], u[1])                              # inverse of (-y, z, x)


def render_png(scene, cam, path, transparent=False):
    scene.camera = cam; scene.render.film_transparent = transparent; scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def sil_bbox(path):
    import numpy as np
    img = bpy.data.images.load(str(path)); w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32); img.pixels.foreach_get(a); a = a.reshape(h, w, 4)[:, :, 3] > 0.5
    ys, xs = np.nonzero(a); bpy.data.images.remove(img)
    return [int(xs.min()), int(xs.max()), int(ys.min()), int(ys.max()), w, h]


def render_all(objs, ORDER):
    scene = bpy.context.scene; info = setup_render(scene); cj = json.load(open(CAMJSON))
    # 3/4: docs/style/camera.json (Unity pose) converted to the car-local frame
    upos = cj['position']; urot = cj['rotation']; fwd_u = unity_forward(*urot)
    cam34 = mk_cam('CAM34', unity_to_car(upos), look_dir=unity_to_car(fwd_u), fov_deg=cj['fov'])
    cxm = 0.5 * (X_MAX + X_MIN); cz = 0.18
    camS = mk_cam('CAM_SIDE', (cxm, 3.0, cz), rot_euler=(math.pi / 2, 0, math.pi), ortho=2.4)          # from the left, nose to the left (like size_check_side.png)
    camT = mk_cam('CAM_TOP', (cxm, 0, 3.0), rot_euler=(0, 0, math.radians(-90)), ortho=2.4 * 16 / 9)   # nose up, car-right to the right
    for ob in objs.values(): ob.hide_render = False
    pc = unity_to_car(upos); fc = unity_to_car(fwd_u)
    camF = mk_cam('CAM34_FRONT', (2 * cxm - pc[0], -pc[1], pc[2]), look_dir=(-fc[0], -fc[1], fc[2]), fov_deg=cj['fov'])   # camera.json pose turned 180 deg about the car's vertical axis (extra, comparison with baseline_v1.png only)
    shots = {'T028_iso34.png': cam34, 'T028_side_ortho.png': camS, 'T028_top_ortho.png': camT, 'T028_extra_front34.png': camF}
    out = dict(info)
    for fn, cam in shots.items():
        render_png(scene, cam, OUT_SHOT / fn)
    # silhouette check: transparent renders, bbox in px / (px per metre)
    sil = {}
    tmp = OUT_CAR.parent.parent.parent.parent.parent.parent / 't028_sil.png'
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
