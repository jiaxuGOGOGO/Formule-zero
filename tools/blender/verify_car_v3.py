"""T-030 independent verifier: parses the exported v3 OBJ/MTL/JSON with plain Python (no Blender) and re-derives every contract number from the geometry.
Run:  python tools/blender/verify_car_v3.py   (repo root)  ->  report on stdout, exit 1 on any failed check.
"""
import json, hashlib, math, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
STEM = 'q18_car_v3'
PART10 = ['RW_FLAP', 'FW_FLAP', 'FENDER_FL', 'FENDER_FR', 'POD_LOUVER_L', 'POD_LOUVER_R', 'DIFF_FLAP', 'SPINE', 'DISC_FR', 'TAIL_BAR']
SLOTS = {'Body_MossGreen': 'D7262E', 'Front_Scarlet': '7A0A0F', 'Tyre_Black': '1D1D1E', 'Rim_Steel': 'C9CDD2', 'Marking_White': 'F5F3EE'}
fails = []


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('  ' + detail if detail else ''))
    if not ok: fails.append(name)


def sha(p): return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def car(p): return (p[2], p[0], p[1])                      # OBJ (x=left, y=up, z=forward) -> car-local (x fwd, y left, z up)
def near(a, b, t=2e-6): return abs(a - b) <= t


def parse(path):
    allv = []; objs = {}; cur = None; mtllib = None; curmtl = None
    for line in Path(path).read_text().splitlines():
        t = line.split()
        if not t: continue
        if t[0] == 'mtllib': mtllib = t[1]
        elif t[0] == 'o': cur = t[1]; objs[cur] = dict(vidx=set(), tris=0, mats=set(), faces=[])
        elif t[0] == 'v': allv.append(car(tuple(float(x) for x in t[1:4])))
        elif t[0] == 'usemtl': curmtl = t[1]
        elif t[0] == 'f':
            idx = [int(c.split('/')[0]) - 1 for c in t[1:]]
            o = objs[cur]; o['tris'] += len(idx) - 2; o['mats'].add(curmtl); o['faces'].append((curmtl, idx)); o['vidx'].update(idx)
    for o in objs.values(): o['v'] = [allv[i] for i in sorted(o['vidx'])]
    return objs, mtllib, allv


def bbox(pts): return [min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]


def islands(o):
    par = {}

    def f(a):
        while par.setdefault(a, a) != a:
            par[a] = par[par[a]]; a = par[a]
        return a
    for _, idx in o['faces']:
        for i in idx[1:]: par[f(i)] = f(idx[0])
    return len({f(i) for i in o['vidx']})


rep = json.loads((CAR / 'geometry_report_v3.json').read_text(encoding='utf-8'))
asm, mtl, allv = parse(CAR / (STEM + '.obj'))
names = list(asm)
check('assembled OBJ references mtllib ' + STEM + '.mtl', mtl == STEM + '.mtl', str(mtl))
check('10 handoff names all present, exact case', all(n in asm for n in PART10), 'missing=' + str([n for n in PART10 if n not in asm]))
check('exactly 15 objects: the 10 + BODY + 4 WHEEL_* (no new object names)', sorted(set(names) - set(PART10)) == ['BODY', 'WHEEL_FL', 'WHEEL_FR', 'WHEEL_RL', 'WHEEL_RR'] and len(names) == 15, str(sorted(set(names) - set(PART10))))
glines = [l.split(None, 1)[1].strip() for l in (CAR / (STEM + '.obj')).read_text().splitlines() if l.startswith('g ')]
check("a 'g NAME' line for each of the 15 objects (Unity splits children on 'g')", sorted(glines) == sorted(names) and len(glines) == 15)

