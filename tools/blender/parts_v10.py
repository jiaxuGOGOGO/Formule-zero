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
import car_params_v10 as P
import frame_v10 as F
import tri_tools_v8 as T
import shell_tools_v10 as ST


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


# ---------------------------------------------------------------- Z1  nose and front wing   (T-038 step 2: the flap Z1B: 45 degree front bevel, side slits 8 mm, bottom slit 2 mm, a lip over its rear edge)
# zone box x 0..0.880, |y| <= 0.200, z 0.020..0.200; outer wing x 0.020..0.260, |y| 0.200..0.375; interface x = 0.880
Z1_MAIN = dict(x=(0.040, 0.250), hw=0.350, z=(0.022, 0.070), wall=0.008)
Z1A_TRAVEL = 0.042
NOSE_ST = [(0.0, 0.040, 0.048, 0.098), (0.300, 0.105, 0.055, 0.150), (0.880, 0.145, 0.020, 0.185)]      # (x, half width, z bottom, z top)
Z1B_X = (0.075, 0.300)                    # the tray x 0.075..0.300 (the flap stops 3 mm short of the tray rear wall)
Z1B_SIDE = 0.008                          # the tray side strips are 0.008 wide (their inner edge is the nose half width - 0.008)
Z1B_THICK = 0.010                         # tray depth below the nose back
Z1B_REAR_GAP = 0.003
Z1B_FRONT_GAP = 0.005
Z1B_BOTTOM_GAP = 0.0021                   # step 2: 0.6 -> 2.1 mm vertical (the tray floor is a 9.7 degree slope: 2.1 mm vertical = 2.07 mm normal; the plate is 0.010 - 0.0021 = 0.0079 thick)
Z1B_SLIT = 0.008                          # step 2: side slit 1.5 -> 8 mm
Z1B_FRONT_RISE = 0.038                    # the front edge goes up by 0.038 (unchanged)
Z1B_AXIS_DZ = 0.0006                      # the axis line is the v9 line: nose top at the rear edge - 0.010 + 0.0006 (unchanged: 'the axis stays')
Z1B_BEVEL = Z1B_THICK - Z1B_BOTTOM_GAP    # the 45 degree front bevel runs over the whole plate thickness: 8.0 mm in x and 8.0 mm in z (slant length 11.3 mm; the instruction's 12 mm does not fit a 8 mm plate)
Z1B_LIP = dict(x0=0.285, t=0.0015)        # the lip of the fixed nose back over the flap's rear tongue: x 0.285..0.300, 1.5 mm thick, flush with the nose back
Z1B_TONGUE = dict(step_x=0.281, dip=0.0055)   # the flap's rear tongue (x 0.281..0.297) is 5.5 mm lower than the nose back: it slides under the lip
Z1_WING_IN = 0.082


def nose_top(x):
    """top line of the nose cone at x (piecewise linear through the sections)"""
    (xa, _, _, za), (xb, _, _, zb), (xc, _, _, zc) = NOSE_ST
    return za + (zb - za) * x / (xb - xa) if x <= xb else zb + (zc - zb) * (x - xb) / (xc - xb)


def nose_hw(x):
    (xa, ha, _, _), (xb, hb, _, _), (xc, hc, _, _) = NOSE_ST
    return ha + (hb - ha) * x / (xb - xa) if x <= xb else hb + (hc - hb) * (x - xb) / (xc - xb)


def flap_hw(x):
    return nose_hw(x) - Z1B_SIDE - Z1B_SLIT


def z1b_geometry():
    """x0, x1 (front top edge, rear edge), half width at both, nose top at both"""
    x0, x1 = Z1B_X[0] + Z1B_FRONT_GAP, Z1B_X[1] - Z1B_REAR_GAP
    return x0, x1, flap_hw(x0), flap_hw(x1), nose_top(x0), nose_top(x1)


