"""compose_v10.py -- T-038 step 1 item 4: builds the 21 finished pictures from the raw renders in t037_pics/raw (PIL, no resampling: pictures are cropped and placed, never scaled).
Run (repo root):  python tools/blender/compose_v10.py
Outputs go to unity/Q18_Unity/Assets/Art/Test/shots/T038s2_*.png and docs/receipts/T-038-step2-data/pictures.json (px per metre, pixel of the physical rear axle centre or 'outside the picture', per picture).
The 21: side/top/rear x stowed/deployed (6), front deployed (1), side_compare (1), chase 7 states (7), chase silhouette overlay (1), mechanism close-ups Z1/Z3/Z5 (3), chase v9 against this version (1), top v9 against this version (1).
"""
import json
import shutil
import numpy as np
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / 't037_pics/raw'
SHOTS = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
DATA = ROOT / 'docs/receipts/T-038-step2-data'
BG = (58, 63, 74)
W, H = 1920, 1080
res = json.loads((RAW / 'render_result.json').read_text(encoding='utf-8'))
META = {}


def load(name):
    return Image.open(RAW / (name + '.png')).convert('RGB')


def canvas():
    return Image.new('RGB', (W, H), BG)


def note(name, px, origin_px, extra=''):
    META[name] = dict(px_per_m=px, origin_physical_rear_axle_px=origin_px, size=[W, H], note=extra)


def origin_text(pt, w=W, h=H):
    if 0 <= pt[0] < w and 0 <= pt[1] < h:
        return [round(pt[0], 1), round(pt[1], 1)]
    return 'outside the picture, extrapolated (%.1f, %.1f)' % (pt[0], pt[1])


# ---------------------------------------------------------------- 1. the seven main pictures (copied as they are)
for tag, views in (('stowed', ('side', 'top', 'rear')), ('deployed', ('side', 'top', 'rear', 'front'))):
    for view in views:
        n = 'T038s2_%s_ortho_%s' % (view, tag)
        shutil.copy(RAW / (n + '.png'), SHOTS / (n + '.png'))
        note(n, 850, origin_text(res[n]['origin_physical_rear_axle']), 'nose at the image left in side and top; top: the right side of the car (-y) is the upper half; front: the left side of the car is the right of the picture; rear: the left side of the car is the left of the picture')

# ---------------------------------------------------------------- 2. side_compare: stowed (top half) over deployed (bottom half), the same scale and the same columns, 540 rows each.
# T-038: the window of each half is chosen so that the car has the SAME empty margin above its highest pixel and below its lowest pixel (the tyres' bottom): measured on the picture, not taken from the design heights
ROWN = 540
a_full, b_full = load('T038s2_side_ortho_stowed'), load('T038s2_side_ortho_deployed')


def rows_of(img):
    m = (np.abs(np.asarray(img).astype(int) - np.array(BG)) > 0).any(axis=2)
    r = np.where(m.any(axis=1))[0]
    return int(r.min()), int(r.max())


def window(img):
    top, bot = rows_of(img)
    h = bot - top + 1
    margin = (ROWN - h) // 2
    return top - margin, top, bot, margin


r0a, ta, ba, ma = window(a_full)
r0b, tb, bb, mb = window(b_full)
a = a_full.crop((0, r0a, W, r0a + ROWN))
b = b_full.crop((0, r0b, W, r0b + ROWN))
c = canvas()
c.paste(a, (0, 0))
c.paste(b, (0, ROWN))
c.save(SHOTS / 'T038s2_side_compare.png')
ox = res['T038s2_side_ortho_stowed']['origin_physical_rear_axle']
note('T038s2_side_compare', 850, 'upper half: %s ; lower half: %s' % ([ox[0], round(ox[1] - r0a, 2)], [ox[0], round(ox[1] - r0b + ROWN, 2)]),
     'upper = all stowed: source rows %d..%d, the car occupies source rows %d..%d (margin above %d rows, below %d rows); lower = all deployed: source rows %d..%d, the car occupies source rows %d..%d (margin above %d, below %d); wheel centres are on the same columns' % (
         r0a, r0a + ROWN - 1, ta, ba, ta - r0a, r0a + ROWN - 1 - ba, r0b, r0b + ROWN - 1, tb, bb, tb - r0b, r0b + ROWN - 1 - bb))

# ---------------------------------------------------------------- 3. chase: seven states + the silhouette overlay
for n in ['1_all_stowed', '2_Z3_only', '3_Z3_Z4', '4_Z1_only', '5_Z1_Z3_Z4', '6_Z4_Z5', '7_all_deployed']:
    name = 'T038s2_chase_' + n
    shutil.copy(RAW / (name + '.png'), SHOTS / (name + '.png'))
    note(name, None, origin_text(res[name]['origin_physical_rear_axle']), 'perspective, camera at design (3.70, 0, 0.75) looking at (1.20, 0, 0.15), vertical field of view 40 degrees: no px per metre')
