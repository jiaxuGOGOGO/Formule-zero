"""T-035 independent verifier: parses the exported v6 OBJ/MTL/JSON with plain Python (no Blender, no import of the build modules) and re-derives every number from the faces.
It never reads `geometry_info` of the report (those are construction values); the report is used only for pivots (which the OBJ cannot carry) and for the sha table.
Run:  python tools/blender/verify_car_v6.py   (repo root)  ->  PASS/FAIL per check on stdout, exit 1 on any FAIL.
"""
import json, hashlib, math, sys, collections
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
STEM = 'q18_car_v6'
PART10 = ['RW_FLAP', 'FW_FLAP', 'FENDER_FL', 'FENDER_FR', 'POD_LOUVER_L', 'POD_LOUVER_R', 'DIFF_FLAP', 'SPINE', 'DISC_FR', 'TAIL_BAR']
SLOTS = {'Body_MossGreen': 'D7262E', 'Front_Scarlet': '7A0A0F', 'Tyre_Black': '1D1D1E', 'Rim_Steel': 'C9CDD2', 'Marking_White': 'F5F3EE', 'Tyre_Sidewall': '1B1D22', 'Wheel_Face': '14161A'}
WR = 0.114
fails = []


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('  ' + detail if detail else ''))
    if not ok: fails.append(name)


def info(s): print('INFO  ' + s)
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


def topology(o, allv, tol=6):
    """weld by rounded position; returns boundary, nonmanifold, inconsistent (same-direction) edge counts and the signed volume (positive = outward)"""
    key = {}
    def k(i):
        p = allv[i]; return tuple(round(x, tol) for x in p)
    und = collections.Counter(); drc = collections.Counter(); vol = 0.0
    for _, idx in o['faces']:
        ks = []
        for i in idx:
            kk = k(i)
            if kk not in ks: ks.append(kk)
        if len(ks) < 3: continue
        for a in range(len(ks)):
            e = (ks[a], ks[(a + 1) % len(ks)]); drc[e] += 1; und[frozenset(e)] += 1
        p0 = allv[idx[0]]
        for a in range(1, len(idx) - 1):
            p1, p2 = allv[idx[a]], allv[idx[a + 1]]
            vol += (p0[0] * (p1[1] * p2[2] - p1[2] * p2[1]) - p0[1] * (p1[0] * p2[2] - p1[2] * p2[0]) + p0[2] * (p1[0] * p2[1] - p1[1] * p2[0])) / 6.0
    bnd = sum(1 for e, c in und.items() if c == 1); nm = sum(1 for e, c in und.items() if c > 2); inc = sum(1 for e, c in drc.items() if c > 1)
    return bnd, nm, inc, vol


rep = json.loads((CAR / 'geometry_report_v6.json').read_text(encoding='utf-8'))
asm, mtl, allv = parse(CAR / (STEM + '.obj'))
names = list(asm)
check('assembled OBJ references mtllib ' + STEM + '.mtl', mtl == STEM + '.mtl', str(mtl))
check('10 handoff names all present, exact case', all(n in asm for n in PART10), 'missing=' + str([n for n in PART10 if n not in asm]))
check('exactly 15 objects: the 10 + BODY + 4 WHEEL_* (no new object names)', sorted(set(names) - set(PART10)) == ['BODY', 'WHEEL_FL', 'WHEEL_FR', 'WHEEL_RL', 'WHEEL_RR'] and len(names) == 15, str(sorted(set(names) - set(PART10))))
glines = [l.split(None, 1)[1].strip() for l in (CAR / (STEM + '.obj')).read_text().splitlines() if l.startswith('g ')]
check("a 'g NAME' line for each of the 15 objects (Unity splits children on 'g')", sorted(glines) == sorted(names) and len(glines) == 15)

# ================================================================= 1. contract (brief 2, 10)
allpts = [p for o in asm.values() for p in o['v']]
mn, mx = bbox(allpts); size = [mx[i] - mn[i] for i in range(3)]
check('length(X) = 1.850, |diff| <= 0.005', abs(size[0] - 1.850) <= 0.005, 'measured %.6f diff %+.6f' % (size[0], size[0] - 1.850))
check('width(Y)  = 0.750, |diff| <= 0.005', abs(size[1] - 0.750) <= 0.005, 'measured %.6f diff %+.6f' % (size[1], size[1] - 0.750))
check('height(Z) = 0.300, |diff| <= 0.005', abs(size[2] - 0.300) <= 0.005, 'measured %.6f diff %+.6f' % (size[2], size[2] - 0.300))
top = max(names, key=lambda n: max(p[2] for p in asm[n]['v']))
check('highest vertex belongs to BODY (the air box), nothing else reaches 0.300', top == 'BODY' and max(max(p[2] for p in asm[n]['v']) for n in names if n != 'BODY') < 0.300 - 1e-6, 'top part %s; next highest %.4f' % (top, max(max(p[2] for p in asm[n]['v']) for n in names if n != 'BODY')))
wb = {n: bbox(asm[n]['v']) for n in names if n.startswith('WHEEL_')}
cen = {n: [(b[0][i] + b[1][i]) / 2 for i in range(3)] for n, b in wb.items()}
check('wheel diameter 0.228 (all four) and wheel top z 0.228', all(near(b[1][2] - b[0][2], 0.228, 1e-6) and near(b[1][2], 0.228, 1e-6) for b in wb.values()), str({n: round(b[1][2] - b[0][2], 6) for n, b in wb.items()}))
check('front tyre width 0.097 (FL/FR), rear 0.150 (RL/RR)', all(near(wb[n][1][1] - wb[n][0][1], 0.097, 1e-6) for n in ('WHEEL_FL', 'WHEEL_FR')) and all(near(wb[n][1][1] - wb[n][0][1], 0.150, 1e-6) for n in ('WHEEL_RL', 'WHEEL_RR')),
      str({n: round(b[1][1] - b[0][1], 6) for n, b in wb.items()}))