def z1b_mesh():
    """the flap: a plate 8.0 mm thick parallel to the nose back (plan view a trapezoid, half width = nose half width - 0.016).  The front face is a 45 degree bevel: the top front edge at x0 = 0.080,
    the bottom front edge at x0 + 0.008.  Behind x 0.281 the plate is a tongue 2.5 mm thick (its top 5.5 mm under the nose back) that runs under the lip of the fixed nose back."""
    x0, x1, _, _, _, _ = z1b_geometry()
    t = Z1B_BEVEL
    xs = Z1B_TONGUE['step_x']

    def zt(x):
        return nose_top(x)

    def zb(x):
        return nose_top(x) - Z1B_THICK + Z1B_BOTTOM_GAP
    front = [(x0 + t, -flap_hw(x0 + t), zb(x0 + t)), (x0 + t, flap_hw(x0 + t), zb(x0 + t)), (x0, flap_hw(x0), zt(x0)), (x0, -flap_hw(x0), zt(x0))]

    def sec(x, top):
        h = flap_hw(x)
        return [(x, -h, zb(x)), (x, h, zb(x)), (x, h, top), (x, -h, top)]
    main = ST.loft3d([front, sec(xs, zt(xs))])
    dip = Z1B_TONGUE['dip']
    tongue = ST.loft3d([sec(xs - 0.001, zt(xs - 0.001) - dip), sec(x1, zt(x1) - dip)])
    return F.merge([main, tongue])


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
    blocks_nose += loft_rect([sec(0.0), sec(zx[0])])
    lowered = [(x, hw, zb, zt - Z1B_THICK) for (x, hw, zb, zt) in (sec(zx[0]), sec(zx[1]))]
    blocks_nose += loft_rect(lowered)
    x0, x1, hw0, hw1, t0, t1 = z1b_geometry()
    for sd in (1, -1):
        blocks_nose.append(strip2(zx[0], zx[1], nose_hw(zx[0]) - Z1B_SIDE, nose_hw(zx[1]) - Z1B_SIDE, nose_hw(zx[0]), nose_hw(zx[1]), sd, nose_top(zx[0]), nose_top(zx[1])))
    blocks_nose += loft_rect([sec(zx[1]), sec(0.880)])
    # the lip: from x 0.285 into the rear wall (x 0.301), 1.5 mm thick under the nose back line, as wide as the tray (1 mm into the side strips)
    lx0, lx1 = Z1B_LIP['x0'], zx[1] + 0.001
    lip = wedge_plate_trap(lx0, lx1, nose_hw(lx0) - Z1B_SIDE + 0.001, nose_hw(lx1) - Z1B_SIDE + 0.001, nose_top(lx0) - Z1B_LIP['t'], nose_top(lx0), nose_top(lx1) - Z1B_LIP['t'], nose_top(lx1))
    parts.append(Part('Z1_FIXED', 'Z1', blocks(*blocks_nose, lip, *main_wing_box()), mat='fixed'))
    ang = math.asin(Z1B_FRONT_RISE / (x1 - x0))
    zax = t1 - Z1B_THICK + Z1B_AXIS_DZ
    parts.append(Part('Z1B', 'Z1', blocks(z1b_mesh()), fixed=False, kind='rotate', axis_point=(x1, 0.0, zax), axis_dir=(0, 1, 0), angle=ang, dur=0.14, mat='moving',
                      note='the plate turns about its rear-edge transverse axis (x 0.297, the v9 line); the front edge lies in front of the axis, so a positive angle about +y lifts it; the angle is asin(0.038 / chord)'))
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


