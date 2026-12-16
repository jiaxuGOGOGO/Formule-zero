"""parts_v8r1.py -- T-037r1 (copy of parts_v8.py, Z5 rebuilt, roll-bar posts on the platform): the five zones: fixed parts and the moving parts of the hidden-transformer grey model.  Design coordinates; every mesh is built in its STOWED pose.

A part is a Part: name, zone, fixed(bool), mesh (V, T) merged from closed blocks (blocks of one part may overlap each other: they are one rigid piece), and for a moving part its motion:
    kind   'slide' (one straight translation) or 'rotate' (one rotation about one axis)
    slide  : direction (unit vector, design coordinates), travel (m)
    rotate : axis point, axis direction, angle (rad)
    dur    : seconds
pose(part, s) returns the mesh at s in [0, 1] (0 stowed, 1 deployed).  A part that rides on another one (Z4B on Z4A) lists it in `parent`: its pose is the parent's pose first, then its own motion.
Design rule for the grey model: moving parts are grey (second grey), fixed inner cores dark grey, everything else grey.
"""
import math
import numpy as np
import car_params_v9 as P
import frame_v9 as F
import tri_tools_v8 as T


class Part:
    def __init__(self, name, zone, mesh, fixed=True, kind=None, direction=None, travel=0.0, axis_point=None, axis_dir=None, angle=0.0, dur=0.0, parent=None, mat='grey', note=''):
        self.name, self.zone, self.mesh, self.fixed = name, zone, mesh, fixed
        self.kind, self.direction, self.travel = kind, direction, travel
        self.axis_point, self.axis_dir, self.angle, self.dur = axis_point, axis_dir, angle, dur
        self.parent, self.mat, self.note = parent, mat, note

    def own_pose(self, mesh, s):
        if self.fixed or s == 0:
            return mesh
        V, Tr = mesh
        if self.kind == 'slide':
            return V + np.asarray(self.direction, dtype=float) * (self.travel * s), Tr
        if self.kind == 'rotate':
            return T.rotate_about(mesh, self.axis_point, self.axis_dir, self.angle * s)
        raise ValueError(self.kind)


def blocks(*bs):
    """merge closed blocks into one mesh"""
    return F.merge(list(bs))


def bx(x0, x1, y0, y1, z0, z1):
    return F.box(x0, x1, y0, y1, z0, z1)


def sym(x0, x1, y0, y1, z0, z1):
    """the same block on the +y and the -y side (y0..y1 given as positive numbers)"""
    return [F.box(x0, x1, y0, y1, z0, z1), F.box(x0, x1, -y1, -y0, z0, z1)]


def loft_rect(stations):
    """a solid through rectangular sections: stations = [(x, hw, z0, z1), ...] from the front to the back; consecutive stations are joined by a hexahedron.  Returns a list of closed blocks."""
    out = []
    for (xa, hwa, za0, za1), (xb, hwb, zb0, zb1) in zip(stations[:-1], stations[1:]):
        V = np.array([[xa, -hwa, za0], [xb, -hwb, zb0], [xb, hwb, zb0], [xa, hwa, za0], [xa, -hwa, za1], [xb, -hwb, zb1], [xb, hwb, zb1], [xa, hwa, za1]], dtype=float)
        Q = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (0, 4, 7, 3), (1, 2, 6, 5)]
        Tr = []
        for a, b, c, d in Q:
            Tr += [(a, b, c), (a, c, d)]
        m = (V, np.asarray(Tr, dtype=np.int64))
        if F.volume(m) < 0:
            m = (V, m[1][:, ::-1].copy())
        out.append(m)
    return out


# ---------------------------------------------------------------- Z1  nose and front wing   (T-037r1 rebuilt; T-038 step 1: the nose back is continuous again, the flap Z1B moved to the nose tip)
# zone box x 0..0.880, |y| <= 0.200, z 0.020..0.200; outer wing x 0.020..0.260, |y| 0.200..0.375; interface x = 0.880
Z1_MAIN = dict(x=(0.040, 0.250), hw=0.350, z=(0.022, 0.070), wall=0.008)
Z1A_TRAVEL = 0.042
NOSE_ST = [(0.0, 0.040, 0.048, 0.098), (0.300, 0.105, 0.055, 0.150), (0.880, 0.145, 0.020, 0.185)]      # (x, half width, z bottom, z top): the instruction's three sections; the bottom at x 0.880 is mine (v8's 0.020)
Z1B_X = (0.075, 0.300)                    # T-038: the flap sits at the nose tip, x 0.075..0.300 (the tray; the flap itself stops 3 mm short of the tray rear wall)
Z1B_SIDE = 0.008                          # the flap half width is the nose half width at that x minus 0.008 (the instruction), minus another 0.5 mm of slit
Z1B_THICK = 0.010
Z1B_REAR_GAP = 0.003                      # r1 lesson: the top rear corner swings back by thickness x sin(angle) when the flap turns; 3 mm instead of 0.5 mm
Z1B_FRONT_GAP = 0.005                     # the front lower corner is 39 mm below the axis (the nose back rises) and swings FORWARD by about 3 mm when the flap turns: 5 mm instead of 0.5 mm (found by the scan of the turn)
Z1B_BOTTOM_GAP = 0.0006                   # the tray floor is a 9.7 degree slope: a vertical gap of 0.5 mm is only 0.493 mm measured normal to it; 0.6 mm vertical gives 0.59 mm
Z1B_SLIT = 0.0015                         # side slit: the side strips are oblique (the nose half width grows 0.217 m per m of x), the turn moves the flap along x and so sideways relative to them: 1.5 mm instead of 0.5 mm
Z1B_FRONT_RISE = 0.038                    # the front edge goes up by 0.038
Z1_WING_IN = 0.082                        # inner end of the Z1A plates (unchanged)


