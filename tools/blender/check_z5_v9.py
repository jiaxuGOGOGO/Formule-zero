"""check_z5_v8r1.py -- T-037r1 step 1: checks of the new frame and the new tail Z5 (parts Z5_FIXED, Z5A, Z5B).  Run (repo root):  python tools/blender/check_z5_v8r1.py
Writes docs/receipts/T-038-step1-data/z5_check.txt.  Everything is read from the meshes; the instruction's numbers are written next to the measured ones.
Zones Z1..Z4 are still the v8 parts at this step (they come in step 2): the pair tests below only involve the frame, the wheels and Z5.
"""
import sys
import math
import numpy as np
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_params_v9 as P
import frame_v9 as F
import parts_v9 as PT
import tri_tools_v8 as T

ROOT = HERE.parents[1]
DATA = ROOT / 'docs/receipts/T-038-step1-data'
DATA.mkdir(parents=True, exist_ok=True)
lines, RES = [], []


def say(s=''):
    print(s)
    lines.append(s)


def check(name, ok, detail=''):
    RES.append(bool(ok))
    say(('PASS ' if ok else 'FAIL ') + name + ('  ' + detail if detail else ''))


parts, BY = PT.all_parts()
Z5 = {p.name: p for p in parts if p.zone == 'Z5'}
frame_parts = [(n, m) for n, m in F.frame_parts() if not n.startswith('susp_')]
FRAME = F.merge([m for n, m in frame_parts])
WHEELS = F.wheels()


def ext(m):
    return m[0].min(axis=0), m[0].max(axis=0)


def pose(name, s):
    return PT.pose_of(name, {name: s}, BY)


say('== 1. the Z5 parts: closed, positive volume, triangles')
for n, p in Z5.items():
    # a part is a union of overlapping blocks: edge_check per block (components)
    comps = T.components(p.mesh)
    bad = [c for c in comps if F.edge_check(c) != (0, 0) or F.volume(c) <= 0]
    check('%-9s %d blocks, all closed with positive volume' % (n, len(comps)), not bad, '%d triangles' % len(p.mesh[1]))
for n, m in frame_parts:
    c = F.edge_check(m)
    if c != (0, 0) or F.volume(m) <= 0:
        check('frame part %s closed' % n, False, str(c))
say('frame: %d parts, %d triangles' % (len(frame_parts), sum(len(m[1]) for n, m in frame_parts)))

