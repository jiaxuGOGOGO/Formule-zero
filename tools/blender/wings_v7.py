"""wings_v7.py  --  T-035r1 front wing (5 stacked aerofoils + bent end plates + vanes), nose cone, double-layer rear wing.  Pure Python on top of car_kit.

Frame: car-local X forward, Y left, Z up.  car_kit.airfoil() puts the LEADING EDGE at the largest x and the trailing edge at x = 0 (before the shift), a positive angle of attack lifts the tail.
Public API (each returns the pivot of the moving part and an info dict; flaps go to their own G):
    build_front_wing(g_body, g_flap) -> (pivot_FW_FLAP, info)
    build_nose(g_body)               -> info
    build_rear_wing(g_body, g_flap)  -> (pivot_RW_FLAP, info)
"""
import math
import car_kit as K
from car_kit import prism_xz, tube, loft_stations, box
from car_params_v7 import *
import body_v7 as B

# ---------------------------------------------------------------- front wing: chord-wise row of 5 aerofoils (T-035r1 item 1)
def zspan(poly, x):
    """(zmin, zmax) of the closed polygon `poly` ((x, z) pairs) along the vertical line at x, or None"""
    zs = []
    n = len(poly)
    for i in range(n):
        (x0, z0), (x1, z1) = poly[i], poly[(i + 1) % n]
        if min(x0, x1) - 1e-12 <= x <= max(x0, x1) + 1e-12:
            if abs(x1 - x0) < 1e-12: zs += [z0, z1]
            else: zs.append(z0 + (x - x0) / (x1 - x0) * (z1 - z0))
    return (min(zs), max(zs)) if zs else None


def _outline_pts(e, sub=8):
    f = e['foil']; out = []
    for i in range(len(f)):
        a = f[i]; b = f[(i + 1) % len(f)]
        for j in range(sub):
            t = j / sub; out.append((e['x0'] + a[0] + (b[0] - a[0]) * t, e['z0'] + a[1] + (b[1] - a[1]) * t))
    return out


def nearest_distance(ea, eb):
    """smallest distance between the two outlines (x, z), by dense sampling of the edges"""
    A = _outline_pts(ea); B = _outline_pts(eb)
    return min(math.hypot(p[0] - q[0], p[1] - q[1]) for p in A for q in B)


def fw_layout():
    """solve the 5 element placements of the chord-wise row: element 1 leading edge at FW_LE0, lowest point FW_ZLOW; element k+1 is placed behind element k (its trailing edge) so that the
    nearest distance between the two outlines is FW_GAP, its lowest point being FW_RISE higher than the previous element's lowest point."""
    els = []
    for k in range(FW_ELEMENTS):
        foil = K.airfoil(FW_CHORDS[k], FW_THICK, FW_R_LE, FW_CAMBER * FW_CHORDS[k] / FW_CHORDS[k], FW_AOA[k], n=26)
        # K.airfoil takes the camber as a FRACTION of the chord (max camber = camber * chord): FW_CAMBER = 0.02 -> 2 % of the chord
        i_le = max(range(len(foil)), key=lambda i: foil[i][0]); i_te = min(range(len(foil)), key=lambda i: foil[i][0])
        zmin = min(p[1] for p in foil)
        e = dict(k=k, foil=foil, i_le=i_le, i_te=i_te, chord=FW_CHORDS[k], aoa=FW_AOA[k], span=FW_SPANS[k], z0=FW_ZLOW + FW_RISE * k - zmin)
        if k == 0:
            e['x0'] = FW_LE0 - foil[i_le][0]
        else:
            prev = els[-1]; x_hi = prev['x0'] + prev['foil'][prev['i_te']][0]; lo, hi = x_hi - 0.12, x_hi + 0.02
            for _ in range(60):
                mid = 0.5 * (lo + hi); e['x0'] = mid - foil[i_le][0]
                if nearest_distance(prev, e) > FW_GAP: lo = mid
                else: hi = mid
            e['x0'] = lo - foil[i_le][0]
        e['x_le'] = e['x0'] + foil[i_le][0]; e['x_te'] = e['x0'] + foil[i_te][0]
        e['gap_to_prev'] = None if k == 0 else nearest_distance(els[-1], e)
        els.append(e)
    return els