# ---------------------------------------------------------------- Z3  side pods   (T-038 step 2: waist 0.258 -> 0.212, R 0.030 shoulder, rounded front corner, rear bulkhead)  one set per side
# zone box x 0.900..1.700, |y| 0.145..0.375, z 0.030..0.230; interface y = 0.145
Z3_X = (0.900, 1.6995)       # the top corner x 1.6995 (the tail shell front face is at x 1.700: 0.5 mm clear)
Z3A_TRAVEL = 0.080
Z3_TOP_STOWED = 0.145
Z3_TOP_DEPLOYED = Z3_TOP_STOWED + Z3A_TRAVEL                 # 0.225
Z3_BOTTOM_STOWED = 0.0305                                    # 0.5 mm over the floor top 0.030
Z3_BOTTOM_DEPLOYED = Z3_BOTTOM_STOWED + Z3A_TRAVEL           # 0.1105
Z3_SKIN = P.Z3_SKIN
Z3_SKIN_TAIL = P.Z3_SKIN_TAIL
Z3_WALL = 0.010
CORE_GAP = 0.004
Z3_FLANGE_W = 0.018                                          # the inward flange along the lower edge, from x 0.920 (behind the front round) to x 1.640
Z3_FLANGE_T = 0.004
Z3_FLANGE_X = (0.920, 1.640)
Z3_SWEEP_BOTTOM_X, Z3_SWEEP_TOP_X = 1.640, 1.6995            # swept-back end: the bottom edge rises from x 1.640 to 1.6995 (to 4 mm under the shoulder start; v9: to the top)
Z3_SHOULDER_R = 0.030                                        # step 2: the outer wall is vertical up to 'top - 0.030', then an R 0.030 arc into the top plate
Z3_SHOULDER_STEPS = 6
Z3_TOP_T = 0.0035                                            # top plate thickness (the arc's inner face is an ellipse 0.020 x 0.0265: the wall 0.010 thins to the plate 0.0035)
Z3_PLATE_IN = 0.146
Z3_CHAMFER = 0.012                                           # the front edge of the top plate: 12 mm x 45 degrees (x 0.900..0.912)
Z3B_TRAVEL = 0.090
CORE_X = (0.912, 1.618)                                      # step 2: the core front face moves back 12 mm, behind the chamfer and the front round of the shell (the R 0.030 shoulder would cut the core's top outer corner in front of x 0.912)
CORE_Y = (0.146, 0.230)
CORE_Z = (0.030, 0.135)
INTAKE_W, INTAKE_H = 0.060, 0.070
INTAKE_CY, INTAKE_CZ = 0.181, 0.5 * (CORE_Z[0] + CORE_Z[1])  # as v9 (accepted)
HOLE_X = (0.912, 1.081)
BULK = dict(x=(1.620, 1.628), y0=0.1455, above=0.006)         # the rear bulkhead of the shell: its face looking backwards is x 1.628 (third grey). T-038 step 2 formal change 3: inner edge |y| 0.147 -> 0.1455 (1.5 mm towards the car centre, 0.5 mm static gap to the skeleton side |y| 0.145; was 2.0 mm, a see-through slit)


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
    return P.skin_hw(x)


def skin_o(x):
    return P.skin_out(x)


def zt_eff(x):
    """top of the shell at x (stowed): 0.145, but the front 12 mm are chamfered 45 degrees down to 0.133 at x 0.900"""
    return Z3_TOP_STOWED - max(0.0, Z3_CHAMFER - (x - Z3_X[0]))


def zb_eff(x):
    zb, zt = Z3_BOTTOM_STOWED, Z3_TOP_STOWED
    if x <= Z3_SWEEP_BOTTOM_X:
        return zb
    f = (x - Z3_SWEEP_BOTTOM_X) / (Z3_SWEEP_TOP_X - Z3_SWEEP_BOTTOM_X)
    return zb + (zt - Z3_SHOULDER_R - zb) * f


def shell_profile(x):
    """closed (y, z) loop of the shell wall + shoulder + top plate at x, right side (y > 0): outer wall up, outer arc R 0.030, top plate to |y| 0.146, inner ellipse (0.020 x 0.0265) back down, inner wall"""
    s, zt, zb = skin_o(x), zt_eff(x), zb_eff(x)
    R, NA = Z3_SHOULDER_R, Z3_SHOULDER_STEPS
    pts = [(s - Z3_WALL, zb), (s, zb)]
    for k in range(NA + 1):
        th = math.radians(90.0 * k / NA)
        pts.append((s - R + R * math.cos(th), zt - R + R * math.sin(th)))
    pts.append((Z3_PLATE_IN, zt))
    pts.append((Z3_PLATE_IN, zt - Z3_TOP_T))
    for k in range(NA, -1, -1):
        th = math.radians(90.0 * k / NA)
        pts.append((s - R + (R - Z3_WALL) * math.cos(th), zt - R + (R - Z3_TOP_T) * math.sin(th)))
    return pts


def shell_stations():
    xs = [P.corner_x(k) for k in range(P.Z3_CORNER_STEPS + 1)] + [Z3_X[0] + Z3_CHAMFER]
    xs = sorted(set(round(x, 9) for x in xs)) + [1.050, 1.150, 1.629, Z3_SWEEP_BOTTOM_X, Z3_SWEEP_TOP_X]
    return xs


def core_out(x, hy1):
    """core outer face |y|: skin - 0.0225 (4 mm + 0.5 mm normal clearance to the deployed flange); in front of the hole end never less than the hole outer edge + 1.5 mm"""
    v = min(0.230, skin(x) - Z3_FLANGE_W - CORE_GAP - 0.0005, skin_o(x) - 0.010 - 0.0045)
    return max(v, hy1 + 0.0015) if x <= HOLE_X[1] + 1e-9 else v


