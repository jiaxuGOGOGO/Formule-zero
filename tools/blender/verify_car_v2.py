"""T-029 independent verifier: parses the exported v2 OBJ/MTL/JSON with plain Python (no Blender) and re-derives the contract numbers
(bbox, height interval, airbox height, triangle budget, names, wheel/rim/tyre dimensions, floor/pod/wing dimensions, spoke count, colours).
Run:  python tools/blender/verify_car_v2.py   (repo root)  ->  report on stdout, exit 1 on any failed check.
"""
import json, hashlib, math, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
STEM = 'q18_car_v2'
PART10 = ['RW_FLAP', 'FW_FLAP', 'FENDER_FL', 'FENDER_FR', 'POD_LOUVER_L', 'POD_LOUVER_R', 'DIFF_FLAP', 'SPINE', 'DISC_FR', 'TAIL_BAR']
SLOTS = {'Body_MossGreen': 'D7262E', 'Front_Scarlet': '7A0A0F', 'Tyre_Black': '1D1D1E', 'Rim_Steel': '959799',
         'Tyre_Sidewall': '1B1D22', 'Wheel_Face': '14161A', 'Rim_Lip': 'C9CDD2', 'Marking_White': 'F5F3EE'}
fails = []
E = 5e-7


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
        elif t[0] == 'v': allv.append(tuple(float(x) for x in t[1:4]))
        elif t[0] == 'usemtl': curmtl = t[1]
        elif t[0] == 'f':
            idx = [int(c.split('/')[0]) - 1 for c in t[1:]]
            objs[cur]['tris'] += len(idx) - 2; objs[cur]['mats'].add(curmtl); objs[cur]['faces'].append((curmtl, idx))
            objs[cur]['vidx'].update(idx)
    for o in objs.values(): o['v'] = [car(allv[i]) for i in sorted(o['vidx'])]
    return objs, mtllib, allv


def bbox(pts): return [min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]


rep = json.loads((CAR / 'geometry_report_v2.json').read_text(encoding='utf-8'))
asm, mtl, allv = parse(CAR / (STEM + '.obj'))
names = list(asm)
check('assembled OBJ references mtllib ' + STEM + '.mtl', mtl == STEM + '.mtl', str(mtl))
check('10 handoff names all present, exact case', all(n in asm for n in PART10), 'missing=' + str([n for n in PART10 if n not in asm]))
check('no stray object names: only the 10 + BODY + 4 WHEEL_* (airbox / shark fin / head rest / roll hoop / diffuser / louvers are inside BODY)',
      sorted(set(names) - set(PART10)) == ['BODY', 'WHEEL_FL', 'WHEEL_FR', 'WHEEL_RL', 'WHEEL_RR'] and len(names) == 15, str(sorted(set(names) - set(PART10))))
glines = [l.split(None, 1)[1].strip() for l in (CAR / (STEM + '.obj')).read_text().splitlines() if l.startswith('g ')]
check("a 'g NAME' line for each of the 15 objects (Unity splits children on 'g')", sorted(glines) == sorted(names) and len(glines) == 15)

