"""render_v6.py  --  T-035 pictures from the EXPORTED v6 OBJ (not from the in-memory geometry).  Run (repo root):
    D:/blender/blender.exe -b --factory-startup --python tools/blender/render_v6.py -- [--stage fit|render|all]

Outputs (1920x1080 PNG, LFS):  unity/Q18_Unity/Assets/Art/Test/shots/T035_{iso34,side_ortho,top_ortho,compare_baseline}_{flat,shaded}.png  and  T035_v5_v6_side.png
and the fitted camera:  docs/style/camera.json  (position / rotation / fov, Unity coordinates)  plus  tools/blender/camera_fit_v6.json (the numbers behind it).

flat    : pure material colour, no lighting (shape only).
shaded  : two-value light.  Every triangle is lit or shaded by the sign of  n . L  (L = the WORLD-FIXED direction from the car centre to the light, art-spec item 12); a lit triangle keeps its R1 colour,
          a shaded one gets its R3 colour: red D7262E -> 7A0A0F, tyre black 1D1D1E -> 0B0B0C, white F5F3EE -> 8E8C88?  (see SHADE below: only the colours that must read as 'no mid tones' are mapped, the rest darken by the same factor).
          There is no gradient, no ambient occlusion, no specular.
"""
import bpy, bmesh, math, json, sys
from pathlib import Path
from mathutils import Vector

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
SHOTS = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
STEM = 'q18_car_v6'
ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
STAGE = ARGS[ARGS.index('--stage') + 1] if '--stage' in ARGS else 'all'
MARGIN = 0.08

# world fixed light: direction FROM the car centre TO the light, in Unity coordinates (x right, y up, z forward) = (-1.0, 1.0, 0.6) as the brief says (item 7); car-local (x fwd, y left, z up) = (z_u, -x_u, y_u)
L_UNITY = (-1.0, 1.0, 0.6)
L_CAR = Vector((L_UNITY[2], -L_UNITY[0], L_UNITY[1])).normalized()

# material slot -> (lit colour R1, shaded colour R3); hex sRGB.  Red follows art-spec item 12 (R1 D7262E, R3 7A0A0F); the other slots keep the same ratio (R3 = 0.55 x R1 in linear light for red -> here set by hand)
SLOTS = {'Body_MossGreen': ('D7262E', '7A0A0F'), 'Front_Scarlet': ('7A0A0F', '7A0A0F'), 'Tyre_Black': ('1D1D1E', '0B0B0C'), 'Rim_Steel': ('C9CDD2', '6E7176'),
         'Marking_White': ('F5F3EE', '8A8884'), 'Tyre_Sidewall': ('1B1D22', '0B0C0F'), 'Wheel_Face': ('14161A', '08090B')}


def hex_rgb(h): return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
def srgb2lin(c): return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
def log(*a): print('T035r|', *a, flush=True)


def read_obj(path):
    v = []; objs = {}; cur = None; mtl = None
    for line in Path(path).read_text().splitlines():
        t = line.split()
        if not t: continue
        if t[0] == 'v': v.append((float(t[3]), float(t[1]), float(t[2])))             # OBJ (x left, y up, z fwd) -> car-local
        elif t[0] == 'o': cur = t[1]; objs[cur] = []
        elif t[0] == 'usemtl': mtl = t[1]
        elif t[0] == 'f': objs[cur].append((mtl, [int(c.split('/')[0]) - 1 for c in t[1:]]))
    return v, objs


