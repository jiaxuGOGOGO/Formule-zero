"""T-035  Q18 car model v6  --  Blender headless build (length 1.850, aero parts opened up; docs/style/art-spec-v1.md items 11-13, user brief T-035).
Geometry lives in car_kit.py (spline loft / aerofoil / tube / prism), car_params_v6.py (the one table of numbers), body_v6.py (monocoque, floor, pods, halo, suspension, vanes),
wheel_v6.py (tyres), wings_v6.py (front wing, nose, rear wing).  This file only assembles them, writes OBJ/MTL/JSON and renders.

Run (repo root):  D:/blender/blender.exe -b --factory-startup --python tools/blender/build_car_v6.py -- [--no-render]
"""
import bpy, bmesh, math, json, sys
from pathlib import Path
from mathutils import Vector

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
DO_RENDER = '--no-render' not in ARGS
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import car_kit as K
from car_params_v6 import *
import body_v6 as B
import wheel_v6 as W
try:
    import wings_v6 as WG
except ImportError:
    WG = None

ROOT = HERE.parents[1]
OUT_CAR = ROOT / 'unity/Q18_Unity/Assets/Art/Production/car'
OUT_SHOT = ROOT / 'unity/Q18_Unity/Assets/Art/Test/shots'
DBG = ROOT / 't035_dbg'
HANDOFF = ROOT / 'html/handoff.json'
BASELINE = ROOT / 'docs/style/baseline_v1.png'
REPORT_PREV = OUT_CAR / 'geometry_report_v5.json'
STEM = 'q18_car_v6'
MARGIN = 0.08
CAM_POS_UNITY = (1.0, 0.75, 2.3)
H_TOL = 0.008
TRI_BUDGET = TRI_TOTAL


def log(*a): print('T035|', *a, flush=True)


# ---------------------------------------------------------------- blender objects
def srgb2lin(c): return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
def hex_rgb(h): return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def make_materials():
    out = []
    for name, hx in MATS:
        m = bpy.data.materials.new(name); r, g_, b = [srgb2lin(c) for c in hex_rgb(hx)]
        m.diffuse_color = (r, g_, b, 1)
        try:
            m.use_nodes = True
            bs = m.node_tree.nodes.get('Principled BSDF')
            if bs:
                bs.inputs['Base Color'].default_value = (r, g_, b, 1); bs.inputs['Roughness'].default_value = 1.0
        except Exception as e:
            log('material nodes skipped', name, e)
        out.append(m)
    return out


def make_object(name, g, pivot, mats, coll):
    pv = tuple(pivot)
    bm = bmesh.new(); vmap = {}

    def V(p, gr):
        k = (gr, round(p[0], 6), round(p[1], 6), round(p[2], 6))
        v = vmap.get(k)
        if v is None:
            v = bm.verts.new((k[1] - pv[0], k[2] - pv[1], k[3] - pv[2])); vmap[k] = v
        return v
    skipped = 0
    for (a, b, c, d, m, gr) in g.f:
        vs = []
        for p in (a, b, c, d):
            v = V(p, gr)
            if v not in vs: vs.append(v)
        if len(vs) < 3: skipped += 1; continue
        n = Vector((0, 0, 0))
        for i in range(1, len(vs) - 1): n += (vs[i].co - vs[0].co).cross(vs[i + 1].co - vs[0].co)
        if n.length < 1e-10: skipped += 1; continue
        try:
            f = bm.faces.new(vs); f.material_index = m; f.smooth = False
        except ValueError:
            skipped += 1
    me = bpy.data.meshes.new(name + '_mesh'); bm.to_mesh(me); bm.free()
    for m in mats: me.materials.append(m)
    ob = bpy.data.objects.new(name, me); ob.location = pv
    coll.objects.link(ob)
    ob['skipped_faces'] = skipped
    return ob