def nose_top(x):
    """top line of the nose cone at x (piecewise linear through the sections)"""
    (xa, _, _, za), (xb, _, _, zb), (xc, _, _, zc) = NOSE_ST
    return za + (zb - za) * x / (xb - xa) if x <= xb else zb + (zc - zb) * (x - xb) / (xc - xb)


def nose_hw(x):
    (xa, ha, _, _), (xb, hb, _, _), (xc, hc, _, _) = NOSE_ST
    return ha + (hb - ha) * x / (xb - xa) if x <= xb else hb + (hc - hb) * (x - xb) / (xc - xb)


def z1b_geometry():
    """the flap: x from the tray front + 5 mm to the tray rear wall - 3 mm; half width at each end = nose half width - 0.008 - 0.0015; top = the nose top, thickness 0.010 less 0.5 mm of air over the tray floor"""
    x0, x1 = Z1B_X[0] + Z1B_FRONT_GAP, Z1B_X[1] - Z1B_REAR_GAP
    hw0, hw1 = nose_hw(x0) - Z1B_SIDE - Z1B_SLIT, nose_hw(x1) - Z1B_SIDE - Z1B_SLIT
    t0, t1 = nose_top(x0), nose_top(x1)
    return x0, x1, hw0, hw1, t0, t1


def build_z1():
    parts = []
    st = NOSE_ST
    blocks_nose = []

    def sec(x):
        (xa, ha, ba, ta), (xb, hb, bb, tb), (xc, hc, bc, tc) = st
        if x <= xb:
            f = (x - xa) / (xb - xa)
            return (x, ha + (hb - ha) * f, ba + (bb - ba) * f, ta + (tb - ta) * f)
        f = (x - xb) / (xc - xb)
        return (x, hb + (hc - hb) * f, bb + (bc - bb) * f, tb + (tc - tb) * f)
    zx = Z1B_X
    # the nose: loft up to the tray, the tray (a lowered loft + two side strips whose inner edges follow the flap sides, 0.5 mm clear), and the loft behind it: continuous from x 0.300 to the tub
    blocks_nose += loft_rect([sec(0.0), sec(zx[0])])
    lowered = [(x, hw, zb, zt - Z1B_THICK) for (x, hw, zb, zt) in (sec(zx[0]), sec(zx[1]))]
    blocks_nose += loft_rect(lowered)
    x0, x1, hw0, hw1, t0, t1 = z1b_geometry()
    for sd in (1, -1):
        blocks_nose.append(strip2(zx[0], zx[1], nose_hw(zx[0]) - Z1B_SIDE, nose_hw(zx[1]) - Z1B_SIDE, nose_hw(zx[0]), nose_hw(zx[1]), sd, nose_top(zx[0]), nose_top(zx[1])))
    blocks_nose += loft_rect([sec(zx[1]), sec(0.880)])
    parts.append(Part('Z1_FIXED', 'Z1', blocks(*blocks_nose, *main_wing_box()), mat='fixed'))
    # Z1B: a trapezoid plate (plan view), parallel to the nose back (sloped), thickness 0.010 less 0.5 mm over the tray floor; turns about its rear-edge bottom line by the angle that lifts the front edge by 0.038
    za0, za1 = t0 - Z1B_THICK + Z1B_BOTTOM_GAP, t1 - Z1B_THICK + Z1B_BOTTOM_GAP
    flap = wedge_plate_trap(x0, x1, hw0, hw1, za0, t0, za1, t1)
    ang = math.asin(Z1B_FRONT_RISE / (x1 - x0))
    parts.append(Part('Z1B', 'Z1', blocks(flap), fixed=False, kind='rotate', axis_point=(x1, 0.0, za1), axis_dir=(0, 1, 0), angle=ang, dur=0.14, mat='moving',
                      note='the plate turns about its rear-edge transverse axis (x 0.297); the front edge lies in front of the axis (x < axis), so a positive angle about +y lifts it; the angle is asin(0.038 / chord)'))
    # Z1A_L / Z1A_R: unchanged from r1
    wx0, wx1 = 0.095, 0.155
    for sd, side in ((1, 'L'), (-1, 'R')):
        def Y(a, b, sd=sd):
            return (min(sd * a, sd * b), max(sd * a, sd * b))
        top = bx(wx0, wx1, *Y(Z1_WING_IN, 0.330), 0.062, 0.070)
        low = bx(wx0 + 0.010, wx1 + 0.010, *Y(Z1_WING_IN, 0.330), 0.047, 0.055)
        web = bx(0.115, 0.135, *Y(0.300, 0.330), 0.047, 0.070)
        plate = bx(0.090, 0.160, *Y(0.342, 0.350), 0.036, 0.088)
        parts.append(Part('Z1A_' + side, 'Z1', blocks(top, low, web, plate), fixed=False, kind='slide', direction=(0, 0, 1), travel=Z1A_TRAVEL, dur=0.14, mat='moving'))
    return parts


def strip2(xa, xb, yin_a, yin_b, yout_a, yout_b, sd, tza, tzb):
    """side strip of the tray, 0.010 high under the top line: its inner edge runs from |y| yin_a (at xa) to yin_b (at xb), its outer edge from yout_a to yout_b; tza/tzb the top line heights"""
    th = Z1B_THICK
    V = np.array([[xa, sd * yin_a, tza - th], [xb, sd * yin_b, tzb - th], [xb, sd * yout_b, tzb - th], [xa, sd * yout_a, tza - th],
                  [xa, sd * yin_a, tza], [xb, sd * yin_b, tzb], [xb, sd * yout_b, tzb], [xa, sd * yout_a, tza]], dtype=float)
    Q = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (0, 4, 7, 3), (1, 2, 6, 5)]
    Tr = []
    for a, b, c, d in Q:
        Tr += [(a, b, c), (a, c, d)]
    m = (V, np.asarray(Tr, dtype=np.int64))
    if F.volume(m) < 0:
        m = (V, m[1][:, ::-1].copy())
    return m