def build_scene(mode, only=None):
    """mode 'flat' | 'shaded'; returns the list of created objects.  only = list of object names or None"""
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    for m in list(bpy.data.materials): bpy.data.materials.remove(m)
    for m in list(bpy.data.meshes): bpy.data.meshes.remove(m)
    mats = {}
    for name, (a, b) in SLOTS.items():
        for tag, hx in (('lit', a), ('shade', b)):
            mt = bpy.data.materials.new('%s_%s' % (name, tag)); r, g, bb = [srgb2lin(c) for c in hex_rgb(hx)]
            mt.diffuse_color = (r, g, bb, 1)
            mats[(name, tag)] = mt
    v, objs = read_obj(CAR / (STEM + '.obj'))
    made = []
    for oname, faces in objs.items():
        if only is not None and oname not in only: continue
        bm = bmesh.new(); vmap = {}
        order = []
        for mname, idx in faces:
            vs = [bm.verts.new(v[i]) for i in idx]
            try: f = bm.faces.new(vs)
            except ValueError: continue
            n = f.normal if f.normal.length > 0 else Vector((0, 0, 0))
            f.smooth = False
            order.append((f, mname))
        bm.normal_update()
        me = bpy.data.meshes.new(oname); mat_index = {}
        for (name, tag), mt in mats.items():
            pass
        used = []
        for f, mname in order:
            lit = f.normal.dot(L_CAR) >= 0.0 if mode == 'shaded' else True
            key = (mname, 'lit' if lit else 'shade')
            if key not in used: used.append(key)
            f.material_index = used.index(key)
        bm.to_mesh(me); bm.free()
        for key in used: me.materials.append(mats[key])
        ob = bpy.data.objects.new(oname, me); bpy.context.scene.collection.objects.link(ob); made.append(ob)
    return made


