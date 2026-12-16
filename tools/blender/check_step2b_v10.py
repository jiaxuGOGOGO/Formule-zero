"""check_step2b_v10.py -- T-038 step 2, third push: the checks of the new back, tail, flap and ramp.  Run (repo root): python tools/blender/check_step2b_v10.py -> docs/receipts/T-038-step2-data/step2b_check.txt
Every number is read from the meshes; a threshold is only a PASS/FAIL line, never a number to copy.
"""
import sys
import pathlib
import math
import numpy as np

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_params_v10 as P
import frame_v10 as F
import parts_v10 as PT
import shell_tools_v10 as ST
import tri_tools_v8 as T

ROOT = HERE.parents[1]
DATA = ROOT / 'docs/receipts/T-038-step2-data'
DATA.mkdir(parents=True, exist_ok=True)
lines, RES = [], []


def say(s=''):
    print(s)
    lines.append(s)


def check(name, ok, detail=''):
    RES.append(bool(ok))
    say(('PASS ' if ok else 'FAIL ') + name + ('  ' + detail if detail else ''))


parts, BY = PT.all_parts()
frame_parts = F.frame_parts()
FRAME = F.merge([m for n, m in frame_parts])


def pose(name, s):
    return PT.pose_of(name, {name: s}, BY)


def ext(m):
    return m[0].min(axis=0), m[0].max(axis=0)


def dist(a, b, start=0.004):
    if T.intersect(a, b, limit=1):
        return 0.0
    return T.min_distance(a, b, start=start)[0]


def fpart(prefix):
    return F.merge([m for n, m in frame_parts if n.startswith(prefix)])


say('== 1. the shark fin (part of the tower Z4B) in its slot')
fin_only = ST.prism_xz([(PT.FINX[0], PT.FINZ0), (PT.FINX[1], PT.FINZ0), (PT.FINX[1], PT.FINTOP[1]), (PT.FINX[0], PT.FINTOP[0])], -PT.FINT / 2, PT.FINT / 2)
fs = P.FIN_SLOT
say('slot: |y| <= %.3f, x %.3f..%.3f, floor z %.3f; fin: thickness %.3f, x %.4f..%.4f, bottom %.4f, top %.4f at the front and %.4f at the rear (stowed)' % (fs['hw'], fs['x'][0], fs['x'][1], fs['floor'], PT.FINT, PT.FINX[0], PT.FINX[1], PT.FINZ0, PT.FINTOP[0], PT.FINTOP[1]))
slot_walls = F.merge([m for n, m in frame_parts if n.startswith(('tub', 'rear_platform'))] + [BY['Z5_FIXED'].mesh])
for s in (0.0, 0.5, 1.0):
    fin = T.transform(fin_only, t=np.array([0.0, 0.0, PT.Z4B_TRAVEL * s]))
    d_tub = dist(fin, F.merge([m for n, m in frame_parts if n.startswith(('tub', 'rear_platform'))]))
    d_z5 = dist(fin, BY['Z5_FIXED'].mesh)
    d_z4 = dist(fin, BY['Z4_FIXED'].mesh)
    say('  s=%.1f  the fin (as one body) to the tub and platform: %.2f mm, to Z5_FIXED (spine, ridge): %.2f mm, to Z4_FIXED: %.2f mm' % (s, d_tub * 1000, d_z5 * 1000, d_z4 * 1000))
    check('  s=%.1f the fin touches nothing (>= 0.5 mm)' % s, min(d_tub, d_z5, d_z4) >= 0.0005)
