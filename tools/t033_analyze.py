"""T-033 measurements. Reads the working images written by T033CarOutline.Run (t033_work/) and prints the numbers the receipt quotes.
Inputs per shot  <tag>_ref.png (outline off), <tag>_fx.png (outline on), <tag>_part.png (R = part id 1..15, G=255 ground), <tag>_mat.png (R = material id 1..7).
Nothing here is read back from Unity's own log: the masks are rebuilt from the pictures.
Usage: python tools/t033_analyze.py [work_dir]
"""
import sys, json
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

WORK = sys.argv[1] if len(sys.argv) > 1 else "t033_work"
PARTS = ["RW_FLAP", "FW_FLAP", "FENDER_FL", "FENDER_FR", "POD_LOUVER_L", "POD_LOUVER_R", "DIFF_FLAP", "SPINE", "DISC_FR", "TAIL_BAR", "BODY", "WHEEL_RL", "WHEEL_RR", "WHEEL_FL", "WHEEL_FR"]
MATS = ["Tyre_Black", "Rim_Steel", "Marking_White", "Body_MossGreen", "Front_Scarlet", "Tyre_Sidewall", "Wheel_Face"]
THRESH = 0.35
RAD = 3                      # decision neighbourhood radius used by the shader (integer pixels)
RD = int(np.floor(RAD * 0.7071 + 0.5))


def load(tag, kind):
    return np.asarray(Image.open(f"{WORK}/{tag}_{kind}.png").convert("RGB")).astype(np.int16)


def runs(m):
    """length of the horizontal and vertical run of True through each True pixel"""
    h, w = m.shape
    hr = np.zeros(m.shape, np.int32); vr = np.zeros(m.shape, np.int32)
    for y in range(h):
        row = m[y]
        if not row.any(): continue
        d = np.diff(np.concatenate(([0], row.astype(np.int8), [0])))
        st = np.flatnonzero(d == 1); en = np.flatnonzero(d == -1)
        for a, b in zip(st, en): hr[y, a:b] = b - a
    for x in range(w):
        col = m[:, x]
        if not col.any(): continue
        d = np.diff(np.concatenate(([0], col.astype(np.int8), [0])))
        st = np.flatnonzero(d == 1); en = np.flatnonzero(d == -1)
        for a, b in zip(st, en): vr[a:b, x] = b - a
    return hr, vr


def lum(img):
    return (0.299 * img[..., 0] + 0.587 * img[..., 1] + 0.114 * img[..., 2]) / 255.0


def local_max_lum(ref):
    """centre + 8 taps (4 cardinal at RAD, 4 diagonal at RD), edge-clamped: the same neighbourhood the shader uses"""
    L = lum(ref); P = np.pad(L, RAD, mode="edge"); h, w = L.shape
    out = L.copy()
    for dy, dx in [(0, RAD), (0, -RAD), (RAD, 0), (-RAD, 0), (RD, RD), (RD, -RD), (-RD, RD), (-RD, -RD)]:
        out = np.maximum(out, P[RAD + dy:RAD + dy + h, RAD + dx:RAD + dx + w])
    return out, L


def pct(a, q):
    return float(np.percentile(a, q)) if len(a) else float("nan")


