"""wings_v6.py  --  T-035 front wing (5 stacked aerofoils + bent end plates + vanes), nose cone, double-layer rear wing.  Pure Python on top of car_kit.

Frame: car-local X forward, Y left, Z up.  car_kit.airfoil() puts the LEADING EDGE at the largest x and the trailing edge at x = 0 (before the shift), a positive angle of attack lifts the tail.
Public API (each returns the pivot of the moving part and an info dict; flaps go to their own G):
    build_front_wing(g_body, g_flap) -> (pivot_FW_FLAP, info)
    build_nose(g_body)               -> info
    build_rear_wing(g_body, g_flap)  -> (pivot_RW_FLAP, info)
"""
import math
import car_kit as K
from car_kit import prism_xz, tube, loft_stations, box
from car_params_v6 import *
import body_v6 as B

# ---------------------------------------------------------------- front wing layout
FW_DX = 0.036                       # each next element starts 0.036 further BACK (so that the top element's leading edge is at 1.500 - 4 * 0.036 = 1.356 = v5 pivot x 1.20879 + 0.148)
FW_GAP_TARGET = 0.009               # centre of FW_SLOT (0.006 .. 0.012)
FW_CAMBER = 0.02
FW_Z_LOW = 0.016                    # lowest point of the lowest element
FW_HALF_IN = 0.3585                 # the elements run 1 mm into the end plates (plate inner face |y| = 0.3575)
FW_PLATE_T = 0.008
FW_PLATE_Y = FW_SPAN / 2 - FW_PLATE_T / 2          # plate centre line |y| = 0.3615  (outer face 0.3655 = half span)
FW_CENTRE_CUT = 0.045               # the 4 upper elements stop |y| < 0.045 (nose pylon region)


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


def fw_layout():
    """solve the 5 element placements.  returns list of dicts with foil outline (relative), x0, z0 (world offsets), chord, aoa, LE/TE world x, and the measured mid-chord gap to the element below"""
    els = []
    for k in range(FW_ELEMENTS):
        chord = FW_CHORD_OUTER - FW_CHORD_STEP * k
        foil = K.airfoil(chord, FW_THICK, FW_R_LE, FW_CAMBER, FW_AOA[k], n=22)
        i_le = max(range(len(foil)), key=lambda i: foil[i][0])
        x_le = X_MAX - FW_DX * k
        x0 = x_le - foil[i_le][0]
        x_te = x0 + min(p[0] for p in foil)
        if k == 0:
            z0 = FW_Z_LOW - min(p[1] for p in foil); gap = None; xm = None
        else:
            xm = 0.5 * (x_le + x_te)
            prev = els[-1]
            zup_prev = prev['z0'] + zspan(prev['foil'], xm - prev['x0'])[1]
            zlow_rel = zspan(foil, xm - x0)[0]
            z0 = zup_prev + FW_GAP_TARGET - zlow_rel
            gap = (z0 + zlow_rel) - zup_prev
        els.append(dict(k=k, chord=chord, aoa=FW_AOA[k], foil=foil, x0=x0, z0=z0, x_le=x_le, x_te=x_te, gap_mid=gap, x_mid=xm,
                        le_pt=foil[i_le]))
    return els


def bent_plate(g, sd, xa, xb, xb_top, z_s, y_flat0, R, wall_h, mat, t=FW_PLATE_T, n_arc=6, n_wall=3):
    """a flat strip of thickness t that runs along y from y_flat0 to y_s, turns up through 90 degrees (radius R) and continues straight up for wall_h: the end plate 'bending up continuously'
    out of the lowest element.  The outer face of the wall sits at |y| = FW_SPAN / 2.  Section = rectangle x in [xa, xb] (xb shrinks along the wall -> sloping front edge)."""
    y_s = FW_PLATE_Y - R                                         # arc starts here, wall centre line at FW_PLATE_Y
    path = [(y_flat0, z_s, 0.0, xb), (y_s, z_s, 0.0, xb)]
    for k in range(1, n_arc + 1):
        th = k / n_arc * math.pi / 2
        path.append((y_s + R * math.sin(th), z_s + R - R * math.cos(th), th, xb))
    z_w = z_s + R
    for k in range(1, n_wall + 1):
        path.append((FW_PLATE_Y, z_w + wall_h * k / n_wall, math.pi / 2, K.lerp(xb, xb_top, k / n_wall)))
    secs = []
    h = t / 2
    for (py, pz, th, xbb) in path:
        ny, nz = -math.sin(th), math.cos(th)
        lo = (py - ny * h, pz - nz * h); hi = (py + ny * h, pz + nz * h)
        secs.append([(xa, sd * lo[0], lo[1]), (xbb, sd * lo[0], lo[1]), (xbb, sd * hi[0], hi[1]), (xa, sd * hi[0], hi[1])])
    K.loft(g, secs, mat, mat, mat)
    return secs