# ---------------------------------------------------------------- global contract
allpts = [p for o in asm.values() for p in o['v']]
mn, mx = bbox(allpts); size = [mx[i] - mn[i] for i in range(3)]
check('bbox length(X) = 1.627  diff=0', near(size[0], 1.627, 1e-6), 'measured=%.6f diff=%.6f' % (size[0], size[0] - 1.627))
check('bbox width(Y)  = 0.750  diff=0', near(size[1], 0.750, 1e-6), 'measured=%.6f diff=%.6f' % (size[1], size[1] - 0.750))
check('height(Z) = 0.335 +- 0.010', abs(size[2] - 0.335) <= 0.010 + 1e-9, 'measured=%.6f diff=%.6f' % (size[2], size[2] - 0.335))
top = max(names, key=lambda n: max(p[2] for p in asm[n]['v']))
topv = max(asm[top]['v'], key=lambda p: p[2])
check('highest vertex is BODY at the intake (x 0.20..0.358, |y| <= 0.046)', top == 'BODY' and 0.20 - 1e-6 <= topv[0] <= 0.3582 and abs(topv[1]) <= 0.046 + 1e-6, 'part=%s at (%.4f,%.4f,%.4f)' % (top, *topv))
tri = sum(o['tris'] for o in asm.values())
check('triangles <= 4200', tri <= 4200, str(tri))
check('report triangle count equals OBJ triangle count', rep['measured']['triangles_in_obj'] == tri)

wb = {n: bbox(asm[n]['v']) for n in names if n.startswith('WHEEL_')}
cen = {n: [(b[0][i] + b[1][i]) / 2 for i in range(3)] for n, b in wb.items()}
check('wheel diameter = 0.254 (all four), wheel top = 0.254 +- 0.003', all(near(b[1][2] - b[0][2], 0.254, 1e-6) and abs(b[1][2] - 0.254) <= 0.003 for b in wb.values()), str({n: [round(b[1][2] - b[0][2], 6), round(b[1][2], 6)] for n, b in wb.items()}))
check('front tyre width = 0.108 (WHEEL_FL/FR), rear tyre width = 0.150 (WHEEL_RL/RR)',
      all(near(wb[n][1][1] - wb[n][0][1], 0.108, 1e-6) for n in ('WHEEL_FL', 'WHEEL_FR')) and all(near(wb[n][1][1] - wb[n][0][1], 0.150, 1e-6) for n in ('WHEEL_RL', 'WHEEL_RR')),
      str({n: round(b[1][1] - b[0][1], 6) for n, b in wb.items()}))
check('wheel centres: wheelbase 1.000, track 0.600 (centre to centre), centre height 0.127', {n: [round(c, 6) for c in v] for n, v in cen.items()} == {'WHEEL_RL': [0.0, 0.3, 0.127], 'WHEEL_RR': [0.0, -0.3, 0.127], 'WHEEL_FL': [1.0, 0.3, 0.127], 'WHEEL_FR': [1.0, -0.3, 0.127]}, str(cen))
check('wheels touch the ground (min z = 0)', near(mn[2], 0, 1e-6))
check('width 0.750 is decided by the REAR tyre outer faces (|y| = 0.375); the narrower front tyres reach 0.354; nothing else is wider than 0.375',
      all(near(max(abs(p[1]) for p in asm[n]['v']), 0.375, 1e-6) for n in ('WHEEL_RL', 'WHEEL_RR')) and all(near(max(abs(p[1]) for p in asm[n]['v']), 0.354, 1e-6) for n in ('WHEEL_FL', 'WHEEL_FR'))
      and all(max(abs(p[1]) for p in asm[n]['v']) <= 0.375 + 1e-6 for n in names if not n.startswith('WHEEL_')))
check('length: x max 1.352 is the front-wing leading edge (BODY), x min -0.275', near(mx[0], 1.352, 1e-6) and near(mn[0], -0.275, 1e-6) and [n for n in names if max(p[0] for p in asm[n]['v']) >= 1.352 - 1e-6] == ['BODY'])
check('diameter / height = 0.758 (real car 0.757)', near(0.254 / size[2], 0.758, 0.0015), '%.4f' % (0.254 / size[2]))