def build_front_wing(g_body, g_flap):
    """5 aerofoils side by side along x; element 5 (the last and highest) is FW_FLAP (its own object G, not welded to anything: its tips stay 3 mm clear of the end plates);
    elements 1-4 and the end plates go to BODY.  Spans 0.68 / 0.65 / 0.62 / 0.59 / 0.56.  The end plates sit over the front part of element 1 only."""
    els = fw_layout()
    info = dict(elements=[], plate=None)
    for e in els:
        k = e['k']; flap = (k == FW_ELEMENTS - 1)
        g = g_flap if flap else g_body
        mat = HEX if flap else DARK
        half = e['span'] / 2
        K.foil_loft(g, e['foil'], e['x0'], e['z0'], [-half, half], mat, cap_mat=mat)
        zs = [e['z0'] + p[1] for p in e['foil']]
        info['elements'].append(dict(k=k + 1, chord=FW_CHORDS[k], aoa_deg=FW_AOA[k], span=FW_SPANS[k], thickness=FW_THICK, r_le=FW_R_LE, camber_fraction=FW_CAMBER, x_le=round(e['x_le'], 5), x_te=round(e['x_te'], 5),
                                     z_min=round(min(zs), 5), z_max=round(max(zs), 5), nearest_gap_to_previous=(None if e['gap_to_prev'] is None else round(e['gap_to_prev'], 5)), is_flap=flap))
    # end plates: vertical plates 0.045 high, only over the front part of element 1 (x 1.418 .. 1.475: 0.057 <= its chord 0.065), outer face flush with the element-1 tip
    e0 = els[0]; half0 = e0['span'] / 2
    za, zb = FW_PLATE_Z
    for sd in (1, -1):
        yc = sd * (half0 - FW_PLATE_T / 2 + 0.001)
        prism_xz(g_body, [(FW_PLATE_X[0], za), (FW_PLATE_X[1], za), (FW_PLATE_X[1], zb), (FW_PLATE_X[0], zb)], yc - FW_PLATE_T / 2, yc + FW_PLATE_T / 2, DARK)
    info['plate'] = dict(x=list(FW_PLATE_X), z=list(FW_PLATE_Z), height=round(zb - za, 4), length=round(FW_PLATE_X[1] - FW_PLATE_X[0], 4), thickness=FW_PLATE_T, outer_face_y=half0 + 0.001)
    top = els[-1]
    ile = top['foil'][top['i_le']]
    pivot = (top['x_le'] - 0.0008, 0.0, top['z0'] + ile[1])
    info['flap_pivot'] = [round(v, 6) for v in pivot]
    info['layout'] = [dict(k=e['k'] + 1, x0=e['x0'], z0=e['z0']) for e in els]
    return pivot, info


# ---------------------------------------------------------------- nose cone: the tip is the front-most point of the whole car (x = 1.500)
# stations: x, then the 8 numbers of body_v7.mono_ctrl (bottom half width, waist, shoulder, top half width, z bottom, z waist, z shoulder, z top).  Top line: 0.110 at the tip, 0.140 at x = 1.30, 0.170 at x = 0.85 (monotone).
_NOSE_RAW = [   # x, bottom hw, waist hw, shoulder hw, top hw, z bottom, z waist, z shoulder   ('z top' is solved from the one target curve of body_v7.nose_top_target)
    (1.290, 0.044, 0.056, 0.058, 0.034, 0.092, 0.108, 0.124),         # starts 10 mm INSIDE the monocoque (its front ring is at 1.30): the two closed solids overlap instead of sharing a ring
    (1.360, 0.038, 0.050, 0.052, 0.030, 0.094, 0.106, 0.119),
    (1.430, 0.026, 0.036, 0.037, 0.022, 0.096, 0.105, 0.113),
    (1.500, 0.008, 0.012, 0.012, 0.006, 0.098, 0.102, 0.106),         # the tip: x = 1.500
]
NOSE = [(r[0], r[1:] + (B.solve_zt(*r),)) for r in _NOSE_RAW]


def build_nose(g_body):
    """long tapered nose from the front bulkhead ring of the monocoque (x = 1.30) to the tip at x = 1.500.  Full width 0.10 - 0.12 at x = 1.30 (bottom 0.088 .. shoulder 0.116 .. -> see info).
    The front wing hangs UNDER it on two 0.020-wide posts; the nose bottom (z 0.092 .. 0.098) is >= 0.015 above the highest point of the wing group (about 0.070 at element 5)."""
    stations = [(x, B.mono_ctrl(*v)) for x, v in NOSE]
    xs = sorted({x for x, _ in NOSE} | {1.290 + 0.21 * k / 40 for k in range(41)}, reverse=True)
    K.loft_stations(g_body, stations, xs, lambda seg, s: B.BLK if seg in (0, 1) else HEX, corners=(0, 1), per=3, capA=HEX, capB=HEX)
    els = fw_layout(); e0 = els[0]
    # posts: a prism in xz (x 1.420 .. 1.460) whose foot FOLLOWS the top surface of element 1 and is sunk POST_SINK below it, so the foot is completely inside the aerofoil (no visible block on element 1);
    # only the post body (0.020 wide) is seen above the wing.  The top end goes 4 mm into the nose underside.
    POST_SINK = 0.003
    xa, xb = 1.420, 1.460
    nxs = [xa + (xb - xa) * k / 4 for k in range(5)]
    foot = [(x, e0['z0'] + zspan(e0['foil'], x - e0['x0'])[1] - POST_SINK) for x in nxs]
    ztop = 0.098 + 0.004
    poly = [foot[0], foot[-1]] + [(xb, ztop), (xa, ztop)]
    # a straight foot line between the two ends is enough: the element-1 top surface is nearly straight over 40 mm; the largest deviation is read back in the report
    for sd in (1, -1):
        y0 = sd * 0.020; y1 = sd * 0.040
        prism_xz(g_body, poly, min(y0, y1), max(y0, y1), DARK)
    dev = max(abs(foot[k][1] - (foot[0][1] + (foot[-1][1] - foot[0][1]) * k / 4)) for k in range(5))
    return dict(stations=[x for x, _ in NOSE], segments=len(NOSE) - 1, tip_x=NOSE[-1][0], posts=dict(y=[0.020, 0.040], width=0.020, x=[1.420, 1.460], foot_sink=POST_SINK, foot_z=[round(foot[0][1], 5), round(foot[-1][1], 5)], foot_line_deviation=round(dev, 6)),
                height_at_bulkhead=round(NOSE[0][1][7] - NOSE[0][1][4], 4), height_at_tip=round(NOSE[-1][1][7] - NOSE[-1][1][4], 4))


