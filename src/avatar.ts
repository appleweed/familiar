// Loads a GLB character, finds its ARKit blendshapes whatever they are called,
// and drives them from named layers (speech, blink, ...) plus idle motion.
import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { specialAsset } from '@extras';
import { Looks } from './looks';
import { Body } from './body';
import { boneKey, retargetClip, shiftClip, type FittedClip, type TargetRest } from './retarget';
import { detectRig, type RigProfile } from './rigs';
import { Springs } from './springs';
import { T, type BoneOffset, type PoseState } from './tuning';

export const ARKIT_SHAPES = [
  'eyeBlinkLeft', 'eyeLookDownLeft', 'eyeLookInLeft', 'eyeLookOutLeft', 'eyeLookUpLeft', 'eyeSquintLeft', 'eyeWideLeft',
  'eyeBlinkRight', 'eyeLookDownRight', 'eyeLookInRight', 'eyeLookOutRight', 'eyeLookUpRight', 'eyeSquintRight', 'eyeWideRight',
  'jawForward', 'jawLeft', 'jawRight', 'jawOpen',
  'mouthClose', 'mouthFunnel', 'mouthPucker', 'mouthLeft', 'mouthRight',
  'mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight',
  'mouthDimpleLeft', 'mouthDimpleRight', 'mouthStretchLeft', 'mouthStretchRight',
  'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper',
  'mouthPressLeft', 'mouthPressRight', 'mouthLowerDownLeft', 'mouthLowerDownRight',
  'mouthUpperUpLeft', 'mouthUpperUpRight',
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
  'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight',
  'noseSneerLeft', 'noseSneerRight',
  'tongueOut',
] as const;

const OCULUS_VISEMES = [
  'viseme_sil', 'viseme_PP', 'viseme_FF', 'viseme_TH', 'viseme_DD', 'viseme_kk', 'viseme_CH',
  'viseme_SS', 'viseme_nn', 'viseme_RR', 'viseme_aa', 'viseme_E', 'viseme_I', 'viseme_O', 'viseme_U',
];

const ARKIT_BY_LOWER = new Map(ARKIT_SHAPES.map((n) => [n.toLowerCase(), n as string]));
const OCULUS_BY_LOWER = new Map(OCULUS_VISEMES.map((n) => [n.toLowerCase(), n]));

/**
 * Maps the spellings exporters use onto the standard name:
 * "blendShape1.mouthSmile_L", "MouthSmileLeft", "mouthSmile_left" -> "mouthSmileLeft".
 * Names that are not ARKit or Oculus shapes come back with only the prefix stripped.
 */
export function canonicalShapeName(raw: string): string {
  const name = raw.includes('.') ? raw.slice(raw.lastIndexOf('.') + 1) : raw;
  const oculus = OCULUS_BY_LOWER.get(name.toLowerCase());
  if (oculus) return oculus;
  const sided = name.replace(/_(l|left)$/i, 'Left').replace(/_(r|right)$/i, 'Right');
  return ARKIT_BY_LOWER.get(sided.replace(/[_\s]/g, '').toLowerCase()) ?? name;
}

export interface ShapeReport {
  arkitFound: string[];
  arkitMissing: string[];
  oculusFound: string[];
  otherShapes: string[];
  meshesWithShapes: number;
  hasHeadBone: boolean;
  /** Name of the rig profile driving a non-ARKit model, if one matched. */
  rig: string | undefined;
}

interface Target {
  mesh: THREE.Mesh;
  index: number;
}

let sharedLoader: GLTFLoader | undefined;

/** Loads a model or clip, by its address or, for one that is not served as a plain file, from its bytes. */
async function loadGltf(loader: GLTFLoader, url: string): Promise<GLTF> {
  const bytes = url.startsWith('/') ? await specialAsset(url) : null;
  return bytes ? loader.parseAsync(bytes, '') : loader.loadAsync(url);
}

export function getLoader(renderer: THREE.WebGLRenderer): GLTFLoader {
  if (!sharedLoader) {
    const ktx2 = new KTX2Loader().setTranscoderPath('/decoders/basis/').detectSupport(renderer);
    const draco = new DRACOLoader().setDecoderPath('/decoders/draco/');
    sharedLoader = new GLTFLoader()
      .setKTX2Loader(ktx2)
      .setDRACOLoader(draco)
      .setMeshoptDecoder(MeshoptDecoder);
  }
  return sharedLoader;
}