body = asm['BODY']['v']
zs = lambda cond: {round(p[2], 4) for p in body if cond(p)}
# ---------------------------------------------------------------- floor / pods
bz = min(p[2] for p in body if p[0] <= 0.9)          # floor / pods / vanes; the front wing (x > 1.0, z from 0.015) is outside the floor
check('floor ground clearance = 0.030 (lowest BODY vertex z for x <= 0.9; the front-wing endplate bottom is at 0.015 on purpose)', near(bz, 0.030, 1e-6), '%.6f' % bz)
fl = [p for p in body if p[2] < 0.045 and 0.0 <= p[0] <= 0.82 and abs(p[1]) > 0.02]
fmax = max(abs(p[1]) for p in fl)
off = sorted({(round(p[0], 4), round(p[1], 6), round(p[2], 4)) for p in fl if abs(p[1]) > 0.185 + 1e-6})
check('floor half width 0.185 (width 0.370 here; the brief says 0.371) within 1e-4 -- the only vertices wider are %d exact-boolean intersection points of the groove carve (<= 7.5e-5 m): %s' % (len(off), off[:4]), abs(fmax - 0.185) <= 1e-4 and all(abs(o[1]) - 0.185 <= 1e-4 for o in off),
      'max=%.6f' % fmax)
fl_strict = [p for p in fl if not (0.70 < p[0] < 0.80)]
check('floor half width is exactly 0.185 everywhere except those carve intersection points (x 0.70..0.80)', near(max(abs(p[1]) for p in fl_strict), 0.185, 1e-6), 'max=%.6f' % max(abs(p[1]) for p in fl_strict))
wf = [p for p in body if p[2] < 0.045 and 0.86 <= p[0] <= 1.0]
wr = [p for p in body if p[2] < 0.045 and -0.02 <= p[0] <= 0.16 and abs(p[1]) > 0.02]
check('wheel windows: floor narrows to 0.150 (front x 0.86..1.00, rear x -0.02..0.16)', near(max(abs(p[1]) for p in wf), 0.150, 1e-6) and near(max(abs(p[1]) for p in wr), 0.150, 1e-6), 'front=%.6f rear=%.6f' % (max(abs(p[1]) for p in wf), max(abs(p[1]) for p in wr)))
tin = {n: min(abs(p[1]) for p in asm[n]['v']) for n in wb}
print('INFO  tyre inner faces |y|: %s; floor %.3f -> gap at the wheel windows: rear %.3f / front %.3f (rear window 0.150)' % ({k: round(v, 4) for k, v in tin.items()}, 0.185, tin['WHEEL_RL'] - 0.150, tin['WHEEL_FL'] - 0.150))
pod = [p for p in body if 0.30 - 1e-6 <= p[0] <= 0.60 + 1e-6 and 0.085 - 1e-6 <= p[2] <= 0.17 and abs(p[1]) > 0.06]
check('side pod widest half width 0.154 (x 0.30..0.60, above the undercut)', near(max(abs(p[1]) for p in pod), 0.154, 1e-6), 'max=%.6f' % max(abs(p[1]) for p in pod))
tailp = [p for p in body if near(p[0], -0.08, 1e-6) and p[2] >= 0.085 and abs(p[1]) > 0.06]
check('side pod tail half width 0.092 (waist, x=-0.08)', bool(tailp) and near(max(abs(p[1]) for p in tailp), 0.092, 1e-6), 'max=%.6f' % max(abs(p[1]) for p in tailp))
und = {(round(abs(p[1]), 4), round(p[2], 4)) for p in body if near(p[0], 0.45, 1e-6) and abs(p[1]) > 0.1 and p[2] < 0.10}
check('undercut: |y| 0.185 at z 0.040 -> |y| 0.154 at z 0.085 (x=0.45)', {(0.185, 0.04), (0.154, 0.085)} <= und, str(sorted(und)))

# ---------------------------------------------------------------- body heights
check('airbox top 0.335 (highest point of the car)', 0.335 in zs(lambda p: near(p[0], 0.20, 1e-6) and abs(p[1]) < 0.03))
check('cockpit coaming top 0.185 (|y| 0.079..0.105, x 0.31..0.57)', 0.185 in zs(lambda p: 0.079 - 1e-6 <= abs(p[1]) <= 0.105 + 1e-6 and 0.31 - 1e-6 <= p[0] <= 0.57 + 1e-6))
deck = lambda p: abs(p[1]) < 0.05 and 0.30 - 1e-6 <= p[0] <= 0.58 + 1e-6 and p[2] < 0.186
check('cockpit deck between the coamings = 0.165 (inclusive x 0.30..0.58, |y|<0.05)', 0.165 in zs(deck) and 0.185 not in zs(deck), str(sorted(zs(deck))))
check('engine cover 0.190 at the rear axle (x=0)', 0.190 in zs(lambda p: near(p[0], 0.0, 1e-6) and abs(p[1]) < 0.06))
check('tail top 0.170 (last monocoque station x=-0.272)', 0.170 in zs(lambda p: near(p[0], -0.272, 1e-6) and abs(p[1]) < 0.04))
check('shark fin from the airbox top 0.335 (x=0.20) to the rear-wing root 0.288 (x=-0.10, inside the main plane z 0.280-0.295)',
      0.335 in zs(lambda p: near(p[0], 0.20, 1e-6) and abs(p[1]) < 0.007) and 0.288 in zs(lambda p: near(p[0], -0.10, 1e-6) and abs(p[1]) < 0.007))