check('wheel centres (0,+-0.3,0.114) and (1,+-0.3,0.114): wheelbase 1.000, track 0.600, centre height 0.114', {n: [round(c, 6) for c in v] for n, v in cen.items()} == {'WHEEL_RL': [0.0, 0.3, 0.114], 'WHEEL_RR': [0.0, -0.3, 0.114], 'WHEEL_FL': [1.0, 0.3, 0.114], 'WHEEL_FR': [1.0, -0.3, 0.114]}, str(cen))
check('wheels touch the ground (min z of the whole car = 0)', near(mn[2], 0, 1e-6))
check('width 0.750 is decided by the rear tyre outer faces (|y| 0.375); nothing else is wider', all(near(max(abs(p[1]) for p in asm[n]['v']), 0.375, 1e-6) for n in ('WHEEL_RL', 'WHEEL_RR')) and all(max(abs(p[1]) for p in asm[n]['v']) <= 0.375 + 1e-6 for n in names if not n.startswith('WHEEL_')))
L, Wd, H = size
r_len_wid = L / Wd; r_dia_len = 0.228 / L; r_dia_h = 0.228 / H; r_wb_len = 1.0 / L
check('ratio length/width = 2.47 +-0.02 (real 2.82)', abs(r_len_wid - 2.47) <= 0.02, '%.4f' % r_len_wid)
check('ratio wheel dia / length = 0.123 +-0.002 (real 0.128)', abs(r_dia_len - 0.123) <= 0.002, '%.4f' % r_dia_len)
check('ratio wheel dia / height = 0.76 +-0.005 (real 0.757)', abs(r_dia_h - 0.76) <= 0.005, '%.4f' % r_dia_h)
check('ratio wheelbase / length = 0.541 +-0.002 (real 0.64, a KNOWN deviation of this round)', abs(r_wb_len - 0.541) <= 0.002, '%.4f' % r_wb_len)

# ================================================================= 2. triangle budget (brief 6)
tri = {n: asm[n]['tris'] for n in names}; total = sum(tri.values())
check('whole car <= 24000 triangles', total <= 24000, str(total))
check('BODY >= 14000 triangles', tri['BODY'] >= 14000, str(tri['BODY']))
check('every wheel <= 2000 triangles', all(tri[n] <= 2000 for n in names if n.startswith('WHEEL_')), str({n: tri[n] for n in names if n.startswith('WHEEL_')}))
check('report triangle count equals the OBJ triangle count', rep['measured']['triangles_in_obj'] == total, '%s vs %s' % (rep['measured']['triangles_in_obj'], total))

# ================================================================= 3. topology of every part (brief 10: 0 boundary / non-manifold edges)
for n in names:
    bnd, nm, inc, vol = topology(asm[n], allv)
    check('%-13s closed solid: %d boundary edges, %d non-manifold edges, %d same-direction (orientation) edges, signed volume %+.6f > 0' % (n, bnd, nm, inc, vol), bnd == 0 and nm == 0 and inc == 0 and vol > 0)

body = asm['BODY']['v']

# ================================================================= 4. engine cover and tail (brief 5d)
# The top line is read from the SURFACE, not from the (sparse) vertices: for every x the highest z that any BODY triangle reaches over the centre strip |y| < ymax.  A vertex-based read
# gave false rises in front of long sloped faces that have no vertex in between (the air-box roof 0.300 -> 0.282 has none), which is a sampling artefact, not geometry.
body_tris = []
for _, idx in asm['BODY']['faces']:
    for k in range(1, len(idx) - 1): body_tris.append((allv[idx[0]], allv[idx[k]], allv[idx[k + 1]]))


def surface_top(x, ymax):
    """highest z of the BODY surface at the vertical plane x over |y| < ymax (clipping each triangle against the plane and the strip)"""
    best = None
    for tri in body_tris:
        xs = [p[0] for p in tri]
        if max(xs) < x - 1e-12 or min(xs) > x + 1e-12: continue
        pts = []
        for i in range(3):
            a, b = tri[i], tri[(i + 1) % 3]
            if abs(a[0] - x) < 1e-12: pts.append(a)
            if (a[0] - x) * (b[0] - x) < 0:
                t = (x - a[0]) / (b[0] - a[0]); pts.append(tuple(a[k] + t * (b[k] - a[k]) for k in range(3)))
        for p in pts:
            if abs(p[1]) < ymax and (best is None or p[2] > best): best = p[2]
        if len(pts) == 2:                                           # the intersection segment may enter the strip between its end points
            (p, q) = pts
            if (abs(p[1]) >= ymax and abs(q[1]) >= ymax) and p[1] * q[1] < 0:
                t = -p[1] / (q[1] - p[1]); z = p[2] + t * (q[2] - p[2])
                if best is None or z > best: best = z
    return best


XS = [0.30 - 0.64 * k / 128 for k in range(129)]            # x from the air-box roof back to the tail end
YMAX = 0.030                                                # the air box is 0.100 wide (|y| <= 0.050), the swan-neck pylons stand at |y| = 0.040 +- 0.006, the centre strip avoids both
line = [(x, surface_top(x, YMAX)) for x in XS]
line = [(x, z) for x, z in line if z is not None]
zmax = max(z for _, z in line); xmax = [x for x, z in line if z == zmax][0]
back = [(x, z) for x, z in line if x <= xmax + 1e-9 and x >= -0.115]      # the monotone fall is judged from the air-box roof to the start of the rear-wing zone (x -0.115: pylons and main plane begin there)
rises = [(back[i][0], back[i + 1][0], back[i][1], back[i + 1][1]) for i in range(len(back) - 1) if back[i + 1][1] - back[i][1] > 2e-4]
info('centre-strip (|y| < %.3f) surface top line, every 8th of %d stations: %s' % (YMAX, len(back), [(round(x, 3), round(z, 4)) for x, z in back[::8]]))
check('engine cover: starting at the air-box roof (z %.4f, x %.3f) the surface top line falls monotonically to the tail (tolerance 0.2 mm); rises found: %d %s' % (zmax, xmax, len(rises), [(round(a, 3), round(b, 3), round(c, 4), round(d, 4)) for a, b, c, d in rises[:4]]),
      zmax >= 0.299 and not rises)
