"""wheel_v7.py -- T-035r1 wheel (tyre + rim face + spokes + centre disc), pure Python, no bpy.

Frame: car-local X forward, Y left, Z up; wheel axis = Y; centre (wx, wy, WR); sd = +1 for a left wheel (wy > 0), -1 for a right wheel;
the OUTBOARD face points to +y*sd.  The tyre is ONE closed solid of revolution (group 1); then the centre disc (group 2) and 10 spoke ribs (groups 3..12), each a closed solid.

Public API
    build_wheel_v7(wx, wy, Hh, dish, segments=RADIAL_SEG) -> (G, (wx, wy, WR))
        the G instance carries the measured facts as the attribute `g.info` (dict, keys below).
    build_wheel_v7_info(wx, wy, Hh, dish, segments=RADIAL_SEG) -> (G, (wx, wy, WR), info)
    shoulder_radius(Hh) -> (radius_used, shrunk_flag)

Tyre profile (r, y) with y = axial distance from the wheel centre plane, + = outboard, revolved about the axis
    outboard face  : disc (FCE) | lip r 0.062..0.068 (STL, the ONLY bright faces) | face | slanted rim wall RIM_R -> r 0.075 (FCE, rises from the dished height hp = Hh - dish to the sidewall plane Hh)
    sidewall       : r 0.075 .. shoulder start on the plane y = Hh (SWL) with the WHITE ring r 0.098 +- 0.00175 (WHT) as real bands of the profile
    shoulder       : quarter arc, centre (WR - Rs, yt), tangent to the flat tread at (WR, yt), >= 4 chords, BLK
    tread          : cylinder r = WR, |y| <= yt = TREAD_FLAT * Hh (axial width exactly TREAD_FLAT * 2 Hh), BLK, NO ground flattening
    inboard        : mirrored shoulder + flat inboard face y = -Hh down to the axis (BLK, watertight)

SHOULDER RADIUS.  Rs = SHOULDER_R (0.020) if yt + SHOULDER_R <= Hh, otherwise Rs = Hh - yt = Hh - 0.35 * (2 Hh) (the arc then ends exactly on the sidewall plane y = Hh).
    front (Hh 0.0485): yt 0.03395, 0.020 does not fit -> Rs = 0.01455 (SHRUNK, reported in info['shoulder_r'] and info['shoulder_shrunk']).
    rear  (Hh 0.075) : yt 0.0525, 0.020 fits, the arc ends at y = 0.0725; a 0.0025 wide cylindrical land (r = WR - Rs, BLK) joins it to the sidewall plane y = Hh.
KNOWN CONFLICT (spec).  The shoulder (tangent to the sidewall direction at its end) starts at r = WR - Rs, but the white ring spans r 0.09625..0.09975.  With Rs = 0.020 (rear) the
    shoulder starts at r 0.094 so the ring lies ON the arc (still a real band, radial width exactly RING_W, r measured from the axis); with the shrunk front Rs the shoulder starts at
    r 0.09945 and only the outer 0.0003 of the ring lies on the arc.  info['ring_on_flat_sidewall'] tells which part of the ring is on the flat sidewall plane.
Arc material: SWL below the ring, WHT inside it, BLK above it.
"""
import math
from car_kit import G, qdir, hex8, prism_xz
from car_params_v7 import (WR, TREAD_FLAT, SHOULDER_R, RADIAL_SEG, SPOKES, RIM_R, LIP_R0, LIP_R1, RING_C, RING_W, HUB_R,
                           BLK, STL, WHT, SWL, FCE)