def wedge_plate_trap(x0, x1, hw0, hw1, zb0, zt0, zb1, zt1):
    """a plate between x0 and x1, half width hw0 at x0 and hw1 at x1 (a trapezoid in plan), bottom z zb0 -> zb1, top z zt0 -> zt1 (sloped)"""
    V = np.array([[x0, -hw0, zb0], [x1, -hw1, zb1], [x1, hw1, zb1], [x0, hw0, zb0], [x0, -hw0, zt0], [x1, -hw1, zt1], [x1, hw1, zt1], [x0, hw0, zt0]], dtype=float)
    Q = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (0, 4, 7, 3), (1, 2, 6, 5)]
    Tr = []
    for a, b, c, d in Q:
        Tr += [(a, b, c), (a, c, d)]
    m = (V, np.asarray(Tr, dtype=np.int64))
    if F.volume(m) < 0:
        m = (V, m[1][:, ::-1].copy())
    return m


def main_wing_box():
    """the hollow thick main-wing box: a floor, a front wall, a rear wall and two end walls, open at the top over the slot where Z1A sinks (x 0.060..0.230, |y| < 0.342)"""
    m = Z1_MAIN
    x0, x1 = m['x']
    hw = m['hw']
    z0, z1 = m['z']
    w = m['wall']
    return [bx(x0, x1, -hw, hw, z0, z0 + w),                              # floor, full width 0.700
            bx(x0, x0 + 0.020, -hw, hw, z0, z1),                          # front wall
            bx(x1 - 0.020, x1, -hw, hw, z0, z1),                          # rear wall
            bx(x0 + 0.020, x1 - 0.020, hw - 0.018, hw - 0.010, z0, z1),   # left end wall, 10 mm INSIDE the full width: the Z1A end plate (|y| 0.342..0.350) slides outside it with a 2 mm gap
            bx(x0 + 0.020, x1 - 0.020, -hw + 0.010, -hw + 0.018, z0, z1)]


# ---------------------------------------------------------------- Z2  wheel rims (inside r <= 0.088, one per wheel)
RIM_R = 0.088
Z2_TRAVEL = 0.014


def rect_prism_rot(cx, cz, ang, length, y0, y1, width, n):
    """a flat bar through the wheel centre of the given length and width, rotated by ang in the x-z plane (width 0 -> a regular n-gon disc of radius `length` is returned instead)"""
    if width == 0.0:
        r = length
        V = [(cx + r * math.cos(2 * math.pi * k / n), y0, cz + r * math.sin(2 * math.pi * k / n)) for k in range(n)] + [(cx + r * math.cos(2 * math.pi * k / n), y1, cz + r * math.sin(2 * math.pi * k / n)) for k in range(n)]
        Tr = []
        for k in range(n):
            j = (k + 1) % n
            Tr += [(k, n + k, n + j), (k, n + j, j)]
        for k in range(1, n - 1):
            Tr += [(0, k, k + 1), (n, n + k + 1, n + k)]
        m = (np.array(V, dtype=float), np.asarray(Tr, dtype=np.int64))
        if F.volume(m) < 0:
            m = (m[0], m[1][:, ::-1].copy())
        return m
    c, s = math.cos(ang), math.sin(ang)
    hl, hw = length, width / 2
    pts = [(-hl, -hw), (hl, -hw), (hl, hw), (-hl, hw)]
    V = [(cx + p[0] * c - p[1] * s, y0, cz + p[0] * s + p[1] * c) for p in pts] + [(cx + p[0] * c - p[1] * s, y1, cz + p[0] * s + p[1] * c) for p in pts]
    Q = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    Tr = []
    for a_, b_, c_, d_ in Q:
        Tr += [(a_, b_, c_), (a_, c_, d_)]
    m = (np.array(V, dtype=float), np.asarray(Tr, dtype=np.int64))
    if F.volume(m) < 0:
        m = (m[0], m[1][:, ::-1].copy())
    return m


def build_z2():
    """per wheel, in the recess of the outer tyre side (radius 0.090, depth 0.034, see frame_v8.wheel).  Depth d is measured from the outer tyre face inwards:
         Z2A outer layer, 5 long spokes + a small centre cap, 0.006 thick:  STOWED d 0..0.006 (flush with the tyre face, so the car is not wider), DEPLOYED d 0.014..0.020 (pulled in by 0.014 along the wheel axis, 'exposes the inner layer')
         Z2_FIXED inner layer, an outer ring + 12 short spokes + the centre lock, 0.006 thick:  d 0.028..0.034, lying on the floor of the recess (a contact by design)
       Spokes are flat bars (placeholders); the 12 short spokes are 0.040 long (r 0.028..0.068) with a ring at r 0.076..0.088.  The two layers never touch: deployed d 0.020 against 0.028 leaves 8 mm."""
    parts = []
    for name, (cx, cy, cz) in P.wheel_centres_design().items():
        sd = 1 if cy > 0 else -1
        face = cy + sd * P.TYRE_W / 2                              # outer tyre face
        yi0, yi1 = sorted((face - sd * 0.028, face - sd * 0.034))
        inner = []
        inner += disc_ring(cx, cz, RIM_R, yi0, yi1)
        for k in range(6):
            a = math.pi * k / 6
            inner.append(rect_prism_rot(cx, cz, a, 0.050, yi0, yi1, 0.007, 4))     # a bar through the centre = two opposite spokes: 6 bars = the 12 short spokes
        inner.append(rect_prism_rot(cx, cz, 0.0, 0.018, yi0, yi1, 0.0, 10))
        yo0, yo1 = sorted((face - sd * 0.0, face - sd * 0.006))
        outer = [rect_prism_rot(cx, cz, 2 * math.pi * k / 5 + math.pi / 2, RIM_R - 0.004, yo0, yo1, 0.012, 4) for k in range(5)]
        outer.append(rect_prism_rot(cx, cz, 0.0, 0.022, yo0, yo1, 0.0, 10))
        parts.append(Part('Z2_FIXED_' + name, 'Z2', blocks(*inner), mat='fixed'))
        parts.append(Part('Z2A_' + name, 'Z2', blocks(*outer), fixed=False, kind='slide', direction=(0, -sd, 0), travel=Z2_TRAVEL, dur=0.12, mat='moving'))
    return parts


