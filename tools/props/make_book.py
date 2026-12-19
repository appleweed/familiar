"""Headless Blender: a closed hardback book lying flat, to put on the desk. Its base is at the origin.
blender --background --factory-startup --python make_book.py -- <out glb>"""
import sys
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

paper = mat("Paper", (0.9, 0.87, 0.78), 0.9)
red = mat("Red", (0.62, 0.12, 0.1), 0.7)

parts = []
def box(size, loc, material, bevel):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.object
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    mod = o.modifiers.new("bevel", "BEVEL"); mod.width = bevel; mod.segments = 3
    bpy.ops.object.modifier_apply(modifier="bevel")
    bpy.ops.object.shade_smooth()
    o.data.materials.append(material)
    parts.append(o)

box((0.2, 0.27, 0.035), (0, 0, 0.0175), red, 0.008)      # cover
box((0.19, 0.26, 0.022), (0, 0, 0.02), paper, 0.004)     # pages, showing at the edges

bpy.ops.object.select_all(action="DESELECT")
for p in parts:
    p.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
bpy.context.object.name = "Book"
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_yup=True, export_apply=True)
print("DONE", out)