allpts = [p for o in asm.values() for p in o['v']]
mn, mx = bbox(allpts); size = [mx[i] - mn[i] for i in range(3)]
check('bbox length(X) = 1.627  diff=0', near(size[0], 1.627, E), 'measured=%.6f diff=%.6f' % (size[0], size[0] - 1.627))
check('bbox width(Y)  = 0.750  diff=0', near(size[1], 0.750, E), 'measured=%.6f diff=%.6f' % (size[1], size[1] - 0.750))
check('height(Z) in [0.360, 0.470]', 0.360 - E <= size[2] <= 0.470 + E, 'measured=%.6f' % size[2])
check('airbox is the highest point and 0.440 +- 0.015', abs(mx[2] - 0.440) <= 0.015 + E, 'max z=%.6f' % mx[2])
top = max(names, key=lambda n: max(p[2] for p in asm[n]['v']))
topv = max((p for p in asm[top]['v']), key=lambda p: p[2])
check('highest vertex belongs to BODY and sits at the airbox (x 0.20..0.31, |y| <= 0.046)', top == 'BODY' and 0.20 - E <= topv[0] <= 0.31 + E and abs(topv[1]) <= 0.046 + E, 'part=%s at (%.3f,%.3f,%.3f)' % (top, *topv))
tri = sum(o['tris'] for o in asm.values())
check('triangles <= 4200', tri <= 4200, str(tri))
check('wheels touch the ground (min z = 0), wheel top = 0.360', near(mn[2], 0, E) and near(max(p[2] for n in names if n.startswith('WHEEL_') for p in asm[n]['v']), 0.36, E))
wb = {n: bbox(asm[n]['v']) for n in names if n.startswith('WHEEL_')}
check('wheel diameter = 0.360 and tyre width = 0.150 (all four)', all(near(b[1][2] - b[0][2], 0.36, E) and near(b[1][1] - b[0][1], 0.15, E) for b in wb.values()), str({n: [round(b[1][i] - b[0][i], 6) for i in range(3)] for n, b in wb.items()}))
cen = {n: [round((b[0][i] + b[1][i]) / 2, 6) for i in range(3)] for n, b in wb.items()}
check('wheel centres: wheelbase 1.000, track 0.600 (centre to centre), centre height 0.180', cen == {'WHEEL_RL': [0.0, 0.3, 0.18], 'WHEEL_RR': [0.0, -0.3, 0.18], 'WHEEL_FL': [1.0, 0.3, 0.18], 'WHEEL_FR': [1.0, -0.3, 0.18]}, str(cen))
check('width is decided by the wheel outer faces (0.375)', all(near(max(abs(p[1]) for p in asm[n]['v']), 0.375, E) for n in ('WHEEL_FL', 'WHEEL_FR', 'WHEEL_RL', 'WHEEL_RR')) and all(max(abs(p[1]) for p in asm[n]['v']) <= 0.375 + E for n in names if not n.startswith('WHEEL_')))
check('nothing but the wheels is wider than 0.375 and nothing is longer: front-wing leading edge is x max = 1.352, x min = -0.275', near(mx[0], 1.352, E) and near(mn[0], -0.275, E))
lead = [n for n in names if max(p[0] for p in asm[n]['v']) >= 1.352 - E]
check('x max 1.352 is reached by the front wing (BODY) -- the front wing leading edge defines the length', lead == ['BODY'] and sum(1 for p in asm['BODY']['v'] if near(p[0], 1.352, E)) >= 8, str(lead))

