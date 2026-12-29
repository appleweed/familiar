// The character before anyone is behind it: a see-through outline of light.
// When the agent arrives, colour comes down through it from the head to the feet;
// when the agent has gone, it drains away again.
//
// Each mesh gets two stand-ins that share its geometry, skeleton and face
// shapes: one writes only depth, so the ghost shows its outer surface and not
// the teeth and body inside it, and one draws the glow. A horizontal cut
// separates the two looks: the real materials are drawn above it and the ghost
// below it.
import * as THREE from 'three';

const RISE_SECONDS = 1.8;
const DRAIN_SECONDS = 2.6;
const COLOUR = new THREE.Color(0.45, 0.8, 1.0);

export class Ghost {
  private readonly real: THREE.Mesh[] = [];
  private readonly standIns: THREE.Mesh[] = [];
  /** Keeps what is above the cut (the real character). */
  private readonly solid = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  /** Keeps what is below the cut (the ghost). */
  private readonly faint = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  private readonly uniforms = { ghostTime: { value: 0 }, ghostBoost: { value: 0 } };
  private bottom = 0;
  private top = 2;
  /** 0 is all ghost, 1 is all there. */
  private level: number;
  private target: number;
  private shown = -1;

  constructor(root: THREE.Object3D, alive: boolean) {
    this.level = this.target = alive ? 1 : 0;
    root.updateWorldMatrix(true, true);

    // The height of the figure, from its skeleton: mesh bounds are unreliable before skinning.
    let low = Infinity;
    let high = -Infinity;
    const at = new THREE.Vector3();
    root.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return;
      o.getWorldPosition(at);
      low = Math.min(low, at.y);
      high = Math.max(high, at.y);
    });
    if (low > high) {
      const box = new THREE.Box3().setFromObject(root);
      low = box.min.y;
      high = box.max.y;
    }
    this.bottom = low - 0.05;
    this.top = high + 0.18;
    // Tall hair can stand well above the highest bone: take the posed meshes' own tops where they reach higher.
    const bounds = new THREE.Box3();
    root.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isMesh || !mesh.visible) return;
      if (mesh.isSkinnedMesh) {
        mesh.computeBoundingBox();
        if (mesh.boundingBox) bounds.copy(mesh.boundingBox).applyMatrix4(mesh.matrixWorld);
      } else bounds.setFromObject(mesh);
      // A box far above the skeleton is a mesh that is not posed yet, not hair.
      if (bounds.max.y > this.top - 0.03 && bounds.max.y < high + 1) this.top = bounds.max.y + 0.03;
    });

    const meshes: THREE.Mesh[] = [];
    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o.visible) meshes.push(o as THREE.Mesh);
    });
    const depthFor = new Map<THREE.Texture | null, THREE.Material>();
    const glowFor = new Map<THREE.Texture | null, THREE.Material>();
    for (const mesh of meshes) {
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of materials) {
        m.clippingPlanes = [this.solid];
        m.clipShadows = true;
        m.needsUpdate = true;
      }
      // Hair and lashes drawn on cards keep their cut-out shape as a ghost.
      const cutOut = (m: THREE.Material): THREE.Texture | null => {
        const map = (m as THREE.MeshStandardMaterial).map ?? null;
        return map && (m.alphaTest > 0 || m.transparent) ? map : null;
      };
      const pick = (cache: Map<THREE.Texture | null, THREE.Material>, make: (map: THREE.Texture | null) => THREE.Material) => {
        const list = materials.map((m) => {
          const map = cutOut(m);
          let made = cache.get(map);
          if (!made) cache.set(map, (made = make(map)));
          return made;
        });
        return Array.isArray(mesh.material) ? list : list[0];
      };
      this.real.push(mesh);
      this.standIns.push(this.standIn(mesh, pick(depthFor, (map) => this.depthMaterial(map)), 0));
      this.standIns.push(this.standIn(mesh, pick(glowFor, (map) => this.glowMaterial(map)), 1));
    }
    this.apply();
  }

  /** Bring the character to life, or let it fade back to a ghost. */
  setAlive(alive: boolean, instant = false): void {
    this.target = alive ? 1 : 0;
    if (instant) this.level = this.target;
  }

  update(time: number, dt: number): void {
    this.uniforms.ghostTime.value = time;
    if (this.level !== this.target) {
      // A stalled frame must not skip the change.
      const step = Math.min(dt, 1 / 20) / (this.target > this.level ? RISE_SECONDS : DRAIN_SECONDS);
      this.level = this.target > this.level ? Math.min(this.target, this.level + step) : Math.max(this.target, this.level - step);
    }
    // The ghost flares while the change passes through it.
    this.uniforms.ghostBoost.value = Math.sin(Math.PI * this.level);
    this.apply();
  }

  private apply(): void {
    if (this.level === this.shown) return;
    this.shown = this.level;
    // Eased, so the colour starts gently at the crown and settles at the feet.
    const eased = this.level * this.level * (3 - 2 * this.level);
    const cut = this.top - (this.top - this.bottom) * eased;
    this.solid.constant = -cut;
    this.faint.constant = cut;
    for (const mesh of this.real) mesh.visible = this.level > 0;
    for (const mesh of this.standIns) mesh.visible = this.level < 1;
  }

  private standIn(mesh: THREE.Mesh, material: THREE.Material | THREE.Material[], order: number): THREE.Mesh {
    let twin: THREE.Mesh;
    const skinned = mesh as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh) {
      const s = new THREE.SkinnedMesh(mesh.geometry, material);
      s.bindMode = skinned.bindMode;
      s.bind(skinned.skeleton, skinned.bindMatrix);
      twin = s;
    } else {
      twin = new THREE.Mesh(mesh.geometry, material);
    }
    twin.name = `${mesh.name}_ghost${order}`;
    twin.position.copy(mesh.position);
    twin.quaternion.copy(mesh.quaternion);
    twin.scale.copy(mesh.scale);
    twin.frustumCulled = mesh.frustumCulled;
    // The same arrays, so the ghost's face moves with the real one.
    if (mesh.morphTargetInfluences) {
      twin.morphTargetInfluences = mesh.morphTargetInfluences;
      twin.morphTargetDictionary = mesh.morphTargetDictionary;
    }
    twin.renderOrder = mesh.renderOrder + order;
    mesh.parent!.add(twin);
    return twin;
  }

  private depthMaterial(map: THREE.Texture | null): THREE.Material {
    return new THREE.MeshBasicMaterial({ colorWrite: false, map, alphaTest: map ? 0.5 : 0, clippingPlanes: [this.faint], side: THREE.DoubleSide });
  }

  private glowMaterial(map: THREE.Texture | null): THREE.Material {
    const material = new THREE.MeshStandardMaterial({
      color: 0x000000,
      map,
      alphaTest: map ? 0.5 : 0,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      clippingPlanes: [this.faint],
    });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms, { ghostColour: { value: COLOUR } });
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', 'uniform float ghostTime;\nuniform float ghostBoost;\nuniform vec3 ghostColour;\nvoid main() {')
        .replace(
          '#include <dithering_fragment>',
          `// Bright at the edges, faint face-on, with slow bands of light drifting upward.
          float ghostEdge = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 2.2);
          float ghostBand = 0.88 + 0.12 * sin(gl_FragCoord.y * 0.9 - ghostTime * 2.4);
          float ghostLight = (0.24 + 1.0 * ghostEdge) * ghostBand * (1.0 + 1.6 * ghostBoost);
          gl_FragColor = vec4(ghostColour * (0.55 + 0.6 * ghostEdge + 0.5 * ghostBoost), clamp(ghostLight, 0.0, 1.0));
          #include <dithering_fragment>`,
        );
    };
    return material;
  }
}
