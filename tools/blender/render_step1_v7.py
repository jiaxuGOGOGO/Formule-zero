"""render_step1_v7.py -- T-035r1 step 1 pictures (flat: no light, no shadow, no AO, no outline; background #3A3F4A).  Run (repo root):
    D:/blender/blender.exe -b --factory-startup --python tools/blender/render_step1_v7.py
Reads the EXPORTED q18_car_v7.obj.  1920x1080 PNG into unity/Q18_Unity/Assets/Art/Test/shots/ with the prefix T035r1s1_ .
  side_ortho_flat           orthographic, line of sight exactly along -y (camera on the +y side), the whole car, length >= 1500 px
  top_ortho_flat            orthographic from above (nose to the image top), whole car, length >= 1500 px
  front_ortho_steer_flat    orthographic from the front (looking along -x), front wheels steered +0.4636 rad about the vertical axis through the wheel centre
  wing_side_crop_flat       front wing, side, orthographic, x 1.10..1.52, >= 2000 px/m
  wing_top_crop_flat        front wing, top, orthographic, same scale
  iso34_flat                optional, front upper 3/4
Every picture: scale (px per metre) and the pixel of the rear-axle centre (x = 0, y = 0, z = 0 on the ground) are written to t035r1s1_pictures.json.
"""
import bpy, bmesh, math, json, sys
from pathlib import Path
from mathutils import Vector, Matrix

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
SHOTS = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
STEER = 0.4636
MATS = {'Body_MossGreen': 'D7262E', 'Front_Scarlet': '7A0A0F', 'Tyre_Black': '1D1D1E', 'Rim_Steel': 'C9CDD2', 'Marking_White': 'F5F3EE', 'Tyre_Sidewall': '1B1D22', 'Wheel_Face': '14161A'}
W, H = 1920, 1080
PICS = {}


def hex_rgb(h):
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def srgb2lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def read_obj(path):
    v = []
    objs = {}
    cur = None
    mtl = None
    for line in Path(path).read_text().splitlines():
        t = line.split()
        if not t:
            continue
        if t[0] == 'v':
            v.append((float(t[3]), float(t[1]), float(t[2])))
        elif t[0] == 'o':
            cur = t[1]
            objs[cur] = []
        elif t[0] == 'usemtl':
            mtl = t[1]
        elif t[0] == 'f':
            objs[cur].append((mtl, [int(c.split('/')[0]) - 1 for c in t[1:]]))
    return v, objs


def build(steer=0.0):
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    for m in list(bpy.data.materials):
        bpy.data.materials.remove(m)
    mats = {}
    for name, hx in MATS.items():
        m = bpy.data.materials.new(name)
        r, g, b = [srgb2lin(c) for c in hex_rgb(hx)]
        m.diffuse_color = (r, g, b, 1)
        mats[name] = m
    v, objs = read_obj(CAR / 'q18_car_v7.obj')
    made = []
    for oname, faces in objs.items():
        pts = [Vector(p) for p in v]
        if steer and oname in ('WHEEL_FL', 'WHEEL_FR'):
            cx, cy = 1.0, (0.3 if oname == 'WHEEL_FL' else -0.3)
            c, s = math.cos(steer), math.sin(steer)
            pts = [Vector((cx + (p.x - cx) * c - (p.y - cy) * s, cy + (p.x - cx) * s + (p.y - cy) * c, p.z)) for p in pts]
        bm = bmesh.new()
        used = []
        for mname, idx in faces:
            try:
                f = bm.faces.new([bm.verts.new(pts[i]) for i in idx])
            except ValueError:
                continue
            f.smooth = False
            if mname not in used:
                used.append(mname)
            f.material_index = used.index(mname)
        me = bpy.data.meshes.new(oname)
        bm.to_mesh(me)
        bm.free()
        for mname in used:
            me.materials.append(mats[mname])
        ob = bpy.data.objects.new(oname, me)
        bpy.context.scene.collection.objects.link(ob)
        made.append(ob)
    return made