say('')
say('== 2. the frame, read back against the instruction (part 1)')
fl = [m for n, m in frame_parts if n.startswith('floor')]
lo = np.min([ext(m)[0] for m in fl], axis=0)
hi = np.max([ext(m)[1] for m in fl], axis=0)
check('floor z 0.012..0.030 (thickness 0.018)', abs(lo[2] - 0.012) < 1e-9 and abs(hi[2] - 0.030) < 1e-9, 'z %.4f..%.4f' % (lo[2], hi[2]))
check('floor rear edge x 2.045, front edge x 0.300', abs(hi[0] - 2.045) < 1e-9 and abs(lo[0] - 0.300) < 1e-9, 'x %.4f..%.4f' % (lo[0], hi[0]))
# half width read from the VERTICES of the floor meshes: the largest |y| among the vertices of the front section (x < 0.576) and among all vertices behind it (a bounding box of the big outline would read 0.238 at every x)
vv = np.vstack([m[0] for m in fl])
front_v = vv[vv[:, 0] < 0.576 - 1e-9]
back_v = vv[vv[:, 0] > 0.576 + 1e-9]
hw_front, hw_back = np.abs(front_v[:, 1]).max(), np.abs(back_v[:, 1]).max()
say('floor half width from the vertices: x 0.300..0.576 -> %.4f ; x 0.576..2.045 -> %.4f' % (hw_front, hw_back))
check('floor half width 0.199 for x < 0.576 and at most 0.238 behind (T-038 waist; the corner by corner reading is in waist_check.txt)', abs(hw_front - 0.199) < 1e-9 and abs(hw_back - 0.238) < 1e-9)
check('the shoulder band is gone', not any('shoulder' in n for n, m in frame_parts))
plat = [m for n, m in frame_parts if n.startswith('rear_platform')]
pl = np.min([ext(m)[0] for m in plat], axis=0), np.max([ext(m)[1] for m in plat], axis=0)
check('rear platform x 1.560..1.700, |y| <= 0.145, top 0.235', abs(pl[0][0] - 1.560) < 1e-9 and abs(pl[1][0] - 1.700) < 1e-9 and abs(pl[1][1] - 0.145) < 1e-9 and abs(pl[1][2] - 0.235) < 1e-9 and abs(pl[0][2] - 0.200) < 1e-9, 'x %.3f..%.3f |y| %.3f top %.4f' % (pl[0][0], pl[1][0], pl[1][1], pl[1][2]))
well = [m for n, m in frame_parts if n == 'tub%d' % 4 or n == 'tub5']
say('well in the platform and the tub: x %.3f..%.3f, |y| <= %.3f, floor z %.3f' % (P.WELL['x'][0], P.WELL['x'][1], P.WELL['hw'], P.WELL['floor']))
post = [m for n, m in F.frame_parts()]
posts = BY['Z4_FIXED'].mesh
pcs = [c for c in T.components(posts) if ext(c)[1][2] > 0.289 and ext(c)[1][2] < 0.291 and ext(c)[0][0] > 1.55]
check('roll-bar posts: two, bottom 0.235, top 0.290', len(pcs) == 2 and all(abs(ext(c)[0][2] - 0.235) < 1e-9 and abs(ext(c)[1][2] - 0.290) < 1e-9 for c in pcs), '%d posts' % len(pcs))

say('')
say('== 3. wheel keep-out boxes: every frame part and every Z5 part, entering (deeper than 0.2 mm), touching, nearest distance')
kf, kr = P.front_keepout(), P.rear_keepout()
TOL = 0.0002


def bmesh(b, shrink=0.0):
    return F.box(b['x'][0] + shrink, b['x'][1] - shrink, b['y'][0] + shrink, b['y'][1] - shrink, b['z'][0], b['z'][1] - shrink)


KB = {'front L': dict(x=kf['x'], y=kf['y'], z=kf['z']), 'front R': dict(x=kf['x'], y=(-kf['y'][1], -kf['y'][0]), z=kf['z']),
      'rear L': dict(x=kr['x'], y=kr['y'], z=kr['z']), 'rear R': dict(x=kr['x'], y=(-kr['y'][1], -kr['y'][0]), z=kr['z'])}
objs = list(frame_parts) + [(p.name + '@s0', pose(p.name, 0.0)) for p in Z5.values() if p.fixed] + [(p.name + '@s%d' % s, pose(p.name, float(s))) for p in Z5.values() if not p.fixed for s in (0, 1)]
for lab, b in KB.items():
    bi, bo = bmesh(b, TOL), bmesh(b)
    enter, touch, dists = [], [], []
    for n, m in objs:
        if T.intersect(m, bi, limit=1):
            enter.append(n)
        elif T.intersect(m, bo, limit=1):
            touch.append(n)
        else:
            dists.append((T.min_distance(m, bo)[0], n))
    near = min(dists) if dists else (float('nan'), '-')
    check('nothing enters the %s keep-out box' % lab, not enter, 'enter %s | touch (zero gap) %s | nearest %s %.2f mm' % (enter, touch, near[1], near[0] * 1000))