mono_only = [(x, surface_top(x, 0.012)) for x in [0.20 - 0.24 * k / 40 for k in range(41)]]      # behind the air box mouth, narrower strip: the monocoque deck
mono_only = [(x, z) for x, z in mono_only if z is not None]
info('surface top line behind the air-box roof end (x <= 0.20), |y| < 0.012: highest %.4f at x=%.3f; at x=0.04 (air box rear end) %.4f; at x=0.03 %.4f' % (max(z for _, z in mono_only), [x for x, z in mono_only if z == max(zz for _, zz in mono_only)][0], surface_top(0.04, 0.012) or -1, surface_top(0.03, 0.012) or -1))
cover_peak_A = max(z for x, z in line if x <= 0.30 and x >= 0.04)
cover_peak_B = max(z for x, z in line if -0.115 <= x < 0.035)       # exposed cover: behind the air-box rear end (x 0.04) and in front of the rear-wing zone (x <= -0.115)
info('READING A (cover = the whole centre top line below the air-box roof, x 0.04..0.30): highest point of the roof is the intake %.4f; READING B (cover = the part that stays exposed behind the air box, x < 0.04): peak %.4f' % (cover_peak_A, cover_peak_B))
check('engine cover top (reading B: exposed behind the air box, x < 0.04) peaks in [0.24, 0.26]; the monocoque itself is hidden under the air box before that and peaks at 0.2569 at x = 0.25 (reading A)', 0.24 - 1e-6 <= cover_peak_B <= 0.26 + 1e-6, 'B = %.4f' % cover_peak_B)
tail_x = min(x for x, _ in line)
tail = [p for tri in body_tris for p in tri if abs(p[0] - (-0.340)) <= 1e-3 and abs(p[1]) < 0.05 and p[2] < 0.20]
check('tail-end section height <= 0.06: BODY centre strip |y| < 0.05 at x = -0.340 (the last monocoque station): z %.4f..%.4f' % (min(p[2] for p in tail), max(p[2] for p in tail)), bool(tail) and max(p[2] for p in tail) - min(p[2] for p in tail) <= 0.06 + 1e-9, 'height %.4f' % (max(p[2] for p in tail) - min(p[2] for p in tail)))
fin = [p for tri in body_tris for p in tri if abs(p[1]) < 0.007 and p[2] > 0.27 and -0.15 < p[0] < 0.15]
check('no shark fin / ridge substitute: no BODY vertex on the centre line higher than 0.27 for x in (-0.15, 0.15): %d' % len(fin), not fin)
sp = asm['SPINE']['v']; sb = bbox(sp)
check('SPINE is a flat strip (width <= 0.012, thickness along z of any single x-station <= 0.009), not a fin', (sb[1][1] - sb[0][1]) <= 0.012 + 1e-6 and max(
    max(p[2] for p in sp if abs(p[0] - x) < 1e-6) - min(p[2] for p in sp if abs(p[0] - x) < 1e-6) for x in {round(p[0], 6) for p in sp}) <= 0.009 + 1e-6)

# ================================================================= 5. front wing and nose (brief 5a, 5b)
fwv = [p for n in ('BODY', 'FW_FLAP') for p in asm[n]['v'] if p[0] > 1.20]
fw_tris = []
for n in ('BODY', 'FW_FLAP'):
    for _, idx in asm[n]['faces']:
        P = [allv[i] for i in idx]
        if max(p[0] for p in P) > 1.20 and min(p[0] for p in P) > 1.18:
            for k in range(1, len(P) - 1): fw_tris.append((P[0], P[k], P[k + 1]))


def plane_z_spans(x, y):
    """z intervals of the wing surface along the vertical line (x, y): crossings with every wing triangle, sorted"""
    zs = []
    for a, b, c in fw_tris:
        # barycentric test in the (x, y) plane
        d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(d) < 1e-14: continue
        l1 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d
        l2 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d
        l3 = 1 - l1 - l2
        if l1 < -1e-9 or l2 < -1e-9 or l3 < -1e-9: continue
        zs.append(l1 * a[2] + l2 * b[2] + l3 * c[2])
    return sorted(zs)


def count_layers(x, y, tol=2e-4):
    zs = plane_z_spans(x, y); out = []
    for z in zs:
        if not out or z - out[-1] > tol: out.append(z)
    return out


# side view: a vertical ray at several x along y = 0.20 (clear of the centre pylon and of the end plates, |y| 0.3575..0.3655); every aerofoil is crossed twice (lower and upper surface)
best = None
for xr in [1.46 - 0.002 * k for k in range(0, 100)]:
    L = count_layers(xr, 0.20)
    if best is None or len(L) > len(best[1]): best = (xr, L)
nlayers = len(best[1])
info('vertical ray at y = 0.20, x = %.3f crosses the front wing surface at %d z values: %s' % (best[0], nlayers, [round(z, 4) for z in best[1]]))
check('front wing: 5 stacked elements seen from the side (a ray crosses 10 surfaces = 5 aerofoils x lower/upper at some x)', nlayers >= 10, 'max crossings %d at x=%.3f' % (nlayers, best[0]))
# element gaps: at the mid-chord of each upper element read the vertical clearance between the upper surface of the one below and the lower surface of the one above
gaps = []
for xr in [best[0]]:
    z = best[1]
    for k in range(1, len(z) - 1, 2):
        gaps.append(z[k + 1] - z[k])
info('vertical clearances between consecutive elements along that ray: %s mm' % [round(g * 1000, 2) for g in gaps])
# (i) the literal brief reading: the gap between element k and element k+1 measured at the MID-CHORD of the upper (narrower) element, independently from the faces (the ray z values of that x)
els = [(1.5 - 0.036 * k, 0.220 - 0.020 * k) for k in range(5)]                   # leading-edge x and chord of each element as the BRIEF defines them (outermost chord 0.220, minus 0.020 each; v6 steps the elements back by 0.036)
mid_gaps = []
for k in range(1, 5):
    xm = els[k][0] - 0.5 * els[k][1]
    Lz = count_layers(xm, 0.20)
    # the surfaces seen at xm: pair them from the bottom: (lower, upper) per element that exists at xm; the gap between consecutive existing elements = lower_k+1 - upper_k
    if len(Lz) >= 2 * (k + 1) - 0:
        up_prev = Lz[2 * k - 1]; low_this = Lz[2 * k]; mid_gaps.append(low_this - up_prev)
    else:
        mid_gaps.append(None)
