"""measure_fix1_v10.py -- T-038 step 2, correction 1, part 4: the pictures of the DELIVERED car against the original pictures, and the readings of the instruction.
usage (repo root):  python tools/blender/measure_fix1_v10.py <new pictures dir (raw)> <original pictures dir (shots)> <output text file>
The 10 new pictures are fix1_{side,top,rear,chase}_{stowed,deployed}.png, fix1_rear_pods_only.png, fix1_chase_pods_only.png; the originals are T038s2_{side,top,rear}_ortho_{stowed,deployed}.png, T038s2_chase_{1_all_stowed,7_all_deployed,2_Z3_only}.png, T038s2_rear_pods_only.png.
All readings are done on the PNG files (1:1 pixels), the same way as measure_v10.py did them.
"""
import sys
import json
import hashlib
import numpy as np
from pathlib import Path
from PIL import Image

NEW, OLD, OUT = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
BG = np.array([58, 63, 74])
RECESS = np.array([46, 50, 59])
W, H = 1920, 1080
PPM = 850.0
LINES = []


def say(s=''):
    print(s)
    LINES.append(s)


def load(p):
    return np.asarray(Image.open(p).convert('RGB')).astype(int)


def mask(img):
    return (np.abs(img - BG) > 0).any(axis=2)


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def runs_in(b):
    out, st = [], None
    for i, v in enumerate(b):
        if v and st is None:
            st = i
        if not v and st is not None:
            out.append((st, i - 1))
            st = None
    if st is not None:
        out.append((st, len(b) - 1))
    return out


def run_through(b, r0):
    if not b[r0]:
        return None
    a = r0
    while a - 1 >= 0 and b[a - 1]:
        a -= 1
    c = r0
    while c + 1 < len(b) and b[c + 1]:
        c += 1
    return a, c


PAIRS = [('fix1_side_stowed', 'T038s2_side_ortho_stowed'), ('fix1_side_deployed', 'T038s2_side_ortho_deployed'), ('fix1_top_stowed', 'T038s2_top_ortho_stowed'), ('fix1_top_deployed', 'T038s2_top_ortho_deployed'),
         ('fix1_rear_stowed', 'T038s2_rear_ortho_stowed'), ('fix1_rear_deployed', 'T038s2_rear_ortho_deployed'), ('fix1_chase_stowed', 'T038s2_chase_1_all_stowed'), ('fix1_chase_deployed', 'T038s2_chase_7_all_deployed'),
         ('fix1_rear_pods_only', 'T038s2_rear_pods_only'), ('fix1_chase_pods_only', 'T038s2_chase_2_Z3_only')]

say('== A. the ten pictures of the delivered car against the original pictures (same camera, same resolution): colour-different pixels, silhouette-different pixels, where they are')
for n, o in PAIRS:
    a, b = load(NEW / (n + '.png')), load(OLD / (o + '.png'))
    d = (np.abs(a - b) > 0).any(axis=2)
    sd = mask(a) != mask(b)
    if d.any():
        rr, cc = np.where(d)
        where = 'rows %d..%d, columns %d..%d' % (rr.min(), rr.max(), cc.min(), cc.max())
    else:
        where = '-'
    say('   %-22s vs %-30s size %s/%s  colour-different %6d px  silhouette-different %5d px  %s   sha256 new %s' % (n, o, a.shape[:2], b.shape[:2], d.sum(), sd.sum(), where, sha(NEW / (n + '.png'))[:16]))

say('')
say('== B. chase, all stowed against all deployed (delivered car): the two outline counts and the only-stowed pixels (the acceptance lines are >= 8 %, >= 10 %, >= 4000 px; the previous round gave 8.96 %, 11.90 %, 6032 as reference values)')
c0, c7 = load(NEW / 'fix1_chase_stowed.png'), load(NEW / 'fix1_chase_deployed.png')
m0, m7 = mask(c0), mask(c7)
od, os_ = m7 & ~m0, m0 & ~m7
uni = m0 | m7
a_ = 100 * od.sum() / m7.sum()
b_ = 100 * (od.sum() + os_.sum()) / uni.sum()
say('silhouette pixels: stowed %d, deployed %d, both %d, union %d ; only deployed %d ; only stowed %d' % (m0.sum(), m7.sum(), (m0 & m7).sum(), uni.sum(), od.sum(), os_.sum()))
say('(a) only deployed / deployed silhouette = %.2f %%  (>= 8.0 %%) -> %s' % (a_, 'PASS' if a_ >= 8.0 else 'FAIL'))
say('(b) (only deployed + only stowed) / union = %.2f %%  (>= 10.0 %%) -> %s' % (b_, 'PASS' if b_ >= 10.0 else 'FAIL'))
say('(c) only stowed pixels = %d  (>= 4000) -> %s' % (os_.sum(), 'PASS' if os_.sum() >= 4000 else 'FAIL'))

