"""u_formal3_measure.py: readings for formal change 3.  A = the delivered pictures of correction 1 (T038s2fix1_*, reused, unmarked); B = the five pictures rendered from the clean copy of the candidate commit (F3_render/raw/F3_*.png, unmarked)."""
import numpy as np
from pathlib import Path
from PIL import Image
from scipy import ndimage

ROOT = Path(r'C:\Users\71034\AppData\Local\Temp\gencode\s2t2')
SHOTS = Path(r'D:\Q18_verify\unity\Q18_Unity\Assets\Art\Test\shots')
RAW = ROOT / 'F3_render' / 'raw'
BG = np.array([58, 63, 74])
RECESS = np.array([46, 50, 59])
PPM = 850.0
out = []


def say(s=''):
    print(s)
    out.append(s)


def load(p):
    return np.asarray(Image.open(p).convert('RGB')).astype(int)


def mask(img):
    return (np.abs(img - BG) > 0).any(axis=2)


def A(n):
    return load(SHOTS / ('T038s2fix1_%s.png' % n))


def B(n):
    return load(RAW / ('F3_%s.png' % n))


def rng(v):
    if not len(v):
        return '-'
    v = list(v)
    runs, a = [], v[0]
    for i in range(1, len(v) + 1):
        if i == len(v) or v[i] != v[i - 1] + 1:
            runs.append('%d..%d' % (a, v[i - 1]))
            if i < len(v):
                a = v[i]
    return ','.join(runs)


def comps(d):
    lab, n = ndimage.label(d, structure=np.ones((3, 3)))
    res = []
    for i in range(1, n + 1):
        rr, cc = np.where(lab == i)
        res.append((len(rr), int(rr.min()), int(rr.max()), int(cc.min()), int(cc.max())))
    return sorted(res, reverse=True)


say('== 0. the sizes and the camera: all pictures 1920 x 1080, same materials and background')
for n in ('rear_deployed', 'rear_pods_only', 'chase_pods_only', 'side_stowed', 'side_deployed'):
    a, b = A(n), B(n)
    say('   %-16s A %s  B %s   background colour of the corner: A %s B %s' % (n, a.shape[:2][::-1], b.shape[:2][::-1], tuple(a[2, 2]), tuple(b[2, 2])))

say('')
say('== 1. B against A, the same picture, the same camera: where do they differ (colour / silhouette)')
for n in ('rear_deployed', 'rear_pods_only', 'chase_pods_only', 'side_stowed', 'side_deployed'):
    a, b = A(n), B(n)
    d = (np.abs(a - b) > 0).any(axis=2)
    ds = mask(a) != mask(b)
    say('   %-16s colour-different %5d px, silhouette-different %5d px' % (n, d.sum(), ds.sum()))
    for c in comps(d)[:8]:
        say('        component %4d px  rows %d..%d columns %d..%d' % c)

say('')
say('== 2. rear view: the window |y| 0.147..0.200, z 0.135..0.220 (rows 504..576 ; left columns 790..835 ; right columns 1085..1130), background-coloured pixels, left and right apart')


def window(img):
    res = {}
    r_lo, r_hi = int(np.ceil(690.9 - PPM * 0.220)), int(np.floor(690.9 - PPM * 0.135))
    for name, sd in (('left (y>0)', 1), ('right (y<0)', -1)):
        cols = sorted([960 - PPM * sd * 0.147, 960 - PPM * sd * 0.200])
        c_lo, c_hi = int(np.ceil(cols[0])), int(np.floor(cols[1]))
        sub = ~mask(img[r_lo:r_hi + 1, c_lo:c_hi + 1])
        info = (int(sub.sum()), (r_lo, r_hi), (c_lo, c_hi))
        if sub.any():
            rr, cc = np.where(sub)
            info += ('rows %d..%d, columns %s' % (rr.min() + r_lo, rr.max() + r_lo, sorted(set((cc + c_lo).tolist()))),)
        res[name] = info
    return res


for n in ('rear_deployed', 'rear_pods_only'):
    for tag, img in (('A', A(n)), ('B', B(n))):
        w = window(img)
        say('   %-1s %-15s left %s | right %s   (window rows %s columns left %s right %s)' % (tag, n, w['left (y>0)'][0], w['right (y<0)'][0], w['left (y>0)'][1], w['left (y>0)'][2], w['right (y<0)'][2]) + ('' if not any(len(v) > 3 for v in w.values()) else '  where: ' + str({k: v[3] for k, v in w.items() if len(v) > 3})))