def box_mesh(name, boxes, mats):
    """closed cutter solids (x0,x1,y0,y1,z0,z1); all faces material 0"""
    bm = bmesh.new()
    for (x0, x1, y0, y1, z0, z1) in boxes:
        v = [bm.verts.new(p) for p in ((x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1))]
        for idx in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (0, 4, 7, 3), (1, 2, 6, 5)):
            f = bm.faces.new([v[i] for i in idx]); f.material_index = 0
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for m in mats: me.materials.append(m)
    return me


def carve(name, g, sd, cutters, mats, coll):
    """exact-boolean the grooves into one closed solid; returns (mesh, cutter boxes in world coords)"""
    ob = make_object('TMP_' + name, g, (0, 0, 0), mats, coll)
    boxes = []
    for gid, x0, x1, z0, z1 in cutters:
        w_at = POD_W                                  # the groove lies in the planar part of the wall (stations 0.45..0.60 are both 0.154)
        ya, yb = sorted((sd * (w_at - GROOVE_D), sd * (w_at + 0.010)))
        boxes.append((x0, x1, ya, yb, z0, z1))
    cm = box_mesh('CUT_' + name, boxes, mats)
    co = bpy.data.objects.new('CUT_' + name, cm); coll.objects.link(co)
    md = ob.modifiers.new('carve', 'BOOLEAN'); md.object = co; md.operation = 'DIFFERENCE'; md.solver = 'EXACT'
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), depsgraph=dg)
    n_in = len(ob.data.polygons)
    bpy.data.objects.remove(ob); bpy.data.objects.remove(co)
    log('carve', name, 'faces', n_in, '->', len(me.polygons), 'verts', len(me.vertices))
    return me, boxes


def append_mesh(bm, me, boxes):
    """append a mesh to a bmesh; faces lying inside a cutter box (the groove walls / bottoms) get the dark Tyre_Black slot"""
    vm = [bm.verts.new(v.co) for v in me.vertices]; groove_faces = 0
    for p in me.polygons:
        f = bm.faces.new([vm[i] for i in p.vertices]); f.material_index = p.material_index; f.smooth = False
        c = p.center
        for (x0, x1, y0, y1, z0, z1) in boxes:
            e = 2e-5
            if x0 - e <= c.x <= x1 + e and y0 - e <= c.y <= y1 + e and z0 - e <= c.z <= z1 + e:
                f.material_index = BLK; groove_faces += 1; break
    return groove_faces


def mesh_stats(ob):
    me = ob.data; bm = bmesh.new(); bm.from_mesh(me); bm.edges.ensure_lookup_table()
    loc = ob.location
    co = [v.co + loc for v in bm.verts]
    mn = [min(p[i] for p in co) for i in range(3)]; mx = [max(p[i] for p in co) for i in range(3)]
    tris = sum(len(f.verts) - 2 for f in bm.faces)
    boundary = sum(1 for e in bm.edges if len(e.link_faces) == 1)
    nonman = sum(1 for e in bm.edges if len(e.link_faces) > 2)
    wire = sum(1 for e in bm.edges if len(e.link_faces) == 0)
    vol = bm.calc_volume(signed=True)
    seen = set(); isl = 0
    for v0 in bm.verts:
        if v0.index in seen: continue
        isl += 1; st = [v0]; seen.add(v0.index)
        while st:
            v = st.pop()
            for e in v.link_edges:
                w = e.other_vert(v)
                if w.index not in seen: seen.add(w.index); st.append(w)
    used = sorted({f.material_index for f in bm.faces})
    st = dict(verts=len(bm.verts), faces=len(bm.faces), triangles=tris, boundary_edges=boundary, nonmanifold_edges=nonman, wire_edges=wire,
              closed=(boundary == 0 and wire == 0 and nonman == 0), islands=isl, signed_volume=round(vol, 9),
              bbox_min=[round(x, 6) for x in mn], bbox_max=[round(x, 6) for x in mx], bbox_size=[round(mx[i] - mn[i], 6) for i in range(3)],
              materials_used=[MATS[i][0] for i in used], skipped_faces=int(ob.get('skipped_faces', 0)))
    bm.free()
    return st