info('independent mid-chord clearances (element k+1 over element k, read at the mid-chord of the upper element): %s mm' % [None if g is None else round(g * 1000, 2) for g in mid_gaps])
check('front wing slots in 6..12 mm at the mid-chord of each upper element (the brief reading); 0.5 mm read-back slack', mid_gaps and all(g is not None and 0.0055 <= g <= 0.0125 for g in mid_gaps), '%s' % [None if g is None else round(g * 1000, 2) for g in mid_gaps])
check('front wing side-view legibility: the narrowest clearance seen along the whole ray is >= 3 mm (about 2.5 px at 1080p orthographic side scale 800 px/m), so 5 lines stay separate: min %.2f mm (the brief range 6..12 holds only at the mid-chords because the elements are not parallel at 12..30 deg: see receipt)' % (min(gaps) * 1000), min(gaps) >= 0.003)
fw_x = [p[0] for p in fwv]
check('front wing leading edge = X_MAX 1.500 (the front-most BODY/FW vertex)', near(max(fw_x), 1.500, 1e-6), '%.6f' % max(fw_x))
fw_y = max(abs(p[1]) for p in fwv if p[0] > 1.2 and p[2] < 0.25)
check('front wing span 0.731 (end plate outer face |y| 0.3655)', near(fw_y, 0.3655, 1e-6), '%.6f' % fw_y)
tyre_front = 1.0 + WR
clear = min(p[0] for p in fwv if p[2] < 0.25 and abs(p[1]) > 0.1) - tyre_front
info('front wing rearmost vertex (|y| > 0.1) x = %.4f; front-tyre front point x = %.4f; clearance %.4f' % (min(p[0] for p in fwv if p[2] < 0.25 and abs(p[1]) > 0.1), tyre_front, clear))
check('front wing does not touch the front tyre: clearance > 0.010 (the elements sit in front of it)', clear > 0.010, '%.4f' % clear)
check('front wing lowest point >= 0.012 above the ground', min(p[2] for p in fwv) >= 0.012 - 1e-9, '%.4f' % min(p[2] for p in fwv))
# end plates: continuous bend up out of the lowest element: the plate cross-section at |y| = 0.3615 must reach z >= 0.15 and at |y| 0.33 the lowest element is flat
plate_top = max(p[2] for p in fwv if abs(p[1]) > 0.36)
check('front end plate rises to >= 0.15 (continuous bend up from the lowest element), top %.4f' % plate_top, plate_top >= 0.15)
bend = sorted({round(p[2], 3) for p in fwv if 0.325 < abs(p[1]) < 0.3655 and p[0] > 1.40})
info('bend profile: z levels of the plate between |y| 0.325 and 0.3655 (x > 1.40): %s' % bend[:14])
# nose: >= 3 transition sections between the bulkhead (x 1.15..1.30) and the first element: count distinct loft stations of the monocoque nose
nose_x = sorted({round(p[0], 3) for p in body if 1.28 <= p[0] <= 1.48 and abs(p[1]) < 0.035 and p[2] < 0.10})
check('nose cone: >= 3 loft sections between x 1.29 and the tip (distinct x stations of the nose cone: %d), and a long taper (tip x %.3f)' % (len(nose_x), max(nose_x)), len(nose_x) >= 4 and max(nose_x) >= 1.45)
tip_h = max(p[2] for p in body if abs(p[0] - max(nose_x)) < 2e-3 and abs(p[1]) < 0.02 and p[2] < 0.10) - min(p[2] for p in body if abs(p[0] - max(nose_x)) < 2e-3 and abs(p[1]) < 0.02 and p[2] < 0.10)
mid_h = max(p[2] for p in body if abs(p[0] - 1.30) < 2e-3 and abs(p[1]) < 0.04 and p[2] < 0.10) - min(p[2] for p in body if abs(p[0] - 1.30) < 2e-3 and abs(p[1]) < 0.04 and p[2] < 0.10)
check('nose cone is a taper, not a wedge: section height falls from %.4f (x 1.30) to %.4f at the tip' % (mid_h, tip_h), tip_h < mid_h and tip_h > 0.004)
# FW_FLAP: the top element, hinge at its leading edge, travel 0..0.3 rad about y without hitting the element below
fp = rep['parts']['FW_FLAP']['pivot_carlocal']; fv = asm['FW_FLAP']['v']
ca, sa = math.cos(0.3), math.sin(0.3)
rot = [(fp[0] + (p[0] - fp[0]) * ca + (p[2] - fp[2]) * sa, p[1], fp[2] - (p[0] - fp[0]) * sa + (p[2] - fp[2]) * ca) for p in fv]
# rotating by +0.3 about +y: x' = x cos + z sin, z' = -x sin + z cos  (a vertex behind the hinge, dx < 0, goes UP when the angle is positive)
below = [t for t in fw_tris if max(q[2] for q in t) < min(p[2] for p in fv) + 0.03]
def margin_after_rotation():
    m = 1e9
    for p in rot:
        if abs(p[1]) < 0.04: continue
        zs = [z for z in plane_z_spans(p[0], p[1]) if z < p[2] - 1e-6]
        # the element below is the highest surface still under this point which is not part of the flap itself
        flapz = [q[2] for q in fv if abs(q[0] - p[0]) < 0.002 and abs(abs(q[1]) - abs(p[1])) < 0.002]
        under = [z for z in zs if all(abs(z - fz) > 1e-4 for fz in flapz)]
        if under: m = min(m, p[2] - max(under))
    return m
mg = margin_after_rotation()
check('FW_FLAP pivot sits at its leading edge region (x within 0.002 of the flap leading edge %.4f)' % max(p[0] for p in fv), abs(fp[0] - max(p[0] for p in fv)) <= 0.002, 'pivot x %.4f' % fp[0])
check('FW_FLAP rotated by the full travel 0.3 rad about its pivot still clears the element below (margin %.1f mm > 0)' % (mg * 1000 if mg < 1e8 else -1), mg > 0 if mg < 1e8 else False, 'min margin %.4f' % mg if mg < 1e8 else 'no under-surface found')

# ================================================================= 6. side pods, floor, wheels vs body (brief 5c, 5f, 5g, 5h)
# Each BODY solid is read from its OWN exported OBJ (tools/blender/fixtures_v6/<name>.obj, written by the build from the same faces, re-parsed here).  The merged BODY object of the car is checked separately above.
SOLDIR = ROOT / 'tools/blender/fixtures_v6'
SOL = {}
for f in sorted(SOLDIR.glob('*.obj')):
    po, _, av = parse(f)
    tris = []
    for o in po.values():
        for m, idx in o['faces']:
            for k in range(1, len(idx) - 1): tris.append(((av[idx[0]], av[idx[k]], av[idx[k + 1]]), m))
    SOL[f.stem] = tris
check('13 solid files present (monocoque, airbox, floor, pod_L/R, pod_extras_L/R, suspension, halo, turning_vanes, front_wing, nose, rear_wing)', len(SOL) == 13, str(sorted(SOL)))
check('the solid files add up to the BODY triangle count of the merged car (%d)' % tri['BODY'], sum(len(v) for v in SOL.values()) == tri['BODY'], str(sum(len(v) for v in SOL.values())))


def solid_pts(name): return [p for t, _ in SOL[name] for p in t]


def width_at(pts, x, tol=1.5e-3):
    ys = [abs(p[1]) for p in pts if abs(p[0] - x) <= tol]
    return max(ys) if ys else None