def extrude_top(poly, z0, ztop):
    """a simple polygon in (x, y) extruded from z0 up to a top plane z = ztop(x) (callable) or a number; closed, outward"""
    poly = F.clean_polygon(poly)
    n = len(poly)
    area = sum(poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1] for i in range(n)) / 2
    if area < 0:
        poly = poly[::-1]
    zt = ztop if callable(ztop) else (lambda x: ztop)
    V = np.array([(p[0], p[1], z0) for p in poly] + [(p[0], p[1], zt(p[0])) for p in poly], dtype=float)
    Tr = []
    for i in range(n):
        j = (i + 1) % n
        Tr += [(i, j, n + j), (i, n + j, n + i)]
    for (a, b, c) in F._ear_clip(poly):
        Tr.append((a, c, b))
        Tr.append((n + a, n + b, n + c))
    return V, np.asarray(Tr, dtype=np.int64)


def build_z3():
    parts = []
    R_ = P.Z3_CORNER_STEPS
    for sd, side in ((1, 'L'), (-1, 'R')):
        def Y(a, b):
            return (min(sd * a, sd * b), max(sd * a, sd * b))
        cx0, cx1 = CORE_X
        cy0 = CORE_Y[0]
        cz0, cz1 = CORE_Z
        hy0, hy1 = INTAKE_CY - INTAKE_W / 2, INTAKE_CY + INTAKE_W / 2
        hz0, hz1 = INTAKE_CZ - INTAKE_H / 2, INTAKE_CZ + INTAKE_H / 2
        hx0, hx1 = HOLE_X
        ks2 = [cx0] + [x for x, _ in Z3_SKIN if cx0 < x < hx1] + [hx1]
        ks_back = [hx1] + [x for x, _ in Z3_SKIN if hx1 < x < cx1] + [cx1]
        co = lambda x: core_out(x, hy1)
        core = [bx(cx0, hx1, *Y(cy0, hy0), cz0, cz1),                                                                           # hole inner wall
                extrude_top([(x, sd * hy1) for x in ks2] + [(x, sd * co(x)) for x in ks2][::-1], cz0, cz1),                    # hole outer wall (follows the shell)
                bx(cx0, hx1, *Y(hy0, hy1), cz0, hz0), bx(cx0, hx1, *Y(hy0, hy1), hz1, cz1),                                      # below / above the hole
                extrude_top([(x, sd * cy0) for x in ks_back] + [(x, sd * co(x)) for x in ks_back][::-1], cz0, cz1)]            # the solid core behind the hole
        parts.append(Part('Z3_FIXED_' + side, 'Z3', blocks(*core), mat='fixed'))
        # the shell: one loft through the profile stations
        xs = shell_stations()
        shell = ST.loft3d([[(x, sd * y, z) for (y, z) in shell_profile(x)] for x in xs])
        # the lower flange (inward, 18 x 4 mm, 2 mm overlap into the wall): x 0.920..1.640
        fx = [Z3_FLANGE_X[0], 1.050, 1.150, 1.629, Z3_FLANGE_X[1]]
        zb = Z3_BOTTOM_STOWED
        flange = ST.loft3d([[(x, sd * (skin(x) - Z3_FLANGE_W), zb), (x, sd * (skin(x) - Z3_WALL + 0.002), zb), (x, sd * (skin(x) - Z3_WALL + 0.002), zb + Z3_FLANGE_T), (x, sd * (skin(x) - Z3_FLANGE_W), zb + Z3_FLANGE_T)] for x in fx])
        # the rear bulkhead x 1.620..1.628: |y| from BULK['y0'] (0.1455 since formal change 3; 0.147 in the corrective-1 baseline) to the shell inner face (3 mm overlap into the wall and the shoulder), z from the lower edge + 0.006 to the top plate
        xb0, xb1 = BULK['x']
        s = skin(0.5 * (xb0 + xb1))
        zt = Z3_TOP_STOWED
        R, NA = Z3_SHOULDER_R, Z3_SHOULDER_STEPS
        poly = [(BULK['y0'], zb + BULK['above']), (s - Z3_WALL + 0.003, zb + BULK['above'])]
        for k in range(NA + 1):
            th = math.radians(90.0 * k / NA)
            poly.append((s - R + (R - Z3_WALL + 0.003) * math.cos(th), zt - R + (R - Z3_TOP_T + 0.003) * math.sin(th)))
        poly.append((BULK['y0'], zt - 0.0005))
        bulk = ST.loft3d([[(x, sd * y, z) for (y, z) in poly] for x in (xb0, xb1)])
        parts.append(Part('Z3A_' + side, 'Z3', blocks(shell, flange, bulk), fixed=False, kind='slide', direction=(0, 0, 1), travel=Z3A_TRAVEL, dur=0.18, mat='moving'))
        cover = bx(CORE_X[0], 0.990, *Y(hy0 + 0.002, hy1 - 0.002), hz0 + 0.002, hz1 - 0.002)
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
RAMP = dict(x=(0.900, 1.055), hw=0.100, z0=0.200, top=0.266, segs=8)      # step 2: the cockpit front ramp: ONE smooth curve z(u) = a u + b u^2, u = x - 0.900, 0.200 at x 0.900 to 0.266 at x 1.055, slope 11 degrees at the start and 35 degrees at the end
RAMP_A = math.tan(math.radians(11.0))
RAMP_B = ((0.266 - 0.200) - RAMP_A * 0.155) / 0.155 ** 2     # the quadratic term that makes the end height exactly 0.266 (the end slope then follows: a + 2 b L)
HEADREST = dict(x=(1.548, 1.560), hw=0.114, z=(0.206, 0.280))                # step 2: the head-rest wall (fixed), stands on the rear rim strip of the cockpit, between the cheeks (|y| <= 0.114: the inner edge of the rim is 0.114)
# the intake tower Z4B (r1): its own part, no parent.  x 1.582..1.658, |y| <= 0.060; stowed z 0.135..0.2655 (the lower part in the well), slides +z 0.090, deployed top 0.3555
FINX, FINZ0, FINTOP, FINT = (1.658 - 0.001, 1.900), 0.1655, (0.2655, 0.1755), 0.008     # the fin overlaps the tower rear wall by 1 mm (one rigid piece)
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
    rx0, rx1 = RAMP['x']
    arc = [(rx0 + (rx1 - rx0) * k / RAMP['segs'], RAMP['z0'] + RAMP_A * (rx1 - rx0) * k / RAMP['segs'] + RAMP_B * ((rx1 - rx0) * k / RAMP['segs']) ** 2) for k in range(RAMP['segs'] + 1)]
    ramp = side_plate([(rx0, RAMP['z0']), (rx1, RAMP['z0'])] + arc[::-1], -RAMP['hw'], RAMP['hw'])
    hr = HEADREST
    headrest = bx(hr['x'][0], hr['x'][1], -hr['hw'], hr['hw'], hr['z'][0], hr['z'][1])
    parts.append(Part('Z4_FIXED', 'Z4', blocks(*rim, *posts, *sleeves, *skirts, *inner, ramp, headrest), mat='fixed'))
    hx0, hx1 = HOOD_X
    cheeks = sym(hx0, hx1, HOOD_SIDE_Y[0], HOOD_SIDE_Y[1], Z4_BASE, HOOD_TOP)
    hems = sym(hx0, hx1, HOOD_SIDE_Y[0], HOOD_SIDE_Y[1], Z4_BASE, Z4_BASE + HOOD_HEM)        # the hem is inside the cheek's volume: it is the cheek's lower 0.008; kept as its own block so the receipt can name it
    fair_top = side_plate([(1.440, HOOD_TOP - 0.012), (1.540, HOOD_TOP - 0.012 + 0.020), (1.540, HOOD_TOP + 0.020), (1.440, HOOD_TOP)], -0.119, 0.119)      # step 2: the top face rises straight from 0.268 at x 1.440 to 0.288 at x 1.540 (the thickness 0.012 stays)
    parts.append(Part('Z4A', 'Z4', blocks(*cheeks, *hems, fair_top), fixed=False, kind='rotate', axis_point=Z4A_AXIS_POINT, axis_dir=(0, 1, 0), angle=-Z4A_ANGLE, dur=0.18, mat='moving',
                      note='rotation about +y by a negative angle lifts the rear end (x > axis) in this right-handed design frame; verified in pose_check'))
    t = TOWER
    xa, xb = t['x']
    body = [bx(xa + t['mouth_depth'], xb, -t['hw'], t['hw'], t['z0'], t['top']),                                         # the tower body, with the intake mouth recessed 10 mm into its front face
            bx(xa, xa + t['mouth_depth'], t['hw'] - 0.012, t['hw'], t['z0'], t['top']), bx(xa, xa + t['mouth_depth'], -t['hw'], -t['hw'] + 0.012, t['z0'], t['top']),      # side lips of the mouth
            bx(xa, xa + t['mouth_depth'], -t['hw'] + 0.012, t['hw'] - 0.012, t['z0'], t['z0'] + 0.020),                      # lower lip (in the well)
            bx(xa, xa + t['mouth_depth'], -t['hw'] + 0.012, t['hw'] - 0.012, t['top'] - 0.020, t['top'])]                      # upper lip
    # step 2: the shark fin, part of the tower (rides with it): thickness 0.008 (|y| <= 0.004), x 1.658..1.900; the top line falls straight from 0.2655 at x 1.658 to 0.1755 at x 1.900, the bottom is flat at 0.1655 (stowed)
    fin = side_plate([(FINX[0], FINZ0), (FINX[1], FINZ0), (FINX[1], FINTOP[1]), (FINX[0], FINTOP[0])], -FINT / 2, FINT / 2)
    parts.append(Part('Z4B', 'Z4', blocks(*body, fin), fixed=False, kind='slide', direction=(0, 0, 1), travel=Z4B_TRAVEL, dur=0.18, mat='moving'))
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


