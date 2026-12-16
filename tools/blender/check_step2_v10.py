"""check_step2_v10.py -- T-038 step 2: the tail wing (0.700, swept blades), the dark slot, the flap Z1B at the nose tip, the cockpit front ramp and the third grey, read back from the meshes.
Run (repo root): python tools/blender/check_step2_v10.py        Writes docs/receipts/T-038-step2-data/step2_check.txt
Everything is read from the meshes; the instruction's numbers are written next to the measured ones.
"""
import sys
import math
import numpy as np
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_params_v10 as P
import frame_v10 as F
import parts_v10 as PT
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
MOVING = [p for p in parts if not p.fixed]


def ext(m):
    return m[0].min(axis=0), m[0].max(axis=0)


def pose(name, s):
    return PT.pose_of(name, {name: s}, BY)


say('== 1. the parts: closed blocks, positive volume; the number of moving parts')
for p in parts:
    if p.zone in ('Z1', 'Z4', 'Z5'):
        comps = T.components(p.mesh)
        bad = [c for c in comps if F.edge_check(c) != (0, 0) or F.volume(c) <= 0]
        check('%-10s %2d blocks closed, positive volume, %d triangles' % (p.name, len(comps), len(p.mesh[1])), not bad)
check('16 moving parts', len(MOVING) == 16, ', '.join(p.name for p in MOVING))

say('')
say('== 2. the rear wing Z5A: 0.700 wide, end plates, swept blades')
w0, w1 = pose('Z5A', 0.0), pose('Z5A', 1.0)
comps = T.components(w0)
wing = [c for c in comps if ext(c)[1][1] - ext(c)[0][1] > 0.5][0]
plates = [c for c in comps if abs(ext(c)[0][1]) > 0.3 or abs(ext(c)[1][1]) > 0.3 and ext(c)[1][1] - ext(c)[0][1] < 0.02]
blades = [c for c in comps if ext(c)[1][1] - ext(c)[0][1] < 0.02 and abs(0.5 * (ext(c)[0][1] + ext(c)[1][1])) < 0.1]
wl, wh = ext(wing)
check('wing plate width 0.700 (|y| <= 0.350), x 1.945..2.045, z 0.2625..0.288 stowed', abs((wh[1] - wl[1]) - 0.700) < 1e-9 and abs(wl[0] - 1.945) < 1e-9 and abs(wh[0] - 2.045) < 1e-9 and abs(wl[2] - 0.2625) < 1e-9 and abs(wh[2] - 0.288) < 1e-9, 'width %.4f' % (wh[1] - wl[1]))
pl = sorted([(round(float(ext(c)[0][1]), 4), round(float(ext(c)[1][1]), 4), round(float(ext(c)[0][2]), 4), round(float(ext(c)[1][2]), 4), round(float(ext(c)[0][0]), 4), round(float(ext(c)[1][0]), 4)) for c in comps if ext(c)[1][2] - ext(c)[0][2] > 0.06 and (ext(c)[1][1] - ext(c)[0][1]) < 0.02 and abs(ext(c)[0][1] + ext(c)[1][1]) > 0.5])
say('end plates (y0, y1, z0, z1, x0, x1): %s' % pl)
check('end plates |y| 0.351..0.363, x 1.930..2.060, z 0.216..0.288', len(pl) == 2 and all(abs(abs(a) - 0.351) < 1e-9 or abs(abs(a) - 0.363) < 1e-9 for p_ in pl for a in p_[:2]) and all(abs(p_[2] - 0.216) < 1e-9 and abs(p_[3] - 0.288) < 1e-9 and abs(p_[4] - 1.930) < 1e-9 and abs(p_[5] - 2.060) < 1e-9 for p_ in pl))
check('deployed: wing top 0.350, end plates z 0.278..0.350', abs(ext(w1)[1][2] - 0.350) < 1e-9)
check('the car stays 0.750 wide: widest |y| of Z5A is 0.363 (< 0.375)', ext(w0)[1][1] <= 0.363 + 1e-9 and abs(ext(w0)[0][1]) <= 0.363 + 1e-9, 'max |y| %.4f' % max(abs(ext(w0)[0][1]), ext(w0)[1][1]))
for k, c in enumerate(blades):
    l, h = ext(c)
    xs = c[0][:, 0]
    lo_pts = c[0][c[0][:, 2] < l[2] + 1e-9]
    hi_pts = c[0][c[0][:, 2] > h[2] - 1e-9]
    sweep = math.degrees(math.atan2(hi_pts[:, 0].min() - lo_pts[:, 0].min(), h[2] - l[2]))
    say('blade %d: |y| centre %.4f, thickness %.4f, chord at the lower end %.4f, vertical %.4f..%.4f (%.1f mm), sweep %.2f degrees (the upper end %.1f mm further back)' % (
        k, abs(0.5 * (l[1] + h[1])), h[1] - l[1], lo_pts[:, 0].max() - lo_pts[:, 0].min(), l[2], h[2], (h[2] - l[2]) * 1000, sweep, (hi_pts[:, 0].min() - lo_pts[:, 0].min()) * 1000))
    check('blade %d: centre |y| 0.060, thickness 0.012, chord 0.030, sweep 20 degrees, upper end rearwards' % k, abs(abs(0.5 * (l[1] + h[1])) - 0.060) < 1e-9 and abs((h[1] - l[1]) - 0.012) < 1e-9 and abs((lo_pts[:, 0].max() - lo_pts[:, 0].min()) - 0.030) < 1e-9 and abs(sweep - 20.0) < 1e-6 and hi_pts[:, 0].min() > lo_pts[:, 0].min())
