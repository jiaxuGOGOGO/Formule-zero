"""T-028 independent verifier: parses the exported OBJ/MTL files with plain Python (no Blender) and re-derives
bbox / triangle count / object names / material slots / pivot consistency / smooth-normal twin / sha256.
Run:  python tools/blender/verify_car_v1.py   (repo root)   -> prints a report, exit code 1 on any failed check.
"""
import json, hashlib, math, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
STEM = 'q18_car_v1'
PART10 = ['RW_FLAP', 'FW_FLAP', 'FENDER_FL', 'FENDER_FR', 'POD_LOUVER_L', 'POD_LOUVER_R', 'DIFF_FLAP', 'SPINE', 'DISC_FR', 'TAIL_BAR']
SLOTS = {'Body_MossGreen': 'D7262E', 'Front_Scarlet': '7A0A0F', 'Tyre_Black': '1D1D1E', 'Rim_Steel': '959799'}
CONTRACT = (1.627, 0.750, 0.360)
fails = []


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('  ' + detail if detail else ''))
    if not ok: fails.append(name)


def sha(p): return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def parse(path):
    """-> dict name -> dict(v=[(x,y,z)], tris, mats=set(), vn=[...]) ; vertex indices are global in OBJ, so slice by object"""
    allv, allvn = [], []
    objs = {}; cur = None; mtllib = None; curmtl = None
    for line in Path(path).read_text().splitlines():
        t = line.split()
        if not t: continue
        if t[0] == 'mtllib': mtllib = t[1]
        elif t[0] == 'o': cur = t[1]; objs[cur] = dict(vidx=set(), tris=0, mats=set(), vnidx=set())
        elif t[0] == 'v': allv.append(tuple(float(x) for x in t[1:4]))
        elif t[0] == 'vn': allvn.append(tuple(float(x) for x in t[1:4]))
        elif t[0] == 'usemtl': curmtl = t[1]
        elif t[0] == 'f':
            n = len(t) - 1; objs[cur]['tris'] += n - 2; objs[cur]['mats'].add(curmtl)
            for c in t[1:]:
                a = c.split('/'); objs[cur]['vidx'].add(int(a[0]) - 1)
                if len(a) == 3 and a[2]: objs[cur]['vnidx'].add(int(a[2]) - 1)
    for o in objs.values():
        o['v'] = [allv[i] for i in sorted(o['vidx'])]; o['vn'] = [allvn[i] for i in sorted(o['vnidx'])]
    return objs, mtllib


def car(p): return (p[2], p[0], p[1])                      # OBJ (x=left, y=up, z=forward) -> car-local (x fwd, y left, z up)


def bbox(pts):
    return [min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]


rep = json.loads((CAR / 'geometry_report.json').read_text(encoding='utf-8'))
asm, mtl = parse(CAR / (STEM + '.obj'))
check('assembled OBJ references mtllib ' + STEM + '.mtl', mtl == STEM + '.mtl', str(mtl))
names = list(asm)
check('10 handoff names all present, exact case', all(n in asm for n in PART10), 'missing=' + str([n for n in PART10 if n not in asm]))
glines = [l.split(None, 1)[1].strip() for l in (CAR / (STEM + '.obj')).read_text().splitlines() if l.startswith('g ')]
check("assembled OBJ has a 'g NAME' line for each of the 15 objects (Unity splits children on 'g', not on 'o')", sorted(glines) == sorted(names) and len(glines) == 15, str(len(glines)))
check('no stray object names (only 10 + BODY + 4 WHEEL_*)', sorted(set(names) - set(PART10)) == ['BODY', 'WHEEL_FL', 'WHEEL_FR', 'WHEEL_RL', 'WHEEL_RR'], str(sorted(set(names) - set(PART10))))
allpts = [car(p) for o in asm.values() for p in o['v']]
mn, mx = bbox(allpts); size = [mx[i] - mn[i] for i in range(3)]
for i, ax in enumerate(('length(X)', 'width(Y)', 'height(Z)')):
    check('bbox %s = %.3f  (diff=%.6f)' % (ax, CONTRACT[i], size[i] - CONTRACT[i]), abs(size[i] - CONTRACT[i]) < 5e-7, 'measured=%.6f' % size[i])
