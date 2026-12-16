"""measure2_v8r1.py -- T-037r1 step 4, the instruction's part 7 items 1, 2, 3 (side of the pods), 4 and 5: measured on the finished PNG files, 1:1 pixels.
Run (repo root): python tools/blender/measure2_v8r1.py        Writes docs/receipts/T-038-step1-data/measure2.txt
The projection of a design point into a picture is computed from the camera definitions (make_jobs_v8r1.py), not eyeballed:
  side  : column = 1418.6 - 850 * X_car, row = 690.9 - 850 * z           (X_car = 1.597 - x)
  top   : column = 1418.6 - 850 * X_car, row = 540.0 + 850 * y           (the right side of the car, -y, is the upper half)
  rear  : column = 960.0 - 850 * y,      row = 690.9 - 850 * z
Pixel centres: a pixel (c, r) covers [c, c+1) x [r, r+1); the height of the top of a silhouette in a column is read at the upper edge of the top pixel.
"""
import sys
import json
import numpy as np
from pathlib import Path
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_params_v9 as P

ROOT = HERE.parents[1]
SHOTS = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
RAW = ROOT / 't037_pics/raw'
DATA = ROOT / 'docs/receipts/T-038-step1-data'
BG = np.array([58, 63, 74])
W, H = 1920, 1080
res = json.loads((RAW / 'render_result.json').read_text(encoding='utf-8'))
lines = []
OUT = {}


def say(s=''):
    print(s)
    lines.append(s)


def load(n):
    return np.asarray(Image.open(SHOTS / (n + '.png')).convert('RGB')).astype(int)


def mask(img):
    return (np.abs(img - BG) > 0).any(axis=2)


ox, oy = res['T038s1_side_ortho_stowed']['origin_physical_rear_axle']
say('origin of the physical rear axle in the side picture (from Blender): (%.2f, %.2f) ; the formulas assume (1418.6, 690.9)' % (ox, oy))
SIDE_O = (1418.6, 690.9)
TOP_O = (1418.6, 540.0)
REAR_O = (960.0, 690.9)
PPM = 850.0


def side_col(x):
    return SIDE_O[0] - PPM * (P.X_OFFSET - x)


def side_row(z):
    return SIDE_O[1] - PPM * z


# ================================================================ 1. the stowed top line in the side picture
say('')
say('== 1. side view, all stowed: the height of the top line at nine design positions x (the highest non-background pixel of the column; 1 px = 1.18 mm)')
ms = mask(load('T038s1_side_ortho_stowed'))
tops = {}
for x in (0.05, 0.30, 0.70, 1.00, 1.30, 1.60, 1.80, 2.00, 2.10):
    c = int(np.floor(side_col(x)))
    rows = np.where(ms[:, c])[0]
    z = (SIDE_O[1] - rows.min()) / PPM
    tops[x] = z
    say('   x %.2f : column %4d, top row %4d -> z %.4f m   (lowest non-background row %d -> z %.4f)' % (x, c, rows.min(), z, rows.max(), (SIDE_O[1] - rows.max() - 1) / PPM))
OUT['side_stowed_topline'] = {str(k): float(v) for k, v in tops.items()}
mono = all(tops[a] <= tops[b] + 1e-9 for a, b in ((0.05, 0.30), (0.30, 0.70), (0.70, 1.00)))
say('   the line rises from the nose to x 1.00: %s' % mono)

# ================================================================ 2. top view widths
say('')
say('== 2. top view, all stowed and all deployed: the width of the car body at x 1.20, 1.80, 2.00 (the contiguous run of non-background pixels through the centre line, row 540); wheels at |y| 0.265..0.375 are separate runs unless they touch')
for tag in ('stowed', 'deployed'):
    mt = mask(load('T038s1_top_ortho_%s' % tag))
    for x in (1.20, 1.80, 2.00):
        c = int(np.floor(TOP_O[0] - PPM * (P.X_OFFSET - x)))
        col = mt[:, c]
        r0 = int(TOP_O[1])
        a = r0
        while a - 1 >= 0 and col[a - 1]:
            a -= 1
        b = r0
        while b + 1 < H and col[b + 1]:
            b += 1
        total = col.sum()
        say('   %-8s x %.2f : column %4d, run through the centre line rows %d..%d = %d px = %.4f m ; all non-background pixels in the column %d px = %.4f m' % (tag, x, c, a, b, b - a + 1, (b - a + 1) / PPM, total, total / PPM))
        OUT['top_%s_%.2f' % (tag, x)] = dict(run_px=int(b - a + 1), run_m=float((b - a + 1) / PPM), all_px=int(total))