say('')
say('== C. chase, "only the side pods open" against "all stowed": colour-different pixels, left and right of the centre column 960')
c2 = load(NEW / 'fix1_chase_pods_only.png')
d2 = (np.abs(c0 - c2) > 0).any(axis=2)
say('total %d ; left half %d ; right half %d ; silhouette differs in %d px (left %d, right %d)' % (d2.sum(), d2[:, :960].sum(), d2[:, 960:].sum(), (m0 != mask(c2)).sum(), (m0 != mask(c2))[:, :960].sum(), (m0 != mask(c2))[:, 960:].sum()))
o0, o2 = load(OLD / 'T038s2_chase_1_all_stowed.png'), load(OLD / 'T038s2_chase_2_Z3_only.png')
do = (np.abs(o0 - o2) > 0).any(axis=2)
say('   the previous round (original pictures): total %d ; left %d ; right %d' % (do.sum(), do[:, :960].sum(), do[:, 960:].sum()))

say('')
say('== D. rear view: background-colour pixels in the window |y| 0.147..0.200 (both sides), z 0.135..0.220, all deployed and only-the-pods-open (target 0 for both)')


def window_bg(img):
    tot, per = 0, []
    for sd in (1, -1):
        cols = sorted([960 - PPM * sd * 0.147, 960 - PPM * sd * 0.200])
        c_lo, c_hi = int(np.ceil(cols[0])), int(np.floor(cols[1]))
        r_lo, r_hi = int(np.ceil(690.9 - PPM * 0.220)), int(np.floor(690.9 - PPM * 0.135))
        sub = ~mask(img[r_lo:r_hi + 1, c_lo:c_hi + 1])
        info = (sd, c_lo, c_hi, r_lo, r_hi, int(sub.sum()), int(sub.size))
        if sub.any():
            rr, cc = np.where(sub)
            info += ('rows %d..%d columns %d..%d' % (rr.min() + r_lo, rr.max() + r_lo, cc.min() + c_lo, cc.max() + c_lo),)
        per.append(info)
        tot += int(sub.sum())
    return tot, per


for lab, n in (('all deployed', 'fix1_rear_deployed'), ('only pods open', 'fix1_rear_pods_only'), ('all stowed (for reference)', 'fix1_rear_stowed')):
    t, per = window_bg(load(NEW / (n + '.png')))
    say('   %-28s %d background pixels  %s' % (lab, t, per))
for lab, n in (('previous round all deployed', 'T038s2_rear_ortho_deployed'), ('previous round only pods open', 'T038s2_rear_pods_only')):
    t, per = window_bg(load(OLD / (n + '.png')))
    say('   %-28s %d background pixels  %s' % (lab, t, per))

say('')
say('== E. rear view all deployed: the dark slot and the tail shell rear face (read by colour), the distance between them (target >= 20 px; the previous round 17 px)')
rv = load(NEW / 'fix1_rear_deployed.png')
rrec = (np.abs(rv - RECESS) <= 0).all(axis=2)
col = rrec[:, 960]
runs = runs_in(col)
zrow = lambda z: int(np.floor(690.9 - PPM * z))
slot = [r for r in runs if r[0] <= zrow(0.215) <= r[1]]
r_slot = zrow(0.215)
sw = run_through(rrec[r_slot], 960)
face_row = zrow(0.1275)
fw = run_through(rrec[face_row], 960)
fh = run_through(rrec[:, int(round(960 - PPM * 0.100))], face_row)
say('   the third grey on the centre column: runs %s' % runs)
if slot and fh:
    say('   slot rows %s = %d px high, width on row %d: %s = %d px; tail shell rear face width %s = %d px, height (column y +0.100) %s = %d px' % (slot[0], slot[0][1] - slot[0][0] + 1, r_slot, sw, sw[1] - sw[0] + 1, fw, fw[1] - fw[0] + 1, fh, fh[1] - fh[0] + 1))
    gap = fh[0] - slot[0][1] - 1
    say('   the distance from the bottom edge of the slot (row %d) to the top edge of the tail shell rear face (row %d): %d px  (target >= 20 px) -> %s' % (slot[0][1], fh[0], gap, 'PASS' if gap >= 20 else 'NOT REACHED (known remainder; the design value 0.170 - 0.150 = 20 mm = 17 px)'))
OUT.write_text('\n'.join(LINES) + '\n', encoding='utf-8')