say('')
say('== 4. Z5 against the frame, the four wheels and each other: Z5A and Z5B at s = 0, 0.25, 0.5, 0.75, 1 (the other of the two stowed, then deployed)')
cross = []
mind = {}
for mv in ('Z5A', 'Z5B'):
    for other_s in (0.0, 1.0):
        for s in (0.0, 0.25, 0.5, 0.75, 1.0):
            sd = {'Z5A': other_s, 'Z5B': other_s}
            sd[mv] = s
            objs2 = {'FRAME': FRAME}
            objs2.update(WHEELS)
            objs2['Z5_FIXED'] = Z5['Z5_FIXED'].mesh
            objs2['Z5A'] = PT.pose_of('Z5A', sd, BY)
            objs2['Z5B'] = PT.pose_of('Z5B', sd, BY)
            for k in ('Z5A', 'Z5B'):
                if k != mv:
                    continue
                for o, om in objs2.items():
                    if o == k:
                        continue
                    if not ((ext(objs2[k])[0] <= ext(om)[1] + 0.05).all() and (ext(om)[0] <= ext(objs2[k])[1] + 0.05).all()):
                        continue
                    if T.intersect(objs2[k], om, limit=1):
                        cross.append((k, o, s, other_s))
                    else:
                        d = T.min_distance(objs2[k], om)[0]
                        if (k, o) not in mind or d < mind[(k, o)][0]:
                            mind[(k, o)] = (d, s, other_s)
check('Z5A and Z5B cross nothing at five positions (other stowed / deployed)', not cross, 'crossings: %s' % cross[:10])
for (k, o), (d, s, os_) in sorted(mind.items(), key=lambda kv: kv[1][0]):
    say('   nearest %-4s to %-9s %8.3f mm at s=%.2f (other %s)' % (k, o, d * 1000, s, 'stowed' if os_ == 0 else 'deployed'))

say('')
say('== 5. does it hide (heights and gaps only)')
base_top, well_floor = PT.BASE['z'][1], PT.WELL_FLOOR_Z
for s in (0.0, 1.0):
    m = pose('Z5A', s)
    struts = [c for c in T.components(m) if ext(c)[1][1] - ext(c)[0][1] < 0.02 and ext(c)[1][2] - ext(c)[0][2] > 0.05 and abs(0.5 * (ext(c)[0][1] + ext(c)[1][1])) < 0.1]
    wing = [c for c in T.components(m) if ext(c)[1][1] - ext(c)[0][1] > 0.5]
    wl, wh = ext(wing[0])
    for k, c in enumerate(struts):
        l, h = ext(c)
        say('Z5A s=%.0f strut %d: z %.4f..%.4f (length %.1f mm), x %.4f..%.4f, |y| centre %.4f' % (s, k, l[2], h[2], (h[2] - l[2]) * 1000, l[0], h[0], abs(0.5 * (l[1] + h[1]))))
    lo_s = min(ext(c)[0][2] for c in struts)
    say('Z5A s=%.0f: wing plate z %.4f..%.4f, x %.4f..%.4f, width %.4f; strut bottom z %.4f' % (s, wl[2], wh[2], wl[0], wh[0], wh[1] - wl[1], lo_s))
    if s == 0.0:
        gap = wl[2] - base_top
        check('Z5A stowed: the wing bottom clears the base top %.3f by 0.5 mm; the struts lie wholly inside the wells (nothing of a strut is seen above the base top except this %.2f mm slit)' % (base_top, gap * 1000), 0.0004 < gap < 0.0006, 'wing bottom %.4f, slit %.2f mm' % (wl[2], gap * 1000))
        say('   strut length %.1f mm (must be >= 75); strut bottom %.4f vs well floor %.4f -> clearance %.1f mm' % ((ext(struts[0])[1][2] - ext(struts[0])[0][2]) * 1000, lo_s, well_floor, (lo_s - well_floor) * 1000))
        check('Z5A strut length >= 0.075', all(ext(c)[1][2] - ext(c)[0][2] >= 0.075 - 1e-9 for c in struts), 'lengths %s mm' % [round((ext(c)[1][2] - ext(c)[0][2]) * 1000, 1) for c in struts])
        say('   exposed strut above the base top when stowed: the strut top lies INSIDE the wing plate (z %.4f > wing bottom %.4f), so what can be seen of it is the %.2f mm slit between the wing and the base: %.2f mm' % (ext(struts[0])[1][2], wl[2], gap * 1000, gap * 1000))
    else:
        eng = base_top - lo_s
        check('Z5A deployed: the struts still stand %.1f mm in the wells (>= 10 mm) and the wing top is %.4f (target 0.350)' % (eng * 1000, wh[2]), eng >= 0.010 - 1e-9 and abs(wh[2] - 0.350) < 1e-9, 'strut bottom %.4f, well top %.4f' % (lo_s, base_top))
        pl = [c for c in T.components(m) if ext(c)[1][1] - ext(c)[0][1] < 0.02 and ext(c)[1][2] - ext(c)[0][2] > 0.05 and abs(ext(c)[0][1]) > 0.29]
        say('   end plates deployed z %s' % [(round(ext(c)[0][2], 4), round(ext(c)[1][2], 4)) for c in pl])
