"""step1_pixels_v7.py -- T-035r1 step 1: measurements on the 1920x1080 flat pictures at 1:1 pixels (no resampling).  Run:  python tools/blender/step1_pixels_v7.py
Background colour #3A3F4A (58, 63, 74).  Pixel values are read from the PNG files.  The only geometry used is the element index range (z extent of every element, from the exported solids via
t035r1_step1_rows.json) to decide WHICH element a coloured pixel run belongs to, and the expected values that each line prints next to the measurement.

Mappings (orthographic, nose to the image LEFT in the side and the top pictures):
  side crop   column = 960 + (1.325 - x) * 2000 ; row = 540 + (0.080 - z) * 2000
  side whole  column = 960 + (0.575 - x) * 1000 ; row = 540 + (0.150 - z) * 1000
  top         column = 960 + (cx - x) * s       ; row = 540 - y * s        (the image UP is +y = the car's left; checked on the asymmetric DISC_FR block, which sits at -y and shows in the lower half)
  front       column = 960 - y * s?  measured below (the sign is checked on the picture, see the print)
"""
import json
from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SH = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
BG = np.array([58, 63, 74])
OUT = []


def load(name):
    return np.asarray(Image.open(SH / ('T035r1s1_' + name + '.png')).convert('RGB')).astype(int)


def is_bg(img):
    return (np.abs(img - BG) <= 1).all(axis=2)


def runs(m):
    out = []
    i = 0
    n = len(m)
    while i < n:
        if m[i]:
            j = i
            while j < n and m[j]:
                j += 1
            out.append((i, j - i))
            i = j
        else:
            i += 1
    return out


def say(s):
    print(s)
    OUT.append(s)


rows = json.loads((ROOT / 't035r1_step1_rows.json').read_text(encoding='utf-8'))['rows']
S = 2000.0
CX, CZ = 1.325, 0.080
col = lambda x: 960 + (CX - x) * S
row = lambda z: 540 + (CZ - z) * S
xof = lambda c: CX - (c + 0.5 - 960) / S
zof = lambda r: CZ - (r + 0.5 - 540) / S

img = load('wing_side_crop_flat')
bg = is_bg(img)
say('== 1. wing_side_crop_flat, 2000 px/m: column = 960 + (1.325 - x)*2000 ; row = 540 + (0.080 - z)*2000')
# The elements are laid out ALONG x (a chord-wise row), so a slot is the background strip between the TRAILING edge of element k and the LEADING edge of element k+1: on a horizontal scan line through
# both elements the order is  [element k+1][background][element k]  (the nose runs forward).  Scan every row of the band where the two elements are both present (the rows of their own thickness)
# and report the narrowest horizontal run of pure background (58,63,74) that lies between the two elements, with its coordinates.  Elements are told apart by the exact colour run that touches the strip.
slot_res = []
for k in range(4):
    xt_k, xl_k1 = rows[k]['x_te'], rows[k + 1]['x_le']
    c_lo, c_hi = int(col(xl_k1)) - 40, int(col(xt_k)) + 40               # columns around the strip
    # rows where element k (its rear end) and element k+1 (its front end) are both near: the union of their z ranges
    r_top = int(row(max(rows[k]['zmax'], rows[k + 1]['zmax']))) - 2
    r_bot = int(row(min(rows[k]['zmin'], rows[k + 1]['zmin']))) + 2
    vals = []
    for r in range(r_top, r_bot + 1):
        line = bg[r, c_lo:c_hi]
        for s0, n in runs(line):
            a, b = c_lo + s0, c_lo + s0 + n - 1
            # a slot run is enclosed by non-background on both sides inside the window and not at its edge
            if s0 > 0 and s0 + n < len(line) and not bg[r, a - 1] and not bg[r, b + 1] and n < 60:
                vals.append((n, r, a))
    if vals:
        n, r, a = min(vals)
        mx = max(vals)
        say('slot %d (between element %d, rear end x = %.4f, and element %d, front end x = %.4f): %d scan rows carry an enclosed background run; narrowest %d px at row %d columns %d..%d (x = %.4f..%.4f m, z = %.4f m) ; widest %d px at row %d' %
            (k + 1, k + 1, xt_k, k + 2, xl_k1, len(vals), n, r, a, a + n - 1, xof(a + n - 1), xof(a), zof(r), mx[0], mx[1]))
        slot_res.append((k + 1, n, a, r))
    else:
        say('slot %d: no scan row carries a background run enclosed between the two elements -> NOT READABLE' % (k + 1))
        slot_res.append((k + 1, 0, None, None))
say('slots >= 3 px: %s' % [(i, n >= 3) for (i, n, _, _) in slot_res])

