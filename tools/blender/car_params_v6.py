"""car_params_v6.py  --  the ONE table of numbers for build_car_v6 (T-035).  Every module (body, wings, wheels, assembly) imports from here; nothing is typed twice.

Frame: car-local  X forward (rear axle x=0, front axle x=1), Y left, Z up, ground z=0.   Unity = (-y, z, x).
"""
import math

# ---------------------------------------------------------------- contract (T-035 brief 2): the ONLY size change is the overall length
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

# ---------------------------------------------------------------- front wing (brief 5a)
FW_ELEMENTS = 5
FW_THICK = 0.008
FW_SLOT = (0.006, 0.012)                     # gap between elements
FW_AOA = (12.0, 17.0, 21.0, 26.0, 30.0)      # per element, root to top
FW_R_LE = 0.004
FW_CHORD_OUTER, FW_CHORD_STEP = 0.220, 0.020    # outermost (lowest) element 0.220, each next one 0.020 shorter
FW_SPAN = 0.731                              # full span; half 0.3655

# ---------------------------------------------------------------- rear wing (brief 5e)
RW_SPAN, RW_EP_T = 0.380, 0.008
RW_HALF = RW_SPAN / 2

# ---------------------------------------------------------------- floor (brief 5f)
FLOOR_HW, FLOOR_LIP = 0.210, 0.015
WIN_HW = 0.150                               # wheel window
POD_WAIST_HW = 0.070                         # min half width of the side pod at x = -0.10

# ---------------------------------------------------------------- cover / heights (brief 5d)
H_AIRBOX = 0.300
H_COVER_TOP = (0.24, 0.26)                   # engine cover top, highest point
H_TAIL_MAX = 0.06                            # tail-end section height (z extent) <= 0.06
HALO_D, ROD_D = 0.030, 0.012                 # halo tube, suspension rod

# pivots of the moving parts (car-local)
PIVOTS_V5 = {
    'RW_FLAP': (-0.187, 0.0, 0.2725), 'FW_FLAP': (1.20879, 0.0, 0.096), 'FENDER_FL': (1.0, 0.3, 0.114), 'FENDER_FR': (1.0, -0.3, 0.114),
    'POD_LOUVER_L': (0.52, 0.1565, 0.108), 'POD_LOUVER_R': (0.52, -0.1565, 0.108), 'DIFF_FLAP': (-0.2, 0.0, 0.062), 'SPINE': (0.14, 0.0, 0.2595),
    'DISC_FR': (1.0, -0.2405, 0.114), 'TAIL_BAR': (-0.269, 0.0, 0.13)}
PART10 = ['RW_FLAP', 'FW_FLAP', 'FENDER_FL', 'FENDER_FR', 'POD_LOUVER_L', 'POD_LOUVER_R', 'DIFF_FLAP', 'SPINE', 'DISC_FR', 'TAIL_BAR']
ORDER = PART10 + ['BODY', 'WHEEL_RL', 'WHEEL_RR', 'WHEEL_FL', 'WHEEL_FR']


def clamp(v, a, b): return max(a, min(b, v))
def lerp(a, b, k): return a + (b - a) * k