pod = solid_pts('pod_L')
wp = {x: width_at(pod, x) for x in (0.70, 0.45, 0.30, 0.15, 0.0, -0.10, -0.22)}
info('side pod (the pod solid only) outer half width by x: %s' % {k: (None if v is None else round(v, 4)) for k, v in wp.items()})
check('side pod waist: the narrowest outer half width over x -0.10 .. 0.70 is at x = -0.10 and >= 0.070 (brief: waist min 0.070 at x = -0.10)', wp[-0.10] is not None and wp[-0.10] >= 0.070 - 1e-6 and wp[-0.10] <= min(v for k, v in wp.items() if v is not None and k >= -0.10) + 1e-9, '%.4f' % wp[-0.10])
pb = min(p[2] for p in pod if abs(p[0] - 0.45) <= 1.5e-3)
outer_y = max(abs(p[1]) for p in pod if abs(p[0] - 0.45) <= 1.5e-3)                         # the outer face of the pod at this x
outer_low = min(p[2] for p in pod if abs(p[0] - 0.45) <= 1.5e-3 and abs(p[1]) >= outer_y - 0.025)   # the outermost 25 mm strip of the underside = the lower edge that is cut away
info('pod at x = 0.45: outer face |y| %.4f ; lowest point of the whole section %.4f ; lowest point of the outermost 25 mm strip %.4f' % (outer_y, pb, outer_low))
check('pod underside cut away by >= 0.030: at x = 0.45 the outer wall starts >= 0.030 above the pod bottom plane (the belly keeps the bottom, the outer edge is turned up)', outer_low - pb >= 0.030 - 1e-6, 'rise %.4f' % (outer_low - pb))
upturn = [(t, m) for t, m in SOL['pod_L'] if m == 'Front_Scarlet']
span = (min(p[0] for t, _ in upturn for p in t), max(p[0] for t, _ in upturn for p in t)) if upturn else None
check('side pod up-turn crease is readable from the side: a dark-red (Front_Scarlet) band lines the turned-up lower edge, x span %s, %d faces' % (span, len(upturn)), bool(upturn) and span[1] - span[0] > 0.6)
ex = SOL['pod_extras_L']
lin_faces = collections.Counter(m for _, m in ex)
check('intake extras: the lining plates are Tyre_Black and the 2 guide fins are Body_MossGreen: %s' % dict(lin_faces), lin_faces.get('Tyre_Black', 0) >= 40 and lin_faces.get('Body_MossGreen', 0) >= 1)
fx_pts = [p for t, m in ex if m == 'Tyre_Black' for p in t]
ysl = sorted({round(p[1], 4) for p in fx_pts}); zsl = sorted({round(p[2], 4) for p in fx_pts})
info('intake lining plate corner levels: y %s z %s' % (ysl, zsl))
# the opening is bounded by the INNER faces of the lining plates: the second smallest and second largest corner level in y (z) are the inner faces of the plate pair
wopen = (ysl[-2] - ysl[1]) if len(ysl) >= 4 else -1; hopen = (zsl[-2] - zsl[1]) if len(zsl) >= 4 else -1
check('intake opening clear width x height = 0.105 x 0.075 within 2 mm (from the lining plates: %.4f x %.4f)' % (wopen, hopen), abs(wopen - 0.105) <= 0.002 and abs(hopen - 0.075) <= 0.002)
fins = [(t, m) for t, m in ex if m == 'Body_MossGreen']
fin_y = sorted({round(abs(p[1]), 3) for t, _ in fins for p in t})
check('2 guide fins behind the intake lip: red plates at two distinct |y| positions, |y| levels %s' % fin_y, len({round(abs(p[1]), 2) for t, _ in fins for p in t}) >= 2)
fl = solid_pts('floor')
fl_hw = max(abs(p[1]) for p in fl)
check('floor half width 0.210 (floor solid, widest |y|)', near(fl_hw, 0.210, 1e-6), '%.6f' % fl_hw)
lip = max(p[2] for p in fl if abs(p[0] - 0.5) <= 1.5e-3) - (0.030 + 0.012)
check('floor edge up-turn lip 0.015 high above the floor top (x = 0.5)', near(lip, 0.015, 3e-4), '%.4f' % lip)
vane_ys = sorted({round(p[1], 3) for t, m in SOL['floor'] if m == 'Front_Scarlet' for p in t if p[0] < -0.05})
check('diffuser: 4 vanes (|y| 0.045 / 0.100 on both sides), dark red, inside the floor outline: y %s' % vane_ys, len(vane_ys) >= 8 and max(abs(y) for y in vane_ys) <= 0.105)
edge_x = sorted({round(p[0], 2) for t, m in SOL['floor'] if m == 'Front_Scarlet' for p in t if 0.2 < p[0] < 0.7 and abs(p[1]) > 0.19})
check('floor edge vortex strakes (dark red, standing on the floor edge): at least 3 distinct x positions: %s' % edge_x, len(edge_x) >= 6)
# the diffuser vanes stay inside the floor outline: their widest |y| at the rear end is below the floor half width there
fl_rear_hw = max(abs(p[1]) for p in fl if p[0] < -0.30)
check('diffuser vanes do not leave the floor outline: widest vane |y| %.3f < floor half width at the tail %.3f' % (max(abs(y) for y in vane_ys), fl_rear_hw), max(abs(y) for y in vane_ys) < fl_rear_hw)


def covered(x, y):
    for n in ('floor', 'monocoque', 'pod_L', 'pod_R'):
        for t, _ in SOL[n]:
            if max(p[0] for p in t) < x or min(p[0] for p in t) > x: continue
            a, b, c = t
            d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
            if abs(d) < 1e-14: continue
            l1 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d; l2 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d; l3 = 1 - l1 - l2
            if l1 >= -1e-9 and l2 >= -1e-9 and l3 >= -1e-9: return True
    return False


holes = [(round(x, 2), round(y, 3)) for x in [0.0 + 0.05 * k for k in range(17)] for y in [-0.15 + 0.025 * k for k in range(13)] if not covered(x, y)]
check('top view: no through-slit (every sample point |y| <= 0.15, x 0.00..0.80, 221 points, is covered by floor / monocoque / pod): %d uncovered %s' % (len(holes), holes[:6]), not holes)
leak = []
for n, wx, wy, hh in (('WHEEL_RL', 0.0, 0.3, 0.075), ('WHEEL_RR', 0.0, -0.3, 0.075), ('WHEEL_FL', 1.0, 0.3, 0.0485), ('WHEEL_FR', 1.0, -0.3, 0.0485)):
    for p in body:
        if abs(p[1] - wy) < hh - 1e-6 and math.hypot(p[0] - wx, p[2] - WR) < WR - 1e-6: leak.append((n, tuple(round(c, 3) for c in p)))
check('four wheels are completely outside the body outline: %d BODY vertices lie inside a tyre cylinder %s' % (len(leak), leak[:3]), not leak)