s0 = np.asarray(load('T038s2_chase_1_all_stowed')).astype(int)
s1 = np.asarray(load('T038s2_chase_7_all_deployed')).astype(int)
m0 = (np.abs(s0 - np.array(BG)) > 0).any(axis=2)
m1 = (np.abs(s1 - np.array(BG)) > 0).any(axis=2)
out = np.zeros((H, W, 3), dtype=np.uint8)
out[:] = BG
out[m0 & m1] = (120, 124, 132)
out[m0 & ~m1] = (80, 140, 255)
out[~m0 & m1] = (255, 160, 60)
Image.fromarray(out).save(SHOTS / 'T038s2_chase_silhouette_overlay.png')
note('T038s2_chase_silhouette_overlay', None, 'see the chase pictures', 'grey = silhouette pixel in both states, blue = only all stowed, orange = only all deployed')
overlap_stats = dict(stowed=int(m0.sum()), deployed=int(m1.sum()), both=int((m0 & m1).sum()), only_stowed=int((m0 & ~m1).sum()), only_deployed=int((~m0 & m1).sum()))

# ---------------------------------------------------------------- 4. one mechanism close-up per zone (Z1, Z3, Z5): stowed | half | deployed, side by side, 640 x 720 each, centred vertically
for z in ('Z1', 'Z3', 'Z5'):
    c = canvas()
    for k, tag in enumerate(('stowed', 'half', 'deployed')):
        c.paste(load('T038s2_zone_%s_%s' % (z, tag)), (k * 640, 180))
    name = 'T038s2_zone_%s_mechanism' % z
    c.save(SHOTS / (name + '.png'))
    px = {'Z1': 700, 'Z3': 780, 'Z5': 1500}[z]
    note(name, px, 'cells of 640 x 720 at rows 180..899; origin per cell: ' + str([res['T038s2_zone_%s_%s' % (z, t)]['origin_physical_rear_axle'] for t in ('stowed', 'half', 'deployed')]), 'left = stowed, middle = half way (s = 0.5), right = deployed; only the moving parts of this zone move')

# ---------------------------------------------------------------- 5. v9 against this version, all deployed: the same camera, v9 on the left and this version on the right
va = load('T038s2_chase_v9_deployed_raw').crop((480, 0, 1440, H))
vb = load('T038s2_chase_7_all_deployed').crop((480, 0, 1440, H))
c = canvas()
c.paste(va, (0, 0))
c.paste(vb, (960, 0))
c.save(SHOTS / 'T038s2_chase_v9_vs_v10.png')
note('T038s2_chase_v9_vs_v10', None, 'see the chase pictures', 'left = v9 (q18_car_v9, T-038 step 1) all deployed, right = this version all deployed; the same chase camera; each half is the middle 960 columns (480..1439) of its own 1920 x 1080 picture, cut, not scaled')
# top view, v9 on top and this version below: each cut to the rows that hold the car (the same rows for both so that the columns and the scale are comparable), 540 rows each
ta_img, tb_img = load('T038s2_top_v9_deployed_raw'), load('T038s2_top_ortho_deployed')
rr = [rows_of(ta_img), rows_of(tb_img)]
r_lo, r_hi = min(r[0] for r in rr), max(r[1] for r in rr)
mid = (r_lo + r_hi) // 2
y0 = mid - ROWN // 2
c = canvas()
c.paste(ta_img.crop((0, y0, W, y0 + ROWN)), (0, 0))
c.paste(tb_img.crop((0, y0, W, y0 + ROWN)), (0, ROWN))
c.save(SHOTS / 'T038s2_top_v9_vs_v10.png')
note('T038s2_top_v9_vs_v10', 850, 'upper half source rows %d..%d of the v9 top picture, lower half the same rows of this version; the origin of the physical rear axle at (1418.6, %.1f) in both halves (upper), (1418.6, %.1f) (lower)' % (y0, y0 + ROWN - 1, 540.0 - y0, 540.0 - y0 + ROWN),
     'upper = v9 all deployed (q18_car_v9), lower = this version all deployed; nose at the left; the same scale 850 px/m; the same window rows in both so that the car outlines can be compared')

(DATA / 'pictures.json').write_text(json.dumps(dict(pictures=META, chase_overlap=overlap_stats), indent=1), encoding='utf-8')
print('pictures: %d' % len(META))
print('chase overlap', overlap_stats)