SW_SPLIT = 0.075                       # sidewall: inner part (r < 0.075) Wheel_Face, outer part Tyre_Sidewall
RING_R0, RING_R1 = RING_C - RING_W / 2, RING_C + RING_W / 2
ARC_N = 4                              # uniform chords of every quarter-arc shoulder (ring edges add extra points on the outboard one)
SPOKE_W, SPOKE_W_TOP, SPOKE_PAIR, SPOKE_H, SPOKE_SINK = 0.006, 0.0044, 0.014, 0.007, 0.001   # rib base width, top width, centre distance of the 2 ribs of a pair, raise above dish plane, embed
SPOKE_RIN, SPOKE_ROUT = HUB_R, RIM_R - 0.001
HUB_H, HUB_SIDES = 0.009, 24           # centre disc raise above the dish plane, polygon sides


def shoulder_radius(Hh):
    """(Rs, shrunk): SHOULDER_R, or Hh - TREAD_FLAT*Hh when 0.020 would not fit between the flat tread edge and the sidewall plane"""
    yt = TREAD_FLAT * Hh
    if yt + SHOULDER_R <= Hh + 1e-12: return SHOULDER_R, False
    return Hh - yt, True


def _profile(Hh, dish):
    """returns pts [(r, y)], mats [material of segment i -> i+1], info"""
    hp = Hh - dish
    yt = TREAD_FLAT * Hh
    Rs, shrunk = shoulder_radius(Hh)
    cx = WR - Rs                                    # arc centre radius; shoulder starts here
    land = Hh - (yt + Rs)
    if land < 1e-12: land = 0.0
    pts = [(0.0, hp), (LIP_R0, hp), (LIP_R1, hp), (RIM_R, hp), (SW_SPLIT, Hh)]
    mats = [FCE, STL, FCE, FCE]
    # flat sidewall (outboard): breakpoints at the ring edges that lie on the flat part
    flat = sorted({SW_SPLIT, cx} | {R for R in (RING_R0, RING_R1) if SW_SPLIT < R < cx - 1e-12})
    for r in flat[1:]: pts.append((r, Hh))

    def flat_mat(rm): return WHT if RING_R0 < rm < RING_R1 else SWL
    for i in range(len(flat) - 1): mats.append(flat_mat(0.5 * (flat[i] + flat[i + 1])))
    if land > 0.0:
        pts.append((cx, yt + Rs)); mats.append(BLK)               # the cylindrical land, 0.0025 wide for the rear tyre
    # outboard arc, phi from 90 deg (sidewall end) down to 0 (tread edge); ring edges lying on the arc add their own points
    ring_phi = []
    for R in (RING_R0, RING_R1):
        if cx < R < WR: ring_phi.append(math.acos((R - cx) / Rs))
    uni = [math.pi / 2 * (1 - k / ARC_N) for k in range(ARC_N + 1)]
    phis = [uni[0]] + [p for p in uni[1:-1] if all(abs(p - q) > math.radians(1.5) for q in ring_phi)] + ring_phi + [0.0]
    phis = sorted(set(phis), reverse=True)
    for k in range(1, len(phis)):
        a, b = phis[k - 1], phis[k]
        r = WR if b == 0.0 else cx + Rs * math.cos(b)
        y = yt if b == 0.0 else yt + Rs * math.sin(b)
        rm = cx + Rs * 0.5 * (math.cos(a) + math.cos(b))
        pts.append((r, y))
        mats.append(SWL if rm <= RING_R0 else (WHT if rm < RING_R1 else BLK))
    # tread, then the inboard shoulder (mirrored, hidden), land, flat inboard face
    pts.append((WR, -yt)); mats.append(BLK)
    for k in range(1, ARC_N + 1):
        b = math.pi / 2 * k / ARC_N
        pts.append((cx + Rs * math.cos(b), -(yt + Rs * math.sin(b)))); mats.append(BLK)
    pts[-1] = (cx, -(yt + Rs))
    if land > 0.0:
        pts.append((cx, -Hh)); mats.append(BLK)
    else:
        pts[-1] = (cx, -Hh)
    pts.append((0.0, -Hh)); mats.append(BLK)
    assert len(mats) == len(pts) - 1
    info = dict(shoulder_r=Rs, shoulder_shrunk=shrunk, shoulder_start_r=cx, flat_half_width=yt, tread_width=2 * yt, land=land, hp=hp,
                ring_r0=RING_R0, ring_r1=RING_R1, ring_on_flat_sidewall=(RING_R0 >= SW_SPLIT and RING_R1 <= cx + 1e-12),
                outboard_arc_chords=len(phis) - 1, inboard_arc_chords=ARC_N)
    return pts, mats, info