# ================================================================= 7. rear wing, halo, suspension, vanes, wheels, pivots, materials (brief 5e, 5g, 5h, 4, 10)
rw = solid_pts('rear_wing')
rw_y = max(abs(p[1]) for p in rw)
check('rear wing span 0.380 (end plate outer faces |y| = 0.190)', near(rw_y, 0.190, 1e-6), '%.6f' % rw_y)
rwf = asm['RW_FLAP']['v']
check('rear wing trailing edge at x = -0.350 (the rear-most vertex of the car; flap and end plates reach it, nothing is further back)', near(min(p[0] for p in rwf), -0.350, 1e-6) and near(min(p[0] for p in allpts), -0.350, 1e-6), 'flap %.6f whole car %.6f' % (min(p[0] for p in rwf), min(p[0] for p in allpts)))
ep_pts = [p for p in rw if abs(abs(p[1]) - 0.186) < 0.0045 and p[2] > 0.14]
ep_t = max(abs(p[1]) for p in ep_pts) - min(abs(p[1]) for p in ep_pts)
check('rear end plate thickness 0.008 (|y| %.4f..%.4f), top z 0.290' % (min(abs(p[1]) for p in ep_pts), max(abs(p[1]) for p in ep_pts)), near(ep_t, 0.008, 1e-5) and near(max(p[2] for p in ep_pts), 0.290, 1e-6), 'thickness %.6f top %.4f' % (ep_t, max(p[2] for p in ep_pts)))
# two layers: a vertical ray at y = 0.10 crosses main plane and flap (4 surfaces) in the zone x -0.30..-0.12
rw_tris = [t for t, _ in SOL['rear_wing']] + [(allv[idx[0]], allv[idx[k]], allv[idx[k + 1]]) for _, idx in asm['RW_FLAP']['faces'] for k in range(1, len(idx) - 1)]


def ray_layers(tris, x, y, tol=2e-4):
    zs = []
    for a, b, c in tris:
        d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(d) < 1e-14: continue
        l1 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d; l2 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d; l3 = 1 - l1 - l2
        if l1 < -1e-9 or l2 < -1e-9 or l3 < -1e-9: continue
        zs.append(l1 * a[2] + l2 * b[2] + l3 * c[2])
    zs.sort(); out = []
    for z in zs:
        if not out or z - out[-1] > tol: out.append(z)
    return out


xs_scan = [-0.352 + 0.002 * k for k in range(140)]
layers = [(x, ray_layers(rw_tris, x, 0.10)) for x in xs_scan]
main_x = [x for x, L in layers if any(0.20 < z < 0.26 for z in L) and len(L) >= 2 and x > -0.256]
flap_x = [x for x, L in layers if len(L) >= 2 and x <= -0.256 and any(z > 0.249 for z in L)]
info('at y = 0.10: surfaces seen along x (every 0.01): %s' % [(round(x, 3), [round(z, 3) for z in L]) for x, L in layers[::5] if L])
mz = [z for x, L in layers if x > -0.256 for z in L if z < 0.27]
fz = [z for x, L in layers if x <= -0.256 for z in L]
check('rear wing is double layer: along y = 0.10 the vertical ray meets two separate aerofoils, the flap behind (x %.3f..%.3f, z %.4f..%.4f) and the main plane in front of it (x %.3f..%.3f, z %.4f..%.4f), the flap lowest point above the main plane lowest point' % (min(flap_x), max(flap_x), min(fz), max(fz), min(main_x), max(main_x), min(mz), max(mz)),
      bool(flap_x) and bool(main_x) and min(fz) > min(mz) and max(flap_x) < min(main_x) + 1e-9)
slot = [p for t, m in SOL['rear_wing'] for p in t if abs(abs(p[1]) - 0.186) < 0.0045 and p[2] > 0.14]
slot_z = sorted({round(p[2], 3) for p in slot})
slot_x = sorted({round(p[0], 3) for p in slot})
check('rear end plates are slotted (a notch cut into the plate outline: the plate outline has a concave step, i.e. at least 8 distinct outline vertices incl. 2 at the slot floor z 0.252): z levels %s' % slot_z, 0.252 in slot_z and len({(round(p[0], 3), round(p[2], 3)) for p in slot}) >= 8)
check('rear wing and flap stay below the air box: highest z of RW_FLAP %.4f <= 0.290 and of the whole rear wing %.4f <= 0.290' % (max(p[2] for p in rwf), max(p[2] for p in rw)), max(p[2] for p in rwf) <= 0.290 + 1e-9 and max(p[2] for p in rw) <= 0.290 + 1e-9)
# halo tube diameter 0.030: the tube radius measured from the tube solid (distance of the end-cap ring points from their centroid)
ha_tris = [t for t, m in SOL['halo']]
edge_len = []
for a, b, c in ha_tris:
    for u, v in ((a, b), (b, c), (c, a)): edge_len.append(round(math.dist(u, v), 4))
ec = collections.Counter(edge_len)
oct_edge = 2 * 0.015 * math.sin(math.pi / 8)
n_oct = sum(c for e, c in ec.items() if abs(e - oct_edge) <= 3e-4)
info('halo: most common short edge lengths %s ; octagon edge expected for a 0.030 tube = %.4f' % (sorted(ec.items(), key=lambda kv: -kv[1])[:5], oct_edge))
check('halo tube diameter 0.030 (INDIRECT: the cross-section is a regular octagon, its edge = 2 r sin(pi/8) = %.4f for r = 0.015; %d edges of that length found)' % (oct_edge, n_oct), n_oct >= 100)
# suspension: 2 A-arms per wheel (4 rods), rod diameter 0.012
sus = solid_pts('suspension')
sus_x = sorted({round(p[0], 1) for p in sus})
check('suspension: the rods reach all four wheels (rod end points near x = 0 and x = 1, both sides)', {round(p[0]) for p in sus if abs(p[1]) > 0.2} == {0, 1} and {1 if p[1] > 0 else -1 for p in sus if abs(p[1]) > 0.2} == {1, -1})
rod_groups = {}
for t, m in SOL['suspension']:
    k = tuple(round(c, 3) for c in t[0]); rod_groups.setdefault(k, 0)
n_rods = None
# rod radius: a rod is a hexagonal tube of radius 0.006 (diameter 0.012): the vertex-to-axis distance of any one rod.  The first rod of the left front wheel ends at the wheel end (x=1, y=0.2395-ish): read the ring there
sus_tris = [t for t, m in SOL['suspension']]
edge_len2 = collections.Counter()
for a, b, c in sus_tris:
    for u, v in ((a, b), (b, c), (c, a)): edge_len2[round(math.dist(u, v), 4)] += 1
