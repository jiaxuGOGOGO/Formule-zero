"""car_params_v8r1.py -- T-037r1 (copy of car_params_v8.py, changed where the receipt says): the ONE table of numbers for the hidden-transformer grey model (q18_car_v8).

Design coordinates (the instruction's): x from the nose tip 0 backwards to the tail 2.115, y half width (left = +y), z height above the ground.
Car-local coordinates (the model file, as every earlier version): X forward, the physical rear axle at X = 0 and the front axle at X = 1; X = X_OFFSET - x with X_OFFSET = 1.597.
So the visual car is centred on the physical axle-base middle: the visual wheelbase 1.354 versus the physical 1.0 gives  nose X = 1.597, tail X = -0.518, visual front axle x = 0.420 -> X = 1.177,
visual rear axle x = 1.774 -> X = -0.177.  (The physical axles stay at X = 0 and 1; the visual wheels sit 0.177 outside them.)  Only the geometry is drawn at the visual positions.
"""
import math

# ---------------------------------------------------------------- the single constants
C_LEN, C_WID = 2.115, 0.750
H_MAX = 0.356                                  # tallest point, deployed (Z4B top)
WHEELBASE = 1.354                              # visual wheelbase: THE single constant of the axle position (see DEPENDENTS below)
WHEEL_D = 0.271
WHEEL_R = WHEEL_D / 2                          # 0.1355 = wheel centre height
TRACK = 0.640
TYRE_W = 0.110
X_FRONT_AXLE = 0.420                           # design x of the front wheel centre
X_REAR_AXLE = X_FRONT_AXLE + WHEELBASE         # 1.774
X_OFFSET = 1.597                               # X = X_OFFSET - x
CLEAR = 0.010                                  # clearance added to every wheel keep-out
STEER_MAX = 0.4636                             # rad, handoff geometric limit
TRI_MAX = 12000                                 # whole assembled car: frame + fixed parts + one mesh per moving part

# ratio targets (deployed)
TARGET = dict(len_over_width=2.82, wheelbase_over_len=0.640, wheel_d_over_len=0.128, wheel_d_over_height=0.76)

# ---------------------------------------------------------------- frame  (T-037r1: changed against v8, see the receipt)
MONO = dict(x=(0.880, 1.700), hw=0.145, z=(0.020, 0.200))
COCKPIT = dict(x=(1.060, 1.560), hw=0.102)
# r1 item 1.1: floor thickness 0.030 -> 0.018 (z 0.012..0.030, the top face stays); one half width |y| <= 0.238 over x 0.576..2.045 (the 0.290 and the 0.255 rear section of v8 are gone);
# the front wheel section x 0.300..0.576 stays |y| <= 0.200; the rear edge 2.050 -> 2.045.
# T-038 step 1: the side pods get a waist.  Z3A outer skin half width (a polyline): 0.237 at x 0.900, 0.250 at x 1.000..1.250, 0.230 at x 1.629 and behind.
# T-038 step 2: the pod skin half width (polyline): 0.237 at x 0.900, 0.258 at x 1.050 and up to x 1.150, then straight to 0.212 at x 1.629 and 0.212 behind.
Z3_SKIN = [(0.900, 0.237), (1.050, 0.258), (1.150, 0.258), (1.629, 0.212)]
Z3_SKIN_TAIL = 0.212
FLOOR_FRONT_HW = 0.199                           # r1 0.200 -> 0.199: 1.2 mm clear of the front keep-out box inner face |y| 0.2002
FLOOR_REAR_HW = 0.200                            # step 2: x 1.629..2.045 (v9 0.218)
FLOOR_UNDER_SKIN = 0.012                         # between x 0.900 and 1.629 the floor half width is the skin half width minus 0.012


def skin_hw(x):
    pts = Z3_SKIN
    if x <= pts[0][0]:
        return pts[0][1]
    for (xa, wa), (xb, wb) in zip(pts[:-1], pts[1:]):
        if x <= xb:
            return wa + (wb - wa) * (x - xa) / (xb - xa)
    return Z3_SKIN_TAIL


# T-038 step 2: the front outer corner of the pod skin is rounded in plan view (R 0.020, centre x 0.920); skin_out(x) is the outer skin half width including that round
Z3_FRONT_X = 0.900
Z3_CORNER_R = 0.020
Z3_CORNER_STEPS = 6                              # the quarter circle in 6 segments (15 degrees each)


def corner_x(k):
    """x of the k-th point (k = 0..6) of the plan-view fillet of the pod front outer corner: 0.900 .. 0.920"""
    return Z3_FRONT_X + Z3_CORNER_R - Z3_CORNER_R * math.cos(math.radians(90.0 * k / Z3_CORNER_STEPS))


def skin_out(x, r=Z3_CORNER_R):
    """outer half width of the pod shell at x with the plan-view round at the front corner (r = the radius; the inner wall face uses r - wall)"""
    xc = Z3_FRONT_X + Z3_CORNER_R
    if x >= xc:
        return skin_hw(x)
    return skin_hw(x) - Z3_CORNER_R + math.sqrt(max(r * r - (xc - x) ** 2, 0.0))


# the floor outline (right side, |y| as a function of x): x 0.300..0.576 -> 0.199; x 0.576..0.900 straight 0.199 -> (skin at the round - 0.012 = 0.205);
# x 0.900..0.920 follows the round; x 0.920..1.629 skin - 0.012 (knots 1.050, 1.150, 1.629); x 1.629..2.045 -> 0.200
FLOOR_EDGE = ([(0.300, FLOOR_FRONT_HW), (0.576, FLOOR_FRONT_HW)]
              + [(corner_x(k), skin_out(corner_x(k)) - FLOOR_UNDER_SKIN) for k in range(Z3_CORNER_STEPS + 1)]
              + [(x, skin_hw(x) - FLOOR_UNDER_SKIN) for x in (1.050, 1.150, 1.629)])