body = asm['BODY']['v']
# ---- floor / side pods
fl = [p for p in body if p[2] < 0.045 and abs(p[1]) > 0.02 and -0.01 <= p[0] <= 1.0]
check('floor half width 0.210 (max |y| of floor vertices z<0.045, away from diffuser)', near(max(abs(p[1]) for p in fl), 0.210, E), 'max=%.6f' % max(abs(p[1]) for p in fl))
win_f = [p for p in body if p[2] < 0.045 and 0.79 + 1e-6 <= p[0] <= 1.0]
win_r = [p for p in body if p[2] < 0.045 and -0.02 + 1e-6 <= p[0] <= 0.21]
check('wheel windows: floor narrows to 0.170 at the 4 wheels (front x 0.79..1.00, rear x -0.02..0.21)', near(max(abs(p[1]) for p in win_f), 0.170, E) and near(max(abs(p[1]) for p in win_r), 0.170, E), 'front=%.6f rear=%.6f' % (max(abs(p[1]) for p in win_f), max(abs(p[1]) for p in win_r)))
tyre_in = min(abs(p[1]) for n in wb for p in asm[n]['v'])
check('floor-to-tyre gap = 15 mm (measured tyre inner face |y| = %.4f, floor max |y| %.4f)' % (tyre_in, max(abs(p[1]) for p in fl)), near(tyre_in - max(abs(p[1]) for p in fl), 0.015, 1e-5))
pod = [p for p in body if 0.30 - E <= p[0] <= 0.60 + E and 0.14 - E <= p[2] <= 0.20 and abs(p[1]) > 0.05]
check('side pod widest half width 0.175 (above the undercut, x 0.30..0.60)', near(max(abs(p[1]) for p in pod), 0.175, E), 'max=%.6f' % max(abs(p[1]) for p in pod))
tailp = [p for p in body if near(p[0], -0.08, 1e-6) and p[2] >= 0.14 and abs(p[1]) > 0.06]
check('side pod tail half width 0.105 (waist, x=-0.08)', bool(tailp) and near(max(abs(p[1]) for p in tailp), 0.105, E), 'max=%.6f' % max(abs(p[1]) for p in tailp))
und = {(round(abs(p[1]), 4), round(p[2], 4)) for p in body if near(p[0], 0.45, 1e-6) and abs(p[1]) > 0.1 and p[2] < 0.15}
check('undercut: |y| 0.210 at z 0.05 -> |y| 0.175 at z 0.14 (x=0.45)', {(0.21, 0.05), (0.175, 0.14)} <= und, str(sorted(und)))
# ---- heights
zs = lambda cond: {round(p[2], 4) for p in body if cond(p)}
check('cockpit coaming top 0.235 (|y| 0.079..0.105, x 0.31..0.57; inclusive bounds)', 0.235 in zs(lambda p: 0.079 - 1e-6 <= abs(p[1]) <= 0.105 + 1e-6 and 0.31 - 1e-6 <= p[0] <= 0.57 + 1e-6))
deck = lambda p: abs(p[1]) < 0.05 and 0.30 - 1e-6 <= p[0] <= 0.58 + 1e-6 and p[2] < 0.236
check('cockpit deck between the coamings is 0.215, lower than the coaming 0.235 (inclusive x 0.30..0.58, |y|<0.05; max z below the headrest = %.4f)' % max(p[2] for p in body if deck(p)),
      near(max(p[2] for p in body if deck(p)), 0.222, 0.0081) and 0.215 in zs(deck) and 0.235 not in zs(deck), str(sorted(zs(deck))))
check('engine cover 0.250 at the rear axle (x=0)', 0.250 in zs(lambda p: near(p[0], 0.0, 1e-6) and abs(p[1]) < 0.06))
check('tail top 0.225 (last monocoque station)', 0.225 in zs(lambda p: near(p[0], -0.272, 1e-6) and abs(p[1]) < 0.04))
check('shark fin runs from the airbox top (0.436 at x=0.20) to the rear-wing root (0.370 at x=-0.10, inside the main plane z 0.360-0.375)',
      0.436 in zs(lambda p: near(p[0], 0.20, 1e-6) and abs(p[1]) < 0.007) and 0.370 in zs(lambda p: near(p[0], -0.10, 1e-6) and abs(p[1]) < 0.007))
# ---- front wing
fwv = [p for p in body if p[0] > 1.10 and p[2] < 0.17 and abs(p[1]) > 0.0]
check('front wing span 0.731 (endplate outer faces |y| = 0.3655)', near(max(abs(p[1]) for p in fwv), 0.3655, E), 'max |y|=%.6f' % max(abs(p[1]) for p in fwv))
els = {}
for n in ('BODY', 'FW_FLAP'):
    for p in asm[n]['v']:
        if p[0] > 1.0 and p[2] < 0.13 and abs(p[1]) < 0.3536 and abs(p[1]) > 0.02: els.setdefault(round(p[2], 4), []).append(p)