# ---------------------------------------------------------------- Z5  tail and rear wing   (T-038 step 2: narrow raised slot with chamfers, R 0.030 diffuser edge, blades |y| 0.075 swept 35 degrees, the ridge and the fin slot)
# zone box x 1.660..2.115, |y| <= 0.370, z 0.020..0.356; interface x = 1.700 (the ridge starts at 1.662)
Z5A_TRAVEL = 0.062
SHELL_ST = [(1.700, 0.190, 0.050), (1.880, 0.1765, 0.050), (1.900, 0.175, 0.0592), (2.000, 0.1578, 0.105), (2.045, 0.150, 0.105)]     # (x, half width, bottom z); top z 0.150
SHELL_TOP = 0.150
SHELL_R = 0.030                           # step 2: the bottom line (flat, up-slope, flat) gets R 0.030 arcs at both bends (x 1.880 and x 2.000)
SHELL_ARC_SEGS = 5
SPINE = dict(x=(1.700, 1.935), hw=0.090, z=(0.150, 0.235))
RIDGE = dict(x=(1.662, 1.937), z=(0.235, 0.262), hw_lo=0.090, hw_hi=0.045)       # step 2: the dorsal ridge, a trapezoid section; its rear end lies 2 mm inside the wing base (x 1.935)
FIN_SLOT = P.FIN_SLOT                     # |y| <= 0.006, x 1.656..1.904, floor z 0.160: cut through the tub top, the platform, the middle spine and the ridge
DECK = dict(x=(1.925, 2.115), hw=0.265, z=(0.150, 0.176))
BASE = dict(x=(1.935, 2.055), hw=0.090, z=(0.176, 0.262))
SLOT = dict(x=(2.000, 2.115), hw=0.024, z=(0.170, 0.262), chamfer=0.008)         # step 2: 0.030 -> 0.024 wide, floor 0.150 -> 0.170 (the deck underneath stays); the four edges of the notch in the wing base get 8 mm x 45 degrees
WELL_FLOOR_Z = 0.180
BLADE_Y, BLADE_T, BLADE_CHORD, BLADE_SWEEP = 0.075, 0.012, 0.030, math.radians(35.0)      # step 2: centre |y| 0.060 -> 0.075, sweep 20 -> 35 degrees
BLADE_X0 = 1.955                          # the lower end spans x 1.955..1.985 (v9 1.975..2.005)
BLADE_Z = (0.1845, 0.2645)                # unchanged: vertical length 0.080
BLADE_SHIFT = (BLADE_Z[1] - BLADE_Z[0]) * math.tan(BLADE_SWEEP)       # the upper end lies this far further back (56.0 mm)
WELL_X = (BLADE_X0 - 0.002, BLADE_X0 + BLADE_CHORD + (BASE['z'][1] - BLADE_Z[0]) * math.tan(BLADE_SWEEP) + 0.002)
WELL_HALF_Y = BLADE_T / 2 + 0.002
WING = dict(x=(1.945, 2.045), hw=0.350, z=(0.2625, 0.288))
PLATE = dict(x=(1.930, 2.060), y=(0.351, 0.363), z=(0.216, 0.288))
FIN_X = (1.975, 2.045)
FIN_T = 0.004
FIN_Z = (0.0245, 0.0285)
Z5B_AXIS = (2.045, 0.0, 0.030)
FIN_Y = (-0.100, 0.0, 0.100)
FIN_W = 0.060


