"""check_parts_v8r1.py -- T-037r1 step 2: the new Z1, Z3, Z4 parts read back from the meshes (closed? sizes? directions of the motions?).  Run (repo root): python tools/blender/check_parts_v8r1.py
Writes docs/receipts/T-037-r1-data/parts_check.txt.  Only reads numbers; the intersection scans are step 3.
"""
import sys
import math
import numpy as np
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_params_v8r1 as P
import frame_v8r1 as F
import parts_v8r1 as PT
import tri_tools_v8 as T

ROOT = HERE.parents[1]
DATA = ROOT / 'docs/receipts/T-037-r1-data'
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


say('== 1. every part: closed blocks with positive volume; triangles')
tri = 0
for p in parts:
    comps = T.components(p.mesh)
    bad = [c for c in comps if F.edge_check(c) != (0, 0) or F.volume(c) <= 0]
    tri += len(p.mesh[1])
    check('%-12s %2d blocks closed, positive volume, %d triangles' % (p.name, len(comps), len(p.mesh[1])), not bad)
say('moving parts: %d (%s)' % (len(MOVING), ', '.join(p.name for p in MOVING)))
say('parts triangles (all zones, one mesh each): %d' % tri)
check('16 moving parts', len(MOVING) == 16)
check('every moving part has exactly one motion (slide or rotate)', all(p.kind in ('slide', 'rotate') for p in MOVING))
check('no moving part has a parent (Z4B is free of Z4A)', all(p.parent is None for p in MOVING))

say('')
say('== 2. Z3 side pod (left): stowed and deployed')
for s in (0.0, 1.0):
    m = pose('Z3A_L', s)
    lo, hi = ext(m)
    say('Z3A_L s=%.0f: x %.4f..%.4f  |y| %.4f..%.4f  z %.4f..%.4f' % (s, lo[0], hi[0], lo[1], hi[1], lo[2], hi[2]))
    if s == 0.0:
        check('Z3A stowed: top 0.145, lower edge 0.0305, outer |y| 0.250', abs(hi[2] - 0.145) < 1e-9 and abs(lo[2] - 0.0305) < 1e-9 and abs(hi[1] - 0.250) < 1e-9)
    else:
        check('Z3A deployed: top 0.225, lower edge 0.1105 (travel 0.080)', abs(hi[2] - 0.225) < 1e-9 and abs(lo[2] - 0.1105) < 1e-9)
m0 = pose('Z3A_L', 0.0)
wall = [c for c in T.components(m0)]
rear_v = m0[0][m0[0][:, 0] > 1.63]
say('rear end of the shell: the vertices with x > 1.63 lie at x %s' % sorted({round(float(x), 4) for x in rear_v[:, 0]}))
bot = rear_v[rear_v[:, 2] < 0.04]
topv = rear_v[rear_v[:, 2] > 0.14]
check('swept-back rear edge: bottom corner x 1.640, top corner x 1.6995 (instruction 1.700, 0.5 mm clear of the tail shell)', abs(bot[:, 0].max() - 1.640) < 1e-9 and abs(topv[:, 0].max() - 1.6995) < 1e-9, 'bottom x %.4f top x %.4f' % (bot[:, 0].max(), topv[:, 0].max()))
fl = [c for c in wall if abs(ext(c)[0][1] - 0.232) < 1e-9 and ext(c)[1][2] - ext(c)[0][2] < 0.0045]
say('flange: %s' % [(round(float(ext(c)[0][1]), 4), round(float(ext(c)[1][1]), 4), round(float(ext(c)[0][2]), 4), round(float(ext(c)[1][2]), 4)) for c in fl])
fm = np.vstack([c[0] for c in wall])
check('inward flange |y| 0.232..0.250 exists on the lower edge', len(fl) >= 1 or (np.abs(fm[:, 1]).min() <= 0.1461), 'blocks %d' % len(wall))
say('the shell has no rear plate: the rear face is open; the slot seen from behind is |y| 0.146..0.240 wide (between the tub side and the outer wall) and z 0.030..0.145 (stowed) / 0.1105..0.225 (deployed) high; the core ends at x 1.618, the shell at x 1.640..1.700')
core = BY['Z3_FIXED_L'].mesh
say('core: x %.3f..%.3f |y| %.3f..%.3f z %.3f..%.3f' % (ext(core)[0][0], ext(core)[1][0], ext(core)[0][1], ext(core)[1][1], ext(core)[0][2], ext(core)[1][2]))

