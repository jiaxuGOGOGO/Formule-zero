"""t_formal3_motion.py: formal change 3, read ONLY from the clean copy of the candidate commit (C9795149/): Z3A_L / Z3A_R against every other object (FRAME, wheels, Z3_FIXED, Z3B, Z4, Z5, Z1 ... all) at 21 equidistant s = 0..1 (both ends and the middle included).
Two modes: (M1) only the four Z3 pieces move with s, everything else stowed; (M2) all moving parts at the same s.
Also the same for the baseline A (clean copy of b19334f) for the side-by-side table.  Rule: no intersection, clearance of moving vs fixed >= 0.5 mm."""
import sys
import numpy as np
sys.path.insert(0, r'C:\Users\71034\AppData\Local\Temp\gencode\s2t2')
from s2t2_common import *
import tri_tools_v8 as T

ROOT = Path(r'C:\Users\71034\AppData\Local\Temp\gencode\s2t2')
out = []


def say(s=''):
    print(s)
    out.append(s)


def run(tag, d):
    car = Car(d)
    fixed = {n for n in car.src if n not in car.poses}
    for side in ('L', 'R'):
        a = 'Z3A_' + side
        others = [n for n in car.src if n != a]
        for mode in ('M1', 'M2'):
            worst, crosses = {}, []
            steps = []
            for k in range(21):
                s = k / 20
                if mode == 'M1':
                    sm = {n: (s if n in ('Z3A_L', 'Z3A_R', 'Z3B_L', 'Z3B_R') else 0.0) for n in car.poses}
                else:
                    sm = {n: s for n in car.poses}
                Va = car.posed(a, sm.get(a, 0.0))
                ma = (Va, car.src[a]['T'])
                bb = (Va.min(0) - 0.02, Va.max(0) + 0.02)
                for n in others:
                    Vb = car.posed(n, sm.get(n, 0.0))
                    if (Vb.max(0) < bb[0]).any() or (Vb.min(0) > bb[1]).any():
                        continue
                    mb = (Vb, car.src[n]['T'])
                    if T.intersect(ma, mb, limit=1):
                        crosses.append((n, round(s, 2)))
                        continue
                    dd = T.min_distance(ma, mb, start=0.004)[0]
                    if n not in worst or dd < worst[n][0]:
                        worst[n] = (dd, s)
            ordered = sorted(worst.items(), key=lambda kv: kv[1][0])
            top = ' | '.join('%s %.3f mm at s=%.2f%s' % (n, dd * 1000, s, '' if n in fixed else ' (moving)') for n, (dd, s) in ordered[:8])
            say('%-4s %s %s: intersections %s ; nearest (21 steps): %s' % (tag, a, mode, crosses if crosses else 0, top))
            fx = [(dd, n, s) for n, (dd, s) in worst.items() if n in fixed]
            if fx:
                dd, n, s = min(fx)
                say('      fixed-part minimum: %s %.3f mm at s=%.2f  -> %s' % (n, dd * 1000, s, 'OK >= 0.5' if dd * 1000 >= 0.4999 else 'BELOW 0.5'))


for tag, d in (('A', ROOT / 'C_b19334f'), ('F3', ROOT / 'C_9795149')):
    say('== %s  (%s)' % (tag, d.name))
    run(tag, d)
(ROOT / 't_formal3_motion_report.txt').write_text('\n'.join(out) + '\n', encoding='utf-8')
