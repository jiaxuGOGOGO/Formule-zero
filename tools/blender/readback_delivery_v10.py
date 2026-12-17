"""readback_delivery_v10.py -- T-038 step 2, correction 1: compare TWO sets of delivery files object by object (a fresh batch export against the files that sit in a (clean) checkout).
usage (repo root):  python tools/blender/readback_delivery_v10.py <exported dir> <delivered dir>
Compared: the file fingerprints (sha256), for every OBJ file the object names and order, per object the vertex count, the largest vertex coordinate difference, the triangle list (indices) and the material of every triangle,
the material file, and poses.json part by part (every field).  Exit code 0 only when everything is identical.
"""
import sys
import json
import numpy as np
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import verify_delivery_v10 as D

A, B = Path(sys.argv[1]), Path(sys.argv[2])
bad = []


def note(ok, text):
    print(('SAME ' if ok else 'DIFF ') + text)
    if not ok:
        bad.append(text)


print('== fingerprints (sha256) ==')
for n in D.FILES + ['poses.json']:
    pa, pb = A / n, B / n
    if not pa.exists() or not pb.exists():
        note(False, '%s missing (%s: %s, %s: %s)' % (n, A, pa.exists(), B, pb.exists()))
        continue
    ha, hb = D.sha256(pa), D.sha256(pb)
    note(ha == hb, '%-24s %s  %s%s' % (n, ha, hb, '' if ha == hb else '  <-- fingerprints differ'))

print('\n== OBJ files, object by object ==')
for n in ('q18_car_v10_FRAME.obj', 'q18_car_v10_PARTS.obj', 'q18_car_v10_WHEELS.obj'):
    oa, ob = D.read_obj(A / n), D.read_obj(B / n)
    note(list(oa) == list(ob), '%s: object names and order %s' % (n, list(oa)[:6] if len(oa) > 6 else list(oa)))
    cnt = 0
    for k in oa:
        if k not in ob:
            continue
        a, b = oa[k], ob[k]
        same_nv = a['V'].shape == b['V'].shape
        dv = float(np.abs(a['V'] - b['V']).max()) if same_nv else float('nan')
        same_t = a['T'].shape == b['T'].shape and bool((a['T'] == b['T']).all())
        same_m = a['mats'] == b['mats']
        ok = same_nv and dv < 5e-7 and same_t and same_m
        cnt += 1
        if not ok:
            note(False, '%s / %s: vertices %s (max coordinate difference %s), triangles identical %s, materials identical %s' % (n, k, same_nv, dv, same_t, same_m))
    mats = {}
    for k in oa:
        for m_ in oa[k]['mats']:
            mats[m_] = mats.get(m_, 0) + 1
    note(cnt == len(oa) and not [b_ for b_ in bad if b_.startswith(n)], '%s: %d objects compared, vertices / triangles / materials identical; triangles %d; materials %s' % (n, cnt, sum(len(oa[k]['T']) for k in oa), mats))

print('\n== poses.json, part by part ==')
ja, jb = json.loads((A / 'poses.json').read_text(encoding='utf-8')), json.loads((B / 'poses.json').read_text(encoding='utf-8'))
note(ja == jb, 'poses.json identical as data (%d moving parts: %s)' % (len(ja['parts']), ', '.join(p['part'] for p in ja['parts'])))
for pa_, pb_ in zip(ja['parts'], jb['parts']):
    if pa_ != pb_:
        note(False, 'part %s differs: %s' % (pa_['part'], {k: (pa_.get(k), pb_.get(k)) for k in set(pa_) | set(pb_) if pa_.get(k) != pb_.get(k)}))
note(len(ja['parts']) == 16, 'the number of moving parts is 16 (%d)' % len(ja['parts']))

print('\nRESULT: %s' % ('ALL IDENTICAL' if not bad else '%d difference(s)' % len(bad)))
sys.exit(0 if not bad else 1)