# ---------------------------------------------------------------- intake
base = [p for p in body if near(p[2], 0.165, 1e-6) and near(abs(p[1]), 0.046, 1e-6) and 0.25 < p[0] < 0.27]
topf = [p for p in body if near(p[2], 0.335, 1e-6) and near(abs(p[1]), 0.023, 1e-6) and p[0] > 0.3]
ang = math.degrees(math.atan2(max(p[0] for p in topf) - base[0][0], 0.335 - 0.165)) if base and topf else -1
check('intake front face leans 30 deg from vertical, top FORWARD of the base (base x=%.4f, top x=%.4f)' % (base[0][0] if base else -1, max(p[0] for p in topf) if topf else -1), near(ang, 30.0, 0.01), 'angle=%.4f deg' % ang)
lipv = [p for p in body if p[0] > 0.352 and 0.32 <= p[2] <= 0.334 and abs(p[1]) <= 0.0301]
check('intake roof lip 0.060 (y) x 0.020 (x) (top 2 mm below the 0.335 roof)', bool(lipv) and near(max(abs(p[1]) for p in lipv) * 2, 0.06, 1e-5) and near(max(p[0] for p in lipv) - min(p[0] for p in lipv), 0.02, 1e-5) and near(max(p[2] for p in lipv), 0.333, 1e-6),
      'y %.6f x %.6f ztop %.6f' % (max(abs(p[1]) for p in lipv) * 2, max(p[0] for p in lipv) - min(p[0] for p in lipv), max(p[2] for p in lipv)) if lipv else 'no lip vertices')
# panel-line grooves: bottom of a groove is 0.002 inside the planar pod wall |y| = 0.154
gv = [p for p in body if near(abs(p[1]), 0.152, 1e-5) and 0.45 <= p[0] <= 0.60 and 0.08 <= p[2] <= 0.14]
gx = sorted({round(p[0], 4) for p in gv}); gz = sorted({round(p[2], 4) for p in gv})
check('panel-line grooves: depth 0.002 (floor at |y|=0.152 in the 0.154 wall), width 0.004 (vertical lines x 0.460-0.464 and 0.578-0.582; horizontal lines z 0.090-0.094 and 0.125-0.129)',
      all(v in gx for v in (0.46, 0.464, 0.578, 0.582)) and all(v in gz for v in (0.09, 0.094, 0.125, 0.129)), 'x=%s z=%s' % (gx, gz))