tri = sum(o['tris'] for o in asm.values())
check('triangles <= 3000', tri <= 3000, str(tri))
check('wheels touch the ground (min z = 0)', abs(mn[2]) < 5e-7, 'min z=%.6f' % mn[2])
nonwheel = [car(p)[2] for n, o in asm.items() if not n.startswith('WHEEL_') and n != 'DISC_FR' for p in o['v']]
check('no non-wheel part above the wheel top 0.360', max(nonwheel) <= 0.36 + 5e-7, 'max non-wheel z=%.6f' % max(nonwheel))
wb = {n: bbox([car(p) for p in asm[n]['v']]) for n in names if n.startswith('WHEEL_')}
check('wheel diameter = 0.360 and width = 0.150 (all four)', all(abs(b[1][2] - b[0][2] - 0.36) < 5e-7 and abs(b[1][1] - b[0][1] - 0.15) < 5e-7 for b in wb.values()), str({n: [round(b[1][i] - b[0][i], 6) for i in range(3)] for n, b in wb.items()}))
cen = {n: [round((b[0][i] + b[1][i]) / 2, 6) for i in range(3)] for n, b in wb.items()}
check('wheel centres: wheelbase 1.000, track 0.600, centre height 0.180', cen == {'WHEEL_RL': [0.0, 0.3, 0.18], 'WHEEL_RR': [0.0, -0.3, 0.18], 'WHEEL_FL': [1.0, 0.3, 0.18], 'WHEEL_FR': [1.0, -0.3, 0.18]}, str(cen))

# materials
mt = {}
cur = None
for line in (CAR / (STEM + '.mtl')).read_text().splitlines():
    t = line.split()
    if not t: continue
    if t[0] == 'newmtl': cur = t[1]; mt[cur] = {}
    elif t[0] == 'Kd' and cur: mt[cur]['Kd'] = tuple(float(x) for x in t[1:4])
check('MTL has exactly the 4 contract slot names', sorted(mt) == sorted(SLOTS), str(sorted(mt)))
for n, h in SLOTS.items():
    kd = mt.get(n, {}).get('Kd'); want = tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    check('Kd %s = #%s (sRGB hex/255)' % (n, h), kd is not None and all(abs(kd[i] - want[i]) < 5e-7 for i in range(3)), str(kd))
used = {m for o in asm.values() for m in o['mats']}
check('OBJ only uses the 4 slot names', used <= set(SLOTS), str(sorted(used)))
check('no UV / texture / UV2 in any OBJ', all(' vt ' not in ' ' + l for l in (CAR / (STEM + '.obj')).read_text().splitlines()[:0]) and not any(l.startswith('vt ') or l.startswith('map_') for f in (list(CAR.glob(STEM + '*.obj')) + list(CAR.glob(STEM + '*.mtl'))) for l in f.read_text().splitlines()))

# per-part files: local origin = pivot  ->  local bbox + pivot must equal the assembled object bbox
bad = []
rows = []
for n in names:
    pf = CAR / ('%s_%s.obj' % (STEM, n)); po, pm = parse(pf)
    assert list(po) == [n], (n, list(po))
    lp = [car(p) for p in po[n]['v']]; lmn, lmx = bbox(lp)
    piv = rep['parts'][n]['pivot_carlocal']
    wmn, wmx = bbox([car(p) for p in asm[n]['v']])
    d = max(abs(lmn[i] + piv[i] - wmn[i]) for i in range(3)) , max(abs(lmx[i] + piv[i] - wmx[i]) for i in range(3))
    ok = max(d) < 2e-6 and po[n]['tris'] == asm[n]['tris'] and pm == STEM + '.mtl'
    if not ok: bad.append((n, d, po[n]['tris'], asm[n]['tris']))
    rows.append((n, asm[n]['tris'], piv, rep['parts'][n]['closed']))
check('per-part OBJ (origin at pivot) + pivot == assembled object bbox, same triangle count, same mtllib', not bad, str(bad))
for n, t, piv, cl in rows:
    check('  %-13s tris=%-4d pivot(car-local)=%s closed=%s' % (n, t, piv, cl), cl)
check('every pivot is not the world origin', all(any(abs(c) > 1e-9 for c in r[2]) for r in rows if r[0] != 'BODY'))

# smooth-normal twin
sm, smm = parse(CAR / (STEM + '_smoothnormals.obj'))
check('smoothnormals twin: same object names, same triangle counts', list(sm) == list(asm) and all(sm[n]['tris'] == asm[n]['tris'] for n in asm))
check('smoothnormals twin: same vertex positions', all(sorted(sm[n]['v']) == sorted(asm[n]['v']) for n in asm))
fl_vn = sum(len({tuple(round(c, 4) for c in v) for v in o['vn']}) for o in asm.values())
sm_vn = sum(len({tuple(round(c, 4) for c in v) for v in o['vn']}) for o in sm.values())
check('smoothnormals twin differs from flat file (distinct vn: flat=%d, smooth=%d)' % (fl_vn, sm_vn), sm_vn > fl_vn)

print('\nsha256 (first 16):')
for f in sorted(CAR.glob(STEM + '*')) + [CAR / 'geometry_report.json'] + sorted((ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots').glob('T028_*.png')) + [ROOT / 'tools/blender/build_car_v1.py', Path(__file__)]:
    if f.suffix != '.meta': print('  %s  %s' % (sha(f)[:16], f.relative_to(ROOT).as_posix()))
print('\nRESULT:', 'ALL PASS' if not fails else 'FAILED: ' + ', '.join(fails))
sys.exit(1 if fails else 0)