say('-- trailing edges read from the picture: the rear-most (largest column) pixel of each element; an element is told apart by the z range of its own pixels (rows of the read-back z extent)')
for k, r in enumerate(rows):
    rlo, rhi = int(row(r['zmax'])) - 1, int(row(r['zmin'])) + 1
    best = None
    for rr_ in range(max(0, rlo), min(1080, rhi) + 1):
        nb = np.where(~bg[rr_, :])[0]
        # the element's own pixels: columns inside [col(x_le), col(x_te)] +- 3
        cand = [c for c in nb if col(r['x_le']) - 3 <= c <= col(r['x_te']) + 3]
        if cand:
            cmax = max(cand)
            if best is None or cmax > best[0]:
                best = (cmax, rr_)
    if best:
        say('element %d trailing edge: rear-most pixel column %d (row %d) -> x = %.4f m ; read-back %.4f m ; difference %+.2f mm' % (k + 1, best[0], best[1], xof(best[0]), r['x_te'], (xof(best[0]) - r['x_te']) * 1000))
    else:
        say('element %d trailing edge: not readable' % (k + 1))

say('== 2. nose high, wing low (side pictures)')
side = load('side_ortho_flat')
bs = is_bg(side)
for xq in (1.30, 1.20):
    c = int(round(960 + (0.575 - xq) * 1000))
    rr = runs(~bs[:, c])
    say('whole side 1000 px/m, x = %.2f (column %d): non-background runs (start row, length) %s' % (xq, c, rr))
    c2 = int(round(col(xq)))
    rr2 = runs(~bg[:, c2])
    say('wing crop 2000 px/m, x = %.2f (column %d): non-background runs %s ; nose top row %d = z %.4f ; wing-group top (second run) row %s' % (xq, c2, rr2, rr2[0][0], zof(rr2[0][0]), rr2[1][0] if len(rr2) > 1 else 'none (the wing is behind/under the nose run)'))
    if len(rr2) > 1:
        say('   nose top z %.4f ; wing group top z %.4f ; nose above the wing by %.1f mm' % (zof(rr2[0][0]), zof(rr2[1][0]), (zof(rr2[0][0]) - zof(rr2[1][0])) * 1000))
for name in ('side_ortho_flat', 'top_ortho_flat'):
    im = load(name)
    b = is_bg(im)
    cols = np.where((~b).any(axis=0))[0]
    say('%s: front-most (leftmost) non-background column %d -> x = %.4f m (the nose tip is x = 1.5000; 1 px = 1 mm)' % (name, cols.min(), 0.575 + (960 - cols.min() - 0.5) / 1000.0))

say('== 3. top picture (1400 px/m, column = 960 + (1.325 - x)*1400, image UP = +y): the five wing strips and their tips')
top = load('wing_top_crop_1400_flat')
bt = is_bg(top)
S4 = 1400.0
rim = (np.abs(top - np.array([0xC9, 0xCD, 0xD2])) <= 2).all(axis=2)
yr = np.where(rim.any(axis=1))[0]
say('Rim_Steel block (DISC_FR, car right = -y): rows %s..%s -> %s' % (yr.min() if len(yr) else None, yr.max() if len(yr) else None, 'lower half: the image DOWN is -y, row = 540 - y*1400' if len(yr) and yr.mean() > 540 else 'upper half -> the car right (-y) is UP, the image DOWN is +y: row = 540 + y*1400'))
ycoord = lambda r: (r + 0.5 - 540) / S4          # the image DOWN is +y (the camera is rotated 180 degrees: the nose at the image left, the car's right side (-y) in the upper half)
col4 = lambda x: 960 + (CX - x) * S4
SPAN_HALF = (0.340, 0.325, 0.310, 0.295, 0.280)
step_res = []
# Colour does not tell the elements apart (Front_Scarlet is also the colour of the vanes and the end plates, the red of the flap is the body red).  The elements do not overlap in x (7-8 mm of empty x between neighbours),
# so every element owns a column range [x_te .. x_le].  Inside that range, look at the rows with |y| > 0.22 only (row < 232 or row > 848): nothing but the wing tips and the end plates (element 1) lives there at these x.
r_hi, r_lo = int(540 - 0.22 * S4), int(540 + 0.22 * S4)
for k, r in enumerate(rows):
    c0, c1 = int(np.ceil(col4(r['x_le']))) + 3, int(np.floor(col4(r['x_te']))) - 3
    up_tip, dn_tip, used = [], [], 0
    for c in range(c0, c1 + 1):
        up = np.where(~bt[:r_hi, c])[0]
        dn = np.where(~bt[r_lo:, c])[0]
        if len(up) and len(dn):
            up_tip.append(up.min()); dn_tip.append(r_lo + dn.max()); used += 1
    if used:
        u, d = float(np.median(up_tip)), float(np.median(dn_tip))
        hs = 0.5 * abs(ycoord(d) - ycoord(u))
        say('element %d: x %.4f..%.4f = columns %d..%d (%d columns read): the strip reaches row %d (y = %+.4f m) at the top and row %d (y = %+.4f m) at the bottom -> half span %.4f m ; expected %.3f ; difference %+.1f mm' %
            (k + 1, r['x_te'], r['x_le'], c0, c1, used, u, ycoord(u), d, ycoord(d), hs, SPAN_HALF[k], (hs - SPAN_HALF[k]) * 1000))
        step_res.append((k + 1, hs))
    else:
        say('element %d: no non-background pixel with |y| > 0.22 on its own columns (a tip at |y| %.3f must be there) -> NOT READABLE' % (k + 1, SPAN_HALF[k]))
