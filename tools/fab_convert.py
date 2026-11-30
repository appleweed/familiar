"""Headless: import a Fab FBX, wire its textures, render one tile per shape key, export GLB.
blender --background --factory-startup --python fab_convert.py -- <fbx> <texture dir> <out dir> <name>
"""
import sys, math
from pathlib import Path
import bpy
import numpy as np
from mathutils import Vector

fbx, texdir, outdir, name = sys.argv[sys.argv.index("--") + 1:]
texdir, outdir = Path(texdir), Path(outdir)
CAP = 1024

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=fbx, automatic_bone_orientation=False, ignore_leaf_bones=False)

def load(fname, non_colour=False):
    p = texdir / fname
    if not p.exists():
        return None
    img = bpy.data.images.load(str(p))
    img.reload()
    if max(img.size) > CAP:
        f = CAP / max(img.size)
        img.scale(int(img.size[0] * f), int(img.size[1] * f))
    if non_colour:
        img.colorspace_settings.name = "Non-Color"
    img.pack()
    return img

for mat in bpy.data.materials:
    base = mat.name.split(".")[0]
    mat.use_nodes = True
    tree = mat.node_tree
    bsdf = next((n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if not bsdf:
        continue
    for n in [n for n in tree.nodes if n.type == "TEX_IMAGE"]:
        tree.nodes.remove(n)
    placed = []
    col = load(f"T_{base}_BaseColor.png")
    if col:
        n = tree.nodes.new("ShaderNodeTexImage"); n.image = col
        tree.links.new(n.outputs["Color"], bsdf.inputs["Base Color"]); placed.append("colour")
    rough = load(f"T_{base}_Rough.png", True)
    if rough:
        n = tree.nodes.new("ShaderNodeTexImage"); n.image = rough
        tree.links.new(n.outputs["Color"], bsdf.inputs["Roughness"]); placed.append("rough")
    nor = load(f"T_{base}_Normal_OpenGL.png", True)
    if nor:
        n = tree.nodes.new("ShaderNodeTexImage"); n.image = nor
        m = tree.nodes.new("ShaderNodeNormalMap")
        tree.links.new(n.outputs["Color"], m.inputs["Color"])
        tree.links.new(m.outputs["Normal"], bsdf.inputs["Normal"]); placed.append("normal")
    bsdf.inputs["Metallic"].default_value = 0.0
    print("MATERIAL", mat.name, placed)

keyed = {}
for o in bpy.data.objects:
    print("OBJECT", o.type, o.name, [round(v, 3) for v in o.dimensions], "parent", o.parent.name if o.parent else None)
    if o.type == "MESH":
        print("   verts", len(o.data.vertices), "mats", [m.name for m in o.data.materials if m])
        if o.data.shape_keys:
            for kb in o.data.shape_keys.key_blocks[1:]:
                keyed.setdefault(kb.name, []).append(o)
names = list(keyed)
print("SHAPES", len(names), names)
for arm in [o for o in bpy.data.objects if o.type == "ARMATURE"]:
    print("ARMATURE", arm.name, len(arm.data.bones), "scale", tuple(round(s, 4) for s in arm.scale))

# --- one tile per shape, framed on the face ---
arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
hb = arm.data.bones.get("Head") or arm.data.bones.get("head")
head_pos = arm.matrix_world @ hb.head_local
head_mesh = next(o for o in bpy.data.objects if o.type == "MESH" and o.data.shape_keys)
zs = [(head_mesh.matrix_world @ v.co).z for v in head_mesh.data.vertices]
ys = [(head_mesh.matrix_world @ v.co).y for v in head_mesh.data.vertices]
top = max(zs)
size = (top - head_pos.z)
centre = Vector((head_pos.x, 0, head_pos.z + size * 0.42))
print("HEAD bone z", round(head_pos.z, 3), "top", round(top, 3), "front y", round(min(ys), 3), round(max(ys), 3))

scene = bpy.context.scene
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
scene.collection.objects.link(cam)
cam.data.type = "ORTHO"; cam.data.ortho_scale = size * 0.95
cam.location = centre + Vector((0, -5, 0)); cam.rotation_euler = (math.pi / 2, 0, 0)
scene.camera = cam
scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"; scene.display.shading.color_type = "TEXTURE"
T = 300
scene.render.resolution_x = scene.render.resolution_y = T
scene.render.image_settings.file_format = "PNG"

def set_all(active):
    for n, objs in keyed.items():
        for o in objs:
            o.data.shape_keys.key_blocks[n].value = 1.0 if n == active else 0.0

tiles = []
for n in ["__neutral__"] + names:
    set_all(n)
    scene.render.filepath = str(outdir / "tiles" / f"{name}_{n}.png")
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(scene.render.filepath)
    px = np.empty(T * T * 4, dtype=np.float32); img.pixels.foreach_get(px)
    tiles.append(px.reshape(T, T, 4)); bpy.data.images.remove(img)
set_all(None)
COLS = 7
rows = math.ceil(len(tiles) / COLS)
sheet = np.zeros((rows * T, COLS * T, 4), dtype=np.float32); sheet[..., 3] = 1
for i, t in enumerate(tiles):
    r, c = divmod(i, COLS)
    y0 = (rows - 1 - r) * T
    sheet[y0:y0 + T, c * T:(c + 1) * T] = t
out = bpy.data.images.new("sheet", COLS * T, rows * T)
out.pixels.foreach_set(sheet.ravel()); out.filepath_raw = str(outdir / f"{name}_sheet.png"); out.file_format = "PNG"; out.save()

bpy.data.objects.remove(cam, do_unlink=True)
bpy.ops.export_scene.gltf(
    filepath=str(outdir / f"{name}.glb"), export_format="GLB", export_yup=True,
    export_apply=False, export_animations=False, export_skins=True, export_morph=True,
    export_morph_normal=True, export_image_format="WEBP", export_image_quality=90,
    export_cameras=False, export_lights=False)
print("DONE", (outdir / f"{name}.glb").stat().st_size // 1024, "KB")