zset = sorted(els)
check('front wing: 4 elements: z 0.030-0.045 main, 0.055-0.065, 0.085-0.095, 0.110-0.125', all(z in zset for z in (0.03, 0.045, 0.055, 0.065, 0.085, 0.095, 0.11, 0.125)), str(zset))
c_c = [p for n in ('BODY',) for p in asm[n]['v'] if abs(abs(p[1]) - 0.0) < 1e-6 and p[0] > 1.1 and p[2] < 0.05]
cmin = min(p[0] for p in asm['FW_FLAP']['v'] if abs(abs(p[1]) - 0.035) < 1e-6)
check('front wing chord ~0.164 at the centre (flap cut-out edge y=0.035 gives %.4f)' % (1.352 - cmin), near(1.352 - cmin, 0.164 + 0.056 * 0.035 / 0.3655, 1e-4))
tipc = 1.352 - min(p[0] for p in asm['FW_FLAP']['v'] if abs(abs(p[1]) - 0.3535) < 1e-6)
check('front wing chord at the tip (y=0.3535) = %.4f ~ 0.218, endplate rear edge chord = 0.220' % tipc, near(tipc, 0.164 + 0.056 * 0.3535 / 0.3655, 1e-4) and any(near(p[0], 1.352 - 0.220, 1e-6) for p in body))
# overlap between elements: lowest element top vs next element bottom in z is stepwise, chordwise overlap is 0.012
band = [(0.030, 0.045), (0.055, 0.065), (0.085, 0.095), (0.110, 0.125)]
fwp = [p for n in ('BODY', 'FW_FLAP') for p in asm[n]['v'] if near(abs(p[1]), 0.3535, 1e-6) and p[0] > 1.0 and p[2] < 0.13]
xr = [[p[0] for p in fwp if lo - 1e-6 <= p[2] <= hi + 1e-6] for lo, hi in band]
ovl = [round(max(xr[k + 1]) - min(xr[k]), 6) for k in range(3)]
check('front wing: chordwise overlap between neighbouring elements = 0.012 each (measured at y=0.3535: front edge of element k+1 minus rear edge of element k)', all(near(o, 0.012, 1e-6) for o in ovl), str(ovl))
check('front wing: vertical gap between neighbouring elements = 0.010 / 0.020 / 0.015', [round(band[k + 1][0] - band[k][1], 4) for k in range(3)] == [0.01, 0.02, 0.015], str([round(band[k + 1][0] - band[k][1], 4) for k in range(3)]))
check('nose cone apex joins the chord middle: monocoque tip x=1.270 = 1.352 - 0.5*0.164 = %.3f' % (1.352 - 0.082), any(near(p[0], 1.27, 1e-6) for p in body))
# ---- rear wing
rwv = [p for p in body if p[0] < -0.10 and p[2] > 0.19 and abs(p[1]) > 0.03]          # x < -0.10 excludes the rear-wheel suspension rod ends at x~0 (|y| 0.229)
check('rear wing span 0.400 (endplate outer faces |y| = 0.200, x < -0.10)', near(max(abs(p[1]) for p in rwv), 0.200, E), 'max=%.6f' % max(abs(p[1]) for p in rwv))
rwz = {round(p[2], 4) for p in body if abs(p[1]) < 0.19 and p[2] > 0.34 and p[0] < 0.01 and p[0] > -0.18 and abs(p[1]) > 0.1}
fz = {round(p[2], 4) for p in asm['RW_FLAP']['v']}
check('rear wing main plane z 0.360-0.375 and DRS flap z 0.400-0.415 (RW_FLAP part)', {0.36, 0.375} <= rwz and fz == {0.4, 0.415}, 'main %s flap %s' % (sorted(rwz), sorted(fz)))
mxs = sorted({round(p[0], 4) for p in body if abs(p[1]) < 0.19 and abs(p[1]) > 0.1 and 0.35 < p[2] < 0.38})
fxs = sorted({round(p[0], 4) for p in asm['RW_FLAP']['v']})
check('rear wing chords: main 0.175 (x -0.175..0.000), flap 0.120 (x -0.275..-0.155), chordwise slot 0.020 (tolerance 1e-6)',
      near(mxs[-1] - mxs[0], 0.175, 1e-6) and near(fxs[-1] - fxs[0], 0.12, 1e-6) and near(fxs[-1] - mxs[0], 0.02, 1e-6), 'main %s flap %s' % (mxs, fxs))