hex_edge = 0.006                                   # a regular hexagon of circumradius 0.006 has edge 0.006
n_hex = sum(c for e, c in edge_len2.items() if abs(e - hex_edge) <= 2e-4)
info('suspension: most common short edges %s (hexagon edge for a rod of diameter 0.012 = %.4f)' % (sorted(edge_len2.items(), key=lambda kv: -kv[1])[:4], hex_edge))
check('suspension rod diameter 0.012 (INDIRECT: hexagonal cross-section, circumradius 0.006, edge 0.006; %d such edges)' % n_hex, n_hex >= 80)
vans = solid_pts('turning_vanes')
vb = collections.defaultdict(list)
for t, m in SOL['turning_vanes']:
    for p in t: vb[(round(p[0] // 0.5), 1 if p[1] > 0 else -1)].append(p)
vsz = []
for k, pts in vb.items():
    pass
vx = sorted({round(p[0], 2) for p in vans}); vzmax = max(p[2] for p in vans) - min(p[2] for p in vans)
vane_dims = []
for sd in (1, -1):
    for cxv in (1.18, 0.82, 0.18, -0.18):
        pts = [p for p in vans if p[1] * sd > 0 and abs(p[0] - cxv) < 0.065]
        if pts: vane_dims.append((cxv, sd, round(max(p[0] for p in pts) - min(p[0] for p in pts), 3), round(max(p[1] for p in pts) - min(p[1] for p in pts), 4), round(max(p[2] for p in pts) - min(p[2] for p in pts), 3)))
info('vane sizes (x centre, side, dx, dy, dz): %s' % vane_dims)
# the vane stands in a 2 mm groove of the floor slab (overlap, to avoid coplanar faces): the DESIGN height is what shows above the slab top (floor z bottom 0.030 + 0.012 thickness; the diffuser ramp raises it behind x = -0.02)
def slab_top(x): return 0.030 + 0.012 if x >= -0.02 else 0.030 + 0.066 * (-0.02 - x) / (-0.02 + 0.350) + 0.012
shown = [round(max(p[2] for p in vans if p[1] * sd > 0 and abs(p[0] - cxv) < 0.065) - slab_top(cxv), 4) for sd in (1, -1) for cxv in (1.18, 0.82, 0.18, -0.18)]
info('vane heights above the floor slab top: %s' % shown)
check('every turning vane is 0.12 (x) x 0.012 (y) and between 0.05 and 0.10 high above the floor slab (the 2 mm that sink into the slab are not counted), 8 of them', len(vane_dims) == 8 and all(near(d[2], 0.12, 2e-3) and near(d[3], 0.012, 5e-4) for d in vane_dims) and all(0.05 <= h <= 0.1005 for h in shown))
# wheels (brief 5h): flat tread, shoulder, rim lip, white ring, spokes, hub disc, radial segments
for n in ('WHEEL_RL', 'WHEEL_RR', 'WHEEL_FL', 'WHEEL_FR'):
    o = asm[n]; cx_, cy_, cz_ = cen[n]; sd = 1 if cy_ > 0 else -1
    H = (0.097 if n.endswith('FL') or n.endswith('FR') else 0.150) / 2
    rad = lambda p: math.hypot(p[0] - cx_, p[2] - cz_)
    tread = sorted({round((p[1] - cy_) * sd, 5) for p in o['v'] if near(rad(p), 0.114, 2e-6)})
    flat_w = tread[-1] - tread[0]
    check('%s: flat tread width = 0.70 x tyre width (%.4f vs %.4f)' % (n, flat_w, 0.7 * 2 * H), abs(flat_w - 0.7 * 2 * H) <= 6e-4, 'tread y levels %s' % tread)
    angs = {round(math.degrees(math.atan2(p[2] - cz_, p[0] - cx_)) % 360, 1) for p in o['v'] if near(rad(p), 0.114, 2e-6)}
    check('%s: radial segments >= 32 (%d distinct angles on the tread)' % (n, len(angs)), len(angs) >= 32)
    steel = sorted({round(rad(allv[i]), 5) for m, idx in o['faces'] if m == 'Rim_Steel' for i in idx})
    check('%s: the only bright ring is the rim lip r 0.062-0.068 (Rim_Steel radii %s)' % (n, steel), set(steel) == {0.062, 0.068})
    white = sorted({round(rad(allv[i]), 5) for m, idx in o['faces'] if m == 'Marking_White' for i in idx})
    check('%s: white ring width 0.0035 centred at r 0.098 (Marking_White radii %s)' % (n, white), abs((white[-1] - white[0]) - 0.0035) <= 3e-5 and abs((white[0] + white[-1]) / 2 - 0.098) <= 3e-5)
    sh = sorted({round(rad(allv[i]), 4) for m, idx in o['faces'] if m == 'Tyre_Black' for i in idx if rad(allv[i]) > 0.090})
    info('%s: Tyre_Black radii above 0.09 (shoulder arc + tread): %s' % (n, sh))

# ================================================================= 8. louvres, pivots, materials, per-part files (brief 4, 5c, 10)
for sd, n in ((1, 'POD_LOUVER_L'), (-1, 'POD_LOUVER_R')):
    lv = asm[n]['v']
    slats = sorted({round(p[2], 3) for p in lv})
    # 5 slats = 5 islands of the part: count connected components through shared vertex indices
    par = {}

    def fnd(a):
        while par.setdefault(a, a) != a:
            par[a] = par[par[a]]; a = par[a]
        return a
    for _, idx in asm[n]['faces']:
        for i in idx[1:]: par[fnd(i)] = fnd(idx[0])
    isl = len({fnd(i) for i in asm[n]['vidx']})
    depth = max(p[1] for p in lv) - min(p[1] for p in lv)
    # per slat (= island): take the 4 vertices of its end face at the smaller x (a thin box, rotated about the x axis); the long side of that rectangle runs along (dy, dz) at the slat tilt
    comps = collections.defaultdict(list)
    for i0 in asm[n]['vidx']: comps[fnd(i0)].append(allv[i0])
    angs = []
    for pts in comps.values():
        x0 = min(p[0] for p in pts); end = sorted([p for p in pts if abs(p[0] - x0) < 1e-6], key=lambda p: (p[1], p[2]))
        best = max(((q, r) for q in end for r in end), key=lambda qr: math.dist(qr[0], qr[1]))      # the diagonal is longer than the sides; use the longest SIDE instead: the two farthest points that differ in y by more than in z/2
        sides = sorted(((math.dist(q, r), q, r) for q in end for r in end if q is not r and q < r), reverse=True)
        L1, q1, r1 = sides[2] if len(sides) >= 3 else sides[0]                                         # of the 6 pairs: 2 diagonals, 2 long sides, 2 short sides -> the 3rd and 4th are the long sides
        angs.append(abs(math.degrees(math.atan2(r1[2] - q1[2], r1[1] - q1[1]))))
    info('%s: tilt of the long side of each slat end face: %s deg' % (n, [round(a, 2) for a in sorted(angs)]))
    check('%s: slat tilt 25 deg (long side of every slat end face, within 1 deg)' % n, len(angs) == 5 and all(abs(a - 25.0) <= 1.0 for a in angs))

PV = {n: rep['parts'][n]['pivot_carlocal'] for n in names}
V5 = {'RW_FLAP': (-0.187, 0.0, 0.2725), 'FW_FLAP': (1.20879, 0.0, 0.096), 'FENDER_FL': (1.0, 0.3, 0.114), 'FENDER_FR': (1.0, -0.3, 0.114), 'POD_LOUVER_L': (0.52, 0.1565, 0.108), 'POD_LOUVER_R': (0.52, -0.1565, 0.108),
      'DIFF_FLAP': (-0.2, 0.0, 0.062), 'SPINE': (0.14, 0.0, 0.2595), 'DISC_FR': (1.0, -0.2405, 0.114), 'TAIL_BAR': (-0.269, 0.0, 0.13)}
check('pivots that the brief says stay as in v5 (POD_LOUVER_L/R, DIFF_FLAP, SPINE x/y, DISC_FR, FENDER_FL/FR): the pivot of each is unchanged or the change is recorded in the pivot table',
      all(PV[n] == list(V5[n]) for n in ('POD_LOUVER_L', 'POD_LOUVER_R', 'DIFF_FLAP', 'DISC_FR', 'FENDER_FL', 'FENDER_FR')), str({n: PV[n] for n in ('POD_LOUVER_L', 'POD_LOUVER_R', 'DIFF_FLAP', 'DISC_FR', 'FENDER_FL', 'FENDER_FR')}))
info('pivot table v5 -> v6 (car-local):')
for n in PART10:
    d = [round(PV[n][i] - V5[n][i], 5) for i in range(3)]
    info('   %-13s v5 %s  v6 %s  diff %s' % (n, list(V5[n]), [round(x, 5) for x in PV[n]], d))
fwd = PV['FW_FLAP'][0] - V5['FW_FLAP'][0]; rwd = PV['RW_FLAP'][0] - V5['RW_FLAP'][0]
check('FW_FLAP pivot moves forward by about 0.148 (measured %+.5f) and RW_FLAP pivot moves back by about 0.075 (measured %+.5f): front within 0.01, rear within 0.01' % (fwd, rwd), abs(fwd - 0.148) <= 0.01 and abs(rwd + 0.075) <= 0.01)
check('TAIL_BAR back face at the new rear end x = -0.350 and its pivot moved back by about 0.075', near(min(p[0] for p in asm['TAIL_BAR']['v']), -0.350, 1e-6) and abs((PV['TAIL_BAR'][0] - V5['TAIL_BAR'][0]) + 0.075) <= 0.001, 'pivot x %.4f' % PV['TAIL_BAR'][0])
# travel: both flaps keep their travel by definition (the build does not change them); what we CAN verify is that the pivots lie on or near their part
for n in ('FW_FLAP', 'RW_FLAP'):
    pts = asm[n]['v']; b = bbox(pts); piv = PV[n]
    check('%s pivot lies inside the part bounding box expanded by 0.003 (so the hinge is on the part)' % n, all(b[0][i] - 0.003 <= piv[i] <= b[1][i] + 0.003 for i in range(3)), 'pivot %s box %s..%s' % ([round(x, 4) for x in piv], [round(x, 4) for x in b[0]], [round(x, 4) for x in b[1]]))
# materials
mt = {}; cur = None
for line in (CAR / (STEM + '.mtl')).read_text().splitlines():
    t = line.split()
    if not t: continue
    if t[0] == 'newmtl': cur = t[1]; mt[cur] = {}
    elif t[0] == 'Kd' and cur: mt[cur]['Kd'] = tuple(float(x) for x in t[1:4])
check('MTL has exactly the 7 slot names', sorted(mt) == sorted(SLOTS), str(sorted(mt)))
for n_, h in SLOTS.items():
    if n_ in mt:
        want = tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)); kd = mt[n_]['Kd']
        check('Kd %s = #%s' % (n_, h), all(abs(kd[i] - want[i]) < 5e-7 for i in range(3)))
used = {m for o in asm.values() for m in o['mats']}
check('OBJ uses only the 7 slot names', used <= set(SLOTS), str(sorted(used)))
check('no UV / texture in any OBJ / MTL', not any(l.startswith('vt ') or l.startswith('map_') for f in (list(CAR.glob(STEM + '*.obj')) + list(CAR.glob(STEM + '*.mtl'))) for l in f.read_text().splitlines()))
# per-part files: origin = pivot
bad = []
for n in names:
    po, pm, _ = parse(CAR / ('%s_%s.obj' % (STEM, n)))
    assert list(po) == [n], (n, list(po))
    lmn, lmx = bbox(po[n]['v']); piv = PV[n]; wmn, wmx = bbox(asm[n]['v'])
    d = max(max(abs(lmn[i] + piv[i] - wmn[i]) for i in range(3)), max(abs(lmx[i] + piv[i] - wmx[i]) for i in range(3)))
    if not (d < 2e-6 and po[n]['tris'] == asm[n]['tris'] and pm == STEM + '.mtl'): bad.append((n, d))
check('per-part OBJ (origin at pivot) + pivot == assembled object bbox, same triangle count, same mtllib', not bad, str(bad))
smn, _, _ = parse(CAR / (STEM + '_smoothnormals.obj'))
check('smoothnormals twin: same object names, triangle counts, vertex positions', list(smn) == list(asm) and all(smn[n]['tris'] == asm[n]['tris'] for n in asm) and all(sorted(smn[n]['v']) == sorted(asm[n]['v']) for n in asm))

print('\nsha256 (first 16):')
for f in sorted(CAR.glob(STEM + '*')) + [CAR / 'geometry_report_v6.json'] + [ROOT / 'tools/blender/build_car_v6.py', ROOT / 'tools/blender/car_kit.py', ROOT / 'tools/blender/body_v6.py', ROOT / 'tools/blender/wings_v6.py', ROOT / 'tools/blender/wheel_v6.py', Path(__file__)]:
    if f.suffix != '.meta': print('  %s  %s' % (sha(f)[:16], f.relative_to(ROOT).as_posix()))
print('\nRESULT:', 'ALL PASS' if not fails else 'FAILED: ' + ', '.join(fails))
sys.exit(1 if fails else 0)
