"""render_v8.py -- T-037 item 4: renders the pictures listed in a JSON job file.  Blender only draws; every pose is computed beforehand in Python (make_jobs_v8.py) and handed over as OBJ files in car-local coordinates.
Run (repo root):   D:/blender/blender.exe -b --factory-startup --python tools/blender/render_v8.py -- <jobs.json>
Flat pictures: no light, no shadow, no AO, no outline, no dither; background exactly #3A3F4A; 1920 x 1080 PNG.
Cameras are given by an explicit 3x3 rotation (columns = camera right, up, back), never by a track constraint (a camera looking straight down degenerates in to_track_quat: lesson of T-035r1).
Each job: name, obj (path), camera {type 'ortho'|'persp', eye [x,y,z], right [..], up [..], px_per_m (ortho) or fov_deg (persp)}, optional crop.
"""
import bpy
import bmesh
import math
import json
import sys
from pathlib import Path
from mathutils import Vector, Matrix

W, H = 1920, 1080
BG = '3A3F4A'
ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
JOBS = json.loads(Path(ARGS[0]).read_text(encoding='utf-8'))
OUTDIR = Path(JOBS['outdir'])
RESULT = {}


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
            v.append((float(t[3]), float(t[1]), float(t[2])))       # obj (x, y, z) -> car-local (z, x, y)
        elif t[0] == 'o':
            cur = t[1]
            objs[cur] = []
        elif t[0] == 'usemtl':
            mtl = t[1]
        elif t[0] == 'f' and cur is not None:
            objs[cur].append((mtl, [int(c.split('/')[0]) - 1 for c in t[1:]]))
    return v, objs


MATCOL = {'Grey': 'A0A4AC', 'Moving_Grey': 'D4D8E0', 'Fixed_DarkGrey': '656C7C', 'Wheel_Grey': '7A808E', 'Frame_Grey': '8C919B', 'Recess_Grey': '2E323B'}


def build(obj_path):
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    for m in list(bpy.data.materials):
        bpy.data.materials.remove(m)
    mats = {}
    for name, hx in MATCOL.items():
        m = bpy.data.materials.new(name)
        r, g, b = [srgb2lin(c) for c in hex_rgb(hx)]
        m.diffuse_color = (r, g, b, 1)
        mats[name] = m
    v, objs = read_obj(obj_path)
    for oname, faces in objs.items():
        bm = bmesh.new()
        used = []
        for mname, idx in faces:
            try:
                f = bm.faces.new([bm.verts.new(v[i]) for i in idx])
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
            me.materials.append(mats.get(mname, mats['Grey']))
        ob = bpy.data.objects.new(oname, me)
        bpy.context.scene.collection.objects.link(ob)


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
    try:
        scene.render.dither_intensity = 0.0
    except Exception:
        pass
    try:
        scene.display.render_aa = 'OFF'
    except Exception:
        pass
    w = bpy.data.worlds.new('W')
    scene.world = w
    r, g, b = [srgb2lin(c) for c in hex_rgb(BG)]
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


def make_camera(cam, w):
    cd = bpy.data.cameras.new('C')
    cd.clip_start, cd.clip_end = 0.01, 100
    if cam['type'] == 'ortho':
        cd.type = 'ORTHO'
        cd.ortho_scale = w / cam['px_per_m']             # the ortho scale is the width of the picture in metres
    else:
        cd.type = 'PERSP'
        cd.sensor_fit = 'VERTICAL'
        cd.angle = math.radians(cam['fov_deg'])
    ob = bpy.data.objects.new('C', cd)
    bpy.context.scene.collection.objects.link(ob)
    right = Vector(cam['right']).normalized()
    up = Vector(cam['up']).normalized()
    back = right.cross(up).normalized()
    M = Matrix(((right.x, up.x, back.x), (right.y, up.y, back.y), (right.z, up.z, back.z)))
    ob.location = Vector(cam['eye'])
    ob.rotation_euler = M.to_euler()
    return ob


def main():
    OUTDIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    setup(scene)
    from bpy_extras.object_utils import world_to_camera_view
    for job in JOBS['jobs']:
        w, h = job.get('res', [W, H])
        scene.render.resolution_x, scene.render.resolution_y = w, h
        build(job['obj'])
        cam = make_camera(job['camera'], w)
        scene.camera = cam
        scene.render.filepath = str(OUTDIR / (job['name'] + '.png'))
        bpy.ops.render.render(write_still=True)
        rec = {}
        for label, p in job.get('probe', {}).items():
            c = world_to_camera_view(scene, cam, Vector(p))
            rec[label] = [round(c.x * w, 2), round((1 - c.y) * h, 2)]
        RESULT[job['name']] = rec
        print('rendered', job['name'], rec, flush=True)
        bpy.data.objects.remove(cam)
    (OUTDIR / 'render_result.json').write_text(json.dumps(RESULT, indent=1), encoding='utf-8')


main()
