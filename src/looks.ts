// Two things a model file can say about how it is drawn, read when it loads.
//
// Cartoon shading: a material whose extras hold `"shading": "toon"` is drawn in flat bands of
// light and shadow instead of smooth shading. (In Blender that is a custom property named
// "shading" on the material, exported with the glTF exporter's "Custom Properties" option.)
//
// Looks: a model with glTF material variants (KHR_materials_variants) can be recoloured while it
// is on screen. A variant named "Group: Choice" belongs to that group, and choosing it changes
// only the parts that list it, so one choice per group can be combined ("Outfit: Blue" with
// "Hair: Black"). A variant with no colon is in a group of its own, "Look".
import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';

export interface LookGroup {
  name: string;
  choices: string[];
  current: string;
}

interface VariantsOnPart {
  mappings?: Array<{ material?: number; variants?: number[] }>;
}

/**
 * How bright the shadow band is, of 255. Light enough that the edge between the bands reads as
 * shading and not as a line drawn on the model: on a face it traces every bump it crosses.
 */
const SHADOW = 205;

/** Light and shadow, with a hard edge between them where the surface turns away from the light. */
let bands: THREE.DataTexture | undefined;
function gradient(): THREE.DataTexture {
  if (!bands) {
    bands = new THREE.DataTexture(new Uint8Array([SHADOW, SHADOW, 255, 255]), 4, 1, THREE.RedFormat);
    bands.minFilter = bands.magFilter = THREE.NearestFilter;
    bands.needsUpdate = true;
  }
  return bands;
}

const toonOf = new Map<THREE.Material, THREE.Material>();
/** The material to draw with: a cartoon one in place of a material that asks for it, else the same one. */
function drawn(material: THREE.Material): THREE.Material {
  if (material.userData?.shading !== 'toon') return material;
  let toon = toonOf.get(material);
  if (!toon) {
    const from = material as THREE.MeshStandardMaterial;
    toon = new THREE.MeshToonMaterial({
      name: from.name,
      color: from.color,
      map: from.map,
      gradientMap: gradient(),
      side: from.side,
      transparent: from.transparent,
      opacity: from.opacity,
      alphaTest: from.alphaTest,
    });
    toonOf.set(material, toon);
  }
  return toon;
}

const GROUPLESS = 'Look';
const split = (variant: string): [group: string, choice: string] => {
  const at = variant.indexOf(':');
  return at > 0 ? [variant.slice(0, at).trim(), variant.slice(at + 1).trim()] : [GROUPLESS, variant.trim()];
};

export class Looks {
  readonly groups: LookGroup[] = [];
  /** For each variant, the parts it recolours and what with. */
  private readonly parts = new Map<string, Array<{ mesh: THREE.Mesh; material: THREE.Material }>>();
  /** The variant's name in the file, for a group and choice. */
  private readonly variant = new Map<string, string>();

  /** Applies cartoon shading where the model asks for it, and gathers the looks it offers. */
  static async prepare(gltf: GLTF): Promise<Looks> {
    const looks = new Looks();
    const meshes: THREE.Mesh[] = [];
    gltf.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) meshes.push(obj as THREE.Mesh);
    });
    for (const mesh of meshes) {
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(drawn) : drawn(mesh.material);
    }
    const json = gltf.parser.json as { extensions?: { KHR_materials_variants?: { variants?: Array<{ name?: string }> } } };
    const names = (json.extensions?.KHR_materials_variants?.variants ?? []).map((v) => String(v.name ?? '').trim());
    if (!names.some(Boolean)) return looks;
    for (const mesh of meshes) {
      const on = (mesh.userData.gltfExtensions as { KHR_materials_variants?: VariantsOnPart } | undefined)?.KHR_materials_variants;
      for (const mapping of on?.mappings ?? []) {
        if (typeof mapping.material !== 'number') continue;
        const material = drawn((await gltf.parser.getDependency('material', mapping.material)) as THREE.Material);
        for (const index of mapping.variants ?? []) {
          const name = names[index];
          if (!name) continue;
          let list = looks.parts.get(name);
          if (!list) looks.parts.set(name, (list = []));
          list.push({ mesh, material });
        }
      }
    }
    // Groups and choices in the order the file lists them; the first choice of each is how the file is built.
    for (const name of names) {
      if (!looks.parts.has(name)) continue;
      const [group, choice] = split(name);
      let entry = looks.groups.find((g) => g.name === group);
      if (!entry) looks.groups.push((entry = { name: group, choices: [], current: choice }));
      entry.choices.push(choice);
      looks.variant.set(`${group}\n${choice}`, name);
    }
    return looks;
  }

  /** Every look by its full name, as the agent is told them. */
  get names(): string[] {
    return this.groups.flatMap((g) => g.choices.map((c) => (g.name === GROUPLESS ? c : `${g.name}: ${c}`)));
  }

  /** What is on now, one per group. */
  get current(): Record<string, string> {
    return Object.fromEntries(this.groups.map((g) => [g.name, g.current]));
  }

  /**
   * Puts a look on. Takes "Group: Choice", or the choice alone when only one group has it.
   * Returns the group and choice applied, or nothing when there is no such look.
   */
  choose(wanted: string): { group: string; choice: string } | undefined {
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    const [g, c] = wanted.includes(':') ? split(wanted) : [undefined, wanted.trim()];
    const hits = this.groups.flatMap((group) =>
      (!g || same(group.name, g) ? group.choices.filter((choice) => same(choice, c)) : []).map((choice) => ({ group, choice })),
    );
    if (hits.length !== 1) return undefined;
    const { group, choice } = hits[0];
    for (const { mesh, material } of this.parts.get(this.variant.get(`${group.name}\n${choice}`) ?? '') ?? []) mesh.material = material;
    group.current = choice;
    return { group: group.name, choice };
  }
}
