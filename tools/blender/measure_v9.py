"""measure_v9.py -- T-038 step 1 item 4: the pixel measurements of the instruction's part 6 (items 1..6), on the finished PNG files (1:1 pixels, no resampling).  Run (repo root):  python tools/blender/measure_v9.py
Everything printed here is MEASURED on the PNG files (or read from the mesh where it says so); what a person sees is written separately in the receipt.
Writes docs/receipts/T-038-step1-data/measure.txt and measure.json
Projection of a design point (x, y, z) (X_car = 1.597 - x) into a picture, 850 px/m, from the camera definitions in make_jobs_v9.py:
  side : column = 1418.6 - 850 * X_car, row = 690.9 - 850 * z          (the nose is on the left)
  top  : column = 1418.6 - 850 * X_car, row = 540.0 + 850 * y          (the car's right side, -y, is the upper half)
  rear : column = 960.0 - 850 * y,      row = 690.9 - 850 * z
  chase: perspective, camera (3.70, 0, 0.75) -> (1.20, 0, 0.15), vertical field of view 40 degrees
"""
import sys
import json
import math
import numpy as np
from pathlib import Path
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_params_v9 as P
import parts_v9 as PT
import frame_v9 as F
import tri_tools_v8 as T

ROOT = HERE.parents[1]
SHOTS = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
DATA = ROOT / 'docs/receipts/T-038-step1-data'
BG = np.array([58, 63, 74])
RECESS = np.array([46, 50, 59])
W, H = 1920, 1080
PPM = 850.0
LINES, OUT = [], {}


def say(s=''):
    print(s)
    LINES.append(s)


def load(n):
    return np.asarray(Image.open(SHOTS / (n + '.png')).convert('RGB')).astype(int)


def mask(img):
    return (np.abs(img - BG) > 0).any(axis=2)


def is_col(img, rgb, tol=0):
    return (np.abs(img - np.asarray(rgb)) <= tol).all(axis=2)


def side_col(x):
    return 1418.6 - PPM * (P.X_OFFSET - x)


def side_row(z):
    return 690.9 - PPM * z


def run_through(col_bool, r0):
    """the contiguous run of True through row r0 in a 1-D boolean array: (first, last)"""
    if not col_bool[r0]:
        return None
    a = r0
    while a - 1 >= 0 and col_bool[a - 1]:
        a -= 1
    b = r0
    while b + 1 < len(col_bool) and col_bool[b + 1]:
        b += 1
    return a, b


# ================================================================ 1. chase, all stowed against all deployed
say('== 1. chase, all stowed against all deployed (the silhouette: any pixel that is not the background colour)')
c0, c7 = load('T038s1_chase_1_all_stowed'), load('T038s1_chase_7_all_deployed')
m0, m7 = mask(c0), mask(c7)
only_d, only_s = (m7 & ~m0), (m0 & ~m7)
say('silhouette pixels: stowed %d, deployed %d, both %d ; only deployed %d = %.2f %% of the deployed silhouette (acceptance line >= 8.0 %%; r1 6.04 %%) ; only stowed %d = %.2f %%' % (
    m0.sum(), m7.sum(), (m0 & m7).sum(), only_d.sum(), 100 * only_d.sum() / m7.sum(), only_s.sum(), 100 * only_s.sum() / m7.sum()))
diff = (np.abs(c0 - c7) > 0).any(axis=2)
say('pixels whose colour differs: %d = %.2f %% of the deployed silhouette (r1 30.90 %%)' % (diff.sum(), 100 * diff.sum() / m7.sum()))
OUT['chase_silhouette'] = dict(only_deployed=int(only_d.sum()), only_deployed_pct=float(100 * only_d.sum() / m7.sum()), only_stowed=int(only_s.sum()), colour_diff=int(diff.sum()), colour_diff_pct=float(100 * diff.sum() / m7.sum()))

# ================================================================ 2. chase, only the pods open against all stowed
say('')
say('== 2. chase, "only the side pods open" against "all stowed": colour-different pixels, the left and the right half of the picture (the car centre line is the column 960)')
c2 = load('T038s1_chase_2_Z3_only')
d2 = (np.abs(c0 - c2) > 0).any(axis=2)
left, right = int(d2[:, :960].sum()), int(d2[:, 960:].sum())
sil = mask(c0) != mask(c2)
say('total %d ; left half %d ; right half %d (reference >= 2500 on each side; r1 3745 on each side) ; the silhouette differs in %d px (left %d, right %d)' % (d2.sum(), left, right, sil.sum(), sil[:, :960].sum(), sil[:, 960:].sum()))
OUT['pods_only'] = dict(total=int(d2.sum()), left=left, right=right)
names = ['1_all_stowed', '2_Z3_only', '3_Z3_Z4', '4_Z1_only', '5_Z1_Z3_Z4', '6_Z4_Z5', '7_all_deployed']
imgs = [load('T038s1_chase_' + n) for n in names]
say('the seven states, adjacent pairs (colour-different pixels, % of the deployed silhouette):')
for i in range(6):
    d = (np.abs(imgs[i] - imgs[i + 1]) > 0).any(axis=2)
    say('   %-14s -> %-14s : %6d px (%.2f %%), silhouette differs in %d px' % (names[i], names[i + 1], d.sum(), 100 * d.sum() / m7.sum(), (mask(imgs[i]) != mask(imgs[i + 1])).sum()))

