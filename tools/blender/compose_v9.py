"""compose_v8.py -- T-037 item 4: builds the 24 finished pictures from the raw renders in t037_pics/raw (PIL, no resampling: pictures are cropped and placed, never scaled).
Run (repo root):  python tools/blender/compose_v8.py
Outputs go to unity/Q18_Unity/Assets/Art/Test/shots/T038s1_*.png and docs/receipts/T-038-step1-data/pictures.json (px per metre, pixel of the physical rear axle centre or 'outside the picture', per picture).
"""
import json
import shutil
import numpy as np
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / 't037_pics/raw'
SHOTS = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
DATA = ROOT / 'docs/receipts/T-038-step1-data'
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


# ---------------------------------------------------------------- 1. the eight main pictures (copied as they are)
for tag in ('stowed', 'deployed'):
    for view in ('side', 'top', 'front', 'rear'):
        n = 'T038s1_%s_ortho_%s' % (view, tag)
        shutil.copy(RAW / (n + '.png'), SHOTS / (n + '.png'))
        note(n, 850, origin_text(res[n]['origin_physical_rear_axle']), 'nose at the image left in side and top; top: the right side of the car (-y) is the upper half; front: the left side of the car is the right of the picture; rear: the left side of the car is the left of the picture')

# ---------------------------------------------------------------- 2. side_compare: stowed (top half) over deployed (bottom half), the same scale and the same columns, 540 rows each
ROW0, ROWN = 160, 540
a = load('T038s1_side_ortho_stowed').crop((0, ROW0, W, ROW0 + ROWN))
b = load('T038s1_side_ortho_deployed').crop((0, ROW0, W, ROW0 + ROWN))
c = canvas()
c.paste(a, (0, 0))
c.paste(b, (0, ROWN))
c.save(SHOTS / 'T038s1_side_compare.png')
ox = res['T038s1_side_ortho_stowed']['origin_physical_rear_axle']
note('T038s1_side_compare', 850, 'upper half: %s ; lower half: %s' % ([ox[0], ox[1] - ROW0], [ox[0], ox[1] - ROW0 + ROWN]), 'upper = all stowed, lower = all deployed, rows %d..%d of each side picture, wheel centres are on the same columns' % (ROW0, ROW0 + ROWN - 1))

# ---------------------------------------------------------------- 3. chase: seven states + the silhouette overlay
for n in ['1_all_stowed', '2_Z3_only', '3_Z3_Z4', '4_Z1_only', '5_Z1_Z3_Z4', '6_Z4_Z5', '7_all_deployed']:
    name = 'T038s1_chase_' + n
    shutil.copy(RAW / (name + '.png'), SHOTS / (name + '.png'))
    note(name, None, origin_text(res[name]['origin_physical_rear_axle']), 'perspective, camera at design (3.70, 0, 0.75) looking at (1.20, 0, 0.15), vertical field of view 40 degrees: no px per metre')
s0 = np.asarray(load('T038s1_chase_1_all_stowed')).astype(int)
s1 = np.asarray(load('T038s1_chase_7_all_deployed')).astype(int)
m0 = (np.abs(s0 - np.array(BG)) > 0).any(axis=2)
m1 = (np.abs(s1 - np.array(BG)) > 0).any(axis=2)
out = np.zeros((H, W, 3), dtype=np.uint8)
out[:] = BG
out[m0 & m1] = (120, 124, 132)               # in both
out[m0 & ~m1] = (80, 140, 255)               # only stowed
out[~m0 & m1] = (255, 160, 60)               # only deployed
Image.fromarray(out).save(SHOTS / 'T038s1_chase_silhouette_overlay.png')
note('T038s1_chase_silhouette_overlay', None, 'see the chase pictures', 'grey = silhouette pixel in both states, blue = only all stowed, orange = only all deployed')
overlap_stats = dict(stowed=int(m0.sum()), deployed=int(m1.sum()), both=int((m0 & m1).sum()), only_stowed=int((m0 & ~m1).sum()), only_deployed=int((~m0 & m1).sum()))

# ---------------------------------------------------------------- 4. one mechanism close-up per zone: stowed | half | deployed, side by side, 640 x 720 each, centred vertically
for z in ('Z1', 'Z2', 'Z3', 'Z4', 'Z5'):
    c = canvas()
    for k, tag in enumerate(('stowed', 'half', 'deployed')):
        im = load('T038s1_zone_%s_%s' % (z, tag))
        c.paste(im, (k * 640, 180))
    name = 'T038s1_zone_%s_mechanism' % z
    c.save(SHOTS / (name + '.png'))
    px = {'Z1': 700, 'Z2': 2200, 'Z3': 780, 'Z4': 880, 'Z5': 1500}[z]
    note(name, px, 'cells of 640 x 720 at rows 180..899; origin per cell: ' + str([res['T038s1_zone_%s_%s' % (z, t)]['origin_physical_rear_axle'] for t in ('stowed', 'half', 'deployed')]), 'left = stowed, middle = half way (s = 0.5), right = deployed; only the moving parts of this zone move')

# ---------------------------------------------------------------- 5. v7 against r1, both deployed, the same scale, the rear wheel centres on the same column; r1 on top, v7 below
a = load('T038s1_v7v8_v8').crop((0, ROW0, W, ROW0 + ROWN))
b = load('T038s1_v7v8_v7').crop((0, ROW0, W, ROW0 + ROWN))
c = canvas()
c.paste(a, (0, 0))
c.paste(b, (0, ROWN))
c.save(SHOTS / 'T038s1_v7_v8_side.png')
note('T038s1_v7_v8_side', 850, 'see note', 'upper = r1 (q18_car_v8r1) all deployed (the file name keeps the T-037 name v7_v8), lower = v7 (q18_car_v7.obj) with FW_FLAP 0.3, RW_FLAP 0.698, DIFF_FLAP 0.25 rad, shifted so that its rear wheel centre is on the rear wheel centre of r1; the louvres are not turned; the turning signs were taken from the handoff wording, not checked against the Three.js code')

# ---------------------------------------------------------------- 6. the chase picture of v8 all deployed next to r1 all deployed: v8 on the left, r1 on the right, each cropped to the middle 960 columns of its own 1920 picture (no scaling)
va = load('T038s1_chase_v8_deployed_raw').crop((480, 0, 1440, H))
vb = load('T038s1_chase_7_all_deployed').crop((480, 0, 1440, H))
c = canvas()
c.paste(va, (0, 0))
c.paste(vb, (960, 0))
c.save(SHOTS / 'T038s1_chase_v8_vs_r1.png')
note('T038s1_chase_v8_vs_r1', None, 'see the chase pictures', 'left = v8 all deployed (q18_car_v8, T-037), right = r1 all deployed; the same chase camera; each half is the middle 960 columns (480..1439) of its own 1920 x 1080 picture, cut, not scaled; the car lies about at the middle of each half')

(DATA / 'pictures.json').write_text(json.dumps(dict(pictures=META, chase_overlap=overlap_stats), indent=1), encoding='utf-8')
print('pictures: %d' % len(META))
print('chase overlap', overlap_stats)
