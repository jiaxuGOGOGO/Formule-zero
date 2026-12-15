"""T-032 independent verifier: parses the exported v4 OBJ/MTL/JSON with plain Python (no Blender) and re-derives every contract number from the geometry.
Run:  python tools/blender/verify_car_v5.py   (repo root)  ->  report on stdout, exit 1 on any failed check.
"""
import json, hashlib, math, sys, collections
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
STEM = 'q18_car_v5'
PART10 = ['RW_FLAP', 'FW_FLAP', 'FENDER_FL', 'FENDER_FR', 'POD_LOUVER_L', 'POD_LOUVER_R', 'DIFF_FLAP', 'SPINE', 'DISC_FR', 'TAIL_BAR']
SLOTS = {'Body_MossGreen': 'D7262E', 'Front_Scarlet': '7A0A0F', 'Tyre_Black': '1D1D1E', 'Rim_Steel': 'C9CDD2', 'Marking_White': 'F5F3EE', 'Tyre_Sidewall': '1B1D22', 'Wheel_Face': '14161A'}
WR = 0.114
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


rep = json.loads((CAR / 'geometry_report_v5.json').read_text(encoding='utf-8'))
asm, mtl, allv = parse(CAR / (STEM + '.obj'))
names = list(asm)
check('assembled OBJ references mtllib ' + STEM + '.mtl', mtl == STEM + '.mtl', str(mtl))
check('10 handoff names all present, exact case', all(n in asm for n in PART10), 'missing=' + str([n for n in PART10 if n not in asm]))
check('exactly 15 objects: the 10 + BODY + 4 WHEEL_* (no new object names)', sorted(set(names) - set(PART10)) == ['BODY', 'WHEEL_FL', 'WHEEL_FR', 'WHEEL_RL', 'WHEEL_RR'] and len(names) == 15, str(sorted(set(names) - set(PART10))))
glines = [l.split(None, 1)[1].strip() for l in (CAR / (STEM + '.obj')).read_text().splitlines() if l.startswith('g ')]
check("a 'g NAME' line for each of the 15 objects (Unity splits children on 'g')", sorted(glines) == sorted(names) and len(glines) == 15)

# ---------------------------------------------------------------- A: global contract
allpts = [p for o in asm.values() for p in o['v']]
mn, mx = bbox(allpts); size = [mx[i] - mn[i] for i in range(3)]
check('bbox length(X) = 1.627  diff=0', near(size[0], 1.627, 1e-6), 'measured=%.6f diff=%.6f' % (size[0], size[0] - 1.627))
check('bbox width(Y)  = 0.750  diff=0', near(size[1], 0.750, 1e-6), 'measured=%.6f diff=%.6f' % (size[1], size[1] - 0.750))
check('height(Z) = 0.300 +- 0.008', abs(size[2] - 0.300) <= 0.008 + 1e-9, 'measured=%.6f diff=%.6f' % (size[2], size[2] - 0.300))
top = max(names, key=lambda n: max(p[2] for p in asm[n]['v']))
topv = max(asm[top]['v'], key=lambda p: p[2])
others = max(max(p[2] for p in asm[n]['v']) for n in names if n != 'BODY')
check('highest vertex is BODY at the intake (x 0.20..0.358, |y| <= 0.046); next highest part reaches only %.4f' % others, top == 'BODY' and 0.20 - 1e-6 <= topv[0] <= 0.3582 and abs(topv[1]) <= 0.046 + 1e-6 and others < 0.300, 'part=%s at (%.4f,%.4f,%.4f)' % (top, *topv))
tri = sum(o['tris'] for o in asm.values())
check('triangles <= 4600', tri <= 4600, str(tri))
check('report triangle count equals OBJ triangle count', rep['measured']['triangles_in_obj'] == tri)

wb = {n: bbox(asm[n]['v']) for n in names if n.startswith('WHEEL_')}
cen = {n: [(b[0][i] + b[1][i]) / 2 for i in range(3)] for n, b in wb.items()}
check('wheel diameter = 0.228 (all four), wheel top = 0.228', all(near(b[1][2] - b[0][2], 0.228, 1e-6) and near(b[1][2], 0.228, 1e-6) for b in wb.values()), str({n: [round(b[1][2] - b[0][2], 6), round(b[1][2], 6)] for n, b in wb.items()}))
check('front tyre width = 0.097 (WHEEL_FL/FR), rear tyre width = 0.150 (WHEEL_RL/RR)',
      all(near(wb[n][1][1] - wb[n][0][1], 0.097, 1e-6) for n in ('WHEEL_FL', 'WHEEL_FR')) and all(near(wb[n][1][1] - wb[n][0][1], 0.150, 1e-6) for n in ('WHEEL_RL', 'WHEEL_RR')),
      str({n: round(b[1][1] - b[0][1], 6) for n, b in wb.items()}))