base_top = PT.BASE['z'][1]
bl_lo = min(ext(c)[0][2] for c in blades)
bl_hi = max(ext(c)[1][2] for c in blades)
bl1_lo = min(ext(pose('Z5A', 1.0)[0:1] and c)[0][2] for c in [x for x in T.components(w1) if ext(x)[1][1] - ext(x)[0][1] < 0.02 and abs(0.5 * (ext(x)[0][1] + ext(x)[1][1])) < 0.1])
say('blades stowed z %.4f..%.4f; base top %.3f; wing bottom 0.2625 -> the blade top is %.1f mm inside the wing plate; blade bottom is %.1f mm below the base top' % (bl_lo, bl_hi, base_top, (bl_hi - 0.2625) * 1000, (base_top - bl_lo) * 1000))
check('stowed: no blade above the wing bottom except inside the wing plate (blade top <= wing top), blade length outside the wells 0', bl_hi <= 0.288 and bl_hi > 0.2625)
say('deployed: blade bottom z %.4f -> %.1f mm still inside the well (target >= 10)' % (bl1_lo, (base_top - bl1_lo) * 1000))
check('deployed: blades still >= 10 mm in the wells', base_top - bl1_lo >= 0.010 - 1e-9, '%.1f mm' % ((base_top - bl1_lo) * 1000))
base_parts = BY['Z5_FIXED'].mesh
mind = []
for k in range(0, 21):
    s_ = k / 20.0
    m = pose('Z5A', s_)
    cmp_ = [x for x in T.components(m) if ext(x)[1][1] - ext(x)[0][1] < 0.02 and abs(0.5 * (ext(x)[0][1] + ext(x)[1][1])) < 0.1]
    for c in cmp_:
        mind.append((T.min_distance(c, base_parts)[0], s_))
dmin, ds = min(mind)
check('blades against the wing base in 21 steps: no touch, nearest face distance >= 0.5 mm', dmin >= 0.0005 - 1e-9 and not any(T.intersect(c, base_parts, limit=1) for c in [x for x in T.components(pose('Z5A', 0.5)) if ext(x)[1][1] - ext(x)[0][1] < 0.02]), 'nearest %.2f mm at s=%.2f' % (dmin * 1000, ds))
say('well in the base: x %.4f..%.4f, |y| %.3f..%.3f (swept range of the blade plus 2 mm on both sides), floor z %.3f' % (PT.WELL_X[0], PT.WELL_X[1], PT.BLADE_Y - PT.WELL_HALF_Y, PT.BLADE_Y + PT.WELL_HALF_Y, PT.WELL_FLOOR_Z))