def disc_ring(cx, cz, r, y0, y1, segs=12):
    """an outer ring r-0.012..r, as `segs` closed flat-sided hexahedra"""
    out = []
    for k in range(segs):
        a0, a1 = 2 * math.pi * k / segs, 2 * math.pi * (k + 1) / segs
        ri, ro = r - 0.012, r
        q = [(cx + ri * math.cos(a0), cz + ri * math.sin(a0)), (cx + ro * math.cos(a0), cz + ro * math.sin(a0)), (cx + ro * math.cos(a1), cz + ro * math.sin(a1)), (cx + ri * math.cos(a1), cz + ri * math.sin(a1))]
        V = np.array([[p[0], y0, p[1]] for p in q] + [[p[0], y1, p[1]] for p in q], dtype=float)
        Qd = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        Tr = []
        for a_, b_, c_, d_ in Qd:
            Tr += [(a_, b_, c_), (a_, c_, d_)]
        m = (V, np.asarray(Tr, dtype=np.int64))
        if F.volume(m) < 0:
            m = (V, m[1][:, ::-1].copy())
        out.append(m)
    return out


# ---------------------------------------------------------------- Z3  side pods   (T-037r1: rebuilt shell; T-038 step 1: the waist)  one set per side
# zone box x 0.900..1.700 (r1: the swept-back shell reaches x 1.700; v8 1.688), |y| 0.145..0.375, z 0.030..0.230 (r1: the deployed top is 0.225; v8 0.194); interface y = 0.145
Z3_X = (0.900, 1.6995)       # instruction: the top corner x 1.700; the tail shell front face is also at x 1.700 (a zero gap counts as an intersection): 0.5 mm clear
Z3A_TRAVEL = 0.080
Z3_TOP_STOWED = 0.145
Z3_TOP_DEPLOYED = Z3_TOP_STOWED + Z3A_TRAVEL                 # 0.225
Z3_BOTTOM_STOWED = 0.0305                                    # 0.5 mm over the floor top 0.030: no zero-gap contact
Z3_BOTTOM_DEPLOYED = Z3_BOTTOM_STOWED + Z3A_TRAVEL           # 0.1105
# T-038 step 1: the outer skin is a polyline now (the waist): half width 0.237 at x 0.900, 0.250 at x 1.000 and up to x 1.250, then straight to 0.230 at x 1.629, 0.230 behind.
Z3_SKIN = P.Z3_SKIN
Z3_SKIN_TAIL = P.Z3_SKIN_TAIL
Z3_WALL = 0.010                                              # wall thickness
CORE_GAP = 0.004                                             # the core outer face is at least this far inside the shell inner wall AND inside the flange
Z3_FLANGE_W = 0.018                                          # the flange sticks out 0.008 past the inner wall (0.018 - wall 0.010): it rides up with the shell (+0.080), so the core must also clear it at its deployed height
Z3_SWEEP_BOTTOM_X, Z3_SWEEP_TOP_X = 1.640, 1.6995            # the swept-back rear end: bottom corner x 1.640, top corner x 1.6995 (instruction 1.700)
Z3_FLANGE = (0.232, 0.250)                                   # the inward flange along the lower edge, 0.018 wide
Z3_FLANGE_T = 0.004
Z3B_TRAVEL = 0.090
CORE_X = (0.900, 1.618)
CORE_Y = (0.145 + 0.001, 0.230)        # 1 mm off the tub side (the interface plane): no zero-gap contact
CORE_Z = (0.030, 0.135)
INTAKE_W, INTAKE_H = 0.060, 0.070      # intake opening width (y) and height (z)
INTAKE_CY, INTAKE_CZ = 0.181, 0.5 * (CORE_Z[0] + CORE_Z[1])      # T-038: the intake opening moves inwards 0.188 -> 0.181 (7 mm): the core outer face is 0.215 at x 0.900 now, the hole outer edge 0.211
HOLE_X = (0.900, 1.081)                # the rectangular hole along x in the core: the first 0.090 is the visible intake recess when the flap has slid back, all 0.181 is the flap's hiding place


def side_plate(x_poly, y0, y1):
    """a plate with a polygon outline in (x, z) extruded between y0 and y1 (a swept side wall).  x_poly: list of (x, z) counter-clockwise seen from -y... orientation is fixed below by the volume sign."""
    n = len(x_poly)
    V = np.array([(p[0], y0, p[1]) for p in x_poly] + [(p[0], y1, p[1]) for p in x_poly], dtype=float)
    Tr = []
    for i in range(n):
        j = (i + 1) % n
        Tr += [(i, j, n + j), (i, n + j, n + i)]
    for k in range(1, n - 1):
        Tr.append((0, k + 1, k))
        Tr.append((n, n + k, n + k + 1))
    m = (V, np.asarray(Tr, dtype=np.int64))
    if F.volume(m) < 0:
        m = (V, m[1][:, ::-1].copy())
    return m


def skin(x):
    """outer half width of the Z3A shell at x (the waist polyline)"""
    pts = Z3_SKIN
    if x <= pts[0][0]:
        return pts[0][1]
    for (xa, wa), (xb, wb) in zip(pts[:-1], pts[1:]):
        if x <= xb:
            return wa + (wb - wa) * (x - xa) / (xb - xa)
    return Z3_SKIN_TAIL


def skin_knots(x0, x1):
    """the x values between x0 and x1 where the skin polyline bends (inclusive of the ends)"""
    ks = [x0] + [x for x, _ in Z3_SKIN if x0 < x < x1] + [x1]
    return ks