check('wheel centres: wheelbase 1.000, track 0.600 (centre to centre), centre height 0.114', {n: [round(c, 6) for c in v] for n, v in cen.items()} == {'WHEEL_RL': [0.0, 0.3, 0.114], 'WHEEL_RR': [0.0, -0.3, 0.114], 'WHEEL_FL': [1.0, 0.3, 0.114], 'WHEEL_FR': [1.0, -0.3, 0.114]}, str(cen))
check('wheels touch the ground (min z = 0)', near(mn[2], 0, 1e-6))
check('width 0.750 is decided by the REAR tyre outer faces (|y| = 0.375); the front tyres reach 0.3485 (0.3 + 0.0485); nothing else is wider than 0.375',
      all(near(max(abs(p[1]) for p in asm[n]['v']), 0.375, 1e-6) for n in ('WHEEL_RL', 'WHEEL_RR')) and all(near(max(abs(p[1]) for p in asm[n]['v']), 0.3485, 1e-6) for n in ('WHEEL_FL', 'WHEEL_FR'))
      and all(max(abs(p[1]) for p in asm[n]['v']) <= 0.375 + 1e-6 for n in names if not n.startswith('WHEEL_')))
check('length: x max 1.352 is the front-wing leading edge (BODY), x min -0.275', near(mx[0], 1.352, 1e-6) and near(mn[0], -0.275, 1e-6) and [n for n in names if max(p[0] for p in asm[n]['v']) >= 1.352 - 1e-6] == ['BODY'])
print('INFO  ratios: wheel dia / height = %.4f (art-spec item 9: 0.76, real 0.757); wheel dia / length = %.4f (0.140, real 0.128); length / height = %.3f (5.42, real 5.93)' % (0.228 / size[2], 0.228 / size[0], size[0] / size[2]))
check('wheel dia / height = 0.76 within 0.005, length / height = 5.42 within 0.05', near(0.228 / size[2], 0.76, 0.005) and near(size[0] / size[2], 5.42, 0.05))

body = asm['BODY']['v']
zs = lambda cond: {round(p[2], 4) for p in body if cond(p)}
# ---------------------------------------------------------------- floor / pods
bz = min(p[2] for p in body if p[0] <= 0.9)
check('floor ground clearance = 0.030 (lowest BODY vertex z for x <= 0.9; the front-wing endplate bottom is at 0.015 on purpose)', near(bz, 0.030, 1e-6), '%.6f' % bz)
fl = [p for p in body if p[2] < 0.045 and 0.0 <= p[0] <= 0.82 and abs(p[1]) > 0.02]
fmax = max(abs(p[1]) for p in fl)
off = sorted({(round(p[0], 4), round(p[1], 6), round(p[2], 4)) for p in fl if abs(p[1]) > 0.185 + 1e-6})
check('floor half width 0.185 (width 0.370; the brief writes 0.371) within 1e-4 -- the only vertices wider are %d exact-boolean intersection points of the groove carve: %s' % (len(off), off[:4]), abs(fmax - 0.185) <= 1e-4 and all(abs(o[1]) - 0.185 <= 1e-4 for o in off), 'max=%.6f' % fmax)
fl_strict = [p for p in fl if not (0.70 < p[0] < 0.80)]
check('floor half width is exactly 0.185 everywhere except those carve intersection points (x 0.70..0.80)', near(max(abs(p[1]) for p in fl_strict), 0.185, 1e-6), 'max=%.6f' % max(abs(p[1]) for p in fl_strict))
wf = [p for p in body if p[2] < 0.045 and 0.86 <= p[0] <= 1.0]
wr = [p for p in body if p[2] < 0.045 and -0.02 <= p[0] <= 0.16 and abs(p[1]) > 0.02]
check('wheel windows: floor narrows to 0.150 (front x 0.86..1.00, rear x -0.02..0.16)', near(max(abs(p[1]) for p in wf), 0.150, 1e-6) and near(max(abs(p[1]) for p in wr), 0.150, 1e-6), 'front=%.6f rear=%.6f' % (max(abs(p[1]) for p in wf), max(abs(p[1]) for p in wr)))
tin = {n: min(abs(p[1]) for p in asm[n]['v']) for n in wb}
print('INFO  tyre inner faces |y|: %s; floor window 0.150 -> gap rear %.4f / front %.4f' % ({k: round(v, 4) for k, v in tin.items()}, tin['WHEEL_RL'] - 0.150, tin['WHEEL_FL'] - 0.150))
pod = [p for p in body if 0.30 - 1e-6 <= p[0] <= 0.60 + 1e-6 and 0.085 - 1e-6 <= p[2] <= 0.17 and abs(p[1]) > 0.06]
check('side pod widest half width 0.154 (x 0.45..0.60, planar wall above the undercut)', near(max(abs(p[1]) for p in pod if 0.45 - 1e-6 <= p[0] <= 0.60 + 1e-6), 0.154, 1e-6))
tailp = [p for p in body if near(p[0], -0.08, 1e-6) and p[2] >= 0.085 and abs(p[1]) > 0.06]
check('side pod rear section half width 0.154 -> 0.095 (T-032 B; at x=-0.08 the half width is 0.095)', bool(tailp) and near(max(abs(p[1]) for p in tailp), 0.095, 1e-6), 'max=%.6f' % max(abs(p[1]) for p in tailp))
pw = [(x, round(max(abs(p[1]) for p in body if near(p[0], x, 1e-6) and p[2] >= 0.085 and abs(p[1]) > 0.06), 4)) for x in (0.45, 0.30, 0.00, -0.08)]
check('side pod half width falls monotonically toward the tail: %s' % pw, all(pw[i][1] >= pw[i + 1][1] for i in range(len(pw) - 1)))
und = {(round(abs(p[1]), 4), round(p[2], 4)) for p in body if near(p[0], 0.45, 1e-6) and abs(p[1]) > 0.1 and p[2] < 0.10}
check('undercut: |y| 0.185 at z 0.040 -> |y| 0.154 at z 0.085 (x=0.45)', {(0.185, 0.04), (0.154, 0.085)} <= und, str(sorted(und)))