def build_wheel_v7_info(wx, wy, Hh, dish, segments=RADIAL_SEG):
    if segments < 32: raise ValueError('segments must be >= 32')
    g = G(); sd = 1 if wy > 0 else -1; cz = WR
    pts, mats, info = _profile(Hh, dish)
    hp = info['hp']
    P = lambda r, y, a: (wx + r * math.cos(a), wy + sd * y, cz + r * math.sin(a))
    # ---- group 1: the tyre = closed solid of revolution, every profile band divided into `segments` quads (a band that touches the axis becomes `segments` triangles)
    g.new(); info['tyre_group'] = g.grp
    for k in range(segments):
        a0, a1 = k * 2 * math.pi / segments, (k + 1) * 2 * math.pi / segments; am = 0.5 * (a0 + a1)
        for j in range(len(mats)):
            (r0, y0), (r1, y1) = pts[j], pts[j + 1]
            nr, ny = -(y1 - y0), (r1 - r0)                      # outward normal of the band in the (r, y) plane
            qdir(g, P(r0, y0, a0), P(r0, y0, a1), P(r1, y1, a1), P(r1, y1, a0), nr * math.cos(am), ny * sd, nr * math.sin(am), mats[j])
    # ---- group 2: centre disc
    ylo, yhi = wy + sd * (hp - SPOKE_SINK), wy + sd * (hp + HUB_H)
    poly = [(wx + HUB_R * math.cos(2 * math.pi * i / HUB_SIDES), cz + HUB_R * math.sin(2 * math.pi * i / HUB_SIDES)) for i in range(HUB_SIDES)]
    prism_xz(g, poly, ylo, yhi, BLK); info['hub_group'] = g.grp
    # ---- groups 3..: ribs, 5 pairs of 2 (10 distinct closed solids)
    info['spoke_groups'] = []
    nsp = SPOKES // 2
    for gi in range(nsp):
        th = math.radians(90 + gi * 360.0 / nsp)
        er = (math.cos(th), math.sin(th)); et = (-math.sin(th), math.cos(th))
        for u in (-SPOKE_PAIR / 2, SPOKE_PAIR / 2):
            def Q(r, t, h): return (wx + er[0] * r + et[0] * t, wy + sd * h, cz + er[1] * r + et[1] * t)
            hb, ht = hp - SPOKE_SINK, hp + SPOKE_H
            wb, wt = SPOKE_W / 2, SPOKE_W_TOP / 2
            hex8(g, [Q(SPOKE_RIN, u - wb, hb), Q(SPOKE_ROUT, u - wb, hb), Q(SPOKE_ROUT, u + wb, hb), Q(SPOKE_RIN, u + wb, hb),
                     Q(SPOKE_RIN, u - wt, ht), Q(SPOKE_ROUT, u - wt, ht), Q(SPOKE_ROUT, u + wt, ht), Q(SPOKE_RIN, u + wt, ht)], BLK)
            info['spoke_groups'].append(g.grp)
    info['segments'] = segments; info['spokes'] = len(info['spoke_groups']); info['hub_sides'] = HUB_SIDES
    info['tris'] = g.ntris(); info['hh'] = Hh; info['dish'] = dish
    g.info = info
    return g, (wx, wy, cz), info


def build_wheel_v7(wx, wy, Hh, dish, segments=RADIAL_SEG):
    """-> (G, (wx, wy, WR)); the measured / used values (shoulder_r, shoulder_shrunk, tread_width, spokes, ...) are in `g.info`"""
    g, c, _ = build_wheel_v7_info(wx, wy, Hh, dish, segments)
    return g, c