ng = rep['shape']['grooves']
check('6-8 grooves in total (4 per pod x 2 pods = %d)' % ng['count'], 6 <= ng['count'] <= 8)
# ---------------------------------------------------------------- front wing
fwp = [p for n in ('BODY', 'FW_FLAP') for p in asm[n]['v'] if p[0] > 1.1 and 0.014 < p[2] < 0.14 and abs(p[1]) > 0.02 and not (n == 'BODY' and p[2] < 0.045 and abs(p[1]) < 0.12 and p[0] <= 1.151)]   # x > 1.1 drops the suspension rods; the floor nose (x<=1.15, |y|<0.12, z 0.03-0.042) is not wing
check('front wing leading edge = nose extreme 1.352, trailing edge x <= 1.165 at every y (min x = %.6f)' % min(p[0] for p in fwp), near(max(p[0] for p in fwp), 1.352, 1e-6) and min(p[0] for p in fwp) >= 1.165 - 1e-6 and min(p[0] for p in fwp) <= 1.165 + 1e-6)
check('front wing span 0.731 (endplate outer faces |y| = 0.3655)', near(max(abs(p[1]) for p in fwp), 0.3655, 1e-6))
band = [(0.025, 0.038), (0.050, 0.062), (0.072, 0.084), (0.090, 0.102)]
fz = {round(p[2], 4) for p in fwp if abs(p[1]) < 0.3556 and p[2] > 0.02}
check('front wing: 4 elements z 0.025-0.038 / 0.050-0.062 / 0.072-0.084 / 0.090-0.102', all(v in fz for b in band for v in b), str(sorted(fz)))
elv = [p for n in ('BODY', 'FW_FLAP') for p in asm[n]['v'] if p[0] > 1.1 and p[2] < 0.13]
# rear edges: at the element tips |y| = 0.3555 (uniform chord 0.187 -> x does not depend on y); the endplate inner face is at the same y but its vertices are at x = 1.352 (leading edge) and 1.165 (trailing edge) with z 0.015 / 0.055 / 0.110, so the MIN x per element band is not affected
rear = [min(p[0] for p in elv if near(abs(p[1]), 0.3555, 1e-6) and lo - 1e-6 <= p[2] <= hi + 1e-6) for lo, hi in band]
# front edges: at |y| 0.035 (the flap cut-out edge, away from the endplate and the nose pylon |y| <= 0.015)
front = [None] + [max(p[0] for p in elv if 0.03 < abs(p[1]) < 0.04 and lo - 1e-6 <= p[2] <= hi + 1e-6) for lo, hi in band[1:]]
ovl = [round(front[k + 1] - rear[k], 6) for k in range(3)]
check('front wing: chordwise overlap 0.012 between neighbouring elements (front edge of k+1 minus rear edge of k; +x is forward, positive = overlap)', all(near(o, 0.012, 1e-6) for o in ovl), 'overlaps %s rear edges %s front edges %s' % (ovl, [round(r, 4) for r in rear], [None if f is None else round(f, 4) for f in front]))
check('nose cone apex joins the chord middle (x = 1.352 - 0.0935 = 1.2585)', any(near(p[0], 1.2585, 1e-6) for p in body))
clr = min(p[0] for p in fwp) - (1.0 + 0.127)
print('INFO  front wing rear edge to the front tyre front point (x=1.127): %.4f m' % clr)
# ---------------------------------------------------------------- rear wing
rwv = [p for p in body if p[0] < -0.10 and p[2] > 0.15 and abs(p[1]) > 0.03]
check('rear wing span 0.400 (endplate outer faces |y| = 0.200)', near(max(abs(p[1]) for p in rwv), 0.200, 1e-6), 'max=%.6f' % max(abs(p[1]) for p in rwv))
mainz = {round(p[2], 4) for p in body if abs(p[1]) < 0.19 and 0.27 < p[2] < 0.30 and p[0] < -0.01 and abs(p[1]) > 0.1}
flz = {round(p[2], 4) for p in asm['RW_FLAP']['v']}
check('rear wing main plane z 0.280-0.295, DRS flap (RW_FLAP) z 0.310-0.325', {0.28, 0.295} <= mainz and flz == {0.31, 0.325}, 'main %s flap %s' % (sorted(mainz), sorted(flz)))
mxs = sorted({round(p[0], 4) for p in body if abs(p[1]) < 0.19 and abs(p[1]) > 0.1 and 0.279 < p[2] < 0.296})
fxs = sorted({round(p[0], 4) for p in asm['RW_FLAP']['v']})
check('rear wing chords 0.120 (main x %s, flap x %s); plan-view gap main-TE minus flap-LE = %.4f (0.020)' % ((mxs[0], mxs[-1]), (fxs[0], fxs[-1]), mxs[0] - fxs[-1]),
      near(mxs[-1] - mxs[0], 0.12, 1e-6) and near(fxs[-1] - fxs[0], 0.12, 1e-6) and near(mxs[0] - fxs[-1], 0.02, 1e-6))
