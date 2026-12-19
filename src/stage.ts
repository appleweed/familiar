// Things the agent brings into the scene around the character: 3D objects,
// particle effects, sounds and a backdrop image. The assets themselves are made
// elsewhere (Blender, a 3D generator, a sound model); this only shows them.
import * as THREE from 'three';
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { T } from './tuning';

export const PLACES = ['left', 'right', 'front', 'back-left', 'back-right'] as const;
export type Place = (typeof PLACES)[number];
export const EFFECTS = ['sparkles', 'confetti', 'smoke', 'fire', 'burst'] as const;
export type Effect = (typeof EFFECTS)[number];

export interface ObjectSpec {
  name: string;
  url: string;
  place: Place;
  /** Height as a fraction of what the camera sees at the character's distance. */
  size: number;
  spin: boolean;
  /** Set for an object that stands in the room: floor position in metres, turn in radians, and a multiplier on its real size. Without it the object floats at its place as a display piece. */
  floor?: { x: number; z: number; turn: number; scale: number; on?: string };
  // `on` names another object standing in the room: this one rests on top of it, not on the floor.
}

/** Where each place sits: x and y as fractions of the visible half-width and half-height, z in metres toward the camera. */
const ANCHORS: Record<Place, { x: number; y: number; z: number }> = {
  left: { x: -0.62, y: -0.12, z: 0.05 },
  right: { x: 0.62, y: -0.12, z: 0.05 },
  front: { x: 0, y: -0.62, z: 0.45 },
  'back-left': { x: -0.5, y: 0.1, z: -1.1 },
  'back-right': { x: 0.5, y: 0.1, z: -1.1 },
};

interface Prop {
  spec: ObjectSpec;
  /** Positioned at the anchor; scaled for the pop in and out. */
  holder: THREE.Group;
  /** The model, recentred and sized. */
  model: THREE.Object3D;
  mixer?: THREE.AnimationMixer;
  /** 0 hidden to 1 fully shown. */
  shown: number;
  leaving: boolean;
  phase: number;
}

interface Particle {
  life: number;
  ttl: number;
  size: number;
  velocity: THREE.Vector3;
}

interface Recipe {
  additive: boolean;
  /** Particles per second while emitting. */
  rate: number;
  /** Released at once at the start. */
  initial: number;
  ttl: [number, number];
  size: [number, number];
  /** Metres per second: spread sideways, then the upward range. */
  spread: number;
  up: [number, number];
  gravity: number;
  drag: number;
  colors: number[];
  /** Size at the end of life relative to the start. */
  grow: number;
}

const RECIPES: Record<Effect, Recipe> = {
  sparkles: { additive: true, rate: 45, initial: 10, ttl: [0.6, 1.4], size: [0.02, 0.05], spread: 0.25, up: [0.05, 0.35], gravity: 0.05, drag: 1.2, colors: [0xfff3b0, 0xffffff, 0xffd166, 0xa8dcff], grow: 0.2 },
  confetti: { additive: false, rate: 70, initial: 60, ttl: [1.6, 2.6], size: [0.025, 0.045], spread: 0.9, up: [0.9, 1.9], gravity: 1.6, drag: 1.4, colors: [0xff5d73, 0xffd166, 0x06d6a0, 0x4cc9f0, 0xb388ff], grow: 1 },
  smoke: { additive: false, rate: 22, initial: 4, ttl: [1.6, 2.8], size: [0.12, 0.22], spread: 0.12, up: [0.15, 0.35], gravity: -0.05, drag: 0.6, colors: [0xcfd4dc, 0x9aa1ad, 0xe8ebf0], grow: 2.6 },
  fire: { additive: true, rate: 80, initial: 10, ttl: [0.35, 0.8], size: [0.07, 0.14], spread: 0.1, up: [0.35, 0.8], gravity: -0.3, drag: 0.8, colors: [0xff7a18, 0xffb347, 0xff3d00, 0xffe08a], grow: 0.3 },
  burst: { additive: true, rate: 0, initial: 140, ttl: [0.5, 1.1], size: [0.03, 0.07], spread: 1.6, up: [-1.2, 1.6], gravity: 0.8, drag: 2.2, colors: [0xffffff, 0xffd166, 0x4cc9f0, 0xff8fab], grow: 0.1 },
};

const MAX_PARTICLES = 400;

