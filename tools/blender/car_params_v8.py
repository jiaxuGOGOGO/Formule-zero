"""car_params_v8.py -- T-037: the ONE table of numbers for the hidden-transformer grey model (q18_car_v8).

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
TRI_MAX = 8000                                 # whole assembled car: frame + fixed parts + one mesh per moving part

# ratio targets (deployed)
TARGET = dict(len_over_width=2.82, wheelbase_over_len=0.640, wheel_d_over_len=0.128, wheel_d_over_height=0.76)

# ---------------------------------------------------------------- frame
MONO = dict(x=(0.880, 1.700), hw=0.145, z=(0.020, 0.200))
COCKPIT = dict(x=(1.060, 1.560), hw=0.102)
# r: the instruction gives the floor x 0.300..2.050 and the front wheel section x 0.264..0.576, but 0.264 < 0.300: the front 36 mm of that section lie in front of the floor, where there is no floor.
# Changed (receipt): front section x 0.264..0.576  ->  0.300..0.576  (the floor starts at 0.300; the wheel keep-out still starts at 0.264, nothing of the floor can enter it).
# Changed (receipt): the rear section x 1.629..1.919 -> 1.628..1.920.  The instruction's 1.629 / 1.919 are the keep-out box x range 1.6285..1.9195 rounded INWARD by 0.5 mm, which leaves a 0.5 mm strip of full-width floor
# inside the keep-out box at each end of the section; the section must cover the whole box, so the numbers are rounded outward.
FLOOR = dict(x=(0.300, 2.050), z=(0.0, 0.030), hw=0.290, front=dict(x=(0.300, 0.576), hw=0.200), rear=dict(x=(1.628, 1.920), hw=0.255))
FLOOR_REAR_X_INSTRUCTION = (1.629, 1.919)
FLOOR_FRONT_X_INSTRUCTION = (0.264, 0.576)
BAND_X = ((0.880, 0.900), (1.688, 1.700))      # fixed bands
# Changed (receipt): the shoulder band outer edge |y| 0.260 -> 0.255.  The band runs to x 1.700 and the rear keep-out box starts at x 1.6285 and |y| 0.255: with 0.260 the band enters the box by 5 mm.
BAND_SHOULDER = dict(z=(0.194, 0.206), y=(0.145, 0.255))
BAND_SHOULDER_Y_INSTRUCTION = (0.145, 0.260)

# ---------------------------------------------------------------- zones: boxes (design coordinates) and interface faces
ZONES = dict(
    Z1=dict(box=dict(x=(0.0, 0.880), hw=0.200, z=(0.020, 0.200)), outer=dict(x=(0.020, 0.260), y=(0.200, 0.375)), interface='x=0.880', dur=0.14),
    Z2=dict(box=None, dur=0.12),
    Z3=dict(box=dict(x=(0.900, 1.688), y=(0.145, 0.375), z=(0.030, 0.194)), tail_cut=dict(y_over=0.255, x_end=1.618), interface='y=0.145', dur=0.18),
    Z4=dict(box=dict(x=(1.000, 1.688), hw=0.260, z=(0.206, 0.356)), interface='z=0.206', dur=0.18, dur_ring=0.14),
    Z5=dict(box=dict(x=(1.700, 2.115), hw=0.255, z=(0.050, 0.356)), interface='x=1.700', dur=0.10),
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
DEPENDENTS = ['X_REAR_AXLE (= X_FRONT_AXLE + WHEELBASE)', 'rear keep-out x range', 'rear floor window x 1.629-1.919 (centred on X_REAR_AXLE)',
              'wheelbase/length ratio', 'rear wheel position in car-local X (X_OFFSET - X_REAR_AXLE)', 'every part of Z5 only if the tail length C_LEN is also changed (it is not tied to WHEELBASE)']