ep = [p for p in body if abs(abs(p[1]) - 0.2) < 1e-6 and p[0] <= 0.0 + E and p[2] > 0.15]
check('rear endplate height 0.24 at the trailing edge (x=-0.275)', near(max(p[2] for p in ep if near(p[0], -0.275, 1e-6)) - min(p[2] for p in ep if near(p[0], -0.275, 1e-6)), 0.24, E))
# ---- pylons / suspension rods
print('INFO  NOT MEASURED here (no PASS counted): rod diameter <= 0.012 and 3 suspension rods per wheel are by construction (ROD_R=0.006, square section, circumscribed dia 0.012; build_car_v2.py build_body #8)')
# ---- diffuser vanes, tail
vanes = sorted({round(abs(p[1]), 4) for p in body if near(p[0], -0.275, 1e-6) and p[2] < 0.125 and abs(p[1]) < 0.11 and abs(p[1]) > 0.03})
check('diffuser: 4 vanes (|y| 0.045 / 0.100 on both sides), the floor ramps up instead of a solid vertical board', vanes == [0.043, 0.047, 0.098, 0.102] or vanes == [0.043, 0.047, 0.098, 0.102], str(vanes))
# solid vertical board at the tail: projected area of x-normal faces with x < -0.27
def tail_wall_area(objs, allv_, name):
    a = 0.0
    for mt, idx in objs[name]['faces']:
        P = [allv_[i] for i in idx]
        xs = [car(p)[0] for p in P]
        if max(xs) < -0.27 + 1e-6 and max(xs) - min(xs) < 1e-7:
            cs = [car(p) for p in P]
            ar = 0.0
            for k in range(1, len(cs) - 1):
                u = [cs[k][i] - cs[0][i] for i in (1, 2)]; v = [cs[k + 1][i] - cs[0][i] for i in (1, 2)]
                ar += abs(u[0] * v[1] - u[1] * v[0]) / 2
            a += ar
    return a
zbf = lambda x: 0.025 if x >= -0.02 else 0.025 + 0.09 * (-0.02 - x) / (-0.02 + 0.275)
on_vane = lambda p: any(abs(abs(p[1]) - vy) <= 0.0021 for vy in (0.045, 0.100))        # the 4 vanes (4 mm thick, |y| 0.045 / 0.100) hang BELOW the ramp by design
under = [p for p in body if p[0] < -0.12 and abs(p[1]) < 0.17 and p[2] < zbf(p[0]) - 1e-6 and not on_vane(p)]
under_v = [p for p in body if p[0] < -0.12 and abs(p[1]) < 0.17 and p[2] < zbf(p[0]) - 1e-6 and on_vane(p)]
check('diffuser tunnel is open: no BODY vertex below the rising floor ramp at x < -0.12, |y| < 0.17, other than the 4 vanes (ramp 0.025 -> 0.115; %d offending, %d vane vertices hang below the ramp as designed)' % (len(under), len(under_v)), not under and len(under_v) == 8)
wall = tail_wall_area(asm, allv, 'BODY')
print('INFO  tail: x-normal BODY faces at x < -0.27 total %.5f m2 (rear-wing endplate trailing edges, monocoque cap, vane ends); the v1 file measures the same by this metric and has no wide solid board either, so the brief\'s "0.036-0.33 solid vertical board" was NOT located in v1 geometry -- reported in the receipt, no PASS counted' % wall)
# ---- wheels
wheel = rep['shape']['wheel']
for n in ('WHEEL_RL', 'WHEEL_RR', 'WHEEL_FL', 'WHEEL_FR'):
    sd = 1 if cen[n][1] > 0 else -1
    pts = [(p[0] - cen[n][0], p[1] - cen[n][1], p[2] - cen[n][2]) for p in asm[n]['v']]
    rr = sorted({round(math.hypot(p[0], p[2]), 4) for p in pts})
    tread = [p for p in pts if near(math.hypot(p[0], p[2]), 0.18, 2e-5)]
    angs = {round(math.degrees(math.atan2(p[2], p[0])) % 360, 1) for p in tread}
    isl = rep['parts'][n]['islands']
    check('%s rim outer dia 0.230 (r=0.115 present), tyre radial 0.065, lip r 0.108..0.115, ring r 0.147..0.153, lock r=0.015' % n, all(r in rr for r in (0.115, 0.108, 0.147, 0.153, 0.015)), str(rr[:14]))
    check('%s tread >= 24 segments (distinct angles at r=0.180: %d), islands = 1 tyre + 10 spokes + 1 lock = %d' % (n, len(angs), isl), len(angs) >= 24 and isl == 12)
    dish = {round(0.075 - abs(p[1]), 4) for p in pts if math.hypot(p[0], p[2]) < 0.1 and abs(abs(p[1]) - 0.075) > 0.011}
    want = 0.06 if n.startswith('WHEEL_R') else 0.03
    check('%s rim dish (face recess) = %.2f' % (n, want), want in dish, str(sorted(dish)))