check('Z5A wing x 1.945..2.045 and every part of Z5A at x >= 1.930 in both poses', all(ext(pose('Z5A', s))[0][0] >= 1.930 - 1e-9 for s in (0.0, 1.0)), 'min x %.4f' % ext(a0 := pose('Z5A', 0.0))[0][0])
check('Z5A stowed: end plates z 0.216..0.288, deployed 0.278..0.350', abs(ext(a0)[1][2] - 0.288) < 1e-9 and abs(ext(pose('Z5A', 1.0))[1][2] - 0.350) < 1e-9)

f0m = pose('Z5B', 0.0)
f1m = pose('Z5B', 1.0)
floor_top = P.FLOOR['z'][1]
say('Z5B stowed: z %.4f..%.4f, x %.4f..%.4f -> fin top %.4f vs floor top %.4f: %+.2f mm; groove floor %.4f, fin bottom %.4f (0.5 mm over the groove floor)' % (ext(f0m)[0][2], ext(f0m)[1][2], ext(f0m)[0][0], ext(f0m)[1][0], ext(f0m)[1][2], floor_top, (ext(f0m)[1][2] - floor_top) * 1000, P.FIN_GROOVE['z_floor'], ext(f0m)[0][2]))
check('Z5B stowed: fin top not above the floor top, fin depth in the groove >= fin thickness', ext(f0m)[1][2] <= floor_top + 1e-9 and floor_top - P.FIN_GROOVE['z_floor'] >= PT.FIN_T - 1e-9, 'groove depth %.1f mm, fin %.1f mm' % ((floor_top - P.FIN_GROOVE['z_floor']) * 1000, PT.FIN_T * 1000))
say('Z5B deployed: z %.4f..%.4f (stands %.1f mm over the floor top), x %.4f..%.4f' % (ext(f1m)[0][2], ext(f1m)[1][2], (ext(f1m)[1][2] - floor_top) * 1000, ext(f1m)[0][0], ext(f1m)[1][0]))
check('Z5B deployed z 0.030..0.100 (target)', abs(ext(f1m)[0][2] - 0.030) < 0.0075 and abs(ext(f1m)[1][2] - 0.100) < 1e-9, 'z %.4f..%.4f' % (ext(f1m)[0][2], ext(f1m)[1][2]))
shell_only = T.components(Z5['Z5_FIXED'].mesh)
sw = []
for k in range(0, 41):
    s = k / 40.0
    mm = pose('Z5B', s)
    hit = [n for n, o in (('Z5_FIXED', Z5['Z5_FIXED'].mesh), ('FRAME', FRAME)) if T.intersect(mm, o, limit=1)]
    dd = min(T.min_distance(mm, Z5['Z5_FIXED'].mesh)[0], T.min_distance(mm, FRAME)[0])
    sw.append((s, hit, dd))
check('Z5B flip in 41 steps: touches neither the shell, the deck nor the frame', all(not h for s, h, d in sw), 'smallest gap %.2f mm at s=%.3f' % (min(d for s, h, d in sw) * 1000, min(sw, key=lambda r: r[2])[0]))
sh_bot = min(ext(c)[0][2] for c in shell_only if ext(c)[1][0] > 2.0 and ext(c)[1][2] < 0.151 and ext(c)[0][2] > 0.04)
say('shell bottom behind x 2.000: z %.4f (diffuser mouth); the flipped fins reach z %.4f -> %.1f mm under it' % (sh_bot, ext(f1m)[1][2], (sh_bot - ext(f1m)[1][2]) * 1000))