/**
 * Size of an object while it appears, for s from 0 (nothing) to 1 (settled): it swells
 * past full size, dips a little under, and settles, like a cartoon bubble. Returns the
 * sideways and upward scale separately, so it stretches tall on the way up and squashes
 * as it lands. Leaving swells a touch and draws away.
 */
function popScale(s: number, leaving: boolean): { side: number; up: number } {
  if (leaving) {
    // The way it came, backwards: a little swell, then it draws up thin and is gone.
    const u = 1 - s;
    if (u < 0.3) {
      const swell = 1 + 0.12 * Math.sin((Math.PI * u) / 0.3);
      return { side: swell, up: swell };
    }
    const v = (u - 0.3) / 0.7;
    const size = (1 - v) * (1 - v);
    return { side: size * (1 - 0.3 * v), up: size * (1 + 0.5 * v) };
  }
  if (s >= 1) return { side: 1, up: 1 };
  // A damped bounce: peaks a third of the way through (18% over by default), dips slightly under at two thirds.
  const damping = -3 * Math.log(Math.min(0.9, Math.max(0.01, T.pop_overshoot)));
  const size = 1 - Math.exp(-damping * s) * Math.cos(3 * Math.PI * s);
  const stretch = 0.14 * Math.exp(-4 * s) * Math.sin(3 * Math.PI * s + 0.6);
  return { side: size * (1 - stretch * 0.5), up: size * (1 + stretch) };
}

class Emitter {
  readonly points: THREE.Points;
  private readonly particles: (Particle | undefined)[] = new Array(MAX_PARTICLES);
  private readonly position = new Float32Array(MAX_PARTICLES * 3);
  private readonly color = new Float32Array(MAX_PARTICLES * 3);
  /** Per particle: size in metres, opacity. */
  private readonly look = new Float32Array(MAX_PARTICLES * 2);
  private owed = 0;
  private remaining: number;

  constructor(private readonly recipe: Recipe, seconds: number, private readonly origin: THREE.Vector3, sprite: THREE.Texture) {
    this.remaining = seconds;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.position, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.color, 3));
    geometry.setAttribute('look', new THREE.BufferAttribute(this.look, 2));
    const material = new THREE.ShaderMaterial({
      uniforms: { sprite: { value: sprite }, scale: { value: 1 } },
      vertexShader: `
        attribute vec2 look;
        varying vec3 vColor;
        varying float vAlpha;
        uniform float scale;
        void main() {
          vColor = color;
          vAlpha = look.y;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = look.x * scale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D sprite;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          float a = texture2D(sprite, gl_PointCoord).a * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vColor, a);
        }`,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: recipe.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    for (let i = 0; i < recipe.initial; i++) this.spawn();
  }

  private spawn(): void {
    const slot = this.particles.findIndex((p) => !p);
    if (slot < 0) return;
    const r = this.recipe;
    const between = ([a, b]: [number, number]) => a + Math.random() * (b - a);
    const angle = Math.random() * Math.PI * 2;
    const out = Math.sqrt(Math.random()) * r.spread;
    this.particles[slot] = {
      life: 0,
      ttl: between(r.ttl),
      size: between(r.size),
      velocity: new THREE.Vector3(Math.cos(angle) * out, between(r.up), Math.sin(angle) * out * 0.6),
    };
    this.position.set([this.origin.x + (Math.random() - 0.5) * 0.08, this.origin.y + (Math.random() - 0.5) * 0.08, this.origin.z], slot * 3);
    const c = new THREE.Color(r.colors[Math.floor(Math.random() * r.colors.length)]);
    this.color.set([c.r, c.g, c.b], slot * 3);
  }

  /** Returns false once the effect has finished and can be removed. */
  update(dt: number, pixelsPerMetreAtOne: number): boolean {
    const r = this.recipe;
    if (this.remaining > 0) {
      this.remaining -= dt;
      this.owed += r.rate * dt;
      while (this.owed >= 1) {
        this.owed -= 1;
        this.spawn();
      }
    }
    let alive = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p) {
        this.look[i * 2 + 1] = 0;
        continue;
      }
      p.life += dt;
      if (p.life >= p.ttl) {
        this.particles[i] = undefined;
        this.look[i * 2 + 1] = 0;
        continue;
      }
      alive++;
      p.velocity.y -= r.gravity * dt;
      p.velocity.multiplyScalar(Math.max(0, 1 - r.drag * dt));
      this.position[i * 3] += p.velocity.x * dt;
      this.position[i * 3 + 1] += p.velocity.y * dt;
      this.position[i * 3 + 2] += p.velocity.z * dt;
      const t = p.life / p.ttl;
      this.look[i * 2] = p.size * (1 + (r.grow - 1) * t);
      // Quick fade in, slow fade out.
      this.look[i * 2 + 1] = Math.min(1, t * 8) * (1 - t) ** 1.5 * (r.additive ? 1 : 0.85);
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.look.needsUpdate = true;
    (this.points.material as THREE.ShaderMaterial).uniforms.scale.value = pixelsPerMetreAtOne;
    return alive > 0 || this.remaining > 0;
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

/** A soft round dot, drawn once and shared by every particle. */
function makeSprite(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const fill = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  fill.addColorStop(0, 'rgba(255,255,255,1)');
  fill.addColorStop(0.35, 'rgba(255,255,255,0.75)');
  fill.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = fill;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function disposeTree(root: THREE.Object3D): void {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose();
      m.dispose();
    }
  });
}