def blade(sd):
    """one swept blade strut: a parallelogram in (x, z) (chord 0.030 along x, the upper end 56.0 mm further back), extruded 0.012 in y at |y| 0.075"""
    z0, z1 = BLADE_Z
    poly = [(BLADE_X0, z0), (BLADE_X0 + BLADE_CHORD, z0), (BLADE_X0 + BLADE_CHORD + BLADE_SHIFT, z1), (BLADE_X0 + BLADE_SHIFT, z1)]
    ya, yb = BLADE_Y - BLADE_T / 2, BLADE_Y + BLADE_T / 2
    return side_plate(poly, *((ya, yb) if sd > 0 else (-yb, -ya)))


def _fillet(p0, c, p2, r, n):
    """the arc of radius r that joins the straight lines p0-c and c-p2 (2D points), as n+1 points from the tangent point on p0-c to the one on c-p2"""
    p0, c, p2 = np.asarray(p0, float), np.asarray(c, float), np.asarray(p2, float)
    d1 = (c - p0) / np.linalg.norm(c - p0)
    d2 = (p2 - c) / np.linalg.norm(p2 - c)
    turn = math.acos(max(-1.0, min(1.0, float(d1 @ d2))))
    t = r * math.tan(turn / 2)
    a, b = c - d1 * t, c + d2 * t
    sgn = 1.0 if (d1[0] * d2[1] - d1[1] * d2[0]) > 0 else -1.0
    nrm = np.array([-d1[1], d1[0]]) * sgn
    o = a + nrm * r
    a0 = math.atan2(*(a - o)[::-1])
    out = []
    for k in range(n + 1):
        ang = a0 + sgn * turn * k / n
        out.append(o + r * np.array([math.cos(ang), math.sin(ang)]))
    return out