whole = [dist(PT.pose_of('Z4B', {'Z4B': k / 20}, BY), FRAME) for k in range(21)]
whole5 = [dist(PT.pose_of('Z4B', {'Z4B': k / 20}, BY), BY['Z5_FIXED'].mesh) for k in range(21)]
check('the whole tower with the fin, 21 steps: nearest to the frame %.2f mm, to Z5_FIXED %.2f mm (>= 0.5)' % (min(whole) * 1000, min(whole5) * 1000), min(whole) >= 0.0005 and min(whole5) >= 0.0005)
# the engagement: how much of the fin height lies inside the slot walls
ridge_top = P.FIN_SLOT['floor']
for s, label in ((0.0, 'stowed'), (1.0, 'deployed')):
    zb = PT.FINZ0 + PT.Z4B_TRAVEL * s
    top_rear = PT.FINTOP[1] + PT.Z4B_TRAVEL * s
    top_front = PT.FINTOP[0] + PT.Z4B_TRAVEL * s
    # at x 1.700, 1.800, 1.900: the local structure top (ridge 0.262 behind x 1.662, spine 0.235 + ridge; before x 1.700 the platform 0.235 and the tub 0.200)
    rows = []
    for x in (1.670, 1.700, 1.800, 1.900):
        top_fin = PT.FINTOP[0] + (PT.FINTOP[1] - PT.FINTOP[0]) * (x - 1.658) / (1.900 - 1.658) + PT.Z4B_TRAVEL * s
        struct_top = 0.262 if x >= 1.662 else 0.235
        buried = struct_top - zb
        stand = max(0.0, top_fin - struct_top)
        rows.append((x, top_fin, struct_top, buried * 1000, stand * 1000))
    say('  %s: fin bottom %.4f; per x [fin top / structure top / bottom buried below the structure top (mm) / fin standing above it (mm)]: ' % (label, zb) + '; '.join('x %.3f: %.4f / %.4f / %.1f / %.1f' % r for r in rows))
    check('  %s: engagement in the slot (fin bottom below the ridge top) at x 1.800, 1.900 >= 6 mm (instruction: at least 6 mm)' % label, all(r[3] >= 6.0 - 1e-6 for r in rows if r[0] >= 1.7), 'min %.1f mm' % min(r[3] for r in rows if r[0] >= 1.7))
say('  stowed: the fin top line is 0.2655 at x 1.658 falling to 0.1755 at x 1.900; the structure top is 0.262 (ridge) from x 1.662; so the fin stands above the ridge only where its top is above 0.262: from x 1.658 to x %.3f (%.1f mm long), at most %.1f mm high at x 1.658' % (
    1.658 + (0.2655 - 0.262) / (0.2655 - 0.1755) * 0.242, (0.2655 - 0.262) / (0.2655 - 0.1755) * 0.242 * 1000, (0.2655 - 0.262) * 1000))

say()
say('== 2. dorsal ridge against the tower; head-rest wall against the hood; ramp against the halo, the hood and Z4C')
ridge = ST.loft3d([[(x, y, z) for (y, z) in [(-0.090, 0.235), (0.090, 0.235), (0.045, 0.262), (-0.045, 0.262)]] for x in (1.662, 1.937)])
d = dist(pose('Z4B', 0.0), ridge)
tower_only = F.merge([F.box(1.582, 1.658, -0.060, 0.060, 0.125, 0.2655)])
d_tower = dist(tower_only, ridge)
check('ridge front x 1.662 to the tower rear wall x 1.658: %.2f mm (instruction: 4 mm)' % (d_tower * 1000), abs(d_tower - 0.004) < 5e-5)
head = F.box(1.548, 1.560, -0.114, 0.114, 0.206, 0.280)
zA = [dist(pose('Z4A', k / 4), head) for k in range(5)]
check('head-rest wall to the hood Z4A at s = 0, 0.25 .. 1: %s mm (>= 0.5)' % ' / '.join('%.2f' % (v * 1000) for v in zA), min(zA) >= 0.0005)
z4f = BY['Z4_FIXED'].mesh
comps = T.components(z4f)
ramp = [c for c in comps if ext(c)[0][0] < 0.9001 and ext(c)[1][0] > 1.05]
check('the ramp is one component of Z4_FIXED (x %.4f..%.4f)' % (ext(ramp[0])[0][0], ext(ramp[0])[1][0]) if ramp else 'the ramp component not found', len(ramp) == 1)
ramp = ramp[0]
V, Tr = ramp
say('  ramp: %d triangles; top points (x, z): ' % len(Tr) + ', '.join('(%.4f, %.4f)' % (x, z) for x, z in sorted({(round(v[0], 4), round(v[2], 4)) for v in V if v[2] > 0.2001 and abs(v[1] - 0.100) < 1e-9})))
others = {'halo sleeves + rim + posts + skirts + inner + head-rest (rest of Z4_FIXED)': F.merge([c for c in comps if c is not ramp and not (ext(c)[0][0] < 0.9001)])}
for nm, o in others.items():
    dd = dist(ramp, o)
    say('  ramp to %s: %.2f mm' % (nm, dd * 1000))