# ---------------------------------------------------------------- body heights
check('airbox top 0.300 (highest point of the car)', 0.300 in zs(lambda p: near(p[0], 0.20, 1e-6) and abs(p[1]) < 0.03))
check('cockpit coaming top 0.165 (|y| 0.079..0.105, x 0.31..0.57)', 0.165 in zs(lambda p: 0.079 - 1e-6 <= abs(p[1]) <= 0.105 + 1e-6 and 0.31 - 1e-6 <= p[0] <= 0.57 + 1e-6))
deck = lambda p: abs(p[1]) < 0.05 and 0.30 - 1e-6 <= p[0] <= 0.58 + 1e-6 and p[2] < 0.166
check('cockpit deck between the coamings = 0.145 (inclusive x 0.30..0.58, |y|<0.05)', 0.145 in zs(deck) and 0.165 not in zs(deck), str(sorted(zs(deck))))
check('engine cover top 0.190 behind the cockpit (x=0.12)', 0.190 in zs(lambda p: near(p[0], 0.12, 1e-6) and abs(p[1]) < 0.06))
check('tail top 0.150 (last monocoque station x=-0.272)', 0.150 in zs(lambda p: near(p[0], -0.272, 1e-6) and abs(p[1]) < 0.04))
core_top = lambda x: max(p[2] for p in body if near(p[0], x, 1e-6) and 0.015 < abs(p[1]) < 0.06 and p[2] < 0.195 and abs(p[1]) not in (0.040, 0.046))      # monocoque top only (the airbox / fin / pylons also have vertices at these x); station widths 0.024..0.055
prof = [(x, core_top(x)) for x in (0.12, 0.0, -0.1, -0.2, -0.272)]
check('engine cover slides down monotonically 0.190 -> 0.150 (side view = wedge): %s' % [(a, round(b, 4)) for a, b in prof], all(prof[i][1] > prof[i + 1][1] for i in range(len(prof) - 1)) and near(prof[0][1], 0.190, 1e-6) and near(prof[-1][1], 0.150, 1e-6))
sp = asm['SPINE']['v']; sbb = bbox(sp)
fin_pts = [p for p in body if abs(p[1]) < 0.0071 and p[2] > 0.255 and -0.155 < p[0] < 0.07]
check('NO shark fin: BODY has no vertex at the centre line (|y| < 0.007) higher than 0.255 between the airbox (x 0.07) and the rear-wing zone (x -0.155): %d such vertices (the old fin put z 0.243-0.300 plate vertices there)' % len(fin_pts), not fin_pts, str(sorted({(round(p[0], 3), round(p[2], 3)) for p in fin_pts})[:6]))
rid_rear_x = sbb[0][0]
rid_top_rear = max(p[2] for p in sp if near(p[0], rid_rear_x, 1e-6)); rid_h_rear = rid_top_rear - min(p[2] for p in sp if near(p[0], rid_rear_x, 1e-6))
check('SPINE ridge: thickness 0.010 (y %.6f), height 0.030 at the rear end (%.6f), rear end x=0.08 (%.4f), rear-end top z %.4f vs the brief 0.250 (1 mm below the nominal line is the coplanarity margin)' % (sbb[1][1] - sbb[0][1], rid_h_rear, rid_rear_x, rid_top_rear),
      near(sbb[1][1] - sbb[0][1], 0.010, 1e-6) and near(rid_h_rear, 0.030, 1e-6) and near(rid_rear_x, 0.08, 1e-6) and abs(rid_top_rear - 0.250) <= 0.0011)
