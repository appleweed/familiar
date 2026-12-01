"""Headless Blender: a simple stylised wooden writing desk, matching the chair. Front faces -Y.
blender --background --factory-startup --python make_desk.py -- <out glb>"""
import sys
import bpy

out = sys.argv[sys.argv.index("--") + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)

def mat(name, color, rough, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    return m

wood = mat("Wood", (0.36, 0.2, 0.09), 0.6)
dark = mat("DarkWood", (0.2, 0.11, 0.05), 0.65)
brass = mat("Brass", (0.75, 0.55, 0.2), 0.35, 1.0)
paper = mat("Paper", (0.9, 0.87, 0.78), 0.9)
red = mat("Red", (0.62, 0.12, 0.1), 0.7)

parts = []
def box(size, loc, material, bevel=0.012):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.object
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    mod = o.modifiers.new("bevel", "BEVEL"); mod.width = bevel; mod.segments = 3
    bpy.ops.object.modifier_apply(modifier="bevel")
    bpy.ops.object.shade_smooth()
    o.data.materials.append(material)
    parts.append(o)
    return o

W, D, H = 1.2, 0.6, 0.74
box((W, D, 0.045), (0, 0, H - 0.0225), wood, 0.016)                      # top
for sx in (-1, 1):
    for sy in (-1, 1):
        box((0.06, 0.06, H - 0.045), (sx * (W / 2 - 0.06), sy * (D / 2 - 0.06), (H - 0.045) / 2), dark)
box((W - 0.18, 0.025, 0.1), (0, D / 2 - 0.06, H - 0.1), dark, 0.008)      # back apron
for sx in (-1, 1):
    box((0.025, D - 0.18, 0.1), (sx * (W / 2 - 0.06), 0, H - 0.1), dark, 0.008)
# a drawer unit under the right side, front at -Y
box((0.36, D - 0.16, 0.16), (W / 2 - 0.27, 0, H - 0.125), wood, 0.01)
box((0.3, 0.02, 0.11), (W / 2 - 0.27, -(D / 2 - 0.07), H - 0.125), dark, 0.008)
box((0.08, 0.025, 0.02), (W / 2 - 0.27, -(D / 2 - 0.055), H - 0.125), brass, 0.006)
# things on top: a book, a sheet of paper
box((0.2, 0.27, 0.035), (-0.32, 0.05, H + 0.0175), red, 0.008)
box((0.19, 0.26, 0.022), (-0.32, 0.05, H + 0.02), paper, 0.004)
box((0.21, 0.297, 0.003), (0.1, -0.05, H + 0.0015), paper, 0.001)

bpy.ops.object.select_all(action="DESELECT")
for p in parts:
    p.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
bpy.context.object.name = "Desk"
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_yup=True, export_apply=True)
print("DONE", out)