def build_front_wing(g_body, g_flap):
    els = fw_layout()
    info = dict(elements=[], plate=None)
    for e in els:
        k = e['k']; flap = (k == FW_ELEMENTS - 1)
        g = g_flap if flap else g_body
        mat = HEX if flap else DARK
        if k == 0:
            K.foil_loft(g, e['foil'], e['x0'], e['z0'], [-FW_HALF_IN, FW_HALF_IN], mat, cap_mat=mat)
        else:
            for sd in (1, -1):
                K.foil_loft(g, e['foil'], e['x0'], e['z0'], [sd * FW_CENTRE_CUT, sd * FW_HALF_IN], mat, cap_mat=mat)
        zs = [e['z0'] + p[1] for p in e['foil']]
        info['elements'].append(dict(k=k, chord=round(e['chord'], 4), aoa_deg=e['aoa'], thickness=FW_THICK, r_le=FW_R_LE, x_le=round(e['x_le'], 5), x_te=round(e['x_te'], 5),
                                     z_min=round(min(zs), 5), z_max=round(max(zs), 5), mid_chord_gap_to_below=(None if e['gap_mid'] is None else round(e['gap_mid'], 5)), is_flap=flap))
    # end plates: bend up out of element 0 (lowest); z_s = mid height of element 0 at its mid chord
    e0 = els[0]; xm0 = 0.5 * (e0['x_le'] + e0['x_te']); lo0, up0 = zspan(e0['foil'], xm0 - e0['x0'])
    z_s = e0['z0'] + 0.5 * (lo0 + up0)
    xa, xb = els[-1]['x_te'] - 0.004, e0['x_le'] - 0.010
    R, wall_h = 0.035, 0.100
    for sd in (1, -1):
        bent_plate(g_body, sd, xa, xb, xb - 0.060, z_s, FW_HALF_IN - 0.035, R, wall_h, DARK)
        # 2 outward turning vanes ('wing blades') standing on the lowest element, just inside the plate
        for yv in (FW_HALF_IN - 0.045, FW_HALF_IN - 0.085):
            zb = e0['z0'] + zspan(e0['foil'], 1.40 - e0['x0'])[0] + 0.004
            prism_xz(g_body, [(1.45, zb), (1.35, zb + 0.002), (1.35, zb + 0.040), (1.41, zb + 0.046)], sd * yv, sd * yv + sd * 0.004, DARK)
    info['plate'] = dict(thickness=FW_PLATE_T, bend_radius=R, wall_height=wall_h, z_start=round(z_s, 5), top_z=round(z_s + R + wall_h + FW_PLATE_T / 2, 5), outer_face_y=FW_SPAN / 2, vanes_per_side=2)
    top = els[-1]
    ile = top['le_pt']
    pivot = (top['x_le'] - 0.0008, 0.0, top['z0'] + ile[1])
    info['flap_pivot'] = [round(v, 6) for v in pivot]
    info['layout'] = [dict(k=e['k'], x0=e['x0'], z0=e['z0']) for e in els]
    return pivot, info


# ---------------------------------------------------------------- nose cone
NOSE = [   # x, then the 8 numbers of body_v6.mono_ctrl (bot hw, waist hw, shoulder hw, top hw, z bottom, z waist, z shoulder, z top)
    (1.290, (0.020, 0.028, 0.030, 0.014, 0.050, 0.062, 0.074, 0.082)),     # starts 10 mm INSIDE the monocoque (its front ring is at 1.30): the two closed solids overlap instead of sharing a ring (a shared ring welds into 4-face edges)
    (1.36, (0.016, 0.022, 0.024, 0.011, 0.047, 0.058, 0.068, 0.074)),
    (1.42, (0.012, 0.017, 0.018, 0.008, 0.045, 0.054, 0.062, 0.067)),
    (1.47, (0.008, 0.011, 0.012, 0.006, 0.043, 0.049, 0.055, 0.058)),
]


def build_nose(g_body):
    """long tapered nose: 4 spline-lofted stations (3 transition segments) from the front bulkhead ring of the monocoque (x = 1.30) to the tip at x = 1.47, plus a central pylon down to the lowest element"""
    stations = [(x, B.mono_ctrl(*v)) for x, v in NOSE]
    xs = sorted({x for x, _ in NOSE} | {1.290 + 0.18 * k / 26 for k in range(27)}, reverse=True)
    K.loft_stations(g_body, stations, xs, lambda seg, s: B.BLK if seg in (0, 1) else HEX, corners=(0, 1), per=3, capA=HEX, capB=HEX)
    els = fw_layout(); e0 = els[0]
    xp0, xp1 = 1.40, 1.46
    zlo = e0['z0'] + zspan(e0['foil'], 0.5 * (xp0 + xp1) - e0['x0'])[1] - 0.004
    box(g_body, 0.5 * (xp0 + xp1), 0.0, 0.5 * (zlo + 0.050), xp1 - xp0, 0.016, 0.050 - zlo, DARK)
    return dict(stations=[x for x, _ in NOSE], segments=len(NOSE) - 1, tip_x=NOSE[-1][0], pylon_z=[round(zlo, 4), 0.050],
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