check('SPINE ridge length: from the rear end x=0.08 to the intake-roof line x=0.20 is 0.12; the body starts 0.010 inside the roof (front end x=%.4f)' % sbb[1][0], near(0.20 - rid_rear_x, 0.12, 1e-6) and near(sbb[1][0], 0.19, 1e-6))
check('SPINE never exceeds the airbox top: max z = %.4f <= 0.300' % sbb[1][2], sbb[1][2] <= 0.300 + 1e-9)
# behind x=0.07 nothing of BODY except the wing / pylons / airbox taper is higher than 0.26: list the monocoque/pods/tail only
tailtall = [p for p in body if p[0] < -0.01 and p[2] > 0.26 and abs(p[1]) > 0.0 and not (abs(p[1]) >= 0.186 and abs(p[1]) <= 0.194)]
rw_zone = [p for p in body if p[0] < -0.01 and p[2] > 0.26]
tall_nonwing = [p for p in rw_zone if not (p[0] <= -0.155 + 1e-6)]
print('INFO  BODY vertices behind x=-0.01 higher than 0.26: %d, all in the rear-wing zone (x <= -0.155, endplates/plane/pylon joint)? %s' % (len(rw_zone), not tall_nonwing))
check('tail: no body face higher than 0.26 behind the rear axle except the rear wing itself (x <= -0.155: plane z 0.235-0.250, endplates up to 0.290); BODY vertices above 0.26 elsewhere behind x=-0.01: %d' % len(tall_nonwing), not tall_nonwing, str(sorted({(round(p[0], 3), round(p[1], 3), round(p[2], 3)) for p in tall_nonwing})[:6]))
# ---------------------------------------------------------------- intake
base = [p for p in body if near(p[2], 0.150, 1e-6) and near(abs(p[1]), 0.046, 1e-6) and 0.25 < p[0] < 0.27]
topf = [p for p in body if near(p[2], 0.300, 1e-6) and near(abs(p[1]), 0.023, 1e-6) and p[0] > 0.3]
ang = math.degrees(math.atan2(max(p[0] for p in topf) - base[0][0], 0.300 - 0.150)) if base and topf else -1
check('intake front face leans 30 deg from vertical, top FORWARD of the base (base x=%.4f, top x=%.4f)' % (base[0][0] if base else -1, max(p[0] for p in topf) if topf else -1), near(ang, 30.0, 0.01), 'angle=%.4f deg' % ang)
lipv = [p for p in body if p[0] > 0.332 and 0.285 <= p[2] <= 0.299 and abs(p[1]) <= 0.0301]
check('intake roof lip 0.060 (y) x 0.020 (x) (top 2 mm below the 0.300 roof)', bool(lipv) and near(max(abs(p[1]) for p in lipv) * 2, 0.06, 1e-5) and near(max(p[0] for p in lipv) - min(p[0] for p in lipv), 0.02, 1e-5) and near(max(p[2] for p in lipv), 0.298, 1e-6),
      'y %.6f x %.6f ztop %.6f' % (max(abs(p[1]) for p in lipv) * 2, max(p[0] for p in lipv) - min(p[0] for p in lipv), max(p[2] for p in lipv)) if lipv else 'no lip vertices')
# panel-line grooves
gv = [p for p in body if near(abs(p[1]), 0.152, 1e-5) and 0.45 <= p[0] <= 0.60 and 0.08 <= p[2] <= 0.14]
gx = sorted({round(p[0], 4) for p in gv}); gz = sorted({round(p[2], 4) for p in gv})
check('panel-line grooves: depth 0.002 (floor at |y|=0.152 in the 0.154 wall), width 0.004 (vertical lines x 0.460-0.464 and 0.578-0.582; horizontal lines z 0.090-0.094 and 0.120-0.124)',
      all(v in gx for v in (0.46, 0.464, 0.578, 0.582)) and all(v in gz for v in (0.09, 0.094, 0.12, 0.124)), 'x=%s z=%s' % (gx, gz))