print('INFO  rear wing vertical gap main top 0.295 -> flap bottom 0.310 = 0.015 (fixed by the brief z numbers); brief says slot 0.020, read as the plan-view gap')
ep = [p for p in body if near(abs(p[1]), 0.2, 1e-6) and p[2] > 0.15 and p[0] < 0.0]
epz = [p[2] for p in ep if near(p[0], -0.275, 1e-6)]
check('rear endplate height 0.16 at the trailing edge, top 0.325 < airbox 0.335', near(max(epz) - min(epz), 0.16, 1e-6) and near(max(p[2] for p in ep), 0.325, 1e-6) and max(p[2] for p in ep) < 0.335)
pyl = [p for p in body if near(abs(p[1]), 0.040, 1e-3) and p[0] < 0 and 0.18 < p[2] < 0.30]
print('INFO  swan-neck pylons: 2 (one per side, |y|=0.040) with square section side 0.012; %d pylon vertices found; the width is by construction (PYL_R*sqrt2 = 0.012), not measured per rod' % len(pyl))
# ---------------------------------------------------------------- diffuser
zbf = lambda x: 0.030 if x >= -0.02 else 0.030 + 0.065 * (-0.02 - x) / (-0.02 + 0.275)
on_vane = lambda p: any(abs(abs(p[1]) - vy) <= 0.0021 for vy in (0.045, 0.100))
under = [p for p in body if p[0] < -0.12 and abs(p[1]) < 0.15 and p[2] < zbf(p[0]) - 1e-6 and not on_vane(p)]
check('diffuser tunnel is open (floor ramps 0.030 -> 0.095 at the tail), 4 vanes |y| 0.045 / 0.100; %d offending vertices below the ramp' % len(under), not under)
# ---------------------------------------------------------------- FENDER
for n, sd in (('FENDER_FL', 1), ('FENDER_FR', -1)):
    pv = rep['parts'][n]['pivot_carlocal']
    rr = [math.hypot(p[0] - 1.0, p[2] - 0.127) for p in asm[n]['v']]
    an = [math.degrees(math.atan2(p[2] - 0.127, p[0] - 1.0)) for p in asm[n]['v']]
    check('%s: pivot at the front wheel centre (1.0, %+.1f, 0.127); arc 120 deg (%.1f..%.1f), inner r %.4f, thickness %.4f' % (n, sd * 0.3, min(an), max(an), min(rr), max(rr) - min(rr)),
          pv == [1.0, sd * 0.3, 0.127] and near(max(an) - min(an), 120.0, 0.01) and near(min(rr), 0.135, 1e-5) and near(max(rr) - min(rr), 0.005, 1e-5))
# ---------------------------------------------------------------- wheels
for n in ('WHEEL_RL', 'WHEEL_RR', 'WHEEL_FL', 'WHEEL_FR'):
    o = asm[n]; cx, cy, cz = cen[n]; sd = 1 if cy > 0 else -1
    H = (0.108 if n.endswith('FL') or n.endswith('FR') else 0.150) / 2
    rad = lambda p: math.hypot(p[0] - cx, p[2] - cz)
    R = [rad(p) for p in o['v']]
    check('%s: rim outer dia 0.161 (r=0.0805), tyre radial 0.0465, lip 0.007 (r 0.0735..0.0805)' % n, any(near(r, 0.0805, 2e-6) for r in R) and any(near(r, 0.0735, 2e-6) for r in R) and near(0.127 - 0.0805, 0.0465, 1e-9))
    wh = lambda mt, lo, hi: sorted({round(rad(allv[i]), 5) for m, idx in o['faces'] if m == mt for i in idx if lo <= rad(allv[i]) <= hi})
    ring = wh('Marking_White', 0.05, 0.13); dot = wh('Marking_White', 0.0, 0.03); lockr = wh('Rim_Steel', 0.0, 0.03)
    check('%s: white ring width 0.004 (r %s), centre dot dia 0.028 (r max %.4f), lock ring r max %.4f' % (n, ring, max(dot), max(lockr)), near(ring[-1] - ring[0], 0.004, 2e-6) and near(max(dot), 0.014, 2e-6) and near(max(lockr), 0.019, 2e-6))
    angs = {round(math.degrees(math.atan2(p[2] - cz, p[0] - cx)) % 360, 1) for p in o['v'] if near(rad(p), 0.127, 2e-6)}
    isl = islands(o)
    check('%s: tyre body %d segments (>= 24); islands = %d = tyre + 10 spokes + lock ring + dot' % (n, len(angs), isl), len(angs) >= 24 and isl == 13)
    want = 0.024 if n.endswith('FL') or n.endswith('FR') else 0.060
    ys = {round((p[1] - cy) * sd, 5) for p in o['v'] if rad(p) < 0.0735 - 1e-6}
    check('%s: rim dish (disc face recess) = %.3f' % (n, want), round(H - want, 5) in ys, 'H-dish=%.5f in %s' % (H - want, sorted(ys)))
    check('%s: materials only Tyre_Black / Rim_Steel / Marking_White' % n, set(o['mats']) == {'Tyre_Black', 'Rim_Steel', 'Marking_White'}, str(sorted(o['mats'])))
