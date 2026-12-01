"""Headless Blender: stylised office pieces, one GLB each, in metres with the base at z=0 and the front at -Y.
blender --background --factory-startup --python make_office.py -- <out dir>"""
import sys, math, random
import bpy

outdir = sys.argv[sys.argv.index("--") + 1]
random.seed(7)

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)

mats = {}
def mat(name, color, rough=0.7, metal=0.0, emit=None):
    key = name
    if key in mats and mats[key].name in bpy.data.materials:
        return mats[key]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*emit[0], 1)
        b.inputs["Emission Strength"].default_value = emit[1]
    mats[key] = m
    return m

parts = []
def finish(o, material, bevel, smooth=True):
    if bevel:
        mod = o.modifiers.new("bevel", "BEVEL"); mod.width = bevel; mod.segments = 2
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier="bevel")
    if smooth:
        bpy.ops.object.shade_smooth()
    o.data.materials.append(material)
    parts.append(o)
    return o

def box(size, loc, material, bevel=0.01, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.object
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    return finish(o, material, bevel)

def cyl(radius, depth, loc, material, verts=20, rot=(0, 0, 0), top=None):
    if top is None:
        bpy.ops.mesh.primitive_cylinder_add(radius=radius, depth=depth, vertices=verts, location=loc, rotation=rot)
    else:
        bpy.ops.mesh.primitive_cone_add(radius1=radius, radius2=top, depth=depth, vertices=verts, location=loc, rotation=rot)
    return finish(bpy.context.object, material, 0)

def ball(radius, loc, material, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_ico_sphere_add(radius=radius, subdivisions=2, location=loc)
    o = bpy.context.object
    o.scale = scale
    bpy.ops.object.transform_apply(scale=True)
    return finish(o, material, 0)

def export(name):
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    bpy.context.object.name = name
    bpy.ops.export_scene.gltf(filepath=f"{outdir}/{name}.glb", export_format="GLB", export_yup=True, export_apply=True)
    print("DONE", name)
    parts.clear()
    mats.clear()

# ---------------- bookshelf
reset()
wood = mat("Wood", (0.36, 0.2, 0.09), 0.6); dark = mat("DarkWood", (0.2, 0.11, 0.05), 0.65)
W, D, H = 0.95, 0.3, 1.9
for sx in (-1, 1):
    box((0.04, D, H), (sx * (W / 2 - 0.02), 0, H / 2), dark)
box((W, 0.02, H), (0, D / 2 - 0.01, H / 2), dark, 0.004)
shelves = [0.06, 0.45, 0.82, 1.19, 1.56, H - 0.02]
for z in shelves:
    box((W - 0.06, D - 0.02, 0.035), (0, 0, z), wood, 0.008)
colors = [(0.62, 0.12, 0.1), (0.13, 0.3, 0.5), (0.16, 0.42, 0.25), (0.75, 0.55, 0.2), (0.4, 0.2, 0.45), (0.85, 0.8, 0.7), (0.25, 0.25, 0.3)]
for z in shelves[:-1]:
    x = -W / 2 + 0.07
    while x < W / 2 - 0.12:
        t = random.uniform(0.03, 0.06); h = random.uniform(0.2, 0.31)
        if random.random() < 0.12:
            x += random.uniform(0.06, 0.14); continue
        lean = random.choice([0, 0, 0, 0.12, -0.1])
        box((t, D * 0.72, h), (x + t / 2, -0.02, z + 0.0175 + h / 2), mat(f"Book{colors.index(c) if (c := random.choice(colors)) else 0}", c, 0.75), 0.004, rot=(0, lean, 0))
        x += t + 0.004
export("bookshelf")

# ---------------- rug
reset()
box((2.6, 1.9, 0.012), (0, 0, 0.006), mat("RugRed", (0.5, 0.11, 0.1), 0.95), 0.004)
box((2.3, 1.6, 0.014), (0, 0, 0.007), mat("RugCream", (0.83, 0.74, 0.58), 0.95), 0.003)
box((2.1, 1.4, 0.016), (0, 0, 0.008), mat("RugBlue", (0.14, 0.26, 0.42), 0.95), 0.003)
for i in range(5):
    box((0.2, 0.2, 0.018), (-0.8 + i * 0.4, 0, 0.009), mat("RugGold", (0.78, 0.58, 0.22), 0.9), 0.003, rot=(0, 0, math.pi / 4))
export("rug")

# ---------------- plant
reset()
cyl(0.17, 0.3, (0, 0, 0.15), mat("Pot", (0.7, 0.36, 0.22), 0.8), top=0.21)
cyl(0.2, 0.03, (0, 0, 0.3), mat("Pot", (0.7, 0.36, 0.22), 0.8))
cyl(0.18, 0.02, (0, 0, 0.3), mat("Soil", (0.12, 0.08, 0.05), 1.0))
cyl(0.025, 0.7, (0, 0, 0.65), mat("Stem", (0.25, 0.17, 0.08), 0.8), verts=8)
leaf = mat("Leaf", (0.13, 0.42, 0.2), 0.6); leaf2 = mat("Leaf2", (0.2, 0.55, 0.25), 0.6)
for i in range(11):
    a = i * 2.4; r = 0.1 + 0.16 * (i % 3) / 2; z = 0.75 + 0.07 * i
    ball(0.17 - 0.006 * i, (math.cos(a) * r, math.sin(a) * r, z), leaf if i % 2 else leaf2, (1, 1, 0.75))
ball(0.14, (0, 0, 1.55), leaf2, (1, 1, 0.9))
export("plant")

# ---------------- floor lamp
reset()
brass = mat("Brass", (0.75, 0.55, 0.2), 0.35, 1.0)
cyl(0.16, 0.03, (0, 0, 0.015), brass)
cyl(0.015, 1.45, (0, 0, 0.75), brass, verts=10)
cyl(0.2, 0.3, (0, 0, 1.55), mat("Shade", (0.95, 0.85, 0.6), 0.8, emit=((1.0, 0.8, 0.45), 2.5)), top=0.12)
export("lamp")

# ---------------- back wall with a window and a picture
reset()
wall = mat("Wall", (0.55, 0.62, 0.6), 0.9); trim = mat("Trim", (0.9, 0.88, 0.82), 0.7)
WW, WH, T = 5.2, 2.7, 0.08
wx, wz, ww, wh = 0.9, 1.5, 1.2, 1.2          # window centre x, centre height, width, height
box((WW, T, wz - wh / 2), (0, 0, (wz - wh / 2) / 2), wall, 0)                                # below the window, full width
box((WW, T, WH - (wz + wh / 2)), (0, 0, (WH + wz + wh / 2) / 2), wall, 0)                      # above
left_w = (wx - ww / 2) + WW / 2
box((left_w, T, wh), (-WW / 2 + left_w / 2, 0, wz), wall, 0)                                  # left of the window
right_w = WW / 2 - (wx + ww / 2)
box((right_w, T, wh), (WW / 2 - right_w / 2, 0, wz), wall, 0)                                 # right
box((ww + 0.02, 0.02, wh + 0.02), (wx, 0.03, wz), mat("Sky", (0.55, 0.78, 0.95), 0.5, emit=((0.55, 0.78, 0.95), 1.6)), 0)
for dx in (-ww / 2, 0, ww / 2):
    box((0.06, 0.1, wh + 0.12), (wx + dx, -0.01, wz), trim, 0.008)
for dz in (-wh / 2, 0, wh / 2):
    box((ww + 0.12, 0.1, 0.06), (wx, -0.01, wz + dz), trim, 0.008)
box((ww + 0.24, 0.16, 0.04), (wx, -0.05, wz - wh / 2 - 0.03), trim, 0.008)                    # sill
box((WW, 0.03, 0.12), (0, -T / 2 - 0.015, 0.06), trim, 0.006)                                  # skirting board
# framed picture on the left
box((0.7, 0.04, 0.5), (-0.42, -T / 2 - 0.02, 1.6), mat("Frame", (0.2, 0.11, 0.05), 0.6), 0.008)
box((0.6, 0.045, 0.4), (-0.42, -T / 2 - 0.025, 1.6), mat("Canvas", (0.85, 0.6, 0.3), 0.8), 0.002)
box((0.6, 0.05, 0.14), (-0.42, -T / 2 - 0.027, 1.47), mat("Hills", (0.2, 0.42, 0.3), 0.8), 0.002)
ball(0.06, (-0.27, -T / 2 - 0.03, 1.68), mat("Sun", (0.98, 0.9, 0.6), 0.6), (1, 0.2, 1))
export("wall")