def wheel_face_areas(ob, sd):
    """outboard-facing area projected on the wheel plane, per material (NOMINAL: occlusion by the spokes is not subtracted here; verify_car_v5.py rasterises the visible share)"""
    bm = bmesh.new(); bm.from_mesh(ob.data); bm.normal_update()
    out = {}
    for f in bm.faces:
        ny = f.normal.y * sd
        if ny > 0.5:
            nm = MATS[f.material_index][0]
            out[nm] = out.get(nm, 0.0) + f.calc_area() * ny
    bm.free()
    return out


def to_unity(p): return [round(-p[1], 6), round(p[2], 6), round(p[0], 6)]


# ---------------------------------------------------------------- export helpers (same as v3)
def fix_mtl(mtl_path):
    txt = Path(mtl_path).read_text(); out = []; cur = None
    kd = {n: hex_rgb(h) for n, h in MATS}
    for line in txt.splitlines():
        if line.startswith('newmtl '): cur = line.split(None, 1)[1].strip()
        if line.startswith('Kd ') and cur in kd:
            line = 'Kd %.6f %.6f %.6f' % kd[cur]
        out.append(line)
    Path(mtl_path).write_text('\n'.join(out) + '\n')


def add_groups(obj_path):
    out = []
    for l in Path(obj_path).read_text().splitlines():
        out.append(l)
        if l.startswith('o '): out.append('g ' + l[2:])
    Path(obj_path).write_text('\n'.join(out) + '\n')


def patch_mtllib(obj_path, mtl_name):
    lines = Path(obj_path).read_text().splitlines()
    lines = [('mtllib ' + mtl_name) if l.startswith('mtllib ') else l for l in lines]
    Path(obj_path).write_text('\n'.join(lines) + '\n')


def export_obj(path, objs, apply_transform):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.wm.obj_export(filepath=str(path), check_existing=False, forward_axis='X', up_axis='Y', global_scale=1.0, apply_modifiers=False,
                          apply_transform=apply_transform, export_selected_objects=True, export_uv=False, export_normals=True, export_colors=False,
                          export_materials=True, export_triangulated_mesh=True, export_object_groups=False, export_material_groups=False,
                          export_vertex_groups=False, export_smooth_groups=False, path_mode='STRIP')


def read_obj(path):
    v = []; tris = 0; objs = []
    for line in Path(path).read_text().splitlines():
        if line.startswith('v '): v.append(tuple(float(x) for x in line.split()[1:4]))
        elif line.startswith('f '): tris += len(line.split()) - 3
        elif line.startswith('o '): objs.append(line.split(None, 1)[1].strip())
    return v, tris, objs


def obj_to_car(p): return (p[2], p[0], p[1])


# ---------------------------------------------------------------- main
SOLID_RANGES = []          # (name, first face index, last face index + 1) inside the BODY G, in the order the faces were created


def tagged(g, name, fn, *args):
    i0 = len(g.f); r = fn(g, *args); SOLID_RANGES.append((name, i0, len(g.f))); return r