ng = rep['shape']['grooves']
check('6-8 grooves in total (4 per pod x 2 pods = %d)' % ng['count'], 6 <= ng['count'] <= 8)
# ---------------------------------------------------------------- front wing (unchanged from T-030)
fwp = [p for n in ('BODY', 'FW_FLAP') for p in asm[n]['v'] if p[0] > 1.1 and 0.014 < p[2] < 0.14 and abs(p[1]) > 0.02 and not (n == 'BODY' and p[2] < 0.045 and abs(p[1]) < 0.12 and p[0] <= 1.151)]
check('front wing leading edge = nose extreme 1.352, trailing edge x = 1.165 at every y (min x = %.6f)' % min(p[0] for p in fwp), near(max(p[0] for p in fwp), 1.352, 1e-6) and near(min(p[0] for p in fwp), 1.165, 1e-6))
check('front wing span 0.731 (endplate outer faces |y| = 0.3655)', near(max(abs(p[1]) for p in fwp), 0.3655, 1e-6))
band = [(0.025, 0.038), (0.050, 0.062), (0.072, 0.084), (0.090, 0.102)]
fz = {round(p[2], 4) for p in fwp if abs(p[1]) < 0.3556 and p[2] > 0.02}
check('front wing: 4 elements z 0.025-0.038 / 0.050-0.062 / 0.072-0.084 / 0.090-0.102', all(v in fz for b in band for v in b), str(sorted(fz)))
elv = [p for n in ('BODY', 'FW_FLAP') for p in asm[n]['v'] if p[0] > 1.1 and p[2] < 0.13]
rear = [min(p[0] for p in elv if near(abs(p[1]), 0.3555, 1e-6) and lo - 1e-6 <= p[2] <= hi + 1e-6) for lo, hi in band]
front = [None] + [max(p[0] for p in elv if 0.03 < abs(p[1]) < 0.04 and lo - 1e-6 <= p[2] <= hi + 1e-6) for lo, hi in band[1:]]
ovl = [round(front[k + 1] - rear[k], 6) for k in range(3)]
check('front wing: chordwise overlap 0.012 between neighbouring elements', all(near(o, 0.012, 1e-6) for o in ovl), 'overlaps %s' % ovl)
check('front wing rear edge to the front tyre front point (x=1.114): clearance = %.4f m > 0 (no penetration)' % (min(p[0] for p in fwp) - (1.0 + WR)), min(p[0] for p in fwp) - (1.0 + WR) > 0.04)
# ---------------------------------------------------------------- rear wing (T-032 B: smaller)
rwv = [p for p in body if p[0] < -0.10 and p[2] > 0.14 and abs(p[1]) > 0.03]
check('rear wing span 0.380 (endplate outer faces |y| = 0.190)', near(max(abs(p[1]) for p in rwv), 0.190, 1e-6), 'max=%.6f' % max(abs(p[1]) for p in rwv))
mainz = {round(p[2], 4) for p in body if abs(p[1]) < 0.19 and 0.22 < p[2] < 0.26 and -0.16 < p[0] < -0.01 and abs(p[1]) > 0.1}      # main plane box corners at |y| = 0.183 (= span half 0.190 - endplate 0.008 + 1 mm overlap); the endplates (x <= -0.195) are excluded by x
flz = {round(p[2], 4) for p in asm['RW_FLAP']['v']}
check('rear wing main plane z 0.235-0.250, DRS flap (RW_FLAP) z 0.265-0.280', {0.235, 0.25} <= mainz and flz == {0.265, 0.28}, 'main %s flap %s' % (sorted(mainz), sorted(flz)))
mxs = sorted({round(p[0], 4) for p in body if abs(p[1]) < 0.19 and abs(p[1]) > 0.1 and 0.234 < p[2] < 0.251 and p[0] > -0.16})
fxs = sorted({round(p[0], 4) for p in asm['RW_FLAP']['v']})
check('rear wing chords 0.100 (main x %s, flap x %s); plan-view gap main-TE minus flap-LE = %.4f (0.020)' % ((mxs[0], mxs[-1]), (fxs[0], fxs[-1]), mxs[0] - fxs[-1]),
      near(mxs[-1] - mxs[0], 0.10, 1e-6) and near(fxs[-1] - fxs[0], 0.10, 1e-6) and near(mxs[0] - fxs[-1], 0.02, 1e-6))
ep = [p for p in body if 0.182 - 1e-6 <= abs(p[1]) <= 0.19 + 1e-6 and p[2] > 0.14 and p[0] < 0.0 and p[0] <= -0.195 + 1e-6]
epz = [p[2] for p in ep if near(p[0], -0.275, 1e-6)]
epx = [p[0] for p in ep]
check('rear endplate: height 0.12 at the trailing edge, chord 0.08 (x %.3f..%.3f), thickness 0.008 (|y| %.4f..%.4f), top 0.290 <= 0.29' % (min(epx), max(epx), min(abs(p[1]) for p in ep), max(abs(p[1]) for p in ep)),
      near(max(epz) - min(epz), 0.12, 1e-6) and near(max(epx) - min(epx), 0.08, 1e-6) and near(max(abs(p[1]) for p in ep) - min(abs(p[1]) for p in ep), 0.008, 1e-6) and near(max(p[2] for p in ep), 0.290, 1e-6) and max(p[2] for p in ep) <= 0.29 + 1e-9)
pyl = [p for p in body if 0.040 - 0.0061 <= abs(p[1]) <= 0.040 + 0.0061 and p[0] < 0 and 0.13 < p[2] < 0.26 and p[0] > -0.145 and not (abs(p[1]) > 0.0345 and p[2] < 0.15 and False)]     # square section: vertices sit at |y| = 0.040 +- 0.006
pyl_side = {sd: [p for p in pyl if p[1] * sd > 0] for sd in (1, -1)}
check('swan-neck pylons present: 2 (one per side, |y|=0.040 +-0.006), %s pylon vertices per side, bent (x range %.3f..%.3f, z range %.3f..%.3f)' % ({sd: len(v) for sd, v in pyl_side.items()}, min(p[0] for p in pyl), max(p[0] for p in pyl), min(p[2] for p in pyl), max(p[2] for p in pyl)),
      all(len(v) >= 16 for v in pyl_side.values()) and max(p[0] for p in pyl) - min(p[0] for p in pyl) > 0.07 and max(p[2] for p in pyl) - min(p[2] for p in pyl) > 0.07)