export class Avatar {
  readonly root: THREE.Object3D;
  /** The colours the model can be switched between, if its file offers any. */
  readonly looks: Looks;
  readonly report: ShapeReport;
  /** Set when the model's shapes are not ARKit but a known profile fits them. */
  readonly rig: RigProfile | undefined;

  private readonly targets = new Map<string, Target[]>();
  private readonly layers = new Map<string, Map<string, number>>();
  private readonly written = new Set<string>();

  private readonly springs: Springs;
  readonly body: Body;
  private readonly head: THREE.Object3D | undefined;
  private readonly headRest = new THREE.Quaternion();
  private readonly swayTarget: THREE.Object3D;
  private readonly swayRest = new THREE.Quaternion();

  // Animation clips (walking and so on) play underneath the procedural motion.
  private readonly tpose: TargetRest = { local: new Map(), world: new Map() };
  private readonly mixer: THREE.AnimationMixer;
  private readonly clips = new Map<string, { action: THREE.AnimationAction; fitted: FittedClip }>();
  private activeClip: string | undefined;
  /** 0..1: how far the arms are let go from the clip to gesture, eased. */
  private armFreedom = 0;
  private armFreedomTarget = 0;
  private clipWeight = 0;
  private clipDirty = false;
  /** Bones a clip moves: where they rest, what the clip wants this frame, and how much say the clip gets. */
  private driven: Array<{ bone: THREE.Object3D; rest: THREE.Quaternion; clip: THREE.Quaternion; procedural: boolean; stance: boolean; share: number }> = [];
  private hips: THREE.Object3D | undefined;
  private forearms: THREE.Object3D[] = [];
  /** Radians the forearms are raised over the clip, to keep resting hands out of the knees. */
  private forearmLift = 0;
  private readonly liftAxis = new THREE.Vector3();
  private readonly liftTurn = new THREE.Quaternion();
  private readonly liftParent = new THREE.Quaternion();
  private readonly hipsRest = new THREE.Vector3();
  private standsAlone = false;
  /** The neck takes a share of every turn of the head, as a person's does. */
  private neck?: THREE.Object3D;
  private readonly neckRest = new THREE.Quaternion();
  private readonly neckEuler = new THREE.Euler();
  private readonly neckQuat = new THREE.Quaternion();
  private readonly hipsClip = new THREE.Vector3();
  /** Standing height in metres. */
  readonly height: number;

  private nextBlink = 1.5;
  private blinkStart = -1;
  private readonly blinkLayer = new Map<string, number>();

  /** Loads from a URL, or from a File dropped onto the page. */
  static async load(source: string | File, renderer: THREE.WebGLRenderer): Promise<Avatar> {
    const loader = getLoader(renderer);
    const url = typeof source === 'string' ? source : URL.createObjectURL(source);
    try {
      const gltf = await loadGltf(loader, url);
      // Before anything reads the materials: cartoon shading swaps some of them.
      const looks = await Looks.prepare(gltf);
      return new Avatar(gltf.scene, looks);
    } finally {
      if (typeof source !== 'string') URL.revokeObjectURL(url);
    }
  }