def band(x0, x1, off_out, off_in, sd, z0, z1):
    """the strip between two offset copies of the skin polyline (outer = skin - off_out, inner = skin - off_in) over x0..x1, |y| signed by sd, as one extruded polygon.  off_in may be a constant y (>=0 absolute: pass a negative number meaning 'the absolute |y| = -off_in')"""
    ks = skin_knots(x0, x1)

    def yo(x):
        return skin(x) - off_out

    def yi(x):
        return (-off_in) if off_in < 0 else (skin(x) - off_in)
    outer = [(x, sd * yo(x)) for x in ks]
    inner = [(x, sd * yi(x)) for x in ks][::-1]
    return F.extrude_polygon_xy(outer + inner, z0, z1)


def build_z3():
    parts = []
    for sd, side in ((1, 'L'), (-1, 'R')):
        def Y(a, b):
            return (min(sd * a, sd * b), max(sd * a, sd * b))
        cx0, cx1 = CORE_X
        cy0 = CORE_Y[0]
        cz0, cz1 = CORE_Z
        hy0, hy1 = INTAKE_CY - INTAKE_W / 2, INTAKE_CY + INTAKE_W / 2
        hz0, hz1 = INTAKE_CZ - INTAKE_H / 2, INTAKE_CZ + INTAKE_H / 2
        hx0, hx1 = HOLE_X
        # the core: its outer face follows the shell: min(0.230, skin - flange width - CORE_GAP) = skin - 0.022 (0.215 at x 0.900 ... 0.208 at x 1.629); built from extruded polygons (no booleans)
        def cout(x):
            return min(0.230, skin(x) - Z3_FLANGE_W - CORE_GAP - 0.0005)  # skin - 0.0225: clear of the flange (which is deployed to the core's height) by 4 mm measured NORMAL to the slanted faces (skin - 0.022 gives 3.97 mm on the 3.1 degree slope)
        ks_hole = [cx0] + [x for x, _ in Z3_SKIN if cx0 < x < hx1] + [hx1]
        ks_back = [hx1] + [x for x, _ in Z3_SKIN if hx1 < x < cx1] + [cx1]
        core = [bx(cx0, hx1, *Y(cy0, hy0), cz0, cz1),                                   # inner wall of the hole
                F.extrude_polygon_xy([(x, sd * hy1) for x in ks_hole] + [(x, sd * cout(x)) for x in ks_hole][::-1], cz0, cz1),      # outer wall of the hole (its outer face follows the shell)
                bx(cx0, hx1, *Y(hy0, hy1), cz0, hz0), bx(cx0, hx1, *Y(hy0, hy1), hz1, cz1),
                F.extrude_polygon_xy([(x, sd * cy0) for x in ks_back] + [(x, sd * cout(x)) for x in ks_back][::-1], cz0, cz1)]     # the solid core behind the hole
        parts.append(Part('Z3_FIXED_' + side, 'Z3', blocks(*core), mat='fixed'))
        sx0, sx1 = Z3_X
        zt, zb = Z3_TOP_STOWED, Z3_BOTTOM_STOWED
        # top plate: from the tub side (|y| 0.146) out to the skin, one extruded polygon over the whole length
        ks = skin_knots(sx0, sx1)
        top = F.extrude_polygon_xy([(x, sd * 0.146) for x in ks] + [(x, sd * skin(x)) for x in ks][::-1], zt - 0.0035, zt)
        # outer wall: the band skin-0.010 .. skin, over x 0.900..1.629 as extruded polygons (straight in side view), and the swept-back piece behind x 1.629 (side polygon, |y| 0.220..0.230)
        wall_a = band(sx0, 1.629, 0.0, Z3_WALL, sd, zb, zt)
        wall_poly = [(1.629, zb), (Z3_SWEEP_BOTTOM_X, zb), (Z3_SWEEP_TOP_X, zt), (1.629, zt)]
        wall_b = side_plate(wall_poly, *Y(Z3_SKIN_TAIL - Z3_WALL, Z3_SKIN_TAIL))
        # the flange: the strip skin-0.018 .. skin along the lower edge, 4 mm thick, up to the bottom corner x 1.640
        flange = band(sx0, Z3_SWEEP_BOTTOM_X, 0.0, 0.018, sd, zb, zb + Z3_FLANGE_T)
        parts.append(Part('Z3A_' + side, 'Z3', blocks(top, wall_a, wall_b, flange), fixed=False, kind='slide', direction=(0, 0, 1), travel=Z3A_TRAVEL, dur=0.18, mat='moving'))
        cover = bx(0.900, 0.990, *Y(hy0 + 0.002, hy1 - 0.002), hz0 + 0.002, hz1 - 0.002)
        parts.append(Part('Z3B_' + side, 'Z3', blocks(cover), fixed=False, kind='slide', direction=(1, 0, 0), travel=Z3B_TRAVEL, dur=0.18, mat='moving'))
    return parts