# ================================================================ 3. chase, all deployed: what can be seen through under the rear wing; the dark slot in the picture
say('')
say('== 3. chase, all deployed: under the rear wing (design x 1.945..2.045, z 0.262..0.3245) the pixels of the background colour and of the third grey (#2E323B), and the dark slot')
eye = np.array(P.to_car((3.70, 0.0, 0.75)))
tgt = np.array(P.to_car((1.20, 0.0, 0.15)))
fwd = (tgt - eye) / np.linalg.norm(tgt - eye)
rgt = np.cross(fwd, np.array([0.0, 0.0, 1.0]))
rgt /= np.linalg.norm(rgt)
upv = np.cross(rgt, fwd)
f_px = (H / 2) / math.tan(math.radians(20.0))


def proj(p):
    dd = np.asarray(p) - eye
    return W / 2 + f_px * (dd @ rgt) / (dd @ fwd), H / 2 - f_px * (dd @ upv) / (dd @ fwd)


bgm = ~mask(c7)
rec = is_col(c7, RECESS)
for label, (y0, y1) in (('between the two blades (|y| < 0.054)', (-0.054, 0.054)), ('left of the blades (0.066 < y < 0.350)', (0.066, 0.350)), ('right of the blades (-0.350 < y < -0.066)', (-0.350, -0.066))):
    pts = np.array([proj(P.to_car((x, y, z))) for x in (1.945, 2.045) for y in (y0, y1) for z in (0.262, 0.3245)])
    c_lo, c_hi = int(np.ceil(pts[:, 0].min())), int(np.floor(pts[:, 0].max()))
    r_lo, r_hi = int(np.ceil(pts[:, 1].min())), int(np.floor(pts[:, 1].max()))
    sub_bg, sub_rec = bgm[r_lo:r_hi, c_lo:c_hi], rec[r_lo:r_hi, c_lo:c_hi]
    say('   %-44s bounding box of the projected corners columns %d..%d rows %d..%d (%d px): background colour %d px, third grey %d px  (reference only: perspective, other parts hide or show things)' % (label, c_lo, c_hi - 1, r_lo, r_hi - 1, sub_bg.size, sub_bg.sum(), sub_rec.sum()))
    OUT['seethrough ' + label] = dict(bg=int(sub_bg.sum()), recess=int(sub_rec.sum()), area=int(sub_bg.size))
for label, (y0, y1) in (('left of the blades', (0.066, 0.350)),):
    pts = np.array([proj(P.to_car((x, y, z))) for x in (1.945, 2.045) for y in (y0, y1) for z in (0.262, 0.3245)])
    c_lo, c_hi = int(np.ceil(pts[:, 0].min())), int(np.floor(pts[:, 0].max()))
    r_lo, r_hi = int(np.ceil(pts[:, 1].min())), int(np.floor(pts[:, 1].max()))
    sub = bgm[r_lo:r_hi, c_lo:c_hi]
    rr_, cc_ = np.where(sub)
    say('   where the %d background pixels of the box %s are: rows %d..%d, columns %d..%d; per row: first %s ... last %s ; per column counts min %d max %d' % (
        sub.sum(), label, rr_.min() + r_lo, rr_.max() + r_lo, cc_.min() + c_lo, cc_.max() + c_lo, [int(sub[r].sum()) for r in range(0, 3)], [int(sub[r].sum()) for r in range(sub.shape[0] - 3, sub.shape[0])], int(min(sub.sum(axis=0))), int(max(sub.sum(axis=0)))))
col = rec[:, 960]
rows = np.where(col)[0]
runs = []
st = None
for i, v in enumerate(col):
    if v and st is None:
        st = i
    if not v and st is not None:
        runs.append((st, i - 1))
        st = None
