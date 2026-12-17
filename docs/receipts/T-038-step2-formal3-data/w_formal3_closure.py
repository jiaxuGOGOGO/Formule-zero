import sys
import numpy as np
from collections import Counter
sys.path.insert(0, r'C:\Users\71034\AppData\Local\Temp\gencode\s2t2')
from s2t2_common import *
out = []
def say(s=''):
    print(s); out.append(s)
for tag, d in (('A (b19334f)', 'C_b19334f'), ('F3 (9795149)', 'C_9795149')):
    car = Car(ROOT_ if False else Path(r'C:\Users\71034\AppData\Local\Temp\gencode\s2t2') / d)
    for n in ('Z3A_L', 'Z3A_R'):
        V, T = car.src[n]['V'], car.src[n]['T']
        e = Counter()
        for t in T:
            for i in range(3):
                a, b = int(t[i]), int(t[(i + 1) % 3])
                e[(min(a, b), max(a, b))] += 1
        bad = sum(1 for v in e.values() if v != 2)
        # signed volume (outward orientation) as a closedness / orientation cross-check
        P = V[T]
        vol = float(np.einsum('ij,ij->i', P[:, 0], np.cross(P[:, 1], P[:, 2])).sum() / 6)
        lo, hi = V.min(0), V.max(0)
        say('%-13s %s: vertices %d triangles %d ; edges not shared by exactly 2 triangles: %d ; signed volume %.6e m3 ; bbox x %.4f..%.4f  |y| %.4f..%.4f  z %.4f..%.4f' % (tag, n, len(V), len(T), bad, vol, lo[0], hi[0], np.abs(V[:, 1]).min(), np.abs(V[:, 1]).max(), lo[2], hi[2]))
    for lab, sf in (('stowed', car.s_stowed), ('deployed', car.s_deployed)):
        st = car.state(sf())
        allv = np.vstack([v for v, t in st.values()])
        lo, hi = allv.min(0), allv.max(0)
        say('%-13s whole car %-8s length %.4f width %.4f height %.4f' % (tag, lab, hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]))
(Path(r'C:\Users\71034\AppData\Local\Temp\gencode\s2t2') / 'w_formal3_closure_report.txt').write_text('\n'.join(out) + '\n', encoding='utf-8')
