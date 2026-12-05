"""Prints what the conversion needs to know about Rain: deform bones, materials, UVs."""
import bpy

rig = bpy.data.objects["RIG-rain"]
for name in ("Body Deform Main", "Hand Deform", "Body Deform Adjust", "Hair Deform", "Clothes Deform", "Head Deform"):
    c = rig.data.collections_all[name]
    print("DEFORM", name, [(b.name, b.parent.name if b.parent else None, b.bbone_segments) for b in c.bones])
for n in ("DEF-UpperArm1.L", "DEF-Forearm1.L", "DEF-Hand.L", "DEF-Thigh1.L", "DEF-Shin1.L", "DEF-Foot.L"):
    b = rig.data.bones.get(n)
    if b:
        print("JOINT", n, [round(x, 3) for x in b.head_local], [round(x, 3) for x in b.tail_local])

for o in bpy.data.objects:
    if o.type != "MESH" or not o.name.startswith("GEO-rain") or o.hide_render:
        continue
    me = o.data
    groups = {g.index: g.name for g in o.vertex_groups}
    used = set()
    for v in me.vertices:
        for g in v.groups:
            if g.weight > 0.01:
                used.add(groups.get(g.group))
    uvs = []
    for layer in me.uv_layers:
        us = [d.uv[0] for d in layer.data]
        uvs.append((layer.name, round(min(us), 2), round(max(us), 2)))
    print("MESH", o.name, "mats", [m.name if m else None for m in me.materials], "uv", uvs, "groups", len(used),
          "nonDEF", sorted(g for g in used if g and not g.startswith("DEF"))[:12])

for m in bpy.data.materials:
    if not m.node_tree or not m.users:
        continue
    nodes = m.node_tree.nodes
    kinds = sorted({n.type for n in nodes})
    imgs = [(n.image.name, n.image.source) for n in nodes if n.type == "TEX_IMAGE" and n.image]
    groups = [n.node_tree.name for n in nodes if n.type == "GROUP" and n.node_tree]
    out = next((n for n in nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
    surf = out.inputs["Surface"].links[0].from_node if out and out.inputs["Surface"].links else None
    print("MAT", m.name, "users", m.users, "surface", (surf.type, surf.node_tree.name if surf and surf.type == "GROUP" else "") if surf else None,
          "imgs", imgs, "groups", groups, "kinds", kinds)