def analyse(tag, name):
    ref, fx, part, mat = load(tag, "ref"), load(tag, "fx"), load(tag, "part"), load(tag, "mat")
    H, W = ref.shape[:2]
    S = (part[..., 0] > 0) & (part[..., 1] == 0)                       # car pixels
    M = np.abs(fx - ref).max(axis=2) > 2                               # pixels the outline rewrote (T-027 definition)
    print(f"\n===== {name}  ({tag}) {W}x{H}  car px={S.sum()}  line px M={M.sum()}")

    # ---- frame: which parts are clipped by the picture border / missing ----
    pid = part[..., 0]; present = {PARTS[i - 1]: int((pid == i).sum()) for i in range(1, 16) if (pid == i).any()}
    border = np.zeros(S.shape, bool); border[0, :] = border[-1, :] = True; border[:, 0] = border[:, -1] = True
    clipped = sorted({PARTS[i - 1] for i in np.unique(pid[border & S]) if i > 0})
    missing = [p for p in PARTS if p not in present]
    print(f"parts visible: {len(present)}/15  not visible: {missing}  touching the frame border: {clipped}")

    # ---- colour purity / palette ----
    c = fx[M]; blk = c.max(axis=1) <= 1; wht = c.min(axis=1) >= 254; oth = ~(blk | wht)
    print(f"line colour: black {blk.sum()} ({100*blk.mean():.2f}%)  white {wht.sum()} ({100*wht.mean():.2f}%)  neither {oth.sum()}")
    if oth.any(): print("  neither: max/min channel", c[oth].max(), c[oth].min())

    # ---- colour rule: black where local luminance >= 0.35, white where below (rebuilt from the effect-off image) ----
    lmax, L0 = local_max_lum(ref)
    pred_black = lmax >= THRESH
    pb = pred_black[M]
    mism = (pb != blk) & (blk | wht)
    near = np.abs(lmax[M] - THRESH) < 0.01
    print(f"colour rule (black iff local max luminance >= {THRESH}): mismatches {mism.sum()} of {M.sum()}  (of those within +-0.01 of the threshold: {(mism & near).sum()})")

    # ---- per-material: share of surface that is 'bright' (>=0.35) and share of line px that are black ----
    mid = mat[..., 0]
    print("per material: surface px / share of the surface with luminance >= 0.35 / mean luminance")
    for i, nm in enumerate(MATS, 1):
        sel = (mid == i) & S
        if sel.sum() == 0: continue
        print(f"   {nm:14s} px={int(sel.sum()):7d}  bright(>=0.35)={100*(L0[sel]>=THRESH).mean():6.2f}%  mean L={L0[sel].mean():.3f}")
    # ---- silhouette boundary: every pixel of the car's edge must have a line within 2 px ----
    er = ndi.binary_erosion(S, structure=ndi.generate_binary_structure(2, 1), border_value=1)
    B = S & ~er
    Md = ndi.binary_dilation(M, iterations=2)
    unc = B & ~Md
    lab, n = ndi.label(unc, structure=np.ones((3, 3)))
    sizes = ndi.sum(unc, lab, range(1, n + 1)) if n else []
    print(f"silhouette boundary px (incl. car/ground contact ring, frame border excluded) = {B.sum()}, covered by a line within 2 px = {int((B & Md).sum())} ({100*(B & Md).sum()/max(1,B.sum()):.3f}%), uncovered = {int(unc.sum())} in {n} run(s)")
    if n:
        for k in np.argsort(sizes)[::-1][:6]:
            ys, xs = np.where(lab == k + 1)
            print(f"   uncovered run size={int(sizes[k])} bbox x {xs.min()}..{xs.max()} y {ys.min()}..{ys.max()}  parts={sorted({PARTS[i-1] for i in np.unique(pid[ys, xs]) if i>0})}")
    # contact ring only: boundary px whose outside neighbour is ground (G=255)
    gnd = (part[..., 1] == 255) & (part[..., 0] == 0)
    ring = B & ndi.binary_dilation(gnd, iterations=1)
    print(f"  of which car/ground contact + silhouette against the ground: {ring.sum()} px, uncovered {(ring & ~Md).sum()}")

    # ---- closure: flood-fill of the non-line pixels from the outside must not reach the car ----
    free = ~M
    flab, fn = ndi.label(free & ~S)                                    # 4-connected regions of non-line, non-car pixels
    if fn:
        sz = ndi.sum(np.ones_like(flab), flab, range(1, fn + 1)); outside = int(np.argmax(sz)) + 1
        out_reg = flab == outside
        # grow the outside region through non-line pixels INCLUDING car pixels, to see whether it leaks into the car
        flab2, _ = ndi.label(free)
        ids = np.unique(flab2[out_reg]); ids = ids[ids > 0]
        leaked = S & free & np.isin(flab2, ids)
        print(f"closure flood-fill: outside region = {int(sz.max())} px; car px reached from outside without crossing a line = {int(leaked.sum())}  -> {'CLOSED' if leaked.sum()==0 else 'LEAK'}")
        if leaked.sum():
            ys, xs = np.where(leaked); print(f"   leaked px bbox x {xs.min()}..{xs.max()} y {ys.min()}..{ys.max()}  parts={sorted({PARTS[i-1] for i in np.unique(pid[leaked]) if i>0})}")

    # ---- width: shorter of the horizontal / vertical run through each line pixel ----
    hr, vr = runs(M); wd = np.minimum(hr, vr)[M]
    sil = M & ndi.binary_dilation(B, iterations=3)
    wsil = np.minimum(hr, vr)[sil]; win = np.minimum(hr, vr)[M & ~sil]
    print(f"line width (px): all  median={np.median(wd):.1f} p10={pct(wd,10):.0f} p90={pct(wd,90):.0f} min={wd.min()} max={wd.max()}   outer/ground-contact lines median={np.median(wsil) if len(wsil) else float('nan'):.1f}   inner lines median={np.median(win) if len(win) else float('nan'):.1f}")

    # ---- stray: line components that are not within 8 px of the car ----
    cl, cn = ndi.label(M, structure=np.ones((3, 3)))
    near_car = ndi.binary_dilation(S, iterations=8)
    stray = 0; ns = 0
    for k in range(1, cn + 1):
        comp = cl == k
        if not (comp & near_car).any():
            stray += int(comp.sum()); ns += 1
    print(f"stray line px (components with no pixel within 8 px of the car): {stray} in {ns} component(s); total components {cn}")
    # ---- which side of the picture: share of line px on 'sky/ground' vs car ----
    onS = (M & S).sum()
    print(f"line px on car surface pixels {int(onS)} / on ground {int((M & ~S).sum())}")
    return dict(M=int(M.sum()), black=int(blk.sum()), white=int(wht.sum()))