# ================================================================ 3. the chase: only the pods open against all stowed, left and right half
say('')
say('== 3. chase: "only the side pods open" against "all stowed": pixels whose colour differs, the left half and the right half of the picture separately (the car centre line y = 0 is the picture column 960)')
a, b = load('T038s1_chase_1_all_stowed'), load('T038s1_chase_2_Z3_only')
d = (np.abs(a - b) > 0).any(axis=2)
left, right = int(d[:, :960].sum()), int(d[:, 960:].sum())
say('   total %d px ; left half (columns 0..959) %d px ; right half (columns 960..1919) %d px ; target >= 800 on each side' % (d.sum(), left, right))
OUT['pods_only'] = dict(total=int(d.sum()), left=left, right=right)
ma, mb = mask(a), mask(b)
say('   of which the silhouette differs: %d px (left %d, right %d)' % ((ma != mb).sum(), (ma != mb)[:, :960].sum(), (ma != mb)[:, 960:].sum()))
say('   result: %s' % ('both sides >= 800' if left >= 800 and right >= 800 else 'NOT reached on at least one side'))

# ================================================================ 4. see-through check: background-coloured pixels inside given design rectangles, all deployed
say('')
say('== 4. see-through check (all deployed): background-coloured pixels inside a design rectangle, side view (orthographic, reliable) and chase (perspective, other parts hide or show things: reference only)')
msd = mask(load('T038s1_side_ortho_deployed'))
rects = {
    'under the hood cheeks (x 1.080..1.540, z 0.207..0.246)': (1.080, 1.540, 0.207, 0.246),
    'under the intake tower (x 1.582..1.658, z 0.225..0.240; the tower bottom is 0.225, the platform top 0.235)': (1.582, 1.658, 0.225, 0.240),
    'between the rear wing and its base (x 1.945..2.045, z 0.262..0.3245)': (1.945, 2.045, 0.262, 0.3245),
}
for label, (x0, x1, z0, z1) in rects.items():
    # in the side picture the nose (x 0) is on the left: a larger design x is a LARGER column
    c0, c1 = int(np.ceil(side_col(x0))), int(np.floor(side_col(x1)))
    r0, r1 = int(np.ceil(side_row(z1))), int(np.floor(side_row(z0)))
    assert c0 < c1 and r0 < r1, (label, c0, c1, r0, r1)
    sub = ~msd[r0:r1, c0:c1]
    say('   side  %-95s : picture columns %d..%d rows %d..%d (%d px), background pixels %d' % (label, c0, c1 - 1, r0, r1 - 1, sub.size, sub.sum()))
    OUT['seethrough_side ' + label] = dict(bg_px=int(sub.sum()), area=int(sub.size))
    if sub.sum() > 0:
        rws = np.where(sub.any(axis=1))[0] + r0
        cls = np.where(sub.any(axis=0))[0] + c0
        per_row = {int(r_): int(sub[r_ - r0].sum()) for r_ in rws}
        # design x of a column: x = X_OFFSET + (column - origin column) / PPM  (the nose is on the left: a larger column is a larger x)
        say('         where: rows %d..%d (z %.4f..%.4f), columns %d..%d (x %.4f..%.4f) ; background pixels per row: min %d, max %d over %d rows' % (
            rws.min(), rws.max(), (SIDE_O[1] - rws.max() - 1) / PPM, (SIDE_O[1] - rws.min()) / PPM, cls.min(), cls.max(),
            P.X_OFFSET + (cls.min() - SIDE_O[0]) / PPM, P.X_OFFSET + (cls.max() + 1 - SIDE_O[0]) / PPM, min(per_row.values()), max(per_row.values()), len(per_row)))
        band = {'rows with background': (rws.min(), rws.max())}
        say('         the end plates (x 1.930..2.060) hide z 0.278..0.350 in the side view; the base top is z 0.262: rows between %d and %d are z 0.262..0.278' % (int(np.ceil(side_row(0.278))), int(np.floor(side_row(0.262)))))