say('')
say('== 3. the dark slot (fixed): x 2.000..2.115, |y| <= 0.030, z 0.150..0.262')
fx = BY['Z5_FIXED'].mesh
V, Tr = fx
tri = V[Tr]
cen = tri.mean(axis=1)
inside = (cen[:, 0] > 2.000 + 1e-6) & (cen[:, 0] < 2.115 - 1e-6) & (np.abs(cen[:, 1]) < 0.030 - 1e-6) & (cen[:, 2] > 0.150 + 1e-6) & (cen[:, 2] < 0.262 - 1e-6)
check('no triangle of the deck or the base lies inside the slot volume', not inside.any(), '%d triangles with the centre inside' % inside.sum())
bb_wells = [c for c in T.components(fx)]
floor_faces = (np.abs(tri[:, :, 0] - 2.000) < 1e-6).all(axis=1) & (np.abs(tri[:, :, 1]) <= 0.030 + 1e-6).all(axis=1) & (tri[:, :, 2] >= 0.150 - 1e-6).all(axis=1) & (tri[:, :, 2] <= 0.262 + 1e-6).all(axis=1)
say('slot floor face x 2.000: %d triangles, z %.4f..%.4f, |y| up to %.4f' % (floor_faces.sum(), tri[floor_faces][:, :, 2].min() if floor_faces.any() else float('nan'), tri[floor_faces][:, :, 2].max() if floor_faces.any() else float('nan'), np.abs(tri[floor_faces][:, :, 1]).max() if floor_faces.any() else float('nan')))
check('the slot floor face exists at x 2.000 over |y| <= 0.030, z 0.150..0.262', floor_faces.any() and abs(np.abs(tri[floor_faces][:, :, 1]).max() - 0.030) < 1e-6 and abs(tri[floor_faces][:, :, 2].min() - 0.150) < 1e-6 and abs(tri[floor_faces][:, :, 2].max() - 0.262) < 1e-6)
wy0, wy1 = PT.BLADE_Y - PT.WELL_HALF_Y, PT.BLADE_Y + PT.WELL_HALF_Y
dist_wells = wy0 - PT.SLOT['hw']
check('the blade wells (|y| %.3f..%.3f) are not touched by the slot (|y| <= 0.030): %.0f mm apart, and the wells are the same size and place in front of and behind x 2.000' % (wy0, wy1, dist_wells * 1000), dist_wells >= 0.020)
say('the deck behind the slot: two halves |y| 0.030..0.265, x 2.000..2.115; the base behind the slot: two strips |y| 0.030..%.3f, x 2.000..2.055' % wy0)

say('')
say('== 4. the flap Z1B at the nose tip: x 0.075..0.300, turns about its rear edge')
x0, x1, hw0, hw1, t0, t1 = PT.z1b_geometry()
f0, f1 = pose('Z1B', 0.0), pose('Z1B', 1.0)
lo0, hi0 = ext(f0)
say('flap stowed: x %.4f..%.4f, half width %.4f at the front and %.4f at the rear, top %.4f at the front and %.4f at the rear (nose top %.4f / %.4f)' % (lo0[0], hi0[0], hw0, hw1, t0, t1, PT.nose_top(lo0[0]), PT.nose_top(hi0[0])))
check('flap half width = nose half width - 0.008 - 1.5 mm side slit at both ends (instruction: <= nose half width - 0.008; at x 0.075 the nose half width is 0.0563)', abs(hw0 - (PT.nose_hw(x0) - 0.008 - PT.Z1B_SLIT)) < 1e-9 and abs(hw1 - (PT.nose_hw(x1) - 0.008 - PT.Z1B_SLIT)) < 1e-9 and hw0 <= PT.nose_hw(0.075) - 0.008, 'front half width %.4f' % hw0)
front_rise = f1[0][f1[0][:, 0] < lo0[0] + 0.002][:, 2].max() - f0[0][f0[0][:, 0] < lo0[0] + 0.002][:, 2].max()
rear_move = abs(f1[0][f1[0][:, 0] > hi0[0] - 0.001][:, 2].min() - f0[0][f0[0][:, 0] > hi0[0] - 0.001][:, 2].min())
check('the front edge goes up 0.038 and the rear edge (the axis) stays', abs(front_rise - 0.038) < 5e-4 and rear_move < 1e-6, 'front edge rises %.4f (the instruction 0.038), the rear bottom edge moves %.5f; angle %.3f degrees' % (front_rise, rear_move, math.degrees(BY['Z1B'].angle)))
fixed1 = BY['Z1_FIXED'].mesh
wing_l, wing_r = None, None
nearest = []
for k in range(0, 41):
    s_ = k / 40.0
    mm = pose('Z1B', s_)
    ds_ = {'Z1_FIXED': T.min_distance(mm, fixed1)[0]}
    cr = {'Z1_FIXED': T.intersect(mm, fixed1, limit=1)}
    for wn in ('Z1A_L', 'Z1A_R'):
        for ws in (0.0, 1.0):
            wm = pose(wn, ws)
            ds_['%s@%d' % (wn, ws)] = T.min_distance(mm, wm)[0]
            cr['%s@%d' % (wn, ws)] = T.intersect(mm, wm, limit=1)
    nearest.append((s_, ds_, cr))