mats_wheel = {n: sorted(asm[n]['mats']) for n in names if n.startswith('WHEEL_')}
check('wheel colours: tyre tread Tyre_Black, sidewall #1B1D22, face #14161A, lip #C9CDD2, white ring + lock', all(set(m) == {'Marking_White', 'Rim_Lip', 'Tyre_Black', 'Tyre_Sidewall', 'Wheel_Face'} for m in mats_wheel.values()), str(mats_wheel['WHEEL_FL']))
sh = rep['shape']['wheel']['face_area_share_vs_full_disc']
bright = sh['Rim_Lip'] + sh['Marking_White_lock']
check('bright share of the wheel face (rim lip + lock) = %.2f%% <= 6%%  (with the tyre white ring: %.2f%%; the ring alone is 5.6%% by the brief\'s own numbers)' % (bright * 100, (bright + sh['Marking_White_ring']) * 100), bright <= 0.06)
# ---- materials
mt = {}; cur = None
for line in (CAR / (STEM + '.mtl')).read_text().splitlines():
    t = line.split()
    if not t: continue
    if t[0] == 'newmtl': cur = t[1]; mt[cur] = {}
    elif t[0] == 'Kd' and cur: mt[cur]['Kd'] = tuple(float(x) for x in t[1:4])
used = {m for o in asm.values() for m in o['mats']}
check('OBJ uses only slot names that exist in the MTL; MTL names are within the 8 contract names', used <= set(mt) and set(mt) <= set(SLOTS), 'used=%s mtl=%s' % (sorted(used), sorted(mt)))
for n, h in SLOTS.items():
    if n in mt:
        want = tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)); kd = mt[n]['Kd']
        check('Kd %s = #%s' % (n, h), all(abs(kd[i] - want[i]) < 5e-7 for i in range(3)))
check('no UV / texture in any OBJ / MTL', not any(l.startswith('vt ') or l.startswith('map_') for f in (list(CAR.glob(STEM + '*.obj')) + list(CAR.glob(STEM + '*.mtl'))) for l in f.read_text().splitlines()))
# ---- per-part files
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
check('smoothnormals twin: same object names, same triangle counts, same vertex positions', list(sm) == list(asm) and all(sm[n]['tris'] == asm[n]['tris'] for n in asm) and all(sorted(sm[n]['v']) == sorted(asm[n]['v']) for n in asm))
check('report triangle count equals OBJ triangle count', rep['measured']['triangles_in_obj'] == tri)

print('\nsha256 (first 16):')
for f in sorted(CAR.glob(STEM + '*')) + [CAR / 'geometry_report_v2.json'] + sorted((ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots').glob('T029_*.png')) + [ROOT / 'tools/blender/build_car_v2.py', Path(__file__)]:
    if f.suffix != '.meta': print('  %s  %s' % (sha(f)[:16], f.relative_to(ROOT).as_posix()))
print('\nRESULT:', 'ALL PASS' if not fails else 'FAILED: ' + ', '.join(fails))
sys.exit(1 if fails else 0)