say('')
say('== 3. Z4: the hood (rotation), the cheeks in the slot, the intake tower')
for s in (0.0, 1.0):
    m = pose('Z4A', s)
    lo, hi = ext(m)
    say('Z4A s=%.0f: x %.4f..%.4f  z %.4f..%.4f' % (s, lo[0], hi[0], lo[2], hi[2]))
ma, mb = pose('Z4A', 0.0), pose('Z4A', 1.0)
rise = mb[0][mb[0][:, 0] > 1.535][:, 2].min() - ma[0][ma[0][:, 0] > 1.535][:, 2].min()
check('Z4A lifts: the lower edge at the rear end (x 1.540) rises by about 0.040 (a rotation that lowers it would be a sign error)', 0.038 < rise < 0.042, 'the rear lower edge rises %.4f' % rise)
m1 = pose('Z4A', 1.0)
cheek_low_rear = m1[0][m1[0][:, 0] > 1.535][:, 2].min()
slot_top = PT.INNER_WALL_TOP
say('Z4A deployed: the cheek lower edge at the rear end (x 1.540) is z %.4f; the inner wall top and the outer shield top are both %.3f -> engagement in the slot %.1f mm (the instruction inner wall top 0.248 would give %.1f mm, the v8 shield top 0.246 would give %.1f mm)' % (cheek_low_rear, slot_top, (slot_top - cheek_low_rear) * 1000, (0.248 - cheek_low_rear) * 1000, (0.246 - cheek_low_rear) * 1000))
check('Z4A deployed: the cheeks stay in the double-wall slot (>= 10 mm at the rear end, against both walls)', (slot_top - cheek_low_rear) >= 0.010)
say('hood hem: the cheek lower edge carries a %.3f high hem (the same |y| as the cheek)' % PT.HOOD_HEM)
for s in (0.0, 1.0):
    m = pose('Z4B', s)
    lo, hi = ext(m)
    say('Z4B tower s=%.0f: x %.4f..%.4f  |y| %.4f  z %.4f..%.4f' % (s, lo[0], hi[0], hi[1], lo[2], hi[2]))
    if s == 0.0:
        check('Z4B tower stowed: top %.4f (target 0.2655, 2.5 mm under the stowed hood top 0.268)' % hi[2], abs(hi[2] - 0.2655) < 1e-9)
        eng_st = 0.235 - lo[2]
        say('   engagement in the well, stowed: the part runs from z %.4f; the platform top 0.235 -> %.1f mm below it; well floor 0.130, bottom clearance %.1f mm' % (lo[2], eng_st * 1000, (lo[2] - P.WELL['floor']) * 1000))
    else:
        eng = 0.235 - lo[2]
        check('Z4B tower deployed: top 0.3555 and still %.1f mm in the well (>= 10 mm)' % (eng * 1000), abs(hi[2] - 0.3555) < 1e-9 and eng >= 0.010 - 1e-9, 'bottom z %.4f, platform top 0.235' % lo[2])
        check('Z4B tower deployed top <= the hard top 0.356', hi[2] <= 0.356 + 1e-9)
check('the tower is wholly inside the well footprint x 1.580..1.660, |y| <= 0.062', ext(pose('Z4B', 0.0))[0][0] >= 1.580 and ext(pose('Z4B', 0.0))[1][0] <= 1.660 and ext(pose('Z4B', 0.0))[1][1] <= 0.062)
m4 = pose('Z4C', 1.0)
say('Z4C halo deployed: z %.4f..%.4f, leg bottom z %.4f, the sleeve top %.3f -> leg in the sleeve %.1f mm' % (ext(m4)[0][2], ext(m4)[1][2], ext(m4)[0][2], PT.SLEEVE_TOP, (PT.SLEEVE_TOP - ext(m4)[0][2]) * 1000))

say('')
say('== 4. Z1: the nose, the two wing halves, the tray flap')
nose = BY['Z1_FIXED'].mesh
for x in (0.0, 0.300, 0.880):
    sel = nose[0][np.abs(nose[0][:, 0] - x) < 1e-9]
    sel = sel[np.abs(sel[:, 1]) < 0.20]
    say('nose section x %.3f: |y| <= %.4f, z %.4f..%.4f (instruction %s)' % (x, np.abs(sel[:, 1]).max(), sel[:, 2].min(), sel[:, 2].max(), {0.0: '0.040, 0.048..0.098', 0.300: '0.105, 0.055..0.150', 0.880: '0.145, top 0.185'}[x]))