def setup(scene):
    for eng in ('BLENDER_WORKBENCH', 'BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        try:
            scene.render.engine = eng
            break
        except Exception:
            pass
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = W, H, 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.image_settings.color_depth = '8'
    try:
        scene.view_settings.view_transform = 'Standard'
    except Exception:
        pass
    w = bpy.data.worlds.new('W')
    scene.world = w
    r, g, b = [srgb2lin(c) for c in hex_rgb('3A3F4A')]
    w.color = (r, g, b)
    try:
        w.use_nodes = True
        bgn = w.node_tree.nodes.get('Background')
        if bgn:
            bgn.inputs['Color'].default_value = (r, g, b, 1)
    except Exception:
        pass
    sh = scene.display.shading
    sh.light = 'FLAT'
    sh.color_type = 'MATERIAL'
    sh.show_shadows = False
    sh.show_cavity = False
    sh.show_object_outline = False
    try:
        sh.show_specular_highlight = False
    except Exception:
        pass
    try:
        scene.render.dither_intensity = 0.0          # the background must be exactly #3A3F4A: the default dither adds +-1 noise to every pixel
    except Exception:
        pass
    # no anti-aliasing: a flat picture whose pixels are exactly the material colours or the background (the measurements read single pixels)
    try:
        scene.display.render_aa = 'OFF'
    except Exception:
        pass
    try:
        scene.render.filter_size = 0.0
    except Exception:
        pass


def ortho_cam(name, loc, look, up, scale_px_per_m):
    """orthographic camera; ortho_scale is the width of the frame in metres = W / px_per_m"""
    cd = bpy.data.cameras.new(name)
    cd.type = 'ORTHO'
    cd.ortho_scale = W / scale_px_per_m
    cd.clip_start, cd.clip_end = 0.01, 100
    ob = bpy.data.objects.new(name, cd)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = loc
    ob.rotation_euler = Vector(look).to_track_quat('-Z', 'Y').to_euler() if up is None else Vector(look).to_track_quat('-Z', up).to_euler()
    return ob


def shoot(name, cam, scale, mapping):
    """render and record: scale (px per metre) and the pixel of the rear-axle centre (0, 0, 0) -> (px, py) with the pixel origin at the top-left corner of the image"""
    sc = bpy.context.scene
    sc.camera = cam
    sc.render.filepath = str(SHOTS / ('T035r1s1_' + name + '.png'))
    bpy.ops.render.render(write_still=True)
    # project the origin
    from bpy_extras.object_utils import world_to_camera_view
    c = world_to_camera_view(sc, cam, Vector((0, 0, 0)))
    px, py = c.x * W, (1 - c.y) * H
    PICS[name] = dict(px_per_m=round(scale, 3), origin_px=[round(px, 2), round(py, 2)], mapping=mapping, size=[W, H])
    print('rendered', name, PICS[name])


def main():
    SHOTS.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    setup(scene)
    cx_car = 0.5 * (1.5 - 0.35)
    build()
    # side, 1000 px/m: camera on +y looking along -y (nose to the image left): column = W/2 + (cx - x) * s ; row = H/2 + (cz - z) * s
    cam = ortho_cam('S', (cx_car, 3.0, 0.15), (0, -1, 0), 'Y', 1000.0)
    shoot('side_ortho_flat', cam, 1000.0, 'nose at the image left: column = 960 + (%.3f - x) * 1000 ; row = 540 + (0.150 - z) * 1000' % cx_car)
    bpy.data.objects.remove(cam)
    # top, 1000 px/m, car lying with the nose to the image LEFT (a 1.85 m car does not fit a 1080 px high picture upright): column = 960 + (cx - x) * 1000 ; row = 540 + y * 1000 (+y = car left = image down)
    cam = ortho_cam('T', (cx_car, 0.0, 3.0), (0, 0, -1), 'Y', 1000.0)
    cam.rotation_euler = (0.0, 0.0, math.pi)      # looking down -z, rotated 180 degrees about the view axis: the image right is -x (NOSE AT THE IMAGE LEFT) and the image up is -y.  to_track_quat() is degenerate for a camera looking straight down, so the angle is set explicitly
    shoot('top_ortho_flat', cam, 1000.0, 'nose to the image LEFT ; column = 960 + (%.3f - x) * 1000 ; row measured downwards' % cx_car)
    bpy.data.objects.remove(cam)
    # wing crops, 2000 px/m.  side: x 1.10..1.55 (centre 1.325, 900 px wide), z 0.00..0.16 (centre 0.08, 320 px high) -> the picture is 1920 x 1080 so the frame shows more than the range: x 0.865..1.785 , z -0.19..0.35
    cam = ortho_cam('WS', (1.325, 3.0, 0.08), (0, -1, 0), 'Y', 2000.0)
    shoot('wing_side_crop_flat', cam, 2000.0, 'nose at the image left: column = 960 + (1.325 - x) * 2000 ; row = 540 + (0.080 - z) * 2000 ; the requested range x 1.10..1.55, z 0..0.16 = columns %d..%d, rows %d..%d' %
          (960 + (1.325 - 1.55) * 2000, 960 + (1.325 - 1.10) * 2000, 540 + (0.08 - 0.16) * 2000, 540 + (0.08 - 0.0) * 2000))
    bpy.data.objects.remove(cam)
    cam = ortho_cam('WT', (1.325, 0.0, 3.0), (0, 0, -1), 'Y', 2000.0)
    cam.rotation_euler = (0.0, 0.0, math.pi)      # looking down -z, rotated 180 degrees about the view axis: the image right is -x (NOSE AT THE IMAGE LEFT) and the image up is -y.  to_track_quat() is degenerate for a camera looking straight down, so the angle is set explicitly
    shoot('wing_top_crop_flat', cam, 2000.0, 'nose to the image LEFT ; column = 960 + (1.325 - x) * 2000 ; row = 540 + y * 2000 (+y = image down; the right side of the car (-y) is in the upper half) ; |y| <= 0.36 = rows %d..%d' % (540 - 0.36 * 2000, 540 + 0.36 * 2000))
    bpy.data.objects.remove(cam)
    # extra picture (not in the ruling): the 2000 px/m top crop shows only |y| <= 0.27, so the five tip steps (half spans 0.340 .. 0.280) are out of the frame; 1400 px/m shows |y| <= 0.386
    cam = ortho_cam('WT14', (1.325, 0.0, 3.0), (0, 0, -1), 'Y', 1400.0)
    cam.rotation_euler = (0.0, 0.0, math.pi)      # looking down -z, rotated 180 degrees about the view axis: the image right is -x (NOSE AT THE IMAGE LEFT) and the image up is -y.  to_track_quat() is degenerate for a camera looking straight down, so the angle is set explicitly
    shoot('wing_top_crop_1400_flat', cam, 1400.0, 'nose to the image LEFT ; column = 960 + (1.325 - x) * 1400 ; row = 540 + y * 1400 (+y = image down, checked on the DISC_FR block of the right side of the car, which is in the upper half) ; |y| <= 0.386 = rows 0..1080')
    bpy.data.objects.remove(cam)
    # front view with the full steering lock (+0.4636 rad)
    build(steer=STEER)
    cam = ortho_cam('F', (4.0, 0.0, 0.17), (-1, 0, 0), None, 1700.0)
    # explicit orientation: view direction -x, image right = +y (the left of the car is on the right of the picture), image up = +z.  Matrix columns = camera right, up, back (= -view direction).
    cam.rotation_euler = Matrix(((0, 0, 1), (1, 0, 0), (0, 1, 0))).to_euler()
    shoot('front_ortho_steer_flat', cam, 1700.0, 'looking along -x from the front ; +y (car left) is the image RIGHT ; column = 960 + y * 1700 ; row = 540 + (0.17 - z) * 1700 ; front wheels steered %+.4f rad' % STEER)
    bpy.data.objects.remove(cam)
    (ROOT / 't035r1s1_pictures.json').write_text(json.dumps(PICS, indent=1), encoding='utf-8')


main()