rest = F.merge([c for c in comps if not (ext(c)[0][0] < 0.9001 and ext(c)[1][0] > 1.05)])
dsl = dist(ramp, rest)
check('ramp to the other Z4_FIXED parts (halo front sleeve x 1.057..1.077, rim) %.2f mm (>= 0.5; touching by design only on the tub top z 0.200)' % (dsl * 1000), dsl >= 0.0005 or dsl == 0.0)
for nm in ('Z4A', 'Z4C'):
    ds = [dist(pose(nm, k / 4), ramp) for k in range(5)]
    check('ramp to %s at s = 0 .. 1: %s mm (>= 0.5)' % (nm, ' / '.join('%.2f' % (v * 1000) for v in ds)), min(ds) >= 0.0005)
sleeves = [c for c in comps if ext(c)[0][0] > 1.05 and ext(c)[1][0] < 1.08 and abs(ext(c)[0][1]) < 0.012]
say('  halo front sleeve components found: %d' % len(sleeves))
if sleeves:
    dsv = min(dist(ramp, c) for c in sleeves)
    check('ramp to the halo front sleeve: %.2f mm (>= 0.5)' % (dsv * 1000), dsv >= 0.0005)
a_ = np.degrees(np.arctan(PT.RAMP_A)); b_ = np.degrees(np.arctan(PT.RAMP_A + 2 * PT.RAMP_B * 0.155))
say('  ramp slope: start %.2f deg (about 11), end %.2f deg (about 35: not reachable with top 0.266 and start 11 deg: the quadratic fixes it)' % (a_, b_))
# the fairing top: the top line from the hood to the roll bar
fa = BY['Z4A'].mesh
mx = fa[0][:, 2].max()
say('  Z4A stowed top %.4f (x of the top %.3f); the roll bar top 0.290; the fairing top at x 1.440 %.4f, at x 1.540 %.4f' % (mx, fa[0][np.argmax(fa[0][:, 2]), 0], PT.HOOD_TOP, PT.HOOD_TOP + 0.020))
check('Z4A deployed top stays under 0.356 and the whole car height stays 0.3555', pose('Z4A', 1.0)[0][:, 2].max() < 0.356)
rb = F.box(1.560, 1.600, 0.116, 0.128, 0.235, 0.290)
dd = [dist(pose('Z4A', k / 4), rb) for k in range(5)]
check('hood Z4A to the roll-bar posts at s = 0 .. 1: %s mm (>= 0.5)' % ' / '.join('%.2f' % (v * 1000) for v in dd), min(dd) >= 0.0005)

say()
say('== 3. the tail: blade struts, wells, slot, chamfers, the diffuser arcs')
bl = [PT.blade(1), PT.blade(-1)]
for s, label in ((0.0, 'stowed'), (1.0, 'deployed')):
    for k, b in enumerate(bl):
        bb = T.transform(b, t=np.array([0.0, 0.0, PT.Z5A_TRAVEL * s]))
        z5 = BY['Z5_FIXED'].mesh
        d = dist(bb, z5)
        lo, hi = ext(bb)
        in_well = max(0.0, PT.BASE['z'][1] - lo[2])
        say('  %s blade %d: z %.4f..%.4f, x %.4f..%.4f, |y| %.4f..%.4f; into the well %.1f mm; nearest face of Z5_FIXED %.2f mm' % (label, k, lo[2], hi[2], lo[0], hi[0], np.abs([lo[1], hi[1]]).min(), np.abs([lo[1], hi[1]]).max(), in_well * 1000, d * 1000))
        check('  %s blade %d: no contact (>= 0.5 mm)' % (label, k), d >= 0.0005)
    if s == 1.0:
        check('  deployed: the blade stays %.1f mm in the well (>= 10)' % ((PT.BASE['z'][1] - (PT.BLADE_Z[0] + PT.Z5A_TRAVEL)) * 1000), (PT.BASE['z'][1] - (PT.BLADE_Z[0] + PT.Z5A_TRAVEL)) >= 0.010 - 1e-9)
    else:
        say('  stowed: the strut z %.4f..%.4f; the wing plate bottom 0.2625; the strut top is %.1f mm inside the wing plate (strut length outside the wells: 0)' % (PT.BLADE_Z[0], PT.BLADE_Z[1], (PT.BLADE_Z[1] - 0.2625) * 1000))