  private constructor(root: THREE.Object3D, looks: Looks) {
    this.root = root;
    this.looks = looks;
    const other = new Set<string>();
    let meshesWithShapes = 0;

    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      // Skinned and morphing meshes move outside their rest bounds.
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const dict = mesh.morphTargetDictionary;
      if (!dict || !mesh.morphTargetInfluences) return;
      meshesWithShapes++;
      for (const [rawName, index] of Object.entries(dict)) {
        const name = canonicalShapeName(rawName);
        // Teeth, tongue and lashes are often separate meshes carrying the same
        // shape names; every copy has to move together.
        let list = this.targets.get(name);
        if (!list) this.targets.set(name, (list = []));
        list.push({ mesh, index });
        if (!ARKIT_BY_LOWER.has(name.toLowerCase()) && !OCULUS_BY_LOWER.has(name.toLowerCase())) other.add(name);
      }
    });

    this.head = findBone(root, /^(mixamorig:?)?head$/i) ?? findBone(root, /head/i);
    if (this.head) this.headRest.copy(this.head.quaternion);
    // A bust with no skeleton still gets idle motion: sway the whole model.
    this.swayTarget = this.head ?? root;
    this.swayRest.copy(this.swayTarget.quaternion);

    // The T-pose as modelled, recorded before the arms come down: clips are fitted against it.
    root.updateWorldMatrix(true, true);
    root.traverse((node) => {
      this.tpose.local.set(node, node.quaternion.clone());
      this.tpose.world.set(node, node.getWorldQuaternion(new THREE.Quaternion()));
    });
    this.height = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3()).y;
    this.mixer = new THREE.AnimationMixer(root);

    // Also brings the arms down from the T-pose.
    this.body = new Body(root);
    // After the arms are down, so hair is measured against the standing pose.
    this.springs = new Springs(root);

    const procedural = new Set<THREE.Object3D>(this.body.bones);
    if (this.head) procedural.add(this.head);
    this.neck = findBone(root, /^(mixamorig:?)?neck$|^neck_01$/i);
    if (this.neck === this.head || !this.head) this.neck = undefined;
    if (this.neck) {
      procedural.add(this.neck);
      this.neckRest.copy(this.neck.quaternion);
    }
    const stance = new Set<THREE.Object3D>(this.body.stanceBones);
    root.traverse((node) => {
      if (!(node as THREE.Bone).isBone) return;
      this.driven.push({
        bone: node,
        rest: node.quaternion.clone(),
        clip: node.quaternion.clone(),
        procedural: procedural.has(node),
        stance: stance.has(node),
        // The head keeps most of its own attention and expression while the body walks.
        share: node === this.head ? 0.25 : 0.92,
      });
    });
    this.hips = findBone(root, /^(mixamorig:?)?hips$/i);
    if (this.hips) this.hipsRest.copy(this.hips.position);
    // The body places the hips itself each frame when it has legs to stand on.
    this.standsAlone = Boolean(this.hips) && this.body.stanceBones.includes(this.hips!);
    this.forearms = [/^(mixamorig:?)?leftforearm$/i, /^(mixamorig:?)?rightforearm$/i]
      .map((p) => findBone(root, p))
      .filter((b): b is THREE.Object3D => Boolean(b));

    this.rig = detectRig((shape) => this.targets.has(shape));

    this.report = {
      arkitFound: ARKIT_SHAPES.filter((n) => this.targets.has(n)),
      arkitMissing: ARKIT_SHAPES.filter((n) => !this.targets.has(n)),
      oculusFound: OCULUS_VISEMES.filter((n) => this.targets.has(n)),
      otherShapes: [...other].sort(),
      meshesWithShapes,
      hasHeadBone: Boolean(this.head),
      rig: this.rig?.label,
    };
  }

  /** Replaces one named layer of shape weights. Layers are summed each frame. */
  setLayer(layer: string, weights: Map<string, number>): void {
    this.layers.set(layer, weights);
  }

  /**
   * Loads an animation clip (a GLB holding one action on a Mixamo-named skeleton) and fits it to this character.
   * Returns the ground speed the clip implies, in metres per second, for clips that walk.
   */
  async loadClip(name: string, url: string, renderer: THREE.WebGLRenderer, loop = true): Promise<FittedClip> {
    const gltf = await loadGltf(getLoader(renderer), url);
    if (!gltf.animations.length) throw new Error(`${url} has no animation in it.`);
    const fitted = retargetClip(name, gltf.scene, gltf.animations[0], this.root, this.tpose, loop);
    const action = this.mixer.clipAction(fitted.clip);
    this.clips.set(name, { action, fitted });
    if (loop) this.measurePace(action, fitted);
    return fitted;
  }

  /**
   * Plays a walk cycle through once, unseen, and measures how fast the foot on the floor sweeps
   * back under this character at each moment of it. That, not a figure worked out from the
   * skeleton the clip was made on, is the speed the body has to move at for the feet to hold.
   */
  private measurePace(action: THREE.AnimationAction, fitted: FittedClip): void {
    const toe = (side: string) => {
      let found: THREE.Object3D | undefined;
      for (const part of ['toebase', 'foot']) {
        this.root.traverse((node) => {
          if (!found && (node as THREE.Bone).isBone && boneKey(node.name) === side + part) found = node;
        });
      }
      return found;
    };
    const feet = [toe('left'), toe('right')];
    const duration = fitted.clip.duration;
    if (!feet[0] || !feet[1] || duration < 0.2) return;
    const SAMPLES = 60;
    const turn = new THREE.Quaternion();
    const origin = new THREE.Vector3();
    // Each foot's place at each moment, in metres, in the character's own frame: z is the way it faces.
    const at: THREE.Vector3[][] = [[], []];
    // Stopping the action only hands the bones back when no other clip is in play. One usually is
    // by the time a later clip arrives (the walk, at no weight), and the body would be left in the
    // last pose sampled here: sitting in mid air. So remember the pose and put it back ourselves.
    const before: Array<[THREE.Object3D, THREE.Vector3, THREE.Quaternion]> = [];
    this.root.traverse((node) => {
      if ((node as THREE.Bone).isBone) before.push([node, node.position.clone(), node.quaternion.clone()]);
    });
    action.reset().play();
    action.setEffectiveWeight(1);
    for (let i = 0; i < SAMPLES; i++) {
      action.time = (i / SAMPLES) * duration;
      this.mixer.update(0);
      this.root.updateWorldMatrix(true, true);
      this.root.getWorldQuaternion(turn).invert();
      this.root.getWorldPosition(origin);
      feet.forEach((foot, f) => at[f].push(foot!.getWorldPosition(new THREE.Vector3()).sub(origin).applyQuaternion(turn)));
    }
    action.stop();
    for (const [bone, position, quaternion] of before) {
      bone.position.copy(position);
      bone.quaternion.copy(quaternion);
    }
    const step = duration / SAMPLES;
    const raw: number[] = [];
    for (let i = 0; i < SAMPLES; i++) {
      const j = (i + 1) % SAMPLES;
      // The foot on the floor is the lower one.
      const f = at[0][i].y + at[0][j].y <= at[1][i].y + at[1][j].y ? 0 : 1;
      raw.push((at[f][i].z - at[f][j].z) / step);
    }
    // Smoothed a little round the cycle: the moment the weight changes feet is a jump from one foot's speed to the other's.
    const pace = raw.map((_, i) => {
      let sum = 0;
      for (let k = -3; k <= 3; k++) sum += raw[(i + k + SAMPLES) % SAMPLES];
      return sum / 7;
    });
    const mean = pace.reduce((a, b) => a + b, 0) / SAMPLES;
    if (!(mean > 0.2)) return;
    fitted.speed = mean;
    // Never quite stopped, and never a lunge, whatever a rough clip says.
    fitted.pace = pace.map((v) => Math.max(0.4 * mean, Math.min(1.8 * mean, v)));
  }

  /** How fast the ground should pass under a walking clip right now, in metres per second. */
  clipPace(name: string): number {
    const entry = this.clips.get(name);
    if (!entry) return 0;
    const pace = entry.fitted.pace;
    if (!pace) return entry.fitted.speed;
    const duration = entry.fitted.clip.duration;
    const phase = ((((entry.action.time % duration) + duration) % duration) / duration) * pace.length;
    const i = Math.floor(phase) % pace.length;
    const next = (i + 1) % pace.length;
    return pace[i] + (pace[next] - pace[i]) * (phase - Math.floor(phase));
  }

  /** Slides a loaded clip across the floor so it meets another one; see shiftClip. Do this before the clip first plays. */
  shiftClip(name: string, offset: THREE.Vector3): void {
    const entry = this.clips.get(name);
    if (entry && this.hips) shiftClip(entry.fitted, this.hips, this.tpose, offset);
  }

  hasClip(name: string): boolean {
    return this.clips.has(name);
  }

  /**
   * Shows a loaded clip over the standing pose. Switching from another clip cross-fades between the two.
   * @param weight 0 none to 1 fully: how much the clips as a whole show over standing
   * @param once   play through and hold the last frame, for a move like sitting down
   * @param fade   seconds to cross-fade from the clip before
   */
  setClip(name: string, weight: number, once = false, fade = 0.3): void {
    const next = this.clips.get(name);
    if (!next) return;
    this.clipWeight = Math.max(0, Math.min(1, weight));
    if (this.activeClip === name) {
      if (this.clipWeight > 0 && !next.action.isRunning() && !once) next.action.reset().play();
      return;
    }
    const before = this.activeClip ? this.clips.get(this.activeClip)?.action : undefined;
    next.action.stop();
    next.action.reset();
    next.action.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    next.action.clampWhenFinished = once;
    next.action.play();
    if (before?.isRunning() && this.clipDirty) before.crossFadeTo(next.action, fade, false);
    else before?.stop();
    this.activeClip = name;
  }

  /** Seconds left in the clip showing now; 0 for one that has finished or loops for ever. */
  clipRemaining(): number {
    const entry = this.activeClip ? this.clips.get(this.activeClip) : undefined;
    if (!entry || entry.action.loop !== THREE.LoopOnce) return 0;
    return Math.max(0, entry.fitted.clip.duration - entry.action.time);
  }

  /** True when the hips are back about where they are when standing: a stand-up clip has done its work. */
  get hipsNearStanding(): boolean {
    return !this.hips || this.hips.position.distanceTo(this.hipsRest) < 0.08 * this.hipsRest.length();
  }

  /** Raises the forearms by this many radians on top of whatever else poses them. */
  setForearmLift(radians: number): void {
    this.forearmLift = radians;
  }

  private offsets: Iterable<BoneOffset> = [];
  private offsetWeights: Record<PoseState, number> = { always: 1, standing: 1, walking: 0, seated: 0 };
  private readonly byName = new Map<string, { bone: THREE.Object3D; rest: THREE.Quaternion; procedural: boolean }>();
  private readonly offsetEuler = new THREE.Euler();
  /** Bones corrected last frame, so a correction that is removed does not linger on a bone nothing else poses. */
  private offsetTouched = new Set<{ bone: THREE.Object3D; rest: THREE.Quaternion; procedural: boolean }>();

  /** Pose corrections to lay over the finished pose each frame, and how much each kind applies now. */
  setBoneOffsets(offsets: Iterable<BoneOffset>, weights: Record<PoseState, number>): void {
    this.offsets = offsets;
    this.offsetWeights = weights;
  }

  private applyBoneOffsets(clipActive: boolean): void {
    if (!clipActive) for (const d of this.offsetTouched) if (!d.procedural) d.bone.quaternion.copy(d.rest);
    this.offsetTouched.clear();
    for (const offset of this.offsets) {
      const weight = this.offsetWeights[offset.when];
      const key = offset.bone.replace(/^mixamorig:?/i, '').toLowerCase();
      let d = this.byName.get(key);
      if (!d) {
        d = this.driven.find((x) => x.bone.name.replace(/^mixamorig:?/i, '').toLowerCase() === key);
        if (!d) continue;
        this.byName.set(key, d);
      }
      if (weight < 0.001) continue;
      this.offsetTouched.add(d);
      const rad = THREE.MathUtils.DEG2RAD * weight;
      this.liftTurn.setFromEuler(this.offsetEuler.set(offset.x * rad, offset.y * rad, offset.z * rad, 'ZYX'));
      // From the character's own axes to the world's, then into the bone's parent frame.
      this.liftTurn.premultiply(this.root.quaternion).multiply(this.liftParent.copy(this.root.quaternion).invert());
      d.bone.parent!.getWorldQuaternion(this.liftParent);
      d.bone.quaternion.premultiply(this.liftParent.clone().invert().multiply(this.liftTurn).multiply(this.liftParent));
    }
  }

  private arms: Array<{ hand: THREE.Object3D; chain: Array<{ bone: THREE.Object3D; clip: THREE.Quaternion }>; back: number }> | undefined;
  private readonly handAt = new THREE.Vector3();
  private readonly hipsAt = new THREE.Vector3();

  /**
   * Seated, a gesturing arm that relaxes would hang at the side as it does standing, and the
   * hand would pass through the seat. As a hand sinks toward the seat, its arm is handed back
   * to the seated pose, which rests it on the lap.
   */
  private keepHandsAboveSeat(w: number): void {
    if (!this.hips) return;
    this.arms ??= ['left', 'right'].map((side) => {
      const chain = this.driven.filter((d) => new RegExp(`${side}(shoulder|arm|forearm|hand)$`, 'i').test(d.bone.name));
      return { hand: chain.find((d) => /hand$/i.test(d.bone.name))?.bone ?? this.hips!, chain, back: 0 };
    });
    this.root.updateWorldMatrix(true, true);
    // The wrist is fully back in the seated pose by the time it is level with the top of the
    // thigh: the fingers hang below the wrist, and the thigh stands above the hip joint.
    const lap = this.hips.getWorldPosition(this.hipsAt).y + 0.06 * this.height;
    const band = 0.1 * this.height;
    for (const arm of this.arms) {
      const sunk = (lap + band - arm.hand.getWorldPosition(this.handAt).y) / band;
      arm.back = Math.max(0, Math.min(1, sunk)) * w;
      if (arm.back <= 0) continue;
      for (const d of arm.chain) d.bone.quaternion.slerp(d.clip, arm.back);
    }
  }

  /** Lets the arms gesture over a clip, for talking while seated. */
  setArmFreedom(free: boolean, whole = false): void {
    this.armFreedomTarget = free ? 1 : 0;
    this.armsWhole = whole;
  }
  /** The arms are wholly the body's and none of the clip's: for a pose held at a desk, which the lap must not pull down. */
  private armsWhole = false;

  /** Where the head is now, for a camera that follows it. */
  headPosition(out: THREE.Vector3): THREE.Vector3 {
    return this.head ? this.head.getWorldPosition(out) : out.copy(this.root.position);
  }

  /** Where the camera should look, and how big a sphere it should fit. */
  framing(): { center: THREE.Vector3; radius: number } {
    this.root.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(this.root);
    const size = box.getSize(new THREE.Vector3());
    if (this.head) {
      // Full-body character: frame head and shoulders.
      const center = this.head.getWorldPosition(new THREE.Vector3());
      if (this.body.hasArms) {
        // Wider and lower than a portrait, so gesturing hands stay in shot.
        center.y -= size.y * 0.07;
        return { center, radius: size.y * 0.27 };
      }
      center.y += size.y * 0.03;
      return { center, radius: size.y * 0.16 };
    }
    return { center: box.getCenter(new THREE.Vector3()), radius: size.length() * 0.5 };
  }

  /** @param time seconds since start, @param dt seconds since last frame */
  update(time: number, dt: number): void {
    const w = this.clipWeight;
    if (w > 0) {
      // The mixer only rewrites a bone when the clip's value has changed since last frame, and the
      // blending below overwrites the bones. Put back what the clip last asked for first, or a frame
      // where the clip holds still (every loop seam) would read our own blended pose as the clip's.
      if (this.clipDirty) {
        for (const d of this.driven) d.bone.quaternion.copy(d.clip);
        this.hips?.position.copy(this.hipsClip);
      }
      // The clip poses every bone; remember what it asked for before the procedural motion overwrites some.
      this.mixer.update(dt);
      for (const d of this.driven) d.clip.copy(d.bone.quaternion);
      if (this.hips) this.hipsClip.copy(this.hips.position);
    }
    this.updateBlink(time);
    this.updateSway(time, dt);
    this.body.update(time, dt, this.headEnergy, this.headNod);
    if (w > 0) {
      this.armFreedom += (this.armFreedomTarget - this.armFreedom) * (1 - Math.exp(-dt * 4));
      const loosen = 1 - (this.armsWhole ? 1 : 0.6) * this.armFreedom;
      for (const d of this.driven) {
        // The legs and pelvis stand by themselves, and a clip that walks or sits takes them over whole.
        if (d.stance) d.bone.quaternion.slerp(d.clip, w);
        else if (d.procedural) d.bone.quaternion.slerp(d.clip, w * d.share * (d.bone === this.head || d.bone === this.neck ? 1 : loosen));
        else d.bone.quaternion.copy(d.rest).slerp(d.clip, w);
      }
      if (this.hips && !this.standsAlone) this.hips.position.copy(this.hipsRest);
      this.hips?.position.lerp(this.hipsClip, w);
      const guarded = this.armFreedom > 0.01 && !this.armsWhole && Boolean(this.activeClip?.startsWith('sit'));
      if (guarded) this.keepHandsAboveSeat(w);
      if (this.forearmLift > 0.001) {
        // A turn about the character's own side-to-side axis, bending the elbow further.
        this.liftAxis.set(1, 0, 0).applyQuaternion(this.root.quaternion);
        for (const bone of this.forearms) {
          // The lift belongs to the seated pose, not to a gesture: an arm gets as much of it as it
          // has of that pose. A gesturing hand that sinks is handed back to the pose and the lift
          // together, so it comes to rest where a still hand rests and not in the thigh below it.
          const back = guarded ? (this.arms?.find((arm) => arm.chain.some((d) => d.bone === bone))?.back ?? 0) : 0;
          this.liftTurn.setFromAxisAngle(this.liftAxis, -this.forearmLift * (1 - this.armFreedom * (1 - back)));
          bone.parent!.getWorldQuaternion(this.liftParent);
          bone.quaternion.premultiply(this.liftParent.clone().invert().multiply(this.liftTurn).multiply(this.liftParent));
        }
      }
      this.clipDirty = true;
    } else if (this.clipDirty) {
      // Back to standing: put the bones only a clip moves where they rest.
      for (const d of this.driven) if (!d.procedural) d.bone.quaternion.copy(d.rest);
      if (!this.standsAlone) this.hips?.position.copy(this.hipsRest);
      this.clipDirty = false;
    }
    this.applyBoneOffsets(w > 0);
    this.applyLayers(dt);
    // Last, once every bone it hangs from has its pose for this frame.
    this.springs.update(dt);
  }

  private updateBlink(time: number): void {
    if (this.blinkStart < 0 && time >= this.nextBlink) this.blinkStart = time;
    let amount = 0;
    if (this.blinkStart >= 0) {
      const BLINK = 0.16;
      const p = (time - this.blinkStart) / BLINK;
      if (p >= 1) {
        this.blinkStart = -1;
        this.nextBlink = time + 2 + Math.random() * 4;
      } else {
        amount = Math.sin(p * Math.PI);
      }
    }
    this.blinkLayer.set('eyeBlinkLeft', amount);
    this.blinkLayer.set('eyeBlinkRight', amount);
    this.layers.set('blink', this.blinkLayer);
  }

  private readonly swayEuler = new THREE.Euler();
  private readonly swayQuat = new THREE.Quaternion();

  private headEnergy = 0;
  private nodAt = 0;
  private headNod = 0;
  /** Radians; positive turns toward the viewer's right. */
  private headYaw = 0;

  /**
   * Makes the head livelier while talking.
   * @param energy 0..1, widens the idle drift
   * @param nod    0..1, a brief downward dip on stressed syllables
   */
  setHeadMotion(energy: number, nod: number, yaw = 0): void {
    this.headEnergy = energy;
    // A realistic face needs the dip on a stressed syllable to ease in; a cartoon one can snap. Above 1 the dip follows
    // the stress more slowly, and is lifted a little so that the slower dip still reaches about as far.
    const soft = T.stress_nod_softness;
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, Math.max(0, now - this.nodAt));
    this.nodAt = now;
    // Even at 1 the dip is eased into: taken as it comes, the stress arrives as a jolt of the head on every stressed word.
    const slow = Math.max(1, soft);
    this.headNod += (nod * 1.15 * Math.sqrt(Math.min(slow, 4)) - this.headNod) * (1 - Math.exp((-dt * 12) / slow));
    this.headYaw = yaw;
  }

  /** The head's drift away from the person, in radians: the eyes turn against it to hold their gaze. */
  headDriftYaw = 0;
  headDriftPitch = 0;

  /** The head's turn as it is now, and how fast it is changing, for easing it (see head_motion_softness). */
  private readonly swayNow = new THREE.Vector3();
  private readonly swaySpeed = new THREE.Vector3();
  private swayEnergy = 0;

  private updateSway(time: number, dt: number): void {
    // The voice's energy rises and falls with every syllable. It sets how wide the drift is, so used as it comes it makes
    // the head pulse with the loudness. A soft head follows it slowly: how lively the speech is, not each syllable.
    const soft = Math.max(1, T.head_motion_softness);
    if (soft <= 1) this.swayEnergy = this.headEnergy;
    else this.swayEnergy += (this.headEnergy - this.swayEnergy) * (1 - Math.exp((-dt * 2.5) / soft));
    // Sums of slow sines at unrelated rates: reads as idle drift, never loops visibly.
    const a = 0.035 * T.head_sway * (1 + this.swayEnergy * 2);
    // Faster wobble that only appears while talking.
    const talk = 0.028 * this.swayEnergy;
    this.swayEuler.set(
      a * 0.6 * Math.sin(time * 0.71) + a * 0.3 * Math.sin(time * 1.93) + talk * Math.sin(time * 3.1) + 0.06 * this.headNod + this.body.headPitch,
      a * Math.sin(time * 0.43) + a * 0.4 * Math.sin(time * 1.17) + talk * Math.sin(time * 2.3) + this.headYaw,
      a * 0.4 * Math.sin(time * 0.59) + this.body.headTilt,
    );
    // A hand by the face: the head may turn away from it but not into it, or the finger goes through the cheek.
    // The eyes still go where the head meant to, since the drift below counts the turn that was held back.
    const hand = this.body.handAtFace;
    if (hand !== 0) {
      const side = Math.sign(hand);
      const toward = this.swayEuler.y * side;
      const most = 0.02;
      if (toward > most) this.swayEuler.y = side * (most + (toward - most) * (1 - Math.abs(hand)));
    }
    // A soft head does not go straight to where it is asked: it is drawn there as if on a spring that never overshoots,
    // so it speeds up and slows down gradually and a nod, a tilt and a turn run into each other without a corner.
    if (soft > 1 && dt > 0) {
      const rate = 18 / soft;
      const step = Math.min(dt, 0.05);
      for (const axis of ['x', 'y', 'z'] as const) {
        this.swaySpeed[axis] += (rate * rate * (this.swayEuler[axis] - this.swayNow[axis]) - 2 * rate * this.swaySpeed[axis]) * step;
        this.swayNow[axis] += this.swaySpeed[axis] * step;
      }
      this.swayEuler.set(this.swayNow.x, this.swayNow.y, this.swayNow.z);
    } else this.swayNow.set(this.swayEuler.x, this.swayEuler.y, this.swayEuler.z);
    // How far the head has drifted off the person, apart from any turn it means to make.
    this.headDriftYaw = this.swayEuler.y - this.headYaw;
    this.headDriftPitch = this.swayEuler.x;
    if (this.neck) {
      // A third of the turn is the neck's and the rest the head's: turned at one joint alone, a head looks like it is on a pin.
      const e = this.swayEuler;
      this.neck.quaternion.copy(this.neckRest).multiply(this.neckQuat.setFromEuler(this.neckEuler.set(e.x * 0.35, e.y * 0.35, e.z * 0.35)));
      this.swayQuat.setFromEuler(this.neckEuler.set(e.x * 0.65, e.y * 0.65, e.z * 0.65));
    } else this.swayQuat.setFromEuler(this.swayEuler);
    this.swayTarget.quaternion.copy(this.swayRest).multiply(this.swayQuat);
  }

  private readonly combined = new Map<string, number>();
  /** Shapes that upper_face_strength multiplies, by ARKit name. Blinks and gaze are left out: a lid has to close exactly, and an eye has to point where it looks. */
  private static readonly UPPER_FACE = /^(brow|eyeWide|eyeSquint|cheekSquint)/;
  private readonly boosted = new Set<string>();

  private applyLayers(_dt: number): void {
    this.combined.clear();
    this.boosted.clear();
    const upper = Math.max(0, T.upper_face_strength);
    const add = (name: string, value: number, strong: boolean) => {
      this.combined.set(name, (this.combined.get(name) ?? 0) + (strong ? value * upper : value));
      if (strong) this.boosted.add(name);
    };
    const arkit = this.rig?.arkit;
    for (const layer of this.layers.values()) {
      for (const [name, value] of layer) {
        if (value === 0) continue;
        // On a profiled rig, ARKit names are translated; the model's own names pass through.
        const mapped = arkit && !this.targets.has(name) ? arkit[name] : undefined;
        const strong = upper !== 1 && Avatar.UPPER_FACE.test(name);
        if (mapped) for (const shape in mapped) add(shape, mapped[shape] * value, strong);
        else add(name, value, strong);
      }
    }
    // Zero anything driven last frame but not this one.
    for (const name of this.written) {
      if (!this.combined.has(name)) this.write(name, 0);
    }
    this.written.clear();
    for (const [name, value] of this.combined) {
      // A strengthened shape may pass its full value, but no further than the setting asks.
      this.write(name, Math.min(this.boosted.has(name) ? Math.max(1, upper) : 1, Math.max(0, value)));
      this.written.add(name);
    }
  }

  private write(name: string, value: number): void {
    const list = this.targets.get(name);
    if (!list) return;
    for (const { mesh, index } of list) mesh.morphTargetInfluences![index] = value;
  }
}

function findBone(root: THREE.Object3D, pattern: RegExp): THREE.Object3D | undefined {
  let found: THREE.Object3D | undefined;
  root.traverse((obj) => {
    if (!found && (obj as THREE.Bone).isBone && pattern.test(obj.name)) found = obj;
  });
  return found;
}
