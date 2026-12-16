"""measure_v8.py -- T-037 item 4, part 7: pixel measurements on the finished pictures (1:1 pixels, no resampling).  Run (repo root):  python tools/blender/measure_v8.py
Everything printed here is MEASURED on the PNG files; what a human sees in a picture is written separately (in the receipt), never mixed with these numbers.
Writes docs/receipts/T-038-step1-data/measure.txt and measure.json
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
import tri_tools_v8 as T

ROOT = HERE.parents[1]
SHOTS = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
RAW = ROOT / 't037_pics/raw'
DATA = ROOT / 'docs/receipts/T-038-step1-data'
BG = np.array([58, 63, 74])
W, H = 1920, 1080
res = json.loads((RAW / 'render_result.json').read_text(encoding='utf-8'))
LINES = []
OUT = {}


def say(s):
    print(s)
    LINES.append(s)


def load(path):
    return np.asarray(Image.open(path).convert('RGB')).astype(int)


def mask(img):
    return (np.abs(img - BG) > 0).any(axis=2)


# ================================================================ 1. side view, all deployed (the raw render at 850 px/m)
say('== 1. side view, all deployed (T038s1_side_ortho_deployed.png, 850 px/m)')
img = load(SHOTS / 'T038s1_side_ortho_deployed.png')
m = mask(img)
cols = np.where(m.any(axis=0))[0]
rows = np.where(m.any(axis=1))[0]
L_px, H_px = cols.max() - cols.min() + 1, rows.max() - rows.min() + 1
say('non-background columns %d..%d -> length %d px = %.4f m ; rows %d..%d -> height %d px = %.4f m' % (cols.min(), cols.max(), L_px, L_px / 850, rows.min(), rows.max(), H_px, H_px / 850))
say('length / height read from the picture: %.3f (the model: 2.115 / 0.3555 = %.3f; the instruction expects about 5.94)' % (L_px / H_px, 2.115 / 0.3555))
fw, rw = res['T038s1_side_ortho_deployed']['front_wheel_centre_left'], res['T038s1_side_ortho_deployed']['rear_wheel_centre_left']
say('wheel centres (projected from the model, not read from pixels): columns %.1f and %.1f -> wheelbase %.1f px = %.4f m ; wheelbase / length (picture) = %.4f (instruction 0.640)' % (fw[0], rw[0], rw[0] - fw[0], (rw[0] - fw[0]) / 850, (rw[0] - fw[0]) / L_px))
# wheel diameter read from the picture: the tallest column of the rear wheel region at the wheel centre column
c = int(round(rw[0]))
col = np.where(m[:, c])[0]
say('column through the rear wheel centre (%d): non-background rows %d..%d -> %.1f px = %.4f m (this column also contains the car body above the wheel; the wheel diameter 0.271 m = %.1f px is read from the model)' % (c, col.min(), col.max(), col.max() - col.min() + 1, (col.max() - col.min() + 1) / 850, 0.271 * 850))
OUT['side_deployed'] = dict(length_px=int(L_px), height_px=int(H_px), length_over_height=float(L_px / H_px))

# ================================================================ 2. chase: the regions where stowed and deployed differ
say('')
say('== 2. chase pictures (perspective, vertical field of view 40 degrees)')
s0 = load(SHOTS / 'T038s1_chase_1_all_stowed.png')
s1 = load(SHOTS / 'T038s1_chase_7_all_deployed.png')
m0, m1 = mask(s0), mask(s1)
only_d = m1 & ~m0
say('silhouette pixels: stowed %d, deployed %d, both %d ; only deployed %d = %.2f %% of the deployed silhouette ; only stowed %d' % (m0.sum(), m1.sum(), (m0 & m1).sum(), only_d.sum(), 100 * only_d.sum() / m1.sum(), (m0 & ~m1).sum()))
# pixels whose COLOUR differs (the silhouette can stay the same while a part moves in front of another)
diff = (np.abs(s0 - s1) > 0).any(axis=2)
say('pixels whose colour differs between all stowed and all deployed: %d = %.2f %% of the deployed silhouette' % (diff.sum(), 100 * diff.sum() / m1.sum()))

# projection of design points into the chase picture (checked against the Blender projections of the probe points)
eye = np.array(P.to_car((3.70, 0.0, 0.75)))
tgt = np.array(P.to_car((1.20, 0.0, 0.15)))
fwd = (tgt - eye) / np.linalg.norm(tgt - eye)
right = np.cross(fwd, np.array([0.0, 0.0, 1.0]))
right /= np.linalg.norm(right)
upv = np.cross(right, fwd)
f_px = (H / 2) / math.tan(math.radians(20.0))


def project(pc):
    d = np.asarray(pc) - eye
    return W / 2 + f_px * (d @ right) / (d @ fwd), H / 2 - f_px * (d @ upv) / (d @ fwd)


chk = res['T038s1_chase_1_all_stowed']
for k, pt in (('nose_tip', P.to_car((0.0, 0.0, 0.07))), ('rear_wheel_centre_left', P.to_car((P.X_REAR_AXLE, 0.320, P.WHEEL_R))), ('front_wheel_centre_left', P.to_car((P.X_FRONT_AXLE, 0.320, P.WHEEL_R)))):
    u, v = project(pt)
    say('projection check %-24s mine (%.1f, %.1f)  Blender (%.1f, %.1f)' % (k, u, v, chk[k][0], chk[k][1]))


def region_rect(part_names):
    """screen rectangle of the union of the stowed and deployed bounding boxes of the parts (design coordinates -> car-local -> chase picture)"""
    parts, BY = PT.all_parts()
    pts = []
    for n in part_names:
        for s in (0.0, 1.0):
            mesh = PT.pose_of(n, {q.name: s for q in parts if not q.fixed}, BY)
            V = mesh[0]
            lo, hi = V.min(axis=0), V.max(axis=0)
            for x in (lo[0], hi[0]):
                for y in (lo[1], hi[1]):
                    for z in (lo[2], hi[2]):
                        pts.append(project(P.to_car((x, y, z))))
    pts = np.array(pts)
    return int(max(0, pts[:, 0].min())), int(min(W, pts[:, 0].max())) + 1, int(max(0, pts[:, 1].min())), int(min(H, pts[:, 1].max())) + 1


regions = {'rear wing (Z5A)': ['Z5A'], 'hood + halo + roof bump (Z4A, Z4B, Z4C)': ['Z4A', 'Z4B', 'Z4C'], 'side pods (Z3A, Z3B, both sides)': ['Z3A_L', 'Z3A_R', 'Z3B_L', 'Z3B_R']}
for label, names in regions.items():
    x0, x1, y0, y1 = region_rect(names)
    sub_silh = (m0[y0:y1, x0:x1] != m1[y0:y1, x0:x1]).sum()
    sub_col = diff[y0:y1, x0:x1].sum()
    say('region %-44s screen rectangle columns %d..%d rows %d..%d : silhouette differs in %d px, colour differs in %d px, deployed silhouette inside the rectangle %d px -> colour difference %.1f %% of it' % (label, x0, x1, y0, y1, sub_silh, sub_col, m1[y0:y1, x0:x1].sum(), 100 * sub_col / max(1, m1[y0:y1, x0:x1].sum())))
    OUT['region ' + label] = dict(silhouette_diff=int(sub_silh), colour_diff=int(sub_col), deployed_px=int(m1[y0:y1, x0:x1].sum()))

# ================================================================ 3. chase seven states: adjacent pairs
say('')
say('== 3. chase: the seven states, adjacent pairs (pixels whose colour differs)')
names = ['1_all_stowed', '2_Z3_only', '3_Z3_Z4', '4_Z1_only', '5_Z1_Z3_Z4', '6_Z4_Z5', '7_all_deployed']
imgs = [load(SHOTS / ('T038s1_chase_%s.png' % n)) for n in names]
for i in range(6):
    d = (np.abs(imgs[i] - imgs[i + 1]) > 0).any(axis=2)
    sil = (mask(imgs[i]) != mask(imgs[i + 1])).sum()
    say('%-16s -> %-16s : %6d px differ in colour (%.2f %% of the deployed silhouette), %6d px differ in silhouette' % (names[i], names[i + 1], d.sum(), 100 * d.sum() / m1.sum(), sil))
    OUT['pair %s -> %s' % (names[i], names[i + 1])] = dict(colour=int(d.sum()), silhouette=int(sil))

# ================================================================ 4. top view: width along x
say('')
say('== 4. top view, all deployed (nose to the image left, 850 px/m): width of the silhouette per column')
t = mask(load(SHOTS / 'T038s1_top_ortho_deployed.png'))
wid = t.sum(axis=0)
cols = np.where(wid > 0)[0]
# design x of a column: the image right is -X (car-local) = +x (design); the picture centre (column 960) is the middle of the car's length, design x = 1.0575
xd = lambda c: 0.5 * P.C_LEN + (c + 0.5 - 960) / 850
cmax = int(np.argmax(wid))
say('widest column %d (design x %.3f): %d px = %.4f m (the model: 0.750 at the rear wheels, 0.750 at the front wheels)' % (cmax, xd(cmax), wid[cmax], wid[cmax] / 850))
for label, xr in (('nose tip', (0.0, 0.02)), ('nose x 0.10', (0.10, 0.11)), ('front wing x 0.15', (0.15, 0.16)), ('front wheels x 0.42', (0.42, 0.43)), ('tub x 1.10', (1.10, 1.11)), ('side pods x 1.30', (1.30, 1.31)), ('rear wheels x 1.77', (1.77, 1.78)), ('rear wing x 1.85', (1.85, 1.86)), ('tail x 2.10', (2.10, 2.11))):
    c0 = int(round(960 + (xr[0] - 0.5 * P.C_LEN) * 850))
    say('   %-20s column %4d: width %4d px = %.3f m' % (label, c0, wid[c0], wid[c0] / 850))
narrow = [(wid[c], c) for c in cols if wid[c] > 0]
say('narrowest column of the whole silhouette: %d px at column %d (design x %.3f) ; the first non-background column is %d (design x %.3f, the nose tip): width there %d px' % (min(narrow)[0], min(narrow)[1], xd(min(narrow)[1]), cols.min(), xd(cols.min()), wid[cols.min()]))
OUT['top'] = dict(widest_col=cmax, widest_px=int(wid[cmax]))
(DATA / 'measure.txt').write_text('\n'.join(LINES), encoding='utf-8')
(DATA / 'measure.json').write_text(json.dumps(OUT, indent=1, default=float), encoding='utf-8')