def setup(scene):
    for eng in ('BLENDER_WORKBENCH', 'BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        try: scene.render.engine = eng; break
        except Exception: pass
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = 1920, 1080, 100
    scene.render.image_settings.file_format = 'PNG'; scene.render.image_settings.color_mode = 'RGB'; scene.render.image_settings.color_depth = '8'
    try: scene.view_settings.view_transform = 'Standard'
    except Exception as e: log('view_transform', e)
    w = bpy.data.worlds.new('W'); scene.world = w
    r, g, b = [srgb2lin(c) for c in hex_rgb('3A3F4A')]
    w.color = (r, g, b)
    try:
        w.use_nodes = True; bgn = w.node_tree.nodes.get('Background')
        if bgn: bgn.inputs['Color'].default_value = (r, g, b, 1)
    except Exception: pass
    sh = scene.display.shading
    sh.light = 'FLAT'; sh.color_type = 'MATERIAL'; sh.show_shadows = False; sh.show_cavity = False; sh.show_object_outline = False
    try: sh.show_specular_highlight = False
    except Exception: pass
    try: scene.display.render_aa = '8'
    except Exception: pass


def mk_cam(name, loc, look_dir=None, rot_euler=None, ortho=None, fov_deg=None):
    cd = bpy.data.cameras.new(name); cd.clip_start, cd.clip_end = 0.05, 100
    if ortho: cd.type = 'ORTHO'; cd.ortho_scale = ortho
    else: cd.sensor_fit = 'VERTICAL'; cd.angle = math.radians(fov_deg)
    ob = bpy.data.objects.new(name, cd); bpy.context.scene.collection.objects.link(ob); ob.location = loc
    if look_dir is not None: ob.rotation_euler = Vector(look_dir).to_track_quat('-Z', 'Y').to_euler()
    else: ob.rotation_euler = rot_euler
    return ob


def render(scene, cam, path):
    scene.camera = cam; scene.render.filepath = str(path); bpy.ops.render.render(write_still=True)


def unity_to_car(u): return (u[2], -u[0], u[1])
def car_to_unity(c): return (-c[1], c[2], c[0])


def fit_camera(scene, cam, pos, centre, pts, want):
    from bpy_extras.object_utils import world_to_camera_view
    pos = Vector(pos); target = Vector(centre); fov = 40.0
    P = [Vector(p) for p in pts]

    def proj(target, fov):
        cam.location = pos; cam.rotation_euler = (target - pos).to_track_quat('-Z', 'Y').to_euler(); cam.data.angle = math.radians(fov)
        bpy.context.view_layer.update()
        xs, ys = [], []
        for p in P:
            c = world_to_camera_view(scene, cam, p); xs.append(c.x); ys.append(c.y)
        return min(xs), max(xs), min(ys), max(ys)
    for _ in range(18):
        x0, x1, y0, y1 = proj(target, fov)
        depth = (target - pos).length; half_h = depth * math.tan(math.radians(fov) / 2); half_w = half_h * 16 / 9
        m = cam.matrix_world.to_3x3(); right, up = m @ Vector((1, 0, 0)), m @ Vector((0, 1, 0))
        target = target + right * ((x0 + x1) / 2 - 0.5) * 2 * half_w + up * ((y0 + y1) / 2 - 0.5) * 2 * half_h
        ex, ey = x1 - x0, y1 - y0
        r = max(ex, ey) / (1 - 2 * want)
        fov = 2 * math.degrees(math.atan(math.tan(math.radians(fov) / 2) * r ** 0.9))
    x0, x1, y0, y1 = proj(target, fov)
    return target, fov, dict(left=round(x0, 4), right=round(1 - x1, 4), bottom=round(y0, 4), top=round(1 - y1, 4))


def compose_side_by_side(left_png, right_png, out_png, bg=(58 / 255, 63 / 255, 74 / 255), div=True):
    import numpy as np
    A = bpy.data.images.load(str(left_png)); B = bpy.data.images.load(str(right_png))
    aw, ah = A.size; bw, bh = B.size
    na = (960, int(round(ah * 960 / aw))); nb = (960, int(round(bh * 960 / bw)))
    A.scale(*na); B.scale(*nb)
    W, Hh = 1920, 1080
    canvas = np.zeros((Hh, W, 4), dtype=np.float32); canvas[:, :, 0], canvas[:, :, 1], canvas[:, :, 2], canvas[:, :, 3] = bg[0], bg[1], bg[2], 1.0
    a = np.empty(na[0] * na[1] * 4, dtype=np.float32); A.pixels.foreach_get(a); a = a.reshape(na[1], na[0], 4)
    b = np.empty(nb[0] * nb[1] * 4, dtype=np.float32); B.pixels.foreach_get(b); b = b.reshape(nb[1], nb[0], 4)
    ya, yb = (Hh - na[1]) // 2, (Hh - nb[1]) // 2
    canvas[ya:ya + na[1], 0:960, :] = a; canvas[yb:yb + nb[1], 960:1920, :] = b
    if div: canvas[:, 959:961, :3] = 0.0
    C = bpy.data.images.new('cmp', W, Hh, alpha=True); C.colorspace_settings.name = 'sRGB'
    C.pixels.foreach_set(canvas.reshape(-1)); C.filepath_raw = str(out_png); C.file_format = 'PNG'; C.save()
    for im in (A, B, C): bpy.data.images.remove(im)


def main():
    SHOTS.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene; setup(scene)
    obs = build_scene('flat')
    pts = [tuple(o.matrix_world @ v.co) for o in obs for v in o.data.vertices]
    xmin = min(p[0] for p in pts); xmax = max(p[0] for p in pts)
    cxm = 0.5 * (xmin + xmax)
    log('car x', round(xmin, 4), round(xmax, 4), 'length', round(xmax - xmin, 4))
    # camera.json today (T-029): Unity position (0.8, 0.6, 1.8), euler (15, 212.4, 0), fov 40.  The car is now 0.223 longer: keep the LINE OF SIGHT direction and the 3/4 side, move the camera back along it until the four margins are >= 8 % with the fitted fov kept at 40 where possible
    cj = json.loads((ROOT / 'docs/style/camera.json').read_text(encoding='utf-8'))
    old_pos = Vector(cj['position'])
    best = None
    target_fov = float(cj['fov'])
    for k in [0.80 + 0.02 * i for i in range(0, 60)]:
        pos_u = (old_pos.x * k, old_pos.y * k, old_pos.z * k)
        cam = mk_cam('CAMF', unity_to_car(pos_u), look_dir=(0, 0, -1), fov_deg=40)
        tgt, fov, margins = fit_camera(scene, cam, unity_to_car(pos_u), (cxm, 0.0, 0.15), pts, MARGIN + 0.005)
        bpy.data.objects.remove(cam)
        if min(margins.values()) >= MARGIN and (best is None or abs(fov - target_fov) < abs(best[1] - target_fov)): best = (k, fov, tgt, margins, pos_u)
    if best is None: raise SystemExit('no camera position with all four margins >= 8 % in the scanned range')
    k, fov, tgt, margins, pos_u = best
    pos_car = Vector(unity_to_car(pos_u))
    fwd = (tgt - pos_car).normalized(); fu = car_to_unity(fwd)
    pitch = math.degrees(math.asin(-fu[1])); yaw = math.degrees(math.atan2(fu[0], fu[2])) % 360
    fit = dict(scale_of_old_position=round(k, 3), unity_position=[round(x, 4) for x in pos_u], unity_euler=[round(pitch, 3), round(yaw, 3), 0.0], fov_vertical=round(fov, 3), margins_fraction_of_frame=margins, margin_required=MARGIN,
               look_at_car_local=[round(x, 4) for x in tgt], old=dict(position=cj['position'], rotation=cj['rotation'], fov=cj['fov']), searched_k=[0.80, 1.98], target_fov=target_fov,
               light=dict(unity_from_car_centre_to_light=list(L_UNITY), car_local=[round(x, 5) for x in L_CAR], elevation_deg=round(math.degrees(math.asin(L_CAR.z)), 2), azimuth_from_nose_to_left_deg=round(math.degrees(math.atan2(L_CAR.y, L_CAR.x)), 2)))
    (HERE / 'camera_fit_v6.json').write_text(json.dumps(fit, indent=1) + '\n', encoding='utf-8')
    log('camera fit', json.dumps(fit))
    if STAGE == 'fit': return
    for mode in ('flat', 'shaded'):
        obs = build_scene(mode)
        cam34 = mk_cam('CAM34', pos_car, look_dir=tuple(fwd), fov_deg=fov)
        camS = mk_cam('CAM_SIDE', (cxm, 3.0, 0.17), rot_euler=(math.pi / 2, 0, math.pi), ortho=2.4)
        camT = mk_cam('CAM_TOP', (cxm, 0, 3.0), rot_euler=(0, 0, math.radians(-90)), ortho=2.4 * 16 / 9)
        render(scene, cam34, SHOTS / ('T035_iso34_%s.png' % mode)); render(scene, camS, SHOTS / ('T035_side_ortho_%s.png' % mode)); render(scene, camT, SHOTS / ('T035_top_ortho_%s.png' % mode))
        compose_side_by_side(SHOTS / ('T035_iso34_%s.png' % mode), ROOT / 'docs/style/baseline_v1.png', SHOTS / ('T035_compare_baseline_%s.png' % mode))
        for c in (cam34, camS, camT): bpy.data.objects.remove(c)
    # v5 vs v6 orthographic side, both flat, same scale (the v6 car is 0.223 longer): v5 is imported through the same function from its own OBJ
    global STEM
    keep = STEM
    STEM = 'q18_car_v5'; obs = build_scene('flat'); cam = mk_cam('CAMV5', (0.5 * (1.352 - 0.275), 3.0, 0.17), rot_euler=(math.pi / 2, 0, math.pi), ortho=2.4); render(scene, cam, SHOTS / '_v5_side_tmp.png'); bpy.data.objects.remove(cam)
    STEM = keep; obs = build_scene('flat'); cam = mk_cam('CAMV6', (cxm, 3.0, 0.17), rot_euler=(math.pi / 2, 0, math.pi), ortho=2.4); render(scene, cam, SHOTS / '_v6_side_tmp.png')
    compose_side_by_side(SHOTS / '_v5_side_tmp.png', SHOTS / '_v6_side_tmp.png', SHOTS / 'T035_v5_v6_side.png', div=True)
    for f in ('_v5_side_tmp.png', '_v6_side_tmp.png'): (SHOTS / f).unlink()
    log('rendered')


main()