# ---------------------------------------------------------------- Z4  cockpit hood   (T-037r1)  zone box x 1.000..1.700, |y| <= 0.260, z 0.206..0.356; interface z = 0.206
Z4A_ANGLE = math.radians(4.8)
Z4A_AXIS_POINT = (1.060, 0.0, 0.206)
Z4B_TRAVEL = 0.090
Z4C_TRAVEL = 0.045
Z4_BASE = 0.2065                         # the moving parts start 0.5 mm above the interface plane z 0.206 (the rim is z 0.200..0.206): no zero-gap contact
RIM = dict(front=(1.060, 1.072), rear=(1.548, 1.560), side=(0.102, 0.114), z=(0.200, 0.206))
HOOD_SIDE_Y = (0.122, 0.142)             # side cheeks of the hood, |y|
HOOD_X = (1.075, 1.540)
HOOD_TOP = 0.268
ROLLBAR = dict(x=(1.560, 1.600), y=(0.116, 0.128), z=(0.235, 0.290))      # two posts on the raised platform
HALO_SLEEVES = [(1.067, 0.0), (1.350, 0.108), (1.350, -0.108)]
SLEEVE_OUT, SLEEVE_IN, SLEEVE_TOP = 0.010, 0.0075, 0.268
LEG_HALF = 0.0050
HALO_Z_STOWED = (0.273, 0.285)
# the double-wall slot of the cheeks: an outer shield (v8: |y| 0.143..0.145, z 0.2065..0.246) and, new in r1, an inner fixed wall 1 mm inside the cheek (|y| 0.120..0.121) up to INNER_WALL_TOP
INNER_WALL = dict(y=(0.120, 0.121), x=(1.080, 1.540))
INNER_WALL_TOP = 0.262                   # the instruction gives 0.248.  The cheek's lower edge at the rear end (x 1.540) rises 0.040 to z 0.2467 when the hood is up: with 0.248 the cheek would stay only 1.3 mm in the slot there; 0.262 keeps 15 mm
HOOD_HEM = 0.008                         # the lower edge of the cheeks carries a 0.008 high hem (a stiffening strip, same |y| as the cheek)
RAMP = dict(x=(0.940, 1.055), hw=0.100, z0=0.200, top=0.250)     # T-038: the cockpit front ramp (fixed)
# the intake tower Z4B (r1): its own part, no parent.  x 1.582..1.658, |y| <= 0.060; stowed z 0.135..0.2655 (the lower part in the well), slides +z 0.090, deployed top 0.3555
TOWER = dict(x=(1.582, 1.658), hw=0.060, z0=0.125, top=0.2655, mouth_depth=0.010)      # T-038: lower end 0.135 -> 0.125 (well floor 0.130 -> 0.120)


def build_z4():
    parts = []
    rim = [bx(RIM['front'][0], RIM['front'][1], -0.114, 0.114, *RIM['z']), bx(RIM['rear'][0], RIM['rear'][1], -0.114, 0.114, *RIM['z']),
           bx(RIM['front'][1], RIM['rear'][0], RIM['side'][0], RIM['side'][1], *RIM['z']), bx(RIM['front'][1], RIM['rear'][0], -RIM['side'][1], -RIM['side'][0], *RIM['z'])]
    posts = [bx(*ROLLBAR['x'], ROLLBAR['y'][0], ROLLBAR['y'][1], *ROLLBAR['z']), bx(*ROLLBAR['x'], -ROLLBAR['y'][1], -ROLLBAR['y'][0], *ROLLBAR['z'])]
    sleeves = []
    for (sx, sy) in HALO_SLEEVES:
        o, i = SLEEVE_OUT, SLEEVE_IN
        z0, z1 = 0.206, SLEEVE_TOP
        sleeves += [bx(sx - o, sx + o, sy - o, sy - i, z0, z1), bx(sx - o, sx + o, sy + i, sy + o, z0, z1), bx(sx - o, sx - i, sy - i, sy + i, z0, z1), bx(sx + i, sx + o, sy - i, sy + i, z0, z1)]
    # the outer shield is kept; its top 0.246 -> 0.262 (as the inner wall): at 0.246 the lifted cheek (lower edge 0.2467 at the rear end) would leave it
    skirts = [bx(1.080, 1.540, 0.143, 0.145, Z4_BASE, INNER_WALL_TOP), bx(1.080, 1.540, -0.145, -0.143, Z4_BASE, INNER_WALL_TOP)]
    iw = INNER_WALL
    inner = [bx(*iw['x'], iw['y'][0], iw['y'][1], Z4_BASE, INNER_WALL_TOP), bx(*iw['x'], -iw['y'][1], -iw['y'][0], Z4_BASE, INNER_WALL_TOP)]
    # T-038: the cockpit front ramp (fixed): x 0.940..1.055, |y| <= 0.100, bottom 0.200 (it stands on the tub top), the top rising straight from 0.200 to 0.250; 2 mm in front of the halo front sleeve (x 1.057)
    ramp = side_plate([(RAMP['x'][0], RAMP['z0']), (RAMP['x'][1], RAMP['z0']), (RAMP['x'][1], RAMP['top'])], -RAMP['hw'], RAMP['hw'])
    parts.append(Part('Z4_FIXED', 'Z4', blocks(*rim, *posts, *sleeves, *skirts, *inner, ramp), mat='fixed'))
    hx0, hx1 = HOOD_X
    cheeks = sym(hx0, hx1, HOOD_SIDE_Y[0], HOOD_SIDE_Y[1], Z4_BASE, HOOD_TOP)
    hems = sym(hx0, hx1, HOOD_SIDE_Y[0], HOOD_SIDE_Y[1], Z4_BASE, Z4_BASE + HOOD_HEM)        # the hem is inside the cheek's volume: it is the cheek's lower 0.008; kept as its own block so the receipt can name it
    fair_top = bx(1.440, 1.540, -0.119, 0.119, HOOD_TOP - 0.012, HOOD_TOP)                   # v8: |y| <= 0.125; narrowed to 0.119 so that it clears the inner wall (|y| 0.120)
    parts.append(Part('Z4A', 'Z4', blocks(*cheeks, *hems, fair_top), fixed=False, kind='rotate', axis_point=Z4A_AXIS_POINT, axis_dir=(0, 1, 0), angle=-Z4A_ANGLE, dur=0.18, mat='moving',
                      note='rotation about +y by a negative angle lifts the rear end (x > axis) in this right-handed design frame; verified in pose_check'))
    t = TOWER
    xa, xb = t['x']
    body = [bx(xa + t['mouth_depth'], xb, -t['hw'], t['hw'], t['z0'], t['top']),                                         # the tower body, with the intake mouth recessed 10 mm into its front face
            bx(xa, xa + t['mouth_depth'], t['hw'] - 0.012, t['hw'], t['z0'], t['top']), bx(xa, xa + t['mouth_depth'], -t['hw'], -t['hw'] + 0.012, t['z0'], t['top']),      # side lips of the mouth
            bx(xa, xa + t['mouth_depth'], -t['hw'] + 0.012, t['hw'] - 0.012, t['z0'], t['z0'] + 0.020),                      # lower lip (in the well)
            bx(xa, xa + t['mouth_depth'], -t['hw'] + 0.012, t['hw'] - 0.012, t['top'] - 0.020, t['top'])]                      # upper lip
    parts.append(Part('Z4B', 'Z4', blocks(*body), fixed=False, kind='slide', direction=(0, 0, 1), travel=Z4B_TRAVEL, dur=0.18, mat='moving'))
    zr0, zr1 = HALO_Z_STOWED
    pts = [(1.067, 0.0), (1.350, 0.108), (1.350, -0.108)]
    ring = []
    for (a, b) in ((0, 1), (1, 2), (2, 0)):
        ring.append(bar_between((pts[a][0], pts[a][1], 0.5 * (zr0 + zr1)), (pts[b][0], pts[b][1], 0.5 * (zr0 + zr1)), 0.012))
    legs = [bx(sx - LEG_HALF, sx + LEG_HALF, sy - LEG_HALF, sy + LEG_HALF, 0.207, zr0 + 0.003) for (sx, sy) in pts]
    parts.append(Part('Z4C', 'Z4', blocks(*ring, *legs), fixed=False, kind='slide', direction=(0, 0, 1), travel=Z4C_TRAVEL, dur=0.14, mat='moving'))
    return parts