# the chase projection
import math
eye = np.array(P.to_car((3.70, 0.0, 0.75)))
tgt = np.array(P.to_car((1.20, 0.0, 0.15)))
fwd = (tgt - eye) / np.linalg.norm(tgt - eye)
right_v = np.cross(fwd, np.array([0.0, 0.0, 1.0]))
right_v /= np.linalg.norm(right_v)
upv = np.cross(right_v, fwd)
f_px = (H / 2) / math.tan(math.radians(20.0))


def proj(p):
    dd = np.asarray(p) - eye
    return W / 2 + f_px * (dd @ right_v) / (dd @ fwd), H / 2 - f_px * (dd @ upv) / (dd @ fwd)


mc = mask(load('T038s1_chase_7_all_deployed'))
for label, (x0, x1, z0, z1) in rects.items():
    pts = [proj(P.to_car((x, y, z))) for x in (x0, x1) for y in (-0.06, 0.0, 0.06) for z in (z0, z1)]
    pts = np.array(pts)
    c0, c1 = int(np.ceil(pts[:, 0].min())), int(np.floor(pts[:, 0].max()))
    r0, r1 = int(np.ceil(pts[:, 1].min())), int(np.floor(pts[:, 1].max()))
    sub = ~mc[r0:r1, c0:c1]
    say('   chase %-95s : bounding box of the projected corners (|y| <= 0.06) columns %d..%d rows %d..%d (%d px), background pixels %d  (reference only)' % (label, c0, c1 - 1, r0, r1 - 1, sub.size, sub.sum()))
    OUT['seethrough_chase ' + label] = dict(bg_px=int(sub.sum()), area=int(sub.size))

# ================================================================ 5. the rear view
say('')
say('== 5. rear view, all deployed (850 px/m, the image right is the car\'s -y): widths of the tail, the deck and the rear wing')
mr = mask(load('T038s1_rear_ortho_deployed'))


def runs(row):
    r = mr[row]
    out, start = [], None
    for i, v in enumerate(r):
        if v and start is None:
            start = i
        if not v and start is not None:
            out.append((start, i - 1))
            start = None
    if start is not None:
        out.append((start, len(r) - 1))
    return out


def row_of(z):
    return int(np.floor(REAR_O[1] - PPM * z))


for label, z in (('rear wing plate (z 0.340)', 0.340), ('deck (z 0.163)', 0.163), ('tail shell rear face, lower part (z 0.120)', 0.120), ('tail shell rear face, near the lower edge (z 0.110)', 0.110)):
    rr = row_of(z)
    rs = runs(rr)
    desc = ', '.join('columns %d..%d = %d px = %.4f m' % (a_, b_, b_ - a_ + 1, (b_ - a_ + 1) / PPM) for a_, b_ in rs)
    say('   %-52s row %d : %d runs: %s' % (label, rr, len(rs), desc))
    OUT['rear ' + label] = [[int(a_), int(b_)] for a_, b_ in rs]
c = int(REAR_O[0])
col = mr[:, c]
rows = np.where(col)[0]
runs_c = []
st = None
for i, v in enumerate(col):
    if v and st is None:
        st = i
    if not v and st is not None:
        runs_c.append((st, i - 1))
        st = None
say('   the centre column %d: vertical runs (rows -> z): %s' % (c, ', '.join('%d..%d (z %.4f..%.4f)' % (a_, b_, (REAR_O[1] - b_ - 1) / PPM, (REAR_O[1] - a_) / PPM) for a_, b_ in runs_c)))
(DATA / 'measure2.txt').write_text('\n'.join(lines), encoding='utf-8')
(DATA / 'measure2.json').write_text(json.dumps(OUT, indent=1, default=float), encoding='utf-8')