FLOOR = dict(x=(0.300, 2.045), z=(0.012, 0.030), hw=0.218, front=dict(x=(0.300, 0.576), hw=FLOOR_FRONT_HW), edge=FLOOR_EDGE)
# the three shallow grooves in the floor top for the diffuser fins Z5B (item 2.6): fins lie in them when stowed.  Groove floor z 0.024 (6 mm deep, the fin is 4 mm thick); 0.5 mm clear on each side of a fin.
FIN_GROOVE = dict(x=(1.970, 2.045), z_floor=0.024, centres=(-0.100, 0.0, 0.100), fin_hw=0.030, side_clear=0.0005)
BAND_X = ((0.880, 0.900),)                     # the fixed band at the tub front; the rear band x 1.688..1.700 of v8 lies inside the raised rear platform now.  The shoulder band (z 0.194..0.206) is deleted (r1 item 1.2)
# r1 item 1.3: cockpit rear platform x 1.560..1.700, |y| <= 0.145, raised from 0.200 to 0.235 (fixed); roll-bar posts stand on it (top stays 0.290); a well for the intake tower Z4B in its middle
REAR_PLATFORM = dict(x=(1.560, 1.700), hw=0.145, top=0.235)
WELL = dict(x=(1.580, 1.660), hw=0.062, floor=0.120)          # T-038: well floor 0.130 -> 0.120 (the tower then stays 20 mm in the well when deployed)
# T-038 step 2: the slot for the shark fin of the intake tower: |y| <= 0.006, x 1.656..1.904, floor z 0.160; it is cut through the tub top (x 1.656..1.700), the rear platform, the middle spine and the dorsal ridge
FIN_SLOT = dict(x=(1.656, 1.904), hw=0.006, floor=0.160)

# ---------------------------------------------------------------- zones: boxes (design coordinates) and interface faces
ZONES = dict(
    Z1=dict(box=dict(x=(0.0, 0.880), hw=0.200, z=(0.020, 0.200)), outer=dict(x=(0.020, 0.260), y=(0.200, 0.375)), interface='x=0.880', dur=0.14),
    Z2=dict(box=None, dur=0.12),
    Z3=dict(box=dict(x=(0.900, 1.688), y=(0.145, 0.375), z=(0.030, 0.194)), tail_cut=dict(y_over=0.255, x_end=1.618), interface='y=0.145', dur=0.18),
    Z4=dict(box=dict(x=(0.900, 1.688), hw=0.260, z=(0.200, 0.356)), interface='z=0.206', dur=0.18, dur_ring=0.14),
    Z5=dict(box=dict(x=(1.660, 2.115), hw=0.370, z=(0.020, 0.356)), interface='x=1.700', dur=0.10),      # r1: hw 0.255 -> 0.310 (the wing is 0.620 wide), z from 0.020 (the fin grooves in the floor)
)


# ---------------------------------------------------------------- coordinate conversion
def to_car(p):
    """design (x, y, z) -> car-local (X, Y, Z)"""
    return (X_OFFSET - p[0], p[1], p[2])


def wheel_centres_design():
    return {'FL': (X_FRONT_AXLE, TRACK / 2, WHEEL_R), 'FR': (X_FRONT_AXLE, -TRACK / 2, WHEEL_R),
            'RL': (X_REAR_AXLE, TRACK / 2, WHEEL_R), 'RR': (X_REAR_AXLE, -TRACK / 2, WHEEL_R)}


# ---------------------------------------------------------------- wheel keep-out, recomputed from the wheel geometry
def front_keepout():
    """plan-view envelope (design x, |y|) of a front wheel swept over the full lock +-STEER_MAX about the vertical axis through the wheel centre, plus CLEAR.
    The wheel in plan view is a rectangle of length WHEEL_D (x) and width TYRE_W (y); the tyre is a cylinder with rounded shoulders, so the rectangle is the safe (outer) envelope."""
    cx, cy = X_FRONT_AXLE, TRACK / 2
    hx, hy = WHEEL_R, TYRE_W / 2
    xs, ys = [], []
    for a in (-STEER_MAX, 0.0, STEER_MAX):
        c, s = math.cos(a), math.sin(a)
        for sx in (-1, 1):
            for sy in (-1, 1):
                px, py = sx * hx, sy * hy
                xs.append(cx + px * c - py * s)
                ys.append(cy + px * s + py * c)
    return dict(x=(min(xs) - CLEAR, max(xs) + CLEAR), y=(min(ys) - CLEAR, max(ys) + CLEAR), z=(0.0, WHEEL_D + CLEAR))


def rear_keepout():
    cx, cy = X_REAR_AXLE, TRACK / 2
    return dict(x=(cx - WHEEL_R - CLEAR, cx + WHEEL_R + CLEAR), y=(cy - TYRE_W / 2 - CLEAR, cy + TYRE_W / 2 + CLEAR), z=(0.0, WHEEL_D + CLEAR))


# what changes when WHEELBASE changes (reported in the receipt)
DEPENDENTS = ['X_REAR_AXLE (= X_FRONT_AXLE + WHEELBASE)', 'rear keep-out x range', '(r1: the rear floor window is gone; the floor is one width 0.238 behind x 0.576)',
              'wheelbase/length ratio', 'rear wheel position in car-local X (X_OFFSET - X_REAR_AXLE)', 'every part of Z5 only if the tail length C_LEN is also changed (it is not tied to WHEELBASE)']