# ---------------------------------------------------------------- rear wing
RW_CHORD, RW_AOA_MAIN, RW_AOA_FLAP = 0.100, 8.0, 18.0
RW_CAMBER = 0.03
RW_MAIN_Z, RW_FLAP_Z = 0.222, 0.250          # lowest point of the main plane / of the flap.  The flap at 18 deg rises 0.035 above its lowest point, so FLAP_Z 0.250 keeps its top at ~0.285 (< the 0.290 end-plate top and < the 0.300 car height: the air box must stay the highest point)
RW_SLOT_PLAN = 0.020                          # plan gap between the main plane trailing edge and the flap leading edge
RW_HALF_IN = RW_HALF - RW_EP_T + 0.001
RW_EP_POLY = [(X_MIN, 0.170), (X_MIN + 0.16, 0.215), (X_MIN + 0.16, 0.290), (X_MIN + 0.095, 0.290), (X_MIN + 0.095, 0.252), (X_MIN + 0.070, 0.252), (X_MIN + 0.070, 0.290), (X_MIN, 0.290)]


def _rw_foil(aoa, x_te_target, z_low):
    foil = K.airfoil(RW_CHORD, 0.007, 0.0035, RW_CAMBER, aoa, n=22)
    x0 = x_te_target - min(p[0] for p in foil)          # trailing edge (min x of the outline) exactly at the target
    z0 = z_low - min(p[1] for p in foil)
    return foil, x0, z0


def build_rear_wing(g_body, g_flap):
    flap_foil, fx0, fz0 = _rw_foil(RW_AOA_FLAP, X_MIN, RW_FLAP_Z)
    flap_le = max(flap_foil, key=lambda p: p[0])
    flap_le_x = fx0 + flap_le[0]
    main_te_x = flap_le_x + RW_SLOT_PLAN
    main_foil, mx0, mz0 = _rw_foil(RW_AOA_MAIN, main_te_x, RW_MAIN_Z)
    K.foil_loft(g_body, main_foil, mx0, mz0, [-RW_HALF_IN, RW_HALF_IN], DARK, cap_mat=DARK)
    K.foil_loft(g_flap, flap_foil, fx0, fz0, [-(RW_HALF - RW_EP_T - 0.001), RW_HALF - RW_EP_T - 0.001], HEX, cap_mat=HEX)
    for sd in (1, -1):
        yc = sd * (RW_HALF - RW_EP_T / 2)
        prism_xz(g_body, RW_EP_POLY, yc - RW_EP_T / 2, yc + RW_EP_T / 2, DARK, HEX, DARK)
        y = sd * 0.040
        tube(g_body, [(-0.185, y, 0.128), (-0.120, y, 0.200), (-0.190, y, 0.238)], 0.006, 6, BLK)         # swan-neck pylon up and forward, then back into the main plane
    mz = [mz0 + p[1] for p in main_foil]; fz = [fz0 + p[1] for p in flap_foil]
    info = dict(span=RW_SPAN, chord=RW_CHORD, aoa_main=RW_AOA_MAIN, aoa_flap=RW_AOA_FLAP, camber=RW_CAMBER, flap_te_x=round(fx0 + min(p[0] for p in flap_foil), 6),
                flap_le_x=round(flap_le_x, 5), main_te_x=round(main_te_x, 5), main_z=[round(min(mz), 5), round(max(mz), 5)], flap_z=[round(min(fz), 5), round(max(fz), 5)],
                endplate_thickness=RW_EP_T, endplate_top=0.290, endplate_slot=dict(x=[X_MIN + 0.070, X_MIN + 0.095], z_bottom=0.252), pylons=2)
    zle = fz0 + flap_le[1]
    pivot = (X_MIN + 0.100 - 0.012, 0.0, zle)
    info['flap_pivot'] = [round(v, 6) for v in pivot]
    return pivot, info
