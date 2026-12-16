"""measure_v10.py -- T-038 step 2, fourth push: the pixel measurements of the instruction's part 7 (items 1..7), on the finished PNG files (1:1 pixels, no resampling).  Run (repo root):  python tools/blender/measure_v10.py
Everything printed here is MEASURED on the PNG files (or read from the mesh where it says so); what a person sees is written separately in the receipt.
Writes docs/receipts/T-038-step2-data/measure.txt and measure.json
Projection of a design point (x, y, z) (X_car = 1.597 - x) into a picture, 850 px/m, from the camera definitions in make_jobs_v10.py:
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
import car_params_v10 as P
import parts_v10 as PT
import frame_v10 as F
import tri_tools_v8 as T

ROOT = HERE.parents[1]
SHOTS = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
DATA = ROOT / 'docs/receipts/T-038-step2-data'
BG = np.array([58, 63, 74])
RECESS = np.array([46, 50, 59])
FIXEDC = np.array([101, 108, 124])
MOVING_C = np.array([212, 216, 224])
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
    if not col_bool[r0]:
        return None
    a = r0
    while a - 1 >= 0 and col_bool[a - 1]:
        a -= 1
    b = r0
    while b + 1 < len(col_bool) and col_bool[b + 1]:
        b += 1
    return a, b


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


parts, BY = PT.all_parts()


def pose(n, s):
    return PT.pose_of(n, {n: s}, BY)


# ================================================================ 1. side view: the top line (no wheels) x 1.00 .. 2.10 every 0.02, stowed and deployed, and which part is on top
say('== 1. side view: the top line x 1.00..2.10 every 0.02 (the highest non-background pixel of each column that is NOT a wheel colour #7A808E), stowed and deployed; the part on top is read from the meshes (the highest mesh point at that x)')
WHEEL = np.array([122, 128, 142])
ms_img, md_img = load('T038s2_side_ortho_stowed'), load('T038s2_side_ortho_deployed')


def topline(img, x):
    c = int(np.floor(side_col(x)))
    col = img[:, c]
    nb = (np.abs(col - BG) > 0).any(axis=1) & ~(np.abs(col - WHEEL) <= 0).all(axis=1)
    r = np.where(nb)[0]
    return (690.9 - r.min()) / PPM if len(r) else float('nan')


def mesh_top(x, s_all):
    best = (-1, None)
    for p in parts:
        m = PT.pose_of(p.name, {q.name: s_all for q in parts if not q.fixed}, BY)
        V, Tr = m
        if V[:, 0].min() - 1e-9 > x or V[:, 0].max() + 1e-9 < x:
            continue
        tri = V[Tr]
        hi = -1
        for t in tri:
            xs = t[:, 0]
            if xs.min() - 1e-9 <= x <= xs.max() + 1e-9:
                # z of the triangle edges crossing the plane x
                for i in range(3):
                    a, b = t[i], t[(i + 1) % 3]
                    if (a[0] - x) * (b[0] - x) <= 0 and abs(a[0] - b[0]) > 1e-12:
                        f = (x - a[0]) / (b[0] - a[0])
                        hi = max(hi, a[2] + f * (b[2] - a[2]))
        if hi > best[0]:
            best = (hi, p.name)
    return best


XS = [round(1.00 + 0.02 * k, 2) for k in range(56)]
tops_s, tops_d, mesh_s, mesh_d = [], [], [], []
say('   x      picture stowed   mesh stowed (part)         picture deployed   mesh deployed (part)      note')
off = []
for x in XS:
    zs_, zd_ = topline(ms_img, x), topline(md_img, x)
    bs, bd = mesh_top(x, 0.0), mesh_top(x, 1.0)
    tops_s.append(zs_)
    tops_d.append(zd_)
    mesh_s.append(bs[0])
    mesh_d.append(bd[0])
    note = []
    if abs(zs_ - bs[0]) > 0.005:
        note.append('stowed: picture %.1f mm under the mesh' % ((bs[0] - zs_) * 1000))
    if abs(zd_ - bd[0]) > 0.005:
        note.append('deployed: picture %.1f mm under the mesh' % ((bd[0] - zd_) * 1000))
    if note:
        off.append(x)
    say('   %.2f   %.4f           %.4f (%-9s)          %.4f             %.4f (%-9s)     %s' % (x, zs_, bs[0], bs[1], zd_, bd[0], bd[1], '; '.join(note)))
OUT['topline'] = dict(x=XS, picture_stowed=[float(v) for v in tops_s], picture_deployed=[float(v) for v in tops_d], mesh_stowed=[float(v) for v in mesh_s], mesh_deployed=[float(v) for v in mesh_d])
say('   the columns where the picture reading and the mesh differ by more than 5 mm: %s.  The reasons are read, not assumed, below.' % off)
say('   Reading rule: the top line asked for is the top line of the BODY without the wheels.  A column whose top pixels are wheel-colour is read downwards to the first non-wheel pixel, so where the rear wheel hides the car back (x 1.74..1.82) the picture reading is the body seen UNDER the wheel top, not the back line; and a column on the exact edge of a part (x 1.54: the rear end of the hood; x 1.60: the rear edge of the roll-bar posts; x 2.06: the rear edge of the wing) can fall in the gap beside it.  So the table above is the MESH top line (the tallest mesh point in the plane x), the picture is the check, and the columns in the list above are the ones where the picture cannot show the back line.')
dS = np.diff(mesh_s)
dD = np.diff(mesh_d)
say('   neighbouring steps (0.02 apart), MESH top line: the biggest rise or fall stowed %.1f mm, deployed %.1f mm' % (max(abs(dS)) * 1000, max(abs(dD)) * 1000))
say('   steps of the mesh top line with |change| > 30 mm (stowed) / > 70 mm (deployed):')
for k in range(len(XS) - 1):
    if abs(dS[k]) > 0.030:
        say('      stowed   x %.2f -> %.2f : %+.1f mm  (%s -> %s)' % (XS[k], XS[k + 1], dS[k] * 1000, mesh_top(XS[k], 0.0)[1], mesh_top(XS[k + 1], 0.0)[1]))
    if abs(dD[k]) > 0.070:
        say('      deployed x %.2f -> %.2f : %+.1f mm  (%s -> %s)' % (XS[k], XS[k + 1], dD[k] * 1000, mesh_top(XS[k], 1.0)[1], mesh_top(XS[k + 1], 1.0)[1]))
OUT['topline_max_step'] = dict(stowed_mm=float(max(abs(dS)) * 1000), deployed_mm=float(max(abs(dD)) * 1000))

# ================================================================ 2. top view, all stowed: the body width at eight positions and the outermost part
say('')
say('== 2. top view, all stowed: the width of the body at x = 0.90, 0.95, 1.05, 1.15, 1.30, 1.45, 1.629, 1.80 (the contiguous run through the centre line, row 540) and the outermost part (from the meshes)')
mt = mask(load('T038s2_top_ortho_stowed'))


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


floor_mesh = F.merge(F.floor_plate())
cands = {'Z3A shell': PT.pose_of('Z3A_L', {}, BY), 'floor': floor_mesh, 'Z3 core': BY['Z3_FIXED_L'].mesh, 'tub': F.merge([m for n, m in F.frame_parts() if n.startswith('tub')]),
         'Z1 nose': BY['Z1_FIXED'].mesh, 'tail shell etc. (Z5_FIXED)': BY['Z5_FIXED'].mesh}
for x in (0.90, 0.95, 1.05, 1.15, 1.30, 1.45, 1.629, 1.80):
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

# ================================================================ 3. chase, all stowed against all deployed: two ways of counting
say('')
say('== 3. chase, all stowed against all deployed (the silhouette: any pixel that is not the background colour)')
c0, c7 = load('T038s2_chase_1_all_stowed'), load('T038s2_chase_7_all_deployed')
m0, m7 = mask(c0), mask(c7)
only_d, only_s = (m7 & ~m0), (m0 & ~m7)
uni = m0 | m7
say('silhouette pixels: stowed %d, deployed %d, both %d, union %d' % (m0.sum(), m7.sum(), (m0 & m7).sum(), uni.sum()))
say('(a) only deployed %d / deployed silhouette %d = %.2f %%   (acceptance line >= 8.0 %%; step 1: 8.72 %%)' % (only_d.sum(), m7.sum(), 100 * only_d.sum() / m7.sum()))
say('(b) (only deployed %d + only stowed %d) / union %d = %.2f %%   (acceptance line >= 10.0 %%; step 1: 11.27 %%)' % (only_d.sum(), only_s.sum(), uni.sum(), 100 * (only_d.sum() + only_s.sum()) / uni.sum()))
say('only stowed (the pixels that the deployed car no longer covers): %d   (must be >= 4000; step 1: 5296) ; = %.2f %% of the deployed silhouette' % (only_s.sum(), 100 * only_s.sum() / m7.sum()))
diff = (np.abs(c0 - c7) > 0).any(axis=2)
say('pixels whose colour differs: %d = %.2f %% of the deployed silhouette (step 1: 35.50 %%)' % (diff.sum(), 100 * diff.sum() / m7.sum()))
OUT['chase_silhouette'] = dict(only_deployed=int(only_d.sum()), only_deployed_pct=float(100 * only_d.sum() / m7.sum()), only_stowed=int(only_s.sum()), union=int(uni.sum()),
                               sym_pct=float(100 * (only_d.sum() + only_s.sum()) / uni.sum()), colour_diff=int(diff.sum()), colour_diff_pct=float(100 * diff.sum() / m7.sum()))
rr_, cc_ = np.where(only_s)
say('where the only-stowed pixels are: rows %d..%d, columns %d..%d ; left half (columns < 960) %d, right half %d' % (rr_.min(), rr_.max(), cc_.min(), cc_.max(), int((cc_ < 960).sum()), int((cc_ >= 960).sum())))

# ================================================================ 4. chase, only the pods open against all stowed
say('')
say('== 4. chase, "only the side pods open" against "all stowed": colour-different pixels, the left and the right half of the picture (the car centre line is the column 960); only numbers, no line')
c2 = load('T038s2_chase_2_Z3_only')
d2 = (np.abs(c0 - c2) > 0).any(axis=2)
left, right = int(d2[:, :960].sum()), int(d2[:, 960:].sum())
sil = mask(c0) != mask(c2)
say('total %d ; left half %d ; right half %d (step 1: 3221 on each side) ; the silhouette differs in %d px (left %d, right %d)' % (d2.sum(), left, right, sil.sum(), sil[:, :960].sum(), sil[:, 960:].sum()))
OUT['pods_only'] = dict(total=int(d2.sum()), left=left, right=right)
names = ['1_all_stowed', '2_Z3_only', '3_Z3_Z4', '4_Z1_only', '5_Z1_Z3_Z4', '6_Z4_Z5', '7_all_deployed']
imgs = [load('T038s2_chase_' + n) for n in names]
say('the seven states, adjacent pairs (colour-different pixels, % of the deployed silhouette):')
for i in range(6):
    d = (np.abs(imgs[i] - imgs[i + 1]) > 0).any(axis=2)
    say('   %-14s -> %-14s : %6d px (%.2f %%), silhouette differs in %d px' % (names[i], names[i + 1], d.sum(), 100 * d.sum() / m7.sum(), (mask(imgs[i]) != mask(imgs[i + 1])).sum()))

# ================================================================ 5. rear view, only the pods open / all deployed; the front view all deployed: the background-colour pixels of |y| 0.147..0.200, z 0.135..0.220
say('')
say('== 5. background-colour pixels in the window |y| 0.147..0.200 (both sides), z 0.135..0.220: rear view all deployed, rear view "only the pods open", front view all deployed (the target of the rear windows is 0; the front is only counted)')
rv = load('T038s2_rear_ortho_deployed')
fv = load('T038s2_front_ortho_deployed')


def window_bg(img, rear):
    tot = 0
    per = []
    for sd in (1, -1):
        y0, y1 = (0.147, 0.200)
        cols = sorted([960 - PPM * sd * y0, 960 - PPM * sd * y1]) if rear else sorted([960 + PPM * sd * y0, 960 + PPM * sd * y1])
        c_lo, c_hi = int(np.ceil(cols[0])), int(np.floor(cols[1]))
        r_lo, r_hi = int(np.ceil(690.9 - PPM * 0.220)), int(np.floor(690.9 - PPM * 0.135))
        sub = ~mask(img[r_lo:r_hi + 1, c_lo:c_hi + 1])
        per.append((sd, c_lo, c_hi, r_lo, r_hi, int(sub.sum()), sub.size))
        tot += int(sub.sum())
    return tot, per


# the rear view "only the pods open" needs its own picture: written by make_jobs as T038s2_rear_pods_only
t_rd, per_rd = window_bg(rv, True)
say('rear view, all deployed: %d background pixels (windows %s)' % (t_rd, per_rd))
OUT['rear_window_all_deployed'] = dict(total=t_rd, per=per_rd)
if (SHOTS / 'T038s2_rear_pods_only.png').exists():
    t_rp, per_rp = window_bg(load('T038s2_rear_pods_only'), True)
    say('rear view, only the pods open: %d background pixels (windows %s)  target 0 (step 1: the pods showed the background through the back)' % (t_rp, per_rp))
    OUT['rear_window_pods_only'] = dict(total=t_rp, per=per_rp)
t_fr, per_fr = window_bg(fv, False)
say('front view, all deployed: %d background pixels (windows %s)  (only counted; no front bulkhead this step)' % (t_fr, per_fr))
OUT['front_window_all_deployed'] = dict(total=t_fr, per=per_fr)
for sd_, c_lo, c_hi, r_lo, r_hi, n_bg, n_all in per_fr:
    if n_bg:
        sub = ~mask(fv[r_lo:r_hi + 1, c_lo:c_hi + 1])
        rr_, cc_ = np.where(sub)
        say('   front view window side %+d: the %d background pixels are at rows %d..%d, columns %d..%d (design z %.4f..%.4f, |y| %.4f..%.4f)' % (sd_, n_bg, rr_.min() + r_lo, rr_.max() + r_lo, cc_.min() + c_lo, cc_.max() + c_lo, (690.9 - rr_.max() - r_lo) / PPM, (690.9 - rr_.min() - r_lo) / PPM, abs(cc_.min() + c_lo - 960) / PPM, abs(cc_.max() + c_lo - 960) / PPM))

# ================================================================ 6. rear view, all deployed: the slot, the tail shell rear face, the distance, the two blades
say('')
say('== 6. rear view, all deployed (850 px/m; the image right is the car -y): read by COLOUR where the parts touch (fixed parts #656C7C, third grey #2E323B, tyres #7A808E)')
mr = mask(rv)
rrec = is_col(rv, RECESS)
rfix = is_col(rv, FIXEDC)
cx = 960


def zrow(z):
    return int(np.floor(690.9 - PPM * z))


r_slot = zrow(0.215)
seg = run_through(rrec[r_slot], cx)
say('   the dark slot, row %d (z 0.215): the third grey runs through the centre over columns %s -> %s px = %s m (design 0.048)' % (r_slot, seg, (seg[1] - seg[0] + 1) if seg else '-', ('%.4f' % ((seg[1] - seg[0] + 1) / PPM)) if seg else 'not found'))
col = rrec[:, cx]
runs = runs_in(col)
say('   the third grey on the centre column %d: vertical runs (rows): %s' % (cx, runs))
slot_run = [r for r in runs if r[0] <= zrow(0.215) <= r[1]]
if slot_run:
    a_, b_ = slot_run[0]
    say('   the slot on the centre column: rows %d..%d = %d px high (z %.4f..%.4f ; design 0.170..0.262 -> 78 px)' % (a_, b_, b_ - a_ + 1, (690.9 - b_ - 1) / PPM, (690.9 - a_) / PPM))
r_face = zrow(0.1275)
segf = run_through(rrec[r_face], cx)
say('   the tail shell rear face, row %d (z 0.1275): the third grey runs through the centre over columns %s -> %s px = %s m (design 0.300)' % (r_face, segf, (segf[1] - segf[0] + 1) if segf else '-', ('%.4f' % ((segf[1] - segf[0] + 1) / PPM)) if segf else 'not found'))
c_side = int(round(960 - PPM * 0.100))
vr = run_through(rrec[:, c_side], r_face)
say('   its height, column %d (y = +0.100): the third grey runs vertically over rows %s -> %s px = %s m (design 0.045)' % (c_side, vr, (vr[1] - vr[0] + 1) if vr else '-', ('%.4f' % ((vr[1] - vr[0] + 1) / PPM)) if vr else 'not found'))
if slot_run and vr:
    gap = vr[0] - slot_run[0][1] - 1
    say('   the distance from the bottom edge of the slot (row %d) to the top edge of the tail shell rear face (row %d): %d px of other colour between them (target >= 20 px; design 0.170 - 0.150 = 20 mm = %.1f px)' % (slot_run[0][1], vr[0], gap, 0.020 * PPM))
    OUT['slot_to_face_px'] = int(gap)
    OUT['slot_px'] = [int(slot_run[0][0]), int(slot_run[0][1])]
else:
    say('   the distance slot -> face: the slot or the face was not found as a run (see above)')
# the blades seen from behind: the window under the wing plate only (z 0.2465..0.3245: above 0.3245 the wing plate covers everything), |y| 0.069..0.081; per pixel colour and what the part behind is
for sd in (1, -1):
    ya, yb = 0.069, 0.081
    cols = sorted([960 - PPM * sd * ya, 960 - PPM * sd * yb])
    c_lo, c_hi = int(np.ceil(cols[0])), int(np.floor(cols[1]))
    r_lo, r_hi = int(np.ceil(690.9 - PPM * 0.3245)), int(np.floor(690.9 - PPM * 0.2465))
    win = rv[r_lo:r_hi + 1, c_lo:c_hi + 1]
    kinds = {}
    for px in map(tuple, win.reshape(-1, 3)):
        k = tuple(int(v) for v in px)
        kinds[k] = kinds.get(k, 0) + 1
    names = {(212, 216, 224): 'moving grey (the blade or the wing)', (101, 108, 124): 'fixed grey (tail, base, deck)', (58, 63, 74): 'background', (46, 50, 59): 'third grey', (122, 128, 142): 'tyre', (138, 143, 154): 'frame grey'}
    say('   blade side %+d (|y| 0.069..0.081): window columns %d..%d, rows %d..%d = %d px under the wing plate: %s' % (sd, c_lo, c_hi, r_lo, r_hi, win.shape[0] * win.shape[1], ', '.join('%s %d px' % (names.get(k, str(k)), n) for k, n in sorted(kinds.items(), key=lambda kv: -kv[1]))))
    OUT['blade_window_%+d' % sd] = {names.get(k, str(k)): n for k, n in kinds.items()}
r_deck = zrow(0.163)
deck_runs = runs_in(rfix[r_deck])
span = (min(a for a, b in deck_runs), max(b for a, b in deck_runs)) if deck_runs else None
say('   the deck, row %d (z 0.163): fixed-part colour over %s ; leftmost to rightmost: %s -> %s px = %s m (design 0.530)' % (r_deck, deck_runs, span, (span[1] - span[0] + 1) if span else '-', ('%.4f' % ((span[1] - span[0] + 1) / PPM)) if span else '-'))
r_wing = zrow(0.340)
cols_wing = np.where(mr[r_wing])[0]
say('   the rear wing, row %d (z 0.340), leftmost to rightmost non-background pixel: columns %d..%d = %d px = %.4f m (wing 0.700, the end plates 0.726)' % (r_wing, cols_wing.min(), cols_wing.max(), cols_wing.max() - cols_wing.min() + 1, (cols_wing.max() - cols_wing.min() + 1) / PPM))
OUT['rear'] = dict(slot_px=(int(seg[1] - seg[0] + 1) if seg else None), face_w_px=(int(segf[1] - segf[0] + 1) if segf else None), face_h_px=(int(vr[1] - vr[0] + 1) if vr else None),
                   deck_span_px=(int(span[1] - span[0] + 1) if span else None), wing_px=int(cols_wing.max() - cols_wing.min() + 1))

# ================================================================ 7. side view: the flap front edge (the bevel) and the side slits in the top view
say('')
say('== 7. side view (all stowed against all deployed): the nose flap front edge; top view: the width of the flap slits')
ms, md = mask(ms_img), mask(md_img)
cf = int(np.floor(side_col(0.080)))
rs, rd = np.where(ms[:, cf])[0].min(), np.where(md[:, cf])[0].min()
say('   column %d (x 0.080, the flap front top edge): top row stowed %d (z %.4f), deployed %d (z %.4f) -> the front edge rises %d px = %.4f m (design 0.0384 m = %.1f px)' % (cf, rs, (690.9 - rs) / PPM, rd, (690.9 - rd) / PPM, rs - rd, (rs - rd) / PPM, 0.0384 * PPM))
OUT['flap_front_rise_px'] = int(rs - rd)
# the bevel in the deployed side picture: for x 0.080..0.092 every column's top row, so the horizontal length of the slope and its height can be read
tops = []
for x in np.arange(0.078, 0.100, 0.002):
    c = int(np.floor(side_col(x)))
    r = np.where(md[:, c])[0].min()
    tops.append((round(float(x), 3), c, int(r), round((690.9 - r) / PPM, 4)))
say('   the flap front, deployed, top row per column (x, column, row, z): ' + str(tops))
x_flat = None
for k in range(len(tops) - 1):
    if tops[k + 1][2] == tops[k][2] and k > 0:
        x_flat = tops[k][1]
        break
say('   the bevel (deployed picture): the front top edge column %d row %d; the slope runs down-left to the nose back; width of the front face in the picture is not separable from the nose line, so the bevel size is also read from the mesh: %.1f mm in x, %.1f mm in z (45 degrees; plate %.1f mm thick)' % (cf, rd, PT.Z1B_BEVEL * 1000, PT.Z1B_BEVEL * 1000, (PT.Z1B_THICK - PT.Z1B_BOTTOM_GAP) * 1000))
flap = load('T038s2_top_ortho_stowed')
tcol = lambda x: int(np.floor(1418.6 - PPM * (P.X_OFFSET - x)))
slits = []
# x 0.200 and 0.250 only: at x 0.100 and 0.150 the front wing plates (also moving grey) lie in the same columns
for x in (0.200, 0.250):
    c = tcol(x)
    col = flap[:, c]
    isflap = (np.abs(col - MOVING_C) <= 0).all(axis=1)
    rows = np.where(isflap)[0]
    rows = rows[(rows > 540 - 120) & (rows < 540 + 120)]
    seq, prev = [], None
    for r in range(420, 660):
        t = tuple(int(v) for v in flap[r, c])
        if t != prev:
            seq.append((r, t))
            prev = t
    slits.append((x, c, int(rows.min()), int(rows.max()), seq))
    say('   top view, all stowed, x %.3f (column %d): the flap is the moving grey over rows %d..%d = %d px = %.4f m (design flap width %.4f m); the colour sequence down the column: %s' % (x, c, rows.min(), rows.max(), rows.max() - rows.min() + 1, (rows.max() - rows.min() + 1) / PPM, 2 * PT.flap_hw(x), seq))
say('   the SLIT of 8 mm (6.8 px) beside the flap is NOT readable in the top view: the column goes fixed grey -> flap -> fixed grey with no third colour (the tray floor seen through the slit has the same fixed-grey colour as the tray side strips).  The slit width is therefore a mesh number only (8.0 mm, step2b_check.txt), not a picture number.')
OUT['flap_in_top'] = [dict(x=x, px=int(b0 - t0 + 1), m=float((b0 - t0 + 1) / PPM)) for x, c, t0, b0, seq in slits]

(DATA / 'measure.txt').write_text('\n'.join(LINES), encoding='utf-8')
(DATA / 'measure.json').write_text(json.dumps(OUT, indent=1, default=float), encoding='utf-8')
