"""parts_v8.py -- T-037: the five zones: fixed parts and the 14 moving parts of the hidden-transformer grey model.  Design coordinates; every mesh is built in its STOWED pose.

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
import car_params_v8 as P
import frame_v8 as F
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


# ---------------------------------------------------------------- Z1  nose and front wing   (box x 0..0.880, |y| <= 0.200, z 0.020..0.200; outer wing x 0.020..0.260, |y| 0.200..0.375; interface x = 0.880)
Z1_MAIN = dict(x=(0.040, 0.250), hw=0.350, z=(0.022, 0.070), wall=0.008)
Z1A_TRAVEL = 0.042
Z1B_TRAVEL = 0.032


def build_z1():
    parts = []
    # nose cone: a loft of rectangular sections from the tip (x 0) to the interface x 0.880; top line 0.150 stowed at x 0.440..0.880 (Z1B lifts it to 0.182), z bottom rises to 0.040 at the tip
    # the nose cone is cut open between x 0.085 and 0.175 over the full width: that gap is the lift channel of the upper wing group Z1A (chord 0.070 plus margin).  The tip part hangs on the front wall of the main
    # wing box, the rear part on its rear wall and the tub.  (Receipt: 'changed the inner shape of the nose: a transverse gap x 0.085..0.175'.)
    nose_front = loft_rect([(0.0, 0.010, 0.060, 0.080), (0.085, 0.035, 0.052, 0.088)])
    nose_mid = loft_rect([(0.175, 0.065, 0.044, 0.104), (0.250, 0.090, 0.040, 0.112), (0.440, 0.150, 0.030, 0.150)])
    nose_front = nose_front + nose_mid
    nose_rear_core = bx(0.440, 0.880, -0.200, 0.200, 0.020, 0.118)             # the fixed nose body behind x 0.440: its top at 0.118, Z1B (the nose-back shell) covers it up to 0.150 stowed
    parts.append(Part('Z1_FIXED', 'Z1', blocks(*nose_front, nose_rear_core, *main_wing_box()), mat='fixed'))
    # Z1B nose-back shell: x 0.440..0.880, a cap over the core, thickness 0.032 stowed (0.118..0.150), slides +z 0.032
    # 0.5 mm clearance on the three faces that met the fixed parts exactly (the nose loft ends at x 0.440, the core top is 0.118, the tub front band starts at x 0.880): zero-gap contacts count as intersections
    shell = bx(0.4405, 0.8795, -0.200, 0.200, 0.1185, 0.150)
    parts.append(Part('Z1B', 'Z1', blocks(shell), fixed=False, kind='slide', direction=(0, 0, 1), travel=Z1B_TRAVEL, dur=0.14, mat='moving'))
    # Z1A upper wing group: two thin full-width plates (aerofoil stand-ins), a cross beam between them, and two end plates.  Stowed: the top plate top at 0.070 (flush with the main wing top)
    wx0, wx1 = 0.095, 0.155
    th = 0.008
    top = bx(wx0, wx1, -0.330, 0.330, 0.062, 0.070)                    # 0.330 = 2 mm inside the end walls of the main wing box (|y| 0.332..0.340)
    low = bx(wx0 + 0.010, wx1 + 0.010, -0.330, 0.330, 0.047, 0.055)
    beam = bx(0.115, 0.135, -0.330, 0.330, 0.047, 0.070)
    plates = sym(0.090, 0.160, 0.342, 0.350, 0.036, 0.088)       # end plates: |y| 0.342..0.350, top 0.088 stowed (0.130 deployed, below the wheel centre 0.1355)
    parts.append(Part('Z1A', 'Z1', blocks(top, low, beam, *plates), fixed=False, kind='slide', direction=(0, 0, 1), travel=Z1A_TRAVEL, dur=0.14, mat='moving'))
    return parts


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


# ---------------------------------------------------------------- Z3  side pods   (box x 0.900..1.688, |y| 0.145..0.375, z 0.030..0.194; |y| > 0.255 ends at x 1.618; interface y = 0.145)  one set per side
Z3_X = (0.900, 1.680)                 # the shell ends 8 mm before the interface plane x 1.688 (and stays at |y| <= 0.250, so it is clear of the rear keep-out box)
Z3A_TRAVEL = 0.0545                   # the instruction says 0.055: the deployed top line 0.194 would lie exactly on the underside of the shoulder band (z 0.194): zero gap -> 0.0545 (top 0.1935)
Z3B_TRAVEL = 0.090
Z3_TOP_STOWED, Z3_TOP_DEPLOYED = 0.139, 0.1935
Z3_BOTTOM_STOWED, Z3_BOTTOM_DEPLOYED = 0.0305, 0.0850      # instruction 0.030 -> 0.0305 stowed: 0.030 is exactly the top of the floor (z 0.030), a zero-gap contact along 0.78 m; 0.085 deployed as given
Z3_HW = 0.250                          # outer half width, both states
CORE_X = (0.900, 1.618)
CORE_Y = (0.145 + 0.001, 0.230)        # 1 mm off the tub side (the interface plane): no zero-gap contact
CORE_Z = (0.030, 0.135)
INTAKE_W, INTAKE_H = 0.060, 0.070      # intake opening width (y) and height (z)
INTAKE_CY, INTAKE_CZ = 0.5 * (CORE_Y[0] + CORE_Y[1]), 0.5 * (CORE_Z[0] + CORE_Z[1])
HOLE_X = (0.900, 1.081)                # the rectangular hole along x in the core: the first 0.090 is the visible intake recess when the flap has slid back, all 0.181 is the flap's hiding place; 1 mm longer than the flap travel needs so the slid-back flap (x 0.990..1.080) leaves a 1 mm gap to the hole floor


def build_z3():
    parts = []
    for sd, side in ((1, 'L'), (-1, 'R')):
        def Y(a, b):
            return (min(sd * a, sd * b), max(sd * a, sd * b))
        # fixed dark-grey core with the rectangular hole x 0.900..1.080 (4 walls round the hole: top, bottom, inner, outer)
        cx0, cx1 = CORE_X
        cy0, cy1 = CORE_Y
        cz0, cz1 = CORE_Z
        hy0, hy1 = INTAKE_CY - INTAKE_W / 2, INTAKE_CY + INTAKE_W / 2
        hz0, hz1 = INTAKE_CZ - INTAKE_H / 2, INTAKE_CZ + INTAKE_H / 2
        hx0, hx1 = HOLE_X
        core = [bx(cx0, hx1, *Y(cy0, hy0), cz0, cz1),             # inner wall of the hole (towards the tub), x 0.900..1.080
                bx(cx0, hx1, *Y(hy1, cy1), cz0, cz1),             # outer wall
                bx(cx0, hx1, *Y(hy0, hy1), cz0, hz0),             # bottom wall
                bx(cx0, hx1, *Y(hy0, hy1), hz1, cz1),             # top wall
                bx(hx1, cx1, *Y(cy0, cy1), cz0, cz1)]             # solid core behind the hole
        parts.append(Part('Z3_FIXED_' + side, 'Z3', blocks(*core), mat='fixed'))
        # Z3A shell: a U in section (top plate, outer wall, skirt = the lower part of the outer wall), stowed: top line 0.139, lower edge 0.030
        sx0, sx1 = Z3_X
        top = bx(sx0, sx1, *Y(0.146, Z3_HW), Z3_TOP_STOWED - 0.0035, Z3_TOP_STOWED)
        outer = bx(sx0, sx1, *Y(Z3_HW - 0.010, Z3_HW), Z3_BOTTOM_STOWED, Z3_TOP_STOWED)
        parts.append(Part('Z3A_' + side, 'Z3', blocks(top, outer), fixed=False, kind='slide', direction=(0, 0, 1), travel=Z3A_TRAVEL, dur=0.18, mat='moving'))
        # Z3B front cover: a block 0.090 long that plugs the hole from x 0.900 (stowed = closed), slides back 0.090 into x 0.990..1.080
        cover = bx(0.900, 0.990, *Y(hy0 + 0.002, hy1 - 0.002), hz0 + 0.002, hz1 - 0.002)
        parts.append(Part('Z3B_' + side, 'Z3', blocks(cover), fixed=False, kind='slide', direction=(1, 0, 0), travel=Z3B_TRAVEL, dur=0.18, mat='moving'))
    return parts


# ---------------------------------------------------------------- Z4  cockpit hood   (box x 1.000..1.688, |y| <= 0.260, z 0.206..0.356; interface z = 0.206)
Z4A_ANGLE = math.radians(4.8)
Z4A_AXIS_POINT = (1.060, 0.0, 0.206)
Z4B_TRAVEL = 0.040
Z4C_TRAVEL = 0.045
Z4_BASE = 0.2065                         # the moving parts start 0.5 mm above the interface plane z 0.206 (the rim is z 0.200..0.206): no zero-gap contact
RIM = dict(front=(1.060, 1.072), rear=(1.548, 1.560), side=(0.102, 0.114), z=(0.200, 0.206))
HOOD_SIDE_Y = (0.122, 0.142)             # side cheeks of the hood, |y|
HOOD_X = (1.075, 1.540)
HOOD_TOP = 0.268                         # hood top, stowed (it becomes about 0.300 at the head rest after the 4.8 degree lift)
ROLLBAR = dict(x=(1.560, 1.600), y=(0.116, 0.128), z=(0.206, 0.290))      # two posts, no cross bar (a cross bar would sit in the path of the air-box bump Z4B; receipt)
HALO_SLEEVES = [(1.067, 0.0), (1.350, 0.108), (1.350, -0.108)]            # sleeve centres (x, y): front sleeve on the front rim strip, two rear sleeves on the side rim strips
SLEEVE_OUT, SLEEVE_IN, SLEEVE_TOP = 0.010, 0.0075, 0.268                  # outer / inner half width of the square sleeve tube, top z (0.206 + 0.062)
LEG_HALF = 0.0050
HALO_Z_STOWED = (0.273, 0.285)
BUMP = dict(x=(1.560, 1.660), hw=0.110)
BUMP_STEP = 0.0025                       # the stowed bump top lies 2.5 mm BELOW the hood top: with the full 0.040 slide on top of the 4.8 degree lift its rear top corner would otherwise reach 0.3582 > 0.356 (the hard rule: tallest point 0.356).  Travel 0.040 kept, height kept, the stowed step is what changed.


def build_z4():
    parts = []
    # fixed: the cockpit rim (four strips on the tub top), the two roll-bar posts, three halo sleeves (square tubes: four walls)
    rim = [bx(RIM['front'][0], RIM['front'][1], -0.114, 0.114, *RIM['z']), bx(RIM['rear'][0], RIM['rear'][1], -0.114, 0.114, *RIM['z']),
           bx(RIM['front'][1], RIM['rear'][0], RIM['side'][0], RIM['side'][1], *RIM['z']), bx(RIM['front'][1], RIM['rear'][0], -RIM['side'][1], -RIM['side'][0], *RIM['z'])]
    posts = [bx(*ROLLBAR['x'], ROLLBAR['y'][0], ROLLBAR['y'][1], *ROLLBAR['z']), bx(*ROLLBAR['x'], -ROLLBAR['y'][1], -ROLLBAR['y'][0], *ROLLBAR['z'])]
    sleeves = []
    for (sx, sy) in HALO_SLEEVES:
        o, i = SLEEVE_OUT, SLEEVE_IN
        z0, z1 = 0.206, SLEEVE_TOP
        sleeves += [bx(sx - o, sx + o, sy - o, sy - i, z0, z1), bx(sx - o, sx + o, sy + i, sy + o, z0, z1), bx(sx - o, sx - i, sy - i, sy + i, z0, z1), bx(sx + i, sx + o, sy - i, sy + i, z0, z1)]
    # skirt plates: the hood has no skirt of its own (it would have to pass through the shoulder band z 0.194..0.206 to reach down); instead a thin fixed plate stands on the shoulder band just outside each hood cheek, x 1.080..1.540,
    # |y| 0.143..0.145 (1 mm outside the cheek, 0 against the band), z 0.2065..0.246: when the hood tilts up (the rear end rises 0.040) the plate still covers the wedge between the cheek and the tub when seen from the side
    skirts = [bx(1.080, 1.540, 0.143, 0.145, Z4_BASE, 0.246), bx(1.080, 1.540, -0.145, -0.143, Z4_BASE, 0.246)]
    parts.append(Part('Z4_FIXED', 'Z4', blocks(*rim, *posts, *sleeves, *skirts), mat='fixed'))
    # Z4A hood shell: two side cheeks (|y| 0.122..0.142), a head-rest fairing (top plate + two skirts), all one rigid piece; lifts 4.8 degrees about the transverse axis x 1.060, z 0.206 (the rear end goes up)
    hx0, hx1 = HOOD_X
    cheeks = sym(hx0, hx1, HOOD_SIDE_Y[0], HOOD_SIDE_Y[1], Z4_BASE, HOOD_TOP)
    fair_top = bx(1.440, 1.540, -0.125, 0.125, HOOD_TOP - 0.012, HOOD_TOP)
    fair_skirts = sym(1.440, 1.540, 0.118, 0.126, Z4_BASE, HOOD_TOP - 0.010)
    hood = blocks(*cheeks, fair_top, *fair_skirts)
    parts.append(Part('Z4A', 'Z4', hood, fixed=False, kind='rotate', axis_point=Z4A_AXIS_POINT, axis_dir=(0, 1, 0), angle=-Z4A_ANGLE, dur=0.18, mat='moving',
                      note='rotation about +y by a negative angle lifts the rear end (x > axis) in this right-handed design frame; verified in pose_check'))
    # Z4B roof air-intake bump: rides on Z4A (lifts with it), then slides +z 0.040.  Stowed: x 1.560..1.660, |y| <= 0.110, its top flush with the hood top 0.268 at the bump front edge
    bump_top = HOOD_TOP - BUMP_STEP
    bump = blocks(bx(BUMP['x'][0], BUMP['x'][1], -BUMP['hw'], BUMP['hw'], bump_top - 0.020, bump_top))
    parts.append(Part('Z4B', 'Z4', bump, fixed=False, kind='slide', direction=(0, 0, 1), travel=Z4B_TRAVEL, parent='Z4A', dur=0.18, mat='moving'))
    # Z4C halo: a triangular ring (tube 0.012 square) through the three sleeve centres, three legs of 0.010 square section going down into the sleeves; stowed ring z 0.273..0.285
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


# ---------------------------------------------------------------- Z5  tail and rear wing   (box x 1.700..2.115, |y| <= 0.255, z 0.050..0.356; interface x = 1.700)
Z5A_TRAVEL = 0.062
Z5_DECK = 0.240
Z5_X = (1.700, 2.000)                    # the tail body; the diffuser table sticks out behind it to the tail end 2.115
SLOT_WING = dict(x=(1.790, 1.900), hw=0.215, floor=0.175)       # hiding cavity of the wing group (the receipt asks: position and depth): 0.065 deep below the deck
SLOT_PLATE = dict(x=(1.790, 1.900), y=(0.221, 0.233), floor=0.175)
WING_X = (1.810, 1.880)                  # wing plate chord 0.070
WING_HW = 0.210
PLATE_Y = (0.223, 0.231)
Z5B_AXIS_X, Z5B_LEN, Z5B_HEIGHT = 2.030, 0.070, 0.070
FIN_Y = (-0.100, 0.0, 0.100)
FIN_W = 0.060


def build_z5():
    parts = []
    x0, x1 = Z5_X
    top = Z5_DECK
    zb = 0.050
    sw, sp = SLOT_WING, SLOT_PLATE
    blocks_fixed = []
    # the tail body, split round the three vertical cavities (a wing cavity |y| <= 0.215 and two end-plate cavities |y| 0.221..0.233), each cavity 0.065 deep below the deck
    for sd in (1, -1):
        Y = (lambda a, b, sd=sd: (min(sd * a, sd * b), max(sd * a, sd * b)))
        blocks_fixed.append(bx(x0, x1, *Y(0.233, 0.250), zb, top))                                   # outer rib
        blocks_fixed.append(bx(x0, x1, *Y(0.215, 0.221), zb, top))                                   # rib between the wing cavity and the end-plate cavity
        blocks_fixed.append(bx(x0, sp['x'][0], *Y(0.221, 0.233), zb, top))                           # solid in front of the end-plate cavity
        blocks_fixed.append(bx(sp['x'][1], x1, *Y(0.221, 0.233), zb, top))                           # solid behind it
        blocks_fixed.append(bx(*sp['x'], *Y(0.221, 0.233), zb, sp['floor']))                         # floor of the end-plate cavity
    blocks_fixed.append(bx(x0, sw['x'][0], -0.215, 0.215, zb, top))                                  # solid in front of the wing cavity
    blocks_fixed.append(bx(sw['x'][1], x1, -0.215, 0.215, zb, top))                                  # solid behind it
    blocks_fixed.append(bx(*sw['x'], -0.215, 0.215, zb, sw['floor']))                                # floor of the wing cavity
    # diffuser table behind the tail body: x 1.990..2.115, |y| <= 0.230, z 0.050..0.058, with the three flat fins lying in it (the fins are the moving part Z5B)
    blocks_fixed.append(bx(1.990, 2.115, -0.230, 0.230, 0.050, 0.058))
    parts.append(Part('Z5_FIXED', 'Z5', blocks(*blocks_fixed), mat='fixed'))
    # Z5A rear wing: two plates (chord 0.070, thickness 0.008), two struts, two end plates; one rigid piece.  Stowed: the top plate top at 0.288, the lower plate top 0.238 (below the deck), end plates z 0.188..0.288 (the lower 52 mm in their cavities)
    wx0, wx1 = WING_X
    top_plate = bx(wx0, wx1, -WING_HW, WING_HW, 0.280, 0.288)
    low_plate = bx(wx0, wx1, -WING_HW, WING_HW, 0.230, 0.238)
    struts = [bx(1.835, 1.855, sd * 0.140, sd * 0.152, 0.185, 0.280) if sd > 0 else bx(1.835, 1.855, sd * 0.152, sd * 0.140, 0.185, 0.280) for sd in (1, -1)]
    plates = [bx(1.800, 1.890, PLATE_Y[0], PLATE_Y[1], 0.188, 0.288), bx(1.800, 1.890, -PLATE_Y[1], -PLATE_Y[0], 0.188, 0.288)]
    parts.append(Part('Z5A', 'Z5', blocks(top_plate, low_plate, *struts, *plates), fixed=False, kind='slide', direction=(0, 0, 1), travel=Z5A_TRAVEL, dur=0.10, mat='moving'))
    # Z5B diffuser fins: three flat plates (x 2.030..2.100, thin 0.004 in z) lying on the table, joined by a common transverse axis at their front edge (x 2.030, z 0.058); they flip up 90 degrees to stand 0.070 high
    fins = [bx(Z5B_AXIS_X, Z5B_AXIS_X + Z5B_LEN, cy - FIN_W / 2, cy + FIN_W / 2, 0.0585, 0.0625) for cy in FIN_Y]
    shaft = bx(Z5B_AXIS_X, Z5B_AXIS_X + 0.004, -0.130, 0.130, 0.0585, 0.0625)        # behind the axis (x >= axis): a shaft in FRONT of the axis would swing down 4 mm into the table when the fins stand up
    parts.append(Part('Z5B', 'Z5', blocks(*fins, shaft), fixed=False, kind='rotate', axis_point=(Z5B_AXIS_X, 0.0, 0.0585), axis_dir=(0, 1, 0), angle=-0.5 * math.pi, dur=0.10, mat='moving',
                      note='flip up 90 degrees: a rotation of -90 degrees about +y stands the fins UP (checked: z 0.0565..0.1305); +90 would turn them down into the floor'))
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
