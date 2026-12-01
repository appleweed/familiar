"""Headless Blender: model a simple stylised wooden chair and export it as GLB.
blender --background --factory-startup --python make_chair.py -- <out glb>"""
import sys, math
import bpy

out = sys.argv[sys.argv.index("--") + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)

def mat(name, color, rough):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    return m

wood = mat("Wood", (0.36, 0.2, 0.09), 0.6)
dark = mat("DarkWood", (0.2, 0.11, 0.05), 0.65)
cushion = mat("Cushion", (0.62, 0.12, 0.1), 0.85)

def box(name, size, loc, material, bevel=0.012, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.object
    o.name = name
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    mod = o.modifiers.new("bevel", "BEVEL"); mod.width = bevel; mod.segments = 3
    bpy.ops.object.modifier_apply(modifier="bevel")
    bpy.ops.object.shade_smooth()
    o.data.materials.append(material)
    return o

W, D, SEAT = 0.46, 0.44, 0.45
parts = []
# legs: front straight, back legs run up into the backrest and lean a little
for sx in (-1, 1):
    parts.append(box("leg_f", (0.05, 0.05, SEAT), (sx * (W / 2 - 0.03), -(D / 2 - 0.03), SEAT / 2), dark))
    parts.append(box("leg_b", (0.05, 0.05, 0.98), (sx * (W / 2 - 0.03), D / 2 - 0.01, 0.49), dark, rot=(math.radians(-5), 0, 0)))
# seat frame, seat, cushion
parts.append(box("seat", (W + 0.04, D + 0.04, 0.045), (0, 0, SEAT), wood, 0.015))
parts.append(box("cushion", (W - 0.04, D - 0.04, 0.05), (0, -0.005, SEAT + 0.04), cushion, 0.022))
# stretchers
for sx in (-1, 1):
    parts.append(box("stretch_s", (0.03, D - 0.08, 0.03), (sx * (W / 2 - 0.03), 0, 0.17), dark, 0.008))
parts.append(box("stretch_f", (W - 0.08, 0.03, 0.03), (0, -(D / 2 - 0.03), 0.22), dark, 0.008))
# backrest: top rail and three slats, following the lean of the back legs
parts.append(box("rail_top", (W + 0.02, 0.04, 0.1), (0, D / 2 + 0.03, 0.93), wood, 0.018, rot=(math.radians(-5), 0, 0)))
parts.append(box("rail_low", (W - 0.06, 0.03, 0.05), (0, D / 2 + 0.005, 0.6), wood, 0.01, rot=(math.radians(-5), 0, 0)))
for x in (-0.12, 0, 0.12):
    parts.append(box("slat", (0.055, 0.02, 0.3), (x, D / 2 + 0.018, 0.76), wood, 0.008, rot=(math.radians(-5), 0, 0)))

bpy.ops.object.select_all(action="DESELECT")
for p in parts:
    p.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
bpy.context.object.name = "Chair"
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_yup=True, export_apply=True)
print("DONE", out)