export interface StageHandlers {
  /** An object finished loading and is appearing. */
  onObject(place: Place): void;
  /** Something could not be shown or played; the agent is told. */
  onProblem(message: string): void;
}

export class Stage {
  private readonly props = new Map<string, Prop>();
  private readonly emitters = new Set<Emitter>();
  private readonly sounds = new Map<string, HTMLAudioElement>();
  private readonly sprite = makeSprite();
  /** The close-up on the character's starting spot: where it looks, and where the camera sits. Places are laid out in that view and stay put when the camera moves. */
  private readonly focus = new THREE.Vector3(0, 1.3, 0);
  private readonly home = new THREE.Vector3(0, 1.3, 2);
  private aspect = 1.6;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly loader: () => GLTFLoader,
    private readonly backdropEl: HTMLElement,
    private readonly handlers: StageHandlers,
  ) {}

  setHome(center: THREE.Vector3, cameraPosition: THREE.Vector3, aspect: number): void {
    this.focus.copy(center);
    this.home.copy(cameraPosition);
    this.aspect = aspect;
  }

  /** World position of a named object, for walking up to it. */
  objectPosition(name: string): THREE.Vector3 | undefined {
    return this.props.get(name)?.holder.position;
  }

  private readonly ray = new THREE.Raycaster();
  private readonly rayFrom = new THREE.Vector3();
  private static readonly DOWN = new THREE.Vector3(0, -1, 0);

  /** How high the top of whatever object lies under a point is, looking from a little above it to a little below. */
  surfaceUnder(point: THREE.Vector3): number | undefined {
    this.ray.set(this.rayFrom.set(point.x, point.y + 0.25, point.z), Stage.DOWN);
    this.ray.far = 0.6;
    let top: number | undefined;
    for (const prop of this.props.values()) {
      if (prop.leaving || !prop.spec.floor) continue;
      const hit = this.ray.intersectObject(prop.holder, true)[0];
      if (hit && (top === undefined || hit.point.y > top)) top = hit.point.y;
    }
    return top;
  }

  /** The middle of a named object, how big a ball holds it, and which way it faces: for a camera shot of it. */
  objectView(name: string): { center: THREE.Vector3; radius: number; turn: number } | undefined {
    const prop = this.props.get(name);
    if (!prop || prop.leaving) return undefined;
    const scale = prop.spec.floor?.scale ?? prop.holder.scale.y;
    const height = ((prop.model.userData.height as number) ?? 0.5) * scale;
    const width = ((prop.model.userData.width as number) ?? 0.5) * scale;
    return { center: prop.holder.position.clone(), radius: Math.hypot(height, width) / 2, turn: prop.spec.floor?.turn ?? 0 };
  }

  /** Floor position and facing of an object standing in the room, for sitting on it. */
  objectOnFloor(name: string): { x: number; z: number; turn: number } | undefined {
    return this.props.get(name)?.spec.floor;
  }

  /** Half the height the camera sees at the given depth, in metres. */
  private halfHeight(z: number): number {
    return Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * Math.max(0.1, this.home.z - z);
  }

  private anchor(place: Place, out = new THREE.Vector3()): THREE.Vector3 {
    const a = ANCHORS[place];
    const z = this.focus.z + a.z;
    const halfH = this.halfHeight(z);
    // On a narrow window keep side objects on screen; on a wide one do not let them drift far off.
    const halfW = Math.min(halfH * this.aspect, halfH * 1.9);
    return out.set(this.home.x + a.x * halfW, this.home.y + a.y * halfH, z);
  }

  /** Where an effect goes: a place, the character, or a named object. */
  private resolve(at: string): THREE.Vector3 {
    const prop = this.props.get(at);
    if (prop) return prop.holder.position.clone();
    if ((PLACES as readonly string[]).includes(at)) return this.anchor(at as Place);
    if (at === 'above') return this.focus.clone().add(new THREE.Vector3(0, this.halfHeight(this.focus.z) * 0.8, 0.1));
    return this.focus.clone().add(new THREE.Vector3(0, -this.halfHeight(this.focus.z) * 0.25, 0.3));
  }

  async showObject(spec: ObjectSpec): Promise<void> {
    let gltf;
    try {
      gltf = await this.loader().loadAsync(spec.url);
    } catch (err) {
      this.handlers.onProblem(`The object "${spec.name}" could not be loaded: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    this.dropNow(spec.name);
    const model = gltf.scene;
    model.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) mesh.castShadow = mesh.receiveShadow = true;
    });
    // Recentre on the model's own middle, so it sits at its anchor whatever its origin was.
    const box = new THREE.Box3().setFromObject(model);
    if (box.isEmpty()) {
      this.handlers.onProblem(`The object "${spec.name}" has nothing visible in it.`);
      return;
    }
    const pivot = new THREE.Group();
    model.position.sub(box.getCenter(new THREE.Vector3()));
    pivot.add(model);
    const holder = new THREE.Group();
    holder.add(pivot);
    holder.scale.setScalar(0.0001);
    this.scene.add(holder);
    const prop: Prop = { spec, holder, model: pivot, shown: 0, leaving: false, phase: Math.random() * 6 };
    if (gltf.animations.length) {
      prop.mixer = new THREE.AnimationMixer(model);
      for (const clip of gltf.animations) prop.mixer.clipAction(clip).play();
    }
    const size = box.getSize(new THREE.Vector3());
    pivot.userData.extent = Math.max(...size.toArray());
    pivot.userData.height = size.y;
    pivot.userData.width = Math.max(size.x, size.z);
    this.props.set(spec.name, prop);
    this.handlers.onObject(spec.place);
  }

  /** Everything standing on the floor, as circles to walk around. Flat things (a rug) and backdrops along the wall are left out. */
  obstacles(): Array<{ x: number; z: number; radius: number }> {
    const out: Array<{ x: number; z: number; radius: number }> = [];
    for (const prop of this.props.values()) {
      const f = prop.spec.floor;
      // What rests on something else is not in anyone's way: the thing under it is.
      if (!f || prop.leaving || f.on) continue;
      const height = ((prop.model.userData.height as number) ?? 1) * f.scale;
      const width = ((prop.model.userData.width as number) ?? 0.5) * f.scale;
      if (height < 0.15 || width > 2.5) continue;
      out.push({ x: f.x, z: f.z, radius: width / 2 });
    }
    return out;
  }

  /** How high off the floor an object's base is: the top of what it rests on, or the floor. */
  private restingHeight(spec: ObjectSpec, depth = 0): number {
    const under = spec.floor?.on ? this.props.get(spec.floor.on) : undefined;
    const f = under?.spec.floor;
    // Gone, not loaded yet, or resting on each other in a ring: on the floor.
    if (!under || !f || under.leaving || depth > 4) return 0;
    return this.restingHeight(under.spec, depth + 1) + (under.model.userData.height as number) * f.scale;
  }

  /** The stretch of floor the standing objects cover, for framing a shot of the whole scene. */
  floorExtent(): { minX: number; maxX: number; minZ: number; maxZ: number; top: number } | undefined {
    let out: { minX: number; maxX: number; minZ: number; maxZ: number; top: number } | undefined;
    for (const prop of this.props.values()) {
      const f = prop.spec.floor;
      if (!f || prop.leaving) continue;
      const half = ((prop.model.userData.width as number) * f.scale) / 2;
      out ??= { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, top: 0 };
      out.minX = Math.min(out.minX, f.x - half);
      out.maxX = Math.max(out.maxX, f.x + half);
      out.minZ = Math.min(out.minZ, f.z - half);
      out.maxZ = Math.max(out.maxZ, f.z + half);
      out.top = Math.max(out.top, this.restingHeight(prop.spec) + (prop.model.userData.height as number) * f.scale);
    }
    return out;
  }

  removeObject(name: string | 'all'): void {
    for (const prop of this.props.values()) if (name === 'all' || prop.spec.name === name) prop.leaving = true;
  }

  private dropNow(name: string): void {
    const prop = this.props.get(name);
    if (!prop) return;
    this.scene.remove(prop.holder);
    disposeTree(prop.holder);
    this.props.delete(name);
  }

  playEffect(effect: Effect, at: string, seconds: number): void {
    const emitter = new Emitter(RECIPES[effect], seconds, this.resolve(at), this.sprite);
    this.emitters.add(emitter);
    this.scene.add(emitter.points);
  }

  playSound(name: string, url: string, volume: number, loop: boolean): void {
    this.stopSound(name);
    const audio = new Audio(url);
    audio.volume = Math.max(0, Math.min(1, volume));
    audio.loop = loop;
    audio.onended = () => this.sounds.delete(name);
    this.sounds.set(name, audio);
    audio.play().catch((err) => {
      this.sounds.delete(name);
      this.handlers.onProblem(`The sound "${name}" could not be played: ${err instanceof Error ? err.message : String(err)}`);
    });
  }

  stopSound(name: string | 'all'): void {
    for (const [key, audio] of this.sounds) {
      if (name !== 'all' && key !== name) continue;
      audio.pause();
      this.sounds.delete(key);
    }
  }

  /** Fades in a picture behind the character, or fades back to the plain backdrop. */
  setBackdrop(url: string | null): void {
    if (!url) {
      this.backdropEl.classList.remove('on');
      return;
    }
    const img = new Image();
    img.onload = () => {
      this.backdropEl.style.backgroundImage = `url("${url}")`;
      this.backdropEl.classList.add('on');
    };
    img.onerror = () => this.handlers.onProblem('The backdrop image could not be loaded.');
    img.src = url;
  }

  update(time: number, dt: number, viewportHeight: number): void {
    const target = new THREE.Vector3();
    for (const prop of [...this.props.values()]) {
      prop.shown = THREE.MathUtils.clamp(prop.shown + (prop.leaving ? -dt / 0.6 : dt / Math.max(0.05, T.pop_seconds)), 0, 1);
      if (prop.leaving && prop.shown === 0) {
        this.dropNow(prop.spec.name);
        continue;
      }
      const floor = prop.spec.floor;
      if (floor) {
        // Standing in the room: real size, feet on the ground, no floating.
        const pop = popScale(prop.shown, prop.leaving);
        const side = Math.max(0.0001, floor.scale * pop.side);
        const up = Math.max(0.0001, floor.scale * pop.up);
        prop.holder.scale.set(side, up, side);
        // The base stays on the floor while it stretches and squashes.
        prop.holder.position.set(floor.x, this.restingHeight(prop.spec) + ((prop.model.userData.height as number) * up) / 2, floor.z);
        if (prop.spec.spin) prop.model.rotation.y += dt * 0.6;
        else prop.model.rotation.y = floor.turn;
        prop.mixer?.update(dt);
        continue;
      }
      this.anchor(prop.spec.place, target);
      const halfH = this.halfHeight(target.z);
      const scale = (prop.spec.size * 2 * halfH) / (prop.model.userData.extent as number);
      // Pop in with a little overshoot; shrink away plainly.
      const pop = popScale(prop.shown, prop.leaving);
      prop.holder.scale.set(Math.max(0.0001, scale * pop.side), Math.max(0.0001, scale * pop.up), Math.max(0.0001, scale * pop.side));
      prop.holder.position.copy(target);
      prop.holder.position.y += Math.sin(time * 1.1 + prop.phase) * halfH * 0.012;
      if (prop.spec.spin) prop.model.rotation.y += dt * 0.6;
      else prop.model.rotation.y = Math.sin(time * 0.5 + prop.phase) * 0.18;
      prop.mixer?.update(dt);
    }
    // Point size in pixels for a one-metre particle one metre away.
    const pixels = viewportHeight / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2));
    for (const emitter of this.emitters) {
      if (emitter.update(dt, pixels)) continue;
      this.scene.remove(emitter.points);
      emitter.dispose();
      this.emitters.delete(emitter);
    }
  }
}