def rwflap():
    print("\n===== RW_FLAP about its pivot (orthographic side profile, 6000 px/m, camera centred on the pivot)")
    pxm = 1080 / (2 * 0.09)
    res = {}
    for tag, nm in (("rwm", "-5deg"), ("rw0", "0deg"), ("rwp", "+5deg")):
        part = load(tag, "part")
        F = part[..., 0] == 1                                          # RW_FLAP
        ys, xs = np.nonzero(F)
        if len(xs) == 0:
            print(f"  {nm:6s} RW_FLAP mask EMPTY in {tag}_part.png - framing problem, nothing measured"); return {}
        cx, cy = xs.mean(), ys.mean()
        cov = np.cov(np.vstack([xs - cx, ys - cy])); w, v = np.linalg.eigh(cov); d = v[:, np.argmax(w)]
        ang = np.degrees(np.arctan2(-d[1], d[0]))                      # screen y points down -> flip; angle of the chord above the horizontal
        if ang > 90: ang -= 180
        if ang < -90: ang += 180
        pv_in = bool(F[540 - 1:540 + 1, 960 - 1:960 + 1].any())
        # hinge point: the mask pixel nearest the pivot pixel (960, 540)
        dd = np.hypot(xs - 960, ys - 540)
        res[tag] = dict(ang=ang, area=int(F.sum()), cx=cx, cy=cy, pivot_in=pv_in, nearest=float(dd.min()), bbox=(int(xs.min()), int(xs.max()), int(ys.min()), int(ys.max())))
        print(f"  {nm:6s} mask px={F.sum()} bbox x {xs.min()}..{xs.max()} y {ys.min()}..{ys.max()}  chord angle={ang:+.3f} deg  centroid=({cx:.1f},{cy:.1f})  pivot pixel(960,540) inside mask: {pv_in}")
    a0 = res["rw0"]["ang"]
    print(f"  angle change +5 deg shot: {res['rwp']['ang']-a0:+.3f}   -5 deg shot: {res['rwm']['ang']-a0:+.3f}  (commanded +-5)")
    # a pure rotation about the pivot keeps the pivot-centred circle: predicted centroid shift vs measured
    r0 = np.array([res["rw0"]["cx"] - 960, res["rw0"]["cy"] - 540])
    for tag, th in (("rwp", 5.0), ("rwm", -5.0)):
        t = np.radians(th)
        # screen: x = z (right), y down; a rotation by th about +x(world) turns (y_up, z) -> y_up' = y cos - z sin, z' = y sin + z cos
        yu, z = -r0[1], r0[0]
        yu2 = yu * np.cos(t) - z * np.sin(t); z2 = yu * np.sin(t) + z * np.cos(t)
        pred = np.array([z2, -yu2]); got = np.array([res[tag]["cx"] - 960, res[tag]["cy"] - 540])
        print(f"  {tag}: centroid offset from the pivot, predicted for a rotation about the report pivot ({pred[0]:+.1f},{pred[1]:+.1f}) px, measured ({got[0]:+.1f},{got[1]:+.1f}) px, error {np.hypot(*(pred-got)):.2f} px")
    # same shots with the outline on: line colour of the flap edges
    return res


if __name__ == "__main__":
    out = {}
    for tag, name in (("34", "camera.json 3/4"), ("side", "orthographic side"), ("closeup", "rear wheel close-up")):
        out[tag] = analyse(tag, name)
    rwflap()
