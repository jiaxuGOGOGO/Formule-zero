"""s2t2_common.py -- T-038 step 2, local trial 2 (temporary, outside the repository).
Reads delivered-format files (FRAME / PARTS / WHEELS obj + poses.json) of a directory, poses them from poses.json, and offers a pixel-centre ray caster along the rear-camera direction (design -x) so that background pixels of the rear picture can be predicted and explained."""
import sys
import json
import math
import numpy as np
from pathlib import Path
from PIL import Image

TOOLS = Path(r'C:\Users\71034\AppData\Local\Temp\gencode\s2t2\tools')
sys.path.insert(0, str(TOOLS))
import verify_delivery_v10 as D      # read_obj (design coordinates), sha256

PPM = 850.0
BG = np.array([58, 63, 74])
CZ = 0.1775
ROW0 = 540 - PPM * (0.0 - CZ) * -1          # placeholder, replaced below
ROW0 = 540 + PPM * CZ                        # image row of z = 0 (row = ROW0 - PPM*z)


def rot_axis(axis, ang):
    a = np.asarray(axis, float)
    a = a / np.linalg.norm(a)
    c, s = math.cos(ang), math.sin(ang)
    x, y, z = a
    return np.array([[c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s], [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s], [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)]])


class Car:
    def __init__(self, d):
        d = Path(d)
        self.dir = d
        self.fr = D.read_obj(d / 'q18_car_v10_FRAME.obj')
        self.pa = D.read_obj(d / 'q18_car_v10_PARTS.obj')
        self.wh = D.read_obj(d / 'q18_car_v10_WHEELS.obj')
        self.poses = {p['part']: p for p in json.loads((d / 'poses.json').read_text(encoding='utf-8'))['parts']}
        self.src = {}
        for s in (self.fr, self.pa, self.wh):
            self.src.update(s)

    def posed(self, name, s):
        V = self.src[name]['V']
        if name in self.poses and s:
            p = self.poses[name]
            if p['action'] == 'slide':
                V = V + np.asarray(p['direction'], float) * (p['travel_m'] * s)
            else:
                R = rot_axis(p['axis_direction'], p['angle_rad'] * s)
                pv = np.asarray(p['axis_point'], float)
                V = (V - pv) @ R.T + pv
        return V

    def state(self, s_of):
        return {n: (self.posed(n, s_of.get(n, 0.0)), self.src[n]['T']) for n in self.src}

    def s_stowed(self):
        return {k: 0.0 for k in self.poses}

    def s_deployed(self):
        return {k: 1.0 for k in self.poses}

    def s_pods(self):
        return {k: (1.0 if self.poses[k]['zone'] == 'Z3' else 0.0) for k in self.poses}


def pix_centres(c0, c1, r0, r1):
    """design (|y| sign handled by the caller) coordinates of the pixel centres: y = (959.5 - c) / PPM, z = (ROW0 - (r + 0.5)) / PPM"""
    cols = np.arange(c0, c1 + 1)
    rows = np.arange(r0, r1 + 1)
    y = (959.5 - cols) / PPM
    z = (ROW0 - (rows + 0.5)) / PPM
    return cols, rows, y, z


def cast(state, c0, c1, r0, r1, names=None):
    """for every pixel centre in the block: bitmask of the objects whose triangles cover the ray (direction design -x, i.e. the rear camera); returns (mask array, object list, nearest x of hit per pixel)"""
    cols, rows, ys, zs = pix_centres(c0, c1, r0, r1)
    objs = list(state) if names is None else list(names)
    cover = np.zeros((len(rows), len(cols)), dtype=np.int64)
    xmax = np.full((len(rows), len(cols)), -1e9)           # the largest x hit (the surface the rear camera sees first)
    first = np.full((len(rows), len(cols)), -1, dtype=np.int64)
    for oi, n in enumerate(objs):
        V, T = state[n]
        tri = V[T]                                          # (m, 3, 3) design x, y, z
        for t in tri:
            y = t[:, 1]
            z = t[:, 2]
            ylo, yhi, zlo, zhi = y.min(), y.max(), z.min(), z.max()
            ci = np.where((ys >= ylo - 1e-9) & (ys <= yhi + 1e-9))[0]
            ri = np.where((zs >= zlo - 1e-9) & (zs <= zhi + 1e-9))[0]
            if len(ci) == 0 or len(ri) == 0:
                continue
            d = (y[1] - y[0]) * (z[2] - z[0]) - (y[2] - y[0]) * (z[1] - z[0])
            if abs(d) < 1e-14:
                continue
            py, pz = np.meshgrid(ys[ci], zs[ri])
            w1 = ((py - y[0]) * (z[2] - z[0]) - (y[2] - y[0]) * (pz - z[0])) / d
            w2 = ((y[1] - y[0]) * (pz - z[0]) - (py - y[0]) * (z[1] - z[0])) / d
            w0 = 1 - w1 - w2
            inside = (w0 >= -1e-9) & (w1 >= -1e-9) & (w2 >= -1e-9)
            if not inside.any():
                continue
            xh = w0 * t[0, 0] + w1 * t[1, 0] + w2 * t[2, 0]
            sub = np.ix_(ri, ci)
            cover[sub] |= np.where(inside, 1 << oi, 0)
            better = inside & (xh > xmax[sub])
            xm = xmax[sub]
            fm = first[sub]
            xm[better] = xh[better]
            fm[better] = oi
            xmax[sub] = xm
            first[sub] = fm
    return cover, objs, xmax, first


def load_png(p):
    return np.asarray(Image.open(p).convert('RGB')).astype(int)


def bgmask(img):
    return (np.abs(img - BG) == 0).all(axis=2)