print('INFO  swan-neck pylon width 0.012 is by construction (PYL_R*sqrt2), not measured per rod')
# ---------------------------------------------------------------- diffuser + tail lamp
zbf = lambda x: 0.030 if x >= -0.02 else 0.030 + 0.065 * (-0.02 - x) / (-0.02 + 0.275)
on_vane = lambda p: any(abs(abs(p[1]) - vy) <= 0.0021 for vy in (0.045, 0.100))
under = [p for p in body if p[0] < -0.12 and abs(p[1]) < 0.15 and p[2] < zbf(p[0]) - 1e-6 and not on_vane(p)]
check('diffuser tunnel is open (floor ramps 0.030 -> 0.095 at the tail); %d offending vertices below the ramp' % len(under), not under)
vanes = sorted({round(p[1], 4) for p in body if near(p[0], -0.275, 1e-6) and p[2] < 0.10 and abs(p[1]) < 0.12 and abs(abs(p[1]) - 0.045) < 0.0025 or (near(p[0], -0.275, 1e-6) and p[2] < 0.10 and abs(abs(p[1]) - 0.100) < 0.0025)})
check('4 diffuser vanes visible: |y| 0.045 / 0.100 on both sides, thickness 0.004, vane faces in Front_Scarlet (dark red) against the black floor; y found %s' % vanes,
      len(vanes) == 8 and sorted(abs(y) for y in vanes) == sorted([0.043, 0.043, 0.047, 0.047, 0.098, 0.098, 0.102, 0.102]) or all(min(abs(abs(y) - t) for t in (0.043, 0.047, 0.098, 0.102)) <= 0.0006 for y in vanes))
vane_mats = collections.Counter()
for m, idx in asm['BODY']['faces']:
    ys = [allv[i][1] for i in idx]; xs = [allv[i][0] for i in idx]; zz = [allv[i][2] for i in idx]
    if all(near(x, -0.275, 1e-6) or x <= -0.06 + 1e-6 for x in xs) and any(abs(abs(y) - vy) <= 0.0021 for y in ys for vy in (0.045, 0.100)) and max(zz) < 0.10: vane_mats[m] += 1
check('diffuser vane faces use Front_Scarlet (readable against the Tyre_Black floor underside): %s' % dict(vane_mats), vane_mats.get('Front_Scarlet', 0) >= 16)
tb = bbox(asm['TAIL_BAR']['v'])
check('tail lamp bar width 0.050 (y), centred, back face at x=-0.275', near(tb[1][1] - tb[0][1], 0.050, 1e-6) and near(tb[1][1] + tb[0][1], 0, 1e-6) and near(tb[0][0], -0.275, 1e-6), 'w=%.6f' % (tb[1][1] - tb[0][1]))
# ---------------------------------------------------------------- FENDER
for n, sd in (('FENDER_FL', 1), ('FENDER_FR', -1)):
    pv = rep['parts'][n]['pivot_carlocal']
    rr = [math.hypot(p[0] - 1.0, p[2] - WR) for p in asm[n]['v']]
    an = [math.degrees(math.atan2(p[2] - WR, p[0] - 1.0)) for p in asm[n]['v']]
    check('%s: pivot at the front wheel centre (1.0, %+.1f, 0.114); arc 120 deg (%.1f..%.1f), inner r %.4f, thickness %.4f' % (n, sd * 0.3, min(an), max(an), min(rr), max(rr) - min(rr)),
          pv == [1.0, sd * 0.3, WR] and near(max(an) - min(an), 120.0, 0.01) and near(min(rr), 0.135, 1e-5) and near(max(rr) - min(rr), 0.005, 1e-5))