say('')
say('== 3. rear view: the columns around the slit, rows 456..600 (background-coloured pixels; the centre of column c is at |y| = |959.5 - c| / 850)')
for n in ('rear_deployed', 'rear_pods_only'):
    for tag, img in (('A', A(n)), ('B', B(n))):
        bgm = ~mask(img)
        for lab, c0, c1 in (('left', 830, 840), ('right', 1079, 1089)):
            cells = []
            for c in range(c0, c1 + 1):
                rows = [r for r in range(456, 601) if bgm[r, c]]
                if rows:
                    cells.append('col %d (|y| %.5f): rows %s = %d px' % (c, abs(959.5 - c) / PPM, rng(rows), len(rows)))
            say('   %-1s %-15s %-5s: %s' % (tag, n, lab, ' ; '.join(cells) if cells else 'no background pixel in columns %d..%d' % (c0, c1)))

say('')
say('== 4. rear view: every enclosed background region of the picture (not connected to the border): pixels, rows, columns')
for n in ('rear_deployed', 'rear_pods_only'):
    for tag, img in (('A', A(n)), ('B', B(n))):
        full = ~mask(img)
        lab, k = ndimage.label(full)
        border = set(np.unique(np.concatenate([lab[0, :], lab[-1, :], lab[:, 0], lab[:, -1]])))
        regs = []
        for i in range(1, k + 1):
            if i in border:
                continue
            rr, cc = np.where(lab == i)
            regs.append((len(rr), int(rr.min()), int(rr.max()), int(cc.min()), int(cc.max())))
        say('   %-1s %-15s total %d px in %d regions: %s' % (tag, n, sum(r[0] for r in regs), len(regs), sorted(regs, reverse=True)[:12]))

say('')
say('== 5. rear view, all deployed: the tail slot (the third grey on the centre column 960), the shell rear face top, the gap in rows; the old 17 px must stay')


def runs_in(b):
    o, st = [], None
    for i, v in enumerate(b):
        if v and st is None:
            st = i
        if not v and st is not None:
            o.append((st, i - 1))
            st = None
    if st is not None:
        o.append((st, len(b) - 1))
    return o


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


for tag, img in (('A', A('rear_deployed')), ('B', B('rear_deployed'))):
    rrec = (np.abs(img - RECESS) <= 0).all(axis=2)
    runs = runs_in(rrec[:, 960])
    zrow = lambda z: int(np.floor(690.9 - PPM * z))
    slot = [r for r in runs if r[0] <= zrow(0.215) <= r[1]]
    sw = run_through(rrec[zrow(0.215)], 960)
    fh = run_through(rrec[:, int(round(960 - PPM * 0.100))], zrow(0.1275))
    say('   %-1s slot rows %s = %d px high, %d px wide ; shell rear-face top row %d ; gap = %d px   (runs of the third grey on column 960: %s)' % (tag, slot[0], slot[0][1] - slot[0][0] + 1, sw[1] - sw[0] + 1, fh[0], fh[0] - slot[0][1] - 1, runs))

say('')
say('== 6. side view, stowed and deployed: B against A (silhouette and colour); the flap, the outer outline and everything else are expected to be identical')
for n in ('side_stowed', 'side_deployed'):
    a, b = A(n), B(n)
    d = (np.abs(a - b) > 0).any(axis=2)
    ds = mask(a) != mask(b)
    say('   %-14s colour-different %d px ; silhouette-different %d px ; silhouette area A %d B %d' % (n, d.sum(), ds.sum(), mask(a).sum(), mask(b).sum()))

say('')
say('== 7. chase view, only the pods open: B against A (same state), then against the all-stowed picture of A (the all-stowed chase picture was not rendered for B: this reference is the delivered A picture)')
a2, b2, a0 = A('chase_pods_only'), B('chase_pods_only'), A('chase_stowed')
for tag, img in (('A only-pods', a2), ('B only-pods', b2)):
    d = (np.abs(a0 - img) > 0).any(axis=2)
    ds = mask(a0) != mask(img)
    say('   %-12s against all-stowed(A): colour-different %d (left %d, right %d) ; silhouette-different %d (left %d, right %d)' % (tag, d.sum(), d[:, :960].sum(), d[:, 960:].sum(), ds.sum(), ds[:, :960].sum(), ds[:, 960:].sum()))
d = (np.abs(a2 - b2) > 0).any(axis=2)
ds = mask(a2) != mask(b2)
say('   B only-pods against A only-pods: colour-different %d (left %d, right %d) ; silhouette-different %d' % (d.sum(), d[:, :960].sum(), d[:, 960:].sum(), ds.sum()))
for c in comps(d)[:8]:
    say('        component %4d px  rows %d..%d columns %d..%d' % c)
(ROOT / 'u_formal3_measure_report.txt').write_text('\n'.join(out) + '\n', encoding='utf-8')
