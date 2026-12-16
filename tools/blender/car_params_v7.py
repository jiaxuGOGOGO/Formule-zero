"""car_params_v7.py  --  the ONE table of numbers for build_car_v7 (T-035r1).  Every module (body, wings, wheels, assembly) imports from here; nothing is typed twice.

Frame: car-local  X forward (rear axle x=0, front axle x=1), Y left, Z up, ground z=0.   Unity = (-y, z, x).
"""
import math

# ---------------------------------------------------------------- contract (T-035r1 brief 2): the ONLY size change is the overall length
C_LEN, C_WID, H_CAR = 1.850, 0.750, 0.300
WB, TRACK = 1.0, 0.600
WR = 0.114                                   # wheel radius = wheel-centre height
TYRE_WF, TYRE_WR = 0.097, 0.150
HF, HR = TYRE_WF / 2, TYRE_WR / 2
FRONT_OVERHANG, REAR_OVERHANG = 0.500, 0.350      # v5: 0.352 / 0.275  (measured from the axles to the front-wing leading edge / rear-wing trailing edge)
X_MAX, X_MIN = WB + FRONT_OVERHANG, -REAR_OVERHANG   # 1.500 / -0.350
FW_SHIFT, RW_SHIFT = X_MAX - 1.352, X_MIN - (-0.275)  # +0.148 / -0.075
TRI_TOTAL, TRI_BODY_MIN, TRI_WHEEL_MAX = 24000, 14000, 2000

# ---------------------------------------------------------------- materials: slot index -> (name, hex).  Same 7 slots as v5 so that every downstream tool keeps working.
HEX, DARK, BLK, STL, WHT, SWL, FCE = range(7)
MATS = [('Body_MossGreen', 'D7262E'), ('Front_Scarlet', '7A0A0F'), ('Tyre_Black', '1D1D1E'), ('Rim_Steel', 'C9CDD2'), ('Marking_White', 'F5F3EE'),
        ('Tyre_Sidewall', '1B1D22'), ('Wheel_Face', '14161A')]

# ---------------------------------------------------------------- wheels (brief 5h)
TREAD_FLAT = 0.70                            # flat tread = 0.70 x tyre width
SHOULDER_R = 0.020                           # tyre shoulder radius R 0.02
RADIAL_SEG = 40                              # >= 32
SPOKES = 10                                  # >= 10 (5 pairs)
RIM_R = 0.145 / 2
LIP_R0, LIP_R1 = 0.062, 0.068                # the only bright ring
RING_C, RING_W = 0.098, 0.0035               # white ring
HUB_R = 0.020                                # centre disc
DISH_FRONT, DISH_REAR = 0.024, 0.060

# ---------------------------------------------------------------- front wing (T-035r1 item 1: chord-wise row of 5 aerofoils under the nose; v6 had a vertical stack)
FW_ELEMENTS = 5
FW_THICK = 0.008                              # unchanged
FW_R_LE = 0.004                               # unchanged
FW_CHORDS = (0.065, 0.060, 0.055, 0.050, 0.045)      # v6: 0.220 / 0.200 / 0.180 / 0.160 / 0.140
FW_AOA = (3.0, 6.0, 9.0, 12.0, 15.0)                 # v6: 12 / 17 / 21 / 26 / 30
FW_CAMBER = 0.02                              # 2 % of the chord (limit 4 %)
FW_SPANS = (0.68, 0.65, 0.62, 0.59, 0.56)     # full span per element, left to right
FW_LE0, FW_ZLOW = 1.475, 0.022                # leading edge of element 1 / its lowest point above the ground
FW_RISE = 0.008                               # each next element's lowest point is 0.008 higher (-> top of the group about 0.070)
FW_GAP = 0.008                                # nearest distance between two neighbouring outlines (limits 0.006 .. 0.012)
FW_SPAN = 0.68                                # full width of the group (element 1)
FW_PLATE_X = (1.418, 1.475)                   # end plate: only over the front part of element 1 (length 0.057 <= 0.065 = the chord of element 1)
FW_PLATE_Z = (0.020, 0.065)                   # height 0.045, top <= 0.10
FW_PLATE_T = 0.008
FW_POST_Y = (0.008, 0.028)                    # two posts (left / right), 0.020 wide, hanging from the nose underside

# ---------------------------------------------------------------- rear wing (brief 5e)
RW_SPAN, RW_EP_T = 0.440, 0.008              # r1 item 4: span 0.44 (v6 0.38)
RW_HALF = RW_SPAN / 2

# ---------------------------------------------------------------- floor (brief 5f)
FLOOR_HW, FLOOR_LIP = 0.210, 0.015
FLOOR_X_END = -0.275                          # r1 item 4: the floor and the diffuser go back to the v5 trailing-edge position (v5 -0.275, v6 -0.350)
WIN_HW = 0.150                               # wheel window
POD_WAIST_HW = 0.070                         # min half width of the side pod at x = -0.10

# ---------------------------------------------------------------- cover / heights (brief 5d)
H_AIRBOX = 0.300
H_COVER_TOP = (0.24, 0.26)
COCKPIT_W, COCKPIT_X = 0.22, (0.40, 0.85)    # r1 item 3: opening width / x extent (length 0.45)
COCKPIT_RIM_T = 0.008                        # rim wall thickness -> rim half width 0.118 (> the 0.11 ceiling of item 2 by 0.008: the two items differ by one wall, see receipt)
POD_TOP_MAX, COAMING = 0.135, 0.185          # r1 item 2                   # engine cover top, highest point
H_TAIL_MAX = 0.06                            # tail-end section height (z extent) <= 0.06
HALO_D, ROD_D = 0.030, 0.012                 # halo tube, suspension rod

# pivots of the moving parts (car-local)
PIVOTS_V5 = {
    'RW_FLAP': (-0.187, 0.0, 0.2725), 'FW_FLAP': (1.20879, 0.0, 0.096), 'FENDER_FL': (1.0, 0.3, 0.114), 'FENDER_FR': (1.0, -0.3, 0.114),
    'POD_LOUVER_L': (0.52, 0.1565, 0.108), 'POD_LOUVER_R': (0.52, -0.1565, 0.108), 'DIFF_FLAP': (-0.2, 0.0, 0.062), 'SPINE': (0.14, 0.0, 0.2595),
    'DISC_FR': (1.0, -0.2405, 0.114), 'TAIL_BAR': (-0.269, 0.0, 0.13)}
PART10 = ['RW_FLAP', 'FW_FLAP', 'POD_LOUVER_L', 'POD_LOUVER_R', 'DIFF_FLAP', 'SPINE', 'DISC_FR', 'TAIL_BAR']       # r1: FENDER_FL/FR deleted (ruling 3): 8 small parts + BODY + 4 wheels = 13 objects
ORDER = PART10 + ['BODY', 'WHEEL_RL', 'WHEEL_RR', 'WHEEL_FL', 'WHEEL_FR']


def clamp(v, a, b): return max(a, min(b, v))
def lerp(a, b, k): return a + (b - a) * k