say('the third grey on the car centre column 960: vertical runs (rows): %s' % runs)
if runs:
    a_, b_ = runs[0]
    mid = (a_ + b_) // 2
    rr = run_through(rec[mid], 960)
    say('   the slot (the first run from the top): rows %d..%d = %d px high ; on its middle row %d the third grey runs through the centre over columns %d..%d = %d px wide' % (a_, b_, b_ - a_ + 1, mid, rr[0], rr[1], rr[1] - rr[0] + 1))
    OUT['slot_chase'] = dict(rows=[a_, b_], height_px=int(b_ - a_ + 1), width_px=int(rr[1] - rr[0] + 1))

# ================================================================ 4. top view, all stowed: the width of the car body, and which part is outermost
say('')
say('== 4. top view, all stowed: the width of the body at nine design positions (the contiguous run through the centre line, row 540) and the outermost part (from the meshes)')
mt = mask(load('T038s1_top_ortho_stowed'))
parts, BY = PT.all_parts()


def half_width_at(mesh, x):
    V, Tr = mesh
    ys = []
    for t in Tr:
        for i in range(3):
            a, b = V[t[i]], V[t[(i + 1) % 3]]
            if (a[0] - x) * (b[0] - x) <= 0 and abs(a[0] - b[0]) > 1e-9:
                f = (x - a[0]) / (b[0] - a[0])
                ys.append(a[1] + f * (b[1] - a[1]))
            elif abs(a[0] - x) <= 1e-9:
                ys.append(a[1])
    return float(np.max(np.abs(ys))) if ys else 0.0


fl = F.floor_plate()
floor_mesh = F.merge(fl)
cands = {'Z3A shell': PT.pose_of('Z3A_L', {}, BY), 'floor': floor_mesh, 'Z3 core': BY['Z3_FIXED_L'].mesh, 'tub': F.merge([m for n, m in F.frame_parts() if n.startswith('tub')]), 'Z1 nose': BY['Z1_FIXED'].mesh, 'tail shell etc. (Z5_FIXED)': BY['Z5_FIXED'].mesh}
for x in (0.70, 0.90, 1.00, 1.25, 1.45, 1.629):
    c = int(np.floor(1418.6 - PPM * (P.X_OFFSET - x)))
    run = run_through(mt[:, c], 540)
    wpx = run[1] - run[0] + 1
    hws = {}
    for lab, m in cands.items():
        if m[0][:, 0].min() <= x + 1e-9 <= m[0][:, 0].max() + 1e-9:
            hws[lab] = half_width_at(m, x)
    top = max(hws.items(), key=lambda kv: kv[1])
    say('   x %.3f : column %4d, body width %d px = %.4f m (half %.4f) ; outermost part from the meshes: %s %.4f ; all: %s' % (x, c, wpx, wpx / PPM, wpx / PPM / 2, top[0], top[1], ', '.join('%s %.4f' % kv for kv in sorted(hws.items(), key=lambda kv: -kv[1]))))
    OUT['top width x=%.3f' % x] = dict(px=int(wpx), m=float(wpx / PPM), outermost=top[0], outermost_hw=float(top[1]))

# ================================================================ 5. side view: the flap front edge rise, the top line at x 0.90 .. 1.10
say('')
say('== 5. side view: the nose flap front edge (design x 0.080), stowed against deployed; the stowed top line at x 0.90, 0.95, 1.00, 1.05, 1.10')
ms, md = mask(load('T038s1_side_ortho_stowed')), mask(load('T038s1_side_ortho_deployed'))
cf = int(np.floor(side_col(0.080)))
rs, rd = np.where(ms[:, cf])[0].min(), np.where(md[:, cf])[0].min()
say('   column %d (x 0.080, the flap front edge): top row stowed %d (z %.4f), deployed %d (z %.4f) -> the front edge rises %d px = %.4f m ; target >= 30 px ; the design number 0.0384 m x 850 = %.1f px' % (cf, rs, (690.9 - rs) / PPM, rd, (690.9 - rd) / PPM, rs - rd, (rs - rd) / PPM, 0.0384 * PPM))
OUT['flap_front_rise_px'] = int(rs - rd)
for x in (0.90, 0.95, 1.00, 1.05, 1.10):
    c = int(np.floor(side_col(x)))
    r = np.where(ms[:, c])[0].min()
    say('   x %.2f : column %4d, top row %d -> z %.4f m  (instruction-side expectation: the tub top 0.200, the ramp rising from 0.200 at x 0.940 to 0.250 at x 1.055: %.4f)' % (x, c, r, (690.9 - r) / PPM, 0.200 + (min(max(x, 0.940), 1.055) - 0.940) / (1.055 - 0.940) * 0.050 if x <= 1.055 else float('nan')))
    OUT['topline x=%.2f' % x] = float((690.9 - r) / PPM)