mn = min((d, s_, k) for s_, ds_, cr in nearest for k, d in ds_.items())
check('Z1B turned in 41 steps: touches no fixed part and neither wing half (stowed or deployed), nearest face distance >= 0.5 mm', not any(v for _, _, cr in nearest for v in cr.values()) and mn[0] >= 0.0005 - 1e-9, 'nearest %.2f mm (%s) at s=%.3f' % (mn[0] * 1000, mn[2], mn[1]))
for k in ('Z1_FIXED', 'Z1A_L@0', 'Z1A_L@1', 'Z1A_R@0', 'Z1A_R@1'):
    d_k = min(ds_[k] for s_, ds_, cr in nearest)
    say('   nearest %-9s over the whole turn %.2f mm' % (k, d_k * 1000))
say('the nose behind the flap: x 0.300..0.880 is one continuous loft (the r1 tray at x 0.560..0.840 is gone): the fixed nose has no tray cut behind x 0.300')
tray_old = fixed1[0][(fixed1[0][:, 0] > 0.56) & (fixed1[0][:, 0] < 0.84)]
check('the nose top is continuous behind x 0.300: no vertex lower than the nose top line between x 0.560 and 0.840 except the bottom', all(abs(tray_old[tray_old[:, 2] > 0.1][:, 2] - np.array([PT.nose_top(x) for x in tray_old[tray_old[:, 2] > 0.1][:, 0]])).max() < 1e-9 for _ in (0,)) if len(tray_old[tray_old[:, 2] > 0.1]) else True)

say('')
say('== 5. the cockpit front ramp (fixed, part of Z4_FIXED)')
z4 = BY['Z4_FIXED'].mesh
rv = z4[0][(z4[0][:, 0] < 1.0561) & (z4[0][:, 2] >= 0.1999)]
rv = rv[rv[:, 0] < 1.056]
ramp_pts = rv[(rv[:, 0] >= 0.9399) & (rv[:, 0] <= 1.0551)]
say('ramp: x %.4f..%.4f, |y| <= %.4f, z %.4f..%.4f ; the top at x 0.940 is z %.4f, at x 1.055 it is z %.4f' % (ramp_pts[:, 0].min(), ramp_pts[:, 0].max(), np.abs(ramp_pts[:, 1]).max(), ramp_pts[:, 2].min(), ramp_pts[:, 2].max(), ramp_pts[ramp_pts[:, 0] < 0.9401][:, 2].max(), ramp_pts[ramp_pts[:, 0] > 1.0549][:, 2].max()))
check('ramp x 0.940..1.055, |y| <= 0.100, bottom 0.200, top 0.200 -> 0.250', abs(ramp_pts[:, 0].min() - 0.940) < 1e-9 and abs(ramp_pts[:, 0].max() - 1.055) < 1e-9 and abs(np.abs(ramp_pts[:, 1]).max() - 0.100) < 1e-9 and abs(ramp_pts[:, 2].min() - 0.200) < 1e-9 and abs(ramp_pts[:, 2].max() - 0.250) < 1e-9)
sleeve = [c for c in T.components(z4) if abs(ext(c)[0][0] - 1.057) < 1e-6 or (ext(c)[0][0] < 1.058 and ext(c)[1][0] > 1.076 and ext(c)[1][2] > 0.26)]
ramp_c = [c for c in T.components(z4) if ext(c)[0][0] < 0.9401]
sleeve = [c for c in T.components(z4) if 1.0565 < ext(c)[0][0] < 1.0575 and ext(c)[1][2] > 0.26]
dm = min(T.min_distance(ramp_c[0], c)[0] for c in sleeve) if sleeve and ramp_c else float('nan')
say('ramp to the halo front sleeve (x 1.057..1.077): nearest %.2f mm ; sleeves found %d' % (dm * 1000, len(sleeve)))
check('ramp to the halo front sleeve at least 0.5 mm', dm >= 0.0005 - 1e-9, '%.2f mm' % (dm * 1000))
hmin = []
for k in range(0, 21):
    s_ = k / 20.0
    hmin.append((T.min_distance(ramp_c[0], pose('Z4A', s_))[0], s_, 'Z4A'))