def bar_between(p, q, w):
    """a square-section bar of width w from point p to point q (a closed hexahedron: it is built by sweeping a square section, the section axes are kept horizontal/vertical)"""
    p = np.asarray(p, dtype=float)
    q = np.asarray(q, dtype=float)
    d = q - p
    L = np.linalg.norm(d)
    d = d / L
    up = np.array([0.0, 0.0, 1.0])
    side = np.cross(d, up)
    side = side / np.linalg.norm(side)
    h = w / 2
    corners = [(-h, -h), (h, -h), (h, h), (-h, h)]
    V = [p + side * a + up * b for a, b in corners] + [q + side * a + up * b for a, b in corners]
    Q = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    Tr = []
    for a_, b_, c_, d_ in Q:
        Tr += [(a_, b_, c_), (a_, c_, d_)]
    m = (np.array(V, dtype=float), np.asarray(Tr, dtype=np.int64))
    if F.volume(m) < 0:
        m = (m[0], m[1][:, ::-1].copy())
    return m


# ---------------------------------------------------------------- Z5  tail and rear wing   (T-037r1 rebuilt; T-038 step 1: wing 0.700 wide, swept blade struts, the dark slot)
# zone box x 1.700..2.115, |y| <= 0.370, z 0.020..0.356; interface x = 1.700
Z5A_TRAVEL = 0.062
SHELL_ST = [(1.700, 0.190, 0.050), (1.880, 0.1765, 0.050), (1.900, 0.175, 0.0592), (2.000, 0.1578, 0.105), (2.045, 0.150, 0.105)]     # (x, half width, bottom z); top z 0.150
SHELL_TOP = 0.150
SPINE = dict(x=(1.700, 1.935), hw=0.090, z=(0.150, 0.235))
DECK = dict(x=(1.925, 2.115), hw=0.265, z=(0.150, 0.176))
BASE = dict(x=(1.935, 2.055), hw=0.090, z=(0.176, 0.262))
SLOT = dict(x=(2.000, 2.115), hw=0.030, z=(0.150, 0.262))            # the dark slot (fixed): cut through the rear of the deck and of the wing base, its floor face is x 2.000
WELL_FLOOR_Z = 0.180                      # the blade wells in the wing base: floor 4 mm above the base bottom
BLADE_Y, BLADE_T, BLADE_CHORD, BLADE_SWEEP = 0.060, 0.012, 0.030, math.radians(20.0)      # blade centre |y| 0.060, thickness (y) 0.012, chord (x) 0.030, sweep 20 degrees (the upper end further back)
BLADE_X0 = 1.975                          # the lower end spans x 1.975..2.005
BLADE_Z = (0.1845, 0.2645)                # stowed: lower end / upper end (vertical height 0.080)
BLADE_SHIFT = (BLADE_Z[1] - BLADE_Z[0]) * math.tan(BLADE_SWEEP)       # the upper end lies this far further back (29.1 mm)
WELL_X = (BLADE_X0 - 0.002, BLADE_X0 + BLADE_CHORD + (BASE['z'][1] - BLADE_Z[0]) * math.tan(BLADE_SWEEP) + 0.002)     # the well follows the swept range of the blade inside the base (2 mm clear on both sides)
WELL_HALF_Y = BLADE_T / 2 + 0.002
WING = dict(x=(1.945, 2.045), hw=0.350, z=(0.2625, 0.288))        # r1: the wing bottom is 0.5 mm above the base top 0.262; T-038: 0.620 -> 0.700 wide
PLATE = dict(x=(1.930, 2.060), y=(0.351, 0.363), z=(0.216, 0.288))      # T-038: end plates |y| 0.351..0.363
FIN_X = (1.975, 2.045)                    # the fins x 1.975..2.045
FIN_T = 0.004
FIN_Z = (0.0245, 0.0285)                  # in the groove (floor z 0.024), 0.5 mm over its floor, top 1.5 mm under the floor top 0.030
Z5B_AXIS = (2.045, 0.0, 0.030)
FIN_Y = (-0.100, 0.0, 0.100)
FIN_W = 0.060