def build_all_geometry():
    """returns (dict name -> (G, pivot) for the 15 objects, info dict)"""
    body = K.G(); info = {}
    tagged(body, 'monocoque', B.build_monocoque); tagged(body, 'airbox', B.build_airbox); tagged(body, 'floor', B.build_floor)
    for sd in (1, -1):
        tagged(body, 'pod_%s' % ('L' if sd > 0 else 'R'), B.build_pod, sd); tagged(body, 'pod_extras_%s' % ('L' if sd > 0 else 'R'), B.build_pod_extras, sd)
    tagged(body, 'suspension', B.build_suspension); tagged(body, 'halo', B.build_halo); tagged(body, 'turning_vanes', B.build_turning_vanes)
    parts = {}
    fw_g = K.G(); rw_g = K.G()
    if WG is not None:
        i0 = len(body.f); pv_fw, info_fw = WG.build_front_wing(body, fw_g); SOLID_RANGES.append(('front_wing', i0, len(body.f))); info['front_wing'] = info_fw
        i0 = len(body.f); WG.build_nose(body); SOLID_RANGES.append(('nose', i0, len(body.f)))
        i0 = len(body.f); pv_rw, info_rw = WG.build_rear_wing(body, rw_g); SOLID_RANGES.append(('rear_wing', i0, len(body.f))); info['rear_wing'] = info_rw
        parts['FW_FLAP'] = (fw_g, pv_fw); parts['RW_FLAP'] = (rw_g, pv_rw)
    else:
        raise SystemExit('wings_v6 is required')
    parts['BODY'] = (body, (0.0, 0.0, 0.0))
    for nm, sd in (('POD_LOUVER_L', 1), ('POD_LOUVER_R', -1)): parts[nm] = B.build_louver(sd)
    parts['DIFF_FLAP'] = B.build_diff_flap(); parts['SPINE'] = B.build_spine(); parts['TAIL_BAR'] = B.build_tail_bar(); parts['DISC_FR'] = B.build_disc_fr()
    for nm, sd in (('FENDER_FL', 1), ('FENDER_FR', -1)): parts[nm] = B.build_fender(sd)
    winfo = {}
    for nm, wx, wy, Hh, dish in (('WHEEL_RL', 0.0, 0.3, HR, DISH_REAR), ('WHEEL_RR', 0.0, -0.3, HR, DISH_REAR), ('WHEEL_FL', 1.0, 0.3, HF, DISH_FRONT), ('WHEEL_FR', 1.0, -0.3, HF, DISH_FRONT)):
        g, pv, wi = W.build_wheel_v6_info(wx, wy, Hh, dish); parts[nm] = (g, pv); winfo[nm] = wi
    info['wheels'] = winfo
    return parts, info