if step_res:
    say('half spans read: %s ; strictly decreasing from element 1 to 5: %s' % ([round(float(v), 4) for _, v in step_res], all(step_res[i][1] > step_res[i + 1][1] for i in range(len(step_res) - 1))))
# the gaps between strips seen from above: background columns between two strips at the row y = 0.15 (row 540 - 0.15*1400 = 330)
r_probe = int(540 - 0.15 * S4)
rr = runs(bt[r_probe, :])
say('top view, row %d (y = +0.150): background runs (start column, length) %s' % (r_probe, [(a, n) for a, n in rr if 700 < a < 1300]))

say('== 4. front view with the full steering lock (+0.4636 rad), 1700 px/m: column = 960 + y*1700 (the car left is the image RIGHT), row = 540 + (0.17 - z)*1700')
fr = load('front_ortho_steer_flat')
bf = is_bg(fr)
S5 = 1700.0
yof = lambda c: (c + 0.5 - 960) / S5
BLACK = (np.abs(fr - np.array([29, 29, 30])) <= 0).all(axis=2)
SCAR = (np.abs(fr - np.array([122, 10, 15])) <= 0).all(axis=2)
# the wing is told from the tyres by its OWN colours: the dark red (elements 1-4, the end plates) and the body red of the flap; the tyres are black.  Rows of the wing group: z 0.022 .. 0.070.
r_w0, r_w1 = int(540 + (0.17 - 0.070) * S5), int(540 + (0.17 - 0.022) * S5)
cw = np.where(SCAR[r_w0:r_w1 + 1, :].any(axis=0))[0]
RED5 = (np.abs(fr - np.array([215, 38, 46])) <= 0).all(axis=2)
cf = np.where(RED5[r_w0:r_w1 + 1, :].any(axis=0))[0]
r_t0, r_t1 = int(540 + (0.17 - 0.200) * S5), int(540 + (0.17 - 0.100) * S5)
cols_blk = np.where(BLACK[r_t0:r_t1 + 1, :].any(axis=0))[0]
lt, rt = cols_blk.min(), cols_blk.max()
say('wing rows %d..%d, dark red pixels (elements 1-4 and the end plates): columns %d..%d -> y = %+.4f .. %+.4f m ; half width %.4f m (the widest wing point, the end-plate outer face; the element-1 tip is 0.340)' % (r_w0, r_w1, cw.min(), cw.max(), yof(cw.min()), yof(cw.max()), 0.5 * (yof(cw.max()) - yof(cw.min()))))
say('wing rows, body-red pixels (the flap = element 5): columns %d..%d -> half width %.4f m ; expected 0.280' % (cf.min(), cf.max(), 0.5 * (yof(cf.max()) - yof(cf.min()))))
say('tyre rows %d..%d (z 0.200..0.100), black pixels: columns %d..%d -> outer tyre edges y = %+.4f and %+.4f m (steered +0.4636 rad; analytic %.4f, unsteered 0.3485)' % (r_t0, r_t1, lt, rt, yof(lt), yof(rt), 0.3 + 0.0485 * np.cos(0.4636) + 0.114 * np.sin(0.4636)))
ww = yof(cw.max()) - yof(cw.min()); wt = yof(rt) - yof(lt)
say('front wing full width %.4f m < distance between the outer tyre edges %.4f m : %s ; margin on each side %.1f mm / %.1f mm ; against the UNSTEERED outer face 2 x 0.3485 = 0.6970 m the wing is %.1f mm narrower' % (ww, wt, ww < wt, (yof(cw.min()) - yof(lt)) * 1000, (yof(rt) - yof(cw.max())) * 1000, (0.697 - ww) * 1000))
(ROOT / 't035r1s1_pixels.txt').write_text('\n'.join(OUT), encoding='utf-8')