def blade(sd):
    """one swept blade strut: a parallelogram in (x, z) (chord 0.030 along x, the upper end 29.1 mm further back), extruded 0.012 in y at |y| 0.060"""
    z0, z1 = BLADE_Z
    poly = [(BLADE_X0, z0), (BLADE_X0 + BLADE_CHORD, z0), (BLADE_X0 + BLADE_CHORD + BLADE_SHIFT, z1), (BLADE_X0 + BLADE_SHIFT, z1)]
    ya, yb = BLADE_Y - BLADE_T / 2, BLADE_Y + BLADE_T / 2
    return side_plate(poly, *((ya, yb) if sd > 0 else (-yb, -ya)))


def build_z5():
    parts = []
    # the tail shell: a loft through the stations, bottom rising from x 1.880 to 0.105 at x 2.000 (the diffuser mouth), top 0.150
    shell = loft_rect([(x, hw, zb, SHELL_TOP) for (x, hw, zb) in SHELL_ST])
    spine = bx(*SPINE['x'], -SPINE['hw'], SPINE['hw'], *SPINE['z'])
    sx0, sx1 = SLOT['x']
    sh = SLOT['hw']
    dx0, dx1 = DECK['x']
    dh = DECK['hw']
    # the deck: whole in front of the slot (x < 2.000), and in two halves behind it (|y| 0.030..0.265); the slot floor face is x 2.000
    # (the part in front of the slot is cut at |y| 0.030 too, so that the slot floor face x 2.000 is a face of its own: it gets the third grey)
    deck = [bx(dx0, sx0, -sh, sh, *DECK['z']), bx(dx0, sx0, sh, dh, *DECK['z']), bx(dx0, sx0, -dh, -sh, *DECK['z']), bx(sx0, dx1, sh, dh, *DECK['z']), bx(sx0, dx1, -dh, -sh, *DECK['z'])]
    # the wing base x 1.935..2.055, |y| <= 0.090, z 0.176..0.262 with two blade wells: built as boxes round the wells; the slot cuts away |y| <= 0.030 behind x 2.000 (the wells at |y| 0.052..0.068 are not touched)
    bx0, bx1 = BASE['x']
    bz0, bz1 = BASE['z']
    wy0, wy1 = BLADE_Y - WELL_HALF_Y, BLADE_Y + WELL_HALF_Y          # 0.052 .. 0.068
    wx0, wx1 = WELL_X
    base = [bx(bx0, sx0, -sh, sh, bz0, bz1), bx(bx0, sx0, sh, wy0, bz0, bz1), bx(bx0, sx0, -wy0, -sh, bz0, bz1), bx(sx0, bx1, sh, wy0, bz0, bz1), bx(sx0, bx1, -wy0, -sh, bz0, bz1),         # centre rib: in front of the slot (cut at |y| 0.030 for the slot floor face) and two strips behind it
            bx(bx0, bx1, wy1, BASE['hw'], bz0, bz1), bx(bx0, bx1, -BASE['hw'], -wy1, bz0, bz1),                           # outer ribs
            bx(bx0, wx0, wy0, wy1, bz0, bz1), bx(wx1, bx1, wy0, wy1, bz0, bz1),                                          # front / back of the +y well
            bx(bx0, wx0, -wy1, -wy0, bz0, bz1), bx(wx1, bx1, -wy1, -wy0, bz0, bz1),                                      # front / back of the -y well
            bx(wx0, wx1, wy0, wy1, bz0, WELL_FLOOR_Z), bx(wx0, wx1, -wy1, -wy0, bz0, WELL_FLOOR_Z)]                      # well floors
    parts.append(Part('Z5_FIXED', 'Z5', blocks(*shell, spine, *deck, *base), mat='fixed'))
    # Z5A rear wing: one wing plate 0.700 wide, two end plates, two swept blades, one rigid piece
    wing = bx(*WING['x'], -WING['hw'], WING['hw'], *WING['z'])
    plates = [bx(*PLATE['x'], PLATE['y'][0], PLATE['y'][1], *PLATE['z']), bx(*PLATE['x'], -PLATE['y'][1], -PLATE['y'][0], *PLATE['z'])]
    blades = [blade(1), blade(-1)]
    parts.append(Part('Z5A', 'Z5', blocks(wing, *plates, *blades), fixed=False, kind='slide', direction=(0, 0, 1), travel=Z5A_TRAVEL, dur=0.10, mat='moving'))
    # Z5B diffuser fins (unchanged from r1)
    fins = [bx(FIN_X[0], FIN_X[1], cy - FIN_W / 2, cy + FIN_W / 2, FIN_Z[0], FIN_Z[1]) for cy in FIN_Y]
    parts.append(Part('Z5B', 'Z5', blocks(*fins), fixed=False, kind='rotate', axis_point=Z5B_AXIS, axis_dir=(0, 1, 0), angle=0.5 * math.pi, dur=0.10, mat='moving',
                      note='flip up 90 degrees about the rear-edge axis x 2.045, z 0.030: the fins lie forward of the axis, so +90 degrees about +y stands them up (z 0.030..0.100); verified numerically in the receipt'))
    return parts


# ---------------------------------------------------------------- poses
def chain(part, parts_by_name):
    """the part followed by its parents, root first"""
    out = [part]
    while out[0].parent is not None:
        out.insert(0, parts_by_name[out[0].parent])
    return out


def pose_of(name, s_by_name, parts_by_name):
    """mesh of the part `name` at the given parameters: s_by_name[n] in [0, 1] for every moving part n (default 0).  A part first follows the motions of its parents (root first), then its own."""
    part = parts_by_name[name]
    mesh = part.mesh
    ch = chain(part, parts_by_name)
    # apply own motion first, then the parent's, ... (the part is carried by its parents: its own displacement is expressed in the world frame after the parents moved)
    # A child that slides along the WORLD +z after being carried by the parent: carry first, then slide.
    for p in ch[:-1]:
        mesh = p.own_pose(mesh, s_by_name.get(p.name, 0.0))
    return part.own_pose(mesh, s_by_name.get(part.name, 0.0))


def all_parts():
    z = build_z1() + build_z2() + build_z3() + build_z4() + build_z5()
    return z, {p.name: p for p in z}
