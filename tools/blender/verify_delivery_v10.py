"""verify_delivery_v10.py -- T-038 step 2, correction 1: read the DELIVERED v10 files (OBJ + mtl + poses.json) back from disk and test the car that is in them.
Nothing here imports the generator (car_params / frame / parts): every number is read from the OBJ files themselves.

OBJ convention of the delivery (export_parts_v10.write_obj / check_frame_v10.write_obj): the three columns of a 'v' line are  y, z, X  with X = 1.597 - x_design  (x_design from the nose tip 0 backwards, y half width, z height).
A section of a closed solid along a vertical line (x, y): the z intervals inside the solid, found by ray casting along +z against every triangle of the object (ray parity), merged.

usage (repo root):
  python tools/blender/verify_delivery_v10.py section <dir>                 -> the three-section fin test (old FRAME against Z4B stowed)
  python tools/blender/verify_delivery_v10.py hashes <dir>                  -> sha256 of the delivered files
The functions are imported by the later checks.
"""
import sys
import json
import hashlib
import numpy as np
from pathlib import Path

X_OFFSET = 1.597
FILES = ['q18_car_v10_FRAME.obj', 'q18_car_v10_PARTS.obj', 'q18_car_v10_WHEELS.obj', 'q18_car_v10.mtl']


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for blk in iter(lambda: f.read(1 << 20), b''):
            h.update(blk)
    return h.hexdigest()


def read_obj(path):
    """{object name: dict(V (n,3) in DESIGN coordinates x,y,z; T (m,3) 0-based triangles; mats: list of material per triangle)}.  File columns y z X -> design (X_OFFSET - X, y, z)."""
    objs = {}
    cur = None
    allv = []
    mat = None
    order = []
    with open(path, encoding='utf-8') as f:
        for line in f:
            if line.startswith('o '):
                cur = line[2:].strip()
                objs[cur] = dict(faces=[], mats=[])
                order.append(cur)
            elif line.startswith('v '):
                a, b, c = map(float, line.split()[1:4])
                allv.append((X_OFFSET - c, a, b))
            elif line.startswith('usemtl '):
                mat = line.split()[1]
            elif line.startswith('f '):
                idx = [int(t.split('/')[0]) - 1 for t in line.split()[1:]]
                for k in range(1, len(idx) - 1):
                    objs[cur]['faces'].append((idx[0], idx[k], idx[k + 1]))
                    objs[cur]['mats'].append(mat)
    V = np.array(allv, dtype=float)
    out = {}
    for n in order:
        T = np.asarray(objs[n]['faces'], dtype=np.int64).reshape(-1, 3)
        used = np.unique(T)
        remap = -np.ones(len(V), dtype=np.int64)
        remap[used] = np.arange(len(used))
        out[n] = dict(V=V[used], T=remap[T], mats=objs[n]['mats'])
    return out


def z_intervals(V, T, x, y, eps=1e-12):
    """the z intervals inside the closed solid (V, T) on the vertical line through (x, y): ray along +z from far below, parity of the crossings.
    Crossings are collected with the barycentric test on the (x, y) projection; a line that passes exactly through an edge is nudged by a tiny offset (1e-7) so that it is counted once."""
    best = None
    for dx, dy in ((0.0, 0.0), (1.3e-7, 0.7e-7), (-1.1e-7, 0.9e-7)):
        px, py = x + dx, y + dy
        tri = V[T]
        x0, y0, z0 = tri[:, 0, 0], tri[:, 0, 1], tri[:, 0, 2]
        x1, y1, z1 = tri[:, 1, 0], tri[:, 1, 1], tri[:, 1, 2]
        x2, y2, z2 = tri[:, 2, 0], tri[:, 2, 1], tri[:, 2, 2]
        d = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        ok = np.abs(d) > eps
        dd = np.where(ok, d, 1.0)
        a = ((y1 - y2) * (px - x2) + (x2 - x1) * (py - y2)) / dd
        b = ((y2 - y0) * (px - x2) + (x0 - x2) * (py - y2)) / dd
        c = 1.0 - a - b
        inside = ok & (a > 0) & (b > 0) & (c > 0)
        zs = np.sort(a[inside] * z0[inside] + b[inside] * z1[inside] + c[inside] * z2[inside])
        if len(zs) % 2 == 0:
            best = zs
            break
        best = zs
    zs = best
    out = []
    for k in range(0, len(zs) - 1, 2):
        out.append((float(zs[k]), float(zs[k + 1])))
    # merge touching intervals (blocks of one object that share a face)
    merged = []
    for lo, hi in sorted(out):
        if merged and lo <= merged[-1][1] + 1e-6:
            merged[-1] = (merged[-1][0], max(merged[-1][1], hi))
        else:
            merged.append((lo, hi))
    return merged, len(zs) % 2 == 0


def overlap(ia, ib):
    """total length of the intersection of two interval lists"""
    tot = 0.0
    for a0, a1 in ia:
        for b0, b1 in ib:
            lo, hi = max(a0, b0), min(a1, b1)
            if hi > lo:
                tot += hi - lo
    return tot


def three_sections(frame_objs, parts_objs, label, xs=(1.665, 1.680, 1.695), y=0.001):
    """for each x: the z intervals of FRAME and of Z4B (stowed) on the line (x, y) and their overlap in mm"""
    fv, ft = frame_objs['FRAME']['V'], frame_objs['FRAME']['T']
    zv, zt = parts_objs['Z4B']['V'], parts_objs['Z4B']['T']
    rows = []
    for x in xs:
        fi, f_ok = z_intervals(fv, ft, x, y)
        zi, z_ok = z_intervals(zv, zt, x, y)
        rows.append(dict(x=x, y=y, frame=fi, frame_parity_ok=f_ok, z4b=zi, z4b_parity_ok=z_ok, overlap_mm=1000 * overlap(fi, zi)))
    return rows


def fmt_iv(iv):
    return ' + '.join('[%.4f, %.4f]' % a for a in iv) if iv else '(none)'


if __name__ == '__main__':
    cmd = sys.argv[1]
    d = Path(sys.argv[2])
    if cmd == 'hashes':
        for n in FILES:
            print('%s  %s' % (sha256(d / n), n))
    elif cmd == 'section':
        fr = read_obj(d / 'q18_car_v10_FRAME.obj')
        pa = read_obj(d / 'q18_car_v10_PARTS.obj')
        print('objects in FRAME file:', list(fr), ' triangles:', {k: len(v['T']) for k, v in fr.items()})
        print('Z4B in PARTS file: %d triangles' % len(pa['Z4B']['T']))
        for r in three_sections(fr, pa, str(d)):
            print('x %.3f y %.3f  FRAME %s%s | Z4B %s%s | overlap %.2f mm' % (r['x'], r['y'], fmt_iv(r['frame']), '' if r['frame_parity_ok'] else ' (parity odd!)', fmt_iv(r['z4b']), '' if r['z4b_parity_ok'] else ' (parity odd!)', r['overlap_mm']))