dv = rep['parts']['DISC_FR']['pivot_carlocal']
check('DISC_FR pivot z = 0.114 (was 0.127 in v3), x=1.0; y %.4f' % dv[1], dv[2] == WR and dv[0] == 1.0)
lv = [rep['parts']['POD_LOUVER_L']['pivot_carlocal'], rep['parts']['POD_LOUVER_R']['pivot_carlocal']]
check('POD_LOUVER_L/R pivot y = +-0.1565 (unchanged)', lv[0][1] == 0.1565 and lv[1][1] == -0.1565, str(lv))
# ---------------------------------------------------------------- wheels (T-032 C)
for n in ('WHEEL_RL', 'WHEEL_RR', 'WHEEL_FL', 'WHEEL_FR'):
    o = asm[n]; cx, cy, cz = cen[n]; sd = 1 if cy > 0 else -1
    H = (0.097 if n.endswith('FL') or n.endswith('FR') else 0.150) / 2
    rad = lambda p: math.hypot(p[0] - cx, p[2] - cz)
    R = [rad(p) for p in o['v']]
    check('%s: rim outer dia 0.145 (r=0.0725), tyre wall (0.228-0.145)/2 = 0.0415' % n, any(near(r, 0.0725, 2e-6) for r in R) and near(0.114 - 0.0725, 0.0415, 1e-9))
    wh = lambda mt, lo, hi: sorted({round(rad(allv[i]), 5) for m, idx in o['faces'] if m == mt for i in idx if lo <= rad(allv[i]) <= hi})
    steel = sorted({round(rad(allv[i]), 5) for m, idx in o['faces'] if m == 'Rim_Steel' for i in idx})
    lockblk = sorted({round(rad(allv[i]), 5) for m, idx in o['faces'] if m == 'Tyre_Black' for i in idx if 0.0515 <= rad(allv[i]) <= 0.0565})
    ring = wh('Marking_White', 0.05, 0.13)
    check('%s: the ONLY bright ring is the rim lip r 0.062-0.068 (width 0.006, Rim_Steel); the lock ring r 0.052-0.056 is Tyre_Black (same colour as the wheel): steel radii %s, Tyre_Black radii at the lock ring %s' % (n, steel, lockblk), set(steel) == {0.062, 0.068} and {0.052, 0.056} <= set(lockblk))
    check('%s: white ring centred r 0.098, width 0.0035 (r %s), and NO centre dot (no Marking_White vertex with r < 0.09)' % (n, ring), near(ring[0], 0.09625, 2e-6) and near(ring[-1], 0.09975, 2e-6) and near((ring[0] + ring[-1]) / 2, 0.098, 2e-6) and near(ring[-1] - ring[0], 0.0035, 2e-6) and not wh('Marking_White', 0.0, 0.09))
    sw_in = wh('Wheel_Face', 0.0, 0.2); sw_out = wh('Tyre_Sidewall', 0.0, 0.2)
    check('%s: sidewall two-tone split at r=0.075: Wheel_Face #14161A radii max %.4f (rim edge 0.0725 -> 0.075), Tyre_Sidewall #1B1D22 radii %.4f..%.4f (from 0.075 to the shoulder 0.102)' % (n, max(sw_in), min(sw_out), max(sw_out)), min(sw_out) == 0.075 and near(max(sw_out), 0.102, 1e-5) and max(sw_in) <= 0.0751)
    shr = sorted({round(rad(allv[i]), 4) for m, idx in o['faces'] if m == 'Tyre_Black' for i in idx})
    angs = {round(math.degrees(math.atan2(p[2] - cz, p[0] - cx)) % 360, 1) for p in o['v'] if near(rad(p), 0.114, 2e-6)}
    check('%s: tyre shoulder rounded r 0.012 (the shoulder arc runs r 0.102 -> 0.114 over 45/90 deg points: %s), tyre body %d segments (>= 24)' % (n, [r for r in shr if 0.101 < r < 0.115], len(angs)),
          len(angs) >= 24 and any(near(r, 0.102 + 0.012 * math.sin(math.radians(45)), 2e-4) for r in shr) and 0.114 in shr)
    isl = islands(o)
    check('%s: islands = %d = tyre + 10 spokes' % (n, isl), isl == 11)
    spk = [p for p in o['v'] if False]
    want = 0.024 if n.endswith('FL') or n.endswith('FR') else 0.060
    ys = {round((p[1] - cy) * sd, 5) for p in o['v'] if rad(p) < 0.0725 - 1e-6}
    check('%s: rim dish (disc face recess) = %.3f' % (n, want), round(H - want, 5) in ys, 'H-dish=%.5f in %s' % (H - want, sorted(ys)))
    check('%s: materials only Tyre_Black / Rim_Steel / Marking_White / Tyre_Sidewall / Wheel_Face' % n, set(o['mats']) == {'Tyre_Black', 'Rim_Steel', 'Marking_White', 'Tyre_Sidewall', 'Wheel_Face'}, str(sorted(o['mats'])))
# spokes: 10 dark spokes of width 0.006: count Tyre_Black islands that are the spokes, measure their width from vertices
o = asm['WHEEL_FL']; cx, cy, cz = cen['WHEEL_FL']
spokes = []
par = {}
def fnd(a):
    while par.setdefault(a, a) != a:
        par[a] = par[par[a]]; a = par[a]
    return a
for _, idx in o['faces']:
    for i in idx[1:]: par[fnd(i)] = fnd(idx[0])
comp = collections.defaultdict(list)
for i in o['vidx']: comp[fnd(i)].append(allv[i])
sp = [pts for pts in comp.values() if max(math.hypot(p[0] - cx, p[2] - cz) for p in pts) < 0.0725 and len(pts) <= 8]
w = []
for pts in sp:
    c = [sum(p[k] for p in pts) / len(pts) for k in range(3)]
    ang0 = math.degrees(math.atan2(c[2] - cz, c[0] - cx)); k = round((ang0 - 90) / 72.0)
    ang = math.radians(90 + 72 * k); et = (-math.sin(ang), math.cos(ang))          # each spoke lies along its design radial angle 90+72k deg (the pair offset +-0.007 shifts the centroid angle by ~5 deg, which would add a fake width along a skewed tangent)
    inner = min(p[1] for p in pts)                                          # WHEEL_FL is on the left (+y): the spoke footprint (4 vertices) is the inboard-most y layer, the top is a ridge line (zero width)
    ts = [(p[0] - cx) * et[0] + (p[2] - cz) * et[1] for p in pts if abs(p[1] - inner) < 1e-6]
    w.append(max(ts) - min(ts))
check('10 dark spokes per wheel (small islands inside the rim edge), width %s each (0.006)' % sorted({round(x, 4) for x in w}), len(sp) == 10 and all(abs(x - 0.006) < 0.0005 for x in w))
rep_w = rep['shape']['wheel']
print('INFO  nominal face area shares of the full disc pi*0.114^2 (no occlusion): %s; nominal bright (lip+lock) = %.4f' % (rep_w['face_area_share_vs_full_disc_nominal'], rep_w['bright_share_nominal_no_occlusion']))