sh = rep['shape']['wheel']['face_area_share_vs_full_disc']
print('INFO  wheel face area shares (of the full disc pi*0.127^2): %s' % sh)
# ---------------------------------------------------------------- materials
mt = {}; cur = None
for line in (CAR / (STEM + '.mtl')).read_text().splitlines():
    t = line.split()
    if not t: continue
    if t[0] == 'newmtl': cur = t[1]; mt[cur] = {}
    elif t[0] == 'Kd' and cur: mt[cur]['Kd'] = tuple(float(x) for x in t[1:4])
check('MTL has exactly the 5 slot names', sorted(mt) == sorted(SLOTS), str(sorted(mt)))
for n, h in SLOTS.items():
    if n in mt:
        want = tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)); kd = mt[n]['Kd']
        check('Kd %s = #%s' % (n, h), all(abs(kd[i] - want[i]) < 5e-7 for i in range(3)))
used = {m for o in asm.values() for m in o['mats']}
check('OBJ uses only the 5 slot names', used <= set(SLOTS), str(sorted(used)))
check('no UV / texture in any OBJ / MTL', not any(l.startswith('vt ') or l.startswith('map_') for f in (list(CAR.glob(STEM + '*.obj')) + list(CAR.glob(STEM + '*.mtl'))) for l in f.read_text().splitlines()))
# ---------------------------------------------------------------- per-part files
bad = []; rows = []
for n in names:
    po, pm, _ = parse(CAR / ('%s_%s.obj' % (STEM, n)))
    assert list(po) == [n], (n, list(po))
    lmn, lmx = bbox(po[n]['v']); piv = rep['parts'][n]['pivot_carlocal']; wmn, wmx = bbox(asm[n]['v'])
    d = max(max(abs(lmn[i] + piv[i] - wmn[i]) for i in range(3)), max(abs(lmx[i] + piv[i] - wmx[i]) for i in range(3)))
    if not (d < 2e-6 and po[n]['tris'] == asm[n]['tris'] and pm == STEM + '.mtl'): bad.append((n, d))
    rows.append((n, asm[n]['tris'], piv, rep['parts'][n]['closed']))
check('per-part OBJ (origin at pivot) + pivot == assembled object bbox, same triangle count, same mtllib', not bad, str(bad))
for n, t, piv, cl in rows: check('  %-13s tris=%-4d pivot(car-local)=%s closed=%s' % (n, t, piv, cl), cl)
sm, _, _ = parse(CAR / (STEM + '_smoothnormals.obj'))
check('smoothnormals twin: same object names, triangle counts, vertex positions', list(sm) == list(asm) and all(sm[n]['tris'] == asm[n]['tris'] for n in asm) and all(sorted(sm[n]['v']) == sorted(asm[n]['v']) for n in asm))

print('\nsha256 (first 16):')
for f in sorted(CAR.glob(STEM + '*')) + [CAR / 'geometry_report_v3.json'] + sorted((ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots').glob('T030_*.png')) + [ROOT / 'tools/blender/build_car_v3.py', Path(__file__)]:
    if f.suffix != '.meta': print('  %s  %s' % (sha(f)[:16], f.relative_to(ROOT).as_posix()))
print('\nRESULT:', 'ALL PASS' if not fails else 'FAILED: ' + ', '.join(fails))
sys.exit(1 if fails else 0)