def main():
    OUT_CAR.mkdir(parents=True, exist_ok=True); OUT_SHOT.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene; coll = bpy.data.collections.new('Q18_CAR'); scene.collection.children.link(coll)
    mats = make_materials()
    parts, ginfo = build_all_geometry()
    objs = {}
    for nm in ORDER:
        g, pv = parts[nm]
        objs[nm] = make_object(nm, g, pv, mats, coll)
    assert sorted(o.name for o in coll.objects) == sorted(ORDER), [o.name for o in coll.objects]

    stats = {nm: mesh_stats(objs[nm]) for nm in ORDER}
    tot_tris = sum(s['triangles'] for s in stats.values())
    allmin = [min(s['bbox_min'][i] for s in stats.values()) for i in range(3)]
    allmax = [max(s['bbox_max'][i] for s in stats.values()) for i in range(3)]
    size = [round(allmax[i] - allmin[i], 6) for i in range(3)]
    log('triangles_total', tot_tris, 'budget', TRI_TOTAL, 'body', stats['BODY']['triangles'], 'bbox_min', allmin, 'bbox_max', allmax, 'size(x,y,z)', size)
    for nm in ORDER:
        s = stats[nm]; log(nm, 'tris', s['triangles'], 'closed', s['closed'], 'bnd', s['boundary_edges'], 'nonman', s['nonmanifold_edges'], 'isl', s['islands'], 'zmax', s['bbox_max'][2])
    top_part = max(ORDER, key=lambda n: stats[n]['bbox_max'][2])
    log('highest part', top_part, stats[top_part]['bbox_max'][2])

    assembled = OUT_CAR / (STEM + '.obj')
    export_obj(assembled, [objs[n] for n in ORDER], True)
    fix_mtl(OUT_CAR / (STEM + '.mtl'))
    add_groups(assembled)
    part_files = {}
    for nm in ORDER:
        p = OUT_CAR / (STEM + '_' + nm + '.obj')
        export_obj(p, [objs[nm]], False)
        mt = OUT_CAR / (STEM + '_' + nm + '.mtl')
        if mt.exists(): mt.unlink()
        patch_mtllib(p, STEM + '.mtl'); part_files[nm] = p.name
    for nm in ORDER: objs[nm].data.polygons.foreach_set('use_smooth', [True] * len(objs[nm].data.polygons)); objs[nm].data.update()
    sm = OUT_CAR / (STEM + '_smoothnormals.obj')
    export_obj(sm, [objs[n] for n in ORDER], True)
    mt = OUT_CAR / (STEM + '_smoothnormals.mtl')
    if mt.exists(): mt.unlink()
    patch_mtllib(sm, STEM + '.mtl'); add_groups(sm)
    for nm in ORDER: objs[nm].data.polygons.foreach_set('use_smooth', [False] * len(objs[nm].data.polygons)); objs[nm].data.update()

    body_g = parts['BODY'][0]
    SOLID_DIR = HERE / 'fixtures_v6'; SOLID_DIR.mkdir(exist_ok=True)         # one OBJ per BODY solid, read by verify_car_v6.py (committed as test fixtures)
    for f_ in SOLID_DIR.glob('*.obj'): f_.unlink()
    for f_ in SOLID_DIR.glob('*.mtl'): f_.unlink()
    for name_, i0_, i1_ in SOLID_RANGES:
        gg = K.G(); gg.f = body_g.f[i0_:i1_]; gg.grp = max([x[5] for x in gg.f] or [0])
        ob_ = make_object('S_' + name_, gg, (0, 0, 0), mats, coll)
        export_obj(SOLID_DIR / (name_ + '.obj'), [ob_], True)
        mt_ = SOLID_DIR / (name_ + '.mtl')
        if mt_.exists(): mt_.unlink()
        bpy.data.objects.remove(ob_)
    v, otris, oobjs = read_obj(assembled)
    cv = [obj_to_car(p) for p in v]
    rb_min = [min(p[i] for p in cv) for i in range(3)]; rb_max = [max(p[i] for p in cv) for i in range(3)]
    rb_size = [round(rb_max[i] - rb_min[i], 6) for i in range(3)]
    diff_lw = [round(rb_size[0] - C_LEN, 6), round(rb_size[1] - C_WID, 6)]
    log('OBJ readback size(L,W,H)', rb_size, 'diff L/W vs contract', diff_lw, 'height', rb_size[2], 'tris', otris, 'objects', oobjs)
    part_local = {}
    for nm in ORDER:
        pv_, pt_, _ = read_obj(OUT_CAR / part_files[nm])
        pc = [obj_to_car(p) for p in pv_]
        part_local[nm] = dict(local_bbox_min=[round(min(p[i] for p in pc), 6) for i in range(3)], local_bbox_max=[round(max(p[i] for p in pc), 6) for i in range(3)], triangles=pt_, file=part_files[nm])
    pchg = {}
    try:
        v5 = json.loads(REPORT_PREV.read_text(encoding='utf-8'))['parts']
        for nm in ORDER:
            old = v5[nm]['pivot_carlocal']; new = [round(x, 6) for x in objs[nm].location]
            pchg[nm] = dict(old_v5=old, new_v6=new, diff=[round(new[i] - old[i], 6) for i in range(3)])
    except Exception as e:
        log('v5 report not readable', e)
    report = dict(
        task='T-035', blender=bpy.app.version_string, frame='car-local: X forward (rear axle 0, front axle 1), Y left, Z up, ground z=0; OBJ axes: forward_axis=X up_axis=Y',
        unity_mapping='Unity = (-y_car, z_car, x_car)  (CoordValidation.SrcToUnity)',
        contract=dict(length=C_LEN, width=C_WID, height=H_CAR, wheel_diameter=2 * WR, tyre_width_front=TYRE_WF, tyre_width_rear=TYRE_WR, track=TRACK, wheelbase=WB, wheel_center_height=WR,
                      triangle_budget=dict(total=TRI_TOTAL, body_min=TRI_BODY_MIN, wheel_max=TRI_WHEEL_MAX), front_overhang=FRONT_OVERHANG, rear_overhang=REAR_OVERHANG),
        measured=dict(source='re-parsed assembled OBJ ' + assembled.name, bbox_min=[round(x, 6) for x in rb_min], bbox_max=[round(x, 6) for x in rb_max], size_length_width_height=rb_size,
                      diff_length_width_vs_contract=diff_lw, diff_height_vs_contract=round(rb_size[2] - H_CAR, 6), triangles_in_obj=otris, triangles_blender=tot_tris, objects_in_obj=oobjs,
                      highest_part=top_part, highest_z=stats[top_part]['bbox_max'][2], wheel_top_z=2 * WR),
        geometry_info=ginfo,
        materials=[dict(slot=i, name=n, hex='#' + h) for i, (n, h) in enumerate(MATS)],
        files=dict(assembled=assembled.name, smooth_normals=sm.name, mtl=STEM + '.mtl', parts=part_files),
        parts={nm: dict(stats[nm], **part_local[nm], pivot_carlocal=[round(x, 6) for x in objs[nm].location], pivot_unity=to_unity(objs[nm].location)) for nm in ORDER},
        pivot_changes_vs_v5=pchg)
    if DO_RENDER:
        report['renders'] = render_all(objs, ORDER)
    (OUT_CAR / 'geometry_report_v6.json').write_text(json.dumps(report, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    log('report written', OUT_CAR / 'geometry_report_v6.json')


# ---------------------------------------------------------------- renders
def setup_render(scene):
    res = {}
    for eng in ('BLENDER_WORKBENCH', 'BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        try:
            scene.render.engine = eng; res['engine'] = eng; break
        except Exception as e:
            log('engine', eng, 'unavailable:', str(e)[:80])
    scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = 1920, 1080, 100
    scene.render.image_settings.file_format = 'PNG'; scene.render.image_settings.color_mode = 'RGBA'; scene.render.image_settings.color_depth = '8'
    try: scene.view_settings.view_transform = 'Standard'
    except Exception as e: log('view_transform', e)
    w = bpy.data.worlds.new('W'); scene.world = w
    r, g, b = [srgb2lin(c) for c in hex_rgb('3A3F4A')]
    w.color = (r, g, b)
    try:
        w.use_nodes = True; bgn = w.node_tree.nodes.get('Background')
        if bgn: bgn.inputs['Color'].default_value = (r, g, b, 1)
    except Exception: pass
    if res['engine'] == 'BLENDER_WORKBENCH':
        sh = scene.display.shading
        sh.light = 'STUDIO'; sh.color_type = 'MATERIAL'; sh.show_shadows = False; sh.show_cavity = False; sh.show_object_outline = False
        try: sh.show_specular_highlight = False
        except Exception as e: log('specular', e)
        try: scene.display.render_aa = '8'
        except Exception: pass
    return res


def mk_cam(name, loc, rot_euler=None, look_dir=None, ortho=None, fov_deg=None):
    cd = bpy.data.cameras.new(name); cd.clip_start, cd.clip_end = 0.1, 100
    if ortho: cd.type = 'ORTHO'; cd.ortho_scale = ortho
    else: cd.sensor_fit = 'VERTICAL'; cd.angle = math.radians(fov_deg)
    ob = bpy.data.objects.new(name, cd); bpy.context.scene.collection.objects.link(ob); ob.location = loc
    if look_dir is not None: ob.rotation_euler = Vector(look_dir).to_track_quat('-Z', 'Y').to_euler()
    else: ob.rotation_euler = rot_euler
    return ob


def unity_to_car(u): return (u[2], -u[0], u[1])


def car_to_unity(c): return (-c[1], c[2], c[0])


def render_png(scene, cam, path, transparent=False):
    scene.camera = cam; scene.render.film_transparent = transparent; scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def sil_bbox(path):
    import numpy as np
    img = bpy.data.images.load(str(path)); w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32); img.pixels.foreach_get(a); a = a.reshape(h, w, 4)[:, :, 3] > 0.5
    ys, xs = np.nonzero(a); bpy.data.images.remove(img)
    return [int(xs.min()), int(xs.max()), int(ys.min()), int(ys.max()), w, h]


def compose_compare(new_png, base_png, out_png):
    """1920x1080: two 960x1080 cells side by side, each image scaled to the cell width and centred vertically; left = new 3/4, right = baseline_v1.png"""
    import numpy as np
    A = bpy.data.images.load(str(new_png)); B = bpy.data.images.load(str(base_png))
    aw, ah = A.size; bw, bh = B.size
    na = (960, int(round(ah * 960 / aw))); nb = (960, int(round(bh * 960 / bw)))
    A.scale(*na); B.scale(*nb)
    W, Hh = 1920, 1080
    canvas = np.zeros((Hh, W, 4), dtype=np.float32); canvas[:, :, 0], canvas[:, :, 1], canvas[:, :, 2], canvas[:, :, 3] = 58 / 255, 63 / 255, 74 / 255, 1.0
    a = np.empty(na[0] * na[1] * 4, dtype=np.float32); A.pixels.foreach_get(a); a = a.reshape(na[1], na[0], 4)
    b = np.empty(nb[0] * nb[1] * 4, dtype=np.float32); B.pixels.foreach_get(b); b = b.reshape(nb[1], nb[0], 4)
    ya, yb = (Hh - na[1]) // 2, (Hh - nb[1]) // 2
    canvas[ya:ya + na[1], 0:960, :] = a
    canvas[yb:yb + nb[1], 960:1920, :] = b
    canvas[:, 959:961, :3] = 0.0
    C = bpy.data.images.new('cmp', W, Hh, alpha=True); C.colorspace_settings.name = 'sRGB'
    C.pixels.foreach_set(canvas.reshape(-1)); C.filepath_raw = str(out_png); C.file_format = 'PNG'; C.save()
    for im in (A, B, C): bpy.data.images.remove(im)


def fit_camera(scene, cam, pos, centre, pts, want=MARGIN + 0.005):
    """camera at `pos` (fixed), look-at point and vertical fov adjusted until the silhouette of every vertex is centred and each of the 4 margins >= `want` of the frame"""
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
    for _ in range(14):
        x0, x1, y0, y1 = proj(target, fov)
        depth = (target - pos).length; half_h = depth * math.tan(math.radians(fov) / 2); half_w = half_h * 16 / 9
        m = cam.matrix_world.to_3x3(); right, up = m @ Vector((1, 0, 0)), m @ Vector((0, 1, 0))
        target = target + right * ((x0 + x1) / 2 - 0.5) * 2 * half_w + up * ((y0 + y1) / 2 - 0.5) * 2 * half_h
        ex, ey = x1 - x0, y1 - y0
        r = max(ex, ey) / (1 - 2 * want)
        fov = 2 * math.degrees(math.atan(math.tan(math.radians(fov) / 2) * r ** 0.9))
    x0, x1, y0, y1 = proj(target, fov)
    return target, fov, dict(left=round(x0, 4), right=round(1 - x1, 4), bottom=round(y0, 4), top=round(1 - y1, 4))


def render_all(objs, ORDER):
    scene = bpy.context.scene; info = setup_render(scene)
    cxm = 0.5 * (X_MAX + X_MIN)
    pts = [tuple(o.location + v.co) for o in objs.values() for v in o.data.vertices]
    pos_car = Vector(unity_to_car(CAM_POS_UNITY))
    cam34 = mk_cam('CAM34', pos_car, look_dir=(0, 0, -1), fov_deg=40)
    tgt, fov, margins = fit_camera(scene, cam34, pos_car, (cxm, 0.0, 0.15), pts)
    fwd = (tgt - pos_car).normalized(); fu = car_to_unity(fwd)
    pitch = math.degrees(math.asin(-fu[1])); yaw = math.degrees(math.atan2(fu[0], fu[2])) % 360
    log('camera34 target(car)', [round(x, 4) for x in tgt], 'fov', round(fov, 3), 'unity euler', (round(pitch, 3), round(yaw, 3), 0), 'margins', margins)
    camS = mk_cam('CAM_SIDE', (cxm, 3.0, 0.17), rot_euler=(math.pi / 2, 0, math.pi), ortho=2.4)
    camT = mk_cam('CAM_TOP', (cxm, 0, 3.0), rot_euler=(0, 0, math.radians(-90)), ortho=2.4 * 16 / 9)
    out = dict(info)
    render_png(scene, cam34, OUT_SHOT / 'T032_iso34.png'); render_png(scene, camS, OUT_SHOT / 'T032_side_ortho.png'); render_png(scene, camT, OUT_SHOT / 'T032_top_ortho.png')
    compose_compare(OUT_SHOT / 'T032_iso34.png', BASELINE, OUT_SHOT / 'T032_compare_baseline.png')
    DBG.mkdir(exist_ok=True)
    dbg = {'rear34': mk_cam('D1', (-1.8, -0.8, 0.5), look_dir=(0.908, 0.330, -0.259), fov_deg=40),
           'front': mk_cam('D2', (3.2, 0, 0.25), look_dir=(-1, 0, -0.03), fov_deg=26),
           'rear': mk_cam('D3', (-3.0, 0, 0.30), look_dir=(1, 0, -0.07), fov_deg=26),
           'rearlow': mk_cam('D3b', (-1.2, 0.0, 0.10), look_dir=(1, 0, 0.02), fov_deg=34),
           'closefront34': mk_cam('D4', (1.9, 0.9, 0.40), look_dir=(-0.75, -0.55, -0.22), fov_deg=40),
           'closerear34': mk_cam('D5', (-0.9, 0.8, 0.45), look_dir=(0.65, -0.55, -0.3), fov_deg=40),
           'pod': mk_cam('D6', (0.52, 0.8, 0.11), look_dir=(0, -1, 0), fov_deg=14),
           'wheelF': mk_cam('D7', (1.0, 1.0, 0.115), look_dir=(0, -1, 0), fov_deg=13),
           'wheelR': mk_cam('D8', (0.0, 1.0, 0.115), look_dir=(0, -1, 0), fov_deg=13),
           'wheelF34': mk_cam('D8b', (1.35, 0.75, 0.24), look_dir=(-0.35, -0.45, -0.12), fov_deg=14),
           'intake': mk_cam('D9', (0.9, 0.55, 0.40), look_dir=(-0.8, -0.5, -0.25), fov_deg=22)}
    for k, cam in dbg.items(): render_png(scene, cam, DBG / (k + '.png'))
    sil = {}
    tmp = DBG / 'sil.png'
    for key, cam, ortho_w in (('side', camS, 2.4), ('top', camT, 2.4 * 16 / 9)):
        render_png(scene, cam, tmp, transparent=True)
        x0, x1, y0, y1, w, h = sil_bbox(tmp); ppm = w / ortho_w
        sil[key] = dict(px_bbox=[x0, x1, y0, y1], px_per_m=round(ppm, 3), width_m=round((x1 - x0 + 1) / ppm, 4), height_m=round((y1 - y0 + 1) / ppm, 4))
    if tmp.exists(): tmp.unlink()
    out['silhouette_check'] = sil
    out['camera34'] = dict(unity_position=list(CAM_POS_UNITY), unity_euler=[round(pitch, 4), round(yaw, 4), 0.0], fov_vertical=round(fov, 4), look_at_car_local=[round(x, 5) for x in tgt],
                           car_local_position=[round(x, 4) for x in pos_car], margins_fraction_of_frame=margins, margin_required=MARGIN)
    out['ortho'] = dict(side_scale_m=2.4, top_scale_m=round(2.4 * 16 / 9, 4), side_view='from car left (+Y looking -Y), nose to image left', top_view='from above, nose to image top')
    log('renders', json.dumps(out))
    return out


main()