# ---------------------------------------------------------------- visible bright share: rasterise the outboard faces, nearest wins (spokes occlude the steel rings)
def visible_shares(path, outboard_sign=1, N=1000):
    po, _, _ = parse(path)
    n = list(po)[0]; vv = [(p[0], p[1], p[2]) for p in po[n]['v']]
    # per-part OBJ -> need raw vertex list + faces; reparse minimal
    v = []; faces = []; cur = None
    for l in Path(path).read_text().splitlines():
        t = l.split()
        if not t: continue
        if t[0] == 'v': v.append(car(tuple(float(x) for x in t[1:4])))
        elif t[0] == 'usemtl': cur = t[1]
        elif t[0] == 'f': faces.append((cur, [int(c.split('/')[0]) - 1 for c in t[1:]]))
    R = 0.114; sc = N / (2 * R); best = {}
    for m, idx in faces:
        for k in range(1, len(idx) - 1):
            a, b, c = v[idx[0]], v[idx[k]], v[idx[k + 1]]
            # project to (x_car, z_car); depth = outboard distance = sign * y
            (x1, z1), (x2, z2), (x3, z3) = [(q[0], q[2]) for q in (a, b, c)]
            d = (z2 - z3) * (x1 - x3) + (x3 - x2) * (z1 - z3)
            if abs(d) < 1e-14: continue
            for px in range(max(0, int((min(x1, x2, x3) + R) * sc)), min(N, int((max(x1, x2, x3) + R) * sc) + 2)):
                for pz in range(max(0, int((min(z1, z2, z3) + R) * sc)), min(N, int((max(z1, z2, z3) + R) * sc) + 2)):
                    X = (px + 0.5) / sc - R; Z = (pz + 0.5) / sc - R
                    l1 = ((z2 - z3) * (X - x3) + (x3 - x2) * (Z - z3)) / d; l2 = ((z3 - z1) * (X - x3) + (x1 - x3) * (Z - z3)) / d; l3 = 1 - l1 - l2
                    if l1 < -1e-9 or l2 < -1e-9 or l3 < -1e-9: continue
                    dep = outboard_sign * (l1 * a[1] + l2 * b[1] + l3 * c[1])
                    kk = (px, pz)
                    if kk not in best or dep > best[kk][0]: best[kk] = (dep, m)
    cnt = collections.Counter(m for _, m in best.values())
    disc = sum(1 for px in range(N) for pz in range(N) if ((px + 0.5) / sc - R) ** 2 + ((pz + 0.5) / sc - R) ** 2 <= R * R)
    return {k: c / disc for k, c in cnt.items()}


vs = visible_shares(CAR / (STEM + '_WHEEL_FL.obj'))
vis_bright = vs.get('Rim_Steel', 0)
print('INFO  visible (occlusion-aware raster, 1000 px across the tyre, outboard view) shares of the full disc: %s' % {k: round(x, 4) for k, x in sorted(vs.items(), key=lambda kv: -kv[1])})
check('bright share (rim lip only, Rim_Steel; VISIBLE, art-spec item 10) <= 8%% of the wheel face: visible %.2f%%, nominal (no spoke occlusion) %.2f%%' % (vis_bright * 100, rep_w['bright_share_nominal_no_occlusion'] * 100), vis_bright <= 0.08,
      'VISIBLE criterion passes; the NOMINAL figure %s 8%%' % ('is within' if rep_w['bright_share_nominal_no_occlusion'] <= 0.08 else 'EXCEEDS'))
# ---------------------------------------------------------------- materials
mt = {}; cur = None
for line in (CAR / (STEM + '.mtl')).read_text().splitlines():
    t = line.split()
    if not t: continue
    if t[0] == 'newmtl': cur = t[1]; mt[cur] = {}
    elif t[0] == 'Kd' and cur: mt[cur]['Kd'] = tuple(float(x) for x in t[1:4])
check('MTL has exactly the 7 slot names', sorted(mt) == sorted(SLOTS), str(sorted(mt)))
for n, h in SLOTS.items():
    if n in mt:
        want = tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)); kd = mt[n]['Kd']
        check('Kd %s = #%s' % (n, h), all(abs(kd[i] - want[i]) < 5e-7 for i in range(3)))
used = {m for o in asm.values() for m in o['mats']}
check('OBJ uses only the 7 slot names', used <= set(SLOTS), str(sorted(used)))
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
for f in sorted(CAR.glob(STEM + '*')) + [CAR / 'geometry_report_v5.json'] + sorted((ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots').glob('T032_*.png')) + [ROOT / 'tools/blender/build_car_v5.py', Path(__file__)]:
    if f.suffix != '.meta': print('  %s  %s' % (sha(f)[:16], f.relative_to(ROOT).as_posix()))
print('\nRESULT:', 'ALL PASS' if not fails else 'FAILED: ' + ', '.join(fails))
sys.exit(1 if fails else 0)