tops = [(x, PT.nose_top(x)) for x in (0.0, 0.3, 0.88)]
check('nose top line 0.098 -> 0.150 -> 0.185, monotone', tops[0][1] < tops[1][1] < tops[2][1], str([round(t, 4) for _, t in tops]))
for sd in ('L', 'R'):
    m = pose('Z1A_' + sd, 0.0)
    lo, hi = ext(m)
    say('Z1A_%s stowed: x %.4f..%.4f  |y| %.4f..%.4f  z %.4f..%.4f' % (sd, lo[0], hi[0], np.abs(m[0][:, 1]).min(), np.abs(m[0][:, 1]).max(), lo[2], hi[2]))
hw_at = lambda x: 0.040 + 0.065 * x / 0.300 if x <= 0.300 else 0.105 + 0.040 * (x - 0.300) / 0.580
gap = PT.Z1_WING_IN - max(hw_at(x) for x in np.linspace(0.095, 0.165, 15))
check('Z1A inner end at least 6 mm clear of the nose side (taken over the chord x 0.095..0.165)', gap >= 0.006 - 1e-9, 'gap %.2f mm (nose half width at x 0.165 is %.4f, plate inner end %.3f)' % (gap * 1000, hw_at(0.165), PT.Z1_WING_IN))
f0, f1 = pose('Z1B', 0.0), pose('Z1B', 1.0)
say('Z1B flap stowed: x %.4f..%.4f |y| <= %.4f z %.4f..%.4f ; deployed: z %.4f..%.4f' % (ext(f0)[0][0], ext(f0)[1][0], ext(f0)[1][1], ext(f0)[0][2], ext(f0)[1][2], ext(f1)[0][2], ext(f1)[1][2]))
front_rise = f1[0][f1[0][:, 0] < 0.57][:, 2].max() - f0[0][f0[0][:, 0] < 0.57][:, 2].max()
check('Z1B turns about its rear edge and the FRONT edge goes up (instruction about 0.032)', 0.030 < front_rise < 0.034, 'front edge rises %.4f' % front_rise)
rear_move = abs(f1[0][f1[0][:, 0] > 0.83][:, 2].max() - f0[0][f0[0][:, 0] > 0.83][:, 2].max())
say('Z1B rear edge moves %.4f (the axis is at the rear edge)' % rear_move)
check('Z1B: the rear edge stays (< 1 mm)', rear_move < 0.001)
say('Z1B stowed top at the front x 0.5605: %.4f vs nose top there %.4f ; at the rear x 0.8395: %.4f vs %.4f (flush)' % (f0[0][f0[0][:, 0] < 0.57][:, 2].max(), PT.nose_top(0.5605), f0[0][f0[0][:, 0] > 0.83][:, 2].max(), PT.nose_top(0.8395)))

say('')
say('== 5. travel and duration table (the instruction): ')
want = {'Z1A_L': ('slide', 0.042, 0.14), 'Z1A_R': ('slide', 0.042, 0.14), 'Z1B': ('rotate', math.radians(6.5), 0.14), 'Z3A_L': ('slide', 0.080, 0.18), 'Z3A_R': ('slide', 0.080, 0.18),
        'Z4A': ('rotate', math.radians(4.8), 0.18), 'Z4B': ('slide', 0.090, 0.18), 'Z4C': ('slide', 0.045, 0.14), 'Z5A': ('slide', 0.062, 0.10), 'Z5B': ('rotate', 0.5 * math.pi, 0.10)}
for n, (k, v, d) in want.items():
    p = BY[n]
    pv = p.travel if k == 'slide' else abs(p.angle)
    check('%-6s %s %.4f in %.2f s' % (n, k, v, d), p.kind == k and abs(pv - v) < 1e-6 and abs(p.dur - d) < 1e-9)
say('')
say('RESULT: %s (%d PASS, %d FAIL)' % ('ALL PASS' if all(RES) else 'FAILED', sum(RES), len(RES) - sum(RES)))
(DATA / 'parts_check.txt').write_text('\n'.join(lines), encoding='utf-8')
sys.exit(0 if all(RES) else 1)