# ================================================================ 6. rear view, all deployed: the tail shell rear face, the deck, the slot, the wing
say('')
say('== 6. rear view, all deployed (850 px/m; the image right is the car -y): read by COLOUR where the parts touch (fixed parts #656C7C, third grey #2E323B, tyres #7A808E)')
rv = load('T038s1_rear_ortho_deployed')
mr = mask(rv)
FIXED = np.array([101, 108, 124])
rrec = is_col(rv, RECESS)
rfix = is_col(rv, FIXED)
cx = 960


def zrow(z):
    return int(np.floor(690.9 - PPM * z))


def runs_in(rowbool):
    out, st = [], None
    for i, v in enumerate(rowbool):
        if v and st is None:
            st = i
        if not v and st is not None:
            out.append((st, i - 1))
            st = None
    if st is not None:
        out.append((st, len(rowbool) - 1))
    return out


r_slot = zrow(0.215)
seg = run_through(rrec[r_slot], cx)
say('   the dark slot, row %d (z 0.215): the third grey runs through the centre over columns %s -> %s px = %s m (design 0.060)' % (r_slot, seg, (seg[1] - seg[0] + 1) if seg else '-', ('%.4f' % ((seg[1] - seg[0] + 1) / PPM)) if seg else 'not found'))
r_face = zrow(0.1275)
segf = run_through(rrec[r_face], cx)
say('   the tail shell rear face, row %d (z 0.1275): the third grey runs through the centre over columns %s -> %s px = %s m (design 0.300)' % (r_face, segf, (segf[1] - segf[0] + 1) if segf else '-', ('%.4f' % ((segf[1] - segf[0] + 1) / PPM)) if segf else 'not found'))
c_side = int(round(960 - PPM * 0.100))
colr = rrec[:, c_side]
vr = run_through(colr, r_face)
say('   its height, column %d (y = +0.100, outside the slot): the third grey runs vertically over rows %s -> %s px = %s m (design 0.045)' % (c_side, vr, (vr[1] - vr[0] + 1) if vr else '-', ('%.4f' % ((vr[1] - vr[0] + 1) / PPM)) if vr else 'not found'))
r_deck = zrow(0.163)
rs_deck = [r for r in runs_in(rfix[r_deck]) if r[0] <= cx <= r[1]]
say('   the deck, row %d (z 0.163): the fixed-part colour runs through the centre over columns %s -> %s (design 0.530; it is cut at the slot, so the two halves are read apart: %s)' % (r_deck, rs_deck, ['%d px' % (b - a + 1) for a, b in runs_in(rfix[r_deck])], 'see the list'))
deck_runs = runs_in(rfix[r_deck])
span = (min(a for a, b in deck_runs), max(b for a, b in deck_runs)) if deck_runs else None
say('   the deck seen as the left end of the left half to the right end of the right half: %s -> %s px = %s m' % (span, (span[1] - span[0] + 1) if span else '-', ('%.4f' % ((span[1] - span[0] + 1) / PPM)) if span else '-'))
r_wing = zrow(0.340)
rw = run_through(mr[r_wing], cx)
say('   the rear wing, row %d (z 0.340): %s -> %d px = %.4f m (design 0.700; the end plates 0.726)' % (r_wing, rw, rw[1] - rw[0] + 1, (rw[1] - rw[0] + 1) / PPM))
cols_wing = np.where(mr[r_wing])[0]
say('   the rear wing, row %d, from the leftmost to the rightmost non-background pixel (not requiring one run): columns %d..%d = %d px = %.4f m ; left of the centre %d px (%.4f m), right of the centre %d px (%.4f m)' % (
    r_wing, cols_wing.min(), cols_wing.max(), cols_wing.max() - cols_wing.min() + 1, (cols_wing.max() - cols_wing.min() + 1) / PPM, cx - cols_wing.min(), (cx - cols_wing.min()) / PPM, cols_wing.max() - cx + 1, (cols_wing.max() - cx + 1) / PPM))
OUT['rear'] = dict(slot_px=(int(seg[1] - seg[0] + 1) if seg else None), face_w_px=(int(segf[1] - segf[0] + 1) if segf else None), face_h_px=(int(vr[1] - vr[0] + 1) if vr else None), deck_span_px=(int(span[1] - span[0] + 1) if span else None), wing_px=int(rw[1] - rw[0] + 1))

(DATA / 'measure.txt').write_text('\n'.join(LINES), encoding='utf-8')
(DATA / 'measure.json').write_text(json.dumps(OUT, indent=1, default=float), encoding='utf-8')