def shell_bottom_profile():
    """(x, bottom z) polyline of the tail shell with the R 0.030 arcs: flat 0.050 to x 1.880, the up-slope to (2.000, 0.105), flat to 2.045"""
    pts = [(1.700, 0.050), (1.880, 0.050), (2.000, 0.105), (2.045, 0.105)]
    out = [pts[0]]
    for k in (1, 2):
        out += [tuple(p) for p in _fillet(pts[k - 1], pts[k], pts[k + 1], SHELL_R, SHELL_ARC_SEGS)]
    out.append(pts[-1])
    return out


def shell_hw(x):
    xs = [s[0] for s in SHELL_ST]
    return float(np.interp(x, xs, [s[1] for s in SHELL_ST]))


def tail_shell_stations():
    return [(x, shell_hw(x), zb, SHELL_TOP) for (x, zb) in shell_bottom_profile()]


def build_z5():
    parts = []
    shell = loft_rect(tail_shell_stations())
    sx0, sx1 = SLOT['x']
    sh = SLOT['hw']
    ch = SLOT['chamfer']
    fs = FIN_SLOT
    spx0, spx1 = SPINE['x']
    sph = SPINE['hw']
    spz0, spz1 = SPINE['z']
    # the middle spine x 1.700..1.935, cut by the fin slot |y| <= 0.006 (x up to 1.904, floor 0.160)
    spine = [bx(spx0, spx1, fs['hw'], sph, spz0, spz1), bx(spx0, spx1, -sph, -fs['hw'], spz0, spz1), bx(spx0, fs['x'][1], -fs['hw'], fs['hw'], spz0, fs['floor']), bx(fs['x'][1], spx1, -fs['hw'], fs['hw'], spz0, spz1)]
    # the ridge: a trapezoid section along x; two halves where the fin slot is, one piece behind it
    rx0, rx1 = RIDGE['x']
    rz0, rz1 = RIDGE['z']
    lo, hi = RIDGE['hw_lo'], RIDGE['hw_hi']
    half_r = [(fs['hw'], rz0), (lo, rz0), (hi, rz1), (fs['hw'], rz1)]
    half_l = [(-fs['hw'], rz0), (-fs['hw'], rz1), (-hi, rz1), (-lo, rz0)]
    full = [(-lo, rz0), (lo, rz0), (hi, rz1), (-hi, rz1)]
    ridge = [ST.loft3d([[(x, y, z) for (y, z) in half_r] for x in (rx0, fs['x'][1])]), ST.loft3d([[(x, y, z) for (y, z) in half_l] for x in (rx0, fs['x'][1])]),
             ST.loft3d([[(x, y, z) for (y, z) in full] for x in (fs['x'][1], rx1)])]
    dx0, dx1 = DECK['x']
    dh = DECK['hw']
    dz0, dz1 = DECK['z']
    zs = SLOT['z'][0]                                          # 0.170: the slot floor in the deck
    # the deck: in front of the slot a centre piece (|y| <= 0.024) in two stacked boxes (so that the part of the slot back wall in the deck is a face of its own), the two sides full; behind x 2.000 the centre is only z 0.150..0.170
    deck = [bx(dx0, sx0, -sh, sh, dz0, zs), bx(dx0, sx0, -sh, sh, zs, dz1),
            bx(dx0, sx0, sh, dh, dz0, dz1), bx(dx0, sx0, -dh, -sh, dz0, dz1),
            bx(sx0, dx1, -sh, sh, dz0, zs),
            bx(sx0, dx1, sh, dh, dz0, zs), bx(sx0, dx1, sh, dh, zs, dz1), bx(sx0, dx1, -dh, -sh, dz0, zs), bx(sx0, dx1, -dh, -sh, zs, dz1)]
    # the wing base x 1.935..2.055, |y| <= 0.090, z 0.176..0.262: centre rib in front of the slot, the strips between the slot and the blade wells (behind x 2.000 a loft with the four chamfered edges), wells, outer ribs
    bx0, bx1 = BASE['x']
    bz0, bz1 = BASE['z']
    wy0, wy1 = BLADE_Y - WELL_HALF_Y, BLADE_Y + WELL_HALF_Y
    wx0, wx1 = WELL_X
    base = [bx(bx0, sx0, -sh, sh, bz0, bz1),
            bx(bx0, sx0, sh, wy0, bz0, bz1), bx(bx0, sx0, -wy0, -sh, bz0, bz1),
            bx(bx0, bx1, wy1, BASE['hw'], bz0, bz1), bx(bx0, bx1, -BASE['hw'], -wy1, bz0, bz1),
            bx(bx0, wx0, wy0, wy1, bz0, bz1), bx(wx1, bx1, wy0, wy1, bz0, bz1), bx(bx0, wx0, -wy1, -wy0, bz0, bz1), bx(wx1, bx1, -wy1, -wy0, bz0, bz1),
            bx(wx0, wx1, wy0, wy1, bz0, WELL_FLOOR_Z), bx(wx0, wx1, -wy1, -wy0, bz0, WELL_FLOOR_Z)]
    # the strip between the slot and the well behind x 2.000: the slot side moves out by 8 mm over the last 8 mm (x 2.047..2.055: the vertical edge), the top edge is cut 8 x 45 degrees
    xa, xb = sx0, bx1 - ch

    def prof(shift):
        a = sh + shift
        return [(a, bz0), (wy0, bz0), (wy0, bz1), (a + ch, bz1), (a, bz1 - ch)]
    for sd in (1, -1):
        loops = [[(x, sd * y, z) for (y, z) in prof(sf)] for x, sf in ((xa, 0.0), (xb, 0.0), (bx1, ch))]
        base.append(ST.loft3d(loops))
    parts.append(Part('Z5_FIXED', 'Z5', blocks(*shell, *spine, *ridge, *deck, *base), mat='fixed'))
    wing = bx(*WING['x'], -WING['hw'], WING['hw'], *WING['z'])
    plates = [bx(*PLATE['x'], PLATE['y'][0], PLATE['y'][1], *PLATE['z']), bx(*PLATE['x'], -PLATE['y'][1], -PLATE['y'][0], *PLATE['z'])]
    blades = [blade(1), blade(-1)]
    parts.append(Part('Z5A', 'Z5', blocks(wing, *plates, *blades), fixed=False, kind='slide', direction=(0, 0, 1), travel=Z5A_TRAVEL, dur=0.10, mat='moving'))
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