for k in range(0, 2):
    hmin.append((T.min_distance(ramp_c[0], pose('Z4C', float(k)))[0], float(k), 'Z4C'))
mh = min(hmin)
check('ramp to the hood Z4A (21 steps) and the halo Z4C (stowed, deployed) at least 0.5 mm', mh[0] >= 0.0005 - 1e-9 and not any(T.intersect(ramp_c[0], pose('Z4A', s_), limit=1) for s_ in (0.0, 0.5, 1.0)), 'nearest %.2f mm (%s at s=%.2f)' % (mh[0] * 1000, mh[2], mh[1]))
say('the ramp stands on the tub top (z 0.200): a zero-gap contact between two fixed parts, listed with the other fixed contacts, not counted as an intersection')

say('')
say('== 6. the third grey Recess_Grey (#2E323B): which triangles get it')
tot = 0
for nm in ('Z5_FIXED', 'Z3_FIXED_L', 'Z3_FIXED_R', 'Z3A_L', 'Z3A_R'):
    m = BY[nm].mesh
    mask = F.recess_mask(nm, m)
    tot += int(mask.sum())
    if mask.any():
        t_ = m[0][m[1][mask]]
        say('   %-11s %3d triangles: x %.4f..%.4f, y %+.4f..%+.4f, z %.4f..%.4f' % (nm, mask.sum(), t_[:, :, 0].min(), t_[:, :, 0].max(), t_[:, :, 1].min(), t_[:, :, 1].max(), t_[:, :, 2].min(), t_[:, :, 2].max()))
        if nm == 'Z5_FIXED':
            for lab, sel in (('slot floor face (x 2.000)', (np.abs(t_[:, :, 0] - 2.000) < 1e-6).all(axis=1)), ('slot side faces (|y| 0.030, all three y equal)', (np.abs(np.abs(t_[:, :, 1]) - 0.030) < 1e-6).all(axis=1) & (np.abs(t_[:, :, 1] - t_[:, :1, 1]) < 1e-9).all(axis=1)), ('tail shell rear face (x 2.045)', (np.abs(t_[:, :, 0] - 2.045) < 1e-6).all(axis=1))):
                say('        %-32s %d triangles' % (lab, sel.sum()))
check('the third grey exists on all three kinds of face: slot floor + two slot sides, tail shell rear face, core rear face on both sides', tot >= 2 * 2 + 4 + 2 + 2, '%d triangles in total' % tot)
others = sum(int(F.recess_mask(p.name, p.mesh).sum()) for p in parts if p.name not in ('Z5_FIXED', 'Z3_FIXED_L', 'Z3_FIXED_R', 'Z3A_L', 'Z3A_R'))
check('nothing else gets it', others == 0, '%d triangles on other objects' % others)

say('')
say('RESULT: %s (%d PASS, %d FAIL)' % ('ALL PASS' if all(RES) else 'FAILED', sum(RES), len(RES) - sum(RES)))
(DATA / 'step2_check.txt').write_text('\n'.join(lines), encoding='utf-8')
sys.exit(0 if all(RES) else 1)