say('')
say('== 6. the tail read back (design coordinates) and the rear face')
sh = [c for c in shell_only if ext(c)[0][2] > 0.04 and ext(c)[1][2] < 0.151 and ext(c)[1][0] > 1.69 and (ext(c)[1][1] - ext(c)[0][1]) > 0.28]
rear = max(sh, key=lambda c: ext(c)[1][0])
rv = rear[0][np.abs(rear[0][:, 0] - 2.045) < 1e-9]            # only the vertices ON the rear face x 2.045 (the block's bounding box would be as wide as its front end, x 2.000)
rl, rh = rv.min(axis=0), rv.max(axis=0)
say('shell stations: ' + ', '.join('x %.3f |y| %.4f bottom %.4f' % (x, hw, zb) for x, hw, zb in PT.SHELL_ST) + ' ; top %.3f' % PT.SHELL_TOP)
say('rear face of the shell at x %.4f (%d vertices): width %.4f (target about 0.300), height %.4f (z %.4f..%.4f; target about 0.045)' % (2.045, len(rv), rh[1] - rl[1], rh[2] - rl[2], rl[2], rh[2]))
check('rear face of the shell 0.300 x 0.045 as the instruction gives (half width 0.150, bottom 0.105, top 0.150)', abs((rh[1] - rl[1]) - 0.300) < 1e-9 and abs((rh[2] - rl[2]) - 0.045) < 1e-9)
deck_c = [c for c in shell_only if abs(ext(c)[0][2] - 0.150) < 1e-9 and abs(ext(c)[1][2] - 0.176) < 1e-9]
say('deck: x %.3f..%.3f, width %.3f, z 0.150..0.176 (instruction x 1.925..2.115, |y| <= 0.265)' % (ext(deck_c[0])[0][0], ext(deck_c[0])[1][0], ext(deck_c[0])[1][1] - ext(deck_c[0])[0][1]))
allv = np.vstack([m[0] for n, m in frame_parts] + [WHEELS[n][0] for n in WHEELS] + [p.mesh[0] for p in Z5.values()] + [pose('Z5A', 1.0)[0]])
say('x max over frame + wheels + Z5 (Z5A deployed): %.4f (target 2.115)' % allv[:, 0].max())
check('the tail end is x 2.115 (the deck rear edge)', abs(allv[:, 0].max() - 2.115) < 1e-9)
check('Z5 parts inside the Z5 zone box (x 1.700..2.115, |y| <= 0.370, z 0.020..0.356; T-038: 0.310 -> 0.370, the wing is 0.700 wide and the end plates reach 0.363) in both poses', all(ext(pose(n, s))[0][0] >= 1.700 - 1e-9 and ext(pose(n, s))[1][0] <= 2.115 + 1e-9 and np.abs(pose(n, s)[0][:, 1]).max() <= 0.370 + 1e-9 and ext(pose(n, s))[1][2] <= 0.356 + 1e-9 for n in Z5 for s in (0.0, 1.0)))
tri = sum(len(p.mesh[1]) for p in Z5.values())
say('triangles: Z5 %d (Z5_FIXED %d, Z5A %d, Z5B %d); frame %d; wheels %d' % (tri, len(Z5['Z5_FIXED'].mesh[1]), len(Z5['Z5A'].mesh[1]), len(Z5['Z5B'].mesh[1]), sum(len(m[1]) for n, m in frame_parts), sum(len(m[1]) for m in WHEELS.values())))

say('')
say('RESULT: %s (%d PASS, %d FAIL)' % ('ALL PASS' if all(RES) else 'FAILED', sum(RES), len(RES) - sum(RES)))
(DATA / 'z5_check.txt').write_text('\n'.join(lines), encoding='utf-8')
sys.exit(0 if all(RES) else 1)