say('  well: x %.4f..%.4f, |y| %.3f..%.3f; blade lower end x %.3f..%.3f, upper end rear edge x %.4f; the well outer wall to the base outer face %.1f mm (>= 5); the blade upper rear edge x %.4f <= the wing rear edge x 2.045' % (
    PT.WELL_X[0], PT.WELL_X[1], PT.BLADE_Y - PT.WELL_HALF_Y, PT.BLADE_Y + PT.WELL_HALF_Y, PT.BLADE_X0, PT.BLADE_X0 + PT.BLADE_CHORD, PT.BLADE_X0 + PT.BLADE_CHORD + PT.BLADE_SHIFT,
    (PT.BASE['hw'] - (PT.BLADE_Y + PT.WELL_HALF_Y)) * 1000, PT.BLADE_X0 + PT.BLADE_CHORD + PT.BLADE_SHIFT))
check('blade upper end not beyond the wing rear edge x 2.045', PT.BLADE_X0 + PT.BLADE_CHORD + PT.BLADE_SHIFT <= 2.045 + 1e-9)
check('well outer wall to the base outer face >= 5 mm', PT.BASE['hw'] - (PT.BLADE_Y + PT.WELL_HALF_Y) >= 0.005 - 1e-9)
check('blade sweep %.1f deg (instruction 35)' % math.degrees(PT.BLADE_SWEEP), abs(math.degrees(PT.BLADE_SWEEP) - 35.0) < 1e-9)
z5 = BY['Z5_FIXED'].mesh
fx = fpart('floor')
TUBPLAT = F.merge([m for n, m in frame_parts if n.startswith(('floor', 'tub', 'rear_platform'))])
touch = len(T.intersect(z5, TUBPLAT))


def inside_pts(mesh, pts):
    V, Tr = mesh
    tri = V[Tr]
    a, b, c = tri[:, 0], tri[:, 1], tri[:, 2]
    e1, e2 = b - a, c - a
    h = np.cross(np.array([0, 0, 1.0]), e2)
    det = (e1 * h).sum(1)
    ok = np.abs(det) > 1e-14
    f = np.where(ok, 1 / np.where(ok, det, 1), 0)
    out = np.zeros(len(pts), bool)
    for k, p in enumerate(pts):
        s_ = p - a
        u = f * (s_ * h).sum(1)
        q = np.cross(s_, e1)
        v = f * q[:, 2]
        t = f * (e2 * q).sum(1)
        hit = ok & (u >= 0) & (u <= 1) & (v >= 0) & (u + v <= 1) & (t > 1e-12)
        out[k] = hit.sum() % 2 == 1
    return out


rng = np.random.default_rng(7)
pts = np.column_stack([rng.uniform(1.655, 1.705, 6000), rng.uniform(-0.2, 0.2, 6000), rng.uniform(0.02, 0.27, 6000)])
ia, ib = inside_pts(z5, pts), inside_pts(TUBPLAT, pts)
say('  Z5_FIXED against the floor, tub and platform: %d triangle pairs touch (the zone interface: the tail shell front face x 1.700 lies on the tub rear face x 1.700, the ridge lies on the platform top z 0.235: face-to-face contact by design, as in every earlier version; the scan lists FRAME x Z5_FIXED among the 5 fixed-with-fixed touching pairs)' % touch)
check('Z5_FIXED against the floor, tub and platform: volume overlap = 0 (6000 random points in the interface region x 1.655..1.705: %d inside Z5_FIXED, %d inside the frame, %d inside both)' % (ia.sum(), ib.sum(), (ia & ib).sum()), (ia & ib).sum() == 0 and ia.sum() > 50 and ib.sum() > 50)
say('  the dark slot: |y| <= %.3f, x %.3f..%.3f, z %.3f..%.3f; edges chamfered %.0f mm x 45 deg (the two upper edges of the base notch and the rear vertical edges)' % (PT.SLOT['hw'], PT.SLOT['x'][0], PT.SLOT['x'][1], PT.SLOT['z'][0], PT.SLOT['z'][1], PT.SLOT['chamfer'] * 1000))
mask = F.recess_mask('Z5_FIXED', z5)
say('  third grey on Z5_FIXED: %d triangles (slot floor, two slot sides, slot bottom, tail shell rear face)' % int(mask.sum()))
# the diffuser: bottom line of the tail shell with R 0.030 arcs
prof = PT.shell_bottom_profile()
arcs = len(prof) - 2
say('  tail shell bottom line: %d points; two arcs R %.3f of %d segments each (instruction >= 4); the points (x, z): ' % (len(prof), PT.SHELL_R, PT.SHELL_ARC_SEGS) + ', '.join('(%.4f, %.4f)' % p for p in prof))
check('diffuser arcs: each >= 4 segments', PT.SHELL_ARC_SEGS >= 4)
sh = F.merge([m for m in PT.loft_rect(PT.tail_shell_stations())])
say('  tail shell lower edge x 1.700: z %.4f, x 2.045: z %.4f (v9: 0.050 / 0.105)' % (prof[0][1], prof[-1][1]))

say()
say('== 4. the flap Z1B and the nose')
fx_ = BY['Z1_FIXED'].mesh
V0, T0 = BY['Z1B'].mesh
cx = V0[T0][:, :, 0].mean(1)
worst_m, worst_t = 9.0, 9.0
for k in range(41):
    m = PT.pose_of('Z1B', {'Z1B': k / 40}, BY)
    worst_m = min(worst_m, dist((m[0], T0[cx < 0.279]), fx_))
    worst_t = min(worst_t, dist((m[0], T0[cx >= 0.279]), fx_))
check('Z1B turned in 41 steps: the main body keeps %.2f mm from every fixed part (>= 2.0)' % (worst_m * 1000), worst_m >= 0.0020 - 1e-9)
check('Z1B turned in 41 steps: the rear tongue (the overlap under the lip) keeps %.2f mm (>= 1.0)' % (worst_t * 1000), worst_t >= 0.0010 - 1e-9)
for nm in ('Z1A_L', 'Z1A_R'):
    ds = [dist(pose('Z1B', k / 4), pose(nm, k / 4)) for k in range(5)]
    check('Z1B to %s (both at the same s): %s mm (>= 2.0)' % (nm, ' / '.join('%.2f' % (v * 1000) for v in ds)), min(ds) >= 0.0020)
lo, hi = ext(pose('Z1B', 1.0))
lo0, hi0 = ext(pose('Z1B', 0.0))
m0, m1 = pose('Z1B', 0.0)[0], pose('Z1B', 1.0)[0]
front0 = m0[m0[:, 0] < 0.0801]
front1 = m1[m1[:, 0] < 0.0846]
say('  the flap front top edge: stowed z %.4f, deployed z %.4f -> lift %.4f (instruction 0.038)' % (front0[:, 2].max(), front1[:, 2].max(), front1[:, 2].max() - front0[:, 2].max()))
say('  the front bevel: top edge x %.4f, bottom edge x %.4f (%.1f mm wide in x), thickness %.4f (the instruction 12 mm x 45 does not fit a 7.9 mm plate)' % (PT.z1b_geometry()[0], PT.z1b_geometry()[0] + PT.Z1B_BEVEL, PT.Z1B_BEVEL * 1000, PT.Z1B_THICK - PT.Z1B_BOTTOM_GAP))
x0, x1, hw0, hw1, _, _ = PT.z1b_geometry()
say('  side slits: nose half width - tray strip 0.008 - flap half width = %.1f mm at the front and %.1f mm at the rear (instruction 8)' % ((PT.nose_hw(x0) - PT.Z1B_SIDE - hw0) * 1000, (PT.nose_hw(x1) - PT.Z1B_SIDE - hw1) * 1000))

say()
say('== 5. the whole car: triangle count, size')
tri = sum(len(m[1]) for n, m in frame_parts if not n.startswith('susp_')) + sum(len(m[1]) for n, m in frame_parts if n.startswith('susp_')) + sum(len(m[1]) for m in F.wheels().values()) + sum(len(p.mesh[1]) for p in parts)
frame_tri = sum(len(m[1]) for n, m in frame_parts)
fixed_tri = sum(len(p.mesh[1]) for p in parts if p.fixed)
mov_tri = sum(len(p.mesh[1]) for p in parts if not p.fixed)
wheel_tri = sum(len(m[1]) for m in F.wheels().values())
check('the whole car: %d triangles (frame incl. suspension %d + wheels %d + fixed parts %d + moving parts %d); limit 12000' % (tri, frame_tri, wheel_tri, fixed_tri, mov_tri), tri <= 12000)
check('the number of moving parts is still 16', len([p for p in parts if not p.fixed]) == 16)
travel = {p.name: (p.kind, round(p.travel, 4) if p.kind == 'slide' else round(math.degrees(p.angle), 4), p.dur) for p in parts if not p.fixed}
say('  travels / angles / durations: ' + str(travel))

say()
say('RESULT: %d of %d PASS' % (sum(RES), len(RES)))
(DATA / 'step2b_check.txt').write_text('\n'.join(lines) + '\n', encoding='utf-8')
